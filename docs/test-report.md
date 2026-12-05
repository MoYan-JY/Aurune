# Aurune `Beta v2.4.0`（HTML / PWA 公开网页端 + 可选伴生网关 + Electron 桌面端零回归）自动化测试与合规验收报告

> **验证日期**：2026-12-05  
> **版本标识**：`Beta v2.4.0`（SemVer `2.4.0-beta.0`，全 12 工作区同步）  
> **工程路径**：`D:\AI-My Player\MeloHarbor-Next\`  
> **版权归属**：`版权归属：青岛萬视工坊传媒工作室 · 作者：MoYan` · 协议 `GPL-3.0-only`  
> **测试环境**：Windows 11 24H2 · Node.js v22.23.5 · pnpm 10.34.9 · Electron 36 · Playwright Chromium / Edge · Vite 6.4.6

---

## 1. HTML / PWA 网页端核心交付与零分叉架构验收

1. **三个共享包纯净 `./browser` 子入口（零 `node:*` 污染）**：
   - `@meloharbor/library/browser`（`dedupe.ts`、`lyrics-pure.ts`、`lyric-layout.ts`、`search.ts`）
   - `@meloharbor/audio-analysis/browser`（`dsp-pure.ts`、`beat-and-key-pure.ts`）
   - `@meloharbor/ai-dj/browser`（`playability-gate-pure.ts`、`planner-pure.ts`、`llm-client.ts`、`theme-generator.ts`）
   - 桌面端原根入口保持 100% 向下兼容。
2. **完整浏览器桥接实现 `packages/web-bridge/`（`@meloharbor/web-bridge`）**：
   - `WebDatabase`：13 张 IndexedDB 表全量持久化（含 Node 自动化测试内存降级）；
   - `WebMediaStore`：内置原创演示曲目（`灯塔来信` / `薄暮航线` / `山涧回声` + LRC + `港湾环游.mp4` + 封面）、File System Access API 整目录/多文件零复制读取与刷新授权恢复、无 FSA 浏览器 OPFS/Blob 降级、`music-metadata` `parseBlob` 标签与嵌入封面提取、严格 LRU `URL.revokeObjectURL` 防内存泄漏；
   - `WebAudioAnalyzer`：`OfflineAudioContext.decodeAudioData` 跨格式真实 PCM 解码与 EBU R128 / BPM / Beat / Camelot 调性分析；
   - `WebPlatformAdapters` + `weather-web.ts` + `md5.ts`：Document PiP 置顶迷你胶囊与悬浮歌词、Web Media Session、Fullscreen + Wake Lock、Open-Meteo CORS 实时天气、通道 A 浏览器原生极速 MP4（`patchMp4Duration`）与透明 WebM、静态海报 PNG、`.meloscene`/笔记导出、昵称与 1:1 头像裁剪、Navidrome CORS 直连、256-Bucket Merkle 云同步、MeloMod 安全沙箱。
3. **单套 `apps/renderer` 零分叉适配与公开站部署产物**：
   - `apps/renderer/src/bridge/initBridge.ts` 0ms 自动探测 Electron / Web 并注册 PWA Service Worker（`public/sw.js` + `public/manifest.webmanifest`）；
   - `HostCapabilities` 驱动温和隐藏桌面独占硬件项（Win11 动态壁纸 / 任务栏歌词 / `koffi` / MPV / 本地 FFmpeg），并在顶栏与「设置 → 系统」呈现「下载 Windows 完整版」「恢复本地目录授权」「安装 PWA」及「可选自托管伴生网关 URL」；
   - `apps/renderer/vite.web.config.ts` 输出静态公网产物至 `dist-web/`，且桌面 `vite.config.ts` 设置 `publicDir: false` 严格隔离 `public/demo/` 与 `sw.js`；
   - 新建 `.github/workflows/deploy-web.yml`（GitHub Pages 自动部署）、`apps/web-server/`（含 `Dockerfile`、`docker-compose.web.yml`、CORS/SSRF 白名单、单 IP 滑动窗口限流、AES-256-GCM HttpOnly 会话 Cookie）及 `docs/web-deploy-guide.md`。

---

## 2. 编译、类型检查与测试门禁汇总（100% 绿灯）

| 验收项目 | 执行命令 | 结果 |
|---|---|---|
| 全仓 TypeScript 类型检查 | `pnpm typecheck`（11/11 源码工作区） | **PASS（0 错误）** |
| Electron 桌面端全量构建 | `pnpm build`（7 核心包 + `core-service` + `desktop` + `renderer`） | **PASS（0 错误）** |
| HTML/PWA 网页端静态构建 | `pnpm build:web` → `dist-web/`（5.26s，vendor 分包） | **PASS（0 错误）** |
| 可选伴生网关服务端构建 | `pnpm build:web-server`（`@meloharbor/web-server`） | **PASS（0 错误）** |
| Vitest 全量单元测试 | `pnpm test`（**17 个套件 · 93 项测试**，含新增 `m13-web-bridge.test.ts` 8 项） | **93/93 PASS** |
| Playwright 真实 Chromium 网页端 E2E | `node tests/e2e/aurune-web.e2e.mjs`（本地静态托管 `dist-web/`） | **PASS（0 console.error · 0 pageerror · 0 HTTP 404）** |
| Playwright 真实 Electron 桌面端 E2E | `pnpm test:e2e`（PASS 1–6 + 5c–5g 全量零回归） | **6/6 PASS（0 回归）** |

### 2.1 新增网页端真实 Chromium E2E 核验清单（`tests/e2e/screenshots-web/`）
- `01-web-home-demo-playing.png`：首屏 Aurune 3D 粒子舞台、Open-Meteo 实时天气、内置原创曲目《灯塔来信》零门槛播放、顶栏「下载桌面版」可见且隐藏原生最小化/关闭按钮；
- `02-web-stage-8x11.png`：进入舞台并成功切换 8×11 双层混搭舞台（`bg_halftone_paper` + `lyric_clockwork_astrolabe`）；
- `03-web-immersive-audio.png` & `04-web-stem-mixer.png`：4 大纯 WebAudio 沉浸引擎浮层（HRTF 3D 雷达/声学舱/副歌扩展/仪式微声）与四轨分轨 KTV 消人声面板正常交互；
- `05-web-profile-saved.png`：个人中心提示纯静态 CORS 限制、修改自定义昵称 `AuruneWebTester` 并经 1:1 头像裁剪保存，**`page.reload()` 刷新后 IndexedDB 昵称与头像 Blob 完整恢复**；
- `06-web-settings-adapted.png`：桌面独占硬件项（`analysis-runtime-card` / `hifi-wasapi-card` / `toggle-taskbar-widget` / `wallpaper-mode-card` / `stage-gateway-card` / `me-updater-card`）全部隐藏，网页版专属控制卡、`下载 Windows 完整版`、完整版权归属（青岛萬视工坊传媒工作室 · 作者：MoYan）与 `GPL-3.0` 开源声明清晰可见。

### 2.2 隐私安全、构建隔离与旧版归档审计
- **`dist-web/` 安全审计**：全量扫描 JS/HTML/CSS/JSON/Webmanifest，**0 硬编码私钥 / 0 API Key / 0 平台 Cookie / 0 本机绝对路径**（唯一正则字面量为 `@meloharbor/sync-protocol` 内置的敏感凭据拦截规则）；
- **桌面端构建隔离**：`apps/renderer/dist/demo` 与 `apps/renderer/dist/sw.js` 均不存在（`False`），不增加桌面安装包及差异补丁体积；
- **旧版归档零触碰**：`D:\AI-My Player\MeloHarbor\` 与 `D:\AI-My Player\MeloHarbor-Windows.zip`（`4,612,848 bytes`，`2026-12-02 00:45:42`）保持原样未改动。

---

# 历史归档：音栈 MeloHarbor `Beta v2.2.0` 自动化测试、合规审计与发版报告

> **验证日期**：2026-12-04  
> **版本标识**：`Beta v2.2.0`（SemVer `2.2.0-beta.0`，全 10 工作区同步）  
> **工程路径**：`D:\AI-My Player\MeloHarbor-Next\`  
> **版权归属**：`版权归属：青岛萬视工坊传媒工作室 · 作者：MoYan` · 协议 `GPL-3.0-only`  
> **测试环境**：Windows 11 24H2 (10.0.26100.0) · Node.js v22.23.5 · pnpm 10.34.9 · Electron 36.9.5 (内置 `node:sqlite`) · 外部探测 FFmpeg 9.0.2

---

## 1. `Beta v2.2.0` 核心交付总览与编译门禁

### 1.1 自研统一在线检查更新与一键更新引擎（MeloUpdater · 0 新增第三方运行依赖）
- **共享契约与 IPC**（`packages/shared/src/types.ts` / `constants.ts` / `ipc.ts`）：新增 `UpdateChannel`（`stable` | `beta`）、`InstallFlavor`（`nsis` | `portable_exe` | `portable_zip` | `dev`）、`UpdateManifest`、`UpdateStateSnapshot`、`UpdateSettings` 及 7 项 IPC 方法与 `updater:state` 事件通道，100% 向下兼容旧版 `meloharbor.db`。
- **双道密码学安全门禁**（`apps/desktop/src/updater-verify.ts`）：
  - 严格 SemVer 2.0.0 比较器（精确支持 `2.2.0-beta.0 < 2.2.0-beta.1 < 2.2.0-beta.10 < 2.2.0-rc.1 < 2.2.0 < 2.2.1` 与 `stable`/`beta` 通道选择）；
  - 内置 Ed25519 SPKI 公钥验签（`verifyManifestSignature`），1 字节篡改即刻拒绝；
  - 单段安全文件名正则 + Windows 保留名拦截 + 仅允许 HTTPS（及本地单测环回 `127.0.0.1`）URL 校验；
  - 全文件流式 SHA-256 校验（`verifyFileSha256`），不匹配立刻删毁损坏 `.part`。
- **三形态自动探测与防变砖原子替换**（`apps/desktop/src/updater-install.ts`）：
  - 自动探测 `nsis` / `portable_exe` / `portable_zip` / `dev`；
  - 隐藏窗口 PowerShell 原子替换脚本（单引号防命令注入 + `.bak` 失败自动回滚；便携版原位替换保留快捷方式；绿色 ZIP 预解压验真 `MeloHarbor.exe`、`resources/app.asar` 与 `koffi.node` 且绝不删除同级个人文件；启动期 `--updated-from` 欢迎提示与 `.bak`/旧缓存清理）。
- **状态机与断点续传**（`apps/desktop/src/updater.ts` + `main.ts` + `preload.ts`）：
  - 完整有限状态机（`idle`/`checking`/`up_to_date`/`available`/`downloading`/`verifying`/`ready_to_install`/`installing`/`error`）；
  - 多镜像有序故障转移（HTTP 5xx / 超时自动切源）+ HTTP 206 Range 断点续传 + 实时网速/ETA 广播 + 取消保留断点；
  - 冷启动 8 秒静默检查，安装前强制执行 Win11 动态壁纸安全 `Detach` 与 `core-service` SQLite WAL 落盘。
- **前端液态玻璃交互**（`apps/renderer/src/components/UpdateModal.tsx`、`MeCenterDrawer.tsx`、`App.tsx`）：
  - 「我的 → 桌面与 AI」嵌入「版本与在线更新」玻璃卡片（版本、运行形态徽标、Stable/Beta 通道切换、自定义更新源、检查/下载/重启/跳过按钮）；
  - 顶层非模态更新轻提示条 + 右上角呼吸金点 + `UpdateModal` 详情与实时下载进度弹窗。
- **离线签名发版流水线**：新增 `scripts/generate-update-keys.mjs`（`pnpm release:keys`）与 `scripts/build-update-manifest.mjs`（`pnpm release:manifest`）。

### 1.2 「我的」自定义昵称与自定义头像（防裂图托管 + 零隐私外泄）
- **安全清洗与本地托管**（`apps/desktop/src/profile-storage.ts`、`apps/desktop/src/main.ts`、`apps/core-service/src/index.ts`）：
  - 昵称（1–24 Unicode 字符）与签名（0–48 字符）严格过滤控制字符/零宽字符/方向控制符；
  - 头像落盘托管于 `userDataDir/profile/`（已纳入 `meloharbor-local://` 协议白名单），严格校验 DataURL MIME（仅 PNG/JPEG/WebP）+ 文件头魔数 + `<= 2 MB` 上限，原子落盘并自动清理历史旧头像，外部原图删除永不裂图；
  - `.meloscene` 场景包导出与 256 桶云同步严格零 `profile` / `avatarPath` 泄露。
