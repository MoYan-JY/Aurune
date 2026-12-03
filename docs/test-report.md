# 音栈 MeloHarbor v1.9.0（Sprint 3 · 星港跃迁）自动化测试、合规与发版报告

> **验证日期**：2026-12-03  
> **版本**：`v1.9.0`（建立在 Sprint 1 `v1.5` 与 Sprint 2 `v1.7.0` 之上，完整落地 T3.1 / T3.2 / T3.3 与拓展 E7）  
> **工程路径**：`d:\AI-My Player\MeloHarbor-Next\`  
> **测试环境**：Windows 11 24H2 (10.0.26100.0) · Intel Core i9-14900HX · 31.8 GB RAM · NVIDIA GeForce RTX 4070 Laptop GPU · Node.js v22.23.5 · pnpm 10.34.9 · Electron 36.9.5 (Node v22.19.0 + built-in `node:sqlite`) · 外部探测 FFmpeg 9.0.2 (`D:\Tools\ffmpeg\bin\ffmpeg.exe`, 支持 `rawvideo` / `h264_nvenc` / `hevc_nvenc` / `prores_ks` / `libvpx-vp9` / `librubberband`)

---

## 1. Sprint 3 (v1.9.0) 核心交付与全量编译门禁

- **T3.1 零编译 MIT `koffi` Windows 动态歌词壁纸模式（Win10 Classic + Win11 24H2 双架构）**：
  - 新建 `apps/desktop/src/wallpaper-win32.ts` 与 `apps/desktop/src/wallpaper-mode.ts`：
    - 净室实现 Win11 24H2 Raised Desktop（探测 `Progman` 下紧邻 `SHELLDLL_DefView` 的子 `WorkerW`）与 Win10 Classic（探测顶层兄弟 `WorkerW`）双探针；优先查找已有目标 `WorkerW`，仅缺失时发送一次 `SendMessageTimeoutW(progman, 0x052C, 0xD, 0x1)` 并执行 `10 × 100ms` 异步轮询，彻底杜绝 `0x052C` 死循环；
    - 零重启原位挂载与毫秒级卸载恢复：规范化 `WS_CHILDWINDOW` / 去 `WS_EX_APPWINDOW` 并 `SetParent` 至目标 `WorkerW`，借助 `screen.dipToScreenRect` 精确对齐 Per-Monitor DPI 物理坐标（实机 150% DPI 精确映射 `2560×1600`），壁纸激活期间主窗口自动隐藏标题栏与底栏 chrome；
    - 裸桌面鼠标星波涟漪桥接：仅当 `WindowFromPoint` 命中裸桌面类（`SysListView32` / `SHELLDLL_DefView` / `WorkerW` / `Progman`）且未被遮挡时向渲染层转发 `meloharbor:wallpaperMouse` 驱动 3D 星波涟漪，绝不拦截桌面图标点击与右键菜单；
    - 双重守护：监测 `explorer.exe` 重启 `<= 3s` 自动重挂 + 前景全屏游戏/视频遮挡（覆盖目标屏 `>= 96%` 且排除壳窗口）自动下发 `wallpaper:occluded=true` 暂停 WebGL 与视频解码（GPU 占用归零）；
    - 联动 `windows-native.ts` 系统托盘一键开关与全局快捷键 `Ctrl+Alt+W`，首次开启弹出安全确认窗，应用退出 (`before-quit`) 自动安全 Detach 恢复普通窗口；
    - **零 `node_modules` 原生模块打包防坑**：`apps/desktop/build.mjs` 将 `koffi` 设为 `external`，`scripts/package-win.mjs` 通过 `extraResources` 精确携带 Win64 预编译 `koffi.node`（1269.5 KB）与 MIT `LICENSE.txt` 至 `resources/koffi/win32_x64/koffi.node`，运行时安全解析加载，受限环境优雅降级不崩溃。
- **T3.2 【拓展 E7】双通道歌词视频导出与「音栈创作工坊」**：
  - 新建 `packages/shared/src/mp4-duration-fix.ts`：100% 纯 TS ISO BMFF 二进制解析器，支持 32/64 位 Box 尺寸及 v0/v1 FullBox，精准回填 `moov/mvhd`、`trak/tkhd`、`trak/mdia/mdhd`、`mvex/mehd` 时长，解决 MediaRecorder 分片 MP4 进度条无法拖动问题；
  - 新建 `apps/desktop/src/video-export.ts` 与 `apps/renderer/src/overlays/VideoExportApp.tsx`：复用 Sprint 1 `StageHostCanvas`（全 19 套舞台）并注入确定性逐帧时钟 `PlaybackClock(exportClockMs)`，脱离实时 RAF，确保慢机 1080p/4K 60fps 零掉帧；
  - 通道 A（免 FFmpeg 极速 MP4）：`canvas.captureStream` + `MediaRecorder` + `patchMp4Duration` 回填时长；
  - 通道 B（专业硬编与透明 Alpha）：外部探测本机 FFmpeg `-demuxers` (`rawvideo`) 与 `-encoders` (`h264_nvenc` / `hevc_nvenc` / `prores_ks` / `libvpx-vp9`)，通过隐藏离屏窗口原始 RGBA 像素流直喂 `pipe:0`（零临时帧落盘）并混入原曲 A-B 选段音频；
  - 升级 `apps/renderer/src/lyrics/LyricPosterModal.tsx` 为「音栈创作工坊」（Tab 1 静态歌词海报卡 / Tab 2 动态歌词 PV 导出），完整支持 E7 `16:9` 横屏、`9:16` 竖屏（抖音/小红书安全区辅助线与自适应排版）、`1:1` 方形一键切换。
- **T3.3 `core-service` Stage 开放网关（OBS 透明直播源 + 局域网手机扫码遥控联动 AI 副驾 3.0）**：
  - 新建 `apps/core-service/src/stage-server.ts`（`node:http` + `ws` + `qrcode`）：默认关闭，启用后默认仅绑定 `127.0.0.1`；勾选“允许局域网手机扫码遥控”后绑定 `0.0.0.0`、自动探测局域网 IPv4、生成 6 位动态配对码 + 24 字节随机 Bearer Token + 连接二维码，强制执行 16 KB JSON 包体上限（超限 `413`）与每 IP 滑动窗口限流（超限 `429`）；
  - 新建 `apps/renderer/src/overlays/ObsStageApp.tsx`（`#obs-stage`）与 `RemoteControlApp.tsx`（`#remote`），同步内置独立免依赖 `/obs` 透明直播源与 `/remote` 移动端液态玻璃遥控页，手机端可直接发送自然语言指令驱动 **AI 听歌副驾 3.0** 排歌与全环境控场；检测到 OBS 活跃连接时主窗支持自动省电降帧（`autoEcoOnObsConnect`）。
