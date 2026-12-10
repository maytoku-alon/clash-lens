import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useI18n } from '../i18n/I18nProvider'
import type { CalendarQuickKey, CustomTimeRange, RangePreset } from '../types/api'
import { buildDateRange, buildQuickCalendarRange, formatDateYMD } from '../utils/format'

const PRESETS: RangePreset[] = ['1h', '24h', '7d', '30d', '90d', '1y']

interface DateRangePickerProps {
  preset: RangePreset
  customRange: CustomTimeRange | null
  onPresetChange: (p: RangePreset) => void
  onCustomRangeChange: (r: CustomTimeRange | null) => void
}

function buildCalendarCells(year: number, monthIndex: number): { date: Date; ymd: string; inMonth: boolean }[] {
  const firstOfMonth = new Date(year, monthIndex, 1)
  const startOffset = (firstOfMonth.getDay() + 6) % 7 // Monday = 0
  const gridStart = new Date(year, monthIndex, 1 - startOffset)
  const cells: { date: Date; ymd: string; inMonth: boolean }[] = []
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i)
    cells.push({
      date: d,
      ymd: formatDateYMD(d),
      inMonth: d.getMonth() === monthIndex,
    })
  }
  return cells
}

export function DateRangePicker({
  preset,
  customRange,
  onPresetChange,
  onCustomRangeChange,
}: DateRangePickerProps) {
  const { m } = useI18n()
  const [open, setOpen] = useState(false)
  const triggerWrapRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 56,
    left: 16,
    width: 492,
  })

  const today = useMemo(() => new Date(), [])
  const todayYMD = useMemo(() => formatDateYMD(today), [today])

  const [viewYear, setViewYear] = useState(() => today.getFullYear())
  const [viewMonth, setViewMonth] = useState(() => today.getMonth())
  const [draftStart, setDraftStart] = useState<string>(todayYMD)
  const [draftEnd, setDraftEnd] = useState<string | null>(todayYMD)
  const [hoverDate, setHoverDate] = useState<string | null>(null)
  const [includeTime, setIncludeTime] = useState(false)
  const [startTime, setStartTime] = useState('00:00')
  const [endTime, setEndTime] = useState('23:59')

  const syncDraftFromCurrent = () => {
    if (customRange) {
      setDraftStart(customRange.startDate)
      setDraftEnd(customRange.endDate)
      setIncludeTime(Boolean(customRange.includeTime))
      setStartTime(customRange.startTime || '00:00')
      setEndTime(customRange.endTime || '23:59')
      const [yStr, mStr] = customRange.endDate.split('-')
      const y = Number(yStr)
      const mo = Number(mStr) - 1
      if (Number.isFinite(y) && Number.isFinite(mo) && mo >= 0 && mo <= 11) {
        setViewYear(y)
        setViewMonth(mo)
      }
    } else {
      const now = new Date()
      const nowYMD = formatDateYMD(now)
      setDraftStart(nowYMD)
      setDraftEnd(nowYMD)
      setIncludeTime(false)
      setStartTime('00:00')
      setEndTime('23:59')
      setViewYear(now.getFullYear())
      setViewMonth(now.getMonth())
    }
    setHoverDate(null)
  }

  const updatePopoverPosition = () => {
    const el = triggerWrapRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const width = Math.min(496, Math.max(300, window.innerWidth - 16))
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
    const maxTop = Math.max(8, window.innerHeight - 392)
    const top = Math.min(rect.bottom + 8, maxTop)
    setCoords({ top, left, width })
  }

  const handleToggleOpen = () => {
    if (!open) {
      syncDraftFromCurrent()
      updatePopoverPosition()
      setOpen(true)
    } else {
      setOpen(false)
    }
  }

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (triggerWrapRef.current?.contains(target)) return
      if (popoverRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onResize = () => updatePopoverPosition()
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onResize)
    }
  }, [open])

  const cells = useMemo(() => buildCalendarCells(viewYear, viewMonth), [viewYear, viewMonth])

  const canGoNextMonth = viewYear < today.getFullYear() || (viewYear === today.getFullYear() && viewMonth < today.getMonth())

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1)
      setViewMonth(11)
    } else {
      setViewMonth((mo) => mo - 1)
    }
  }

  const goNextMonth = () => {
    if (!canGoNextMonth) return
    if (viewMonth === 11) {
      setViewYear((y) => y + 1)
      setViewMonth(0)
    } else {
      setViewMonth((mo) => mo + 1)
    }
  }

  const handleDayClick = (ymd: string) => {
    if (ymd > todayYMD) return
    if (draftEnd !== null) {
      setDraftStart(ymd)
      setDraftEnd(null)
    } else {
      if (ymd < draftStart) {
        setDraftEnd(draftStart)
        setDraftStart(ymd)
      } else {
        setDraftEnd(ymd)
      }
    }
  }

  const effectiveStart = (() => {
    if (draftEnd !== null) return draftStart <= draftEnd ? draftStart : draftEnd
    if (hoverDate && hoverDate <= todayYMD) return draftStart <= hoverDate ? draftStart : hoverDate
    return draftStart
  })()

  const effectiveEnd = (() => {
    if (draftEnd !== null) return draftStart <= draftEnd ? draftEnd : draftStart
    if (hoverDate && hoverDate <= todayYMD) return draftStart <= hoverDate ? hoverDate : draftStart
    return draftStart
  })()

  const quickNaturalItems: { key: CalendarQuickKey; label: string }[] = [
    { key: 'yesterday', label: m.topbar.quickYesterday },
    { key: 'thisWeek', label: m.topbar.quickThisWeek },
    { key: 'thisMonth', label: m.topbar.quickThisMonth },
    { key: 'lastMonth', label: m.topbar.quickLastMonth },
  ]

  const handleApply = () => {
    const start = draftStart
    const end = draftEnd ?? draftStart
    onCustomRangeChange(
      buildDateRange(start, end, {
        includeTime,
        startTime,
        endTime,
      }),
    )
    setOpen(false)
  }

  return (
    <div ref={triggerWrapRef} className="inline-flex shrink-0 items-center">
      {customRange ? (
        <div className="cl-btn-accent !h-7 !gap-0 !p-0 overflow-hidden font-mono text-[11px]">
          <button
            type="button"
            data-testid="time-range-trigger"
            onClick={handleToggleOpen}
            className="inline-flex h-full cursor-pointer items-center gap-1.5 pl-2.5 pr-1.5 transition hover:bg-black/5 dark:hover:bg-white/5"
            aria-expanded={open}
          >
            <Calendar className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
            <span className="whitespace-nowrap">{customRange.label}</span>
            <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
          </button>
          <button
            type="button"
            data-testid="time-range-clear"
            onClick={() => {
              setOpen(false)
              onCustomRangeChange(null)
            }}
            className="inline-flex h-full cursor-pointer items-center border-l px-1.5 opacity-80 transition hover:opacity-100"
            style={{ borderColor: 'var(--cl-border-focus)' }}
            title={m.topbar.clearCustomRange}
            aria-label={m.topbar.clearCustomRange}
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          data-testid="time-range-trigger"
          onClick={handleToggleOpen}
          className={`cl-pill font-mono ${open ? 'cl-pill-active' : ''}`}
          aria-expanded={open}
        >
          <Calendar className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
          <span>{m.topbar.presetTriggerLabel(preset)}</span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
        </button>
      )}

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            data-testid="time-range-popover"
            className="cl-popover fixed z-[75] overflow-hidden rounded-xl border shadow-2xl"
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              maxWidth: 'calc(100vw - 16px)',
            }}
          >
            <div className="flex flex-col sm:flex-row">
              {/* Left Quick Select Column */}
              <div
                className="flex shrink-0 flex-col justify-between border-b p-2.5 sm:w-[152px] sm:border-r sm:border-b-0"
                style={{ borderColor: 'var(--cl-border-subtle)' }}
              >
                <div className="space-y-1">
                  <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--cl-text-muted)]">
                    {m.topbar.quickRolling}
                  </div>
                  <div className="grid grid-cols-3 gap-1 sm:grid-cols-1">
                    {PRESETS.map((p) => {
                      const active = !customRange && preset === p
                      return (
                        <button
                          key={p}
                          type="button"
                          data-testid={`quick-preset-${p}`}
                          onClick={() => {
                            onCustomRangeChange(null)
                            onPresetChange(p)
                            setOpen(false)
                          }}
                          className="flex h-7 w-full cursor-pointer items-center justify-between rounded-md px-2 text-left text-[11px] font-medium transition"
                          style={
                            active
                              ? {
                                  backgroundColor: 'var(--cl-accent-soft)',
                                  color: 'var(--cl-accent-primary)',
                                  boxShadow: 'inset 0 0 0 1px var(--cl-border-focus)',
                                }
                              : {
                                  color: 'var(--cl-text-secondary)',
                                }
                          }
                        >
                          <span className="truncate font-mono">{m.topbar.presetOptionLabel(p)}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div
                  className="mt-2 space-y-1 border-t pt-2"
                  style={{ borderColor: 'var(--cl-border-subtle)' }}
                >
                  <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--cl-text-muted)]">
                    {m.topbar.quickNatural}
                  </div>
                  <div className="grid grid-cols-2 gap-1 sm:grid-cols-1">
                    {quickNaturalItems.map((item) => {
                      const active = customRange?.quickKey === item.key
                      return (
                        <button
                          key={item.key}
                          type="button"
                          data-testid={`quick-cal-${item.key}`}
                          onClick={() => {
                            onCustomRangeChange(buildQuickCalendarRange(item.key, item.label))
                            setOpen(false)
                          }}
                          className="flex h-7 w-full cursor-pointer items-center rounded-md px-2 text-left text-[11px] font-medium transition"
                          style={
                            active
                              ? {
                                  backgroundColor: 'var(--cl-accent-soft)',
                                  color: 'var(--cl-accent-primary)',
                                  boxShadow: 'inset 0 0 0 1px var(--cl-border-focus)',
                                }
                              : {
                                  color: 'var(--cl-text-secondary)',
                                }
                          }
                        >
                          <span className="truncate">{item.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              {/* Right Built-in Mini Calendar */}
              <div className="flex min-w-0 flex-1 flex-col justify-between p-3">
                <div>
                  {/* Month Navigation */}
                  <div className="mb-2 flex items-center justify-between">
                    <button
                      type="button"
                      data-testid="cal-prev-month"
                      onClick={goPrevMonth}
                      className="cl-icon-btn !h-6 !w-6"
                      aria-label="Previous month"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <div className="font-mono text-xs font-semibold">
                      {m.topbar.calendarMonthLabel(viewYear, viewMonth)}
                    </div>
                    <button
                      type="button"
                      data-testid="cal-next-month"
                      onClick={goNextMonth}
                      disabled={!canGoNextMonth}
                      className="cl-icon-btn !h-6 !w-6 disabled:pointer-events-none disabled:opacity-35"
                      aria-label="Next month"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Weekday Labels */}
                  <div className="mb-1 grid grid-cols-7 text-center text-[10px] font-medium text-[var(--cl-text-muted)]">
                    {m.topbar.calendarWeekdays.map((wd) => (
                      <span key={wd} className="py-1">
                        {wd}
                      </span>
                    ))}
                  </div>

                  {/* 42-cell Calendar Grid */}
                  <div className="grid grid-cols-7 gap-y-0.5">
                    {cells.map((c) => {
                      const disabled = c.ymd > todayYMD
                      const isEndpoint = c.ymd === effectiveStart || c.ymd === effectiveEnd
                      const isInRange = c.ymd > effectiveStart && c.ymd < effectiveEnd
                      const isToday = c.ymd === todayYMD

                      return (
                        <button
                          key={c.ymd}
                          type="button"
                          data-testid={`cal-day-${c.ymd}`}
                          disabled={disabled}
                          onMouseEnter={() => {
                            if (draftEnd === null && !disabled) setHoverDate(c.ymd)
                          }}
                          onClick={() => handleDayClick(c.ymd)}
                          className={`relative flex h-7 items-center justify-center rounded-md font-mono text-[11px] tabular-nums transition ${
                            disabled ? 'cursor-not-allowed opacity-30' : 'cursor-pointer hover:bg-[var(--cl-bg-surface-hover)]'
                          } ${!c.inMonth && !isEndpoint ? 'opacity-45' : ''}`}
                          style={
                            isEndpoint
                              ? {
                                  backgroundColor: 'var(--cl-accent-soft)',
                                  color: 'var(--cl-accent-primary)',
                                  boxShadow: 'inset 0 0 0 1px var(--cl-border-focus)',
                                  fontWeight: 700,
                                }
                              : isInRange
                                ? {
                                    backgroundColor: 'var(--cl-bg-surface-hover)',
                                    color: 'var(--cl-text-primary)',
                                  }
                                : undefined
                          }
                        >
                          <span>{c.date.getDate()}</span>
                          {isToday && !isEndpoint && (
                            <span
                              className="absolute bottom-0.5 h-1 w-1 rounded-full"
                              style={{ backgroundColor: 'var(--cl-accent-primary)' }}
                            />
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Draft Readout + Optional Time + Apply */}
                <div
                  className="mt-2.5 space-y-2 border-t pt-2.5"
                  style={{ borderColor: 'var(--cl-border-subtle)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono text-[var(--cl-text-primary)] tabular-nums">
                      {effectiveStart} ~ {effectiveEnd}
                    </span>
                    <label className="flex cursor-pointer items-center gap-1.5 text-[var(--cl-text-muted)]">
                      <input
                        type="checkbox"
                        checked={includeTime}
                        onChange={(e) => setIncludeTime(e.target.checked)}
                        className="h-3.5 w-3.5 rounded"
                        style={{ accentColor: 'var(--cl-accent-primary)' }}
                      />
                      <span>{m.topbar.includeTimeLabel}</span>
                    </label>
                  </div>

                  {draftEnd === null && (
                    <div className="text-[10px] text-[var(--cl-accent-primary)]">{m.topbar.selectEndHint}</div>
                  )}

                  {includeTime && (
                    <div className="flex items-center gap-2">
                      <input
                        type="time"
                        value={startTime}
                        onChange={(e) => setStartTime(e.target.value || '00:00')}
                        className="cl-input !h-7 flex-1 font-mono text-[11px]"
                      />
                      <span className="text-xs text-[var(--cl-text-muted)]">~</span>
                      <input
                        type="time"
                        value={endTime}
                        onChange={(e) => setEndTime(e.target.value || '23:59')}
                        className="cl-input !h-7 flex-1 font-mono text-[11px]"
                      />
                    </div>
                  )}

                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      className="cl-btn-secondary !h-7 !px-2.5 !text-[11px]"
                    >
                      {m.common.cancel}
                    </button>
                    <button
                      type="button"
                      data-testid="time-range-apply"
                      onClick={handleApply}
                      className="cl-btn-primary !h-7 !px-3 !text-[11px]"
                    >
                      {m.topbar.applyRange}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
