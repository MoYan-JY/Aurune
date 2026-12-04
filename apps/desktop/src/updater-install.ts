// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { InstallFlavor } from '@meloharbor/shared';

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
    '$argList = @("--updated-from=$oldVer", "--cleanup-bak=$bakExe")',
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
    'try {',
    '  if (Test-Path -LiteralPath $bakExe) { Remove-Item -LiteralPath $bakExe -Force -ErrorAction SilentlyContinue }',
    '  if (Test-Path -LiteralPath $exePath) { Copy-Item -LiteralPath $exePath -Destination $bakExe -Force }',
    '  Get-ChildItem -LiteralPath $srcDir -Recurse -File | ForEach-Object {',
    '    $rel = $_.FullName.Substring($srcDir.Length).TrimStart("\\", "/")',
    '    $dest = Join-Path $targetDir $rel',
    '    $destParent = Split-Path -Path $dest -Parent',
    '    if (-not (Test-Path -LiteralPath $destParent)) { New-Item -ItemType Directory -Path $destParent -Force | Out-Null }',
    '    Copy-Item -LiteralPath $_.FullName -Destination $dest -Force',
    '  }',
    '} catch {',
    '  if (Test-Path -LiteralPath $bakExe) {',
    '    Copy-Item -LiteralPath $bakExe -Destination $exePath -Force -ErrorAction SilentlyContinue',
    '  }',
    '  exit 1',
    '}',
    '',
    '$argList = @("--updated-from=$oldVer", "--cleanup-bak=$bakExe", "--cleanup-temp=$tempDir")',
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

  const argExpr = opts.silent
    ? `@('/S', "/D=$installDir")`
    : `@("/D=$installDir")`;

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
    `$setupArgs = ${argExpr}`,
    '$proc = Start-Process -FilePath $setupExe -ArgumentList $setupArgs -PassThru',
    '$proc.WaitForExit()',
    'if (Test-Path -LiteralPath $launchExe) {',
    '  Start-Process -FilePath $launchExe -ArgumentList @("--updated-from=$oldVer")',
    '}',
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

function findExtractedAppRoot(extractDir: string): string | null {
  if (fs.existsSync(path.join(extractDir, 'MeloHarbor.exe'))) return extractDir;
  const entries = fs.readdirSync(extractDir, { withFileTypes: true });
  for (const e of entries) {
    if (e.isDirectory()) {
      const candidate = path.join(extractDir, e.name);
      if (fs.existsSync(path.join(candidate, 'MeloHarbor.exe'))) {
        return candidate;
      }
    }
  }
  return null;
}

/**
 * Pre-extracts a verified Portable ZIP into a temporary staging directory and asserts
 * MeloHarbor.exe, resources/app.asar, and resources/koffi/win32_x64/koffi.node ALL exist
 * BEFORE touching the live application directory.
 */
export async function extractAndVerifyPortableZip(
  zipPath: string,
  extractDir: string
): Promise<{ ok: boolean; rootDir?: string; error?: string }> {
  fs.rmSync(extractDir, { recursive: true, force: true });
  fs.mkdirSync(extractDir, { recursive: true });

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

  const rootDir = findExtractedAppRoot(extractDir);
  if (!rootDir) {
    return { ok: false, error: '压缩包结构校验失败：未找到 MeloHarbor.exe' };
  }
  const requiredRelPaths = [
    'MeloHarbor.exe',
    path.join('resources', 'app.asar'),
    path.join('resources', 'koffi', 'win32_x64', 'koffi.node'),
  ];
  for (const rel of requiredRelPaths) {
    if (!fs.existsSync(path.join(rootDir, rel))) {
      return { ok: false, error: `压缩包完整性校验失败：缺少关键文件 ${rel}` };
    }
  }
  return { ok: true, rootDir };
}

export function launchDetachedPowerShellScript(scriptContent: string, scriptPrefix: string): string {
  const scriptPath = path.join(os.tmpdir(), `${scriptPrefix}-${Date.now()}-${process.pid}.ps1`);
  // UTF-8 BOM ensures Windows PowerShell 5.1 parses Chinese paths cleanly!
  fs.writeFileSync(scriptPath, `\uFEFF${scriptContent}`, 'utf8');
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }
  );
  child.unref();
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
  if (opts.cleanupBak && opts.cleanupBak.toLowerCase().endsWith('.bak')) {
    try {
      if (fs.existsSync(opts.cleanupBak)) fs.unlinkSync(opts.cleanupBak);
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
        fs.rmSync(resolvedTemp, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }
  if (opts.updatesCacheDir && fs.existsSync(opts.updatesCacheDir)) {
    try {
      for (const entry of fs.readdirSync(opts.updatesCacheDir)) {
        const full = path.join(opts.updatesCacheDir, entry);
        fs.rmSync(full, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }
  }
}
