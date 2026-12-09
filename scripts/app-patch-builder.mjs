// SPDX-License-Identifier: GPL-3.0-only
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const APP_PATCH_EXACT_FILES = [
  'LICENSE',
  'THIRD-PARTY-LICENSES.txt',
  'NOTICE',
  'DISCLAIMER.md',
  // Security: `resources/app.asar` is integrity-pinned into Aurune.exe via Electron Fuse
  // `EnableEmbeddedAsarIntegrityValidation: true`; never hot-swap app.asar independently of Aurune.exe!
  'resources/LICENSE',
];

export const APP_PATCH_MANAGED_DIRS = ['resources/core-service', 'resources/renderer'];

export const MAC_APP_PATCH_EXACT_FILES = [
  'Contents/Resources/LICENSE',
  'Contents/Resources/THIRD-PARTY-LICENSES.txt',
  'Contents/Resources/NOTICE',
  'Contents/Resources/DISCLAIMER.md',
];

export const MAC_APP_PATCH_MANAGED_DIRS = [
  'Contents/Resources/core-service',
  'Contents/Resources/renderer',
];

function sha256FileSync(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toUpperCase();
}

/**
 * Computes a deterministic SHA-256 fingerprint of the Electron desktop host bundles (`main.cjs` + `preload.cjs`).
 * Unlike `app.asar` (whose hash changes on every version bump solely due to `package.json`), this hash stays
 * stable whenever only renderer / core-service changed — enabling true cross-version incremental delta patches
 * while still forcing a full package upgrade whenever main/preload IPC or native host code changed!
 */
export function computeDesktopCodeSha256(mainCjsPath, preloadCjsPath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(mainCjsPath));
  hash.update('\n--AURUNE-PRELOAD-BOUNDARY--\n');
  hash.update(fs.readFileSync(preloadCjsPath));
  return hash.digest('hex').toUpperCase();
}

/**
 * Writes `resources/renderer/app-patch-version.json` (or `Contents/Resources/renderer/app-patch-version.json` on macOS)
 * into an unpacked build so incremental `app_patch` updates seamlessly advance the runtime version
 * without ever modifying integrity-pinned `app.asar` — AND stays inside `resources/renderer/` so ALL legacy
 * v2.2.0~v2.6.0 clients pass `isSafePatchRelativePath` with 100% forward compatibility!
 */
export function writeAppPatchVersionFile(unpackedDir, meta) {
  const isMac = meta.platform === 'darwin' || unpackedDir.endsWith('.app');
  const outPath = isMac
    ? path.join(unpackedDir, 'Contents', 'Resources', 'renderer', 'app-patch-version.json')
    : path.join(unpackedDir, 'resources', 'renderer', 'app-patch-version.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const payload = {
    schemaVersion: 1,
    version: String(meta.version || '').trim(),
    displayVersion: String(meta.displayVersion || meta.version || '').trim(),
    electronVersion: String(meta.electronVersion || '').trim(),
    ...(meta.desktopCodeSha256 ? { desktopCodeSha256: String(meta.desktopCodeSha256).trim().toUpperCase() } : {}),
  };
  fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return outPath;
}

/**
 * Collects all whitelisted app-layer files under `unpackedDir` (or `Aurune.app` when `platform === 'darwin'`)
 * along with exact byte sizes, SHA-256 digests, `asarSha256`, and (Windows-only) `koffiSha256`.
 * Strictly excludes `*.map` debug files and never hot-swaps `app.asar`.
 */
