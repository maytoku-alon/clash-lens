# ClashLens — Multi-Device Clash / Mihomo Traffic Telemetry Dashboard

[简体中文](README.md) | **English**

A multi-device traffic telemetry, domain attribution, and billing quota analytics platform built for **Clash / Mihomo (Clash Verge Rev and compatible cores)**. Run it either in **Cloud Hub + Multi-Device Agent mode** (desktop + laptop + Linux router/server) or in **Standalone Local Mode** (single zero-config binary).

---

## 1. Key Features

- **Overview Dashboard & 365-Day Activity Heatmap**: Tracks today's traffic vs. previous day, Proxy/Direct split, monthly usage & quota burn rate, real-time throughput sparkline, and top bandwidth consumers. Click any heatmap cell or brush-select bar chart intervals to inspect exact process/domain spikes across 5 dimensions (`App`, `Domain`, `Device`, `Node`, `Down/Up`). The top bar includes a unified **DateRangePicker** combining rolling presets (`1h`–`1y`), calendar periods (`Yesterday`, `This Week`, `This Month`, `Last Month`), and a built-in calendar with optional `HH:mm` precision.
- **Periodic Traffic Financial Statement (Reconciliation & Share Export)**: Audits period total expenditure, node multiplier surcharges/discounts, effective billing ratio, direct-split savings, daily average, and peak day. Features **Period-over-Period Variance Attribution** (top growth drivers, reductions, and new entrants), **Daily Flow & Cumulative Billing curves**, **24h / Weekday usage rhythm profile**, **4-tab Reconciliation Ledgers** (`Nodes & Proxy Groups`, `Apps`, `Domains`, `Devices`), and one-click export to **theme-aware PNG share poster**, **UTF-8 CSV**, and **Markdown**.
- **In-App Anomaly & Diagnostic Alerts Center**: Top-bar alert bell automatically checks 24h **hourly traffic bursts** (evaluated against your threshold and 7-day baseline), **monthly quota thresholds (80% / 95% / projected overrun)**, **recently offline agents (`>= 15m`)**, and **`TUN enabled without Sniffer`** diagnostics — with category tabs, persisted read state, and one-click drill-down.
- **Global Command Palette (`Ctrl+K` / `⌘K`)**: Fuzzy-search and jump instantly to any view, top app/domain explorer, device scope, quick time range, 7 themes or Theme Gallery, layout preset, privacy masking, language, or kiosk fullscreen.
- **Apps × Domains Cross-Attribution & Sankey Diagram**: Pinpoint which root domains, subdomains, egress nodes, and TUN routes any process actually talks to. Filter by `MATCH` fallback traffic, click Sankey nodes to cross-filter tables, and copy ready-to-paste Clash `YAML` or `Clash Verge JS` split rules (`IP-CIDR`, `IP-CIDR6`, `DOMAIN`).
- **Node Multiplier Billing & Proxy Rule Audit**: Configure node billing multipliers (e.g., `*IPLC* 1.5x`, `*GIA* 2.0x`, `*Download* 0.5x`) and billing reset day to compare **actual vs. billed consumption** and end-of-cycle projections. Highlights high-volume proxied flows and `MATCH` fallback rules.
- **Anti-Jitter Real-Time Monitor**: Streams 2-second WebSocket speed curves and active connections featuring **hover-to-lock ordering, 8s TTL sticky rows, EMA speed damping, concurrent host aggregation**, fixed-height scrollable containers, instant search, and independent table freeze controls.
- **7 Built-in Themes, Theme Gallery & Bilingual UI (`zh` / `en`)**: Includes **Classic Emerald**, **Obsidian Plum**, **Aurora Mesh**, **Graphite Monolith**, **Sentinel HUD**, **Swiss Poster**, and **Liquid Pearl** (floating glass Dock), each supporting dark/light modes and **Classic / Bento** layouts. Open the **Theme Gallery** for side-by-side live miniature previews and top-bar quick-pinning, and switch **简体中文 / English** seamlessly without unmounting charts.
- **3-Tier Lossless Storage & Maintenance**: Rolls up hot minute details (`7d` default) and warm hourly flows (`30d` default) into a compact 6-dimension cold daily summary table (`traffic_daily_flows`), keeping 365-day heatmaps and analytics queryable. The balanced two-column settings panel cleanly separates regular settings from **Lossless Compaction**, **Force Historical Cleanup** (with exact cutoff date confirmation), and **Full Telemetry Reset** (`RESET` confirmation while keeping devices/tokens/settings).
- **Community-Editable Bilingual Service Catalog**: Built-in process aliases and well-known service domain tags live in [`pkg/catalog/services.json`](pkg/catalog/services.json) using `{ "zh": "...", "en": "..." }` entries. Anyone can add missing domains or clients via a single-file Pull Request, and historical query results pick up new built-in tags automatically (while user-defined custom aliases always take precedence).
- **Privacy Masking & Cross-Machine Backup**: One-click global **Privacy Mask Mode** obscures hostnames, IPs, Sankey nodes, posters, and rule payloads in the browser (copying real rules still works), alongside `.json.gz` idempotent backup export/merge.

