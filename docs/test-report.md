# 音栈 MeloHarbor v1.5（Sprint 1 · 星港跃迁）自动化测试、合规与发版报告

> **验证日期**：2026-12-03  
> **工程路径**：`d:\AI-My Player\MeloHarbor-Next\`  
> **测试环境**：Windows 11 24H2 (10.0.26100.0) · Intel Core i9-14900HX · 31.8 GB RAM · NVIDIA GeForce RTX 4070 Laptop GPU · Node.js v22.23.5 · pnpm 10.34.9 · Electron 36.9.5 (Node v22.19.0 + built-in `node:sqlite`)

---

## 1. Sprint 1 (v1.5) 核心交付与全量编译门禁

- **T1.1 高频播放时钟解耦**：新增 `apps/renderer/src/audio/playbackClock.ts`，`AudioCraftEngine` 每帧直写单调高频时钟，React 进度条更新降频至 `250ms`；`usePlayerStore.ts` 与 `LyricStage.tsx` 彻底移除 `positionSec` 订阅，仅响应离散 `activeLyricIndex` 与 `isChorusActive`，消灭播放期间 60Hz React 重渲染。
- **T1.2 19 套声明式舞台注册表 + 3D 模块拆分 + 6 套原创模式 + E1/E2/E3**：
  - 新建 `packages/shared/src/stage-modes.ts`、`apps/renderer/src/stage/registry.ts`、`apps/renderer/src/stage/StageHostCanvas.tsx`；
  - 将原 3,678 行 `SpatialParticleUniverse.tsx` 拆分为 `spatial/shaders.ts`、`spatial/canvases.ts`、`spatial/formations.ts` 与精简主组件，100% 向下兼容全部 13 套既有 3D / 文字 PV 模式；
  - 新增 6 套 100% 净室原创模式：`rain_pane`（雨窗手笺 WebGL 折射玻璃）、`tide_editorial`（潮汐诗稿 Canvas2D 出版级网格 + `@chenglou/pretext` 语义折行）、`echo_scroll`（流光叠影多景深柔焦追踪）、`duet_dialogue`（双声对白左右液态气泡 + `x-bg` 和声）、`orbit_ring`（星轨环词 3D 双倾角透明星环）、`minimal_still`（静谧极简零动效极省电）；
  - 全量接入 **E1 气象共鸣**（联动 `LocalTimeWeatherWidget` 实时 `localWeather`）、**E2 副歌高潮编舞**（平滑 `chorusEnergy` 0..1 递进）、**E3 视觉调参实验台**（`StageWorkbenchModal` 实时预览、5 种语境模拟、快照 A/B 对比、6 维单模式参数、每歌随机舞台与 `.meloscene` 导出）。
- **T1.3 Lyrics 3.0 + CJK 语义排版 + SQLite 单曲持久化**：
  - 升级 `packages/library/src/lyrics.ts`：新增 AMLL TTML 解析（`itunes:songPart="Chorus"`、`ttm:role="x-bg"` 背景和声、`x-translation`/`x-roman`、多声部 `ttm:agent`）、WebVTT 解析、三级副歌自动识别（`source_tag` → `section_marker` → `repetition_cluster`）、制作人员行折叠（`classifyStaffCredits`）、防串词版本感知评分（`scoreLyricCandidate`）；
  - 新增 `packages/library/src/lyric-layout.ts`：`budoux` + `Intl.Segmenter` 无损 CJK 语义分词 + **双指针逐字-语义词组跨边界局部合并对齐算法** + `@chenglou/pretext` 平衡防孤字折行；
  - `packages/library/src/database.ts` 新增 `track_lyric_prefs` 与 `track_themes` 两张 WAL 表（级联清理、单曲偏移持久化）。
- **T1.4 AI「一曲一境」双态主题引擎 + WCAG AA 消毒**：
  - 新增 `packages/ai-dj/src/theme-sanitizer.ts`（暗/亮双态严格 WCAG AA ≥ 4.5:1 对比度自动修复）与 `packages/ai-dj/src/theme-generator.ts`（复用 OpenAI-compatible / Ollama 客户端，断网或无 Key 时无感回退封面取色/规则色盘并缓存至 SQLite `track_themes`）。
- **编译与类型检查**：
  - `pnpm typecheck`（覆盖全部工作区项目）：**通过（0 错误）**
  - `pnpm build`（5 个核心包 + `core-service` + `desktop` + `renderer` Vite 6）：**通过（0 错误）**

---

## 2. Vitest 单元与集成测试（8 个套件 · 32 项测试全部通过）

| 测试文件 | 覆盖里程碑与门禁 | 结果 |
|---|---|---|
| `tests/unit/m0-protocol-security.test.ts` | `meloharbor-local://` capability token 校验、路径穿越/UNC/白名单拦截、Range 206/416/404 | **4/4 PASS** |
| `tests/unit/m0-v0-migrator.test.ts` | 旧版 `session.xml` 无损只读迁移与自定义壁纸温和回退 | **2/2 PASS** |
| `tests/unit/m1-library-and-relocate.test.ts` | SQLite WAL、曲库/队列解耦、拼音检索、内容指纹重定位、LRC/YRC/KRC/QRC 与对唱说话人标签归属、Wallpaper Engine 安全过滤 | **3/3 PASS** |
| `tests/unit/m2-meloscene-and-epochs.test.ts` | `.meloscene` 零隐私路径导出与复现、港湾听歌日志统计 | **2/2 PASS** |
| `tests/unit/m3-providers-and-vault.test.ts` | 四平台优先级 `netease -> kugou -> qq -> qishui`、DPAPI 密文库、汽水车机协议、跨平台无损优先与登出零残留 | **5/5 PASS** |
| `tests/unit/m4-acoustic-and-ai-dj.test.ts` | EBU R128 响度分析、Vocalness、AI 副驾离线规则与 Playability Gate、`queueEpoch` 撤销锁 | **3/3 PASS** |
| `tests/unit/m5-local-weather.test.ts` | 国内直连腾讯气象主引擎 + Open-Meteo 兜底、WMO 天气码映射与缓存 | **5/5 PASS** |
| `tests/unit/m6-sprint1-v15.test.ts` | **Sprint 1 专项验收**：19 套舞台 Manifest 与调参归一化、AMLL TTML（含 `x-bg`/`Chorus`/双声部）、WebVTT、制作人员折叠、三级副歌检测、防串词版本感知评分、CJK 语义分词 + 双指针跨边界逐字对齐 + 防孤字换行、SQLite `track_lyric_prefs`/`track_themes` 持久化、WCAG AA ≥ 4.5:1 强制消毒与无 Key/离线封面回退 | **8/8 PASS** |

