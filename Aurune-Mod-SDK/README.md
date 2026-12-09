# Aurune Mod Framework v2 — 开发者套件 (`Aurune-Mod-SDK`)

欢迎使用 **Aurune Mod Framework v2**！通过这套零依赖开发框架，你可以为 Aurune（Windows / Web / Android 全端通用）开发覆盖全部 6 大类别的扩展插件，并且无需手写一行 CSS 即可 **100% 原生适配 Liquid Glass 4.0 液态玻璃界面与动态封面取色**。

---

## 一、5 分钟快速上手

### 1. 初始化你的第一个 Mod 工程
```bash
node bin/aurune-mod.mjs init my-first-mod --category ui_extension --dir ./my-first-mod
```

### 2. 离线校验 Manifest 与安全规则
```bash
node bin/aurune-mod.mjs validate ./my-first-mod
```

### 3. 一键打包标准 `.aurunemod` 归档包
```bash
node bin/aurune-mod.mjs pack ./my-first-mod -o ./dist/my-first-mod.aurunemod
```

### 4. 导入 Aurune 体验
打开 Aurune →「设置」→「系统」→「**Aurune 开放 Mod 插件中心**」→ 点击「**导入 Mod (.aurunemod / .melomod.json)**」→ 在权限确认弹窗点击「信任并安装」即刻生效！

---

## 二、支持的 6 大 Mod 类别

| 类别 (`categories`) | 推荐格式 | 适用场景 |
| --- | --- | --- |
| `stage_theme` | `.melomod.json` | 配色、液态玻璃毛玻璃参数、舞台粒子调参（零脚本） |
| `ui_extension` | `.aurunemod` | 主页小组件、播放栏工具菜单、歌曲快捷菜单、独立导航页、歌词创作工坊扩展 |
| `audio_fx` | `.melomod.json` / `.aurunemod` | 向 AAE-2 声学实验室注册自定义均衡/空间/胆机母带预设 |
| `lyric_extension` | `.aurunemod` | 自定义在线/本地歌词检索源与双语译文提供器 |
| `automation` | `.aurunemod` | 切歌监听、播放态联动、番茄钟/定时仪式、本地隔离状态记录 |
| `source_provider` | `.aurunemod` | 自定义歌单解析与外部曲目候选检索 |

---

## 三、内置 5 个官方示例 Mod

位于 `examples/` 目录（均已通过校验，可直接打包导入 Aurune）：

1. `01-midnight-amber-theme/midnight-amber.melomod.json` — **主题与视觉舞台**（纯声明式）
2. `02-focus-pomodoro-widget/` — **界面小组件 + 播放联动自动化**（主页 + 底栏工具双插槽番茄钟）
3. `03-warm-vinyl-audio-fx/warm-vinyl-fx.melomod.json` — **AAE-2 声学预设包**（黑胶暖韵母带 + 深夜书房近场）
4. `04-custom-lyric-source-provider/` — **歌词扩展 + 独立导航页 + HTTPS 域名白名单示例**
5. `05-musicdl-source-bridge/` — **Musicdl 全网多平台音源桥接**（封装 `CharlesPikachu/musicdl`：聚合搜索 + Range 代理直连播放 + 同步歌词 + 独立扩展页）

---

## 四、安全沙箱与权限红线

- **Web Worker 强隔离**：脚本无法访问 DOM、`window`、`localStorage`、Node.js 或任何音乐平台账号 Cookie / Keystore 凭据。
- **HTTPS 域名白名单**：调用 `ctx.net.fetch` 访问公网时必须同时声明 `permissions: ["net:https"]` 与精确的 `networkDomains: ["api.example.com"]`（禁止通配符 `*`、禁止明文 `http://`、禁止内网/回环 IP 防 SSRF，且宿主自动剥离 Cookie/Authorization）。
- **显式授权本机回环桥接 (`net:loopback`)**：本地伴生服务型 Mod（如 Python `musicdl` 桥接）必须显式声明 `permissions: ["net:loopback"]` 与 `localBridgePorts: [28419]`（1024–65535），经用户在安装确认弹窗信任后仅可访问 `http://127.0.0.1:<port>`，严禁任何局域网或云元数据 IP。
- **隔离 KV 存储**：`ctx.storage` 严格隔离于本 Mod 命名空间（上限 2 MB），用户移除 Mod 时自动彻底清除。
- **详细 UI 组件协议**：请参阅 [DOCS-UI-SCHEMA.md](./DOCS-UI-SCHEMA.md)。
