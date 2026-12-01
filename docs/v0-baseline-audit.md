# 音栈 MeloHarbor v0.x 基线审计与 v1.0 防回归清单（T0.1）

> **审计日期**：2026-12-02  
> **基线对象**：`d:\AI-My Player\MeloHarbor\`（WPF `.NET Framework` 测试版，SHA-256 `DE5CADF33913067A9A7C9E8A423381480A41F093A142D93253B8035E7EDC2226`）与归档包 `MeloHarbor-Windows.zip`（SHA-256 `803BD44E22DF084E94005BE9EC9A1719825EDE5A6915F0F539B541C44A6EAB5C`）  
> **审计宿主机**：Windows 11 24H2 (10.0.26100.0) · Intel Core i9-14900HX (32T) · 31.8 GB RAM · NVIDIA GeForce RTX 4070 Laptop GPU

---

## 1. v0.x 值得传承的品牌与体验 DNA

1. **视觉标识与美学基调**
   - 山形灯塔线性徽标（`M0,49 L24,2 44,42 56,19 72,49`），暖金灯塔色 `#E8C390` / `#FFDBA3`，字标 `MeloHarbor`（Georgia）+ `音 栈`（海雾青 `#B4CBC9`）。
   - 深海夜航底色 `#080E14` / `#141A1C`，暖杏高光 `#F1C99B`，宋体/中宋大字歌词 `#FFF3D7`。
   - 原创内置素材：`Art/harbor.jpg`、`Art/tide.jpg`、`Media/灯塔来信.wav` + `灯塔来信.lrc`、`薄暮航线.wav`、`山涧回声.wav`、`港湾环游.mp4`。
2. **连续沉浸交互逻辑**
   - 启动山形淡入（可点击跳过）→ 港湾主页 → 曲库 → 歌词舞台共用唯一底层背景，切页不重建音频/视频。
   - 舞台 3 秒空闲自动退场顶栏、底栏与鼠标指针；`R` 重听当前句；`F11` 全屏；`Esc` 逐层关闭面板 → 队列 → 全屏 → 回主页。
   - `GlassContact` 鼠标与触屏高光跟随、抬手径向水波纹与按钮按压阻尼回弹，且触屏不劫持滑块拖动。

---

## 2. v0.x 架构瓶颈与实机审计发现（转化为 v1.0 防回归门禁）

