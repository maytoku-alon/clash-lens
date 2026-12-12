package store

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"clash-lens/pkg/protocol"
)

func calcDeltaPct(curr, prev int64) float64 {
	if prev <= 0 {
		return 0
	}
	return float64(curr-prev) * 100.0 / float64(prev)
}

func billedForRoute(route string, rawBytes int64, egressNode string, rules []protocol.NodeMultiplierRule) int64 {
	if route != protocol.RouteProxy {
		return 0
	}
	mult := matchMultiplier(egressNode, rules)
	return int64(math.Round(float64(rawBytes) * mult))
}

func enumerateLocalDates(fromTS, toTS int64, tzOffsetMin int) []string {
	loc := fixedLoc(tzOffsetMin)
	start := time.Unix(fromTS, 0).In(loc)
	end := time.Unix(toTS, 0).In(loc)
	startDay := time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, loc)
	endDay := time.Date(end.Year(), end.Month(), end.Day(), 0, 0, 0, 0, loc)
	if endDay.Before(startDay) {
		endDay = startDay
	}
	days := make([]string, 0, 32)
	for cur := startDay; !cur.After(endDay) && len(days) < 400; cur = cur.AddDate(0, 0, 1) {
		days = append(days, cur.Format("2006-01-02"))
	}
	if len(days) == 0 {
		days = append(days, startDay.Format("2006-01-02"))
	}
	return days
}

