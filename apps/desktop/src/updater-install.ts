// SPDX-License-Identifier: GPL-3.0-only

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

/**
 * Generates a PowerShell helper function `Wait-AppDirIdle` that:
 * 1. Waits up to 15s for the main Electron process (`$oldPid`) to exit cleanly.
 * 2. Waits for ALL sibling Electron child processes (GPU, Renderer, Network, Utility, core-service)
 *    running under `$watchDir` (or matching `$watchExe`, such as Portable.exe's outer NSIS stub)
 *    to exit and release NTFS file handles before any NSIS upgrade or file swap begins.
 * 3. Stop the upgrade if locks remain. Never terminate unrelated apps in the same folder.
 */
function buildWaitAppDirIdlePs(opts?: { maxWaitSteps?: number; forceAfterStep?: number }): string[] {
  const maxSteps = opts?.maxWaitSteps ?? 45;

  return [
    'function Wait-AppDirIdle([int]$pidToWait, [string]$watchDir, [string]$watchExe) {',
    '  for ($i = 0; $i -lt 75; $i++) {',
    '    if (-not (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue)) { break }',
    '    Start-Sleep -Milliseconds 200',
    '  }',
    "  $dirPrefix = ''",
    "  if ($watchDir) { $dirPrefix = ($watchDir.TrimEnd('\\', '/') + '\\').ToLowerInvariant() }",
    "  $exeLower = ''",
    '  if ($watchExe) { $exeLower = $watchExe.ToLowerInvariant() }',
    `  for ($w = 0; $w -lt ${maxSteps}; $w++) {`,
    '    $lingering = @()',
    '    try {',
    '      $procs = Get-CimInstance -ClassName Win32_Process -ErrorAction SilentlyContinue',
    '      foreach ($p in $procs) {',
    '        if ($p.ProcessId -eq $PID) { continue }',
    '        if (-not $p.ExecutablePath) { continue }',
    '        $pl = $p.ExecutablePath.ToLowerInvariant()',
    '        if (($dirPrefix -and $pl.StartsWith($dirPrefix)) -or ($exeLower -and $pl -eq $exeLower)) {',
    '          $lingering += $p',
    '        }',
    '      }',
    '    } catch {',
    '      break',
    '    }',
    '    if ($lingering.Count -eq 0) { break }',
    `    if ($w -eq ${maxSteps - 1}) { throw "Aurune is still in use. Files left intact." }`,
    '    Start-Sleep -Milliseconds 200',
    '  }',
    '  Start-Sleep -Milliseconds 350',
    '}',
  ];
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
 * 1. Waits for BOTH oldPid AND the outer NSIS Portable stub locking targetExe to exit cleanly.
 * 2. Retries atomic rename targetExe -> .bak and stagedNewExe -> targetExe against brief AV/stub locks.
 * 3. On ANY failure, rolls back .bak -> targetExe, removes stagedNewExe, and relaunches with --update-failed.
 * 4. On success, relaunches targetExe with --updated-from=<oldVersion> --cleanup-bak=<bakPath> and removes itself.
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
    ...buildWaitAppDirIdlePs({ maxWaitSteps: 60, forceAfterStep: 45 }),
    "Wait-AppDirIdle $oldPid '' $targetExe",
    '',
    'function Move-WithRetry([string]$from, [string]$to) {',
    '  for ($r = 0; $r -lt 25; $r++) {',
    '    try { Move-Item -LiteralPath $from -Destination $to -Force; return } catch {',
    '      if ($r -eq 24) { throw }',
    '      Start-Sleep -Milliseconds 250',
    '    }',
    '  }',
    '}',
    '',
    'try {',
    '  if (Test-Path -LiteralPath $bakExe) { Remove-Item -LiteralPath $bakExe -Force -ErrorAction SilentlyContinue }',
    '  Move-WithRetry $targetExe $bakExe',
    '  Move-WithRetry $stagedExe $targetExe',
    '} catch {',
    '  if ((Test-Path -LiteralPath $bakExe) -and -not (Test-Path -LiteralPath $targetExe)) {',
    '    Move-Item -LiteralPath $bakExe -Destination $targetExe -Force -ErrorAction SilentlyContinue',
    '  }',
    '  if (Test-Path -LiteralPath $stagedExe) { Remove-Item -LiteralPath $stagedExe -Force -ErrorAction SilentlyContinue }',
    '  if (Test-Path -LiteralPath $targetExe) {',
    '    Start-Process -FilePath $targetExe -ArgumentList @("--update-failed=portable_swap_failed")',
    '  }',
    '  Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).started" -Force -ErrorAction SilentlyContinue',
    '  Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).vbs" -Force -ErrorAction SilentlyContinue',
    '  Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue',
    '  exit 1',
    '}',
    '',
    '$argList = @("--updated-from=$oldVer", "`"--cleanup-bak=$bakExe`"")',
    'Start-Process -FilePath $targetExe -ArgumentList $argList',
    'Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).started" -Force -ErrorAction SilentlyContinue',
    'Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).vbs" -Force -ErrorAction SilentlyContinue',
    'Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue',
    '',
  ].join('\r\n');
}

function transactionalSwap(
  reason: 'zip_swap_failed' | 'delta_patch_failed',
  mode: 'full_zip' | 'delta_patch',
  readyTimeoutSteps = 480
): string {
  // Only touch managed paths. Stage on the same volume, retain durable tx-meta.json + restore.jsonl
  // with pre-modification SHA-256 hashes until 3-factor health confirmation writes renderer.ready.
  const safeSteps = Math.max(1, Math.min(2400, Math.floor(readyTimeoutSteps)));
  return String.raw`
function Write-Utf8NoBom([string]$p,[string]$text) {
 [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($p)) | Out-Null
 $tmp = $p + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
 try {
  [IO.File]::WriteAllText($tmp, $text, (New-Object System.Text.UTF8Encoding($false)))
  if ([IO.File]::Exists($p)) { [IO.File]::Replace($tmp,$p,[System.Management.Automation.Language.NullString]::Value,$true) }
  else { [IO.File]::Move($tmp,$p) }
 } finally { if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) } }
}
function Invoke-Retry([scriptblock]$op) {
 for ($r=0; $r -lt 20; $r++) {
  try { & $op; return } catch { if ($r -eq 19) { throw }; Start-Sleep -Milliseconds 250 }
 }
}
function Publish-File([string]$from,[string]$to) {
 $stage = $to + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
 try {
  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to)) | Out-Null
  Invoke-Retry { [IO.File]::Copy($from,$stage,$true) }
  if ((Get-FileHash -LiteralPath $from).Hash -ne (Get-FileHash -LiteralPath $stage).Hash) { throw 'Staged hash mismatch' }
  if ([IO.File]::Exists($to)) { Invoke-Retry { [IO.File]::Replace($stage,$to,[System.Management.Automation.Language.NullString]::Value,$true) } }
  else { Invoke-Retry { [IO.File]::Move($stage,$to) } }
 } finally { if ([IO.File]::Exists($stage)) { [IO.File]::Delete($stage) } }
}
$backedUp = New-Object System.Collections.Generic.List[string]
$createdNew = New-Object System.Collections.Generic.List[string]
$journal = Join-Path $tempDir 'restore.jsonl'
$ready = Join-Path $tempDir 'renderer.ready'
$metaPath = Join-Path $tempDir 'tx-meta.json'
$txCreatedAt = (Get-Date).ToUniversalTime().ToString('o')
$child = $null
function Save-TxMeta([string]$state, $childPidVal) {
 $obj = [ordered]@{
  schemaVersion = 1
  txId = [IO.Path]::GetFileName($tempDir)
  mode = 'TX_MODE'
  targetDir = $targetDir
  backupDir = $backupDir
  exePath = $exePath
  oldVersion = $oldVer
  targetVersion = $targetVer
  createdAt = $txCreatedAt
  updatedAt = (Get-Date).ToUniversalTime().ToString('o')
  state = $state
  childPid = $childPidVal
 }
 Write-Utf8NoBom $metaPath ($obj | ConvertTo-Json -Compress)
}
[IO.Directory]::CreateDirectory($backupDir) | Out-Null
Save-TxMeta 'applying' $null
try {
 foreach ($rel in @($changedFiles) + @($obsoleteFiles)) {
  $dest = Join-Path $targetDir $rel
  $bak = Join-Path $backupDir $rel
  $src = Join-Path $srcDir $rel
  $existed = [IO.File]::Exists($dest)
  $backupSha = $null
  if ($existed) {
    $destHash = (Get-FileHash -LiteralPath $dest).Hash
    if (($changedFiles -contains $rel) -and ($destHash -eq (Get-FileHash -LiteralPath $src).Hash)) { continue }
    Publish-File $dest $bak
    $backupSha = $destHash
    $backedUp.Add($rel)
  } elseif ($changedFiles -contains $rel) { $createdNew.Add($rel) } else { continue }
  $rec = ([ordered]@{path=$rel;existed=$existed;root=$targetDir;backupSha256=$backupSha} | ConvertTo-Json -Compress)
  [IO.File]::AppendAllText($journal, $rec + [char]10, (New-Object System.Text.UTF8Encoding($false)))
  if ($changedFiles -contains $rel) { Publish-File $src $dest }
  else { Invoke-Retry { [IO.File]::Delete($dest) } }
 }
 Save-TxMeta 'launching' $null
 $env:AURUNE_SWAP_READY=$ready
 $child = Start-Process -FilePath $exePath -ArgumentList @("--updated-from=$oldVer") -PassThru
 Remove-Item Env:AURUNE_SWAP_READY -ErrorAction SilentlyContinue
 $launchedPid = $null
 if ($child -and $child.PSObject.Properties['Id']) { $launchedPid = [int]$child.Id }
 Save-TxMeta 'launching' $launchedPid
 for ($n=0; $n -lt READY_STEPS; $n++) {
   if ($child.HasExited) { throw 'Startup failed' }
   if ([IO.File]::Exists($ready)) { break }
   Start-Sleep -Milliseconds 250
 }
 if (![IO.File]::Exists($ready)) { throw 'Startup unconfirmed' }
 Save-TxMeta 'committed' $launchedPid
} catch {
 $errMsg = $_.Exception.Message
 try { Write-Utf8NoBom (Join-Path $tempDir 'failure.txt') $errMsg } catch {}
 $runningPid = $null
 if ($child -and $child.PSObject.Properties['Id']) { $runningPid = [int]$child.Id }
 if ($child -and !$child.HasExited) {
  try { Save-TxMeta 'timeout_running' $runningPid } catch {}
  exit 2
 }
 $failed=$false
 $createdNew.Reverse()
 foreach ($rel in $createdNew) {
  $dest = Join-Path $targetDir $rel
  try { if ([IO.File]::Exists($dest)) { Invoke-Retry { [IO.File]::Delete($dest) } } } catch { $failed=$true }
 }
 $backedUp.Reverse()
 foreach ($rel in $backedUp) {
  try { Publish-File (Join-Path $backupDir $rel) (Join-Path $targetDir $rel) } catch { $failed=$true }
 }
 if ($failed) {
  try { Save-TxMeta 'failed_rollback' $null } catch {}
  exit 2
 }
 try { Save-TxMeta 'rolled_back' $null } catch {}
 if ([IO.File]::Exists($exePath)) { Start-Process -FilePath $exePath -ArgumentList @("--update-failed=REASON") }
 exit 1
}
Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).started" -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).vbs" -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue
`
    .replace('REASON', reason)
    .replace('TX_MODE', mode)
    .replace('READY_STEPS', String(safeSteps));
}
export interface PortableZipSwapOptions {
  oldPid: number;
  targetDir: string;
  extractedRootDir: string;
  exeName: string;
  bakExePath: string;
  oldVersion: string;
  targetVersion?: string;
  cleanupTempDir: string;
  readyTimeoutSteps?: number;
}

