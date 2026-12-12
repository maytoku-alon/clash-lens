import { useCallback, useEffect, useMemo, useState } from 'react'
import { authApi } from './api/authApi'
import { deviceApi } from './api/deviceApi'
import { trafficApi } from './api/trafficApi'
import { CommandPalette } from './components/CommandPalette'
import { LayoutShell, type NavTab } from './components/LayoutShell'
import { ThemeGalleryModal } from './components/ThemeGalleryModal'
import { useI18n } from './i18n/I18nProvider'
import { AppsExplorerPage } from './pages/AppsExplorerPage'
import { AuthGate } from './pages/AuthGate'
import { DevicesSettingsPage } from './pages/DevicesSettingsPage'
import { LiveMonitorPage } from './pages/LiveMonitorPage'
import { NodesQuotaPage } from './pages/NodesQuotaPage'
import { OverviewPage } from './pages/OverviewPage'
import { StatementPage } from './pages/StatementPage'
import type {
  AlertsResponse,
  AuthStatusResponse,
  CustomTimeRange,
  DeviceInfo,
  LiveHubSnapshot,
  RangePreset,
  TrafficScope,
} from './types/api'
import { buildSingleDayRange, presetToRange } from './utils/format'

export function App() {
  const { m, ensureCatalogLoaded } = useI18n()
  const [auth, setAuth] = useState<AuthStatusResponse | null>(null)
  const [activeTab, setActiveTab] = useState<NavTab>('overview')
  const [devices, setDevices] = useState<DeviceInfo[]>([])
  const [selectedDeviceId, setSelectedDeviceId] = useState('all')
  const [scope, setScope] = useState<TrafficScope>('all')
  const [preset, setPreset] = useState<RangePreset>('24h')
  const [customRange, setCustomRange] = useState<CustomTimeRange | null>(null)
  const [tickNow, setTickNow] = useState(() => Math.floor(Date.now() / 1000))

  // Cross-page deep link into AppsExplorer
  const [explorerMode, setExplorerMode] = useState<'app' | 'domain'>('app')
  const [explorerTarget, setExplorerTarget] = useState('')
  const [settingsSubTab, setSettingsSubTab] = useState<'devices' | 'settings'>('devices')

  // Kiosk fullscreen state & global modals
  const [kiosk, setKiosk] = useState(false)
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [alerts, setAlerts] = useState<AlertsResponse | null>(null)

  // Real-time WebSocket stream state (never cached)
  const [live, setLive] = useState<LiveHubSnapshot | null>(null)
  const [rateHistory, setRateHistory] = useState<{ time: string; down: number; up: number }[]>([])

  useEffect(() => {
    const onFs = () => setKiosk(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const checkAuth = useCallback(async () => {
    try {
      const status = await authApi.status()
      setAuth(status)
    } catch {
      setAuth({ initialized: true, authenticated: false, version: '' })
    }
  }, [])

  useEffect(() => {
    void checkAuth()
  }, [checkAuth])

  const loadDevices = useCallback(async (force = false) => {
    try {
      const res = await deviceApi.list({ force })
      setDevices(res.items || [])
    } catch {
      // ignore
    }
  }, [])

  const loadAlerts = useCallback(async (force = false) => {
    try {
      const res = await trafficApi.alerts({ force })
      setAlerts(res)
    } catch {
      // ignore
    }
  }, [])

  // Global Ctrl+K / Cmd+K shortcut for Command Palette
  useEffect(() => {
    if (!auth?.authenticated) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandPaletteOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [auth?.authenticated])

  // Refresh devices, alerts, and clock periodically while authenticated
  useEffect(() => {
    if (!auth?.authenticated) return
    ensureCatalogLoaded()
    void loadDevices(false)
    void loadAlerts(false)
    const devTimer = setInterval(() => {
      setTickNow(Math.floor(Date.now() / 1000))
      void loadDevices(true)
    }, 30000)
    const alertTimer = setInterval(() => {
      void loadAlerts(true)
    }, 60000)
    return () => {
      clearInterval(devTimer)
      clearInterval(alertTimer)
    }
  }, [auth?.authenticated, ensureCatalogLoaded, loadDevices, loadAlerts])

  // WebSocket live connection with automatic reconnect
  useEffect(() => {
    if (!auth?.authenticated) return
    let closed = false
    let ws: WebSocket | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null

    const pushSample = (snap: LiveHubSnapshot) => {
      setLive(snap)
      const d = new Date((snap.timestamp || Math.floor(Date.now() / 1000)) * 1000)
      const label = d.toTimeString().slice(0, 8)
      setRateHistory((prev) => [...prev.slice(-59), { time: label, down: snap.total_down_bps, up: snap.total_up_bps }])
    }

    trafficApi.liveSnapshot().then(pushSample).catch(() => {})

    const connect = () => {
      if (closed) return
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      ws = new WebSocket(`${proto}//${window.location.host}/api/v1/ws/live`)
      ws.onmessage = (ev) => {
        try {
          const snap = JSON.parse(ev.data) as LiveHubSnapshot
          pushSample(snap)
        } catch {
          // ignore malformed frame
        }
      }
      ws.onclose = () => {
        if (!closed) {
          retryTimer = setTimeout(connect, 3000)
        }
      }
    }
    connect()

    return () => {
      closed = true
      if (retryTimer) clearTimeout(retryTimer)
      ws?.close()
    }
  }, [auth?.authenticated])

  const query = useMemo(() => {
    if (customRange) {
      return { deviceId: selectedDeviceId, scope, from: customRange.from, to: customRange.to }
    }
    const r = presetToRange(preset)
    void tickNow
    return { deviceId: selectedDeviceId, scope, from: r.from, to: r.to }
  }, [selectedDeviceId, scope, preset, customRange, tickNow])

  const handleToggleKiosk = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => setKiosk(true))
    } else {
      document.exitFullscreen?.().catch(() => setKiosk(false))
    }
  }

  const handleLogout = async () => {
    await authApi.logout().catch(() => {})
    await checkAuth()
  }

  const openAppDetail = (proc: string) => {
    setExplorerMode('app')
    setExplorerTarget(proc)
    setActiveTab('apps')
  }

  const openDomainDetail = (dom: string) => {
    setExplorerMode('domain')
    setExplorerTarget(dom)
    setActiveTab('apps')
  }

  if (!auth) {
    return (
      <div
        className="flex min-h-screen items-center justify-center text-xs"
        style={{ backgroundColor: 'var(--cl-bg-page)', color: 'var(--cl-text-muted)' }}
      >
        {m.common.loadingApp}
      </div>
    )
  }

  if (!auth.authenticated) {
    return <AuthGate initialized={auth.initialized} onAuthenticated={() => void checkAuth()} />
  }

  return (
    <LayoutShell
      activeTab={activeTab}
      onTabChange={setActiveTab}
      devices={devices}
      selectedDeviceId={selectedDeviceId}
      onDeviceChange={setSelectedDeviceId}
      scope={scope}
      onScopeChange={setScope}
      preset={preset}
      onPresetChange={(p) => {
        setCustomRange(null)
        setPreset(p)
      }}
      customRange={customRange}
      onCustomRangeChange={setCustomRange}
      live={live}
      alerts={alerts}
      onRefreshAlerts={() => void loadAlerts(true)}
      onInspectAlertApp={(proc, dayDate) => {
        if (dayDate) setCustomRange(buildSingleDayRange(dayDate))
        openAppDetail(proc)
      }}
      onInspectAlertDay={(dayDate) => {
        setCustomRange(buildSingleDayRange(dayDate))
        setActiveTab('overview')
      }}
      onOpenDevicesSettings={(subTab) => {
        setSettingsSubTab(subTab)
        setActiveTab('devices')
      }}
      onOpenCommandPalette={() => setCommandPaletteOpen(true)}
      onOpenThemeGallery={() => setGalleryOpen(true)}
      kiosk={kiosk}
      onToggleKiosk={handleToggleKiosk}
      localMode={Boolean(auth.local_mode)}
      onLogout={handleLogout}
    >
      {activeTab === 'overview' && (
        <OverviewPage
          query={query}
          live={live}
          rateHistory={rateHistory}
          onSelectDay={(dateStr) => setCustomRange(buildSingleDayRange(dateStr))}
          onOpenApp={openAppDetail}
          onOpenDomain={openDomainDetail}
        />
      )}
      {activeTab === 'apps' && (
        <AppsExplorerPage
          query={query}
          initialMode={explorerMode}
          initialTarget={explorerTarget}
        />
      )}
      {activeTab === 'nodes' && (
        <NodesQuotaPage
          query={query}
          onOpenSettings={() => {
            setSettingsSubTab('settings')
            setActiveTab('devices')
          }}
          onOpenApp={openAppDetail}
        />
      )}
      {activeTab === 'statement' && (
        <StatementPage
          query={query}
          preset={preset}
          customRange={customRange}
          onPresetChange={(p) => {
            setCustomRange(null)
            setPreset(p)
          }}
          onCustomRangeChange={setCustomRange}
          onOpenApp={openAppDetail}
          onOpenDomain={openDomainDetail}
        />
      )}
      {activeTab === 'live' && (
        <LiveMonitorPage
          live={live}
          rateHistory={rateHistory}
          onOpenApp={openAppDetail}
        />
      )}
      {activeTab === 'devices' && (
        <DevicesSettingsPage
          devices={devices}
          onDevicesChanged={() => {
            void loadDevices(true)
            void loadAlerts(true)
          }}
          initialSubTab={settingsSubTab}
          localMode={Boolean(auth.local_mode)}
        />
      )}

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        query={query}
        activeTab={activeTab}
        devices={devices}
        selectedDeviceId={selectedDeviceId}
        preset={preset}
        customRange={customRange}
        onNavigateTab={setActiveTab}
        onOpenApp={openAppDetail}
        onOpenDomain={openDomainDetail}
        onSelectDevice={setSelectedDeviceId}
        onPresetChange={(p) => {
          setCustomRange(null)
          setPreset(p)
        }}
        onCustomRangeChange={setCustomRange}
        onOpenThemeGallery={() => setGalleryOpen(true)}
        onOpenAlertSettings={() => {
          setSettingsSubTab('settings')
          setActiveTab('devices')
        }}
        onToggleKiosk={handleToggleKiosk}
      />

      <ThemeGalleryModal open={galleryOpen} onClose={() => setGalleryOpen(false)} />
    </LayoutShell>
  )
}

export default App
