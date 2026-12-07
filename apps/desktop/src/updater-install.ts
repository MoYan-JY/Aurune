// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { InstallFlavor, UpdateAppPatchArtifact } from '@meloharbor/shared';
import {
  computeFileSha256,
  getRawFs,
  isSafeManagedPatchDir,
  isSafePatchRelativePath,
  parseCodesignInfo,
  validateZipEntryNames,
  verifyFileSha256,
  verifyMacSignatureContinuity,
} from './updater-verify.js';

export const AURUNE_MAC_BUNDLE_ID = 'com.aurune.player';

export interface DetectFlavorEnv {
  isPackaged: boolean;
  execPath: string;
  portableExecutableFile?: string;
  platform?: NodeJS.Platform;
  existsSync?: (p: string) => boolean;
  isDirWritable?: (p: string) => boolean;
}

/**
 * Resolves the enclosing `*.app` bundle path from a macOS executable path
 * (e.g. `/Applications/Aurune.app/Contents/MacOS/Aurune` -> `/Applications/Aurune.app`).
 */
export function resolveMacAppBundlePath(execPath: string): string | null {
  const normalized = String(execPath || '').replace(/\\/g, '/');
  const idx = normalized.indexOf('.app/');
  if (idx > 0) {
    return normalized.slice(0, idx + 4);
  }
  if (normalized.endsWith('.app')) {
    return normalized;
  }
  return null;
}

