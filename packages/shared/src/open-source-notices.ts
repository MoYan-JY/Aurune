// SPDX-License-Identifier: GPL-3.0-only

export interface OpenSourceNoticeItem {
  name: string;
  version: string;
  license: 'MIT' | 'Apache-2.0' | 'ISC' | 'Public Domain';
  category: 'runtime' | 'tooling';
  purpose: string;
}

export const OPEN_SOURCE_NOTICES: readonly OpenSourceNoticeItem[] = [
  // ---- Runtime Core Dependencies ----
  { name: 'Electron', version: '36.9.5', license: 'MIT', category: 'runtime', purpose: '跨平台桌面应用运行时与 Chromium / Node 宿主' },
  { name: 'Node.js (含内置 node:sqlite)', version: '22 LTS', license: 'MIT', category: 'runtime', purpose: '后台核心服务与嵌入式 SQLite WAL 数据库引擎' },
  { name: 'React & React DOM', version: '19.3.1', license: 'MIT', category: 'runtime', purpose: '声明式前端界面与多窗口浮层渲染' },
  { name: 'Three.js', version: '0.176.0', license: 'MIT', category: 'runtime', purpose: '3D 粒子宇宙、3D 唱片架与 3D 镜台走廊渲染' },
  { name: 'Zustand', version: '5.1.0', license: 'MIT', category: 'runtime', purpose: '轻量化响应式播放与视觉状态管理' },
  { name: 'lucide-react', version: '0.511.0', license: 'ISC', category: 'runtime', purpose: '全界面统一线性矢量图标体系' },
  { name: '@chenglou/pretext', version: '1.0.0', license: 'MIT', category: 'runtime', purpose: '零 DOM 歌词宽度测量与诗意断行排版' },
  { name: 'budoux', version: '0.10.5', license: 'Apache-2.0', category: 'runtime', purpose: '中日文自然语义分词与词块拆分' },
  { name: '@tanstack/react-virtual', version: '3.14.31', license: 'MIT', category: 'runtime', purpose: '海量本地曲库高性能虚拟滚动列表' },
  { name: 'pinyin-pro', version: '3.29.5', license: 'MIT', category: 'runtime', purpose: '中文歌曲全拼与首字母瞬时检索' },
  { name: 'music-metadata', version: '11.16.1', license: 'MIT', category: 'runtime', purpose: 'FLAC / WAV / ALAC / MP3 无损元数据与内嵌封面解析' },
  { name: 'chokidar', version: '4.0.3', license: 'MIT', category: 'runtime', purpose: '本地音乐文件夹实时增量监控' },
  { name: 'fast-xml-parser', version: '5.12.1', license: 'MIT', category: 'runtime', purpose: 'AMLL TTML 逐字歌词解析与旧版只读迁移' },
  { name: 'koffi', version: '3.4.0', license: 'MIT', category: 'runtime', purpose: 'Windows WorkerW 动态壁纸零编译 Win32 FFI 绑定' },
  { name: 'ws', version: '8.23.1', license: 'MIT', category: 'runtime', purpose: 'Stage 开放网关 WebSocket（OBS 透明源与局域网遥控）' },
  { name: 'qrcode', version: '1.5.4', license: 'MIT', category: 'runtime', purpose: '局域网手机遥控扫码二维码生成' },
  { name: 'qishui-music-api', version: '0.2.2', license: 'MIT', category: 'runtime', purpose: '汽水音乐车机授权协议接口适配' },

  // ---- Build & Verification Tooling (Dev-Only, Not Bundled in Runtime) ----
  { name: 'TypeScript', version: '5.9.3', license: 'Apache-2.0', category: 'tooling', purpose: '全仓静态类型系统与编译检查' },
  { name: 'Vite & @vitejs/plugin-react', version: '6.4.6', license: 'MIT', category: 'tooling', purpose: '渲染进程模块化打包与热更新构建' },
  { name: 'esbuild', version: '0.25.12', license: 'MIT', category: 'tooling', purpose: 'Electron 主进程与后台核心服务极速打包' },
  { name: 'electron-builder', version: '26.18.0', license: 'MIT', category: 'tooling', purpose: 'Windows NSIS 安装包、单文件便携版与 ZIP 发行打包' },
  { name: 'Vitest', version: '3.2.7', license: 'MIT', category: 'tooling', purpose: '单元与集成自动化回归测试框架' },
  { name: 'Playwright', version: '1.65.1', license: 'Apache-2.0', category: 'tooling', purpose: '真实 Electron 桌面端到端自动化与视觉截图验收' },
] as const;

