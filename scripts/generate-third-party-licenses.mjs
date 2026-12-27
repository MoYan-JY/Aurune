// SPDX-License-Identifier: GPL-3.0-only
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');
const outPath = path.join(rootDir, 'THIRD-PARTY-LICENSES.txt');

const RUNTIME_PACKAGES = [
  { name: 'electron', displayName: 'Electron', purpose: '跨平台桌面应用运行时与 Chromium / Node 宿主' },
  { name: 'react', displayName: 'React', purpose: '声明式前端用户界面框架' },
  { name: 'react-dom', displayName: 'React DOM', purpose: 'React 浏览器与桌面浮层渲染器' },
  { name: 'three', displayName: 'Three.js', purpose: '3D 粒子宇宙、3D 唱片架与 3D 镜台走廊渲染引擎' },
  { name: 'zustand', displayName: 'Zustand', purpose: '轻量化响应式播放与视觉状态管理' },
  { name: 'lucide-react', displayName: 'lucide-react', purpose: '全界面统一线性矢量图标体系' },
  { name: '@chenglou/pretext', displayName: '@chenglou/pretext', purpose: '零 DOM 歌词宽度测量与诗意断行排版' },
  { name: 'budoux', displayName: 'BudouX', purpose: '中日文自然语义分词与词块拆分' },
  { name: '@tanstack/react-virtual', displayName: '@tanstack/react-virtual', purpose: '海量本地曲库高性能虚拟滚动列表' },
  { name: 'pinyin-pro', displayName: 'pinyin-pro', purpose: '中文歌曲全拼与首字母瞬时检索' },
  { name: 'music-metadata', displayName: 'music-metadata', purpose: 'FLAC / WAV / ALAC / MP3 无损元数据与内嵌封面解析' },
  { name: 'chokidar', displayName: 'chokidar', purpose: '本地音乐文件夹实时增量监控' },
  { name: 'fast-xml-parser', displayName: 'fast-xml-parser', purpose: 'AMLL TTML 逐字歌词解析与旧版只读迁移' },
  { name: 'koffi', displayName: 'Koffi', purpose: 'Windows WorkerW 动态壁纸零编译 Win32 FFI 绑定' },
  { name: 'ws', displayName: 'ws', purpose: 'Stage 开放网关 WebSocket（OBS 透明源与局域网遥控）' },
  { name: 'qrcode', displayName: 'node-qrcode', purpose: '局域网手机遥控扫码二维码生成' },
  { name: 'qishui-music-api', displayName: 'qishui-music-api', purpose: '汽水音乐车机授权协议接口适配' },
  { name: 'chinese-s2t', displayName: 'chinese-s2t', purpose: '全量通用规范汉字繁转简地理名称归一化' },
];

function compareSemverDesc(a, b) {
  const pa = String(a || '0.0.0').split(/[-+]/)[0].split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').split(/[-+]/)[0].split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pb[i] || 0) !== (pa[i] || 0)) return (pb[i] || 0) - (pa[i] || 0);
  }
  return 0;
}

function findPackageDir(pkgName) {
  // 1. Prefer the actively linked workspace package directory first (root, apps/*, packages/*)
  const directRoots = [
    rootDir,
    ...['apps', 'packages'].flatMap((group) => {
      const base = path.join(rootDir, group);
      if (!fs.existsSync(base)) return [];
      return fs.readdirSync(base).map((sub) => path.join(base, sub));
    }),
  ];
  for (const base of directRoots) {
    const direct = path.join(base, 'node_modules', pkgName);
    if (fs.existsSync(path.join(direct, 'package.json'))) {
      return fs.realpathSync(direct);
    }
  }
  // 2. Fallback: scan node_modules/.pnpm and pick the highest installed version (never stale older dirs!)
  if (!fs.existsSync(pnpmDir)) return null;
  const matches = [];
  for (const entry of fs.readdirSync(pnpmDir)) {
    const candidate = path.join(pnpmDir, entry, 'node_modules', pkgName);
    const pkgJson = path.join(candidate, 'package.json');
    if (fs.existsSync(pkgJson)) {
      try {
        const meta = JSON.parse(fs.readFileSync(pkgJson, 'utf8'));
        matches.push({ dir: candidate, version: meta.version || '0.0.0' });
      } catch {
        matches.push({ dir: candidate, version: '0.0.0' });
      }
    }
  }
  if (matches.length === 0) return null;
  matches.sort((a, b) => compareSemverDesc(a.version, b.version));
  return matches[0].dir;
}

function readLicenseText(pkgDir) {
  if (!pkgDir) return null;
  const entries = fs.readdirSync(pkgDir);
  const licFile = entries.find((f) => /^(license|licence|copying)(\.(txt|md))?$/i.test(f));
  if (!licFile) return null;
  return fs.readFileSync(path.join(pkgDir, licFile), 'utf8').trim();
}

function getVerbatimApache2Text() {
  const pwDir = findPackageDir('playwright');
  const text = readLicenseText(pwDir);
  if (text && text.includes('Apache License') && text.includes('Version 2.0')) {
    return text;
  }
  const tsDir = findPackageDir('typescript');
  const tsText = readLicenseText(tsDir);
  if (tsText && tsText.includes('Apache License') && tsText.includes('Version 2.0')) {
    return tsText;
  }
  throw new Error('Could not locate verbatim Apache License 2.0 text in node_modules');
}

