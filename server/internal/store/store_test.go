package store_test

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"clash-lens/pkg/protocol"
	"clash-lens/server/internal/store"
	_ "modernc.org/sqlite"
)

func TestIdempotentIngestAndAnalytics(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	dev, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{
		Name: "本机 Windows",
		OS:   "windows",
	})
	if err != nil {
		t.Fatalf("create device: %v", err)
	}

	if _, err := st.SaveSettings(ctx, protocol.SettingsPayload{
		MonthlyQuotaGB:   100,
		ResetDay:         1,
		BurstThresholdMB: 100,
		NodeMultipliers: []protocol.NodeMultiplierRule{
			{Pattern: "HK-2x", Multiplier: 2.0},
		},
		DomainAliases: []protocol.DomainAliasRule{
			{Domain: "googlevideo.com", Label: "YouTube 视频流"},
		},
	}); err != nil {
		t.Fatalf("save settings: %v", err)
	}

	now := time.Now().Unix()
	minTS := now - (now % 60) - 120

	batch := protocol.IngestBatchRequest{
		BatchID: "batch-001",
		DeviceMeta: protocol.DeviceRuntimeMeta{
			MihomoVersion:   "v1.19.33",
			OS:              "windows",
			TunEnabled:      true,
			SnifferEnabled:  false,
			FindProcessMode: "always",
			InboundMode:     "TUN",
		},
		MinuteTotals: []protocol.MinuteTotalRecord{
			{
				BucketTS:         minTS,
				ProxyUp:          1000,
				ProxyDown:        2_000_000,
				DirectUp:         500,
				DirectDown:       500_000,
				UnattributedUp:   100,
				UnattributedDown: 200,
				ConnCount:        15,
				TunBytes:         500_500,
				ProxyPortBytes:   2_001_000,
			},
		},
		MinuteFlows: []protocol.FlowRecord{
			{
				BucketTS:       minTS,
				ProcessName:    "chrome.exe",
				ProcessDisplay: "Chrome",
				RootDomain:     "googlevideo.com",
				ServiceTag:     "YouTube 视频流",
				Host:           "rr3---sn.googlevideo.com",
				EgressNode:     "HK-2x-01",
				ProxyGroup:     "Proxy",
				RouteType:      protocol.RouteProxy,
				InboundMode:    protocol.InboundProxyPort,
				Rule:           "GEOSITE,youtube",
				UpBytes:        1000,
				DownBytes:      1_500_000,
				ConnCount:      5,
			},
			{
				BucketTS:       minTS,
				ProcessName:    "chrome.exe",
				ProcessDisplay: "Chrome",
				RootDomain:     "googlevideo.com",
				ServiceTag:     "YouTube 视频流",
				Host:           "rr4---sn.googlevideo.com",
				EgressNode:     "HK-2x-01",
				ProxyGroup:     "Proxy",
				RouteType:      protocol.RouteProxy,
				InboundMode:    protocol.InboundProxyPort,
				Rule:           "GEOSITE,youtube",
				UpBytes:        0,
				DownBytes:      500_000,
				ConnCount:      3,
			},
			{
				BucketTS:       minTS,
				ProcessName:    "steam.exe",
				ProcessDisplay: "Steam",
				RootDomain:     "steamcontent.com",
				ServiceTag:     "Steam 下载",
				Host:           "cache1.steamcontent.com",
				EgressNode:     "DIRECT",
				ProxyGroup:     "DIRECT",
				RouteType:      protocol.RouteDirect,
				InboundMode:    protocol.InboundTUN,
				Rule:           "GEOSITE,steam@cn",
				UpBytes:        500,
				DownBytes:      500_000,
				ConnCount:      7,
			},
		},
	}

	dup, err := st.IngestBatch(ctx, dev.ID, batch, 480)
	if err != nil {
		t.Fatalf("ingest first: %v", err)
	}
	if dup {
		t.Fatalf("expected first batch not duplicate")
	}

	// Idempotent replay must skip double counting
	dup, err = st.IngestBatch(ctx, dev.ID, batch, 480)
	if err != nil {
		t.Fatalf("ingest duplicate: %v", err)
	}
	if !dup {
		t.Fatalf("expected second batch to be duplicate")
	}

	f := store.AnalyticsFilter{
		DeviceID:    "all",
		Scope:       "all",
		From:        minTS - 3600,
		To:          now + 60,
		TZOffsetMin: 480,
	}

	ov, err := st.GetOverview(ctx, f)
	if err != nil {
		t.Fatalf("GetOverview: %v", err)
	}
	expectedRange := int64(1000 + 2_000_000 + 500 + 500_000 + 100 + 200)
	if ov.RangeBytes != expectedRange {
		t.Fatalf("RangeBytes=%d want %d", ov.RangeBytes, expectedRange)
	}
	if ov.TopConsumer == nil || ov.TopConsumer.ProcessDisplay != "Chrome" || ov.TopConsumer.RootDomain != "googlevideo.com" {
		t.Fatalf("unexpected TopConsumer: %+v", ov.TopConsumer)
	}
	if len(ov.Warnings) != 1 || ov.Warnings[0].Code != "TUN_SNIFFER_OFF" {
		t.Fatalf("expected TUN_SNIFFER_OFF warning, got %+v", ov.Warnings)
	}
	// Quota multiplier: 2_001_000 * 2.0 = 4_002_000
	if ov.Quota.BilledBytes != 4_002_000 {
		t.Fatalf("BilledBytes=%d want 4002000", ov.Quota.BilledBytes)
	}

	hm, err := st.GetHeatmap(ctx, f)
	if err != nil {
		t.Fatalf("GetHeatmap: %v", err)
	}
	if len(hm.Days) != 365 || hm.ActiveDays != 1 || hm.TotalBytes != expectedRange {
		t.Fatalf("unexpected heatmap: len=%d active=%d total=%d", len(hm.Days), hm.ActiveDays, hm.TotalBytes)
	}

	apps, err := st.ListApps(ctx, f)
	if err != nil {
		t.Fatalf("ListApps: %v", err)
	}
	if len(apps.Items) != 2 || apps.Items[0].ProcessDisplay != "Chrome" {
		t.Fatalf("unexpected apps: %+v", apps.Items)
	}

	detail, err := st.GetAppDetail(ctx, f, "Chrome")
	if err != nil {
		t.Fatalf("GetAppDetail: %v", err)
	}
	if len(detail.RootDomains) != 1 || len(detail.RootDomains[0].Subdomains) != 2 {
		t.Fatalf("expected 1 root domain with 2 subdomains, got %+v", detail.RootDomains)
	}
	if len(detail.Sankey.Nodes) < 3 || len(detail.Sankey.Links) < 2 {
		t.Fatalf("expected sankey graph, got %+v", detail.Sankey)
	}

	domDetail, err := st.GetDomainDetail(ctx, f, "googlevideo.com")
	if err != nil {
		t.Fatalf("GetDomainDetail: %v", err)
	}
	if len(domDetail.Apps) != 1 || domDetail.Apps[0].ProcessDisplay != "Chrome" {
		t.Fatalf("unexpected domain detail apps: %+v", domDetail.Apps)
	}

	nodes, err := st.GetNodesAnalytics(ctx, f)
	if err != nil {
		t.Fatalf("GetNodesAnalytics: %v", err)
	}
	if len(nodes.Nodes) != 2 || len(nodes.ProxyAudit) == 0 {
		t.Fatalf("unexpected nodes analytics: %+v", nodes)
	}

	ts, err := st.GetTimeseries(ctx, store.AnalyticsFilter{
		DeviceID:    "all",
		Scope:       "all",
		From:        minTS - 600,
		To:          now,
		TZOffsetMin: 480,
		GroupBy:     "process",
		Interval:    "minute",
	}, "", "")
	if err != nil {
		t.Fatalf("GetTimeseries: %v", err)
	}
	if len(ts.Series) != 2 || ts.TotalBytes != 2_501_500 {
		t.Fatalf("unexpected timeseries: series=%d total=%d", len(ts.Series), ts.TotalBytes)
	}
}

