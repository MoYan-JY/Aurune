// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { flipFuses, FuseState, FuseVersion, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { generateThirdPartyLicenses } from './generate-third-party-licenses.mjs';
import {
  buildAppPatchZip,
  computeDesktopCodeSha256,
  writeAppPatchVersionFile,
} from './app-patch-builder.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

/**
 * Pure-Node RGBA -> PNG encoder (zero native deps) for generating crisp monochrome
 * `trayTemplate.png` (18x18), `trayTemplate@2x.png` (36x36), and Retina DMG drag-install backgrounds.
 */
function encodeRgbaToPng(width, height, rgbaBuf) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0;
    rgbaBuf.copy(raw, y * (1 + width * 4) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Generates crisp pure-alpha monochrome `trayTemplate.png` (18x18) and `trayTemplate@2x.png` (36x36)
 * so macOS AppKit automatically inverts them cleanly across Light, Dark, and Liquid Glass menu bars.
 */
export function generateMacTrayTemplatePngs(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const render = (size) => {
    const buf = Buffer.alloc(size * size * 4, 0);
    const put = (x, y, a) => {
      const xi = Math.round(x);
      const yi = Math.round(y);
      if (xi < 0 || yi < 0 || xi >= size || yi >= size) return;
      const idx = (yi * size + xi) * 4;
      const alpha = Math.max(0, Math.min(255, Math.round(a)));
      if (alpha > buf[idx + 3]) {
        buf[idx] = 0;
        buf[idx + 1] = 0;
        buf[idx + 2] = 0;
        buf[idx + 3] = alpha;
      }
    };
    const drawSeg = (x0, y0, x1, y1, r) => {
      const steps = Math.max(24, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 4));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const px = x0 + (x1 - x0) * t;
        const py = y0 + (y1 - y0) * t;
        for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
          for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
            const d = Math.hypot(dx, dy);
            if (d <= r) {
              const aa = Math.max(0, Math.min(1, r - d + 0.65));
              put(px + dx, py + dy, aa * 255);
            }
          }
        }
      }
    };
    const s = size / 18;
    // Aurune 'A' spire + orbital arc silhouette
    drawSeg(9 * s, 2.2 * s, 3.8 * s, 15.3 * s, 1.15 * s);
    drawSeg(9 * s, 2.2 * s, 14.2 * s, 15.3 * s, 1.15 * s);
    drawSeg(4.6 * s, 11.4 * s, 13.6 * s, 8.8 * s, 0.92 * s);
    return encodeRgbaToPng(size, size, buf);
  };
  const p1 = path.join(outDir, 'trayTemplate.png');
  const p2 = path.join(outDir, 'trayTemplate@2x.png');
  fs.writeFileSync(p1, render(18));
  fs.writeFileSync(p2, render(36));
  return { standard: p1, retina: p2 };
}

/**
 * Generates obsidian-gold Retina DMG drag-install background (`dmg-background.png` 540x360 & `@2x` 1080x720).
 */
export function generateMacDmgBackground(buildDir) {
  fs.mkdirSync(buildDir, { recursive: true });
  const renderBg = (w, h) => {
    const buf = Buffer.alloc(w * h * 4, 0);
    const cx = w * 0.5;
    const cy = h * 0.45;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot((x - cx) / (w * 0.55), (y - cy) / (h * 0.65));
        const glow = Math.max(0, 1 - d);
        const r = Math.round(10 + glow * 18);
        const g = Math.round(9 + glow * 14);
        const b = Math.round(12 + glow * 8);
        const idx = (y * w + x) * 4;
        buf[idx] = r;
        buf[idx + 1] = g;
        buf[idx + 2] = b;
        buf[idx + 3] = 255;
      }
    }
    // Draw golden arrow chevron in the middle guiding Aurune.app -> Applications
    const putGold = (x, y, a) => {
      const xi = Math.round(x);
      const yi = Math.round(y);
      if (xi < 0 || yi < 0 || xi >= w || yi >= h) return;
      const idx = (yi * w + xi) * 4;
      const t = Math.max(0, Math.min(1, a));
      buf[idx] = Math.round(buf[idx] * (1 - t) + 230 * t);
      buf[idx + 1] = Math.round(buf[idx + 1] * (1 - t) + 195 * t);
      buf[idx + 2] = Math.round(buf[idx + 2] * (1 - t) + 122 * t);
    };
    const scale = w / 540;
    const ay = Math.round(182 * scale);
    const ax0 = Math.round(236 * scale);
    const ax1 = Math.round(304 * scale);
    const thickness = Math.max(1.5, 2.2 * scale);
    for (let x = ax0; x <= ax1; x++) {
      for (let dy = -thickness; dy <= thickness; dy++) putGold(x, ay + dy, 0.85);
    }
    for (let i = 0; i <= Math.round(14 * scale); i++) {
      for (let d = -thickness; d <= thickness; d++) {
        putGold(ax1 - i, ay - i + d, 0.9);
        putGold(ax1 - i, ay + i + d, 0.9);
      }
    }
    return encodeRgbaToPng(w, h, buf);
  };
  const stdPath = path.join(buildDir, 'dmg-background.png');
  const retinaPath = path.join(buildDir, 'dmg-background@2x.png');
  fs.writeFileSync(stdPath, renderBg(540, 360));
  fs.writeFileSync(retinaPath, renderBg(1080, 720));
  return { stdPath, retinaPath };
}

