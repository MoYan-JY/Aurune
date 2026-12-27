<div align="center">

<img src="docs/assets/readme/brand-banner.svg" alt="Aurune — 让每一句歌词，都有自己的舞台" width="100%" />

<br />
<br />

[![Release](https://img.shields.io/github/v/release/MoYan-JY/Aurune?include_prereleases&label=Release&color=e6c37a&style=flat-square)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/MoYan-JY/Aurune/ci.yml?branch=main&label=CI&style=flat-square)](https://github.com/MoYan-JY/Aurune/actions/workflows/ci.yml)
[![License: GPL-3.0-only](https://img.shields.io/badge/License-GPL--3.0--only-2563eb?style=flat-square)](./LICENSE)

**Aurune 是一款开源的沉浸式音乐播放器，支持 Windows、Android 和网页。**

它把曲库管理、逐字歌词、动态舞台、专业音效、分轨练唱和 AI 选歌放在同一个软件里。<br />
可以听本地音乐，也可以连接自己的 NAS 和音乐平台账号。

[功能总览](#功能总览) · [下载安装](#下载安装) · [在线体验](https://moyan-jy.github.io/Aurune/) · [功能介绍](#功能介绍) · [平台差异](#各平台支持情况) · [Mod](#mod-扩展) · [参与开发](#从源码运行)

</div>

<img src="docs/assets/readme/app-home.webp" alt="Aurune 主页：正在播放、最近播放和今日推荐" width="100%" />

## 功能总览

- **曲库**：本地音乐、Navidrome / OpenSubsonic 服务器，以及网易云、QQ、酷狗、汽水音乐账号，统一管理和搜索
- **播放**：无缝衔接、智能过渡、响度统一、倍速、睡眠定时、输出设备选择
- **歌词**：多种逐字歌词格式、自动匹配、双语与罗马音、延迟校准、悬浮歌词
- **舞台**：79 个完整场景，30 种歌词排版 × 8 种背景混搭，也可以用自己的图片和视频
- **声音**：8 套音效、10 段均衡器、6 类设备校正、AutoEQ 导入、ABX 盲听
- **练唱**：人声、鼓、贝斯、伴奏四轨分离，消人声、升降调、变速、A-B 复读
- **沉浸听音**：3D 空间声场、听音环境、空间混响、环境声与助眠
- **AI 副驾**：用一句话选歌、排队列、切换场景和环境声
- **创作记录**：歌词海报、歌词视频、歌曲笔记、听歌年鉴
- **桌面融合**：桌面歌词、任务栏歌词、动态壁纸、迷你窗口、OBS 画面、手机遥控
- **扩展**：开放 Mod，可增加主题、组件、音效、歌词来源等

## 下载安装

当前版本：Windows / 网页 `Beta v3.4.8`，Android `Beta v2.4.8`。

| 平台 | 点击下载 | 大小 |
| --- | --- | ---: |
| **Windows** | [安装版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Setup-Beta-v3.4.8.exe)（推荐） | 129.28 MB |
|  | [解压版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Beta-v3.4.8-Windows-Portable.zip) | 160.02 MB |
|  | [单文件便携版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Beta-v3.4.8-Portable.exe) | 117.72 MB |
|  | [精简版 Lite](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Lite-Beta-v3.4.8.exe) | 3.11 MB |
| **Android** | [直装版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Android-Beta-v2.4.8-direct-arm64-v8a.apk)（推荐） | 15.40 MB |
|  | [商店版](https://github.com/MoYan-JY/Aurune/releases/download/v3.4.8-beta.0/Aurune-Android-Beta-v2.4.8-store-arm64-v8a.apk) | 15.39 MB |
| **网页** | [打开就能用](https://moyan-jy.github.io/Aurune/) | — |

- **[GitHub Releases：全部文件与更新说明](https://github.com/MoYan-JY/Aurune/releases/latest)**
- **[蓝奏云](https://moyan-jy.lanzoul.com/b01jtlz4qh)**（国内线路，提取密码 `Aurune`）

系统要求：Windows 10 / 11 64 位；Android 8.0 及以上的 64 位（arm64）设备。

Lite 借用电脑上已有的 Edge 或 Chrome 运行，体积小，但没有桌面歌词、动态壁纸等 Windows 原生功能。Release 里的 `AppPatch` 和 `web-patch` 是应用内更新用的文件，不需要手动下载。

macOS 的构建流程已经写好，但目前没有发布安装包；iOS 版尚未开发。

## 功能介绍

### 曲库与音乐来源

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/assets/readme/app-library.webp" alt="全部歌曲" width="100%" /><br /><sub>全部歌曲</sub></td>
    <td align="center" width="50%"><img src="docs/assets/readme/app-shelf.webp" alt="唱片架" width="100%" /><br /><sub>唱片架</sub></td>
  </tr>
</table>

- **本地音乐**：导入歌曲或文件夹，支持 FLAC、WAV、ALAC、APE、AIFF、MP3、M4A、AAC、OGG、Opus、WMA。能否播放还取决于系统的解码能力。文件移动后，可以按文件指纹重新找回。
- **私人音乐服务器**：连接 Navidrome / OpenSubsonic，同步歌单与专辑。
- **音乐平台**：登录自己的网易云音乐、QQ 音乐、酷狗音乐或汽水音乐账号，同步歌单并跨平台搜索。可播放的内容和音质取决于平台与账号权益。
- **浏览方式**：歌曲列表、歌手、文件夹、歌单、唱片架和海报墙，支持拼音首字母搜索。
- **整理曲库**：编辑歌曲信息和封面，批量补全封面、逐字歌词和节拍信息；删除的歌曲和歌单可以恢复，不会删掉原始音频文件。
- **今日推荐**：根据曲库和已登录的平台生成每日歌单。

### 播放

- 现场专辑无缝衔接，普通歌曲可以平滑淡入淡出，或按节拍智能过渡。
- 可以自动统一不同歌曲的响度，不用反复调音量。
- 顺序、列表循环、单曲循环和随机播放；队列可以拖动排序，误删可以撤销。
- 可调播放倍速，也可以定时停止，并选择播完当前这首再停。
- 可指定声卡、耳机或 USB DAC。Windows 版在已安装 mpv 时，支持 WASAPI 独占输出。

### 歌词

- 读取 TTML、KRC、QRC、YRC 逐字歌词和普通 LRC。
- 本地歌曲缺少逐字歌词时，可以联网匹配并保存到本机；桌面版还可以分析音频，估算每个字的时间。
- 可以显示双语译文和日韩歌词的罗马音。
- 支持微调单曲歌词快慢，并校准蓝牙耳机或声卡带来的延迟。

### 视觉舞台

歌词按演唱时间逐字变化，画面也会跟随节奏和专辑封面的颜色。

<table>
  <tr>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-sticker.webp" alt="动态排版 · 贴纸乐园" width="100%" /><br /><sub>动态排版 · 贴纸乐园</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-katana.webp" alt="动态排版 · 居合斩字" width="100%" /><br /><sub>动态排版 · 居合斩字</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-metro.webp" alt="动态排版 · 一字一站" width="100%" /><br /><sub>动态排版 · 一字一站</sub></td>
  </tr>
  <tr>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-window.webp" alt="氛围场景 · 霜窗笔迹" width="100%" /><br /><sub>氛围场景 · 霜窗笔迹</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-goldscreen.webp" alt="氛围场景 · 浮世金屏" width="100%" /><br /><sub>氛围场景 · 浮世金屏</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-light.webp" alt="氛围场景 · 光刻诗痕" width="100%" /><br /><sub>氛围场景 · 光刻诗痕</sub></td>
  </tr>
  <tr>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-nebula.webp" alt="3D 空间 · 星云漩涡" width="100%" /><br /><sub>3D 空间 · 星云漩涡</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-aurora.webp" alt="3D 空间 · 极光丝带" width="100%" /><br /><sub>3D 空间 · 极光丝带</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-cover.webp" alt="3D 空间 · 封面浮雕" width="100%" /><br /><sub>3D 空间 · 封面浮雕</sub></td>
  </tr>
  <tr>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-journal.webp" alt="极简美学 · 慢页诗刊" width="100%" /><br /><sub>极简美学 · 慢页诗刊</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-origami.webp" alt="极简美学 · 折纸剧场" width="100%" /><br /><sub>极简美学 · 折纸剧场</sub></td>
    <td align="center" width="33.3%"><img src="docs/assets/readme/stage-collage.webp" alt="双层混搭 · 剪报拼贴" width="100%" /><br /><sub>双层混搭 · 剪报拼贴</sub></td>
  </tr>
</table>

- **79 个完整场景**：动态排版 37 个、氛围场景 17 个、3D 空间 20 个、极简美学 5 个。
- **双层混搭**：30 种歌词排版与 8 种背景自由组合。
- **自选背景**：使用自己的图片或静音视频，Windows 版还能读取 Wallpaper Engine 中的图片和视频壁纸。
- **安静模式**：流光背景和纯黑的 OLED 暗室，适合长时间听歌。
- **场景库**：看图挑选，支持拼音搜索、收藏、最近使用和随机切换；画面参数可以微调，并导出为场景包分享。
- **自动搭配**：根据歌曲的速度、节奏和情绪选择场景与配色。

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/assets/readme/app-scenes.webp" alt="场景库与参数调节" width="100%" /><br /><sub>场景库与参数调节</sub></td>
    <td align="center" width="50%"><img src="docs/assets/readme/app-stage.webp" alt="播放时的舞台 · 枝头生字" width="100%" /><br /><sub>播放时的舞台 · 枝头生字</sub></td>
  </tr>
</table>

### 音效与设备校正

<img src="docs/assets/readme/app-acoustic.webp" alt="声学实验室" width="100%" />

- **8 套音效**：棱镜母带、穹顶声景、极光环游、丝绒人声、音乐厅堂、净耳参考、极夜护耳、澎湃外放，强度可调。
- **均衡器**：10 段，带 5 组预设，也可以自己调整。
- **设备校正**：针对入耳式耳机、头戴式耳机、笔记本扬声器、手机外放、桌面音箱和车载音响，也可以导入 AutoEQ 参数。
- **对比试听**：按 `B` 对比音效与原声，还可以做 ABX 盲听测试。
- **配方分享**：把调好的音效导出为 `.aurunefx` 文件，或导入别人的配方。

### 分轨练唱与沉浸听音

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/assets/readme/panel-stem.webp" alt="分轨与练唱" width="100%" /><br /><sub>分轨与练唱</sub></td>
    <td align="center" width="50%"><img src="docs/assets/readme/panel-sound.webp" alt="声景与空间混响" width="100%" /><br /><sub>声景与空间混响</sub></td>
  </tr>
</table>

- **四轨分离**：在本机分出人声、鼓、贝斯和伴奏，可以消人声、单独听人声，或调整各轨音量。
- **练唱扒谱**：升降 6 个半音，变速不变调，单句重听和 A-B 复读。
- **3D 空间声场**：Livehouse 前排、360° 环绕、耳畔私语，也可以自己摆放各轨的位置。
- **听音环境**：隔壁深夜、雨夜车厢、暖机磁带、深海潜航、深夜轻语。
- **空间混响**：唱片室、海湾礼堂、黑胶酒馆、音乐厅，也可以导入自己的 `.wav` 或 `.irs` 脉冲文件。
- **环境声**：细雨、海浪、壁炉、夜风和黑胶底噪，可搭配番茄钟与睡前定时使用。

### AI 听歌副驾

直接输入想法，例如“等这首播完，接一首人声少一点的”。副驾会从你的曲库里选歌，也能同时切换场景、环境声和混响。安排好的内容先由你确认，执行后可以撤销。

默认使用本机规则，不需要联网；也可以换成自己的 Ollama 或兼容 OpenAI 的服务。

### 创作与记录

<img src="docs/assets/readme/app-poster.webp" alt="制作歌词海报" width="100%" />

- **歌词海报**：选择最多 20 句歌词，换上自己的背景，导出图片。
- **歌词视频**：导出横屏、竖屏或方形视频。Windows 版在已安装 FFmpeg 时，还可以导出透明背景视频用于剪辑。
- **歌曲笔记**：记下某个时间点的想法，点击即可跳回那一刻。
- **听歌年鉴**：按月、季度或年度查看聆听时长、时段和常听歌曲，并导出长图。

### 桌面、手机与外观

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/assets/readme/phone-home.webp" alt="手机主页" width="70%" /><br /><sub>手机主页</sub></td>
    <td align="center" width="50%"><img src="docs/assets/readme/phone-stage.webp" alt="手机舞台" width="70%" /><br /><sub>手机舞台</sub></td>
  </tr>
</table>

- **Windows**：桌面歌词和任务栏歌词可以常驻显示；动态歌词壁纸会在全屏游戏时自动停止绘制；OBS 可以直接接入透明歌词画面；同一局域网内可用手机扫码遥控。
- **Android**：支持通知栏与锁屏控制、悬浮歌词、桌面小组件，以及横竖屏布局。
- **外观**：可调主题色、玻璃质感和背景，内置 33 款歌词字体选项，也可以导入字体。
- **性能**：提供从高画质到低功耗的多个档位，没有独立显卡也能使用。
- **天气**：主页可以显示所选城市的天气。

## 各平台支持情况

| 功能 | Windows | Android | 网页 |
| --- | :---: | :---: | :---: |
| 本地音乐、逐字歌词、舞台 | ✓ | ✓ | ✓ |
| 音效、分轨、沉浸听音 | ✓ | ✓ | ✓ |
| Navidrome / OpenSubsonic | ✓ | ✓ | ✓ |
| 音乐平台账号 | ✓ | ✓ | 需自建[网关](./docs/web-deploy-guide.md) |
| 悬浮歌词 | 桌面窗口 | 系统悬浮窗 | 浏览器画中画 |
| Mod | ✓ | ✓ | ✓ |
| 任务栏歌词、动态壁纸、OBS、手机遥控 | ✓ | — | — |
| 独占输出、FFmpeg 视频导出 | ✓ | — | — |

网页版可以安装为 PWA；连接 Navidrome 时，服务器需要允许跨域访问；画中画歌词需要较新的 Edge 或 Chrome。Android 商店版只支持不含脚本的 Mod。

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

- **更新**：Windows 版和 Android 直装版支持应用内更新，条件合适时只下载较小的更新包（本版 Windows 11.36 MB、Android 10.13 MB）。更新信息要通过 Ed25519 签名验证，下载的文件要通过 SHA-256 校验。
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