func TestMaintenanceFoldingAndPruning(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	dev, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{Name: "Test", OS: "windows"})
	if err != nil {
		t.Fatalf("create device: %v", err)
	}

	now := time.Now().Unix()
	oldHour := (now - 5*3600) - ((now - 5*3600) % 3600)
	expiredMin := (now - 15*86400) - ((now - 15*86400) % 60)

	_, err = st.IngestBatch(ctx, dev.ID, protocol.IngestBatchRequest{
		BatchID: "b-old-1",
		MinuteTotals: []protocol.MinuteTotalRecord{
			{BucketTS: oldHour, ProxyDown: 30000},
			{BucketTS: expiredMin, ProxyDown: 50000},
		},
		MinuteFlows: []protocol.FlowRecord{
			{
				BucketTS:       expiredMin,
				ProcessName:    "chrome.exe",
				ProcessDisplay: "Chrome",
				RootDomain:     "example.com",
				Host:           "a.example.com",
				EgressNode:     "HK-1",
				ProxyGroup:     "Proxy",
				RouteType:      protocol.RouteProxy,
				InboundMode:    protocol.InboundProxyPort,
				DownBytes:      50000,
				ConnCount:      1,
			},
		},
		HourlyFlows: []protocol.FlowRecord{
			{
				BucketTS:       oldHour,
				ProcessName:    "chrome.exe",
				ProcessDisplay: "Chrome",
				RootDomain:     "tracker.io",
				Host:           "s1.tracker.io",
				EgressNode:     "DIRECT",
				ProxyGroup:     "DIRECT",
				RouteType:      protocol.RouteDirect,
				InboundMode:    protocol.InboundProxyPort,
				DownBytes:      10000,
				ConnCount:      1,
			},
			{
				BucketTS:       oldHour,
				ProcessName:    "chrome.exe",
				ProcessDisplay: "Chrome",
				RootDomain:     "tracker.io",
				Host:           "s2.tracker.io",
				EgressNode:     "DIRECT",
				ProxyGroup:     "DIRECT",
				RouteType:      protocol.RouteDirect,
				InboundMode:    protocol.InboundProxyPort,
				DownBytes:      20000,
				ConnCount:      2,
			},
			{
				BucketTS:       oldHour,
				ProcessName:    "chrome.exe",
				ProcessDisplay: "Chrome",
				RootDomain:     "tracker.io",
				Host:           "big.tracker.io",
				EgressNode:     "DIRECT",
				ProxyGroup:     "DIRECT",
				RouteType:      protocol.RouteDirect,
				InboundMode:    protocol.InboundProxyPort,
				DownBytes:      200000,
				ConnCount:      3,
			},
		},
	}, 480)
	if err != nil {
		t.Fatalf("ingest: %v", err)
	}

	if err := st.Maintain(ctx, now); err != nil {
		t.Fatalf("Maintain: %v", err)
	}

	// Expired minute flow (>14d) should be gone, while oldHour hourly flow should have s1+s2 folded into '*'.
	detail, err := st.GetAppDetail(ctx, store.AnalyticsFilter{
		From:        oldHour - 60,
		To:          now,
		TZOffsetMin: 480,
		Interval:    "hour",
	}, "Chrome")
	if err != nil {
		t.Fatalf("GetAppDetail: %v", err)
	}
	if len(detail.RootDomains) != 1 || detail.RootDomains[0].RootDomain != "tracker.io" {
		t.Fatalf("expected only tracker.io after 14d minute prune, got %+v", detail.RootDomains)
	}
	subs := detail.RootDomains[0].Subdomains
	if len(subs) != 2 {
		t.Fatalf("expected 2 subdomains (big.tracker.io and '*'), got %+v", subs)
	}
	var starBytes int64
	for _, srow := range subs {
		if srow.Host == "*" {
			starBytes = srow.TotalBytes
		}
	}
	if starBytes != 30000 {
		t.Fatalf("expected folded '*' bytes=30000, got %d", starBytes)
	}
}

