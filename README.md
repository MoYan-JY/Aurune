<div align="center">

<img src="docs/assets/readme/brand-banner.svg" alt="Aurune — AAE-2 旗舰声学引擎 · 107 套沉浸舞台 · 全平台无损音乐播放器" width="100%" />

<br />
<br />

[![Latest Release](https://img.shields.io/github/v/release/MoYan-JY/Aurune?include_prereleases&label=Latest%20Release&color=e6c37a&style=flat-square)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Windows](https://img.shields.io/badge/Windows%2010%2F11-Beta%20v2.5.0-0f172a?style=flat-square&logo=windows11&logoColor=e6c37a)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Android](https://img.shields.io/badge/Android%20arm64-Beta%20v1.2.0-0f172a?style=flat-square&logo=android&logoColor=3ddc84)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Web PWA](https://img.shields.io/badge/Web%20%2F%20SingleHTML-Beta%20v2.5.0-0f172a?style=flat-square&logo=googlechrome&logoColor=facc15)](https://moyan-jy.github.io/Aurune/)
[![蓝奏云高速下载](https://img.shields.io/badge/%E5%9B%BD%E5%86%85%E9%AB%98%E9%80%9F%E4%B8%8B%E8%BD%BD-%E8%93%9D%E5%A5%8F%E4%BA%91%20%7C%20%E5%AF%86%E7%A0%81%20Aurune-16a34a?style=flat-square)](https://moyan-jy.lanzoul.com/b01jtlz4qh)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0--only-2563eb?style=flat-square)](./LICENSE)
[![Downloads](https://img.shields.io/github/downloads/MoYan-JY/Aurune/total?label=Downloads&color=10b981&style=flat-square)](https://github.com/MoYan-JY/Aurune/releases)

<p align="center">
  <img src="https://img.shields.io/badge/%E7%BD%91%E6%98%93%E4%BA%91%E9%9F%B3%E4%B9%90-c8102e?style=flat-square" alt="网易云音乐" />
  <img src="https://img.shields.io/badge/QQ%20%E9%9F%B3%E4%B9%90-12a150?style=flat-square" alt="QQ 音乐" />
  <img src="https://img.shields.io/badge/%E9%85%B7%E7%8B%97%E9%9F%B3%E4%B9%90-1e78e6?style=flat-square" alt="酷狗音乐" />
  <img src="https://img.shields.io/badge/%E6%B1%BD%E6%B0%B4%E9%9F%B3%E4%B9%90-00a896?style=flat-square" alt="汽水音乐" />
  <img src="https://img.shields.io/badge/Navidrome%20NAS-7c3aed?style=flat-square" alt="Navidrome NAS" />
</p>

<br />

**Aurune** 是一款覆盖 **Windows 桌面端、Android 手机/平板端与 Web / 离线单文件 HTML 端** 的**全平台沉浸式无损音乐播放器、AAE-2.1 旗舰声学实验室与动态歌词视觉创作空间**。<br />
由 **青岛萬视工坊传媒工作室（作者：MoYan）** 独立净室研发，依据 **[GNU GPL v3.0](./LICENSE)** 协议完整开源。

[✨ 核心亮点](#-核心亮点全景) ·
[🎛️ AAE-2 旗舰声学引擎](#-一aurune-aae-21-旗舰声学引擎与声学实验室) ·
[📱 三端全平台](#-二windows--android--web-三端全平台矩阵) ·
[🎨 107 套视觉舞台](#-三107-套视觉舞台引擎811-双层混搭--19-套经典-3d) ·
[🎧 沉浸声场与扒谱](#-四专业沉浸音频四轨扒谱与声景白噪) ·
[🧠 音乐大脑与 AI 副驾](#-五音乐大脑多平台聚合与-ai-听歌副驾-30) ·
[🎬 创作工坊与桌面融合](#-六创作工坊个人档案与-windows-桌面深度融合) ·
[📦 下载与加速更新](#-七下载安装与四层国内镜像高速更新) ·
[🏗️ 架构与开发](#-八快捷键技术架构与本地开发) ·
[⚖️ 开源合规](#-十开源许可协议与合规声明)

</div>

---

## ✨ 核心亮点全景

Aurune 坚持**本地优先、零隐私上传、全链路 Ed25519 安全验签**，将母带级声学引擎、实时 3D/2D 歌词编舞、四大流媒体与私有 NAS 聚合、动态歌词 PV 创作与三端跨平台体验融为一体：

| 能力模块 | 核心特性 |
| --- | --- |
| **🎛️ AAE-2.1 旗舰声学引擎** | 全栈自研 6 级母带声学引擎 + **6 大鲜明旗舰音效**（穹顶全景 / 哈曼参考 / 巨场影院 X / 毒蛇母带 / 极夜监听 / 澎湃外放）；桌面/网页端采用 64-bit AudioWorklet（对称全通相位对齐 LR4 + Sub/Mid 双瞬态重击 + 4× 真峰值 `-1.0 dBTP` 限幅），**Android 端专属 100% 原生 C++ WebAudio 硬件加速链**（零卡顿零杂音）；内置**声学实验室**支持实时双频谱、0–150% 总强度、严格等响度 A/B、6 种输出设备补偿、AutoEQ 与 `.aurunefx` 配方导入导出。 |
| **📱 Windows / Android / Web 三端同步** | **Windows x64**（Electron 36 + `koffi` 动态壁纸/任务栏挂件/WASAPI Hi-Fi）、**Android arm64**（Capacitor 8 + 原生媒体通知/系统悬浮歌词/4×1 桌面小组件/手机平板自适应）、**Web & 2.6 MB 离线单文件 HTML**（GitHub Pages 在线即开即听或双击本地运行）。 |
| **🎨 107 套沉浸视觉舞台** | 独创 **8 × 11 = 88 种双层正交混搭舞台**（含 5 大 Aurune 原创交互：四轨生态、声纹年轮、物理沙盒、活字日晷、雨夜车窗擦雾）+ 完整兼容 **19 套经典 3D 粒子/丝绸黑胶舞台**；5 秒无操作自动淡出控件进入纯画沉浸态；内置**视觉调参实验台**与安全声明式主题沙箱。 |
| **🎧 沉浸声场与练唱扒谱** | **4 大纯 WebAudio 沉浸引擎**（HRTF 四轨雷达排座 / 5 套物理声学沉浸舱 / 副歌呼吸 M/S 动态声场 / 黑胶落针与 4-7-8 助眠海浪）+ **四轨分轨 KTV 消人声与 ±6 半音保调变速练唱扒谱** + 4 套 Spatial IR 混响 & 5 层程序化白噪 + 可选 **mpv WASAPI Hi-Fi 独占直通**。 |
| **🌐 四大平台 + 本地无损 + NAS 聚合** | 原生聚合 **网易云音乐 / QQ 音乐 / 酷狗音乐 / 汽水音乐** 独立隔离窗扫码登录 + 本地无损曲库 + **Navidrome / OpenSubsonic 私有 NAS 直连**；支持**一键同步全平台歌曲封面**、**智能歌手去重合并**、**两阶段零污染防试听预检**与中/英/日/韩双语歌词原译排版。 |
| **🤖 AI 听歌副驾 3.0** | 内置纯离线中文声学规则引擎，亦支持接入自定义大模型 API；一句话联动切换舞台、声学引擎、混响与白噪并按 **Camelot 调性谐波排单**，支持不打断当前播放的 15 秒预听与一键撤销。 |
| **🎬 创作工坊 & 桌面融合** | 双通道动态歌词 PV 导出（16:9 / 9:16 竖屏安全区 / 1:1，支持免 FFmpeg 极速 MP4 及可选 FFmpeg RTX NVENC 0 掉帧 / 透明 Alpha MOV & WebM）、静态歌词海报卡、纯本地**时光年鉴**与私密听歌日记；Windows 端内置**原生动态歌词桌面壁纸**（全屏游戏自动停帧归零 GPU）与透明任务栏挂件。 |
| **🚀 四层国内高速镜像与热更新** | 内置 **Cloudflare 专属边缘网关（`dl.moyan-aurune.workers.dev`）→ 国内多路高速代理 → GitHub 官方兜底** 四层自动故障转移；强制 **Ed25519 数字签名 + SHA-256 全文件校验**；支持 **Windows 1.61 MB 差异补丁** 与 **Android 965 KB 增量热更新**，一键秒升。 |

<table>
  <tr>
    <td align="center" width="42%">
      <img src="docs/assets/readme/00-startup-splash.png" alt="Aurune 黑胶微纹星轨启动页" width="100%" />
      <br />
      <sub><b>Aurune 仪式启动页</b><br />A1 黑胶微纹星轨徽标 · 曜石黑金渐显</sub>
    </td>
    <td align="center" width="58%">
      <img src="docs/assets/readme/01-home-gallery.png" alt="Aurune 星海画廊主页" width="100%" />
      <br />
      <sub><b>「星海画廊」主页</b><br />3D 星海黑洞主视觉 · 实时问候/时钟/天气 · 横向唱片画廊</sub>
    </td>
  </tr>
</table>

---

## 🎛️ 一、Aurune AAE-2.1 旗舰声学引擎与声学实验室

Aurune 完全净室自研 **Aurune Acoustic Engine v2.1（AAE-2.1）**（严禁拷贝任何闭源二进制、私有 IR 或第三方商标），并配套开源 PyTorch **可微 DSP（DDSP）离线训练与标定套件**（`tools/aurune-acoustic-trainer/`），确保每一款音效都通过 8 项硬性心理声学与防削波数值门禁。

### 1.1 六大自研旗舰音效（鲜明个性 · 零削波护耳）

| 旗舰音效 | 听感定位 | 核心声学架构 | 客观体检指标 |
| --- | --- | --- | --- |
| **Aurune 穹顶全景** | 7.1.4 环绕包裹 | 14ms 零梳状扩散穹顶 BRIR + Mid `0.35×` 人声前景锁中 / Side `1.55×` 超宽伴奏环绕 | Side `+4.14 dB` · Sub 单声道 `+1.000` · TP `-1.50 dBTP` |
| **Aurune 哈曼参考** | 监听级精准干声 | 零混响染色的哈曼 2019 曲线标定 + Clari-Fi 压缩音源高频动态重建 + ISO 226 等响度 | ΔLU `0.011` · Corr `+0.71` · TP `-1.49 dBTP` |
| **Aurune 巨场影院 X** | 拳拳到肉强冲击 | Sub `6ms/65ms` + Mid `3ms/35ms` 双频段瞬态重击 + 11ms 5.1 外部化控制室早反射 | 强瞬态起音 · Side `+4.04 dB` · TP `-1.27 dBTP` |
| **Aurune 毒蛇母带** | 澎湃低音 + 钻石解析 | 次低音缺失基频谐波激励 + 浓郁甲类偶次胆机染色 + 高频空气感 + 自定义 `.irs/.wav` 卷积 | 强低频下潜 + 空气解析 · TP `-1.44 dBTP` |
| **Aurune 极夜监听** | 深夜暖调久听不累 | 精密 BS2B 双耳交叉馈送 + 高频疲劳带柔化（`-5.31 dB`）+ 浓郁黑胶胆机 + 低音量等响度 | Side `-4.22 dB` · Corr `+0.88` · TP `-1.53 dBTP` |
| **Aurune 澎湃外放** | 手机/平板小喇叭救星 | 满幅 2/3/4 次基频缺失谐波合成 + 人声强穿透聚焦 + 多段防破音动态限幅 | 外放响亮清澈零破音 · TP `-1.50 dBTP` |

### 1.2 双架构零妥协实时管线
- **桌面端 / 网页端（64-bit AudioWorklet · ~15× 性能优化）**：
  1. **DDC 设备补偿 & AutoEQ**：最小相位 10 段参量滤波器，一键适配入耳 / 头戴 / 笔记本 / 手机 / 桌面音箱 / 车载 6 种设备，支持粘贴开源 AutoEQ 文本。
  2. **Clari-Fi 无损保护型高频重建**：实时监测 `>14.5 kHz` 频谱截断，仅在低码率/有损音源上自然补全泛音，全频无损源自动静默零染色（`< 0.2 dB`）。
  3. **对称 2 层全通相位对齐 LR4 四分频树**：中性直通 20 Hz–20 kHz 波动 `< ±0.08 dB`；`<110 Hz` 严格单声道锁定（`+1.000`）+ 双瞬态重击 + 有理 动态去齿音。
  4. **无梳状扩散空间卷积**：11–14 ms 前置静音预延迟 + 3 级 Schroeder 全通扩散，兼容自定义 `.irs/.wav` 并强制 Parseval L2 等能量归一化。
  5. **双模式自动响度对齐 & 4× 真峰值母带限幅**：支持 200 Hz–3.2 kHz 生动听感与严格等响度 A/B 锁定（`<= 0.35 LU`），出口硬限 `-1.0 dBTP` 绝对零削波/零 NaN/零 DC 漂移。
- **Android 移动端（100% 原生 C++ WebAudio 硬件加速链）**：
  - 移动端自动切换全原生 ARM64 NEON C++ WebAudio 节点图（不运行高负载 JS AudioWorklet 线程，叠加 0.26s/0.18s 轻量无梳状扩散 IR），彻底消除移动端音频杂音、快进与欠载卡顿。
- **内置「Aurune 声学实验室」**：
  - 顶部实时动态显示本机真实硬件、引擎后端、实际采样率与延迟；支持 **0%–150% 音效总强度**、**一键 A/B 对比（快捷键 `B`）**、实时前后双频谱 / 4 段 GR / 相位相关表 / 4× 真峰值电表、**`.aurunefx` 配方包导入导出**与 **ABX 盲听偏好记录导出**。

<table>
  <tr>
    <td align="center" width="54%">
      <img src="docs/assets/readme/32-acoustic-lab-aae2.png" alt="Aurune 声学实验室 · AAE-2 旗舰声学引擎" width="100%" />
      <br />
      <sub><b>Aurune 声学实验室 · AAE-2 控制台</b><br />6 大旗舰音效 · 0–150% 总强度 · 实时双频谱 / 4 段 GR / 相位与真峰值电表</sub>
    </td>
    <td align="center" width="46%">
      <img src="docs/assets/readme/33-acoustic-lab-devices.png" alt="6 种输出设备补偿与开源 AutoEQ 参量导入" width="100%" />
      <br />
      <sub><b>6 种输出设备补偿 & AutoEQ 参量导入</b><br />入耳 / 头戴 / 笔记本 / 手机 / 桌面音箱 / 车载一键校正</sub>
    </td>
  </tr>
</table>

---

## 📱 二、Windows / Android / Web 三端全平台矩阵

| 平台 | 当前版本 | 技术栈 | 专属原生亮点 |
| --- | --- | --- | --- |
| **Windows 10/11 (x64)** | **`Beta v2.5.0`** | Electron 36 + React 19 + SQLite WAL + `koffi` FFI | 64-bit Worklet AAE-2.1、原生动态歌词桌面壁纸、任务栏进度挂件、桌面悬浮歌词、OBS Stage 网关、RTX NVENC 透明 Alpha PV 导出、mpv WASAPI Hi-Fi 独占直通、1.61 MB 差异热更新 |
| **Android (arm64-v8a)** | **`Beta v1.2.0`** | Capacitor 8 + Kotlin 原生插件 + 原生 C++ WebAudio DSP | 原生 C++ 硬件加速声学引擎（零杂音零快进）、手机竖屏 / 平板横竖屏自适应布局、系统媒体通知栏与锁屏控制、原生桌面悬浮歌词、4×1 桌面微件、四大平台独立隔离窗扫码登录、MediaStore 本地无损扫描、965 KB 增量热更新 |
| **Web / 离线单文件 HTML** | **`Beta v2.5.0`** | React 19 + IndexedDB + WebAudio + PWA | **[GitHub Pages 在线直开](https://moyan-jy.github.io/Aurune/)**、支持 2.63 MB 零依赖离线单文件 HTML（双击即用）及 0.96 MB `Aurune-Lite.exe` WebView2 轻封装；本地拖拽音频即刻体验 AAE-2.1 与 107 套视觉舞台 |

<table>
  <tr>
    <td align="center" width="32%">
      <img src="docs/assets/readme/34-android-home.png" alt="Aurune Android 手机竖屏主页" width="100%" />
      <br />
      <sub><b>Android 手机端 · 星海主页</b><br />底部三栏极简导航 · 实时天气与画廊</sub>
    </td>
    <td align="center" width="68%">
      <img src="docs/assets/readme/35-android-stage.png" alt="Aurune Android 横屏影院舞台" width="100%" />
      <br />
      <sub><b>Android 平板 / 横屏影院舞台</b><br />原生 C++ 硬件加速 AAE-2.1 · 自适应安全区 · 丝滑沉浸歌词</sub>
    </td>
  </tr>
</table>

---

## 🎨 三、107 套视觉舞台引擎：8×11 双层混搭 + 19 套经典 3D

### 3.1 双层正交混搭舞台（8 套背景材质 × 11 套歌词编舞 = 88 种组合）
- **8 套独立背景材质层**：`漫迹`（半调印刷纸韵）、`墨境`（东方宣纸水墨）、`液态瓷光`、`建筑折纸`、`星野`、`莫奈`、`雨夜车窗擦雾`（**原创**：零点列车雨滴轨迹与透光擦雾交互）、`经典底`。
- **11 套独立歌词编舞层**：`时计`（连续阻尼星盘齿轮）、`镜台`、`阶梯宋体`、`高燃 HUD`、`凝影`、`浮影`、`导演切幕`，以及 **4 大原创交互编舞**：
  1. **`四轨生态`（原创）**：人声 / 鼓点 / 贝斯 / 伴奏四路声律独立驱动水墨粒子生态；
  2. **`声纹年轮`（原创）**：随曲目播放实时雕刻专属金丝声纹唱片，一键保存声纹海报；
  3. **`物理沙盒`（原创）**：鼠标/手指滑过词块物理弹飞碰撞，长按 0.6 秒一键钉星写入私密笔记；
  4. **`活字日晷`（原创）**：东方活字印刷方印随节拍逐字朱红点亮。
- **19 套经典 3D 粒子与丝绸大黑胶舞台**：黑洞吸积盘、三体三日、星云旋涡、环绕星轨、量子球体、流沙消散、赛博立方、封面浮雕、丝绸大黑胶、雨窗手笺、潮汐排版、回声卷轴、双声对白、极简静画等；支持分离空间交互、双语原译防重叠排版、视觉调参实验台（`.meloscene` 导出）与声明式 `melomod.json` 主题沙箱。

<table>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/04-mix-sundial-immersive.png" alt="活字日晷 × 漫迹" width="100%" />
      <br />
      <sub><b>原创「活字日晷 × 漫迹」</b><br />活字朱红点亮 · 亮面通透磨砂顶栏</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/05-mix-acoustic-lathe.png" alt="声纹年轮 × 星野" width="100%" />
      <br />
      <sub><b>原创「声纹年轮 × 星野」</b><br />实时雕刻金丝声纹唱片与海报导出</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/16-mix-stem-terrarium.png" alt="四轨生态 × 墨境" width="100%" />
      <br />
      <sub><b>原创「四轨生态 × 墨境」</b><br />四路声律独立驱动东方水墨粒子</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/02-stage-blackhole.png" alt="3D 黑洞吸积盘舞台" width="100%" />
      <br />
      <sub><b>3D 粒子 · 黑洞吸积盘</b><br />分离空间拖拽旋转与星尘涟漪</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/07-mix-train-window.png" alt="浮影 × 雨夜车窗擦雾" width="100%" />
      <br />
      <sub><b>原创「浮影 × 雨夜车窗」</b><br />零点列车雨滴划痕与霓虹透景</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/12-live-workbench.png" alt="视觉调参实验台" width="100%" />
      <br />
      <sub><b>视觉调参实验台 · Live Workbench</b><br />6 维精调 · A/B 快照 · <code>.meloscene</code></sub>
    </td>
  </tr>
</table>

---

## 🎧 四、专业沉浸音频、四轨扒谱与声景白噪

- **4 大纯 WebAudio 沉浸引擎**：HRTF 四轨雷达排座（自由拖动人声/鼓点/贝斯/伴奏空间方位）、5 大物理声学沉浸舱（暖机磁带 / 深海潜航 / 雨夜车厢 / 隔壁深夜 / 深夜轻语）、副歌呼吸动态声场、黑胶落针仪式与 4-7-8 助眠海浪。
- **四轨分轨与练唱扒谱工坊**：零模型下载实时中置人声分离，一键切换「原曲 / KTV 消人声 / 纯人声清唱 / 鼓贝斯扒谱」，支持 **±6 半音升降调** 与 **保调变速**（探测到本机 FFmpeg 时自动启用 `librubberband` 保共振峰算法）。
- **声景白噪、10 段 EQ 与 Hi-Fi 独占**：联动天气的一键沉浸配方、4 套空间卷积混响（Spatial IR）、5 层零体积程序化白噪（支持暂停仍陪伴）、10 段参量 EQ、多声卡热切换，以及本机可选 **mpv WASAPI Hi-Fi 独占直通**（自动零开销旁路 DSP）。

<table>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/09-immersive-audio.png" alt="4 大纯 WebAudio 沉浸听音引擎" width="100%" />
      <br />
      <sub><b>4 大沉浸听音引擎</b><br />HRTF 四轨雷达 + 5 沉浸舱 + 仪式</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/18-stem-mixer-karaoke.png" alt="四轨分轨与练唱扒谱工坊" width="100%" />
      <br />
      <sub><b>四轨分轨与练唱扒谱</b><br />KTV 消人声 / ±6 半音 / 保调变速</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/19-soundscape-reverb.png" alt="声景白噪与空间卷积混响" width="100%" />
      <br />
      <sub><b>声景白噪与空间混响</b><br />天气推荐配方 + 4 套 IR + 5 层白噪</sub>
    </td>
  </tr>
</table>

---

## 🧠 五、音乐大脑、多平台聚合与 AI 听歌副驾 3.0

> <sub>*网易云音乐、QQ 音乐、酷狗音乐、汽水音乐名称仅用于如实说明个人账号兼容对接能力，Aurune 与上述平台无官方隶属或授权关系，相关商标权归各自权利人所有。*</sub>

- **四大平台独立隔离窗扫码登录 + Navidrome 私有 NAS**：凭据经 Windows DPAPI / Android 安全存储本地加密；内置**两阶段零污染防试听预检**（遇 30 秒试听或受限曲目自动在本地无损、NAS 及其他已授权平台检索完整版本，取消也不打断当前播放）。
- **立体音乐大脑 & 批量洗库**：支持 **3D 立体唱片架**、**平面网格**、**Bento 序号原位唱词海报墙**、智能歌手规范化聚合（自动合并空格/大小写差异）、**一键同步全平台封面**、全局命令搜索栏（`Ctrl + K`，支持拼音首字母瞬搜）与批量洗库（补全逐字歌词、真实 BPM 与 Camelot 调性）。
- **AI 听歌副驾 3.0**：内置离线中文声学规则引擎并兼容自定义大模型 API，一句话跨模态调度舞台、声学音效、混响白噪与 Camelot 谐波排单，支持 15 秒不打断预听与一键撤销。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/29-four-platforms-nas.png" alt="四大平台聚合与 Navidrome NAS" width="100%" />
      <br />
      <sub><b>四大平台聚合 + Navidrome 私有 NAS + 一键同步全平台封面</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/11-ai-copilot.png" alt="AI 听歌副驾 3.0" width="100%" />
      <br />
      <sub><b>AI 听歌副驾 3.0</b> · 自然语言跨模态调景、谐波排单与 15s 预听</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/10-library-3d-shelf.png" alt="音乐大脑 3D 立体唱片架" width="100%" />
      <br />
      <sub><b>音乐大脑 · 3D 立体唱片架</b> · 实体陈列质感与智能歌手归并</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/25-bento-poster-wall.png" alt="Bento 序号原位唱词海报墙" width="100%" />
      <br />
      <sub><b>Bento 序号原位唱词海报墙</b> · 播放态聚焦与原位跳动唱词</sub>
    </td>
  </tr>
</table>

---

## 🎬 六、创作工坊、个人档案与 Windows 桌面深度融合

- **动态歌词 PV & 海报卡**：支持 16:9 / 9:16 竖屏安全区 / 1:1，免 FFmpeg 极速 MP4 与可选 FFmpeg **RTX NVENC 0 掉帧 MP4 / 透明 Alpha MOV & WebM**；静态空间歌词海报卡自由挑词导出高清 PNG。
- **纯本地时光年鉴 & 私密歌曲笔记**：本地 SQLite 凝练月度/季度/年度听歌人格、24h 陪伴分布与调性光谱（一键导出长图）；舞台按 `N` 键自动带时间戳记笔记并支持导出 Markdown。
- **Windows 原生动态歌词桌面壁纸 & 任务栏挂件**：基于 `koffi` 零编译 Win32 FFI 一键设为 Win10 / Win11 24H2 原生动态壁纸（多屏指定、全屏游戏自动停帧归零 GPU、`Ctrl + Alt + W` 秒退），配套底部透明任务栏进度挂件、桌面悬浮歌词与迷你胶囊窗。
- **Stage 开放网关 & 可选 Merkle 云同步**：支持 OBS 透明直播源与局域网 6 位动态配对码手机扫码遥控；支持自托管 `Node + SQLite` / `Cloudflare Workers + D1` 256 桶 Merkle 云同步（强断言零平台凭据上传）。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/20-creative-pv-export.png" alt="双通道动态歌词 PV 导出" width="100%" />
      <br />
      <sub><b>双通道动态歌词 PV 导出</b> · 16:9 / 9:16 安全区 / 透明 Alpha</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/26-harbor-wrapped.png" alt="纯本地时光年鉴" width="100%" />
      <br />
      <sub><b>纯本地时光年鉴</b> · 24h 陪伴时钟、调性光谱与高清长图导出</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/30-desktop-wallpaper-panel.png" alt="Windows 动态歌词桌面壁纸控制台" width="100%" />
      <br />
      <sub><b>Windows 原生动态歌词桌面壁纸</b> · 多屏指定 · 全屏游戏归零 GPU</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/24-me-center-theme.png" alt="液态水晶玻璃外观定制" width="100%" />
      <br />
      <sub><b>空间调景&设置 · 液态水晶玻璃外观</b> · 6 大主题配色 + 光学模糊精调</sub>
    </td>
  </tr>
</table>

---

## 📦 七、下载、安装与四层国内镜像高速更新

- **国内高速下载（推荐，蓝奏云免限速直下）**：**[点击进入蓝奏云下载目录](https://moyan-jy.lanzoul.com/b01jtlz4qh)** · 提取密码：**`Aurune`**
- **官方开源发布页（全球线路 + 完整校验文件）**：**[GitHub Releases 最新正式发布页](https://github.com/MoYan-JY/Aurune/releases/latest)**
- **网页端免安装体验**：**[Aurune 网页在线版 (GitHub Pages)](https://moyan-jy.github.io/Aurune/)**

<table>
  <tr>
    <td width="76%">
      <b>🚀 国内蓝奏云高速分流通道</b><br /><br />
      • 下载地址：<a href="https://moyan-jy.lanzoul.com/b01jtlz4qh">https://moyan-jy.lanzoul.com/b01jtlz4qh</a><br />
      • 提取密码：<code>Aurune</code><br />
      • 适用范围：Windows 桌面版、Android 手机/平板 APK、离线单文件 HTML 等最新安装包，国内宽带与手机流量免登录满速下载；手机可直接扫描右侧二维码直达。
    </td>
    <td align="center" width="24%">
      <img src="docs/assets/readme/lanzou-download-qr.png" alt="蓝奏云国内高速下载二维码（密码 Aurune）" width="136" />
      <br />
      <sub><b>扫码直达蓝奏云</b><br />密码：<code>Aurune</code></sub>
    </td>
  </tr>
</table>

### 7.1 三端分发形态一览

| 平台 | 分发形态 | 文件名示例 | 说明 |
| --- | --- | --- | --- |
| **Windows x64** | **标准安装版（推荐）** | `Aurune-Setup-Beta-v2.5.0.exe` | 一键安装、白名单卸载保护，支持应用内 **1.61 MB 差异热更新** 与老版本无损原地升级 |
| **Windows x64** | **绿色解压版** | `Aurune-Beta-v2.5.0-Windows-Portable.zip` | 解压即用不写安装项，目录可写时同样支持应用内差异热更新 |
| **Windows x64** | **单文件便携版** | `Aurune-Beta-v2.5.0-Portable.exe` | 单一可执行文件随身携带，支持应用内原子替换升级 |
| **Windows x64** | **超轻 WebView2 版** | `Aurune-Lite-Beta-v2.5.0.exe` | 仅 0.96 MB，基于系统 WebView2 秒开运行 |
| **Android arm64** | **官方直装版（推荐）** | `Aurune-Android-Beta-v1.2.0-direct-arm64-v8a.apk` | 手机/平板自适应，支持应用内 **965 KB 增量热更新** 与自动验签升级 |
| **Web / 离线 HTML** | **单文件离线 HTML / 静态包** | `Aurune-Web-Beta-v2.5.0-SingleFile.html` / `.zip` | 零依赖双击浏览器即开，或部署至 Nginx / Cloudflare Pages / NAS |

### 7.2 四层国内高速加速与安全验签更新体系
为解决国内直连 GitHub 下载缓慢的问题，Windows 与 Android 更新器现内置 **四层自动故障转移加速链路**：
1. **Aurune 专属 Cloudflare 边缘镜像**：`https://dl.moyan-aurune.workers.dev/latest/...`（仅白名单代理本仓库 Release、纯流式零缓冲、支持 HTTP 206 断点续传）
2. **国内高速加速节点 1**：`gh-proxy.org`
3. **国内高速加速节点 2**：`ghfast.top`
4. **GitHub Releases 官方直连兜底**

> **零信任安全保障与外部工具零捆绑**
> - 所有更新清单均须通过内置 **Ed25519 公钥** 验签，所有下载包均执行全文件流式 **SHA-256** 校验，任何被劫持或损坏的镜像响应都会被立即丢弃并自动切换下一个节点。
> - 严格遵循开源合规红线：**安装包零捆绑 `FFmpeg` 与 `mpv`**；仅在用户本机自行安装时按需外部调用。

---

## 🏗️ 八、快捷键、技术架构与本地开发

### 常用快捷键（桌面 / 网页端）

| 快捷键 | 功能说明 |
| --- | --- |
| `Space` | 全局播放 / 暂停 |
| `B` | **声学实验室零延迟 A/B 对比（原声直通 ↔ 当前旗舰音效）** |
| `Ctrl + K` | 全局命令搜索栏（歌名 / 歌手 / 专辑 / 拼音首字母） |
| `F` | 双层混搭舞台折叠 / 展开右侧影院控制坞 |
| `R` / `N` | 单句复读当前歌词 / 快速记录带时间戳的私密歌曲笔记 |
| `F11` / `Esc` | 全屏沉浸切换 / 逐级退出弹窗与抽屉 |
| `Ctrl + Alt + W` | 全局快捷键秒退 Windows 动态歌词桌面壁纸 |

### 分层 Monorepo 架构

```mermaid
flowchart LR
    UI["apps/renderer<br/>React 19 + Three.js + AAE-2.1 DSP"]
    Win["apps/desktop<br/>Electron 36 + koffi + Ed25519 Updater"]
    And["apps/android<br/>Capacitor 8 + Kotlin 原生插件 + C++ WebAudio"]
    Core["apps/core-service<br/>SQLite WAL + Stage 网关 + 音频分析"]
    Pkgs["packages/*<br/>shared · library · providers · ai-dj · web-bridge · android-bridge"]
    Trainer["tools/aurune-acoustic-trainer & cf-mirror-worker<br/>PyTorch CUDA DDSP 训练器 · Cloudflare 加速网关"]

    UI <--> Win
    UI <--> And
    UI <--> Core
    Win --> Core
    Core --> Pkgs
    UI --> Pkgs
    Trainer -. 标定导出 / 边缘分发 .-> Pkgs
```

### 本地开发、测试与打包

- **环境要求**：Node.js `>= 20.x`（推荐 Node 22 LTS）、pnpm `>= 9.x`；Android 编译需 JDK 17 + Android SDK；DDSP 声学训练可选 Python 3.10+ & PyTorch CUDA。

```bash
# 1. 安装依赖
pnpm install

# 2. 类型检查与全量 117 项 Vitest 单元测试（含 8 项声学门禁）
pnpm typecheck
pnpm test

# 3. 分别构建桌面端 / 网页端 / Android Web 资源
pnpm build
pnpm build:web
pnpm build:android:web

# 4. 启动本地桌面开发模式
pnpm dev

# 5. 打包 Windows 制品（NSIS / Portable / ZIP / 1.61MB AppPatch）与单文件 HTML / Lite EXE
pnpm license:generate
pnpm pack:win
pnpm build:lite-exe

# 6. 可选：在本地 GPU 上运行 DDSP 可微声学训练与标定
python tools/aurune-acoustic-trainer/train_profiles.py --epochs 55
python tools/aurune-acoustic-trainer/export_to_aurune.py
```

---

## 🗺️ 九、跨端演进路线（Roadmap）

各端按平台独立维护 Ed25519 签名清单与迭代节奏，互不阻塞：

- [x] **1. Windows（`win32-x64` · `Beta v2.5.0`）**：AAE-2.1 旗舰声学引擎与 6 大自研音效、107 套沉浸舞台、四轨练唱扒谱、四大平台 + NAS 聚合、原生动态歌词壁纸、创作工坊、四层国内镜像与 1.61 MB 差异热更新
- [x] **2. Android（`android-arm64` · `Beta v1.2.0`）**：原生 C++ 硬件加速声学引擎、手机/平板自适应沉浸舞台、原生悬浮歌词与桌面小组件、四大平台独立隔离窗登录、四层国内镜像与 965 KB 增量热更新
- [x] **3. Web / PWA & 离线单文件 HTML（`Beta v2.5.0`）**：GitHub Pages 自动部署在线版、2.63 MB 零依赖离线单文件 HTML 与 0.96 MB `Aurune-Lite.exe`
- [ ] **4. macOS（`darwin-arm64` / `darwin-x64`）**：Apple Silicon & Intel 双架构原生适配、菜单栏播控与 Apple Developer 签名公证分发规划中
- [ ] **5. iOS（`ios`）**：移动端原生音频体验与 App Store / TestFlight 合规发版演进规划中

---

## ⚖️ 十、开源许可协议与合规声明

本项目依据 **[GNU General Public License v3.0 (GPL-3.0-only)](./LICENSE)** 开源发布。

- **版权归属**：Copyright © 2026 **青岛萬视工坊传媒工作室 · 作者：MoYan**（详阅 [NOTICE](./NOTICE)）。
- **Copyleft 条款**：您可以依据 GPL-3.0 协议自由使用、学习、修改与再分发本项目；任何基于本项目的修改或衍生分发，均须保留原作者版权声明，标注修改说明，并以相同的 **GPL-3.0** 协议公开对应源代码。
- **对应源代码获取（GPL-3.0 第 6 条）**：完整源代码与构建脚本托管于官方开源仓库 **[https://github.com/MoYan-JY/Aurune](https://github.com/MoYan-JY/Aurune)**，并与 GitHub Releases 发版安装包保持版本对应。
- **第三方开源组件与净室研发**：本项目第三方依赖（均采用与 GPL-3.0 兼容的 MIT / Apache-2.0 / ISC 协议）的完整许可原文汇总于 **[THIRD-PARTY-LICENSES.txt](./THIRD-PARTY-LICENSES.txt)** 并随安装包根目录分发；AAE-2.1 声学引擎与全部 6 款音效均为数学公式与程序化净室自研，未包含任何第三方闭源组件或私有 IR。
- **可选外部工具零捆绑**：`FFmpeg` 与 `mpv` 未随安装包打包分发，仅在用户本机已安装时通过外部子进程按需调用。
- **无担保与第三方平台免责声明**：本软件按“原样”（AS IS）提供，不附带任何明示或默示担保；第三方流媒体平台商标与内容版权归其各自权利人所有。详情请参阅 **[DISCLAIMER.md](./DISCLAIMER.md)**。

---

<div align="center">
  <sub>如果 <b>Aurune</b> 曾陪你度过某一个安静的深夜，欢迎点亮右上角的一颗 ⭐ <b>Star</b>！</sub>
</div>
