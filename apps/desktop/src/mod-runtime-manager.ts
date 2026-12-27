// SPDX-License-Identifier: GPL-3.0-only
// Copyright © 2026 · 作者：MoYan

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ModManagedRuntimeInfo,
  ModRecommendedRuntimeOffer,
  ModRuntimeInstallPhase,
  ModRuntimeInstallProgress,
} from '@meloharbor/shared';
import { checkFreeDiskSpace } from './macos-security.js';
import {
  buildAllowlistedHostEnv,
  formatPythonTuple,
  isWindowsStorePythonStub,
  parsePythonVersionTuple,
  satisfiesPythonVersionRange,
} from './mod-bridge-supervisor.js';
import builtinCatalogJson from './runtime-catalog.builtin.json';
import { extractTarGz, inspectTarGz } from './safe-tar.js';
import { isProxyRefusedError, readChunkWithIdleTimeout } from './updater.js';
import { isAllowedUpdateUrl, verifyFileSha256, verifyManifestSignature } from './updater-verify.js';

const CATALOG_TAG_BASE = 'https://github.com/MoYan-JY/Aurune/releases/download/runtime-catalog-stable';

/** China-direct self-host first, then domestic mirrors, then the official origin. */
export const DEFAULT_RUNTIME_CATALOG_URLS: string[] = [
  'https://aurune.pages.dev/dl/latest/runtime-catalog.json',
  `https://gh-proxy.org/${CATALOG_TAG_BASE}/runtime-catalog.json`,
  'https://dl.moyan-aurune.workers.dev/latest/runtime-catalog.json',
  `${CATALOG_TAG_BASE}/runtime-catalog.json`,
];

const CATALOG_TTL_MS = 10 * 60_000;
const CATALOG_RETRY_MS = 60_000;
const CATALOG_DEADLINE_MS = 12_000;
const MAX_CATALOG_BYTES = 1024 * 1024;
const MAX_ARTIFACT_BYTES = 512 * 1024 * 1024;
const VERSION_RE = /^3\.\d{1,2}\.\d{1,2}$/;
const PLATFORM_ARCH_RE = /^(?:win32|darwin|linux)-(?:x64|arm64)$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const PYTHON_BASENAME_RE = /^python(?:3(?:\.\d{1,2})?)?(?:\.exe)?$/i;

export interface RuntimeArtifact {
  archiveType: 'tar.gz';
  sizeBytes: number;
  sha256: string;
  executableRelPath: string;
  urls: string[];
}

export interface RuntimeCatalogEntry {
  runtime: 'python';
  version: string;
  label: string;
  recommended: boolean;
  artifacts: Record<string, RuntimeArtifact>;
}

export interface RuntimeCatalog {
  schemaVersion: 1;
  generatedAt: string;
  runtimes: RuntimeCatalogEntry[];
}

interface InstalledRuntimeRecord {
  runtime: 'python';
  version: string;
  executableRelPath: string;
  installedAt: string;
  sizeBytes: number;
}

interface RuntimeConfigFile {
  customPaths: { python?: string };
  installed: InstalledRuntimeRecord[];
}

type ExecResult = { ok: boolean; stdout: string; stderr: string; code: number | null };
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ModRuntimeManagerOptions {
  platform?: NodeJS.Platform;
  arch?: string;
  publicKeyPem?: string;
  /** Plain HTTP on 127.0.0.1 is only for automated tests. */
  allowLoopbackHttp?: boolean;
  catalogUrls?: string[];
  builtinCatalog?: unknown;
  connectTimeoutMs?: number;
  streamIdleTimeoutMs?: number;
  /** A source below this speed for a whole window gives way to the next one. */
  slowSourceWindowMs?: number;
  minSourceBytesPerSecond?: number;
  fetchImpl?: FetchLike;
  /** Used when the system proxy refuses the connection. */
  directFetchImpl?: FetchLike;
  execFileFn?: (
    file: string,
    args: string[],
    options: { timeoutMs: number; env: NodeJS.ProcessEnv; signal?: AbortSignal }
  ) => Promise<ExecResult>;
  onProgress?: (progress: ModRuntimeInstallProgress) => void;
  /** Called once an installation is committed, so waiting companion services can start. */
  onInstalled?: (runtime: ModManagedRuntimeInfo, modId?: string) => void;
}

