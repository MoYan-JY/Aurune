// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { InstallFlavor, UpdateAppPatchArtifact } from '@meloharbor/shared';
import { computeFileSha256, getRawFs, isSafeManagedPatchDir, isSafePatchRelativePath, verifyFileSha256 } from './updater-verify.js';

export interface DetectFlavorEnv {
  isPackaged: boolean;
  execPath: string;
  portableExecutableFile?: string;
  existsSync?: (p: string) => boolean;
}

/**
 * Automatically detects the exact Windows distribution flavor currently running:
 * - `dev`: unpackaged Electron dev / Playwright harness
 * - `portable_exe`: electron-builder single-file Portable EXE (sets PORTABLE_EXECUTABLE_FILE)
 * - `nsis`: installed via NSIS Setup (sibling Uninstall executable present)
 * - `portable_zip`: extracted green portable ZIP folder
 */
export function detectInstallFlavor(env: DetectFlavorEnv): InstallFlavor {
  if (!env.isPackaged) return 'dev';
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
      if (rawFs.existsSync(opts.cleanupBak)) rawFs.unlinkSync(opts.cleanupBak);
    } catch {
      // Ignore if still locked; will clean next run
    }
  }
  if (opts.cleanupTempDir) {
    const resolvedTemp = path.resolve(opts.cleanupTempDir);
    const osTmp = path.resolve(os.tmpdir());
    // Safety guard: ONLY delete temp dirs inside OS temp directory!
    if (resolvedTemp.toLowerCase().startsWith(osTmp.toLowerCase() + path.sep)) {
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