- **1:1 圆形裁剪器与四处实时联动**：
  - 新建纯 Canvas2D 零依赖裁剪弹窗 `AvatarCropModal.tsx`（拖拽构图 + 滚轮/滑块缩放，导出 `256×256` 高清 PNG）；
  - 全链路联动：`MeCenterDrawer.tsx`（头部头像 + 总览首张个人名片卡 + 一键导入已登录平台资料/恢复默认）、`App.tsx`（顶栏右上角迷你头像与昵称）、`HomePage.tsx`（分时段个性化问候语）、`HarborWrappedModal.tsx`（时光年鉴弹窗及导出的高清分享长图顶部署名）。

### 1.3 全仓编译与类型检查门禁
- `pnpm typecheck`（全 9 个含源码工作区）：**通过（0 错误）**
- `pnpm build`（6 核心包 + `core-service` + `desktop` + `renderer` Vite 6）：**通过（0 错误）**

---

## 2. Vitest 单元与集成测试（15 个套件 · 75 项测试 100% 绿灯）

| 测试文件 | 覆盖里程碑与门禁 | 结果 |
|---|---|---|
| `tests/unit/m0-protocol-security.test.ts` | `meloharbor-local://` capability token 校验、路径穿越/UNC/白名单拦截、Range 206/416/404 | **4/4 PASS** |
| `tests/unit/m0-v0-migrator.test.ts` | 旧版 `session.xml` 无损只读迁移与自定义壁纸温和回退 | **2/2 PASS** |
| `tests/unit/m1-library-and-relocate.test.ts` | SQLite WAL、曲库/队列解耦、拼音检索、内容指纹重定位、多格式歌词与对唱 | **3/3 PASS** |
| `tests/unit/m2-meloscene-and-epochs.test.ts` | `.meloscene` 零隐私路径导出与复现、港湾听歌日志统计 | **2/2 PASS** |
| `tests/unit/m3-providers-and-vault.test.ts` | 四平台优先级、DPAPI 密文库、汽水车机协议、登出零残留 | **5/5 PASS** |
| `tests/unit/m4-acoustic-and-ai-dj.test.ts` | EBU R128 响度分析、Vocalness、AI 副驾离线规则、`queueEpoch` 撤销锁 | **3/3 PASS** |
| `tests/unit/m5-local-weather.test.ts` | 腾讯气象主引擎 + Open-Meteo 兜底、WMO 天气码映射与缓存 | **5/5 PASS** |
| `tests/unit/m6-sprint1-v15.test.ts` | 19 套舞台 Manifest、AMLL TTML/WebVTT、三级副歌、WCAG AA 双态主题 | **8/8 PASS** |
| `tests/unit/m7-sprint2-v17.test.ts` | FFmpeg 跨格式解码 + `librubberband` + `<900MB` RSS、AutoMix、StemMixer、Hi-Fi | **6/6 PASS** |
| `tests/unit/m8-sprint3-v19.test.ts` | ISO BMFF 时长修复、Win11 24H2 WorkerW + `koffi v3.4.0`、NVENC MP4 + Alpha MOV/WebM、Stage Gateway | **4/4 PASS** |
| `tests/unit/m9-sprint4-v20.test.ts` | 动态 Provider、429/5xx 冷却、转码 LRU、Navidrome、Song Notes、Wrapped、Merkle 同步、MeloMod | **9/9 PASS** |
| `tests/unit/m10-v21-layered-creative.test.ts` | 8×11=88 双层混搭、5 大视觉独创、4 大纯 WebAudio 沉浸引擎 | **12/12 PASS** |
| `tests/unit/m11-nsis-safety.test.ts` | 3 层零误删 NSIS 白名单卸载脚本安全审计 | **3/3 PASS** |
| `tests/unit/m11-updater-and-profile.test.ts` | **v2.2.0 核心验收**：SemVer 预发布与通道排序、Ed25519 合法验签与 1 字节篡改拒绝、SHA-256 篡改删毁 `.part`、本地 HTTP Mock 多镜像 500/超时自动故障转移、HTTP 206 断点续传、四形态探测与防命令注入回滚脚本、昵称/签名清洗、托管头像落盘与旧头像自动清理、非法 MIME/魔数/超 2MB 拦截、`.meloscene` 零 `profile` 泄露 | **5/5 PASS** |
| `tests/unit/m12-lyric-translation.test.ts` | 纯外语与中英/中日/中韩混合歌词检测、分语种隔离批量翻译与时间轴语义对齐 | **4/4 PASS** |