/**
 * Generates community first-open guidance text strictly following macOS System Security rules:
 * - Prioritizes System Settings -> Privacy & Security -> Open Anyway
 * - Uses ONLY precise `xattr -d -r com.apple.quarantine /Applications/Aurune.app` (NEVER `xattr -cr`!)
 * - Documents the exact 2 local user directories for transparent full uninstallation
 */
export function buildMacFirstOpenGuideText(displayVersion) {
  return [
    `Aurune ${displayVersion} for macOS — 安装与首次打开说明`,
    '============================================================',
    'Copyright © 2026 MoYan (GPL-3.0-only)',
    '官方仓库：https://github.com/MoYan-JY/Aurune',
    '',
    '1. 安装步骤',
    '   请先将 Aurune.app 拖动至右侧「应用程序 (Applications)」文件夹，',
    '   不要直接在只读的 .dmg 镜像卷内运行（否则无法使用在线一键更新）。',
    '',
    '2. 社区未公证版首次打开指引（如遇到 macOS 提示“无法验证开发者”）',
    '   推荐方式（图形界面，无需命令行）：',
    '   ① 尝试打开一次 Aurune，点击「取消」；',
    '   ② 打开「系统设置 → 隐私与安全性」，向下滚动找到 Aurune 提示并点击「仍要打开」。',
    '',
    '   备选方式（终端精准移除隔离属性）：',
    '   xattr -d -r com.apple.quarantine /Applications/Aurune.app',
    '',
    '   注意：请勿使用粗暴的递归清空扩展属性命令；仅精准移除 com.apple.quarantine 即可。',
    '   社区无证版更新后首次读取钥匙串可能会弹出一次权限确认，点击「始终允许」即可。',
    '',
    '3. 可选外部 Hi-Fi / 视频导出工具（Aurune 严格零捆绑外部二进制）',
    '   如需启用 CoreAudio 独占源码直通（mpv）或 Apple Silicon VideoToolbox 视频导出（FFmpeg），',
    '   可在终端执行：',
    '   brew install ffmpeg mpv',
    '',
    '4. 透明数据与缓存目录（完全卸载无残留）',
    '   - 核心用户数据（曲库/歌单/钥匙串加密凭据）：~/Library/Application Support/Aurune/',
    '   - 可重建缓存（转码 WAV / 封面缩略图，自动排除出 Time Machine）：~/Library/Caches/com.aurune.player/',
    '   将 Aurune.app 拖入废纸篓卸载时会自动保留您的曲库与歌单；若需彻底清除，可手动删除上述两个目录。',
    '',
  ].join('\n');
}

/**
 * Generates macOS `icon.icns` (and DMG `.VolumeIcon.icns`) using native `sips` + `iconutil` on macOS.
 */
function generateMacIcns(srcPng, outIcnsPath) {
  if (process.platform !== 'darwin') {
    throw new Error('iconutil is only available on macOS');
  }
  const iconsetDir = path.join(path.dirname(outIcnsPath), 'aurune.iconset');
  fs.rmSync(iconsetDir, { recursive: true, force: true });
  fs.mkdirSync(iconsetDir, { recursive: true });
  const sizes = [
    [16, 'icon_16x16.png'],
    [32, 'icon_16x16@2x.png'],
    [32, 'icon_32x32.png'],
    [64, 'icon_32x32@2x.png'],
    [128, 'icon_128x128.png'],
    [256, 'icon_128x128@2x.png'],
    [256, 'icon_256x256.png'],
    [512, 'icon_256x256@2x.png'],
    [512, 'icon_512x512.png'],
    [1024, 'icon_512x512@2x.png'],
  ];
  for (const [px, name] of sizes) {
    const res = spawnSync('sips', ['-z', String(px), String(px), srcPng, '--out', path.join(iconsetDir, name)], {
      encoding: 'utf8',
    });
    if (res.status !== 0) {
      throw new Error(`sips failed for ${name}: ${res.stderr}`);
    }
  }
  const icnsRes = spawnSync('iconutil', ['-c', 'icns', iconsetDir, '-o', outIcnsPath], { encoding: 'utf8' });
  fs.rmSync(iconsetDir, { recursive: true, force: true });
  if (icnsRes.status !== 0 || !fs.existsSync(outIcnsPath)) {
    throw new Error(`iconutil failed: ${icnsRes.stderr}`);
  }
  return outIcnsPath;
}

/**
 * Builds the hardened macOS `electron-builder` configuration object (exported for unit test auditing!).
 */