export interface ModRuntimeInstallResult {
  ok: boolean;
  runtime?: ModManagedRuntimeInfo;
  error?: string;
  cancelled?: boolean;
}

class InstallCancelledError extends Error {
  constructor() {
    super('已取消安装');
  }
}

class SlowSourceError extends Error {
  constructor(readonly bytesPerSecond: number) {
    super('下载速度过慢');
  }
}

function isSafeRelPath(rel: unknown): rel is string {
  return (
    typeof rel === 'string' &&
    rel.length > 0 &&
    rel.length <= 200 &&
    !/[\\:\0]/.test(rel) &&
    rel.split('/').every((s) => s !== '' && s !== '.' && s !== '..')
  );
}

/**
 * Validates a catalog whose signature was already checked. Entries this client does not understand
 * (other runtimes, archive types or platforms) are skipped, so new ones never break old clients.
 */
export function parseRuntimeCatalog(raw: unknown, allowLoopbackHttp = false): RuntimeCatalog {
  const src = raw as Partial<RuntimeCatalog> | null;
  if (!src || typeof src !== 'object' || src.schemaVersion !== 1 || !Array.isArray(src.runtimes)) {
    throw new Error('运行时目录格式不受支持');
  }
  const runtimes: RuntimeCatalogEntry[] = [];
  for (const item of src.runtimes as unknown[]) {
    const entry = item as Partial<RuntimeCatalogEntry> | null;
    if (!entry || entry.runtime !== 'python' || !VERSION_RE.test(String(entry.version))) continue;
    const artifacts: Record<string, RuntimeArtifact> = {};
    for (const [key, value] of Object.entries(entry.artifacts ?? {})) {
      const art = value as Partial<RuntimeArtifact> | null;
      if (!PLATFORM_ARCH_RE.test(key) || !art || art.archiveType !== 'tar.gz') continue;
      const size = Number(art.sizeBytes);
      if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ARTIFACT_BYTES) continue;
      if (!SHA256_RE.test(String(art.sha256)) || !isSafeRelPath(art.executableRelPath)) continue;
      const urls = (Array.isArray(art.urls) ? art.urls : []).filter(
        (u): u is string => typeof u === 'string' && isAllowedUpdateUrl(u, allowLoopbackHttp)
      );
      if (urls.length === 0) continue;
      artifacts[key] = {
        archiveType: 'tar.gz',
        sizeBytes: size,
        sha256: String(art.sha256).toLowerCase(),
        executableRelPath: art.executableRelPath,
        urls,
      };
    }
    if (Object.keys(artifacts).length === 0) continue;
    runtimes.push({
      runtime: 'python',
      version: String(entry.version),
      label: String(entry.label || `独立 Python ${entry.version}`).slice(0, 80),
      recommended: entry.recommended === true,
      artifacts,
    });
  }
  return { schemaVersion: 1, generatedAt: String(src.generatedAt ?? ''), runtimes };
}

export function describeRuntimeSource(url: string): string {
  const host = new URL(url).hostname.toLowerCase();
  if (host === 'aurune.pages.dev') return 'aurune.pages.dev';
  if (host === 'github.com') return '官方源';
  return '国内镜像源';
}

function toTuple(version: string): [number, number, number] {
  const [a, b, c] = version.split('.').map(Number);
  return [a, b, c];
}

function compareVersions(a: string, b: string): number {
  const x = toTuple(a);
  const y = toTuple(b);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

function defaultExecFile(
  file: string,
  args: string[],
  options: { timeoutMs: number; env: NodeJS.ProcessEnv; signal?: AbortSignal }
): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        windowsHide: true,
        timeout: options.timeoutMs,
        maxBuffer: 1024 * 1024,
        env: options.env,
        signal: options.signal,
      },
      (err, stdout, stderr) =>
        resolve({
          ok: !err,
          stdout: String(stdout || ''),
          stderr: String(stderr || err?.message || ''),
          code: err ? (typeof err.code === 'number' ? err.code : null) : 0,
        })
    );
  });
}

