import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCheck,
  Info,
  RefreshCw,
  Settings,
  ShieldCheck,
} from 'lucide-react'
import { useI18n } from '../i18n/I18nProvider'
import { useTheme } from '../theme/ThemeProvider'
import type { AlertItem, AlertsResponse } from '../types/api'
import { formatBytes, formatDateYMD, formatRelativeTime } from '../utils/format'
import { maskHostOrDomain } from '../utils/privacy'

const READ_ALERTS_KEY = 'clashlens_read_alerts'

function readStoredIds(): string[] {
  try {
    const raw = localStorage.getItem(READ_ALERTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function saveStoredIds(ids: string[]): void {
  try {
    localStorage.setItem(READ_ALERTS_KEY, JSON.stringify(ids))
  } catch {
    // ignore storage errors
  }
}

interface AlertsPopoverProps {
  alerts: AlertsResponse | null
  onRefresh: () => void
  onInspectApp: (processDisplay: string, dayDate?: string) => void
  onInspectDay: (dayDate: string) => void
  onOpenNodes: () => void
  onOpenDevices: (subTab: 'devices' | 'settings') => void
}

type FilterTab = 'all' | 'burst' | 'quota' | 'device'

export function AlertsPopover({
  alerts,
  onRefresh,
  onInspectApp,
  onInspectDay,
  onOpenNodes,
  onOpenDevices,
}: AlertsPopoverProps) {
  const { privacyMode } = useTheme()
  const { lang, m, resolveProcessName } = useI18n()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<FilterTab>('all')
  const [readIds, setReadIds] = useState<string[]>(readStoredIds)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 56,
    left: 16,
    width: 400,
  })

  const items = alerts?.items ?? []

  // Prune stale read IDs once active alert list updates
  useEffect(() => {
    if (!alerts) return
    const active = new Set(alerts.items.map((a) => a.id))
    setReadIds((prev) => {
      const next = prev.filter((id) => active.has(id))
      if (next.length !== prev.length) saveStoredIds(next)
      return next
    })
  }, [alerts])

  const readSet = useMemo(() => new Set(readIds), [readIds])
  const unreadItems = useMemo(() => items.filter((it) => !readSet.has(it.id)), [items, readSet])
  const hasUnreadCritical = unreadItems.some((it) => it.severity === 'critical')
  const hasUnreadWarning = unreadItems.some((it) => it.severity === 'warning')

  const updateCoords = () => {
    const el = triggerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const width = Math.min(420, Math.max(300, window.innerWidth - 16))
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
    const maxTop = Math.max(8, window.innerHeight - 460)
    const top = Math.min(rect.bottom + 8, maxTop)
    setCoords({ top, left, width })
  }

  const handleToggle = () => {
    if (!open) {
      updateCoords()
      setOpen(true)
    } else {
      setOpen(false)
    }
  }

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (triggerRef.current?.contains(target)) return
      if (popoverRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onResize = () => updateCoords()
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onResize)
    }
  }, [open])

  const markRead = (id: string) => {
    setReadIds((prev) => {
      if (prev.includes(id)) return prev
      const next = [...prev, id]
      saveStoredIds(next)
      return next
    })
  }

  const markAllRead = () => {
    const allIds = items.map((i) => i.id)
    setReadIds(allIds)
    saveStoredIds(allIds)
  }

  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      if (filter === 'burst') return it.kind === 'burst_spike'
      if (filter === 'quota') return it.kind === 'quota_warning'
      if (filter === 'device') return it.kind === 'device_offline' || it.kind === 'diagnostic'
      return true
    })
  }, [items, filter])

  const renderAlertCopy = (it: AlertItem): { title: string; desc: string } => {
    if (it.kind === 'burst_spike') {
      const proc = resolveProcessName(it.process_display || '')
      const dom = it.root_domain ? maskHostOrDomain(it.root_domain, privacyMode) : ''
      const thMb = alerts?.burst_threshold_mb || Math.round((it.threshold_bytes || 0) / (1024 * 1024)) || 200
      return {
        title: m.alerts.burstTitle(proc),
        desc: m.alerts.burstDesc(it.device_name || it.device_id || '-', formatBytes(it.bytes), thMb, dom, it.baseline_ratio || 0),
      }
    }
    if (it.kind === 'quota_warning') {
      const pct = it.used_percent || 0
      const title =
        pct >= 95
          ? m.alerts.quotaCritTitle
          : pct >= 80
            ? m.alerts.quotaWarnTitle
            : m.alerts.quotaProjTitle
      return {
        title,
        desc: m.alerts.quotaDesc(pct, it.projected_gb || 0, it.quota_gb || 0, it.days_remaining ?? 0),
      }
    }
    if (it.kind === 'device_offline') {
      const mins = Math.max(1, Math.round((it.offline_sec || 0) / 60))
      return {
        title: m.alerts.offlineTitle(it.device_name || it.device_id || '-'),
        desc: m.alerts.offlineDesc(mins),
      }
    }
    return {
      title: m.alerts.diagTitle,
      desc: m.alerts.diagDesc(it.device_name || it.device_id || '-'),
    }
  }

  const severityColor = (sev: AlertItem['severity']) => {
    if (sev === 'critical') return 'var(--cl-status-danger)'
    if (sev === 'warning') return 'var(--cl-status-warning)'
    return 'var(--cl-accent-primary)'
  }

  const severityLabel = (sev: AlertItem['severity']) => {
    if (sev === 'critical') return m.alerts.sevCritical
    if (sev === 'warning') return m.alerts.sevWarning
    return m.alerts.sevInfo
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="alerts-trigger"
        onClick={handleToggle}
        className={`cl-icon-btn relative ${open ? 'border-[var(--cl-border-focus)] text-[var(--cl-accent-primary)]' : ''}`}
        title={m.topbar.alertsTitle}
        aria-expanded={open}
      >
        <Bell className="h-3.5 w-3.5" strokeWidth={1.6} />
        {unreadItems.length > 0 && (
          <span
            data-testid="alerts-unread-badge"
            className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[9px] font-bold leading-none text-white shadow"
            style={{
              backgroundColor: hasUnreadCritical
                ? 'var(--cl-status-danger)'
                : hasUnreadWarning
                  ? 'var(--cl-status-warning)'
                  : 'var(--cl-accent-primary)',
            }}
          >
            {unreadItems.length > 9 ? '9+' : unreadItems.length}
          </span>
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            data-testid="alerts-popover"
            className="cl-popover fixed z-[75] flex max-h-[min(520px,calc(100vh-80px))] flex-col overflow-hidden rounded-xl border shadow-2xl"
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
            }}
          >
            {/* Header */}
            <div className="border-b px-3.5 py-2.5" style={{ borderColor: 'var(--cl-border-subtle)' }}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Bell className="h-3.5 w-3.5" style={{ color: 'var(--cl-accent-primary)' }} />
                  <span className="text-xs font-bold">{m.alerts.title}</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={onRefresh}
                    className="cl-btn-secondary !h-6 !px-1.5 !text-[10px]"
                    title={m.alerts.refreshBtn}
                  >
                    <RefreshCw className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false)
                      onOpenDevices('settings')
                    }}
                    className="cl-btn-secondary !h-6 !px-2 !text-[10px]"
                  >
                    <Settings className="h-3 w-3" />
                    {m.alerts.thresholdSettingsBtn}
                  </button>
                </div>
              </div>
              <p className="mt-1 text-[10px] text-[var(--cl-text-muted)]">
                {m.alerts.subtitle(alerts?.burst_threshold_mb ?? 200)}
              </p>

              {/* Category Filter + Mark All Read */}
              <div className="mt-2 flex items-center justify-between gap-2">
                <div className="cl-segment">
                  {(
                    [
                      { k: 'all', l: m.alerts.filterAll },
                      { k: 'burst', l: m.alerts.filterBurst },
                      { k: 'quota', l: m.alerts.filterQuota },
                      { k: 'device', l: m.alerts.filterDevice },
                    ] as const
                  ).map((tab) => (
                    <button
                      type="button"
                      key={tab.k}
                      onClick={() => setFilter(tab.k)}
                      className={`cl-segment-item !px-2 !text-[10px] ${filter === tab.k ? 'cl-segment-item-active' : ''}`}
                    >
                      {tab.l}
                    </button>
                  ))}
                </div>
                {unreadItems.length > 0 && (
                  <button
                    type="button"
                    data-testid="alerts-mark-all-read"
                    onClick={markAllRead}
                    className="inline-flex cursor-pointer items-center gap-1 text-[10px] font-medium transition hover:opacity-80"
                    style={{ color: 'var(--cl-accent-primary)' }}
                  >
                    <CheckCheck className="h-3 w-3" />
                    {m.alerts.markAllRead}
                  </button>
                )}
              </div>
            </div>

            {/* Body */}
            <div className="cl-thin-scroll flex-1 space-y-2 overflow-y-auto p-3">
              {filteredItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-center">
                  <ShieldCheck className="h-7 w-7 opacity-75" style={{ color: 'var(--cl-status-success)' }} />
                  <div className="mt-2 text-xs font-semibold">{m.alerts.emptyTitle}</div>
                  <div className="mt-0.5 max-w-[260px] text-[11px] text-[var(--cl-text-muted)]">
                    {m.alerts.emptyDesc}
                  </div>
                </div>
              ) : (
                filteredItems.map((it) => {
                  const isRead = readSet.has(it.id)
                  const copy = renderAlertCopy(it)
                  const col = severityColor(it.severity)
                  const spikeDay = it.bucket_ts ? formatDateYMD(new Date(it.bucket_ts * 1000)) : undefined

                  return (
                    <div
                      key={it.id}
                      className={`rounded-lg border p-2.5 text-xs transition ${isRead ? 'opacity-70' : ''}`}
                      style={{
                        borderColor: isRead ? 'var(--cl-border-subtle)' : 'var(--cl-border-focus)',
                        backgroundColor: 'var(--cl-bg-sidebar)',
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-2">
                          <span className="mt-0.5 shrink-0" style={{ color: col }}>
                            {it.severity === 'critical' ? (
                              <AlertCircle className="h-3.5 w-3.5" />
                            ) : it.severity === 'warning' ? (
                              <AlertTriangle className="h-3.5 w-3.5" />
                            ) : (
                              <Info className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className="rounded px-1 py-0.5 font-mono text-[9px] font-bold uppercase"
                                style={{
                                  backgroundColor: 'var(--cl-bg-surface)',
                                  color: col,
                                  border: '1px solid var(--cl-border-subtle)',
                                }}
                              >
                                {severityLabel(it.severity)}
                              </span>
                              <span className="font-semibold">{copy.title}</span>
                              {!isRead && (
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: col }}
                                />
                              )}
                            </div>
                            <p className="mt-1 text-[11px] leading-relaxed text-[var(--cl-text-secondary)]">
                              {copy.desc}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-[var(--cl-text-muted)]">
                          {formatRelativeTime(it.timestamp, lang)}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
                        {it.kind === 'burst_spike' && it.process_display && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                markRead(it.id)
                                setOpen(false)
                                onInspectApp(it.process_display!, spikeDay)
                              }}
                              className="cl-btn-secondary !h-6 !px-2 !text-[10px]"
                            >
                              {m.alerts.actInspectApp}
                            </button>
                            {spikeDay && (
                              <button
                                type="button"
                                onClick={() => {
                                  markRead(it.id)
                                  setOpen(false)
                                  onInspectDay(spikeDay)
                                }}
                                className="cl-btn-secondary !h-6 !px-2 !text-[10px]"
                              >
                                {m.alerts.actInspectDay}
                              </button>
                            )}
                          </>
                        )}
                        {it.kind === 'quota_warning' && (
                          <button
                            type="button"
                            onClick={() => {
                              markRead(it.id)
                              setOpen(false)
                              onOpenNodes()
                            }}
                            className="cl-btn-secondary !h-6 !px-2 !text-[10px]"
                          >
                            {m.alerts.actOpenNodes}
                          </button>
                        )}
                        {(it.kind === 'device_offline' || it.kind === 'diagnostic') && (
                          <button
                            type="button"
                            onClick={() => {
                              markRead(it.id)
                              setOpen(false)
                              onOpenDevices('devices')
                            }}
                            className="cl-btn-secondary !h-6 !px-2 !text-[10px]"
                          >
                            {m.alerts.actOpenDevices}
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