export function buildMacElectronBuilderConfig(params) {
  const {
    stageDir,
    releaseDir,
    electronVersion,
    iconIcns,
    dmgBgPath,
    entitlementsPath,
    artifactVersionTag,
    arch,
    firstOpenGuidePath,
    hasAppleDeveloperCert,
    hasNotarizeEnv,
    macAssetsBrandDir = path.join(rootDir, 'build', 'mac-assets', 'brand'),
  } = params;

  return {
    appId: 'com.aurune.player',
    productName: 'Aurune',
    copyright: 'Copyright © 2026 MoYan',
    electronVersion,
    directories: {
      app: stageDir,
      output: releaseDir,
    },
    asar: true,
    files: ['desktop/**/*', 'package.json'],
    extraResources: [
      { from: path.join(rootDir, 'apps/core-service/dist'), to: 'core-service', filter: ['**/*', '!**/*.map'] },
      { from: path.join(rootDir, 'apps/renderer/dist'), to: 'renderer', filter: ['**/*', '!**/*.map'] },
      { from: path.join(rootDir, 'assets', 'brand'), to: 'renderer/icons', filter: ['aurune-icon-*.png'] },
      { from: path.join(rootDir, 'assets'), to: 'assets' },
      { from: macAssetsBrandDir, to: 'assets/brand', filter: ['trayTemplate*.png'] },
      { from: path.join(rootDir, 'LICENSE'), to: 'LICENSE' },
      { from: path.join(rootDir, 'THIRD-PARTY-LICENSES.txt'), to: 'THIRD-PARTY-LICENSES.txt' },
      { from: path.join(rootDir, 'NOTICE'), to: 'NOTICE' },
      { from: path.join(rootDir, 'DISCLAIMER.md'), to: 'DISCLAIMER.md' },
    ],
    mac: {
      category: 'public.app-category.music',
      icon: iconIcns,
      hardenedRuntime: true,
      gatekeeperAssess: false,
      ...(hasAppleDeveloperCert ? {} : { identity: null }),
      entitlements: entitlementsPath,
      entitlementsInherit: entitlementsPath,
      notarize: Boolean(hasAppleDeveloperCert && hasNotarizeEnv),
      target: [
        { target: 'dmg', arch: [arch] },
        { target: 'zip', arch: [arch] },
      ],
      artifactName: `Aurune-${artifactVersionTag}-macOS-${arch}.\${ext}`,
      extendInfo: {
        CFBundleDisplayName: 'Aurune',
        CFBundleName: 'Aurune',
        LSMinimumSystemVersion: '12.0',
        LSApplicationCategoryType: 'public.app-category.music',
        NSHighResolutionCapable: true,
        NSRequiresAquaSystemAppearance: false,
        NSPrefersDisplaySafeAreaCompatibilityMode: false,
        NSSupportsAutomaticGraphicsSwitching: true,
        NSQuitAlwaysKeepsWindows: false,
        NSLocalNetworkUsageDescription:
          'Aurune 需要访问本地局域网以启用加密舞台网关（HTTPS/WSS 手机遥控与 OBS 透明舞台采集）及连接您的个人 Navidrome NAS 曲库。',
        NSAppTransportSecurity: {
          NSAllowsLocalNetworking: true,
        },
        CFBundleDocumentTypes: [
          {
            CFBundleTypeName: 'Audio File',
            CFBundleTypeRole: 'Viewer',
            LSHandlerRank: 'Alternate',
            CFBundleTypeExtensions: [
              'flac',
              'wav',
              'mp3',
              'm4a',
              'aac',
              'ogg',
              'opus',
              'alac',
              'aiff',
              'aif',
              'wma',
              'ape',
            ],
          },
          {
            CFBundleTypeName: 'Aurune Mod Package',
            CFBundleTypeRole: 'Viewer',
            LSHandlerRank: 'Owner',
            CFBundleTypeExtensions: ['aurunemod'],
            LSItemContentTypes: ['com.aurune.mod'],
          },
          {
            CFBundleTypeName: 'Aurune Scene Pack',
            CFBundleTypeRole: 'Viewer',
            LSHandlerRank: 'Owner',
            CFBundleTypeExtensions: ['meloscene'],
            LSItemContentTypes: ['com.aurune.scene'],
          },
        ],
        UTExportedTypeDeclarations: [
          {
            UTTypeIdentifier: 'com.aurune.mod',
            UTTypeDescription: 'Aurune Mod Package',
            UTTypeConformsTo: ['public.zip-archive', 'public.data'],
            UTTypeTagSpecification: {
              'public.filename-extension': ['aurunemod'],
            },
          },
          {
            UTTypeIdentifier: 'com.aurune.scene',
            UTTypeDescription: 'Aurune Scene Pack',
            UTTypeConformsTo: ['public.json', 'public.data'],
            UTTypeTagSpecification: {
              'public.filename-extension': ['meloscene'],
            },
          },
        ],
        CFBundleURLTypes: [
          {
            CFBundleURLName: 'Aurune Protocol',
            CFBundleURLSchemes: ['aurune'],
          },
        ],
      },
    },
    dmg: {
      icon: iconIcns,
      background: dmgBgPath,
      window: { width: 540, height: 360 },
      contents: [
        { x: 148, y: 182, type: 'file' },
        { x: 392, y: 182, type: 'link', path: '/Applications' },
        ...(firstOpenGuidePath
          ? [{ x: 270, y: 300, type: 'file', path: firstOpenGuidePath }]
          : []),
      ],
    },
  };
}

function writeLocalizedLprojDirs(appBundlePath) {
  const resourcesDir = path.join(appBundlePath, 'Contents', 'Resources');
  const locales = {
    'zh_CN.lproj': 'CFBundleDisplayName = "Aurune";\nCFBundleName = "Aurune";\n',
    'zh_TW.lproj': 'CFBundleDisplayName = "Aurune";\nCFBundleName = "Aurune";\n',
    'en.lproj': 'CFBundleDisplayName = "Aurune";\nCFBundleName = "Aurune";\n',
  };
  for (const [dirName, content] of Object.entries(locales)) {
    const dir = path.join(resourcesDir, dirName);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'InfoPlist.strings'), content, 'utf8');
  }
}

const REQUIRED_MAC_ENTITLEMENT_KEYS = [
  'com.apple.security.cs.allow-jit',
  'com.apple.security.cs.allow-unsigned-executable-memory',
  'com.apple.security.network.client',
  'com.apple.security.network.server',
];