---

## 3. Playwright 真实 Electron E2E 端到端与视觉验证（6/6 全部通过 · 0 `pageerror`）

全部测试在隔离临时 `--user-data-dir` 下运行，零触碰用户真实配置与旧版归档：

1. **PASS 1**：3 秒全黑不透明启动页与版权归属展示、默认黑金 3D 粒子宇宙、主页实时时钟与真实本地天气联动（同步写入 `localWeather` 供 E1 气象共鸣使用）、主页矩阵点击不自动播歌、「我的」面板验证。
2. **PASS 2**：M1 曲库/队列彻底解耦、拼音检索 `sjhs`、3D 唱片架/平面网格切换、四平台顺序与 `Ctrl+K` 平台徽标。
3. **PASS 3**：3D 空间歌词分离交互与轨道旋转缩放、**19 套舞台预设菜单验证**（13 套既有模式 + 6 套 v1.5 原创模式 `rain_pane`、`tide_editorial`、`echo_scroll`、`duet_dialogue`、`orbit_ring`、`minimal_still` 全部实测切换并截图视觉复核，零重复 DOM 歌词）、**E3 视觉调参实验台**实测（切换模式、副歌高潮模拟、滑杆调参、快照 A、实时生成并缓存 WCAG AA `14.96:1` 双态词境主题）、关/开粒子开关、歌曲目录滚动与下一首添加/取消、队列长按拖拽调序、半露 1/3-2/3 转动黑胶、20 句海报卡与 8 次快速切歌零竞态。
4. **PASS 4**：Silk / Harbor / Darkroom / Startide 多场景切换零歌词重复、双缓冲静音视频（`muted === true, volume === 0`）、自定义照片叠加粒子保护与景深模糊。
5. **PASS 5**：`Ctrl+K` AI 听歌副驾 2.0 Playability Gate 筛选、本曲后播放与一键撤销。
6. **PASS 6**：完整重启 Electron 进程后配置与舞台状态持久恢复，全程 **0 例 `pageerror`**。

---

## 4. 打包后实机二进制冒烟与三轨发版校验（SHA-256）

- **打包后实机冒烟测试**：直接启动 `release\win-unpacked\MeloHarbor.exe`（隔离 `--user-data-dir`），进程稳定存活（`SMOKE_ALIVE=True`）并正确初始化 SQLite WAL 数据库文件（`meloharbor.db` / `meloharbor.db-wal` / `meloharbor.db-shm`）。
- **三轨发版产物与 SHA-256**（完整清单见 `release/SHA256SUMS.txt`）：
  - `release/MeloHarbor-1.0.0-Portable.exe`（85.51 MB，单文件免安装直接运行版 EXE）  
    `SHA-256`: `8F044673E50684849C654F441D0AA347A9400C12B80DD341576B194E1579B6FD`
  - `release/MeloHarbor-Setup-1.0.0.exe`（92.56 MB，NSIS 自定义安装/卸载包）  
    `SHA-256`: `8E690A23F9083E8C2222105A357B98F7D01F662E80796A0DBDEA4453E39CF76E`
  - `release/MeloHarbor-1.0.0-Windows-Portable.zip`（118.11 MB，绿色解压便携包）  
    `SHA-256`: `F634A5415DF60D99CE8D4319AAB9CCC05C209BD7841B80FEFC6B611E0223D1C3`

---

## 5. 净室原创（Clean-Room）、依赖许可与旧版归档保护审计

- **100% 净室原创**：全部 Sprint 1 新引擎、GLSL 着色器、Canvas2D 排版、双指针对齐算法与 AI 主题消毒器均为独立编写，未复制根目录 AGPL-3.0 `folia-major-*.zip` 或 GPL-3.0 `Mineradio-*.zip` 的任何源码、着色器或资产。
- **新增依赖许可洁净**：`budoux@0.10.5` (**Apache-2.0**)、`@chenglou/pretext@1.0.0` (**MIT**)，与现有全部 MIT/Apache-2.0/BSD/ISC 依赖完全兼容。
- **旧版归档零触碰**：`d:\AI-My Player\MeloHarbor-Windows.zip`（`SHA-256: 803BD44E22DF084E94005BE9EC9A1719825EDE5A6915F0F539B541C44A6EAB5C`）及 `d:\AI-My Player\MeloHarbor\` 修改时间保持原样未动。
- **版权归属保留**：完整保留 `版权归属：青岛萬视工坊传媒工作室` 与 `作者：MoYan`。
