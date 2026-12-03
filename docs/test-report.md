# 音栈 MeloHarbor v2.0.0（终极星港收官版）自动化测试、合规审计与发版报告

> **验证日期**：2026-12-03  
> **正式版本**：`v2.0.0`（完整收官 Sprint 1 `v1.5` · Sprint 2 `v1.7.0` · Sprint 3 `v1.9.0` · Sprint 4 `v2.0.0`，全 10 工作区统一升级至 `2.0.0`）  
> **工程路径**：`D:\AI-My Player\MeloHarbor-Next\`  
> **版权归属**：`版权归属：青岛萬视工坊传媒工作室 · 作者：MoYan`  
> **测试环境**：Windows 11 24H2 (10.0.26100.0) · Intel Core i9-14900HX · 31.8 GB RAM · NVIDIA GeForce RTX 4070 Laptop GPU · Node.js v22.23.5 · pnpm 10.34.9 · Electron 36.9.5 (内置 `node:sqlite`) · 运行时外部探测 FFmpeg 9.0.2 (`D:\Tools\ffmpeg\bin\ffmpeg.exe`, 支持 `rawvideo` / `h264_nvenc` / `hevc_nvenc` / `prores_ks` / `libvpx-vp9` / `librubberband`)

---

## 1. Sprint 4 (`v2.0.0`) 核心交付与全量编译门禁

### T4.1 `packages/providers` 生产级可靠性加固 + 跨源同名回退 + 解码失败转码自愈
- **动态 Provider 注册架构**（`packages/providers/src/gateway.ts`）：升级 `ProviderGateway` 支持运行时 `registerProvider()` / `unregisterProvider()` / `listRegisteredProviders()`，完整保留默认四平台顺序（`netease -> kugou -> qq -> qishui`）与全部既有契约，同时接入 `navidrome`。
- **分级冷却状态机**（`packages/providers/src/cooldown.ts`）：
  - `HTTP 429` 精准解析 `Retry-After`（支持秒数与 HTTP-Date）并锁定至精确时刻；
  - `HTTP 5xx` 仅暂停后台预取 30 秒，绝不阻断用户主动点歌播放；
  - 任意临时网络波动（`ETIMEDOUT` / `ECONNRESET` / `5xx` / `429`）绝不覆盖或污染 SQLite 本地曲目 `playability` 缓存。
- **跨源同名完整版温和回退**（`packages/providers/src/counterparts.ts`）：播放遇到 `trial_only` / `vip_required` / `unavailable` 时，优先尝试本地无损匹配，再可选向用户已授权的其他平台查询完整版；强制仅传公开字段 `{ title, artist, album, durationMs }`，严禁外泄原平台 Cookie 或 `providerMeta`，内置单批 `<= 10s` / 总批 `<= 60s` 硬超时熔断。
- **脱敏连通性与权益自检工具**（`packages/providers/src/diagnostics.ts`）：多平台账号页一键生成可复制自检报告，经 `redactSensitiveText()` 强制正则抹除全部 `Cookie` / `Set-Cookie` / `Authorization` / `Bearer` / `Token` / 密码 / 手机号 / 非回环 IPv4。
- **解码失败本地 FFmpeg 透明转码兜底**（`apps/desktop/src/transcode.ts` + `AudioCraftEngine.ts`）：当 `<audio>` 抛出 `MEDIA_ERR_DECODE(3)` 或 `MEDIA_ERR_SRC_NOT_SUPPORTED(4)`（如 APE / WMA / 特殊封装 ALAC）时，运行时探测外部 FFmpeg 自动转码至 `userData/transcode-cache/`（带 512 MB 磁盘上限 LRU 自动清理）并经 `meloharbor-local://` 无感重试续播。