const FORBIDDEN_MAC_ENTITLEMENT_KEYS = [
  'com.apple.security.cs.disable-library-validation',
  'com.apple.security.cs.allow-dyld-environment-variables',
  'com.apple.security.get-task-allow',
  'com.apple.security.device.audio-input',
  'com.apple.security.device.microphone',
  'com.apple.security.device.camera',
  'com.apple.security.device.bluetooth',
];

export function verifyMacBundleGates(appBundlePath) {
  const resDir = path.join(appBundlePath, 'Contents', 'Resources');
  const requiredCompliance = [
    'LICENSE',
    'THIRD-PARTY-LICENSES.txt',
    'NOTICE',
    'DISCLAIMER.md',
    'app.asar',
    'renderer/app-patch-version.json',
    'renderer/icons/aurune-icon-256.png',
  ];
  for (const f of requiredCompliance) {
    const full = path.join(resDir, ...f.split('/'));
    if (!fs.existsSync(full)) {
      throw new Error(`Missing required macOS resource file: ${full}`);
    }
  }

  const forbidden = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const lower = entry.name.toLowerCase();
        const relPosix = path.relative(appBundlePath, full).split(path.sep).join('/');
        const isBuiltinChromiumFfmpeg =
          /^Contents\/Frameworks\/Electron Framework\.framework\/.*\/libffmpeg\.dylib$/i.test(relPosix);
        if (isBuiltinChromiumFfmpeg) {
          continue;
        }
        const inResources = /^Contents\/Resources\//i.test(relPosix);
        const globallyForbidden =
          lower === 'koffi.node' ||
          lower.endsWith('.map') ||
          lower.endsWith('.exe') ||
          lower.endsWith('.dll') ||
          lower === 'ffmpeg' ||
          lower === 'ffprobe' ||
          lower === 'mpv' ||
          lower === 'rubberband' ||
          /^(?:libmpv(?:[._-].*)?|(?:ffmpeg|ffprobe|rubberband)[._-].*)$/i.test(lower);
        const resourceForbidden =
          inResources &&
          (/(ffmpeg|ffprobe|rubberband)/i.test(lower) ||
            /(^|[-_.\s])(lib)?mpv($|[-_.\s.])/i.test(lower) ||
            /koffi/i.test(lower));
        if (globallyForbidden || resourceForbidden) {
          forbidden.push(relPosix);
        }
      }
    }
  };
  walk(appBundlePath);
  if (forbidden.length > 0) {
    throw new Error(`macOS packaging gate failed! Forbidden files found: ${forbidden.join(', ')}`);
  }
}

function loadElectronOsxSign() {
  try {
    return require('@electron/osx-sign');
  } catch {
    const ebReq = createRequire(require.resolve('electron-builder/package.json'));
    const ablReq = createRequire(ebReq.resolve('app-builder-lib/package.json'));
    return ablReq('@electron/osx-sign');
  }
}

/**
 * Resolves `xcrun notarytool` authentication flags supporting BOTH:
 * 1. App Store Connect API Key (`APPLE_API_KEY` + `APPLE_API_KEY_ID` + `APPLE_API_ISSUER`) [preferred]
 * 2. Apple ID + App-Specific Password (`APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID`)
 */
export function resolveNotaryAuthArgs(env = process.env) {
  if (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER) {
    return [
      '--key',
      env.APPLE_API_KEY,
      '--key-id',
      env.APPLE_API_KEY_ID,
      '--issuer',
      env.APPLE_API_ISSUER,
    ];
  }
  if (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID) {
    return [
      '--apple-id',
      env.APPLE_ID,
      '--password',
      env.APPLE_APP_SPECIFIC_PASSWORD,
      '--team-id',
      env.APPLE_TEAM_ID,
    ];
  }
  return null;
}

/**
 * Detects whether a regular file begins with a valid Mach-O or Universal Fat binary magic header
 * so extensionless nested executables (e.g. Squirrel `ShipIt`) are signed inside-out before their framework.
 */
export function isMachOBinaryFile(filePath) {
  let fd = -1;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(4);
    const n = fs.readSync(fd, header, 0, 4, 0);
    if (n < 4) return false;
    const magic = header.readUInt32BE(0);
    return (
      magic === 0xfeedface || // MH_MAGIC (32-bit BE)
      magic === 0xcefaedfe || // MH_CIGAM (32-bit LE)
      magic === 0xfeedfacf || // MH_MAGIC_64 (64-bit BE)
      magic === 0xcffaedfe || // MH_CIGAM_64 (64-bit LE)
      magic === 0xcafebabe || // FAT_MAGIC
      magic === 0xbebafeca // FAT_CIGAM
    );
  } catch {
    return false;
  } finally {
    if (fd >= 0) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Collects nested signable components inside a `.app` bundle sorted strictly inside-out
 * (deepest paths first; files before `.framework` before helper `.app`).
 */
export function collectInsideOutSignTargets(appBundlePath) {
  const targets = [];
  const scanRoots = [
    path.join(appBundlePath, 'Contents', 'Frameworks'),
    path.join(appBundlePath, 'Contents', 'Library'),
    path.join(appBundlePath, 'Contents', 'PlugIns'),
    path.join(appBundlePath, 'Contents', 'Helpers'),
  ];

  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      const lower = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        walk(full);
        if (lower.endsWith('.framework')) {
          targets.push({ targetPath: full, kind: 'framework' });
        } else if (lower.endsWith('.app')) {
          targets.push({ targetPath: full, kind: 'helper-app' });
        } else if (lower.endsWith('.xpc') || lower.endsWith('.appex')) {
          targets.push({ targetPath: full, kind: 'helper-app' });
        }
      } else if (entry.isFile()) {
        const relPosix = path.relative(appBundlePath, full).split(path.sep).join('/');
        if (
          lower.endsWith('.dylib') ||
          lower.endsWith('.so') ||
          lower.endsWith('.node') ||
          /\/Helpers\/[^/]+$/i.test(relPosix) ||
          (/\/Resources\/[^/]+$/i.test(relPosix) && isMachOBinaryFile(full))
        ) {
          targets.push({ targetPath: full, kind: 'binary' });
        }
      }
    }
  };

  for (const r of scanRoots) walk(r);

  const kindRank = { binary: 0, framework: 1, 'helper-app': 2 };
  targets.sort((a, b) => {
    const depthDiff = b.targetPath.split(path.sep).length - a.targetPath.split(path.sep).length;
    if (depthDiff !== 0) return depthDiff;
    return (kindRank[a.kind] ?? 0) - (kindRank[b.kind] ?? 0);
  });
  return targets;
}

