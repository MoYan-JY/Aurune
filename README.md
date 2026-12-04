<div align="center">

<img src="docs/assets/readme/brand-banner.svg" alt="音栈 MeloHarbor — 双层正交混搭舞台 · 沉浸式无损桌面音乐播放器" width="100%" />

<br />
<br />

[![Latest Release](https://img.shields.io/github/v/release/MoYan-JY/MeloHarbor?include_prereleases&label=Latest%20Release&color=e6c37a&style=flat-square)](https://github.com/MoYan-JY/MeloHarbor/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0f172a?style=flat-square&logo=windows11&logoColor=e6c37a)](https://github.com/MoYan-JY/MeloHarbor/releases/latest)
[![Electron](https://img.shields.io/badge/Electron-36-1c2434?style=flat-square&logo=electron&logoColor=9feaf9)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-1e293b?style=flat-square&logo=typescript&logoColor=3178c6)](https://www.typescriptlang.org/)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0--only-2563eb?style=flat-square)](./LICENSE)
[![Downloads](https://img.shields.io/github/downloads/MoYan-JY/MeloHarbor/total?label=Downloads&color=10b981&style=flat-square)](https://github.com/MoYan-JY/MeloHarbor/releases)

<br />

**音栈 MeloHarbor** 是一款面向桌面端的**沉浸式无损音乐播放器与音乐视觉创作空间**，<br />
由 **青岛萬视工坊传媒工作室（作者：MoYan）** 独立净室研发，以 **GPL-3.0** 协议开源发布。

[✨ 视觉画廊](#-视觉画廊实机界面一览) ·
[🚀 核心能力](#-核心能力矩阵) ·
[📦 下载安装](#-下载与安装windows-x64) ·
[⌨️ 快捷键](#-常用快捷键速查) ·
[🏗️ 工程架构](#-技术栈与工程架构) ·
[🛠️ 本地开发](#-本地开发与打包) ·
[⚖️ 开源合规](#-开源许可协议与合规声明)

</div>

---

<div align="center">
  <img src="docs/assets/readme/01-home-gallery.png" alt="音栈 MeloHarbor 星港画廊主页" width="96%" />
  <br />
  <sub><b>「星港画廊」主页</b> — 中央 3D 星海黑洞 · 音栈来信仪式主视觉 · 流体自适应排版 · 极简悬浮播控栏</sub>
</div>

---

## ✨ 视觉画廊（实机界面一览）

> 以下全部截图均来自 **音栈 MeloHarbor 真实运行画面**，无任何后期合成。

### 1. 双层正交混搭舞台（8 套背景材质 × 11 套歌词编舞 = 88 种组合）

将**背景材质层**与**歌词编舞层**完全解耦，一键自由混搭，并在 5 秒无操作后自动隐藏全部 UI 控件进入纯画面沉浸态。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/04-mix-sundial-immersive.png" alt="活字日晷 × 漫迹 沉浸态" width="100%" />
      <br />
      <sub><b>独创「活字日晷 × 漫迹」</b> · 亮面通透磨砂胶囊与即将切入提示</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/05-mix-acoustic-lathe.png" alt="声纹年轮 × 星野" width="100%" />
      <br />
      <sub><b>独创「声纹年轮 × 星野」</b> · 实时雕刻专属声纹唱片并支持导出海报</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/06-mix-hud-starfield.png" alt="高燃 HUD × 星野" width="100%" />
      <br />
      <sub><b>「高燃 HUD × 星野」</b> · 实时 BPM / 能量遥测与霓虹切镜编舞</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/07-mix-train-window.png" alt="浮影 × 雨夜车窗擦雾" width="100%" />
      <br />
      <sub><b>独创「浮影 × 雨夜车窗」</b> · 零点列车雨滴轨迹与擦雾透光交互</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/08-mix-monet-shadow.png" alt="凝影 × 莫奈" width="100%" />
      <br />
      <sub><b>「凝影 × 莫奈」</b> · 柔和光影笔触与大字压纹电影质感</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/12-live-workbench.png" alt="视觉调参实验台 Live Stage Workbench" width="100%" />
      <br />
      <sub><b>视觉调参实验台 · Live Workbench</b> · 精细调参与 <code>.meloscene</code> 导出</sub>
    </td>
  </tr>
</table>

### 2. 经典 3D 粒子与黑胶氛围舞台（19 套全兼容）

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/02-stage-blackhole.png" alt="3D 粒子黑洞吸积盘舞台" width="100%" />
      <br />
      <sub><b>3D 粒子 · 黑洞吸积盘</b> · 支持鼠标拖拽分离交互、滚轮缩放与涟漪星尘</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/03-stage-vinyl.png" alt="丝绸大黑胶氛围舞台" width="100%" />
      <br />
      <sub><b>经典黑胶 · 丝绸光影</b> · 封面动态取色、自定义壁纸与双语歌词同步</sub>
    </td>
  </tr>
</table>

### 3. 沉浸听音引擎 · 音乐大脑 · AI 听歌副驾

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/09-immersive-audio.png" alt="4 大纯 WebAudio 沉浸听音引擎" width="100%" />
      <br />
      <sub><b>4 大纯 WebAudio 沉浸听音引擎</b> · HRTF 3D 雷达排座 + 5 套声学沉浸舱</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/10-library-3d-shelf.png" alt="音乐大脑 3D 立体唱片架" width="100%" />
      <br />
      <sub><b>音乐大脑统一曲库</b> · 3D 立体唱片架、拼音首字母瞬搜与 NAS 直连</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <img src="docs/assets/readme/11-ai-copilot.png" alt="AI 听歌副驾 3.0" width="76%" />
      <br />
      <sub><b>AI 听歌副驾 3.0</b> · 自然语言点歌、声学和谐排单、15 秒不打断预听与跨模态一键调景</sub>
    </td>
  </tr>
</table>

---

## 🚀 核心能力矩阵

| 模块 | 核心特性 |
| --- | --- |
| 🎨 **8 × 11 双层混搭舞台** | 8 套背景材质（漫迹、墨境、液态瓷光、建筑折纸、星野、莫奈、雨夜车窗擦雾、经典底）× 11 套歌词编舞（含四轨生态、声纹年轮、物理沙盒、活字日晷等 5 大音栈视觉独创）= **88 种组合**，并 100% 兼容 19 套经典 3D 粒子与黑胶舞台。 |
| 🌐 **双语歌词与统一排版** | 内置中/英/日/韩混合分句歌词翻译引擎与 SQLite 本地缓存，原词与译文在 3D 舞台、8×11 双层舞台与桌面悬浮窗中一体化呈现，支持单句复读（`R`）、时间轴微调与 A-B 循环。 |
| 🎧 **4 大纯 WebAudio 沉浸听音** | ① 3D 双耳空间声场（HRTF 雷达自由拖拽 4 轨排座）；② 5 套物理声学沉浸舱（暖机磁带、深海潜航、雨夜车厢、隔壁深夜、深夜轻语）；③ 副歌呼吸 M/S 动态声场；④ 黑胶落针 / 磁带入仓起播仪式 + 4-7-8 助眠海浪 + Camelot 同调微声。Hi-Fi 独占模式自动旁路。 |
| 🖥️ **Windows 桌面深度融合** | Win10 / Win11 24H2 动态歌词桌面壁纸（基于 `koffi` 零编译 FFI）、屏幕下方任务栏透明挂件（支持悬浮展开拖动进度条）、桌面悬浮歌词、迷你胶囊窗、单实例托盘与全局媒体快捷键。 |
| 🛡️ **MeloUpdater 安全在线更新** | 内置 **Ed25519 非对称验签** + **全文件流式 SHA-256 校验** + **HTTP 206 断点续传**；优先文件级差异补丁更新（仅下载变动文件，异常自动回滚），不满足差异条件时无缝兜底全量静默升级与自动重启。 |
| 🎬 **创作工坊与统一音乐大脑** | 视觉调参实验台（`.meloscene` 导出）、确定性逐帧动态歌词 PV（16:9 / 9:16 / 1:1 及透明 Alpha MOV/WebM 导出）、静态歌词海报卡、Bento 原位唱词海报墙、私密歌曲笔记、港湾时光年鉴、OBS 浏览器源、局域网扫码遥控与 Navidrome / OpenSubsonic 私有 NAS 直连。 |

<details>
<summary><b>📋 展开查看完整 8 × 11 双层混搭清单与 19 套经典舞台</b></summary>

- **8 套独立背景材质层**：漫迹（半调纸韵）、墨境（东方宣纸水墨）、液态瓷光、建筑折纸、星野、莫奈、雨夜车窗擦雾（独创）、经典底。
- **11 套独立歌词编舞层**：时计（星盘齿轮）、镜台、阶梯宋体、高燃 HUD、凝影、浮影、导演切幕、四轨生态（独创）、声纹年轮（独创）、物理沙盒（独创）、活字日晷（独创）。
- **19 套经典舞台模式**：黑洞吸积盘、量子星云、环绕星轨、三体引力、流沙消散、赛博立方、唱片浮雕、黑胶右展、丝绸光影、雨窗手笺、潮汐排版、回声卷轴、双声对白等全套经典预设。

</details>

---

## 📦 下载与安装（Windows x64）

前往 **[GitHub Releases 最新正式发布页](https://github.com/MoYan-JY/MeloHarbor/releases/latest)** 下载对应版本：

| 分发形态 | 文件名示例 | 适用场景与更新体验 |
| --- | --- | --- |
| **标准安装版（推荐）** | `MeloHarbor-Setup-Beta-vX.Y.Z.exe` | 一键安装并自动创建快捷方式；后续支持**应用内文件级差异更新**与一键静默升级，覆盖升级 100% 保留本地曲库、歌单与设置。 |
| **绿色解压版** | `MeloHarbor-Beta-vX.Y.Z-Windows-Portable.zip` | 解压即用、不写系统安装项；目录可写时同样支持应用内一键差异更新。 |
| **单文件便携版** | `MeloHarbor-Beta-vX.Y.Z-Portable.exe` | 单一可执行文件，适合 U 盘随身携带；支持应用内全量包自动升级。 |

> **完整性校验**：每个 Release 均附带 `SHA256SUMS.txt`；客户端在线更新另配有 `update-manifest.json` + `update-manifest.sig`（Ed25519 离线签名校验）。
>
> **可选外部工具（零捆绑）**：本软件遵循开源合规红线，**不随安装包捆绑 `FFmpeg` 或 `mpv`**。日常播放、3D 舞台与在线更新均开箱即用；若您本机已安装 `FFmpeg`（用于高阶 PV/Alpha 视频导出与保速变调）或 `mpv`（用于 WASAPI 独占直通），软件会自动探测并按需调用。

---

## ⌨️ 常用快捷键速查

| 快捷键 | 功能说明 |
| --- | --- |
| `Space` | 全局播放 / 暂停（非文本输入状态） |
| `Ctrl + K` | 呼出全局命令搜索栏（支持歌名 / 歌手 / 拼音首字母） |
| `F` | 双层混搭舞台中折叠 / 展开右侧影院控制坞 |
| `R` | 单句复读当前歌词 |
| `N` | 舞台页面快速打开当前歌曲私密笔记 |
| `F11` | 切换全屏沉浸模式 |
| `Ctrl + Shift + P` | 开关实时性能监控 HUD |
| `Esc` | 逐级关闭当前弹窗 / 抽屉 / 退出全屏 / 返回主页 |

---

## 🏗️ 技术栈与工程架构

音栈采用 **pnpm Workspace Monorepo** 分层架构，渲染层、核心音频/数据服务层与桌面宿主页严格解耦，便于未来向 macOS / 移动端独立演进：

```mermaid
flowchart LR
    UI["apps/renderer<br/>React 19 + Vite + Three.js + WebAudio"]
    Shell["apps/desktop<br/>Electron 36 + koffi FFI + MeloUpdater"]
    Core["services/core-service<br/>SQLite WAL + 本地网关 + 音频分析"]
    Pkgs["packages/*<br/>shared · library · providers · ai-dj · audio-analysis · sync-protocol"]

    UI <-->|IPC / HTTP| Shell
    UI <-->|Local API & WS| Core
    Shell -->|托管子进程| Core
    Core --> Pkgs
    UI --> Pkgs
```

| 层级 | 路径 | 职责说明 |
| --- | --- | --- |
| **桌面宿主** | `apps/desktop` | Electron 36 主进程、托盘与任务栏挂件、`koffi` 动态壁纸、MeloUpdater 安全验签更新引擎 |
| **视觉与交互** | `apps/renderer` | React + Zustand + Three.js 3D 粒子舞台 + 8×11 Canvas 混搭舞台 + WebAudio 4 大沉浸引擎 |
| **本地核心服务** | `services/core-service` | SQLite 曲库持久化、双语歌词缓存、OBS/扫码局域网网关、外部 FFmpeg/mpv 按需桥接 |
| **共享核心包** | `packages/*` | `shared`、`library`、`providers`、`ai-dj`、`audio-analysis`、`sync-protocol` |

---

## 🛠️ 本地开发与打包

### 环境要求
- **Node.js** `>= 20.x`（推荐 Node 22 LTS）
- **pnpm** `>= 9.x`
- **Windows 10 / 11 x64**（用于桌面打包与任务栏/壁纸原生特性验证）

### 常用命令

```bash
# 1. 安装依赖
pnpm install

# 2. 编译全部工作区包、核心服务、桌面主进程与渲染层
pnpm build

# 3. 启动本地开发模式
pnpm dev

# 4. 类型检查、单元测试与端到端实机测试
pnpm typecheck
pnpm test
pnpm test:e2e

# 5. 生成第三方开源许可清单并打包 Windows 制品（Setup / Portable / Zip / AppPatch）
pnpm license:generate
pnpm pack:win
```

---

## 🗺️ 跨端演进路线（Roadmap）

各端按平台独立维护发布清单与更新通道，互不阻塞热修与迭代：

- [x] **Windows (`win32-x64`)**：已完成双层混搭舞台、3D 粒子舞台、4 大 WebAudio 听音引擎、任务栏挂件、动态壁纸与 Ed25519 安全更新体系（持续迭代中）
- [ ] **macOS (`darwin-arm64` / `darwin-x64`)**：Apple Silicon & Intel 适配、原生菜单栏与公证分发规划中
- [ ] **Android (`android-arm64`)**：移动端沉浸播放、局域网互连与离线曲库同步规划中
- [ ] **iOS (`ios`)**：App Store / TestFlight 独立演进规划中

---

## ⚖️ 开源许可协议与合规声明

本项目依据 **[GNU General Public License v3.0 (GPL-3.0-only)](./LICENSE)** 开源发布。

- **版权归属**：Copyright © 2026 **青岛萬视工坊传媒工作室 · 作者：MoYan**（详阅 [NOTICE](./NOTICE)）。
- **Copyleft 传染条款**：您可以依据 GPL-3.0 协议自由使用、学习、修改与再分发本项目；任何基于本项目的修改或衍生分发，均须保留原作者版权声明，标注修改说明，并以相同的 **GPL-3.0** 协议公开对应源代码。
- **对应源代码获取（GPL-3.0 第 6 条）**：完整源代码与构建脚本托管于官方开源仓库 **[https://github.com/MoYan-JY/MeloHarbor](https://github.com/MoYan-JY/MeloHarbor)**，并与 GitHub Releases 发版安装包（`Setup.exe` / `Portable.exe` / `Portable.zip`）保持版本对应；依据 GPL-3.0 第 6(b) 条，用户亦可自发版之日起至少三年内向分发方或作者索取完整对应源代码。
- **第三方开源组件完整原文**：本项目全部 23 项依赖（运行时 17 项 + 工具链 6 项，均采用与 GPL-3.0 兼容的 MIT / Apache-2.0 / ISC 协议）的完整版权与许可原文汇总于 **[THIRD-PARTY-LICENSES.txt](./THIRD-PARTY-LICENSES.txt)**，并随安装包与便携版一并分发至安装根目录（同时包含 `LICENSE`、`NOTICE`、`DISCLAIMER.md`、`LICENSE.electron.txt`、`LICENSES.chromium.html`）。
- **可选外部工具零捆绑**：FFmpeg（LGPL/GPL）与 mpv（LGPL/GPL）未随软件打包或分发，仅在用户本机已自行安装时按需通过外部子进程调用。
- **内置演示素材**：`assets/` 目录中的图标、封面与离线演示音视频均为本项目原创或程序合成生成，随本项目以 GPL-3.0 开源发布。
- **无担保与第三方平台免责声明（GPL-3.0 第 15–16 条）**：本软件按“原样”（AS IS）提供，不附带任何明示或默示担保；第三方流媒体平台商标与内容版权归其各自权利人所有，本项目与任何商业音乐平台无官方隶属关系。详情请参阅 **[DISCLAIMER.md](./DISCLAIMER.md)**。

---

<div align="center">
  <sub>如果 <b>音栈 MeloHarbor</b> 曾陪你度过某一个安静的深夜，欢迎点亮右上角的一颗 ⭐ <b>Star</b>！</sub>
</div>