- **编译与类型检查**：
  - `pnpm typecheck`（覆盖全部 8 个工作区子项目）：**通过（0 错误）**
  - `pnpm build`（5 个核心包 + `core-service` + `desktop` + `renderer` Vite 6）：**通过（0 错误）**

---

## 2. Vitest 单元与集成测试（10 个套件 · 42 项测试全部通过）

| 测试文件 | 覆盖里程碑与门禁 | 结果 |
|---|---|---|
| `tests/unit/m0-protocol-security.test.ts` | `meloharbor-local://` capability token 校验、路径穿越/UNC/白名单拦截、Range 206/416/404 | **4/4 PASS** |
| `tests/unit/m0-v0-migrator.test.ts` | 旧版 `session.xml` 无损只读迁移与自定义壁纸温和回退 | **2/2 PASS** |
| `tests/unit/m1-library-and-relocate.test.ts` | SQLite WAL、曲库/队列解耦、拼音检索、内容指纹重定位、LRC/YRC/KRC/QRC 与对唱标签归属 | **3/3 PASS** |
| `tests/unit/m2-meloscene-and-epochs.test.ts` | `.meloscene` 零隐私路径导出与复现、港湾听歌日志统计 | **2/2 PASS** |
| `tests/unit/m3-providers-and-vault.test.ts` | 四平台优先级 `netease -> kugou -> qq -> qishui`、DPAPI 密文库、汽水车机协议、登出零残留 | **5/5 PASS** |
| `tests/unit/m4-acoustic-and-ai-dj.test.ts` | EBU R128 响度分析、Vocalness、AI 副驾离线规则与 Playability Gate、`queueEpoch` 撤销锁 | **3/3 PASS** |
| `tests/unit/m5-local-weather.test.ts` | 国内直连腾讯气象主引擎 + Open-Meteo 兜底、WMO 天气码映射与缓存 | **5/5 PASS** |
| `tests/unit/m6-sprint1-v15.test.ts` | Sprint 1 专项：19 套舞台 Manifest、AMLL TTML/WebVTT、三级副歌、制作人折叠、双指针 CJK 语义分词对齐、AI WCAG AA 双态主题、SQLite 偏移持久化 | **8/8 PASS** |
| `tests/unit/m7-sprint2-v17.test.ts` | Sprint 2 专项：FFmpeg 跨格式解码 + `librubberband` + `<900MB` RSS、抢占调度器、四态 AutoMix 2.0、StemMixer 8 声道 Int16 量化与软限幅、AI 副驾 3.0 谐波排歌与多域撤销、声景配方与 Hi-Fi 设备名消毒 | **6/6 PASS** |
| `tests/unit/m8-sprint3-v19.test.ts` | **Sprint 3 专项验收**：ISO BMFF v0/v1 MP4 时长 Box (`mvhd`/`tkhd`/`mdhd`/`mehd`) 二进制修复；Win11 24H2 Raised & Win10 Classic `resolveWorkerWTarget`（验证 0 死循环）+ 全屏遮挡状态机 + 实机 `koffi` v3.4.0 `user32.dll` FFI 实调；本机 FFmpeg 9.0.2 真实 1080p NVENC MP4 + Alpha MOV/WebM 导出及 `ffprobe` 校验；`StageGatewayServer` 配对码/Bearer 鉴权、`401`/`413`/`429` 防护、QR 生成、OBS & Remote WS 广播与指令回环 | **4/4 PASS** |