| 序号 | 审计项 | v0.x 现状与缺陷根因 | v1.0 旗舰版架构解法与防回归门禁 |
|---|---|---|---|
| **B1** | 曲库与队列强耦合 | `Player.cs` 将 `tracks` 同时作为曲库列表与播放队列；清空队列即丢失曲库，不支持收藏、多歌单或文件移动重定位 | `UtilityProcess` SQLite WAL 独立 `tracks` / `playlists` / `playlist_items` / `queue_items`；内容指纹 `size + head64KB + tail64KB SHA-256` 自动重定位；三首歌解耦单测 + E2E 必过 |
| **B2** | 视频循环切点与竖屏裁切 | `VideoWallpaper.cs` 单 `MediaPlayer` 播完 `Position=0` 回跳受解码器 keyframe seek 影响存在停顿风险；`UniformToFill` 直接裁切竖屏视频主体；仅测过 H.264 MP4 | Chromium 硬件解码双 `<video muted playsinline>` 实例交替预加载无缝衔接（双保险强制静音且不接入音频图）；竖屏视频自动启用双层毛玻璃模糊补边；支持 MP4/MOV/WebM 与 Wallpaper Engine 目录索引 |
| **B3** | 磨砂玻璃刷新频率 | `FrostedGlass.cs` 通过 CPU `RenderTargetBitmap` 每 ~500ms 截屏模糊，播动态视频时玻璃内画面呈幻灯片跳动，无色散与亮度自适应 | 原生 GPU 合成 `backdrop-filter` 实时 60fps 磨砂玻璃 2.0（MeloGlass），叠加光标 specular 描边、可选 SVG RGB 微色散、背景亮度采样自适应烟熏护航与 `GlassContact` 触点波纹 |
| **B4** | 音频播放能力单一 | WPF 单 `MediaPlayer` 无 Gapless 衔接、无 EQ/响度均衡、无音频设备热切、无 A-B 复读；无 `playbackEpoch` 锁 | 双 Deck WebAudio 音频工坊：`Source → ReplayGain(LUFS) → 10-Band EQ → CrossfadeGain → MasterLimiter → AnalyserNode`；支持现场专辑 0ms Gapless、AutoMix、A-B 复读与 `playbackEpoch` 竞态隔离 |
| **B5** | 歌词格式与对比度 | 仅支持基础单语 `.lrc`；无双语译文/罗马音/逐字高亮；高亮壁纸下无中性外羽化动态护航 | 歌词引擎 2.0：支持 LRC / 双语 / 罗马音 / YRC·KRC·QRC 逐字高亮、偏移微调、中性外羽化护航与歌词海报卡 PNG 导出 |
| **B6** | 会话与配置迁移 | 配置存于 `%LOCALAPPDATA%\NightListeningDesk\session.xml`，缺少独立测试隔离机制 | v1.0 首次启动只读无损迁移 `session.xml`（属性：`motion`, `wallType`, `wall`, `size`, `dim`, `nextLine`, `spark`, `view`, `time`, `last`, `mode`, `volume` + `<track>` 列表），原 XML 绝不改写；全部自动化测试强制使用独立临时 `--user-data-dir` |
| **B7** | 场景单调与高配/低配弹性 | 仅 3 个 2D 场景，无 3D 音频驱动视觉、无封面流光、无四档画质分级与 GPU TDR 自愈 | 落地「4+1」舞台（海湾 / 星潮 3D 三预设 / 流光 Shader / 暗室 + 双版式），四档性能画质自适应、最小化/暗室解码停算与渲染崩溃自动恢复 |
| **B8** | 平台授权与 AI 选歌空白 | 无在线音乐平台插件层、无 DPAPI 凭据库、无 AI 选歌副驾与命令条 | 独立 `MusicProvider` 插件网关（网易云 → 酷狗 → QQ，DPAPI + Session Partition 隔离）、`Ctrl+K` 全局玻璃命令条、后台声学 `Vocalness` 提取与强制 `Playability Gate` + `queueEpoch` AI 副驾 2.0 |
| **B9** | Windows 桌面生态缺失 | 无 SMTC 锁屏控制、无任务栏缩略图按钮、无托盘/热键、无迷你胶囊窗、无鼠标穿透桌面悬浮歌词与睡眠定时 | 完整集成 Windows SMTC、ThumbarButtons、系统托盘、全局热键、睡眠 10 秒渐弱定时、迷你悬浮胶囊窗与独立鼠标穿透桌面歌词窗 |

---

## 3. 旧版 `session.xml` 实测结构备忘（T0.4 迁移契约）

实机读取 `%LOCALAPPDATA%\NightListeningDesk\session.xml` 确认格式如下：
```xml
<?xml version="1.0" encoding="utf-8"?>
<session motion="1" wallType="image" wall="" size="54" dim="0.22" nextLine="true" spark="true" view="0" time="13.6750112" last="D:\AI-My Player\MeloHarbor\Media\灯塔来信.wav" mode="0" volume="0.65">
  <track>D:\AI-My Player\MeloHarbor\Media\灯塔来信.wav</track>
  <track>D:\AI-My Player\MeloHarbor\Media\山涧回声.wav</track>
  <track>D:\AI-My Player\MeloHarbor\Media\薄暮航线.wav</track>
</session>
```
- `view`: `0` = `harbor`, `1` = `startide`, `2` = `darkroom`
- `mode`: `0` = `sequence`, `1` = `repeat_all`, `2` = `repeat_one`
- `wallType`: `image` | `video`，`wall` 为空表示使用内置港湾图
- 迁移器只读解析上述字段，写入新版 SQLite 与设置表，保留原始 XML 不变，并标记 `migrated_from_v0 = true` 避免重复导入。
