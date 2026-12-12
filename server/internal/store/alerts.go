package store

import (
	"context"
	"fmt"
	"sort"
	"time"

	"clash-lens/pkg/protocol"
)

func severityRank(sev string) int {
	switch sev {
	case "critical":
		return 0
	case "warning":
		return 1
	default:
		return 2
	}
}

// GetAlerts evaluates recent hourly burst spikes, monthly quota usage/projections,
// recently disconnected devices, and runtime configuration diagnostics.
func (s *Store) GetAlerts(ctx context.Context, tzOffsetMin int, onlineThresholdSec int64) (protocol.AlertsResponse, error) {
	now := time.Now().Unix()
	if onlineThresholdSec <= 0 {
		onlineThresholdSec = 30
	}

	settings, err := s.GetSettings(ctx)
	if err != nil {
		return protocol.AlertsResponse{}, err
	}
	burstMB := settings.BurstThresholdMB
	if burstMB <= 0 {
		burstMB = 200
	}
	thresholdBytes := burstMB * 1024 * 1024

	devs, err := s.ListDevices(ctx, tzOffsetMin, onlineThresholdSec)
	if err != nil {
		return protocol.AlertsResponse{}, err
	}
	devNames := make(map[string]string, len(devs))
	for _, d := range devs {
		devNames[d.ID] = d.Name
	}

	items := make([]protocol.AlertItem, 0)

	// 1. Burst Spikes over the past 24 hours from traffic_hourly_flows
	cutoff24h := now - 86400
	baselineStart := now - 7*86400

	baseAvgByDev := make(map[string]float64)
	baseRows, err := s.db.QueryContext(ctx, `
		SELECT device_id, AVG(h_tot)
		FROM (
			SELECT device_id, hour_ts, SUM(up_bytes + down_bytes) AS h_tot
			FROM traffic_hourly_flows
			WHERE hour_ts >= ? AND hour_ts < ?
			GROUP BY device_id, hour_ts
		)
		GROUP BY device_id
	`, baselineStart, cutoff24h)
	if err == nil {
		for baseRows.Next() {
			var devID string
			var avgH float64
			if scanErr := baseRows.Scan(&devID, &avgH); scanErr == nil {
				baseAvgByDev[devID] = avgH
			}
		}
		baseRows.Close()
	}

	spikeRows, err := s.db.QueryContext(ctx, `
		SELECT hour_ts, device_id, process_display, SUM(up_bytes + down_bytes) AS tot_b
		FROM traffic_hourly_flows
		WHERE hour_ts >= ?
		GROUP BY hour_ts, device_id, process_display
		HAVING tot_b >= ?
		ORDER BY tot_b DESC
		LIMIT 8
	`, cutoff24h, thresholdBytes)
	if err != nil {
		return protocol.AlertsResponse{}, err
	}
	type rawSpike struct {
		hourTS   int64
		devID    string
		proc     string
		totBytes int64
	}
	var spikes []rawSpike
	for spikeRows.Next() {
		var sp rawSpike
		if err := spikeRows.Scan(&sp.hourTS, &sp.devID, &sp.proc, &sp.totBytes); err != nil {
			spikeRows.Close()
			return protocol.AlertsResponse{}, err
		}
		spikes = append(spikes, sp)
	}
	if err := spikeRows.Err(); err != nil {
		spikeRows.Close()
		return protocol.AlertsResponse{}, err
	}
	spikeRows.Close()

	for _, sp := range spikes {
		devName := devNames[sp.devID]
		if devName == "" {
			devName = sp.devID
		}
		var topDom, topTag string
		_ = s.db.QueryRowContext(ctx, `
			SELECT root_domain, MAX(service_tag)
			FROM traffic_hourly_flows
			WHERE hour_ts = ? AND device_id = ? AND process_display = ?
			GROUP BY root_domain
			ORDER BY SUM(up_bytes + down_bytes) DESC
			LIMIT 1
		`, sp.hourTS, sp.devID, sp.proc).Scan(&topDom, &topTag)
		topTag = resolveServiceTag(topDom, topTag, settings.DomainAliases)

		ratio := 0.0
		if avgH := baseAvgByDev[sp.devID]; avgH > 0 {
			ratio = float64(sp.totBytes) / avgH
		}
		sev := "warning"
		if sp.totBytes >= thresholdBytes*2 || ratio >= 5.0 {
			sev = "critical"
		}
		items = append(items, protocol.AlertItem{
			ID:             fmt.Sprintf("burst:%s:%d:%s", sp.devID, sp.hourTS, sp.proc),
			Kind:           "burst_spike",
			Severity:       sev,
			Title:          fmt.Sprintf("%s 突发流量", sp.proc),
			Message:        fmt.Sprintf("设备「%s」单小时消耗 %d MB（阈值 %d MB）", devName, sp.totBytes/(1024*1024), burstMB),
			Timestamp:      sp.hourTS,
			DeviceID:       sp.devID,
			DeviceName:     devName,
			ProcessDisplay: sp.proc,
			RootDomain:     topDom,
			ServiceTag:     topTag,
			BucketTS:       sp.hourTS,
			Bytes:          sp.totBytes,
			ThresholdBytes: thresholdBytes,
			BaselineRatio:  ratio,
		})
	}

	// 2. Monthly Quota Warnings
	quota, err := s.computeQuota(ctx, "all", tzOffsetMin, now, settings)
	if err != nil {
		return protocol.AlertsResponse{}, err
	}
	_, _, elapsedDays, _, _, _ := quotaCycleBounds(now, tzOffsetMin, settings.ResetDay)
	if quota.Enabled {
		switch {
		case quota.UsedPercent >= 95:
			items = append(items, protocol.AlertItem{
				ID:          fmt.Sprintf("quota:%s:95", quota.CycleStartLabel),
				Kind:        "quota_warning",
				Severity:    "critical",
				Title:       "月度配额即将耗尽",
				Message:     fmt.Sprintf("本周期计费流量已使用 %.1f%%（预测 %.1f / %.0f GB）", quota.UsedPercent, quota.ProjectedGB, quota.MonthlyQuotaGB),
				Timestamp:   now,
				UsedPercent:   quota.UsedPercent,
				ProjectedGB:   quota.ProjectedGB,
				QuotaGB:       quota.MonthlyQuotaGB,
				DaysRemaining: quota.DaysRemaining,
			})
		case quota.UsedPercent >= 80:
			items = append(items, protocol.AlertItem{
				ID:            fmt.Sprintf("quota:%s:80", quota.CycleStartLabel),
				Kind:          "quota_warning",
				Severity:      "warning",
				Title:         "月度配额使用已超 80%",
				Message:       fmt.Sprintf("本周期计费流量已使用 %.1f%%（剩余 %d 天）", quota.UsedPercent, quota.DaysRemaining),
				Timestamp:     now,
				UsedPercent:   quota.UsedPercent,
				ProjectedGB:   quota.ProjectedGB,
				QuotaGB:       quota.MonthlyQuotaGB,
				DaysRemaining: quota.DaysRemaining,
			})
		case quota.ProjectedGB > quota.MonthlyQuotaGB*1.10 && elapsedDays >= 3:
			items = append(items, protocol.AlertItem{
				ID:            fmt.Sprintf("quota:%s:projected", quota.CycleStartLabel),
				Kind:          "quota_warning",
				Severity:      "warning",
				Title:         "月末流量预计超额",
				Message:       fmt.Sprintf("按当前日均速率，月末预计消耗 %.1f GB（超出 %.0f GB 配额）", quota.ProjectedGB, quota.MonthlyQuotaGB),
				Timestamp:     now,
				UsedPercent:   quota.UsedPercent,
				ProjectedGB:   quota.ProjectedGB,
				QuotaGB:       quota.MonthlyQuotaGB,
				DaysRemaining: quota.DaysRemaining,
			})
		}
	}

	// 3. Recently Disconnected Devices (offline >= 15 min and <= 7 days, never alert on never-seen devices)
	for _, d := range devs {
		if d.LastSeenAt <= 0 {
			continue
		}
		offlineSec := now - d.LastSeenAt
		if offlineSec >= 900 && offlineSec <= 7*86400 {
			items = append(items, protocol.AlertItem{
				ID:         fmt.Sprintf("offline:%s:%d", d.ID, d.LastSeenAt),
				Kind:       "device_offline",
				Severity:   "warning",
				Title:      fmt.Sprintf("设备「%s」已离线", d.Name),
				Message:    fmt.Sprintf("最近心跳距今 %d 分钟，请检查采集端与网络状态", offlineSec/60),
				Timestamp:  d.LastSeenAt,
				DeviceID:   d.ID,
				DeviceName: d.Name,
				OfflineSec: offlineSec,
			})
		}
	}

	// 4. Configuration Diagnostics (TUN enabled without Sniffer)
	for _, d := range devs {
		if d.TunEnabled && !d.SnifferEnabled {
			ts := d.LastSeenAt
			if ts <= 0 {
				ts = d.CreatedAt
			}
			items = append(items, protocol.AlertItem{
				ID:         fmt.Sprintf("diag:TUN_SNIFFER_OFF:%s", d.ID),
				Kind:       "diagnostic",
				Severity:   "info",
				Title:      "TUN 已开启但未启用域名嗅探",
				Message:    fmt.Sprintf("设备「%s」未开启 Clash Sniffer，部分直连 IP 可能无法还原域名", d.Name),
				Timestamp:  ts,
				DeviceID:   d.ID,
				DeviceName: d.Name,
				Code:       "TUN_SNIFFER_OFF",
			})
		}
	}

	sort.Slice(items, func(i, j int) bool {
		ri, rj := severityRank(items[i].Severity), severityRank(items[j].Severity)
		if ri != rj {
			return ri < rj
		}
		return items[i].Timestamp > items[j].Timestamp
	})

	resp := protocol.AlertsResponse{
		Items:            items,
		BurstThresholdMB: burstMB,
		GeneratedAt:      now,
	}
	for _, it := range items {
		switch it.Severity {
		case "critical":
			resp.CriticalCount++
		case "warning":
			resp.WarningCount++
		default:
			resp.InfoCount++
		}
	}
	return resp, nil
}