// GetStatement produces a financial-grade traffic ledger, period-over-period variance attribution,
// billing reconciliation, and usage rhythm profile for the selected range.
func (s *Store) GetStatement(ctx context.Context, rawFilter AnalyticsFilter) (protocol.StatementResponse, error) {
	now := time.Now().Unix()
	f := normalizeFilter(rawFilter, now)
	settings, err := s.GetSettings(ctx)
	if err != nil {
		return protocol.StatementResponse{}, err
	}

	devs, err := s.ListDevices(ctx, f.TZOffsetMin, f.OnlineThresholdSec)
	if err != nil {
		return protocol.StatementResponse{}, err
	}
	devMap := make(map[string]protocol.DeviceInfo, len(devs))
	deviceLabel := "ALL"
	for _, d := range devs {
		devMap[d.ID] = d
		if f.DeviceID != "" && f.DeviceID != "all" && d.ID == f.DeviceID {
			deviceLabel = d.Name
		}
	}
	if f.DeviceID != "" && f.DeviceID != "all" && deviceLabel == "ALL" {
		deviceLabel = f.DeviceID
	}

	span := f.To - f.From
	if span < 3600 {
		span = 3600
	}
	prevFilter := f
	prevFilter.To = f.From - 1
	prevFilter.From = prevFilter.To - span

	dates := enumerateLocalDates(f.From, f.To, f.TZOffsetMin)
	periodStart := dates[0]
	periodEnd := dates[len(dates)-1]
	prevStart := formatDayDate(prevFilter.From, f.TZOffsetMin)
	prevEnd := formatDayDate(prevFilter.To, f.TZOffsetMin)

	stmtNo := fmt.Sprintf("CL-%s-%dD", strings.ReplaceAll(periodEnd, "-", ""), len(dates))
	tzSec := int64(f.TZOffsetMin * 60)

	out := protocol.StatementResponse{
		Meta: protocol.StatementMeta{
			StatementNo:         stmtNo,
			PeriodStart:         periodStart,
			PeriodEnd:           periodEnd,
			PeriodDays:          len(dates),
			PrevStart:           prevStart,
			PrevEnd:             prevEnd,
			DeviceScopeLabel:    deviceLabel,
			Scope:               strings.ToLower(f.Scope),
			MultiplierRuleCount: len(settings.NodeMultipliers),
			GeneratedAt:         now,
		},
		DailyLedger: make([]protocol.StatementDailyRow, 0, len(dates)),
		Variance: protocol.StatementVariance{
			AppIncreases:    []protocol.StatementVarianceItem{},
			AppDecreases:    []protocol.StatementVarianceItem{},
			NewApps:         []protocol.StatementVarianceItem{},
			DomainIncreases: []protocol.StatementVarianceItem{},
			DomainDecreases: []protocol.StatementVarianceItem{},
			NewDomains:      []protocol.StatementVarianceItem{},
		},
		BillingLedger: []protocol.StatementBillingRow{},
		ProxyGroups:   []protocol.StatementGroupRow{},
		AppLedger:     []protocol.StatementConsumerRow{},
		DomainLedger:  []protocol.StatementConsumerRow{},
		DeviceLedger:  []protocol.StatementDeviceRow{},
		TimeProfile: protocol.StatementTimeProfile{
			HourlyBytes:  make([]int64, 24),
			WeekdayBytes: make([]int64, 7),
		},
	}

	src := buildFlowSource(f, now, settings.MinuteRetentionDays, "", "")
	prevSrc := buildFlowSource(prevFilter, now, settings.MinuteRetentionDays, "", "")

	// 1. Daily Ledger (current period)
	dailyMap := make(map[string]*protocol.StatementDailyRow, len(dates))
	for _, d := range dates {
		dailyMap[d] = &protocol.StatementDailyRow{Date: d}
	}

	dayQ := fmt.Sprintf(`
		SELECT date(ts + ?, 'unixepoch') AS d_str, egress_node, route_type,
		       SUM(up_bytes), SUM(down_bytes), SUM(conn_count)
		FROM %s
		GROUP BY d_str, egress_node, route_type
	`, src.Subquery)
	dayArgs := append([]any{tzSec}, src.Args...)
	dRows, err := s.db.QueryContext(ctx, dayQ, dayArgs...)
	if err != nil {
		return out, err
	}
	for dRows.Next() {
		var dStr, egress, route string
		var upB, downB, conns int64
		if err := dRows.Scan(&dStr, &egress, &route, &upB, &downB, &conns); err != nil {
			dRows.Close()
			return out, err
		}
		tot := upB + downB
		out.KPI.UpBytes += upB
		out.KPI.DownBytes += downB
		out.KPI.TotalConns += conns

		row := dailyMap[dStr]
		if row == nil {
			continue
		}
		row.UpBytes += upB
		row.DownBytes += downB
		row.ConnCount += conns
		row.TotalBytes += tot

		switch route {
		case protocol.RouteProxy:
			row.ProxyBytes += tot
			billed := billedForRoute(route, tot, egress, settings.NodeMultipliers)
			row.BilledBytes += billed
			out.KPI.ProxyBytes += tot
			out.KPI.BilledBytes += billed
		case protocol.RouteDirect:
			row.DirectBytes += tot
			out.KPI.DirectBytes += tot
		case protocol.RouteReject:
			out.KPI.RejectBytes += tot
		default:
			row.DirectBytes += tot
			out.KPI.DirectBytes += tot
		}
		out.KPI.TotalBytes += tot
	}
	if err := dRows.Err(); err != nil {
		dRows.Close()
		return out, err
	}
	dRows.Close()

	var cumBilled int64
	loc := fixedLoc(f.TZOffsetMin)
	weekdayTotals := make([]int64, 7)
	weekdayCounts := make([]int64, 7)
	for _, dStr := range dates {
		row := dailyMap[dStr]
		cumBilled += row.BilledBytes
		row.CumBilledBytes = cumBilled
		out.DailyLedger = append(out.DailyLedger, *row)

		if row.TotalBytes > 0 {
			out.KPI.ActiveDays++
		}
		if row.TotalBytes > out.KPI.PeakDayBytes {
			out.KPI.PeakDayBytes = row.TotalBytes
			out.KPI.PeakDayDate = row.Date
		}
		if parsed, parseErr := time.ParseInLocation("2006-01-02", dStr, loc); parseErr == nil {
			wd := (int(parsed.Weekday()) + 6) % 7 // Mon=0 .. Sun=6
			weekdayTotals[wd] += row.TotalBytes
			weekdayCounts[wd]++
		}
	}

	// Weekday profile averages
	copy(out.TimeProfile.WeekdayBytes, weekdayTotals)
	var wdSum, wdDays, weSum, weDays int64
	for wd := 0; wd < 7; wd++ {
		if wd < 5 {
			wdSum += weekdayTotals[wd]
			wdDays += weekdayCounts[wd]
		} else {
			weSum += weekdayTotals[wd]
			weDays += weekdayCounts[wd]
		}
	}
	if wdDays > 0 {
		out.TimeProfile.WeekdayAvgBytes = wdSum / wdDays
	}
	if weDays > 0 {
		out.TimeProfile.WeekendAvgBytes = weSum / weDays
	}

	// 2. Previous period totals for KPI comparison
	prevTotQ := fmt.Sprintf(`
		SELECT egress_node, route_type, SUM(up_bytes + down_bytes)
		FROM %s
		GROUP BY egress_node, route_type
	`, prevSrc.Subquery)
	pRows, err := s.db.QueryContext(ctx, prevTotQ, prevSrc.Args...)
	if err != nil {
		return out, err
	}
	for pRows.Next() {
		var egress, route string
		var tot int64
		if err := pRows.Scan(&egress, &route, &tot); err != nil {
			pRows.Close()
			return out, err
		}
		out.KPI.PrevTotalBytes += tot
		switch route {
		case protocol.RouteProxy:
			out.KPI.PrevProxyBytes += tot
			out.KPI.PrevBilledBytes += billedForRoute(route, tot, egress, settings.NodeMultipliers)
		case protocol.RouteDirect:
			out.KPI.PrevDirectBytes += tot
		}
	}
	if err := pRows.Err(); err != nil {
		pRows.Close()
		return out, err
	}
	pRows.Close()

	out.KPI.HasPrevData = out.KPI.PrevTotalBytes > 0
	out.KPI.TotalDeltaPct = calcDeltaPct(out.KPI.TotalBytes, out.KPI.PrevTotalBytes)
	out.KPI.ProxyDeltaPct = calcDeltaPct(out.KPI.ProxyBytes, out.KPI.PrevProxyBytes)
	out.KPI.DirectDeltaPct = calcDeltaPct(out.KPI.DirectBytes, out.KPI.PrevDirectBytes)
	out.KPI.BilledDeltaPct = calcDeltaPct(out.KPI.BilledBytes, out.KPI.PrevBilledBytes)
	out.KPI.MultiplierImpactBytes = out.KPI.BilledBytes - out.KPI.ProxyBytes
	if out.KPI.ProxyBytes > 0 {
		out.KPI.EffectiveMultiplier = float64(out.KPI.BilledBytes) / float64(out.KPI.ProxyBytes)
	} else {
		out.KPI.EffectiveMultiplier = 1.0
	}
	out.KPI.DirectSavingsPct = calcSharePct(out.KPI.DirectBytes, out.KPI.TotalBytes)
	if len(dates) > 0 {
		out.KPI.DailyAvgBytes = out.KPI.TotalBytes / int64(len(dates))
		out.KPI.DailyAvgBilled = out.KPI.BilledBytes / int64(len(dates))
	}
	out.KPI.PeakDaySharePct = calcSharePct(out.KPI.PeakDayBytes, out.KPI.TotalBytes)

	// 3. Billing Ledger (Nodes) & Proxy Groups
	nodeQ := fmt.Sprintf(`
		SELECT egress_node, MAX(proxy_group), route_type,
		       SUM(up_bytes), SUM(down_bytes), SUM(up_bytes + down_bytes) AS tot_b, SUM(conn_count)
		FROM %s
		GROUP BY egress_node, route_type
		ORDER BY tot_b DESC
	`, src.Subquery)
	nRows, err := s.db.QueryContext(ctx, nodeQ, src.Args...)
	if err != nil {
		return out, err
	}
	type groupAgg struct {
		raw    int64
		billed int64
		nodes  map[string]struct{}
	}
	groupMap := make(map[string]*groupAgg)
	billingAll := make([]protocol.StatementBillingRow, 0)
	for nRows.Next() {
		var row protocol.StatementBillingRow
		if err := nRows.Scan(&row.EgressNode, &row.ProxyGroup, &row.RouteType, &row.UpBytes, &row.DownBytes, &row.RawBytes, &row.ConnCount); err != nil {
			nRows.Close()
			return out, err
		}
		if row.RouteType == protocol.RouteProxy {
			row.Multiplier = matchMultiplier(row.EgressNode, settings.NodeMultipliers)
			row.BilledBytes = int64(math.Round(float64(row.RawBytes) * row.Multiplier))
		} else {
			row.Multiplier = 1.0
			row.BilledBytes = 0
		}
		row.RawSharePct = calcSharePct(row.RawBytes, out.KPI.TotalBytes)
		row.BilledSharePct = calcSharePct(row.BilledBytes, out.KPI.BilledBytes)
		billingAll = append(billingAll, row)

		grpName := strings.TrimSpace(row.ProxyGroup)
		if grpName == "" {
			switch row.RouteType {
			case protocol.RouteDirect:
				grpName = "DIRECT"
			case protocol.RouteReject:
				grpName = "REJECT"
			default:
				grpName = "(Unassigned)"
			}
		}
		ga := groupMap[grpName]
		if ga == nil {
			ga = &groupAgg{nodes: make(map[string]struct{})}
			groupMap[grpName] = ga
		}
		ga.raw += row.RawBytes
		ga.billed += row.BilledBytes
		ga.nodes[row.EgressNode] = struct{}{}
	}
	if err := nRows.Err(); err != nil {
		nRows.Close()
		return out, err
	}
	nRows.Close()

	sort.Slice(billingAll, func(i, j int) bool {
		if billingAll[i].BilledBytes != billingAll[j].BilledBytes {
			return billingAll[i].BilledBytes > billingAll[j].BilledBytes
		}
		return billingAll[i].RawBytes > billingAll[j].RawBytes
	})
	if len(billingAll) > 25 {
		billingAll = billingAll[:25]
	}
	out.BillingLedger = billingAll

	for grpName, ga := range groupMap {
		out.ProxyGroups = append(out.ProxyGroups, protocol.StatementGroupRow{
			ProxyGroup:  grpName,
			RawBytes:    ga.raw,
			BilledBytes: ga.billed,
			SharePct:    calcSharePct(ga.raw, out.KPI.TotalBytes),
			NodeCount:   len(ga.nodes),
		})
	}
	sort.Slice(out.ProxyGroups, func(i, j int) bool {
		if out.ProxyGroups[i].BilledBytes != out.ProxyGroups[j].BilledBytes {
			return out.ProxyGroups[i].BilledBytes > out.ProxyGroups[j].BilledBytes
		}
		return out.ProxyGroups[i].RawBytes > out.ProxyGroups[j].RawBytes
	})

	// 4. Apps & Domains Ledgers + Variance Attribution
	appLedger, appInc, appDec, appNew, err := s.buildConsumerLedgerAndVariance(ctx, src, prevSrc, "process_display", "app", out.KPI.TotalBytes, settings)
	if err != nil {
		return out, err
	}
	out.AppLedger = appLedger
	out.Variance.AppIncreases = appInc
	out.Variance.AppDecreases = appDec
	out.Variance.NewApps = appNew

	domLedger, domInc, domDec, domNew, err := s.buildConsumerLedgerAndVariance(ctx, src, prevSrc, "root_domain", "domain", out.KPI.TotalBytes, settings)
	if err != nil {
		return out, err
	}
	out.DomainLedger = domLedger
	out.Variance.DomainIncreases = domInc
	out.Variance.DomainDecreases = domDec
	out.Variance.NewDomains = domNew

	// 5. Device Ledger
	devLedger, err := s.buildDeviceLedger(ctx, src, prevSrc, devMap, out.KPI.TotalBytes, settings.NodeMultipliers)
	if err != nil {
		return out, err
	}
	out.DeviceLedger = devLedger

	// 6. Hourly Profile (from minute or hourly tables ONLY, never daily 00:00 rows)
	hourlyTotals, totalHourly, err := s.queryStatementHourlyProfile(ctx, f, src.IsMinute, tzSec)
	if err != nil {
		return out, err
	}
	if totalHourly > 0 {
		out.TimeProfile.HasHourlyProfile = true
		out.TimeProfile.HourlyBytes = hourlyTotals
		bestStart := 0
		var bestWindowSum int64
		for h := 0; h < 24; h++ {
			var wSum int64
			for k := 0; k < 4; k++ {
				wSum += hourlyTotals[(h+k)%24]
			}
			if wSum > bestWindowSum {
				bestWindowSum = wSum
				bestStart = h
			}
		}
		out.TimeProfile.PeakHourStart = bestStart
		out.TimeProfile.PeakHourEnd = (bestStart + 4) % 24
		out.TimeProfile.PeakWindowSharePct = calcSharePct(bestWindowSum, totalHourly)
	}

	// 7. Current Quota cycle summary
	quota, err := s.computeQuota(ctx, f.DeviceID, f.TZOffsetMin, now, settings)
	if err != nil {
		return out, err
	}
	out.KPI.Quota = quota
	return out, nil
}

