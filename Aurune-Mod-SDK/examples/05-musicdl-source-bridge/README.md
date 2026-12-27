# Aurune × Musicdl 多平台音源 Mod (`musicdl-source-bridge`)

本 Mod 将开源项目 **[CharlesPikachu/musicdl](https://github.com/CharlesPikachu/musicdl)**（纯 Python 轻量级多平台无损音乐下载/检索引擎，Apache-2.0 协议）封装为 **Aurune Mod Framework v2** 标准音源扩展，使其原生接入 Aurune 的曲库搜索、直接流式播放、歌单导入与舞台同步歌词系统。

---

## 一、核心能力
- **一体化自动托管（无需手动运行脚本）**：桌面端导入并启用本 `.aurunemod` 后，Aurune 自动调用您本机已安装的 Python 3 在后台静默启动内嵌的 `bridge/musicdl_bridge.py`（若缺少 `musicdl` 依赖会自动执行 `pip install -U musicdl`），并在软件内弹出实时状态提示；**禁用、移除 Mod、开启安全模式或退出软件时自动关闭后台进程**。
- **全网数十个平台聚合检索**：支持网易云音乐、QQ音乐、酷狗、酷我、咪咕、千千静听、汽水音乐、Bilibili、街声、喜马拉雅、懒人听书、荔枝FM、蜻蜓FM、JOOX、TIDAL、YouTube、Apple Music、Spotify、Qobuz、SoundCloud 等平台（自动动态发现当前 `musicdl` 版本支持的全部客户端）。
- **本机 HTTP Range 透明音频代理**：自动转发各平台所需的 `Referer` / `User-Agent` 并支持 `206 Partial Content` 拖动进度条，无损 FLAC/MP3 均可无缝接入 Aurune 的 AAE-2 声学引擎与 3D/动态歌词舞台。
- **同步歌词联动**：同时注册为 `lyric_extension` 歌词提供器，播放该 Mod 曲目时舞台自动加载 `musicdl` 返回的 LRC 同步歌词。
- **安全回环隔离**：本机桥接严格绑定 `127.0.0.1:28419`（永不监听 `0.0.0.0`），在 Aurune 侧通过显式授权的 `net:loopback` + `localBridgePorts: [28419]` 白名单访问，零局域网 SSRF 风险、零捆绑外部 Python 运行时。

---

## 二、桌面端 2 步极简使用

### 第 1 步：导入 `.aurunemod` 安装包（确保本机已装 Python 3.10–3.14，推荐 Python 3.12）
1. 请先安装 **Python 3.10–3.14（推荐 Python 3.12）**（注：`musicdl==2.14.2` 的多项底层依赖要求 Python 3.10+，不支持 Python 3.9；Windows 安装时建议勾选 **Add python.exe to PATH**）。
2. 打开 **Aurune** →「空间调景&设置」→「桌面与 AI」→「**Aurune 开放 Mod 插件中心**」。
3. 点击「**导入 Mod (.aurunemod / .melomod.json)**」，选择已打包好的：
   `Aurune-Mod-SDK/dist-examples/musicdl-source-bridge.aurunemod`
4. 在权限确认弹窗中核对权限（`net:loopback` 与自动托管 Python 后台服务说明），点击「**信任并安装**」。
5. 安装完成即自动启用：软件顶部会弹出提示，自动在后台检查/安装 `musicdl` 并拉起 `127.0.0.1:28419` 桥接服务。

### 第 2 步：搜索并直接播放
- **方式 A（推荐，直接搜直接播）**：进入「曲库」页面 → 左侧点击「**扩展 Mod 音源**」标签页 → 即可直接全网搜索并点击播放或 `+` 导入歌单。
- **方式 B（扩展导航页）**：在「扩展 Mod 音源」页面或扩展卡片中可一键切换平台组（华语主流 / 华语全量 / 海外无损 / 有声电台）、查看桥接状态与批量导入。
- **随时关闭**：在 Mod 中心点击「已启用」切换为「已禁用」，软件立即关闭后台桥接进程并弹出「已关闭后台 Musicdl 本地音源桥接服务」提示。

*(Web 浏览器模式无法直接托管本地进程，如需在 Web 端使用，可手动运行 `bridge/start-bridge.bat` 或 `pip install -U musicdl && python bridge/musicdl_bridge.py`。)*

---

## 三、手动重新打包命令
```bash
cd Aurune-Mod-SDK
node bin/aurune-mod.mjs validate ./examples/05-musicdl-source-bridge
node bin/aurune-mod.mjs pack ./examples/05-musicdl-source-bridge -o ./dist-examples/musicdl-source-bridge.aurunemod
```