func TestHistoricalRuleSanitizationOnOpen(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "legacy.db")

	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("initial open: %v", err)
	}
	dev, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{Name: "PC", OS: "windows"})
	if err != nil {
		t.Fatalf("create device: %v", err)
	}
	_ = st.Close()

	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open raw sqlite: %v", err)
	}
	now := time.Now().Unix()
	minTS := now - (now % 60)
	hourTS := now - (now % 3600)
	dirtyRule := `ProcessPathRegex,(?i)^C:\\Users\\zhangsan\\AppData\\Local\\Programs\\antigravity\\`
	if _, err := rawDB.Exec(`
		INSERT INTO traffic_minute_flows (
			device_id, bucket_ts, process_name, process_display, root_domain, service_tag,
			host, egress_node, proxy_group, route_type, inbound_mode, rule,
			up_bytes, down_bytes, conn_count
		) VALUES (?, ?, 'app.exe', 'App', 'googleapis.com', '', 'play.googleapis.com', 'US', 'Proxy', 'PROXY', 'PROXY_PORT', ?, 100, 200, 1)
	`, dev.ID, minTS, dirtyRule); err != nil {
		t.Fatalf("insert dirty minute row: %v", err)
	}
	if _, err := rawDB.Exec(`
		INSERT INTO traffic_hourly_flows (
			device_id, hour_ts, process_name, process_display, root_domain, service_tag,
			host, egress_node, proxy_group, route_type, inbound_mode, rule,
			up_bytes, down_bytes, conn_count
		) VALUES (?, ?, 'app.exe', 'App', 'googleapis.com', '', 'play.googleapis.com', 'US', 'Proxy', 'PROXY', 'PROXY_PORT', ?, 100, 200, 1)
	`, dev.ID, hourTS, dirtyRule); err != nil {
		t.Fatalf("insert dirty hourly row: %v", err)
	}
	_ = rawDB.Close()

	reopened, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("reopen store: %v", err)
	}
	defer reopened.Close()

	nodes, err := reopened.GetNodesAnalytics(ctx, store.AnalyticsFilter{
		From:        hourTS - 60,
		To:          now + 60,
		TZOffsetMin: 480,
	})
	if err != nil {
		t.Fatalf("GetNodesAnalytics: %v", err)
	}
	if len(nodes.Rules) != 1 || nodes.Rules[0].Rule != `ProcessPathRegex,<USER_HOME>/.../antigravity` {
		t.Fatalf("expected sanitized historical rule, got %+v", nodes.Rules)
	}
}

func TestBackupExportAndIdempotentMerge(t *testing.T) {
	ctx := context.Background()
	stA, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open storeA: %v", err)
	}
	defer stA.Close()

	devA, _, err := stA.CreateDevice(ctx, protocol.CreateDeviceRequest{Name: "Laptop A", OS: "windows"})
	if err != nil {
		t.Fatalf("create devA: %v", err)
	}
	if _, err := stA.SaveSettings(ctx, protocol.SettingsPayload{
		MonthlyQuotaGB:   500,
		ResetDay:         5,
		BurstThresholdMB: 250,
	}); err != nil {
		t.Fatalf("save settingsA: %v", err)
	}

	now := time.Now().Unix()
	minTS := now - (now % 60)
	if _, err := stA.IngestBatch(ctx, devA.ID, protocol.IngestBatchRequest{
		BatchID: "b-a-1",
		MinuteTotals: []protocol.MinuteTotalRecord{
			{BucketTS: minTS, ProxyUp: 1000, ProxyDown: 20000, ConnCount: 2, ProxyPortBytes: 21000},
		},
		MinuteFlows: []protocol.FlowRecord{
			{
				BucketTS:       minTS,
				ProcessName:    "app.exe",
				ProcessDisplay: "App",
				RootDomain:     "github.com",
				Host:           "api.github.com",
				EgressNode:     "HK-01",
				ProxyGroup:     "Proxy",
				RouteType:      protocol.RouteProxy,
				InboundMode:    protocol.InboundProxyPort,
				Rule:           `ProcessPathRegex,(?i)^C:\\Users\\user123\\AppData\\Local\\Programs\\antigravity\\`,
				UpBytes:        1000,
				DownBytes:      20000,
				ConnCount:      2,
			},
		},
	}, 480); err != nil {
		t.Fatalf("ingest A: %v", err)
	}

	archive, err := stA.ExportBackup(ctx, "0.2.0")
	if err != nil {
		t.Fatalf("ExportBackup: %v", err)
	}
	if len(archive.Devices) != 1 || len(archive.MinuteTotals) != 1 || len(archive.MinuteFlows) != 1 {
		t.Fatalf("unexpected exported archive sizes: devs=%d totals=%d flows=%d", len(archive.Devices), len(archive.MinuteTotals), len(archive.MinuteFlows))
	}
	if archive.MinuteFlows[0].Rule != `ProcessPathRegex,<USER_HOME>/.../antigravity` {
		t.Fatalf("expected sanitized exported rule, got %q", archive.MinuteFlows[0].Rule)
	}

	stB, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open storeB: %v", err)
	}
	defer stB.Close()

	devB, _, err := stB.CreateDevice(ctx, protocol.CreateDeviceRequest{Name: "Desktop B", OS: "windows"})
	if err != nil {
		t.Fatalf("create devB: %v", err)
	}
	if _, err := stB.IngestBatch(ctx, devB.ID, protocol.IngestBatchRequest{
		BatchID: "b-b-1",
		MinuteTotals: []protocol.MinuteTotalRecord{
			{BucketTS: minTS, ProxyUp: 500, ProxyDown: 5000, ConnCount: 1, ProxyPortBytes: 5500},
		},
	}, 480); err != nil {
		t.Fatalf("ingest B: %v", err)
	}

	imp1, err := stB.ImportBackup(ctx, archive, true)
	if err != nil {
		t.Fatalf("ImportBackup first: %v", err)
	}
	if imp1.DevicesImported != 1 || !imp1.SettingsImported || imp1.MinuteTotalsRows != 1 {
		t.Fatalf("unexpected first import result: %+v", imp1)
	}

	// Re-importing same backup must be idempotent (no double counting).
	imp2, err := stB.ImportBackup(ctx, archive, false)
	if err != nil {
		t.Fatalf("ImportBackup second: %v", err)
	}
	if imp2.DevicesExisting != 1 || imp2.DevicesImported != 0 {
		t.Fatalf("unexpected second import result: %+v", imp2)
	}

	ov, err := stB.GetOverview(ctx, store.AnalyticsFilter{
		DeviceID:    "all",
		Scope:       "all",
		From:        minTS - 60,
		To:          now + 60,
		TZOffsetMin: 480,
	})
	if err != nil {
		t.Fatalf("GetOverview after merge: %v", err)
	}
	if ov.RangeBytes != 26500 {
		t.Fatalf("merged RangeBytes=%d want 26500 (no double counting)", ov.RangeBytes)
	}
	if ov.Quota.MonthlyQuotaGB != 500 {
		t.Fatalf("expected merged MonthlyQuotaGB=500, got %v", ov.Quota.MonthlyQuotaGB)
	}
}

