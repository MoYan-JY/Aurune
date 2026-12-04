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
  { name: 'TypeScript', version: '5.8.3', license: 'Apache-2.0', category: 'tooling', purpose: '全仓静态类型系统与编译检查' },
  { name: 'Vite & @vitejs/plugin-react', version: '6.4.6', license: 'MIT', category: 'tooling', purpose: '渲染进程模块化打包与热更新构建' },
  { name: 'esbuild', version: '0.25.4', license: 'MIT', category: 'tooling', purpose: 'Electron 主进程与后台核心服务极速打包' },
  { name: 'electron-builder', version: '26.18.0', license: 'MIT', category: 'tooling', purpose: 'Windows NSIS 安装包、单文件便携版与 ZIP 发行打包' },
  { name: 'Vitest', version: '3.2.7', license: 'MIT', category: 'tooling', purpose: '单元与集成自动化回归测试框架' },
  { name: 'Playwright', version: '1.52.0', license: 'Apache-2.0', category: 'tooling', purpose: '真实 Electron 桌面端到端自动化与视觉截图验收' },
] as const;

export const PROJECT_LICENSE_ID = 'GPL-3.0-only';
export const PROJECT_LICENSE_NAME = 'GNU General Public License v3.0 (GPL-3.0)';
export const PROJECT_COPYRIGHT_NOTICE = 'Copyright © 2026 青岛萬视工坊传媒工作室 · 作者：MoYan';

export const OPEN_SOURCE_COMPLIANCE_SUMMARY =
  '音栈 MeloHarbor 本体采用 GNU GPL v3.0 开源协议发布：任何二次修改与再分发均须保留原作者版权并继续以 GPL-3.0 开源。全部 23 项内置依赖均采用与 GPL-3.0 完全兼容的宽松协议（MIT / Apache-2.0 / ISC）；可选 FFmpeg / mpv 仅在用户本机存在时通过外部子进程按需调用。';
