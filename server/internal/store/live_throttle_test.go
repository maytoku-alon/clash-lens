package store

import (
	"context"
	"path/filepath"
	"testing"

	"clash-lens/pkg/protocol"
)

func TestUpdateDeviceLiveThrottlingAndOverlay(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "live.db")

	st, err := Open(dbPath)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	closed := false
	defer func() {
		if !closed {
			_ = st.Close()
		}
	}()

	dev, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{
		Name: "Throttle-Test-PC",
		OS:   "windows",
	})
	if err != nil {
		t.Fatalf("CreateDevice: %v", err)
	}
	dev2, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{
		Name: "Delete-Test-Laptop",
		OS:   "darwin",
	})
	if err != nil {
		t.Fatalf("CreateDevice dev2: %v", err)
	}

	curTS := int64(1700000000)
	st.liveMu.Lock()
	st.livePersistIntervalSec = 60
	st.nowFn = func() int64 { return curTS }
	st.liveMu.Unlock()

	type rawDeviceRow struct {
		lastSeenAt     int64
		liveUpBps      int64
		liveDownBps    int64
		liveConns      int
		snifferEnabled int
	}
	readRawDevice := func(s *Store, id string) rawDeviceRow {
		t.Helper()
		var r rawDeviceRow
		err := s.db.QueryRowContext(ctx, `
			SELECT last_seen_at, live_up_bps, live_down_bps, live_conns, sniffer_enabled
			FROM devices WHERE id = ?
		`, id).Scan(&r.lastSeenAt, &r.liveUpBps, &r.liveDownBps, &r.liveConns, &r.snifferEnabled)
		if err != nil {
			t.Fatalf("query raw device %s: %v", id, err)
		}
		return r
	}

	baseMeta := protocol.DeviceRuntimeMeta{
		MihomoVersion:   "v1.19.0",
		OS:              "windows",
		TunEnabled:      true,
		SnifferEnabled:  true,
		FindProcessMode: "always",
		InboundMode:     protocol.InboundTUN,
	}

	// 1. Initial push persists immediately
	if err := st.UpdateDeviceLive(ctx, dev.ID, protocol.LivePushRequest{
		UpBps:       100,
		DownBps:     200,
		ActiveConns: 5,
		DeviceMeta:  baseMeta,
	}); err != nil {
		t.Fatalf("UpdateDeviceLive t=0: %v", err)
	}
	row := readRawDevice(st, dev.ID)
	if row.lastSeenAt != 1700000000 || row.liveDownBps != 200 || row.snifferEnabled != 1 {
		t.Fatalf("unexpected DB row at t=0: %+v", row)
	}

	// 2. Inside 60s throttle window with identical metadata: zero SQLite writes, in-memory overlay serves live values
	for _, delta := range []int64{2, 10} {
		curTS = 1700000000 + delta
		if err := st.UpdateDeviceLive(ctx, dev.ID, protocol.LivePushRequest{
			UpBps:       999,
			DownBps:     888,
			ActiveConns: 42,
			DeviceMeta:  baseMeta,
		}); err != nil {
			t.Fatalf("UpdateDeviceLive t+%d: %v", delta, err)
		}
	}
	row = readRawDevice(st, dev.ID)
	if row.lastSeenAt != 1700000000 || row.liveDownBps != 200 {
		t.Fatalf("expected SQLite row unchanged inside throttle window, got %+v", row)
	}
	devs, err := st.ListDevices(ctx, 480, 30)
	if err != nil {
		t.Fatalf("ListDevices: %v", err)
	}
	var found bool
	for _, d := range devs {
		if d.ID == dev.ID {
			found = true
			if d.LastSeenAt != 1700000010 || d.LiveUpBps != 999 || d.LiveDownBps != 888 || d.LiveConns != 42 || !d.Online {
				t.Fatalf("expected live overlay in ListDevices, got %+v", d)
			}
		}
	}
	if !found {
		t.Fatalf("device %s not returned by ListDevices", dev.ID)
	}

	// 3. Metadata change inside throttle window flushes immediately
	curTS = 1700000012
	changedMeta := baseMeta
	changedMeta.SnifferEnabled = false
	if err := st.UpdateDeviceLive(ctx, dev.ID, protocol.LivePushRequest{
		UpBps:       300,
		DownBps:     400,
		ActiveConns: 9,
		DeviceMeta:  changedMeta,
	}); err != nil {
		t.Fatalf("UpdateDeviceLive t+12 meta change: %v", err)
	}
	row = readRawDevice(st, dev.ID)
	if row.lastSeenAt != 1700000012 || row.snifferEnabled != 0 || row.liveDownBps != 400 {
		t.Fatalf("expected immediate SQLite flush on meta change, got %+v", row)
	}

	// 4. After throttle interval (>= 60s from t+12), same meta persists again
	curTS = 1700000075
	if err := st.UpdateDeviceLive(ctx, dev.ID, protocol.LivePushRequest{
		UpBps:       444,
		DownBps:     555,
		ActiveConns: 12,
		DeviceMeta:  changedMeta,
	}); err != nil {
		t.Fatalf("UpdateDeviceLive t+75: %v", err)
	}
	row = readRawDevice(st, dev.ID)
	if row.lastSeenAt != 1700000075 || row.liveDownBps != 555 {
		t.Fatalf("expected SQLite flush after throttle interval, got %+v", row)
	}

	// DeleteDevice clears in-memory liveStates entry
	if err := st.UpdateDeviceLive(ctx, dev2.ID, protocol.LivePushRequest{
		UpBps:       10,
		DownBps:     20,
		ActiveConns: 1,
		DeviceMeta:  protocol.DeviceRuntimeMeta{OS: "darwin"},
	}); err != nil {
		t.Fatalf("UpdateDeviceLive dev2: %v", err)
	}
	if err := st.DeleteDevice(ctx, dev2.ID); err != nil {
		t.Fatalf("DeleteDevice dev2: %v", err)
	}
	st.liveMu.RLock()
	_, stillExists := st.liveStates[dev2.ID]
	st.liveMu.RUnlock()
	if stillExists {
		t.Fatalf("expected liveStates entry for %s to be deleted", dev2.ID)
	}

	// 5. Dirty in-memory state flushes on Close()
	curTS = 1700000080
	if err := st.UpdateDeviceLive(ctx, dev.ID, protocol.LivePushRequest{
		UpBps:       666,
		DownBps:     777,
		ActiveConns: 15,
		DeviceMeta:  changedMeta,
	}); err != nil {
		t.Fatalf("UpdateDeviceLive t+80: %v", err)
	}
	if err := st.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	closed = true

	reopened, err := Open(dbPath)
	if err != nil {
		t.Fatalf("reopen store: %v", err)
	}
	defer reopened.Close()
	row = readRawDevice(reopened, dev.ID)
	if row.lastSeenAt != 1700000080 || row.liveDownBps != 777 || row.liveUpBps != 666 {
		t.Fatalf("expected graceful Close() flush to persist t+80 values, got %+v", row)
	}
}