export function collectAppPatchEntries(unpackedDir, options = {}) {
  const platform = options.platform || (unpackedDir.endsWith('.app') ? 'darwin' : 'win32');
  const isMac = platform === 'darwin';
  const exactList = isMac ? MAC_APP_PATCH_EXACT_FILES : APP_PATCH_EXACT_FILES;
  const managedList = isMac ? MAC_APP_PATCH_MANAGED_DIRS : APP_PATCH_MANAGED_DIRS;

  const entries = [];
  const seen = new Set();

  const addFile = (relPosix) => {
    if (seen.has(relPosix)) return;
    const full = path.join(unpackedDir, ...relPosix.split('/'));
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return;
    seen.add(relPosix);
    entries.push({
      path: relPosix,
      size: fs.statSync(full).size,
      sha256: sha256FileSync(full),
    });
  };

  for (const rel of exactList) {
    addFile(rel);
  }

  const walkDir = (dirRel) => {
    const fullDir = path.join(unpackedDir, ...dirRel.split('/'));
    if (!fs.existsSync(fullDir)) return;
    const walk = (curDir, curRel) => {
      const items = fs.readdirSync(curDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const item of items) {
        const nextRel = `${curRel}/${item.name}`;
        const full = path.join(curDir, item.name);
        if (item.isDirectory()) {
          walk(full, nextRel);
        } else if (item.isFile() && !item.name.endsWith('.map')) {
          addFile(nextRel);
        }
      }
    };
    walk(fullDir, dirRel);
  };

  for (const dirRel of managedList) {
    walkDir(dirRel);
  }

  entries.sort((a, b) => a.path.localeCompare(b.path));

  const koffiPath = isMac ? null : path.join(unpackedDir, 'resources', 'koffi', 'win32_x64', 'koffi.node');
  const koffiSha256 = koffiPath && fs.existsSync(koffiPath) ? sha256FileSync(koffiPath) : undefined;
  const asarPath = isMac
    ? path.join(unpackedDir, 'Contents', 'Resources', 'app.asar')
    : path.join(unpackedDir, 'resources', 'app.asar');
  const asarSha256 = fs.existsSync(asarPath) ? sha256FileSync(asarPath) : undefined;

  let desktopCodeSha256;
  const patchVerPath = isMac
    ? path.join(unpackedDir, 'Contents', 'Resources', 'renderer', 'app-patch-version.json')
    : path.join(unpackedDir, 'resources', 'renderer', 'app-patch-version.json');
  if (fs.existsSync(patchVerPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(patchVerPath, 'utf8'));
      const candidate = String(parsed?.desktopCodeSha256 || '').trim().toUpperCase();
      if (/^[A-F0-9]{64}$/.test(candidate)) {
        desktopCodeSha256 = candidate;
      }
    } catch {
      // Ignore malformed optional metadata
    }
  }

  return {
    platform,
    files: entries,
    koffiSha256,
    asarSha256,
    ...(desktopCodeSha256 ? { desktopCodeSha256 } : {}),
    managedDirs: [...managedList],
  };
}

/**
 * Packages ONLY the whitelisted app-layer files into a compact ZIP archive (`Aurune-AppPatch-*.zip`)
 * with POSIX forward-slash paths.
 * - On macOS / Linux: uses native POSIX `zip -q -9 -@` (zero PowerShell dependency!)
 * - On Windows: uses built-in .NET `System.IO.Compression.ZipFile`
 */
export function buildAppPatchZip(unpackedDir, outZipPath, options = {}) {
  const meta = collectAppPatchEntries(unpackedDir, options);
  if (meta.files.length === 0) {
    throw new Error(`No app-layer files found under ${unpackedDir} to build AppPatch ZIP`);
  }

  const absOutZip = path.resolve(outZipPath);
  fs.mkdirSync(path.dirname(absOutZip), { recursive: true });
  fs.rmSync(absOutZip, { force: true });

  if (process.platform !== 'win32') {
    const fileListInput = `${meta.files.map((f) => f.path).join('\n')}\n`;
    const res = spawnSync('zip', ['-q', '-9', '-@', absOutZip], {
      cwd: unpackedDir,
      input: fileListInput,
      encoding: 'utf8',
    });
    if (res.status !== 0) {
      throw new Error(`POSIX zip creation failed: ${res.stderr || res.stdout || `exit ${res.status}`}`);
    }
  } else {
    const fileListPath = path.join(os.tmpdir(), `meloharbor-patch-list-${process.pid}-${Date.now()}.json`);
    const scriptPath = path.join(os.tmpdir(), `meloharbor-patch-zip-${process.pid}-${Date.now()}.ps1`);
    fs.writeFileSync(
      fileListPath,
      JSON.stringify(
        meta.files.map((f) => ({
          rel: f.path,
          src: path.join(unpackedDir, ...f.path.split('/')),
        }))
      ),
      'utf8'
    );

    const esc = (s) => `'${String(s).replace(/'/g, "''")}'`;
    const psScript = [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -AssemblyName System.IO.Compression',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      `$list = Get-Content -LiteralPath ${esc(fileListPath)} -Raw -Encoding UTF8 | ConvertFrom-Json`,
      `$zipPath = ${esc(absOutZip)}`,
      'if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }',
      '$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)',
      'try {',
      '  foreach ($item in $list) {',
      '    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $item.src, $item.rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null',
      '  }',
      '} finally {',
      '  $zip.Dispose()',
      '}',
    ].join('\r\n');

    fs.writeFileSync(scriptPath, `\uFEFF${psScript}`, 'utf8');
    try {
      const res = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        { encoding: 'utf8', windowsHide: true }
      );
      if (res.status !== 0) {
        throw new Error(`AppPatch ZIP creation failed: ${res.stderr || res.stdout || `exit ${res.status}`}`);
      }
    } finally {
      fs.rmSync(fileListPath, { force: true });
      fs.rmSync(scriptPath, { force: true });
    }
  }

  const stat = fs.statSync(absOutZip);
  const zipSha256 = sha256FileSync(absOutZip);
  return {
    ...meta,
    zipPath: absOutZip,
    size: stat.size,
    sha256: zipSha256,
  };
}
