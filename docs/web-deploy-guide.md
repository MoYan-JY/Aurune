# Aurune HTML / PWA 网页端公开上线与自托管部署指南

> **Aurune Web / PWA Edition** · Copyright © 2026 · 作者：MoYan · 开源协议：`GPL-3.0-only`
>
> 网页端与 Windows 桌面端共享 100% 同一套 `apps/renderer` 渲染工程，支持两种部署形态：
> - **形态 A（公开默认 · 零服务器纯静态 PWA）**：只需把 `pnpm build:web` 生成的 `dist-web/` 上传到任意静态托管（Cloudflare Pages / 腾讯云 EdgeOne Pages / GitHub Pages），即可全球零成本公网访问，陌生访客首屏 0 门槛试听内置演示曲目、导入本机无损文件夹、体验 107 种 3D/8×11 歌词舞台与 4 大纯 WebAudio 声场引擎，全部个人数据仅留在用户浏览器 IndexedDB。
> - **形态 B（可选自托管伴生网关）**：高阶用户可用 `docker-compose.web.yml` 一键部署 `apps/web-server`，并在网页端「空间调景&设置 → 系统」填入网关地址，解锁受浏览器 CORS 限制的四大音乐平台聚合检索与流媒体代理。

---

## 本地构建与预览

```bash
# 1. 构建全量共享包 + 网页端产物（输出至 dist-web/）
pnpm build:web

# 2. 本地静态预览（默认 http://localhost:4173）
pnpm preview:web
```

---

## 方案 1：Cloudflare Pages（推荐 · 全球免费无限流量 CDN）

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → 左侧 **Workers & Pages** → **Create** → **Pages** → **Connect to Git**，选择 `MoYan-JY/Aurune` 仓库。
2. 构建参数填写：
   - **Production branch**：`main`
   - **Build command**：`ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile --ignore-scripts && pnpm build:web`
   - **Build output directory**：`dist-web`
   - **Environment variables**：`NODE_VERSION = 22`、`ELECTRON_SKIP_BINARY_DOWNLOAD = 1`
3. 点击 **Save and Deploy**，约 1~2 分钟后即可获得 `https://<project>.pages.dev` 公网 HTTPS 地址（并可免费绑定自定义域名，自动开启 HTTP/3 + TLS）。

> 💡 也可跳过云端构建，直接执行本地 `pnpm build:web`，然后点击 Cloudflare Pages 的 **Direct Upload** 将 `dist-web/` 整个文件夹拖入上传，10 秒上线！

---

## 方案 2：腾讯云 EdgeOne Pages（国内低延迟直连推荐）

1. 登录 [腾讯云 EdgeOne Pages 控制台](https://console.cloud.tencent.com/edgeone/pages)，点击 **创建项目** → 绑定 GitHub 仓库 `MoYan-JY/Aurune`（或选择 **直接上传静态目录**）。
2. 若绑定仓库自动构建，配置如下：
   - **构建命令**：`ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install --frozen-lockfile --ignore-scripts && pnpm build:web`
   - **输出目录**：`dist-web`
   - **环境变量**：`NODE_VERSION = 22`、`ELECTRON_SKIP_BINARY_DOWNLOAD = 1`
3. 部署完成后按需绑定已备案的国内自定义域名，享受国内节点毫秒级首屏加载与 PWA 离线缓存。

---

## 方案 3：GitHub Pages（已内置一键自动部署工作流）

本仓库已提供现成的 `.github/workflows/deploy-web.yml`：

1. 打开 GitHub 仓库 `https://github.com/MoYan-JY/Aurune/settings/pages`。
2. 在 **Build and deployment → Source** 下拉菜单选择 **GitHub Actions**。
3. 推送 `main` 分支代码（或在 **Actions → Deploy Aurune Web Edition** 手动点击 **Run workflow**），构建完成后即可通过 `https://moyan-jy.github.io/Aurune/` 直接访问！

---

## 进阶：可选自托管伴生网关（Docker 一键部署，形态 B）

如需在自用网页端解锁受浏览器 CORS 限制的网易云 / QQ / 酷狗 / 汽水聚合检索与流媒体 Range 代理：

1. 准备一台带 Docker 的 Linux 服务器（或本地 NAS），拉取本仓库代码。
2. 编辑 `docker-compose.web.yml` 中的环境变量：
   - `CORS_ALLOWED_ORIGINS`：填写真实访问域名（**严禁使用 `*`**）；
3. 生成会话密钥 `AURUNE_COOKIE_SECRET`（用于 AES-256-GCM 加密 `HttpOnly` 会话 Cookie，服务端零落盘）。**没有默认值，不设置就无法启动**。写进 `.env` 可以让重启后登录状态仍然有效；请勿提交该文件：
   ```bash
   echo "AURUNE_COOKIE_SECRET=$(openssl rand -hex 32)" >> .env
   ```
4. 启动容器：
   ```bash
   docker compose -f docker-compose.web.yml up -d --build
   ```
5. 使用 Nginx / Caddy 为 `4290` 端口套上 HTTPS 证书，即可通过 `https://your-domain/` 访问一体托管的网页端，或在公网静态站的「设置 → 系统 → 可选自托管伴生网关」填入网关地址。

---

## 安全与合规清单

- `dist-web/` 为纯公开前端静态产物，严禁包含任何私密 API Key、Ed25519 私钥、平台 Cookie 或用户本地绝对路径；
- `apps/web-server` 内置严格 CORS 白名单、SSRF 内网/回环 IP 拦截、媒体流域名白名单与单 IP 滑动窗口限流；
- 网页端保留完整版权声明（Copyright © 2026 · 作者：MoYan）、`GPL-3.0-only` 开源许可与免责声明。