### T4.2 Navidrome / OpenSubsonic 私有 NAS 曲库直连
- 新建 `packages/providers/src/navidrome.ts` 并接入 `ProviderGateway`、`TrackSource` / `ProviderId` 与 Windows DPAPI 凭据保险库：
  - 完整实现标准 Subsonic `v=1.16.1`（`md5(password + salt)` 加盐 Token 鉴权）与 `getOpenSubsonicExtensions` 扩展探测；
  - 支持多平台页直接配置私有 NAS 地址/账号/DPAPI 加密密码、同步 NAS 歌单与最新专辑曲库、`/rest/stream.view?format=raw` 原生无损直连串流、封面缓存及 OpenSubsonic `getLyricsBySongId` 结构化逐字/同步歌词；无缝融入音栈统一队列、本地无损优先与 AI 听歌副驾 3.0。

### T4.3 Lattice 队列海报墙 + 私密歌曲笔记 + 场景化微引导 +【拓展 E8 四项收官能力】
- **Lattice 队列海报墙**（`apps/renderer/src/components/LatticePosterWall.tsx` + `LibraryPage.tsx`）：支持「当前队列 / 全部曲库 / 精选歌单」无限缩放拼贴墙（`Ctrl+滚轮` 或滑块 0.6x–2.0x），单行液态玻璃浮动工具栏直出「定位当前歌曲」与持久化「切歌自动聚焦」开关（严格受墙面可见状态门控）。
- **私密歌曲笔记（`song_notes`）**（`packages/library/src/database.ts` + `SongNotesModal.tsx`）：SQLite WAL 新增 `song_notes` 表（含 `track_id ON DELETE CASCADE` 外键级联删除与 `(track_id, timestamp_sec)` 索引）；支持舞台工具栏、快捷键 `N`、右键菜单与曲库行一键记录带播放时间戳与当前歌词摘录的心境批注，支持一键导出 Markdown 听歌日记。
- **场景化按需微引导**（`apps/renderer/src/components/MicroGuideCard.tsx`）：为 3D 分离交互、Stem 四轨练唱、Win11 动态壁纸、透明视频导出 4 大进阶能力提供首次触达半透明引导卡，点击「知道了」静默持久隐藏，设置页支持一键「重看全部场景化微引导提示」。
- **【E8.1】港湾时光年鉴（Harbor Wrapped）**（`apps/renderer/src/components/HarborWrappedModal.tsx`）：纯本地聚合 `play_history` / `acoustic_profiles` / `track_beat_grids` / `song_notes`，支持月度/季度/年度/全部切换、24 小时深夜陪伴时钟柱图、高频舞台、BPM 与 Camelot 调性光谱、心选 Top 5 与精选笔记金句，并支持离线 Canvas2D 一键复制/导出 900×1360 高清黑金长图（零 PII）。
- **【E8.2】曲库智能批量洗库（Batch Enrich）**（`apps/renderer/src/components/BatchEnrichModal.tsx`）：曲库页一键扫描缺失封面、缺失歌词与缺失节拍/调性网格的本地曲目，支持按需勾选与异步队列实时进度、安全中止。
- **【E8.3】256-Bucket XOR Merkle 可选云同步**（`packages/sync-protocol/` + `deploy/sync-server/`）：纯 TS 实现 FNV-1a 32-bit 256 桶异或摘要与 LWW 差异拉推客户端，仅同步 `visual_settings`、`ai_theme`、`custom_playlist`、`lyric_offset`、`song_note` 五类非敏感创意资产并强断言零凭据外泄；同步交付单文件零依赖 Node 22 + `node:sqlite` 与 Cloudflare Workers + D1 双自托管服务端部署模板。
- **【E8.4】MeloMod 轻量视觉主题沙箱**（`apps/desktop/src/melomod-loader.ts` + `StageModeRegistry`）：定义严格声明式 `melomod.json` 规范，拒绝 `<script>` / `javascript:` / `url()` / 原型链注入与保留舞台名冲突，动态通过 `registerDynamicStageMode()` 挂载至统一舞台选择器，内置安全模式开关（及 `MELOHARBOR_SAFE_MODE=1` 启动开关）防止异常扩展阻塞启动。

