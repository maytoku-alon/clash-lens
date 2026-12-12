import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type * as echarts from 'echarts'
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Layers,
  ReceiptText,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react'
import type { QueryParams } from '../api/trafficApi'
import { EChartBox } from '../components/EChartBox'
import { useStatementData } from '../hooks/useDashboardQueries'
import { useI18n } from '../i18n/I18nProvider'
import { buildByteValueAxis, buildChartTheme } from '../theme/chartAdapter'
import { useTheme } from '../theme/ThemeProvider'
import type { CustomTimeRange, RangePreset } from '../types/api'
import { buildQuickCalendarRange, formatBytes, formatNumber } from '../utils/format'
import { maskHostOrDomain } from '../utils/privacy'
import {
  buildStatementMarkdown,
  copyCanvasDataURLToClipboard,
  downloadDataURL,
  exportStatementCSV,
  renderStatementPosterDataURL,
} from '../utils/statementExport'

interface StatementPageProps {
  query: QueryParams
  preset: RangePreset
  customRange: CustomTimeRange | null
  onPresetChange: (p: RangePreset) => void
  onCustomRangeChange: (r: CustomTimeRange | null) => void
  onOpenApp: (processDisplay: string) => void
  onOpenDomain: (rootDomain: string) => void
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // fallback below
    }
  }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.readOnly = true
  ta.style.position = 'fixed'
  ta.style.top = '-9999px'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.focus()
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  } finally {
    document.body.removeChild(ta)
  }
  return ok
}

