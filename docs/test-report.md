# 音栈 MeloHarbor v1.0 旗舰版 · 自动化测试、合规与发版报告

> **验证日期**：2026-12-02  
> **工程路径**：`d:\AI-My Player\MeloHarbor-Next\`  
> **测试环境**：Windows 11 24H2 (10.0.26100.0) · Intel Core i9-14900HX · 31.8 GB RAM · NVIDIA GeForce RTX 4070 Laptop GPU · Node.js v22.23.5 · pnpm 10.34.9 · Electron 36.9.5 (Node v22.19.0 + built-in `node:sqlite`)

---

## 1. 全量编译与静态类型检查

- `pnpm build`（全部 5 个核心包 + `core-service` UtilityProcess Bundle + `desktop` Main/Preload Bundle + `renderer` Vite 6 生产构建）：**通过（0 错误）**
- `pnpm typecheck`（`tsc --noEmit` 覆盖全部 8 个 Monorepo 工作区项目）：**通过（0 错误）**

---

## 2. Vitest 单元与集成测试（6 个套件 · 16 项测试全部通过）

| 测试文件 | 覆盖里程碑与门禁 | 结果 |
|---|---|---|
| `tests/unit/m0-protocol-security.test.ts` | `meloharbor-local://` 会话 `capability token` 校验（缺/错均 403）、路径穿越/UNC/空字节/非白名单拦截（403）、`Range` 206 分段精确字节读取与 416 边界、404 缺失 | **4/4 PASS** |
| `tests/unit/m0-v0-migrator.test.ts` | 旧版 `session.xml` 全字段无损迁移、原 XML 字节与 mtime 严格只读未改动、自定义壁纸移动后温和回退内置港湾、旧路径重映射 | **2/2 PASS** |
| `tests/unit/m1-library-and-relocate.test.ts` | SQLite WAL 模式验证、三首歌曲库/队列彻底解耦与跨歌单独立可播、拼音首字母 `sjhs` 瞬时检索、重扫零重复、移动 3 首文件后内容指纹 100% 重定位并保留收藏/多歌单、LRC 双语/罗马音 + YRC/KRC/QRC 逐字解析、Wallpaper Engine 安全过滤（跳过 `web`/`scene` 钩子） | **3/3 PASS** |
| `tests/unit/m2-meloscene-and-epochs.test.ts` | `.meloscene` 导出严格剔除本机绝对路径与零账号隐私字段、导入完整复现氛围参数、本地港湾听歌日志统计 | **2/2 PASS** |
| `tests/unit/m3-providers-and-vault.test.ts` | 严格优先级 `netease -> kugou -> qq`、DPAPI 凭据库密文落盘零明文、网易云私密歌单同步、VIP 整曲 vs 30s 试听检测、本地无损优先匹配、Token 过期容错、登出 `accountEpoch++` 与 DB/Vault/Partition 三重零残留清零 | **2/2 PASS** |
| `tests/unit/m4-acoustic-and-ai-dj.test.ts` | 纯 TS EBU R128 响度分析（+12 dB 实测 ~12 LU 差值）、纯器乐 vs 居中人声 `Vocalness` 区分、内置《灯塔来信.wav》分析、离线中文意图解析（单曲接歌 & 6 首半小时渐变纯音乐旅程）、强制 `Playability Gate`（零幻觉、拒绝 `trial_only` 与磁盘缺失曲）、`queueEpoch` 并发冲突作废与一键撤销锁 | **3/3 PASS** |

---

## 3. Playwright 真实 Electron E2E 冒烟与视觉验证（6/6 全部通过）

全部测试在隔离临时 `--user-data-dir` 下运行，零触碰用户真实配置与旧版 `session.xml`：