function defaultDirWritableCheck(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath)) return false;
    fs.accessSync(dirPath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Automatically detects the exact distribution flavor currently running:
 * - `dev`: unpackaged Electron dev / Playwright harness
 * - `mac_readonly`: macOS running from `/Volumes/` (DMG), `/AppTranslocation/`, or non-writable `/Applications`
 * - `mac_app`: macOS installed `.app` bundle with write permission
 * - `portable_exe`: electron-builder single-file Portable EXE (sets PORTABLE_EXECUTABLE_FILE)
 * - `nsis`: installed via NSIS Setup (sibling Uninstall executable present)
 * - `portable_zip`: extracted green portable ZIP folder
 */
export function detectInstallFlavor(env: DetectFlavorEnv): InstallFlavor {
  if (!env.isPackaged) return 'dev';
  const plat = env.platform ?? process.platform;
  if (plat === 'darwin') {
    const norm = String(env.execPath || '').replace(/\\/g, '/');
    if (/^\/Volumes\/[^/]+\//i.test(norm) || norm.includes('/AppTranslocation/')) {
      return 'mac_readonly';
    }
    const appBundle = resolveMacAppBundlePath(norm);
    if (!appBundle) return 'mac_readonly';
    const checkWritable = env.isDirWritable ?? defaultDirWritableCheck;
    const parentDir = path.posix.dirname(appBundle);
    if (!checkWritable(parentDir) || !checkWritable(appBundle)) {
      return 'mac_readonly';
    }
    return 'mac_app';
  }
  if (env.portableExecutableFile && env.portableExecutableFile.trim().length > 0) {
    return 'portable_exe';
  }
  const exists = env.existsSync ?? fs.existsSync;
  const execDir = path.dirname(env.execPath);
  const uninstallCandidates = [
    path.join(execDir, 'Uninstall Aurune.exe'),
    path.join(execDir, 'Uninstall MeloHarbor.exe'),
    path.join(execDir, 'Uninstall 音栈 MeloHarbor.exe'),
    path.join(execDir, 'uninst.exe'),
  ];
  for (const cand of uninstallCandidates) {
    if (exists(cand)) return 'nsis';
  }
  return 'portable_zip';
}

export function assertSafeScriptValue(value: string, label: string): string {
  const s = String(value ?? '');
  if (!s || /[\r\n\0]/.test(s)) {
    throw new Error(`Unsafe control characters in ${label}`);
  }
  return s;
}

/**
 * Escapes a string for strict PowerShell single-quoted literals ('...'), preventing ALL variable/command expansion.
 */
export function escapePsSingleQuoted(value: string): string {
  const clean = assertSafeScriptValue(value, 'PowerShell literal');
  return `'${clean.replace(/'/g, "''")}'`;
}

/**
 * Escapes a string for strict POSIX `/bin/sh` single-quoted literals ('...'),
 * preventing ALL `$()`, backtick, glob, space, Chinese, or quote injection.
 */
export function escapePosixSingleQuoted(value: string): string {
  const clean = assertSafeScriptValue(value, 'POSIX shell literal');
  return `'${clean.replace(/'/g, "'\\''")}'`;
}

export interface PortableExeSwapOptions {
  oldPid: number;
  targetExePath: string;
  stagedNewExePath: string;
  bakPath: string;
  oldVersion: string;
}

/**
 * Builds a hidden-window PowerShell atomic swap script for single-file Portable EXE:
 * 1. Waits up to 15s for oldPid to exit cleanly.
 * 2. Atomically renames targetExe -> .bak, then stagedNewExe -> targetExe (desktop shortcuts stay valid!).
 * 3. On ANY failure, immediately rolls back .bak -> targetExe so the app can NEVER be bricked.
 * 4. Relaunches targetExe with --updated-from=<oldVersion> --cleanup-bak=<bakPath> and removes itself.
 */
export function buildPortableExeSwapScript(opts: PortableExeSwapOptions): string {
  if (!Number.isInteger(opts.oldPid) || opts.oldPid <= 0) {
    throw new Error('Invalid oldPid');
  }
  const targetLit = escapePsSingleQuoted(opts.targetExePath);
  const stagedLit = escapePsSingleQuoted(opts.stagedNewExePath);
  const bakLit = escapePsSingleQuoted(opts.bakPath);
  const oldVerLit = escapePsSingleQuoted(opts.oldVersion);

  return [
    "$ErrorActionPreference = 'Stop'",
    `$oldPid = ${opts.oldPid}`,
    `$targetExe = ${targetLit}`,
    `$stagedExe = ${stagedLit}`,
    `$bakExe = ${bakLit}`,
    `$oldVer = ${oldVerLit}`,
    '',
    'for ($i = 0; $i -lt 75; $i++) {',
    '  if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    '',
    'Start-Sleep -Milliseconds 350',
    '',
    'try {',
    '  if (Test-Path -LiteralPath $bakExe) { Remove-Item -LiteralPath $bakExe -Force -ErrorAction SilentlyContinue }',
    '  Move-Item -LiteralPath $targetExe -Destination $bakExe -Force',
    '  Move-Item -LiteralPath $stagedExe -Destination $targetExe -Force',
    '} catch {',
    '  if ((Test-Path -LiteralPath $bakExe) -and -not (Test-Path -LiteralPath $targetExe)) {',
    '    Move-Item -LiteralPath $bakExe -Destination $targetExe -Force -ErrorAction SilentlyContinue',
    '  }',
    '  exit 1',
    '}',
    '',
    '$argList = @("--updated-from=$oldVer", "`"--cleanup-bak=$bakExe`"")',
    'Start-Process -FilePath $targetExe -ArgumentList $argList',
    'Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue',
    '',
  ].join('\r\n');
}

export interface PortableZipSwapOptions {
  oldPid: number;
  targetDir: string;
  extractedRootDir: string;
  exeName: string;
  bakExePath: string;
  oldVersion: string;
  cleanupTempDir: string;
}

/**
 * Builds a hidden-window PowerShell swap script for green Portable ZIP installations:
 * - Strictly copies ONLY files from verified extractedRootDir into targetDir (NEVER deletes user's sibling files or Media/ folder!).
 * - Backs up MeloHarbor.exe to .bak and automatically restores on failure.
 */
export function buildPortableZipSwapScript(opts: PortableZipSwapOptions): string {
  if (!Number.isInteger(opts.oldPid) || opts.oldPid <= 0) {
    throw new Error('Invalid oldPid');
  }
  const targetDirLit = escapePsSingleQuoted(opts.targetDir);
  const extractedLit = escapePsSingleQuoted(opts.extractedRootDir);
  const exeNameLit = escapePsSingleQuoted(opts.exeName);
  const bakLit = escapePsSingleQuoted(opts.bakExePath);
  const oldVerLit = escapePsSingleQuoted(opts.oldVersion);
  const tempLit = escapePsSingleQuoted(opts.cleanupTempDir);

  return [
    "$ErrorActionPreference = 'Stop'",
    `$oldPid = ${opts.oldPid}`,
    `$targetDir = ${targetDirLit}`,
    `$srcDir = ${extractedLit}`,
    `$exePath = Join-Path $targetDir ${exeNameLit}`,
    `$bakExe = ${bakLit}`,
    `$oldVer = ${oldVerLit}`,
    `$tempDir = ${tempLit}`,
    '',
    'for ($i = 0; $i -lt 75; $i++) {',
    '  if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    '',
    'Start-Sleep -Milliseconds 350',
    '',
    'function Copy-WithRetry([string]$from, [string]$to) {',
    '  for ($r = 0; $r -lt 15; $r++) {',
    '    try { Copy-Item -LiteralPath $from -Destination $to -Force; return } catch {',
    '      if ($r -eq 14) { throw }',
    '      Start-Sleep -Milliseconds 200',
    '    }',
    '  }',
    '}',
    '',
    'try {',
    '  if (Test-Path -LiteralPath $bakExe) { Remove-Item -LiteralPath $bakExe -Force -ErrorAction SilentlyContinue }',
    '  if (Test-Path -LiteralPath $exePath) { Copy-WithRetry $exePath $bakExe }',
    '  Get-ChildItem -LiteralPath $srcDir -Recurse -File | ForEach-Object {',
    '    $rel = $_.FullName.Substring($srcDir.Length).TrimStart("\\", "/")',
    '    $dest = Join-Path $targetDir $rel',
    '    $destParent = Split-Path -Path $dest -Parent',
    '    if (-not (Test-Path -LiteralPath $destParent)) { New-Item -ItemType Directory -Path $destParent -Force | Out-Null }',
    '    Copy-WithRetry $_.FullName $dest',
    '  }',
    '} catch {',
    '  if (Test-Path -LiteralPath $bakExe) {',
    '    Copy-Item -LiteralPath $bakExe -Destination $exePath -Force -ErrorAction SilentlyContinue',
    '  }',
    '  exit 1',
    '}',
    '',
    '$argList = @("--updated-from=$oldVer", "`"--cleanup-bak=$bakExe`"", "`"--cleanup-temp=$tempDir`"")',
    'Start-Process -FilePath $exePath -ArgumentList $argList',
    'Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue',
    '',
  ].join('\r\n');
}

export interface NsisWatchdogOptions {
  oldPid: number;
  setupExePath: string;
  installDir: string;
  launchExePath: string;
  oldVersion: string;
  silent: boolean;
}

/**
 * Builds a PowerShell watchdog for NSIS Setup upgrade:
 * Waits for oldPid exit -> runs MeloHarbor-Setup-*.exe (/S /D=<installDir> when silent) -> waits for installer -> relaunches app with --updated-from!
 */
export function buildNsisUpgradeWatchdogScript(opts: NsisWatchdogOptions): string {
  if (!Number.isInteger(opts.oldPid) || opts.oldPid <= 0) {
    throw new Error('Invalid oldPid');
  }
  const setupLit = escapePsSingleQuoted(opts.setupExePath);
  const installDirLit = escapePsSingleQuoted(opts.installDir);
  const launchLit = escapePsSingleQuoted(opts.launchExePath);
  const oldVerLit = escapePsSingleQuoted(opts.oldVersion);

  // NSIS requires `/D=<path>` to be the LAST argument and UNQUOTED (even if path contains spaces).
  // Passing a single raw argument string to Start-Process prevents PowerShell from quoting `/D=...`.
  const argExpr = opts.silent
    ? `"/S /D=$installDir"`
    : `"/D=$installDir"`;

  return [
    "$ErrorActionPreference = 'Stop'",
    `$oldPid = ${opts.oldPid}`,
    `$setupExe = ${setupLit}`,
    `$installDir = ${installDirLit}`,
    `$launchExe = ${launchLit}`,
    `$oldVer = ${oldVerLit}`,
    '',
    'for ($i = 0; $i -lt 75; $i++) {',
    '  if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    '',
    'Start-Sleep -Milliseconds 400',
    '',
    `$setupArgs = ${argExpr}`,
    '$proc = Start-Process -FilePath $setupExe -ArgumentList $setupArgs -PassThru',
    '$proc.WaitForExit()',
    'if (Test-Path -LiteralPath $launchExe) {',
    '  Start-Process -FilePath $launchExe -ArgumentList @("--updated-from=$oldVer")',
    '}',
    'Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).vbs" -Force -ErrorAction SilentlyContinue',
    'Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue',
    '',
  ].join('\r\n');
}

function execFileAsync(cmd: string, args: string[], timeoutMs = 60_000): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: timeoutMs }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function findExtractedAppRoot(extractDir: string): { rootDir: string; exeName: string } | null {
  const exeNames = ['Aurune.exe', 'MeloHarbor.exe'];
  for (const exe of exeNames) {
    if (fs.existsSync(path.join(extractDir, exe))) return { rootDir: extractDir, exeName: exe };
  }
  const entries = fs.readdirSync(extractDir, { withFileTypes: true });
  for (const e of entries) {
    if (e.isDirectory()) {
      const candidate = path.join(extractDir, e.name);
      for (const exe of exeNames) {
        if (fs.existsSync(path.join(candidate, exe))) {
          return { rootDir: candidate, exeName: exe };
        }
      }
    }
  }
  return null;
}

