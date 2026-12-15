<div align="center">

<img src="docs/assets/readme/brand-banner.svg" alt="Aurune — True-Sync 真逐字 · 61+29 套电影舞台 · AAE-2.1 声学引擎 · 开放 Mod 框架 v2" width="100%" />

<br />
<br />

[![Latest Release](https://img.shields.io/github/v/release/MoYan-JY/Aurune?include_prereleases&label=Latest%20Release&color=e6c37a&style=flat-square)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Windows](https://img.shields.io/badge/Windows%2010%2F11-Beta%20v3.3.6-0f172a?style=flat-square&logo=windows11&logoColor=e6c37a)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Android](https://img.shields.io/badge/Android%20arm64-Beta%20v2.3.6-0f172a?style=flat-square&logo=android&logoColor=3ddc84)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Web PWA](https://img.shields.io/badge/Web%20%2F%20PWA-Beta%20v3.3.6-0f172a?style=flat-square&logo=googlechrome&logoColor=facc15)](https://moyan-jy.github.io/Aurune/)
[![Stages](https://img.shields.io/badge/Stages-61%20Presets%20%2B%2029%C3%978%20Mix-ec4899?style=flat-square)](#-二沉浸式电影舞台与-true-sync-逐字引擎)
[![Mod SDK v2](https://img.shields.io/badge/Mod%20Framework-v2.1%20SDK-7c3aed?style=flat-square)](./Aurune-Mod-SDK/README.md)
[![Unit Tests](https://img.shields.io/badge/Vitest-455%20Passed-10b981?style=flat-square)](#-七开发者工程指南架构本地开发与测试)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0--only-2563eb?style=flat-square)](./LICENSE)

<p align="center">
  <a href="https://moyan-jy.lanzoul.com/b01jtlz4qh"><img src="https://img.shields.io/badge/%E5%9B%BD%E5%86%85%E9%AB%98%E9%80%9F%E4%B8%8B%E8%BD%BD-%E8%93%9D%E5%A5%8F%E4%BA%91%20%7C%20%E5%AF%86%E7%A0%81%20Aurune-16a34a?style=flat-square" alt="蓝奏云高速下载" /></a>
  <img src="https://img.shields.io/badge/%E7%BD%91%E6%98%93%E4%BA%91%E9%9F%B3%E4%B9%90-c8102e?style=flat-square" alt="网易云音乐" />
  <img src="https://img.shields.io/badge/QQ%20%E9%9F%B3%E4%B9%90-12a150?style=flat-square" alt="QQ 音乐" />
  <img src="https://img.shields.io/badge/%E9%85%B7%E7%8B%97%E9%9F%B3%E4%B9%90-1e78e6?style=flat-square" alt="酷狗音乐" />
  <img src="https://img.shields.io/badge/%E6%B1%BD%E6%B0%B4%E9%9F%B3%E4%B9%90-00a896?style=flat-square" alt="汽水音乐" />
  <img src="https://img.shields.io/badge/Navidrome%20NAS-7c3aed?style=flat-square" alt="Navidrome NAS" />
</p>

<br />

**Aurune** 是一款覆盖 **Windows 桌面端、Android 手机/平板端与 Web 端** 的**全平台沉浸式无损音乐播放器、电影级逐字视觉舞台引擎、AAE-2.1 旗舰声学实验室与开放式 Mod 扩展平台**。<br />
依据 **[GNU GPL v3.0](./LICENSE)** 协议完整开源，坚持本地优先、隐私授权可控与全链路 Ed25519 安全验签。

[✨ 产品全景](#-一产品全景与核心特性) ·
[🎬 视觉舞台与 True-Sync](#-二沉浸式电影舞台与-true-sync-逐字引擎) ·
[🎛️ AAE-2 声学与 AI 分轨](#-三aae-21-旗舰声学引擎与-aurunevocalnet-v2) ·
[📱 全平台矩阵](#-四windows--android--web-三端全平台矩阵) ·
[🧩 开放 Mod 生态](#-五aurune-mod-framework-v2--开发者生态) ·
[📦 下载与更新](#-六下载安装与-ed25519-安全高速更新) ·
[🛠️ 开发者指南](#-七开发者工程指南架构本地开发与测试) ·
[⚖️ 开源合规](#-八开源许可协议与合规声明)

</div>

---

## ✨ 一、产品全景与核心特性

| 能力模块 | 核心特性 |
| --- | --- |
| **🪟 Liquid Glass 4.0 界面** | 全局统一液态玻璃光学材质与动态封面取色；加宽底部播放栏支持实时拖拽定位；常用舞台控制收拢至单一「工具」弹出菜单，桌面与移动端横屏均支持自动隐藏进入纯画沉浸态。 |
| **⏱️ True-Sync 逐字同步引擎** | 支持全平台 KRC / QRC / YRC / 汽水真逐字词库解码、跨源真逐字自动互补缓存、5ms 音素级声学强制对齐、硬件级入耳声学时钟（扣除 `outputLatency`）与 4 次击拍延迟校准，全模式单字严格对齐人声。 |
| **🎬 61 套一体舞台 + 29×8 双层混搭** | 涵盖「狂潮十幕」奔放电影排版、「单字极效」单字本体奇观、艺术电影排版、3D 粒子宇宙，以及 29 套歌词编排层 × 8 套动态材质背景；内置 **全模式智能自动搭配导演引擎**（90 舞台 48 首防重滑窗）、33 款歌词字体与暂停 0% GPU 零耗电冻结。 |
| **🎛️ AAE-2.1 旗舰声学引擎** | 6 级母带声学引擎 + 6 大自研音效（穹顶全景 / 监听参考 / 巨场影院 X / 脉冲母带 / 极夜监听 / 澎湃外放）；桌面/Web 采用 64-bit AudioWorklet（4× 真峰值 `-1.0 dBTP` 零削波），Android 采用原生 C++ WebAudio 硬件加速链；支持实时双频谱、等响度 A/B、6 设备补偿、AutoEQ、`.aurunefx` 与外置 Mod 预设。 |
| **🎙️ AuruneVocalNet-v2 AI 分轨** | 内置 106K Int8 轻量化神经网络人声分离权重（RTX CUDA 离线训练，纯本地零下载运行），一键切换原曲 / KTV 消人声 / 纯人声 / 鼓贝斯扒谱，支持 ±6 半音保调变速。 |
| **🧩 开放 Mod 框架 v2** | 全端通用 `.aurunemod` / `.melomod.json` 插件沙箱，支持 6 大类别 Mod、Liquid Glass 4.0 声明式 UI、权限审核弹窗、安全模式一键熔断与独立 `Aurune-Mod-SDK` 开发者套件。 |
| **🌐 多源聚合与立体音乐大脑** | 原生支持本地无损曲库、Navidrome / OpenSubsonic 私有 NAS 与主流在线音乐服务个人账号对接；内置 3D 立体唱片架、Bento 唱词海报墙、全局 `Ctrl+K` 拼音瞬搜、纯本地听歌年鉴、私密时间戳笔记与 AI 副驾 3.0。 |
| **🛡️ 安全架构与隐私合规** | 全链路 Ed25519 签名更新与 SHA-256 校验（正式包禁止环境变量覆写公钥）、Web 静态服务边界防穿越、Android 本地流媒体常量时间令牌校验与隐私同意门禁；开源天气接口 Open-Meteo、定位默认关闭、零捆绑 FFmpeg / mpv。 |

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
      <sub><b>「星海画廊」主页</b><br />Liquid Glass 4.0 · 开源天气与位置开关 · 唱片画廊 · Mod 小组件插槽</sub>
    </td>
  </tr>
</table>

---

## 🎬 二、沉浸式电影舞台与 True-Sync 逐字引擎

### 2.1 True-Sync Engine：全模式单字音画对齐底座
- **全平台真逐字词库 + 跨源自动互补**：完整支持酷狗 `KRC`、QQ `QRC`、网易云 `YRC`、汽水结构化逐字毫秒级解析；当本地无损、Navidrome NAS 或普通 LRC 曲目缺少逐字时间戳时，自动按标题、歌手与时长跨源检索真逐字并持久化缓存，二次播放秒开。
- **5ms 音素级声学强制对齐**：桌面端通过后台服务免 CORS 流式降采样分析本地与在线无损音频，结合中置人声提纯、共振峰/声母高频谱通量与低频底鼓抑制门限，将整行 LRC 精准校准至单字级时间轴。
- **硬件级入耳声学时钟 + 击拍校准**：实时扣除 `AudioContext.outputLatency` 与 DSP 链路群延迟，支持任意倍速无滞后外推；工具菜单提供 `±10ms / ±50ms / ±200ms` 偏移精调与 **4 次击拍延迟校准器**。
- **全端统一驱动**：全部 2D/3D 电影舞台、双层混搭舞台、120fps 桌面悬浮歌词、全景黑胶歌词与透明通道视频导出均由同一字符级黄金时间轴驱动。

### 2.2 61 套一体电影舞台 + 29×8 双层正交混搭
- **「狂潮十幕 · Kinetic Unleashed」电影排版系列（10 套）**：巨构狂想（90° 建筑迷宫甩镜 + RGB 色散）、流金潮壁（斜贴海报墙 + 烫金撕边贴纸）、星图测绘（天文星盘 + 全屏追踪十字激光）、暴走巨屏（3 层 3.8x 霓虹滚屏幕带）、重锤诗塔（2D 刚体重力砸落二次弹跳）、裂幕分镜（斜切刀线跨格单字双极反色劈裂）、穹壁飞镜（360° 环形圆柱诗壁）、狂飙泼彩（15 股飞白干刷 + 手绘流光圆圈）、暗金翻碑（黑金 3D 金属翻板 180° 弹性甩翻）、星芒万花幕（48 道丝绒流光羽翼射线 + 16 瓣星辉花冠），内置 60 组合防重复编舞矩阵与长短音感知演绎。
- **「单字极效 · Glyph-FX 十绝」单字奇观系列（10 套）**：笔锋流火（Zhang-Suen 真逐笔骨架流火书写）、居合斩字（8 片斜切裂片 + 冰白双刀芒）、雷弧跃字（10 段分形高压闪电击穿）、碎晶聚字（14 块晶碎螺旋磁吸）、炽焰燃字（笔画内部动态熔岩烧透）、千镜叠字（7 层 Z 轴透视级联炸亮）、幻影疾字（主副词分级 + 6 层彩色残影）、光栅织字（14 条拉链光栅激光扫穿咬合）、星尘铸字（轮廓星云磁吸铸字 + 跨句星河飞渡）、狂草炸墨（飞白游丝 + 豪迈砸墨金箔）。
- **艺术影院、3D 粒子宇宙与双层正交混搭**：包含点阵穹廊、巨幕诗墙、光刻诗痕、测绘诗图、黑洞吸积盘、三体星轨、丝绸黑胶等数十套一体舞台，以及 **29 套原创歌词编排层 × 8 套动态材质背景**自由组合；支持视觉调参实验台、33 款内置/自定义歌词字体、`.meloscene` 场景导出与透明通道视频导出。
- **全模式智能自动搭配与 120fps 性能治理**：自动搭配导演引擎 100% 覆盖全部 **90 套独立舞台**（48 首滑窗防重 + 曲风跨界漫游）；热路径零 `ctx.shadowBlur`，支持暂停瞬间 **0% GPU 彻底冻结** 与无独显轻薄本自适应性能档位。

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
      <img src="docs/assets/readme/38-v29-kaleidoscope-prism.webp" alt="星芒万花幕舞台" width="100%" />
      <br />
      <sub><b>星芒万花幕</b><br />48 道丝绒流光射线 · 16 瓣星辉花冠</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/39-v28-katana-slice.webp" alt="居合斩字单字极效舞台" width="100%" />
      <br />
      <sub><b>居合斩字</b><br />单字 8 片斜切裂片 · 冰白双刀芒斜劈</sub>
    </td>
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

### 2.3 双层创意混搭、立体音乐大脑、AI 副驾与桌面融合
- **沉浸听音与声景白噪**：HRTF 四轨雷达排座、5 套物理声学沉浸舱、4 套 Spatial IR 混响、5 层程序化白噪与 10 段参量 EQ。
- **立体音乐大脑 & AI 副驾 3.0**：3D 立体唱片架、Bento 原位唱词海报墙、全局命令搜索（`Ctrl + K`，拼音首字母瞬搜）、4 档在线音质与全平台封面自动同步；内置离线中文声学规则引擎并兼容自定义大模型 API。
- **时光年鉴、歌词海报与桌面融合**：纯本地 SQLite 听歌年鉴、静态空间歌词海报卡、带时间戳私密歌曲笔记、Windows 原生动态歌词桌面壁纸（全屏游戏自动归零 GPU）、OBS 开放网关与可选自托管 Merkle 云同步。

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

## 🎛️ 三、AAE-2.1 旗舰声学引擎与 AuruneVocalNet-v2

Aurune 完全净室自研 **Aurune Acoustic Engine v2.1（AAE-2.1）**，配套开源 PyTorch **可微 DSP（DDSP）离线训练与标定套件**（[`tools/aurune-acoustic-trainer/`](./tools/aurune-acoustic-trainer/)）以及轻量化人声分离训练脚本（[`scripts/train-vocal-net.py`](./scripts/train-vocal-net.py)），每款预设均通过 8 项硬性心理声学与防削波数值门禁。

| 旗舰音效 | 听感定位 | 核心声学架构 | 客观指标 |
| --- | --- | --- | --- |
| **Aurune 穹顶全景** | 7.1.4 环绕包裹 | 14ms 零梳状扩散穹顶 BRIR + Mid 人声前景锁中 / Side 伴奏宽声场 | Side `+4.14 dB` · Sub 单声道 `+1.000` · TP `-1.50 dBTP` |
| **Aurune 监听参考** | 录音棚参考干声 | 零混响染色的专业监听参考曲线标定 + 压缩高频谐波重建 + ISO 226 等响度 | ΔLU `0.011` · Corr `+0.71` · TP `-1.49 dBTP` |
| **Aurune 巨场影院 X** | 强瞬态影院冲击 | Sub + Mid 双频段瞬态重击 + 11ms 5.1 外部化早反射 | 强瞬态起音 · Side `+4.04 dB` · TP `-1.27 dBTP` |
| **Aurune 脉冲母带** | 澎湃低音 + 通透解析 | 次低音基频谐波激励 + 甲类偶次胆机染色 + 高频空气感 + 自定义卷积 | 强低频下潜 + 空气解析 · TP `-1.44 dBTP` |
| **Aurune 极夜监听** | 深夜暖调久听不累 | 精密 BS2B 双耳交叉馈送 + 高频疲劳带柔化 + 低音量等响度 | Side `-4.22 dB` · Corr `+0.88` · TP `-1.53 dBTP` |
| **Aurune 澎湃外放** | 移动设备小喇叭增强 | 2/3/4 次缺失基频谐波合成 + 人声聚焦 + 多段防破音限幅 | 外放响亮清澈零破音 · TP `-1.50 dBTP` |

<table>
  <tr>
    <td align="center" width="54%">
      <img src="docs/assets/readme/32-acoustic-lab-aae2.webp" alt="Aurune 声学实验室 · AAE-2 旗舰声学引擎" width="100%" />
      <br />
      <sub><b>Aurune 声学实验室 · AAE-2 控制台</b><br />6 大旗舰预设 + 外置 Mod 预设 · 0–150% 总强度 · 实时双频谱 / 相位 / 真峰值电表</sub>
    </td>
    <td align="center" width="46%">
      <img src="docs/assets/readme/33-acoustic-lab-devices.webp" alt="6 种输出设备补偿与开源 AutoEQ 参量导入" width="100%" />
      <br />
      <sub><b>6 种输出设备补偿 & AutoEQ 参量导入</b><br />入耳 / 头戴 / 笔记本 / 手机 / 桌面音箱 / 车载一键校正</sub>
    </td>
  </tr>
</table>

---

## 📱 四、Windows / Android / Web 三端全平台矩阵

| 平台 | 当前版本 | 技术栈 | 专属原生能力 |
| --- | --- | --- | --- |
| **Windows 10/11 (x64)** | **`Beta v3.3.6`** | Electron 45 + React 19 + SQLite WAL + `koffi` FFI | 64-bit Worklet AAE-2.1、True-Sync v2.2 完全音节级同步（AMLL TTML + NCC 自动校偏 + 离线 CTC/HPSS-共振峰对齐 + PLL 锁相时钟）、AuruneVocalNet-v2 AI 分轨、原生动态歌词桌面壁纸（全屏游戏自动归零 GPU）、任务栏进度挂件、120fps 悬浮歌词、OBS Stage 网关、可选 mpv WASAPI Hi-Fi、全 6 类 Mod 沙箱、国内自建主站优先四层容灾文件级差异热更新 |
| **Android (arm64-v8a)** | **`Beta v2.3.6`** | Capacitor 7 + Kotlin 原生插件 + 原生 C++ WebAudio | 原生 C++ 硬件加速声学链、True-Sync v2.2 音节级同步、61 套一体舞台 + 29×8 双层混搭、33 款歌词字体、横屏自动隐藏 UI 沉浸模式、竖屏防超屏自适应、系统媒体通知与悬浮歌词、隐私同意门禁、常量时间本地媒体流鉴权、HTTP 206 断点续传与 VPN Fake-IP 智能安全更新、`direct`（全 6 类 Mod + 增量 WebPatch）与 `store`（商店合规纯声明式 Mod）双渠道 |
| **Web / PWA** | **`Beta v3.3.6`** | React 19 + IndexedDB + WebAudio + PWA | **[GitHub Pages 在线直开](https://moyan-jy.github.io/Aurune/)**、支持本地音频拖拽、True-Sync v2.2、AAE-2.1、61 套一体舞台 + 29×8 双层混搭与全 6 类 Mod 沙箱导入 |

<table>
  <tr>
    <td align="center" width="32%">
      <img src="docs/assets/readme/34-android-home.webp" alt="Aurune Android 手机竖屏主页" width="100%" />
      <br />
      <sub><b>Android 手机端 · 星海主页</b><br />底部极简导航 · 位置隐私开关 · 唱片画廊</sub>
    </td>
    <td align="center" width="68%">
      <img src="docs/assets/readme/35-android-stage.webp" alt="Aurune Android 横屏影院舞台" width="100%" />
      <br />
      <sub><b>Android 平板 / 横屏影院舞台</b><br />原生 C++ 硬件加速 AAE-2.1 · 横屏自动隐藏沉浸模式 · True-Sync 真逐字</sub>
    </td>
  </tr>
</table>

---

## 🧩 五、Aurune Mod Framework v2 & 开发者生态

> **写给第三方开发者与插件作者**：Aurune 内置 **Aurune Mod Framework v2（`schemaVersion: 2`）**，并在仓库根目录提供零依赖独立开发者套件 **[`Aurune-Mod-SDK/`](./Aurune-Mod-SDK/)**（MIT 协议）。5 分钟即可开发出 **Windows / Web / Android 全端通用、原生契合 Liquid Glass 4.0 界面** 的全类别 Mod。

### 5.1 支持 6 大类别 Mod（单文件 `.melomod.json` + 标准归档 `.aurunemod`）

| Mod 类别 (`categories`) | 能力说明 | UI 与宿主自动融合方式 |
| --- | --- | --- |
| **🎨 主题与视觉舞台** (`stage_theme`) | 自定义 `--mh-*` 液态玻璃变量、全局主题强调色与舞台粒子调参（零脚本） | 启用即实时注入根样式变量，禁用或开启安全模式自动精准还原 |
| **🪟 界面组件与工具** (`ui_extension`) | 自由扩展主页小组件、底栏工具弹窗、歌曲快捷区、独立导航页、歌词创作区与设置卡片 | **声明式 UI Schema**：开发者不写一行 CSS，宿主自动以 `.mh-liquid-surface` / `.mh-btn` / `--mh-accent-rgb` 原生渲染并适配手机与桌面 |
| **🎛️ 声学与音效预设** (`audio_fx`) | 零脚本或动态向 AAE-2 声学实验室注册自定义均衡器、空间与胆机母带参数 | 自动呈现在「声学实验室 → 外置 Mod 声学预设」区，一键套用并参与实时频谱/等响度监测 |
| **📝 歌词与元数据扩展** (`lyric_extension`) | 接入第三方公开歌词源或自定义译文处理器 | 自动接入播放器歌词加载回退链，返回标准 LRC 即直接驱动 3D/2D 歌词舞台 |
| **⚡ 播放联动自动化** (`automation`) | 监听 `track:changed` / `playback:state` / `config:changed`，实现番茄钟、听歌仪式、状态联动 | 运行于独立沙箱后台，通过受控 API 控制播放与读写隔离 KV |
| **🌐 数据源与歌单扩展** (`source_provider`) | 接入自定义公开清单、私有接口或外部曲目检索 | 安装后在曲库侧栏自动浮现「扩展 Mod 数据源」检索面板（未安装时零占位） |

### 5.2 零 CSS 声明式 UI + 7 大宿主插槽 + 企业级沙箱
- **7 大标准插槽（`AuruneModSlotId`）**：`home.widget`、`player.tools`、`track.context_menu`、`nav.page`、`lyric.tab`、`settings.section`、`stage.canvas`；提供 15 种声明式原语（`ui.*`）与 `settingsSchema` 自动配置表单。
- **Web Worker 强隔离 + 纵深防线**：禁用直接网络/存储 API、零 DOM/Node.js/凭据接触；导入前强制两步权限审核弹窗；HTTPS 精确域名白名单防 SSRF、滑动窗口限流（RPC ≤ 80/s）、5 秒超时看门狗、3 次异常熔断与一键「安全模式」；Android `store` 渠道自动收敛为纯声明式 Mod。

### 5.3 快速上手与 5 个官方示例 Mod

```bash
cd Aurune-Mod-SDK
node bin/aurune-mod.mjs init my-first-widget --category ui_extension --dir ./my-first-widget
node bin/aurune-mod.mjs validate ./my-first-widget
node bin/aurune-mod.mjs pack ./my-first-widget -o ./my-first-widget.aurunemod
```

| 示例 Mod（[`Aurune-Mod-SDK/examples/`](./Aurune-Mod-SDK/examples/)） | 文件格式 | 演示能力 |
| --- | --- | --- |
| `01-midnight-amber-theme` | `.melomod.json` | 零脚本 `stage_theme` 液态玻璃配色与舞台调参 |
| `02-focus-pomodoro-widget` | `.aurunemod` | `home.widget` + `player.tools` 双插槽番茄钟、隔离 KV 存储与到点暂停自动化 |
| `03-warm-vinyl-audio-fx` | `.melomod.json` | 零脚本向 AAE-2 声学实验室注册「黑胶暖韵母带」与「深夜书房近场」预设 |
| `04-custom-lyric-source-provider` | `.aurunemod` | 白名单 HTTPS（`lrclib.net`）歌词检索、`source_provider` 与独立 `nav.page` 扩展页 |
| `05-musicdl-source-bridge` | `.aurunemod` | 外置多源桥接适配器示例，演示 `source_provider` 曲目检索、可配置服务地址与流媒体回退 |

> 📖 完整开发者手册：[`Aurune-Mod-SDK/README.md`](./Aurune-Mod-SDK/README.md) · UI 组件全图谱：[`Aurune-Mod-SDK/DOCS-UI-SCHEMA.md`](./Aurune-Mod-SDK/DOCS-UI-SCHEMA.md) · TypeScript 类型定义：[`@aurune/mod-sdk`](./Aurune-Mod-SDK/packages/mod-sdk/index.d.ts)

---

## 📦 六、下载、安装与 Ed25519 安全高速更新

- **官方开源发布页（全球线路 + Ed25519 签名 + SHA-256）**：**[GitHub Releases 最新正式发布页](https://github.com/MoYan-JY/Aurune/releases/latest)**
- **国内高速分流（蓝奏云）**：**[点击进入下载目录](https://moyan-jy.lanzoul.com/b01jtlz4qh)** · 提取密码：**`Aurune`**
- **网页端免安装体验**：**[Aurune 网页在线版 (GitHub Pages)](https://moyan-jy.github.io/Aurune/)**

| 平台 | 分发形态 | 文件名 | 说明 |
| --- | --- | --- | --- |
| **Windows x64** | **标准安装版（推荐）** | `Aurune-Setup-Beta-v3.3.6.exe` | 124.69 MB · 白名单安全卸载，支持应用内文件级差异热更新（`app-patch`） |
| **Windows x64** | **绿色解压版** | `Aurune-Beta-v3.3.6-Windows-Portable.zip` | 155.26 MB · 解压即用，目录可写时支持应用内差异热更新 |
| **Windows x64** | **单文件便携版** | `Aurune-Beta-v3.3.6-Portable.exe` | 113.22 MB · 单文件随身携带，支持应用内全量原子升级 |
| **Windows x64** | **轻量单文件壳（Lite）** | `Aurune-Lite-Beta-v3.3.6.exe` | 1.47 MB · 固定 Origin 本地服务 + 真 RFC 8032 Ed25519 防降级签名热更 |
| **Android arm64** | **官网直装版（推荐）** | `Aurune-Android-Beta-v2.3.6-direct-arm64-v8a.apk` | 10.67 MB · 完整支持全 6 类沙箱 Mod 与应用内增量 WebPatch 热更新 |
| **Android arm64** | **商店合规版** | `Aurune-Android-Beta-v2.3.6-store-arm64-v8a.apk` | 10.66 MB · 编译期剔除 APK 自安装权限，收敛为纯声明式 Mod |

> **零信任更新保障**：所有平台的更新清单均须通过客户端内置 **Ed25519 公钥** 验签（正式打包态禁止环境变量覆写公钥），所有下载包执行全文件流式 **SHA-256** 校验，且严格遵循四端独立发版机制。

---

## 🛠️ 七、开发者工程指南：架构、本地开发与测试

Aurune 采用清晰解耦的 **pnpm Monorepo** 架构，将业务逻辑、True-Sync 同步引擎、声学 DSP、Mod 沙箱运行时与平台桥接层完全分离，便于二次开发、定制扩展与跨端贡献。

### 7.1 分层 Monorepo 架构图

```mermaid
flowchart TB
    subgraph Apps["四端宿主应用 (apps/)"]
        Renderer["apps/renderer<br/>React 19 · Three.js · Liquid Glass 4.0<br/>True-Sync · 61+29 套舞台 · AAE-2.1 · ModUiRenderer"]
        Desktop["apps/desktop<br/>Electron 45 · koffi · Ed25519 Updater<br/>MeloModManager & 受控网络代理"]
        Android["apps/android<br/>Capacitor 7 · Kotlin 原生插件<br/>C++ WebAudio · 隐私门禁 & 常量时间流服务"]
        Core["apps/core-service<br/>SQLite WAL · 免 CORS 声学对齐 · Stage 网关"]
    end

    subgraph Packages["共享核心包 (packages/)"]
        Shared["@meloharbor/shared<br/>真逐字编解码 · 自动导演 v2 · Mod v1/v2 校验器"]
        ModRT["@meloharbor/mod-runtime<br/>Web Worker 沙箱 · JSON-RPC · 速率限流 · 熔断"]
        Bridges["web-bridge · android-bridge · library · providers · ai-dj · sync-protocol"]
    end

    subgraph Ecosystem["外部生态与 AI 训练工具"]
        SDK["Aurune-Mod-SDK/<br/>@aurune/mod-sdk · 零依赖 CLI · 5 个示例 Mod"]
        Trainer["tools/aurune-acoustic-trainer & scripts/train-vocal-net.py<br/>PyTorch CUDA DDSP 标定 · AuruneVocalNet-v2 Int8 训练"]
    end

    Renderer <--> Desktop & Android & Core
    Renderer --> ModRT --> Shared
    Desktop & Core --> Bridges --> Shared
    SDK -. 产出 .aurunemod / .melomod.json .-> Desktop & Renderer
    Trainer -. 导出量化权重 & 声学配置 .-> Renderer & Shared
```

### 7.2 仓库目录速览

```text
├── Aurune-Mod-SDK/                # 独立第三方 Mod 开发者套件（类型定义、CLI、文档与 5 个示例 Mod）
├── apps/
│   ├── renderer/                  # 三端共用前端 UI、True-Sync、61+29 套舞台、AAE-2.1 声学引擎
│   ├── desktop/                   # Electron 45 主进程、原生集成、安全更新与 Mod 存储/网络代理
│   ├── android/                   # Capacitor 7 + Kotlin 原生插件（direct / store 双渠道）
│   ├── core-service/              # 本地 SQLite WAL 服务、免 CORS 声学对齐与 Stage 网关
│   └── web-server/                # 可选静态/伴生 Web 服务
├── packages/
│   ├── shared/                    # 全仓类型、KRC/QRC/YRC 真逐字编解码、全模式自动导演、Mod 校验器
│   ├── mod-runtime/               # 跨端 Web Worker Mod 沙箱运行时与 6 大能力注册表
│   ├── web-bridge/                # 浏览器 / PWA IndexedDB 宿主桥接实现
│   ├── android-bridge/            # Android Capacitor 宿主桥接与原生插件适配
│   ├── library/ · providers/ · audio-analysis/ · ai-dj/ · sync-protocol/
├── scripts/                       # 打包、Ed25519 签发、许可证聚合与 VocalNet 训练脚本
├── tests/unit/                    # 54 套 Vitest 自动化测试（455 项断言，含逐字同步、舞台、跨端更新容灾与安全红队门禁）
└── tools/                         # PyTorch DDSP 声学训练套件 & Cloudflare 边缘镜像 Worker
```

### 7.3 本地开发、全量测试与发版命令

- **环境要求**：Node.js `>= 20.x`（推荐 Node 22 LTS）、pnpm `>= 9.x`；Android 编译需 JDK 21 + Gradle 8.11 + Android SDK；声学/人声模型训练可选 Python 3.10+ & PyTorch CUDA。

```bash
# 1. 安装依赖
pnpm install

# 2. 全量构建（workspace 全量包 + core + desktop + renderer）
pnpm build

# 3. 类型检查 & 全量 54 套单元测试（455 用例：含 True-Sync 逐字门禁、舞台物理核、更新容灾与 Mod v2 沙箱红队测试）
pnpm typecheck
pnpm test

# 4. 分别启动桌面开发模式 / 构建 Web / 构建 Android 前端资源
pnpm dev
pnpm build:web
pnpm build:android:web

# 5. 打包 Windows 正式制品（NSIS / Portable EXE / ZIP / 文件级 AppPatch）
pnpm license:generate
pnpm pack:win

# 6. 测试与打包自定义 Mod（使用独立 CLI）
node Aurune-Mod-SDK/bin/aurune-mod.mjs validate Aurune-Mod-SDK/examples/02-focus-pomodoro-widget
node Aurune-Mod-SDK/bin/aurune-mod.mjs pack Aurune-Mod-SDK/examples/02-focus-pomodoro-widget -o demo.aurunemod

# 7. 可选：在本地 GPU 上复现声学标定或人声分离模型训练
python tools/aurune-acoustic-trainer/train_profiles.py --epochs 55
python scripts/train-vocal-net.py
```

### 7.4 常用快捷键（桌面 / 网页端）

| 快捷键 | 功能说明 |
| --- | --- |
| `Space` | 全局播放 / 暂停 |
| `B` | **声学实验室零延迟 A/B 对比（原声直通 ↔ 当前声学音效）** |
| `Ctrl + K` | 全局命令搜索栏（歌名 / 歌手 / 专辑 / 拼音首字母） |
| `F` | 舞台折叠 / 展开控制坞 |
| `R` / `N` | 单句复读当前歌词 / 记录带时间戳的私密歌曲笔记 |
| `F11` / `Esc` | 全屏沉浸切换 / 逐级关闭弹窗与抽屉 |
| `Ctrl + Alt + W` | 全局秒退 Windows 动态歌词桌面壁纸 |

---

## ⚖️ 八、开源许可协议与合规声明

本项目依据 **[GNU General Public License v3.0 (GPL-3.0-only)](./LICENSE)** 开源发布（Copyright © 2026 · 作者：**MoYan**）。

- **Copyleft 条款**：您可以依据 GPL-3.0 协议自由使用、学习、修改与再分发本项目；任何修改或衍生分发均须保留本协议、标注修改说明，并以相同的 **GPL-3.0** 协议公开对应源代码（详阅 [NOTICE](./NOTICE)）。
- **第三方依赖许可**：全部运行时第三方依赖（MIT / Apache-2.0 / ISC 等 GPL-3.0 兼容协议）的完整许可原文汇总于 **[THIRD-PARTY-LICENSES.txt](./THIRD-PARTY-LICENSES.txt)** 并随安装包分发；`Aurune-Mod-SDK` 采用宽松 **MIT** 协议，方便社区开发者自由编写与分发自己的 Mod。
- **可选外部工具零捆绑**：`FFmpeg` 与 `mpv` 严禁且未随安装包打包分发，仅在用户本机已安装时按需外部调用。
- **无担保与第三方免责**：本软件按“原样”（AS IS）提供，不附带任何明示或默示担保；第三方流媒体平台名称与商标仅用于说明个人账号兼容能力，归各自权利人所有。详情请参阅 **[DISCLAIMER.md](./DISCLAIMER.md)**。

---

<div align="center">
  <sub>Copyright © 2026 · 作者：<b>MoYan</b> · GPL-3.0-only<br />欢迎开发者基于 <b>Aurune-Mod-SDK</b> 共建插件生态，如果 <b>Aurune</b> 帮到了你，欢迎点亮右上角的 ⭐ <b>Star</b>！</sub>
</div>