1. **PASS 1**：冷启动与山形灯塔启动壳（窗体 1.09s 就绪），自动导入原创内置曲目并渲染港湾主页 Hero《灯塔来信》。
2. **PASS 2**：M1 曲库/队列彻底解耦（清空队列后曲库 3 首歌仍在）、拼音首字母搜索 `sjhs` 命中《山涧回声》、专辑墙与港湾立体唱片架渲染、M3 多平台严格顺序 `1. 网易云音乐 → 2. 酷狗音乐 → 3. QQ 音乐`。
3. **PASS 3**：双 Deck 音频实时播放、同步 LRC 歌词显示、连续快速切歌 8 次防 `playbackEpoch` 竞态零报错。
4. **PASS 4**：持久化共享舞台跨「主页 → 曲库 → 舞台」DOM 与视频实例零重建、双缓冲 `<video>` 双重强制静音（`muted === true, volume === 0` 严格 0 漏音）、打开调景面板触发景深呼吸模糊（`data-dof="true"`）、GPU `backdrop-filter` 实时液态玻璃生效、四场景（海湾 / 星潮 3D / 流光 / 暗室）顺滑切换、暗室自动停算视频解码（所有 `<video>` `paused === true`）。
5. **PASS 5**：`Ctrl + K` 全局玻璃命令条呼出 → 输入「等这首播完，接一首人声少一点的」→ AI 听歌副驾 2.0 经 `Playability Gate` 展示真实本地无损候选与透明中文理由 → 应用「本曲后播放」→ 「一键撤销本次 AI 安排」。
6. **PASS 6**：重启 Electron 实例（复用隔离目录）后，视觉场景与用户配置 100% 持久恢复，全程 **0 例 `pageerror`**。

---

## 4. 打包后实机二进制冒烟与双轨发版校验（SHA-256）

- **打包后实机冒烟测试**：直接启动 `release\win-unpacked\MeloHarbor.exe`（ASAR + `resources/core-service/index.mjs` + `resources/renderer/` + `resources/assets/`），在隔离目录中成功拉起 `UtilityProcess`、打开 SQLite WAL、进入舞台并渲染同步歌词《港湾还亮着一盏灯》，**0 异常报错**。
- **双轨发版产物与 SHA-256**（完整清单见 `release/SHA256SUMS.txt`）：
  - `release/MeloHarbor-Setup-1.0.0.exe`（92.00 MB，NSIS 自定义安装/卸载包）  
    `SHA-256`: `A73EDD2C08858F339958F1A4C183BCD3FF1AA2AB85058D50C651445CBB4D49FC`
  - `release/MeloHarbor-1.0.0-Windows-Portable.zip`（117.46 MB，绿色便携免安装包）  
    `SHA-256`: `82C3BF9A15E354D950B00166F51CC581C2FCA92F4E133039712DEBA5C0DA6B88`

---

## 5. 净室原创（Clean-Room）、依赖许可与旧版归档保护审计

- **净室原创**：全部代码与图标/3D 预设/Shader 均为 100% 独立编写，未复制任何根目录 Mineradio 源码、品牌、点云资产或脚本。
- **核心依赖许可洁净**：`electron` (MIT)、`react`/`react-dom` (MIT)、`vite` (MIT)、`typescript` (Apache-2.0)、`three` (MIT)、`zustand` (MIT)、`@tanstack/react-virtual` (MIT)、`lucide-react` (ISC)、`music-metadata` (MIT)、`chokidar` (MIT)、`fast-xml-parser` (MIT)、`pinyin-pro` (MIT)、Node 内置 `node:sqlite` (MIT/Public Domain)。
- **旧版归档完好**：`d:\AI-My Player\MeloHarbor-Windows.zip`（`SHA-256: 803BD44E22DF084E94005BE9EC9A1719825EDE5A6915F0F539B541C44A6EAB5C`）及 `d:\AI-My Player\MeloHarbor\` 修改时间均保持 `2026/12/2 0:45`，原样未动。
- **待人工实机确认项**：M3 三家平台（1. 网易云 → 2. 酷狗 → 3. QQ）的真实会员账号手机 App 扫码登录与 VIP 整曲实听需由用户本人操作（详细步骤见 `docs/real-machine-verification-guide.md`）。