/** Windows virus scanners briefly lock freshly written files, so renames are retried. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 12 || !['EPERM', 'EBUSY', 'EACCES'].includes(String(code))) throw err;
      await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
    }
  }
}

async function removeQuietly(target: string): Promise<void> {
  await fs.promises
    .rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
    .catch(() => undefined);
}

/**
 * Installs signed portable runtimes into `<userData>/melomods/_runtime/` for Mods whose companion
 * service needs an interpreter the computer does not have. Nothing is added to PATH or the registry.
 */
export class ModRuntimeManager {
  private readonly rootDir: string;
  private readonly downloadsDir: string;
  private readonly configPath: string;
  private readonly platformArch: string;
  private readonly builtinCatalog: RuntimeCatalog;
  private onlineCatalog: { value: RuntimeCatalog; at: number } | null = null;
  private catalogFailedAt = 0;
  private catalogRequest: Promise<boolean> | null = null;
  private activeJob: { abort: AbortController; promise: Promise<ModRuntimeInstallResult> } | null = null;
  private removing = false;
  private disposed = false;
  private readonly startupCleanup: Promise<void>;

  constructor(
    userDataDir: string,
    private readonly opts: ModRuntimeManagerOptions = {}
  ) {
    this.rootDir = path.join(userDataDir, 'melomods', '_runtime');
    this.downloadsDir = path.join(this.rootDir, '.downloads');
    this.configPath = path.join(this.rootDir, 'runtime-config.json');
    this.platformArch = `${opts.platform ?? process.platform}-${opts.arch ?? process.arch}`;
    this.builtinCatalog = parseRuntimeCatalog(
      opts.builtinCatalog ?? builtinCatalogJson,
      opts.allowLoopbackHttp === true
    );
    // Anything left here belongs to an installation that was interrupted by a crash or power loss.
    this.startupCleanup = removeQuietly(this.downloadsDir);
  }

  // ---- Saved state -------------------------------------------------------------------------

  private readConfig(): RuntimeConfigFile {
    try {
      const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<RuntimeConfigFile>;
      const custom = raw.customPaths?.python;
      return {
        customPaths: typeof custom === 'string' && path.isAbsolute(custom) ? { python: custom } : {},
        installed: (Array.isArray(raw.installed) ? raw.installed : []).filter(
          (r): r is InstalledRuntimeRecord =>
            r?.runtime === 'python' && VERSION_RE.test(String(r.version)) && isSafeRelPath(r.executableRelPath)
        ),
      };
    } catch {
      return { customPaths: {}, installed: [] };
    }
  }