export const ANDROID_OPEN_SOURCE_NOTICES: readonly OpenSourceNoticeItem[] = [
  { name: '@capacitor/android', version: '7.2.0', license: 'MIT', category: 'runtime', purpose: 'Android 原生桥接容器与本地 WebView 安全宿主' },
  { name: 'AndroidX (AppCompat / Core / Media / Security / WebKit)', version: '1.7+', license: 'Apache-2.0', category: 'runtime', purpose: '锁屏媒体会话、Edge-to-Edge 安全区与 Keystore 凭证加密' },
  { name: 'Kotlin & kotlinx-coroutines-android', version: '1.9.0', license: 'Apache-2.0', category: 'runtime', purpose: '原生插件并发调度与系统服务实现' },
  { name: 'OkHttp', version: '4.12.0', license: 'Apache-2.0', category: 'runtime', purpose: '零 CORS 安全网络请求、防 SSRF 代理与流式分片传输' },
  { name: 'BouncyCastle (bcprov-jdk18on)', version: '1.79', license: 'MIT', category: 'runtime', purpose: '独立离线 Ed25519 更新清单签名验签引擎' },
  { name: 'React & React DOM', version: '19.3.1', license: 'MIT', category: 'runtime', purpose: '声明式移动端界面与沉浸式 3D 舞台交互' },
  { name: 'Three.js', version: '0.176.0', license: 'MIT', category: 'runtime', purpose: '3D 粒子宇宙、3D 唱片架与 3D 镜台走廊渲染' },
  { name: 'Zustand', version: '5.1.0', license: 'MIT', category: 'runtime', purpose: '轻量化响应式播放与视觉状态管理' },
  { name: 'lucide-react', version: '0.511.0', license: 'ISC', category: 'runtime', purpose: '全界面统一线性矢量图标体系' },
  { name: '@chenglou/pretext', version: '1.0.0', license: 'MIT', category: 'runtime', purpose: '零 DOM 歌词宽度测量与诗意断行排版' },
  { name: 'budoux', version: '0.10.5', license: 'Apache-2.0', category: 'runtime', purpose: '中日文自然语义分词与词块拆分' },
  { name: '@tanstack/react-virtual', version: '3.14.31', license: 'MIT', category: 'runtime', purpose: '海量本地曲库高性能虚拟滚动列表' },
  { name: 'pinyin-pro', version: '3.29.5', license: 'MIT', category: 'runtime', purpose: '中文歌曲全拼与首字母瞬时检索' },
  { name: 'music-metadata', version: '11.16.1', license: 'MIT', category: 'runtime', purpose: 'FLAC / WAV / ALAC / MP3 元数据解析' },
  { name: 'fast-xml-parser', version: '5.12.1', license: 'MIT', category: 'runtime', purpose: 'AMLL TTML 逐字歌词解析' },
  { name: 'qishui-music-api', version: '0.2.2', license: 'MIT', category: 'runtime', purpose: '汽水音乐授权协议接口适配' },
] as const;

export const PROJECT_LICENSE_ID = 'GPL-3.0-only';
export const PROJECT_LICENSE_NAME = 'GNU General Public License v3.0 (GPL-3.0)';
export const PROJECT_COPYRIGHT_NOTICE = 'Copyright © 2026 · 作者：MoYan';
export const PROJECT_REPOSITORY_URL = 'https://github.com/MoYan-JY/Aurune';

export const OPEN_SOURCE_COMPLIANCE_SUMMARY =
  'Aurune 本体采用 GNU GPL v3.0 开源协议发布：任何二次修改与再分发均须继续以 GPL-3.0 开源。全部内置依赖均采用与 GPL-3.0 完全兼容的宽松协议（MIT / Apache-2.0 / ISC）；FFmpeg / mpv 严禁随安装包捆绑分发。';

export const PROJECT_CORRESPONDING_SOURCE_NOTICE =
  '对应源码获取（GPL-3.0 第 6 条）：完整源代码与构建脚本以 GPL-3.0 协议公开发布，依据 GPL-3.0 第 6(b) 条用户可向对应分发渠道获取完整对应源代码。';

export const PROJECT_WARRANTY_DISCLAIMER =
  '无担保声明（GPL-3.0 第 15–16 条）：本软件按“原样”（AS IS）提供，不附带任何明示或默示的适销性或特定用途适用性担保；使用本软件的全部风险由使用者自行承担。';

export const PROJECT_THIRD_PARTY_DISCLAIMER =
  '第三方平台与素材声明：网易云音乐、酷狗音乐、QQ 音乐、汽水音乐等平台名称、商标与音频/歌词著作权均归其各自权利人所有，本项目与上述平台无官方隶属关系，不托管亦不分发受版权保护音频；在线歌词翻译由公开接口实时获取仅供个人欣赏；软件内置离线演示素材为项目原创或程序合成生成。';

export const PROJECT_DISTRIBUTED_LICENSE_FILES = [
  'LICENSE',
  'THIRD-PARTY-LICENSES.txt',
  'NOTICE',
  'DISCLAIMER.md',
  'LICENSE.electron.txt',
  'LICENSES.chromium.html',
] as const;

export const ANDROID_DISTRIBUTED_LICENSE_FILES = [
  'LICENSE',
  'THIRD-PARTY-LICENSES.txt',
  'NOTICE',
  'DISCLAIMER.md',
] as const;