/**
 * Verifies a signed macOS `.app` bundle via `codesign --verify --deep --strict`
 * and asserts exact minimal Hardened Runtime entitlements via `codesign -d --entitlements :-`.
 */
export function verifySignedMacAppBundle(appBundlePath) {
  const verifyRes = spawnSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appBundlePath], {
    encoding: 'utf8',
  });
  if (verifyRes.status !== 0) {
    throw new Error(
      `codesign strict verification failed for ${appBundlePath}: ${verifyRes.stderr || verifyRes.stdout}`
    );
  }

  const entRes = spawnSync('codesign', ['-d', '--entitlements', ':-', appBundlePath], {
    encoding: 'utf8',
  });
  if (entRes.status !== 0) {
    throw new Error(`codesign entitlements inspection failed for ${appBundlePath}: ${entRes.stderr}`);
  }
  const entOutput = `${entRes.stdout || ''}\n${entRes.stderr || ''}`;
  for (const reqKey of REQUIRED_MAC_ENTITLEMENT_KEYS) {
    if (!entOutput.includes(reqKey)) {
      throw new Error(`Signed bundle missing required entitlement "${reqKey}": ${appBundlePath}`);
    }
  }
  for (const badKey of FORBIDDEN_MAC_ENTITLEMENT_KEYS) {
    if (entOutput.includes(badKey)) {
      throw new Error(`Signed bundle contains forbidden entitlement "${badKey}": ${appBundlePath}`);
    }
  }
}

/**
 * Ad-hoc signs a community macOS `.app` strictly inside-out (ZERO deprecated `codesign --deep` signing!)
 * while preserving the 4 minimal entitlements in `build/entitlements.mac.plist`.
 */
export function adHocSignAppInsideOut(appBundlePath, entitlementsPath) {
  const nested = collectInsideOutSignTargets(appBundlePath);
  for (const item of nested) {
    const args =
      item.kind === 'helper-app'
        ? ['--force', '--sign', '-', '--entitlements', entitlementsPath, item.targetPath]
        : ['--force', '--sign', '-', item.targetPath];
    const res = spawnSync('codesign', args, { encoding: 'utf8' });
    if (res.status !== 0) {
      throw new Error(`Ad-hoc codesign failed for nested target ${item.targetPath}: ${res.stderr}`);
    }
  }

  const mainRes = spawnSync(
    'codesign',
    ['--force', '--sign', '-', '--entitlements', entitlementsPath, appBundlePath],
    { encoding: 'utf8' }
  );
  if (mainRes.status !== 0) {
    throw new Error(`Ad-hoc codesign failed for ${appBundlePath}: ${mainRes.stderr}`);
  }
  verifySignedMacAppBundle(appBundlePath);
}

/**
 * Inside-out code signing entry point:
 * - Developer ID configured: delegates to `@electron/osx-sign` `signAsync` with Hardened Runtime + strict 4-key minimal entitlements
 * - Community build (no cert): executes `adHocSignAppInsideOut` (zero deprecated `--deep` signing)
 */
export async function signMacAppInsideOut({
  appBundlePath,
  entitlementsPath,
  developerIdIdentity,
  keychainPath,
}) {
  if (developerIdIdentity) {
    const { signAsync } = loadElectronOsxSign();
    console.log(`[pack-mac] Inside-out Hardened Runtime signing via @electron/osx-sign (${developerIdIdentity})...`);
    await signAsync({
      app: appBundlePath,
      identity: developerIdIdentity,
      platform: 'darwin',
      type: 'distribution',
      ...(keychainPath ? { keychain: keychainPath } : {}),
      preAutoEntitlements: false,
      preEmbedProvisioningProfile: false,
      strictVerify: true,
      optionsForFile: () => ({
        entitlements: entitlementsPath,
        hardenedRuntime: true,
      }),
    });
    verifySignedMacAppBundle(appBundlePath);
    return;
  }

  console.log(`[pack-mac] Inside-out Ad-hoc signing community bundle: ${appBundlePath}`);
  adHocSignAppInsideOut(appBundlePath, entitlementsPath);
}