/**
 * Pre-extracts a verified Portable ZIP into a temporary staging directory and asserts
 * Aurune.exe, resources/app.asar, and resources/koffi/win32_x64/koffi.node ALL exist
 * BEFORE touching the live application directory.
 */
export async function extractAndVerifyPortableZip(
  zipPath: string,
  extractDir: string
): Promise<{ ok: boolean; rootDir?: string; exeName?: string; error?: string }> {
  const rawFs = getRawFs();
  rawFs.rmSync(extractDir, { recursive: true, force: true });
  rawFs.mkdirSync(extractDir, { recursive: true });

  try {
    await execFileAsync('tar.exe', ['-xf', zipPath, '-C', extractDir], 90_000);
  } catch {
    // Fallback to PowerShell Expand-Archive
    try {
      const psCmd = `Expand-Archive -LiteralPath ${escapePsSingleQuoted(zipPath)} -DestinationPath ${escapePsSingleQuoted(extractDir)} -Force`;
      await execFileAsync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psCmd], 120_000);
    } catch (err) {
      return { ok: false, error: `预解压绿色版压缩包失败：${err instanceof Error ? err.message : String(err)}` };
    }
  }

  const found = findExtractedAppRoot(extractDir);
  if (!found) {
    return { ok: false, error: '压缩包结构校验失败：未找到 Aurune.exe' };
  }
  const { rootDir, exeName } = found;
  const requiredRelPaths = [
    exeName,
    path.join('resources', 'app.asar'),
    path.join('resources', 'koffi', 'win32_x64', 'koffi.node'),
  ];
  for (const rel of requiredRelPaths) {
    if (!rawFs.existsSync(path.join(rootDir, rel))) {
      return { ok: false, error: `压缩包完整性校验失败：缺少关键文件 ${rel}` };
    }
  }
  return { ok: true, rootDir, exeName };
}

export interface AppPatchPlan {
  totalFiles: number;
  changedFiles: string[];
  unchangedFiles: string[];
  obsoleteFiles: string[];
}

function collectRelativeFilesInDir(baseDir: string, dirRel: string, out: string[]): void {
  const rawFs = getRawFs();
  const fullDir = path.join(baseDir, ...dirRel.split('/'));
  if (!rawFs.existsSync(fullDir)) return;
  const walk = (curDir: string, curRel: string) => {
    for (const entry of rawFs.readdirSync(curDir, { withFileTypes: true })) {
      const nextRel = `${curRel}/${entry.name}`;
      const full = path.join(curDir, entry.name);
      if (entry.isDirectory()) {
        walk(full, nextRel);
      } else if (entry.isFile()) {
        out.push(nextRel);
      }
    }
  };
  walk(fullDir, dirRel);
}

/**
 * Computes the exact file-level delta between the installed directory and a signed `app_patch` manifest:
 * - Unchanged files (identical SHA-256) are NEVER overwritten or touched!
 * - Changed / new files are scheduled for atomic replacement.
 * - Obsolete hashed assets (e.g. old Vite index-*.js chunks) inside `managedDirs` are scheduled for safe pruning.
 */
export async function computeAppPatchPlan(
  installDir: string,
  patch: UpdateAppPatchArtifact
): Promise<AppPatchPlan> {
  const rawFs = getRawFs();
  const changedFiles: string[] = [];
  const unchangedFiles: string[] = [];
  const manifestPathSet = new Set<string>();

  for (const entry of patch.files) {
    if (!isSafePatchRelativePath(entry.path)) {
      throw new Error(`Unsafe patch relative path: ${entry.path}`);
    }
    manifestPathSet.add(entry.path);
    const diskPath = path.join(installDir, ...entry.path.split('/'));
    if (rawFs.existsSync(diskPath)) {
      try {
        const diskHash = await computeFileSha256(diskPath);
        if (diskHash === entry.sha256.toUpperCase()) {
          unchangedFiles.push(entry.path);
          continue;
        }
      } catch {
        // Treat unreadable file as needing replacement
      }
    }
    changedFiles.push(entry.path);
  }

  const obsoleteFiles: string[] = [];
  for (const dirRel of patch.managedDirs ?? []) {
    if (!isSafeManagedPatchDir(dirRel)) continue;
    const existing: string[] = [];
    collectRelativeFilesInDir(installDir, dirRel, existing);
    for (const rel of existing) {
      if (!manifestPathSet.has(rel) && isSafePatchRelativePath(rel)) {
        obsoleteFiles.push(rel);
      }
    }
  }

  return {
    totalFiles: patch.files.length,
    changedFiles,
    unchangedFiles,
    obsoleteFiles,
  };
}

/**
 * Pre-extracts a verified AppPatch ZIP into a staging directory and verifies EVERY single declared file's
 * SHA-256 against the Ed25519-signed manifest BEFORE touching the live installation directory.
 */
export async function extractAndVerifyAppPatchZip(
  zipPath: string,
  extractDir: string,
  patch: UpdateAppPatchArtifact
): Promise<{ ok: boolean; rootDir?: string; error?: string }> {
  const rawFs = getRawFs();
  rawFs.rmSync(extractDir, { recursive: true, force: true });
  rawFs.mkdirSync(extractDir, { recursive: true });

  try {
    await execFileAsync('tar.exe', ['-xf', zipPath, '-C', extractDir], 60_000);
  } catch {
    try {
      const psCmd = `Expand-Archive -LiteralPath ${escapePsSingleQuoted(zipPath)} -DestinationPath ${escapePsSingleQuoted(extractDir)} -Force`;
      await execFileAsync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psCmd], 90_000);
    } catch (err) {
      return { ok: false, error: `预解压差异补丁包失败：${err instanceof Error ? err.message : String(err)}` };
    }
  }

  for (const entry of patch.files) {
    if (!isSafePatchRelativePath(entry.path)) {
      return { ok: false, error: `差异补丁包含非法路径：${entry.path}` };
    }
    const stagedFile = path.join(extractDir, ...entry.path.split('/'));
    if (!rawFs.existsSync(stagedFile)) {
      return { ok: false, error: `差异补丁缺少声明文件：${entry.path}` };
    }
    const check = await verifyFileSha256(stagedFile, entry.sha256);
    if (!check.ok) {
      return { ok: false, error: `差异补丁文件校验失败：${entry.path}` };
    }
  }

  return { ok: true, rootDir: extractDir };
}

