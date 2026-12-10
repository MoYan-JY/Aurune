// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import type { MeloModItem, ModCompanionBridgeStatus } from '@meloharbor/shared';
import type { MeloModManager } from './melomod-loader.js';

interface PythonRuntimeCmd {
  bin: string;
  prefixArgs: string[];
}

interface RunningBridgeEntry {
  modId: string;
  displayName: string;
  port: number;
  scriptPath: string;
  scriptSha256: string;
  installedAt: string;
  token: string;
  child: ChildProcess;
  stopping: boolean;
  generation: number;
}

interface PersistedBridgePidRecord {
  pid: number;
  port: number;
  scriptPath: string;
  startedAt: number;
}

const SAFE_PIP_PKG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,48}$/;
const SAFE_PY_MODULE_RE = /^[a-zA-Z_][a-zA-Z0-9_.]{0,48}$/;
const MAX_BRIDGE_LOG_LINES = 30;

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
        env: options.env ?? process.env,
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

function probeLoopbackHealth(
  port: number,
  healthPath: string,
  timeoutMs = 1500
): Promise<{ ok: boolean; statusCode: number; body: string }> {
  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname: '127.0.0.1',
        port,
        path: healthPath.startsWith('/') ? healthPath : `/${healthPath}`,
        timeout: timeoutMs,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (body.length < 4096) body += chunk;
        });
        res.on('end', () => {
          const code = res.statusCode ?? 0;
          resolve({ ok: code >= 200 && code < 300, statusCode: code, body });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, statusCode: 0, body: '' });
    });
    req.on('error', () => {
      resolve({ ok: false, statusCode: 0, body: '' });
    });
  });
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

function killPidTree(pid: number, sync = false): void {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return;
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
      // ignore
    }
  }
}

function killChildTree(child: ChildProcess, sync = false): void {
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
    // Terminate direct child synchronously first so Windows releases cwd directory handles immediately,
    // then run taskkill /T /F to sweep any grandchildren.
    try {
      child.kill();
    } catch {
      // ignore
    }
  }
  killPidTree(pid, sync);
}