func TestDeviceDashboardURLAndMigration(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "legacy-dev.db")

	// Create a legacy devices table missing the dashboard_url column.
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open raw sqlite: %v", err)
	}
	if _, err := rawDB.Exec(`
		CREATE TABLE devices (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			os TEXT NOT NULL,
			icon TEXT NOT NULL DEFAULT 'monitor',
			token_hash TEXT NOT NULL UNIQUE,
			token_prefix TEXT NOT NULL,
			created_at INTEGER NOT NULL,
			last_seen_at INTEGER NOT NULL DEFAULT 0,
			mihomo_version TEXT NOT NULL DEFAULT '',
			tun_enabled INTEGER NOT NULL DEFAULT 0,
			sniffer_enabled INTEGER NOT NULL DEFAULT 0,
			find_process_mode TEXT NOT NULL DEFAULT '',
			inbound_mode TEXT NOT NULL DEFAULT '',
			live_up_bps INTEGER NOT NULL DEFAULT 0,
			live_down_bps INTEGER NOT NULL DEFAULT 0,
			live_conns INTEGER NOT NULL DEFAULT 0
		);
	`); err != nil {
		t.Fatalf("create legacy devices table: %v", err)
	}
	_ = rawDB.Close()

	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("store.Open legacy DB: %v", err)
	}
	defer st.Close()

	// Invalid scheme must be rejected.
	if _, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{
		Name:         "XSS Probe",
		OS:           "linux",
		DashboardURL: "javascript:alert(1)",
	}); !errors.Is(err, store.ErrInvalidDashboardURL) {
		t.Fatalf("expected ErrInvalidDashboardURL, got %v", err)
	}

	// Valid HTTP/HTTPS dashboard_url persists cleanly.
	dev, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{
		Name:         "Cloud Server",
		OS:           "linux",
		DashboardURL: "https://panel.example.com/ui/",
	})
	if err != nil {
		t.Fatalf("CreateDevice with dashboard_url: %v", err)
	}
	if dev.DashboardURL != "https://panel.example.com/ui/" {
		t.Fatalf("unexpected DashboardURL=%q", dev.DashboardURL)
	}

	updated, err := st.UpdateDevice(ctx, dev.ID, protocol.UpdateDeviceRequest{
		Name:         "Cloud Node",
		OS:           "linux",
		DashboardURL: "http://127.0.0.1:9090/ui",
	})
	if err != nil {
		t.Fatalf("UpdateDevice: %v", err)
	}
	if updated.DashboardURL != "http://127.0.0.1:9090/ui" {
		t.Fatalf("updated DashboardURL=%q", updated.DashboardURL)
	}

	archive, err := st.ExportBackup(ctx, "0.2.0")
	if err != nil {
		t.Fatalf("ExportBackup: %v", err)
	}
	if len(archive.Devices) != 1 || archive.Devices[0].DashboardURL != "http://127.0.0.1:9090/ui" {
		t.Fatalf("backup device missing DashboardURL: %+v", archive.Devices)
	}
}

func TestStorageStatsAndPrune(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "storage_prune.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	dev, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{Name: "Prune-PC", OS: "windows"})
	if err != nil {
		t.Fatalf("CreateDevice: %v", err)
	}

	now := time.Now().Unix()
	oldBucket := ((now - 45*86400) / 60) * 60
	recentBucket := ((now - 2*86400) / 60) * 60

	if _, err := st.IngestBatch(ctx, dev.ID, protocol.IngestBatchRequest{
		BatchID: "old-batch",
		MinuteTotals: []protocol.MinuteTotalRecord{
			{BucketTS: oldBucket, ProxyDown: 2048, ConnCount: 4},
			{BucketTS: recentBucket, ProxyDown: 4096, ConnCount: 8},
		},
		MinuteFlows: []protocol.FlowRecord{
			{
				BucketTS: oldBucket, ProcessName: "chrome.exe", ProcessDisplay: "Chrome",
				RootDomain: "example.com", Host: "www.example.com", EgressNode: "HK",
				ProxyGroup: "Proxy", RouteType: "PROXY", InboundMode: "TUN", DownBytes: 2048, ConnCount: 4,
			},
			{
				BucketTS: recentBucket, ProcessName: "chrome.exe", ProcessDisplay: "Chrome",
				RootDomain: "github.com", Host: "api.github.com", EgressNode: "HK",
				ProxyGroup: "Proxy", RouteType: "PROXY", InboundMode: "TUN", DownBytes: 4096, ConnCount: 8,
			},
		},
	}, 480); err != nil {
		t.Fatalf("IngestBatch: %v", err)
	}

	stats, err := st.GetStorageStats(ctx)
	if err != nil {
		t.Fatalf("GetStorageStats: %v", err)
	}
	if stats.MinuteTotalsRows != 2 || stats.MinuteFlowsRows != 2 || stats.HourlyFlowsRows != 2 || stats.TotalSizeBytes <= 0 {
		t.Fatalf("unexpected initial storage stats: %+v", stats)
	}

	if _, err := st.PruneStorage(ctx, 6, false, false, 480); !errors.Is(err, store.ErrInvalidRetainDays) {
		t.Fatalf("expected ErrInvalidRetainDays for retain_days=6, got %v", err)
	}

	res, err := st.PruneStorage(ctx, 30, true, false, 480)
	if err != nil {
		t.Fatalf("PruneStorage: %v", err)
	}
	if res.DeletedMinuteRows != 2 || res.DeletedHourlyRows != 1 || res.DeletedDailyRows != 1 {
		t.Fatalf("unexpected prune counts: %+v", res)
	}

	afterStats, err := st.GetStorageStats(ctx)
	if err != nil {
		t.Fatalf("GetStorageStats after prune: %v", err)
	}
	if afterStats.MinuteTotalsRows != 1 || afterStats.MinuteFlowsRows != 1 || afterStats.HourlyFlowsRows != 1 {
		t.Fatalf("unexpected remaining rows after prune: %+v", afterStats)
	}
}

