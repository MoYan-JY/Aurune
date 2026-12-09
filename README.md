<div align="center">

<img src="docs/assets/readme/brand-banner.svg" alt="Aurune — AAE-2 旗舰声学引擎 · Liquid Glass 4.0 · 开放 Mod 框架 v2" width="100%" />

<br />
<br />

[![Latest Release](https://img.shields.io/github/v/release/MoYan-JY/Aurune?include_prereleases&label=Latest%20Release&color=e6c37a&style=flat-square)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Windows](https://img.shields.io/badge/Windows%2010%2F11-Beta%20v3.1.0-0f172a?style=flat-square&logo=windows11&logoColor=e6c37a)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Android](https://img.shields.io/badge/Android%20arm64-Beta%20v2.1.0-0f172a?style=flat-square&logo=android&logoColor=3ddc84)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Web PWA](https://img.shields.io/badge/Web%20%2F%20PWA-Beta%20v3.1.0-0f172a?style=flat-square&logo=googlechrome&logoColor=facc15)](https://moyan-jy.github.io/Aurune/)
[![Mod SDK v2](https://img.shields.io/badge/Mod%20Framework-v2.0%20SDK-7c3aed?style=flat-square)](./Aurune-Mod-SDK/README.md)
[![Unit Tests](https://img.shields.io/badge/Vitest-283%20Passed-10b981?style=flat-square)](#-七开发者工程指南架构本地开发与测试)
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

**Aurune** 是一款覆盖 **Windows 桌面端、Android 手机/平板端与 Web 端** 的**全平台沉浸式无损音乐播放器、AAE-2.1 旗舰声学实验室与开放式 Mod 扩展平台**。<br />
依据 **[GNU GPL v3.0](./LICENSE)** 协议完整开源，坚持本地优先、隐私授权可控与全链路 Ed25519 安全验签。

[🧩 Mod 框架 v2 & 开发者生态](#-一重磅新增aurune-mod-framework-v2--开发者生态) ·
[✨ 核心亮点](#-二核心亮点全景) ·
[🎛️ AAE-2 声学与 AI 分轨](#-三aae-21-旗舰声学引擎与-aurunevocalnet-v2) ·
[📱 三端矩阵](#-四windows--android--web-三端全平台矩阵) ·
[🎨 视觉舞台与音乐大脑](#-五61-套一体舞台--298-双层混搭与音乐大脑) ·
[📦 下载与更新](#-六下载安装与-ed25519-安全高速更新) ·
[🛠️ 开发者工程指南](#-七开发者工程指南架构本地开发与测试) ·
[⚖️ 开源合规](#-八开源许可协议与合规声明)

</div>

---

## 🧩 一、重磅新增：Aurune Mod Framework v2 & 开发者生态

> **写给第三方开发者与插件作者**：从 Windows `Beta v2.6.0` / Android `Beta v2.0.0` 起，Aurune 正式内置 **Aurune Mod Framework v2（`schemaVersion: 2`）**，并在仓库根目录提供零依赖独立开发者套件 **[`Aurune-Mod-SDK/`](./Aurune-Mod-SDK/)**。任何开发者都可以在 5 分钟内开发出 **Windows / Web / Android 全端通用、原生契合 Liquid Glass 4.0 界面** 的全类别 Mod。

### 1.1 兼容全部 6 大类别 Mod（单文件 `.melomod.json` + 标准归档 `.aurunemod`）

| Mod 类别 (`categories`) | 能力说明 | UI 与宿主自动融合方式 |
| --- | --- | --- |
| **🎨 主题与视觉舞台** (`stage_theme`) | 自定义 `--mh-*` 液态玻璃变量、全局主题强调色与舞台粒子调参（零脚本） | 启用即实时注入根样式变量，禁用或开启安全模式自动精准还原 |
| **🪟 界面组件与工具** (`ui_extension`) | 自由扩展主页小组件、底栏工具弹窗、歌曲快捷区、独立导航页、歌词创作区与设置卡片 | **声明式 UI Schema**：开发者不写一行 CSS，宿主自动以 `.mh-liquid-surface` / `.mh-btn` / `--mh-accent-rgb` 原生渲染并适配手机与桌面 |
| **🎛️ 声学与音效预设** (`audio_fx`) | 零脚本或动态向 AAE-2 声学实验室注册自定义均衡器、空间与胆机母带参数 | 自动呈现在「声学实验室 → 外置 Mod 声学预设」区，一键套用并参与实时频谱/等响度监测 |
| **📝 歌词与元数据扩展** (`lyric_extension`) | 接入第三方公开歌词源或自定义译文处理器 | 自动接入播放器歌词加载回退链，返回标准 LRC 即直接驱动 3D/2D 歌词舞台 |
| **⚡ 播放联动自动化** (`automation`) | 监听 `track:changed` / `playback:state` / `config:changed`，实现番茄钟、听歌仪式、状态联动 | 运行于独立沙箱后台，通过受控 API 控制播放与读写隔离 KV |
| **🌐 数据源与歌单扩展** (`source_provider`) | 接入自定义公开清单、私有接口或外部曲目检索 | 安装后在曲库侧栏自动浮现「扩展 Mod 数据源」检索面板（未安装时零占位） |

### 1.2 零 CSS 原生 Liquid Glass 4.0 声明式 UI + 6 大宿主插槽
- **7 大标准插槽（`AuruneModSlotId`）**：`home.widget`（主页小组件）、`player.tools`（底栏工具弹出层）、`track.context_menu`（曲库快捷区）、`nav.page`（独立浮窗扩展页）、`lyric.tab`（歌词工坊扩展区）、`settings.section`（设置面板卡片）、`stage.canvas`（舞台叠加画布）。
- **15 种声明式原语（`ui.*`）**：`card` / `stack` / `row` / `grid` / `text` / `badge` / `stat` / `button` / `toggle` / `slider` / `select` / `input`（内置中文 IME 组合态防打断）/ `progress` / `list` / `divider` / `canvas2d`（自动消费主题色 Token）。
- **自动配置表单（`settingsSchema`）**：在 `manifest.json` 声明配置项，插件中心自动生成开关/数值/下拉/文本设置项并实时广播给 Mod。

### 1.3 企业级安全沙箱与纵深防线
- **Web Worker 强隔离**：所有脚本类 Mod 运行在独立 Worker 沙箱，启动即禁用直接 `fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource` / `importScripts` / `indexedDB`，零 DOM、零 Node.js、零接触四大平台账号 Cookie / Keystore 凭据。
- **两步导入权限确认**：导入 `.aurunemod` / v2 清单前自动弹出「导入权限审核弹窗」，逐项展示 10 类细粒度权限风险等级与 HTTPS 白名单域名，经用户显式点击「信任并安装」才落盘。
- **HTTPS 白名单 + 防 SSRF + 限流熔断**：网络代理严格校验精确 HTTPS 域名（拒通配符 `*`、拒明文 HTTP、拒内网/回环/十进制/IPv6 映射 IP、强制 `redirect: 'manual'`、自动剥离 `Cookie`/`Authorization`）；每 Mod 滑动窗口限流（RPC ≤ 80/s、UI 刷新 ≤ 25/s、Toast ≤ 2/s），单次执行 5 秒超时看门狗，3 次异常自动熔断；设置页「**安全模式**」一键终止全部沙箱。
- **商店渠道自动合规**：Android `store` 渠道自动将 `allowScriptMods` 收敛为 `false`，保留纯声明式主题/音效 Mod 同时拦截动态脚本加载。

### 1.4 5 分钟快速开发你的第一个 Mod

```bash
# 1. 进入独立开发者套件目录（零 npm 依赖，Node 20+ 直接运行）
cd Aurune-Mod-SDK

# 2. 一键初始化 Mod 模板工程
node bin/aurune-mod.mjs init my-first-widget --category ui_extension --dir ./my-first-widget

# 3. 离线安全校验 Manifest、权限与域名白名单
node bin/aurune-mod.mjs validate ./my-first-widget

# 4. 打包为标准 .aurunemod 归档包（内置 CRC-32 与防 Zip Slip 规范）
node bin/aurune-mod.mjs pack ./my-first-widget -o ./my-first-widget.aurunemod
```

最小脚本示例（完整 TypeScript 智能提示见 [`@aurune/mod-sdk`](./Aurune-Mod-SDK/packages/mod-sdk/index.d.ts)）：

```ts
import { defineAuruneMod, ui } from '@aurune/mod-sdk';

export default defineAuruneMod({
  async onActivate(ctx) {
    const state = await ctx.player.getState();
    await ctx.ui.updateSlot(
      'home.widget',
      ui.card({ title: '我的扩展卡片', subtitle: state.track?.title ?? '等待播放', badge: 'v2' }, [
        ui.row([
          ui.button('下一首', 'next-track', { variant: 'gold', icon: 'play', size: 'sm' }),
          ui.badge('Liquid Glass 4.0', 'accent'),
        ]),
      ])
    );
  },
  async onAction(ctx, { actionId }) {
    if (actionId === 'next-track') {
      await ctx.player.next();
      await ctx.ui.toast('已切换到下一首', 'success');
    }
  },
});
```

**内置 5 个即装即用的官方示例 Mod**（源码在 [`Aurune-Mod-SDK/examples/`](./Aurune-Mod-SDK/examples/)，打包成品在 [`Aurune-Mod-SDK/dist-examples/`](./Aurune-Mod-SDK/dist-examples/)）：

| 示例 Mod | 文件格式 | 演示能力 |
| --- | --- | --- |
| `01-midnight-amber-theme` | `.melomod.json` | 零脚本 `stage_theme` 液态玻璃配色与舞台调参 |
| `02-focus-pomodoro-widget` | `.aurunemod` | `home.widget` + `player.tools` 双插槽番茄钟、隔离 KV 存储与到点暂停自动化 |
| `03-warm-vinyl-audio-fx` | `.melomod.json` | 零脚本向 AAE-2 声学实验室注册「黑胶暖韵母带」与「深夜书房近场」预设 |
| `04-custom-lyric-source-provider` | `.aurunemod` | 白名单 HTTPS（`lrclib.net`）歌词检索、`source_provider` 与独立 `nav.page` 扩展页 |
| `05-musicdl-source-bridge` | `.aurunemod` | 外置多源桥接适配器示例，演示 `source_provider` 曲目检索、可配置服务地址与流媒体回退 |

> 📖 完整开发者手册：[`Aurune-Mod-SDK/README.md`](./Aurune-Mod-SDK/README.md) · UI 组件全图谱：[`Aurune-Mod-SDK/DOCS-UI-SCHEMA.md`](./Aurune-Mod-SDK/DOCS-UI-SCHEMA.md)

---

## ✨ 二、核心亮点全景

| 能力模块 | 核心特性 |
| --- | --- |
| **🧩 开放 Mod 框架 v2** | 全端通用 `.aurunemod` / `.melomod.json` 插件沙箱，支持 6 大类别 Mod、Liquid Glass 4.0 声明式 UI、权限审核弹窗、安全模式一键熔断与独立 `Aurune-Mod-SDK` 开发者套件。 |
| **🪟 Liquid Glass 4.0 界面** | 全局统一液态玻璃光学材质与动态封面取色；加宽底部播放栏支持实时拖拽定位；常用舞台控制收拢至单一「工具」弹出菜单，5 秒无操作自动进入纯画沉浸态。 |
| **🎛️ AAE-2.1 旗舰声学引擎** | 6 级母带声学引擎 + 6 大自研音效（穹顶全景 / 监听参考 / 巨场影院 X / 脉冲母带 / 极夜监听 / 澎湃外放）；桌面/Web 采用 64-bit AudioWorklet（4× 真峰值 `-1.0 dBTP` 零削波），Android 采用原生 C++ WebAudio 硬件加速链；支持实时双频谱、等响度 A/B、6 设备补偿、AutoEQ、`.aurunefx` 与外置 Mod 预设。 |
| **🎙️ AuruneVocalNet-v2 AI 分轨** | 内置 106K Int8 轻量化神经网络人声分离权重（RTX CUDA 离线训练，纯本地零下载运行），一键切换原曲 / KTV 消人声 / 纯人声 / 鼓贝斯扒谱，支持 ±6 半音保调变速。 |
| **⏱️ True-Sync Engine v1.0** | 全平台 KRC / QRC / YRC / 汽水真逐字词库解码 + 跨源真逐字自动互补缓存 + 5ms 音素级声学强制对齐 + 硬件级入耳声学时钟（扣除 `outputLatency`）与 4 次击拍延迟校准，全模式单字严格对齐人声。 |
| **🎨 61 套一体舞台 + 29×8 双层混搭** | 包含全新 **v2.9「狂潮十幕 · Kinetic Unleashed」**、**v2.8「单字极效 · Glyph-FX 十绝」**、v2.6/v2.7 电影排版舞台、29 套原创双层歌词编排层 × 8 套动态材质背景，以及 **全模式 100% 覆盖自动搭配导演引擎 v2**（90 舞台 48 首防重滑窗）。 |
| **📱 三端独立迭代与同步** | **Windows x64 (`Beta v3.1.0`)**、**Android arm64 (`Beta v2.1.0`)** 与 **Web / PWA (`Beta v3.1.0`)**；四端按平台独立维护 Ed25519 签名更新清单，支持文件级差异补丁与全量包自动兜底。 |
| **🌐 多源聚合与高音质同步** | 原生支持本地无损曲库、Navidrome / OpenSubsonic 私有 NAS 与个人账号音乐服务对接；支持 4 档在线音质切换（默认最高音质），登录后自动同步歌曲清单与全平台封面。 |
| **🛡️ 隐私优先与全面合规** | 天气服务全面采用开源公开接口 **Open-Meteo**，位置定位默认关闭（需手动开启或填城市）；Android 端新增首次启动《隐私保护与权限说明》同意门禁与非导出小组件广播接收器；零捆绑 FFmpeg / mpv。 |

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
      <sub><b>「星海画廊」主页</b><br />Liquid Glass 4.0 · 开源天气与位置开关 · 唱片画廊 · Mod 小组件插槽</sub>
    </td>
  </tr>
</table>

---

## 🎛️ 三、AAE-2.1 旗舰声学引擎与 AuruneVocalNet-v2

Aurune 完全净室自研 **Aurune Acoustic Engine v2.1（AAE-2.1）**，配套开源 PyTorch **可微 DSP（DDSP）离线训练与标定套件**（[`tools/aurune-acoustic-trainer/`](./tools/aurune-acoustic-trainer/)）以及轻量化人声分离训练脚本（[`scripts/train-vocal-net.py`](./scripts/train-vocal-net.py)），每款预设均通过 8 项硬性心理声学与防削波数值门禁。

| 旗舰音效 | 听感定位 | 核心声学架构 | 客观指标 |
| --- | --- | --- | --- |
| **Aurune 穹顶全景** | 7.1.4 环绕包裹 | 14ms 零梳状扩散穹顶 BRIR + Mid 人声前景锁中 / Side 伴奏宽声场 | Side `+4.14 dB` · Sub 单声道 `+1.000` · TP `-1.50 dBTP` |
| **Aurune 监听参考** | 工作室参考干声 | 零混响染色的工作室参考曲线标定 + 压缩高频谐波重建 + ISO 226 等响度 | ΔLU `0.011` · Corr `+0.71` · TP `-1.49 dBTP` |
| **Aurune 巨场影院 X** | 强瞬态影院冲击 | Sub + Mid 双频段瞬态重击 + 11ms 5.1 外部化早反射 | 强瞬态起音 · Side `+4.04 dB` · TP `-1.27 dBTP` |
| **Aurune 脉冲母带** | 澎湃低音 + 通透解析 | 次低音基频谐波激励 + 甲类偶次胆机染色 + 高频空气感 + 自定义卷积 | 强低频下潜 + 空气解析 · TP `-1.44 dBTP` |
| **Aurune 极夜监听** | 深夜暖调久听不累 | 精密 BS2B 双耳交叉馈送 + 高频疲劳带柔化 + 低音量等响度 | Side `-4.22 dB` · Corr `+0.88` · TP `-1.53 dBTP` |
| **Aurune 澎湃外放** | 移动设备小喇叭增强 | 2/3/4 次缺失基频谐波合成 + 人声聚焦 + 多段防破音限幅 | 外放响亮清澈零破音 · TP `-1.50 dBTP` |

<table>
  <tr>
    <td align="center" width="54%">
      <img src="docs/assets/readme/32-acoustic-lab-aae2.png" alt="Aurune 声学实验室 · AAE-2 旗舰声学引擎" width="100%" />
      <br />
      <sub><b>Aurune 声学实验室 · AAE-2 控制台</b><br />6 大旗舰预设 + 外置 Mod 预设 · 0–150% 总强度 · 实时双频谱 / 相位 / 真峰值电表</sub>
    </td>
    <td align="center" width="46%">
      <img src="docs/assets/readme/33-acoustic-lab-devices.png" alt="6 种输出设备补偿与开源 AutoEQ 参量导入" width="100%" />
      <br />
      <sub><b>6 种输出设备补偿 & AutoEQ 参量导入</b><br />入耳 / 头戴 / 笔记本 / 手机 / 桌面音箱 / 车载一键校正</sub>
    </td>
  </tr>
</table>

---

## 📱 四、Windows / Android / Web 三端全平台矩阵

| 平台 | 当前版本 | 技术栈 | 专属原生亮点 |
| --- | --- | --- | --- |
| **Windows 10/11 (x64)** | **`Beta v3.1.0`** | Electron 45 + React 19 + SQLite WAL + `koffi` FFI | 64-bit Worklet AAE-2.1、True-Sync v1.0 免 CORS 强制对齐、AuruneVocalNet-v2 AI 分轨、原生动态歌词桌面壁纸、任务栏进度挂件、120fps 悬浮歌词、OBS Stage 网关、可选 mpv WASAPI Hi-Fi、全 6 类 Mod 沙箱、差异热更新 |
| **Android (arm64-v8a)** | **`Beta v2.1.0`** | Capacitor 8 + Kotlin 原生插件 + 原生 C++ WebAudio | 原生 C++ 硬件加速声学链、True-Sync v1.0 逐字同步、61 套一体舞台 + 29×8 双层混搭、横屏自动隐藏沉浸模式、33 款歌词字体、首次启动隐私保护门禁、`direct`（全 6 类沙箱 Mod + 增量 WebPatch 热更新）与 `store`（商店合规纯声明式 Mod）双渠道 |
| **Web / PWA** | **`Beta v3.1.0`** | React 19 + IndexedDB + WebAudio + PWA | **[GitHub Pages 在线直开](https://moyan-jy.github.io/Aurune/)**、支持本地音频拖拽、AAE-2.1、61 套一体舞台 + 29×8 双层混搭与全 6 类 Mod 沙箱导入 |

<table>
  <tr>
    <td align="center" width="32%">
      <img src="docs/assets/readme/34-android-home.png" alt="Aurune Android 手机竖屏主页" width="100%" />
      <br />
      <sub><b>Android 手机端 · 星海主页</b><br />底部极简导航 · 位置隐私开关 · 唱片画廊</sub>
    </td>
    <td align="center" width="68%">
      <img src="docs/assets/readme/35-android-stage.png" alt="Aurune Android 横屏影院舞台" width="100%" />
      <br />
      <sub><b>Android 平板 / 横屏影院舞台</b><br />原生 C++ 硬件加速 AAE-2.1 · 自适应安全区 · 沉浸歌词</sub>
    </td>
  </tr>
</table>

---

## 🎨 五、61 套一体舞台 + 29×8 双层混搭与音乐大脑

- **61 套一体电影舞台 + 29×8 双层正交混搭**：涵盖 **v2.9「狂潮十幕 · Kinetic Unleashed」**（巨构狂想、流金潮壁、星图测绘、暴走巨屏、重锤诗塔、裂幕分镜、穹壁飞镜、狂飙泼彩、暗金翻碑、星芒万花幕）、**v2.8「单字极效 · Glyph-FX 十绝」**（笔锋流火、居合斩字、雷弧跃字、碎晶聚字、炽焰燃字、千镜叠字、幻影疾字、光栅织字、星尘铸字、狂草炸墨）、v2.6/v2.7 艺术电影排版、3D 粒子宇宙，以及 29 套双层歌词层 × 8 套动态材质背景；**全模式自动搭配导演引擎 v2** 100% 覆盖全部 90 套舞台与 48 首防重滑窗，支持视觉调参实验台、33 款歌词字体与 `.meloscene` 导出。
- **沉浸听音与声景白噪**：HRTF 四轨雷达排座、5 套物理声学沉浸舱、4 套 Spatial IR 混响、5 层程序化白噪与 10 段参量 EQ。
- **立体音乐大脑 & AI 副驾 3.0**：3D 立体唱片架、Bento 原位唱词海报墙、全局命令搜索（`Ctrl + K`，拼音首字母瞬搜）、4 档在线音质与全平台封面自动同步；内置离线中文声学规则引擎并兼容自定义大模型 API。
- **纯本地时光年鉴、歌词海报与桌面融合**：本地 SQLite 听歌年鉴、静态空间歌词海报卡、带时间戳私密歌曲笔记、Windows 动态歌词桌面壁纸（全屏游戏自动归零 GPU）、OBS 开放网关与可选自托管 Merkle 云同步。

<table>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/04-mix-sundial-immersive.png" alt="活字日晷 × 漫迹" width="100%" />
      <br />
      <sub><b>原创「活字日晷 × 漫迹」</b></sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/05-mix-acoustic-lathe.png" alt="声纹年轮 × 星野" width="100%" />
      <br />
      <sub><b>原创「声纹年轮 × 星野」</b></sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/02-stage-blackhole.png" alt="3D 黑洞吸积盘舞台" width="100%" />
      <br />
      <sub><b>3D 粒子 · 黑洞吸积盘</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/10-library-3d-shelf.png" alt="音乐大脑 3D 立体唱片架" width="100%" />
      <br />
      <sub><b>音乐大脑 · 3D 立体唱片架</b></sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/11-ai-copilot.png" alt="AI 听歌副驾 3.0" width="100%" />
      <br />
      <sub><b>AI 听歌副驾 3.0</b></sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/30-desktop-wallpaper-panel.png" alt="Windows 动态歌词桌面壁纸" width="100%" />
      <br />
      <sub><b>Windows 原生动态歌词壁纸</b></sub>
    </td>
  </tr>
</table>

---

## 📦 六、下载、安装与 Ed25519 安全高速更新

- **官方开源发布页（全球线路 + Ed25519 签名 + SHA-256）**：**[GitHub Releases 最新正式发布页](https://github.com/MoYan-JY/Aurune/releases/latest)**
- **国内高速分流（蓝奏云）**：**[点击进入下载目录](https://moyan-jy.lanzoul.com/b01jtlz4qh)** · 提取密码：**`Aurune`**
- **网页端免安装体验**：**[Aurune 网页在线版 (GitHub Pages)](https://moyan-jy.github.io/Aurune/)**

| 平台 | 分发形态 | 文件名 | 说明 |
| --- | --- | --- | --- |
| **Windows x64** | **标准安装版（推荐）** | `Aurune-Setup-Beta-v3.1.0.exe` | 白名单安全卸载，支持应用内文件级差异热更新（`app-patch`） |
| **Windows x64** | **绿色解压版** | `Aurune-Beta-v3.1.0-Windows-Portable.zip` | 解压即用，目录可写时支持应用内差异热更新 |
| **Windows x64** | **单文件便携版** | `Aurune-Beta-v3.1.0-Portable.exe` | 单文件随身携带，支持应用内全量原子升级 |
| **Android arm64** | **官网直装版（推荐）** | `Aurune-Android-Beta-v2.1.0-direct-arm64-v8a.apk` | 完整支持全 6 类沙箱 Mod 与应用内增量 WebPatch 热更新 |
| **Android arm64** | **商店合规版** | `Aurune-Android-Beta-v2.1.0-store-arm64-v8a.apk` | 编译期剔除 APK 自安装权限，收敛为纯声明式 Mod |

> **零信任更新保障**：所有平台的更新清单均须通过客户端内置 **Ed25519 公钥** 验签，所有下载包执行全文件流式 **SHA-256** 校验，且严格遵循四端独立发版机制。

---

## 🛠️ 七、开发者工程指南：架构、本地开发与测试

Aurune 采用清晰解耦的 **pnpm Monorepo** 架构，将业务逻辑、声学 DSP、Mod 沙箱运行时与平台桥接层完全分离，便于二次开发、定制扩展与跨端贡献。

### 7.1 分层 Monorepo 架构图

```mermaid
flowchart TB
    subgraph Apps["四端宿主应用 (apps/)"]
        Renderer["apps/renderer<br/>React 19 · Three.js · Liquid Glass 4.0<br/>AAE-2.1 DSP · ModUiRenderer (6 插槽)"]
        Desktop["apps/desktop<br/>Electron 45 · koffi · Ed25519 Updater<br/>MeloModManager & 受控网络代理"]
        Android["apps/android<br/>Capacitor 8 · Kotlin 原生插件<br/>C++ WebAudio · 隐私门禁 & 内部小组件接收器"]
        Core["apps/core-service<br/>SQLite WAL · Stage 网关 · 音频分析"]
    end

    subgraph Packages["共享核心包 (packages/)"]
        Shared["@meloharbor/shared<br/>Schema v1/v2 · mod-validator · aurunemod-archive"]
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
│   ├── renderer/                  # 三端共用前端 UI、AAE-2.1 声学引擎、True-Sync 与 61+29 套舞台
│   ├── desktop/                   # Electron 45 主进程、原生集成、安全更新与 Mod 存储/网络代理
│   ├── android/                   # Capacitor 8 + Kotlin 原生插件（direct / store 双渠道）
│   ├── core-service/              # 本地 SQLite WAL 服务、免 CORS 声学对齐与 Stage 网关
│   └── web-server/                # 可选静态/伴生 Web 服务
├── packages/
│   ├── shared/                    # 全仓类型、真逐字编解码、全模式自动导演、Mod v1/v2 校验器
│   ├── mod-runtime/               # 跨端 Web Worker Mod 沙箱运行时与 6 大能力注册表
│   ├── web-bridge/                # 浏览器 / PWA IndexedDB 宿主桥接实现
│   ├── android-bridge/            # Android Capacitor 宿主桥接与原生插件适配
│   ├── library/ · providers/ · audio-analysis/ · ai-dj/ · sync-protocol/
├── scripts/                       # 打包、Ed25519 签发、许可证聚合与 VocalNet 训练脚本
├── tests/unit/                    # 39 套 Vitest 自动化测试（283 项断言，含逐字同步、舞台与安全红队门禁）
└── tools/                         # PyTorch DDSP 声学训练套件 & Cloudflare 边缘镜像 Worker
```

### 7.3 本地开发、全量测试与发版命令

- **环境要求**：Node.js `>= 20.x`（推荐 Node 22 LTS）、pnpm `>= 9.x`；Android 编译需 JDK 21 + Gradle 8.11 + Android SDK；声学/人声模型训练可选 Python 3.10+ & PyTorch CUDA。

```bash
# 1. 安装依赖
pnpm install

# 2. 全量构建（13 个 workspace 工程：packages + core + desktop + renderer）
pnpm build

# 3. 类型检查 & 全量 39 套单元测试（283 用例：含 True-Sync 逐字门禁、舞台物理核、安全加固与 Mod v2 沙箱红队测试）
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

本项目依据 **[GNU General Public License v3.0 (GPL-3.0-only)](./LICENSE)** 开源发布。

- **Copyleft 条款**：您可以依据 GPL-3.0 协议自由使用、学习、修改与再分发本项目；任何修改或衍生分发均须保留本协议、标注修改说明，并以相同的 **GPL-3.0** 协议公开对应源代码（详阅 [NOTICE](./NOTICE)）。
- **第三方依赖许可**：全部运行时第三方依赖（MIT / Apache-2.0 / ISC 等 GPL-3.0 兼容协议）的完整许可原文汇总于 **[THIRD-PARTY-LICENSES.txt](./THIRD-PARTY-LICENSES.txt)** 并随安装包分发；`Aurune-Mod-SDK` 采用宽松 **MIT** 协议，方便社区开发者自由编写与分发自己的 Mod。
- **可选外部工具零捆绑**：`FFmpeg` 与 `mpv` 严禁且未随安装包打包分发，仅在用户本机已安装时按需外部调用。
- **无担保与第三方免责**：本软件按“原样”（AS IS）提供，不附带任何明示或默示担保；第三方流媒体平台名称与商标仅用于说明个人账号兼容能力，归各自权利人所有。详情请参阅 **[DISCLAIMER.md](./DISCLAIMER.md)**。

---

<div align="center">
  <sub>欢迎开发者基于 <b>Aurune-Mod-SDK</b> 共建插件生态，如果 <b>Aurune</b> 帮到了你，欢迎点亮右上角的 ⭐ <b>Star</b>！</sub>
</div>