### 本机 FFmpeg 9.0.2 + `ffprobe.exe` 真实导出实测数据

| 导出产物类型 | 实际编码器 | 分辨率 / 帧率 | `ffprobe` 校验像素格式 / 音轨 / 时长 | 体积 |
|---|---|---|---|---|
| 通道 B 1080p 硬件加速 MP4 | `h264_nvenc` (RTX 4070) | `1920×1080` · `30/1 fps` | 含双声道 AAC 音轨 · 时长 `0.500000s` | `16,363 B` |
| 通道 B 透明 Alpha MOV | `prores_ks` (`-profile:v 4444`) | `320×180` · `30/1 fps` | `pix_fmt=yuva444p12le`（真透明 Alpha） | `53,905 B` |
| 通道 B 透明 Alpha WebM | `libvpx-vp9` | `320×180` · `30/1 fps` | `pix_fmt=yuv420p` + `alpha_mode=1` | `2,011 B` |

---

## 3. Playwright 真实 Electron E2E 端到端与视觉验证（6/6 全部通过 · 0 `pageerror`）

全部测试在隔离临时 `--user-data-dir` 下运行，零触碰用户真实配置与旧版归档：

1. **PASS 1**：3 秒全黑不透明启动页与版权归属展示、黑金 3D 粒子宇宙、实时时钟与本地天气联动、主页矩阵不自动播歌、「我的」设置面板。
2. **PASS 2**：M1 曲库/队列解耦、拼音检索、3D 唱片架/平面网格、四平台顺序与 `Ctrl+K` 平台徽标。
3. **PASS 3**：3D 空间歌词交互、19 套舞台预设菜单与零重复 DOM 歌词、E3 视觉调参实验台、关/开粒子、歌曲目录、队列长按拖拽调序、1/3-2/3 转动黑胶、20 句海报卡与 8 次快速切歌零竞态。
4. **PASS 4**：多场景切换零歌词重复、双缓冲静音视频、自定义照片叠加粒子保护与景深模糊。
5. **PASS 5 + PASS 5c（Sprint 2 & Sprint 3 扩展验收）**：
   - Sprint 2：AI 副驾 3.0 多域控场与原子撤销、StemMixer、港湾声景 IR、BeatFX 三档开关、音频工坊 v1.7；
   - **Sprint 3 创作工坊动态视频 Tab**（`tests/e2e/screenshots/11-creative-studio-video.png`）：实测切换至「动态歌词 PV 导出」，检测本机 `FFmpeg 9.0.2 · NVENC 就绪`，验证 `9:16` 竖屏安全区辅助线与 `16:9` 横屏一键切换；
   - **Sprint 3 Windows 动态歌词壁纸设置卡片**（`tests/e2e/screenshots/12-wallpaper-and-gateway.png`）：实测 `koffi v3.4.0 就绪`（`wallpaperGetStatus().koffiLoaded === true`）、多显示器拓扑精确显示 `主显示器 1 (主屏) · 2560×1600 · DPI 150%`；
   - **Sprint 3 Stage 开放网关面板**（`tests/e2e/screenshots/13-stage-gateway-qr.png`）：实测开启本机 OBS + LAN 手机遥控模式，展示真实局域网连接二维码（`data:image/png;base64,...`）与 6 位动态配对码，直接请求运行中 Electron 实例的 `/obs?transparent=1&card=1` 校验 `HTTP 200`。