  private writeConfig(config: RuntimeConfigFile): void {
    fs.mkdirSync(this.rootDir, { recursive: true, mode: 0o700 });
    const tmp = `${this.configPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, this.configPath);
    } catch (err) {
      fs.rmSync(tmp, { force: true });
      throw err;
    }
  }

  private getInstallDir(version: string): string {
    return path.join(this.rootDir, 'python', version);
  }

  private toInfo(record: InstalledRuntimeRecord, customPath: string | null): ModManagedRuntimeInfo {
    const installDir = this.getInstallDir(record.version);
    return {
      runtime: 'python',
      version: record.version,
      executablePath: path.join(installDir, ...record.executableRelPath.split('/')),
      installDir,
      installedAt: record.installedAt,
      sizeBytes: record.sizeBytes,
      customPath,
    };
  }

  public listManagedRuntimes(): ModManagedRuntimeInfo[] {
    const config = this.readConfig();
    return config.installed
      .map((r) => this.toInfo(r, config.customPaths.python ?? null))
      .filter((info) => fs.existsSync(info.executablePath))
      .sort((a, b) => compareVersions(b.version, a.version));
  }

  public findInstalledRuntime(_runtime: 'python', versionRange?: string): ModManagedRuntimeInfo | null {
    return (
      this.listManagedRuntimes().find((r) => satisfiesPythonVersionRange(toTuple(r.version), versionRange)) ??
      null
    );
  }

  public getCustomExecutablePath(_runtime: 'python'): string | null {
    return this.readConfig().customPaths.python ?? null;
  }

  // ---- Interpreter checks ------------------------------------------------------------------

  private buildProbeEnv(): NodeJS.ProcessEnv {
    return {
      ...buildAllowlistedHostEnv(),
      PYTHONNOUSERSITE: '1',
      PYTHONSAFEPATH: '1',
      PYTHONUTF8: '1',
      PIP_DISABLE_PIP_VERSION_CHECK: '1',
    };
  }

  private exec(file: string, args: string[], timeoutMs: number, signal?: AbortSignal): Promise<ExecResult> {
    return (this.opts.execFileFn ?? defaultExecFile)(file, args, {
      timeoutMs,
      env: this.buildProbeEnv(),
      signal,
    });
  }

  /** Runs the interpreter and pip once. Returns null when both work and the version is as expected. */
  private async selfCheck(executable: string, version: string, signal?: AbortSignal): Promise<string | null> {
    const ver = await this.exec(executable, ['-s', '--version'], 30_000, signal);
    const found = parsePythonVersionTuple(`${ver.stdout} ${ver.stderr}`);
    if (!ver.ok || !found) return `解释器无法运行：${ver.stderr.trim().slice(0, 160) || '无输出'}`;
    if (formatPythonTuple(found) !== version) {
      return `解释器版本不符（应为 ${version}，实际为 ${formatPythonTuple(found)}）`;
    }
    const pip = await this.exec(executable, ['-s', '-m', 'pip', '--version'], 60_000, signal);
    return pip.ok ? null : `pip 无法运行：${pip.stderr.trim().slice(-160) || '无输出'}`;
  }

  /** Checks an interpreter the user picked in the file dialog and saves it when it fits. */
  public async setCustomExecutablePath(
    _runtime: 'python',
    executable: string,
    versionRange?: string
  ): Promise<{ ok: boolean; path?: string; version?: string; error?: string }> {
    const target = String(executable || '').trim();
    if (!path.isAbsolute(target) || !PYTHON_BASENAME_RE.test(path.basename(target))) {
      return { ok: false, error: '请选择 Python 解释器文件（例如 python.exe）' };
    }
    if (isWindowsStorePythonStub(target)) {
      return { ok: false, error: '这是微软商店的占位文件，不是真正的 Python，请选择实际安装目录中的 python.exe' };
    }
    if (!fs.existsSync(target)) return { ok: false, error: '所选文件不存在' };
    const res = await this.exec(target, ['-s', '--version'], 15_000);
    const tuple = parsePythonVersionTuple(`${res.stdout} ${res.stderr}`);
    if (!res.ok || !tuple) return { ok: false, error: '所选文件无法作为 Python 运行' };
    const version = formatPythonTuple(tuple);
    if (tuple[0] !== 3 || !satisfiesPythonVersionRange(tuple, versionRange)) {
      return {
        ok: false,
        version,
        error: `所选 Python ${version} 不符合要求（需要 ${versionRange ?? 'Python 3'}）`,
      };
    }
    this.writeConfig({ ...this.readConfig(), customPaths: { python: target } });
    return { ok: true, path: target, version };
  }

  public clearCustomExecutablePath(_runtime: 'python'): void {
    this.writeConfig({ ...this.readConfig(), customPaths: {} });
  }

  // ---- Signed catalog ----------------------------------------------------------------------

  private get catalog(): RuntimeCatalog {
    return this.onlineCatalog?.value ?? this.builtinCatalog;
  }

  private selectEntry(
    versionRange?: string
  ): { entry: RuntimeCatalogEntry; artifact: RuntimeArtifact } | null {
    const matches = this.catalog.runtimes
      .filter(
        (e) => e.artifacts[this.platformArch] && satisfiesPythonVersionRange(toTuple(e.version), versionRange)
      )
      .sort(
        (a, b) => Number(b.recommended) - Number(a.recommended) || compareVersions(b.version, a.version)
      );
    return matches[0] ? { entry: matches[0], artifact: matches[0].artifacts[this.platformArch] } : null;
  }

  /** Answers from memory so a missing interpreter is reported at once, even without a network. */
  public resolveBestOffer(_runtime: 'python', versionRange?: string): ModRecommendedRuntimeOffer | null {
    const best = this.selectEntry(versionRange);
    if (!best) return null;
    return {
      runtime: 'python',
      version: best.entry.version,
      label: best.entry.label,
      sizeBytes: best.artifact.sizeBytes,
      canOneClickInstall: true,
    };
  }

  /** Loads the newest signed catalog. Resolves to false when the known one stays in use. */
  public refreshCatalog(): Promise<boolean> {
    const now = Date.now();
    if (this.disposed) return Promise.resolve(false);
    if (this.onlineCatalog && now - this.onlineCatalog.at < CATALOG_TTL_MS) return Promise.resolve(false);
    if (now - this.catalogFailedAt < CATALOG_RETRY_MS) return Promise.resolve(false);
    this.catalogRequest ??= this.loadCatalog().finally(() => {
      this.catalogRequest = null;
    });
    return this.catalogRequest;
  }

  private async loadCatalog(): Promise<boolean> {
    const allowLoopback = this.opts.allowLoopbackHttp === true;
    const deadline = AbortSignal.timeout(CATALOG_DEADLINE_MS);
    for (const url of this.opts.catalogUrls ?? DEFAULT_RUNTIME_CATALOG_URLS) {
      if (deadline.aborted) break;
      if (!isAllowedUpdateUrl(url, allowLoopback)) continue;
      const signal = AbortSignal.any([deadline, AbortSignal.timeout(this.opts.connectTimeoutMs ?? 5000)]);
      try {
        const [json, sig] = await Promise.all([
          this.fetchSmall(url, signal),
          this.fetchSmall(url.replace(/\.json$/, '.sig'), signal),
        ]);
        if (!verifyManifestSignature(json, sig.toString('utf8'), this.opts.publicKeyPem)) {
          throw new Error('签名校验未通过，已丢弃');
        }
        const value = parseRuntimeCatalog(JSON.parse(json.toString('utf8')), allowLoopback);
        // A forgotten or cached release must not replace newer data this client already has.
        if (!(Date.parse(value.generatedAt) >= Date.parse(this.catalog.generatedAt))) {
          throw new Error('目录比当前使用的旧，已忽略');
        }
        this.onlineCatalog = { value, at: Date.now() };
        return true;
      } catch (err) {
        console.warn(
          `[mod-runtime] catalog source ${new URL(url).host} skipped: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
    this.catalogFailedAt = Date.now();
    return false;
  }