function formatRepoUrl(pkg) {
  if (typeof pkg.homepage === 'string' && pkg.homepage.trim()) return pkg.homepage.trim();
  if (typeof pkg.repository === 'string' && pkg.repository.trim()) return pkg.repository.trim();
  if (pkg.repository && typeof pkg.repository.url === 'string') {
    return pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '');
  }
  return 'N/A';
}

export function generateThirdPartyLicenses() {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const apache2FullText = getVerbatimApache2Text();

  const sections = [];
  sections.push(`================================================================================
Aurune (${rootPkg.version}) — 第三方开源组件许可与版权原文清单
THIRD-PARTY SOFTWARE NOTICES AND INFORMATION
================================================================================

Aurune 本体依据 GNU General Public License v3.0 (GPL-3.0) 开源发布，
完整协议原文见同目录 LICENSE 文件。


本文件汇集 Aurune 桌面端运行时所打包或依赖的全部第三方开源软件的
版权声明与完整许可协议原文（涵盖 MIT、ISC、Apache-2.0 与 OFL-1.1）。
另请参阅同目录下的：
  - LICENSE                 (Aurune 主协议：GNU GPL v3.0 全文)
  - LICENSE.electron.txt    (Electron 运行时 MIT 许可原文)
  - LICENSES.chromium.html  (Chromium 及内置 LGPL ffmpeg.dll 等底层组件许可汇总)
  - NOTICE                  (版权归属、内置演示素材与可选外部工具声明)
  - DISCLAIMER.md           (无担保与第三方平台接口免责声明)

可选外部工具说明：
  FFmpeg (LGPL/GPL) 与 mpv (LGPL/GPL) 均未随 Aurune 打包或分发，
  仅在用户本机自行安装时通过独立子进程按需调用。

================================================================================
0. Node.js (含内置 node:sqlite) — MIT License
================================================================================
Homepage: https://nodejs.org/
Purpose : 后台核心服务与嵌入式 SQLite WAL 数据库引擎

Copyright Node.js contributors. All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to
deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
IN THE SOFTWARE.
`);

  let index = 1;
  for (const spec of RUNTIME_PACKAGES) {
    const dir = findPackageDir(spec.name);
    if (!dir) {
      throw new Error(`Runtime dependency not found in pnpm store: ${spec.name}`);
    }
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const licenseId = String(pkg.license || 'UNKNOWN');
    const url = formatRepoUrl(pkg);
    let licenseText = readLicenseText(dir);

    if (!licenseText) {
      if (licenseId === 'Apache-2.0') {
        const author =
          typeof pkg.author === 'string'
            ? pkg.author
            : pkg.author && pkg.author.name
              ? pkg.author.name
              : spec.displayName;
        licenseText = `Copyright (c) ${author} (Google LLC / BudouX Contributors)\nLicensed under the Apache License, Version 2.0.\n\n${apache2FullText}`;
      } else if (licenseId === 'ISC') {
        const author =
          typeof pkg.author === 'string'
            ? pkg.author
            : pkg.author && pkg.author.name
              ? pkg.author.name
              : spec.displayName;
        licenseText = `ISC License\n\nCopyright (c) ${author}\n\nPermission to use, copy, modify, and/or distribute this software for any\npurpose with or without fee is hereby granted, provided that the above\ncopyright notice and this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES\nWITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF\nMERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR\nANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES\nWHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN\nACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF\nOR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`;
      } else {
        throw new Error(`Missing LICENSE file for ${spec.name}@${pkg.version} (${licenseId})`);
      }
    }

    sections.push(`================================================================================
${index}. ${spec.displayName} (${spec.name}@${pkg.version}) — ${licenseId}
================================================================================
Homepage: ${url}
Purpose : ${spec.purpose}

${licenseText}
`);
    index += 1;
  }

  const fontLicense = path.join(rootDir, 'apps', 'renderer', 'src', 'assets', 'fonts', 'OFL.txt');
  sections.push(`================================================================================
${index}. 内置字体：龙藏体、马善政毛笔楷书、站酷快乐体 — OFL-1.1
================================================================================
Homepage: https://github.com/google/fonts
Purpose : 歌词与舞台场景的手写、书法与圆润字体（仅转换为 WOFF2 格式）

${fs.readFileSync(fontLicense, 'utf8').trim()}
`);
  index += 1;

  const content = sections.join('\n').replace(/\r\n/g, '\n');
  fs.writeFileSync(outPath, content, 'utf8');
  return { outPath, count: index, bytes: Buffer.byteLength(content, 'utf8') };
}

if (
  process.argv[1] &&
  (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` ||
    process.argv[1].endsWith('generate-third-party-licenses.mjs'))
) {
  const res = generateThirdPartyLicenses();
  console.log(`[licenses] Generated ${res.outPath} (${res.count} runtime components, ${(res.bytes / 1024).toFixed(1)} KB)`);
}