function notarizeAndStapleMacApp(appBundlePath, buildDir, arch, notaryAuthArgs) {
  const tempNotarizeZip = path.join(buildDir, `notarize-app-${arch}.zip`);
  fs.rmSync(tempNotarizeZip, { force: true });
  try {
    console.log(`[pack-mac] Archiving ${path.basename(appBundlePath)} with ditto for Apple App notarization...`);
    const zipRes = spawnSync('ditto', ['-c', '-k', '--keepParent', appBundlePath, tempNotarizeZip], {
      stdio: 'inherit',
    });
    if (zipRes.status !== 0) {
      throw new Error(`ditto failed while preparing App notarization archive: ${tempNotarizeZip}`);
    }

    console.log(`[pack-mac] Submitting ${path.basename(appBundlePath)} (${arch}) to Apple Notary Service...`);
    const submitRes = spawnSync('xcrun', ['notarytool', 'submit', tempNotarizeZip, ...notaryAuthArgs, '--wait'], {
      stdio: 'inherit',
    });
    if (submitRes.status !== 0) {
      throw new Error(`Apple App notarization failed for ${appBundlePath}`);
    }

    const stapleRes = spawnSync('xcrun', ['stapler', 'staple', appBundlePath], { stdio: 'inherit' });
    if (stapleRes.status !== 0) {
      throw new Error(`xcrun stapler staple failed for ${appBundlePath}`);
    }
    const validateRes = spawnSync('xcrun', ['stapler', 'validate', appBundlePath], { stdio: 'inherit' });
    if (validateRes.status !== 0) {
      throw new Error(`xcrun stapler validate failed for ${appBundlePath}`);
    }
  } finally {
    fs.rmSync(tempNotarizeZip, { force: true });
  }
}

function signNotarizeAndStapleDmg(dmgPath, developerIdIdentity, notaryAuthArgs, keychainPath) {
  const signArgs = ['--force', '--timestamp', '--sign', developerIdIdentity];
  if (keychainPath) signArgs.push('--keychain', keychainPath);
  signArgs.push(dmgPath);
  const signRes = spawnSync('codesign', signArgs, { stdio: 'inherit' });
  if (signRes.status !== 0) {
    throw new Error(`codesign failed for DMG: ${dmgPath}`);
  }
  if (!notaryAuthArgs) return;

  console.log(`[pack-mac] Submitting ${path.basename(dmgPath)} to Apple Notary Service...`);
  const notarizeRes = spawnSync('xcrun', ['notarytool', 'submit', dmgPath, ...notaryAuthArgs, '--wait'], {
    stdio: 'inherit',
  });
  if (notarizeRes.status !== 0) {
    throw new Error(`Apple notarization failed for ${dmgPath}`);
  }
  const stapleRes = spawnSync('xcrun', ['stapler', 'staple', dmgPath], { stdio: 'inherit' });
  if (stapleRes.status !== 0) {
    throw new Error(`xcrun stapler staple failed for ${dmgPath}`);
  }
  const validateRes = spawnSync('xcrun', ['stapler', 'validate', dmgPath], { stdio: 'inherit' });
  if (validateRes.status !== 0) {
    throw new Error(`xcrun stapler validate failed for ${dmgPath}`);
  }
}

async function applyAndVerifyElectron45Fuses(appBundlePath) {
  // CRITICAL Apple Silicon (M1-M4) rule (N1): MUST pass `resetAdHocDarwinSignature: true`!
  await flipFuses(appBundlePath, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: true,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });

  const verifiedFuses = await getCurrentFuseWire(appBundlePath);
  const expectedFuses = [
    [FuseV1Options.RunAsNode, FuseState.DISABLE, 'RunAsNode=DISABLE'],
    [FuseV1Options.EnableCookieEncryption, FuseState.ENABLE, 'EnableCookieEncryption=ENABLE'],
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable, FuseState.DISABLE, 'EnableNodeOptionsEnvironmentVariable=DISABLE'],
    [FuseV1Options.EnableNodeCliInspectArguments, FuseState.DISABLE, 'EnableNodeCliInspectArguments=DISABLE'],
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation, FuseState.ENABLE, 'EnableEmbeddedAsarIntegrityValidation=ENABLE'],
    [FuseV1Options.OnlyLoadAppFromAsar, FuseState.ENABLE, 'OnlyLoadAppFromAsar=ENABLE'],
  ];
  for (const [opt, want, label] of expectedFuses) {
    if (verifiedFuses[opt] !== want) {
      throw new Error(`macOS security fuse verification failed for ${label} (got ${verifiedFuses[opt]})`);
    }
  }
}

/**
 * Builds a sanitized child env for Phase 1/2 `electron-builder` invocations so `app-builder-lib`
 * NEVER creates a duplicate temp keychain or signs/notarizes BEFORE our 6 Electron 45 Fuses are flipped.
 */
export function buildUnsignedElectronBuilderEnv(baseEnv = process.env) {
  const clean = { ...baseEnv };
  for (const key of [
    'CSC_LINK',
    'CSC_KEY_PASSWORD',
    'CSC_NAME',
    'CSC_INSTALLER_LINK',
    'CSC_INSTALLER_KEY_PASSWORD',
    'CSC_KEYCHAIN',
    'APPLE_ID',
    'APPLE_APP_SPECIFIC_PASSWORD',
    'APPLE_TEAM_ID',
    'APPLE_API_KEY',
    'APPLE_API_KEY_ID',
    'APPLE_API_ISSUER',
  ]) {
    delete clean[key];
  }
  clean.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  return clean;
}

