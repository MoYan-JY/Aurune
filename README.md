<div align="center">

<img src="docs/assets/readme/brand-banner.svg" alt="Aurune — 让每一句歌词，都有自己的舞台" width="100%" />

<br />
<br />

[![Release](https://img.shields.io/github/v/release/MoYan-JY/Aurune?include_prereleases&label=Release&color=e6c37a&style=flat-square)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/MoYan-JY/Aurune/ci.yml?branch=main&label=CI&style=flat-square)](https://github.com/MoYan-JY/Aurune/actions/workflows/ci.yml)
[![License: GPL-3.0-only](https://img.shields.io/badge/License-GPL--3.0--only-2563eb?style=flat-square)](./LICENSE)

**Aurune 是一款开源音乐播放器，把歌词做成会随歌声变化的动态舞台。**

支持 Windows、Android 和网页。可以听本地音乐，也可以连接自己的 NAS 或音乐平台账号。

[下载安装](#下载安装) · [在线体验](https://moyan-jy.github.io/Aurune/) · [舞台](#歌词舞台) · [功能](#主要功能) · [Mod](#mod-扩展) · [参与开发](#从源码运行)

</div>

<img src="docs/assets/readme/app-stage.webp" alt="Aurune 播放界面，歌词停在开花的枝头上" width="100%" />

## 下载安装

当前版本：Windows / 网页 `Beta v3.4.7`，Android `Beta v2.4.7`。

| 平台 | 点击下载 | 大小 |
| --- | --- | ---: |
| **Windows** | [安装版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.7-beta.0/Aurune-Setup-Beta-v3.4.7.exe)（推荐） | 126.30 MB |
|  | [解压版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.7-beta.0/Aurune-Beta-v3.4.7-Windows-Portable.zip) | 157.04 MB |
|  | [单文件便携版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.7-beta.0/Aurune-Beta-v3.4.7-Portable.exe) | 114.74 MB |
|  | [精简版 Lite](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.7-beta.0/Aurune-Lite-Beta-v3.4.7.exe) | 3.11 MB |
| **Android** | [直装版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.7-beta.0/Aurune-Android-Beta-v2.4.7-direct-arm64-v8a.apk)（推荐） | 12.43 MB |
|  | [商店版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.7-beta.0/Aurune-Android-Beta-v2.4.7-store-arm64-v8a.apk) | 12.43 MB |
| **网页** | [打开就能用](https://moyan-jy.github.io/Aurune/) | — |

- **[GitHub Releases：全部文件与更新说明](https://github.com/MoYan-JY/Aurune/releases/latest)**
- **[蓝奏云](https://moyan-jy.lanzoul.com/b01jtlz4qh)**（国内线路，提取密码 `Aurune`）

系统要求：Windows 10 / 11 64 位；Android 8.0 及以上的 64 位（arm64）设备。

Lite 借用电脑上已有的 Edge 或 Chrome 运行，体积小，但没有桌面歌词、动态壁纸等 Windows 原生功能。Release 里的 `AppPatch` 和 `web-patch` 是应用内更新用的文件，不需要手动下载。

macOS 的构建流程已经写好，但目前没有发布安装包；iOS 版尚未开发。

## 歌词舞台

每个字按演唱时间出场。它可以落在枝头、写在起雾的车窗上，也可以变成贴纸、漫画格或地铁站名。

<table>
  <tr>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-sticker.webp" alt="贴纸乐园舞台" width="100%" /><br /><sub>贴纸乐园</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-window.webp" alt="霜窗笔迹舞台" width="100%" /><br /><sub>霜窗笔迹</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-journal.webp" alt="慢页诗刊舞台" width="100%" /><br /><sub>慢页诗刊</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/readme/stage-bokeh.webp" alt="焦外夜语舞台" width="100%" /><br /><sub>焦外夜语</sub></td>
    <td align="center"><img src="docs/assets/readme/stage-metro.webp" alt="一字一站舞台" width="100%" /><br /><sub>一字一站</sub></td>
    <td align="center"><img src="docs/assets/readme/stage-comic.webp" alt="热血漫格舞台" width="100%" /><br /><sub>热血漫格</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/readme/stage-watercolor.webp" alt="水彩留白舞台" width="100%" /><br /><sub>水彩留白</sub></td>
    <td align="center"><img src="docs/assets/readme/stage-retro.webp" alt="复古彩轨舞台" width="100%" /><br /><sub>复古彩轨</sub></td>
    <td align="center"><img src="docs/assets/readme/stage-pool.webp" alt="池影漾字舞台" width="100%" /><br /><sub>池影漾字</sub></td>
  </tr>
</table>

- **79 个完整场景**，分为动态排版、氛围场景、3D 空间和极简美学四类。
- **30 种歌词排版 × 8 种背景**，可以自由混搭。
- **场景库**直接看图挑选，支持拼音搜索、收藏、最近使用和随机切换。
- **自动搭配**按歌曲的节奏和情绪换场景，并避开最近用过的场景。
- 内置 33 款歌词字体选项，也可以导入自己的字体。

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/assets/readme/app-scenes.webp" alt="场景库：左边预览，右边看图挑选" width="100%" /><br /><sub>场景库</sub></td>
    <td align="center" width="50%"><img src="docs/assets/readme/app-nebula.webp" alt="星云漩涡 3D 舞台" width="100%" /><br /><sub>3D 舞台 · 星云漩涡</sub></td>
  </tr>
</table>

## 主要功能

### 曲库

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/assets/readme/app-home.webp" alt="Aurune 主页" width="100%" /><br /><sub>主页</sub></td>
    <td align="center" width="50%"><img src="docs/assets/readme/app-shelf.webp" alt="唱片架" width="100%" /><br /><sub>唱片架</sub></td>
  </tr>
</table>

- 导入 FLAC、WAV、ALAC、APE、AIFF、MP3、M4A、AAC、OGG、Opus、WMA 等本地音频。实际能否播放还取决于系统的解码能力。
- 连接 Navidrome / OpenSubsonic 音乐服务器。
- 登录自己的网易云音乐、QQ 音乐、酷狗音乐或汽水音乐账号。可播放的内容和音质取决于平台与账号权益。
- 用歌名、歌手、专辑或拼音首字母搜索。
- 记录带时间点的歌曲笔记，生成歌词海报和听歌年鉴。

### 歌词

- 读取 TTML、KRC、QRC、YRC 逐字歌词和普通 LRC。
- 本地歌曲缺少逐字歌词时，可以联网匹配并保存到本机。
- 没有合适的逐字歌词时，桌面版可以分析音频，估算每个字的时间。
- 支持手动微调歌词快慢，蓝牙耳机的延迟也能校准。

### 声音

<img src="docs/assets/readme/app-acoustic.webp" alt="声学实验室" width="100%" />

- **8 套音效**：棱镜母带、穹顶声景、极光环游、丝绒人声、音乐厅堂、净耳参考、极夜护耳、澎湃外放。按 `B` 可以随时和原声对比。
- **6 类设备校正**：入耳式耳机、头戴式耳机、笔记本扬声器、手机外放、桌面音箱和车载音响，也可以导入 AutoEQ 参数。
- **分轨**：在本机把歌曲分成人声、鼓、贝斯和伴奏，可以消人声、单独听人声或调整各轨音量。
- 10 段均衡器、变调变速、空间混响，以及雨声、海浪等环境声。

### 桌面与手机

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/assets/readme/phone-home.webp" alt="手机竖屏主页" width="70%" /><br /><sub>手机主页</sub></td>
    <td align="center" width="50%"><img src="docs/assets/readme/phone-stage.webp" alt="手机竖屏舞台" width="70%" /><br /><sub>手机舞台</sub></td>
  </tr>
</table>

- **Windows**：桌面悬浮歌词、动态歌词壁纸、迷你窗口、OBS 直播画面和歌词视频导出。
- **Android**：通知栏与锁屏控制、悬浮歌词、桌面小组件，支持横屏和竖屏。
- **网页**：可以安装为 PWA，直接播放本地音乐。受浏览器限制，在线平台账号需要配合自己搭建的[网关服务](./docs/web-deploy-guide.md)使用。

### AI 听歌副驾

用一句话说明想听什么，它会从你的曲库里挑歌。默认使用本机规则，不需要联网；也可以换成自己的 Ollama 或兼容 OpenAI 的服务。

## 常用快捷键

| 按键 | 作用 |
| --- | --- |
| `Space` | 播放 / 暂停 |
| `Ctrl + ←` / `Ctrl + →` | 上一首 / 下一首 |
| `←` / `→` | 后退 / 前进 5 秒 |
| `Ctrl + K` 或 `/` | 搜歌、切换场景、打开功能 |
| `[` / `]` | 上一个 / 下一个场景 |
| `S` | 随机换一个场景 |
| `R` | 重听这一句 |
| `B` | 对比音效与原声 |
| `N` | 写歌曲笔记 |
| `F11` | 全屏 |
| `Ctrl + Alt + W` | 开关动态歌词壁纸（Windows） |
| `?` | 查看全部快捷键 |

`[`、`]`、`S` 和 `N` 在舞台页面使用。

## 更新与隐私

- **更新**：Windows 版和 Android 直装版支持应用内更新，条件合适时只下载较小的更新包（本版 Windows 8.40 MB、Android 7.18 MB）。更新信息要通过 Ed25519 签名验证，下载的文件要通过 SHA-256 校验。
- **下载线路**：依次尝试自建镜像、国内代理、Cloudflare 和 GitHub。
- **数据**：曲库、笔记和听歌记录保存在本机，项目中没有接入统计或广告 SDK。
- **联网**：搜索在线内容、匹配歌词和封面、查询天气、检查更新等功能会访问对应的服务。天气定位默认关闭。
- **云同步**：可选，服务器由你自己指定。请设置加密口令；不设置时，服务器能够读取同步的内容。

## Mod 扩展

Mod 可以增加主题、界面组件、音效预设、歌词来源、自动化和音乐来源，共 6 类。含脚本的 Mod 在独立的 Worker 中运行，安装前会列出它申请的权限；出现问题时，可以用安全模式停用 Mod。Android 商店版只支持不含脚本的 Mod。

```bash
cd Aurune-Mod-SDK
node bin/aurune-mod.mjs init my-first-mod --category ui_extension --dir ./my-first-mod
node bin/aurune-mod.mjs validate ./my-first-mod
node bin/aurune-mod.mjs pack ./my-first-mod -o ./my-first-mod.aurunemod
```

[开发手册](./Aurune-Mod-SDK/README.md) · [界面组件说明](./Aurune-Mod-SDK/DOCS-UI-SCHEMA.md) · [5 个示例](./Aurune-Mod-SDK/examples/) · [类型定义](./Aurune-Mod-SDK/packages/mod-sdk/index.d.ts)

## 从源码运行

需要 Node.js 22 和 pnpm 10。

```bash
git clone https://github.com/MoYan-JY/Aurune.git
cd Aurune
pnpm install

# 网页版
pnpm build:packages
pnpm dev:web

# Windows 桌面版（在 Windows 上运行）
pnpm build
pnpm dev
```

提交修改前请运行：

```bash
pnpm typecheck
pnpm test
```

只有修改声学内核时才需要 Rust；编译 Android 需要 JDK 21 和 Android SDK。

```bash
cargo test --manifest-path crates/aurune-dsp/Cargo.toml
pnpm build:dsp-wasm
```

更多说明：[Android 构建](./docs/android-build-guide.md) · [macOS 构建](./docs/macos-build-guide.md) · [网页部署](./docs/web-deploy-guide.md)

<details>
<summary><b>代码结构</b></summary>

| 目录 | 内容 |
| --- | --- |
| `apps/renderer` | 各平台共用的界面、舞台和音频处理（React 19、Three.js） |
| `apps/desktop` | Windows / macOS 桌面程序（Electron 45） |
| `apps/android` | Android 程序（Capacitor 7、Kotlin） |
| `apps/core-service` | 桌面版的本地服务与数据库 |
| `apps/web-server` | 可选的网页版网关服务 |
| `apps/lite-shell` | Aurune Lite（C#） |
| `packages/*` | 共用类型、曲库、音乐来源、歌词同步、Mod 运行环境等 |
| `crates/aurune-dsp` | 声学内核（Rust，编译为 WebAssembly） |
| `Aurune-Mod-SDK` | Mod 开发工具与示例 |
| `tools` | 声学模型的训练工具与下载镜像 |
| `tests` | 单元测试与端到端测试 |

</details>

<details>
<summary><b>声学引擎的训练与测试数据</b></summary>

- **音效（AAE-4）**：用 400 段 48 kHz 立体声音乐片段训练 360 轮。8 套音效的真峰值均为 −1.27 dBTP，响度偏差不超过 0.001。[完整报告](./tools/aurune-acoustic-trainer/trained-v4/training_report.md)
- **设备校正（DDC）**：使用 AutoEq 的 4,162 条入耳式与 2,524 条头戴式耳机曲线，采用 512 抽头最小相位 FIR 加 10 段均衡。各类设备的频响误差降低 0.04 到 1.25 dB，其中头戴式耳机的改善很小。[完整报告](./tools/aurune-acoustic-trainer/trained-v4/ddc_v3_validation_report.md)
- **分轨**：应用内置的是轻量模型 StemNet-v3。仓库里的 StemNet-v4 训练工程仍属实验，没有放进安装包；它在 MUSDB18-HQ 上的人声为 +7.54 dB、鼓组为 +8.40 dB，但贝斯（−5.10 dB）和其他乐器（−4.70 dB）还不理想。[完整报告](./tools/aurune-acoustic-trainer/trained-v4/validation_sdr_v4_report.md)

</details>

遇到问题或有想法，欢迎[提交 Issue](https://github.com/MoYan-JY/Aurune/issues)。

## 许可与鸣谢

Aurune 使用 [GPL-3.0-only](./LICENSE) 许可证，你可以自由使用、修改和分发；分发修改版时，需要以相同许可证公开对应源代码。`Aurune-Mod-SDK` 使用 [MIT](./Aurune-Mod-SDK/LICENSE) 许可证。第三方组件见 [THIRD-PARTY-LICENSES.txt](./THIRD-PARTY-LICENSES.txt)，另见 [NOTICE](./NOTICE) 和[免责声明](./DISCLAIMER.md)。

FFmpeg 和 mpv 不随安装包提供，只有你的电脑上已经安装时，相关功能才会调用它们。各音乐平台的名称和商标归其权利人所有，Aurune 与这些平台没有隶属关系。

- 感谢 [@clean1215](https://github.com/clean1215) 贡献 3D 动态歌词排版「逐字追镜」。
- 感谢 Gemini（Google）、GPT / Codex（OpenAI）与 Claude（Anthropic）在开发过程中提供的协作。

<div align="center">
<br />
<sub>Copyright © 2026 青岛萬视工坊传媒工作室 · 作者：MoYan · GPL-3.0-only</sub>
</div>
