import type { TranslationMessages } from '../i18n/types'
import type { ColorMode, ThemeTokens } from '../theme/types'
import type { StatementResponse } from '../types/api'
import { formatBytes } from './format'
import { maskHostOrDomain } from './privacy'

export interface StatementExportContext {
  m: TranslationMessages
  privacyMode: boolean
  resolveProcessName: (name: string) => string
  resolveServiceTag: (existingTag?: string | null, rootDomain?: string | null) => string
}

function csvCell(val: string | number): string {
  const s = String(val ?? '')
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replaceAll('"', '""')}"`
  }
  return s
}

function csvRow(cells: (string | number)[]): string {
  return cells.map(csvCell).join(',')
}

function displayDomain(raw: string, privacyMode: boolean): string {
  return maskHostOrDomain(raw, privacyMode)
}

function displayScope(scope: string, m: TranslationMessages): string {
  if (scope === 'proxy') return m.topbar.scopeProxy
  if (scope === 'direct') return m.topbar.scopeDirect
  return m.topbar.scopeAll
}

export function exportStatementCSV(st: StatementResponse, ctx: StatementExportContext): void {
  const { m, privacyMode, resolveProcessName, resolveServiceTag } = ctx
  const lines: string[] = []

  lines.push(csvRow(['# ClashLens Periodic Traffic Financial Statement', st.meta.statement_no]))
  lines.push(csvRow(['Period', `${st.meta.period_start} ~ ${st.meta.period_end} (${st.meta.period_days}d)`]))
  lines.push(csvRow(['Device Scope', st.meta.device_scope_label, 'Route Scope', displayScope(st.meta.scope, m)]))
  lines.push('')

  lines.push(csvRow(['## Summary KPIs']))
  lines.push(csvRow(['Metric', 'Value', 'Formatted']))
  lines.push(csvRow(['Total Bytes', st.kpi.total_bytes, formatBytes(st.kpi.total_bytes)]))
  lines.push(csvRow(['Proxy Raw Bytes', st.kpi.proxy_bytes, formatBytes(st.kpi.proxy_bytes)]))
  lines.push(csvRow(['Proxy Billed Bytes', st.kpi.billed_bytes, formatBytes(st.kpi.billed_bytes)]))
  lines.push(csvRow(['Effective Multiplier', st.kpi.effective_multiplier.toFixed(3), `${st.kpi.effective_multiplier.toFixed(2)}x`]))
  lines.push(csvRow(['Direct Split Bytes', st.kpi.direct_bytes, formatBytes(st.kpi.direct_bytes)]))
  lines.push(csvRow(['Direct Savings %', st.kpi.direct_savings_pct.toFixed(2), `${st.kpi.direct_savings_pct.toFixed(1)}%`]))
  lines.push(csvRow(['Peak Day', st.kpi.peak_day_date || '-', formatBytes(st.kpi.peak_day_bytes)]))
  lines.push('')

  lines.push(csvRow(['## Daily Ledger']))
  lines.push(csvRow(['Date', 'Total', 'Proxy', 'Direct', 'Billed', 'Cumulative Billed', 'Up', 'Down', 'Connections']))
  for (const r of st.daily_ledger) {
    lines.push(csvRow([
      r.date, r.total_bytes, r.proxy_bytes, r.direct_bytes,
      r.billed_bytes, r.cum_billed_bytes, r.up_bytes, r.down_bytes, r.conn_count,
    ]))
  }
  lines.push('')

  lines.push(csvRow(['## Node Billing Ledger']))
  lines.push(csvRow(['Egress Node', 'Proxy Group', 'Route', 'Multiplier', 'Actual Bytes', 'Billed Bytes', 'Raw %', 'Billed %', 'Conns']))
  for (const n of st.billing_ledger) {
    lines.push(csvRow([
      n.egress_node, n.proxy_group || '-', n.route_type, n.multiplier.toFixed(2),
      n.raw_bytes, n.billed_bytes, n.raw_share_pct.toFixed(2), n.billed_share_pct.toFixed(2), n.conn_count,
    ]))
  }
  lines.push('')

  lines.push(csvRow(['## Top Apps']))
  lines.push(csvRow(['Process', 'Total Bytes', 'Proxy Bytes', 'Direct Bytes', 'Billed Bytes', 'Share %', 'Prev Bytes', 'Delta %']))
  for (const a of st.app_ledger) {
    lines.push(csvRow([
      resolveProcessName(a.name), a.total_bytes, a.proxy_bytes, a.direct_bytes,
      a.billed_bytes, a.share_pct.toFixed(2), a.prev_bytes, a.delta_pct.toFixed(2),
    ]))
  }
  lines.push('')

  lines.push(csvRow(['## Top Domains']))
  lines.push(csvRow(['Domain', 'Service Tag', 'Total Bytes', 'Proxy Bytes', 'Direct Bytes', 'Billed Bytes', 'Share %', 'Prev Bytes']))
  for (const d of st.domain_ledger) {
    lines.push(csvRow([
      displayDomain(d.name, privacyMode),
      resolveServiceTag(d.service_tag, d.name),
      d.total_bytes, d.proxy_bytes, d.direct_bytes,
      d.billed_bytes, d.share_pct.toFixed(2), d.prev_bytes,
    ]))
  }
  lines.push('')

  lines.push(csvRow(['## Devices']))
  lines.push(csvRow(['Device', 'OS', 'Total Bytes', 'Proxy Bytes', 'Direct Bytes', 'Billed Bytes', 'Share %']))
  for (const dev of st.device_ledger) {
    lines.push(csvRow([
      dev.device_name, dev.os, dev.total_bytes, dev.proxy_bytes,
      dev.direct_bytes, dev.billed_bytes, dev.share_pct.toFixed(2),
    ]))
  }

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  downloadDataURL(url, `clashlens-statement-${st.meta.statement_no}.csv`)
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export function buildStatementMarkdown(st: StatementResponse, ctx: StatementExportContext): string {
  const { m, privacyMode, resolveProcessName, resolveServiceTag } = ctx
  const deltaStr = st.kpi.has_prev_data
    ? ` (${st.kpi.total_delta_pct >= 0 ? '+' : ''}${st.kpi.total_delta_pct.toFixed(1)}% vs ${st.meta.prev_start} ~ ${st.meta.prev_end})`
    : ''

  const lines: string[] = [
    `# ${m.statement.title} · \`${st.meta.statement_no}\``,
    '',
    `- **Period**: ${st.meta.period_start} → ${st.meta.period_end} (${st.meta.period_days}d)`,
    `- **Scope**: ${st.meta.device_scope_label} · ${displayScope(st.meta.scope, m)}`,
    '',
    '## Executive Summary',
    '',
    '| Metric | Value | Notes |',
    '| --- | ---: | --- |',
    `| ${m.statement.kpiTotal} | ${formatBytes(st.kpi.total_bytes)} | ↓ ${formatBytes(st.kpi.down_bytes)} / ↑ ${formatBytes(st.kpi.up_bytes)}${deltaStr} |`,
    `| ${m.statement.kpiBilled} | ${formatBytes(st.kpi.billed_bytes)} | ${m.statement.kpiEffectiveMult(st.kpi.effective_multiplier)} |`,
    `| ${m.statement.kpiDirectSavings} | ${formatBytes(st.kpi.direct_bytes)} | ${st.kpi.direct_savings_pct.toFixed(1)}% |`,
    `| ${m.statement.kpiDailyAvgPeak} | ${formatBytes(st.kpi.daily_avg_bytes)}/d | Peak ${st.kpi.peak_day_date || '-'} (${formatBytes(st.kpi.peak_day_bytes)}) |`,
    '',
  ]

  if (st.billing_ledger.length > 0) {
    lines.push(`## ${m.statement.ledgerTabBilling}`, '')
    lines.push(`| ${m.statement.colNode} | ${m.statement.colProxyGroup} | ${m.statement.colMultiplier} | ${m.statement.colRawBytes} | ${m.statement.colBilledBytes} | ${m.statement.colBilledShare} |`)
    lines.push('| --- | --- | ---: | ---: | ---: | ---: |')
    for (const row of st.billing_ledger.slice(0, 12)) {
      lines.push(`| ${row.egress_node} | ${row.proxy_group || '-'} | ${row.multiplier.toFixed(2)}x | ${formatBytes(row.raw_bytes)} | ${formatBytes(row.billed_bytes)} | ${row.billed_share_pct.toFixed(1)}% |`)
    }
    lines.push('')
  }

  if (st.app_ledger.length > 0) {
    lines.push(`## ${m.statement.ledgerTabApps}`, '')
    lines.push(`| ${m.statement.colName} | ${m.statement.colTotalBytes} | ${m.statement.colProxyBytes} | ${m.statement.colDirectBytes} | ${m.statement.colSharePct} |`)
    lines.push('| --- | ---: | ---: | ---: | ---: |')
    for (const app of st.app_ledger.slice(0, 10)) {
      lines.push(`| ${resolveProcessName(app.name)} | ${formatBytes(app.total_bytes)} | ${formatBytes(app.proxy_bytes)} | ${formatBytes(app.direct_bytes)} | ${app.share_pct.toFixed(1)}% |`)
    }
    lines.push('')
  }

  if (st.domain_ledger.length > 0) {
    lines.push(`## ${m.statement.ledgerTabDomains}`, '')
    lines.push(`| ${m.statement.colName} | ${m.statement.colTotalBytes} | ${m.statement.colProxyBytes} | ${m.statement.colDirectBytes} | ${m.statement.colSharePct} |`)
    lines.push('| --- | ---: | ---: | ---: | ---: |')
    for (const dom of st.domain_ledger.slice(0, 10)) {
      const tag = resolveServiceTag(dom.service_tag, dom.name)
      const label = tag ? `${displayDomain(dom.name, privacyMode)} (${tag})` : displayDomain(dom.name, privacyMode)
      lines.push(`| ${label} | ${formatBytes(dom.total_bytes)} | ${formatBytes(dom.proxy_bytes)} | ${formatBytes(dom.direct_bytes)} | ${dom.share_pct.toFixed(1)}% |`)
    }
    lines.push('')
  }

  return lines.join('\n')
}

function parseColorRGB(input: string, fallback: [number, number, number]): [number, number, number] {
  const s = input.trim()
  if (s.startsWith('#')) {
    let hex = s.slice(1)
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2]
    }
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16)
      const g = parseInt(hex.slice(2, 4), 16)
      const b = parseInt(hex.slice(4, 6), 16)
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return [r, g, b]
      }
    }
  }
  const m = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i)
  if (m) {
    return [Number(m[1]), Number(m[2]), Number(m[3])]
  }
  return fallback
}

