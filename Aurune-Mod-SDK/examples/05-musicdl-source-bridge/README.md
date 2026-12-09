# Aurune × Musicdl 多平台音源 Mod (`musicdl-source-bridge`)

本 Mod 将开源项目 **[CharlesPikachu/musicdl](https://github.com/CharlesPikachu/musicdl)**（纯 Python 轻量级多平台无损音乐下载/检索引擎，Apache-2.0 协议）封装为 **Aurune Mod Framework v2** 标准音源扩展，使其原生接入 Aurune 的曲库搜索、直接流式播放、歌单导入与舞台同步歌词系统。

---

## 一、核心能力
- **全网数十个平台聚合检索**：支持网易云音乐、QQ音乐、酷狗、酷我、咪咕、千千静听、汽水音乐、Bilibili、街声、喜马拉雅、懒人听书、荔枝FM、蜻蜓FM、JOOX、TIDAL、YouTube、Apple Music、Spotify、Qobuz、SoundCloud 等平台（自动动态发现当前 `pymusicdl` 版本支持的全部客户端）。
- **本机 HTTP Range 透明音频代理**：自动转发各平台所需的 `Referer` / `User-Agent` 并支持 `206 Partial Content` 拖动进度条，无损 FLAC/MP3 均可无缝接入 Aurune 的 AAE-2 声学引擎与 3D/动态歌词舞台。
- **同步歌词联动**：同时注册为 `lyrics_extension` 歌词提供器，播放该 Mod 曲目时舞台自动加载 `musicdl` 返回的 LRC 同步歌词。
- **安全回环隔离**：本机桥接严格绑定 `127.0.0.1:28419`（永不监听 `0.0.0.0`），在 Aurune 侧通过显式授权的 `net:loopback` + `localBridgePorts: [28419]` 白名单进行访问，零局域网 SSRF 风险、零捆绑外部 Python 运行时。

---

## 二、3 步快速使用

### 第 1 步：启动本机 Python 桥接服务
- **Windows**：双击运行 `bridge/start-bridge.bat`（会自动检测并执行 `pip install -U pymusicdl`，随后启动 `http://127.0.0.1:28419`）。
- **macOS / Linux**：
  ```bash
  pip3 install -U pymusicdl
  bash bridge/start-bridge.sh
  ```

### 第 2 步：在 Aurune 中导入 `.aurunemod` 安装包
1. 打开 **Aurune** →「设置」→「系统」→「**Aurune 开放 Mod 插件中心**」。
2. 点击「**导入 Mod (.aurunemod / .melomod.json)**」，选择已打包好的：
   `Aurune-Mod-SDK/dist-examples/musicdl-source-bridge.aurunemod`
3. 在权限确认弹窗中核对权限（`net:loopback` → 仅限 `http://127.0.0.1:28419`），点击「**信任并安装**」。

### 第 3 步：搜索并直接播放
- **方式 A（推荐，直接搜直接播）**：进入「曲库」页面，在「**扩展 Mod 数据源**」面板选择「`Musicdl 全网多平台音源桥接`」→ 输入歌名/歌手搜索 → 点击右侧播放按钮即可直连播放，或点击 `+` 导入歌单。
- **方式 B（扩展导航页）**：点击左侧导航栏新出现的「**Musicdl 音源**」扩展页，可一键切换平台组（华语主流 / 华语全量 / 海外无损 / 有声电台）、查看桥接状态与批量导入。

---

## 三、手动重新打包命令
```bash
cd Aurune-Mod-SDK
node bin/aurune-mod.mjs validate ./examples/05-musicdl-source-bridge
node bin/aurune-mod.mjs pack ./examples/05-musicdl-source-bridge -o ./dist-examples/musicdl-source-bridge.aurunemod
```