func TestTieredCompactionAndUnifiedQueries(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "tiered.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	dev, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{Name: "Tier-PC", OS: "windows"})
	if err != nil {
		t.Fatalf("CreateDevice: %v", err)
	}

	if _, err := st.SaveSettings(ctx, protocol.SettingsPayload{
		MonthlyQuotaGB:      100,
		ResetDay:            1,
		BurstThresholdMB:    100,
		MinuteRetentionDays: 7,
		HourlyRetentionDays: 30,
		NodeMultipliers:     []protocol.NodeMultiplierRule{{Pattern: "HK*", Multiplier: 1.5}},
	}); err != nil {
		t.Fatalf("SaveSettings: %v", err)
	}

	now := time.Now().Unix()
	loc := time.FixedZone("UTC+8", 480*60)
	nowLocal := time.Unix(now, 0).In(loc)
	// Cold bucket: 45 days ago local noon (strictly older than 30d local midnight).
	coldDay := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), 12, 0, 0, 0, loc).AddDate(0, 0, -45)
	coldHour1 := coldDay.Unix()
	coldHour2 := coldDay.Add(3 * time.Hour).Unix()
	// Warm bucket: 10 days ago.
	warmHour := time.Date(nowLocal.Year(), nowLocal.Month(), nowLocal.Day(), 15, 0, 0, 0, loc).AddDate(0, 0, -10).Unix()
	// Hot bucket: 1 hour ago.
	hotMin := ((now - 3600) / 60) * 60

	if _, err := st.IngestBatch(ctx, dev.ID, protocol.IngestBatchRequest{
		BatchID: "tiered-seed-1",
		MinuteTotals: []protocol.MinuteTotalRecord{
			{BucketTS: coldHour1, ProxyDown: 3000, ProxyUp: 500, ConnCount: 3, TunBytes: 3500},
			{BucketTS: warmHour, ProxyDown: 4000, ConnCount: 4, ProxyPortBytes: 4000},
			{BucketTS: hotMin, DirectDown: 2000, ConnCount: 2, TunBytes: 2000},
		},
		MinuteFlows: []protocol.FlowRecord{
			{
				BucketTS: hotMin, ProcessName: "chrome.exe", ProcessDisplay: "Chrome",
				RootDomain: "bilibili.com", Host: "upos.bilivideo.com", EgressNode: "DIRECT",
				ProxyGroup: "DIRECT", RouteType: protocol.RouteDirect, InboundMode: protocol.InboundTUN,
				Rule: "GEOSITE,bilibili", DownBytes: 2000, ConnCount: 2,
			},
		},
		HourlyFlows: []protocol.FlowRecord{
			{
				BucketTS: coldHour1, ProcessName: "chrome.exe", ProcessDisplay: "Chrome",
				RootDomain: "youtube.com", Host: "rr1.googlevideo.com", EgressNode: "HK-01",
				ProxyGroup: "Proxy", RouteType: protocol.RouteProxy, InboundMode: protocol.InboundTUN,
				Rule: "DOMAIN-SUFFIX,googlevideo.com", UpBytes: 500, DownBytes: 2000, ConnCount: 2,
			},
			{
				BucketTS: coldHour2, ProcessName: "chrome.exe", ProcessDisplay: "Chrome",
				RootDomain: "youtube.com", Host: "rr2.googlevideo.com", EgressNode: "HK-01",
				ProxyGroup: "Proxy", RouteType: protocol.RouteProxy, InboundMode: protocol.InboundProxyPort,
				Rule: "DOMAIN-SUFFIX,googlevideo.com", DownBytes: 1000, ConnCount: 1,
			},
			{
				BucketTS: warmHour, ProcessName: "chrome.exe", ProcessDisplay: "Chrome",
				RootDomain: "github.com", Host: "api.github.com", EgressNode: "HK-01",
				ProxyGroup: "Proxy", RouteType: protocol.RouteProxy, InboundMode: protocol.InboundProxyPort,
				Rule: "DOMAIN-SUFFIX,github.com", DownBytes: 4000, ConnCount: 4,
			},
		},
	}, 480); err != nil {
		t.Fatalf("IngestBatch: %v", err)
	}

	filter := store.AnalyticsFilter{
		DeviceID:    dev.ID,
		Scope:       "all",
		From:        coldDay.AddDate(0, 0, -1).Unix(),
		To:          now + 3600,
		TZOffsetMin: 480,
		Interval:    "day",
		GroupBy:     "process",
	}

	appsBefore, err := st.ListApps(ctx, filter)
	if err != nil || len(appsBefore.Items) != 1 {
		t.Fatalf("ListApps before compact: err=%v items=%+v", err, appsBefore.Items)
	}
	domsBefore, err := st.ListDomains(ctx, filter)
	if err != nil {
		t.Fatalf("ListDomains before compact: %v", err)
	}
	nodesBefore, err := st.GetNodesAnalytics(ctx, filter)
	if err != nil {
		t.Fatalf("GetNodesAnalytics before compact: %v", err)
	}
	tsBefore, err := st.GetTimeseries(ctx, filter, "", "")
	if err != nil {
		t.Fatalf("GetTimeseries before compact: %v", err)
	}

	// Run lossless tiered compaction (7d minute, 30d hourly -> cold daily_flows).
	cRes, err := st.CompactStorage(ctx, 7, 30, true, 480)
	if err != nil {
		t.Fatalf("CompactStorage: %v", err)
	}
	if cRes.ArchivedHourlyRows != 2 || cRes.DailyFlowsUpserted != 1 {
		t.Fatalf("expected 2 cold hourly rows folded into 1 daily row, got %+v", cRes)
	}

	appsAfter, err := st.ListApps(ctx, filter)
	if err != nil || len(appsAfter.Items) != 1 {
		t.Fatalf("ListApps after compact: err=%v items=%+v", err, appsAfter.Items)
	}
	if appsAfter.TotalBytes != appsBefore.TotalBytes ||
		appsAfter.Items[0].TunBytes != appsBefore.Items[0].TunBytes ||
		appsAfter.Items[0].ProxyBytes != appsBefore.Items[0].ProxyBytes ||
		appsAfter.Items[0].DirectBytes != appsBefore.Items[0].DirectBytes {
		t.Fatalf("ListApps mismatch across cold compaction: before=%+v after=%+v", appsBefore.Items[0], appsAfter.Items[0])
	}

	ytDetail, err := st.GetAppDetail(ctx, filter, "Chrome")
	if err != nil {
		t.Fatalf("GetAppDetail after compact: %v", err)
	}
	if ytDetail.Summary.TunBytes != appsBefore.Items[0].TunBytes || ytDetail.Summary.TotalBytes != appsBefore.TotalBytes {
		t.Fatalf("GetAppDetail summary mismatch after compact: %+v vs %+v", ytDetail.Summary, appsBefore.Items[0])
	}

	domsAfter, err := st.ListDomains(ctx, filter)
	if err != nil || domsAfter.TotalBytes != domsBefore.TotalBytes {
		t.Fatalf("ListDomains mismatch after compact: err=%v before=%d after=%d", err, domsBefore.TotalBytes, domsAfter.TotalBytes)
	}
	ytDomDetail, err := st.GetDomainDetail(ctx, filter, "youtube.com")
	if err != nil || ytDomDetail.Summary.TotalBytes != 3500 || ytDomDetail.Summary.TunBytes != 2500 {
		t.Fatalf("GetDomainDetail(youtube.com) mismatch after compact: err=%v summary=%+v", err, ytDomDetail.Summary)
	}

	nodesAfter, err := st.GetNodesAnalytics(ctx, filter)
	if err != nil || nodesAfter.TotalBytes != nodesBefore.TotalBytes {
		t.Fatalf("GetNodesAnalytics mismatch after compact: err=%v before=%d after=%d", err, nodesBefore.TotalBytes, nodesAfter.TotalBytes)
	}

	tsAfter, err := st.GetTimeseries(ctx, filter, "", "")
	if err != nil || tsAfter.TotalBytes != tsBefore.TotalBytes {
		t.Fatalf("GetTimeseries mismatch after compact: err=%v before=%d after=%d", err, tsBefore.TotalBytes, tsAfter.TotalBytes)
	}

	// Backup Export + Import must carry compacted DailyFlows faithfully.
	arch, err := st.ExportBackup(ctx, "0.2.0")
	if err != nil {
		t.Fatalf("ExportBackup: %v", err)
	}
	if len(arch.DailyFlows) != 1 || arch.DailyFlows[0].TunBytes != 2500 {
		t.Fatalf("expected 1 exported DailyFlow with TunBytes=2500, got %+v", arch.DailyFlows)
	}

	stRestore, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("open restore store: %v", err)
	}
	defer stRestore.Close()
	imp, err := stRestore.ImportBackup(ctx, arch, true)
	if err != nil {
		t.Fatalf("ImportBackup: %v", err)
	}
	if imp.DailyFlowsRows != 1 {
		t.Fatalf("expected DailyFlowsRows=1 imported, got %+v", imp)
	}
	restoredApps, err := stRestore.ListApps(ctx, filter)
	if err != nil || restoredApps.TotalBytes != appsBefore.TotalBytes {
		t.Fatalf("restored ListApps mismatch: err=%v got=%d want=%d", err, restoredApps.TotalBytes, appsBefore.TotalBytes)
	}
}

