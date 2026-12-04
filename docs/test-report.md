# 音栈 MeloHarbor v2.1.0（双层混搭舞台 + 5 大视觉独创 + 4 大音频沉浸引擎）自动化测试、合规审计与发版报告

> **验证日期**：2026-12-04  
> **正式版本**：`v2.1.0`（在 `v2.0.0` 基础上全量净室交付双层正交混搭舞台 `8×11=88` 组合、5 大视觉独创引擎、4 大纯 WebAudio 沉浸声场引擎、Bento 序号原位唱词墙与右侧双排影院悬浮坞，全 10 工作区统一升级至 `2.1.0`）  
> **工程路径**：`D:\AI-My Player\MeloHarbor-Next\`  
> **版权归属**：`版权归属：青岛萬视工坊传媒工作室 · 作者：MoYan`  
> **测试环境**：Windows 11 24H2 (10.0.26100.0) · Intel Core i9-14900HX · 31.8 GB RAM · NVIDIA GeForce RTX 4070 Laptop GPU · Node.js v22.23.5 · pnpm 10.34.9 · Electron 36.9.5 (内置 `node:sqlite`) · 运行时外部探测 FFmpeg 9.0.2 (`D:\Tools\ffmpeg\bin\ffmpeg.exe`)

---

## 1. `v2.1.0` 核心交付总览与编译门禁

### 1.1 双层正交混搭注册表与色板引擎（`8 × 11 = 88` 种自由组合）
- **双层注册表与纯数学核**（`packages/shared/src/stage-layers.ts`）：完整定义 8 套独立背景材质层（`bg_halftone_paper` / `bg_ink_smoke` / `bg_porcelain_fold` / `bg_prism_planes` / `bg_starfield_void` / `bg_monet_canvas` / `bg_midnight_train` / `bg_classic_media`）与 11 套独立歌词编舞层（`lyric_clockwork_astrolabe` / `lyric_diorama_ribbon` / `lyric_prism_editorial` / `lyric_kinetic_hud` / `lyric_shadow_condense` / `lyric_poetic_drift` / `lyric_director_cut` / `lyric_stem_terrarium` / `lyric_acoustic_lathe` / `lyric_physics_sandbox` / `lyric_movable_sundial`），100% 向下兼容既有配置与 19 套经典预设。
- **三组印刷色板 + WCAG AA 门禁**（`apps/renderer/src/utils/coverPalette.ts`）：新增 `extractEditorialPalette()` 与可单测纯函数 `buildEditorialPaletteFromRgb()` / `ensureWcagAaContrast()`，稳定输出莫兰迪纸感、液态瓷光、活字油墨三组色板并强制主文案对比度 `>= 4.5:1`。
- **五端统一宿主路由**（`apps/renderer/src/stage/LayeredStageHost.tsx` + `StageHostCanvas.tsx` + `StageBackdrop.tsx` + `VideoExportApp.tsx` + `ObsStageApp.tsx`）：全部 88 种双层混搭组合在主窗、视觉实验台、Win11 动态壁纸、NVENC/透明 Alpha MOV 离线视频导出与 OBS 浏览器源五端统一生效；所有动画直读 `playbackClock` / 节拍脉冲 / `chorusEnergy` / 四轨 Stem 能量，零高频 React `setState`。

### 1.2 8 套背景材质层 + 11 套歌词编舞层（含 5 大视觉独创）
- **7 套三视频解构复刻编舞 + 7 套精选材质**：
  - `bg_halftone_paper`（漫迹印刷半调渐溶纸）× `lyric_clockwork_astrolabe`（左缘啮合星盘 + 行星子齿轮 + 五角星轮 + 3 点钟指针 + 径向柔焦扇形词）；
  - `bg_porcelain_fold`（WebGL2 3D 液态瓷光折叠曲面 + 曲尾 `<=10s` 下首主色预渐变）× `lyric_diorama_ribbon`（Three.js 3D 景深点阵走廊 + 弧面粗黑体珊瑚光晕点燃 + 横向柔焦退场）；
  - `bg_prism_planes`（莫兰迪倒 V 切窗 + 45° 暖纸面 + 透视网格 + 0.5px 对角线）× `lyric_prism_editorial`（1.0x~2.4x 阶梯宋体）；
  - `bg_starfield_void`（深空微点星野）× `lyric_kinetic_hud`（2x~3.8x 字号落差 + 左右青品 RGB 色散 + `⌜⌝⌞⌟` 弹性取景框 + 彗尾涟漪线框花 HUD + 右上意境短句）；
  - `bg_monet_canvas`（炭灰同心点阵画布）× `lyric_shadow_condense`（10% 巨幅倾斜底影 + 四角回声）；
  - `bg_ink_smoke`（WebGL2 半调点彩水墨烟雾）× `lyric_poetic_drift`（黄金分割散落 + 三重白/冰青/淡青残影 + 0.75px 呼吸细环）；
  - `lyric_director_cut`（随乐段与 `chorusEnergy` 自动切幕 + 480ms 倒 V 几何遮罩/光晕转场）。
- **5 大音栈视觉独创**：
  1. **【独创 1】四轨生态（`lyric_stem_terrarium`）**：人声 → 墨迹亮度、鼓点 → 水面涟漪、贝斯 → 底部流体暗潮、伴奏 → 轨道流萤光丝，实时联动 `StemMixer` 推子显隐；
  2. **【独创 2】雨夜车窗（`bg_midnight_train`）**：BPM 同步城际霓虹光带 + 联动 `localWeather` 雨雪玻璃水珠 + 鼠标实时擦雾与 8s 平滑复凝；
  3. **【独创 3】声纹年轮（`lyric_acoustic_lathe`）**：阿基米德螺旋黑胶年轮实时刻录响度与副歌烫金 + 调性印记 + 切向歌词滑行 + 左上一键「✦ 保存声纹海报」PNG 导出；
  4. **【独创 4】物理沙盒（`lyric_physics_sandbox`）**：微重力语义词块 2D 刚体，鼓点弹散、鼠标扫动弹飞、长按 0.6s 钉星并直接写入 SQLite `song_notes` 笔记表；
  5. **【独创 5】活字日晷（`lyric_movable_sundial`）**：宣纸活字浮雕盘 + 侧逆体积光日晷扫过显影松烟/朱砂油墨与实时动态长影 + 音栈朱红篆印。

### 1.3 4 大纯 WebAudio 音频沉浸引擎与液态玻璃浮层（Hi-Fi 独占自动旁路）
- **A1 `BinauralSpatialEngine.ts`**：原生 WebAudio `PannerNode(HRTF)` 四频段 3D 双耳声场（Livehouse 前排 / 星轨 360° 伴奏环绕且主唱稳锁中轴 / 耳畔私语 / 自定义雷达排座 + 3D 舞台拖动视角联动「声随景动」）。
- **A2 `AcousticChamberDsp.ts`**：5 套物理声学沉浸舱（隔壁深夜 / 雨夜车厢 / 暖机磁带含偶次谐波 `WaveShaperNode` 饱和与 0.15% LFO Wow&Flutter / 深海潜航含按住浮出水面交互 / 深夜轻语 Fletcher-Munson 等响度护耳）+ 连续距离感滑杆（0%–100%）。
- **A3 `ChorusAcousticExpander.ts`**：直连 `chorusEnergy` 的 M/S 副歌呼吸动态声场（主歌 0.92 → 副歌平滑拓宽至 1.28 + 10kHz 空气感与 65Hz 暖低频同步微抬 +1.5dB，挂载于主 Limiter 上游零破音）。
- **A4 `AudioRitualSynth.ts`**：100% 纯程序化 WebAudio 合成（0.45s 黑胶落针 / 磁带入仓起播仪式 + 4-7-8 呼吸律动助眠海浪扫频 + 随当前曲目 Camelot 调性合成同调水晶/马林巴微声，联动沙盒钉星与雨窗擦雾）。
- **统一液态玻璃浮层**（`ImmersiveAudioPopover.tsx`）：接入底栏 `PlayerBar.tsx`「沉浸」按钮及右侧影院坞，内置可视化 3D 雷达排座盘、5 听音舱切换、副歌宽度预览与起播仪式开关。

### 1.4 UI 交互升级
- **Bento 序号原位唱词墙**（`LatticePosterWall.tsx`）：新增 Bento 密集异形拼贴模式，左上 `01`/`02` 序号徽标 + 未选压暗 + 2px 纯白亮边 + 当前播放曲原位 `2×2` 放大为 Hero 卡内置实时逐字高亮歌词与进度条。
- **右侧双排混搭悬浮坞 + 极简胶囊 + Up Next 预告卡**（`StageControlDock.tsx`）：
  - `cinema_dock`（232px 液态磨砂右坞）：1:1 封面、5 图标快捷栏、循环 / `#B83232` 朱红收藏心 / 播控、音量条、双排正交混搭切换（Row 1 歌词编舞 `< >` + Row 2 背景材质 `< >` + 展开式全量 11×8 芯片盘）、`默认 | AI主题 | 自定义` 分段；支持按 `F` 键折叠为右下微胶囊，闲置 3 秒全隐退；
  - `minimal_pill`：极致零侧栏、底部径向暗雾 2 行微预览 + 胶囊进度条 + 右下角单圆按钮；
  - 全舞台通用曲尾剩余 `<= 12s` 左下角滑出「接下来播放（Up Next）」预告卡，点击瞬时切入下首。