---

## 2. Screenshots

### 1. Overview Dashboard (Aurora Mesh · Bento Grid)
![Overview Dashboard (Aurora Mesh Bento)](docs/screenshots/overview-aurora-bento.png)

### 2. Periodic Traffic Financial Statement (Variance Attribution & Usage Rhythm)
![Periodic Traffic Financial Statement](docs/screenshots/statement-report.png)

### 3. Theme Gallery (7 Custom Themes · Live Dark / Light Previews)
![Theme Gallery](docs/screenshots/theme-gallery.png)

### 4. Distinct Theme Directions: Sentinel HUD & Liquid Pearl (with Privacy Masking)

| Sentinel HUD · Tactical Dark | Liquid Pearl · Glass Dock & Privacy Mask |
| :---: | :---: |
| ![Sentinel HUD](docs/screenshots/overview-sentinel-hud.png) | ![Liquid Pearl & Privacy Mode](docs/screenshots/overview-liquid-pearl.png) |

### 5. Apps × Domains Cross-Explorer & Flow Sankey
![Apps × Domains Explorer](docs/screenshots/apps-explorer.png)

### 6. Node Multiplier Billing & Proxy Rule Audit
![Nodes & Quota](docs/screenshots/nodes-quota.png)

### 7. Multi-Device Live Monitor (Hover Lock & Damped Sort)
![Live Monitor](docs/screenshots/live-monitor.png)

### 8. Settings, 3-Tier Storage Maintenance & Backup
![Devices & Settings](docs/screenshots/devices-settings.png)

---

## 3. Quick Start: Two Deployment Modes

> Agents automatically discover local **Clash Verge Rev** / Mihomo instances via **Named Pipe / Unix Socket / HTTP** without requiring an open external controller port in most setups.

### Option A: Standalone Local Mode (Single Binary, Zero Server)
Best when monitoring a single workstation locally:
1. Download **`clashlens-local-windows-amd64.exe`** from GitHub **Releases** (`https://github.com/maytoku-alon/clash-lens/releases`).
2. Double-click to run — embeds the dashboard on `127.0.0.1:18080`, binds the local device automatically (**no tokens or login required**), and persists data to a local `clashlens-local.db`.
3. Use the system tray menu to **Open Dashboard** or toggle **Launch on Startup**, or start via CLI with `clashlens-agent --local`.
4. **Migration & Merging**: Under **Devices & Settings**, export a `.json.gz` archive anytime and import it idempotently on another machine or central server without double-counting.

