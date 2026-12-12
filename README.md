# ClashLens — 多端 Clash / Mihomo 流量透视监控大屏

**简体中文** | [English](README.en.md)

面向 **Clash / Mihomo（Clash Verge Rev 等内核）** 打造的多端流量透视、归因分析与配额监控平台。既支持 **多设备云端汇聚上报**（台式机 + 笔记本 + Linux 软路由/开发机），也提供 **纯本地独立模式**（单二进制双击即用，免服务端与登录配置）。

---

## 一、核心功能介绍

- **总览大屏 & 365 天活跃热力图**：汇集今日流量与昨日同比、代理/直连占比、本月累计与配额进度、实时总速率微缩曲线、头号消耗源；支持点击任意日期下钻或框选分时柱状图突发时段（按应用 / 网站 / 设备 / 节点 / 上下行 5 维拆解）；顶栏集成统一 **时间区间选择器**（滚动时段 + 自然周期 + 内置双点击日历与精确时分选择）。
- **周期流量财务报表（对账单与海报导出）**：以财务对账单视角核对周期总消耗、节点倍率溢价/折让与综合倍率、直连分流免计费占比、日均与峰值日；提供 **本期环比异动归因**（自动拆解增/减 Top 应用与域名及新出现消耗源）、**每日收支 & 累计计费曲线**、**24 小时/星期用网作息画像**、**策略组（Proxy Group）与节点/应用/网站/设备四维明细账本**，支持一键导出 **随当前主题与隐私模式自适应的 PNG 账单海报**、**CSV** 与 **Markdown** 报表。
- **站内异常与诊断中心（免外部推送）**：顶栏铃铛实时巡检最近 24 小时 **单小时突发流量激增**（结合阈值与近 7 日基线倍比）、**月度配额 80%/95% 与月末超额预警**、**设备离线（≥ 15 分钟）** 及 **`TUN 开启但未启用 Sniffer`** 诊断，支持按类别筛选、已读持久化与一键跳转至对应应用/日期深挖。
- **全局命令面板（`Ctrl+K` / `⌘K`）**：任意页面随时呼出模糊检索，直达各视图、Top 应用/网站深挖、设备切换、快速时间区间、7 套主题与外观/隐私/中英文/全屏动作。
- **应用 × 网站 交叉深挖与桑基流向图**：精准定位某应用具体访问了哪些主域名、精确子域名及各自代理/直连节点（解决「某个进程突然跑满流量却不知在访问什么」的痛点）；支持按 `MATCH` 兜底流量筛选、点击桑基图节点联动过滤，并一键生成复制 Clash `YAML` 或 `Clash Verge JS` 规则（自动识别 `IP-CIDR` / `IP-CIDR6` / `DOMAIN`）。
- **节点倍率计费 & 规则分流体检**：配置机场节点倍率规则（如 `*IPLC* 1.5x`、`*GIA* 2.0x`、`*下载* 0.5x`）与重置日，自动换算 **实际消耗 vs 倍率计费**、周期进度及月末用量预测；内置高消耗代理明细（Proxy Audit）与规则命中排行（醒目标注 `MATCH 兜底` 流量）。
- **抗抖动多端实时监控**：每 2 秒通过 WebSocket 推送多端实时速率与活跃连接，采用 **鼠标悬停锁定排序、8 秒不活跃连接平滑驻留渐隐、EMA 速率阻尼排序、同目标并发连接自动聚合** 与定高粘性表头容器，杜绝高频刷新下的列表跳行抖动；支持搜索筛选与独立冻结连接快照（不中断后台曲线）。
- **7 套主题双模式 & 主题库 + 中/英双语**：内置 **经典默认**、**Obsidian Plum**、**极光暗黑 / 雾青极光（Aurora Mesh）**、**Graphite Monolith（工业曜石）**、**Sentinel HUD（战术雷达）**、**Swiss Poster（瑞士海报）**、**Liquid Pearl（液态珍珠 · 悬浮玻璃 Dock）** 7 套风格迥异的主题，均支持深/浅色模式与 **经典 / Bento 宽屏** 布局；打开 **主题库** 可实时预览 7 套深浅微缩卡片并自定义顶栏快捷展示；顶栏一键无刷新切换 **简体中文 / English**。
- **数据库冷热三级存储与安全维护**：提供 **热层（分钟明细，默认 7 天）→ 温层（小时明细，默认 30 天）→ 冷层（按天 6 维汇总归档 `traffic_daily_flows`）** 无损自动化归档，设置页双栏区分常规配置与存储维护：既可一键 **无损归档压缩**，也在危险操作区提供带二次确认的 **按时间永久清理** 与 **全量重置流量（需输入 `RESET`，保留设备/Token/设置）**。
- **社区可贡献双语网站/进程标签目录（PR 友好）**：所有内置常用网站标签与进程别名统一维护在 [`pkg/catalog/services.json`](pkg/catalog/services.json) 中（采用 `{ "zh": "...", "en": "..." }` 结构）。欢迎直接编辑该 JSON 提交 Pull Request 补充常用域名或客户端标注，提交合并后服务端与历史数据查询将自动同步识别（用户自定义域名别名始终优先）。
- **隐私脱敏与跨机迁移**：大屏右上角一键开启 **全局隐私脱敏模式**（对域名/IP、桑基图、账单海报及规则文本同步打码）；支持 `.json.gz` 跨机幂等备份迁移（含冷归档表）。