---

## 3. Playwright 真实 Electron E2E 全量验证与视觉复核（PASS 1–6 + 5e + 5f 100% 绿灯 · 0 `pageerror`）

- 全部回归场景（PASS 1 / 2 / 3 / 4 / 5 / 5c / 5d / 5e）100% 通过；
- **新增 PASS 5f（v2.2.0 个人名片与在线更新专项实测）**：
  - `tests/e2e/screenshots/36-profile-home-and-header-v22.png`：「我的」原地修改昵称 `MoYan星港` 与签名、触发 `AvatarCropModal` 1:1 裁剪保存本地托管头像并删除原图零裂图，右上角入口与主页分时段问候实时联动；
  - `tests/e2e/screenshots/37-updater-card-and-modal-v22.png`：「我的 → 桌面与 AI」展示「版本与在线更新」卡片，针对本地 Ed25519 签名 Mock 镜像触发在线检查更新，成功拉起 `UpdateModal` 显示 `Beta v2.3.0-beta.1` 更新日志、下载按钮、非模态轻提示条与右上角呼吸金点；
- **升级 PASS 6（冷重启持久化验真）**：重启 Electron 后 `quantum_sphere` 舞台、`MoYan星港` 昵称与托管圆形头像均完好持久化且零裂图。

---

## 4. 合规、零捆绑、签名清单演练与实机二进制冒烟审计