function contrastTextFor(bgColor: string): string {
  const [r, g, b] = parseColorRGB(bgColor, [16, 185, 129])
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return lum > 0.62 ? '#0B0F14' : '#FFFFFF'
}

function withAlpha(color: string, alpha: number): string {
  const [r, g, b] = parseColorRGB(color, [120, 130, 150])
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let out = text
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1)
  }
  return `${out}…`
}

export function renderStatementPosterDataURL(
  st: StatementResponse,
  tokens: ThemeTokens,
  colorMode: ColorMode,
  exportCtx: StatementExportContext,
): string {
  const W = 1200
  const H = 1520
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''

  const { m, privacyMode, resolveProcessName, resolveServiceTag } = exportCtx
  const sans = '"Inter", "Segoe UI", "Microsoft YaHei", sans-serif'
  const mono = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace'

  const bgSolid = parseColorRGB(tokens.bgPage, colorMode === 'dark' ? [9, 13, 22] : [245, 247, 250])
  const surfSolid = parseColorRGB(tokens.bgSurface, colorMode === 'dark' ? [18, 25, 39] : [255, 255, 255])
  const pageBg = `rgb(${bgSolid[0]}, ${bgSolid[1]}, ${bgSolid[2]})`
  const cardBg = `rgb(${surfSolid[0]}, ${surfSolid[1]}, ${surfSolid[2]})`
  const borderCol = withAlpha(tokens.textMuted, colorMode === 'dark' ? 0.25 : 0.22)
  const accentText = contrastTextFor(tokens.accentPrimary)

  // Background + subtle ambient gradient
  ctx.fillStyle = pageBg
  ctx.fillRect(0, 0, W, H)

  const glow1 = ctx.createRadialGradient(W * 0.15, 140, 20, W * 0.15, 140, 520)
  glow1.addColorStop(0, withAlpha(tokens.accentPrimary, colorMode === 'dark' ? 0.16 : 0.10))
  glow1.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow1
  ctx.fillRect(0, 0, W, H)

  const glow2 = ctx.createRadialGradient(W * 0.88, H * 0.82, 20, W * 0.88, H * 0.82, 480)
  glow2.addColorStop(0, withAlpha(tokens.semanticMetrics.billed, colorMode === 'dark' ? 0.12 : 0.08))
  glow2.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow2
  ctx.fillRect(0, 0, W, H)

  // Outer accent top bar
  ctx.fillStyle = tokens.accentPrimary
  ctx.fillRect(0, 0, W, 8)

  const pad = 56

  // Header Block
  drawRoundedRect(ctx, pad, 44, 152, 34, 8)
  ctx.fillStyle = tokens.accentPrimary
  ctx.fill()
  ctx.fillStyle = accentText
  ctx.font = `700 14px ${mono}`
  ctx.textBaseline = 'middle'
  ctx.fillText('CLASHLENS', pad + 18, 61)

  if (privacyMode) {
    drawRoundedRect(ctx, pad + 166, 44, 158, 34, 8)
    ctx.fillStyle = withAlpha(tokens.statusWarning, 0.18)
    ctx.fill()
    ctx.strokeStyle = withAlpha(tokens.statusWarning, 0.5)
    ctx.lineWidth = 1.5
    ctx.stroke()
    ctx.fillStyle = tokens.statusWarning
    ctx.font = `700 12px ${mono}`
    ctx.fillText(m.statement.posterPrivacyBadge, pad + 182, 61)
  }

  // Statement No pill on top right
  ctx.textAlign = 'right'
  ctx.fillStyle = tokens.textMuted
  ctx.font = `600 13px ${mono}`
  ctx.fillText(st.meta.statement_no, W - pad, 56)
  ctx.fillStyle = tokens.textSecondary
  ctx.font = `500 13px ${sans}`
  ctx.fillText(`${st.meta.device_scope_label} · ${displayScope(st.meta.scope, m)}`, W - pad, 78)
  ctx.textAlign = 'left'

  ctx.fillStyle = tokens.textPrimary
  ctx.font = `800 34px ${sans}`
  ctx.textBaseline = 'top'
  ctx.fillText(m.statement.posterHeading, pad, 100)

  ctx.fillStyle = tokens.textSecondary
  ctx.font = `500 16px ${mono}`
  ctx.fillText(m.statement.periodSpanDays(st.meta.period_start, st.meta.period_end, st.meta.period_days), pad, 146)

  // 4 Executive KPI Boxes (2x2)
  const kpiTop = 196
  const kpiGap = 20
  const kpiW = (W - pad * 2 - kpiGap) / 2
  const kpiH = 136

  const kpiCards = [
    {
      label: m.statement.kpiTotal,
      value: formatBytes(st.kpi.total_bytes),
      sub: st.kpi.has_prev_data
        ? m.statement.kpiVsPrev(st.kpi.total_delta_pct)
        : m.statement.kpiDownUpSplit(formatBytes(st.kpi.down_bytes), formatBytes(st.kpi.up_bytes)),
      accent: tokens.accentPrimary,
    },
    {
      label: m.statement.kpiBilled,
      value: formatBytes(st.kpi.billed_bytes),
      sub: `${m.statement.kpiEffectiveMult(st.kpi.effective_multiplier)} · ${
        st.kpi.multiplier_impact_bytes >= 0
          ? m.statement.kpiMultPremium(formatBytes(st.kpi.multiplier_impact_bytes))
          : m.statement.kpiMultDiscount(formatBytes(Math.abs(st.kpi.multiplier_impact_bytes)))
      }`,
      accent: tokens.semanticMetrics.billed,
    },
    {
      label: m.statement.posterDirectSaved,
      value: `${st.kpi.direct_savings_pct.toFixed(1)}%`,
      sub: m.statement.kpiDirectBytes(formatBytes(st.kpi.direct_bytes)),
      accent: tokens.semanticMetrics.direct,
    },
    {
      label: m.statement.posterPeakDayLabel,
      value: st.kpi.peak_day_bytes > 0 ? formatBytes(st.kpi.peak_day_bytes) : '—',
      sub: st.kpi.peak_day_date
        ? `${st.kpi.peak_day_date} · ${st.kpi.peak_day_share_pct.toFixed(1)}%`
        : m.statement.kpiNoPrevBaseline,
      accent: tokens.statusWarning,
    },
  ]

  kpiCards.forEach((kc, idx) => {
    const col = idx % 2
    const row = Math.floor(idx / 2)
    const x = pad + col * (kpiW + kpiGap)
    const y = kpiTop + row * (kpiH + kpiGap)
    drawRoundedRect(ctx, x, y, kpiW, kpiH, 16)
    ctx.fillStyle = cardBg
    ctx.fill()
    ctx.strokeStyle = borderCol
    ctx.lineWidth = 1.5
    ctx.stroke()

    // Left accent strip
    drawRoundedRect(ctx, x, y + 18, 4, kpiH - 36, 2)
    ctx.fillStyle = kc.accent
    ctx.fill()

    ctx.fillStyle = tokens.textMuted
    ctx.font = `600 14px ${sans}`
    ctx.fillText(kc.label, x + 22, y + 20)

    ctx.fillStyle = tokens.textPrimary
    ctx.font = `800 36px ${mono}`
    ctx.fillText(kc.value, x + 22, y + 48)

    ctx.fillStyle = tokens.textSecondary
    ctx.font = `500 14px ${sans}`
    ctx.fillText(truncateText(ctx, kc.sub, kpiW - 40), x + 22, y + 98)
  })

  // Mini Daily Trend Card
  const chartY = kpiTop + kpiH * 2 + kpiGap + 24
  const chartH = 260
  const chartW = W - pad * 2
  drawRoundedRect(ctx, pad, chartY, chartW, chartH, 16)
  ctx.fillStyle = cardBg
  ctx.fill()
  ctx.strokeStyle = borderCol
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = tokens.textPrimary
  ctx.font = `700 17px ${sans}`
  ctx.fillText(m.statement.tabDailyFlow, pad + 24, chartY + 22)

  // Legend
  ctx.textAlign = 'right'
  ctx.fillStyle = tokens.semanticMetrics.proxy
  ctx.font = `600 13px ${sans}`
  ctx.fillText(`● ${m.statement.seriesProxy}`, W - pad - 110, chartY + 24)
  ctx.fillStyle = tokens.semanticMetrics.direct
  ctx.fillText(`● ${m.statement.seriesDirect}`, W - pad - 24, chartY + 24)
  ctx.textAlign = 'left'

  const days = st.daily_ledger.slice(-45)
  const plotX = pad + 24
  const plotY = chartY + 62
  const plotW = chartW - 48
  const plotH = 148
  const maxDay = Math.max(1, ...days.map((d) => d.proxy_bytes + d.direct_bytes))

  // Subtle horizontal grid lines
  ctx.strokeStyle = withAlpha(tokens.textMuted, 0.14)
  ctx.lineWidth = 1
  for (let g = 0; g <= 2; g++) {
    const gy = plotY + (plotH * g) / 2
    ctx.beginPath()
    ctx.moveTo(plotX, gy)
    ctx.lineTo(plotX + plotW, gy)
    ctx.stroke()
  }

  if (days.length > 0) {
    const step = plotW / days.length
    const barW = Math.max(4, Math.min(28, step * 0.68))
    days.forEach((d, i) => {
      const bx = plotX + i * step + (step - barW) / 2
      const directH = (d.direct_bytes / maxDay) * plotH
      const proxyH = (d.proxy_bytes / maxDay) * plotH
      if (directH > 0) {
        ctx.fillStyle = tokens.semanticMetrics.direct
        ctx.fillRect(bx, plotY + plotH - directH, barW, Math.max(1, directH))
      }
      if (proxyH > 0) {
        ctx.fillStyle = tokens.semanticMetrics.proxy
        ctx.fillRect(bx, plotY + plotH - directH - proxyH, barW, Math.max(1, proxyH))
      }
    })
    ctx.fillStyle = tokens.textMuted
    ctx.font = `500 12px ${mono}`
    ctx.fillText(days[0].date, plotX, plotY + plotH + 14)
    if (days.length > 2) {
      ctx.textAlign = 'right'
      ctx.fillText(days[days.length - 1].date, plotX + plotW, plotY + plotH + 14)
      ctx.textAlign = 'left'
    }
  }

  // Dual Top 5 Lists (Apps | Domains)
  const listsY = chartY + chartH + 24
  const listH = 440
  const listW = (W - pad * 2 - kpiGap) / 2

  const drawTopList = (
    x: number,
    title: string,
    rows: { label: string; value: number; share: number }[],
    barColor: string,
  ) => {
    drawRoundedRect(ctx, x, listsY, listW, listH, 16)
    ctx.fillStyle = cardBg
    ctx.fill()
    ctx.strokeStyle = borderCol
    ctx.lineWidth = 1.5
    ctx.stroke()

    ctx.fillStyle = tokens.textPrimary
    ctx.font = `700 17px ${sans}`
    ctx.fillText(title, x + 22, listsY + 22)

    const topRows = rows.slice(0, 5)
    const maxVal = Math.max(1, ...topRows.map((r) => r.value))
    if (topRows.length === 0) {
      ctx.fillStyle = tokens.textMuted
      ctx.font = `500 14px ${sans}`
      ctx.fillText(m.statement.emptyLedger, x + 22, listsY + 84)
      return
    }

    topRows.forEach((row, idx) => {
      const ry = listsY + 66 + idx * 72
      ctx.fillStyle = tokens.textMuted
      ctx.font = `700 13px ${mono}`
      ctx.fillText(`0${idx + 1}`, x + 22, ry)

      ctx.fillStyle = tokens.textPrimary
      ctx.font = `600 15px ${sans}`
      ctx.fillText(truncateText(ctx, row.label, listW - 190), x + 52, ry - 1)

      ctx.textAlign = 'right'
      ctx.fillStyle = tokens.textPrimary
      ctx.font = `700 14px ${mono}`
      ctx.fillText(`${formatBytes(row.value)} (${row.share.toFixed(1)}%)`, x + listW - 22, ry)
      ctx.textAlign = 'left'

      // Progress track
      const barY = ry + 26
      const trackW = listW - 44
      drawRoundedRect(ctx, x + 22, barY, trackW, 8, 4)
      ctx.fillStyle = withAlpha(tokens.textMuted, 0.16)
      ctx.fill()

      const fillW = Math.max(8, (row.value / maxVal) * trackW)
      drawRoundedRect(ctx, x + 22, barY, fillW, 8, 4)
      ctx.fillStyle = barColor
      ctx.fill()
    })
  }

  drawTopList(
    pad,
    m.statement.posterTopApps,
    st.app_ledger.map((a) => ({
      label: resolveProcessName(a.name),
      value: a.total_bytes,
      share: a.share_pct,
    })),
    tokens.accentPrimary,
  )

  drawTopList(
    pad + listW + kpiGap,
    m.statement.posterTopDomains,
    st.domain_ledger.map((d) => {
      const tag = resolveServiceTag(d.service_tag, d.name)
      const dom = displayDomain(d.name, privacyMode)
      return {
        label: tag ? `${dom} · ${tag}` : dom,
        value: d.total_bytes,
        share: d.share_pct,
      }
    }),
    tokens.semanticMetrics.billed,
  )

  // Rhythm summary strip
  const rhythmY = listsY + listH + 22
  drawRoundedRect(ctx, pad, rhythmY, W - pad * 2, 74, 14)
  ctx.fillStyle = cardBg
  ctx.fill()
  ctx.strokeStyle = borderCol
  ctx.lineWidth = 1.5
  ctx.stroke()

  const peakText = st.time_profile.has_hourly_profile
    ? m.statement.rhythmPeakWindow(
        st.time_profile.peak_hour_start,
        st.time_profile.peak_hour_end,
        st.time_profile.peak_window_share_pct,
      )
    : m.statement.rhythmColdHourlyNotice
  const wkText = m.statement.rhythmWeekdayVsWeekend(
    formatBytes(st.time_profile.weekday_avg_bytes),
    formatBytes(st.time_profile.weekend_avg_bytes),
  )

  ctx.fillStyle = tokens.accentPrimary
  ctx.font = `700 13px ${mono}`
  ctx.fillText(m.statement.posterPeakWindowLabel, pad + 22, rhythmY + 15)
  ctx.fillStyle = tokens.textPrimary
  ctx.font = `600 15px ${sans}`
  ctx.fillText(truncateText(ctx, `${peakText}   ·   ${wkText}`, W - pad * 2 - 44), pad + 22, rhythmY + 40)

  // Footer
  ctx.fillStyle = tokens.textMuted
  ctx.font = `500 13px ${mono}`
  ctx.fillText(m.statement.posterFooterHint, pad, H - 46)
  ctx.textAlign = 'right'
  ctx.fillText(new Date(st.meta.generated_at * 1000).toLocaleString(), W - pad, H - 46)
  ctx.textAlign = 'left'

  return canvas.toDataURL('image/png')
}

export function downloadDataURL(url: string, filename: string): void {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

export async function copyCanvasDataURLToClipboard(dataUrl: string): Promise<boolean> {
  if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
    return false
  }
  try {
    const res = await fetch(dataUrl)
    const blob = await res.blob()
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    return true
  } catch {
    return false
  }
}
