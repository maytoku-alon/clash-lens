package buffer_test

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"clash-lens/agent/internal/buffer"
	"clash-lens/pkg/protocol"
)

func TestOfflineBufferLifecycle(t *testing.T) {
	ctx := context.Background()
	q, err := buffer.Open(":memory:")
	if err != nil {
		t.Fatalf("open buffer: %v", err)
	}
	defer q.Close()

	b1 := protocol.IngestBatchRequest{
		BatchID: "batch-1",
		MinuteTotals: []protocol.MinuteTotalRecord{
			{BucketTS: 1700000040, ProxyDown: 12345},
		},
	}
	if err := q.Enqueue(ctx, b1); err != nil {
		t.Fatalf("enqueue: %v", err)
	}
	cnt, err := q.Count(ctx)
	if err != nil || cnt != 1 {
		t.Fatalf("count=%d err=%v", cnt, err)
	}

	items, err := q.Peek(ctx, 5)
	if err != nil || len(items) != 1 || items[0].BatchID != "batch-1" {
		t.Fatalf("peek: %+v err=%v", items, err)
	}

	if err := q.Ack(ctx, "batch-1"); err != nil {
		t.Fatalf("ack: %v", err)
	}
	cnt, _ = q.Count(ctx)
	if cnt != 0 {
		t.Fatalf("expected 0 remaining after ack, got %d", cnt)
	}
}

func TestOfflineBufferWALBounded(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "buffer.db")
	walPath := dbPath + "-wal"

	q, err := buffer.Open(dbPath)
	if err != nil {
		t.Fatalf("open buffer: %v", err)
	}

	for i := 0; i < 150; i++ {
		b := protocol.IngestBatchRequest{
			BatchID: fmt.Sprintf("batch-%03d", i),
			MinuteTotals: []protocol.MinuteTotalRecord{
				{BucketTS: int64(1700000000 + i*60), ProxyDown: 1024 * int64(i+1)},
			},
			MinuteFlows: []protocol.FlowRecord{
				{
					BucketTS: int64(1700000000 + i*60), ProcessName: "chrome.exe", ProcessDisplay: "Chrome",
					RootDomain: "github.com", Host: "api.github.com", EgressNode: "HK-01",
					ProxyGroup: "Proxy", RouteType: protocol.RouteProxy, InboundMode: protocol.InboundTUN,
					UpBytes: 512, DownBytes: 4096, ConnCount: 2,
				},
			},
		}
		if err := q.Enqueue(ctx, b); err != nil {
			t.Fatalf("enqueue %d: %v", i, err)
		}
		items, err := q.Peek(ctx, 1)
		if err != nil || len(items) != 1 {
			t.Fatalf("peek %d: len=%d err=%v", i, len(items), err)
		}
		if err := q.Ack(ctx, items[0].BatchID); err != nil {
			t.Fatalf("ack %d: %v", i, err)
		}
		if i == 127 {
			if fi, err := os.Stat(walPath); err == nil && fi.Size() != 0 {
				t.Fatalf("expected truncated WAL after 128 acks, got %d bytes", fi.Size())
			}
		}
	}

	if fi, err := os.Stat(walPath); err == nil && fi.Size() > 512*1024 {
		t.Fatalf("WAL exceeded 512 KiB bound: %d bytes", fi.Size())
	}

	if err := q.Close(); err != nil {
		t.Fatalf("close buffer: %v", err)
	}
	if fi, err := os.Stat(walPath); err == nil && fi.Size() != 0 {
		t.Fatalf("expected WAL absent or 0 bytes after Close, got %d bytes", fi.Size())
	}
}