---

## 二、效果展示

### 1. 总览大屏（Aurora Mesh 极光暗黑 · Bento 宽屏）
![总览大屏（Aurora Mesh Bento）](docs/screenshots/overview-aurora-bento.png)

### 2. 周期流量财务报表（对账单 · 环比归因 · 用网作息画像）
![周期流量财务报表](docs/screenshots/statement-report.png)

### 3. 主题库（7 套深度定制主题 · 深浅双模式实时预览）
![主题库预览](docs/screenshots/theme-gallery.png)

### 4. 更多主题形态：Sentinel HUD 战术雷达 & Liquid Pearl 悬浮玻璃 Dock（含全局隐私脱敏）

| Sentinel HUD · 战术雷达暗色 | Liquid Pearl · 液态珍珠浅色 + 隐私脱敏 |
| :---: | :---: |
| ![Sentinel HUD 战术雷达](docs/screenshots/overview-sentinel-hud.png) | ![Liquid Pearl 悬浮玻璃 Dock 与隐私脱敏](docs/screenshots/overview-liquid-pearl.png) |

### 5. 应用 × 网站 交叉深挖与桑基流向图
![应用与网站交叉溯源与桑基图](docs/screenshots/apps-explorer.png)

### 6. 节点倍率计费与规则分流体检
![节点与套餐倍率计费](docs/screenshots/nodes-quota.png)

### 7. 多端实时监控流（悬停防抖锁定 · 阻尼排行）
![多端实时监控流](docs/screenshots/live-monitor.png)

### 8. 系统设置、冷热分级存储维护与跨机备份
![系统设置与存储维护](docs/screenshots/devices-settings.png)

---

## 三、快速上手：两种部署形态任选

> 采集端默认通过 **Named Pipe / Unix Socket / HTTP** 自动发现本机运行的 **Clash Verge Rev** 或 Mihomo 内核，通常无需额外开启外部控制端口。

### 方式 A：纯本地独立模式（无需云服务器，双击即用）
如果你只需要监控当前这一台电脑、不希望把数据传到远程主机：
1. 在 GitHub 右侧 **Releases**（`https://github.com/maytoku-alon/clash-lens/releases`）下载 **`clashlens-local-windows-amd64.exe`**。
2. 直接双击运行，它会在本机 `127.0.0.1:18080` 内嵌启动大屏并自动绑定本机设备（**零 Token 配置、免登录密码**，数据保存在本机单文件 `clashlens-local.db`）。
3. 在右下角系统托盘右键即可 **打开监控大屏** 或开启 **开机自启**；或者使用通用命令行参数启动：`clashlens-agent --local`。
4. **跨机数据迁移与合并**：在大屏「设备与设置 → 套餐倍率 · 别名 · 安全」面板可随时 **导出 `.json.gz` 备份**，在另一台电脑或云端大屏 **导入并合并备份**（采用幂等合并，绝不重复累计）。