func (s *Store) buildConsumerLedgerAndVariance(
	ctx context.Context,
	src flowSource,
	prevSrc flowSource,
	groupCol string,
	kind string,
	totalBytes int64,
	settings protocol.SettingsPayload,
) (
	ledger []protocol.StatementConsumerRow,
	increases []protocol.StatementVarianceItem,
	decreases []protocol.StatementVarianceItem,
	newlyAdded []protocol.StatementVarianceItem,
	err error,
) {
	type agg struct {
		tag    string
		total  int64
		proxy  int64
		direct int64
		billed int64
		conns  int64
	}
	currMap := make(map[string]*agg)
	tagSel := "''"
	if groupCol == "root_domain" {
		tagSel = "MAX(service_tag)"
	}

	currQ := fmt.Sprintf(`
		SELECT %s, %s, egress_node, route_type, SUM(up_bytes + down_bytes), SUM(conn_count)
		FROM %s
		GROUP BY %s, egress_node, route_type
	`, groupCol, tagSel, src.Subquery, groupCol)
	rows, err := s.db.QueryContext(ctx, currQ, src.Args...)
	if err != nil {
		return nil, nil, nil, nil, err
	}
	for rows.Next() {
		var name, tag, egress, route string
		var tot, conns int64
		if err := rows.Scan(&name, &tag, &egress, &route, &tot, &conns); err != nil {
			rows.Close()
			return nil, nil, nil, nil, err
		}
		a := currMap[name]
		if a == nil {
			a = &agg{tag: tag}
			currMap[name] = a
		}
		if a.tag == "" && tag != "" {
			a.tag = tag
		}
		a.total += tot
		a.conns += conns
		switch route {
		case protocol.RouteProxy:
			a.proxy += tot
			a.billed += billedForRoute(route, tot, egress, settings.NodeMultipliers)
		case protocol.RouteDirect:
			a.direct += tot
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, nil, nil, nil, err
	}
	rows.Close()

	prevMap := make(map[string]int64)
	prevQ := fmt.Sprintf(`
		SELECT %s, SUM(up_bytes + down_bytes)
		FROM %s
		GROUP BY %s
	`, groupCol, prevSrc.Subquery, groupCol)
	pRows, err := s.db.QueryContext(ctx, prevQ, prevSrc.Args...)
	if err != nil {
		return nil, nil, nil, nil, err
	}
	for pRows.Next() {
		var name string
		var tot int64
		if err := pRows.Scan(&name, &tot); err != nil {
			pRows.Close()
			return nil, nil, nil, nil, err
		}
		prevMap[name] += tot
	}
	if err := pRows.Err(); err != nil {
		pRows.Close()
		return nil, nil, nil, nil, err
	}
	pRows.Close()

	ledger = make([]protocol.StatementConsumerRow, 0, len(currMap))
	increases = make([]protocol.StatementVarianceItem, 0)
	decreases = make([]protocol.StatementVarianceItem, 0)
	newlyAdded = make([]protocol.StatementVarianceItem, 0)

	seenNames := make(map[string]struct{}, len(currMap)+len(prevMap))
	for name := range currMap {
		seenNames[name] = struct{}{}
	}
	for name := range prevMap {
		seenNames[name] = struct{}{}
	}

	const newEntrantMinBytes = int64(1 << 20) // >= 1 MiB to suppress tiny noise
	for name := range seenNames {
		ca := currMap[name]
		var currBytes int64
		var tag string
		if ca != nil {
			currBytes = ca.total
			tag = ca.tag
		}
		if groupCol == "root_domain" {
			tag = resolveServiceTag(name, tag, settings.DomainAliases)
		}
		prevBytes := prevMap[name]

		if ca != nil && currBytes > 0 {
			ledger = append(ledger, protocol.StatementConsumerRow{
				Name:        name,
				ServiceTag:  tag,
				TotalBytes:  currBytes,
				PrevBytes:   prevBytes,
				DeltaPct:    calcDeltaPct(currBytes, prevBytes),
				ProxyBytes:  ca.proxy,
				DirectBytes: ca.direct,
				BilledBytes: ca.billed,
				SharePct:    calcSharePct(currBytes, totalBytes),
				ConnCount:   ca.conns,
			})
		}

		delta := currBytes - prevBytes
		if prevBytes == 0 && currBytes >= newEntrantMinBytes {
			item := protocol.StatementVarianceItem{
				Name:         name,
				Kind:         kind,
				ServiceTag:   tag,
				CurrentBytes: currBytes,
				PrevBytes:    0,
				DeltaBytes:   currBytes,
				DeltaPct:     0,
				IsNew:        true,
			}
			newlyAdded = append(newlyAdded, item)
			increases = append(increases, item)
		} else if delta > 0 && currBytes >= newEntrantMinBytes {
			increases = append(increases, protocol.StatementVarianceItem{
				Name:         name,
				Kind:         kind,
				ServiceTag:   tag,
				CurrentBytes: currBytes,
				PrevBytes:    prevBytes,
				DeltaBytes:   delta,
				DeltaPct:     calcDeltaPct(currBytes, prevBytes),
				IsNew:        false,
			})
		} else if delta < 0 && prevBytes >= newEntrantMinBytes {
			decreases = append(decreases, protocol.StatementVarianceItem{
				Name:         name,
				Kind:         kind,
				ServiceTag:   tag,
				CurrentBytes: currBytes,
				PrevBytes:    prevBytes,
				DeltaBytes:   delta,
				DeltaPct:     calcDeltaPct(currBytes, prevBytes),
				IsNew:        false,
			})
		}
	}

	sort.Slice(ledger, func(i, j int) bool { return ledger[i].TotalBytes > ledger[j].TotalBytes })
	if len(ledger) > 12 {
		ledger = ledger[:12]
	}

	sort.Slice(increases, func(i, j int) bool { return increases[i].DeltaBytes > increases[j].DeltaBytes })
	if len(increases) > 5 {
		increases = increases[:5]
	}

	sort.Slice(decreases, func(i, j int) bool { return decreases[i].DeltaBytes < decreases[j].DeltaBytes })
	if len(decreases) > 3 {
		decreases = decreases[:3]
	}

	sort.Slice(newlyAdded, func(i, j int) bool { return newlyAdded[i].CurrentBytes > newlyAdded[j].CurrentBytes })
	if len(newlyAdded) > 5 {
		newlyAdded = newlyAdded[:5]
	}
	return ledger, increases, decreases, newlyAdded, nil
}

func (s *Store) buildDeviceLedger(
	ctx context.Context,
	src flowSource,
	prevSrc flowSource,
	devMap map[string]protocol.DeviceInfo,
	totalBytes int64,
	rules []protocol.NodeMultiplierRule,
) ([]protocol.StatementDeviceRow, error) {
	type devAgg struct {
		total  int64
		proxy  int64
		direct int64
		billed int64
	}
	currByDev := make(map[string]*devAgg)

	q := fmt.Sprintf(`
		SELECT device_id, egress_node, route_type, SUM(up_bytes + down_bytes)
		FROM %s
		GROUP BY device_id, egress_node, route_type
	`, src.Subquery)
	rows, err := s.db.QueryContext(ctx, q, src.Args...)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var devID, egress, route string
		var tot int64
		if err := rows.Scan(&devID, &egress, &route, &tot); err != nil {
			rows.Close()
			return nil, err
		}
		da := currByDev[devID]
		if da == nil {
			da = &devAgg{}
			currByDev[devID] = da
		}
		da.total += tot
		switch route {
		case protocol.RouteProxy:
			da.proxy += tot
			da.billed += billedForRoute(route, tot, egress, rules)
		case protocol.RouteDirect:
			da.direct += tot
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	prevByDev := make(map[string]int64)
	pq := fmt.Sprintf(`SELECT device_id, SUM(up_bytes + down_bytes) FROM %s GROUP BY device_id`, prevSrc.Subquery)
	pRows, err := s.db.QueryContext(ctx, pq, prevSrc.Args...)
	if err != nil {
		return nil, err
	}
	for pRows.Next() {
		var devID string
		var tot int64
		if err := pRows.Scan(&devID, &tot); err != nil {
			pRows.Close()
			return nil, err
		}
		prevByDev[devID] += tot
	}
	if err := pRows.Err(); err != nil {
		pRows.Close()
		return nil, err
	}
	pRows.Close()

	out := make([]protocol.StatementDeviceRow, 0, len(currByDev))
	for devID, da := range currByDev {
		info := devMap[devID]
		name := info.Name
		if name == "" {
			name = devID
		}
		prevB := prevByDev[devID]
		out = append(out, protocol.StatementDeviceRow{
			DeviceID:    devID,
			DeviceName:  name,
			OS:          info.OS,
			TotalBytes:  da.total,
			PrevBytes:   prevB,
			DeltaPct:    calcDeltaPct(da.total, prevB),
			ProxyBytes:  da.proxy,
			DirectBytes: da.direct,
			BilledBytes: da.billed,
			SharePct:    calcSharePct(da.total, totalBytes),
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TotalBytes > out[j].TotalBytes })
	return out, nil
}

func (s *Store) queryStatementHourlyProfile(
	ctx context.Context,
	f AnalyticsFilter,
	useMinute bool,
	tzSec int64,
) ([]int64, int64, error) {
	buckets := make([]int64, 24)
	table := "traffic_hourly_flows"
	col := "hour_ts"
	fromVal := f.From - (f.From % 3600)
	if useMinute {
		table = "traffic_minute_flows"
		col = "bucket_ts"
		fromVal = f.From - (f.From % 60)
	}
	clauses := []string{col + " >= ?", col + " <= ?"}
	args := []any{tzSec, fromVal, f.To}
	clauses, args = appendSharedFlowFilters(clauses, args, f, "", "")

	q := fmt.Sprintf(`
		SELECT CAST(strftime('%%H', %s + ?, 'unixepoch') AS INTEGER) AS h,
		       COALESCE(SUM(up_bytes + down_bytes), 0)
		FROM %s
		WHERE %s
		GROUP BY h
	`, col, table, strings.Join(clauses, " AND "))

	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return buckets, 0, err
	}
	defer rows.Close()

	var total int64
	for rows.Next() {
		var h int
		var b int64
		if err := rows.Scan(&h, &b); err != nil {
			return buckets, 0, err
		}
		if h >= 0 && h < 24 {
			buckets[h] += b
			total += b
		}
	}
	return buckets, total, rows.Err()
}
