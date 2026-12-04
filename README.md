# 音栈 MeloHarbor (`Beta v2.2.0`)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)

**音栈 MeloHarbor** 是一款面向 Windows 桌面的沉浸式无损音乐播放器，由 **青岛萬视工坊传媒工作室（作者：MoYan）** 独立净室研发。

## 核心亮点

- **双层正交混搭舞台（8 × 11 = 88 组合）**：8 套独立背景材质（漫迹、墨境、液态瓷光、建筑折纸、星野、莫奈、雨夜车窗擦雾、经典底）与 11 套独立歌词编舞（含四轨生态、声纹年轮、物理沙盒、活字日晷等 5 大音栈视觉独创）自由混搭，并 100% 兼容既有 19 套经典 3D 粒子与文字舞台。
- **双语歌词翻译与统一排版**：内置中/英/日/韩混合分句歌词翻译引擎与 SQLite 本地缓存，原词与译文在 3D 舞台与 8×11 双层舞台中一体化呈现。
- **4 大纯 WebAudio 沉浸听音引擎**：3D 双耳空间声场（HRTF 雷达排座 + 声随景动）、5 套物理声学沉浸舱（含暖机磁带、深海潜航浮出水面、深夜等响度护耳）、副歌呼吸 M/S 动态声场、程序化起播仪式（黑胶落针/磁带入仓）+ 4-7-8 助眠海浪 + Camelot 同调微声，Hi-Fi 独占模式自动旁路。
- **Windows 桌面深度融合**：Win10/Win11 24H2 动态歌词壁纸（`koffi` 零编译 FFI）、屏幕下方任务栏小部件（默认开，设置可关）、桌面悬浮歌词、迷你胶囊窗、单实例托盘防多开与全局媒体快捷键。
- **自研在线更新与个性名片**：内置 Ed25519 验签 + SHA-256 校验 + HTTP 206 断点续传的统一在线检查更新与一键更新引擎（MeloUpdater），支持「我的」自定义昵称、签名与 1:1 圆形裁剪本地托管头像。
- **创作工坊与统一曲库**：视觉调参实验台、确定性逐帧动态歌词 PV 与透明 Alpha MOV/WebM 导出、Bento 序号原位唱词海报墙、私密歌曲笔记、港湾时光年鉴、OBS 浏览器源与局域网手机扫码遥控、Navidrome / OpenSubsonic 私有 NAS 直连。

## 开发与打包

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm license:generate
pnpm pack:win
```

## 开源许可协议与合规声明（License & Compliance）

本项目依据 **[GNU General Public License v3.0 (GPL-3.0)](./LICENSE)** 开源发布。

- **版权归属**：Copyright © 2026 **青岛萬视工坊传媒工作室 · 作者：MoYan**（详阅 [NOTICE](./NOTICE)）。
- **Copyleft 传染条款**：您可以依据 GPL-3.0 协议自由使用、学习、修改与再分发本项目；任何基于本项目的修改或衍生分发，均须保留原作者版权声明，标注修改说明，并以相同的 **GPL-3.0** 协议公开对应源代码。
- **对应源代码获取（GPL-3.0 第 6 条）**：完整源代码与构建脚本托管于官方开源仓库 **[https://github.com/MoYan-JY/MeloHarbor](https://github.com/MoYan-JY/MeloHarbor)**，并与 GitHub Releases 发版安装包（`Setup.exe` / `Portable.exe` / `Portable.zip`）保持版本对应；依据 GPL-3.0 第 6(b) 条，用户亦可自发版之日起至少三年内向分发方或作者索取完整对应源代码。
- **第三方开源组件完整原文**：本项目全部 23 项依赖（运行时 17 项 + 工具链 6 项，均采用与 GPL-3.0 兼容的 MIT / Apache-2.0 / ISC 协议）的完整版权与许可原文汇总于 **[THIRD-PARTY-LICENSES.txt](./THIRD-PARTY-LICENSES.txt)**，并随安装包与便携版一并分发至安装根目录（同时包含 `LICENSE`、`NOTICE`、`DISCLAIMER.md`、`LICENSE.electron.txt`、`LICENSES.chromium.html`）。
- **可选外部工具零捆绑**：FFmpeg（LGPL/GPL）与 mpv（LGPL/GPL）未随软件打包或分发，仅在用户本机已自行安装时按需通过外部子进程调用。
- **内置演示素材**：`assets/` 目录中的图标、封面与离线演示音视频均为本项目原创或程序合成生成，随本项目以 GPL-3.0 开源发布。
- **无担保与第三方平台免责声明（GPL-3.0 第 15–16 条）**：本软件按“原样”（AS IS）提供，不附带任何明示或默示担保；第三方流媒体平台商标与内容版权归其各自权利人所有，本项目与任何商业音乐平台无官方隶属关系。详情请参阅 **[DISCLAIMER.md](./DISCLAIMER.md)**。