6. **PASS 6**：完整重启 Electron 进程后配置与舞台状态持久恢复，全程 **0 例 `pageerror`**。

---

## 4. 打包后实机二进制冒烟、原生 `koffi` 验真与三轨发版校验（SHA-256）

- **打包后实机冒烟测试**：直接启动 `release\win-unpacked\MeloHarbor.exe`（隔离 `--user-data-dir`，启用 `MELOHARBOR_WRITE_DIAGNOSTICS=1`）：
  - `SMOKE_ALIVE=True`，主进程工作集 **`116.1 MB`**（远低于 `900 MB` 上限）；
  - SQLite WAL（`meloharbor.db` / `meloharbor.db-wal` / `meloharbor.db-shm`）初始化正常；
  - 零 `node_modules` 发行包中 `resources\koffi\win32_x64\koffi.node`（1269.5 KB）实机装载正常：`"koffiLoaded": true`, `"koffiVersion": "3.4.0"`, `"wallpaperSupported": true`, `"wallpaperError": null`，零 `Cannot find module` 报错。
- **外部二进制零捆绑审计**：`release\win-unpacked` 内外部 `ffmpeg.exe` / `ffprobe.exe` / `mpv.exe` 计数为 **0**，`resources/` 下 `ffmpeg` / `ffprobe` / `mpv` / `rubberband` 计数为 **0**，严格满足运行时外部探测隔离红线。
- **三轨发版产物与 SHA-256**（完整清单见 `release/SHA256SUMS.txt`）：
  - `release/MeloHarbor-1.9.0-Portable.exe`（85.94 MB，单文件免安装直接运行版 EXE）  
    `SHA-256`: `8AD6586405F72E23FFBB0103984E0FDA3300C6C699F4F7FDEADE73E6A9A8C707`
  - `release/MeloHarbor-Setup-1.9.0.exe`（93.06 MB，NSIS 自定义安装/卸载包）  
    `SHA-256`: `16E1C6C892CD6FBB682B3D5D7DF60AF127E630273BFBDD5926AA351B26D8E5F2`
  - `release/MeloHarbor-1.9.0-Windows-Portable.zip`（118.76 MB，绿色解压便携包）  
    `SHA-256`: `5EC993E6C0EDEA9339AD2664E2B38A9308A7CEAA29B83AA4508B89670415CBB1`

