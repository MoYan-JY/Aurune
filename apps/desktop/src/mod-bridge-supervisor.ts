// SPDX-License-Identifier: GPL-3.0-only
// Copyright © 2026 · 作者：MoYan

import crypto from 'node:crypto';
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type {
  MeloModItem,
  ModCompanionBridgeStatus,
  ModManagedRuntimeInfo,
  ModRecommendedRuntimeOffer,
  ModRuntimeInstallProgress,
} from '@meloharbor/shared';
import type { MeloModManager } from './melomod-loader.js';

export interface PythonRuntimeCmd {
  bin: string;
  prefixArgs: string[];
  versionTuple?: [number, number, number];
}

export type PythonRuntimeSource = 'host' | 'custom' | 'managed';

/** The parts of `ModRuntimeManager` that the supervisor needs. */
export interface ManagedRuntimeResolver {
  getCustomExecutablePath(runtime: 'python'): string | null;
  findInstalledRuntime(runtime: 'python', versionRange?: string): ModManagedRuntimeInfo | null;
  resolveBestOffer(runtime: 'python', versionRange?: string): ModRecommendedRuntimeOffer | null;
  refreshCatalog(): Promise<boolean>;
}

interface RunningBridgeEntry {
  modId: string;
  displayName: string;
  port: number;
  scriptPath: string;
  scriptSha256: string;
  companionContentSha256: string;
  installedAt: string;
  instanceId: string;
  marker: string;
  token: string;
  spawnedAtMs: number;
  osCreateTime?: string;
  child: ChildProcess;
  stopping: boolean;
  generation: number;
}

export interface PersistedBridgePidRecord {
  pid: number;
  modId: string;
  port: number;
  scriptPath: string;
  instanceId: string;
  marker: string;
  spawnedAtMs: number;
  osCreateTime?: string;
}

export interface OsProcessIdentity {
  alive: boolean;
  commandLine: string;
  createTime?: string;
}

export interface HealthProbeResult {
  ok: boolean;
  statusCode: number;
  body: string;
  json?: Record<string, unknown> | null;
}

// Strictly accept bare PyPI package names OR exact PEP-440 pinned versions `pkg==1.2.3` (A05)
const SAFE_PIP_SPEC_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,48}(?:==[0-9]+(?:\.[0-9A-Za-z]+){0,4})?$/;
const SAFE_PY_MODULE_RE = /^[a-zA-Z_][a-zA-Z0-9_.]{0,48}$/;
const MAX_BRIDGE_LOG_LINES = 40;
const MAX_HEALTH_RESPONSE_BYTES = 16 * 1024;

// A01: Minimal OS runtime allowlist — NEVER spread `...process.env` or inherit host PYTHONPATH / secrets!
export const ALLOWED_HOST_ENV_KEYS = [
  'PATH',
  'Path',
  'PATHEXT',
  'SYSTEMROOT',
  'SystemRoot',
  'WINDIR',
  'COMSPEC',
  'ComSpec',
  'SYSTEMDRIVE',
  'SystemDrive',
  'TEMP',
  'TMP',
  'TMPDIR',
  'LOCALAPPDATA',
  'APPDATA',
  'USERPROFILE',
  'HOME',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'REQUESTS_CA_BUNDLE',
  'CURL_CA_BUNDLE',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
] as const;

/**
 * Returns ordered macOS Python 3 candidates, prioritizing Homebrew, python.org, pyenv, and MacPorts.
 * Only appends Apple's `/usr/bin/python3` stub when `hasXcodeClt` is true (`xcode-select -p` === 0)
 * so Macs without Xcode Command Line Tools NEVER pop up Apple's modal CLT installer dialog!
 */
export function getMacPythonCandidates(opts?: {
  homeDir?: string;
  hasXcodeClt?: boolean;
  includeBareFallback?: boolean;
  extraPathEnv?: string;
  existsSync?: (p: string) => boolean;
}): PythonRuntimeCmd[] {
  let homeDir = opts?.homeDir ?? process.env.HOME ?? '';
  if (!homeDir) {
    try {
      homeDir = os.homedir() || '';
    } catch {
      homeDir = '';
    }
  }
  const candidates: PythonRuntimeCmd[] = [
    { bin: '/opt/homebrew/bin/python3', prefixArgs: [] },
    { bin: '/usr/local/bin/python3', prefixArgs: [] },
    { bin: '/Library/Frameworks/Python.framework/Versions/Current/bin/python3', prefixArgs: [] },
  ];
  if (homeDir) {
    candidates.push({ bin: path.posix.join(homeDir.replace(/\\/g, '/'), '.pyenv', 'shims', 'python3'), prefixArgs: [] });
  }
  candidates.push({ bin: '/opt/local/bin/python3', prefixArgs: [] });

  // Scan explicit non-`/usr/bin` PATH directories (e.g. conda/asdf/mise/custom) WITHOUT ever touching Apple's `/usr/bin/python3` CLT shim!
  if (opts?.extraPathEnv) {
    const seen = new Set(candidates.map((c) => c.bin));
    for (const rawDir of opts.extraPathEnv.split(':')) {
      const dir = rawDir.trim().replace(/\/+$/, '');
      if (!dir || !dir.startsWith('/') || dir === '/usr/bin' || dir === '/bin' || dir === '/usr/sbin' || dir === '/sbin') {
        continue;
      }
      const bin = path.posix.join(dir, 'python3');
      if (!seen.has(bin)) {
        seen.add(bin);
        candidates.push({ bin, prefixArgs: [] });
      }
    }
  }

  if (opts?.hasXcodeClt) {
    candidates.push({ bin: '/usr/bin/python3', prefixArgs: [] });
  }
  const filtered = opts?.existsSync ? candidates.filter((c) => opts.existsSync!(c.bin)) : candidates;
  if (opts?.includeBareFallback) {
    filtered.push({ bin: 'python3', prefixArgs: [] });
  }
  return filtered;
}

/**
 * Detects Microsoft Store's zero-byte WindowsApps Python execution alias stub,
 * which prints a Store redirect prompt instead of running a real Python interpreter.
 */
export function isWindowsStorePythonStub(filePath: string): boolean {
  const norm = String(filePath || '').trim().replace(/\//g, '\\').toLowerCase();
  return norm.includes('\\microsoft\\windowsapps\\') && /python\d*(?:\.\d+)?\.exe$/.test(norm);
}

/**
 * Extracts concrete `python.exe` paths from Windows Python Launcher `py -0p` output
 * (supports both `-V:3.12 * C:\...\python.exe` and legacy `-3.12-64 * C:\...\python.exe`).
 */
export function parseWindowsPyLauncherList(output: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = line.match(/([A-Za-z]:\\[^\r\n]*?python(?:3(?:\.\d+)?)?\.exe)\s*$/i);
    if (!m) continue;
    const exe = m[1].trim().replace(/^"+|"+$/g, '');
    const key = exe.toLowerCase();
    if (!exe || isWindowsStorePythonStub(exe) || seen.has(key)) continue;
    seen.add(key);
    out.push(exe);
  }
  return out;
}

/**
 * Extracts installed `python.exe` paths from Windows Registry `reg query ...\PythonCore /s` output.
 * Supports both `ExecutablePath` values and `InstallPath` `(Default)` directory entries.
 */
export function parseWindowsPythonRegistryOutput(output: string): string[] {
  const entries: Array<{ exe: string; minor: number; is32Bit: boolean }> = [];
  const seen = new Set<string>();
  let inInstallPathKey = false;
  let currentMinor = 0;
  let currentIs32Bit = false;

  const pushExe = (rawPath: string) => {
    const exe = rawPath.trim().replace(/^"+|"+$/g, '');
    if (!exe || !/\.exe$/i.test(exe) || isWindowsStorePythonStub(exe)) return;
    const key = exe.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ exe, minor: currentMinor, is32Bit: currentIs32Bit });
  };

  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^HKEY_/i.test(line)) {
      const m = line.match(/\\PythonCore\\3\.(\d{1,2})(-32)?\\InstallPath$/i);
      inInstallPathKey = Boolean(m);
      currentMinor = m ? Number(m[1]) : 0;
      currentIs32Bit = Boolean(m?.[2]) || /\\WOW6432Node\\/i.test(line);
      continue;
    }
    if (!inInstallPathKey) continue;
    const exeMatch = line.match(/^ExecutablePath\s+REG_(?:EXPAND_)?SZ\s+(.+)$/i);
    if (exeMatch) {
      pushExe(exeMatch[1]);
      continue;
    }
    const defMatch = line.match(/^\(Default\)\s+REG_(?:EXPAND_)?SZ\s+(.+)$/i);
    if (defMatch) {
      const dir = defMatch[1].trim().replace(/^"+|"+$/g, '');
      if (dir) {
        pushExe(/\.exe$/i.test(dir) ? dir : path.win32.join(dir, 'python.exe'));
      }
    }
  }

  entries.sort((a, b) => {
    if (a.is32Bit !== b.is32Bit) return a.is32Bit ? 1 : -1;
    return b.minor - a.minor;
  });
  return entries.map((e) => e.exe);
}

function parseWindowsPythonDirMinor(dirName: string): { minor: number; is32Bit: boolean } | null {
  const m = dirName.match(/^Python3(\d{1,2})(?:-(32|64|arm64))?$/i);
  if (!m) return null;
  return { minor: Number(m[1]), is32Bit: m[2] === '32' };
}

/**
 * Returns ordered Windows Python 3 candidates, discovering real interpreters even when
 * "Add Python to PATH" was unchecked or Python was installed after Aurune already started.
 * Filters out Microsoft Store `WindowsApps` fake alias stubs.
 */