function isPidLikelyPythonProcess(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
        windowsHide: true,
        encoding: 'utf8',
        timeout: 2000,
      });
      return /python|py\.exe/i.test(out);
    }
    const out = execFileSync('ps', ['-p', String(pid), '-o', 'comm='], {
      encoding: 'utf8',
      timeout: 2000,
    });
    return /python/i.test(out);
  } catch {
    return false;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface ModBridgeSupervisorHooks {
  probeHealth?: (port: number, healthPath: string, timeoutMs?: number) => Promise<{ ok: boolean; statusCode: number; body: string }>;
  isPortFree?: (port: number) => Promise<boolean>;
  detectPython?: () => Promise<PythonRuntimeCmd | null>;
  execFileFn?: typeof execFileAsync;
  isOrphanPidFn?: (pid: number) => boolean;
  killOrphanPidFn?: (pid: number, sync?: boolean) => void;
}

export class ModCompanionBridgeSupervisor {
  private readonly meloModMgr: MeloModManager;
  private readonly onStatus: (status: ModCompanionBridgeStatus) => void;
  private readonly hooks: ModBridgeSupervisorHooks;
  private readonly running = new Map<string, RunningBridgeEntry>();
  private readonly inFlightStarts = new Map<string, { scriptSha256: string; installedAt: string; gen: number; auxChild?: ChildProcess }>();
  private readonly statuses = new Map<string, ModCompanionBridgeStatus>();
  private readonly generations = new Map<string, number>();
  private readonly logsByMod = new Map<string, string[]>();
  private cachedPython: PythonRuntimeCmd | null = null;
  private orphansCleaned = false;
  private disposed = false;

  constructor(
    meloModMgr: MeloModManager,
    onStatus: (status: ModCompanionBridgeStatus) => void,
    hooks: ModBridgeSupervisorHooks = {}
  ) {
    this.meloModMgr = meloModMgr;
    this.onStatus = onStatus;
    this.hooks = hooks;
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

  private persistRunningPids(): void {
    const p = this.getPidFilePath();
    const out: Record<string, PersistedBridgePidRecord> = {};
    for (const [modId, entry] of this.running.entries()) {
      if (entry.child.pid && !entry.stopping) {
        out[modId] = {
          pid: entry.child.pid,
          port: entry.port,
          scriptPath: entry.scriptPath,
          startedAt: Date.now(),
        };
      }
    }
    try {
      if (Object.keys(out).length === 0) {
        if (fs.existsSync(p)) fs.unlinkSync(p);
        return;
      }
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, JSON.stringify(out, null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }

  /**
   * Cleans up any orphaned companion Python processes left behind by a previous abnormal host exit.
   */
  public cleanupOrphanedBridges(): number {
    this.orphansCleaned = true;
    const saved = this.readPersistedPids();
    const activePids = new Set(Array.from(this.running.values()).map((e) => e.child.pid).filter(Boolean));
    let killed = 0;
    const isOrphan = this.hooks.isOrphanPidFn ?? isPidLikelyPythonProcess;
    const killOrphan = this.hooks.killOrphanPidFn ?? killPidTree;

    for (const rec of Object.values(saved)) {
      if (!rec || !Number.isInteger(rec.pid) || activePids.has(rec.pid)) continue;
      if (isOrphan(rec.pid)) {
        try {
          killOrphan(rec.pid, false);
          killed += 1;
        } catch {
          // ignore
        }
      }
    }
    this.persistRunningPids();
    return killed;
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

  private async selectPortWithSelfHealing(
    mod: MeloModItem,
    healthPath: string
  ): Promise<{ port: number; alreadyHealthy: boolean; occupiedError?: string }> {
    const probe = this.hooks.probeHealth ?? probeLoopbackHealth;
    const checkFree = this.hooks.isPortFree ?? isLoopbackPortFree;
    const candidates = this.resolveCandidatePorts(mod);

    for (const candidatePort of candidates) {
      const health = await probe(candidatePort, healthPath, 900);
      if (health.ok) {
        return { port: candidatePort, alreadyHealthy: true };
      }
      const free = await checkFree(candidatePort);
      if (free) {
        return { port: candidatePort, alreadyHealthy: false };
      }
      this.appendBridgeLog(
        mod.id,
        `[port-heal] 端口 127.0.0.1:${candidatePort} 已被其他程序占用，自动尝试下一个白名单端口…`
      );
    }
    return {
      port: candidates[0],
      alreadyHealthy: false,
      occupiedError: `所有声明端口 (${candidates.join(', ')}) 均被非本服务程序占用`,
    };
  }

  private async detectPython(): Promise<PythonRuntimeCmd | null> {
    if (this.hooks.detectPython) return this.hooks.detectPython();
    if (this.cachedPython) return this.cachedPython;
    const execFn = this.hooks.execFileFn ?? execFileAsync;
    const candidates: PythonRuntimeCmd[] =
      process.platform === 'win32'
        ? [
            { bin: 'python', prefixArgs: [] },
            { bin: 'py', prefixArgs: ['-3'] },
            { bin: 'python3', prefixArgs: [] },
          ]
        : [
            { bin: 'python3', prefixArgs: [] },
            { bin: 'python', prefixArgs: [] },
          ];
    for (const cand of candidates) {
      const res = await execFn(cand.bin, [...cand.prefixArgs, '--version'], {
        timeoutMs: 6000,
      });
      const out = `${res.stdout} ${res.stderr}`.trim();
      if (res.ok && /Python\s+3\./i.test(out)) {
        this.cachedPython = cand;
        return cand;
      }
    }
    return null;
  }

  public buildIsolatedPythonEnv(
    modId: string,
    port: number,
    scriptDir: string,
    token: string
  ): NodeJS.ProcessEnv {
    const depsDir = this.meloModMgr.getIsolatedPyDepsDir(modId);
    const pyPathParts = [depsDir, scriptDir, process.env.PYTHONPATH].filter(
      (p): p is string => Boolean(p && p.trim())
    );
    return {
      ...process.env,
      PYTHONPATH: pyPathParts.join(path.delimiter),
      AURUNE_PY_DEPS_DIR: depsDir || '',
      AURUNE_SCRIPT_DIR: scriptDir,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1',
      PIP_DISABLE_PIP_VERSION_CHECK: '1',
      AURUNE_MOD_ID: modId,
      AURUNE_BRIDGE_PORT: String(port),
      AURUNE_HOST_PID: String(process.pid),
      AURUNE_BRIDGE_TOKEN: token,
    };
  }

  public async syncAll(): Promise<void> {
    if (this.disposed) return;
    if (!this.orphansCleaned) {
      this.cleanupOrphanedBridges();
    }
    const { safeMode, mods } = this.meloModMgr.list();
    const desired = safeMode
      ? []
      : mods.filter((m) => m.enabled && Boolean(m.manifest.companionBridge));
    const desiredMap = new Map(desired.map((m) => [m.id, m]));

    // Stop any running or in-flight bridge whose Mod is now disabled, removed, or paused by Safe Mode
    const trackedIds = new Set<string>([
      ...this.running.keys(),
      ...Array.from(this.statuses.entries())
        .filter(([, st]) => st.state === 'installing' || st.state === 'starting' || st.state === 'running')
        .map(([id]) => id),
    ]);

    for (const modId of trackedIds) {
      if (!desiredMap.has(modId)) {
        const displayName =
          this.running.get(modId)?.displayName ||
          this.statuses.get(modId)?.displayName ||
          modId;
        this.stopModBridge(modId, {
          reason: safeMode
            ? `安全模式已开启，已自动关闭后台「${displayName}」`
            : `已关闭后台「${displayName}」`,
        });
      }
    }

    // Start (or restart if installedAt / script SHA-256 / port changed) each desired companion bridge
    await Promise.all(desired.map((mod) => this.startModBridge(mod)));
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
      const entry = this.running.get(mod.id);
      const healthPath = mod.manifest.companionBridge.healthPath || '/api/health';
      if (entry && entry.child.exitCode === null) {
        const ok = await probe(entry.port, healthPath, 1500);
        if (!ok.ok) {
          this.appendBridgeLog(mod.id, '[resume] 休眠唤醒探测无响应，正在自动重启后台服务…', entry.token);
          this.stopModBridge(mod.id, { silent: true });
          await this.startModBridge(mod);
        }
      } else {
        await this.startModBridge(mod);
      }
    }
  }

  public async restartModBridge(modId: string): Promise<{ ok: boolean; error?: string }> {
    if (this.disposed) return { ok: false, error: '宿主已退出' };
    const { safeMode, mods } = this.meloModMgr.list();
    if (safeMode) return { ok: false, error: '安全模式已启用，无法启动后台服务' };
    const mod = mods.find((m) => m.id === modId);
    if (!mod) return { ok: false, error: 'Mod 不存在' };
    if (!mod.enabled) return { ok: false, error: 'Mod 未启用' };
    if (!mod.manifest.companionBridge) return { ok: false, error: '该 Mod 未声明后台伴生服务' };

    this.stopModBridge(modId, { silent: true });
    await delay(250);
    await this.startModBridge(mod);
    const st = this.statuses.get(modId);
    return st?.state === 'running'
      ? { ok: true }
      : { ok: false, error: st?.message || '后台重启失败' };
  }

  public async startModBridge(mod: MeloModItem): Promise<void> {
    const spec = mod.manifest.companionBridge;
    if (!spec || this.disposed) return;

    const displayName = spec.displayName || `${mod.manifest.name} 后台桥接服务`;
    const healthPath = spec.healthPath || '/api/health';
    const scriptPath = this.meloModMgr.getCompanionBridgeScriptPath(mod.id);
    const scriptSha256 = scriptPath ? computeFileSha256(scriptPath) : '';
    const candidatePorts = this.resolveCandidatePorts(mod);

    const existing = this.running.get(mod.id);
    if (
      existing &&
      !existing.stopping &&
      existing.child.exitCode === null &&
      candidatePorts.includes(existing.port) &&
      existing.scriptPath === scriptPath &&
      existing.scriptSha256 === scriptSha256 &&
      existing.installedAt === mod.installedAt
    ) {
      return;
    }

    const inFlight = this.inFlightStarts.get(mod.id);
    if (
      inFlight &&
      inFlight.scriptSha256 === scriptSha256 &&
      inFlight.installedAt === mod.installedAt
    ) {
      return;
    }

    if (existing || inFlight) {
      this.stopModBridge(mod.id, { silent: true });
      await delay(200);
    }

    const gen = this.nextGeneration(mod.id);
    const flightRec: { scriptSha256: string; installedAt: string; gen: number; auxChild?: ChildProcess } = {
      scriptSha256,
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
      await this.startModBridgeInner(mod, spec, displayName, healthPath, scriptPath, scriptSha256, candidatePorts, gen, flightRec);
    } finally {
      clearFlightIfCurrent();
    }
  }

  private async startModBridgeInner(
    mod: MeloModItem,
    spec: NonNullable<MeloModItem['manifest']['companionBridge']>,
    displayName: string,
    healthPath: string,
    scriptPath: string | null,
    scriptSha256: string,
    candidatePorts: number[],
    gen: number,
    flightRec: { scriptSha256: string; installedAt: string; gen: number; auxChild?: ChildProcess }
  ): Promise<void> {

    if (!scriptPath) {
      this.emitStatus({
        modId: mod.id,
        displayName,
        state: 'error',
        port: candidatePorts[0],
        message: `${displayName} 启动失败：未找到内嵌脚本，请重新导入该 .aurunemod 插件包`,
      });
      return;
    }

    // Port self-healing: pick preferred healthy/free port or auto-fallback to next whitelisted port
    const portSelection = await this.selectPortWithSelfHealing(mod, healthPath);
    if (!this.isCurrentGeneration(mod.id, gen)) return;

    const port = portSelection.port;
    if (portSelection.alreadyHealthy) {
      this.emitStatus({
        modId: mod.id,
        displayName,
        state: 'running',
        port,
        message: `${displayName} 已就绪（127.0.0.1:${port}）`,
      });
      return;
    }

    if (portSelection.occupiedError) {
      this.emitStatus({
        modId: mod.id,
        displayName,
        state: 'error',
        port,
        message: `「${displayName}」启动失败：${portSelection.occupiedError}`,
      });
      return;
    }

    const py = await this.detectPython();
    if (!this.isCurrentGeneration(mod.id, gen)) return;
    if (!py) {
      this.emitStatus({
        modId: mod.id,
        displayName,
        state: 'error',
        port,
        message: `未检测到本机 Python 3，无法自动启动「${displayName}」。请安装 Python 3.9+ 后重新启用该 Mod`,
      });
      return;
    }

    const scriptDir = path.dirname(scriptPath);
    const depsDir = this.meloModMgr.getIsolatedPyDepsDir(mod.id);
    const sessionToken = crypto.randomBytes(32).toString('hex');
    const pyEnv = this.buildIsolatedPythonEnv(mod.id, port, scriptDir, sessionToken);
    const execFn = this.hooks.execFileFn ?? execFileAsync;

    // Isolated pip dependency check & installation into `<userData>/melomods/_py/<modId>`
    // Zero pollution to global Python / Conda / RVC; works 100% offline once installed!
    const pipPkgs = (spec.pipPackages ?? []).filter((p) => SAFE_PIP_PKG_RE.test(p));
    if (
      spec.importCheckModule &&
      SAFE_PY_MODULE_RE.test(spec.importCheckModule) &&
      pipPkgs.length > 0 &&
      spec.autoInstallDeps !== false
    ) {
      // Explicitly prepend isolated depsDir & scriptDir to sys.path so Windows Embedded Python
      // (`python3xx._pth`, which ignores PYTHONPATH by CPython design) still discovers `_py/<modId>`!
      const importCheckSnippet =
        'import os, sys\n' +
        'for _k in ("AURUNE_SCRIPT_DIR", "AURUNE_PY_DEPS_DIR"):\n' +
        '    _p = os.environ.get(_k, "")\n' +
        '    if _p and _p not in sys.path:\n' +
        '        sys.path.insert(0, _p)\n' +
        `import ${spec.importCheckModule}\n`;
      const checkRes = await execFn(
        py.bin,
        [...py.prefixArgs, '-c', importCheckSnippet],
        { timeoutMs: 12000, env: pyEnv, cwd: scriptDir }
      );
      if (!this.isCurrentGeneration(mod.id, gen)) return;
      if (!checkRes.ok) {
        this.emitStatus({
          modId: mod.id,
          displayName,
          state: 'installing',
          port,
          message: `正在后台隔离目录安装依赖（${pipPkgs.join(', ')}），零污染系统 Python…`,
        });
        if (depsDir) {
          fs.mkdirSync(depsDir, { recursive: true });
        }
        const installArgs = depsDir
          ? [
              ...py.prefixArgs,
              '-m',
              'pip',
              'install',
              '--upgrade',
              '--target',
              depsDir,
              '--no-warn-script-location',
              ...pipPkgs,
            ]
          : [...py.prefixArgs, '-m', 'pip', 'install', '-U', ...pipPkgs];

        this.appendBridgeLog(mod.id, `[pip] 开始隔离安装依赖: ${pipPkgs.join(', ')}`, sessionToken);
        const installRes = this.hooks.execFileFn
          ? await this.hooks.execFileFn(py.bin, installArgs, {
              timeoutMs: 180000,
              env: pyEnv,
              cwd: scriptDir,
            })
          : await new Promise<{ ok: boolean; stdout: string; stderr: string; code: number | null }>((resolve) => {
              const pipChild = spawn(py.bin, installArgs, {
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
                finish({ ok: false, stdout: stdoutBuf, stderr: stderrBuf || 'pip install timeout (180s)', code: null });
              }, 180000);
              const pushLines = (chunk: Buffer, isErr: boolean) => {
                const text = chunk.toString('utf8');
                if (isErr) {
                  stderrBuf = (stderrBuf + text).slice(-8192);
                } else {
                  stdoutBuf = (stdoutBuf + text).slice(-8192);
                }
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
        if (!this.isCurrentGeneration(mod.id, gen)) return;
        if (!installRes.ok) {
          const tail = (installRes.stderr || installRes.stdout)
            .trim()
            .split(/\r?\n/)
            .slice(-2)
            .join(' ')
            .slice(0, 140);
          this.appendBridgeLog(mod.id, `[pip-error] ${tail}`, sessionToken);
          this.emitStatus({
            modId: mod.id,
            displayName,
            state: 'error',
            port,
            message: `自动安装依赖 ${pipPkgs.join(', ')} 失败：${tail || '请检查网络连接'}`,
          });
          return;
        }
      }
    }

    if (!this.isCurrentGeneration(mod.id, gen)) return;

    this.emitStatus({
      modId: mod.id,
      displayName,
      state: 'starting',
      port,
      message: `正在后台启动「${displayName}」(127.0.0.1:${port})…`,
    });

    // Launch via stdlib `runpy.run_path` after prepending isolated `_py/<modId>` & scriptDir to `sys.path`
    // so Windows Embedded Python (`python3xx._pth` which ignores PYTHONPATH) works 100% identically to standard Python!
    const runnerBootstrap =
      'import os, runpy, sys\n' +
      'for _k in ("AURUNE_SCRIPT_DIR", "AURUNE_PY_DEPS_DIR"):\n' +
      '    _p = os.environ.get(_k, "")\n' +
      '    if _p and _p not in sys.path:\n' +
      '        sys.path.insert(0, _p)\n' +
      '_target = sys.argv[1]\n' +
      'sys.argv = sys.argv[1:]\n' +
      'runpy.run_path(_target, run_name="__main__")\n';

    const child = spawn(
      py.bin,
      [...py.prefixArgs, '-u', '-c', runnerBootstrap, scriptPath, '--port', String(port)],
      {
        cwd: scriptDir,
        windowsHide: true,
        shell: false,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: pyEnv,
      }
    );

    const entry: RunningBridgeEntry = {
      modId: mod.id,
      displayName,
      port,
      scriptPath,
      scriptSha256,
      installedAt: mod.installedAt,
      token: sessionToken,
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
        this.persistRunningPids();
      }
      this.appendBridgeLog(mod.id, `[spawn-error] ${err.message}`, sessionToken);
      if (!entry.stopping && this.isCurrentGeneration(mod.id, gen)) {
        this.emitStatus({
          modId: mod.id,
          displayName,
          state: 'error',
          port,
          message: `「${displayName}」启动异常：${err.message}`,
        });
      }
    });

    child.on('exit', (code) => {
      if (this.running.get(mod.id) === entry) {
        this.running.delete(mod.id);
        this.persistRunningPids();
      }
      if (!entry.stopping && this.isCurrentGeneration(mod.id, gen)) {
        const lastLog = this.getBridgeLogs(mod.id).slice(-1)[0] || `退出码 ${code ?? 'unknown'}`;
        this.emitStatus({
          modId: mod.id,
          displayName,
          state: 'error',
          port,
          message: `「${displayName}」后台进程已意外退出（${lastLog.slice(0, 120)}）`,
        });
      }
    });

    // Wait for loopback HTTP health endpoint (up to 15s)
    const probe = this.hooks.probeHealth ?? probeLoopbackHealth;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (!this.isCurrentGeneration(mod.id, gen) || entry.stopping) {
        if (child.exitCode === null) killChildTree(child, false);
        return;
      }
      if (child.exitCode !== null) {
        return;
      }
      const probeRes = await probe(port, healthPath, 1000);
      if (probeRes.ok) {
        if (!this.isCurrentGeneration(mod.id, gen) || entry.stopping) {
          if (child.exitCode === null) killChildTree(child, false);
          return;
        }
        this.emitStatus({
          modId: mod.id,
          displayName,
          state: 'running',
          port,
          pid: child.pid,
          message: `「${displayName}」已在后台启动（127.0.0.1:${port}）`,
        });
        return;
      }
      await delay(350);
    }

    // Timed out waiting for health endpoint
    if (this.isCurrentGeneration(mod.id, gen) && !entry.stopping) {
      entry.stopping = true;
      if (this.running.get(mod.id) === entry) {
        this.running.delete(mod.id);
        this.persistRunningPids();
      }
      killChildTree(child, false);
      this.emitStatus({
        modId: mod.id,
        displayName,
        state: 'error',
        port,
        message: `「${displayName}」启动超时（127.0.0.1:${port} 无响应）`,
      });
    }
  }

  public stopModBridge(
    modId: string,
    options?: { silent?: boolean; reason?: string }
  ): void {
    this.nextGeneration(modId);
    const flight = this.inFlightStarts.get(modId);
    if (flight) {
      this.inFlightStarts.delete(modId);
      if (flight.auxChild && flight.auxChild.exitCode === null) {
        killChildTree(flight.auxChild, false);
      }
    }
    const entry = this.running.get(modId);
    const prevStatus = this.statuses.get(modId);
    if (entry) {
      entry.stopping = true;
      this.running.delete(modId);
      killChildTree(entry.child, false);
      this.persistRunningPids();
      if (!options?.silent) {
        this.emitStatus({
          modId,
          displayName: entry.displayName,
          state: 'stopped',
          port: entry.port,
          message: options?.reason || `已关闭后台「${entry.displayName}」`,
        });
      }
      return;
    }
    if (
      prevStatus &&
      (prevStatus.state === 'installing' || prevStatus.state === 'starting' || prevStatus.state === 'running')
    ) {
      if (!options?.silent) {
        this.emitStatus({
          modId,
          displayName: prevStatus.displayName,
          state: 'stopped',
          port: prevStatus.port,
          message: options?.reason || `已关闭后台「${prevStatus.displayName}」`,
        });
      }
    }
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
    this.persistRunningPids();
  }
}