func TestResetStoragePreservesDevicesAndSettings(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "reset.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	dev, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{Name: "Keep-PC", OS: "windows"})
	if err != nil {
		t.Fatalf("CreateDevice: %v", err)
	}
	if _, err := st.SaveSettings(ctx, protocol.SettingsPayload{
		MonthlyQuotaGB:      250,
		ResetDay:            15,
		BurstThresholdMB:    150,
		MinuteRetentionDays: 14,
		HourlyRetentionDays: 60,
		NodeMultipliers:     []protocol.NodeMultiplierRule{{Pattern: "JP*", Multiplier: 2.0}},
	}); err != nil {
		t.Fatalf("SaveSettings: %v", err)
	}

	now := time.Now().Unix()
	bucket := (now / 60) * 60
	if _, err := st.IngestBatch(ctx, dev.ID, protocol.IngestBatchRequest{
		BatchID: "reset-seed-1",
		MinuteTotals: []protocol.MinuteTotalRecord{
			{BucketTS: bucket, ProxyDown: 5000, ProxyUp: 1000, ConnCount: 4, TunBytes: 6000},
		},
		MinuteFlows: []protocol.FlowRecord{
			{
				BucketTS: bucket, ProcessName: "chrome.exe", ProcessDisplay: "Chrome",
				RootDomain: "github.com", Host: "github.com", EgressNode: "JP-01",
				ProxyGroup: "Proxy", RouteType: "PROXY", InboundMode: "TUN",
				DownBytes: 5000, UpBytes: 1000, ConnCount: 4,
			},
		},
	}, 480); err != nil {
		t.Fatalf("IngestBatch: %v", err)
	}

	res, err := st.ResetStorage(ctx, true)
	if err != nil {
		t.Fatalf("ResetStorage: %v", err)
	}
	if !res.OK || res.TotalDeletedRows == 0 {
		t.Fatalf("expected non-zero deleted rows after ResetStorage, got %+v", res)
	}

	afterStats, err := st.GetStorageStats(ctx)
	if err != nil {
		t.Fatalf("GetStorageStats after reset: %v", err)
	}
	if afterStats.MinuteTotalsRows != 0 || afterStats.MinuteFlowsRows != 0 ||
		afterStats.HourlyFlowsRows != 0 || afterStats.DailyFlowsRows != 0 ||
		afterStats.DailySummaryRows != 0 || afterStats.IngestBatchesRows != 0 {
		t.Fatalf("expected zero traffic rows after ResetStorage, got %+v", afterStats)
	}

	devs, err := st.ListDevices(ctx, 480, now)
	if err != nil || len(devs) != 1 || devs[0].ID != dev.ID {
		t.Fatalf("expected device %s preserved after ResetStorage, got err=%v devs=%+v", dev.ID, err, devs)
	}
	cfg, err := st.GetSettings(ctx)
	if err != nil || cfg.MonthlyQuotaGB != 250 || cfg.MinuteRetentionDays != 14 || len(cfg.NodeMultipliers) != 1 {
		t.Fatalf("expected settings preserved after ResetStorage, got err=%v cfg=%+v", err, cfg)
	}
}

