import { useEffect, useState, type ReactNode } from 'react'
import {
  Activity,
  AppWindow,
  ExternalLink,
  Languages,
  Laptop,
  LayoutDashboard,
  LogOut,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  Search,
  Server,
  Settings,
  Smartphone,
  Sun,
} from 'lucide-react'
import { useI18n } from '../i18n/I18nProvider'
import { useTheme } from '../theme/ThemeProvider'
import type { AlertsResponse, CustomTimeRange, DeviceInfo, LiveHubSnapshot, RangePreset, TrafficScope } from '../types/api'
import { formatSpeed } from '../utils/format'
import { AlertsPopover } from './AlertsPopover'
import { AppearancePopover } from './AppearancePopover'
import { DateRangePicker } from './DateRangePicker'

export type NavTab = 'overview' | 'apps' | 'nodes' | 'statement' | 'live' | 'devices'

interface LayoutShellProps {
  activeTab: NavTab
  onTabChange: (tab: NavTab) => void
  devices: DeviceInfo[]
  selectedDeviceId: string
  onDeviceChange: (id: string) => void
  scope: TrafficScope
  onScopeChange: (s: TrafficScope) => void
  preset: RangePreset
  onPresetChange: (p: RangePreset) => void
  customRange: CustomTimeRange | null
  onCustomRangeChange: (r: CustomTimeRange | null) => void
  live: LiveHubSnapshot | null
  alerts: AlertsResponse | null
  onRefreshAlerts: () => void
  onInspectAlertApp: (processDisplay: string, dayDate?: string) => void
  onInspectAlertDay: (dayDate: string) => void
  onOpenDevicesSettings: (subTab: 'devices' | 'settings') => void
  onOpenCommandPalette: () => void
  onOpenThemeGallery: () => void
  kiosk: boolean
  onToggleKiosk: () => void
  localMode?: boolean
  onLogout: () => void
  children: ReactNode
}

const NAV_ITEMS: { key: NavTab; icon: typeof LayoutDashboard }[] = [
  { key: 'overview', icon: LayoutDashboard },
  { key: 'apps', icon: AppWindow },
  { key: 'nodes', icon: Network },
  { key: 'statement', icon: ReceiptText },
  { key: 'live', icon: Activity },
  { key: 'devices', icon: Settings },
]

const SIDEBAR_STORAGE_KEY = 'clashlens_sidebar_collapsed'

function readInitialSidebarCollapsed(): boolean {
  try {
    const saved = localStorage.getItem(SIDEBAR_STORAGE_KEY)
    if (saved === 'true') return true
    if (saved === 'false') return false
  } catch {
    // ignore storage errors
  }
  return typeof window !== 'undefined' ? window.innerWidth < 1360 : false
}

function DeviceIcon({ icon }: { icon: string }) {
  switch (icon) {
    case 'laptop':
      return <Laptop className="h-3.5 w-3.5" strokeWidth={1.6} />
    case 'smartphone':
      return <Smartphone className="h-3.5 w-3.5" strokeWidth={1.6} />
    case 'server':
      return <Server className="h-3.5 w-3.5" strokeWidth={1.6} />
    default:
      return <Monitor className="h-3.5 w-3.5" strokeWidth={1.6} />
  }
}