---

## 5. Win11 24H2 动态歌词壁纸模式实机验收步骤清单

请在 Windows 11 24H2 桌面按以下 7 步完成实机手测验收：

1. **启动与探针检查**：双击运行 `MeloHarbor-1.9.0-Portable.exe`（或 `release\win-unpacked\MeloHarbor.exe`），点右上角「空间调景 → 桌面与 AI」，确认「Windows 动态歌词壁纸模式」显示绿色 **`koffi v3.4.0 就绪`** 且多显示器拓扑正确列出本机所有屏幕及物理分辨率/DPI。
2. **首次开启安全确认**：播放任意曲目（确保有同步歌词），点击「设为 Windows 动态歌词壁纸」，确认弹出安全退出提示框（明确说明托盘右键与 `Ctrl+Alt+W` 两种退出方式），点击「立即开启壁纸模式」。
3. **Win11 24H2 Raised Desktop 层级验证**：最小化所有应用回到桌面，确认音栈 3D 歌词舞台全屏铺满所选显示器、自动隐藏标题栏与底栏 chrome、且位于所有桌面图标**下方**；在桌面空白处右键确认 Windows 桌面菜单正常弹出，双击桌面图标确认正常打开（无劫持）。
4. **裸桌面星波涟漪互动验证**：在桌面空白处缓慢移动鼠标并单击左键，确认背景 3D 粒子产生轻微视差与柔和星波涟漪；将任意浏览器窗口盖在桌面上再点击该窗口内部，确认不触发壁纸误联动。
5. **全屏游戏/视频遮挡零 GPU 守护验证**：打开任意全屏视频（如浏览器 F11 全屏）或无边框全屏游戏覆盖该屏幕，在任务管理器中观察音栈 GPU 3D 占用快速回落至接近 **0%**；退出全屏后动画自动平滑恢复。
6. **Explorer 重启自愈验证（<= 3s）**：在任务管理器中右键重启「Windows 资源管理器（explorer.exe）」，等待 3 秒内确认音栈自动重新挂载至新 `WorkerW` 图层，不闪退、不悬浮在桌面图标上方。
7. **一键毫秒级退出恢复**：按全局快捷键 **`Ctrl + Alt + W`**（或右键托盘「音栈 MeloHarbor」图标 →「退出动态歌词壁纸模式」），确认主窗口瞬间 Detach 恢复为正常可拖动窗口，桌面原壁纸刷新无残影；最后直接退出音栈确认无任何残留子窗口。

---

## 6. 净室原创（Clean-Room）、依赖许可与旧版归档保护审计

- **100% 净室原创**：Sprint 3 全部 Win32 `WorkerW` 双架构探针与守护、纯 TS ISO BMFF 时长修复器、确定性逐帧离屏视频管道与 E7 构图、Stage HTTP/WS 开放网关与 OBS/手机遥控界面均 100% 独立原创编写，零复制根目录 `folia-major-*.zip`（AGPL-3.0）或 `Mineradio-*.zip`（GPL-3.0）的任何源码、着色器、Rust/C++ 代码或资产。
- **新增 npm 依赖许可合规**：全部为 MIT 协议（`koffi@3.4.0` MIT、`ws@8.23.1` MIT、`qrcode@1.5.4` MIT）。
- **旧版归档零触碰**：`d:\AI-My Player\MeloHarbor-Windows.zip`（`SHA-256: 803BD44E22DF084E94005BE9EC9A1719825EDE5A6915F0F539B541C44A6EAB5C`）及 `d:\AI-My Player\MeloHarbor\`（`2026-12-02 00:45:41`）完整保持原样未动。
- **版权归属保留**：完整保留 `版权归属：青岛萬视工坊传媒工作室` 与 `作者：MoYan`。