### 全仓编译与类型检查门禁
- `pnpm typecheck`（覆盖全部 9 个含源码工作区，含新增 `@meloharbor/sync-protocol`）：**通过（0 错误）**
- `pnpm build`（6 个核心包 + `core-service` + `desktop` + `renderer` Vite 6）：**通过（0 错误）**

---

## 2. Vitest 单元与集成测试（11 个套件 · 51 项测试 100% 绿灯）

| 测试文件 | 覆盖里程碑与门禁 | 结果 |
|---|---|---|
| `tests/unit/m0-protocol-security.test.ts` | `meloharbor-local://` capability token 校验、路径穿越/UNC/白名单拦截、Range 206/416/404 | **4/4 PASS** |
| `tests/unit/m0-v0-migrator.test.ts` | 旧版 `session.xml` 无损只读迁移与自定义壁纸温和回退 | **2/2 PASS** |
| `tests/unit/m1-library-and-relocate.test.ts` | SQLite WAL、曲库/队列解耦、拼音检索、内容指纹重定位、LRC/YRC/KRC/QRC 与对唱标签归属 | **3/3 PASS** |
| `tests/unit/m2-meloscene-and-epochs.test.ts` | `.meloscene` 零隐私路径导出与复现、港湾听歌日志统计 | **2/2 PASS** |
| `tests/unit/m3-providers-and-vault.test.ts` | 四平台优先级 `netease -> kugou -> qq -> qishui`、DPAPI 密文库、汽水车机协议、登出零残留 | **5/5 PASS** |
| `tests/unit/m4-acoustic-and-ai-dj.test.ts` | EBU R128 响度分析、Vocalness、AI 副驾离线规则与 Playability Gate、`queueEpoch` 撤销锁 | **3/3 PASS** |
| `tests/unit/m5-local-weather.test.ts` | 国内直连腾讯气象主引擎 + Open-Meteo 兜底、WMO 天气码映射与缓存 | **5/5 PASS** |
| `tests/unit/m6-sprint1-v15.test.ts` | Sprint 1：19 套舞台 Manifest、AMLL TTML/WebVTT、三级副歌、制作人折叠、CJK 双指针分词对齐、AI WCAG AA 双态主题 | **8/8 PASS** |
| `tests/unit/m7-sprint2-v17.test.ts` | Sprint 2：FFmpeg 跨格式解码 + `librubberband` + `<900MB` RSS、抢占调度器、四态 AutoMix 2.0、StemMixer Int16、AI 副驾 3.0 谐波排歌与多域撤销、声景与 Hi-Fi | **6/6 PASS** |
| `tests/unit/m8-sprint3-v19.test.ts` | Sprint 3：ISO BMFF v0/v1 MP4 时长修复、Win10/Win11 24H2 WorkerW 双探针 + 实机 `koffi` v3.4.0 FFI、本机 FFmpeg 9.0.2 真实 1080p NVENC MP4 + Alpha MOV/WebM 导出、Stage Gateway 鉴权/限流/QR/WS | **4/4 PASS** |
| `tests/unit/m9-sprint4-v20.test.ts` | **Sprint 4 终极验收**：动态 Provider 注册与优先级、429/5xx 冷却不污染可用性、跨源回退零隐私泄露与超时熔断、脱敏自检正则校验、本机 FFmpeg 解码失败转码缓存 + LRU 驱逐、Navidrome OpenSubsonic 实机 HTTP Mock（MD5 加盐鉴权/扩展探测/无损流/同步词）、`song_notes` 外键级联 CRUD + Markdown 导出 + Harbor Wrapped 汇总、256-Bucket XOR Merkle 增量收敛 + 零凭据断言、MeloMod 沙箱防注入与安全模式回退 | **9/9 PASS** |

---

