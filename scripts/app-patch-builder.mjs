// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan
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

function sha256FileSync(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toUpperCase();
}

/**
 * Collects all whitelisted app-layer files under `unpackedDir` (excluding ~295 MB Electron/Chromium binaries)
 * along with exact byte sizes, SHA-256 digests, and `koffi.node` SHA-256 for runtime compatibility checks.
 */
export function collectAppPatchEntries(unpackedDir) {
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

  for (const rel of APP_PATCH_EXACT_FILES) {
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

  for (const dirRel of APP_PATCH_MANAGED_DIRS) {
    walkDir(dirRel);
  }

  entries.sort((a, b) => a.path.localeCompare(b.path));

  const koffiPath = path.join(unpackedDir, 'resources', 'koffi', 'win32_x64', 'koffi.node');
  const koffiSha256 = fs.existsSync(koffiPath) ? sha256FileSync(koffiPath) : undefined;
  const asarPath = path.join(unpackedDir, 'resources', 'app.asar');
  const asarSha256 = fs.existsSync(asarPath) ? sha256FileSync(asarPath) : undefined;

  return {
    files: entries,
    koffiSha256,
    asarSha256,
    managedDirs: [...APP_PATCH_MANAGED_DIRS],
  };
}

/**
 * Packages ONLY the whitelisted app-layer files into a compact ZIP archive (`MeloHarbor-AppPatch-*.zip`)
 * with POSIX forward-slash paths using Windows built-in .NET System.IO.Compression.ZipFile.
 */
export function buildAppPatchZip(unpackedDir, outZipPath) {
  const meta = collectAppPatchEntries(unpackedDir);
  if (meta.files.length === 0) {
    throw new Error(`No app-layer files found under ${unpackedDir} to build AppPatch ZIP`);
  }

  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  fs.rmSync(outZipPath, { force: true });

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
    `$zipPath = ${esc(outZipPath)}`,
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

  const stat = fs.statSync(outZipPath);
  const zipSha256 = sha256FileSync(outZipPath);
  return {
    ...meta,
    zipPath: outZipPath,
    size: stat.size,
    sha256: zipSha256,
  };
}
