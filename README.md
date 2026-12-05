<div align="center">

<img src="docs/assets/readme/brand-banner.svg" alt="Aurune — 双层正交混搭舞台 · 3D 空间声场 · 沉浸式无损桌面音乐播放器" width="100%" />

<br />
<br />

[![Latest Release](https://img.shields.io/github/v/release/MoYan-JY/Aurune?include_prereleases&label=Latest%20Release&color=e6c37a&style=flat-square)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0f172a?style=flat-square&logo=windows11&logoColor=e6c37a)](https://github.com/MoYan-JY/Aurune/releases/latest)
[![Electron](https://img.shields.io/badge/Electron-36-1c2434?style=flat-square&logo=electron&logoColor=9feaf9)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-1e293b?style=flat-square&logo=typescript&logoColor=3178c6)](https://www.typescriptlang.org/)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0--only-2563eb?style=flat-square)](./LICENSE)
[![Downloads](https://img.shields.io/github/downloads/MoYan-JY/Aurune/total?label=Downloads&color=10b981&style=flat-square)](https://github.com/MoYan-JY/Aurune/releases)

<p align="center">
  <img src="https://img.shields.io/badge/%E7%BD%91%E6%98%93%E4%BA%91%E9%9F%B3%E4%B9%90-c8102e?style=flat-square" alt="网易云音乐" />
  <img src="https://img.shields.io/badge/QQ%20%E9%9F%B3%E4%B9%90-12a150?style=flat-square" alt="QQ 音乐" />
  <img src="https://img.shields.io/badge/%E9%85%B7%E7%8B%97%E9%9F%B3%E4%B9%90-1e78e6?style=flat-square" alt="酷狗音乐" />
  <img src="https://img.shields.io/badge/%E6%B1%BD%E6%B0%B4%E9%9F%B3%E4%B9%90-00a896?style=flat-square" alt="汽水音乐" />
</p>

<br />

**Aurune** 是一款面向桌面端的**沉浸式无损音乐播放器、端侧声场实验室与动态歌词视觉创作空间**。<br />
由 **青岛萬视工坊传媒工作室（作者：MoYan）** 独立净室研发，依据 **[GNU GPL v3.0](./LICENSE)** 协议完整开源。

[✨ 核心亮点全景](#-核心亮点全景) ·
[🎨 107 套视觉舞台](#-一视觉舞台引擎811-双层混搭--19-套经典-3d-舞台) ·
[🎧 沉浸声场与扒谱](#-二专业音频与听音实验室) ·
[🧠 音乐大脑与 AI 副驾](#-三音乐大脑多平台聚合与-ai-听歌副驾-30) ·
[🎬 创作工坊与档案](#-四创作工坊与个人音乐档案) ·
[🖥️ 桌面融合与生态](#-五windows-桌面深度融合外观定制开放生态与安全更新) ·
[📦 下载与升级](#-六下载安装与升级指南windows-x64) ·
[🏗️ 架构与开发](#-七快捷键速查技术架构与本地开发) ·
[🗺️ 跨端路线](#-八跨端演进路线roadmap) ·
[⚖️ 开源合规](#-九开源许可协议与合规声明)

</div>

---

## ✨ 核心亮点全景

Aurune 将**无损播放、实时 3D/2D 歌词编舞、纯 WebAudio 空间声场、多平台与私有 NAS 聚合、动态歌词 PV 创作、Windows 动态歌词桌面壁纸**融为一体，坚持本地优先、零隐私上传与安全验签更新：

| 能力模块 | 核心特性 |
| --- | --- |
| **🎨 视觉舞台引擎（107 套）** | 独创 **8 × 11 = 88 种双层正交混搭舞台**（含 5 大 Aurune 原创交互）+ 完整兼容 **19 套经典 3D 粒子/丝绸黑胶舞台**；5 秒无操作自动淡出 UI 进入纯画面沉浸态；内置**视觉调参实验台**与声明式主题沙箱。 |
| **🎧 端侧专业音频实验室** | **4 大纯 WebAudio 沉浸引擎**（HRTF 四轨雷达排座 / 5 套声学沉浸舱 / 副歌呼吸 M/S 动态声场 / 黑胶落针与 4-7-8 助眠海浪）+ **四轨分轨 KTV 消人声与 ±6 半音保调变速练唱扒谱** + 4 套空间卷积混响 & 5 层程序化白噪 + 可选 **mpv WASAPI Hi-Fi 独占直通**。 |
| **🌐 多源统一曲库与封面同步** | 原生聚合 **网易云音乐 / QQ 音乐 / 酷狗音乐 / 汽水音乐** 独立隔离窗扫码登录 + 本地无损曲库 + **Navidrome / OpenSubsonic 私有 NAS 直连**；支持**一键同步全平台歌曲封面**、**智能歌手去重合并**、**两阶段零污染防试听预检**与中/英/日/韩双语歌词原译排版。 |
| **🤖 AI 听歌副驾 3.0** | 内置纯离线中文声学规则引擎，亦支持接入自定义大模型 API；一句话联动切换舞台、混响、白噪并按 **Camelot 调性谐波排单**，支持不打断当前播放的 15 秒预听与一键撤销。 |
| **🎬 创作工坊与个人档案** | 双通道动态歌词 PV 导出（**16:9 / 9:16 竖屏安全区 / 1:1**，支持免 FFmpeg 极速 MP4 及可选 FFmpeg RTX NVENC 0 掉帧 / 透明 Alpha MOV & WebM）、静态歌词海报卡、纯本地**时光年鉴**与带时间戳锚点的**私密听歌日记**。 |
| **🖥️ Windows 桌面深度融合** | 无需第三方壁纸软件，基于 `koffi` 零编译 Win32 FFI 一键设为 **Win10 / Win11 24H2 原生动态歌词桌面壁纸**（全屏游戏自动停帧归零 GPU、`Ctrl+Alt+W` 秒退）；配套底部**透明任务栏进度挂件**、桌面置顶悬浮歌词与迷你胶囊窗。 |
| **🔒 开放生态与安全更新** | 内置 **Stage 开放网关**（OBS 透明直播源 + 局域网 6 位配对码手机扫码遥控）、**256 桶 Merkle 可选云同步**（强断言零凭据上传），以及 **Ed25519 数字签名 + SHA-256 全文件校验 + 文件级差异在线更新引擎**。 |

<table>
  <tr>
    <td align="center" width="42%">
      <img src="docs/assets/readme/00-startup-splash.png" alt="Aurune 黑胶微纹星轨启动页" width="100%" />
      <br />
      <sub><b>全新 Aurune 仪式启动页</b><br />A1 黑胶微纹星轨徽标 · 曜石黑金渐显</sub>
    </td>
    <td align="center" width="58%">
      <img src="docs/assets/readme/01-home-gallery.png" alt="Aurune 星海画廊主页" width="100%" />
      <br />
      <sub><b>全新「星海画廊」主页</b><br />居中主视觉露出 3D 星海黑洞 · 实时问候/时钟/天气 · 标签化横向唱片画廊 · 2K/4K 流体字号</sub>
    </td>
  </tr>
</table>

---

## 🎨 一、视觉舞台引擎：8×11 双层混搭 + 19 套经典 3D 舞台

### 1.1 双层正交混搭舞台（8 套背景材质 × 11 套歌词编舞 = 88 种组合）

Aurune 将**背景材质层**与**歌词编舞层**彻底正交解耦，可任意跨层组合出 88 套风格迥异的动态歌词画卷，并包含 **5 大 Aurune 原创视觉交互**：

- **8 套独立背景材质层**：`漫迹`（半调印刷纸韵）、`墨境`（东方宣纸水墨）、`液态瓷光`、`建筑折纸`、`星野`、`莫奈`、`雨夜车窗擦雾`（**原创**：零点列车雨滴轨迹与透光擦雾交互）、`经典底`。
- **11 套独立歌词编舞层**：`时计`（连续阻尼星盘齿轮与亚像素抗锯齿）、`镜台`、`阶梯宋体`、`高燃 HUD`（实时 BPM / 能量遥测）、`凝影`、`浮影`、`导演切幕`，以及 **4 大原创交互编舞**：
  1. **`四轨生态`（原创）**：人声 / 鼓点 / 贝斯 / 伴奏四路声律独立驱动水墨粒子生态；
  2. **`声纹年轮`（原创）**：随曲目播放进度实时雕刻专属金丝声纹唱片，左上角支持一键保存声纹海报；
  3. **`物理沙盒`（原创）**：鼠标滑过歌词词块即可物理弹飞碰撞，长按 0.6 秒一键钉星并写入歌曲私密笔记；
  4. **`活字日晷`（原创）**：东方活字印刷方印随音乐节拍逐字朱红点亮。
- **纯画面沉浸播控**：双层混搭舞台下 **5 秒无操作自动淡出顶栏与控件**进入纯画面沉浸态；亮面背景自动适配通透磨砂玻璃顶栏与右侧影院控制坞，按 `F` 键可一键折叠为底部极简微光胶囊并展示「即将切入」下一曲卡片。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/04-mix-sundial-immersive.png" alt="活字日晷 × 漫迹 沉浸态" width="100%" />
      <br />
      <sub><b>原创「活字日晷 × 漫迹」</b> · 亮面通透磨砂顶栏 + 活字朱红点亮与印章</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/13-mix-prism-origami.png" alt="阶梯宋体 × 建筑折纸" width="100%" />
      <br />
      <sub><b>「阶梯宋体 × 建筑折纸」</b> · 建筑几何棱镜构图 + 右侧磨砂影院控制坞</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/05-mix-acoustic-lathe.png" alt="声纹年轮 × 星野" width="100%" />
      <br />
      <sub><b>原创「声纹年轮 × 星野」</b> · 实时雕刻专属声纹轨道，一键导出声纹海报</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/14-mix-physics-sandbox.png" alt="物理沙盒 × 莫奈" width="100%" />
      <br />
      <sub><b>原创「物理沙盒 × 莫奈」</b> · 鼠标滑过词块物理弹飞，长按 0.6s 钉星记笔记</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/15-mix-clockwork-halftone.png" alt="时计星盘齿轮 × 漫迹" width="100%" />
      <br />
      <sub><b>「时计星盘齿轮 × 漫迹」</b> · 连续平滑阻尼星盘齿轮与半调印刷质感</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/16-mix-stem-terrarium.png" alt="四轨生态 × 墨境" width="100%" />
      <br />
      <sub><b>原创「四轨生态 × 墨境」</b> · 人声 / 鼓点 / 贝斯 / 伴奏四路声律驱动东方水墨</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/06-mix-hud-starfield.png" alt="高燃 HUD × 星野" width="100%" />
      <br />
      <sub><b>「高燃 HUD × 星野」</b> · 实时 BPM / 能量遥测与霓虹色差切镜编舞</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/07-mix-train-window.png" alt="浮影 × 雨夜车窗擦雾" width="100%" />
      <br />
      <sub><b>原创「浮影 × 雨夜车窗」</b> · 零点列车雨滴划痕与车窗霓虹光斑透景</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/08-mix-monet-shadow.png" alt="凝影 × 莫奈" width="100%" />
      <br />
      <sub><b>「凝影 × 莫奈」</b> · 莫奈笔触光影与大字背景压纹电影排版</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/12-live-workbench.png" alt="视觉调参实验台 Live Stage Workbench" width="100%" />
      <br />
      <sub><b>视觉调参实验台 · Live Workbench</b> · 6 维精调、快照 A/B 对比与 <code>.meloscene</code> 导出</sub>
    </td>
  </tr>
</table>

### 1.2 19 套经典 3D 粒子与丝绸大黑胶舞台 + 调参实验台 & 主题沙箱

- **19 套经典预设全兼容**：黑洞吸积盘、三体三日、星云旋涡、环绕星轨、量子球体、流沙消散、赛博立方、封面浮雕、丝绸大黑胶、雨窗手笺、潮汐排版、回声卷轴、双声对白、极简静画等。
- **3D 空间分离交互**：左键拖拽平移歌词、拖拽空白旋转 3D 粒子星海、滚轮自由缩放、双击一键回正、单击空白激发星尘涟漪；支持**封面智能取色**与**自定义图片 / 循环视频背景**。
- **双语歌词原译一体排版**：支持纯外语及中英 / 中日 / 中韩混合分句翻译，译文与原歌词在所有 3D / Canvas 舞台均自动计算安全行距防重叠；支持单句复读（`R`）、`-0.2s / +0.2s` 校轴与 A-B 区间循环。
- **视觉调参实验台 & 视觉主题沙箱**：实时精调声律能量强度、粒子/纹理密度、辉光晕染、动效流速、景深柔焦、歌词字号倍率，支持导出 `.meloscene` 场景包（自动剥离个人隐私字段）或导入声明式 `melomod.json` 主题包（严格拦截脚本与原型注入，带安全模式开关）。

<table>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/02-stage-blackhole.png" alt="3D 粒子黑洞吸积盘舞台" width="100%" />
      <br />
      <sub><b>3D 粒子 · 黑洞吸积盘</b><br />分离空间交互 · 星尘涟漪 · 精简底栏</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/17-stage-three-body.png" alt="3D 粒子三体三日引力舞台" width="100%" />
      <br />
      <sub><b>3D 粒子 · 三体三日</b><br />三体引力星轨随节拍实时律动</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/03-stage-vinyl.png" alt="丝绸大黑胶氛围舞台" width="100%" />
      <br />
      <sub><b>经典黑胶 · 丝绸光影</b><br />右侧大黑胶旋转 + 封面取色氛围</sub>
    </td>
  </tr>
</table>

---

## 🎧 二、专业音频与听音实验室

### 2.1 四大纯 WebAudio 沉浸听音引擎（零额外插件，开箱即用）
1. **A1 · 3D 双耳空间声场（HRTF 四轨雷达排座）**：内置「Livehouse 前排」「星轨 360°」「耳畔私语」「自定义雷达」预设，可在可视化声场雷达上自由拖动 **人声 / 鼓点 / 贝斯 / 伴奏** 四路声源方位，声随景动。
2. **A2 · 五大物理声学沉浸舱**：**暖机磁带、深海潜航（浮出水面滤波过渡）、雨夜车厢、隔壁深夜、深夜轻语（等响度护耳）**，支持近场 ↔ 远场距离感滑杆无级调节。
3. **A3 · 副歌呼吸动态声场（M/S 立体声展宽）**：依据音乐实时能量动态呼吸展宽声场宽度、空气感高频与温暖低频。
4. **A4 · 聆听仪式与助眠同调微声**：内置程序化 **黑胶落针（0.45s）/ 磁带入仓（0.45s）** 起播仪式、**4-7-8 呼吸节奏助眠海浪**，以及 **Camelot 同调交互微声**。

### 2.2 四轨分轨与练唱扒谱工坊
- **实时中置人声分离 DSP**：无需预先下载大模型，一键切换「原曲平衡」「KTV 消人声伴奏」「纯人声清唱提取」「鼓贝斯节拍扒谱」四大模式，四路独立推子（Vocals / Drums / Bass / Other）精细微调。
- **专业练唱升降调与保调变速**：支持 **±6 半音升降调** 与 **保调变速（不跑调）**（探测到本机安装 FFmpeg 时自动升级为 `librubberband` 保共振峰高音质算法），全链路内置 `15ms` 抗拉链平滑与 `0.95 tanh` 软限幅防削波。

### 2.3 声景混响、多段 EQ 与 Hi-Fi 独占直通
- **联动天气的一键沉浸配方**：「雨夜独白」「25min 深空番茄钟」「30min 静夜入眠」，一键联动舞台视觉 + 空间混响 + 环境白噪 + 睡眠定时。
- **4 套空间卷积混响（Spatial IR）**：唱片室 / 礼堂 / 黑胶酒馆 / 音乐厅，干湿比无级可调。
- **5 层程序化零体积白噪音**：细雨叩窗、海浪潮汐、壁炉微火、深夜晚风、黑胶底噪，纯算法合成零音轨体积，支持「**暂停仍陪伴**」。
- **音频工坊 & Hi-Fi 独占直通**：10 段参量 EQ、多声卡输出设备热切换、睡眠渐弱定时（15 / 30 / 60 分钟或播完本首 / 本专辑，结束前 10 秒平滑淡出）；本机安装可选外部 **mpv** 时支持开启 **WASAPI Hi-Fi 独占直通**（自动旁路 WebAudio 保证 Bit-Perfect 纯净输出）。

<table>
  <tr>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/09-immersive-audio.png" alt="4 大纯 WebAudio 沉浸听音引擎" width="100%" />
      <br />
      <sub><b>4 大纯 WebAudio 沉浸引擎</b><br />HRTF 四轨雷达 + 5 沉浸舱 + M/S 声场 + 仪式</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/18-stem-mixer-karaoke.png" alt="四轨分轨与练唱扒谱工坊" width="100%" />
      <br />
      <sub><b>四轨分轨与练唱扒谱工坊</b><br />KTV 消人声 / ±6 半音升降调 / 保调变速</sub>
    </td>
    <td align="center" width="33.3%">
      <img src="docs/assets/readme/19-soundscape-reverb.png" alt="声景白噪与空间卷积混响" width="100%" />
      <br />
      <sub><b>声景白噪与空间混响</b><br />天气推荐配方 + 4 套 Spatial IR + 5 层白噪</sub>
    </td>
  </tr>
</table>

---

## 🧠 三、音乐大脑、多平台聚合与 AI 听歌副驾 3.0

### 3.1 四大音乐平台聚合 + 本地无损 + 私有 NAS 直连

<p>
  <img src="https://img.shields.io/badge/%E7%BD%91%E6%98%93%E4%BA%91%E9%9F%B3%E4%B9%90-c8102e?style=flat-square" alt="网易云音乐" />
  <img src="https://img.shields.io/badge/QQ%20%E9%9F%B3%E4%B9%90-12a150?style=flat-square" alt="QQ 音乐" />
  <img src="https://img.shields.io/badge/%E9%85%B7%E7%8B%97%E9%9F%B3%E4%B9%90-1e78e6?style=flat-square" alt="酷狗音乐" />
  <img src="https://img.shields.io/badge/%E6%B1%BD%E6%B0%B4%E9%9F%B3%E4%B9%90-00a896?style=flat-square" alt="汽水音乐" />
</p>

> <sub>*以上平台名称仅用于如实说明个人账号兼容对接能力，Aurune 与上述第三方平台无官方隶属或授权关系，相关名称与商标权归各自权利人所有。*</sub>

- **四大平台独立安全隔离窗登录**：原生支持 **网易云音乐、QQ 音乐、酷狗音乐、汽水音乐** 独立会话隔离窗扫码授权（凭据经 Windows DPAPI 硬件加密）、一键同步歌单与跨平台聚合搜歌（支持本地无损优先）；内置**全平台连通性与权益自检**（自动抹除 Cookie / Token / 手机号 / 公网 IP 脱敏输出）。
- **两阶段零污染防试听预检**：遇到平台 30 秒试听或受限 VIP 曲目时，先在后台静默预检并并行从本地无损、私有 NAS 及其他已授权平台检索完整可播替代版本；即使取消弹窗，也**绝不中断或串改**当前正在播放的歌曲与进度。
- **本地无损 + Navidrome / OpenSubsonic 私有 NAS 直连**：原生畅播 FLAC / WAV / APE / ALAC / AIFF / MP3 / OGG / OPUS 等本地无损与有损音频，支持文件夹实时增量监听与断链一键重定位；原生直连 **Navidrome / OpenSubsonic 私有 NAS**（标准 Subsonic v1.16.1 MD5 加盐 Token、无损串流、专辑/歌单同步与逐字歌词）。

### 3.2 立体音乐大脑、一键全平台封面同步 & AI 听歌副驾 3.0
- **多视图立体曲库与智能歌手合并**：提供 **3D 立体唱片架**、**平面网格**、**Bento 序号原位唱词海报墙**（当前播放曲目居中放大并在封面上原位滚动歌词）、歌手 / 文件夹 / 我喜欢 / 自建歌单 / 最近播放多维导航；内置**智能歌手规范化聚合**，自动合并空格、标点、大小写差异导致的同名歌手（如 `G.E.M.邓紫棋` 与 `G.E.M. 邓紫棋`）。
- **一键同步全平台歌曲封面 & 智能批量洗库（Batch Enrich）**：支持一键并行补全**本地内嵌/同目录、NAS、网易云、酷狗、QQ、汽水**全部缺封面曲目；批量洗库还可低占用补全高分逐字歌词（防 Live / Remix 串词）并提取真实 **BPM 节拍网格、Camelot 调性与尾奏响度斜率**。
- **全局命令搜索栏（`Ctrl + K`）**：任意页面秒开，支持歌名、歌手、专辑与**拼音首字母**（如 `sjhs`）毫秒级瞬搜，并支持一键把搜索词交给 AI 副驾。
- **AI 听歌副驾 3.0**：一句自然语言（例如 *「外面在下雨，帮我切雨窗手笺、开细雨声和唱片室混响，再按调性平滑接 3 首舒缓纯音乐」*）即可跨模态联动舞台、音效与谐波排单；内置纯离线规则引擎，也可随时在设置中配置自定义大模型 API Key，支持 15 秒不打断试听与一键撤销。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/29-four-platforms-nas.png" alt="四大音乐平台聚合登录与 Navidrome 私有 NAS 直连" width="100%" />
      <br />
      <sub><b>四大平台聚合 + Navidrome 私有 NAS + 一键同步全平台封面</b> · 隔离窗扫码与 DPAPI 加密直连</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/11-ai-copilot.png" alt="AI 听歌副驾 3.0" width="100%" />
      <br />
      <sub><b>AI 听歌副驾 3.0</b> · 自然语言跨模态调景、谐波排单与 15s 不打断试听</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/10-library-3d-shelf.png" alt="音乐大脑 3D 立体唱片架" width="100%" />
      <br />
      <sub><b>音乐大脑 · 3D 立体唱片架</b> · 实体唱片陈列质感与多维曲库分类</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/25-bento-poster-wall.png" alt="Bento 序号原位唱词海报墙" width="100%" />
      <br />
      <sub><b>Bento 序号原位唱词海报墙</b> · 播放态封面放大聚焦 + 封面原位跳动唱词</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/23-command-bar-nas.png" alt="全局命令搜索栏与跨平台聚合搜歌" width="100%" />
      <br />
      <sub><b>全局命令栏（<code>Ctrl + K</code>）</b> · 拼音首字母瞬搜与跨平台聚合直达</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/28-batch-enrich.png" alt="曲库智能批量洗库 Batch Enrich" width="100%" />
      <br />
      <sub><b>曲库智能批量洗库 · Batch Enrich</b> · 一键补全封面、逐字歌词与真实 BPM / Camelot 调性</sub>
    </td>
  </tr>
</table>

---

## 🎬 四、创作工坊与个人音乐档案

- **双通道动态歌词 PV 导出**：自由勾选歌词片段（支持高潮前 6 句 / 全选 / Shift 连选），一键切换 **16:9 横屏**（B站 / YouTube）、**9:16 竖屏**（内置抖音 / 小红书 / 视频号安全区参考线）、**1:1 方形**；内置免 FFmpeg **通道 A 极速 MP4**，本机安装 FFmpeg 后自动解锁 **通道 B · RTX NVENC 逐帧确定性 0 掉帧 MP4** 以及 **透明 Alpha MOV（ProRes 4444）/ WebM（VP9）**（可直接拖入剪映 / Premiere 透明叠加）。
- **静态空间歌词海报卡**：自由挑词（最多 20 句）、自适应长海报排版、自定义背景图与时刻水印，一键复制剪贴板或导出高清 PNG。
- **纯本地时光年鉴**：完全基于本地 SQLite 聆听记录实时凝练（零账号 Cookie / IP 上传），支持按**月度 / 季度 / 年度 / 全部**生成专属听歌人格、24 小时陪伴时钟分布、BPM 与 Camelot 调性光谱、心选循环 Top 5 与精选笔记摘录，一键导出高清 PNG 长图。
- **私密歌曲笔记 · 听歌日记**：在舞台按 `N` 键自动捕获当前播放时间戳（如 `[01:05]`）与对应歌词，支持 `#深夜共鸣` / `#词境金句` / `#编曲惊艳` / `#练唱要点` / `#回忆坐标` 标签分类，随时一键**导出 Markdown 日记**。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/20-creative-pv-export.png" alt="双通道动态歌词 PV 导出" width="100%" />
      <br />
      <sub><b>双通道动态歌词 PV 导出</b> · 16:9 / 9:16 安全区 / 1:1 · RTX NVENC 0 掉帧 & 透明 Alpha</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/21-lyric-poster-card.png" alt="静态空间歌词海报卡" width="100%" />
      <br />
      <sub><b>静态空间歌词海报卡</b> · 自由挑词（最多 20 句）、自定义背景与高清 PNG 导出</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/26-harbor-wrapped.png" alt="Aurune 纯本地时光年鉴" width="100%" />
      <br />
      <sub><b>纯本地时光年鉴</b> · 24h 陪伴分布、BPM / Camelot 调性光谱与高清长图导出</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/27-song-notes.png" alt="私密歌曲笔记听歌日记" width="100%" />
      <br />
      <sub><b>私密歌曲笔记 · 听歌日记</b> · 自动时间戳锚点、标签归档与一键导出 Markdown</sub>
    </td>
  </tr>
</table>

---

## 🖥️ 五、Windows 桌面深度融合、外观定制、开放生态与安全更新

- **Win10 / Win11 24H2 原生动态歌词桌面壁纸**：基于 `koffi` 零编译 Win32 FFI 与双架构 WorkerW 探针，零重启将 3D / 8×11 视觉舞台直接挂载至 Windows 桌面底层；支持**多显示器独立指定**、**裸桌面鼠标星波涟漪互动**（绝不拦截桌面图标点击与右键菜单）、**全屏游戏 / 视频遮挡自动停帧（GPU 占用归零）**，随时按 `Ctrl + Alt + W` 或托盘右键秒退。
- **底部透明任务栏挂件 & 桌面悬浮组件**：默认优雅贴合 Windows 任务栏显示曲目与实时歌词，鼠标悬浮展开即可直接**拖动歌曲进度条**与切歌；同时内置**桌面置顶悬浮歌词**（支持锁定穿透）、**迷你胶囊播放窗**、单实例托盘防多开与全局媒体快捷键。
- **Stage 开放网关（OBS 透明直播源 + 手机扫码遥控）**：默认仅监听本机 `127.0.0.1:19735` 供 OBS 浏览器源透明叠加（检测到 OBS 活跃连接时主窗自动省电降帧）；勾选启用局域网遥控后生成 **6 位动态 Bearer 配对码**与二维码，手机浏览器扫码即可远控播控与 AI 副驾。
- **空间调景&设置 + 液态水晶玻璃外观**：支持个人中心自定义昵称、签名与 **1:1 圆形裁剪本地托管头像**；提供 **6 大主题配色**（黑金典藏、黑曜玫瑰金、极简星银白、深空苍蓝、黑金翡翠绿、暗夜星云紫）+ 任意自定义色；支持**玻璃底色浓度、光学模糊度（0–36px）、边缘高光倒角**微调，以及 **4 档画质能耗档位（极致 60 / 平衡 60 / 省电 30 / 零动效）**与硬件加速开关。
- **256 桶 Merkle 可选云同步**：支持自托管 `Node + SQLite` 或 `Cloudflare Workers + D1`（仓库内置 `deploy/sync-server/`），仅同步视觉调景、自建歌单、歌词偏移与歌曲笔记，**强断言零平台凭据上传**。
- **安全在线更新引擎（Ed25519 + 差异热更新）**：内置 **Ed25519 离线数字签名验签 + 全文件流式 SHA-256 校验 + HTTP 206 断点续传**；优先启用**文件级差异补丁更新**（逐文件比对哈希，未变文件零写入，异常自动全量回滚），在不满足差异条件时自动无缝兜底全量静默升级并重启。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/30-desktop-wallpaper-panel.png" alt="Windows 动态歌词桌面壁纸控制台" width="100%" />
      <br />
      <sub><b>Windows 动态歌词桌面壁纸控制台</b> · 多屏指定 / 裸桌面星波涟漪 / 全屏游戏自动停帧</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/22-wallpaper-gateway-qr.png" alt="Stage 开放网关 OBS 透明源与手机扫码遥控" width="100%" />
      <br />
      <sub><b>Stage 开放网关（OBS & 手机扫码遥控）</b> · OBS 透明源 + 6 位动态配对码（隐私位已脱敏）</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/readme/24-me-center-theme.png" alt="液态水晶玻璃外观与主题配色定制" width="100%" />
      <br />
      <sub><b>空间调景&设置 · 液态水晶玻璃外观</b> · 6 大主题配色 + 任意自定义色 + 光学模糊精调</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/readme/31-updater-and-oss.png" alt="Aurune 安全在线更新与开源合规声明面板" width="100%" />
      <br />
      <sub><b>安全在线更新与开源合规面板</b> · 单一正式发布通道 · Ed25519 验签 · GPL-3.0 许可声明</sub>
    </td>
  </tr>
</table>

---

## 📦 六、下载、安装与升级指南（Windows x64）

前往 **[GitHub Releases 最新正式发布页](https://github.com/MoYan-JY/Aurune/releases/latest)** 下载对应形态：

| 分发形态 | 文件名示例 | 适用场景与更新体验 |
| --- | --- | --- |
| **标准安装版（推荐）** | `Aurune-Setup-Beta-vX.Y.Z.exe` | 一键安装并自动创建快捷方式；内置零误删白名单卸载保护，支持**应用内文件级差异更新**与一键静默覆盖升级（100% 保留本地曲库、歌单与设置）。 |
| **绿色解压版** | `Aurune-Beta-vX.Y.Z-Windows-Portable.zip` | 解压即用、不写系统安装项；安装目录可写时同样支持应用内一键差异热更新。 |
| **单文件便携版** | `Aurune-Beta-vX.Y.Z-Portable.exe` | 单一可执行文件，适合 U 盘随身携带；支持应用内原地原子替换升级。 |

### 🔄 老版本无缝升级说明
- 已安装旧版（`Beta v2.3.x` / `v2.2.x`）的**标准安装版**与**单文件便携版**可直接在应用内点击「检查更新」一键升级至 **Aurune Beta v2.4.0+**；升级后自动继承全部本地曲库、歌单、头像、设置与四大平台登录态，**零数据丢失**。
- 旧版**绿色解压版（ZIP）**升级至 `Aurune Beta v2.4.0` 时，直接从 Release 页下载最新 `Aurune-Beta-v2.4.0-Windows-Portable.zip` 解压启动即可（同样自动继承 100% 原有数据）；升级后从 `Beta v2.4.1+` 起恢复应用内一键差异热更新。

> **完整性校验与可选外部工具（零捆绑）**
> - 每个 Release 均附带 `SHA256SUMS.txt` 以及经离线 Ed25519 私钥签名的 `update-manifest.json` + `update-manifest.sig`。
> - 遵循开源许可合规红线，Aurune **不随安装包捆绑 `FFmpeg` 或 `mpv`**；日常播放、3D/8×11 舞台、WebAudio 沉浸声场与在线更新均开箱即用。若您本机已自行安装 `FFmpeg`（用于通道 B 高阶 PV / Alpha 视频导出与 `librubberband` 保调变速）或 `mpv`（用于 Hi-Fi WASAPI 独占直通），软件会自动探测并按需通过外部子进程调用。

---

## 🏗️ 七、快捷键速查、技术架构与本地开发

### 常用快捷键速查

| 快捷键 | 功能说明 |
| --- | --- |
| `Space` | 全局播放 / 暂停（非文本输入状态） |
| `Ctrl + K` | 呼出全局命令搜索栏（支持歌名 / 歌手 / 专辑 / 拼音首字母） |
| `F` | 双层混搭舞台中折叠 / 展开右侧影院控制坞 |
| `R` | 单句复读当前歌词 |
| `N` | 舞台页面快速记录当前歌曲私密笔记（自动锚定播放时间戳） |
| `F11` | 切换全屏沉浸模式 |
| `Ctrl + Alt + W` | 全局快捷键一键秒退 Windows 动态歌词桌面壁纸 |
| `Ctrl + Shift + P` | 开关实时性能监控 HUD |
| `Esc` | 逐级关闭当前弹窗 / 抽屉 / 退出全屏 / 返回主页 |

### 工程架构（pnpm Workspace Monorepo）

Aurune 采用严格解耦的分层 Monorepo 架构，渲染层、核心音频/数据服务层与桌面宿主清晰隔离，为跨平台独立演进奠定基础：

```mermaid
flowchart LR
    UI["apps/renderer<br/>React 19 + Vite + Three.js + WebAudio"]
    Shell["apps/desktop<br/>Electron 36 + koffi FFI + Ed25519 Updater"]
    Core["apps/core-service<br/>SQLite WAL + Stage 开放网关 + 音频分析"]
    Pkgs["packages/*<br/>shared · library · providers · ai-dj · audio-analysis · sync-protocol"]

    UI <-->|IPC / Secure Protocol| Shell
    UI <-->|Core RPC & WS| Core
    Shell -->|UtilityProcess 托管| Core
    Core --> Pkgs
    UI --> Pkgs
```

| 层级 | 路径 | 职责说明 |
| --- | --- | --- |
| **桌面宿主** | `apps/desktop` | Electron 36 主进程、系统托盘与任务栏挂件、`koffi` 动态壁纸、DPAPI 凭据保险库、Ed25519 安全验签更新引擎 |
| **视觉与交互** | `apps/renderer` | React 19 + Zustand + Three.js 3D 粒子舞台 + 8×11 Canvas 混搭舞台 + 4 大 WebAudio 沉浸引擎 |
| **本地核心服务** | `apps/core-service` | SQLite WAL 曲库持久化、全平台封面同步、双语歌词缓存、OBS / 局域网手机遥控网关、外部 FFmpeg / mpv 按需桥接 |
| **共享核心包** | `packages/*` | `shared`、`library`、`providers`、`ai-dj`、`audio-analysis`、`sync-protocol` |
| **可选云同步** | `deploy/sync-server` | 自托管 Node + SQLite / Cloudflare Workers + D1 的 256 桶 Merkle 同步参考服务端 |

### 本地开发与打包

- **环境要求**：Node.js `>= 20.x`（推荐 Node 22 LTS）、pnpm `>= 9.x`、Windows 10 / 11 x64

```bash
# 1. 安装依赖
pnpm install

# 2. 编译全部工作区包、核心服务、桌面主进程与渲染层
pnpm build

# 3. 启动本地开发模式
pnpm dev

# 4. 类型检查、单元测试与真实 Electron 端到端测试
pnpm typecheck
pnpm test
pnpm test:e2e

# 5. 刷新第三方开源许可清单并打包 Windows 制品（Setup / Portable / Zip / AppPatch）
pnpm license:generate
pnpm pack:win
```

---

## 🗺️ 八、跨端演进路线（Roadmap）

各端按平台独立维护更新清单（含 Ed25519 签名）与发版节奏，按以下顺序稳步推进、互不阻塞：

- [x] **1. Windows（`win32-x64`）**：已完成 8×11 双层混搭舞台、19 套 3D 粒子/黑胶舞台、4 大 WebAudio 沉浸引擎、四轨练唱扒谱、四大平台 + NAS 聚合、动态歌词桌面壁纸、任务栏进度挂件、创作工坊与 Ed25519 安全更新体系（持续高频迭代中）
- [ ] **2. Android（`android-arm64`）**：移动端沉浸舞台与双语歌词、本地无损播放、私有 NAS 直连、局域网互连遥控与独立 APK 验签更新规划中
- [ ] **3. HTML / Web（浏览器 & PWA 端）**：轻量化跨平台网页端与局域网 / 自托管服务直连，打开浏览器即可体验 Aurune 视觉舞台与云端曲库规划中
- [ ] **4. macOS（`darwin-arm64` / `darwin-x64`）**：Apple Silicon & Intel 双架构原生适配、macOS 菜单栏播控与 Apple Developer 签名公证分发规划中
- [ ] **5. iOS（`ios`）**：移动端原生音频体验与 App Store / TestFlight 合规发版演进规划中

---

## ⚖️ 九、开源许可协议与合规声明

本项目依据 **[GNU General Public License v3.0 (GPL-3.0-only)](./LICENSE)** 开源发布。

- **版权归属**：Copyright © 2026 **青岛萬视工坊传媒工作室 · 作者：MoYan**（详阅 [NOTICE](./NOTICE)）。
- **Copyleft 条款**：您可以依据 GPL-3.0 协议自由使用、学习、修改与再分发本项目；任何基于本项目的修改或衍生分发，均须保留原作者版权声明，标注修改说明，并以相同的 **GPL-3.0** 协议公开对应源代码。
- **对应源代码获取（GPL-3.0 第 6 条）**：完整源代码与构建脚本托管于官方开源仓库 **[https://github.com/MoYan-JY/Aurune](https://github.com/MoYan-JY/Aurune)**，并与 GitHub Releases 发版安装包（`Setup.exe` / `Portable.exe` / `Portable.zip`）保持版本对应；依据 GPL-3.0 第 6(b) 条，用户亦可自发版之日起至少三年内向分发方或作者索取完整对应源代码。
- **第三方开源组件完整原文**：本项目全部 23 项依赖（运行时 17 项 + 工具链 6 项，均采用与 GPL-3.0 兼容的 MIT / Apache-2.0 / ISC 协议）的完整版权与许可原文汇总于 **[THIRD-PARTY-LICENSES.txt](./THIRD-PARTY-LICENSES.txt)**，并随安装包与便携版一并分发至安装根目录（同时包含 `LICENSE`、`NOTICE`、`DISCLAIMER.md`、`LICENSE.electron.txt`、`LICENSES.chromium.html`）。
- **可选外部工具零捆绑**：FFmpeg（LGPL/GPL）与 mpv（LGPL/GPL）未随软件打包或分发，仅在用户本机已自行安装时按需通过外部子进程调用。
- **内置演示素材**：`assets/` 目录中的图标、封面与离线演示音视频均为本项目原创或程序合成生成，随本项目以 GPL-3.0 开源发布。
- **无担保与第三方平台免责声明（GPL-3.0 第 15–16 条）**：本软件按“原样”（AS IS）提供，不附带任何明示或默示担保；第三方流媒体平台商标与内容版权归其各自权利人所有，本项目与任何商业音乐平台无官方隶属关系。详情请参阅 **[DISCLAIMER.md](./DISCLAIMER.md)**。

---

<div align="center">
  <sub>如果 <b>Aurune</b> 曾陪你度过某一个安静的深夜，欢迎点亮右上角的一颗 ⭐ <b>Star</b>！</sub>
</div>