async function main() {
  if (process.platform !== 'darwin') {
    throw new Error('scripts/package-mac.mjs must be executed on macOS (e.g. GitHub Actions macos-14 runner).');
  }

  const args = process.argv.slice(2);
  let archArg = 'both';
  let versionOverride = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--arch' && args[i + 1]) archArg = args[++i];
    else if (args[i] === '--version' && args[i + 1]) versionOverride = args[++i].trim();
  }
  const targetArches = archArg === 'both' ? ['arm64', 'x64'] : [archArg];
  for (const a of targetArches) {
    if (a !== 'arm64' && a !== 'x64') {
      throw new Error(`Unsupported macOS arch: ${a} (expected arm64, x64, or both)`);
    }
  }

  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const appVersion = versionOverride || rootPkg.version || '3.3.7-beta.0';
  const shortVer = appVersion.split('-')[0];
  const displayVersion = appVersion.includes('beta') ? `Beta v${shortVer}` : `v${shortVer}`;
  const artifactVersionTag = appVersion.includes('beta') ? `Beta-v${shortVer}` : `v${shortVer}`;
  const electronPkgPath = require.resolve('electron/package.json');
  const electronVersion = require(electronPkgPath).version;

  const buildDir = path.join(rootDir, 'build');
  const macAssetsBrandDir = path.join(buildDir, 'mac-assets', 'brand');
  const stageDir = path.join(buildDir, 'stage-app-mac');
  const releaseDir = path.join(rootDir, 'release-mac');
  const entitlementsPath = path.join(buildDir, 'entitlements.mac.plist');
  const iconSrcPng = path.join(rootDir, 'assets', 'brand', 'aurune-icon-512.png');
  const iconIcns = path.join(buildDir, 'icon.icns');

  if (!fs.existsSync(entitlementsPath)) {
    throw new Error(`Missing macOS entitlements file: ${entitlementsPath}`);
  }

  console.log(`[pack-mac] Packaging Aurune ${displayVersion} (${appVersion}) · Electron ${electronVersion} · arches=${targetArches.join(',')}`);

  // 1. Refresh licenses, isolated build-time tray templates (never mutating assets/brand/), .icns & Retina DMG background
  generateThirdPartyLicenses();
  generateMacTrayTemplatePngs(macAssetsBrandDir);
  const { stdPath: dmgBgPath } = generateMacDmgBackground(buildDir);
  generateMacIcns(iconSrcPng, iconIcns);

  const firstOpenGuidePath = path.join(buildDir, '首次打开说明.txt');
  fs.writeFileSync(firstOpenGuidePath, buildMacFirstOpenGuideText(displayVersion), 'utf8');

  // 2. Clean zero-symlink app stage directory
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(stageDir, 'desktop'), { recursive: true });
  fs.mkdirSync(releaseDir, { recursive: true });
  fs.copyFileSync(path.join(rootDir, 'apps/desktop/dist/main.cjs'), path.join(stageDir, 'desktop/main.cjs'));
  fs.copyFileSync(path.join(rootDir, 'apps/desktop/dist/preload.cjs'), path.join(stageDir, 'desktop/preload.cjs'));
  fs.writeFileSync(
    path.join(stageDir, 'package.json'),
    JSON.stringify(
      {
        name: 'aurune',
        productName: 'Aurune',
        version: appVersion,
        description: `Aurune ${displayVersion} — 双层混搭舞台 · 沉浸式无损桌面音乐播放器`,
        author: 'MoYan',
        license: 'GPL-3.0-only',
        main: 'desktop/main.cjs',
      },
      null,
      2
    )
  );

  const builderCli = require.resolve('electron-builder/cli.js');
  const hasAppleDeveloperCert = Boolean(process.env.CSC_LINK && process.env.CSC_KEY_PASSWORD);
  const notaryAuthArgs = resolveNotaryAuthArgs(process.env);
  const keychainPath = process.env.AURUNE_KEYCHAIN_PATH || '';
  // Phase 1 & Phase 2 strip CSC_LINK & notary env vars because we run 6 Electron 45 Fuses,
  // @electron/osx-sign inside-out signing, and App+DMG notarization explicitly in deterministic order!
  const unsignedBuilderEnv = buildUnsignedElectronBuilderEnv(process.env);

  let developerIdIdentity = null;
  if (hasAppleDeveloperCert) {
    const idArgs = ['find-identity', '-v', '-p', 'codesigning'];
    if (keychainPath) idArgs.push(keychainPath);
    const idRes = spawnSync('security', idArgs, { encoding: 'utf8' });
    const match = /"Developer ID Application:[^"]+"/.exec(idRes.stdout || '');
    if (match) {
      developerIdIdentity = match[0].replace(/^"|"$/g, '');
      console.log(`[pack-mac] Found Apple Developer ID identity: ${developerIdIdentity}`);
    } else {
      throw new Error(
        `CSC_LINK & CSC_KEY_PASSWORD are set, but no valid "Developer ID Application" identity was found in keychain${keychainPath ? ` (${keychainPath})` : ''}. Refusing silent Ad-hoc downgrade! Output: ${(idRes.stdout || idRes.stderr || '').trim()}`
      );
    }
  }

  const producedArtifacts = [];

  for (const arch of targetArches) {
    console.log(`\n[pack-mac] === Building darwin-${arch} ===`);
    const ebConfig = buildMacElectronBuilderConfig({
      stageDir,
      releaseDir,
      electronVersion,
      iconIcns,
      dmgBgPath,
      entitlementsPath,
      artifactVersionTag,
      arch,
      firstOpenGuidePath,
      hasAppleDeveloperCert: false, // Signing & notarization run cleanly AFTER 6 Electron 45 Fuses are flipped!
      hasNotarizeEnv: false,
      macAssetsBrandDir,
    });
    const ebConfigPath = path.join(buildDir, `electron-builder-mac-${arch}.json`);
    fs.writeFileSync(ebConfigPath, JSON.stringify(ebConfig, null, 2));

    // Phase 1: Build unsigned unpacked .app
    const unpackRes = spawnSync(
      process.execPath,
      [builderCli, '--mac', `--${arch}`, '--dir', '--config', ebConfigPath, '--publish', 'never'],
      { stdio: 'inherit', env: unsignedBuilderEnv }
    );
    if (unpackRes.status !== 0) {
      process.exit(unpackRes.status ?? 1);
    }

    const candidateParents =
      arch === 'arm64'
        ? [path.join(releaseDir, 'mac-arm64')]
        : [path.join(releaseDir, 'mac-x64'), path.join(releaseDir, 'mac')];
    const unpackedParent = candidateParents.find((p) => fs.existsSync(path.join(p, 'Aurune.app')));
    const appBundlePath = unpackedParent ? path.join(unpackedParent, 'Aurune.app') : '';
    if (!unpackedParent || !fs.existsSync(appBundlePath)) {
      throw new Error(`Expected unpacked macOS bundle missing under: ${candidateParents.join(', ')}`);
    }

    // Write zh_CN.lproj / zh_TW.lproj / en.lproj
    writeLocalizedLprojDirs(appBundlePath);

    // Stamp Contents/Resources/renderer/app-patch-version.json before codesign so macOS delta patches advance runtime version cleanly
    const desktopCodeSha256 = computeDesktopCodeSha256(
      path.join(rootDir, 'apps/desktop/dist/main.cjs'),
      path.join(rootDir, 'apps/desktop/dist/preload.cjs')
    );
    writeAppPatchVersionFile(appBundlePath, {
      version: appVersion,
      displayVersion,
      electronVersion,
      desktopCodeSha256,
      platform: 'darwin',
    });

    // Gate check: 0 koffi.node, 0 *.map, 0 *.exe/*.dll, 0 external ffmpeg/mpv/rubberband, compliance & icons present
    verifyMacBundleGates(appBundlePath);

    // Flip & verify all 6 Electron 45 Security Fuses BEFORE final inside-out codesign & notarization!
    await applyAndVerifyElectron45Fuses(appBundlePath);
    console.log(`[pack-mac] Verified 6 Electron 45 Security Fuses on ${appBundlePath}`);

    // Inside-out Hardened Runtime code signing (Apple Developer ID via @electron/osx-sign, or Ad-hoc inside-out)
    await signMacAppInsideOut({
      appBundlePath,
      entitlementsPath,
      developerIdIdentity,
      keychainPath: keychainPath || undefined,
    });

    // App-level Apple Notarization & Stapling BEFORE wrapping into .zip/.dmg so auto-update .zip carries valid ticket!
    if (developerIdIdentity && notaryAuthArgs) {
      notarizeAndStapleMacApp(appBundlePath, buildDir, arch, notaryAuthArgs);
    }

    // Phase 2: Package DMG + ZIP from exact prepackaged `.app` path (aligns with app-builder-lib macPackager.js L292!)
    const packRes = spawnSync(
      process.execPath,
      [builderCli, '--mac', `--${arch}`, '--prepackaged', appBundlePath, '--config', ebConfigPath, '--publish', 'never'],
      { stdio: 'inherit', env: unsignedBuilderEnv }
    );
    if (packRes.status !== 0) {
      process.exit(packRes.status ?? 1);
    }

    // Sign, notarize & staple the outer .dmg container when Developer ID + notary credentials are configured
    const dmgPath = path.join(releaseDir, `Aurune-${artifactVersionTag}-macOS-${arch}.dmg`);
    if (developerIdIdentity && fs.existsSync(dmgPath)) {
      signNotarizeAndStapleDmg(dmgPath, developerIdIdentity, notaryAuthArgs, keychainPath || undefined);
    }

    // Build compact file-level AppPatch delta ZIP (Contents/Resources/* excluding app.asar & *.map)
    const appPatchName = `Aurune-AppPatch-${artifactVersionTag}-macOS-${arch}.zip`;
    const appPatchPath = path.join(releaseDir, appPatchName);
    const patchMeta = buildAppPatchZip(appBundlePath, appPatchPath, { platform: 'darwin' });
    console.log(
      `[pack-mac] Built macOS AppPatch (${arch}): ${appPatchName} (${(patchMeta.size / (1024 * 1024)).toFixed(2)} MB, ${patchMeta.files.length} files)`
    );

    producedArtifacts.push(
      `Aurune-${artifactVersionTag}-macOS-${arch}.dmg`,
      `Aurune-${artifactVersionTag}-macOS-${arch}.zip`,
      appPatchName
    );
  }

  // Write SHA256SUMS-mac.txt
  const hashLines = [];
  for (const name of producedArtifacts) {
    const full = path.join(releaseDir, name);
    if (!fs.existsSync(full)) {
      throw new Error(`Expected macOS deliverable missing: ${full}`);
    }
    const stat = fs.statSync(full);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex').toUpperCase();
    hashLines.push(`${hash}  ${name}  (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
    console.log(`[SHA-256] ${hash}  ${name}`);
  }
  const sumsPath = path.join(releaseDir, 'SHA256SUMS-mac.txt');
  fs.writeFileSync(
    sumsPath,
    `# Aurune ${displayVersion} macOS 双架构发版 SHA-256 校验清单\n# 生成时间: ${new Date().toISOString()}\n\n${hashLines.join('\n')}\n`,
    'utf8'
  );
  console.log(`[pack-mac] Wrote ${sumsPath}`);
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectEntry) {
  main().catch((err) => {
    console.error('[pack-mac] FAILED:', err);
    process.exit(1);
  });
}