## 3. Playwright 真实 Electron E2E 全量验证与视觉复核（6/6 绿灯 · 0 `pageerror`）

全部测试在隔离临时 `--user-data-dir` 下运行，零触碰用户真实配置与旧版归档：

1. **PASS 1**：3 秒全黑不透明启动页与版权归属展示、黑金 3D 粒子宇宙、实时时钟与本地天气联动、主页矩阵不自动播歌、「我的」设置面板。
2. **PASS 2**：M1 曲库/队列解耦、拼音检索、3D 唱片架/平面网格、四平台顺序与 `Ctrl+K` 平台徽标。
3. **PASS 3**：3D 空间歌词交互、19 套舞台预设菜单与零重复 DOM 歌词、E3 视觉调参实验台、关/开粒子、歌曲目录、队列长按拖拽调序、1/3-2/3 转动黑胶、20 句海报卡与 8 次快速切歌零竞态。
4. **PASS 4**：多场景切换零歌词重复、双缓冲静音视频、自定义照片叠加粒子保护与景深模糊。
5. **PASS 5 / 5c / 5d（Sprint 2 / 3 / 4 全量扩展验收）**：
   - **Sprint 2**：AI 副驾 3.0 多域控场与原子撤销、StemMixer、港湾声景 IR、BeatFX 三档开关、音频工坊；
   - **Sprint 3**：创作工坊 9:16/16:9 动态视频导出、Windows 动态壁纸多屏拓扑（`koffi v3.4.0` 就绪）、Stage 开放网关二维码与 OBS 透明路由 `HTTP 200`、140px 最大字号无裁切；
   - **Sprint 4（6 张实拍视觉复核截图全部通过）**：
     - `tests/e2e/screenshots/15-song-notes-v20.png`：舞台一键打开私密歌曲笔记，实测记录带 `[00:13]` 时间锚点与 `#深夜共鸣` 标签的笔记；
     - `tests/e2e/screenshots/16-lattice-poster-wall.png`：Lattice 队列海报墙渲染封面砖阵，单行浮动玻璃栏直出缩放滑块、「定位当前歌曲」与「切歌自动聚焦：开」；
     - `tests/e2e/screenshots/17-batch-enrich-v20.png`：曲库智能批量洗库面板预览缺失统计与三项整备开关；
     - `tests/e2e/screenshots/18-navidrome-diagnostics-v20.png`：多平台与 NAS 页实跑脱敏连通性自检报告 + Navidrome / OpenSubsonic DPAPI 配置卡片；
     - `tests/e2e/screenshots/19-harbor-wrapped-v20.png`：港湾时光年鉴卡片展示聆听画像、24 小时深夜时钟分布、BPM 光谱、心选曲目与精选笔记摘录；
     - `tests/e2e/screenshots/20-sync-and-melomod-v20.png`：桌面与 AI 面板展示 256 桶 Merkle 云同步（带实时桶摘要与记录数）、MeloMod 视觉主题沙箱、安全模式开关与微引导重置按钮。
6. **PASS 6**：完整重启 Electron 进程后状态持久恢复，全程 **0 例 `pageerror`**。

---

## 4. 全仓依赖许可证、隐私安全与旧版归档合规审计

### 4.1 运行时直连依赖许可证白名单审计（16/16 洁净 · 0 AGPL / 0 GPL）