- **零新增第三方运行依赖**：MeloUpdater 与用户资料/裁剪功能 100% 采用 Node 内置 `node:crypto` + Electron `net.fetch` + 原生 Canvas2D 实现；
- **原生 `koffi v3.4.0` 打包完好 & 外部 FFmpeg/MPV 零捆绑**：
  - `release\win-unpacked\resources\koffi\win32_x64\koffi.node`（`1269.5 KB`）打包就绪；
  - `EXT_BIN_COUNT=0`（零外部 `ffmpeg.exe` / `ffprobe*` / `mpv*` / `rubberband*`），`RES_BIN_COUNT=0`；
- **旧版归档零触碰**：
  - `D:\AI-My Player\MeloHarbor\` 最后修改时间保持 **`2026-12-02 00:45:41`**；
  - `D:\AI-My Player\MeloHarbor-Windows.zip` 最后修改时间保持 **`2026-12-02 00:45:42`**；
- **演练版 Ed25519 签名清单验真**：
  - 通过 `scripts/generate-update-keys.mjs` + `scripts/build-update-manifest.mjs` 生成 `release/update-manifest.json` 与 `release/update-manifest.sig`，经独立公钥验签与三轨 SHA-256 逐一比对通过；
- **实机 `release\win-unpacked\MeloHarbor.exe` 冒烟结果**：
  - `SMOKE_ALIVE=True` · 主进程工作集 **`122.8 MB`**（远低于 900 MB 门禁）；
  - `KOFFI=true (3.4.0)` · `APP_VER=Beta v2.2.0` · `meloharbor.db` / `-wal` 与托管 `profile/` 目录正常初始化。

---

## 5. `Beta v2.2.0` Windows 三轨成品与 SHA-256（完整见 `release/SHA256SUMS.txt`）

| 发行产物 | 体积 | SHA-256 |
|---|---|---|
| `release/MeloHarbor-Setup-Beta-v2.2.0.exe`（NSIS 安全白名单安装包） | `93.29 MB` | `9035F8C479CAD7BEB624C91CF1A19F92F5B8197614A23658D2F0F759100A0350` |
| `release/MeloHarbor-Beta-v2.2.0-Portable.exe`（单文件免安装便携版） | `86.17 MB` | `DB8D11CA89FDA4FF2355DDEC5C0A44413F071C8DE12CFA2C1727BC0BF9E40787` |
| `release/MeloHarbor-Beta-v2.2.0-Windows-Portable.zip`（绿色解压版） | `119.02 MB` | `60333F16B5250BFF4FC2C9AF0D7A60FEC05997665D539EB0A918DACC81F5121D` |
| `release/update-manifest.json` & `release/update-manifest.sig`（演练签名清单） | — | Ed25519 自校验通过 |
