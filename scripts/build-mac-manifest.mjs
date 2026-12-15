// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { collectAppPatchEntries } from './app-patch-builder.mjs';
import { isPathInsideRepo, readBuiltinUpdatePublicKeyPem } from './sign-mac-manifest-offline.mjs';
import {
  assertResilientBaseUrls,
  buildOrderedReleaseBaseUrls,
  resolveSelfHostOrigin,
} from './release-mirror-urls.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

/**
 * Builds the independent macOS update manifest (`manifest-mac.json`) and optionally signs it
 * offline using the Ed25519 private key (`manifest-mac.sig`).
 *
 * Security (AGENTS.md Section 2 & SEC-MAC-5):
 * - In CI (`--unsigned`), writes ONLY `manifest-mac.json` for a Draft Release — NEVER requires
 *   uploading the offline Ed25519 private key into GitHub Secrets!
 * - Locally, sign with:
 *     node scripts/build-mac-manifest.mjs --release-dir release-mac --tag mac-v3.3.6-beta.0 \
 *       --private-key-file "/path/to/offline-keys/meloharbor-update-private.pem"
 */
function parseArgs(argv) {
  const opts = {
    releaseDir: path.join(rootDir, 'release-mac'),
    outDir: path.join(rootDir, 'release-mac'),
    tag: '',
    selfHostBase: '',
    version: '',
    displayVersion: '',
    baseUrls: null,
    releaseNotesUrl: '',
    highlights: [],
    notesPath: '',
    privateKeyFile: '',
    unsigned: false,
    forceUpdate: false,
    omitAppPatch: false,
    allowSingleMirror: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--release-dir') opts.releaseDir = path.resolve(next());
    else if (a === '--out-dir') opts.outDir = path.resolve(next());
    else if (a === '--tag') opts.tag = next().trim();
    else if (a === '--self-host-base') opts.selfHostBase = next().trim();
    else if (a === '--version') opts.version = next().trim();
    else if (a === '--display-version') opts.displayVersion = next().trim();
    else if (a === '--base-urls') {
      opts.baseUrls = next()
        .split(',')
        .map((s) => s.trim().replace(/\/+$/, ''))
        .filter(Boolean);
    } else if (a === '--notes') opts.notesPath = path.resolve(next());
    else if (a === '--highlights') {
      opts.highlights = next()
        .split(/[;|]/)
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (a === '--release-notes-url') opts.releaseNotesUrl = next().trim();
    else if (a === '--private-key-file') opts.privateKeyFile = path.resolve(next());
    else if (a === '--unsigned') opts.unsigned = true;
    else if (a === '--force-update') opts.forceUpdate = true;
    else if (a === '--omit-app-patch') opts.omitAppPatch = true;
    else if (a === '--allow-single-mirror') opts.allowSingleMirror = true;
  }
  return opts;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toUpperCase()));
  });
}

function findMatching(dir, predicate) {
  if (!fs.existsSync(dir)) return null;
  const entries = fs
    .readdirSync(dir)
    .filter((name) => predicate(name))
    .map((name) => {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      return { name, full, size: st.size, mtimeMs: st.mtimeMs };
    })
    .filter((x) => x.size > 0)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return entries[0] ?? null;
}