| 依赖包 | 版本范围 | 许可证 | 用途 |
|---|---|---|---|
| `@chenglou/pretext` | `^1.0.0` | MIT | 零 DOM 歌词折行测量 |
| `@tanstack/react-virtual` | `^3.13.9` | MIT | 曲库虚拟列表 |
| `budoux` | `^0.10.5` | Apache-2.0 | CJK 语义分词 |
| `chokidar` | `^4.0.3` | MIT | 本地曲库目录增量监控 |
| `fast-xml-parser` | `^5.2.3` | MIT | 旧版 `session.xml` 只读迁移与 TTML 解析 |
| `koffi` | `^3.4.0` | MIT | Win32 `WorkerW` 动态壁纸零编译 FFI |
| `lucide-react` | `^0.511.0` | ISC | 矢量图标 |
| `music-metadata` | `^11.2.1` | MIT | 无损音频元数据与内嵌封面解析 |
| `pinyin-pro` | `^3.26.0` | MIT | 曲库瞬时拼音与首字母检索 |
| `qishui-music-api` | `0.2.2` | MIT | 汽水音乐官方车机授权接口 |
| `qrcode` | `^1.5.4` | MIT | 局域网手机遥控扫码二维码生成 |
| `react` / `react-dom` | `^19.1.0` | MIT | UI 框架 |
| `three` | `^0.176.0` | MIT | 3D 星潮粒子与多形态舞台渲染 |
| `ws` | `^8.23.1` | MIT | Stage 开放网关 WebSocket 广播 |
| `zustand` | `^5.0.5` | MIT | 渲染层状态管理 |