  private async fetchSmall(url: string, signal: AbortSignal): Promise<Buffer> {
    const res = await this.request(url, { signal, headers: { 'Cache-Control': 'no-cache' } });
    if (!res.ok || Number(res.headers.get('content-length') || 0) > MAX_CATALOG_BYTES) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`HTTP ${res.status}`);
    }
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MAX_CATALOG_BYTES) throw new Error('目录文件过大');
    return body;
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    const primary: FetchLike = this.opts.fetchImpl ?? ((u, i) => fetch(u, i));
    const direct = this.opts.directFetchImpl;
    const res = await primary(url, init).catch((err: unknown) => {
      if (!direct || !isProxyRefusedError(err)) throw err;
      return direct(url, init);
    });
    if (res.url && !isAllowedUpdateUrl(res.url, this.opts.allowLoopbackHttp === true)) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error('重定向至非 HTTPS 地址，已拒绝');
    }
    return res;
  }

  // ---- Installation ------------------------------------------------------------------------

  public installRuntime(req: {
    runtime: 'python';
    versionRange?: string;
    modId?: string;
  }): Promise<ModRuntimeInstallResult> {
    if (req.runtime !== 'python') return Promise.resolve({ ok: false, error: '不支持的运行环境' });
    if (this.disposed) return Promise.resolve({ ok: false, error: '宿主正在退出' });
    if (this.removing) return Promise.resolve({ ok: false, error: '正在删除运行环境，请稍后再安装' });
    if (this.activeJob) {
      // One installation at a time: a second click joins the running one.
      return this.activeJob.promise.then((res) => {
        if (!res.ok || !res.runtime) return res;
        return satisfiesPythonVersionRange(toTuple(res.runtime.version), req.versionRange)
          ? res
          : this.installRuntime(req);
      });
    }
    const abort = new AbortController();
    const promise = this.runInstall(req, abort.signal).finally(() => {
      if (this.activeJob?.abort === abort) this.activeJob = null;
    });
    this.activeJob = { abort, promise };
    return promise;
  }

  public cancelInstall(): boolean {
    if (!this.activeJob) return false;
    this.activeJob.abort.abort();
    return true;
  }

  /** Called while the app is quitting. */
  public cancelAll(): void {
    this.disposed = true;
    this.cancelInstall();
  }

  private async runInstall(
    req: { versionRange?: string; modId?: string },
    signal: AbortSignal
  ): Promise<ModRuntimeInstallResult> {
    const state = { version: '', downloaded: 0, total: 0, percent: 0, source: undefined as string | undefined };
    const emit = (phase: ModRuntimeInstallPhase, message: string) => {
      try {
        this.opts.onProgress?.({
          runtime: 'python',
          version: state.version,
          modId: req.modId,
          phase,
          percent: Math.min(100, Math.max(0, Math.round(state.percent))),
          downloadedBytes: state.downloaded,
          totalBytes: state.total,
          activeSourceLabel: state.source,
          message,
        });
      } catch {
        // A closed window must not break the installation
      }
    };
    const throwIfCancelled = () => {
      if (signal.aborted) throw new InstallCancelledError();
    };

    const token = crypto.randomBytes(4).toString('hex');
    const partPath = path.join(this.downloadsDir, `python-${token}.part`);
    const stagingDir = path.join(this.downloadsDir, `.staging-${token}`);
    const backupDir = path.join(this.downloadsDir, `.replaced-${token}`);

    try {
      state.version = this.selectEntry(req.versionRange)?.entry.version ?? '';
      emit('fetching_catalog', '正在获取运行环境目录…');
      await this.startupCleanup;
      throwIfCancelled();
      await Promise.race([
        this.refreshCatalog(),
        new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true })),
      ]);
      throwIfCancelled();

      const best = this.selectEntry(req.versionRange);
      if (!best) throw new Error(`暂无适用于当前系统的独立 Python（需要 ${req.versionRange ?? 'Python 3'}）`);
      const { entry, artifact } = best;
      state.version = entry.version;
      state.total = artifact.sizeBytes;

      const existing = this.listManagedRuntimes().find((r) => r.version === entry.version);
      if (existing && (await this.selfCheck(existing.executablePath, entry.version, signal)) === null) {
        state.percent = 100;
        emit('done', `独立 Python ${entry.version} 已就绪`);
        this.notifyInstalled(existing, req.modId);
        return { ok: true, runtime: existing };
      }
      throwIfCancelled();

      const disk = checkFreeDiskSpace(this.rootDir, artifact.sizeBytes * 12);
      if (!disk.ok) {
        throw new Error(`磁盘空间不足，至少需要 ${Math.ceil(disk.requiredBytes / 1024 / 1024)} MB`);
      }
      await fs.promises.mkdir(this.downloadsDir, { recursive: true, mode: 0o700 });

      await this.downloadVerified(artifact, partPath, signal, {
        onSource: (label, bytes) => {
          state.source = label;
          state.downloaded = bytes;
          state.percent = (bytes / artifact.sizeBytes) * 80;
          emit('downloading', `正在下载独立 Python ${entry.version}…`);
        },
        onVerifying: () => {
          state.downloaded = artifact.sizeBytes;
          state.percent = 80;
          emit('verifying', '正在校验 SHA-256…');
        },
      });
      throwIfCancelled();

      state.percent = 82;
      emit('extracting', '正在检查并解压…');
      const summary = await inspectTarGz(partPath, signal);
      if (!summary.entries.some((e) => e.path === artifact.executableRelPath)) {
        throw new Error('归档中缺少 Python 解释器');
      }
      let lastEmit = 0;
      await extractTarGz(partPath, stagingDir, {
        signal,
        onBytes: (written) => {
          const now = Date.now();
          if (now - lastEmit < 160) return;
          lastEmit = now;
          state.percent = 82 + (written / Math.max(1, summary.totalBytes)) * 12;
          emit('extracting', '正在解压…');
        },
      });
      throwIfCancelled();

      state.percent = 95;
      emit('self_checking', '正在自检 Python 与 pip…');
      const stagedExe = path.join(stagingDir, ...artifact.executableRelPath.split('/'));
      const problem = await this.selfCheck(stagedExe, entry.version, signal);
      throwIfCancelled();
      if (problem) throw new Error(`自检未通过：${problem}`);

      // Commit: the version folder only ever holds a complete, checked runtime.
      const finalDir = this.getInstallDir(entry.version);
      await fs.promises.mkdir(path.dirname(finalDir), { recursive: true, mode: 0o700 });
      const replaced = fs.existsSync(finalDir);
      if (replaced) await renameWithRetry(finalDir, backupDir);
      const record: InstalledRuntimeRecord = {
        runtime: 'python',
        version: entry.version,
        executableRelPath: artifact.executableRelPath,
        installedAt: new Date().toISOString(),
        sizeBytes: summary.totalBytes,
      };
      try {
        await renameWithRetry(stagingDir, finalDir);
        const config = this.readConfig();
        this.writeConfig({
          ...config,
          installed: [...config.installed.filter((r) => r.version !== entry.version), record],
        });
      } catch (err) {
        await removeQuietly(finalDir);
        if (replaced) await renameWithRetry(backupDir, finalDir).catch(() => undefined);
        throw err;
      }

      const info = this.toInfo(record, this.getCustomExecutablePath('python'));
      state.percent = 100;
      emit('done', `独立 Python ${entry.version} 已安装`);
      this.notifyInstalled(info, req.modId);
      return { ok: true, runtime: info };
    } catch (err) {
      if (signal.aborted) {
        emit('cancelled', '已取消安装');
        return { ok: false, cancelled: true, error: '已取消安装' };
      }
      const message = err instanceof Error ? err.message : String(err);
      emit('error', `安装失败：${message}`);
      return { ok: false, error: message };
    } finally {
      await Promise.all([partPath, stagingDir, backupDir].map(removeQuietly));
    }
  }

  private notifyInstalled(info: ModManagedRuntimeInfo, modId?: string): void {
    try {
      this.opts.onInstalled?.(info, modId);
    } catch {
      // The runtime is installed either way
    }
  }

  /** Tries each source in order and returns once the whole file matches the signed SHA-256. */
  private async downloadVerified(
    artifact: RuntimeArtifact,
    partPath: string,
    signal: AbortSignal,
    events: { onSource: (label: string, bytes: number) => void; onVerifying: () => void }
  ): Promise<void> {
    const problems: string[] = [];
    const slow: Array<{ url: string; bytesPerSecond: number }> = [];
    const tryUrl = async (url: string, mayGiveWay: boolean): Promise<boolean> => {
      const label = describeRuntimeSource(url);
      // A source that finished another source's partial file gets one clean retry on a bad checksum,
      // because the damaged bytes may not be its own.
      for (let attempt = 0; attempt < 2; attempt++) {
        if (signal.aborted) throw new InstallCancelledError();
        let resumed = false;
        try {
          resumed = await this.downloadOnce(url, artifact, partPath, signal, mayGiveWay, (bytes) =>
            events.onSource(label, bytes)
          );
        } catch (err) {
          if (signal.aborted) throw new InstallCancelledError();
          if (err instanceof SlowSourceError) {
            slow.push({ url, bytesPerSecond: err.bytesPerSecond });
            return false;
          }
          const message = err instanceof Error ? err.message : String(err);
          problems.push(`${label}：${message.startsWith('STREAM_IDLE_TIMEOUT') ? '下载长时间无响应' : message}`);
          break;
        }
        events.onVerifying();
        if ((await verifyFileSha256(partPath, artifact.sha256)).ok) return true;
        await fs.promises.rm(partPath, { force: true });
        problems.push(`${label}：SHA-256 校验未通过，已删除文件`);
        if (!resumed) break;
      }
      return false;
    };

    for (const url of artifact.urls) if (await tryUrl(url, true)) return;
    // Every other source failed too, so a slow one (the fastest first) may take as long as it needs.
    for (const { url } of slow.sort((a, b) => b.bytesPerSecond - a.bytesPerSecond)) {
      if (await tryUrl(url, false)) return;
    }
    throw new Error(`所有下载源均失败（${problems.join('；') || '没有可用的下载地址'}）`);
  }

  /** Downloads to `partPath`, resuming a shorter file left by the previous source. */
  private async downloadOnce(
    url: string,
    artifact: RuntimeArtifact,
    partPath: string,
    signal: AbortSignal,
    mayGiveWay: boolean,
    onBytes: (received: number) => void
  ): Promise<boolean> {
    if (!isAllowedUpdateUrl(url, this.opts.allowLoopbackHttp === true)) throw new Error('非 HTTPS 地址，已拒绝');
    let offset = await fs.promises.stat(partPath).then(
      (s) => s.size,
      () => 0
    );
    if (offset >= artifact.sizeBytes) offset = 0;
    onBytes(offset);

    const abort = new AbortController();
    const onAbort = () => abort.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    const connectTimer = setTimeout(onAbort, this.opts.connectTimeoutMs ?? 10_000);
    let file: fs.promises.FileHandle | null = null;
    try {
      let res: Response;
      try {
        res = await this.request(url, {
          signal: abort.signal,
          headers: offset > 0 ? { Range: `bytes=${offset}-` } : {},
        });
      } catch (err) {
        if (abort.signal.aborted && !signal.aborted) throw new Error('连接超时');
        throw err;
      } finally {
        clearTimeout(connectTimer);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (/text\/html/i.test(res.headers.get('content-type') || '')) throw new Error('返回了网页而不是文件');
      if (res.status === 206 && offset > 0) {
        const range = /^bytes\s+(\d+)-\d+\/(\d+|\*)$/i.exec((res.headers.get('content-range') || '').trim());
        if (!range || Number(range[1]) !== offset) throw new Error('断点续传位置不符');
      } else {
        offset = 0;
      }
      if (!res.body) throw new Error('空响应');

      file = await fs.promises.open(partPath, offset > 0 ? 'a' : 'w', 0o600);
      const reader = res.body.getReader();
      const windowMs = this.opts.slowSourceWindowMs ?? 20_000;
      const minSpeed = this.opts.minSourceBytesPerSecond ?? 40 * 1024;
      let received = offset;
      let lastEmit = 0;
      let windowStart = Date.now();
      let windowOffset = offset;
      for (;;) {
        const { done, value } = await readChunkWithIdleTimeout(
          reader,
          this.opts.streamIdleTimeoutMs ?? 15_000,
          signal
        );
        if (done || !value) break;
        received += value.byteLength;
        if (received > artifact.sizeBytes) {
          await file.truncate(0);
          throw new Error('文件大小超出预期');
        }
        await file.writeFile(value);
        const now = Date.now();
        if (now - lastEmit >= 160) {
          lastEmit = now;
          onBytes(received);
        }
        if (mayGiveWay && now - windowStart >= windowMs && received < artifact.sizeBytes) {
          const speed = ((received - windowOffset) / (now - windowStart)) * 1000;
          if (speed < minSpeed) throw new SlowSourceError(speed);
          windowStart = now;
          windowOffset = received;
        }
      }
      if (received !== artifact.sizeBytes) throw new Error('下载不完整');
      return offset > 0;
    } finally {
      signal.removeEventListener('abort', onAbort);
      abort.abort();
      await file?.close();
    }
  }

  // ---- Removal -----------------------------------------------------------------------------

  /** Stop the companion services that use the runtime before calling this. */
  public async removeManagedRuntime(
    _runtime: 'python',
    version?: string
  ): Promise<{ ok: boolean; error?: string }> {
    if (this.activeJob) return { ok: false, error: '正在安装运行环境，请先取消或等待完成' };
    if (version !== undefined && !VERSION_RE.test(version)) return { ok: false, error: '版本号无效' };
    if (this.removing) return { ok: false, error: '正在删除运行环境' };
    this.removing = true;
    try {
      const targets = this.readConfig().installed.filter((r) => version === undefined || r.version === version);
      for (const record of targets) {
        const dir = this.getInstallDir(record.version);
        if (!fs.existsSync(dir)) continue;
        // Moved aside first, so a file still in use cannot leave a half-deleted runtime behind.
        await fs.promises.mkdir(this.downloadsDir, { recursive: true, mode: 0o700 });
        const trash = path.join(this.downloadsDir, `.removed-${crypto.randomBytes(4).toString('hex')}`);
        await renameWithRetry(dir, trash);
        await removeQuietly(trash);
      }
      // Read again: a path may have been picked while the files were being deleted.
      const config = this.readConfig();
      const removed = new Set(targets.map((r) => r.version));
      this.writeConfig({ ...config, installed: config.installed.filter((r) => !removed.has(r.version)) });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: `运行环境仍被占用，请稍后重试（${err instanceof Error ? err.message : String(err)}）` };
    } finally {
      this.removing = false;
    }
  }
}