export function getWindowsPythonCandidates(opts?: {
  pathEnv?: string;
  localAppData?: string;
  userProfile?: string;
  programFiles?: string;
  programFilesX86?: string;
  programData?: string;
  systemRoot?: string;
  systemDrive?: string;
  registryPaths?: string[];
  pyLauncherPaths?: string[];
  includeBareFallback?: boolean;
  existsSync?: (p: string) => boolean;
  readdirSync?: (p: string) => string[];
}): PythonRuntimeCmd[] {
  const candidates: PythonRuntimeCmd[] = [];
  const seen = new Set<string>();
  const exists = opts?.existsSync;

  const pushCand = (bin: string, prefixArgs: string[] = [], requireExists = true) => {
    const cleanBin = String(bin || '').trim();
    if (!cleanBin || isWindowsStorePythonStub(cleanBin)) return;
    const isAbs = /^[A-Za-z]:[\\/]/.test(cleanBin) || cleanBin.startsWith('\\\\');
    if (requireExists && isAbs && exists && !exists(cleanBin)) return;
    const key = `${cleanBin.toLowerCase()}|${prefixArgs.join(' ')}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ bin: cleanBin, prefixArgs });
  };

  // 1. Real non-WindowsApps `python.exe` directories already on PATH
  if (opts?.pathEnv) {
    for (const rawDir of opts.pathEnv.split(';')) {
      const dir = rawDir.trim().replace(/^"+|"+$/g, '').replace(/[\\/]+$/, '');
      if (!dir || dir.toLowerCase().includes('\\microsoft\\windowsapps')) continue;
      pushCand(path.win32.join(dir, 'python.exe'));
      pushCand(path.win32.join(dir, 'python3.exe'));
    }
  }

  // 2. Interpreters reported by Windows Python Launcher (`py -0p`)
  for (const p of opts?.pyLauncherPaths ?? []) {
    pushCand(p);
  }

  // 3. Interpreters registered in Windows Registry (HKCU/HKLM PythonCore)
  for (const p of opts?.registryPaths ?? []) {
    pushCand(p);
  }

  // 4. Standard python.org per-user & system install roots (newest 64-bit Python 3.x first)
  const scanPythonRoot = (rootDir?: string) => {
    const root = String(rootDir || '').trim();
    if (!root) return;
    if (opts?.readdirSync) {
      let names: string[] = [];
      try {
        names = opts.readdirSync(root);
      } catch {
        names = [];
      }
      const matched = names
        .map((name) => ({ name, info: parseWindowsPythonDirMinor(name) }))
        .filter((x): x is { name: string; info: { minor: number; is32Bit: boolean } } => Boolean(x.info))
        .sort((a, b) => {
          if (a.info.is32Bit !== b.info.is32Bit) return a.info.is32Bit ? 1 : -1;
          return b.info.minor - a.info.minor;
        });
      for (const item of matched) {
        pushCand(path.win32.join(root, item.name, 'python.exe'));
      }
      return;
    }
    for (const ver of ['Python314', 'Python313', 'Python312', 'Python311', 'Python310', 'Python39']) {
      pushCand(path.win32.join(root, ver, 'python.exe'));
    }
  };

  const localAppData = opts?.localAppData || '';
  const userProfile = opts?.userProfile || '';
  const programFiles = opts?.programFiles || '';
  const programFilesX86 = opts?.programFilesX86 || '';
  const programData = opts?.programData || '';
  const systemRoot = opts?.systemRoot || '';
  const systemDrive = opts?.systemDrive || 'C:';

  if (localAppData) {
    scanPythonRoot(path.win32.join(localAppData, 'Programs', 'Python'));
  }
  scanPythonRoot(programFiles);
  scanPythonRoot(programFilesX86);
  scanPythonRoot(`${systemDrive.replace(/[\\/]+$/, '')}\\`);

  // 5. Common Python managers on Windows (uv, pyenv-win, Scoop, Miniconda/Anaconda)
  if (localAppData && opts?.readdirSync) {
    const uvPyDir = path.win32.join(localAppData, 'uv', 'python');
    try {
      const uvDirs = opts.readdirSync(uvPyDir)
        .filter((n) => /^cpython-3\.\d+/i.test(n))
        .sort()
        .reverse();
      for (const d of uvDirs) {
        pushCand(path.win32.join(uvPyDir, d, 'python.exe'));
      }
    } catch {
      // ignore missing uv dir
    }
  }
  if (userProfile) {
    if (opts?.readdirSync) {
      const pyenvDir = path.win32.join(userProfile, '.pyenv', 'pyenv-win', 'versions');
      try {
        const pyenvDirs = opts.readdirSync(pyenvDir)
          .filter((n) => /^3\.\d+/.test(n))
          .sort()
          .reverse();
        for (const d of pyenvDirs) {
          pushCand(path.win32.join(pyenvDir, d, 'python.exe'));
        }
      } catch {
        // ignore missing pyenv-win
      }
    }
    pushCand(path.win32.join(userProfile, 'scoop', 'apps', 'python', 'current', 'python.exe'));
    pushCand(path.win32.join(userProfile, 'miniconda3', 'python.exe'));
    pushCand(path.win32.join(userProfile, 'anaconda3', 'python.exe'));
  }
  if (localAppData) {
    pushCand(path.win32.join(localAppData, 'miniconda3', 'python.exe'));
    pushCand(path.win32.join(localAppData, 'anaconda3', 'python.exe'));
  }
  if (programData) {
    pushCand(path.win32.join(programData, 'miniconda3', 'python.exe'));
    pushCand(path.win32.join(programData, 'anaconda3', 'python.exe'));
  }

  // 6. Absolute Python Launcher (`py.exe -3`) locations
  if (systemRoot) {
    pushCand(path.win32.join(systemRoot, 'py.exe'), ['-3']);
  }
  if (localAppData) {
    pushCand(path.win32.join(localAppData, 'Programs', 'Python', 'Launcher', 'py.exe'), ['-3']);
  }

  // 7. Bare PATH fallbacks
  if (opts?.includeBareFallback !== false) {
    pushCand('python', [], false);
    pushCand('py', ['-3'], false);
    pushCand('python3', [], false);
  }

  return candidates;
}

/**
 * Detects Homebrew Python 3.12+ / Debian PEP 668 `externally-managed-environment` pip errors
 * so isolated `--target <stagingDepsDir>` installs can safely retry with `--break-system-packages`.
 */
export function isPep668ExternallyManagedError(output: string): boolean {
  return /externally-managed-environment|PEP\s*668/i.test(String(output || ''));
}

function computeFileSha256(filePath: string): string {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch {
    return '';
  }
}

function sanitizeLogLine(raw: string, token?: string): string {
  let line = raw.trim();
  if (token && token.length >= 8) {
    line = line.split(token).join('[REDACTED]');
  }
  line = line.replace(/(Bearer\s+|Authorization:\s*|token[=:]\s*|api[_-]?key[=:]\s*)([^\s&"';,]+)/gi, '$1[REDACTED]');
  return line.slice(0, 320);
}

function writeFileAtomicSync(targetPath: string, data: string, mode = 0o600): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 });
  const tmp = `${targetPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, data, { encoding: 'utf8', mode });
    fs.renameSync(tmp, targetPath);
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(targetPath, mode);
      } catch {
        // non-fatal
      }
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
    throw err;
  }
}

export function buildAllowlistedHostEnv(platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const key of ALLOWED_HOST_ENV_KEYS) {
    const val = process.env[key];
    if (typeof val === 'string' && val.length > 0) {
      clean[key] = val;
    }
  }
  if (platform === 'darwin') {
    const parts = (clean.PATH || '/usr/bin:/bin:/usr/sbin:/sbin').split(':').filter(Boolean);
    for (const extraDir of ['/opt/homebrew/bin', '/usr/local/bin']) {
      if (!parts.includes(extraDir)) {
        parts.push(extraDir);
      }
    }
    clean.PATH = parts.join(':');
  }
  return clean;
}

function execFileAsync(
  file: string,
  args: string[],
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv; cwd?: string } = {}
): Promise<{ ok: boolean; stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        windowsHide: true,
        timeout: options.timeoutMs ?? 15000,
        maxBuffer: 1024 * 1024,
        env: options.env ?? buildAllowlistedHostEnv(),
        cwd: options.cwd,
      },
      (err, stdout, stderr) => {
        if (err) {
          const code =
            typeof (err as { code?: unknown }).code === 'number'
              ? Number((err as { code?: number }).code)
              : null;
          resolve({
            ok: false,
            stdout: String(stdout || ''),
            stderr: String(stderr || err.message || ''),
            code,
          });
          return;
        }
        resolve({
          ok: true,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          code: 0,
        });
      }
    );
  });
}

/**
 * Bounded loopback health probe (A03):
 * - Enforces total deadline across connect + headers + body
 * - Enforces hard 16 KB response cap (destroys oversized responses)
 * - Sends `X-Aurune-Nonce` header + `?aurune_nonce=` query param for HMAC identity handshake
 */
export function probeLoopbackHealth(
  port: number,
  healthPath: string,
  timeoutMs = 1500,
  nonce?: string
): Promise<HealthProbeResult> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (res: HealthProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      resolve(res);
    };

    const basePath = healthPath.startsWith('/') ? healthPath : `/${healthPath}`;
    const fullPath = nonce
      ? `${basePath}${basePath.includes('?') ? '&' : '?'}aurune_nonce=${encodeURIComponent(nonce)}`
      : basePath;

    const req = http.get(
      {
        hostname: '127.0.0.1',
        port,
        path: fullPath,
        headers: nonce ? { 'X-Aurune-Nonce': nonce } : undefined,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.byteLength;
          if (totalBytes > MAX_HEALTH_RESPONSE_BYTES) {
            res.destroy();
            done({ ok: false, statusCode: 0, body: '', json: null });
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          const code = res.statusCode ?? 0;
          let json: Record<string, unknown> | null = null;
          try {
            const parsed = JSON.parse(body);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              json = parsed as Record<string, unknown>;
            }
          } catch {
            json = null;
          }
          done({ ok: code >= 200 && code < 300, statusCode: code, body, json });
        });
        res.on('error', () => {
          done({ ok: false, statusCode: 0, body: '', json: null });
        });
      }
    );

    const hardTimer = setTimeout(() => {
      req.destroy();
      done({ ok: false, statusCode: 0, body: '', json: null });
    }, Math.max(300, timeoutMs));

    req.on('timeout', () => {
      req.destroy();
      done({ ok: false, statusCode: 0, body: '', json: null });
    });
    req.on('error', () => {
      done({ ok: false, statusCode: 0, body: '', json: null });
    });
  });
}

export function computeBridgeHandshakeHmac(token: string, nonce: string): string {
  return crypto.createHmac('sha256', token).update(nonce).digest('hex');
}

/**
 * Verifies authenticated companion service identity (A03):
 * Rejects arbitrary unrelated HTTP 200 servers, wrong Mod IDs, wrong protocol versions, or wrong session HMAC!
 */
export function verifyManagedHealthHandshake(
  probe: HealthProbeResult,
  expected: { modId: string; instanceId: string; token: string; nonce: string }
): { verified: boolean; reason?: string } {
  if (!probe.ok) return { verified: false, reason: `HTTP ${probe.statusCode || 'unreachable'}` };
  const j = probe.json;
  if (!j || j.ok !== true) {
    return { verified: false, reason: '健康检查响应缺少有效 JSON { ok: true }' };
  }
  const protoVer = Number(j.auruneBridgeProtocol ?? 0);
  if (!Number.isFinite(protoVer) || protoVer < 2) {
    return { verified: false, reason: '健康检查缺少 auruneBridgeProtocol >= 2 身份协议声明' };
  }
  if (String(j.modId || '') !== expected.modId) {
    return { verified: false, reason: `健康检查 Mod ID 不匹配（收到 ${String(j.modId || '空')}）` };
  }
  if (String(j.instanceId || '') !== expected.instanceId) {
    return { verified: false, reason: '健康检查 instanceId 不匹配（非当前托管实例）' };
  }
  const receivedHmac = String(j.handshake || '').trim().toLowerCase();
  const expectedHmac = computeBridgeHandshakeHmac(expected.token, expected.nonce).toLowerCase();
  if (receivedHmac.length !== expectedHmac.length) {
    return { verified: false, reason: '健康检查 HMAC 会话握手签名缺失或长度不匹配' };
  }
  const okHmac = crypto.timingSafeEqual(Buffer.from(receivedHmac, 'utf8'), Buffer.from(expectedHmac, 'utf8'));
  if (!okHmac) {
    return { verified: false, reason: '健康检查 HMAC 会话握手签名验证失败' };
  }
  return { verified: true };
}

export function isLoopbackPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', () => {
      resolve(false);
    });
    srv.once('listening', () => {
      srv.close(() => resolve(true));
    });
    try {
      srv.listen(port, '127.0.0.1');
    } catch {
      resolve(false);
    }
  });
}

/**
 * Queries real OS process identity (command line + creation time) for orphan safety verification (A02).
 * NEVER relies solely on PID or generic "python" executable name!
 */
export function queryOsProcessIdentity(pid: number): OsProcessIdentity {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) {
    return { alive: false, commandLine: '' };
  }
  try {
    process.kill(pid, 0);
  } catch {
    return { alive: false, commandLine: '' };
  }
  try {
    if (process.platform === 'win32') {
      const psScript =
        `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue; ` +
        `if ($p) { Write-Output ($p.CreationDate.ToUniversalTime().ToString("o") + "|||" + $p.CommandLine) }`;
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        {
          windowsHide: true,
          encoding: 'utf8',
          timeout: 3500,
        }
      ).trim();
      if (!out) return { alive: false, commandLine: '' };
      const sep = out.indexOf('|||');
      if (sep < 0) return { alive: true, commandLine: out };
      return {
        alive: true,
        createTime: out.slice(0, sep).trim(),
        commandLine: out.slice(sep + 3).trim(),
      };
    }
    const lstart = execFileSync('ps', ['-p', String(pid), '-o', 'lstart='], {
      encoding: 'utf8',
      timeout: 2000,
    }).trim();
    const args = execFileSync('ps', ['-p', String(pid), '-o', 'args='], {
      encoding: 'utf8',
      timeout: 2000,
    }).trim();
    if (!args) return { alive: false, commandLine: '' };
    return {
      alive: true,
      createTime: lstart || undefined,
      commandLine: args,
    };
  } catch {
    // If OS inspection fails, return empty commandLine so caller refuses to kill an unverified PID!
    return { alive: true, commandLine: '' };
  }
}

