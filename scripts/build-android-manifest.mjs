// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertResilientBaseUrls,
  buildOrderedReleaseBaseUrls,
  resolveSelfHostOrigin,
} from './release-mirror-urls.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const DEFAULT_OFFLINE_PRIVATE_KEY_PATH = path.resolve(
  rootDir,
  '..',
  'MeloHarbor-Release-Keys',
  'meloharbor-update-private.pem'
);

/**
 * Independent Android Release Manifest & Incremental Web-Patch Builder (AGENTS.md Section 1, 2 & 3.2):
 * - Emits `manifest-android.json` + Ed25519 `manifest-android.sig`
 * - Strictly targets `channels.stable` single formal release channel (no beta toggle)
 * - Optionally packages `apps/android/www` (excluding `*.map`) into a verifiable incremental
 *   `Aurune-Android-<display>-web-patch.zip` containing `patch-manifest.json` (per-file SHA-256s)
 *   and embeds `webPatch` metadata inside `channels.stable` (100% forward-compatible!)
 * - Uses offline Ed25519 private key strictly OUTSIDE the Git repository
 */

export function sha256FileSync(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(64 * 1024);
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      hash.update(n === buf.length ? buf : buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toLowerCase();
}

export function isPathInsideRepo(candidatePath, repoDir = rootDir) {
  const rel = path.relative(path.resolve(repoDir), path.resolve(candidatePath));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Packages a built web directory (`apps/android/www`) into a clean, reproducible `.zip`
 * containing `patch-manifest.json` (with per-file SHA-256 + size) and zero `*.map` debug files.
 */
export function createAndroidWebPatchZip(options) {
  const { webDir, outZipPath, version, versionCode, inheritStaticDirs = ['demo', 'icons'] } = options;
  if (!webDir || !fs.existsSync(webDir)) {
    throw new Error(`Android web directory not found: ${webDir}`);
  }
  const excludedTopDirs = new Set(['lite', ...inheritStaticDirs.map((d) => String(d).toLowerCase())]);
  // Web-hosting-only metadata files (Cloudflare Pages _headers/_redirects/_routes.json) are stripped by Android aapt2
  // and must never be packaged into Android web-patch.zip.
  const excludedTopFiles = new Set(['_headers', '_redirects', '_routes.json']);
  const tmpStage = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-android-webpatch-'));
  try {
    const filesManifest = {};
    let fileCount = 0;

    function walk(dir, relPrefix = '') {
      const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const abs = path.join(dir, entry.name);
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          // Omit desktop-only `lite/` and static media dirs (`demo/`, `icons/`) that native APK already bundles!
          if (!relPrefix && excludedTopDirs.has(entry.name.toLowerCase())) continue;
          walk(abs, rel);
        } else if (entry.isFile()) {
          if (entry.name.toLowerCase().endsWith('.map')) continue; // Strictly strip source maps
          if (!relPrefix && excludedTopFiles.has(entry.name.toLowerCase())) continue;
          const dest = path.join(tmpStage, rel);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.copyFileSync(abs, dest);
          const stat = fs.statSync(abs);
          filesManifest[rel] = {
            sha256: sha256FileSync(abs),
            size: stat.size,
          };
          fileCount++;
        }
      }
    }

    walk(webDir);
    if (!filesManifest['index.html']) {
      throw new Error(`Missing index.html in web directory: ${webDir}`);
    }

    const patchManifest = {
      schemaVersion: 1,
      platform: 'android',
      version,
      versionCode: Number(versionCode),
      generatedAt: new Date().toISOString(),
      inheritStaticDirs,
      fileCount,
      files: filesManifest,
    };
    fs.writeFileSync(
      path.join(tmpStage, 'patch-manifest.json'),
      JSON.stringify(patchManifest, null, 2) + '\n',
      'utf8'
    );

    fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
    if (fs.existsSync(outZipPath)) fs.unlinkSync(outZipPath);

    if (process.platform === 'win32') {
      execFileSync('powershell.exe', ['-NoProfile', '-Command',
        'Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:AURUNE_STAGE,$env:AURUNE_ARCHIVE)'],
        { env: { ...process.env, AURUNE_STAGE: tmpStage, AURUNE_ARCHIVE: path.resolve(outZipPath) } });
    } else {
      execFileSync('zip', ['-r', '-9', outZipPath, '.'], { cwd: tmpStage, stdio: 'pipe' });
    }

    const zipStat = fs.statSync(outZipPath);
    return {
      zipPath: outZipPath,
      fileName: path.basename(outZipPath),
      size: zipStat.size,
      sha256: sha256FileSync(outZipPath),
      fileCount,
    };
  } finally {
    fs.rmSync(tmpStage, { recursive: true, force: true });
  }
}