func TestStatementAndVarianceAnalytics(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	devA, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{Name: "Desktop", OS: "windows"})
	if err != nil {
		t.Fatalf("CreateDevice A: %v", err)
	}
	devB, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{Name: "Router", OS: "linux"})
	if err != nil {
		t.Fatalf("CreateDevice B: %v", err)
	}
	if _, err := st.SaveSettings(ctx, protocol.SettingsPayload{
		MonthlyQuotaGB:      100,
		ResetDay:            1,
		BurstThresholdMB:    200,
		MinuteRetentionDays: 7,
		HourlyRetentionDays: 30,
		NodeMultipliers: []protocol.NodeMultiplierRule{
			{Pattern: "HK-2x*", Multiplier: 2.0},
		},
		DomainAliases: []protocol.DomainAliasRule{
			{Domain: "example-video.test", Label: "Streaming"},
		},
	}); err != nil {
		t.Fatalf("SaveSettings: %v", err)
	}

	now := time.Now().Unix()
	hourNow := now - (now % 3600)
	// Choose a 3-day current window and 3-day previous window using hourly flows
	curTo := hourNow
	curFrom := curTo - 3*86400 + 3600
	prevHour := curFrom - 4*3600

	// Previous period flows on devA: Chrome 2 MiB PROXY, OldDownloader 6 MiB DIRECT
	if _, err := st.IngestBatch(ctx, devA.ID, protocol.IngestBatchRequest{
		BatchID: "stmt-prev-a",
		HourlyFlows: []protocol.FlowRecord{
			{
				BucketTS: prevHour, ProcessName: "chrome.exe", ProcessDisplay: "Chrome",
				RootDomain: "github.com", Host: "github.com", EgressNode: "HK-2x-01",
				ProxyGroup: "DevGroup", RouteType: protocol.RouteProxy, InboundMode: protocol.InboundTUN,
				UpBytes: 500_000, DownBytes: 1_500_000, ConnCount: 10,
			},
			{
				BucketTS: prevHour, ProcessName: "aria2c.exe", ProcessDisplay: "Aria2",
				RootDomain: "cdn.test", Host: "dl.cdn.test", EgressNode: "DIRECT",
				ProxyGroup: "DIRECT", RouteType: protocol.RouteDirect, InboundMode: protocol.InboundTUN,
				UpBytes: 1_000_000, DownBytes: 5_000_000, ConnCount: 20,
			},
		},
	}, 480); err != nil {
		t.Fatalf("IngestBatch prev: %v", err)
	}

	// Current period flows: Chrome grows to 10 MiB PROXY (2x billed = 20 MiB), NewAI enters at 4 MiB on devB
	curHour := curTo - 3600
	if _, err := st.IngestBatch(ctx, devA.ID, protocol.IngestBatchRequest{
		BatchID: "stmt-curr-a",
		HourlyFlows: []protocol.FlowRecord{
			{
				BucketTS: curHour, ProcessName: "chrome.exe", ProcessDisplay: "Chrome",
				RootDomain: "github.com", Host: "github.com", EgressNode: "HK-2x-01",
				ProxyGroup: "DevGroup", RouteType: protocol.RouteProxy, InboundMode: protocol.InboundTUN,
				UpBytes: 2_000_000, DownBytes: 8_000_000, ConnCount: 30,
			},
			{
				BucketTS: curHour, ProcessName: "aria2c.exe", ProcessDisplay: "Aria2",
				RootDomain: "cdn.test", Host: "dl.cdn.test", EgressNode: "DIRECT",
				ProxyGroup: "DIRECT", RouteType: protocol.RouteDirect, InboundMode: protocol.InboundTUN,
				UpBytes: 500_000, DownBytes: 1_500_000, ConnCount: 8,
			},
		},
	}, 480); err != nil {
		t.Fatalf("IngestBatch curr A: %v", err)
	}
	if _, err := st.IngestBatch(ctx, devB.ID, protocol.IngestBatchRequest{
		BatchID: "stmt-curr-b",
		HourlyFlows: []protocol.FlowRecord{
			{
				BucketTS: curHour, ProcessName: "cursor.exe", ProcessDisplay: "Cursor",
				RootDomain: "example-video.test", Host: "api.example-video.test", EgressNode: "US-1x-01",
				ProxyGroup: "AIGroup", RouteType: protocol.RouteProxy, InboundMode: protocol.InboundProxyPort,
				UpBytes: 1_000_000, DownBytes: 3_000_000, ConnCount: 12,
			},
		},
	}, 480); err != nil {
		t.Fatalf("IngestBatch curr B: %v", err)
	}

	stmt, err := st.GetStatement(ctx, store.AnalyticsFilter{
		DeviceID:    "all",
		Scope:       "all",
		From:        curFrom,
		To:          curTo,
		TZOffsetMin: 480,
		Interval:    "hour",
	})
	if err != nil {
		t.Fatalf("GetStatement: %v", err)
	}

	// Current totals: Chrome 10M (PROXY 2x -> 20M) + Aria2 2M (DIRECT) + Cursor 4M (PROXY 1x -> 4M) = 16M raw, 24M billed
	if stmt.KPI.TotalBytes != 16_000_000 {
		t.Fatalf("expected TotalBytes=16000000, got %d", stmt.KPI.TotalBytes)
	}
	if stmt.KPI.ProxyBytes != 14_000_000 || stmt.KPI.BilledBytes != 24_000_000 {
		t.Fatalf("unexpected proxy/billed: proxy=%d billed=%d", stmt.KPI.ProxyBytes, stmt.KPI.BilledBytes)
	}
	if stmt.KPI.MultiplierImpactBytes != 10_000_000 {
		t.Fatalf("expected MultiplierImpactBytes=10000000, got %d", stmt.KPI.MultiplierImpactBytes)
	}
	if !stmt.KPI.HasPrevData || stmt.KPI.PrevTotalBytes != 8_000_000 {
		t.Fatalf("expected HasPrevData=true PrevTotalBytes=8000000, got %+v", stmt.KPI)
	}
	if len(stmt.DailyLedger) < 3 {
		t.Fatalf("expected >= 3 continuous days in DailyLedger, got %d", len(stmt.DailyLedger))
	}
	if len(stmt.ProxyGroups) < 3 {
		t.Fatalf("expected 3 proxy groups (DevGroup, AIGroup, DIRECT), got %+v", stmt.ProxyGroups)
	}
	if len(stmt.Variance.AppIncreases) < 2 || len(stmt.Variance.AppDecreases) != 1 || len(stmt.Variance.NewApps) != 1 {
		t.Fatalf("unexpected App variance: %+v", stmt.Variance)
	}
	if stmt.Variance.NewApps[0].Name != "Cursor" || stmt.Variance.AppDecreases[0].Name != "Aria2" {
		t.Fatalf("unexpected NewApps/Decreases order: %+v", stmt.Variance)
	}
	if !stmt.TimeProfile.HasHourlyProfile || len(stmt.TimeProfile.HourlyBytes) != 24 || len(stmt.TimeProfile.WeekdayBytes) != 7 {
		t.Fatalf("expected valid hourly/weekday time profile, got %+v", stmt.TimeProfile)
	}
	if len(stmt.DeviceLedger) != 2 {
		t.Fatalf("expected 2 devices in DeviceLedger, got %d", len(stmt.DeviceLedger))
	}

	// Zero previous period safety check
	stmtEmptyPrev, err := st.GetStatement(ctx, store.AnalyticsFilter{
		DeviceID:    "all",
		Scope:       "all",
		From:        prevHour - 3600,
		To:          prevHour + 3600,
		TZOffsetMin: 480,
		Interval:    "hour",
	})
	if err != nil {
		t.Fatalf("GetStatement zero-prev: %v", err)
	}
	if stmtEmptyPrev.KPI.HasPrevData || stmtEmptyPrev.KPI.TotalDeltaPct != 0 {
		t.Fatalf("expected HasPrevData=false and TotalDeltaPct=0, got %+v", stmtEmptyPrev.KPI)
	}
}