/**
 * Builds a hidden-window PowerShell swap script for green Portable ZIP installations:
 * - Waits for ALL Electron/core-service processes under targetDir to release locks before copying.
 * - Strictly copies ONLY files from verified extractedRootDir into targetDir (NEVER deletes user's sibling files or Media/ folder!).
 * - Preserve every overwritten file until 3-factor startup acknowledgement.
 */
export function buildPortableZipSwapScript(opts: PortableZipSwapOptions): string {
  if (!Number.isInteger(opts.oldPid) || opts.oldPid <= 0) {
    throw new Error('Invalid oldPid');
  }
  const targetDirLit = escapePsSingleQuoted(opts.targetDir);
  const extractedLit = escapePsSingleQuoted(opts.extractedRootDir);
  const exeNameLit = escapePsSingleQuoted(opts.exeName);
  const oldVerLit = escapePsSingleQuoted(opts.oldVersion);
  const targetVerLit = opts.targetVersion ? escapePsSingleQuoted(opts.targetVersion) : "''";
  const tempLit = escapePsSingleQuoted(opts.cleanupTempDir);

  return [
    "$ErrorActionPreference = 'Stop'",
    `$oldPid = ${opts.oldPid}`,
    `$targetDir = ${targetDirLit}`,
    `$srcDir = ${extractedLit}`,
    `$exePath = Join-Path $targetDir ${exeNameLit}`,
    `$oldVer = ${oldVerLit}`,
    `$targetVer = ${targetVerLit}`,
    `$tempDir = ${tempLit}`,
    '',
    ...buildWaitAppDirIdlePs(),
    "Wait-AppDirIdle $oldPid $targetDir ''",
    '',
    "$backupDir = Join-Path $tempDir 'backup'",
    "$changedFiles = @(Get-ChildItem -LiteralPath $srcDir -Recurse -File | ForEach-Object { $_.FullName.Substring($srcDir.Length).TrimStart([char]92,[char]47) })",
    "$obsoleteFiles = @()",
    transactionalSwap('zip_swap_failed', 'full_zip', opts.readyTimeoutSteps),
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
 * Builds a hardened PowerShell watchdog for NSIS Setup upgrade:
 * 1. Waits for oldPid AND all sibling Electron/core-service processes under installDir to exit cleanly.
 * 2. Probes installDir writeability; runs silent `/S /D=<installDir>` when silent & writable.
 * 3. Strictly checks `$proc.ExitCode`: if silent install fails (e.g. ExitCode 2) OR installDir requires elevation
 *    (e.g. `Program Files`), automatically falls back to interactive (elevated if needed) NSIS installer.
 * 4. Relaunches with `--updated-from=<oldVersion>` ONLY when ExitCode == 0; otherwise passes `--update-failed=nsis_exit_<code>`
 *    so the app displays an honest error and preserves the cached installer for retry.
 */
export function buildNsisUpgradeWatchdogScript(opts: NsisWatchdogOptions): string {
  if (!Number.isInteger(opts.oldPid) || opts.oldPid <= 0) {
    throw new Error('Invalid oldPid');
  }
  const setupLit = escapePsSingleQuoted(opts.setupExePath);
  const installDirLit = escapePsSingleQuoted(opts.installDir);
  const launchLit = escapePsSingleQuoted(opts.launchExePath);
  const oldVerLit = escapePsSingleQuoted(opts.oldVersion);

  const runSilentBlock = opts.silent
    ? [
        'if ($canWrite) {',
        '  $setupArgs = "/S /D=$installDir"',
        '  Write-UpLog "Running silent NSIS upgrade: $setupExe $setupArgs"',
        '  try {',
        '    $proc = Start-Process -FilePath $setupExe -ArgumentList $setupArgs -PassThru',
        '    if ($proc) { $proc.WaitForExit(); $exitCode = [int]$proc.ExitCode } else { $exitCode = -2 }',
        '  } catch {',
        '    Write-UpLog ("Silent NSIS launch error: " + $_.Exception.Message)',
        '    $exitCode = -2',
        '  }',
        '  Write-UpLog "Silent NSIS exitCode=$exitCode"',
        '}',
      ]
    : [];

  return [
    "$ErrorActionPreference = 'Stop'",
    `$oldPid = ${opts.oldPid}`,
    `$setupExe = ${setupLit}`,
    `$installDir = ${installDirLit}`,
    `$launchExe = ${launchLit}`,
    `$oldVer = ${oldVerLit}`,
    "$logPath = Join-Path $env:TEMP 'aurune-updater-last.log'",
    'function Write-UpLog([string]$msg) {',
    "  try { Add-Content -LiteralPath $logPath -Value ('[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding UTF8 } catch {}",
    '}',
    '',
    ...buildWaitAppDirIdlePs(),
    "Wait-AppDirIdle $oldPid $installDir ''",
    '',
    '$canWrite = $false',
    'try {',
    '  $probe = Join-Path $installDir (".aurune-upd-probe-" + $PID + ".tmp")',
    "  Set-Content -LiteralPath $probe -Value 'ok' -Encoding ASCII -Force",
    '  Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue',
    '  $canWrite = $true',
    '} catch {',
    '  $canWrite = $false',
    '}',
    '',
    '$exitCode = -1',
    ...runSilentBlock,
    'if ($exitCode -ne 0) {',
    '  $interactiveArgs = "/D=$installDir"',
    '  Write-UpLog "Running interactive NSIS installer (canWrite=$canWrite, prevExit=$exitCode)"',
    '  try {',
    '    if (-not $canWrite) {',
    '      $proc2 = Start-Process -FilePath $setupExe -ArgumentList $interactiveArgs -Verb RunAs -PassThru',
    '    } else {',
    '      $proc2 = Start-Process -FilePath $setupExe -ArgumentList $interactiveArgs -PassThru',
    '    }',
    '    if ($proc2) { $proc2.WaitForExit(); $exitCode = [int]$proc2.ExitCode } else { $exitCode = 1223 }',
    '    Write-UpLog "Interactive NSIS exitCode=$exitCode"',
    '  } catch {',
    '    Write-UpLog ("Interactive NSIS launch failed: " + $_.Exception.Message)',
    '    if ($exitCode -le 0) { $exitCode = 1223 }',
    '  }',
    '}',
    '',
    '$finalLaunch = $launchExe',
    'if (-not (Test-Path -LiteralPath $finalLaunch)) {',
    "  $altExe = Join-Path $installDir 'Aurune.exe'",
    '  if (Test-Path -LiteralPath $altExe) { $finalLaunch = $altExe }',
    '}',
    'if (Test-Path -LiteralPath $finalLaunch) {',
    '  if ($exitCode -eq 0) {',
    '    Start-Process -FilePath $finalLaunch -ArgumentList @("--updated-from=$oldVer")',
    '  } else {',
    '    Start-Process -FilePath $finalLaunch -ArgumentList @("--update-failed=nsis_exit_$exitCode")',
    '  }',
    '}',
    'Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).started" -Force -ErrorAction SilentlyContinue',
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
 * Cross-platform: uses `ditto -x -k` (fallback `unzip`) on macOS, `tar.exe`/`Expand-Archive` on Windows,
 * and strictly blocks symlinks / Zip-Slip path escapes before verifying digests.
 */
export async function extractAndVerifyAppPatchZip(
  zipPath: string,
  extractDir: string,
  patch: UpdateAppPatchArtifact,
  options?: { platform?: NodeJS.Platform }
): Promise<{ ok: boolean; rootDir?: string; error?: string }> {
  const rawFs = getRawFs();
  const plat = options?.platform ?? process.platform;
  rawFs.rmSync(extractDir, { recursive: true, force: true });
  rawFs.mkdirSync(extractDir, { recursive: true, mode: 0o700 });
  if (plat !== 'win32') {
    try {
      rawFs.chmodSync(extractDir, 0o700);
    } catch {
      // non-fatal
    }
  }

  if (plat === 'darwin') {
    try {
      await execFileAsync('ditto', ['-x', '-k', zipPath, extractDir], 60_000);
    } catch {
      try {
        await execFileAsync('unzip', ['-o', '-q', zipPath, '-d', extractDir], 60_000);
      } catch (err) {
        return { ok: false, error: `预解压 macOS 差异补丁包失败：${err instanceof Error ? err.message : String(err)}` };
      }
    }
  } else if (plat === 'win32') {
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
  } else {
    try {
      await execFileAsync('unzip', ['-o', '-q', zipPath, '-d', extractDir], 60_000);
    } catch {
      try {
        await execFileAsync('tar', ['-xf', zipPath, '-C', extractDir], 60_000);
      } catch (err) {
        return { ok: false, error: `预解压差异补丁包失败：${err instanceof Error ? err.message : String(err)}` };
      }
    }
  }

  let realExtractRoot: string;
  try {
    realExtractRoot = rawFs.realpathSync(extractDir);
  } catch {
    realExtractRoot = path.resolve(extractDir);
  }
  const realRootNorm = plat === 'win32' ? realExtractRoot.toLowerCase() : realExtractRoot;

  for (const entry of patch.files) {
    if (!isSafePatchRelativePath(entry.path)) {
      return { ok: false, error: `差异补丁包含非法路径：${entry.path}` };
    }
    const segs = entry.path.split('/');
    let walkCur = extractDir;
    for (const seg of segs) {
      walkCur = path.join(walkCur, seg);
      try {
        const lst = rawFs.lstatSync(walkCur);
        if (lst.isSymbolicLink()) {
          return { ok: false, error: `安全拦截：差异补丁包含非法符号链接 ${entry.path}` };
        }
      } catch {
        return { ok: false, error: `差异补丁缺少声明文件：${entry.path}` };
      }
    }
    const stagedFile = path.join(extractDir, ...segs);
    try {
      const realStaged = rawFs.realpathSync(stagedFile);
      const realStagedNorm = plat === 'win32' ? realStaged.toLowerCase() : realStaged;
      if (!realStagedNorm.startsWith(realRootNorm + path.sep)) {
        return { ok: false, error: `安全拦截：差异补丁文件路径逃逸暂存目录 ${entry.path}` };
      }
      const st = rawFs.lstatSync(stagedFile);
      if (!st.isFile() || st.isSymbolicLink()) {
        return { ok: false, error: `安全拦截：差异补丁声明路径非普通文件 ${entry.path}` };
      }
    } catch {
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
  targetVersion?: string;
  cleanupTempDir: string;
  readyTimeoutSteps?: number;
}

/**
 * Builds a hidden-window PowerShell file-level delta swap script:
 * - Waits up to 15s for oldPid to exit cleanly.
 * - ONLY replaces `changedFiles` and prunes `obsoleteFiles` (all untouched Electron/user files remain completely untouched!).
 * - Backs up every overwritten or pruned file into `backupDir`; if ANY copy/delete fails, atomically rolls back ALL changes.
 * - Relaunches Aurune.exe with --updated-from=<oldVersion> and waits for 3-factor renderer.ready confirmation.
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
    `$targetVer = ${opts.targetVersion ? escapePsSingleQuoted(opts.targetVersion) : "''"}`,
    `$tempDir = ${escapePsSingleQuoted(opts.cleanupTempDir)}`,
    `$changedFiles = ${changedLiteral}`,
    `$obsoleteFiles = ${obsoleteLiteral}`,
    '',
    ...buildWaitAppDirIdlePs(),
    "Wait-AppDirIdle $oldPid $targetDir ''",
    '',
    transactionalSwap('delta_patch_failed', 'delta_patch', opts.readyTimeoutSteps),
  ].join('\r\n');
}

export interface PendingRecoveryScriptOptions {
  oldPid: number;
  txDir: string;
  targetDir: string;
  backupDir: string;
  exePath: string;
}

/**
 * Builds a detached PowerShell recovery script for safely restoring an incomplete swap transaction
 * targeting the currently executing Windows installation directory:
 * 1. Waits for `oldPid` and all child processes under `targetDir` to exit cleanly (never kills unrelated apps).
 * 2. Replays `restore.jsonl` in reverse (deduplicated to earliest pre-transaction baseline, 100% repeatable).
 * 3. Verifies backup and restored SHA-256 hashes before transitioning `tx-meta.json` to `state = 'recovered'`.
 * 4. Relaunches the restored `exePath` cleanly.
 */
export function buildPendingRecoveryScript(opts: PendingRecoveryScriptOptions): string {
  if (!Number.isInteger(opts.oldPid) || opts.oldPid <= 0) {
    throw new Error('Invalid oldPid');
  }
  return [
    "$ErrorActionPreference = 'Stop'",
    `$oldPid = ${opts.oldPid}`,
    `$txDir = ${escapePsSingleQuoted(opts.txDir)}`,
    `$targetDir = ${escapePsSingleQuoted(opts.targetDir)}`,
    `$backupDir = ${escapePsSingleQuoted(opts.backupDir)}`,
    `$exePath = ${escapePsSingleQuoted(opts.exePath)}`,
    '',
    ...buildWaitAppDirIdlePs(),
    "Wait-AppDirIdle $oldPid $targetDir ''",
    '',
    'function Invoke-Retry([scriptblock]$op) {',
    '  for ($r = 0; $r -lt 20; $r++) {',
    '    try { & $op; return } catch { if ($r -eq 19) { throw }; Start-Sleep -Milliseconds 250 }',
    '  }',
    '}',
    'function Publish-File([string]$from, [string]$to) {',
    "  $stage = $to + '.recover-' + [guid]::NewGuid().ToString('N') + '.tmp'",
    '  try {',
    '    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to)) | Out-Null',
    '    Invoke-Retry { [IO.File]::Copy($from, $stage, $true) }',
    "    if ((Get-FileHash -LiteralPath $from).Hash -ne (Get-FileHash -LiteralPath $stage).Hash) { throw 'Recovered hash mismatch' }",
    '    if ([IO.File]::Exists($to)) { Invoke-Retry { [IO.File]::Replace($stage, $to, [System.Management.Automation.Language.NullString]::Value, $true) } }',
    '    else { Invoke-Retry { [IO.File]::Move($stage, $to) } }',
    '  } finally { if ([IO.File]::Exists($stage)) { [IO.File]::Delete($stage) } }',
    '}',
    'function Write-Utf8NoBom([string]$p, [string]$text) {',
    '  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($p)) | Out-Null',
    "  $tmp = $p + '.' + [guid]::NewGuid().ToString('N') + '.tmp'",
    '  try {',
    '    [IO.File]::WriteAllText($tmp, $text, (New-Object System.Text.UTF8Encoding($false)))',
    '    if ([IO.File]::Exists($p)) { Invoke-Retry { [IO.File]::Replace($tmp, $p, [System.Management.Automation.Language.NullString]::Value, $true) } }',
    '    else { Invoke-Retry { [IO.File]::Move($tmp, $p) } }',
    '  } finally { if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) } }',
    '}',
    "$journalPath = Join-Path $txDir 'restore.jsonl'",
    "$metaPath = Join-Path $txDir 'tx-meta.json'",
    "$targetRootPrefix = [IO.Path]::GetFullPath($targetDir).TrimEnd('\\', '/') + '\\'",
    "$backupRootPrefix = [IO.Path]::GetFullPath($backupDir).TrimEnd('\\', '/') + '\\'",
    '$seen = @{}',
    '$entries = New-Object System.Collections.Generic.List[object]',
    'if (Test-Path -LiteralPath $journalPath) {',
    '  foreach ($line in (Get-Content -LiteralPath $journalPath -Encoding UTF8)) {',
    '    $t = $line.Trim(); if (-not $t) { continue }',
    '    try { $o = $t | ConvertFrom-Json } catch { continue }',
    '    if (-not $o.path) { continue }',
    "    $norm = ([string]$o.path).Replace('/', '\\').TrimStart('\\')",
    "    if ($norm.Contains('..') -or [IO.Path]::IsPathRooted($norm)) { continue }",
    '    $k = $norm.ToLowerInvariant()',
    '    if (-not $seen.ContainsKey($k)) { $seen[$k] = $true; $entries.Add([PSCustomObject]@{ rel = $norm; existed = [bool]$o.existed; sha = $o.backupSha256 }) }',
    '  }',
    '}',
    '$failed = $false',
    'for ($i = $entries.Count - 1; $i -ge 0; $i--) {',
    '  $e = $entries[$i]',
    '  $dest = [IO.Path]::GetFullPath((Join-Path $targetDir $e.rel))',
    '  if (-not $dest.StartsWith($targetRootPrefix, [StringComparison]::OrdinalIgnoreCase)) { $failed = $true; continue }',
    '  try {',
    '    if (-not $e.existed) {',
    '      if ([IO.File]::Exists($dest)) { Invoke-Retry { [IO.File]::Delete($dest) } }',
    '    } else {',
    '      $bak = [IO.Path]::GetFullPath((Join-Path $backupDir $e.rel))',
    '      if (-not $bak.StartsWith($backupRootPrefix, [StringComparison]::OrdinalIgnoreCase)) { throw ("Unsafe backup " + $e.rel) }',
    "      if (-not [IO.File]::Exists($bak)) { throw ('Missing backup ' + $e.rel) }",
    '      $bakHash = (Get-FileHash -LiteralPath $bak).Hash',
    "      if ($e.sha -and ($bakHash -ne ([string]$e.sha).ToUpperInvariant())) { throw ('Backup SHA mismatch ' + $e.rel) }",
    '      if (-not ([IO.File]::Exists($dest) -and ((Get-FileHash -LiteralPath $dest).Hash -eq $bakHash))) {',
    '        Publish-File $bak $dest',
    '      }',
    "      if ((Get-FileHash -LiteralPath $dest).Hash -ne $bakHash) { throw ('Verify failed ' + $e.rel) }",
    '    }',
    '  } catch { $failed = $true }',
    '}',
    'if (-not $failed) {',
    '  try {',
    '    $nowIso = (Get-Date).ToUniversalTime().ToString("o")',
    '    if ([IO.File]::Exists($metaPath)) {',
    '      $meta = Get-Content -LiteralPath $metaPath -Raw -Encoding UTF8 | ConvertFrom-Json',
    "      $meta.state = 'recovered'",
    "      $meta | Add-Member -NotePropertyName 'updatedAt' -NotePropertyValue $nowIso -Force",
    "      $meta | Add-Member -NotePropertyName 'recoveredAt' -NotePropertyValue $nowIso -Force",
    '      Write-Utf8NoBom $metaPath ($meta | ConvertTo-Json -Compress)',
    '    } else {',
    '      $synth = [ordered]@{ schemaVersion = 1; txId = [IO.Path]::GetFileName($txDir); mode = "unknown"; targetDir = $targetDir; backupDir = $backupDir; exePath = $exePath; oldVersion = $null; targetVersion = $null; createdAt = $nowIso; updatedAt = $nowIso; recoveredAt = $nowIso; state = "recovered"; childPid = $null }',
    '      Write-Utf8NoBom $metaPath ($synth | ConvertTo-Json -Compress)',
    '    }',
    '  } catch {}',
    '}',
    'if ([IO.File]::Exists($exePath)) { Start-Process -FilePath $exePath }',
    'Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).started" -Force -ErrorAction SilentlyContinue',
    'Remove-Item -LiteralPath "$($MyInvocation.MyCommand.Path).vbs" -Force -ErrorAction SilentlyContinue',
    'Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue',
    'if ($failed) { exit 2 }',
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
  targetVersion?: string;
  cleanupTempDir: string;
  readyTimeoutSteps?: number;
}

function buildMacPosixJsonHelpers(): string[] {
  return [
    'json_escape() {',
    "  printf '%s' \"$1\" | sed 's/\\\\/\\\\\\\\/g; s/\"/\\\\\"/g'",
    '}',
    'iso_now() {',
    '  date -u "+%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || printf "1970-01-01T00:00:00Z"',
    '}',
    'sha256_file() {',
    "  shasum -a 256 \"$1\" 2>/dev/null | awk '{print toupper($1)}'",
    '}',
    'find_target_pid() {',
    '  ps -eo pid=,args= 2>/dev/null | TARGET_EXE_MATCH="$TARGET_EXE" MY_SH_PID="$$" awk \'',
    '    BEGIN { exe = ENVIRON["TARGET_EXE_MATCH"]; self = ENVIRON["MY_SH_PID"]; if (exe == "") exit 0 }',
    '    {',
    '      pid = $1',
    '      if (pid == "" || pid == self) next',
    '      rest = $0',
    '      sub(/^[ \t]*[0-9]+[ \t]+/, "", rest)',
    '      if (substr(rest, 1, length(exe)) == exe && (length(rest) == length(exe) || substr(rest, length(exe) + 1, 1) == " ")) found = pid',
    '    }',
    '    END { if (found) print found }',
    '  \' || true',
    '}',
    'write_tx_meta() {',
    '  _st="$1"',
    '  _cpid="${2:-null}"',
    '  _now="$(iso_now)"',
    '  _tmp="$TX_META.$$.tmp"',
    '  case "$_cpid" in',
    '    ""|null) _cpid_json="null" ;;',
    '    *[!0-9]*) _cpid_json="null" ;;',
    '    *) _cpid_json="$_cpid" ;;',
    '  esac',
    '  printf \'{"schemaVersion":1,"txId":"%s","mode":"%s","targetDir":"%s","backupDir":"%s","exePath":"%s","oldVersion":"%s","targetVersion":"%s","createdAt":"%s","updatedAt":"%s","state":"%s","childPid":%s}\\n\' \\',
    '    "$(json_escape "$TX_ID")" \\',
    '    "$(json_escape "$TX_MODE")" \\',
    '    "$(json_escape "$TARGET_APP")" \\',
    '    "$(json_escape "$TX_BACKUP_DIR")" \\',
    '    "$(json_escape "$TARGET_EXE")" \\',
    '    "$(json_escape "$OLD_VER")" \\',
    '    "$(json_escape "$TARGET_VER")" \\',
    '    "$(json_escape "$TX_CREATED_AT")" \\',
    '    "$(json_escape "$_now")" \\',
    '    "$(json_escape "$_st")" \\',
    '    "$_cpid_json" > "$_tmp" && mv -f "$_tmp" "$TX_META" || rm -f "$_tmp"',
    '}',
    'append_restore_journal() {',
    '  _jrel="$1"',
    '  _jex="$2"',
    '  _jsha="$3"',
    '  if [ -n "$_jsha" ]; then',
    '    _sha_json="\\"$(json_escape "$_jsha")\\""',
    '  else',
    '    _sha_json="null"',
    '  fi',
    '  printf \'{"path":"%s","existed":%s,"root":"%s","backupSha256":%s}\\n\' \\',
    '    "$(json_escape "$_jrel")" "$_jex" "$(json_escape "$TARGET_APP")" "$_sha_json" >> "$JOURNAL"',
    '}',
  ];
}

/**
 * Pure POSIX `/bin/sh` transactional file-level delta swap script for Ad-hoc macOS community `.app` bundles:
 * - ZERO `sudo`, ZERO `osascript`, ZERO `/tmp` temp paths (all staging under 0o700 `update-recovery/mac-patch-stage-<ts>/`)
 * - Preserves existing entitlements via `codesign -d --entitlements :-` before modifying and restores them on re-sign & rollback
 * - Writes `tx-meta.json` & `restore.jsonl` with per-file SHA-256 digests for power-loss recovery parity
 * - Asserts `$TARGET_APP` ends with `.app` and `CFBundleIdentifier === com.aurune.player`
 * - Rejects ANY symlink in destination paths or parent directories before writing (SEC-MAC-7)
 * - NEVER touches `Contents/Resources/app.asar`
 * - Relaunches via `open -n "$TARGET_APP" --args --updated-from=... --swap-ready=...` and polls 3-factor `renderer.ready`
 * - Early exit triggers automatic rollback + relaunch with `--update-failed=...`; timeout while alive records `timeout_running` without killing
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

  const readyTimeoutSteps =
    typeof opts.readyTimeoutSteps === 'number' && Number.isInteger(opts.readyTimeoutSteps) && opts.readyTimeoutSteps > 0
      ? opts.readyTimeoutSteps
      : 480;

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
    `TARGET_EXE=${escapePosixSingleQuoted(path.posix.join(opts.targetAppPath, 'Contents', 'MacOS', 'Aurune'))}`,
    `STAGED_ROOT=${escapePosixSingleQuoted(opts.stagedRootDir)}`,
    `BACKUP_DIR=${escapePosixSingleQuoted(opts.backupDir)}`,
    `TX_BACKUP_DIR="$BACKUP_DIR"`,
    `OLD_VER=${escapePosixSingleQuoted(opts.oldVersion)}`,
    `TARGET_VER=${opts.targetVersion ? escapePosixSingleQuoted(opts.targetVersion) : "''"}`,
    `CLEANUP_TEMP=${escapePosixSingleQuoted(opts.cleanupTempDir)}`,
    'TX_DIR="$CLEANUP_TEMP"',
    `TX_ID=${escapePosixSingleQuoted(path.posix.basename(opts.cleanupTempDir.replace(/\\/g, '/')))}`,
    'TX_MODE="delta_patch"',
    'TX_META="$TX_DIR/tx-meta.json"',
    'JOURNAL="$TX_DIR/restore.jsonl"',
    'READY_FILE="$TX_DIR/renderer.ready"',
    'FAILURE_FILE="$TX_DIR/failure.txt"',
    'ENT_PLIST="$TX_DIR/preserved-entitlements.plist"',
    `READY_TIMEOUT_STEPS=${readyTimeoutSteps}`,
    `BUNDLE_ID=${escapePosixSingleQuoted(AURUNE_MAC_BUNDLE_ID)}`,
    'SELF_SCRIPT="$0"',
    '',
    ...buildMacPosixJsonHelpers(),
    'TX_CREATED_AT="$(iso_now)"',
    '',
    '# Wait up to 15s for old Aurune process and target binary to exit cleanly',
    'i=0',
    'while [ "$i" -lt 75 ]; do',
    '  if ! kill -0 "$OLD_PID" 2>/dev/null && [ -z "$(find_target_pid)" ]; then break; fi',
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
    'mkdir -p "$TX_DIR" "$BACKUP_DIR"',
    'BACKED_LIST="$BACKUP_DIR/.backed.list"',
    'CREATED_LIST="$BACKUP_DIR/.created.list"',
    ': > "$BACKED_LIST"',
    ': > "$CREATED_LIST"',
    ': > "$JOURNAL"',
    'rm -f "$READY_FILE" "$FAILURE_FILE"',
    'write_tx_meta "applying" null',
    '',
    '# Extract & preserve existing Hardened Runtime entitlements BEFORE mutating any bundle resource!',
    '# Prefer `--entitlements - --xml` with macOS 12 Monterey binary-header strip + plutil lint validation.',
    'if command -v codesign >/dev/null 2>&1; then',
    '  if ! codesign -d --entitlements - --xml "$TARGET_APP" > "$ENT_PLIST" 2>/dev/null || ! grep -q \'<plist\' "$ENT_PLIST" 2>/dev/null; then',
    '    codesign -d --entitlements :- "$TARGET_APP" > "$ENT_PLIST" 2>/dev/null || rm -f "$ENT_PLIST"',
    '  fi',
    '  if [ -s "$ENT_PLIST" ]; then',
    '    LC_ALL=C tr -d \'\\000\' < "$ENT_PLIST" | LC_ALL=C awk \'',
    '      !found {',
    '        ix = index($0, "<?xml")',
    '        ip = index($0, "<plist")',
    '        if (ix > 0) { $0 = substr($0, ix); found = 1 }',
    '        else if (ip > 0) { $0 = substr($0, ip); found = 1 }',
    '        else next',
    '      }',
    '      { print }',
    '    \' > "${ENT_PLIST}.clean" && mv -f "${ENT_PLIST}.clean" "$ENT_PLIST" || rm -f "${ENT_PLIST}.clean" "$ENT_PLIST"',
    '    if [ -s "$ENT_PLIST" ] && command -v plutil >/dev/null 2>&1 && ! plutil -lint "$ENT_PLIST" >/dev/null 2>&1; then',
    '      rm -f "$ENT_PLIST"',
    '    fi',
    '  fi',
    'fi',
    '',
    'resign_target_app() {',
    '  if command -v codesign >/dev/null 2>&1; then',
    '    if [ -s "$ENT_PLIST" ] && grep -q \'<plist\' "$ENT_PLIST" 2>/dev/null; then',
    '      codesign --force --sign - --entitlements "$ENT_PLIST" "$TARGET_APP" >/dev/null 2>&1 || true',
    '    else',
    '      codesign --force --sign - "$TARGET_APP" >/dev/null 2>&1 || true',
    '    fi',
    '  fi',
    '}',
    '',
    'rollback() {',
    '  set +e',
    '  _reason="${1:-delta_patch_failed}"',
    '  _rb_fail=0',
    '  printf "%s\\n" "$_reason" > "$FAILURE_FILE"',
    '  if [ -f "$CREATED_LIST" ]; then',
    '    while IFS= read -r rel; do',
    '      if [ -n "$rel" ] && [ -e "$TARGET_APP/$rel" ]; then',
    '        rm -f "$TARGET_APP/$rel" || _rb_fail=1',
    '      fi',
    '    done < "$CREATED_LIST"',
    '  fi',
    '  if [ -f "$BACKED_LIST" ]; then',
    '    while IFS= read -r rel; do',
    '      if [ -n "$rel" ] && [ -f "$BACKUP_DIR/$rel" ]; then',
    '        mkdir -p "$(dirname "$TARGET_APP/$rel")" || _rb_fail=1',
    '        cp -p "$BACKUP_DIR/$rel" "$TARGET_APP/$rel" || _rb_fail=1',
    '      fi',
    '    done < "$BACKED_LIST"',
    '  fi',
    '  resign_target_app',
    '  if [ "$_rb_fail" -eq 0 ]; then',
    '    write_tx_meta "rolled_back" null',
    '  else',
    '    write_tx_meta "failed_rollback" null',
    '  fi',
    '  open -n "$TARGET_APP" --args "--update-failed=$_reason" >/dev/null 2>&1 || open -n "$TARGET_APP" >/dev/null 2>&1 || true',
    '  rm -f "$SELF_SCRIPT"',
    '  exit 1',
    '}',
    '',
    'assert_no_symlink() {',
    '  rel="$1"',
    '  cur="$TARGET_APP"',
    '  old_ifs="$IFS"',
    '  IFS="/"',
    '  set -f',
    '  for seg in $rel; do',
    '    cur="$cur/$seg"',
    '    if [ -L "$cur" ]; then',
    '      set +f',
    '      IFS="$old_ifs"',
    '      rollback "symlink_rejected"',
    '    fi',
    '  done',
    '  set +f',
    '  IFS="$old_ifs"',
    '}',
    '',
    'apply_file() {',
    '  rel="$1"',
    '  assert_no_symlink "$rel"',
    '  src="$STAGED_ROOT/$rel"',
    '  dest="$TARGET_APP/$rel"',
    '  bak="$BACKUP_DIR/$rel"',
    '  mkdir -p "$(dirname "$dest")" || rollback "mkdir_failed"',
    '  if [ -f "$dest" ]; then',
    '    mkdir -p "$(dirname "$bak")" || rollback "backup_mkdir_failed"',
    '    cp -p "$dest" "$bak" || rollback "backup_copy_failed"',
    '    bak_sha="$(sha256_file "$bak")"',
    '    printf "%s\\n" "$rel" >> "$BACKED_LIST"',
    '    append_restore_journal "$rel" true "$bak_sha"',
    '  else',
    '    printf "%s\\n" "$rel" >> "$CREATED_LIST"',
    '    append_restore_journal "$rel" false ""',
    '  fi',
    '  cp -p "$src" "$dest" || rollback "apply_copy_failed"',
    '}',
    '',
    'prune_file() {',
    '  rel="$1"',
    '  assert_no_symlink "$rel"',
    '  dest="$TARGET_APP/$rel"',
    '  bak="$BACKUP_DIR/$rel"',
    '  if [ -f "$dest" ]; then',
    '    mkdir -p "$(dirname "$bak")" || rollback "prune_mkdir_failed"',
    '    cp -p "$dest" "$bak" || rollback "prune_copy_failed"',
    '    bak_sha="$(sha256_file "$bak")"',
    '    printf "%s\\n" "$rel" >> "$BACKED_LIST"',
    '    append_restore_journal "$rel" true "$bak_sha"',
    '    rm -f "$dest" || rollback "prune_rm_failed"',
    '  fi',
    '}',
    '',
    changedLines || ':',
    obsoleteLines || ':',
    '',
    '# Refresh ad-hoc signature preserving extracted entitlements so Apple Silicon Gatekeeper/V8 JIT keeps running cleanly',
    'resign_target_app',
    '',
    'write_tx_meta "launching" null',
    'if ! open -n "$TARGET_APP" --args "--updated-from=$OLD_VER" "--swap-ready=$READY_FILE" "--cleanup-temp=$CLEANUP_TEMP" >/dev/null 2>&1; then',
    '  rollback "launch_failed"',
    'fi',
    '',
    '# Poll 3-factor renderer.ready confirmation (0.25s interval, default 480 steps = 120s)',
    'NEW_PID=""',
    'step=0',
    'while [ "$step" -lt "$READY_TIMEOUT_STEPS" ]; do',
    '  if [ -f "$READY_FILE" ]; then',
    '    write_tx_meta "committed" "${NEW_PID:-null}"',
    '    rm -f "$SELF_SCRIPT"',
    '    exit 0',
    '  fi',
    '  if [ -z "$NEW_PID" ]; then',
    '    NEW_PID="$(find_target_pid)"',
    '    if [ -n "$NEW_PID" ]; then',
    '      write_tx_meta "launching" "$NEW_PID"',
    '    fi',
    '  fi',
    '  if [ -n "$NEW_PID" ]; then',
    '    if ! kill -0 "$NEW_PID" 2>/dev/null; then',
    '      sleep 0.25',
    '      if [ -f "$READY_FILE" ]; then',
    '        write_tx_meta "committed" "$NEW_PID"',
    '        rm -f "$SELF_SCRIPT"',
    '        exit 0',
    '      fi',
    '      rollback "new_process_exited"',
    '    fi',
    '  elif [ "$step" -ge 60 ]; then',
    '    if [ -z "$(find_target_pid)" ]; then',
    '      rollback "launch_process_missing"',
    '    fi',
    '  fi',
    '  sleep 0.25',
    '  step=$((step + 1))',
    'done',
    '',
    '# Timeout: if still alive, NEVER kill — record timeout_running and preserve backup/journal for safe recovery',
    'ALIVE_PID="${NEW_PID:-$(find_target_pid)}"',
    'if [ -n "$ALIVE_PID" ] && kill -0 "$ALIVE_PID" 2>/dev/null; then',
    '  printf "timeout_running\\n" > "$FAILURE_FILE"',
    '  write_tx_meta "timeout_running" "$ALIVE_PID"',
    '  rm -f "$SELF_SCRIPT"',
    '  exit 2',
    'fi',
    'rollback "ready_timeout"',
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
  targetVersion?: string;
  cleanupTempDir: string;
  readyTimeoutSteps?: number;
}

/**
 * Pure POSIX `/bin/sh` + `ditto -x -k` transactional full `.app` atomic swap script for macOS:
 * - ZERO `sudo`, ZERO `osascript`, ZERO `/tmp` hardcoding (all staging under 0o700 `update-recovery/mac-zip-stage-<ts>/`)
 * - Validates `$TARGET_APP` ends with `.app` and `CFBundleIdentifier === com.aurune.player`
 * - Writes `tx-meta.json` & `restore.jsonl` before swapping for power-loss recovery parity
 * - Stages the verified `.app` onto the SAME volume beside `$TARGET_APP` before swapping (eliminates `EXDEV`)
 * - Atomically moves `$TARGET_APP` -> `$BAK_APP` and `$SAME_VOL_NEW` -> `$TARGET_APP`, rolling back on ANY failure
 * - Relaunches via `open -n "$TARGET_APP" --args --updated-from=... --swap-ready=... --cleanup-bak=... --cleanup-temp=...`
 * - Polls 3-factor `renderer.ready`; rolls back on crash/early exit; preserves `.bak` & `tx-meta.json` (`timeout_running`) on timeout
 */
export function buildMacFullZipSwapScript(opts: MacFullZipSwapOptions): string {
  if (!Number.isInteger(opts.oldPid) || opts.oldPid <= 0) {
    throw new Error('Invalid oldPid');
  }
  if (!opts.targetAppPath.endsWith('.app')) {
    throw new Error('Invalid macOS targetAppPath (must end with .app)');
  }
  const sameVolNewApp = `${opts.targetAppPath}.new-${opts.oldPid}`;
  const readyTimeoutSteps =
    typeof opts.readyTimeoutSteps === 'number' && Number.isInteger(opts.readyTimeoutSteps) && opts.readyTimeoutSteps > 0
      ? opts.readyTimeoutSteps
      : 480;

  return [
    '#!/bin/sh',
    'set -eu',
    '',
    `OLD_PID=${opts.oldPid}`,
    `TARGET_APP=${escapePosixSingleQuoted(opts.targetAppPath)}`,
    `TARGET_EXE=${escapePosixSingleQuoted(path.posix.join(opts.targetAppPath, 'Contents', 'MacOS', 'Aurune'))}`,
    `ZIP_PATH=${escapePosixSingleQuoted(opts.verifiedZipPath)}`,
    `STAGING_DIR=${escapePosixSingleQuoted(opts.stagingDir)}`,
    `SAME_VOL_NEW=${escapePosixSingleQuoted(sameVolNewApp)}`,
    `BAK_APP=${escapePosixSingleQuoted(opts.bakAppPath)}`,
    'TX_BACKUP_DIR="$BAK_APP"',
    `OLD_VER=${escapePosixSingleQuoted(opts.oldVersion)}`,
    `TARGET_VER=${opts.targetVersion ? escapePosixSingleQuoted(opts.targetVersion) : "''"}`,
    `CLEANUP_TEMP=${escapePosixSingleQuoted(opts.cleanupTempDir)}`,
    'TX_DIR="$CLEANUP_TEMP"',
    `TX_ID=${escapePosixSingleQuoted(path.posix.basename(opts.cleanupTempDir.replace(/\\/g, '/')))}`,
    'TX_MODE="full_zip"',
    'TX_META="$TX_DIR/tx-meta.json"',
    'JOURNAL="$TX_DIR/restore.jsonl"',
    'READY_FILE="$TX_DIR/renderer.ready"',
    'FAILURE_FILE="$TX_DIR/failure.txt"',
    `READY_TIMEOUT_STEPS=${readyTimeoutSteps}`,
    `BUNDLE_ID=${escapePosixSingleQuoted(AURUNE_MAC_BUNDLE_ID)}`,
    'SELF_SCRIPT="$0"',
    '',
    ...buildMacPosixJsonHelpers(),
    'TX_CREATED_AT="$(iso_now)"',
    '',
    'i=0',
    'while [ "$i" -lt 75 ]; do',
    '  if ! kill -0 "$OLD_PID" 2>/dev/null && [ -z "$(find_target_pid)" ]; then break; fi',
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
    'mkdir -p "$TX_DIR"',
    'rm -rf "$STAGING_DIR" "$SAME_VOL_NEW"',
    'rm -f "$READY_FILE" "$FAILURE_FILE"',
    ': > "$JOURNAL"',
    'write_tx_meta "applying" null',
    '',
    'rollback() {',
    '  set +e',
    '  _reason="${1:-full_zip_failed}"',
    '  _rb_fail=0',
    '  printf "%s\\n" "$_reason" > "$FAILURE_FILE"',
    '  rm -rf "$SAME_VOL_NEW"',
    '  if [ -d "$BAK_APP" ]; then',
    '    if [ -d "$TARGET_APP" ]; then',
    '      rm -rf "$TARGET_APP" || _rb_fail=1',
    '    fi',
    '    if [ ! -d "$TARGET_APP" ]; then',
    '      mv "$BAK_APP" "$TARGET_APP" || _rb_fail=1',
    '    fi',
    '  fi',
    '  rm -rf "$STAGING_DIR"',
    '  if [ "$_rb_fail" -eq 0 ]; then',
    '    write_tx_meta "rolled_back" null',
    '  else',
    '    write_tx_meta "failed_rollback" null',
    '  fi',
    '  open -n "$TARGET_APP" --args "--update-failed=$_reason" >/dev/null 2>&1 || open -n "$TARGET_APP" >/dev/null 2>&1 || true',
    '  rm -f "$SELF_SCRIPT"',
    '  exit 1',
    '}',
    '',
    'mkdir -p "$STAGING_DIR" || rollback "staging_mkdir_failed"',
    'ditto -x -k "$ZIP_PATH" "$STAGING_DIR" || rollback "extract_failed"',
    '',
    'NEW_APP="$STAGING_DIR/Aurune.app"',
    'if [ ! -d "$NEW_APP" ]; then',
    '  NEW_APP=$(find "$STAGING_DIR" -maxdepth 2 -name "*.app" -type d | head -n 1 || true)',
    'fi',
    'if [ -z "$NEW_APP" ] || [ ! -f "$NEW_APP/Contents/Info.plist" ] || [ ! -f "$NEW_APP/Contents/MacOS/Aurune" ]; then',
    '  rollback "invalid_bundle"',
    'fi',
    'NEW_ID=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$NEW_APP/Contents/Info.plist" 2>/dev/null || true)',
    'if [ "$NEW_ID" != "$BUNDLE_ID" ]; then',
    '  rollback "bundle_id_mismatch"',
    'fi',
    '',
    '# Record pre-swap fingerprint in restore.jsonl for power-loss recovery',
    'OLD_PLIST_SHA="$(sha256_file "$TARGET_APP/Contents/Info.plist")"',
    'append_restore_journal "Contents/Info.plist" true "$OLD_PLIST_SHA"',
    '',
    '# Stage onto the same volume as TARGET_APP first so final swap is atomic (prevents EXDEV cross-volume breaks!)',
    'ditto "$NEW_APP" "$SAME_VOL_NEW" || rollback "stage_copy_failed"',
    '',
    'if [ -d "$BAK_APP" ]; then',
    '  rm -rf "$BAK_APP" || rollback "cleanup_old_bak_failed"',
    'fi',
    'mv "$TARGET_APP" "$BAK_APP" || rollback "move_target_to_bak_failed"',
    'mv "$SAME_VOL_NEW" "$TARGET_APP" || rollback "move_new_to_target_failed"',
    '',
    'write_tx_meta "launching" null',
    'if ! open -n "$TARGET_APP" --args "--updated-from=$OLD_VER" "--swap-ready=$READY_FILE" "--cleanup-bak=$BAK_APP" "--cleanup-temp=$CLEANUP_TEMP" >/dev/null 2>&1; then',
    '  rollback "launch_failed"',
    'fi',
    '',
    '# Poll 3-factor renderer.ready confirmation (0.25s interval, default 480 steps = 120s)',
    'NEW_PID=""',
    'step=0',
    'while [ "$step" -lt "$READY_TIMEOUT_STEPS" ]; do',
    '  if [ -f "$READY_FILE" ]; then',
    '    write_tx_meta "committed" "${NEW_PID:-null}"',
    '    rm -f "$SELF_SCRIPT"',
    '    exit 0',
    '  fi',
    '  if [ -z "$NEW_PID" ]; then',
    '    NEW_PID="$(find_target_pid)"',
    '    if [ -n "$NEW_PID" ]; then',
    '      write_tx_meta "launching" "$NEW_PID"',
    '    fi',
    '  fi',
    '  if [ -n "$NEW_PID" ]; then',
    '    if ! kill -0 "$NEW_PID" 2>/dev/null; then',
    '      sleep 0.25',
    '      if [ -f "$READY_FILE" ]; then',
    '        write_tx_meta "committed" "$NEW_PID"',
    '        rm -f "$SELF_SCRIPT"',
    '        exit 0',
    '      fi',
    '      rollback "new_process_exited"',
    '    fi',
    '  elif [ "$step" -ge 60 ]; then',
    '    if [ -z "$(find_target_pid)" ]; then',
    '      rollback "launch_process_missing"',
    '    fi',
    '  fi',
    '  sleep 0.25',
    '  step=$((step + 1))',
    'done',
    '',
    '# Timeout: if new app stays alive, NEVER kill — mark timeout_running and keep .bak + tx-meta for recovery',
    'ALIVE_PID="${NEW_PID:-$(find_target_pid)}"',
    'if [ -n "$ALIVE_PID" ] && kill -0 "$ALIVE_PID" 2>/dev/null; then',
    '  printf "timeout_running\\n" > "$FAILURE_FILE"',
    '  write_tx_meta "timeout_running" "$ALIVE_PID"',
    '  rm -f "$SELF_SCRIPT"',
    '  exit 2',
    'fi',
    'rollback "ready_timeout"',
    '',
  ].join('\n');
}

export interface MacPendingRecoveryScriptOptions {
  oldPid: number;
  txDir: string;
  targetAppPath: string;
  backupDir: string;
  bakAppPath?: string;
}

/**
 * Pure POSIX `/bin/sh` detached recovery script for restoring an incomplete/timed-out macOS update transaction:
 * 1. Waits cleanly for `oldPid` and any live processes inside `targetAppPath` to exit (never force-kills unrelated apps).
 * 2. If a verified full `.app.bak` bundle exists (`CFBundleIdentifier === com.aurune.player`), atomically restores it.
 * 3. Otherwise replays `restore.jsonl` in reverse (deduplicated to earliest baseline) with `shasum -a 256` verification
 *    and re-signs `$TARGET_APP` preserving `preserved-entitlements.plist` when present.
 * 4. Marks `tx-meta.json` `state = "recovered"` and relaunches via `open -n "$TARGET_APP"`.
 */
export function buildMacPendingRecoveryScript(opts: MacPendingRecoveryScriptOptions): string {
  if (!Number.isInteger(opts.oldPid) || opts.oldPid <= 0) {
    throw new Error('Invalid oldPid');
  }
  if (!opts.targetAppPath.endsWith('.app')) {
    throw new Error('Invalid macOS targetAppPath (must end with .app)');
  }
  const bakApp = opts.bakAppPath !== undefined ? opts.bakAppPath : `${opts.targetAppPath}.bak`;

  return [
    '#!/bin/sh',
    'set -eu',
    '',
    `OLD_PID=${opts.oldPid}`,
    `TX_DIR=${escapePosixSingleQuoted(opts.txDir)}`,
    `TARGET_APP=${escapePosixSingleQuoted(opts.targetAppPath)}`,
    `TARGET_EXE=${escapePosixSingleQuoted(path.posix.join(opts.targetAppPath, 'Contents', 'MacOS', 'Aurune'))}`,
    `BACKUP_DIR=${escapePosixSingleQuoted(opts.backupDir)}`,
    `BAK_APP=${bakApp ? escapePosixSingleQuoted(bakApp) : "''"}`,
    `TX_ID=${escapePosixSingleQuoted(path.posix.basename(opts.txDir.replace(/\\/g, '/')))}`,
    'TX_MODE="unknown"',
    'TX_BACKUP_DIR="$BACKUP_DIR"',
    'OLD_VER=""',
    'TARGET_VER=""',
    'TX_META="$TX_DIR/tx-meta.json"',
    'JOURNAL="$TX_DIR/restore.jsonl"',
    'ENT_PLIST="$TX_DIR/preserved-entitlements.plist"',
    `BUNDLE_ID=${escapePosixSingleQuoted(AURUNE_MAC_BUNDLE_ID)}`,
    'SELF_SCRIPT="$0"',
    '',
    ...buildMacPosixJsonHelpers(),
    'TX_CREATED_AT="$(iso_now)"',
    '',
    '# Wait up to 20s for oldPid and target app processes to exit cleanly',
    'i=0',
    'while [ "$i" -lt 100 ]; do',
    '  if ! kill -0 "$OLD_PID" 2>/dev/null && [ -z "$(find_target_pid)" ]; then break; fi',
    '  sleep 0.2',
    '  i=$((i + 1))',
    'done',
    'sleep 0.3',
    '',
    'case "$TARGET_APP" in',
    '  *.app) ;;',
    '  *) rm -f "$SELF_SCRIPT"; exit 2 ;;',
    'esac',
    'if [ -L "$TARGET_APP" ]; then',
    '  rm -f "$SELF_SCRIPT"',
    '  exit 2',
    'fi',
    '',
    'umask 077',
    'FAILED=0',
    '',
    '# Priority 1: Full .app.bak atomic restore when explicitly provided, present & verified',
    'if [ -n "$BAK_APP" ] && [ -d "$BAK_APP" ] && [ -f "$BAK_APP/Contents/Info.plist" ]; then',
    '  BAK_ID=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$BAK_APP/Contents/Info.plist" 2>/dev/null || true)',
    '  if [ "$BAK_ID" = "$BUNDLE_ID" ]; then',
    '    BROKEN_APP="${TARGET_APP}.broken-$$"',
    '    rm -rf "$BROKEN_APP"',
    '    if [ -d "$TARGET_APP" ]; then',
    '      mv "$TARGET_APP" "$BROKEN_APP" || FAILED=1',
    '    fi',
    '    if [ "$FAILED" -eq 0 ]; then',
    '      if mv "$BAK_APP" "$TARGET_APP"; then',
    '        rm -rf "$BROKEN_APP"',
    '      else',
    '        [ -d "$BROKEN_APP" ] && [ ! -d "$TARGET_APP" ] && mv "$BROKEN_APP" "$TARGET_APP" || true',
    '        FAILED=1',
    '      fi',
    '    fi',
    '  else',
    '    FAILED=1',
    '  fi',
    'elif [ -f "$JOURNAL" ]; then',
    '  # Priority 2: Replay restore.jsonl in reverse (deduplicated to earliest pre-tx entry) with SHA-256 verification',
    '  # Use non-whitespace ASCII Unit Separator (0x1F) + "-" placeholder so POSIX IFS NEVER collapses empty fields!',
    '  has_symlink_in_rel() {',
    '    _rel="$1"',
    '    _cur="$TARGET_APP"',
    '    _old_ifs="$IFS"',
    '    IFS="/"',
    '    set -f',
    '    for _seg in $_rel; do',
    '      _cur="$_cur/$_seg"',
    '      if [ -L "$_cur" ]; then',
    '        set +f',
    '        IFS="$_old_ifs"',
    '        return 0',
    '      fi',
    '    done',
    '    set +f',
    '    IFS="$_old_ifs"',
    '    return 1',
    '  }',
    '  REPLAY_LIST="$TX_DIR/.recover-replay-$$.usv"',
    '  awk \'',
    '    {',
    '      line = $0',
    '      if (match(line, /"path":"([^"]+)"/)) {',
    '        p = substr(line, RSTART + 8, RLENGTH - 9)',
    '      } else next',
    '      if (p == "" || index(p, "..") > 0 || substr(p, 1, 1) == "/") next',
    '      k = tolower(p)',
    '      if (seen[k]) next',
    '      seen[k] = 1',
    '      ex = (index(line, "\\"existed\\":true") > 0) ? "1" : "0"',
    '      sha = "-"',
    '      if (match(line, /"backupSha256":"[0-9A-Fa-f]+"/)) {',
    '        cand = toupper(substr(line, RSTART + 16, RLENGTH - 17))',
    '        if (length(cand) == 64) sha = cand',
    '      }',
    '      n++',
    '      paths[n] = p; existed[n] = ex; shas[n] = sha',
    '    }',
    '    END {',
    '      for (j = n; j >= 1; j--) printf "%s\\037%s\\037%s\\n", existed[j], shas[j], paths[j]',
    '    }',
    '  \' "$JOURNAL" > "$REPLAY_LIST" || FAILED=1',
    '  if [ -f "$REPLAY_LIST" ]; then',
    '    US_SEP="$(printf "\\037")"',
    '    while IFS="$US_SEP" read -r rec_ex rec_sha rec_rel; do',
    '      [ -z "$rec_rel" ] && continue',
    '      if [ "$rec_sha" = "-" ]; then rec_sha=""; fi',
    '      if has_symlink_in_rel "$rec_rel"; then FAILED=1; continue; fi',
    '      dest="$TARGET_APP/$rec_rel"',
    '      if [ "$rec_ex" = "0" ]; then',
    '        if [ -e "$dest" ]; then',
    '          rm -f "$dest" || FAILED=1',
    '        fi',
    '      else',
    '        bak="$BACKUP_DIR/$rec_rel"',
    '        if [ ! -f "$bak" ] || [ -L "$bak" ]; then FAILED=1; continue; fi',
    '        bak_sha="$(sha256_file "$bak")"',
    '        if [ -n "$rec_sha" ] && [ "$bak_sha" != "$rec_sha" ]; then FAILED=1; continue; fi',
    '        mkdir -p "$(dirname "$dest")" || { FAILED=1; continue; }',
    '        tmp_dest="${dest}.recover-$$.tmp"',
    '        if cp -p "$bak" "$tmp_dest" && [ "$(sha256_file "$tmp_dest")" = "$bak_sha" ] && mv -f "$tmp_dest" "$dest"; then',
    '          if [ "$(sha256_file "$dest")" != "$bak_sha" ]; then FAILED=1; fi',
    '        else',
    '          rm -f "$tmp_dest"',
    '          FAILED=1',
    '        fi',
    '      fi',
    '    done < "$REPLAY_LIST"',
    '    rm -f "$REPLAY_LIST"',
    '  fi',
    '  if command -v codesign >/dev/null 2>&1; then',
    '    if [ -s "$ENT_PLIST" ] && grep -q \'<plist\' "$ENT_PLIST" 2>/dev/null; then',
    '      codesign --force --sign - --entitlements "$ENT_PLIST" "$TARGET_APP" >/dev/null 2>&1 || true',
    '    else',
    '      codesign --force --sign - "$TARGET_APP" >/dev/null 2>&1 || true',
    '    fi',
    '  fi',
    'else',
    '  FAILED=1',
    'fi',
    '',
    'if [ "$FAILED" -eq 0 ]; then',
    '  write_tx_meta "recovered" null',
    'else',
    '  write_tx_meta "failed_rollback" null',
    'fi',
    '',
    'if [ -d "$TARGET_APP" ]; then',
    '  open -n "$TARGET_APP" >/dev/null 2>&1 || true',
    'fi',
    'rm -f "$SELF_SCRIPT"',
    'if [ "$FAILED" -ne 0 ]; then exit 2; fi',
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

/**
 * Verified multi-strategy detached PowerShell launcher for Windows:
 * Uses an atomic `CreateNew` start-marker mutex (`<script>.ps1.started`) to confirm the script
 * ACTUALLY began executing before the Electron app exits, automatically defeating silent blocking
 * of `wscript.exe`/`.vbs` by antivirus suites (360 / 火绒 / Defender ASR) or enterprise policies!
 *
 * Strategy order:
 *   1) `wscript.exe //B //Nologo <vbs>` (zero console flash)
 *   2) `cmd.exe /c start "" /min powershell.exe ... -File <ps1>` (zero `.vbs` dependency)
 *   3) Direct `powershell.exe ... -File <ps1>` (last resort)
 */
export async function launchDetachedPowerShellScriptVerified(
  scriptContent: string,
  scriptPrefix: string
): Promise<string> {
  const rawFs = getRawFs();
  const nonce = `${Date.now()}-${process.pid}-${Math.floor(Math.random() * 100000)}`;
  const scriptPath = path.join(os.tmpdir(), `${scriptPrefix}-${nonce}.ps1`);
  const vbsPath = `${scriptPath}.vbs`;
  const markerPath = `${scriptPath}.started`;
  const markerLit = escapePsSingleQuoted(markerPath);
  const vbsLit = escapePsSingleQuoted(vbsPath);

  // Atomic OS-level CreateNew guard guarantees at most ONE launcher strategy ever runs the body!
  const instrumentedScript = [
    'try {',
    `  $__auruneLock = [System.IO.File]::Open(${markerLit}, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::Read)`,
    '  $__auruneLock.Close()',
    '} catch {',
    '  exit 0',
    '}',
    scriptContent,
    `Remove-Item -LiteralPath ${markerLit} -Force -ErrorAction SilentlyContinue`,
    `Remove-Item -LiteralPath ${vbsLit} -Force -ErrorAction SilentlyContinue`,
  ].join('\r\n');

  rawFs.writeFileSync(scriptPath, `\uFEFF${instrumentedScript}`, 'utf8');

  let markerObserved = false;
  const markerBase = path.basename(markerPath).toLowerCase();
  let dirWatcher: fs.FSWatcher | null = null;
  try {
    dirWatcher = fs.watch(path.dirname(markerPath), (_ev, filename) => {
      if (typeof filename === 'string' && filename.toLowerCase() === markerBase) {
        markerObserved = true;
      }
    });
    dirWatcher.on('error', () => {
      // non-fatal; polling loop remains active
    });
  } catch {
    dirWatcher = null;
  }

  const closeWatcher = () => {
    if (dirWatcher) {
      try {
        dirWatcher.close();
      } catch {
        // ignore
      }
      dirWatcher = null;
    }
  };

  const waitForMarker = async (timeoutMs: number): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (markerObserved || rawFs.existsSync(markerPath)) return true;
      await new Promise((r) => setTimeout(r, 25));
    }
    return markerObserved || rawFs.existsSync(markerPath);
  };

  // Strategy 1: wscript.exe hidden GUI host (zero black console flash)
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
    if (await waitForMarker(1500)) {
      closeWatcher();
      return scriptPath;
    }
  } catch {
    // Fall through to Strategy 2
  }

  try {
    rawFs.rmSync(vbsPath, { force: true });
  } catch {
    // ignore
  }

  // Strategy 2: Direct cmd.exe start /min powershell.exe (ZERO .vbs / wscript.exe dependency!)
  try {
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
    if (await waitForMarker(2000)) {
      closeWatcher();
      return scriptPath;
    }
  } catch {
    // Fall through to Strategy 3
  }

  // Strategy 3: Direct cmd.exe /c powershell.exe (zero .vbs, zero `start`, empirically verified on Win10/11 with spaces & CJK!)
  try {
    const direct = spawn(
      'cmd.exe',
      [
        '/c',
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
    direct.unref();
    if (await waitForMarker(2000)) {
      closeWatcher();
      return scriptPath;
    }
  } catch {
    // Fall through to error
  }

  closeWatcher();

  try {
    rawFs.rmSync(scriptPath, { force: true });
    rawFs.rmSync(vbsPath, { force: true });
    rawFs.rmSync(markerPath, { force: true });
  } catch {
    // ignore
  }
  throw new Error(
    'Windows 更新脚本启动器被安全软件或系统策略拦截，未能自动拉起安装程序；请暂时放行或手动运行已下载的安装包'
  );
}

export interface UpdatedFromLaunchArgs {
  updatedFrom: string | null;
  updateFailed: string | null;
  cleanupBak: string | null;
  cleanupTempDir: string | null;
}

export function parseUpdatedFromArgs(argv: string[]): UpdatedFromLaunchArgs {
  let updatedFrom: string | null = null;
  let updateFailed: string | null = null;
  let cleanupBak: string | null = null;
  let cleanupTempDir: string | null = null;

  for (const arg of argv) {
    if (arg.startsWith('--updated-from=')) {
      const val = arg.slice('--updated-from='.length).trim();
      if (val && /^[0-9A-Za-z._-]{1,40}$/.test(val)) updatedFrom = val;
    } else if (arg.startsWith('--update-failed=')) {
      const val = arg.slice('--update-failed='.length).trim();
      if (val && /^[0-9A-Za-z._-]{1,64}$/.test(val)) updateFailed = val;
    } else if (arg.startsWith('--cleanup-bak=')) {
      const val = arg.slice('--cleanup-bak='.length).trim();
      if (val && val.toLowerCase().endsWith('.bak')) cleanupBak = val;
    } else if (arg.startsWith('--cleanup-temp=')) {
      const val = arg.slice('--cleanup-temp='.length).trim();
      if (val) cleanupTempDir = val;
    }
  }
  return { updatedFrom, updateFailed, cleanupBak, cleanupTempDir };
}

const SWAP_STAGE_DIR_RE = /^(?:meloharbor|mac)-(zip-stage|patch-stage|delta-stage)-[0-9]+$/;

function normalizeRealPathKey(p: string): string {
  const rawFs = getRawFs();
  const resolved = path.resolve(p);
  try {
    const real =
      typeof rawFs.realpathSync.native === 'function'
        ? rawFs.realpathSync.native(resolved)
        : rawFs.realpathSync(resolved);
    return process.platform === 'win32' ? real.toLowerCase() : real;
  } catch {
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  }
}

/**
 * Strictly validates an untrusted `--swap-ready=` / `AURUNE_SWAP_READY` marker path before writing `renderer.ready`:
 * - Basename MUST be exact `renderer.ready` (no `..` or NUL bytes)
 * - Parent stage dir MUST match `^(meloharbor|mac)-(zip-stage|patch-stage|delta-stage)-[0-9]+$`
 * - Parent stage dir MUST already exist as a real non-symlink directory (`lstatSync().isDirectory() && !isSymbolicLink()`)
 * - Resolved realpath of the stage dir MUST lie strictly inside one of `allowedParentDirs` (blocks symlink escape!)
 */
export function validateSwapReadyMarkerPath(
  rawMarkerPath: string | null | undefined,
  allowedParentDirs: Array<string | null | undefined>
): string | null {
  const raw = String(rawMarkerPath ?? '').trim();
  if (!raw || raw.includes('\0') || /(^|[\\/])\.\.([\\/]|$)/.test(raw)) {
    return null;
  }
  if (path.basename(raw) !== 'renderer.ready') {
    return null;
  }
  const rawFs = getRawFs();
  const resolvedMarker = path.resolve(raw);
  const stageDirPath = path.dirname(resolvedMarker);
  const stageDirName = path.basename(stageDirPath);
  if (!SWAP_STAGE_DIR_RE.test(stageDirName)) {
    return null;
  }
  let stageLstat: fs.Stats;
  try {
    stageLstat = rawFs.lstatSync(stageDirPath);
  } catch {
    return null;
  }
  if (stageLstat.isSymbolicLink() || !stageLstat.isDirectory()) {
    return null;
  }
  const realStageDir =
    typeof rawFs.realpathSync.native === 'function'
      ? rawFs.realpathSync.native(stageDirPath)
      : rawFs.realpathSync(stageDirPath);
  const realStageKey = process.platform === 'win32' ? realStageDir.toLowerCase() : realStageDir;
  const realParentKey = normalizeRealPathKey(path.dirname(realStageDir));

  const allowedParentKeys = new Set(
    allowedParentDirs
      .filter((d): d is string => Boolean(d && d.trim()))
      .map((d) => normalizeRealPathKey(d))
  );
  if (!allowedParentKeys.has(realParentKey)) {
    return null;
  }
  const insideAllowed = Array.from(allowedParentKeys).some((parentKey) =>
    realStageKey.startsWith(parentKey + path.sep)
  );
  if (!insideAllowed) {
    return null;
  }
  return path.join(realStageDir, 'renderer.ready');
}

/**
 * Safely removes post-update .bak files, staging temp directories, and old cached installers.
 * Security guards:
 * - Refuses symlinks on both `cleanupBak` and `cleanupTempDir`
 * - When `allowedBakPaths` is supplied, ONLY deletes `cleanupBak` if it matches an explicit app `.bak` target
 * - ONLY deletes `cleanupTempDir` if its realpath resolves strictly inside `os.tmpdir()`, `updatesCacheDir`, or `allowedTempRoots`
 */
export function cleanupPostUpdateArtifacts(opts: {
  updatesCacheDir?: string | null;
  allowedTempRoots?: Array<string | null | undefined>;
  allowedBakPaths?: Array<string | null | undefined>;
  cleanupBak?: string | null;
  cleanupTempDir?: string | null;
}): void {
  const rawFs = getRawFs();
  if (opts.cleanupBak && opts.cleanupBak.toLowerCase().endsWith('.bak')) {
    try {
      const resolvedBak = path.resolve(opts.cleanupBak);
      const allowedBaks = (opts.allowedBakPaths ?? []).filter((p): p is string => Boolean(p && p.trim()));
      let bakAllowed = true;
      if (allowedBaks.length > 0) {
        const bakKey = normalizeRealPathKey(resolvedBak);
        bakAllowed = allowedBaks.some((allowed) => normalizeRealPathKey(allowed) === bakKey);
      }
      if (bakAllowed && rawFs.existsSync(resolvedBak)) {
        const lst = rawFs.lstatSync(resolvedBak);
        if (!lst.isSymbolicLink()) {
          rawFs.rmSync(resolvedBak, { recursive: true, force: true });
        }
      }
    } catch {
      // Ignore if still locked; will clean next run
    }
  }
  if (opts.cleanupTempDir) {
    try {
      const resolvedTemp = path.resolve(opts.cleanupTempDir);
      if (rawFs.existsSync(resolvedTemp)) {
        const lst = rawFs.lstatSync(resolvedTemp);
        if (!lst.isSymbolicLink()) {
          const tempKey = normalizeRealPathKey(resolvedTemp);
          const allowedRootKeys = [
            normalizeRealPathKey(os.tmpdir()),
            ...(opts.updatesCacheDir ? [normalizeRealPathKey(opts.updatesCacheDir)] : []),
            ...(opts.allowedTempRoots ?? [])
              .filter((r): r is string => Boolean(r && r.trim()))
              .map((r) => normalizeRealPathKey(r)),
          ];
          const isInsideAllowed = allowedRootKeys.some((rootKey) =>
            tempKey.startsWith(rootKey + path.sep)
          );
          // Safety guard: ONLY delete real non-symlink temp dirs inside OS temp or our own allowed updates/recovery roots!
          if (isInsideAllowed) {
            rawFs.rmSync(resolvedTemp, { recursive: true, force: true });
          }
        }
      }
    } catch {
      // ignore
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
