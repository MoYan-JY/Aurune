# 音栈 MeloHarbor v1.0 旗舰版 · 自动化测试、合规与发版报告

> **验证日期**：2026-12-02  
> **工程路径**：`d:\AI-My Player\MeloHarbor-Next\`  
> **测试环境**：Windows 11 24H2 (10.0.26100.0) · Intel Core i9-14900HX · 31.8 GB RAM · NVIDIA GeForce RTX 4070 Laptop GPU · Node.js v22.23.5 · pnpm 10.34.9 · Electron 36.9.5 (Node v22.19.0 + built-in `node:sqlite`)

---

## 1. 全量编译与静态类型检查

- `pnpm build`（全部 5 个核心包 + `core-service` UtilityProcess Bundle + `desktop` Main/Preload Bundle + `renderer` Vite 6 生产构建）：**通过（0 错误）**
- `pnpm typecheck`（`tsc --noEmit` 覆盖全部 8 个 Monorepo 工作区项目）：**通过（0 错误）**

---

## 2. Vitest 单元与集成测试（7 个套件 · 23 项测试全部通过）

| 测试文件 | 覆盖里程碑与门禁 | 结果 |
|---|---|---|
| `tests/unit/m0-protocol-security.test.ts` | `meloharbor-local://` 会话 `capability token` 校验（缺/错均 403）、路径穿越/UNC/空字节/非白名单拦截（403）、`Range` 206 分段精确字节读取与 416 边界、404 缺失 | **4/4 PASS** |
| `tests/unit/m0-v0-migrator.test.ts` | 旧版 `session.xml` 全字段无损迁移、原 XML 字节与 mtime 严格只读未改动、自定义壁纸移动后温和回退内置港湾、旧路径重映射 | **2/2 PASS** |
| `tests/unit/m1-library-and-relocate.test.ts` | SQLite WAL 模式验证、三首歌曲库/队列彻底解耦与跨歌单独立可播、拼音首字母 `sjhs` 瞬时检索、重扫零重复、移动 3 首文件后内容指纹 100% 重定位并保留收藏/多歌单、LRC 双语/罗马音 + 独立说话人标签（`Garyu：`/`Val:`）过滤防误吞与同时间戳双中文不降级译文 + YRC/KRC/QRC 逐字解析、Wallpaper Engine 安全过滤（跳过 `web`/`scene` 钩子） | **3/3 PASS** |
| `tests/unit/m2-meloscene-and-epochs.test.ts` | `.meloscene` 导出严格剔除本机绝对路径与零账号隐私字段、导入完整复现氛围参数、本地港湾听歌日志统计 | **2/2 PASS** |
| `tests/unit/m3-providers-and-vault.test.ts` | 严格优先级 `netease -> kugou -> qq -> qishui`、四平台同名歌曲自动合并与徽标排序、DPAPI 凭据库密文落盘零明文、网易云 `trackIds` 批拉全量歌曲、酷狗 `r_register_dev` / `v7/get_all_list` / `v1/get_union_vip` / `v5/url` 与歌词解码、汽水音乐（`qishui`）升级为 MIT 协议 `qishui-music-api@0.2.2` 官方抖音扫码车机协议（支持旧版网页 Cookie 识别并提示重新扫码、歌单完整分页同步、搜歌、未加密音频流与同步歌词）、远程 `http://` 封面自动下载本地缓存、VIP 整曲 vs 30s 试听检测、本地无损优先匹配、登出三重零残留清零 | **4/4 PASS** |
| `tests/unit/m4-acoustic-and-ai-dj.test.ts` | 纯 TS EBU R128 响度分析（+12 dB 实测 ~12 LU 差值）、纯器乐 vs 居中人声 `Vocalness` 区分、内置《灯塔来信.wav》分析、离线中文意图解析（单曲接歌、6 首半小时渐变纯音乐旅程、以及明确点歌如「给我放一首春娇与志明」提取 `searchQuery`）、已授权平台 VIP 曲目准入与在线聚合搜歌接入（同时强制 `Playability Gate` 零幻觉、拒绝 `trial_only` 与磁盘缺失曲）、`queueEpoch` 并发冲突作废与一键撤销锁 | **3/3 PASS** |
| `tests/unit/m5-local-weather.test.ts` | WMO 天气码日夜中文与图标映射、中文城市名 `市` 后缀智能扩展、地级市人口/行政级别加权排序、国内直连腾讯气象 `wis.qq.com`（免代理 <400ms）主引擎 + Open-Meteo 海外兜底、10 分钟缓存与强制刷新机制 | **5/5 PASS** |

---

## 3. Playwright 真实 Electron E2E 冒烟与视觉验证（6/6 全部通过）

全部测试在隔离临时 `--user-data-dir` 下运行，零触碰用户真实配置与旧版 `session.xml`：