### 方式 B：中心服务端 + 多端云同步（台式机 + 笔记本 + 软路由汇聚）
1. **启动服务端**：使用 Docker Compose（模板见 [deploy/docker-compose.yml](deploy/docker-compose.yml) 与 [deploy/.env.example](deploy/.env.example)）或直接运行静态二进制 `clashlens-server-linux-amd64`。
2. **添加设备**：打开 Web 大屏 → **设备与设置** → **添加监控设备**，生成并下载 `agent.yaml` 到 `%APPDATA%\ClashLens\agent.yaml`。
3. **运行采集端**：
   - 方式 1：下载 **`clashlens-agent-windows-amd64.exe`**（无黑框托盘版）双击运行，右键托盘勾选 **开机自启**。
   - 方式 2：使用 PowerShell 一键安装脚本并自动注册开机自启：
     ```powershell
     .\deploy\install-windows.ps1 `
       -Server "http://<你的服务器IP或域名>:8080" `
       -Token "<你的设备Token>" `
       -BinaryPath "C:\path\to\clashlens-agent-windows-amd64.exe"
     ```

---

## 四、隐私保护与本地路径脱敏

当 Mihomo 命中 `ProcessPath` / `ProcessPathRegex` 等本地路径规则时，采集端默认启用路径脱敏（配置示例见 [deploy/agent.example.yaml](deploy/agent.example.yaml)）：
- 默认不上传本地 `process_path` 可执行文件完整路径；
- **`sanitize_mode: "mask"`（默认推荐）**：将 `ProcessPathRegex,(?i)^C:\\Users\\Administrator\\AppData\\Local\\Programs\\antigravity\\` 自动脱敏为 **`ProcessPathRegex,<USER_HOME>/.../antigravity`** —— 既保留末级应用目录方便规则排障，又彻底隐藏个人用户名与本机目录树；
- **`sanitize_mode: "strict"`**：直接擦除路径参数为 `<REDACTED>`；
- 服务端在入库及启动时同样内置兜底脱敏清洗，防止旧版本采集端或历史数据留存本地路径。

---

## 五、Linux 服务器采集端接入

1. 从 GitHub **Releases** 下载 `clashlens-agent-linux-amd64`（或本地编译：`CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o clashlens-agent ./agent/cmd/agent`），上传至 `/usr/local/bin/clashlens-agent` 并 `chmod +x`。
2. 参考 [deploy/agent.example.yaml](deploy/agent.example.yaml) 写入 `/etc/clashlens/agent.yaml`。
3. 使用 [deploy/clashlens-agent.service](deploy/clashlens-agent.service) 启动后台守护：`systemctl enable --now clashlens-agent`。

---

## 六、公网部署安全建议

- 强烈建议在公网服务端前配置 **Nginx / Caddy 反向代理并开启 HTTPS（TLS）**，避免设备 Token 与登录凭据明文传输。
- 请勿在仓库中提交 `.env`、`agent.yaml`、`*.db` 或任何私钥/Token 文件；使用本仓库的自动部署工作流前，请在 GitHub **Settings → Secrets and variables → Actions** 中配置：`DEPLOY_HOST`、`DEPLOY_USER`、`DEPLOY_PORT`、`DEPLOY_SSH_KEY`（可选 `DEPLOY_APP_PORT`、`DEPLOY_REMOTE_DIR`）。
- CI/CD 部署任务仅针对 `main` 分支推送与手动 `workflow_dispatch` 触发，不会对外部 `pull_request` 暴露 Secrets。

---

## 七、CI/CD 自动构建与发布（GitHub Actions）

工作流定义位于 [.github/workflows/ci-deploy.yml](.github/workflows/ci-deploy.yml)：
- **推送 `main` 分支**：自动执行前端类型检查与构建（`tsc --noEmit` + `vite build`）、全量 Go 测试、`CGO_ENABLED=0` 静态编译，并通过 `zstd` 压缩与 4 路并发 SSH 流式部署至自有服务器，配合 `watchbin` 热更新与 `/api/v1/health` 失败自动回滚。
- **推送 `v*` 标签（如 `git tag v0.2.0 && git push origin v0.2.0`）**：自动交叉编译 Windows（托盘云端版 / 本地独立版 / CLI 诊断版 / 服务端）与 Linux 全部 6 个二进制并发布 **GitHub Release**。

---

## 八、本地从源码构建

前置依赖：Go 1.24+（`CGO_ENABLED=0`）、Node 22+、`pnpm`。

```bash
# 1. 构建前端大屏（输出至 server/internal/webembed/dist）
pnpm --dir web install --frozen-lockfile
pnpm --dir web build

# 2. 运行全量测试
CGO_ENABLED=0 go test -count=1 ./...

# 3. 编译各端二进制
CGO_ENABLED=0 go build -ldflags "-H windowsgui" -o dist/clashlens-agent-windows-amd64.exe ./agent/cmd/agent
CGO_ENABLED=0 go build -ldflags "-H windowsgui -X main.defaultLocalMode=true" -o dist/clashlens-local-windows-amd64.exe ./agent/cmd/agent
CGO_ENABLED=0 go build -o dist/clashlens-server-windows-amd64.exe ./server/cmd/server
```

---

## 九、开源协议

[MIT License](LICENSE)