/**
 * Strictly checks whether a live OS process matches the persisted Aurune companion marker & creation time (A02).
 */
export function matchesPersistedCompanionIdentity(
  rec: PersistedBridgePidRecord,
  live: OsProcessIdentity
): boolean {
  if (!live.alive || !live.commandLine) return false;
  if (!rec.marker || !rec.marker.startsWith('aurune-companion:')) return false;
  if (!live.commandLine.includes(rec.marker)) return false;
  if (rec.osCreateTime && live.createTime && rec.osCreateTime !== live.createTime) {
    return false;
  }
  return true;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killPidTreeVerified(
  pid: number,
  sync = false,
  verifyRecord?: PersistedBridgePidRecord,
  queryIdentity: (p: number) => OsProcessIdentity = queryOsProcessIdentity
): void {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return;
  if (verifyRecord) {
    const live = queryIdentity(pid);
    if (!matchesPersistedCompanionIdentity(verifyRecord, live)) {
      return;
    }
  }
  if (process.platform === 'win32') {
    try {
      if (sync) {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
          timeout: 3000,
        });
      } else {
        execFile(
          'taskkill',
          ['/PID', String(pid), '/T', '/F'],
          { windowsHide: true, timeout: 3000 },
          () => {
            // ignore
          }
        );
      }
    } catch {
      try {
        process.kill(pid);
      } catch {
        // ignore
      }
    }
    return;
  }
  // macOS / Linux: kill process group (-pid) first since spawned with detached: true
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // ignore
    }
  }
  if (!sync) {
    setTimeout(() => {
      // A02: Re-verify OS identity before delayed SIGKILL escalation to prevent PID-reuse wrong kills!
      if (verifyRecord) {
        const liveNow = queryIdentity(pid);
        if (!matchesPersistedCompanionIdentity(verifyRecord, liveNow)) {
          return;
        }
      }
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // ignore
        }
      }
    }, 1200);
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // ignore
      }
    }
  }
}

function killChildTree(child: ChildProcess, sync = false, verifyRecord?: PersistedBridgePidRecord): void {
  // Never signal a PID once our ChildProcess handle has already exited (prevents PID-reuse races).
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const pid = child.pid;
  if (!pid) {
    try {
      child.kill();
    } catch {
      // ignore
    }
    return;
  }
  if (process.platform === 'win32') {
    // While Node holds an open ChildProcess handle (exitCode === null), Windows kernel guarantees
    // `pid` cannot be reused; sweep the entire process tree FIRST, then ensure direct child kill.
    killPidTreeVerified(pid, sync, undefined);
    try {
      child.kill();
    } catch {
      // ignore
    }
    return;
  }
  killPidTreeVerified(pid, sync, verifyRecord);
}

function waitForChildExit(child: ChildProcess, timeoutMs = 3000): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = (exited: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off('exit', onEnd);
      child.off('close', onEnd);
      resolve(exited);
    };
    const onEnd = () => done(true);
    const timer = setTimeout(() => done(child.exitCode !== null), timeoutMs);
    child.once('exit', onEnd);
    child.once('close', onEnd);
  });
}

export function parsePythonVersionTuple(versionOutput: string): [number, number, number] | undefined {
  const m = versionOutput.match(/Python\s+(\d+)\.(\d+)(?:\.(\d+))?/i);
  if (!m) return undefined;
  return [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
}

export function satisfiesPythonVersionRange(tuple: [number, number, number] | undefined, range?: string): boolean {
  if (!range || !tuple) return true;
  const m = range.match(/^>=3\.(\d{1,2})(?:,<3\.(\d{1,2}))?$/);
  if (!m) return true;
  if (tuple[0] !== 3) return false;
  const minMinor = Number(m[1]);
  if (tuple[1] < minMinor) return false;
  if (m[2] !== undefined) {
    const maxMinor = Number(m[2]);
    if (tuple[1] >= maxMinor) return false;
  }
  return true;
}

function formatRequiredPythonHint(range?: string): string {
  if (!range) return 'Python 3.10+（推荐 Python 3.12）';
  const m = range.match(/^>=3\.(\d{1,2})(?:,<3\.(\d{1,2}))?$/);
  if (!m) return `Python ${range}`;
  const minMinor = Number(m[1]);
  const maxMinor = m[2] !== undefined ? Number(m[2]) - 1 : null;
  if (maxMinor !== null && maxMinor >= minMinor) {
    const recMinor = Math.min(maxMinor, Math.max(minMinor, 12));
    return `Python 3.${minMinor}–3.${maxMinor}（推荐 Python 3.${recMinor}）`;
  }
  return `Python 3.${minMinor}+（推荐 Python 3.${Math.max(minMinor, 12)}）`;
}

export function formatPythonTuple(tuple?: [number, number, number]): string {
  return tuple ? `${tuple[0]}.${tuple[1]}.${tuple[2]}` : '未知版本';
}

/** Domestic mirrors first, then the official index. Every attempt installs into the isolated folder only. */
export const DEFAULT_PIP_INDEX_URLS = [
  'https://pypi.tuna.tsinghua.edu.cn/simple',
  'https://mirrors.aliyun.com/pypi/simple/',
  'https://pypi.org/simple',
];

export function resolvePipIndexUrls(override = process.env.AURUNE_PIP_INDEX_URL): string[] {
  const custom = String(override || '').trim();
  try {
    if (custom && new URL(custom).protocol === 'https:') {
      return [custom, ...DEFAULT_PIP_INDEX_URLS.filter((u) => u !== custom)];
    }
  } catch {
    // ignore an invalid override
  }
  return [...DEFAULT_PIP_INDEX_URLS];
}

const RUNTIME_INSTALLING_MESSAGE = '正在安装独立 Python，完成后自动启动后台服务';

/** The first import reads hundreds of files, which takes long on a slow disk or during a virus scan. */
const DEPS_CHECK_TIMEOUT_MS = 60_000;
const HANDSHAKE_TIMEOUT_MS = 60_000;

/** Written into the dependency folder: compiled packages only work on the Python they were installed with. */
const DEPS_PYTHON_STAMP = '.aurune-python';

/** Why this interpreter can never install the packages, or null when trying again may help. */
function describeUnusablePython(pipOutput: string): string | null {
  if (/No module named ['"]?pip/i.test(pipOutput)) return '缺少 pip';
  if (
    /Microsoft Visual C\+\+|metadata-generation-failed|Failed building wheel|failed-wheel-build|Failed to build installable wheels/i.test(
      pipOutput
    )
  ) {
    return '无法编译所需的依赖';
  }
  return null;
}

/** Reads which Python the folder was installed with, and which ones had failed before that. */
function readDepsStamp(depsDir: string): { python: string; rejected: string[] } {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(depsDir, DEPS_PYTHON_STAMP), 'utf8')) as {
      python?: unknown;
      rejected?: unknown;
    };
    return {
      python: typeof raw.python === 'string' ? raw.python : '',
      rejected: Array.isArray(raw.rejected) ? raw.rejected.filter((k): k is string => typeof k === 'string') : [],
    };
  } catch {
    // Folders from older versions have no stamp and were always installed by the computer's own Python.
    return { python: '', rejected: [] };
  }
}

const pythonKey = (cmd: PythonRuntimeCmd) => [cmd.bin, ...cmd.prefixArgs].join('\0');