export function buildAndSignAndroidManifest(options) {
  const {
    apkPath,
    webPatchPath = null,
    webPatchFileCount = 0,
    nativeMinVersionCode = null,
    version,
    versionCode,
    displayVersion,
    minAndroidSdk = 26,
    abi = 'arm64-v8a',
    baseUrls = ['https://github.com/MoYan-JY/Aurune/releases/latest/download'],
    releaseNotesUrl = 'https://github.com/MoYan-JY/Aurune/releases/latest',
    storeUrls = {
      googlePlay: 'https://play.google.com/store/apps/details?id=com.meloharbor.aurune',
    },
    highlights = [],
    changelogMarkdown = '',
    forceUpdate = false,
    privateKeyPem,
    outDir,
  } = options;

  if (!apkPath || !fs.existsSync(apkPath)) {
    throw new Error(`Android APK file not found: ${apkPath}`);
  }
  if (!privateKeyPem || !privateKeyPem.includes('BEGIN PRIVATE KEY')) {
    throw new Error('Missing valid Ed25519 PKCS#8 private key PEM!');
  }

  const stat = fs.statSync(apkPath);
  if (stat.size <= 0) {
    throw new Error(`APK file is empty: ${apkPath}`);
  }

  const fileName = path.basename(apkPath);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.apk$/i.test(fileName)) {
    throw new Error(`Unsafe APK filename: ${fileName}`);
  }

  const normalizedBaseUrls = baseUrls
    .map((u) => u.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (normalizedBaseUrls.length === 0) {
    throw new Error('At least one HTTPS base URL is required.');
  }
  for (const u of normalizedBaseUrls) {
    const parsed = new URL(u);
    const ok =
      parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'));
    if (!ok) {
      throw new Error(`Blocked non-HTTPS base URL: ${u}`);
    }
  }

  let webPatchSection;
  if (webPatchPath && fs.existsSync(webPatchPath)) {
    const patchName = path.basename(webPatchPath);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.zip$/i.test(patchName)) {
      throw new Error(`Unsafe webPatch filename: ${patchName}`);
    }
    const patchStat = fs.statSync(webPatchPath);
    webPatchSection = {
      fileName: patchName,
      size: patchStat.size,
      sha256: sha256FileSync(webPatchPath),
      nativeMinVersionCode: Number(nativeMinVersionCode || versionCode),
      fileCount: Number(webPatchFileCount || 0),
      urls: normalizedBaseUrls.map((base) => `${base}/${encodeURIComponent(patchName)}`),
    };
  }

  const sha256 = sha256FileSync(apkPath);
  const manifest = {
    schemaVersion: 1,
    platform: 'android',
    generatedAt: new Date().toISOString(),
    channels: {
      stable: {
        version,
        versionCode: Number(versionCode),
        displayVersion: displayVersion || version,
        pubDate: new Date().toISOString(),
        minAndroidSdk: Number(minAndroidSdk),
        forceUpdate: Boolean(forceUpdate),
        releaseNotesUrl,
        storeUrls,
        highlights,
        changelogMarkdown:
          changelogMarkdown || (highlights.length > 0 ? highlights.map((h) => `- ${h}`).join('\n') : `Aurune Android ${displayVersion || version}`),
        ...(webPatchSection ? { webPatch: webPatchSection } : {}),
        artifacts: {
          [abi]: {
            fileName,
            size: stat.size,
            sha256,
            urls: normalizedBaseUrls.map((base) => `${base}/${encodeURIComponent(fileName)}`),
          },
        },
      },
    },
  };

  const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
  const manifestBytes = Buffer.from(manifestJson, 'utf8');
  const privateKeyObj = crypto.createPrivateKey(privateKeyPem);
  const sigBytes = crypto.sign(null, manifestBytes, privateKeyObj);
  const sigBase64 = sigBytes.toString('base64');

  // Immediate self-verification against derived public key
  const derivedPubKey = crypto.createPublicKey(privateKeyObj);
  const verified = crypto.verify(null, manifestBytes, derivedPubKey, sigBytes);
  if (!verified) {
    throw new Error('Ed25519 self-verification failed!');
  }

  const manifestPath = path.join(outDir, 'manifest-android.json');
  const sigPath = path.join(outDir, 'manifest-android.sig');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(manifestPath, manifestBytes);
  fs.writeFileSync(sigPath, sigBase64 + '\n', 'utf8');

  return {
    manifest,
    manifestPath,
    sigPath,
    sigBase64,
    sha256,
    size: stat.size,
    webPatch: webPatchSection || null,
    publicKeyPem: derivedPubKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

function parseCliArgs(argv) {
  const opts = {
    baseUrls: [],
    tag: '',
    selfHostBase: '',
    releaseNotesUrl: '',
    highlights: [],
    forceUpdate: false,
    allowSingleMirror: false,
    abi: 'arm64-v8a',
    minAndroidSdk: 26,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--apk') opts.apkPath = path.resolve(next());
    else if (a === '--web-dir') opts.webDir = path.resolve(next());
    else if (a === '--web-patch') opts.webPatchPath = path.resolve(next());
    else if (a === '--native-min-version-code') opts.nativeMinVersionCode = Number(next());
    else if (a === '--out-dir') opts.outDir = path.resolve(next());
    else if (a === '--tag') opts.tag = next().trim();
    else if (a === '--self-host-base') opts.selfHostBase = next().trim();
    else if (a === '--version') opts.version = next();
    else if (a === '--version-code') opts.versionCode = Number(next());
    else if (a === '--display-version') opts.displayVersion = next();
    else if (a === '--abi') opts.abi = next();
    else if (a === '--min-sdk') opts.minAndroidSdk = Number(next());
    else if (a === '--base-urls') {
      opts.baseUrls = next()
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (a === '--release-notes-url') opts.releaseNotesUrl = next();
    else if (a === '--google-play-url') opts.googlePlayUrl = next();
    else if (a === '--highlights') {
      opts.highlights = next()
        .split(/[;|]/)
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (a === '--private-key-file') opts.privateKeyFile = path.resolve(next());
    else if (a === '--force-update') opts.forceUpdate = true;
    else if (a === '--allow-single-mirror') opts.allowSingleMirror = true;
  }
  return opts;
}

async function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  const androidPkgPath = path.join(rootDir, 'apps', 'android', 'package.json');
  const androidPkg = fs.existsSync(androidPkgPath)
    ? JSON.parse(fs.readFileSync(androidPkgPath, 'utf8'))
    : { version: '2.3.6-beta.0' };
  const version = (opts.version || androidPkg.version || '2.3.6-beta.0').trim();
  const rootPkgPath = path.join(rootDir, 'package.json');
  const rootPkg = fs.existsSync(rootPkgPath) ? JSON.parse(fs.readFileSync(rootPkgPath, 'utf8')) : {};
  const defaultReleaseTag = rootPkg.version ? `v${String(rootPkg.version).trim()}` : `android-v${version.split('-')[0]}`;
  const tag = opts.tag || defaultReleaseTag;
  const selfHostOrigin = resolveSelfHostOrigin(opts.selfHostBase);
  if (!opts.baseUrls.length) {
    opts.baseUrls = buildOrderedReleaseBaseUrls(tag, selfHostOrigin);
  }
  if (!opts.allowSingleMirror) {
    assertResilientBaseUrls(opts.baseUrls, {
      expectedSelfHostOrigin: opts.selfHostBase ? selfHostOrigin : undefined,
    });
  }
  opts.releaseNotesUrl ||= 'https://github.com/MoYan-JY/Aurune/releases/tag/' + encodeURIComponent(tag);
  const verCore = version.split('-')[0];
  const displayVersion = opts.displayVersion || (version.includes('-') ? `Beta v${verCore}` : `v${version}`);
  const versionCode = opts.versionCode || verCore.split('.').reduce((acc, n) => acc * 100 + Number(n), 0);
  const outDir = opts.outDir || (opts.apkPath ? path.dirname(opts.apkPath) : path.join(rootDir, 'release-android'));

  let privateKeyPem = '';
  const keyFileCandidate =
    opts.privateKeyFile ||
    process.env.AURUNE_UPDATE_PRIVATE_KEY_FILE ||
    (fs.existsSync(DEFAULT_OFFLINE_PRIVATE_KEY_PATH) ? DEFAULT_OFFLINE_PRIVATE_KEY_PATH : '');

  if (keyFileCandidate) {
    if (isPathInsideRepo(keyFileCandidate)) {
      throw new Error(
        `SECURITY BLOCK: Private key file MUST stay outside the Git repository! Refused: ${keyFileCandidate}`
      );
    }
    privateKeyPem = fs.readFileSync(keyFileCandidate, 'utf8').trim();
  } else if (process.env.AURUNE_UPDATE_PRIVATE_KEY || process.env.MELOHARBOR_UPDATE_PRIVATE_KEY) {
    privateKeyPem = (process.env.AURUNE_UPDATE_PRIVATE_KEY || process.env.MELOHARBOR_UPDATE_PRIVATE_KEY)
      .trim()
      .replace(/\\n/g, '\n');
  } else {
    throw new Error(
      `Missing Ed25519 private key! Provide --private-key-file, set AURUNE_UPDATE_PRIVATE_KEY, or place key at ${DEFAULT_OFFLINE_PRIVATE_KEY_PATH}`
    );
  }

  let webPatchPath = opts.webPatchPath || null;
  let webPatchFileCount = 0;
  if (!webPatchPath && opts.webDir) {
    const safeTag = displayVersion.replace(/\s+/g, '-');
    const zipOut = path.join(outDir, `Aurune-Android-${safeTag}-web-patch.zip`);
    const builtPatch = createAndroidWebPatchZip({
      webDir: opts.webDir,
      outZipPath: zipOut,
      version,
      versionCode,
    });
    webPatchPath = builtPatch.zipPath;
    webPatchFileCount = builtPatch.fileCount;
  } else if (webPatchPath && fs.existsSync(webPatchPath) && process.platform === 'win32') {
    try {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[System.IO.Compression.ZipFile]::OpenRead('${webPatchPath.replace(/'/g, "''")}'); try { ($z.Entries | Where-Object { $_.Name -and $_.FullName -ne 'patch-manifest.json' }).Count } finally { $z.Dispose() }`,
        ],
        { encoding: 'utf8' }
      );
      webPatchFileCount = Math.max(0, Number.parseInt(out.trim(), 10) || 0);
    } catch {
      webPatchFileCount = 0;
    }
  }

  const result = buildAndSignAndroidManifest({
    apkPath: opts.apkPath,
    webPatchPath,
    webPatchFileCount,
    nativeMinVersionCode: opts.nativeMinVersionCode || versionCode,
    version,
    versionCode,
    displayVersion,
    minAndroidSdk: opts.minAndroidSdk,
    abi: opts.abi,
    baseUrls: opts.baseUrls,
    releaseNotesUrl: opts.releaseNotesUrl,
    storeUrls: {
      googlePlay: opts.googlePlayUrl || 'https://play.google.com/store/apps/details?id=com.meloharbor.aurune',
    },
    highlights: opts.highlights,
    forceUpdate: opts.forceUpdate,
    privateKeyPem,
    outDir,
  });

  console.log('[aurune:android:manifest] Signed manifest-android.json + manifest-android.sig');
  console.log(`  Version:  ${displayVersion} (${version}, versionCode=${versionCode})`);
  console.log(`  APK SHA:  ${result.sha256}`);
  console.log(`  APK Size: ${(result.size / (1024 * 1024)).toFixed(2)} MB`);
  if (result.webPatch) {
    console.log(`  Patch:    ${result.webPatch.fileName} (${(result.webPatch.size / 1024).toFixed(1)} KB, files=${result.webPatch.fileCount})`);
  }
  console.log(`  Out Dir:  ${outDir}`);
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectEntry) {
  runCli().catch((err) => {
    console.error('[aurune:android:manifest] ERROR:', err?.message || err);
    process.exit(1);
  });
}
