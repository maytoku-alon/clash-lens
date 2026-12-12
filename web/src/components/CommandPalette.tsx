import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Activity,
  AppWindow,
  Calendar,
  EyeOff,
  Globe,
  Languages,
  LayoutDashboard,
  LayoutGrid,
  Maximize2,
  Monitor,
  Moon,
  Network,
  Palette,
  ReceiptText,
  Search,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react'
import { trafficApi, type QueryParams } from '../api/trafficApi'
import { useI18n } from '../i18n/I18nProvider'
import { useTheme } from '../theme/ThemeProvider'
import type { CustomTimeRange, DeviceInfo, RangePreset } from '../types/api'
import { buildQuickCalendarRange, formatBytes } from '../utils/format'
import { maskHostOrDomain } from '../utils/privacy'
import type { NavTab } from './LayoutShell'

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  query: QueryParams
  activeTab: NavTab
  devices: DeviceInfo[]
  selectedDeviceId: string
  preset: RangePreset
  customRange: CustomTimeRange | null
  onNavigateTab: (tab: NavTab) => void
  onOpenApp: (processDisplay: string) => void
  onOpenDomain: (rootDomain: string) => void
  onSelectDevice: (id: string) => void
  onPresetChange: (p: RangePreset) => void
  onCustomRangeChange: (r: CustomTimeRange | null) => void
  onOpenThemeGallery: () => void
  onOpenAlertSettings: () => void
  onToggleKiosk: () => void
}

interface PaletteCommand {
  id: string
  group: string
  label: string
  subtitle?: string
  keywords: string
  active?: boolean
  icon: typeof LayoutDashboard
  run: () => void
}