function parsePipSpec(spec: string): { name: string; pinnedVersion: string | null } {
  const idx = spec.indexOf('==');
  if (idx < 0) return { name: spec, pinnedVersion: null };
  return { name: spec.slice(0, idx), pinnedVersion: spec.slice(idx + 2) };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface ModBridgeSupervisorHooks {
  probeHealth?: (
    port: number,
    healthPath: string,
    timeoutMs?: number,
    nonce?: string
  ) => Promise<HealthProbeResult>;
  isPortFree?: (port: number) => Promise<boolean>;
  detectPython?: () => Promise<PythonRuntimeCmd | null>;
  execFileFn?: typeof execFileAsync;
  queryProcessIdentityFn?: (pid: number) => OsProcessIdentity;
  killOrphanPidFn?: (pid: number, sync?: boolean) => void;
  /** Overrides the PyPI index order. Tests that inject `execFileFn` run pip once unless this is set. */
  pipIndexUrls?: string[];
}

export class ModCompanionBridgeSupervisor {
  private readonly meloModMgr: MeloModManager;
  private readonly onStatus: (status: ModCompanionBridgeStatus) => void;
  private readonly hooks: ModBridgeSupervisorHooks;
  private readonly running = new Map<string, RunningBridgeEntry>();
  private readonly inFlightStarts = new Map<
    string,
    { scriptSha256: string; companionContentSha256: string; installedAt: string; gen: number; auxChild?: ChildProcess }
  >();
  private readonly modOpChains = new Map<string, Promise<void>>();
  private readonly reservedPorts = new Map<number, string>();
  private readonly statuses = new Map<string, ModCompanionBridgeStatus>();
  private readonly generations = new Map<string, number>();
  private readonly logsByMod = new Map<string, string[]>();
  private readonly cachedPythons = new Map<string, { cmd: PythonRuntimeCmd; source: PythonRuntimeSource }>();
  private readonly runtimeMgr?: ManagedRuntimeResolver;
  private runtimeInstall: ModRuntimeInstallProgress | null = null;
  /** The "no interpreter" status of each waiting Mod, shown again if the installation does not finish. */
  private readonly awaitingRuntime = new Map<string, ModCompanionBridgeStatus>();
  /** Interpreters that cannot install a Mod's dependencies, by Mod id. Forgotten on every manual restart. */
  private readonly unusablePythons = new Map<string, Set<string>>();
  private orphansCleaned = false;
  private disposed = false;

  constructor(
    meloModMgr: MeloModManager,
    onStatus: (status: ModCompanionBridgeStatus) => void,
    hooks: ModBridgeSupervisorHooks = {},
    runtimeMgr?: ManagedRuntimeResolver
  ) {
    this.runtimeMgr = runtimeMgr;
    this.meloModMgr = meloModMgr;
    this.onStatus = onStatus;
    this.hooks = hooks;
  }

  private enqueueModOp<T>(modId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.modOpChains.get(modId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    this.modOpChains.set(modId, tail);
    void tail.finally(() => {
      if (this.modOpChains.get(modId) === tail) {
        this.modOpChains.delete(modId);
      }
    });
    return run;
  }

  private getPidFilePath(): string {
    return path.join(this.meloModMgr.getModsDir(), '.bridge-pids.json');
  }

  private readPersistedPids(): Record<string, PersistedBridgePidRecord> {
    const p = this.getPidFilePath();
    if (!fs.existsSync(p)) return {};
    try {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, PersistedBridgePidRecord>;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private persistRunningPids(retainedOrphans?: Record<string, PersistedBridgePidRecord>): void {
    const p = this.getPidFilePath();
    const out: Record<string, PersistedBridgePidRecord> = { ...(retainedOrphans ?? {}) };
    for (const [modId, entry] of this.running.entries()) {
      if (entry.child.pid && !entry.stopping) {
        out[modId] = {
          pid: entry.child.pid,
          modId,
          port: entry.port,
          scriptPath: entry.scriptPath,
          instanceId: entry.instanceId,
          marker: entry.marker,
          // A02: Preserve true spawn timestamp — NEVER overwrite with Date.now()!
          spawnedAtMs: entry.spawnedAtMs,
          osCreateTime: entry.osCreateTime,
        };
      }
    }
    try {
      if (Object.keys(out).length === 0) {
        if (fs.existsSync(p)) fs.unlinkSync(p);
        return;
      }
      writeFileAtomicSync(p, JSON.stringify(out, null, 2));
    } catch {
      // non-fatal
    }
  }

  /**
   * Cleans up orphaned companion Python processes left behind by a previous abnormal host exit (A02).
   * Verifies EXACT OS command-line marker & creation time before terminating — NEVER kills unrelated Python processes!
   */
  public cleanupOrphanedBridges(): number {
    this.orphansCleaned = true;
    const saved = this.readPersistedPids();
    const activePids = new Set(Array.from(this.running.values()).map((e) => e.child.pid).filter(Boolean));
    let killed = 0;
    const queryId = this.hooks.queryProcessIdentityFn ?? queryOsProcessIdentity;
    const killOrphan = this.hooks.killOrphanPidFn;
    const retained: Record<string, PersistedBridgePidRecord> = {};

    for (const [key, rec] of Object.entries(saved)) {
      if (!rec || !Number.isInteger(rec.pid) || activePids.has(rec.pid)) continue;
      const live = queryId(rec.pid);
      if (!live.alive) {
        // Already exited cleanly; safe to drop record
        continue;
      }
      if (!matchesPersistedCompanionIdentity(rec, live)) {
        // PID was recycled to an unrelated process or lacks verifiable Aurune marker -> SKIP KILL!
        this.appendBridgeLog(
          rec.modId || key,
          `[orphan-skip] PID ${rec.pid} 身份与历史伴生标记不符，已跳过清理以防误杀其他程序`
        );
        continue;
      }
      try {
        if (killOrphan) {
          killOrphan(rec.pid, false);
        } else {
          killPidTreeVerified(rec.pid, true, rec, queryId);
        }
        killed += 1;
        // Retain record if process still appears alive after kill attempt (unless using mocked kill hook)
        if (!killOrphan && isPidAlive(rec.pid)) {
          retained[key] = rec;
        }
      } catch {
        retained[key] = rec;
      }
    }
    this.persistRunningPids(retained);
    this.cleanupInterruptedDeps();
    return killed;
  }

  /** Quitting or a crash during `pip install` leaves its working folder behind, often over 100 MB. */
  private cleanupInterruptedDeps(): void {
    if (this.inFlightStarts.size > 0) return;
    const sample = this.meloModMgr.getIsolatedPyDepsDir('aurune');
    if (!sample) return;
    const pyRoot = path.dirname(sample);
    let names: string[];
    try {
      names = fs.readdirSync(pyRoot);
    } catch {
      return; // no Mod has installed dependencies yet
    }
    for (const name of names) {
      const backup = /^([a-z0-9][a-z0-9_-]*)\.bak-[0-9a-f]{6}$/.exec(name);
      if (!backup && !/^\.staging-.+-[0-9a-f]{8}$/.test(name)) continue;
      const full = path.join(pyRoot, name);
      try {
        if (backup && !fs.existsSync(path.join(pyRoot, backup[1]))) {
          fs.renameSync(full, path.join(pyRoot, backup[1]));
          continue;
        }
      } catch {
        continue; // keep the only copy
      }
      void fs.promises.rm(full, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  public getStatuses(): ModCompanionBridgeStatus[] {
    return Array.from(this.statuses.values());
  }

  public getBridgeLogs(modId: string): string[] {
    return [...(this.logsByMod.get(modId) ?? [])];
  }

  private appendBridgeLog(modId: string, line: string, token?: string): void {
    const clean = sanitizeLogLine(line, token);
    if (!clean) return;
    let arr = this.logsByMod.get(modId);
    if (!arr) {
      arr = [];
      this.logsByMod.set(modId, arr);
    }
    arr.push(clean);
    if (arr.length > MAX_BRIDGE_LOG_LINES) {
      arr.splice(0, arr.length - MAX_BRIDGE_LOG_LINES);
    }
  }

  private emitStatus(status: Omit<ModCompanionBridgeStatus, 'updatedAt'>): void {
    const full: ModCompanionBridgeStatus = {
      ...status,
      updatedAt: Date.now(),
    };
    this.statuses.set(full.modId, full);
    try {
      this.onStatus(full);
    } catch {
      // isolate callback errors
    }
  }

  private nextGeneration(modId: string): number {
    const next = (this.generations.get(modId) ?? 0) + 1;
    this.generations.set(modId, next);
    return next;
  }

  private isCurrentGeneration(modId: string, gen: number): boolean {
    return !this.disposed && this.generations.get(modId) === gen;
  }

  /**
   * Computes fresh live desired state directly from registry + safeMode + native hash approval (A01 / A04).
   */
  private getDesiredModForCompanion(modId: string): {
    desired: boolean;
    mod?: MeloModItem;
    reason?: string;
    unapproved?: boolean;
  } {
    if (this.disposed) return { desired: false, reason: '宿主正在退出' };
    const { safeMode, mods } = this.meloModMgr.list();
    if (safeMode) return { desired: false, reason: '安全模式已启用' };
    const mod = mods.find((m) => m.id === modId);
    if (!mod) return { desired: false, reason: 'Mod 已移除' };
    if (!mod.enabled) return { desired: false, reason: 'Mod 已禁用' };
    if (!mod.manifest.companionBridge) return { desired: false, reason: '未声明伴生服务' };
    if (!this.meloModMgr.hasValidNativeCompanionApproval(mod)) {
      return {
        desired: false,
        mod,
        unapproved: true,
        reason: '等待原生执行授权（请在设置中显式信任该 Mod 的本机 Python 伴生脚本与依赖后启用）',
      };
    }
    return { desired: true, mod };
  }

  private releaseReservedPortsForMod(modId: string): void {
    for (const [port, owner] of Array.from(this.reservedPorts.entries())) {
      if (owner === modId) {
        this.reservedPorts.delete(port);
      }
    }
  }

  public resolveCandidatePorts(mod: MeloModItem): number[] {
    const spec = mod.manifest.companionBridge!;
    const allowedPorts = (mod.manifest.localBridgePorts ?? [spec.port]).filter(
      (p) => Number.isInteger(p) && p >= 1024 && p <= 65535
    );
    const ordered: number[] = [];
    const cfgPort = Number(mod.manifest.config?.port);
    if (Number.isInteger(cfgPort) && allowedPorts.includes(cfgPort)) {
      ordered.push(cfgPort);
    }
    if (allowedPorts.includes(spec.port) && !ordered.includes(spec.port)) {
      ordered.push(spec.port);
    }
    for (const p of allowedPorts) {
      if (!ordered.includes(p)) ordered.push(p);
    }
    return ordered.length > 0 ? ordered : [spec.port];
  }

  /**
   * Serialized port reservation & conflict handling (A03):
   * - NEVER hijacks an arbitrary HTTP 200 service on an occupied port as a managed running process!
   * - Only connects as `external` (unmanaged) if `allowExternalManualBridge: true` AND `/api/health` proves `modId` match.
   */
  private async selectPortWithSelfHealing(
    mod: MeloModItem,
    healthPath: string
  ): Promise<{ port: number; mode: 'managed' | 'external' | 'occupied'; occupiedError?: string }> {
    const probe = this.hooks.probeHealth ?? probeLoopbackHealth;
    const checkFree = this.hooks.isPortFree ?? isLoopbackPortFree;
    const candidates = this.resolveCandidatePorts(mod);
    const allowExternal = mod.manifest.companionBridge?.allowExternalManualBridge === true;

    for (const candidatePort of candidates) {
      const reservedBy = this.reservedPorts.get(candidatePort);
      if (reservedBy && reservedBy !== mod.id) {
        this.appendBridgeLog(
          mod.id,
          `[port-heal] 端口 127.0.0.1:${candidatePort} 正被另一 Mod (${reservedBy}) 占用，尝试下一白名单端口…`
        );
        continue;
      }

      const free = await checkFree(candidatePort);
      if (free) {
        // Re-check reservation after await to avoid two Mods grabbing the same port
        const nowOwner = this.reservedPorts.get(candidatePort);
        if (!nowOwner || nowOwner === mod.id) {
          this.reservedPorts.set(candidatePort, mod.id);
          return { port: candidatePort, mode: 'managed' };
        }
        continue;
      }

      // Port is occupied by an existing process: NEVER silently claim it as managed!
      if (allowExternal) {
        const health = await probe(candidatePort, healthPath, 900);
        if (health.ok && health.json && health.json.ok === true && String(health.json.modId || '') === mod.id) {
          return { port: candidatePort, mode: 'external' };
        }
      }
      this.appendBridgeLog(
        mod.id,
        `[port-heal] 端口 127.0.0.1:${candidatePort} 已被其他程序占用（拒绝误接管），自动尝试下一个白名单端口…`
      );
    }
    return {
      port: candidates[0],
      mode: 'occupied',
      occupiedError: `所有声明端口 (${candidates.join(', ')}) 均被占用，未启动伴生服务`,
    };
  }

  private async discoverWindowsPythonsFromHost(
    execFn: typeof execFileAsync,
    env: NodeJS.ProcessEnv
  ): Promise<{ registryPaths: string[]; pyLauncherPaths: string[] }> {
    const registryPaths: string[] = [];
    const pyLauncherPaths: string[] = [];
    const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
    const localAppData = process.env.LOCALAPPDATA || '';
    const regExe = path.win32.join(systemRoot, 'System32', 'reg.exe');

    // Probe `py.exe -0p` to enumerate all registered interpreters without needing PATH
    const pyLaunchers = [
      path.win32.join(systemRoot, 'py.exe'),
      ...(localAppData ? [path.win32.join(localAppData, 'Programs', 'Python', 'Launcher', 'py.exe')] : []),
    ];
    for (const launcher of pyLaunchers) {
      if (!fs.existsSync(launcher)) continue;
      const pyListRes = await execFn(launcher, ['-0p'], { timeoutMs: 3500, env });
      if (pyListRes.ok || pyListRes.stdout) {
        pyLauncherPaths.push(...parseWindowsPyLauncherList(`${pyListRes.stdout}\n${pyListRes.stderr}`));
      }
      if (pyLauncherPaths.length > 0) break;
    }

    // Query HKCU / HKLM / WOW6432Node PythonCore registry keys (discovers newly installed Python immediately)
    const regBin = fs.existsSync(regExe) ? regExe : 'reg';
    for (const hiveKey of [
      'HKCU\\SOFTWARE\\Python\\PythonCore',
      'HKLM\\SOFTWARE\\Python\\PythonCore',
      'HKLM\\SOFTWARE\\WOW6432Node\\Python\\PythonCore',
    ]) {
      const regRes = await execFn(regBin, ['query', hiveKey, '/s'], { timeoutMs: 3500, env });
      if (regRes.ok && regRes.stdout) {
        registryPaths.push(...parseWindowsPythonRegistryOutput(regRes.stdout));
      }
    }

    return { registryPaths, pyLauncherPaths };
  }

  private async detectPythonForRange(
    versionRange?: string,
    modIdForLog?: string
  ): Promise<{
    python: PythonRuntimeCmd | null;
    source?: PythonRuntimeSource;
    incompatible?: PythonRuntimeCmd;
  }> {
    const unusable = modIdForLog ? this.unusablePythons.get(modIdForLog) : undefined;
    if (this.hooks.detectPython) {
      let hooked = await this.hooks.detectPython();
      if (hooked && unusable?.has(pythonKey(hooked))) hooked = null;
      if (hooked && satisfiesPythonVersionRange(hooked.versionTuple, versionRange)) {
        return { python: hooked, source: 'host' };
      }
      return this.detectPrivatePython(versionRange, modIdForLog, hooked ?? undefined);
    }

    const cacheKey = versionRange || '*';
    const cached = this.cachedPythons.get(cacheKey);
    if (cached && !unusable) {
      const stillExists =
        Boolean(this.hooks.execFileFn) || !path.isAbsolute(cached.cmd.bin) || fs.existsSync(cached.cmd.bin);
      if (stillExists && satisfiesPythonVersionRange(cached.cmd.versionTuple, versionRange)) {
        return { python: cached.cmd, source: cached.source };
      }
      this.cachedPythons.delete(cacheKey);
    }

    const execFn = this.hooks.execFileFn ?? execFileAsync;
    const env = buildAllowlistedHostEnv();
    let candidates: PythonRuntimeCmd[];
    if (process.platform === 'win32') {
      if (this.hooks.execFileFn) {
        candidates = [
          { bin: 'python', prefixArgs: [] },
          { bin: 'py', prefixArgs: ['-3'] },
          { bin: 'python3', prefixArgs: [] },
        ];
      } else {
        const { registryPaths, pyLauncherPaths } = await this.discoverWindowsPythonsFromHost(execFn, env);
        candidates = getWindowsPythonCandidates({
          pathEnv: process.env.PATH || process.env.Path || '',
          localAppData: process.env.LOCALAPPDATA || '',
          userProfile: process.env.USERPROFILE || os.homedir() || '',
          programFiles: process.env.ProgramFiles || process.env.PROGRAMFILES || 'C:\\Program Files',
          programFilesX86: process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
          programData: process.env.ProgramData || process.env.PROGRAMDATA || 'C:\\ProgramData',
          systemRoot: process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows',
          systemDrive: process.env.SystemDrive || 'C:',
          registryPaths,
          pyLauncherPaths,
          includeBareFallback: true,
          existsSync: fs.existsSync,
          readdirSync: (dir) => fs.readdirSync(dir),
        });
      }
    } else if (process.platform === 'darwin') {
      const xcodeRes = await execFn('xcode-select', ['-p'], { timeoutMs: 3000, env });
      const hasXcodeClt = Boolean(xcodeRes.ok && xcodeRes.code === 0);
      candidates = getMacPythonCandidates({
        homeDir: process.env.HOME || '',
        hasXcodeClt,
        extraPathEnv: process.env.PATH || '',
        // NEVER invoke bare `python3` when `!hasXcodeClt`, because `$PATH` includes `/usr/bin` and triggers Apple's CLT modal!
        includeBareFallback: hasXcodeClt || Boolean(this.hooks.execFileFn),
        existsSync: this.hooks.execFileFn ? undefined : fs.existsSync,
      });
    } else {
      candidates = [
        { bin: 'python3', prefixArgs: [] },
        { bin: 'python', prefixArgs: [] },
      ];
    }

    let firstIncompatible: PythonRuntimeCmd | undefined;
    for (const cand of candidates) {
      if (unusable?.has(pythonKey(cand))) continue;
      if (!this.hooks.execFileFn && path.isAbsolute(cand.bin) && !fs.existsSync(cand.bin)) {
        continue;
      }
      const res = await execFn(cand.bin, [...cand.prefixArgs, '--version'], {
        timeoutMs: 6000,
        env,
      });
      const out = `${res.stdout} ${res.stderr}`.trim();
      const tuple = parsePythonVersionTuple(out);
      if (res.ok && tuple && tuple[0] === 3) {
        const resolved: PythonRuntimeCmd = { ...cand, versionTuple: tuple };
        if (versionRange && !satisfiesPythonVersionRange(tuple, versionRange)) {
          if (!firstIncompatible) firstIncompatible = resolved;
          if (modIdForLog) {
            this.appendBridgeLog(
              modIdForLog,
              `[python] 跳过不兼容版本 Python ${formatPythonTuple(tuple)} (${cand.bin})，要求 ${versionRange}`
            );
          }
          continue;
        }
        if (!unusable) this.cachedPythons.set(cacheKey, { cmd: resolved, source: 'host' });
        if (modIdForLog) {
          this.appendBridgeLog(
            modIdForLog,
            `[python] 已选用 Python ${formatPythonTuple(tuple)} (${cand.bin}${cand.prefixArgs.length ? ' ' + cand.prefixArgs.join(' ') : ''})`
          );
        }
        return { python: resolved, source: 'host' };
      }
    }
    return this.detectPrivatePython(versionRange, modIdForLog, firstIncompatible);
  }

  /** Used only when the computer has no suitable Python: the user's own choice, then Aurune's copy. */
  private async detectPrivatePython(
    versionRange: string | undefined,
    modIdForLog: string | undefined,
    hostIncompatible: PythonRuntimeCmd | undefined
  ): Promise<{ python: PythonRuntimeCmd | null; source?: PythonRuntimeSource; incompatible?: PythonRuntimeCmd }> {
    let incompatible = hostIncompatible;
    const custom = this.runtimeMgr?.getCustomExecutablePath('python');
    const managed = this.runtimeMgr?.findInstalledRuntime('python', versionRange);
    const candidates: Array<{ bin: string; source: PythonRuntimeSource; label: string }> = [];
    if (custom) candidates.push({ bin: custom, source: 'custom', label: '手动指定的' });
    if (managed) candidates.push({ bin: managed.executablePath, source: 'managed', label: 'Aurune 独立' });

    const execFn = this.hooks.execFileFn ?? execFileAsync;
    const unusable = modIdForLog ? this.unusablePythons.get(modIdForLog) : undefined;
    for (const cand of candidates) {
      if (unusable?.has(pythonKey({ bin: cand.bin, prefixArgs: [] }))) continue;
      const res = await execFn(cand.bin, ['-s', '--version'], {
        timeoutMs: 15000,
        env: buildAllowlistedHostEnv(),
      });
      const tuple = parsePythonVersionTuple(`${res.stdout} ${res.stderr}`);
      const resolved: PythonRuntimeCmd = { bin: cand.bin, prefixArgs: [], versionTuple: tuple };
      const usable = res.ok && tuple?.[0] === 3;
      if (usable && satisfiesPythonVersionRange(tuple, versionRange)) {
        if (!unusable) this.cachedPythons.set(versionRange || '*', { cmd: resolved, source: cand.source });
        if (modIdForLog) {
          this.appendBridgeLog(
            modIdForLog,
            `[python] 已选用${cand.label} Python ${formatPythonTuple(tuple)} (${cand.bin})`
          );
        }
        return { python: resolved, source: cand.source };
      }
      if (usable) incompatible ??= resolved;
      if (modIdForLog) {
        this.appendBridgeLog(
          modIdForLog,
          `[python] ${cand.label} Python ${usable ? `${formatPythonTuple(tuple)} 不符合要求 ${versionRange}` : '无法运行'} (${cand.bin})`
        );
      }
    }
    return { python: null, incompatible };
  }

  /** Reports a missing interpreter at once and offers the one-click installation when there is one. */
  private emitMissingRuntime(
    base: { modId: string; displayName: string; port: number },
    versionRange: string | undefined,
    incompatible: boolean,
    buildMessage: (offer: ModRecommendedRuntimeOffer | null) => string,
    gen: number
  ): void {
    const publish = (offer: ModRecommendedRuntimeOffer | null) => {
      const status: Omit<ModCompanionBridgeStatus, 'updatedAt'> = {
        ...base,
        state: 'error',
        managed: false,
        message: buildMessage(offer),
        errorCode: incompatible ? 'incompatible_python' : 'missing_python',
        actionHint: offer ? 'install_runtime' : 'retry_bridge',
        recommendedRuntime: offer,
        resolvedRuntimeSource: null,
      };
      this.awaitingRuntime.set(base.modId, { ...status, updatedAt: Date.now() });
      if (offer && this.runtimeInstall) {
        if (this.statuses.get(base.modId)?.state !== 'installing_runtime') {
          this.emitStatus({ ...status, state: 'installing_runtime', message: RUNTIME_INSTALLING_MESSAGE });
        }
      } else {
        this.emitStatus(status);
      }
    };
    const offer = this.runtimeMgr?.resolveBestOffer('python', versionRange) ?? null;
    publish(offer);

    // A newer signed catalog may offer a version this client did not ship with.
    void this.runtimeMgr?.refreshCatalog().then((changed) => {
      if (!changed || !this.isCurrentGeneration(base.modId, gen) || !this.awaitingRuntime.has(base.modId)) return;
      const next = this.runtimeMgr?.resolveBestOffer('python', versionRange) ?? null;
      if (next?.version !== offer?.version || next?.sizeBytes !== offer?.sizeBytes) publish(next);
    });
  }

  /** Mirrors a running installation into the status of every Mod that waits for it. */
  public applyRuntimeInstallProgress(progress: ModRuntimeInstallProgress): void {
    if (this.disposed) return;
    const finished = progress.phase === 'done' || progress.phase === 'error' || progress.phase === 'cancelled';
    // Every status pops up a notice, so only the start and the end are reported here.
    // The Mod Center draws its progress bar from the progress events themselves.
    const alreadyReported = !finished && this.runtimeInstall !== null;
    this.runtimeInstall = finished ? null : progress;
    if (alreadyReported || progress.phase === 'done') return;
    for (const [modId, waiting] of this.awaitingRuntime) {
      if (waiting.actionHint !== 'install_runtime' || !this.getDesiredModForCompanion(modId).desired) continue;
      if (finished) {
        this.emitStatus(progress.phase === 'error' ? { ...waiting, message: progress.message } : waiting);
      } else {
        this.emitStatus({ ...waiting, state: 'installing_runtime', message: RUNTIME_INSTALLING_MESSAGE });
      }
    }
  }

  /** Starts every companion service that was waiting for an interpreter. */
  public async restartBridgesAwaitingRuntime(alsoModId?: string): Promise<void> {
    const ids = new Set(this.awaitingRuntime.keys());
    if (alsoModId) ids.add(alsoModId);
    this.cachedPythons.clear();
    await Promise.all(Array.from(ids, (modId) => this.restartModBridge(modId)));
  }

  /** Stops the services that run on Aurune's own Python and returns their Mod ids. */
  public async stopBridgesUsingManagedRuntime(): Promise<string[]> {
    const ids = Array.from(this.statuses.values())
      .filter(
        (st) =>
          st.resolvedRuntimeSource === 'managed' &&
          (st.state === 'installing' || st.state === 'starting' || st.state === 'running')
      )
      .map((st) => st.modId);
    this.cachedPythons.clear();
    await Promise.all(ids.map((modId) => this.stopModBridgeAndWait(modId, { silent: true })));
    return ids;
  }

  /**
   * Builds a strictly allowlisted isolated Python environment (A01):
   * - ZERO inheritance of arbitrary host secrets / API keys / host PYTHONPATH / PYTHONSTARTUP / user site-packages
   */
  public buildIsolatedPythonEnv(
    modId: string,
    port: number,
    scriptDir: string,
    token: string,
    instanceId = '',
    pythonBin?: string
  ): NodeJS.ProcessEnv {
    const depsDir = this.meloModMgr.getIsolatedPyDepsDir(modId);
    const pyPathParts = [depsDir, scriptDir].filter((p): p is string => Boolean(p && p.trim()));
    const hostEnv = buildAllowlistedHostEnv();
    if (process.platform === 'win32' && pythonBin && /^[A-Za-z]:[\\/]/.test(pythonBin)) {
      const pyDir = path.win32.dirname(pythonBin);
      const extraDirs = [pyDir, path.win32.join(pyDir, 'Scripts')];
      const condaLibBin = path.win32.join(pyDir, 'Library', 'bin');
      try {
        if (fs.existsSync(condaLibBin)) extraDirs.push(condaLibBin);
      } catch {
        // ignore
      }
      const existingPath = hostEnv.PATH || hostEnv.Path || '';
      const existingParts = existingPath.split(';').filter(Boolean);
      const merged = [
        ...extraDirs,
        ...existingParts.filter((p) => !extraDirs.some((e) => e.toLowerCase() === p.toLowerCase())),
      ].join(';');
      delete hostEnv.Path;
      hostEnv.PATH = merged;
    }
    return {
      ...hostEnv,
      PYTHONPATH: pyPathParts.join(path.delimiter),
      PYTHONNOUSERSITE: '1',
      PYTHONSAFEPATH: '1',
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1',
      PIP_DISABLE_PIP_VERSION_CHECK: '1',
      PIP_NO_INPUT: '1',
      PIP_DEFAULT_TIMEOUT: '30',
      AURUNE_PY_DEPS_DIR: depsDir || '',
      AURUNE_SCRIPT_DIR: scriptDir,
      AURUNE_MOD_ID: modId,
      AURUNE_BRIDGE_PORT: String(port),
      AURUNE_HOST_PID: String(process.pid),
      AURUNE_BRIDGE_TOKEN: token,
      AURUNE_INSTANCE_ID: instanceId,
    };
  }

  public async syncAll(): Promise<void> {
    if (this.disposed) return;
    if (!this.orphansCleaned) {
      this.cleanupOrphanedBridges();
    }
    const { safeMode, mods } = this.meloModMgr.list();
    const desiredMap = new Map<string, MeloModItem>();
    const unapprovedMods: MeloModItem[] = [];

    if (!safeMode) {
      for (const m of mods) {
        if (!m.enabled || !m.manifest.companionBridge) continue;
        if (this.meloModMgr.hasValidNativeCompanionApproval(m)) {
          desiredMap.set(m.id, m);
        } else {
          unapprovedMods.push(m);
        }
      }
    }

    // A04: Scan running, inFlightStarts, AND active statuses so early async launches are NEVER missed!
    const trackedIds = new Set<string>([
      ...this.running.keys(),
      ...this.inFlightStarts.keys(),
      ...Array.from(this.statuses.entries())
        .filter(
          ([, st]) =>
            st.state === 'installing_runtime' ||
            st.state === 'installing' ||
            st.state === 'starting' ||
            st.state === 'running' ||
            st.state === 'external'
        )
        .map(([id]) => id),
    ]);

    const stopPromises: Promise<void>[] = [];
    for (const modId of trackedIds) {
      if (!desiredMap.has(modId)) {
        const displayName =
          this.running.get(modId)?.displayName ||
          this.statuses.get(modId)?.displayName ||
          modId;
        const isUnapproved = unapprovedMods.some((m) => m.id === modId);
        stopPromises.push(
          this.stopModBridgeAndWait(modId, {
            reason: safeMode
              ? `安全模式已开启，已停止托管后台「${displayName}」`
              : isUnapproved
                ? `「${displayName}」需要重新授予本机原生执行许可，已暂停后台启动`
                : `已关闭后台「${displayName}」`,
          })
        );
      }
    }
    await Promise.all(stopPromises);

    // Emit explicit unapproved status for enabled native companion Mods lacking hash-bound approval
    for (const m of unapprovedMods) {
      const displayName = m.manifest.companionBridge?.displayName || m.manifest.name;
      const cur = this.statuses.get(m.id);
      if (!cur || cur.state !== 'stopped' || !cur.message.includes('原生执行')) {
        this.emitStatus({
          modId: m.id,
          displayName,
          state: 'stopped',
          port: m.manifest.companionBridge!.port,
          managed: false,
          message: `「${displayName}」等待原生执行授权（尚未授权本机 Python 执行）`,
        });
      }
    }

    // Start (or restart if installedAt / script / companion hash changed) each desired companion bridge
    await Promise.all(Array.from(desiredMap.values()).map((mod) => this.startModBridge(mod)));
  }

  /**
   * Called after system wake/resume (`powerMonitor.on('resume')`) to verify and recover companion bridges.
   */
  public async recheckOnResume(): Promise<void> {
    if (this.disposed) return;
    const probe = this.hooks.probeHealth ?? probeLoopbackHealth;
    const { safeMode, mods } = this.meloModMgr.list();
    if (safeMode) return;
    for (const mod of mods) {
      if (!mod.enabled || !mod.manifest.companionBridge) continue;
      if (!this.meloModMgr.hasValidNativeCompanionApproval(mod)) continue;
      const entry = this.running.get(mod.id);
      const healthPath = mod.manifest.companionBridge.healthPath || '/api/health';
      if (entry && entry.child.exitCode === null) {
        const nonce = crypto.randomBytes(12).toString('hex');
        const res = await probe(entry.port, healthPath, 1500, nonce);
        const check = verifyManagedHealthHandshake(res, {
          modId: mod.id,
          instanceId: entry.instanceId,
          token: entry.token,
          nonce,
        });
        if (!check.verified) {
          this.appendBridgeLog(mod.id, `[resume] 休眠唤醒身份探测失败（${check.reason}），正在重启…`, entry.token);
          await this.stopModBridgeAndWait(mod.id, { silent: true });
          await this.startModBridge(mod);
        }
      } else {
        await this.startModBridge(mod);
      }
    }
  }

  public async restartModBridge(modId: string): Promise<{ ok: boolean; error?: string }> {
    const pre = this.getDesiredModForCompanion(modId);
    if (!pre.desired || !pre.mod) {
      return { ok: false, error: pre.reason || '当前不可启动后台服务' };
    }
    // Clear cached interpreter paths so newly installed Python is picked up immediately without restarting Aurune
    this.cachedPythons.clear();
    this.unusablePythons.delete(modId);
    await this.stopModBridgeAndWait(modId, { silent: true });
    // A04: Re-read fresh desired state AFTER real exit wait (never restart using a stale snapshot!)
    const post = this.getDesiredModForCompanion(modId);
    if (!post.desired || !post.mod) {
      return { ok: false, error: post.reason || '重启期间 Mod 状态已变更' };
    }
    await this.startModBridge(post.mod);
    const st = this.statuses.get(modId);
    return st?.state === 'running' || st?.state === 'external'
      ? { ok: true }
      : { ok: false, error: st?.message || '后台重启失败' };
  }

  public startModBridge(mod: MeloModItem): Promise<void> {
    return this.enqueueModOp(mod.id, () => this.startModBridgeSerialized(mod));
  }

  private async startModBridgeSerialized(modInput: MeloModItem): Promise<void> {
    const checkDesired = this.getDesiredModForCompanion(modInput.id);
    if (!checkDesired.desired || !checkDesired.mod) return;
    const mod = checkDesired.mod;
    const spec = mod.manifest.companionBridge;
    if (!spec || this.disposed) return;

    const displayName = spec.displayName || `${mod.manifest.name} 后台桥接服务`;
    const healthPath = spec.healthPath || '/api/health';
    const scriptPath = this.meloModMgr.getCompanionBridgeScriptPath(mod.id);
    const scriptSha256 = scriptPath ? computeFileSha256(scriptPath) : '';
    const companionContentSha256 = this.meloModMgr.computeInstalledCompanionContentSha256(mod.id) || '';
    const candidatePorts = this.resolveCandidatePorts(mod);

    const existing = this.running.get(mod.id);
    if (
      existing &&
      !existing.stopping &&
      existing.child.exitCode === null &&
      candidatePorts.includes(existing.port) &&
      existing.scriptPath === scriptPath &&
      existing.scriptSha256 === scriptSha256 &&
      existing.companionContentSha256 === companionContentSha256 &&
      existing.installedAt === mod.installedAt
    ) {
      return;
    }

    if (existing) {
      await this.stopRunningEntryImmediate(mod.id, { silent: true });
    }

    // Re-check desired state after waiting for previous process exit (A04)
    if (!this.getDesiredModForCompanion(mod.id).desired) return;

    const gen = this.nextGeneration(mod.id);
    const flightRec: {
      scriptSha256: string;
      companionContentSha256: string;
      installedAt: string;
      gen: number;
      auxChild?: ChildProcess;
    } = {
      scriptSha256,
      companionContentSha256,
      installedAt: mod.installedAt,
      gen,
    };
    this.inFlightStarts.set(mod.id, flightRec);
    const clearFlightIfCurrent = () => {
      if (this.inFlightStarts.get(mod.id) === flightRec) {
        this.inFlightStarts.delete(mod.id);
      }
    };

    try {
      await this.startModBridgeInner(
        mod,
        spec,
        displayName,
        healthPath,
        scriptPath,
        scriptSha256,
        companionContentSha256,
        candidatePorts,
        gen,
        flightRec
      );
    } finally {
      clearFlightIfCurrent();
    }
  }

  private stillAllowedToContinue(modId: string, gen: number): boolean {
    if (!this.isCurrentGeneration(modId, gen)) return false;
    return this.getDesiredModForCompanion(modId).desired;
  }

  private async startModBridgeInner(
    mod: MeloModItem,
    spec: NonNullable<MeloModItem['manifest']['companionBridge']>,
    displayName: string,
    healthPath: string,
    scriptPath: string | null,
    scriptSha256: string,
    companionContentSha256: string,
    candidatePorts: number[],
    gen: number,
    flightRec: {
      scriptSha256: string;
      companionContentSha256: string;
      installedAt: string;
      gen: number;
      auxChild?: ChildProcess;
    },
    rejected?: { cmd: PythonRuntimeCmd; reason: string; hint: string }
  ): Promise<void> {
    if (!scriptPath) {
      this.emitStatus({
        modId: mod.id,
        displayName,
        state: 'error',
        port: candidatePorts[0],
        managed: false,
        message: `${displayName} 启动失败：未找到内嵌脚本，请重新导入该 .aurunemod 插件包`,
      });
      return;
    }

    const portSelection = await this.selectPortWithSelfHealing(mod, healthPath);
    if (!this.stillAllowedToContinue(mod.id, gen)) {
      this.releaseReservedPortsForMod(mod.id);
      return;
    }

    const port = portSelection.port;
    if (portSelection.mode === 'external') {
      // A03: Explicit unmanaged external service — NEVER pretend it is host-managed!
      this.emitStatus({
        modId: mod.id,
        displayName,
        state: 'external',
        port,
        managed: false,
        message: `已连接外部手动启动的「${displayName}」（127.0.0.1:${port}，非宿主托管）`,
      });
      return;
    }

    if (portSelection.mode === 'occupied') {
      this.releaseReservedPortsForMod(mod.id);
      this.emitStatus({
        modId: mod.id,
        displayName,
        state: 'error',
        port,
        managed: false,
        message: `「${displayName}」启动失败：${portSelection.occupiedError}`,
        errorCode: 'port_occupied',
        actionHint: 'retry_bridge',
      });
      return;
    }

    const depsStampDir = this.meloModMgr.getIsolatedPyDepsDir(mod.id);
    if (depsStampDir && !rejected && this.runtimeMgr?.findInstalledRuntime('python', spec.pythonVersionRange)) {
      // Trying an interpreter that already failed would cost minutes on every start.
      const known = readDepsStamp(depsStampDir).rejected;
      if (known.length > 0) this.unusablePythons.set(mod.id, new Set(known));
    }
    const pyProbe = await this.detectPythonForRange(spec.pythonVersionRange, mod.id);
    if (!this.stillAllowedToContinue(mod.id, gen)) {
      this.releaseReservedPortsForMod(mod.id);
      return;
    }
    const py = pyProbe.python;
    const requiredPyHint = formatRequiredPythonHint(spec.pythonVersionRange);
    if (!py && rejected) {
      this.releaseReservedPortsForMod(mod.id);
      this.emitMissingRuntime(
        { modId: mod.id, displayName, port },
        spec.pythonVersionRange,
        true,
        (offer) =>
          `当前 Python ${formatPythonTuple(rejected.cmd.versionTuple)} ${rejected.reason}，无法启动「${displayName}」。` +
          (offer ? `可一键安装独立 Python ${offer.version}，不影响现有版本` : rejected.hint),
        gen
      );
      return;
    }
    if (!py && pyProbe.incompatible) {
      const bad = pyProbe.incompatible;
      const badVer = formatPythonTuple(bad.versionTuple);
      this.appendBridgeLog(
        mod.id,
        `[python-error] 仅检测到不兼容版本 Python ${badVer} (${bad.bin})，需要 ${spec.pythonVersionRange || 'Python 3.10+'}`
      );
      this.releaseReservedPortsForMod(mod.id);
      this.emitMissingRuntime(
        { modId: mod.id, displayName, port },
        spec.pythonVersionRange,
        true,
        (offer) =>
          `「${displayName}」要求 Python ${spec.pythonVersionRange}，当前仅检测到 Python ${badVer}（${bad.bin}）。` +
          (offer
            ? `可一键安装独立 Python ${offer.version}，不影响现有版本`
            : `请安装 ${requiredPyHint} 后点击「重启后台」`),
        gen
      );
      return;
    }
    if (!py) {
      this.appendBridgeLog(
        mod.id,
        `[python-error] 未在 PATH、Windows 注册表或默认目录中检测到可用 Python 3（需要 ${requiredPyHint}）`
      );
      this.releaseReservedPortsForMod(mod.id);
      this.emitMissingRuntime(
        { modId: mod.id, displayName, port },
        spec.pythonVersionRange,
        false,
        (offer) =>
          `未检测到本机 Python 3，无法自动启动「${displayName}」。` +
          (offer
            ? `可一键安装独立 Python ${offer.version}，或手动指定本机路径`
            : `请安装 ${requiredPyHint}（安装时建议勾选“Add python.exe to PATH”）后点击「重启后台」`),
        gen
      );
      return;
    }

    this.awaitingRuntime.delete(mod.id);
    const runtimeInfo = {
      resolvedRuntimeSource: pyProbe.source ?? ('host' as const),
      resolvedRuntimeVersion: py.versionTuple ? formatPythonTuple(py.versionTuple) : null,
    };

    const scriptDir = path.dirname(scriptPath);
    const depsDir = this.meloModMgr.getIsolatedPyDepsDir(mod.id);
    if (!depsDir) {
      // A05: NEVER fall back to global `pip install`!
      this.releaseReservedPortsForMod(mod.id);
      this.emitStatus({
        modId: mod.id,
        ...runtimeInfo,
        displayName,
        state: 'error',
        port,
        managed: false,
        message: `「${displayName}」无法创建隔离依赖目录，已拒绝全局安装`,
      });
      return;
    }

    const instanceId = crypto.randomUUID();
    const marker = `aurune-companion:${mod.id}:${instanceId}`;
    const sessionToken = crypto.randomBytes(32).toString('hex');
    const pyEnv = this.buildIsolatedPythonEnv(mod.id, port, scriptDir, sessionToken, instanceId, py.bin);
    const execFn = this.hooks.execFileFn ?? execFileAsync;

    // A05: Reproducible pinned dependency verification & staged isolated install (ZERO global pip fallback!)
    const pipPkgs = (spec.pipPackages ?? []).filter((p) => SAFE_PIP_SPEC_RE.test(p));
    if (
      spec.importCheckModule &&
      SAFE_PY_MODULE_RE.test(spec.importCheckModule) &&
      pipPkgs.length > 0 &&
      spec.autoInstallDeps !== false
    ) {
      const pinnedChecks = pipPkgs
        .map(parsePipSpec)
        .filter((p): p is { name: string; pinnedVersion: string } => Boolean(p.pinnedVersion));

      const buildVerifySnippet = (targetDepsDir: string) =>
        'import importlib.metadata, os, sys\n' +
        `for _p in (${JSON.stringify(scriptDir)}, ${JSON.stringify(targetDepsDir)}):\n` +
        '    if _p and _p not in sys.path:\n' +
        '        sys.path.insert(0, _p)\n' +
        `import ${spec.importCheckModule}\n` +
        pinnedChecks
          .map(
            (p) =>
              `assert importlib.metadata.version(${JSON.stringify(p.name)}) == ${JSON.stringify(p.pinnedVersion)}, "version mismatch"\n`
          )
          .join('');

      const pyAbi = py.versionTuple ? py.versionTuple.slice(0, 2).join('.') : '';
      const depsAbi = readDepsStamp(depsDir).python;
      const otherPython =
        fs.existsSync(depsDir) &&
        Boolean(pyAbi) &&
        (depsAbi ? depsAbi !== pyAbi : runtimeInfo.resolvedRuntimeSource !== 'host');
      if (otherPython) {
        this.appendBridgeLog(mod.id, `[pip] 现有依赖不是用 Python ${pyAbi} 安装的，将重新安装`);
      }
      const checkRes = otherPython
        ? { ok: false }
        : await execFn(py.bin, [...py.prefixArgs, '-s', '-c', buildVerifySnippet(depsDir)], {
            timeoutMs: DEPS_CHECK_TIMEOUT_MS,
            env: pyEnv,
            cwd: scriptDir,
          });
      if (!this.stillAllowedToContinue(mod.id, gen)) {
        this.releaseReservedPortsForMod(mod.id);
        return;
      }

      if (!checkRes.ok) {
        this.emitStatus({
          modId: mod.id,
          ...runtimeInfo,
          displayName,
          state: 'installing',
          port,
          managed: true,
          message: `正在后台隔离目录安装依赖（${pipPkgs.join(', ')}），零污染系统 Python…`,
        });

        // Stage into temporary isolated folder first so failed download NEVER destroys previous working `_py/<modId>`!
        const pyRoot = path.dirname(depsDir);
        fs.mkdirSync(pyRoot, { recursive: true });
        const stagingDepsDir = path.join(pyRoot, `.staging-${mod.id}-${crypto.randomBytes(4).toString('hex')}`);
        fs.mkdirSync(stagingDepsDir, { recursive: true });

        const buildInstallArgs = (indexUrl: string | null, breakSystemPackages: boolean) => [
          ...py.prefixArgs,
          '-s',
          '-m',
          'pip',
          'install',
          ...(breakSystemPackages ? ['--break-system-packages'] : []),
          ...(indexUrl ? ['--index-url', indexUrl] : []),
          '--upgrade',
          '--prefer-binary',
          '--target',
          stagingDepsDir,
          '--no-warn-script-location',
          ...pipPkgs,
        ];

        const runPipInstall = async (argsToRun: string[]) =>
          this.hooks.execFileFn
            ? this.hooks.execFileFn(py.bin, argsToRun, {
                timeoutMs: 300000,
                env: pyEnv,
                cwd: scriptDir,
              })
            : new Promise<{ ok: boolean; stdout: string; stderr: string; code: number | null }>((resolve) => {
                const pipChild = spawn(py.bin, argsToRun, {
                  cwd: scriptDir,
                  windowsHide: true,
                  shell: false,
                  detached: process.platform !== 'win32',
                  stdio: ['ignore', 'pipe', 'pipe'],
                  env: pyEnv,
                });
                flightRec.auxChild = pipChild;
                let stdoutBuf = '';
                let stderrBuf = '';
                let settled = false;
                const finish = (res: { ok: boolean; stdout: string; stderr: string; code: number | null }) => {
                  if (settled) return;
                  settled = true;
                  clearTimeout(timer);
                  if (flightRec.auxChild === pipChild) flightRec.auxChild = undefined;
                  resolve(res);
                };
                const timer = setTimeout(() => {
                  killChildTree(pipChild, false);
                  finish({
                    ok: false,
                    stdout: stdoutBuf,
                    stderr: stderrBuf || 'pip install timeout (300s)',
                    code: null,
                  });
                }, 300000);
                const pushLines = (chunk: Buffer, isErr: boolean) => {
                  const text = chunk.toString('utf8');
                  if (isErr) stderrBuf = (stderrBuf + text).slice(-8192);
                  else stdoutBuf = (stdoutBuf + text).slice(-8192);
                  for (const rawLine of text.split(/\r?\n/)) {
                    const line = rawLine.trim();
                    if (line) this.appendBridgeLog(mod.id, `[pip] ${line}`, sessionToken);
                  }
                };
                pipChild.stdout?.on('data', (c: Buffer) => pushLines(c, false));
                pipChild.stderr?.on('data', (c: Buffer) => pushLines(c, true));
                pipChild.on('error', (err) => {
                  finish({ ok: false, stdout: stdoutBuf, stderr: err.message, code: null });
                });
                pipChild.on('close', (code) => {
                  finish({ ok: code === 0, stdout: stdoutBuf, stderr: stderrBuf, code });
                });
              });

        this.appendBridgeLog(mod.id, `[pip] 开始隔离暂存安装依赖: ${pipPkgs.join(', ')}`, sessionToken);
        const indexUrls: Array<string | null> =
          this.hooks.pipIndexUrls ?? (this.hooks.execFileFn ? [null] : resolvePipIndexUrls());
        let installRes: Awaited<ReturnType<typeof runPipInstall>> = { ok: false, stdout: '', stderr: '', code: null };
        let breakSystemPackages = false;
        for (const [attempt, indexUrl] of indexUrls.entries()) {
          if (attempt > 0) {
            // A failed attempt may leave some packages behind; the next source starts from an empty folder.
            fs.rmSync(stagingDepsDir, { recursive: true, force: true });
            fs.mkdirSync(stagingDepsDir, { recursive: true });
          }
          if (indexUrl) this.appendBridgeLog(mod.id, `[pip] 依赖来源：${new URL(indexUrl).host}`, sessionToken);
          installRes = await runPipInstall(buildInstallArgs(indexUrl, breakSystemPackages));

          // Homebrew Python 3.12+ PEP 668 guard: ONLY retry with `--break-system-packages` for isolated `--target` dir!
          if (
            !installRes.ok &&
            !breakSystemPackages &&
            this.stillAllowedToContinue(mod.id, gen) &&
            isPep668ExternallyManagedError(`${installRes.stderr}\n${installRes.stdout}`)
          ) {
            this.appendBridgeLog(
              mod.id,
              '[pip] 检测到 PEP 668 保护，已针对隔离目录重试安装（零污染系统 Python）',
              sessionToken
            );
            breakSystemPackages = true;
            installRes = await runPipInstall(buildInstallArgs(indexUrl, true));
          }
          if (
            installRes.ok ||
            !this.stillAllowedToContinue(mod.id, gen) ||
            /No module named ['"]?pip/i.test(`${installRes.stderr}\n${installRes.stdout}`)
          ) {
            break;
          }
        }

        if (!this.stillAllowedToContinue(mod.id, gen)) {
          try {
            fs.rmSync(stagingDepsDir, { recursive: true, force: true });
          } catch {
            // ignore
          }
          this.releaseReservedPortsForMod(mod.id);
          return;
        }

        if (!installRes.ok) {
          try {
            fs.rmSync(stagingDepsDir, { recursive: true, force: true });
          } catch {
            // ignore
          }
          const rawPipErr = `${installRes.stderr}\n${installRes.stdout}`.trim();
          const tail = (installRes.stderr || installRes.stdout)
            .trim()
            .split(/\r?\n/)
            .slice(-2)
            .join(' ')
            .slice(0, 140);
          const pipHint = /No module named ['"]?pip/i.test(rawPipErr)
            ? '当前 Python 缺少 pip 模块，请在 Python 安装程序中勾选 pip 或运行 python -m ensurepip'
            : tail || '请检查网络连接';
          this.appendBridgeLog(mod.id, `[pip-error] ${tail || pipHint}`, sessionToken);
          this.releaseReservedPortsForMod(mod.id);
          const reason = describeUnusablePython(rawPipErr);
          if (reason && this.runtimeMgr && runtimeInfo.resolvedRuntimeSource !== 'managed') {
            // Look again without this interpreter: another one, Aurune's own copy, or the offer to install it.
            const unusable = this.unusablePythons.get(mod.id) ?? new Set<string>();
            this.unusablePythons.set(mod.id, unusable.add(pythonKey(py)));
            this.appendBridgeLog(mod.id, `[python] ${py.bin} ${reason}，改用其他 Python`);
            return this.startModBridgeInner(
              mod,
              spec,
              displayName,
              healthPath,
              scriptPath,
              scriptSha256,
              companionContentSha256,
              candidatePorts,
              gen,
              flightRec,
              { cmd: py, reason, hint: pipHint }
            );
          }
          this.emitStatus({
            modId: mod.id,
            ...runtimeInfo,
            displayName,
            state: 'error',
            port,
            managed: false,
            message: `隔离依赖安装失败（未修改旧环境）：${pipHint}`,
            errorCode: 'pip_install_failed',
            actionHint: 'retry_bridge',
          });
          return;
        }

        // Verify staged dependencies before promoting atomically to `_py/<modId>`
        const postVerify = await execFn(
          py.bin,
          [...py.prefixArgs, '-s', '-c', buildVerifySnippet(stagingDepsDir)],
          { timeoutMs: DEPS_CHECK_TIMEOUT_MS, env: { ...pyEnv, PYTHONPATH: `${stagingDepsDir}${path.delimiter}${scriptDir}` }, cwd: scriptDir }
        );
        if (!postVerify.ok) {
          try {
            fs.rmSync(stagingDepsDir, { recursive: true, force: true });
          } catch {
            // ignore
          }
          this.releaseReservedPortsForMod(mod.id);
          this.emitStatus({
            modId: mod.id,
            ...runtimeInfo,
            displayName,
            state: 'error',
            port,
            managed: false,
            message: `隔离依赖验证未通过（模块或锁定版本不符），已保留原环境`,
            errorCode: 'pip_install_failed',
            actionHint: 'retry_bridge',
          });
          return;
        }

        // Atomic swap: move old `_py/<modId>` -> `.bak`, move staging -> `_py/<modId>`, remove `.bak`
        const bakDepsDir = `${depsDir}.bak-${crypto.randomBytes(3).toString('hex')}`;
        try {
          fs.writeFileSync(
            path.join(stagingDepsDir, DEPS_PYTHON_STAMP),
            JSON.stringify({ python: pyAbi, rejected: [...(this.unusablePythons.get(mod.id) ?? [])] })
          );
          if (fs.existsSync(depsDir)) {
            fs.renameSync(depsDir, bakDepsDir);
          }
          fs.renameSync(stagingDepsDir, depsDir);
          if (fs.existsSync(bakDepsDir)) {
            fs.rmSync(bakDepsDir, { recursive: true, force: true });
          }
        } catch (swapErr) {
          if (!fs.existsSync(depsDir) && fs.existsSync(bakDepsDir)) {
            try {
              fs.renameSync(bakDepsDir, depsDir);
            } catch {
              // ignore
            }
          }
          try {
            fs.rmSync(stagingDepsDir, { recursive: true, force: true });
          } catch {
            // ignore
          }
          this.releaseReservedPortsForMod(mod.id);
          this.emitStatus({
            modId: mod.id,
            ...runtimeInfo,
            displayName,
            state: 'error',
            port,
            managed: false,
            message: `隔离依赖目录提交失败：${swapErr instanceof Error ? swapErr.message : String(swapErr)}`,
          });
          return;
        }
      }
    }

    if (!this.stillAllowedToContinue(mod.id, gen)) {
      this.releaseReservedPortsForMod(mod.id);
      return;
    }

    this.emitStatus({
      modId: mod.id,
      ...runtimeInfo,
      displayName,
      state: 'starting',
      port,
      instanceId,
      managed: true,
      message: `正在后台启动「${displayName}」(127.0.0.1:${port})…`,
    });

    // Launch via stdlib `runpy.run_path` with `-s` (no user site-packages) and an OS-visible
    // `--aurune-companion-id=<marker>` arg (stripped before forwarding `sys.argv` to user script!)
    const runnerBootstrap =
      'import os, runpy, sys\n' +
      'for _k in ("AURUNE_SCRIPT_DIR", "AURUNE_PY_DEPS_DIR"):\n' +
      '    _p = os.environ.get(_k, "")\n' +
      '    if _p and _p not in sys.path:\n' +
      '        sys.path.insert(0, _p)\n' +
      '_args = [a for a in sys.argv[1:] if not a.startswith("--aurune-companion-id=")]\n' +
      '_target = _args[0]\n' +
      'sys.argv = _args\n' +
      'runpy.run_path(_target, run_name="__main__")\n';

    const spawnedAtMs = Date.now();
    const child = spawn(
      py.bin,
      [
        ...py.prefixArgs,
        '-s',
        '-u',
        '-c',
        runnerBootstrap,
        `--aurune-companion-id=${marker}`,
        scriptPath,
        '--port',
        String(port),
      ],
      {
        cwd: scriptDir,
        windowsHide: true,
        shell: false,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: pyEnv,
      }
    );

    const queryId = this.hooks.queryProcessIdentityFn ?? queryOsProcessIdentity;
    const osInfo = child.pid ? queryId(child.pid) : { alive: false, commandLine: '' };

    const entry: RunningBridgeEntry = {
      modId: mod.id,
      displayName,
      port,
      scriptPath,
      scriptSha256,
      companionContentSha256,
      installedAt: mod.installedAt,
      instanceId,
      marker,
      token: sessionToken,
      spawnedAtMs,
      osCreateTime: osInfo.createTime,
      child,
      stopping: false,
      generation: gen,
    };
    this.running.set(mod.id, entry);
    this.persistRunningPids();

    const captureLine = (buf: Buffer) => {
      const lines = buf
        .toString('utf8')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const l of lines) {
        this.appendBridgeLog(mod.id, l, sessionToken);
      }
    };
    child.stderr?.on('data', captureLine);
    child.stdout?.on('data', captureLine);

    child.on('error', (err) => {
      if (this.running.get(mod.id) === entry) {
        this.running.delete(mod.id);
        this.releaseReservedPortsForMod(mod.id);
        this.persistRunningPids();
      }
      this.appendBridgeLog(mod.id, `[spawn-error] ${err.message}`, sessionToken);
      if (!entry.stopping && this.isCurrentGeneration(mod.id, gen)) {
        this.emitStatus({
          modId: mod.id,
          ...runtimeInfo,
          displayName,
          state: 'error',
          port,
          managed: false,
          message: `「${displayName}」启动异常：${err.message}`,
          errorCode: 'process_crashed',
          actionHint: 'retry_bridge',
        });
      }
    });

    child.on('exit', (code) => {
      if (this.running.get(mod.id) === entry) {
        this.running.delete(mod.id);
        this.releaseReservedPortsForMod(mod.id);
        this.persistRunningPids();
      }
      if (!entry.stopping && this.isCurrentGeneration(mod.id, gen)) {
        const lastLog = this.getBridgeLogs(mod.id).slice(-1)[0] || `退出码 ${code ?? 'unknown'}`;
        this.emitStatus({
          modId: mod.id,
          ...runtimeInfo,
          displayName,
          state: 'error',
          port,
          managed: false,
          message: `「${displayName}」后台进程已意外退出（${lastLog.slice(0, 120)}）`,
          errorCode: 'process_crashed',
          actionHint: 'retry_bridge',
        });
      }
    });

    // A03: Wait for authenticated health handshake (protocol v2 + modId + instanceId + HMAC-SHA256!)
    const probe = this.hooks.probeHealth ?? probeLoopbackHealth;
    const deadline = Date.now() + HANDSHAKE_TIMEOUT_MS;
    let lastHandshakeReason = '无响应';
    while (Date.now() < deadline) {
      if (!this.stillAllowedToContinue(mod.id, gen) || entry.stopping) {
        await this.stopRunningEntryImmediate(mod.id, { silent: true });
        return;
      }
      if (child.exitCode !== null) {
        return;
      }
      const nonce = crypto.randomBytes(12).toString('hex');
      const probeRes = await probe(port, healthPath, 1000, nonce);
      if (probeRes.ok) {
        const check = verifyManagedHealthHandshake(probeRes, {
          modId: mod.id,
          instanceId,
          token: sessionToken,
          nonce,
        });
        if (check.verified) {
          if (!this.stillAllowedToContinue(mod.id, gen) || entry.stopping) {
            await this.stopRunningEntryImmediate(mod.id, { silent: true });
            return;
          }
          this.emitStatus({
            modId: mod.id,
            ...runtimeInfo,
            displayName,
            state: 'running',
            port,
            pid: child.pid,
            instanceId,
            managed: true,
            message: `「${displayName}」已在后台启动并通过身份握手（127.0.0.1:${port}）`,
          });
          return;
        }
        lastHandshakeReason = check.reason || '健康握手验证失败';
        this.appendBridgeLog(mod.id, `[handshake-reject] ${lastHandshakeReason}`, sessionToken);
      }
      await delay(300);
    }

    // Timed out waiting for authenticated health handshake
    if (this.isCurrentGeneration(mod.id, gen) && !entry.stopping) {
      await this.stopRunningEntryImmediate(mod.id, { silent: true });
      this.emitStatus({
        modId: mod.id,
        ...runtimeInfo,
        displayName,
        state: 'error',
        port,
        managed: false,
        message: `「${displayName}」启动校验超时（127.0.0.1:${port}：${lastHandshakeReason}）`,
        errorCode: 'handshake_timeout',
        actionHint: 'retry_bridge',
      });
    }
  }

  private async stopRunningEntryImmediate(
    modId: string,
    options?: { silent?: boolean; reason?: string }
  ): Promise<void> {
    this.awaitingRuntime.delete(modId);
    const flight = this.inFlightStarts.get(modId);
    if (flight) {
      this.inFlightStarts.delete(modId);
      if (flight.auxChild && flight.auxChild.exitCode === null) {
        killChildTree(flight.auxChild, false);
        await waitForChildExit(flight.auxChild, 2500);
      }
    }
    const entry = this.running.get(modId);
    const prevStatus = this.statuses.get(modId);
    if (entry) {
      entry.stopping = true;
      const verifyRec: PersistedBridgePidRecord | undefined = entry.child.pid
        ? {
            pid: entry.child.pid,
            modId,
            port: entry.port,
            scriptPath: entry.scriptPath,
            instanceId: entry.instanceId,
            marker: entry.marker,
            spawnedAtMs: entry.spawnedAtMs,
            osCreateTime: entry.osCreateTime,
          }
        : undefined;
      killChildTree(entry.child, false, verifyRec);
      await waitForChildExit(entry.child, 3000);
      if (this.running.get(modId) === entry) {
        this.running.delete(modId);
      }
      this.releaseReservedPortsForMod(modId);
      this.persistRunningPids();
      if (!options?.silent) {
        this.emitStatus({
          modId,
          displayName: entry.displayName,
          state: 'stopped',
          port: entry.port,
          managed: false,
          message: options?.reason || `已关闭后台「${entry.displayName}」`,
        });
      }
      return;
    }
    this.releaseReservedPortsForMod(modId);
    if (
      Boolean(flight) ||
      (prevStatus &&
        (prevStatus.state === 'installing_runtime' ||
          prevStatus.state === 'installing' ||
          prevStatus.state === 'starting' ||
          prevStatus.state === 'running' ||
          prevStatus.state === 'external'))
    ) {
      if (!options?.silent) {
        const fallbackDisplay = prevStatus?.displayName || modId;
        const fallbackPort = prevStatus?.port || 0;
        this.emitStatus({
          modId,
          displayName: fallbackDisplay,
          state: 'stopped',
          port: fallbackPort,
          managed: false,
          message:
            options?.reason ||
            (prevStatus?.state === 'external'
              ? `已断开外部服务「${fallbackDisplay}」（未终止外部进程）`
              : `已关闭后台「${fallbackDisplay}」`),
        });
      }
    }
  }

  /**
   * Synchronous cancellation signal (bumps generation & terminates immediately) + async exit wait.
   */
  public stopModBridge(
    modId: string,
    options?: { silent?: boolean; reason?: string }
  ): void {
    this.nextGeneration(modId);
    void this.stopRunningEntryImmediate(modId, options);
  }

  public async stopModBridgeAndWait(
    modId: string,
    options?: { silent?: boolean; reason?: string }
  ): Promise<void> {
    this.nextGeneration(modId);
    await this.stopRunningEntryImmediate(modId, options);
  }

  public stopAll(sync = false): void {
    this.disposed = true;
    for (const [modId, flight] of Array.from(this.inFlightStarts.entries())) {
      this.nextGeneration(modId);
      this.inFlightStarts.delete(modId);
      if (flight.auxChild && flight.auxChild.exitCode === null) {
        killChildTree(flight.auxChild, sync);
      }
    }
    for (const [modId, entry] of Array.from(this.running.entries())) {
      this.nextGeneration(modId);
      entry.stopping = true;
      this.running.delete(modId);
      killChildTree(entry.child, sync);
    }
    this.reservedPorts.clear();
    this.persistRunningPids();
  }
}