### 全仓编译与类型检查门禁
- `pnpm typecheck`（全 9 个含源码工作区）：**通过（0 错误）**
- `pnpm build`（6 核心包 + `core-service` + `desktop` + `renderer` Vite 6）：**通过（0 错误）**

---

## 2. Vitest 单元与集成测试（12 个套件 · 62 项测试 100% 绿灯）

| 测试文件 | 覆盖里程碑与门禁 | 结果 |
|---|---|---|
| `tests/unit/m0-protocol-security.test.ts` | `meloharbor-local://` capability token 校验、路径穿越/UNC/白名单拦截、Range 206/416/404 | **4/4 PASS** |
| `tests/unit/m0-v0-migrator.test.ts` | 旧版 `session.xml` 无损只读迁移与自定义壁纸温和回退 | **2/2 PASS** |
| `tests/unit/m1-library-and-relocate.test.ts` | SQLite WAL、曲库/队列解耦、拼音检索、内容指纹重定位、LRC/YRC/KRC/QRC 与对唱标签归属 | **3/3 PASS** |
| `tests/unit/m2-meloscene-and-epochs.test.ts` | `.meloscene` 零隐私路径导出与复现、港湾听歌日志统计 | **2/2 PASS** |
| `tests/unit/m3-providers-and-vault.test.ts` | 四平台优先级 `netease -> kugou -> qq -> qishui`、DPAPI 密文库、汽水车机协议、登出零残留 | **5/5 PASS** |
| `tests/unit/m4-acoustic-and-ai-dj.test.ts` | EBU R128 响度分析、Vocalness、AI 副驾离线规则与 Playability Gate、`queueEpoch` 撤销锁 | **3/3 PASS** |
| `tests/unit/m5-local-weather.test.ts` | 国内直连腾讯气象主引擎 + Open-Meteo 兜底、WMO 天气码映射与缓存 | **5/5 PASS** |
| `tests/unit/m6-sprint1-v15.test.ts` | Sprint 1：19 套舞台 Manifest、AMLL TTML/WebVTT、三级副歌、制作人折叠、CJK 分词对齐、WCAG AA 双态主题 | **8/8 PASS** |
| `tests/unit/m7-sprint2-v17.test.ts` | Sprint 2：FFmpeg 跨格式解码 + `librubberband` + `<900MB` RSS、AutoMix 2.0、StemMixer、AI 副驾 3.0、声景与 Hi-Fi | **6/6 PASS** |
| `tests/unit/m8-sprint3-v19.test.ts` | Sprint 3：ISO BMFF 时长修复、Win11 24H2 WorkerW + `koffi v3.4.0`、本机 FFmpeg 9.0.2 1080p NVENC MP4 + Alpha MOV/WebM、Stage Gateway | **4/4 PASS** |
| `tests/unit/m9-sprint4-v20.test.ts` | Sprint 4：动态 Provider、429/5xx 冷却、跨源回退零泄露、脱敏自检、解码转码 LRU、Navidrome、Song Notes、Harbor Wrapped、Merkle 同步、MeloMod | **9/9 PASS** |
| `tests/unit/m10-v21-layered-creative.test.ts` | **v2.1.0 全量核心验收**：8×11=88 双层注册与循环、三组色板 WCAG AA `>=4.5:1`、阶梯宋体 1.0x~2.4x、4 轨 Stem 生态推子归零、声纹阿基米德螺旋烫金、物理沙盒积分/碰撞/钉星不动、导演切幕 480ms 状态机、HRTF 3D 坐标与星轨主唱锁中/声随景动旋转、5 物理听音舱曲线与深海浮出/Fletcher-Munson 等响度、M/S 副歌宽度 `0.92->1.28` (+1.5dB)、Camelot 同调五声音阶频率映射 | **11/11 PASS** |