- **全量 `.pnpm` 传递依赖扫描**：非双协议 MIT 的 AGPL/GPL 污染包计数 = **0**。
- **100% 净室独立实现**：零复制根目录 `folia-major-*.zip`（AGPL-3.0）或 `Mineradio-*.zip`（GPL-3.0）的任何源码、着色器、配置或资产。
- **外部二进制零捆绑审计**：`release\win-unpacked` 内外部 `ffmpeg.exe` / `ffprobe.exe` / `mpv.exe` / `rubberband*` 计数 = **0**，`resources/` 下匹配 `ffmpeg|ffprobe|mpv|rubberband` 计数 = **0**。
- **旧版归档零触碰验证**：
  - `D:\AI-My Player\MeloHarbor\` 最后修改时间保持 **`2026-12-02 00:45:41`** 未动；
  - `D:\AI-My Player\MeloHarbor-Windows.zip` 保持原校验和 **`803BD44E22DF084E94005BE9EC9A1719825EDE5A6915F0F539B541C44A6EAB5C`** 未动。
- **版权归属保留**：启动页、曲库页、年鉴长图导出与 Windows 安装包元数据均完整保留 `青岛萬视工坊传媒工作室 · 作者：MoYan`。

---

## 5. `v2.0.0` 三轨正式发版与实机二进制冒烟验真

### 5.1 打包后 `release\win-unpacked\MeloHarbor.exe` 实机冒烟结果
- **进程存活与工作集**：`SMOKE_ALIVE=True`，主进程工作集 **`122.4 MB`**（远低于 900 MB 门禁）；
- **SQLite WAL 实时落盘**：运行期确认生成 `meloharbor.db` + `meloharbor.db-shm` (32,768 B) + `meloharbor.db-wal` (32 B)；
- **原生 Win64 `koffi` 零 `node_modules` 装载实测**（`runtime-diagnostics.json`）：
  ```json
  {
    "appVersion": "2.0.0",
    "platform": "win32",
    "arch": "x64",
    "koffiLoaded": true,
    "koffiVersion": "3.4.0",
    "wallpaperSupported": true,
    "wallpaperError": null
  }
  ```

### 5.2 三轨正式交付清单与 SHA-256（完整见 `release/SHA256SUMS.txt`）

| 发行产物 | 体积 | SHA-256 |
|---|---|---|
| `release/MeloHarbor-2.0.0-Portable.exe`（单文件免安装便携版） | `86.01 MB` | `9143FB0B2773EF7FA955A844091143A18ADB2792AA8F271C94AE0D13E656DAF4` |
| `release/MeloHarbor-Setup-2.0.0.exe`（NSIS 安装/卸载包） | `93.12 MB` | `8C491374CD1F4A6A59A5A59710B0211BE21FC51E5AD8B7122F9B9FBE53207619` |
| `release/MeloHarbor-2.0.0-Windows-Portable.zip`（绿色解压版） | `118.82 MB` | `C53E72CBEFAE25429C557760C9572D18EA830D11B8AABEB8DDFB74155B2FF8EA` |

---

## 6. 音栈 MeloHarbor v2.0.0 全功能实机体验指南

1. **沉浸 3D 空间舞台与 19 套词境引擎**：进入「3D 舞台」，点击左下预设选择器即可在 13 套 3D 星潮模式与 6 套原创文字 PV（含丝滑连续过渡的「星轨环词」与默认 `62px` / 最大 `140px` 无级字号）之间切换；点击「实验台」精细调参并导出 `.meloscene` 场景包。
2. **四轨分轨练唱工坊 & 港湾声景**：点击底栏「分轨」开启 KTV 消人声 / 纯人声提取及 `±6` 半音保速升降调，配合 `R` 键单句重听与 `A-B` 复读；点击「声景」开启 4 套空间 IR 混响、5 种程序化白噪音与番茄钟/入眠配方。
3. **AI 听歌副驾 3.0 谐波排歌与全环境控场**：按 `Ctrl+K` 或点击顶栏「AI 副驾」，输入如「外面在下雨，切雨窗手笺并开细雨声和唱片室混响，再接 2 首舒缓」即可一键多域控场，并支持事务级一键撤销。
4. **Win10 & Win11 24H2 动态歌词壁纸模式**：打开「空间调景 → 桌面与 AI」，选择目标显示器开启壁纸模式，沉浸挂在桌面图标下方并支持裸桌面星波涟漪、全屏游戏零 GPU 停帧与 Explorer 重启自愈；随时按 `Ctrl+Alt+W` 或托盘右键毫秒退出。
5. **创作工坊双通道 PV 与透明 Alpha 视频导出 + OBS/手机遥控**：舞台点击「海报卡」切至「动态歌词 PV 导出」，一键切换 `16:9` / `9:16` 竖屏安全区 / `1:1`，支持免 FFmpeg 极速 MP4、本机 RTX NVENC 硬编 MP4 及透明 Alpha MOV/WebM；「桌面与 AI」开启 Stage 网关后可复制 OBS 透明源或手机扫码无线遥控并语音/文字驱动 AI 副驾。
6. **多平台可靠性、脱敏自检与 Navidrome NAS 直连**：进入「曲库 → 多平台与 NAS」，点击「一键连通性自检」复制零隐私诊断报告；在下方 Navidrome 卡片填入家庭 NAS 地址、用户名与密码（DPAPI 硬件加密），一键同步私有无损曲库并接入统一队列与 AI 副驾；遇到 APE / WMA 等特殊封装时自动触发本机 FFmpeg 无感转码续播。
7. **Lattice 海报墙、私密歌曲笔记、批量洗库与港湾时光年鉴**：
   - 在曲库切换「队列海报墙」，滚轮缩放并用浮动栏「定位当前歌曲 / 切歌自动聚焦」浏览专辑封面墙；
   - 点击曲库左下「智能批量洗库」一键补齐本地缺失封面、逐字歌词与节拍调性档案；
   - 在 3D 舞台点击「笔记」（或按快捷键 `N` / 舞台右键）记录带时间戳与歌词摘录的心境批注，支持导出 Markdown 日记；
   - 在主页或「我的」点击「港湾时光年鉴」查看月/季/年度聆听时钟、BPM/Camelot 光谱与笔记金句，并一键导出高清长图。
8. **256 桶云同步与 MeloMod 视觉沙箱**：在「空间调景 → 桌面与 AI」填入自托管同步服务地址（参考 `deploy/sync-server/README.md`，支持单文件 Node+SQLite 或 Cloudflare Workers+D1）实现零凭据创意配置跨端同步；在 MeloMod 卡片导入合规 `melomod.json` 扩展新舞台模式，随时可开启「安全模式」防异常插件阻塞启动。