export function CommandPalette({
  open,
  onClose,
  query,
  activeTab,
  devices,
  selectedDeviceId,
  preset,
  customRange,
  onNavigateTab,
  onOpenApp,
  onOpenDomain,
  onSelectDevice,
  onPresetChange,
  onCustomRangeChange,
  onOpenThemeGallery,
  onOpenAlertSettings,
  onToggleKiosk,
}: CommandPaletteProps) {
  const {
    themeId,
    availableThemes,
    setThemeId,
    isDark,
    toggleColorMode,
    layout,
    setLayout,
    privacyMode,
    togglePrivacyMode,
  } = useTheme()
  const { m, toggleLang, resolveProcessName, resolveServiceTag } = useI18n()

  const [search, setSearch] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [topApps, setTopApps] = useState<{ name: string; bytes: number }[]>([])
  const [topDomains, setTopDomains] = useState<{ domain: string; tag?: string; bytes: number }[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setSearch('')
    setActiveIndex(0)
    const id = requestAnimationFrame(() => inputRef.current?.focus())
    let alive = true
    Promise.all([
      trafficApi.apps(query, '', 20).catch(() => null),
      trafficApi.domains(query, '', 20).catch(() => null),
    ]).then(([appsRes, domRes]) => {
      if (!alive) return
      if (appsRes) {
        setTopApps(appsRes.items.map((it) => ({ name: it.process_display, bytes: it.total_bytes })))
      }
      if (domRes) {
        setTopDomains(
          domRes.items.map((it) => ({
            domain: it.root_domain,
            tag: it.service_tag,
            bytes: it.total_bytes,
          })),
        )
      }
    })
    return () => {
      alive = false
      cancelAnimationFrame(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query.deviceId, query.scope, query.from, query.to])

  const allCommands = useMemo<PaletteCommand[]>(() => {
    const cmds: PaletteCommand[] = []

    // 1. Navigation
    const navItems: { tab: NavTab; label: string; icon: typeof LayoutDashboard; kw: string }[] = [
      { tab: 'overview', label: m.nav.overview, icon: LayoutDashboard, kw: 'overview dashboard home 总览大屏' },
      { tab: 'apps', label: m.nav.apps, icon: AppWindow, kw: 'apps domains explorer sankey 应用 网站' },
      { tab: 'nodes', label: m.nav.nodes, icon: Network, kw: 'nodes quota rules billing 节点 套餐 规则' },
      { tab: 'statement', label: m.nav.statement, icon: ReceiptText, kw: 'statement report financial export 报表 账单' },
      { tab: 'live', label: m.nav.live, icon: Activity, kw: 'live monitor websocket speed 实时监控' },
      { tab: 'devices', label: m.nav.devices, icon: Settings, kw: 'devices settings storage backup 设备 设置' },
    ]
    for (const nav of navItems) {
      cmds.push({
        id: `nav:${nav.tab}`,
        group: m.commandPalette.groupNav,
        label: nav.label,
        keywords: `${nav.label} ${nav.kw}`,
        active: activeTab === nav.tab,
        icon: nav.icon,
        run: () => onNavigateTab(nav.tab),
      })
    }

    // 2. Top Apps
    for (const app of topApps) {
      const disp = resolveProcessName(app.name)
      cmds.push({
        id: `app:${app.name}`,
        group: m.commandPalette.groupApps,
        label: disp,
        subtitle: formatBytes(app.bytes),
        keywords: `${disp} ${app.name} app process 应用`,
        icon: AppWindow,
        run: () => onOpenApp(app.name),
      })
    }

    // 3. Top Domains
    for (const dom of topDomains) {
      const dispDom = maskHostOrDomain(dom.domain, privacyMode)
      const tag = resolveServiceTag(dom.tag, dom.domain)
      cmds.push({
        id: `dom:${dom.domain}`,
        group: m.commandPalette.groupDomains,
        label: tag ? `${dispDom} · ${tag}` : dispDom,
        subtitle: formatBytes(dom.bytes),
        keywords: `${dispDom} ${tag} domain site 域名 网站`,
        icon: Globe,
        run: () => onOpenDomain(dom.domain),
      })
    }

    // 4. Devices
    cmds.push({
      id: 'dev:all',
      group: m.commandPalette.groupDevices,
      label: m.topbar.allDevices,
      keywords: `all devices 全部设备`,
      active: selectedDeviceId === 'all',
      icon: Monitor,
      run: () => onSelectDevice('all'),
    })
    for (const d of devices) {
      cmds.push({
        id: `dev:${d.id}`,
        group: m.commandPalette.groupDevices,
        label: d.name,
        subtitle: d.os,
        keywords: `${d.name} ${d.os} device 设备`,
        active: selectedDeviceId === d.id,
        icon: Monitor,
        run: () => onSelectDevice(d.id),
      })
    }

    // 5. Quick Ranges
    const presets: RangePreset[] = ['1h', '24h', '7d', '30d', '90d', '1y']
    for (const p of presets) {
      const label = m.topbar.presetOptionLabel(p)
      cmds.push({
        id: `range:${p}`,
        group: m.commandPalette.groupRanges,
        label,
        keywords: `${label} ${p} time range 时间`,
        active: !customRange && preset === p,
        icon: Calendar,
        run: () => onPresetChange(p),
      })
    }
    const naturalRanges: { key: 'yesterday' | 'thisWeek' | 'thisMonth' | 'lastMonth'; label: string }[] = [
      { key: 'yesterday', label: m.topbar.quickYesterday },
      { key: 'thisWeek', label: m.topbar.quickThisWeek },
      { key: 'thisMonth', label: m.topbar.quickThisMonth },
      { key: 'lastMonth', label: m.topbar.quickLastMonth },
    ]
    for (const nr of naturalRanges) {
      cmds.push({
        id: `qcal:${nr.key}`,
        group: m.commandPalette.groupRanges,
        label: nr.label,
        keywords: `${nr.label} ${nr.key} calendar period 周期`,
        active: customRange?.quickKey === nr.key,
        icon: Calendar,
        run: () => onCustomRangeChange(buildQuickCalendarRange(nr.key, nr.label)),
      })
    }

    // 6. Themes & Global Actions
    cmds.push({
      id: 'act:gallery',
      group: m.commandPalette.groupActions,
      label: m.commandPalette.actThemeGallery,
      keywords: 'theme gallery preview 主题库 预览',
      icon: Sparkles,
      run: onOpenThemeGallery,
    })
    for (const t of availableThemes) {
      const localized = m.appearance.themes[t.id]?.name ?? t.name
      cmds.push({
        id: `theme:${t.id}`,
        group: m.commandPalette.groupActions,
        label: m.commandPalette.actSwitchTheme(localized),
        keywords: `${localized} ${t.id} theme 主题`,
        active: themeId === t.id,
        icon: Palette,
        run: () => setThemeId(t.id),
      })
    }
    cmds.push(
      {
        id: 'act:colormode',
        group: m.commandPalette.groupActions,
        label: m.commandPalette.actToggleColorMode(!isDark),
        keywords: 'dark light mode theme 深色 浅色',
        icon: isDark ? Sun : Moon,
        run: toggleColorMode,
      },
      {
        id: 'act:layout',
        group: m.commandPalette.groupActions,
        label: m.commandPalette.actToggleLayout(layout !== 'bento'),
        keywords: 'layout classic bento 布局',
        icon: LayoutGrid,
        run: () => setLayout(layout === 'bento' ? 'classic' : 'bento'),
      },
      {
        id: 'act:privacy',
        group: m.commandPalette.groupActions,
        label: m.commandPalette.actTogglePrivacy(privacyMode),
        keywords: 'privacy mask blur 隐私 脱敏',
        icon: EyeOff,
        run: togglePrivacyMode,
      },
      {
        id: 'act:lang',
        group: m.commandPalette.groupActions,
        label: m.commandPalette.actToggleLang,
        keywords: 'language english chinese 中文 英文 语言',
        icon: Languages,
        run: toggleLang,
      },
      {
        id: 'act:kiosk',
        group: m.commandPalette.groupActions,
        label: m.commandPalette.actToggleKiosk,
        keywords: 'kiosk fullscreen 全屏',
        icon: Maximize2,
        run: onToggleKiosk,
      },
      {
        id: 'act:alerts',
        group: m.commandPalette.groupActions,
        label: m.commandPalette.actOpenAlerts,
        keywords: 'alerts burst threshold 告警 阈值',
        icon: Settings,
        run: onOpenAlertSettings,
      },
    )

    return cmds
  }, [
    m,
    activeTab,
    topApps,
    topDomains,
    devices,
    selectedDeviceId,
    preset,
    customRange,
    availableThemes,
    themeId,
    isDark,
    layout,
    privacyMode,
    resolveProcessName,
    resolveServiceTag,
    onNavigateTab,
    onOpenApp,
    onOpenDomain,
    onSelectDevice,
    onPresetChange,
    onCustomRangeChange,
    onOpenThemeGallery,
    setThemeId,
    toggleColorMode,
    setLayout,
    togglePrivacyMode,
    toggleLang,
    onToggleKiosk,
    onOpenAlertSettings,
  ])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) {
      // Compact curated default view before typing
      return allCommands.filter(
        (c) =>
          c.id.startsWith('nav:') ||
          c.id.startsWith('app:') ||
          c.id.startsWith('dev:') ||
          c.id === 'act:gallery' ||
          c.id === 'act:privacy' ||
          c.id === 'act:colormode',
      ).slice(0, 18)
    }
    const tokens = q.split(/\s+/).filter(Boolean)
    return allCommands
      .filter((c) => {
        const hay = `${c.label} ${c.keywords} ${c.group}`.toLowerCase()
        return tokens.every((tk) => hay.includes(tk))
      })
      .slice(0, 32)
  }, [allCommands, search])

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(0)
    }
  }, [filtered.length, activeIndex])

  // Keep highlighted row scrolled into view
  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-cmd-idx="${activeIndex}"]`) as HTMLElement | null
    el?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  if (!open) return null

  const execute = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return
    onClose()
    cmd.run()
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) => (filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      execute(filtered[activeIndex])
    }
  }

  let lastGroup = ''

  return createPortal(
    <div
      className="fixed inset-0 z-[85] flex items-start justify-center bg-black/55 px-4 pt-[12vh] backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        data-testid="command-palette-modal"
        className="cl-popover flex w-full max-w-xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div
          className="flex items-center gap-2.5 border-b px-4 py-3"
          style={{ borderColor: 'var(--cl-border-subtle)' }}
        >
          <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--cl-accent-primary)' }} />
          <input
            ref={inputRef}
            data-testid="command-palette-input"
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setActiveIndex(0)
            }}
            placeholder={m.commandPalette.placeholder}
            className="w-full bg-transparent text-sm outline-none placeholder:text-[var(--cl-text-muted)]"
          />
          <kbd
            className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] text-[var(--cl-text-muted)]"
            style={{ borderColor: 'var(--cl-border-subtle)' }}
          >
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="cl-thin-scroll max-h-[min(420px,56vh)] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--cl-text-muted)]">
              {m.commandPalette.emptyHint}
            </div>
          ) : (
            filtered.map((cmd, idx) => {
              const Icon = cmd.icon
              const showGroup = cmd.group !== lastGroup
              lastGroup = cmd.group
              const selected = idx === activeIndex
              return (
                <div key={cmd.id}>
                  {showGroup && (
                    <div className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--cl-text-muted)]">
                      {cmd.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-cmd-idx={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => execute(cmd)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition"
                    style={{
                      borderColor: selected ? 'var(--cl-border-focus)' : 'transparent',
                      backgroundColor: selected ? 'var(--cl-accent-soft)' : 'transparent',
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: selected ? 'var(--cl-accent-primary)' : 'var(--cl-text-secondary)' }}
                      />
                      <span
                        className="truncate font-medium"
                        style={{ color: selected ? 'var(--cl-accent-primary)' : 'var(--cl-text-primary)' }}
                      >
                        {cmd.label}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {cmd.active && (
                        <span
                          className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                          style={{
                            backgroundColor: 'var(--cl-bg-sidebar)',
                            color: 'var(--cl-accent-primary)',
                            border: '1px solid var(--cl-border-subtle)',
                          }}
                        >
                          {m.commandPalette.badgeActive}
                        </span>
                      )}
                      {cmd.subtitle && (
                        <span className="font-mono text-[11px] tabular-nums text-[var(--cl-text-muted)]">
                          {cmd.subtitle}
                        </span>
                      )}
                    </div>
                  </button>
                </div>
              )
            })
          )}
        </div>

        <div
          className="flex items-center justify-between border-t px-4 py-2 font-mono text-[10px] text-[var(--cl-text-muted)]"
          style={{ borderColor: 'var(--cl-border-subtle)', backgroundColor: 'var(--cl-bg-sidebar)' }}
        >
          <div className="flex items-center gap-3">
            <span>{m.commandPalette.navHint}</span>
            <span>{m.commandPalette.enterHint}</span>
            <span>{m.commandPalette.escHint}</span>
          </div>
          <span>Ctrl+K / ⌘K</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