---

## 3. Playwright 真实 Electron E2E 全量验证与视觉复核（PASS 1–6 + 5e 100% 绿灯 · 0 `pageerror`）

全部测试在隔离临时 `--user-data-dir` 下运行，保留既有 PASS 1 / 2 / 3 / 4 / 5 / 5c / 5d / 6 全部回归验证，并新增 **PASS 5e（v2.1.0 专项视觉与交互验收，13 张实拍截图视觉复核通过）**：
- `tests/e2e/screenshots/21-bento-inline-lyrics-v21.png`：Bento 序号密集拼贴墙（`01`/`02`/`03` 序号徽标、未选压暗、2px 纯白发光边框、2×2 Hero 原位实时逐字唱词卡）；
- `tests/e2e/screenshots/22-immersive-audio-v21.png`：4 大纯 WebAudio 沉浸听音液态玻璃浮层（A1 3D 声场雷达盘、A2 5 套物理听音舱与距离滑杆、A3 副歌 M/S 扩展、A4 黑胶落针/4-7-8 助眠/Camelot 微声），同时实测自然触发左下角「接下来播放 · 7s」Up Next 预告卡；
- `tests/e2e/screenshots/23-mix-clockwork-halftone-v21.png`：双层混搭「时计 × 漫迹」+ 右侧 232px 双排影院坞；
- `tests/e2e/screenshots/24-mix-diorama-porcelain-v21.png`：双层混搭「3D 镜台 × 液态瓷光」（Three.js 点阵走廊 + 弧面粗黑体光晕）；
- `tests/e2e/screenshots/25-mix-prism-editorial-v21.png`：双层混搭「阶梯宋体 × 建筑折纸」；
- `tests/e2e/screenshots/26-mix-kinetic-hud-starfield-v21.png`：双层混搭「高燃 HUD × 星野」（青品 RGB 色散 + `⌜⌝⌞⌟` 取景框 + 线框花彗尾）；
- `tests/e2e/screenshots/27-mix-shadow-monet-v21.png`：双层混搭「凝影 × 莫奈」；
- `tests/e2e/screenshots/28-orig1-stem-terrarium-v21.png`：**【视觉独创 1】** 四轨生态 × 墨境水墨；
- `tests/e2e/screenshots/29-orig2-midnight-train-v21.png`：**【视觉独创 2】** 诗意浮影 × 雨夜车窗（含鼠标擦雾交互实测）；
- `tests/e2e/screenshots/30-orig3-acoustic-lathe-v21.png`：**【视觉独创 3】** 声纹年轮 × 星野（含左上「✦ 保存声纹海报」按钮）；
- `tests/e2e/screenshots/31-orig4-physics-sandbox-v21.png`：**【视觉独创 4】** 物理沙盒 × 莫奈（微重力语义词块刚体）；
- `tests/e2e/screenshots/32-orig5-movable-sundial-v21.png`：**【视觉独创 5】** 活字日晷 × 漫迹（浮雕活字盘 + 动态长影 + 朱红音栈印）；
- `tests/e2e/screenshots/33-minimal-pill-upnext-v21.png`：按 `F` 键折叠/展开验证 + `minimal_pill` 零侧栏极简胶囊 + 左下「接下来播放」预告卡。

