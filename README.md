# 音栈 MeloHarbor (`Beta v2.1.0`)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)

**音栈 MeloHarbor** 是一款面向 Windows 桌面的沉浸式无损音乐播放器，由 **青岛萬视工坊传媒工作室（作者：MoYan）** 独立净室研发。

## 核心亮点

- **双层正交混搭舞台（8 × 11 = 88 组合）**：8 套独立背景材质（漫迹、墨境、液态瓷光、建筑折纸、星野、莫奈、雨夜车窗擦雾、经典底）与 11 套独立歌词编舞（含四轨生态、声纹年轮、物理沙盒、活字日晷等 5 大音栈视觉独创）自由混搭，并 100% 兼容既有 19 套经典 3D 粒子与文字舞台。
- **4 大纯 WebAudio 沉浸听音引擎**：3D 双耳空间声场（HRTF 雷达排座 + 声随景动）、5 套物理声学沉浸舱（含暖机磁带、深海潜航浮出水面、深夜等响度护耳）、副歌呼吸 M/S 动态声场、程序化起播仪式（黑胶落针/磁带入仓）+ 4-7-8 助眠海浪 + Camelot 同调微声，Hi-Fi 独占模式自动旁路。
- **Windows 桌面深度融合**：Win10/Win11 24H2 动态歌词壁纸（`koffi` 零编译 FFI）、屏幕下方任务栏小部件（默认开，设置可关）、桌面悬浮歌词、迷你胶囊窗与全局媒体快捷键。
- **创作工坊与统一曲库**：视觉调参实验台（支持双层混搭 8×11 与经典 19 预设）、确定性逐帧动态歌词 PV 与透明 Alpha MOV/WebM 导出（含音画同步自动审核）、Bento 序号原位唱词海报墙、私密歌曲笔记、港湾时光年鉴、OBS 浏览器源与局域网手机扫码遥控、Navidrome / OpenSubsonic 私有 NAS 直连。

## 开发与打包

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm pack:win
```

## 开源许可协议（License）

本项目依据 **[GNU General Public License v3.0 (GPL-3.0)](./LICENSE)** 开源发布。

- Copyright © 2026 **青岛萬视工坊传媒工作室 · 作者：MoYan**
- 您可以依据 GPL-3.0 协议自由使用、学习、修改与再分发本项目；任何基于本项目的修改或衍生分发，均须保留原作者版权声明，并以相同的 **GPL-3.0** 协议公开源代码。
- 本项目全部 23 项第三方开源依赖（MIT / Apache-2.0 / ISC，完整清单见软件「设置 → 开源组件与许可协议声明」及 `packages/shared/src/open-source-notices.ts`）均与 GPL-3.0 完全兼容。
- 可选外部工具（FFmpeg / mpv）未随软件打包，仅在用户本机存在时按需通过外部进程调用。