function DeltaBadge({ pct, hasPrev, label }: { pct: number; hasPrev: boolean; label: string }) {
  if (!hasPrev) {
    return (
      <span className="inline-flex items-center gap-0.5 font-mono text-[11px] text-[var(--cl-text-muted)]">
        — {label}
      </span>
    )
  }
  const up = pct >= 0
  return (
    <span
      className="inline-flex items-center gap-0.5 font-mono text-[11px]"
      style={{ color: up ? 'var(--cl-status-warning)' : 'var(--cl-status-success)' }}
    >
      {up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
      {label}
    </span>
  )
}

export function StatementPage({
  query,
  preset,
  customRange,
  onPresetChange,
  onCustomRangeChange,
  onOpenApp,
  onOpenDomain,
}: StatementPageProps) {
  const { theme, tokens, colorMode, privacyMode } = useTheme()
  const { m, resolveProcessName, resolveServiceTag } = useI18n()
  const chartTheme = useMemo(
    () => buildChartTheme(tokens, colorMode, theme.chartEffects),
    [tokens, colorMode, theme.chartEffects],
  )

  const { data: st, loading } = useStatementData(query)
  const [flowMode, setFlowMode] = useState<'daily' | 'cumulative'>('daily')
  const [varianceTab, setVarianceTab] = useState<'apps' | 'domains'>('apps')
  const [ledgerTab, setLedgerTab] = useState<'billing' | 'apps' | 'domains' | 'devices'>('billing')
  const [toast, setToast] = useState('')
  const [posterUrl, setPosterUrl] = useState<string | null>(null)
  const [copiedPoster, setCopiedPoster] = useState(false)

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((prev) => (prev === msg ? '' : prev)), 2400)
  }

  const displayDomain = (raw: string) => maskHostOrDomain(raw, privacyMode)

  const exportCtx = useMemo(
    () => ({
      m,
      privacyMode,
      resolveProcessName,
      resolveServiceTag,
    }),
    [m, privacyMode, resolveProcessName, resolveServiceTag],
  )

  const handleExportPoster = () => {
    if (!st) return
    const url = renderStatementPosterDataURL(st, tokens, colorMode, exportCtx)
    if (url) {
      setCopiedPoster(false)
      setPosterUrl(url)
    }
  }

  const handleCopyMarkdown = async () => {
    if (!st) return
    const md = buildStatementMarkdown(st, exportCtx)
    const ok = await copyTextSafe(md)
    showToast(ok ? m.statement.markdownCopied : m.common.copyFailed)
  }

  const handleCopyPosterImage = async () => {
    if (!posterUrl || !st) return
    const ok = await copyCanvasDataURLToClipboard(posterUrl)
    if (ok) {
      setCopiedPoster(true)
      setTimeout(() => setCopiedPoster(false), 1800)
      showToast(m.statement.imageCopied)
    } else {
      downloadDataURL(posterUrl, `clashlens-statement-${st.meta.statement_no}.png`)
      showToast(m.statement.imageCopyFallback)
    }
  }

  const dailyChartOption = useMemo<echarts.EChartsCoreOption>(() => {
    const rows = st?.daily_ledger ?? []
    const dates = rows.map((r) => r.date.slice(5))
    if (flowMode === 'daily') {
      let peakVal = 0
      for (const r of rows) {
        const stackSum = r.proxy_bytes + r.direct_bytes
        if (stackSum > peakVal) peakVal = stackSum
        if (r.billed_bytes > peakVal) peakVal = r.billed_bytes
      }
      return {
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          confine: true,
          backgroundColor: chartTheme.tooltip.backgroundColor,
          borderColor: chartTheme.tooltip.borderColor,
          textStyle: chartTheme.tooltip.textStyle,
          valueFormatter: (v: unknown) => formatBytes(Number(v)),
        },
        legend: { top: 0, textStyle: chartTheme.legendTextStyle },
        grid: { top: 32, left: 60, right: 16, bottom: 26 },
        xAxis: {
          type: 'category',
          data: dates,
          axisLabel: { color: chartTheme.axisLabelColor, fontSize: 10 },
          axisLine: chartTheme.axisLine,
        },
        yAxis: buildByteValueAxis(peakVal, chartTheme, 10),
        series: [
          {
            name: m.statement.seriesProxy,
            type: 'bar',
            stack: 'raw',
            data: rows.map((r) => r.proxy_bytes),
            itemStyle: { color: chartTheme.barItemColor(chartTheme.routeColors.PROXY) },
          },
          {
            name: m.statement.seriesDirect,
            type: 'bar',
            stack: 'raw',
            data: rows.map((r) => r.direct_bytes),
            itemStyle: { color: chartTheme.barItemColor(chartTheme.routeColors.DIRECT) },
          },
          {
            name: m.statement.seriesBilled,
            type: 'line',
            smooth: true,
            symbol: rows.length <= 31 ? 'circle' : 'none',
            symbolSize: 5,
            data: rows.map((r) => r.billed_bytes),
            lineStyle: { color: chartTheme.metricColors.billed, width: 2.2 },
            itemStyle: { color: chartTheme.metricColors.billed },
          },
        ],
      }
    }

    const cumVals = rows.map((r) => r.cum_billed_bytes)
    const lastCum = cumVals.length > 0 ? cumVals[cumVals.length - 1] : 0
    const linearPace =
      rows.length > 0
        ? rows.map((_, i) => Math.round((lastCum * (i + 1)) / rows.length))
        : []
    const peakCum = Math.max(1, lastCum)
    return {
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: chartTheme.tooltip.backgroundColor,
        borderColor: chartTheme.tooltip.borderColor,
        textStyle: chartTheme.tooltip.textStyle,
        valueFormatter: (v: unknown) => formatBytes(Number(v)),
      },
      legend: { top: 0, textStyle: chartTheme.legendTextStyle },
      grid: { top: 32, left: 60, right: 16, bottom: 26 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLabel: { color: chartTheme.axisLabelColor, fontSize: 10 },
        axisLine: chartTheme.axisLine,
      },
      yAxis: buildByteValueAxis(peakCum, chartTheme, 10),
      series: [
        {
          name: m.statement.seriesCumBilled,
          type: 'line',
          smooth: true,
          symbol: 'none',
          data: cumVals,
          lineStyle: { color: chartTheme.metricColors.billed, width: 2.4 },
          itemStyle: { color: chartTheme.metricColors.billed },
          areaStyle: { color: chartTheme.liveColors.downArea },
        },
        {
          name: m.statement.seriesLinearPace,
          type: 'line',
          symbol: 'none',
          data: linearPace,
          lineStyle: { color: chartTheme.textMuted, width: 1.4, type: 'dashed' },
          itemStyle: { color: chartTheme.textMuted },
        },
      ],
    }
  }, [st, flowMode, chartTheme, m])

  const hourlyOption = useMemo<echarts.EChartsCoreOption>(() => {
    const hrs = st?.time_profile.hourly_bytes ?? []
    const peakH = Math.max(1, ...hrs)
    return {
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: chartTheme.tooltip.backgroundColor,
        borderColor: chartTheme.tooltip.borderColor,
        textStyle: chartTheme.tooltip.textStyle,
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params]
          const first = arr[0] as { name?: string; value?: number } | undefined
          return `${first?.name ?? ''}: <b>${formatBytes(first?.value)}</b>`
        },
      },
      grid: { top: 8, bottom: 20, left: 6, right: 6 },
      xAxis: {
        type: 'category',
        data: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}`),
        axisLabel: { color: chartTheme.axisLabelColor, fontSize: 9, interval: 5 },
        axisLine: chartTheme.axisLine,
      },
      yAxis: { type: 'value', show: false, max: peakH },
      series: [
        {
          type: 'bar',
          data: hrs,
          itemStyle: {
            color: chartTheme.barItemColor(chartTheme.accentPrimary),
            borderRadius: [3, 3, 0, 0],
          },
        },
      ],
    }
  }, [st, chartTheme])

  const weekdayMax = useMemo(
    () => Math.max(1, ...(st?.time_profile.weekday_bytes ?? [0])),
    [st?.time_profile.weekday_bytes],
  )

  const varianceInc = varianceTab === 'apps' ? st?.variance.app_increases ?? [] : st?.variance.domain_increases ?? []
  const varianceDec = varianceTab === 'apps' ? st?.variance.app_decreases ?? [] : st?.variance.domain_decreases ?? []
  const varianceNew = varianceTab === 'apps' ? st?.variance.new_apps ?? [] : st?.variance.new_domains ?? []

  const kpi = st?.kpi
  const meta = st?.meta

  const renderVarianceLabel = (name: string, kind: 'app' | 'domain', tag?: string) => {
    if (kind === 'app') return resolveProcessName(name)
    const dom = displayDomain(name)
    const resolvedTag = resolveServiceTag(tag, name)
    return resolvedTag ? `${dom} · ${resolvedTag}` : dom
  }

  const handleOpenTarget = (kind: 'app' | 'domain', name: string) => {
    if (kind === 'app') onOpenApp(name)
    else onOpenDomain(name)
  }

  return (
    <div className="space-y-4">
      {/* Statement Header + Period Shortcuts + Exports */}
      <div className="cl-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <ReceiptText className="h-4 w-4 shrink-0" style={{ color: 'var(--cl-accent-primary)' }} />
              <h1 className="text-base font-bold tracking-tight">{m.statement.title}</h1>
              {meta && (
                <span
                  className="rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold"
                  style={{
                    borderColor: 'var(--cl-border-focus)',
                    backgroundColor: 'var(--cl-accent-soft)',
                    color: 'var(--cl-accent-primary)',
                  }}
                >
                  {m.statement.statementNoPrefix}: {meta.statement_no}
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--cl-text-muted)]">{m.statement.subtitle}</p>
            {meta && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5 font-mono text-[11px] text-[var(--cl-text-secondary)]">
                <span>{m.statement.periodSpanDays(meta.period_start, meta.period_end, meta.period_days)}</span>
                <span className="opacity-40">·</span>
                <span className="text-[var(--cl-text-muted)]">
                  {m.statement.prevWindowCompare(meta.prev_start, meta.prev_end)}
                </span>
                <span className="opacity-40">·</span>
                <span>{meta.device_scope_label}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="statement-export-poster"
              onClick={handleExportPoster}
              disabled={!st}
              className="cl-btn-primary !h-8 !px-3 !text-xs disabled:opacity-50"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              {m.statement.exportPosterBtn}
            </button>
            <button
              type="button"
              data-testid="statement-export-csv"
              onClick={() => st && exportStatementCSV(st, exportCtx)}
              disabled={!st}
              className="cl-btn-secondary !h-8 !px-2.5 !text-xs disabled:opacity-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {m.statement.exportCsvBtn}
            </button>
            <button
              type="button"
              data-testid="statement-copy-markdown"
              onClick={() => void handleCopyMarkdown()}
              disabled={!st}
              className="cl-btn-secondary !h-8 !px-2.5 !text-xs disabled:opacity-50"
            >
              <FileText className="h-3.5 w-3.5" />
              {m.statement.copyMarkdownBtn}
            </button>
          </div>
        </div>

        {/* Quick Statement Period Selector */}
        <div
          className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3"
          style={{ borderColor: 'var(--cl-border-subtle)' }}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'thisWeek', label: m.statement.quickThisWeek },
                { key: 'thisMonth', label: m.statement.quickThisMonth },
                { key: 'lastMonth', label: m.statement.quickLastMonth },
              ] as const
            ).map((q) => {
              const active = customRange?.quickKey === q.key
              return (
                <button
                  key={q.key}
                  type="button"
                  onClick={() => onCustomRangeChange(buildQuickCalendarRange(q.key, q.label))}
                  className={`cl-pill ${active ? 'cl-pill-active' : ''}`}
                >
                  {q.label}
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => onPresetChange('30d')}
              className={`cl-pill ${!customRange && preset === '30d' ? 'cl-pill-active' : ''}`}
            >
              {m.statement.quick30d}
            </button>
            <button
              type="button"
              onClick={() => onPresetChange('90d')}
              className={`cl-pill ${!customRange && preset === '90d' ? 'cl-pill-active' : ''}`}
            >
              {m.statement.quick90d}
            </button>
          </div>

          {toast && (
            <div
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium"
              style={{
                borderColor: 'var(--cl-border-focus)',
                backgroundColor: 'var(--cl-accent-soft)',
                color: 'var(--cl-accent-primary)',
              }}
            >
              <Check className="h-3 w-3" />
              {toast}
            </div>
          )}
        </div>
      </div>

      {/* 5 Executive KPI Cards */}
      <div className="cl-kpi-grid cl-kpi-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <div className="cl-card min-w-0 p-4">
          <div className="text-xs text-[var(--cl-text-muted)]">{m.statement.kpiTotal}</div>
          <div className="cl-kpi-value mt-1.5 font-mono text-2xl font-bold tabular-nums">
            {loading && !kpi ? '...' : formatBytes(kpi?.total_bytes)}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px]">
            <DeltaBadge
              hasPrev={Boolean(kpi?.has_prev_data)}
              pct={kpi?.total_delta_pct ?? 0}
              label={kpi?.has_prev_data ? m.statement.kpiVsPrev(kpi.total_delta_pct) : m.statement.kpiNoPrevBaseline}
            />
          </div>
          <div className="mt-1 font-mono text-[10px] text-[var(--cl-text-muted)]">
            {m.statement.kpiDownUpSplit(formatBytes(kpi?.down_bytes), formatBytes(kpi?.up_bytes))}
          </div>
        </div>

        <div className="cl-card min-w-0 p-4">
          <div className="text-xs text-[var(--cl-text-muted)]">{m.statement.kpiBilled}</div>
          <div
            className="cl-kpi-value mt-1.5 font-mono text-2xl font-bold tabular-nums"
            style={{ color: 'var(--cl-metric-billed)' }}
          >
            {loading && !kpi ? '...' : formatBytes(kpi?.billed_bytes)}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-1 font-mono text-[11px]">
            <span style={{ color: 'var(--cl-accent-primary)' }}>
              {m.statement.kpiEffectiveMult(kpi?.effective_multiplier ?? 1)}
            </span>
            <DeltaBadge
              hasPrev={Boolean(kpi?.has_prev_data)}
              pct={kpi?.billed_delta_pct ?? 0}
              label={kpi?.has_prev_data ? m.statement.kpiVsPrev(kpi.billed_delta_pct) : '—'}
            />
          </div>
          <div className="mt-1 font-mono text-[10px] text-[var(--cl-text-muted)]">
            {(kpi?.multiplier_impact_bytes ?? 0) >= 0
              ? m.statement.kpiMultPremium(formatBytes(kpi?.multiplier_impact_bytes))
              : m.statement.kpiMultDiscount(formatBytes(Math.abs(kpi?.multiplier_impact_bytes ?? 0)))}
          </div>
        </div>

        <div className="cl-card min-w-0 p-4">
          <div className="text-xs text-[var(--cl-text-muted)]">{m.statement.kpiDirectSavings}</div>
          <div
            className="cl-kpi-value mt-1.5 font-mono text-2xl font-bold tabular-nums"
            style={{ color: 'var(--cl-metric-direct)' }}
          >
            {loading && !kpi ? '...' : `${(kpi?.direct_savings_pct ?? 0).toFixed(1)}%`}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/15 dark:bg-white/10">
            <div
              className="cl-progress-fill h-full rounded-full transition-all"
              style={{
                width: `${Math.min(100, kpi?.direct_savings_pct ?? 0)}%`,
                backgroundColor: 'var(--cl-metric-direct)',
              }}
            />
          </div>
          <div className="mt-1.5 font-mono text-[10px] text-[var(--cl-text-muted)]">
            {m.statement.kpiDirectBytes(formatBytes(kpi?.direct_bytes))}
          </div>
        </div>

        <div className="cl-card min-w-0 p-4">
          <div className="text-xs text-[var(--cl-text-muted)]">{m.statement.kpiDailyAvgPeak}</div>
          <div className="cl-kpi-value mt-1.5 font-mono text-2xl font-bold tabular-nums">
            {loading && !kpi ? '...' : `${formatBytes(kpi?.daily_avg_bytes)}/d`}
          </div>
          <div className="mt-2 truncate font-mono text-[11px] text-[var(--cl-text-secondary)]">
            {kpi?.peak_day_date
              ? m.statement.kpiPeakDay(kpi.peak_day_date, formatBytes(kpi.peak_day_bytes), kpi.peak_day_share_pct)
              : m.statement.emptyLedger}
          </div>
          <div className="mt-1 font-mono text-[10px] text-[var(--cl-text-muted)]">
            {m.statement.seriesBilled}: {formatBytes(kpi?.daily_avg_billed)}/d
          </div>
        </div>

        <div className="cl-card min-w-0 p-4">
          <div className="text-xs text-[var(--cl-text-muted)]">{m.statement.kpiBudgetStatus}</div>
          {kpi?.quota?.enabled ? (
            <>
              <div className="cl-kpi-value mt-1.5 font-mono text-2xl font-bold tabular-nums">
                {kpi.quota.used_percent.toFixed(1)}%
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/15 dark:bg-white/10">
                <div
                  className="cl-progress-fill h-full rounded-full transition-all"
                  style={{
                    width: `${Math.min(100, kpi.quota.used_percent)}%`,
                    backgroundColor:
                      kpi.quota.used_percent >= 90
                        ? 'var(--cl-status-danger)'
                        : kpi.quota.used_percent >= 75
                          ? 'var(--cl-status-warning)'
                          : 'var(--cl-accent-primary)',
                  }}
                />
              </div>
              <div className="mt-1.5 font-mono text-[10px] text-[var(--cl-text-muted)]">
                {m.statement.kpiQuotaProjected(kpi.quota.projected_gb, kpi.quota.days_remaining)}
              </div>
            </>
          ) : (
            <>
              <div className="cl-kpi-value mt-1.5 font-mono text-2xl font-bold tabular-nums">
                {kpi ? `${kpi.active_days}/${meta?.period_days ?? 0}` : '...'}
              </div>
              <div className="mt-2 font-mono text-[11px] text-[var(--cl-text-secondary)]">
                {m.statement.kpiActiveDaysConns(kpi?.active_days ?? 0, meta?.period_days ?? 0, kpi?.total_conns ?? 0)}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Daily Ledger Chart + Usage Rhythm Profile */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="cl-card min-w-0 p-4 lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{m.statement.ledgerFlowTitle}</h2>
            <div className="cl-segment">
              <button
                type="button"
                onClick={() => setFlowMode('daily')}
                className={`cl-segment-item ${flowMode === 'daily' ? 'cl-segment-item-active' : ''}`}
              >
                {m.statement.tabDailyFlow}
              </button>
              <button
                type="button"
                onClick={() => setFlowMode('cumulative')}
                className={`cl-segment-item ${flowMode === 'cumulative' ? 'cl-segment-item-active' : ''}`}
              >
                {m.statement.tabCumulativeBilled}
              </button>
            </div>
          </div>
          <EChartBox option={dailyChartOption} className="h-[272px] w-full" />
        </div>

        <div className="cl-card flex min-w-0 flex-col justify-between p-4 lg:col-span-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <CalendarClock className="h-4 w-4" style={{ color: 'var(--cl-accent-primary)' }} />
                <h2 className="text-sm font-semibold">{m.statement.rhythmTitle}</h2>
              </div>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--cl-text-muted)]">
              {st?.time_profile.has_hourly_profile
                ? m.statement.rhythmHourlyHint
                : m.statement.rhythmColdHourlyNotice}
            </p>

            {st?.time_profile.has_hourly_profile && (
              <div className="mt-2">
                <EChartBox option={hourlyOption} className="h-[106px] w-full" />
              </div>
            )}

            {/* Mon - Sun Weekday Intensity Bars */}
            <div className="mt-2.5 space-y-1.5">
              {(st?.time_profile.weekday_bytes ?? [0, 0, 0, 0, 0, 0, 0]).map((val, idx) => {
                const pct = Math.max(0, Math.min(100, (val / weekdayMax) * 100))
                return (
                  <div key={idx} className="flex items-center gap-2 text-[11px]">
                    <span className="w-6 shrink-0 font-mono text-[var(--cl-text-muted)]">
                      {m.statement.weekdaysShort[idx] ?? idx}
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-black/15 dark:bg-white/10">
                      <div
                        className="cl-progress-fill h-full rounded-full"
                        style={{
                          width: `${val > 0 ? Math.max(4, pct) : 0}%`,
                          backgroundColor: idx >= 5 ? 'var(--cl-metric-billed)' : 'var(--cl-accent-primary)',
                        }}
                      />
                    </div>
                    <span className="w-16 shrink-0 text-right font-mono text-[10px] tabular-nums text-[var(--cl-text-secondary)]">
                      {formatBytes(val)}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          {st && (
            <div
              className="mt-3 space-y-1 rounded-lg border px-2.5 py-2 font-mono text-[10px] text-[var(--cl-text-secondary)]"
              style={{ borderColor: 'var(--cl-border-subtle)', backgroundColor: 'var(--cl-bg-sidebar)' }}
            >
              {st.time_profile.has_hourly_profile && (
                <div style={{ color: 'var(--cl-accent-primary)' }}>
                  {m.statement.rhythmPeakWindow(
                    st.time_profile.peak_hour_start,
                    st.time_profile.peak_hour_end,
                    st.time_profile.peak_window_share_pct,
                  )}
                </div>
              )}
              <div>
                {m.statement.rhythmWeekdayVsWeekend(
                  formatBytes(st.time_profile.weekday_avg_bytes),
                  formatBytes(st.time_profile.weekend_avg_bytes),
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Period-over-Period Variance Attribution */}
      <div className="cl-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">{m.statement.varianceTitle}</h2>
            <p className="text-[11px] text-[var(--cl-text-muted)]">{m.statement.varianceSubtitle}</p>
          </div>
          <div className="cl-segment">
            <button
              type="button"
              onClick={() => setVarianceTab('apps')}
              className={`cl-segment-item ${varianceTab === 'apps' ? 'cl-segment-item-active' : ''}`}
            >
              {m.statement.varianceTabApps}
            </button>
            <button
              type="button"
              onClick={() => setVarianceTab('domains')}
              className={`cl-segment-item ${varianceTab === 'domains' ? 'cl-segment-item-active' : ''}`}
            >
              {m.statement.varianceTabDomains}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Growth Drivers */}
          <div className="min-w-0 space-y-2 lg:col-span-6">
            <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--cl-status-warning)' }}>
              <TrendingUp className="h-3.5 w-3.5" />
              {m.statement.varianceIncreasesTitle}
            </div>
            {varianceInc.length === 0 ? (
              <div className="rounded-lg border border-dashed p-4 text-xs text-[var(--cl-text-muted)]" style={{ borderColor: 'var(--cl-border-subtle)' }}>
                {m.statement.varianceEmpty}
              </div>
            ) : (
              <div className="cl-list-stack space-y-1.5">
                {varianceInc.map((item) => (
                  <button
                    type="button"
                    key={item.name}
                    onClick={() => handleOpenTarget(item.kind, item.name)}
                    className="cl-list-item flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition hover:border-[var(--cl-border-focus)]"
                    style={{ borderColor: 'var(--cl-border-subtle)', backgroundColor: 'var(--cl-bg-sidebar)' }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-medium">
                        <span className="truncate">{renderVarianceLabel(item.name, item.kind, item.service_tag)}</span>
                        {item.is_new && (
                          <span
                            className="shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-semibold"
                            style={{
                              backgroundColor: 'var(--cl-accent-soft)',
                              color: 'var(--cl-accent-primary)',
                            }}
                          >
                            {m.statement.varianceNewBadge}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-[var(--cl-text-muted)]">
                        {formatBytes(item.prev_bytes)} → {formatBytes(item.current_bytes)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <div className="font-semibold" style={{ color: 'var(--cl-status-warning)' }}>
                        +{formatBytes(item.delta_bytes)}
                      </div>
                      <div className="text-[10px] text-[var(--cl-text-muted)]">
                        {item.is_new ? m.statement.varianceNewBadge : `+${item.delta_pct.toFixed(1)}%`}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Reductions & New Entrants */}
          <div className="min-w-0 space-y-3 lg:col-span-6">
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--cl-status-success)' }}>
                <TrendingDown className="h-3.5 w-3.5" />
                {m.statement.varianceDecreasesTitle}
              </div>
              {varianceDec.length === 0 ? (
                <div className="rounded-lg border border-dashed p-3 text-xs text-[var(--cl-text-muted)]" style={{ borderColor: 'var(--cl-border-subtle)' }}>
                  {m.statement.varianceEmpty}
                </div>
              ) : (
                <div className="cl-list-stack space-y-1.5">
                  {varianceDec.map((item) => (
                    <button
                      type="button"
                      key={item.name}
                      onClick={() => handleOpenTarget(item.kind, item.name)}
                      className="cl-list-item flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition hover:border-[var(--cl-border-focus)]"
                      style={{ borderColor: 'var(--cl-border-subtle)', backgroundColor: 'var(--cl-bg-sidebar)' }}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium">
                          {renderVarianceLabel(item.name, item.kind, item.service_tag)}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-[var(--cl-text-muted)]">
                          {formatBytes(item.prev_bytes)} → {formatBytes(item.current_bytes)}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <div className="font-semibold" style={{ color: 'var(--cl-status-success)' }}>
                          -{formatBytes(Math.abs(item.delta_bytes))}
                        </div>
                        <div className="text-[10px] text-[var(--cl-text-muted)]">
                          {item.delta_pct.toFixed(1)}%
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {varianceNew.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--cl-text-secondary)]">
                  <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--cl-accent-primary)' }} />
                  {m.statement.varianceNewTitle}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {varianceNew.map((item) => (
                    <button
                      type="button"
                      key={item.name}
                      onClick={() => handleOpenTarget(item.kind, item.name)}
                      className="cl-pill"
                    >
                      <span>{renderVarianceLabel(item.name, item.kind, item.service_tag)}</span>
                      <span className="font-mono text-[10px]" style={{ color: 'var(--cl-accent-primary)' }}>
                        {formatBytes(item.current_bytes)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Reconciliation Ledger */}
      <div className="cl-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{m.statement.ledgerTitle}</h2>
          <div className="cl-segment">
            {(
              [
                { k: 'billing', l: m.statement.ledgerTabBilling },
                { k: 'apps', l: m.statement.ledgerTabApps },
                { k: 'domains', l: m.statement.ledgerTabDomains },
                { k: 'devices', l: m.statement.ledgerTabDevices },
              ] as const
            ).map((t) => (
              <button
                type="button"
                key={t.k}
                onClick={() => setLedgerTab(t.k)}
                className={`cl-segment-item ${ledgerTab === t.k ? 'cl-segment-item-active' : ''}`}
              >
                {t.l}
              </button>
            ))}
          </div>
        </div>

        {/* Proxy Group Summary Chips inside Billing Tab */}
        {ledgerTab === 'billing' && (st?.proxy_groups?.length ?? 0) > 0 && (
          <div className="mb-3">
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--cl-text-muted)]">
              <Layers className="h-3.5 w-3.5" />
              {m.statement.proxyGroupsHeading}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {st!.proxy_groups.slice(0, 10).map((g) => (
                <div
                  key={g.proxy_group}
                  className="rounded-lg border px-2.5 py-2 text-xs"
                  style={{ borderColor: 'var(--cl-border-subtle)', backgroundColor: 'var(--cl-bg-sidebar)' }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-semibold">{g.proxy_group}</span>
                    <span className="shrink-0 font-mono text-[10px] text-[var(--cl-text-muted)]">
                      {m.statement.proxyGroupNodesCount(g.node_count)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-baseline justify-between font-mono text-[11px] tabular-nums">
                    <span style={{ color: 'var(--cl-accent-primary)' }}>{formatBytes(g.raw_bytes)}</span>
                    <span className="text-[10px] text-[var(--cl-text-muted)]">{g.share_pct.toFixed(1)}%</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="cl-thin-scroll max-h-[460px] overflow-auto">
          {ledgerTab === 'billing' && (
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 border-b text-[11px] text-[var(--cl-text-muted)]" style={{ borderColor: 'var(--cl-border-subtle)', backgroundColor: 'var(--cl-bg-surface)' }}>
                <tr>
                  <th className="py-2 pr-3 font-medium">{m.statement.colNode}</th>
                  <th className="px-2 py-2 font-medium">{m.statement.colProxyGroup}</th>
                  <th className="px-2 py-2 font-medium">{m.statement.colRoute}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colMultiplier}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colRawBytes}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colBilledBytes}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colBilledShare}</th>
                  <th className="pl-2 py-2 text-right font-medium">{m.statement.colConns}</th>
                </tr>
              </thead>
              <tbody>
                {(st?.billing_ledger ?? []).map((row) => (
                  <tr
                    key={`${row.egress_node}-${row.route_type}`}
                    className="border-b transition hover:bg-[var(--cl-bg-surface-hover)]"
                    style={{ borderColor: 'var(--cl-border-subtle)' }}
                  >
                    <td className="py-2 pr-3 font-medium">{row.egress_node}</td>
                    <td className="px-2 py-2 text-[var(--cl-text-secondary)]">{row.proxy_group || '—'}</td>
                    <td className="px-2 py-2 font-mono text-[11px]">
                      <span
                        style={{
                          color:
                            row.route_type === 'PROXY'
                              ? 'var(--cl-metric-proxy)'
                              : row.route_type === 'DIRECT'
                                ? 'var(--cl-metric-direct)'
                                : 'var(--cl-metric-reject)',
                        }}
                      >
                        {row.route_type}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">{row.multiplier.toFixed(2)}x</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">{formatBytes(row.raw_bytes)}</td>
                    <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums" style={{ color: 'var(--cl-metric-billed)' }}>
                      {row.route_type === 'PROXY' ? formatBytes(row.billed_bytes) : '—'}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums text-[var(--cl-text-muted)]">
                      {row.route_type === 'PROXY' ? `${row.billed_share_pct.toFixed(1)}%` : '0.0%'}
                    </td>
                    <td className="pl-2 py-2 text-right font-mono tabular-nums text-[var(--cl-text-muted)]">
                      {formatNumber(row.conn_count)}
                    </td>
                  </tr>
                ))}
                {st && st.billing_ledger.length > 0 && (
                  <tr className="font-semibold" style={{ backgroundColor: 'var(--cl-bg-sidebar)' }}>
                    <td className="py-2 pr-3" colSpan={4}>{m.statement.totalRowLabel}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">{formatBytes(st.kpi.total_bytes)}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: 'var(--cl-metric-billed)' }}>
                      {formatBytes(st.kpi.billed_bytes)}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">100.0%</td>
                    <td className="pl-2 py-2 text-right font-mono tabular-nums">{formatNumber(st.kpi.total_conns)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {(ledgerTab === 'apps' || ledgerTab === 'domains') && (
            <table className="w-full min-w-[700px] border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 border-b text-[11px] text-[var(--cl-text-muted)]" style={{ borderColor: 'var(--cl-border-subtle)', backgroundColor: 'var(--cl-bg-surface)' }}>
                <tr>
                  <th className="py-2 pr-3 font-medium">{m.statement.colName}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colTotalBytes}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colPrevDelta}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colProxyBytes}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colDirectBytes}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colBilledBytes}</th>
                  <th className="pl-2 py-2 text-right font-medium">{m.statement.colSharePct}</th>
                </tr>
              </thead>
              <tbody>
                {(ledgerTab === 'apps' ? st?.app_ledger ?? [] : st?.domain_ledger ?? []).map((row) => {
                  const tag = ledgerTab === 'domains' ? resolveServiceTag(row.service_tag, row.name) : ''
                  return (
                    <tr
                      key={row.name}
                      onClick={() => handleOpenTarget(ledgerTab === 'apps' ? 'app' : 'domain', row.name)}
                      className="cursor-pointer border-b transition hover:bg-[var(--cl-bg-surface-hover)]"
                      style={{ borderColor: 'var(--cl-border-subtle)' }}
                    >
                      <td className="py-2 pr-3 font-medium">
                        <span>{ledgerTab === 'apps' ? resolveProcessName(row.name) : displayDomain(row.name)}</span>
                        {tag && (
                          <span
                            className="ml-2 rounded px-1.5 py-0.5 text-[10px]"
                            style={{ backgroundColor: 'var(--cl-accent-soft)', color: 'var(--cl-accent-primary)' }}
                          >
                            {tag}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums">{formatBytes(row.total_bytes)}</td>
                      <td className="px-2 py-2 text-right">
                        <DeltaBadge
                          hasPrev={row.prev_bytes > 0}
                          pct={row.delta_pct}
                          label={row.prev_bytes > 0 ? `${row.delta_pct >= 0 ? '+' : ''}${row.delta_pct.toFixed(1)}%` : m.statement.varianceNewBadge}
                        />
                      </td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums text-[var(--cl-text-secondary)]">
                        {formatBytes(row.proxy_bytes)}
                      </td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums text-[var(--cl-text-secondary)]">
                        {formatBytes(row.direct_bytes)}
                      </td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: 'var(--cl-metric-billed)' }}>
                        {formatBytes(row.billed_bytes)}
                      </td>
                      <td className="pl-2 py-2 text-right font-mono tabular-nums text-[var(--cl-text-muted)]">
                        {row.share_pct.toFixed(1)}%
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}

          {ledgerTab === 'devices' && (
            <table className="w-full min-w-[660px] border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 border-b text-[11px] text-[var(--cl-text-muted)]" style={{ borderColor: 'var(--cl-border-subtle)', backgroundColor: 'var(--cl-bg-surface)' }}>
                <tr>
                  <th className="py-2 pr-3 font-medium">{m.statement.colDevice}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colTotalBytes}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colPrevDelta}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colProxyBytes}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colDirectBytes}</th>
                  <th className="px-2 py-2 text-right font-medium">{m.statement.colBilledBytes}</th>
                  <th className="pl-2 py-2 text-right font-medium">{m.statement.colSharePct}</th>
                </tr>
              </thead>
              <tbody>
                {(st?.device_ledger ?? []).map((dev) => (
                  <tr
                    key={dev.device_id}
                    className="border-b transition hover:bg-[var(--cl-bg-surface-hover)]"
                    style={{ borderColor: 'var(--cl-border-subtle)' }}
                  >
                    <td className="py-2 pr-3 font-medium">
                      {dev.device_name}
                      <span className="ml-2 font-mono text-[10px] uppercase text-[var(--cl-text-muted)]">{dev.os}</span>
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums">{formatBytes(dev.total_bytes)}</td>
                    <td className="px-2 py-2 text-right">
                      <DeltaBadge
                        hasPrev={dev.prev_bytes > 0}
                        pct={dev.delta_pct}
                        label={dev.prev_bytes > 0 ? `${dev.delta_pct >= 0 ? '+' : ''}${dev.delta_pct.toFixed(1)}%` : '—'}
                      />
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">{formatBytes(dev.proxy_bytes)}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">{formatBytes(dev.direct_bytes)}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: 'var(--cl-metric-billed)' }}>
                      {formatBytes(dev.billed_bytes)}
                    </td>
                    <td className="pl-2 py-2 text-right font-mono tabular-nums text-[var(--cl-text-muted)]">
                      {dev.share_pct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Share Poster PNG Modal (Portaled above floating Dock) */}
      {posterUrl &&
        st &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
            onClick={() => setPosterUrl(null)}
          >
            <div
              data-testid="statement-poster-modal"
              className="cl-popover flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="flex items-center justify-between gap-3 border-b px-5 py-3.5"
                style={{ borderColor: 'var(--cl-border-subtle)' }}
              >
                <div>
                  <h3 className="text-sm font-bold">{m.statement.posterModalTitle}</h3>
                  <p className="text-[11px] text-[var(--cl-text-muted)]">{m.statement.posterModalSubtitle}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPosterUrl(null)}
                  className="cl-icon-btn"
                  aria-label={m.common.close}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="cl-thin-scroll flex-1 overflow-y-auto p-4 text-center">
                <img
                  src={posterUrl}
                  alt={m.statement.posterModalTitle}
                  className="mx-auto max-h-[65vh] w-auto rounded-xl border shadow-lg"
                  style={{ borderColor: 'var(--cl-border-subtle)' }}
                />
              </div>

              <div
                className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3"
                style={{ borderColor: 'var(--cl-border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => void handleCopyPosterImage()}
                  className="cl-btn-secondary !h-8 !px-3 !text-xs"
                >
                  {copiedPoster ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedPoster ? m.common.copied : m.statement.copyImageBtn}
                </button>
                <button
                  type="button"
                  onClick={() => downloadDataURL(posterUrl, `clashlens-statement-${st.meta.statement_no}.png`)}
                  className="cl-btn-primary !h-8 !px-3 !text-xs"
                >
                  <Download className="h-3.5 w-3.5" />
                  {m.statement.downloadPngBtn}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