export function LayoutShell({
  activeTab,
  onTabChange,
  devices,
  selectedDeviceId,
  onDeviceChange,
  scope,
  onScopeChange,
  preset,
  onPresetChange,
  customRange,
  onCustomRangeChange,
  live,
  alerts,
  onRefreshAlerts,
  onInspectAlertApp,
  onInspectAlertDay,
  onOpenDevicesSettings,
  onOpenCommandPalette,
  onOpenThemeGallery,
  kiosk,
  onToggleKiosk,
  localMode = false,
  onLogout,
  children,
}: LayoutShellProps) {
  const { isDark, toggleColorMode } = useTheme()
  const { m, toggleLang } = useI18n()
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readInitialSidebarCollapsed)
  const showAnalyticsBar = activeTab !== 'devices' && activeTab !== 'live'
  const selectedDevice = selectedDeviceId === 'all' ? undefined : devices.find((d) => d.id === selectedDeviceId)

  useEffect(() => {
    const handleResize = () => {
      try {
        if (localStorage.getItem(SIDEBAR_STORAGE_KEY) === null) {
          setSidebarCollapsed(window.innerWidth < 1360)
        }
      } catch {
        // ignore storage errors
      }
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }

  return (
    <div className="cl-shell flex min-h-screen w-full max-w-full overflow-x-clip text-[var(--cl-text-primary)]">
      {/* Left Navigation Rail */}
      {!kiosk && (
        <aside
          className={`cl-surface cl-sidebar sticky top-0 flex h-screen shrink-0 flex-col justify-between border-r py-5 transition-[width] duration-200 ${
            sidebarCollapsed ? 'w-16 px-2' : 'w-[220px] px-3.5'
          }`}
        >
          <div>
            <div className={`cl-brand mb-7 flex items-center ${sidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-2'}`}>
              <div
                className="cl-brand-mark flex h-9 w-9 shrink-0 items-center justify-center rounded-lg shadow-sm"
                style={{
                  backgroundColor: 'var(--cl-accent-soft)',
                  color: 'var(--cl-accent-primary)',
                  border: '1px solid var(--cl-border-focus)',
                }}
              >
                <Activity className="h-[18px] w-[18px]" strokeWidth={2} />
              </div>
              {!sidebarCollapsed && (
                <div className="cl-brand-text min-w-0 overflow-hidden whitespace-nowrap">
                  <div className="text-[15px] font-bold tracking-tight">ClashLens</div>
                  <div className="text-xs text-[var(--cl-text-muted)]">
                    {localMode ? m.nav.localMode : m.nav.trafficMonitor}
                  </div>
                </div>
              )}
            </div>

            <nav className="cl-nav space-y-2">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon
                const active = activeTab === item.key
                const label = m.nav[item.key]
                return (
                  <button
                    type="button"
                    key={item.key}
                    onClick={() => onTabChange(item.key)}
                    title={sidebarCollapsed ? label : undefined}
                    aria-label={label}
                    className={`cl-nav-item flex h-11 w-full cursor-pointer items-center gap-3 rounded-lg text-[15px] font-medium leading-none tracking-[-0.01em] transition ${
                      sidebarCollapsed ? 'justify-center px-2' : 'justify-start px-3.5'
                    } ${
                      active
                        ? 'cl-nav-active'
                        : 'text-[var(--cl-text-secondary)] hover:bg-[var(--cl-bg-surface-hover)] hover:text-[var(--cl-text-primary)]'
                    }`}
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--cl-accent-soft)',
                            color: 'var(--cl-accent-primary)',
                          }
                        : undefined
                    }
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
                    {!sidebarCollapsed && <span className="truncate whitespace-nowrap">{label}</span>}
                  </button>
                )
              })}
            </nav>
          </div>

          <div className="cl-sidebar-foot space-y-1 border-t pt-3" style={{ borderColor: 'var(--cl-border-subtle)' }}>
            <button
              type="button"
              data-testid="sidebar-toggle"
              onClick={toggleSidebar}
              title={sidebarCollapsed ? m.nav.expandSidebar : m.nav.collapseSidebarTitle}
              aria-label={sidebarCollapsed ? m.nav.expandSidebar : m.nav.collapseSidebar}
              className={`flex h-10 w-full cursor-pointer items-center gap-3 rounded-lg text-[14px] font-medium leading-none tracking-[-0.01em] text-[var(--cl-text-secondary)] transition hover:bg-[var(--cl-bg-surface-hover)] hover:text-[var(--cl-text-primary)] ${
                sidebarCollapsed ? 'justify-center px-2' : 'justify-start px-3.5'
              }`}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
              ) : (
                <PanelLeftClose className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
              )}
              {!sidebarCollapsed && <span className="truncate whitespace-nowrap">{m.nav.collapseSidebar}</span>}
            </button>

            {!localMode && (
              <button
                type="button"
                onClick={onLogout}
                title={sidebarCollapsed ? m.nav.logout : undefined}
                aria-label={m.nav.logout}
                className={`flex h-11 w-full cursor-pointer items-center gap-3 rounded-lg text-[14.5px] font-medium leading-none tracking-[-0.01em] text-[var(--cl-text-secondary)] transition hover:bg-rose-500/10 hover:text-rose-400 ${
                  sidebarCollapsed ? 'justify-center px-2' : 'justify-start px-3.5'
                }`}
              >
                <LogOut className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
                {!sidebarCollapsed && <span className="truncate whitespace-nowrap">{m.nav.logout}</span>}
              </button>
            )}
          </div>
        </aside>
      )}

      {/* Main Content */}
      <div className="cl-content flex min-w-0 max-w-full flex-1 flex-col">
        {/* Sticky Top Bar */}
        <header className="cl-surface cl-topbar sticky top-0 z-20 border-b px-4 py-2 backdrop-blur-md sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Device Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {showAnalyticsBar ? (
                <>
                  <button
                    type="button"
                    onClick={() => onDeviceChange('all')}
                    className={`cl-pill ${selectedDeviceId === 'all' ? 'cl-pill-active' : ''}`}
                  >
                    <span>{m.topbar.allDevices}</span>
                    <span className="font-mono text-[10px] opacity-75">({devices.length})</span>
                  </button>

                  {devices.map((d) => {
                    const liveDev = live?.devices?.find((ld) => ld.device_id === d.id)
                    const online = liveDev?.online ?? d.online
                    const tun = liveDev?.tun_enabled ?? d.tun_enabled
                    const active = selectedDeviceId === d.id
                    return (
                      <button
                        type="button"
                        key={d.id}
                        onClick={() => onDeviceChange(d.id)}
                        className={`cl-pill ${active ? 'cl-pill-active' : ''}`}
                      >
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{
                            backgroundColor: online ? 'var(--cl-status-success)' : 'var(--cl-text-muted)',
                          }}
                        />
                        <DeviceIcon icon={d.icon} />
                        <span>{d.name}</span>
                        {tun && (
                          <span
                            className="rounded px-1 py-0.5 font-mono text-[9px]"
                            style={{
                              backgroundColor: 'var(--cl-accent-soft)',
                              color: 'var(--cl-accent-primary)',
                            }}
                          >
                            TUN
                          </span>
                        )}
                      </button>
                    )
                  })}

                  {selectedDevice?.dashboard_url && (
                    <a
                      href={selectedDevice.dashboard_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cl-pill"
                      style={{
                        borderColor: 'var(--cl-border-focus)',
                        color: 'var(--cl-accent-primary)',
                      }}
                      title={m.topbar.openDashboardTitle(selectedDevice.name)}
                    >
                      <span>{m.topbar.adminPanel}</span>
                      <ExternalLink className="h-3 w-3" strokeWidth={1.6} />
                    </a>
                  )}
                </>
              ) : (
                <div className="text-[13px] font-semibold tracking-tight">
                  {activeTab === 'live' ? m.topbar.liveStreamTitle : m.topbar.devicesSettingsTitle}
                </div>
              )}
            </div>

            {/* Right Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {showAnalyticsBar && (
                <>
                  {/* Scope switch */}
                  <div className="cl-segment">
                    {(
                      [
                        { k: 'all', l: m.topbar.scopeAll },
                        { k: 'proxy', l: m.topbar.scopeProxy },
                        { k: 'direct', l: m.topbar.scopeDirect },
                      ] as const
                    ).map((s) => (
                      <button
                        type="button"
                        key={s.k}
                        onClick={() => onScopeChange(s.k)}
                        className={`cl-segment-item ${scope === s.k ? 'cl-segment-item-active' : ''}`}
                      >
                        {s.l}
                      </button>
                    ))}
                  </div>

                  {/* Unified Time Range Picker (Presets + Built-in Calendar) */}
                  <DateRangePicker
                    preset={preset}
                    customRange={customRange}
                    onPresetChange={onPresetChange}
                    onCustomRangeChange={onCustomRangeChange}
                  />
                </>
              )}

              {/* Fixed-width Live rate badge (zero jitter on 2s ticks) */}
              <button
                type="button"
                onClick={() => onTabChange('live')}
                className="cl-live-badge hidden h-7 cursor-pointer items-center gap-2 rounded-md border px-2.5 font-mono text-[11px] leading-none tabular-nums transition sm:inline-flex"
                style={{
                  borderColor: 'var(--cl-border-subtle)',
                  backgroundColor: 'var(--cl-bg-sidebar)',
                }}
                title={m.topbar.viewLiveTitle}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full animate-pulse"
                  style={{ backgroundColor: 'var(--cl-status-success)' }}
                />
                <span
                  className="inline-block w-[82px] shrink-0 whitespace-nowrap text-right"
                  style={{ color: 'var(--cl-accent-primary)' }}
                >
                  ↓ {formatSpeed(live?.total_down_bps)}
                </span>
                <span className="h-3 w-px shrink-0" style={{ backgroundColor: 'var(--cl-border-subtle)' }} />
                <span
                  className="inline-block w-[82px] shrink-0 whitespace-nowrap text-right"
                  style={{ color: 'var(--cl-text-secondary)' }}
                >
                  ↑ {formatSpeed(live?.total_up_bps)}
                </span>
              </button>

              <button
                type="button"
                data-testid="command-palette-trigger"
                onClick={onOpenCommandPalette}
                className="cl-icon-btn"
                title={m.topbar.commandTriggerTitle}
                aria-label={m.topbar.commandTriggerLabel}
              >
                <Search className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>

              <AlertsPopover
                alerts={alerts}
                onRefresh={onRefreshAlerts}
                onInspectApp={onInspectAlertApp}
                onInspectDay={onInspectAlertDay}
                onOpenNodes={() => onTabChange('nodes')}
                onOpenDevices={onOpenDevicesSettings}
              />

              <button
                type="button"
                data-testid="lang-toggle"
                onClick={toggleLang}
                className="cl-btn-secondary !h-7 !px-2 !text-[11px]"
                title={m.topbar.toggleLangTitle}
              >
                <Languages className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span className="font-mono font-semibold">{m.topbar.langShort}</span>
              </button>

              <AppearancePopover onOpenGallery={onOpenThemeGallery} />

              <button
                type="button"
                onClick={toggleColorMode}
                className="cl-icon-btn"
                title={isDark ? m.topbar.switchToLight : m.topbar.switchToDark}
              >
                {isDark ? <Sun className="h-3.5 w-3.5" strokeWidth={1.6} /> : <Moon className="h-3.5 w-3.5" strokeWidth={1.6} />}
              </button>

              <button
                type="button"
                onClick={onToggleKiosk}
                className="cl-icon-btn"
                title={kiosk ? m.topbar.exitKiosk : m.topbar.enterKiosk}
              >
                {kiosk ? (
                  <Minimize2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                )}
              </button>
            </div>
          </div>
        </header>

        <div className="cl-main-shell w-full flex-1">
          <main className="cl-main-container mx-auto w-full px-4 py-4 md:px-6 md:py-5 2xl:px-8 2xl:py-6">
            {children}
          </main>
        </div>
      </div>
    </div>
  )
}