### Option B: Central Server + Multi-Device Sync
1. **Start Server**: Deploy via Docker Compose ([deploy/docker-compose.yml](deploy/docker-compose.yml) & [deploy/.env.example](deploy/.env.example)) or run the static `clashlens-server-linux-amd64` binary.
2. **Mint Device Token**: Open **Devices & Settings** → **Add Telemetry Device**, then download `agent.yaml` to `%APPDATA%\ClashLens\agent.yaml`.
3. **Run Agent**:
   - GUI Tray binary: Download and run **`clashlens-agent-windows-amd64.exe`**, then enable autostart from the tray icon.
   - PowerShell installer:
     ```powershell
     .\deploy\install-windows.ps1 `
       -Server "http://<your-server-ip-or-domain>:8080" `
       -Token "<your-device-token>" `
       -BinaryPath "C:\path\to\clashlens-agent-windows-amd64.exe"
     ```

---

## 4. Privacy & Local Path Sanitization

When Mihomo matches `ProcessPath` / `ProcessPathRegex` rules, agents sanitize local filesystem paths by default ([deploy/agent.example.yaml](deploy/agent.example.yaml)):
- Full executable `process_path` strings are omitted from uploads by default.
- **`sanitize_mode: "mask"` (recommended default)**: Turns `ProcessPathRegex,(?i)^C:\\Users\\Administrator\\AppData\\Local\\Programs\\antigravity\\` into **`ProcessPathRegex,<USER_HOME>/.../antigravity`**, keeping app troubleshooting context while stripping usernames and directory trees.
- **`sanitize_mode: "strict"`**: Redacts path payloads completely as `<REDACTED>`.
- Server-side ingestion and startup cleanup also enforce sanitization fallbacks.

---

## 5. Linux Agent Setup

1. Download `clashlens-agent-linux-amd64` from **Releases** (or build: `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o clashlens-agent ./agent/cmd/agent`), place at `/usr/local/bin/clashlens-agent`, and `chmod +x`.
2. Write `/etc/clashlens/agent.yaml` based on [deploy/agent.example.yaml](deploy/agent.example.yaml).
3. Enable the systemd unit from [deploy/clashlens-agent.service](deploy/clashlens-agent.service): `systemctl enable --now clashlens-agent`.

---

## 6. Security Recommendations

- Always terminate **HTTPS (TLS)** with Nginx or Caddy in front of public ClashLens server instances.
- Never commit `.env`, `agent.yaml`, `*.db`, or secrets/tokens. Configure GitHub Actions repository secrets (`DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_PORT`, `DEPLOY_SSH_KEY`, optional `DEPLOY_APP_PORT`, `DEPLOY_REMOTE_DIR`) before enabling automatic deployment.
- Deployment workflows trigger only on pushes to `main` or manual `workflow_dispatch`, preventing secret exposure to external pull requests.

---

## 7. CI/CD Automation (GitHub Actions)

Defined in [.github/workflows/ci-deploy.yml](.github/workflows/ci-deploy.yml):
- **Push to `main`**: Runs frontend typecheck & Vite build, full Go test suite, static `CGO_ENABLED=0` builds, compressed SSH deploy with `watchbin` hot reload, and `/api/v1/health` verification with automatic rollback on failure.
- **Tag `v*` (e.g., `git tag v0.2.0 && git push origin v0.2.0`)**: Builds all 6 cross-platform Windows and Linux binaries and publishes a **GitHub Release**.

---

## 8. Building from Source

Prerequisites: Go 1.24+ (`CGO_ENABLED=0`), Node 22+, `pnpm`.

```bash
# 1. Build frontend assets (embedded into server/internal/webembed/dist)
pnpm --dir web install --frozen-lockfile
pnpm --dir web build

# 2. Run all tests
CGO_ENABLED=0 go test -count=1 ./...

# 3. Build binaries
CGO_ENABLED=0 go build -ldflags "-H windowsgui" -o dist/clashlens-agent-windows-amd64.exe ./agent/cmd/agent
CGO_ENABLED=0 go build -ldflags "-H windowsgui -X main.defaultLocalMode=true" -o dist/clashlens-local-windows-amd64.exe ./agent/cmd/agent
CGO_ENABLED=0 go build -o dist/clashlens-server-windows-amd64.exe ./server/cmd/server
```

---

## 9. License

[MIT License](LICENSE)