export interface AppPatchSwapOptions {
  oldPid: number;
  targetDir: string;
  stagedRootDir: string;
  backupDir: string;
  exePath: string;
  changedFiles: string[];
  obsoleteFiles: string[];
  oldVersion: string;
  cleanupTempDir: string;
}

/**
 * Builds a hidden-window PowerShell file-level delta swap script:
 * - Waits up to 15s for oldPid to exit cleanly.
 * - ONLY replaces `changedFiles` and prunes `obsoleteFiles` (all untouched Electron/user files remain completely untouched!).
 * - Backs up every overwritten or pruned file into `backupDir`; if ANY copy/delete fails, atomically rolls back ALL changes.
 * - Relaunches MeloHarbor.exe with --updated-from=<oldVersion> --cleanup-temp=<cleanupTempDir>.
 */
export function buildAppPatchSwapScript(opts: AppPatchSwapOptions): string {
  if (!Number.isInteger(opts.oldPid) || opts.oldPid <= 0) {
    throw new Error('Invalid oldPid');
  }
  const toWinRel = (rel: string) => {
    if (!isSafePatchRelativePath(rel)) throw new Error(`Unsafe patch path in swap script: ${rel}`);
    return escapePsSingleQuoted(rel.replace(/\//g, '\\'));
  };

  const changedLiteral = opts.changedFiles.length > 0 ? `@(${opts.changedFiles.map(toWinRel).join(', ')})` : '@()';
  const obsoleteLiteral = opts.obsoleteFiles.length > 0 ? `@(${opts.obsoleteFiles.map(toWinRel).join(', ')})` : '@()';

  return [
    "$ErrorActionPreference = 'Stop'",
    `$oldPid = ${opts.oldPid}`,
    `$targetDir = ${escapePsSingleQuoted(opts.targetDir)}`,
    `$srcDir = ${escapePsSingleQuoted(opts.stagedRootDir)}`,
    `$backupDir = ${escapePsSingleQuoted(opts.backupDir)}`,
    `$exePath = ${escapePsSingleQuoted(opts.exePath)}`,
    `$oldVer = ${escapePsSingleQuoted(opts.oldVersion)}`,
    `$tempDir = ${escapePsSingleQuoted(opts.cleanupTempDir)}`,
    `$changedFiles = ${changedLiteral}`,
    `$obsoleteFiles = ${obsoleteLiteral}`,
    '',
    'for ($i = 0; $i -lt 75; $i++) {',
    '  if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    '',
    'Start-Sleep -Milliseconds 350',
    '',
    'function Copy-WithRetry([string]$from, [string]$to) {',
    '  for ($r = 0; $r -lt 15; $r++) {',
    '    try { Copy-Item -LiteralPath $from -Destination $to -Force; return } catch {',
    '      if ($r -eq 14) { throw }',
    '      Start-Sleep -Milliseconds 200',
    '    }',
    '  }',
    '}',
    'function Remove-WithRetry([string]$p) {',
    '  for ($r = 0; $r -lt 15; $r++) {',
    '    try { Remove-Item -LiteralPath $p -Force; return } catch {',
    '      if ($r -eq 14) { throw }',
    '      Start-Sleep -Milliseconds 200',
    '    }',
    '  }',
    '}',
    '',
    '$backedUp = New-Object System.Collections.Generic.List[string]',
    '$createdNew = New-Object System.Collections.Generic.List[string]',
    '',
    'try {',
    '  if (-not (Test-Path -LiteralPath $backupDir)) { New-Item -ItemType Directory -Path $backupDir -Force | Out-Null }',
    '  foreach ($rel in $changedFiles) {',
    '    $src = Join-Path $srcDir $rel',
    '    $dest = Join-Path $targetDir $rel',
    '    $bak = Join-Path $backupDir $rel',
    '    $destParent = Split-Path -Path $dest -Parent',
    '    if (-not (Test-Path -LiteralPath $destParent)) { New-Item -ItemType Directory -Path $destParent -Force | Out-Null }',
    '    if (Test-Path -LiteralPath $dest) {',
    '      $bakParent = Split-Path -Path $bak -Parent',
    '      if (-not (Test-Path -LiteralPath $bakParent)) { New-Item -ItemType Directory -Path $bakParent -Force | Out-Null }',
    '      Copy-WithRetry $dest $bak',
    '      $backedUp.Add($rel)',
    '    } else {',
    '      $createdNew.Add($rel)',
    '    }',
    '    Copy-WithRetry $src $dest',
    '  }',
    '  foreach ($rel in $obsoleteFiles) {',
    '    $dest = Join-Path $targetDir $rel',
    '    $bak = Join-Path $backupDir $rel',
    '    if (Test-Path -LiteralPath $dest) {',
    '      $bakParent = Split-Path -Path $bak -Parent',
    '      if (-not (Test-Path -LiteralPath $bakParent)) { New-Item -ItemType Directory -Path $bakParent -Force | Out-Null }',
    '      Copy-WithRetry $dest $bak',
    '      $backedUp.Add($rel)',
    '      Remove-WithRetry $dest',
    '    }',
    '  }',
    '} catch {',
    '  foreach ($rel in $createdNew) {',
    '    $dest = Join-Path $targetDir $rel',
    '    if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue }',
    '  }',
    '  foreach ($rel in $backedUp) {',
    '    $dest = Join-Path $targetDir $rel',
    '    $bak = Join-Path $backupDir $rel',
    '    if (Test-Path -LiteralPath $bak) { Copy-Item -LiteralPath $bak -Destination $dest -Force -ErrorAction SilentlyContinue }',
    '  }',
    '  if (Test-Path -LiteralPath $tempDir) { Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue }',
    '  if (Test-Path -LiteralPath $exePath) { Start-Process -FilePath $exePath }',
    '  Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).vbs" -Force -ErrorAction SilentlyContinue',
    '  Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue',
    '  exit 1',
    '}',
    '',
    '$argList = @("--updated-from=$oldVer", "`"--cleanup-temp=$tempDir`"")',
    'Start-Process -FilePath $exePath -ArgumentList $argList',
    'Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue',
    '',
  ].join('\r\n');
}

export interface MacAppPatchSwapOptions {
  oldPid: number;
  targetAppPath: string;
  stagedRootDir: string;
  backupDir: string;
  changedFiles: string[];
  obsoleteFiles: string[];
  oldVersion: string;
  cleanupTempDir: string;
}

/**
 * Pure POSIX `/bin/sh` file-level delta swap script for Ad-hoc macOS community `.app` bundles:
 * - ZERO `sudo`, ZERO `osascript`, ZERO `/tmp` temp paths (all staging under 0o700 `userData/updates/`)
 * - Asserts `$TARGET_APP` ends with `.app` and `CFBundleIdentifier === com.aurune.player`
 * - Rejects ANY symlink in destination paths or parent directories before writing (SEC-MAC-7)
 * - NEVER touches `Contents/Resources/app.asar`
 * - Backs up every modified/pruned file and atomically rolls back on ANY failure
 * - Refreshes ad-hoc signature (`codesign --force --deep --sign -`) and relaunches with `open -n`
 */
export function buildMacAppPatchSwapScript(opts: MacAppPatchSwapOptions): string {
  if (!Number.isInteger(opts.oldPid) || opts.oldPid <= 0) {
    throw new Error('Invalid oldPid');
  }
  if (!opts.targetAppPath.endsWith('.app')) {
    throw new Error('Invalid macOS targetAppPath (must end with .app)');
  }
  for (const rel of [...opts.changedFiles, ...opts.obsoleteFiles]) {
    if (!isSafePatchRelativePath(rel) || rel.endsWith('app.asar')) {
      throw new Error(`Unsafe or forbidden macOS patch path: ${rel}`);
    }
  }

  const changedLines = opts.changedFiles
    .map((rel) => `apply_file ${escapePosixSingleQuoted(rel)}`)
    .join('\n');
  const obsoleteLines = opts.obsoleteFiles
    .map((rel) => `prune_file ${escapePosixSingleQuoted(rel)}`)
    .join('\n');

  return [
    '#!/bin/sh',
    'set -eu',
    '',
    `OLD_PID=${opts.oldPid}`,
    `TARGET_APP=${escapePosixSingleQuoted(opts.targetAppPath)}`,
    `STAGED_ROOT=${escapePosixSingleQuoted(opts.stagedRootDir)}`,
    `BACKUP_DIR=${escapePosixSingleQuoted(opts.backupDir)}`,
    `OLD_VER=${escapePosixSingleQuoted(opts.oldVersion)}`,
    `CLEANUP_TEMP=${escapePosixSingleQuoted(opts.cleanupTempDir)}`,
    `BUNDLE_ID=${escapePosixSingleQuoted(AURUNE_MAC_BUNDLE_ID)}`,
    'SELF_SCRIPT="$0"',
    '',
    '# Wait up to 15s for old Aurune process to exit cleanly',
    'i=0',
    'while [ "$i" -lt 75 ]; do',
    '  if ! kill -0 "$OLD_PID" 2>/dev/null; then break; fi',
    '  sleep 0.2',
    '  i=$((i + 1))',
    'done',
    'sleep 0.3',
    '',
    '# Hard identity guard: refuse to touch anything except com.aurune.player .app bundle',
    'case "$TARGET_APP" in',
    '  *.app) ;;',
    '  *) exit 2 ;;',
    'esac',
    'PLIST="$TARGET_APP/Contents/Info.plist"',
    'if [ ! -f "$PLIST" ] || [ -L "$TARGET_APP" ] || [ -L "$TARGET_APP/Contents" ] || [ -L "$TARGET_APP/Contents/Resources" ]; then',
    '  exit 2',
    'fi',
    'ACTUAL_ID=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$PLIST" 2>/dev/null || true)',
    'if [ "$ACTUAL_ID" != "$BUNDLE_ID" ]; then',
    '  exit 2',
    'fi',
    '',
    'umask 077',
    'mkdir -p "$BACKUP_DIR"',
    'BACKED_LIST="$BACKUP_DIR/.backed.list"',
    'CREATED_LIST="$BACKUP_DIR/.created.list"',
    ': > "$BACKED_LIST"',
    ': > "$CREATED_LIST"',
    '',
    'rollback() {',
    '  set +e',
    '  if [ -f "$CREATED_LIST" ]; then',
    '    while IFS= read -r rel; do',
    '      [ -n "$rel" ] && rm -f "$TARGET_APP/$rel"',
    '    done < "$CREATED_LIST"',
    '  fi',
    '  if [ -f "$BACKED_LIST" ]; then',
    '    while IFS= read -r rel; do',
    '      if [ -n "$rel" ] && [ -f "$BACKUP_DIR/$rel" ]; then',
    '        mkdir -p "$(dirname "$TARGET_APP/$rel")"',
    '        cp -p "$BACKUP_DIR/$rel" "$TARGET_APP/$rel"',
    '      fi',
    '    done < "$BACKED_LIST"',
    '  fi',
    '  rm -rf "$CLEANUP_TEMP"',
    '  open -n "$TARGET_APP" >/dev/null 2>&1 || true',
    '  rm -f "$SELF_SCRIPT"',
    '  exit 1',
    '}',
    '',
    'assert_no_symlink() {',
    '  rel="$1"',
    '  cur="$TARGET_APP"',
    '  old_ifs="$IFS"',
    '  IFS="/"',
    '  for seg in $rel; do',
    '    cur="$cur/$seg"',
    '    if [ -L "$cur" ]; then',
    '      IFS="$old_ifs"',
    '      rollback',
    '    fi',
    '  done',
    '  IFS="$old_ifs"',
    '}',
    '',
    'apply_file() {',
    '  rel="$1"',
    '  assert_no_symlink "$rel"',
    '  src="$STAGED_ROOT/$rel"',
    '  dest="$TARGET_APP/$rel"',
    '  bak="$BACKUP_DIR/$rel"',
    '  mkdir -p "$(dirname "$dest")" || rollback',
    '  if [ -f "$dest" ]; then',
    '    mkdir -p "$(dirname "$bak")" || rollback',
    '    cp -p "$dest" "$bak" || rollback',
    '    printf "%s\\n" "$rel" >> "$BACKED_LIST"',
    '  else',
    '    printf "%s\\n" "$rel" >> "$CREATED_LIST"',
    '  fi',
    '  cp -p "$src" "$dest" || rollback',
    '}',
    '',
    'prune_file() {',
    '  rel="$1"',
    '  assert_no_symlink "$rel"',
    '  dest="$TARGET_APP/$rel"',
    '  bak="$BACKUP_DIR/$rel"',
    '  if [ -f "$dest" ]; then',
    '    mkdir -p "$(dirname "$bak")" || rollback',
    '    cp -p "$dest" "$bak" || rollback',
    '    printf "%s\\n" "$rel" >> "$BACKED_LIST"',
    '    rm -f "$dest" || rollback',
    '  fi',
    '}',
    '',
    changedLines || ':',
    obsoleteLines || ':',
    '',
    '# Refresh ad-hoc signature so Apple Silicon Gatekeeper/AMFI keeps executing cleanly',
    'if command -v codesign >/dev/null 2>&1; then',
    '  codesign --force --deep --sign - "$TARGET_APP" >/dev/null 2>&1 || true',
    'fi',
    '',
    'open -n "$TARGET_APP" --args "--updated-from=$OLD_VER" "--cleanup-temp=$CLEANUP_TEMP" >/dev/null 2>&1 || open -n "$TARGET_APP" >/dev/null 2>&1 || true',
    'rm -f "$SELF_SCRIPT"',
    '',
  ].join('\n');
}

export interface MacFullZipSwapOptions {
  oldPid: number;
  targetAppPath: string;
  verifiedZipPath: string;
  stagingDir: string;
  bakAppPath: string;
  oldVersion: string;
  cleanupTempDir: string;
}

/**
 * Pure POSIX `/bin/sh` + `ditto -x -k` full `.app` atomic swap script for macOS:
 * - ZERO `sudo`, ZERO `osascript`, ZERO `/tmp` hardcoding (all staging under 0o700 `userData/updates/`)
 * - Validates `$TARGET_APP` ends with `.app` and `CFBundleIdentifier === com.aurune.player`
 * - Stages the verified `.app` onto the SAME volume beside `$TARGET_APP` before swapping (eliminates `EXDEV`)
 * - Atomically moves `$TARGET_APP` -> `$BAK_APP` and `$SAME_VOL_NEW` -> `$TARGET_APP`, rolling back on ANY failure
 * - Relaunches via `open -n "$TARGET_APP" --args --updated-from=... --cleanup-bak=... --cleanup-temp=...`
 */
export function buildMacFullZipSwapScript(opts: MacFullZipSwapOptions): string {
  if (!Number.isInteger(opts.oldPid) || opts.oldPid <= 0) {
    throw new Error('Invalid oldPid');
  }
  if (!opts.targetAppPath.endsWith('.app')) {
    throw new Error('Invalid macOS targetAppPath (must end with .app)');
  }
  const sameVolNewApp = `${opts.targetAppPath}.new-${opts.oldPid}`;

  return [
    '#!/bin/sh',
    'set -eu',
    '',
    `OLD_PID=${opts.oldPid}`,
    `TARGET_APP=${escapePosixSingleQuoted(opts.targetAppPath)}`,
    `ZIP_PATH=${escapePosixSingleQuoted(opts.verifiedZipPath)}`,
    `STAGING_DIR=${escapePosixSingleQuoted(opts.stagingDir)}`,
    `SAME_VOL_NEW=${escapePosixSingleQuoted(sameVolNewApp)}`,
    `BAK_APP=${escapePosixSingleQuoted(opts.bakAppPath)}`,
    `OLD_VER=${escapePosixSingleQuoted(opts.oldVersion)}`,
    `CLEANUP_TEMP=${escapePosixSingleQuoted(opts.cleanupTempDir)}`,
    `BUNDLE_ID=${escapePosixSingleQuoted(AURUNE_MAC_BUNDLE_ID)}`,
    'SELF_SCRIPT="$0"',
    '',
    'i=0',
    'while [ "$i" -lt 75 ]; do',
    '  if ! kill -0 "$OLD_PID" 2>/dev/null; then break; fi',
    '  sleep 0.2',
    '  i=$((i + 1))',
    'done',
    'sleep 0.35',
    '',
    '# Hard identity guard: NEVER touch non-Aurune directories',
    'case "$TARGET_APP" in',
    '  *.app) ;;',
    '  *) exit 2 ;;',
    'esac',
    'if [ -L "$TARGET_APP" ] || [ ! -f "$TARGET_APP/Contents/Info.plist" ]; then',
    '  exit 2',
    'fi',
    'CUR_ID=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$TARGET_APP/Contents/Info.plist" 2>/dev/null || true)',
    'if [ "$CUR_ID" != "$BUNDLE_ID" ]; then',
    '  exit 2',
    'fi',
    '',
    'umask 077',
    'rm -rf "$STAGING_DIR" "$SAME_VOL_NEW"',
    'mkdir -p "$STAGING_DIR"',
    'ditto -x -k "$ZIP_PATH" "$STAGING_DIR"',
    '',
    'NEW_APP="$STAGING_DIR/Aurune.app"',
    'if [ ! -d "$NEW_APP" ]; then',
    '  NEW_APP=$(find "$STAGING_DIR" -maxdepth 2 -name "*.app" -type d | head -n 1 || true)',
    'fi',
    'if [ -z "$NEW_APP" ] || [ ! -f "$NEW_APP/Contents/Info.plist" ] || [ ! -f "$NEW_APP/Contents/MacOS/Aurune" ]; then',
    '  rm -rf "$STAGING_DIR"',
    '  open -n "$TARGET_APP" >/dev/null 2>&1 || true',
    '  rm -f "$SELF_SCRIPT"',
    '  exit 1',
    'fi',
    'NEW_ID=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$NEW_APP/Contents/Info.plist" 2>/dev/null || true)',
    'if [ "$NEW_ID" != "$BUNDLE_ID" ]; then',
    '  rm -rf "$STAGING_DIR"',
    '  open -n "$TARGET_APP" >/dev/null 2>&1 || true',
    '  rm -f "$SELF_SCRIPT"',
    '  exit 1',
    'fi',
    '',
    '# Stage onto the same volume as TARGET_APP first so final swap is atomic (prevents EXDEV cross-volume breaks!)',
    'ditto "$NEW_APP" "$SAME_VOL_NEW"',
    '',
    'rollback() {',
    '  set +e',
    '  rm -rf "$SAME_VOL_NEW"',
    '  if [ -d "$BAK_APP" ] && [ ! -d "$TARGET_APP" ]; then',
    '    mv "$BAK_APP" "$TARGET_APP"',
    '  fi',
    '  rm -rf "$STAGING_DIR"',
    '  open -n "$TARGET_APP" >/dev/null 2>&1 || true',
    '  rm -f "$SELF_SCRIPT"',
    '  exit 1',
    '}',
    '',
    'if [ -d "$BAK_APP" ]; then',
    '  rm -rf "$BAK_APP" || rollback',
    'fi',
    'mv "$TARGET_APP" "$BAK_APP" || rollback',
    'mv "$SAME_VOL_NEW" "$TARGET_APP" || rollback',
    '',
    'open -n "$TARGET_APP" --args "--updated-from=$OLD_VER" "--cleanup-bak=$BAK_APP" "--cleanup-temp=$CLEANUP_TEMP" >/dev/null 2>&1 || open -n "$TARGET_APP" >/dev/null 2>&1 || true',
    'rm -f "$SELF_SCRIPT"',
    '',
  ].join('\n');
}

/**
 * Inspects a macOS `.app` bundle's code signature via `codesign -dvv`.
 */
export function inspectMacAppCodesign(appBundlePath: string): {
  signed: boolean;
  adHoc: boolean;
  teamId: string | null;
} {
  if (process.platform !== 'darwin') {
    return { signed: false, adHoc: true, teamId: null };
  }
  try {
    const res = spawnSync('codesign', ['-dvv', appBundlePath], { encoding: 'utf8', timeout: 8000 });
    return parseCodesignInfo(`${res.stdout || ''}\n${res.stderr || ''}`);
  } catch {
    return { signed: false, adHoc: true, teamId: null };
  }
}

/**
 * Checks whether any path segment under `baseDir` for the provided relative paths is a symlink (SEC-MAC-7).
 */
export function hasSymlinkInTargetPaths(baseDir: string, relPaths: string[]): boolean {
  const rawFs = getRawFs();
  for (const rel of relPaths) {
    const segs = rel.split('/').filter(Boolean);
    let cur = baseDir;
    for (const seg of segs) {
      cur = path.join(cur, seg);
      try {
        if (rawFs.lstatSync(cur).isSymbolicLink()) return true;
      } catch {
        break;
      }
    }
  }
  return false;
}

/**
 * Lists ZIP entries using `unzip -Z1` (POSIX) and validates every entry against Zip-Slip before extraction.
 */
export function scanMacZipForZipSlip(zipPath: string): { ok: boolean; error?: string } {
  try {
    const listRes = spawnSync('unzip', ['-Z1', zipPath], { encoding: 'utf8', timeout: 30_000 });
    if (listRes.status !== 0) {
      return { ok: false, error: '无法读取 ZIP 目录结构进行 Zip-Slip 安全校验' };
    }
    const entries = (listRes.stdout || '').split(/\r?\n/).filter(Boolean);
    const check = validateZipEntryNames(entries);
    if (!check.ok) {
      return { ok: false, error: `安全拦截：更新包存在 Zip-Slip 非法路径 (${check.badEntry})` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `ZIP 目录校验异常：${err instanceof Error ? err.message : String(err)}` };
  }
}

/**
 * Pre-extracts and verifies a macOS full `.zip` bundle inside `0o700` private `extractDir`:
 * 1. Scans ZIP entries for Zip-Slip
 * 2. Extracts with `ditto -x -k` (preserving symlinks & Mach-O execute bits)
 * 3. Verifies `Contents/MacOS/Aurune`, `Contents/Resources/app.asar`, and `CFBundleIdentifier === com.aurune.player`
 * 4. Runs `codesign --verify --deep --strict`
 * 5. Enforces Anti-Signature-Strip guard against `currentAppPath`
 */
export async function extractAndVerifyMacFullZip(
  zipPath: string,
  extractDir: string,
  currentAppPath: string
): Promise<{ ok: boolean; appPath?: string; error?: string }> {
  const zipCheck = scanMacZipForZipSlip(zipPath);
  if (!zipCheck.ok) return { ok: false, error: zipCheck.error };

  const rawFs = getRawFs();
  rawFs.rmSync(extractDir, { recursive: true, force: true });
  rawFs.mkdirSync(extractDir, { recursive: true, mode: 0o700 });

  try {
    await execFileAsync('ditto', ['-x', '-k', zipPath, extractDir], 120_000);
  } catch (err) {
    return { ok: false, error: `解压 macOS 更新包失败：${err instanceof Error ? err.message : String(err)}` };
  }

  let candidateApp = path.join(extractDir, 'Aurune.app');
  if (!rawFs.existsSync(candidateApp)) {
    const found = rawFs
      .readdirSync(extractDir, { withFileTypes: true })
      .find((d) => d.isDirectory() && d.name.endsWith('.app'));
    if (found) candidateApp = path.join(extractDir, found.name);
  }

  const required = [
    path.join(candidateApp, 'Contents', 'Info.plist'),
    path.join(candidateApp, 'Contents', 'MacOS', 'Aurune'),
    path.join(candidateApp, 'Contents', 'Resources', 'app.asar'),
  ];
  for (const p of required) {
    if (!rawFs.existsSync(p)) {
      return { ok: false, error: `macOS 更新包结构校验失败：缺少 ${path.basename(p)}` };
    }
  }

  const plistRes = spawnSync(
    '/usr/libexec/PlistBuddy',
    ['-c', 'Print :CFBundleIdentifier', path.join(candidateApp, 'Contents', 'Info.plist')],
    { encoding: 'utf8', timeout: 5000 }
  );
  if ((plistRes.stdout || '').trim() !== AURUNE_MAC_BUNDLE_ID) {
    return { ok: false, error: 'macOS 更新包 BundleIdentifier 校验失败，已拒绝替换' };
  }

  const verifySign = spawnSync('codesign', ['--verify', '--deep', '--strict', candidateApp], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  if (verifySign.status !== 0) {
    return { ok: false, error: `macOS 更新包代码签名校验失败：${verifySign.stderr || 'codesign verify failed'}` };
  }

  const currentSig = inspectMacAppCodesign(currentAppPath);
  const candidateSig = inspectMacAppCodesign(candidateApp);
  const cont = verifyMacSignatureContinuity({ current: currentSig, candidate: candidateSig });
  if (!cont.ok) {
    return { ok: false, error: cont.reason };
  }

  return { ok: true, appPath: candidateApp };
}

/**
 * Pre-extracts and verifies a macOS `app_patch` ZIP inside `0o700` private `extractDir`,
 * scanning for Zip-Slip and verifying every single declared file's SHA-256.
 */
export async function extractAndVerifyMacAppPatchZip(
  zipPath: string,
  extractDir: string,
  patch: UpdateAppPatchArtifact
): Promise<{ ok: boolean; rootDir?: string; error?: string }> {
  const zipCheck = scanMacZipForZipSlip(zipPath);
  if (!zipCheck.ok) return { ok: false, error: zipCheck.error };

  const rawFs = getRawFs();
  rawFs.rmSync(extractDir, { recursive: true, force: true });
  rawFs.mkdirSync(extractDir, { recursive: true, mode: 0o700 });

  try {
    await execFileAsync('ditto', ['-x', '-k', zipPath, extractDir], 60_000);
  } catch (err) {
    return { ok: false, error: `预解压 macOS 差异补丁失败：${err instanceof Error ? err.message : String(err)}` };
  }

  for (const entry of patch.files) {
    if (!isSafePatchRelativePath(entry.path) || entry.path.endsWith('app.asar')) {
      return { ok: false, error: `差异补丁包含非法路径：${entry.path}` };
    }
    const stagedFile = path.join(extractDir, ...entry.path.split('/'));
    if (!rawFs.existsSync(stagedFile)) {
      return { ok: false, error: `差异补丁缺少声明文件：${entry.path}` };
    }
    const check = await verifyFileSha256(stagedFile, entry.sha256);
    if (!check.ok) {
      return { ok: false, error: `差异补丁文件校验失败：${entry.path}` };
    }
  }
  return { ok: true, rootDir: extractDir };
}

/**
 * Launches a detached POSIX `/bin/sh` swap script strictly stored inside the `0o700`
 * owner-private `scriptDir` (`userData/updates/`, NEVER shared `/tmp`).
 */
export function launchDetachedPosixShellScript(
  scriptContent: string,
  scriptDir: string,
  scriptPrefix: string
): string {
  const rawFs = getRawFs();
  rawFs.mkdirSync(scriptDir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    try {
      rawFs.chmodSync(scriptDir, 0o700);
    } catch {
      // non-fatal
    }
  }
  const scriptPath = path.join(scriptDir, `${scriptPrefix}-${Date.now()}-${process.pid}.sh`);
  rawFs.writeFileSync(scriptPath, scriptContent, { encoding: 'utf8', mode: 0o700 });
  if (process.platform !== 'win32') {
    try {
      rawFs.chmodSync(scriptPath, 0o700);
    } catch {
      // non-fatal
    }
  }
  const child = spawn('/bin/sh', [scriptPath], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  return scriptPath;
}

export function launchDetachedPowerShellScript(scriptContent: string, scriptPrefix: string): string {
  const rawFs = getRawFs();
  const scriptPath = path.join(os.tmpdir(), `${scriptPrefix}-${Date.now()}-${process.pid}.ps1`);
  const vbsPath = `${scriptPath}.vbs`;
  // Ensure the sibling .vbs launcher is also self-cleaned when the script completes.
  const scriptWithVbsCleanup = scriptContent.includes('.vbs')
    ? scriptContent
    : `${scriptContent}\r\nRemove-Item -LiteralPath ${escapePsSingleQuoted(vbsPath)} -Force -ErrorAction SilentlyContinue\r\n`;
  // UTF-8 BOM ensures Windows PowerShell 5.1 parses Chinese paths cleanly!
  rawFs.writeFileSync(scriptPath, `\uFEFF${scriptWithVbsCleanup}`, 'utf8');

  // CRITICAL WINDOWS 10/11 FIX:
  // Directly calling Node `spawn('powershell.exe', ..., { detached: true, stdio: 'ignore' })` creates a
  // console-less DETACHED_PROCESS where Windows PowerShell 5.1 silently exits before executing line 1.
  // Launching via Windows' native GUI host `wscript.exe` (`WScript.Shell.Run ..., 0, False`) allocates a
  // proper hidden console host with ZERO visible black window flash, survives immediate `app.exit(0)`,
  // and handles Chinese paths cleanly via UTF-16LE BOM encoding!
  const psCommand = `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "${scriptPath.replace(/"/g, '""')}"`;
  const vbsBody = `CreateObject("WScript.Shell").Run "${psCommand.replace(/"/g, '""')}", 0, False\r\n`;
  rawFs.writeFileSync(vbsPath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(vbsBody, 'utf16le')]));

  try {
    const child = spawn('wscript.exe', ['//B', '//Nologo', vbsPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } catch {
    // Fallback if wscript.exe is disabled by enterprise policy
    const fallback = spawn(
      'cmd.exe',
      [
        '/c',
        'start',
        '""',
        '/min',
        'powershell.exe',
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
      ],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }
    );
    fallback.unref();
  }
  return scriptPath;
}

export interface UpdatedFromLaunchArgs {
  updatedFrom: string | null;
  cleanupBak: string | null;
  cleanupTempDir: string | null;
}

export function parseUpdatedFromArgs(argv: string[]): UpdatedFromLaunchArgs {
  let updatedFrom: string | null = null;
  let cleanupBak: string | null = null;
  let cleanupTempDir: string | null = null;

  for (const arg of argv) {
    if (arg.startsWith('--updated-from=')) {
      const val = arg.slice('--updated-from='.length).trim();
      if (val && /^[0-9A-Za-z._-]{1,40}$/.test(val)) updatedFrom = val;
    } else if (arg.startsWith('--cleanup-bak=')) {
      const val = arg.slice('--cleanup-bak='.length).trim();
      if (val && val.toLowerCase().endsWith('.bak')) cleanupBak = val;
    } else if (arg.startsWith('--cleanup-temp=')) {
      const val = arg.slice('--cleanup-temp='.length).trim();
      if (val) cleanupTempDir = val;
    }
  }
  return { updatedFrom, cleanupBak, cleanupTempDir };
}

/**
 * Safely removes post-update .bak files, staging temp directories, and old cached installers.
 */
export function cleanupPostUpdateArtifacts(opts: {
  updatesCacheDir?: string | null;
  cleanupBak?: string | null;
  cleanupTempDir?: string | null;
}): void {
  const rawFs = getRawFs();
  if (opts.cleanupBak && opts.cleanupBak.toLowerCase().endsWith('.bak')) {
    try {
      if (rawFs.existsSync(opts.cleanupBak)) {
        rawFs.rmSync(opts.cleanupBak, { recursive: true, force: true });
      }
    } catch {
      // Ignore if still locked; will clean next run
    }
  }
  if (opts.cleanupTempDir) {
    const resolvedTemp = path.resolve(opts.cleanupTempDir);
    const osTmp = path.resolve(os.tmpdir());
    const allowedRoots = [osTmp];
    if (opts.updatesCacheDir) {
      allowedRoots.push(path.resolve(opts.updatesCacheDir));
    }
    const isInsideAllowed = allowedRoots.some((root) =>
      resolvedTemp.toLowerCase().startsWith(root.toLowerCase() + path.sep)
    );
    // Safety guard: ONLY delete temp dirs inside OS temp directory or our own updatesCacheDir!
    if (isInsideAllowed) {
      try {
        rawFs.rmSync(resolvedTemp, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }
  if (opts.updatesCacheDir && rawFs.existsSync(opts.updatesCacheDir)) {
    try {
      for (const entry of rawFs.readdirSync(opts.updatesCacheDir)) {
        const full = path.join(opts.updatesCacheDir, entry);
        rawFs.rmSync(full, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }
  }
}