---

## 4. 合规、零捆绑与旧版归档保护审计

- **零新增第三方运行依赖**：v2.1.0 全部 8 背景层、11 歌词层、4 大音频沉浸引擎与 UI 组件均为 100% 纯净自研代码，零新增 GPL/AGPL 或任何外部运行时包；
- **100% 净室独立实现**：零复制根目录 `folia-major-*.zip`（AGPL-3.0）或 `Mineradio-*.zip`（GPL-3.0）任何源码、着色器或资产；
- **原生 `koffi v3.4.0` 打包完好 & 外部 FFmpeg/MPV 零捆绑**：
  - `release\win-unpacked\resources\koffi\win32_x64\koffi.node`（`1269.5 KB`）已准确打包；
  - `release\win-unpacked` 内外部 `ffmpeg.exe` / `ffprobe*` / `mpv*` / `rubberband*` 计数 = **`0`**，`resources/` 下匹配计数 = **`0`**；
- **旧版归档零触碰**：
  - `D:\AI-My Player\MeloHarbor\` 最后修改时间保持 **`2026-12-02 00:45:41`**；
  - `D:\AI-My Player\MeloHarbor-Windows.zip` 最后修改时间保持 **`2026-12-02 00:45:42`**；
- **版权归属完整保留**：启动页、曲库页、年鉴导出及 Windows 安装包均完整保留 `青岛萬视工坊传媒工作室 · 作者：MoYan`。

---

## 5. `v2.1.0` 三轨正式发版与实机二进制冒烟验真

### 5.1 打包后 `release\win-unpacked\MeloHarbor.exe` 实机冒烟结果
- **进程存活与工作集**：`SMOKE_ALIVE=True`，实机主进程工作集 **`119.6 MB`**（远低于 900 MB 门禁）；
- **SQLite WAL 实时落盘**：在独立临时 `--user-data-dir` 内确认生成 `meloharbor.db`, `meloharbor.db-shm`, `meloharbor.db-wal`；
- **Win64 `koffi v3.4.0` 装载**：`KOFFI_BUNDLED=True`，E2E 实测 `wallpaperGetStatus().koffiLoaded === true`；
- **外部 FFmpeg/MPV 捆绑审计**：`EXT_BIN_COUNT=0`、`RES_BIN_COUNT=0`。

### 5.2 `v2.1.0` 三轨正式交付清单与 SHA-256（完整见 `release/SHA256SUMS.txt`）

| 发行产物 | 体积 | SHA-256 |
|---|---|---|
| `release/MeloHarbor-Setup-2.1.0.exe`（NSIS 安装/卸载包） | `93.16 MB` | `14B2F7D185631C4C91F614D8CFE74C03AD7BC229471AA3C4B936C60C373D384B` |
| `release/MeloHarbor-2.1.0-Portable.exe`（单文件免安装便携版） | `86.06 MB` | `49012BB85B485D4A489E038E0FD8775A2B95053D7BE71B7299DA8E9011EA45C0` |
| `release/MeloHarbor-2.1.0-Windows-Portable.zip`（绿色解压版） | `118.88 MB` | `0AD7DE29FCDB34B6FF75A7FA9BAC15A85BEB3E7BC5B7A655D33EBF027EBAFCBF` |