func TestAlertsDetection(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "alerts.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	devActive, _, err := st.CreateDevice(ctx, protocol.CreateDeviceRequest{Name: "Desktop-Offline", OS: "windows"})
	if err != nil {
		t.Fatalf("CreateDevice active: %v", err)
	}
	_, _, err = st.CreateDevice(ctx, protocol.CreateDeviceRequest{Name: "NeverSeen-Laptop", OS: "darwin"})
	if err != nil {
		t.Fatalf("CreateDevice never-seen: %v", err)
	}

	if _, err := st.SaveSettings(ctx, protocol.SettingsPayload{
		MonthlyQuotaGB:      1, // 1 GB quota to trigger critical >= 95%
		ResetDay:            1,
		BurstThresholdMB:    100, // 100 MiB threshold
		MinuteRetentionDays: 7,
		HourlyRetentionDays: 30,
	}); err != nil {
		t.Fatalf("SaveSettings: %v", err)
	}

	now := time.Now().Unix()
	hourNow := now - (now % 3600)
	baseHour := hourNow - 48*3600

	// Baseline hour (10 MiB) + recent 24h spike (~1.0 GiB => triggers both burst_spike critical & quota_warning critical)
	if _, err := st.IngestBatch(ctx, devActive.ID, protocol.IngestBatchRequest{
		BatchID: "alerts-seed-1",
		DeviceMeta: protocol.DeviceRuntimeMeta{
			OS:             "windows",
			TunEnabled:     true,
			SnifferEnabled: false,
		},
		HourlyFlows: []protocol.FlowRecord{
			{
				BucketTS: baseHour, ProcessName: "chrome.exe", ProcessDisplay: "Chrome",
				RootDomain: "github.com", Host: "github.com", EgressNode: "HK-01",
				ProxyGroup: "Proxy", RouteType: protocol.RouteProxy, InboundMode: protocol.InboundTUN,
				UpBytes: 2 * 1024 * 1024, DownBytes: 8 * 1024 * 1024, ConnCount: 10,
			},
			{
				BucketTS: hourNow - 3600, ProcessName: "steam.exe", ProcessDisplay: "Steam",
				RootDomain: "steamcontent.com", Host: "dl.steamcontent.com", EgressNode: "HK-01",
				ProxyGroup: "Proxy", RouteType: protocol.RouteProxy, InboundMode: protocol.InboundTUN,
				UpBytes: 50 * 1024 * 1024, DownBytes: 980 * 1024 * 1024, ConnCount: 80,
			},
		},
	}, 480); err != nil {
		t.Fatalf("IngestBatch: %v", err)
	}

	// Simulate devActive offline for 25 minutes (1500s) and NeverSeen-Laptop untouched (last_seen_at = 0)
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer rawDB.Close()
	if _, err := rawDB.ExecContext(ctx, `UPDATE devices SET last_seen_at = ?, tun_enabled = 1, sniffer_enabled = 0 WHERE id = ?`, now-1500, devActive.ID); err != nil {
		t.Fatalf("update last_seen_at: %v", err)
	}

	alerts, err := st.GetAlerts(ctx, 480, 30)
	if err != nil {
		t.Fatalf("GetAlerts: %v", err)
	}

	var hasBurst, hasQuota, hasOffline, hasDiag, alertedNeverSeen bool
	for _, it := range alerts.Items {
		switch it.Kind {
		case "burst_spike":
			if it.ProcessDisplay == "Steam" && it.Severity == "critical" {
				hasBurst = true
			}
		case "quota_warning":
			if it.Severity == "critical" && it.UsedPercent >= 95 {
				hasQuota = true
			}
		case "device_offline":
			if it.DeviceID == devActive.ID {
				hasOffline = true
			} else {
				alertedNeverSeen = true
			}
		case "diagnostic":
			if it.Code == "TUN_SNIFFER_OFF" && it.DeviceID == devActive.ID {
				hasDiag = true
			}
		}
	}
	if !hasBurst || !hasQuota || !hasOffline || !hasDiag {
		t.Fatalf("missing expected alerts: burst=%v quota=%v offline=%v diag=%v; got %+v", hasBurst, hasQuota, hasOffline, hasDiag, alerts.Items)
	}
	if alertedNeverSeen {
		t.Fatalf("never-seen device should not emit device_offline alert")
	}
}
