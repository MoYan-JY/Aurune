# 音栈 MeloHarbor v1.7.0（Sprint 2 · 星港跃迁）自动化测试、合规与发版报告

> **验证日期**：2026-12-03  
> **版本**：`v1.7.0`（建立在 Sprint 1 `v1.5` 之上，完整落地 T2.1 / T2.2 / T2.3 / T2.4 与拓展 E4 / E5 / E6）  
> **工程路径**：`d:\AI-My Player\MeloHarbor-Next\`  
> **测试环境**：Windows 11 24H2 (10.0.26100.0) · Intel Core i9-14900HX · 31.8 GB RAM · NVIDIA GeForce RTX 4070 Laptop GPU · Node.js v22.23.5 · pnpm 10.34.9 · Electron 36.9.5 (Node v22.19.0 + built-in `node:sqlite`) · 外部探测 FFmpeg 9.0.2 (`D:\Tools\ffmpeg\bin\ffmpeg.exe`, `--enable-librubberband`)

---

## 1. Sprint 2 (v1.7.0) 核心交付与全量编译门禁

- **T2.1 跨格式统一解码 + 端侧 AI 音频分析抢占调度器**：
  - 新建 `packages/audio-analysis/src/decoder.ts`：WAV 走纯 TS 快速通道，MP3 / FLAC / M4A / OGG / OPUS 通过运行时探测本机 FFmpeg PCM 管道（44.1kHz Stereo Float32 一次解码，绝不打包/静态链接）并支持 `librubberband` 保共振峰升降调缓存渲染；
  - 新建 `packages/audio-analysis/src/beat-and-key.ts`：纯 TS 频谱通量 + 12 半音 Krumhansl-Schmuckler 色度提取，零模型开箱输出真实 `bpm`、`beats[]`、`downbeats[]`、`drumOnsets[]`、`outroSlopeDbPerSec`、`introSilenceSec`、`chromaProfile[12]`、`camelotKey`；内置 `OnnxModelManager` 支持设置页可选导入/SHA-256 校验/一键清理 `.onnx` 模型；
  - 新建 `packages/audio-analysis/src/scheduler.ts` 并接入 `apps/core-service/src/index.ts`：按 `transition`（最小 deadline 余量优先）> `on_screen` > `background` 抢占调度，强绑定 `playbackEpoch` 在块边界立即丢弃/中止过期任务，空闲 30s 自动释放归还 OS 内存；
  - `packages/library/src/database.ts` 新增 `track_beat_grids` WAL 表（随曲目删除自动级联清理）。
- **T2.2 真实节拍视觉驱动（BeatFX）+ 四态真节拍 AutoMix 2.0**：
  - 新建 `apps/renderer/src/audio/automixPlanner.ts` 并升级 `AudioCraftEngine.ts`：双 Deck 各挂独立高通/低通 `BiquadFilterNode` 实现真 DJ Bass Swap；落地四态策略机（`beatCut` 40ms 踩点硬切 / `bassSwap` 低频互换 / `tailRide` 尾奏斜率 `< -1.5 dB/s` 余韵托举 / `plainBlend` 兜底）+ Camelot 调性兼容度时长缩放（`1.0 / 0.85 / 0.70 / 0.40`）+ 显式锁定 `preservesPitch = true` 的 `±6%` 速度微弯；
  - `apps/renderer/src/audio/playbackClock.ts` 新增 `BeatClockPublisher`，零 React 重渲染平滑注入全 19 套舞台（与既有 `chorusEnergy` 叠加无冲突），空间调景面板提供三档开关（`关闭` / `仅已分析` / `自动分析`）。
- **T2.3 实时四轨人声分离 StemMixer +【拓展 E5】练唱/扒谱变调工坊**：
  - 新建 `apps/renderer/src/audio/StemMixerWorklet.ts`：8 声道 `Int16Array ±2.0` 量化缓冲、零冗余精确推导 `other = orig - drums - bass - vocals`、`15ms` 指数抗拉链增益平滑、`0.95` 拐点 C1 连续 `tanh` 软限幅防削波、`gen`/`playGen` 双代数 `5ms` 无爆音切换；内置零下载 Mid/Side + 三段分频实时消人声 DSP 兜底；
  - 新建 `apps/renderer/src/components/StemMixerPopover.tsx` 并接入 `PlayerBar.tsx`：4 轨推子 + 4 预设（原曲平衡 / KTV 消人声 / 纯人声提取 / 鼓贝斯律动）+ E5 独立升降调（`±6` 半音，优先本机 FFmpeg `librubberband` / 兜底前端变调）与保调变速（`0.5x–1.5x`）解耦控制，联动单句重听 (`R`) 与 A-B 复读。
- **T2.4 【拓展 E4】AI 听歌副驾 3.0 +【拓展 E6】港湾声景配方/空间 IR 混响 + 可选 Hi-Fi WASAPI 独占**：
  - 升级 `packages/ai-dj/`（`rule-parser.ts` / `planner.ts`）与 `AiCopilotDrawer.tsx`：新增 Camelot 谐波平滑排歌（Harmonic Flow）与一句话多域控场（同步编排舞台模式 + 空间混响 + 环境声层 + 队列，全程受 `queueEpoch` 保护并支持一键事务级全量回滚）；
  - 新建 `apps/renderer/src/audio/SoundscapeMixer.ts` 与 `SoundscapePopover.tsx`：4 套程序化空间卷积 IR（深夜唱片室 / 海湾礼堂 / 黑胶酒馆 / 金色音乐厅）+ 5 路程序化零膨胀环境白噪音层（细雨叩窗 / 海浪潮汐 / 壁炉微火 / 深夜港风 / 黑胶底噪，支持暂停歌曲继续陪伴）+ 3 套沉浸配方（雨夜独白 / 25min 深空番茄钟 / 30min 海港入眠）+ 天气感知推荐；
  - 新建 `apps/desktop/src/hifi-engine.ts`：可选本机 `mpv.exe` WASAPI Exclusive Named Pipe JSON IPC 控制器（`--no-config --no-video --af= --replaygain=no --audio-exclusive=yes --volume=100`），严格消毒设备名防注入，回传实时 `playbackClock` 驱动歌词与舞台，顶栏展示母带徽标并明确提示旁路 WebAudio DSP。
- **编译与类型检查**：
  - `pnpm typecheck`（覆盖全部 8 个工作区子项目）：**通过（0 错误）**
  - `pnpm build`（5 个核心包 + `core-service` + `desktop` + `renderer` Vite 6）：**通过（0 错误）**

---

## 2. Vitest 单元与集成测试（9 个套件 · 38 项测试全部通过）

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
| `tests/unit/m7-sprint2-v17.test.ts` | **Sprint 2 专项验收**：本机 FFmpeg 9.0.2 真实 WAV/MP3/FLAC 跨格式解码 + `librubberband` +2 半音渲染 + `<900MB` RSS；抢占调度器 deadline/epoch 丢弃与空闲退出；四态 AutoMix 2.0 与 Camelot 缩放（`1.0/0.85/0.70/0.40`）+ `±6%` 限幅；StemMixer 8 声道 Int16 量化、`other = orig - drums - bass - vocals` 零冗余推导与 `0.95` `tanh` 软限幅；AI 副驾 3.0 谐波排歌/多域控场/一键撤销与 `track_beat_grids` 级联清理；声景配方与 Hi-Fi 设备名注入消毒 | **6/6 PASS** |

---

## 3. Playwright 真实 Electron E2E 端到端与视觉验证（6/6 全部通过 · 0 `pageerror`）

全部测试在隔离临时 `--user-data-dir` 下运行，零触碰用户真实配置与旧版归档：

1. **PASS 1**：3 秒全黑不透明启动页与版权归属展示、黑金 3D 粒子宇宙、实时时钟与本地天气联动、主页矩阵不自动播歌、「我的」设置面板。
2. **PASS 2**：M1 曲库/队列解耦、拼音检索、3D 唱片架/平面网格、四平台顺序与 `Ctrl+K` 平台徽标。
3. **PASS 3**：3D 空间歌词交互与轨道缩放、19 套舞台预设菜单（含 Sprint 1 6 套新模式）与零重复 DOM 歌词、E3 视觉调参实验台、关/开粒子、歌曲目录、队列长按拖拽调序、1/3-2/3 转动黑胶、20 句海报卡与 8 次快速切歌零竞态。
4. **PASS 4**：多场景切换零歌词重复、双缓冲静音视频、自定义照片叠加粒子保护与景深模糊。
5. **PASS 5（Sprint 2 扩展验收）**：
   - `Ctrl+K` + **AI 听歌副驾 3.0**：常规单曲推荐应用/撤销 + 一句话多域控场（`外面在下雨，帮我切雨窗手笺、开细雨声和唱片室混响，再接 2 首舒缓`）实测原子切换舞台至 `rain_pane` 并在点击「撤销」后完整回滚至 `quantum_sphere`；
   - **StemMixer & 练唱变调浮层**（`07-stem-mixer-popover.png`）：实测打开浮层、切换 `KTV 消人声`、展示本机 `FFmpeg librubberband 保共振峰` 状态与单行底栏按钮视觉复核；
   - **港湾声景与空间 IR 混响浮层**（`08-soundscape-popover.png`）：实测切换 `唱片室` IR 与一键激活 `雨夜独白` 配方、天气感知推荐与 5 路程序化环境声层视觉复核；
   - **BeatFX 三档开关 & 音频工坊 v1.7**（`09-audio-craft-v17.png`）：实测切换 `auto_analyze` 并校验 `data-beat-fx-mode="auto_analyze"`，实测展示本机 FFmpeg 9.0.2 (`librubberband`)、实时 `RSS 117 MB`（远低于 `< 900 MB` 红线）、可选 ONNX 模型管理与 Hi-Fi WASAPI 独占卡片。
6. **PASS 6**：完整重启 Electron 进程后配置与舞台状态持久恢复，全程 **0 例 `pageerror`**。

---

## 4. 打包后实机二进制冒烟、内存水位与三轨发版校验（SHA-256）

- **打包后实机冒烟测试**：直接启动 `release\win-unpacked\MeloHarbor.exe`（隔离 `--user-data-dir`），进程稳定存活（`SMOKE_ALIVE=True`），主进程工作集 `118.1 MB`（远低于 `900 MB` 上限），成功初始化 SQLite WAL（`meloharbor.db` / `meloharbor.db-wal` / `meloharbor.db-shm`）。
- **外部二进制零捆绑审计**：`release\win-unpacked` 内 `ffmpeg.exe` / `ffprobe.exe` / `mpv.exe` / `*rubberband*` 计数为 **0**，严格满足运行时外部探测隔离红线。
- **三轨发版产物与 SHA-256**（完整清单见 `release/SHA256SUMS.txt`）：
  - `release/MeloHarbor-1.7.0-Portable.exe`（85.55 MB，单文件免安装直接运行版 EXE）  
    `SHA-256`: `893E63CDF3B8F6528419EC3611B3B6BC6BB7F85D8157A1D4DB0088910DD23B96`
  - `release/MeloHarbor-Setup-1.7.0.exe`（92.60 MB，NSIS 自定义安装/卸载包）  
    `SHA-256`: `C15F686C2BA84F2B52199CDBEF800BF6B767A44CAAE386AD0200A03E518A3222`
  - `release/MeloHarbor-1.7.0-Windows-Portable.zip`（118.16 MB，绿色解压便携包）  
    `SHA-256`: `00B5B05B6496024DA44714D810278D1CB89EB2CE52A7EF11A5DD5611FB2747C2`

---

## 5. 净室原创（Clean-Room）、依赖许可与旧版归档保护审计

- **100% 净室原创**：Sprint 2 全部新增解码器、频谱通量节拍与色度调性提取器、抢占调度器、四态 AutoMix 2.0 规划器、StemMixer AudioWorklet、程序化空间 IR 与声景合成器、AI 副驾 3.0 多域编排器与 Hi-Fi MPV Named Pipe IPC 控制器均 100% 独立原创编写，零复制根目录 `folia-major-*.zip`（AGPL-3.0）或 `Mineradio-*.zip`（GPL-3.0）的任何源码、着色器或二进制。
- **新增 npm 依赖**：Sprint 2 **零新增第三方 npm 依赖**，沿用全部 MIT / Apache-2.0 / BSD / ISC 洁净依赖。
- **旧版归档零触碰**：`d:\AI-My Player\MeloHarbor-Windows.zip`（`SHA-256: 803BD44E22DF084E94005BE9EC9A1719825EDE5A6915F0F539B541C44A6EAB5C`）及 `d:\AI-My Player\MeloHarbor\`（`2026-12-02 00:45:41`）完整保持原样未动。
- **版权归属保留**：完整保留 `版权归属：青岛萬视工坊传媒工作室` 与 `作者：MoYan`。