1. **PASS 1**：冷启动 3 秒不透明全黑启动页与深空星穹启动壳就绪，全屏 WebGL2 交互式 3D 空间粒子宇宙启动，主页右上角液态玻璃时钟天气卡片实时渲染精确到秒的本地时间/日期/时段与真实本地实时天气，点击主页 3D 粒子矩阵不自动播歌，右上角「我的」中心完整展示版权归属。
2. **PASS 2**：M1 曲库/队列彻底解耦（清空队列后曲库 3 首歌仍在）、拼音首字母搜索 `sjhs` 命中《山涧回声》、专辑墙与港湾立体唱片架渲染、M3 四平台卡片顺序 `网易云音乐 → 酷狗音乐 → QQ 音乐 → 汽水音乐`（2×2 平衡栅格）、`Ctrl+K` 搜歌直达条目显示完整音源平台 LOGO 徽标与快捷下一首按钮。
3. **PASS 3**：WebGL 原生 3D 空间歌词（统一长短行字号 `1920×288` 宽幅画布 + 说话人标签防断句误拆 + 三层辉光 + 上下句切滑动效）与粒子**分离交互**验证、**13 种精雕 3D 粒子与文字 PV 舞台形态**（含「三体三日」、动态韵律+6种不重复编舞的「词粒消散」、洁净室原创「时计星盘」精密表盘封面+水平指针歌词、「浮光辞境」文字 PV 艺术排版与叠影巨幕）、**一键「封面智能取色」**（自动提取封面主色调 `#6cabd0` 联动全局 UI 与 3D 光色，关闭秒回黑金）、**一键「关粒子/开粒子」开关**、**3D/2D 黑胶视图精准重构**（精准露出一半圆盘、外圈 1/3 黑胶密纹、内圈 2/3 满幅封面并随播放旋转、封面浮雕自动左移零遮挡）、**3D 舞台右侧可展开/收起歌曲目录 & 播放队列长按上下拖拽调序**、悬停流光边框提示、「下一首播放」添加与取消切换、**歌词海报卡 20 句选句上限**验证、连续快速切歌 8 次零竞态报错。
4. **PASS 4**：场景切换防歌词重复回归验证（`isWebGL3DLyricsActive` 严格互斥，零重复）、非 3D 场景下的右侧半露 1/3-2/3 转动黑胶 2 栏版式、双缓冲 `<video>` 双重强制静音（`muted === true, volume === 0` 严格 0 漏音）与图片/视频上层叠加 3D 粒子、调景面板景深呼吸模糊（`data-dof="true"`）、暗室自动停算视频解码。
5. **PASS 5**：`Ctrl + K` 全局玻璃命令条呼出 → 输入「等这首播完，接一首人声少一点的」→ AI 听歌副驾 2.0 经 `Playability Gate` 展示真实本地无损候选与透明中文理由 → 应用「本曲后播放」→ 「一键撤销本次 AI 安排」。
6. **PASS 6**：重启 Electron 实例（复用隔离目录）后，3D 粒子形态（`quantum_sphere`）与用户配置 100% 持久恢复，全程 **0 例 `pageerror`**。

---

## 4. 打包后实机二进制冒烟与双轨发版校验（SHA-256）

- **打包后实机冒烟测试**：直接启动 `release\win-unpacked\MeloHarbor.exe`，在隔离目录中验证进程稳定运行与 SQLite WAL 数据库初始化，全部 13 种 3D/文字 PV 模式、半露 1/3-2/3 转动黑胶、封面智能取色及 `qishui-music-api@0.2.2` 汽水车机扫码协议均运行稳定，**0 异常报错**。
- **三轨发版产物与 SHA-256**（完整清单见 `release/SHA256SUMS.txt`）：
  - `release/MeloHarbor-1.0.0-Portable.exe`（85.13 MB，单文件免安装直接运行版 EXE）  
    `SHA-256`: `7F18624CFCE000FD058314274FE917F2E0FA6ECF447ECF11ACA5BFBC54DF3FB6`
  - `release/MeloHarbor-Setup-1.0.0.exe`（92.12 MB，NSIS 自定义安装/卸载包）  
    `SHA-256`: `1EF8E9A0890B3C295D562CFFF214715990338381F10D3FA63EB4E7B559C2562C`
  - `release/MeloHarbor-1.0.0-Windows-Portable.zip`（117.59 MB，绿色解压便携包）  
    `SHA-256`: `4DAAFE3250645F97870AA15CAD4B52CD01737A859A722F345396E721C67E1379`

---

## 5. 净室原创（Clean-Room）、依赖许可与旧版归档保护审计

- **净室原创**：全部代码与图标/3D 预设/Shader/文字 PV 引擎均为 100% 独立编写，严格隔离未复制任何根目录 Mineradio 或 AGPL-3.0 `folia-major` 源码、着色器或资产。
- **核心依赖许可洁净**：`electron` (MIT)、`react`/`react-dom` (MIT)、`vite` (MIT)、`typescript` (Apache-2.0)、`three` (MIT)、`zustand` (MIT)、`@tanstack/react-virtual` (MIT)、`lucide-react` (ISC)、`music-metadata` (MIT)、`chokidar` (MIT)、`fast-xml-parser` (MIT)、`pinyin-pro` (MIT)、`qishui-music-api@0.2.2` (MIT，零传递运行依赖)、Node 内置 `node:sqlite` (MIT/Public Domain)。
- **旧版归档完好**：`d:\AI-My Player\MeloHarbor-Windows.zip`（`SHA-256: 803BD44E22DF084E94005BE9EC9A1719825EDE5A6915F0F539B541C44A6EAB5C`）及 `d:\AI-My Player\MeloHarbor\` 修改时间均保持 `2026/12/2 0:45`，原样未动。
- **待人工实机确认项**：M3 四家平台（网易云、酷狗、QQ 音乐、汽水音乐）的真实账号扫码登录与实听需由用户本人操作（详细步骤见 `docs/real-machine-verification-guide.md`）。
