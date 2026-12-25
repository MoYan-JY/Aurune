<div align="center">

<img src="docs/assets/readme/brand-banner.svg" alt="Aurune — True-Sync v2.2 音节级同步 · 79+30 套电影舞台 · AAE-4 Rust WASM 声学引擎 · 开放 Mod 框架 v2" width="100%" />

<br />
<br />

[![Latest Release](https://img.shields.io/github/v/release/MoYan-JY/Aurune?include_prereleases&label=Latest%20Release&color=e6c37a&style=flat-square)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Windows](https://img.shields.io/badge/Windows%2010%2F11-Beta%20v3.4.7-0f172a?style=flat-square&logo=windows11&logoColor=e6c37a)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Android](https://img.shields.io/badge/Android%20arm64-Beta%20v2.4.7-0f172a?style=flat-square&logo=android&logoColor=3ddc84)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Web PWA](https://img.shields.io/badge/Web%20%2F%20PWA-Beta%20v3.4.7-0f172a?style=flat-square&logo=googlechrome&logoColor=facc15)](https://moyan-jy.github.io/Aurune/)
[![Rust WASM DSP](https://img.shields.io/badge/Rust%20DSP-SIMD128%20WASM-dea584?style=flat-square&logo=rust&logoColor=0f172a)](#-二aae-4-旗舰声学引擎ddc-v4-设备校正与-rust-simd128-内核)
[![Stages](https://img.shields.io/badge/Stages-79%20Presets%20%2B%2030%C3%978%20Mix-ec4899?style=flat-square)](#-三沉浸式电影舞台律动粒子与-true-sync-v22-逐字引擎)
[![Mod SDK v2](https://img.shields.io/badge/Mod%20Framework-v2.1%20SDK-7c3aed?style=flat-square)](./Aurune-Mod-SDK/README.md)
[![Tests](https://img.shields.io/badge/Tests-523%20Vitest%20%2B%206%20Cargo%20%2B%205%20E2E-10b981?style=flat-square)](#-八开发者工程指南架构本地开发测试与-gpu-训练)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0--only-2563eb?style=flat-square)](./LICENSE)

<p align="center">
  <a href="https://moyan-jy.lanzoul.com/b01jtlz4qh"><img src="https://img.shields.io/badge/%E5%9B%BD%E5%86%85%E9%AB%98%E9%80%9F%E4%B8%8B%E8%BD%BD-%E8%93%9D%E5%A5%8F%E4%BA%91%20%7C%20%E5%AF%86%E7%A0%81%20Aurune-16a34a?style=flat-square" alt="蓝奏云高速下载" /></a>
  <a href="https://moyan-jy.github.io/Aurune/"><img src="https://img.shields.io/badge/%E7%BD%91%E9%A1%B5%E7%AB%AF%E5%85%8D%E5%AE%89%E8%A3%85%E7%9B%B4%E5%BC%80-GitHub%20Pages-0284c7?style=flat-square" alt="网页端在线体验" /></a>
  <img src="https://img.shields.io/badge/%E7%BD%91%E6%98%93%E4%BA%91%E9%9F%B3%E4%B9%90-c8102e?style=flat-square" alt="网易云音乐" />
  <img src="https://img.shields.io/badge/QQ%20%E9%9F%B3%E4%B9%90-12a150?style=flat-square" alt="QQ 音乐" />
  <img src="https://img.shields.io/badge/%E9%85%B7%E7%8B%97%E9%9F%B3%E4%B9%90-1e78e6?style=flat-square" alt="酷狗音乐" />
  <img src="https://img.shields.io/badge/%E6%B1%BD%E6%B0%B4%E9%9F%B3%E4%B9%90-00a896?style=flat-square" alt="汽水音乐" />
  <img src="https://img.shields.io/badge/Navidrome%20NAS-7c3aed?style=flat-square" alt="Navidrome NAS" />
</p>

<br />

**Aurune** 是一款覆盖 **Windows 桌面端、Android 手机/平板端、Web / PWA 网页端**（并提供独立 **macOS 双架构构建流水线**）的**全平台沉浸式无损音乐播放器、电影级逐字视觉舞台引擎、AAE-4 Rust SIMD128 WASM 旗舰声学实验室与开放式 Mod 扩展平台**。<br />
依据 **[GNU GPL v3.0](./LICENSE)** 协议完整开源，坚持**本地优先、听感统一、隐私可控、零外部解码器捆绑与全链路 Ed25519 零信任验签**。

[✨ 产品全景](#-一产品全景与核心能力) ·
[🎛️ AAE-4 与 Rust WASM 声学](#-二aae-4-旗舰声学引擎ddc-v4-设备校正与-rust-simd128-内核) ·
[🎬 电影舞台与 True-Sync v2.2](#-三沉浸式电影舞台律动粒子与-true-sync-v22-逐字引擎) ·
[📱 全平台矩阵](#-四windows--android--web--macos-全平台矩阵) ·
[🧩 开放 Mod 生态](#-五aurune-mod-framework-v2--开发者生态) ·
[📦 下载与高速更新](#-六下载安装四层容灾镜像与-ed25519-安全更新) ·
[🛡️ 安全与隐私防线](#-七纵深安全架构与隐私合规设计) ·
[🛠️ 开发者指南](#-八开发者工程指南架构本地开发测试与-gpu-训练) ·
[⚖️ 开源合规](#-九开源许可协议与合规声明)

</div>

---

## ✨ 一、产品全景与核心能力

| 能力模块 | 核心特性详解 |
| --- | --- |
| **🖤 暖曜石高定 UI 与 120Hz 丝滑动效** | 全局暖曜石黑金玻璃拟态设计语言与动态封面取色；Windows / Web 重塑精雕 Studio 底部播控条（径向暖金主播放键、黑胶封面 + 实时 3 柱迷你 EQ、渐进暖金滑轨、窄窗容器查询防溢出）；Android 与移动网页端采用紧凑悬浮 Mini 播控条与横竖屏自适应排版；全站 7 大高频抽屉/弹层统一两段式平滑进出场动效，静默常态自动释放 GPU 合成层。 |
| **🎛️ AAE-4 温润发烧引擎 & Rust SIMD128 WASM** | 完全净室自研 **Aurune Acoustic Engine v4**，基于 **NVIDIA RTX PRO 6000 Blackwell 96GB** 完成 360 Epoch 温润发烧 DDSP 标定；内置 **8 套 100% 原创零重名旗舰音色**（全员齿音压制 -0.53 ~ -2.65 dB、互调失真低于 -54 dB、真峰值严格 -1.27 dBTP、低频单声道相位 1.000）；核心算法由自研 Rust Crate `crates/aurune-dsp` 编译为 **单线程 SIMD128 WASM** 下沉运行于 AudioWorklet，实现三端听感 100% 比特级一致与零 GC 抖动。 |
| **🎧 DDC-v4 6 设备防刺耳声学校正** | 基于 Blackwell 96GB · 120 Epoch 实训、覆盖 **6,686 款实测 AutoEq 耳机曲线**，采用 **512-Tap 最小相位立体声 FIR + 10 段 RBJ 级联 + 换能器物理保护**，支持入耳耳机、头戴大耳、笔记本扬声器、手机/平板外放、桌面有源音箱与车载音响一键线性校正，在「原声直通」模式下亦可独立启用；同时支持开源 AutoEQ 参量导入、等响度 A/B 与 ABX 盲测及 `.aurunefx` v2 配方导入导出。 |
| **🎙️ AuruneStemNet-v3 Pro 实时四轨分离** | 内置 **1.2 MB Int8 量化 AuruneStemNet-v3 Pro**（Blackwell 96GB 训练，独立 Web Worker 离线零卡顿运行），实现纯本地真四轨（人声 / 鼓组 / 贝斯 / 伴奏）实时分离、KTV 消人声、纯人声提取、伴奏三维环绕与 ±6 半音保调变速；开源仓库同时附带 497 万参数复数双路径 **AuruneStemNet-v4 Ultra** Blackwell/H100 完整训练工程。 |
| **⏱️ True-Sync v2.2 完全音节级逐字同步** | 原生解码 **AMLL TTML**、酷狗 KRC、QQ QRC、网易云 YRC 与汽水结构化逐字词库；内置跨源真逐字自动互补缓存、**NCC 归一化互相关母带偏移自动校准**、离线 **CTC / HPSS-Formant-YIN** 音素级声学强制对齐、**二阶 PLL 锁相声学时钟**（扣除硬件输出与 DSP 群延迟）及 4 次击拍延迟校准器，确保全部舞台与悬浮歌词单字严丝合缝。 |
| **🎬 79 套一体电影舞台 + 30×8 双层混搭** | 涵盖「狂潮」奔放电影排版、「单字极效」十绝单字奇观、「字形幻变」八套字形级动态排版、「字景相生」四套字景联动场景、「巨字行镜」两套以大字为主角的动态排版、艺术电影排版、防眩晕音乐律动 3D 粒子宇宙，以及 30 套歌词编排层 × 8 套动态材质背景正交混搭；内置 **109 套全模式智能自动搭配导演引擎**（48 首防重滑窗）、33 款内置/自定义歌词字体、暂停 0% GPU 零耗电冻结与移动端 **Perceptual Split-DPR / Thermal DRS** 清晰度温控治理。 |
| **🧩 开放 Mod 框架 v2 & 独立开发者套件** | Windows / Web / Android 全端通用的 `.aurunemod` 与 `.melomod.json` 插件生态；支持 6 大类别 Mod、7 大宿主插槽、15 种零 CSS 声明式 UI 原语、Web Worker 强隔离沙箱、两步权限审核、滑动窗口限流、自动熔断与安全模式一键恢复，配套 MIT 协议独立 `Aurune-Mod-SDK`。 |
| **🌐 多源曲库、立体音乐大脑与桌面融合** | 支持本地无损曲库（FLAC/WAV/ALAC/APE/Opus 等）、Navidrome / OpenSubsonic 私有 NAS 与主流在线音乐服务个人账号对接；内置 3D 立体唱片架、Bento 原位唱词海报墙、全局 `Ctrl + K` 拼音瞬搜、纯本地 SQLite 时光年鉴、带时间戳私密歌曲笔记、AI 听歌副驾 3.0、全球天气地理定位与中文选城、Windows 原生动态歌词壁纸、OBS 开放网关与可选 Merkle 云同步。 |
| **🛡️ 企业级零信任安全与高速更新** | 四端独立发版与四层国内优先容灾下载链路（自建镜像 → 国内代理 → Cloudflare Edge Worker → GitHub Releases）；全链路 **Ed25519 离线验签 + 流式 SHA-256 校验 + HTTP 206 断点续传 + VPN Fake-IP 防误判**；Windows 支持 7.89 MB 文件级差量热更新与 6 项 Electron Security Fuses；Android 支持 API 26/28/35 双签名轮换与 6.68 MB 增量 WebPatch；全平台零捆绑 FFmpeg / mpv。 |

<table>
  <tr>
    <td align="center" width="42%">
      <img src="docs/assets/readme/00-startup-splash.webp" alt="Aurune 黑胶微纹星轨启动页" width="100%" />
      <br />
      <sub><b>Aurune 仪式启动页</b><br />A1 黑胶微纹星轨徽标 · 曜石黑金渐显</sub>
    </td>
    <td align="center" width="58%">
      <img src="docs/assets/readme/01-home-gallery.webp" alt="Aurune 星海画廊主页" width="100%" />
      <br />
      <sub><b>「星海画廊」主页</b><br />暖曜石高定视觉 · 全球开源天气与中文选城 · 唱片画廊 · Mod 小组件插槽</sub>
    </td>
  </tr>
</table>

---

## 🎛️ 二、AAE-4 旗舰声学引擎、DDC-v4 设备校正与 Rust SIMD128 内核

Aurune 完整自研了从**云端 PyTorch 可微 DSP 离线训练**到**客户端 Rust SIMD128 WASM 实时推理**的端到端声学闭环，彻底告别“拉高 EQ 刺耳”“非线性失真底噪”“桌面与手机听感割裂”三大顽疾。

### 2.1 自研 Rust SIMD128 WASM 实时声学内核（`crates/aurune-dsp`）
- **核心下沉架构**：将 AAE-4 完整多段动态压缩、LR4 分频、空间声场、胆机偶次暖色、高频抗齿音、`-1.27 dBTP` 真峰值限幅与 DDC-v4 **512-Tap 最小相位立体声 FIR 卷积**全部使用 Rust 编写并编译为单线程 `wasm32-unknown-unknown` + **SIMD128** 模块（内嵌零网络加载），直接运行在 `AudioWorklet` 音频实时线程中。
- **零拷贝与跨端一致**：启动时通过预编译 `WebAssembly.Module` 零拷贝送入 AudioWorklet（WebKit 环境自动回退兼容路径），实现 **Windows / Web / Android 三端 100% 比特级一致听感**，彻底消除 JS 音频线程 GC 抖动，同时零 NDK/MSVC 交叉编译负担、零 COOP/COEP 封面跨域拦截风险。
- **量化门禁保障**：`crates/aurune-dsp` 内置 6 项原生 Rust 数值测试（LR4 分频平坦度误差 < 0.08 dB、512-Tap FIR 与直接卷积完全一致、超低频严格单声道锁定、极端脉冲与 NaN 永不毒化输出、真峰值永不越顶），并配合 Vitest `m44` 跨语言一致性门禁持续验证。

### 2.2 AAE-4 温润发烧 8 套旗舰音色（Blackwell 96GB · 360 Epoch 重训）
基于 **NVIDIA RTX PRO 6000 Blackwell Server Edition (96GB)**，在 400 段 48 kHz 无损立体声真实乐曲窗口上进行 360 轮多目标心理声学 DDSP 联合优化，每套预设均为 **100% 原创零重名调音** 并强制通过等响度、低互调失真、防齿音与防削波数值门禁：

| 旗舰音效 | 定位标签 | 核心声学架构 | AAE-4 实测客观指标（Blackwell 96GB） |
| --- | --- | --- | --- |
| **Aurune 棱镜母带** | 极微解析 | 4 段向上微细节提亮 + 深度次低音脉冲 + 丝滑空气泛音 + 扩散哈斯声场 | True-Peak `-1.27 dBTP` · 齿音 `-0.79 dB` · IMD `-54.0 dB` · Sub `1.000` |
| **Aurune 穹顶声景** | 三维全景 | 分轨三维对象摆位 + 7.1.4 零梳状穹顶 BRIR + 主唱前中锁焦与物理早反射 | True-Peak `-1.27 dBTP` · 齿音 `-0.83 dB` · IMD `-54.0 dB` · Sub `1.000` |
| **Aurune 极光环游** | 伴奏环绕 | 主唱稳锁正前防眩晕 + 伴奏双声源经双耳 HRTF 沿脑后弧线柔顺环绕 | True-Peak `-1.27 dBTP` · 齿音 `-0.92 dB` · IMD `-54.0 dB` · Sub `1.000` |
| **Aurune 丝绒人声** | 贴耳人声 | 分轨人声提纯 + 顺滑光电压缩 + 伴奏中频动态让位，主唱温润贴耳 | True-Peak `-1.27 dBTP` · 齿音 `-0.99 dB` · IMD `-54.1 dB` · Sub `1.000` |
| **Aurune 音乐厅堂** | 实感厅堂 | 8 路 FDN 物理音乐厅空间卷积 + 底鼓贝斯干脆锁中 + 大厅自然空气包络 | True-Peak `-1.27 dBTP` · 齿音 `-0.89 dB` · IMD `-61.1 dB` · Sub `1.000` |
| **Aurune 净耳参考** | 平衡基准 | 录音室平直参考曲线 + 轻度弱音微解析 + 压缩高频自然泛音重建 | True-Peak `-1.27 dBTP` · 齿音 `-0.53 dB` · IMD `-54.0 dB` · Sub `1.000` |
| **Aurune 极夜护耳** | 深夜护耳 | 精密 BS2B 双耳自然互馈 + 低音量温润补偿 + 2.5–8.5kHz 疲劳带深度柔化 | True-Peak `-1.27 dBTP` · 齿音 `-2.65 dB` · IMD `-57.0 dB` · Sub `1.000` |
| **Aurune 澎湃外放** | 外放增强 | 缺失基频 2/3/4 次虚拟低音谐波合成 + 外放串扰抵消 + 人声抗掩蔽零破音 | True-Peak `-1.27 dBTP` · 齿音 `-0.67 dB` · IMD `-54.0 dB` · Sub `1.000` |

> 全员等响度偏差 `ΔLU ≤ 0.001`，配合快捷键 `B` 即可随时进行**零响度偏差真 A/B 对比**与 **ABX 双盲试听验证**。

### 2.3 DDC-v4 6 类输出设备防刺耳声学校正（6,686 款 AutoEq 实测训练）
采用 **512-Tap（10.67ms @ 48kHz）最小相位立体声 FIR + 10 段 RBJ 参量级联 + 换能器防打底物理保护**，在 4,162 款入耳式耳机与 2,524 款头戴式大耳的实测频响数据上经 120 Epoch 联合标定，**即使在「原声直通」模式下也可独立启用**：

| 设备档位 | 原始频响误差 | DDC-v4 校正后误差 | 误差改善 | 音圈次低频保护 | 单声道相关性 |
| --- | :---: | :---: | :---: | :---: | :---: |
| **入耳式耳机（IEM）** | `1.57 dB` | **`0.97 dB`** | `-0.60 dB` | `21.0 Hz` | `0.828` |
| **头戴式大耳（Over-Ear）** | `1.17 dB` | **`1.13 dB`** | `-0.04 dB` | `18.5 Hz` | `0.856` |
| **笔记本扬声器** | `2.00 dB` | **`0.75 dB`** | `-1.25 dB` | `86.0 Hz` | `0.800` |
| **手机 / 平板外放** | `2.20 dB` | **`1.14 dB`** | `-1.06 dB` | `114.1 Hz` | `0.809` |
| **桌面有源音箱** | `1.89 dB` | **`0.95 dB`** | `-0.93 dB` | `30.0 Hz` | `0.817` |
| **车载音响系统** | `1.30 dB` | **`0.19 dB`** | `-1.11 dB` | `34.0 Hz` | `0.802` |

### 2.4 AuruneStemNet 实时四轨神经分离与开源 GPU 训练套件
- **内置离线实时 4 轨引擎（`AuruneStemNet-v3 Pro`）**：Blackwell 96GB 训练，1.22M 参数 Int8 量化（仅 1.2 MB），运行于独立 Web Worker，无需联网下载大模型即可实时分离 **人声 / 鼓组 / 贝斯 / 伴奏**，驱动 KTV 消人声、纯人声提取、伴奏三维环绕与多轨自由混音，同时保留轻量化人声快速分离回退链。
- **开放全套 Blackwell / H100 训练工程**：
  - AAE-4 温润发烧训练与标定套件：[`tools/aurune-acoustic-trainer/`](./tools/aurune-acoustic-trainer/)（附 Colab Blackwell 一键 Notebook 与标定报告 [`training_report.md`](./tools/aurune-acoustic-trainer/trained-v4/training_report.md)）
  - DDC-v4 物理换能器 FIR 训练套件：[`tools/aurune-ddc-trainer/`](./tools/aurune-ddc-trainer/)（附标定报告 [`ddc_v3_validation_report.md`](./tools/aurune-acoustic-trainer/trained-v4/ddc_v3_validation_report.md)）
  - StemNet-v4 Ultra 复数双路径 4 轨训练套件：[`tools/aurune-stem-trainer/`](./tools/aurune-stem-trainer/)（4,976,664 参数，MUSDB18-HQ 验证集人声 `+7.54 dB` / 鼓组 `+8.40 dB`，详见 [`validation_sdr_v4_report.md`](./tools/aurune-acoustic-trainer/trained-v4/validation_sdr_v4_report.md)；21 MB ONNX 权重遵循轻量主包规范不塞入安装包与差量热更包）。

<table>
  <tr>
    <td align="center" width="54%">
      <img src="docs/assets/readme/32-acoustic-lab-aae2.webp" alt="Aurune 声学实验室 · AAE-4 旗舰声学控制台" width="100%" />
      <br />
      <sub><b>Aurune 声学实验室 · AAE-4 控制台</b><br />8 套温润发烧旗舰预设 + 外置 Mod 预设 · 0–150% 总强度 · 实时双频谱 / 相位 / 真峰值电表 · ABX 盲测</sub>
    </td>
    <td align="center" width="46%">
      <img src="docs/assets/readme/33-acoustic-lab-devices.webp" alt="DDC-v4 6 设备校正与开源 AutoEQ 参量导入" width="100%" />
      <br />
      <sub><b>DDC-v4 6 类设备校正 & AutoEQ 参量导入</b><br />512-Tap 最小相位 FIR + 10 段 RBJ · 6,686 款实测耳机曲线训练 · 支持 .aurunefx v2 配方导入导出</sub>
    </td>
  </tr>
</table>

---

## 🎬 三、沉浸式电影舞台、律动粒子与 True-Sync v2.2 逐字引擎

### 3.1 True-Sync v2.2：完全音节级逐字同步底座
- **全格式真逐字词库 + 跨源自动互补**：原生解析 **AMLL TTML**、酷狗 `KRC`、QQ `QRC`、网易云 `YRC` 与汽水结构化逐字时间戳；本地无损、Navidrome NAS 或普通整行 LRC 曲目缺少逐字数据时，自动按歌名、歌手与时长跨源补齐真逐字并本地持久化缓存。
- **NCC 母带自动校偏 + 离线声学强制对齐**：内置 **NCC 归一化互相关主控偏移校准器**（精准识别并对齐不同母带版本的毫秒级前奏差异，自动拒绝错版曲目），并结合桌面端免 CORS 流式降采样、可选离线 **CTC 音素对齐** 与 **HPSS-Formant-YIN** 声学引擎，将整行歌词精修至音节级时间轴。
- **二阶 PLL 锁相声学时钟 + 击拍校准**：内置二阶锁相环平滑过滤 120Hz IPC 阶梯抖动（稳态误差 < 5ms），实时扣除 `AudioContext.outputLatency` 与 DSP 链路群延迟，并在「设置 → True-Sync」与工具菜单提供 `±10ms / ±50ms / ±200ms` 精细偏移与 **4 次击拍延迟校准器**。
- **一源全端驱动**：79 套一体电影舞台、30×8 双层混搭舞台、120fps 桌面悬浮歌词、全景黑胶歌词与透明通道视频导出全部共享同一黄金逐字时间轴。

### 3.2 79 套一体电影舞台 + 30×8 双层混搭 + 防眩晕律动粒子
- **「狂潮 · Kinetic Unleashed」电影排版系列（8 套）**：巨构狂想、流金潮壁、星图测绘、暴走巨屏、重锤诗塔、裂幕分镜、穹壁飞镜、狂飙泼彩，内置 60 组合防重复编舞矩阵与长短音感知演绎。
- **「单字极效 · Glyph-FX 十绝」单字奇观系列（10 套）**：笔锋流火（Zhang-Suen 逐笔骨架书写）、居合斩字、雷弧跃字、碎晶聚字、炽焰燃字、千镜叠字、幻影疾字、光栅织字、星尘铸字、狂草炸墨。
- **「字形幻变 · Glyph Metamorphosis」字形级动态排版系列（8 套）**：一字一镜、弹性满版、字场相变、鼓胀珠光、万针指字、百变活字、万字成字、千针绣字；全部由真实字形轮廓与逐字时间轴实时计算，节奏按词组推进：整屏内容至少停留 1.2 秒，一句歌词只用一套配色，适合长时间观看。
- **「字景相生 · Living Scenes」字景联动系列（4 套）**：枝头生字、水彩留白、一字一站、池影漾字；每个字都会牵动背景（催开花枝、洇开颜料、点亮车站、荡开水纹），背景也反过来托起、遮住或弯折文字，四套各有独立的色彩与构图。
- **「百变活字 · Movable Type」整词动态排版系列（8 套）**：贴纸乐园、过山飞字、积木顶字、焦外夜语、复古彩轨、切片合字、热血漫格、慢页诗刊；与同源的「百变活字」一样，每句歌词都换一种排版，每个词按自己的方式入场，唱到时放大发亮，换句像 MV 转场；八套的构图、动法与配色互不相同，镜头和背景始终在动。
- **全场景字景联动**：原有舞台同样逐套重做——14 套 3D 舞台各有自己的天幕（沙丘落日、雪岭极光、月下潮面、等高线地形等），单字与狂潮系列各有独立场景（竹林、冰洞、熔岩河、银河、海图、花砖等）；唱到的字会点亮或牵动身旁的景物，快歌不闪烁、不堆叠，背景退后一步，歌词始终清晰。
- **防眩晕音乐节拍律动粒子宇宙**：音频分析节点前置于主音量推子之前并引入去直流节拍通量通道，自动适配桌面端 2048 FFT 与移动端 512 FFT 真实频段映射，彻底消除相位回弹闪烁与远景缩放眩晕感，无论低音量还是高响度曲目均随鼓点与旋律柔和起伏。
- **艺术影院、双层正交混搭与智能导演**：涵盖点阵穹廊、黑洞吸积盘、三体星轨、丝绸黑胶等数十套一体舞台，以及 **30 套歌词编排层 × 8 套动态材质背景** 自由混搭；内置 **109 套舞台自动搭配导演引擎**（48 首防重滑窗）、33 款内置与自定义歌词字体、暂停瞬间 **0% GPU 彻底冻结**、无独显轻薄本性能挡位，以及移动端 **Perceptual Split-DPR & Thermal DRS** 清晰度温控治理。

<table>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/36-v29-monolith-atlas.webp" alt="巨构狂想电影排版舞台" width="100%" />
      <br />
      <sub><b>巨构狂想</b><br />90° 建筑迷宫互锁 · RGB 色散 · 测绘 HUD</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/37-v29-split-shutter.webp" alt="裂幕分镜电影排版舞台" width="100%" />
      <br />
      <sub><b>裂幕分镜</b><br />倾斜刀线分镜 · 跨格单字双极反色劈裂</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/39-v28-katana-slice.webp" alt="居合斩字单字极效舞台" width="100%" />
      <br />
      <sub><b>居合斩字</b><br />单字 8 片斜切裂片 · 冰白双刀芒斜劈</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/40-v28-molten-burn.webp" alt="炽焰燃字单字极效舞台" width="100%" />
      <br />
      <sub><b>炽焰燃字</b><br />笔画内部动态熔岩烧透 · 螺旋升腾火星</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/41-v28-stardust-forge.webp" alt="星尘铸字单字极效舞台" width="100%" />
      <br />
      <sub><b>星尘铸字</b><br />轮廓星云磁吸坍缩铸字 · 跨句星河飞渡</sub>
    </td>
  </tr>
</table>

### 3.3 立体音乐大脑、AI 副驾、全球天气与桌面深度融合
- **沉浸听音与声景白噪**：HRTF 四轨雷达排座、5 套物理声学沉浸舱、4 套 Spatial IR 混响、5 层程序化自然声景白噪与 10 段参量均衡器。
- **立体音乐大脑 & AI 副驾 3.0**：3D 立体唱片架、Bento 原位唱词海报墙、每日智能推荐、全局命令面板（`Ctrl + K` 拼音首字母瞬搜）、4 档在线音质、队列自由重排与随机播放去重、全平台封面自动补全；内置离线中文声学规则副驾并兼容自定义大模型 API。
- **全球天气地理定位与时光年鉴**：基于开源 Open-Meteo 的全球天气同步与简体中文城市检索，定位默认关闭、完全隐私可控；提供纯本地 SQLite 听歌年鉴、静态歌词海报卡、带时间戳私密歌曲笔记、Windows 原生动态歌词桌面壁纸（全屏游戏自动归零 GPU）、OBS 开放舞台网关与可选自托管 Merkle 云同步。

<table>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/04-mix-sundial-immersive.webp" alt="活字日晷 × 漫迹" width="100%" />
      <br />
      <sub><b>双层混搭 · 活字日晷 × 漫迹</b></sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/05-mix-acoustic-lathe.webp" alt="声纹年轮 × 星野" width="100%" />
      <br />
      <sub><b>双层混搭 · 声纹年轮 × 星野</b></sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/02-stage-blackhole.webp" alt="3D 黑洞吸积盘舞台" width="100%" />
      <br />
      <sub><b>3D 粒子 · 黑洞吸积盘</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/10-library-3d-shelf.webp" alt="音乐大脑 3D 立体唱片架" width="100%" />
      <br />
      <sub><b>音乐大脑 · 3D 立体唱片架</b></sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/11-ai-copilot.webp" alt="AI 听歌副驾 3.0" width="100%" />
      <br />
      <sub><b>AI 听歌副驾 3.0</b></sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/30-desktop-wallpaper-panel.webp" alt="Windows 动态歌词桌面壁纸" width="100%" />
      <br />
      <sub><b>Windows 原生动态歌词壁纸</b></sub>
    </td>
  </tr>
</table>

---

## 📱 四、Windows / Android / Web / macOS 全平台矩阵

遵循四端独立发版与独立清单原则，各平台互不阻塞迭代与热修，同时共享同一套核心声学、同步与视觉引擎：

| 平台 | 当前版本 | 核心技术栈 | 平台专属原生能力 |
| --- | --- | --- | --- |
| **Windows 10/11 (x64)** | **`Beta v3.4.7`** | Electron 45 + React 19 + Rust SIMD128 WASM + SQLite WAL + `koffi` FFI | AAE-4 + DDC-v4 + StemNet-v3 Pro、True-Sync v2.2 完整音节级同步、暖曜石 Studio 播控条与 120Hz 动效、社区共创「逐字追镜 v2」（`@clean1215`）等 79+30×8 舞台、原生动态歌词桌面壁纸、任务栏进度挂件、120fps 悬浮歌词、OBS Stage 网关、可选本机 mpv WASAPI Hi-Fi、6 项 Electron Security Fuses 硬加固、8.40 MB 文件级差量热更新与 3.11 MB Aurune Lite 单文件壳体 |
| **Android (arm64-v8a)** | **`Beta v2.4.7`**<br />(`versionCode 20407`) | Capacitor 7 + Kotlin 原生插件 + Rust SIMD128 WASM + 原生 WebAudio | 暖曜石紧凑悬浮 Mini 播控条与横竖屏自适应、刘海屏全出血沉浸与微距 HUD、3K 平板像素预算与 VSync 抗抖动锁帧、250ms 量化时钟防回弹、AAE-4 + DDC-v4 统一听感、True-Sync v2.2、79+30×8 套舞台（含「逐字追镜 v2」）与 33 款字体、系统媒体通知/锁屏/悬浮歌词、隐私同意门禁、常量时间本地流媒体鉴权、API 26/28/35 双签名轮换无缝覆盖、`direct`（7.18 MB WebPatch 热更 + 全 6 类 Mod）与 `store`（商店合规纯声明式 Mod）双渠道 |
| **Web / PWA** | **`Beta v3.4.7`** | React 19 + Rust SIMD128 WASM + IndexedDB + Service Worker PWA | **[GitHub Pages 在线免装直开](https://moyan-jy.github.io/Aurune/)**、支持本地音频拖拽、AAE-4 + DDC-v4 + StemNet-v3 Pro、True-Sync v2.2、全套电影舞台与 30×8 混搭、移动网页竖/横屏紧凑 Mini 播控条与全 6 类 Mod 沙箱；另提供自托管 `apps/web-server` 安全伴生服务端 |
| **macOS (arm64 / x64)** | 独立发布流水线 | Electron 45 + Apple Silicon / Intel 双架构构建 + 离线 Ed25519 签发 | 完整独立的 `manifest-mac.json/.sig`、`.dmg` / `.zip` / `app_patch` 打包脚本、Apple Developer 签名公证与 GitHub Actions 流水线（详见 [`docs/macos-build-guide.md`](./docs/macos-build-guide.md)） |

<table>
  <tr>
    <td align="center" width="32%">
      <img src="docs/assets/readme/34-android-home.webp" alt="Aurune Android 手机竖屏主页" width="100%" />
      <br />
      <sub><b>Android 手机端 · 暖曜石主页</b><br />紧凑悬浮 Mini 播控条 · 全球天气与隐私开关 · 唱片画廊</sub>
    </td>
    <td align="center" width="68%">
      <img src="docs/assets/readme/35-android-stage.webp" alt="Aurune Android 横屏影院舞台" width="100%" />
      <br />
      <sub><b>Android 平板 / 横屏影院舞台</b><br />AAE-4 + DDC-v4 统一听感 · 刘海屏全出血沉浸 · Perceptual Split-DPR · True-Sync v2.2</sub>
    </td>
  </tr>
</table>

---

## 🧩 五、Aurune Mod Framework v2 & 开发者生态

> **写给第三方开发者与插件作者**：Aurune 内置 **Aurune Mod Framework v2（`schemaVersion: 2`）**，并在仓库根目录提供零依赖独立开发者套件 **[`Aurune-Mod-SDK/`](./Aurune-Mod-SDK/)**（MIT 协议）。5 分钟即可开发出 **Windows / Web / Android 全端通用、原生契合暖曜石与液态玻璃界面的全类别 Mod**。

### 5.1 支持 6 大类别 Mod（单文件 `.melomod.json` + 标准归档 `.aurunemod`）

| Mod 类别 | 能力说明 | UI 与宿主自动融合方式 |
| --- | --- | --- |
| **🎨 主题与视觉舞台** (`stage_theme`) | 自定义 `--mh-*` 玻璃材质变量、全局主题强调色与舞台粒子调参（零脚本） | 启用即实时注入根样式变量，禁用或开启安全模式自动精准还原 |
| **🪟 界面组件与工具** (`ui_extension`) | 自由扩展主页小组件、底栏工具弹窗、歌曲快捷区、独立导航页、歌词创作区与设置卡片 | **声明式 UI Schema**：不写一行 CSS，宿主自动以原生玻璃材质与强调色渲染并适配桌面与手机 |
| **🎛️ 声学与音效预设** (`audio_fx`) | 零脚本或动态向 AAE-4 声学实验室注册自定义均衡器、空间与胆机母带参数 | 自动呈现在「声学实验室 → 外置 Mod 声学预设」区，一键套用并参与实时频谱与等响度监测 |
| **📝 歌词与元数据扩展** (`lyric_extension`) | 接入第三方公开歌词源或自定义译文处理器 | 自动接入播放器歌词加载回退链，返回标准 LRC/逐字即直接驱动 2D/3D 电影舞台 |
| **⚡ 播放联动自动化** (`automation`) | 监听 `track:changed`、`playback:state`、`config:changed`，实现番茄钟、听歌仪式与状态联动 | 运行于独立沙箱后台，通过受控 API 控制播放与读写隔离 KV |
| **🌐 数据源与歌单扩展** (`source_provider`) | 接入自定义公开清单、私有接口或外部曲目检索 | 安装后在曲库侧栏自动浮现「扩展 Mod 数据源」检索面板（未安装时零占位） |

### 5.2 零 CSS 声明式 UI + 7 大宿主插槽 + 强隔离沙箱
- **7 大标准插槽**：`home.widget`、`player.tools`、`track.context_menu`、`nav.page`、`lyric.tab`、`settings.section`、`stage.canvas`；提供 15 种声明式原语与 `settingsSchema` 自动表单。
- **Web Worker 强隔离与纵深熔断**：禁止直接网络与存储访问、零 DOM / Node.js / 凭据接触；导入前强制两步权限审核弹窗；HTTPS 精确域名白名单防 SSRF、滑动窗口限流（RPC ≤ 80/s）、5 秒超时看门狗、3 次异常自动熔断与一键「安全模式」；Android 商店渠道自动收敛为纯声明式 Mod。

### 5.3 快速上手与 5 个官方示例 Mod

```bash
cd Aurune-Mod-SDK
node bin/aurune-mod.mjs init my-first-widget --category ui_extension --dir ./my-first-widget
node bin/aurune-mod.mjs validate ./my-first-widget
node bin/aurune-mod.mjs pack ./my-first-widget -o ./my-first-widget.aurunemod
```

| 示例 Mod（[`Aurune-Mod-SDK/examples/`](./Aurune-Mod-SDK/examples/)） | 文件格式 | 演示能力 |
| --- | --- | --- |
| `01-midnight-amber-theme` | `.melomod.json` | 零脚本 `stage_theme` 配色与舞台粒子调参 |
| `02-focus-pomodoro-widget` | `.aurunemod` | `home.widget` + `player.tools` 双插槽番茄钟、隔离 KV 与到点暂停自动化 |
| `03-warm-vinyl-audio-fx` | `.melomod.json` | 零脚本向 AAE-4 声学实验室注册「黑胶暖韵母带」与「深夜书房近场」预设 |
| `04-custom-lyric-source-provider` | `.aurunemod` | 白名单 HTTPS（`lrclib.net`）歌词检索、`source_provider` 与独立 `nav.page` 扩展页 |
| `05-musicdl-source-bridge` | `.aurunemod` | 外置多源桥接适配器示例，演示曲目检索、可配置服务地址与流媒体回退 |

> 📖 完整开发手册：[`Aurune-Mod-SDK/README.md`](./Aurune-Mod-SDK/README.md) · UI 组件全图谱：[`Aurune-Mod-SDK/DOCS-UI-SCHEMA.md`](./Aurune-Mod-SDK/DOCS-UI-SCHEMA.md) · TypeScript 类型定义：[`@aurune/mod-sdk`](./Aurune-Mod-SDK/packages/mod-sdk/index.d.ts)

---

## 📦 六、下载安装、四层容灾镜像与 Ed25519 安全更新

- **官方开源发布页（全球线路 + Ed25519 签名 + SHA-256）**：**[GitHub Releases 最新正式发布页](https://github.com/MoYan-JY/Aurune/releases/latest)**
- **国内高速分流（蓝奏云）**：**[点击进入下载目录](https://moyan-jy.lanzoul.com/b01jtlz4qh)** · 提取密码：**`Aurune`**
- **网页端免安装直开**：**[Aurune 网页在线版（GitHub Pages）](https://moyan-jy.github.io/Aurune/)**

| 平台 | 分发形态 | 文件名 | 大小与说明 |
| --- | --- | --- | --- |
| **Windows x64** | **标准安装版（推荐）** | `Aurune-Setup-Beta-v3.4.7.exe` | 126.30 MB · 白名单安全卸载（零误删），支持应用内 8.40 MB 文件级差量热更新 |
| **Windows x64** | **绿色解压版** | `Aurune-Beta-v3.4.7-Windows-Portable.zip` | 157.04 MB · 解压即用，目录可写时支持应用内 8.40 MB 差量热更新 |
| **Windows x64** | **单文件便携版** | `Aurune-Beta-v3.4.7-Portable.exe` | 114.74 MB · 单文件随身携带，支持应用内全量原子升级 |
| **Windows x64** | **轻量单文件壳（Lite）** | `Aurune-Lite-Beta-v3.4.7.exe` | 3.11 MB · 固定 Origin 本地服务 + 真 RFC 8032 Ed25519 防降级签名热更 |
| **Windows x64** | **文件级差量热更包** | `Aurune-AppPatch-Beta-v3.4.7.zip` | 8.40 MB · 仅含应用代码层（剔除 `.map`），逐文件比对哈希零冗余写入，异常全量回滚 |
| **Android arm64** | **官网直装版（推荐）** | `Aurune-Android-Beta-v2.4.7-direct-arm64-v8a.apk` | 12.43 MB · API 26/28/35 双签名轮换无缝覆盖，支持全 6 类 Mod 与应用内自动更新 |
| **Android arm64** | **商店合规版** | `Aurune-Android-Beta-v2.4.7-store-arm64-v8a.apk` | 12.43 MB · 编译期严格剔除 APK 自安装权限，收敛为纯声明式 Mod |
| **Android arm64** | **Web 增量热更包** | `Aurune-Android-Beta-v2.4.7-web-patch.zip` | 7.18 MB · v2.3.8 / v2.3.9 / v2.4.0 / v2.4.1 / v2.4.2 / v2.4.3 / v2.4.4 / v2.4.5 / v2.4.6 用户直接在应用内完成秒级增量热更，无需重装整包 |

### 四层容灾高速更新管线
所有桌面与移动客户端均内置 **四层国内优先容灾路由**（`aurune.pages.dev/dl` 自建主站 → `gh-proxy.org` 国内镜像 → `dl.moyan-aurune.workers.dev` Cloudflare 边缘节点 → GitHub Releases 官方源），支持 **HTTP 206 断点续传、卡顿自动切源、VPN Fake-IP 安全 DNS 识别**，并强制通过**客户端内置 Ed25519 公钥验签 + 流式 SHA-256 校验**（未通过签名的清单直接拒绝，校验失败立刻销毁 `.part` 临时文件）。

---

## 🛡️ 七、纵深安全架构与隐私合规设计

- **离线签名与密钥隔离**：四端共用离线 Ed25519 私钥签发 `.sig` 签名文件，私钥严格存放于仓库外部离线目录（永不入库、永不上传 CI Secrets）；正式构建禁止通过环境变量覆写客户端内置公钥。
- **Electron 6 项硬加固熔丝**：打包阶段对 `Aurune.exe` 自动翻转并校验 6 项 Electron Security Fuses——强制开启 `EnableEmbeddedAsarIntegrityValidation`、`OnlyLoadAppFromAsar`、`EnableCookieEncryption`，禁用 `RunAsNode`、`EnableNodeOptionsEnvironmentVariable` 与 `EnableNodeCliInspectArguments`。
- **IPC 权限最小化与防 SSRF / OOM**：
  - 视频导出与 PNG 截图保存彻底收口为原生系统保存对话框路径（禁止渲染层传入任意路径），并施加 512 MB / 32 MB 体积封顶与 PNG 8 字节文件头魔数校验；
  - 远端音频与人声下载通道实施请求前与重定向后双阶段公网 HTTPS 防 SSRF 校验及 65 MB 流式防 OOM 限额；
  - 升级前自动执行 WAL 安全的 SQLite 一次性数据库快照（`aurune-before-3.4.7.db`），NSIS 卸载严格采用生成白名单，零递归误删用户目录。
- **Web 服务端与浏览器沙箱**：`apps/web-server` 全量注入 `nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、SVG 响应强制 `default-src 'none'; sandbox`、流媒体 `Content-Type` 白名单与受信任代理头检查；渲染层启用严格 CSP（锁定 `object-src 'none'`、`base-uri 'self'`、`form-action 'self'`，零 `unsafe-eval`）。
- **隐私优先与零捆绑红线**：零后台遥测上传、地理定位默认关闭且由用户显式开关控制、Android 首次启动内置隐私同意门禁与本地流媒体常量时间令牌校验；全平台严格零捆绑 FFmpeg / mpv 可执行程序。

---

## 🛠️ 八、开发者工程指南：架构、本地开发、测试与 GPU 训练

Aurune 采用模块化 **pnpm + Rust Cargo Monorepo** 架构，将声学 DSP（Rust WASM）、True-Sync 同步引擎、桌面分域 IPC、切片化状态管理、Mod 沙箱运行时与跨平台桥接层彻底解耦。

### 8.1 分层架构总览

```mermaid
flowchart TB
    subgraph Apps["四端宿主应用 (apps/)"]
        Renderer["apps/renderer<br/>React 19 · Three.js · 暖曜石 UI & 120Hz 动效<br/>True-Sync v2.2 · 79+30 舞台 · AAE-4 · ModUiRenderer<br/>stores/slices & components/scene-panel"]
        Desktop["apps/desktop<br/>Electron 45 · 5 大分域 IPC (src/ipc/)<br/>6 项 Security Fuses · koffi · Ed25519 Updater"]
        Android["apps/android<br/>Capacitor 7 · Kotlin 原生插件<br/>双签名轮换 · 隐私门禁 & 常量时间流服务"]
        Core["apps/core-service & apps/web-server<br/>SQLite WAL · 免 CORS 声学对齐 · Stage 网关<br/>安全伴生 Web 服务 (SVG 沙箱 / 响应头加固)"]
    end

    subgraph RustCore["Rust 实时声学内核 (crates/)"]
        DSP["crates/aurune-dsp<br/>Rust → 单线程 SIMD128 WASM<br/>AAE-4 完整管线 + DDC-v4 512-Tap 最小相位 FIR"]
    end

    subgraph Packages["共享核心包 (packages/)"]
        Shared["@meloharbor/shared<br/>AMLL/KRC/QRC/YRC 编解码 · AAE-4/DDC-v4 标定表<br/>全模式自动导演 · Mod v1/v2 校验器"]
        ModRT["@meloharbor/mod-runtime<br/>Web Worker 沙箱 · JSON-RPC · 速率限流 · 熔断"]
        Bridges["web-bridge · android-bridge · library · providers<br/>audio-analysis · ai-dj · sync-protocol"]
    end

    subgraph Ecosystem["外部生态与 Blackwell GPU 训练套件"]
        SDK["Aurune-Mod-SDK/<br/>@aurune/mod-sdk · 零依赖 CLI · 5 个示例 Mod"]
        Trainer["tools/aurune-*-trainer/<br/>PyTorch Blackwell/H100 DDSP 训练<br/>AAE-4 · DDC-v4 (6686 AutoEq) · StemNet-v4 Ultra"]
    end

    DSP -. 编译内嵌 SIMD128 WASM .-> Renderer
    Renderer <--> Desktop & Android & Core
    Renderer --> ModRT --> Shared
    Desktop & Core --> Bridges --> Shared
    SDK -. 产出 .aurunemod / .melomod.json .-> Desktop & Renderer
    Trainer -. 导出标定参数 & 量化权重 .-> Renderer & Shared
```

### 8.2 仓库目录速览

```text
├── crates/
│   └── aurune-dsp/                # Rust SIMD128 WASM 实时声学内核（AAE-4 + DDC-v4 512-Tap FIR）
├── Aurune-Mod-SDK/                # 独立第三方 Mod 开发者套件（MIT 协议：类型定义、CLI、文档与 5 个示例 Mod）
├── apps/
│   ├── renderer/                  # 三端共用前端 UI、暖曜石样式、stores/slices、scene-panel、79+30 舞台、AAE-4
│   ├── desktop/                   # Electron 45 主进程、分域 src/ipc/、安全更新、Fuses 加固与 Mod 管理
│   ├── android/                   # Capacitor 7 + Kotlin 原生插件（direct / store 双渠道）
│   ├── core-service/              # 本地 SQLite WAL 服务、免 CORS 声学对齐与 Stage 网关
│   ├── web-server/                # 安全加固的可选伴生 Web 服务端
│   └── lite-shell/                # Aurune Lite C# 原生壳体（固定 Origin + RFC 8032 Ed25519 更新器）
├── packages/
│   ├── shared/                    # 全仓类型、AAE-4/DDC-v4 标定数据、真逐字编解码、自动导演、Mod 校验器
│   ├── mod-runtime/               # 跨端 Web Worker Mod 沙箱运行时与 6 大能力注册表
│   ├── web-bridge/ · android-bridge/ · library/ · providers/ · audio-analysis/ · ai-dj/ · sync-protocol/
├── scripts/                       # Rust WASM 编译、Windows/macOS/Android/Lite 打包、Ed25519 签发与许可聚合
├── tests/
│   ├── unit/                      # 60 套 Vitest 自动化单元测试（494 项断言，覆盖声学、同步、更新与安全红队）
│   └── e2e/                       # 5 套端到端自动化验证（Desktop Electron、Web、Android 移动全按钮、声学实验室）
├── docs/                          # 构建与部署指南（Android / macOS / Web）及 README 视觉资产
└── tools/                         # Blackwell/H100 PyTorch 训练套件（AAE-4、DDC-v4、StemNet-v4）与边缘镜像 Worker
```

### 8.3 本地开发、全量测试与发版命令

- **环境要求**：Node.js `>= 20.x`（推荐 Node 22 LTS）、pnpm `>= 9.x`；编译 Rust WASM 需 Rust 工具链 + `wasm32-unknown-unknown` 目标；Android 编译需 JDK 21 + Gradle 8.11 + Android SDK；声学模型重训可选 Python 3.10+ & PyTorch CUDA。

```bash
# 1. 安装依赖
pnpm install

# 2. 编译并测试 Rust SIMD128 WASM 声学内核（6 项原生 DSP 门禁）
cargo test --manifest-path crates/aurune-dsp/Cargo.toml
pnpm build:dsp-wasm

# 3. 全量构建（workspace 全部包 + core-service + desktop + renderer）
pnpm build

# 4. 全仓类型检查、60 套单元测试（494 用例）与端到端 E2E 测试
pnpm typecheck
pnpm test
pnpm test:e2e

# 5. 启动桌面开发 / 构建 Web / 构建 Android 前端 / 构建伴生 Web 服务
pnpm dev
pnpm build:web
pnpm build:android:web
pnpm build:web-server

# 6. 正式发版打包（Windows 三轨 + AppPatch / Lite 壳体 / Android 双渠道双签名轮换）
pnpm license:generate
pnpm build:lite-exe
pnpm pack:win
pnpm pack:android

# 7. 校验与打包第三方自定义 Mod
node Aurune-Mod-SDK/bin/aurune-mod.mjs validate Aurune-Mod-SDK/examples/02-focus-pomodoro-widget
node Aurune-Mod-SDK/bin/aurune-mod.mjs pack Aurune-Mod-SDK/examples/02-focus-pomodoro-widget -o demo.aurunemod
```

> 📖 平台专项构建文档：[Android 构建指南](./docs/android-build-guide.md) · [macOS 双架构构建与公证指南](./docs/macos-build-guide.md) · [Web 部署指南](./docs/web-deploy-guide.md)

### 8.4 常用快捷键（桌面 / 网页端）

| 快捷键 | 功能说明 |
| --- | --- |
| `Space` | 全局播放 / 暂停 |
| `B` | **声学实验室零延迟等响度 A/B 对比（原声直通 ↔ 当前 AAE-4 音效）** |
| `Ctrl + K` | 全局命令搜索栏（歌名 / 歌手 / 专辑 / 拼音首字母） |
| `F` | 舞台折叠 / 展开控制坞 |
| `R` / `N` | 单句复读当前歌词 / 记录带时间戳的私密歌曲笔记 |
| `F11` / `Esc` | 全屏沉浸切换 / 逐级关闭弹窗与抽屉 |
| `Ctrl + Alt + W` | 全局秒退 Windows 原生动态歌词桌面壁纸 |

---

## ⚖️ 九、开源许可协议与合规声明

本项目依据 **[GNU General Public License v3.0 (GPL-3.0-only)](./LICENSE)** 开源发布（Copyright © 2026 青岛萬视工坊传媒工作室 · 作者：**MoYan**）。

- **Copyleft 条款**：您可以依据 GPL-3.0 协议自由使用、学习、修改与再分发本项目；任何修改或衍生分发均须保留本协议、标注修改说明，并以相同的 **GPL-3.0** 协议公开对应源代码（详阅 [NOTICE](./NOTICE)）。
- **第三方依赖许可**：全部运行时第三方依赖（MIT / Apache-2.0 / ISC 等 GPL-3.0 兼容协议）及 `aurune-dsp` 声明汇总于 **[THIRD-PARTY-LICENSES.txt](./THIRD-PARTY-LICENSES.txt)** 并随安装包分发；`Aurune-Mod-SDK` 采用宽松 **MIT** 协议，方便社区开发者自由创作与分发 Mod。
- **外部工具零捆绑红线**：`FFmpeg` 与 `mpv` 严禁且未随任何安装包打包分发，仅在用户本机已安装时通过外部进程按需调用。
- **社区共创鸣谢**：特别感谢 **[@clean1215](https://github.com/clean1215)** 共同创作并贡献 3D 动态歌词舞台引擎 **「逐字追镜 v2（`lyric_tracking_type`）」**。
- **AI 协作鸣谢**：感谢 **Gemini**（Google）、**GPT / Codex**（OpenAI）与 **Claude**（Anthropic）在项目开发过程中提供的协作。
- **无担保与第三方免责**：本软件按“原样”（AS IS）提供，不附带任何明示或默示担保；第三方流媒体平台名称与商标仅用于说明个人账号兼容能力，归各自权利人所有。详情请参阅 **[DISCLAIMER.md](./DISCLAIMER.md)**。

---

<div align="center">
  <sub>Copyright © 2026 青岛萬视工坊传媒工作室 · 作者：<b>MoYan</b> · GPL-3.0-only<br />欢迎开发者基于 <b>Aurune-Mod-SDK</b> 与 <b>crates/aurune-dsp</b> 共建开源生态，如果 <b>Aurune</b> 帮到了你，欢迎点亮右上角的 ⭐ <b>Star</b>！</sub>
</div>