export function defaultMacBaseUrls(tag, selfHostOverride = '') {
  return buildOrderedReleaseBaseUrls(tag, resolveSelfHostOrigin(selfHostOverride));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const version = opts.version || rootPkg.version || '3.3.6-beta.0';
  const shortVer = version.split('-')[0];
  const isPrerelease = version.includes('-');
  const displayVersion = opts.displayVersion || (isPrerelease ? `Beta v${shortVer}` : `v${shortVer}`);
  const tag = opts.tag || `mac-v${version}`;
  const selfHostOrigin = resolveSelfHostOrigin(opts.selfHostBase);
  const baseUrls = opts.baseUrls && opts.baseUrls.length > 0 ? opts.baseUrls : defaultMacBaseUrls(tag, selfHostOrigin);
  if (!opts.allowSingleMirror) {
    assertResilientBaseUrls(baseUrls, {
      expectedSelfHostOrigin: opts.selfHostBase ? selfHostOrigin : undefined,
    });
  }
  const releaseNotesUrl =
    opts.releaseNotesUrl || `https://github.com/MoYan-JY/Aurune/releases/tag/${encodeURIComponent(tag)}`;

  if (!fs.existsSync(opts.releaseDir)) {
    throw new Error(`macOS release directory not found: ${opts.releaseDir}`);
  }

  let electronVersion = '';
  try {
    electronVersion = require(require.resolve('electron/package.json')).version;
  } catch {
    electronVersion = '45.6.1';
  }

  const platforms = {};
  for (const arch of ['arm64', 'x64']) {
    const platKey = `darwin-${arch}`;
    const dmg = findMatching(
      opts.releaseDir,
      (n) => new RegExp(`^Aurune-.*-macOS-${arch}\\.dmg$`, 'i').test(n)
    );
    const zip = findMatching(
      opts.releaseDir,
      (n) => new RegExp(`^Aurune-.*-macOS-${arch}\\.zip$`, 'i').test(n) && !/AppPatch/i.test(n)
    );
    const appPatchZip = findMatching(
      opts.releaseDir,
      (n) => new RegExp(`^Aurune-AppPatch-.*-macOS-${arch}\\.zip$`, 'i').test(n)
    );

    const bucket = {};
    for (const [kind, item] of [
      ['dmg', dmg],
      ['zip', zip],
    ]) {
      if (!item) continue;
      const sha256 = await sha256File(item.full);
      bucket[kind] = {
        fileName: item.name,
        size: item.size,
        sha256,
        urls: baseUrls.map((base) => `${base}/${encodeURIComponent(item.name)}`),
      };
      console.log(`[manifest-mac] ${platKey}.${kind}: ${item.name} (${(item.size / 1024 / 1024).toFixed(2)} MB)`);
    }

    if (!opts.omitAppPatch && appPatchZip) {
      const appBundleCandidates = [
        path.join(opts.releaseDir, `mac-${arch}`, 'Aurune.app'),
        path.join(opts.releaseDir, arch === 'arm64' ? 'mac-arm64' : 'mac', 'Aurune.app'),
      ];
      const appBundle = appBundleCandidates.find((p) => fs.existsSync(p));
      if (appBundle) {
        const patchMeta = collectAppPatchEntries(appBundle, { platform: 'darwin' });
        const patchSha256 = await sha256File(appPatchZip.full);
        if (patchMeta.files.length > 0 && patchMeta.asarSha256) {
          bucket.app_patch = {
            fileName: appPatchZip.name,
            size: appPatchZip.size,
            sha256: patchSha256,
            urls: baseUrls.map((base) => `${base}/${encodeURIComponent(appPatchZip.name)}`),
            electronVersion,
            asarSha256: patchMeta.asarSha256,
            ...(patchMeta.desktopCodeSha256 ? { desktopCodeSha256: patchMeta.desktopCodeSha256 } : {}),
            files: patchMeta.files,
            managedDirs: patchMeta.managedDirs,
          };
          console.log(
            `[manifest-mac] ${platKey}.app_patch: ${appPatchZip.name} (${(appPatchZip.size / 1024 / 1024).toFixed(2)} MB, ${patchMeta.files.length} files)`
          );
        }
      }
    }

    if (Object.keys(bucket).length > 0) {
      platforms[platKey] = bucket;
    }
  }

  if (Object.keys(platforms).length === 0) {
    throw new Error(`No macOS artifacts (Aurune-*-macOS-{arm64,x64}.{dmg,zip}) found in ${opts.releaseDir}`);
  }

  let changelogMarkdown = '';
  if (opts.notesPath && fs.existsSync(opts.notesPath)) {
    changelogMarkdown = fs.readFileSync(opts.notesPath, 'utf8').trim();
  }
  const highlights =
    opts.highlights.length > 0
      ? opts.highlights
      : [
          '原生 Apple Silicon (arm64) 与 Intel (x64) 双架构支持，6 项 Electron 45 安全熔丝加固',
          'CoreAudio 独占源码直通、Apple Silicon VideoToolbox 硬件加速导出与 120Hz ProMotion 流体动效',
          '独立防 404 更新体系（Cloudflare Edge + mac-stable 滚动指针 + Ed25519 离线签名 + POSIX 事务级原子替换）',
        ];

  // Single official stable channel per AGENTS.md Section 1
  const manifest = {
    schemaVersion: 1,
    platform: 'darwin',
    generatedAt: new Date().toISOString(),
    channels: {
      stable: {
        version,
        displayVersion,
        pubDate: new Date().toISOString(),
        forceUpdate: opts.forceUpdate,
        releaseNotesUrl,
        highlights,
        changelogMarkdown,
        artifacts: {},
        platforms,
      },
    },
  };

  fs.mkdirSync(opts.outDir, { recursive: true });
  const manifestPath = path.join(opts.outDir, 'manifest-mac.json');
  const rawBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.writeFileSync(manifestPath, rawBytes);
  console.log(`[manifest-mac] Wrote ${manifestPath} (${rawBytes.length} bytes)`);

  if (opts.unsigned) {
    console.log('[manifest-mac] --unsigned mode: skipped Ed25519 signature (sign offline before publishing!)');
    return;
  }

  let privateKeyPem = '';
  if (opts.privateKeyFile) {
    if (isPathInsideRepo(opts.privateKeyFile, rootDir)) {
      throw new Error(
        `SECURITY BLOCKED: Offline Ed25519 private key MUST stay strictly OUTSIDE the Git repository! Refused path: ${opts.privateKeyFile}`
      );
    }
    privateKeyPem = fs.readFileSync(opts.privateKeyFile, 'utf8').trim();
  } else if (process.env.AURUNE_UPDATE_PRIVATE_KEY || process.env.MELOHARBOR_UPDATE_PRIVATE_KEY) {
    privateKeyPem = (process.env.AURUNE_UPDATE_PRIVATE_KEY || process.env.MELOHARBOR_UPDATE_PRIVATE_KEY)
      .trim()
      .replace(/\\n/g, '\n');
  }

  if (!privateKeyPem) {
    throw new Error(
      'Missing offline Ed25519 private key! Pass --private-key-file <path> or --unsigned for CI Draft Releases.'
    );
  }

  const sigBuf = crypto.sign(null, rawBytes, privateKeyPem);
  const sigB64 = sigBuf.toString('base64');
  const sigPath = path.join(opts.outDir, 'manifest-mac.sig');
  fs.writeFileSync(sigPath, `${sigB64}\n`, 'utf8');
  const pubPem = readBuiltinUpdatePublicKeyPem(rootDir);
  if (!crypto.verify(null, rawBytes, pubPem, Buffer.from(sigB64, 'base64'))) {
    try {
      fs.rmSync(sigPath, { force: true });
    } catch {
      // ignore
    }
    throw new Error('Ed25519 self-verification FAILED against built-in SPKI public key! Deleted invalid .sig file.');
  }
  console.log(`[manifest-mac] Signed & self-verified Ed25519 signature -> ${sigPath}`);
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectEntry) {
  main().catch((err) => {
    console.error('[manifest-mac] FAILED:', err);
    process.exit(1);
  });
}
