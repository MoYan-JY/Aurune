<div align="center">

<img src="docs/assets/readme/brand-banner.svg" alt="Aurune — 让每一句歌词，都有自己的舞台" width="100%" />

<br />
<br />

**开源的沉浸式音乐播放器，支持 Windows、Android 和网页。**<br />
听歌、看歌词、调音色、跟着练唱，都在同一个软件里。

[![Release](https://img.shields.io/github/v/release/MoYan-JY/Aurune?include_prereleases&label=Release&color=e6c37a&style=flat-square)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/MoYan-JY/Aurune/ci.yml?branch=main&label=CI&style=flat-square)](https://github.com/MoYan-JY/Aurune/actions/workflows/ci.yml)
[![License: GPL-3.0-only](https://img.shields.io/badge/License-GPL--3.0--only-2563eb?style=flat-square)](./LICENSE)

[**下载**](#下载) · [**在线体验**](https://moyan-jy.github.io/Aurune/) · [功能](#歌词舞台) · [平台差异](#各平台有什么不同) · [Mod](#mod-扩展) · [参与开发](#参与开发)

</div>

<img src="docs/assets/readme/app-home.webp" alt="Aurune 主页，正在播放《光年之外》" width="100%" />

Aurune 把本地音乐、私人音乐服务器和你的音乐平台账号放进同一个曲库，再给每首歌配上会动的歌词舞台。声音方面，它有自己的音效引擎，也能分离人声、升降调、模拟不同的听音环境。

不注册 Aurune 账号就能用，曲库和听歌记录保存在你自己的设备上。

## 下载

当前版本：Windows 与网页 `Beta v3.4.8`，Android `Beta v2.4.8`。

| 平台 | 推荐下载 | 其他选择 |
| --- | --- | --- |
| **Windows** 10 / 11，64 位 | [安装版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Setup-Beta-v3.4.8.exe) | [解压版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Beta-v3.4.8-Windows-Portable.zip) · [单文件便携版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Beta-v3.4.8-Portable.exe) · [精简版 Lite](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Lite-Beta-v3.4.8.exe) |
| **Android** 8.0 及以上，arm64 | [直装版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Android-Beta-v2.4.8-direct-arm64-v8a.apk) | [商店版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Android-Beta-v2.4.8-store-arm64-v8a.apk) |
| **网页** | [打开就能用](https://moyan-jy.github.io/Aurune/) | 可安装为 PWA |

国内下载可以走[蓝奏云](https://moyan-jy.lanzoul.com/b01jtlz4qh)，提取密码 `Aurune`。全部文件和更新说明在 [GitHub Releases](https://github.com/MoYan-JY/Aurune/releases/latest)。

<details>
<summary>这几个版本怎么选？</summary>

- **安装版**：适合大多数人，支持应用内更新。
- **解压版**：解压后直接运行，不需要安装。
- **单文件便携版**：只有一个 exe，方便随身携带。
- **精简版 Lite**：只有约 3 MB，借用电脑上已有的 Edge 或 Chrome 运行，没有桌面歌词、动态壁纸等 Windows 原生功能。
- **Android 商店版**：只支持不含脚本的 Mod，更新时跳转到应用商店。

Release 里名称带 `AppPatch` 和 `web-patch` 的文件供应用内更新使用，不需要手动下载。macOS 的构建流程已经写好，但还没有发布安装包；iOS 版尚未开发。

</details>

## 歌词舞台

在 Aurune 里，歌词不只是滚动的文字。每个字跟着演唱出现，画面随节奏变化，颜色取自专辑封面。

<table>
  <tr>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-sticker.webp" alt="贴纸乐园场景" width="100%" /><br /><sub>贴纸乐园 ·《光年之外》</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-window.webp" alt="霜窗笔迹场景" width="100%" /><br /><sub>霜窗笔迹 ·《再见》</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-comic.webp" alt="热血漫格场景" width="100%" /><br /><sub>热血漫格 ·《倒数》</sub></td>
  </tr>
  <tr>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-nebula.webp" alt="星云漩涡场景" width="100%" /><br /><sub>星云漩涡 ·《光年之外》</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-watercolor.webp" alt="水彩留白场景" width="100%" /><br /><sub>水彩留白 ·《唯一》</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-katana.webp" alt="居合斩字场景" width="100%" /><br /><sub>居合斩字 ·《倒数》</sub></td>
  </tr>
  <tr>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-metro.webp" alt="一字一站场景" width="100%" /><br /><sub>一字一站 ·《光年之外》</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-cover.webp" alt="封面浮雕场景" width="100%" /><br /><sub>封面浮雕 ·《多远都要在一起》</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-retro.webp" alt="复古彩轨场景" width="100%" /><br /><sub>复古彩轨 ·《Where Did U Go》</sub></td>
  </tr>
</table>

共有 **79 个完整场景**，分为动态排版、氛围场景、3D 空间和极简美学四类。还可以用 **30 种歌词排版搭配 8 种背景**，或者换上自己的图片和视频。不想挑的时候，让 Aurune 根据歌曲的速度、节奏和情绪自动搭配。

<img src="docs/assets/readme/app-scenes.webp" alt="场景库：左边实时预览，右边挑选场景" width="100%" />

场景库可以边看预览边挑选，支持拼音搜索、收藏和随机切换。调好的画面参数能导出成场景包，分享给别人。

**歌词本身也很讲究。** 支持 TTML、KRC、QRC、YRC 逐字歌词和普通 LRC；本地歌曲没有逐字歌词时，可以联网匹配并保存到本机。还能显示双语译文与日韩歌词的罗马音，微调单曲快慢，校准蓝牙耳机的延迟。

## 曲库与播放

<img src="docs/assets/readme/app-shelf.webp" alt="唱片架：以立体专辑封面浏览曲库" width="100%" />

**音乐从哪里来**

- **本地音乐**：支持 FLAC、WAV、ALAC、APE、AIFF、MP3、M4A、AAC、OGG、Opus、WMA，能否播放还取决于系统的解码能力。
- **私人音乐服务器**：连接 Navidrome 或 OpenSubsonic，同步歌单与专辑。
- **音乐平台**：登录自己的网易云音乐、QQ 音乐、酷狗音乐或汽水音乐账号，同步歌单并一起搜索。能播放哪些歌、音质多高，取决于平台和你的账号权益。

**怎么整理。** 可以按歌曲、歌手、文件夹、歌单、唱片架或海报墙浏览，搜索支持拼音首字母。封面、逐字歌词和节拍信息可以批量补全。删除的歌曲和歌单能够恢复，原始音频文件不会被删掉。每天还会根据你的曲库生成推荐歌单。

**怎么播放。** 现场专辑无缝衔接，普通歌曲可以淡入淡出，或按节拍智能过渡。不同歌曲的响度可以自动统一。还有倍速、睡眠定时和输出设备选择；电脑上装有 mpv 时，Windows 版支持 WASAPI 独占输出。

## 音色与练唱

<img src="docs/assets/readme/app-acoustic.webp" alt="声学实验室：8 套音效与实时仪表" width="100%" />

**声学实验室**有 8 套音效和 10 段均衡器，还针对入耳式耳机、头戴式耳机、笔记本扬声器、手机外放、桌面音箱和车载音响做了校正，也可以导入 AutoEQ 参数。拿不准有没有变好听，就按 `B` 对比原声，或者做一次 ABX 盲听。

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/assets/readme/panel-stem.webp" alt="四轨分轨与练唱面板" width="88%" /><br /><sub>分轨与练唱</sub></td>
    <td align="center" width="50%"><img src="docs/assets/readme/panel-sound.webp" alt="声景与空间混响面板" width="88%" /><br /><sub>声景与空间混响</sub></td>
  </tr>
</table>

**分轨与练唱**：在本机把歌曲分成人声、鼓、贝斯和伴奏，可以消掉人声跟唱，也可以只听人声。支持升降 6 个半音、变速不变调、单句重听和 A-B 复读。

**沉浸听音**：把声音放到 Livehouse 前排、360° 环绕或耳畔，也可以自己摆放每一轨的位置。唱片室、海湾礼堂等空间混响，细雨、海浪、壁炉等环境声，可以搭配番茄钟和睡前定时使用。

## AI 副驾与创作

<table>
  <tr>
    <td align="center" width="42%"><img src="docs/assets/readme/app-poster.webp" alt="《光年之外》歌词海报" width="100%" /><br /><sub>导出的歌词海报</sub></td>
    <td valign="top" width="58%">
      <br />
      <b>AI 听歌副驾</b><br />
      直接说想法，例如“等这首播完，接一首人声少一点的”。副驾从你的曲库里选歌，也能一起切换场景、环境声和混响。先由你确认再执行，执行后可以撤销。默认使用本机规则，不需要联网；也可以接入自己的 Ollama 或兼容 OpenAI 的服务。
      <br /><br />
      <b>歌词海报</b><br />
      选最多 20 句歌词，换上喜欢的背景，导出成图片。
      <br /><br />
      <b>歌词视频</b><br />
      导出横屏、竖屏或方形视频。电脑上装有 FFmpeg 时，Windows 版还能导出透明背景视频，用于剪辑。
      <br /><br />
      <b>歌曲笔记</b><br />
      记下某个时间点的想法，点一下就能跳回那一刻。
      <br /><br />
      <b>听歌年鉴</b><br />
      按月、季度或年度回顾聆听时长、时段和常听的歌，并导出长图。
    </td>
  </tr>
</table>

## 桌面与手机

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/assets/readme/phone-home.webp" alt="手机主页" width="72%" /><br /><sub>手机主页</sub></td>
    <td align="center" width="50%"><img src="docs/assets/readme/phone-stage.webp" alt="手机上的枝头生字场景" width="72%" /><br /><sub>枝头生字 ·《多远都要在一起》</sub></td>
  </tr>
</table>

**在 Windows 上**，歌词可以常驻桌面或任务栏，也可以变成动态壁纸，全屏游戏时自动停止绘制。OBS 能直接接入透明歌词画面，同一局域网里的手机扫码就能遥控。

**在 Android 上**，有通知栏与锁屏控制、悬浮歌词和桌面小组件，横屏竖屏都能用。

**外观随你调**：主题色、玻璃质感、背景和 33 款歌词字体选项，也可以导入自己的字体。画质有多个档位，没有独立显卡也能使用。

## 各平台有什么不同

| 功能 | Windows | Android | 网页 |
| --- | :---: | :---: | :---: |
| 本地音乐、逐字歌词、舞台 | ✓ | ✓ | ✓ |
| 音效、分轨、沉浸听音 | ✓ | ✓ | ✓ |
| Navidrome / OpenSubsonic | ✓ | ✓ | ✓ |
| Mod | ✓ | ✓ | ✓ |
| 音乐平台账号 | ✓ | ✓ | 需自建[网关](./docs/web-deploy-guide.md) |
| 悬浮歌词 | 桌面窗口 | 系统悬浮窗 | 浏览器画中画 |
| 任务栏歌词、动态壁纸、OBS、手机遥控 | ✓ | — | — |
| 独占输出、FFmpeg 视频导出 | ✓ | — | — |

网页版连接 Navidrome 时，服务器需要允许跨域访问；画中画歌词需要较新的 Edge 或 Chrome。

<details>
<summary><b>常用快捷键</b></summary>

| 按键 | 作用 |
| --- | --- |
| `Space` | 播放 / 暂停 |
| `Ctrl + ←` / `Ctrl + →` | 上一首 / 下一首 |
| `←` / `→` | 后退 / 前进 5 秒 |
| `Ctrl + K` 或 `/` | 搜歌、切换场景、打开功能 |
| `[` / `]` | 上一个 / 下一个场景（舞台页面） |
| `S` | 随机换一个场景（舞台页面） |
| `N` | 写歌曲笔记（舞台页面） |
| `R` | 重听这一句 |
| `B` | 对比音效与原声 |
| `F11` | 全屏 |
| `Ctrl + Alt + W` | 开关动态歌词壁纸（Windows） |
| `?` | 查看全部快捷键 |

</details>

## 隐私与更新

- **数据在本机**：曲库、笔记和听歌记录保存在你的设备上，项目中没有接入统计或广告 SDK。
- **什么时候联网**：搜索在线内容、匹配歌词和封面、查询天气、检查更新时，会访问对应的服务。天气定位默认关闭。
- **云同步可选**：服务器由你自己指定。请设置加密口令；不设置时，服务器能够读取同步的内容。
- **更新可验证**：Windows 版和 Android 直装版支持应用内更新，条件合适时只下载较小的更新包。更新信息要通过 Ed25519 签名验证，下载的文件要通过 SHA-256 校验。

## Mod 扩展

Mod 可以增加主题、界面组件、音效预设、歌词来源、自动化和音乐来源，共 6 类。含脚本的 Mod 在独立的 Worker 中运行，安装前会列出它申请的权限；出现问题时，可以用安全模式停用 Mod。

```bash
cd Aurune-Mod-SDK
node bin/aurune-mod.mjs init my-first-mod --category ui_extension --dir ./my-first-mod
node bin/aurune-mod.mjs validate ./my-first-mod
node bin/aurune-mod.mjs pack ./my-first-mod -o ./my-first-mod.aurunemod
```

[开发手册](./Aurune-Mod-SDK/README.md) · [界面组件说明](./Aurune-Mod-SDK/DOCS-UI-SCHEMA.md) · [5 个示例](./Aurune-Mod-SDK/examples/) · [类型定义](./Aurune-Mod-SDK/packages/mod-sdk/index.d.ts)

## 参与开发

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

提交修改前请运行 `pnpm typecheck` 和 `pnpm test`。遇到问题或有想法，欢迎[提交 Issue](https://github.com/MoYan-JY/Aurune/issues)。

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

编译 Android 需要 JDK 21 和 Android SDK。只有修改声学内核时才需要 Rust：

```bash
cargo test --manifest-path crates/aurune-dsp/Cargo.toml
pnpm build:dsp-wasm
```

</details>

<details>
<summary><b>声学引擎的训练与测试数据</b></summary>

- **音效（AAE-4）**：用 400 段 48 kHz 立体声音乐片段训练 360 轮。8 套音效的真峰值均为 −1.27 dBTP，响度偏差不超过 0.001。[完整报告](./tools/aurune-acoustic-trainer/trained-v4/training_report.md)
- **设备校正（DDC）**：使用 AutoEq 的 4,162 条入耳式与 2,524 条头戴式耳机曲线，采用 512 抽头最小相位 FIR 加 10 段均衡。各类设备的频响误差降低 0.04 到 1.25 dB，其中头戴式耳机的改善很小。[完整报告](./tools/aurune-acoustic-trainer/trained-v4/ddc_v3_validation_report.md)
- **分轨**：应用内置的是轻量模型 StemNet-v3。仓库里的 StemNet-v4 训练工程仍属实验，没有放进安装包；它在 MUSDB18-HQ 上的人声为 +7.54 dB、鼓组为 +8.40 dB，但贝斯（−5.10 dB）和其他乐器（−4.70 dB）还不理想。[完整报告](./tools/aurune-acoustic-trainer/trained-v4/validation_sdr_v4_report.md)

</details>

## 许可与鸣谢

Aurune 使用 [GPL-3.0-only](./LICENSE) 许可证，你可以自由使用、修改和分发；分发修改版时，需要以相同许可证公开对应源代码。`Aurune-Mod-SDK` 使用 [MIT](./Aurune-Mod-SDK/LICENSE) 许可证。第三方组件见 [THIRD-PARTY-LICENSES.txt](./THIRD-PARTY-LICENSES.txt)，另见 [NOTICE](./NOTICE) 和[免责声明](./DISCLAIMER.md)。

FFmpeg 和 mpv 不随安装包提供，只有你的电脑上已经安装时，相关功能才会调用它们。各音乐平台的名称和商标归其权利人所有，Aurune 与这些平台没有隶属关系。

配图中的歌曲、歌词与专辑封面（G.E.M. 邓紫棋）版权归各自权利人所有，仅用于展示软件界面，Aurune 不附带这些音乐内容。

感谢以下贡献者：

- [@clean1215](https://github.com/clean1215)：3D 动态歌词排版「逐字追镜」
- [@AAAlod](https://github.com/AAAlod)：Hi-Fi 播放与笔记、歌单同步的修复
- Gemini（Google）、GPT / Codex（OpenAI）与 Claude（Anthropic）：开发过程中的协作

<div align="center">
<br />
<sub>Copyright © 2026 MoYan · GPL-3.0-only</sub>
</div>
