// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  InstallFlavor,
  UpdateArtifact,
  UpdateChannel,
  UpdateChannelRelease,
  UpdateDeliveryMode,
  UpdateDownloadProgress,
  UpdateSettings,
  UpdateStateSnapshot,
} from '@meloharbor/shared';
import {
  AURUNE_SELF_HOST_ORIGIN,
  DEFAULT_UPDATE_SETTINGS,
  DEFAULT_WIN_UPDATE_FEED_URLS,
} from '@meloharbor/shared';
import {
  compareSemVer,
  getRawFs,
  isAllowedUpdateUrl,
  parseAndValidateManifest,
  readLocalAppPatchVersion,
  selectChannelRelease,
  verifyFileSha256,
  verifyManifestSignature,
} from './updater-verify.js';
import {
  buildAppPatchSwapScript,
  buildMacAppPatchSwapScript,
  buildMacFullZipSwapScript,
  buildNsisUpgradeWatchdogScript,
  buildPortableExeSwapScript,
  buildPortableZipSwapScript,
  computeAppPatchPlan,
  extractAndVerifyAppPatchZip,
  extractAndVerifyMacAppPatchZip,
  extractAndVerifyMacFullZip,
  extractAndVerifyPortableZip,
  hasSymlinkInTargetPaths,
  inspectMacAppCodesign,
  launchDetachedPosixShellScript,
  launchDetachedPowerShellScriptVerified,
  resolveMacAppBundlePath,
} from './updater-install.js';
import { checkFreeDiskSpace, MIN_UPDATE_FREE_DISK_BYTES } from './macos-security.js';
import {
  dismissPendingTransaction,
  executeTransactionRecovery,
  scanPendingUpdateTransactions,
  type RecoveryExecutionResult,
} from './updater-recovery.js';

export const DEFAULT_UPDATE_FEED_URLS: string[] = [...DEFAULT_WIN_UPDATE_FEED_URLS];

const SELF_HOST_URL_HOST = (() => {
  try {
    return new URL(AURUNE_SELF_HOST_ORIGIN).host.toLowerCase();
  } catch {
    return 'aurune.pages.dev';
  }
})();

export function isProxyRefusedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /ERR_PROXY_CONNECTION_FAILED|PROXY_CONNECTION_FAILED|proxy.*ECONNREFUSED|ECONNREFUSED.*127\.0\.0\.1/i.test(msg);
}

export async function readChunkWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleTimeoutMs: number,
  outerSignal?: AbortSignal
): Promise<{ done: boolean; value?: Uint8Array }> {
  if (outerSignal?.aborted) {
    throw new Error('DOWNLOAD_CANCELLED');
  }
  const safeIdleMs = Math.max(100, idleTimeoutMs);
  return new Promise<{ done: boolean; value?: Uint8Array }>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('DOWNLOAD_CANCELLED'));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (outerSignal) outerSignal.removeEventListener('abort', onAbort);
      reject(new Error(`STREAM_IDLE_TIMEOUT_${safeIdleMs}`));
    }, safeIdleMs);
    if (outerSignal) {
      outerSignal.addEventListener('abort', onAbort, { once: true });
    }
    reader.read().then(
      (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (outerSignal) outerSignal.removeEventListener('abort', onAbort);
        resolve(res);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (outerSignal) outerSignal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export interface MeloUpdaterOptions {
  currentVersion: string;
  currentDisplayVersion: string;
  currentElectronVersion?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  flavor: InstallFlavor;
  execPath: string;
  portableExecutableFile?: string;
  updatesDir: string;
  recoveryDir?: string;
  verifyLibraryDbPath?: string;
  publicKeyPem?: string;
  defaultFeedUrls?: string[];
  updatedFromVersion?: string | null;
  updateFailedNotice?: string | null;
  requestTimeoutMs?: number;
  primaryProbeTimeoutMs?: number;
  raceGraceMs?: number;
  streamIdleTimeoutMs?: number;
  allowLoopbackHttp?: boolean;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  /** Optional proxy-bypass direct fetch fallback when Windows system proxy is stale/dead (ERR_PROXY_CONNECTION_FAILED). */
  directFetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  getSettings: () => Promise<UpdateSettings>;
  saveSettings: (patch: Partial<UpdateSettings>) => Promise<UpdateSettings>;
  onStateChange?: (snapshot: UpdateStateSnapshot) => void;
  ensureBackup?: () => Promise<void>;
  onBeforeInstall?: () => Promise<void>;
  onQuitForInstall?: () => void;
  onOpenDmgFallback?: (dmgPath: string) => void;
}

function resolveManifestPairUrls(feedUrl: string): { manifestUrl: string; sigUrl: string; host: string } {
  const trimmed = feedUrl.trim();
  let manifestUrl = trimmed;
  if (!trimmed.toLowerCase().endsWith('.json')) {
    manifestUrl = `${trimmed.replace(/\/+$/, '')}/update-manifest.json`;
  }
  const sigUrl = manifestUrl.replace(/\.json$/i, '.sig');
  const host = new URL(manifestUrl).host;
  return { manifestUrl, sigUrl, host };
}

function resolveMacPlatformBucket(release: UpdateChannelRelease, arch: string) {
  const key = arch === 'x64' ? 'darwin-x64' : 'darwin-arm64';
  return release.platforms?.[key] ?? null;
}

function pickFullArtifactForFlavor(
  release: UpdateChannelRelease,
  flavor: InstallFlavor,
  arch: string = process.arch
): UpdateArtifact | null {
  if (flavor === 'mac_app') {
    const bucket = resolveMacPlatformBucket(release, arch);
    return bucket?.zip ?? bucket?.dmg ?? release.artifacts.zip ?? release.artifacts.dmg ?? null;
  }
  if (flavor === 'mac_readonly') {
    const bucket = resolveMacPlatformBucket(release, arch);
    return bucket?.dmg ?? bucket?.zip ?? release.artifacts.dmg ?? release.artifacts.zip ?? null;
  }
  if (flavor === 'nsis') {
    return release.artifacts.nsis ?? release.artifacts.portable_exe ?? release.artifacts.portable_zip ?? null;
  }
  if (flavor === 'portable_exe') {
    return release.artifacts.portable_exe ?? release.artifacts.nsis ?? release.artifacts.portable_zip ?? null;
  }
  if (flavor === 'portable_zip') {
    return release.artifacts.portable_zip ?? release.artifacts.portable_exe ?? release.artifacts.nsis ?? null;
  }
  // dev mode: preview platform artifact
  const macBucket = resolveMacPlatformBucket(release, arch);
  return (
    release.artifacts.portable_exe ??
    release.artifacts.nsis ??
    release.artifacts.portable_zip ??
    macBucket?.zip ??
    macBucket?.dmg ??
    null
  );
}

function isDirWritable(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath)) return false;
    const probe = path.join(dirPath, `.meloharbor-write-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

export async function selectBestDeliveryForFlavor(
  release: UpdateChannelRelease,
  opts: {
    flavor: InstallFlavor;
    execPath: string;
    currentElectronVersion: string;
    arch?: string;
    isMacFormallySigned?: boolean;
  }
): Promise<{
  artifact: UpdateArtifact | null;
  updateMode: UpdateDeliveryMode;
  deltaSummary: UpdateStateSnapshot['deltaSummary'];
}> {
  const arch = opts.arch ?? process.arch;

  // macOS dual-track ASAR-aware decision:
  // 1) Ad-hoc community build + writable .app + matching electronVersion + matching asarSha256 + zero symlinks -> delta app_patch
  // 2) Apple Developer formally signed/notarized build, OR app.asar/Electron changed, OR read-only -> full .zip / .dmg
  if (opts.flavor === 'mac_app') {
    const bucket = resolveMacPlatformBucket(release, arch);
    const macPatch = bucket?.app_patch ?? release.artifacts.app_patch;
    const appBundle = resolveMacAppBundlePath(opts.execPath);
    if (macPatch && appBundle) {
      const formallySigned =
        opts.isMacFormallySigned !== undefined
          ? opts.isMacFormallySigned
          : (() => {
              const sig = inspectMacAppCodesign(appBundle);
              return Boolean(sig.signed && !sig.adHoc && sig.teamId);
            })();
      const electronMatches =
        Boolean(opts.currentElectronVersion) && macPatch.electronVersion === opts.currentElectronVersion;
      const resourcesDir = path.join(appBundle, 'Contents', 'Resources');
      const writable = isDirWritable(resourcesDir) && isDirWritable(appBundle);
      const hasSymlink = hasSymlinkInTargetPaths(
        appBundle,
        macPatch.files.map((f) => f.path)
      );

      const localPatchVer = readLocalAppPatchVersion(appBundle, 'darwin');
      let hostCodeMatches = false;
      if (macPatch.desktopCodeSha256 && localPatchVer?.desktopCodeSha256) {
        hostCodeMatches = localPatchVer.desktopCodeSha256 === macPatch.desktopCodeSha256;
      } else if (macPatch.asarSha256) {
        const localAsar = path.join(appBundle, 'Contents', 'Resources', 'app.asar');
        const rawFs = getRawFs();
        if (rawFs.existsSync(localAsar)) {
          const res = await verifyFileSha256(localAsar, macPatch.asarSha256);
          hostCodeMatches = res.ok;
        }
      }

      if (!formallySigned && electronMatches && hostCodeMatches && writable && !hasSymlink) {
        const plan = await computeAppPatchPlan(appBundle, macPatch);
        return {
          artifact: macPatch,
          updateMode: 'delta_patch',
          deltaSummary: {
            totalFiles: plan.totalFiles,
            changedFiles: plan.changedFiles.length,
            unchangedFiles: plan.unchangedFiles.length,
            obsoleteFiles: plan.obsoleteFiles.length,
          },
        };
      }
    }
    return {
      artifact: pickFullArtifactForFlavor(release, opts.flavor, arch),
      updateMode: 'full_package',
      deltaSummary: null,
    };
  }

  if (opts.flavor === 'mac_readonly') {
    return {
      artifact: pickFullArtifactForFlavor(release, opts.flavor, arch),
      updateMode: 'full_package',
      deltaSummary: null,
    };
  }

  const patch = release.artifacts.app_patch;
  if (patch && (opts.flavor === 'nsis' || opts.flavor === 'portable_zip')) {
    const installDir = path.dirname(opts.execPath);
    const electronMatches =
      Boolean(opts.currentElectronVersion) && patch.electronVersion === opts.currentElectronVersion;
    const resourcesDir = path.join(installDir, 'resources');
    const writable = isDirWritable(resourcesDir) && isDirWritable(installDir);

    let koffiMatches = true;
    if (patch.koffiSha256) {
      const localKoffi = path.join(installDir, 'resources', 'koffi', 'win32_x64', 'koffi.node');
      if (!fs.existsSync(localKoffi)) {
        koffiMatches = false;
      } else {
        const res = await verifyFileSha256(localKoffi, patch.koffiSha256);
        koffiMatches = res.ok;
      }
    }

    const localPatchVer = readLocalAppPatchVersion(installDir, 'win32');
    const requiresHostCodeCheck = Boolean(patch.desktopCodeSha256 || patch.asarSha256);
    let hostCodeMatches = !requiresHostCodeCheck;
    if (patch.desktopCodeSha256 && localPatchVer?.desktopCodeSha256) {
      hostCodeMatches = localPatchVer.desktopCodeSha256 === patch.desktopCodeSha256;
    } else if (patch.asarSha256) {
      const localAsar = path.join(installDir, 'resources', 'app.asar');
      const rawFs = getRawFs();
      if (!rawFs.existsSync(localAsar)) {
        hostCodeMatches = false;
      } else {
        const res = await verifyFileSha256(localAsar, patch.asarSha256);
        hostCodeMatches = res.ok;
      }
    }

    if (electronMatches && koffiMatches && hostCodeMatches && writable) {
      const plan = await computeAppPatchPlan(installDir, patch);
      return {
        artifact: patch,
        updateMode: 'delta_patch',
        deltaSummary: {
          totalFiles: plan.totalFiles,
          changedFiles: plan.changedFiles.length,
          unchangedFiles: plan.unchangedFiles.length,
          obsoleteFiles: plan.obsoleteFiles.length,
        },
      };
    }
  }

  return {
    artifact: pickFullArtifactForFlavor(release, opts.flavor, arch),
    updateMode: 'full_package',
    deltaSummary: null,
  };
}

export class MeloUpdaterController {
  private readonly opts: MeloUpdaterOptions;
  private readonly recoveryDir: string;
  private state: UpdateStateSnapshot;
  private checkInFlight: Promise<UpdateStateSnapshot> | null = null;
  private downloadInFlight: Promise<UpdateStateSnapshot> | null = null;
  private downloadAbort: AbortController | null = null;
  private fullFallbackAttemptedVersions = new Set<string>();
  private lastWinningFeedHost: string | null = null;
  private lastPrimaryFeedFailed = false;
  private preferDirectBypassProxy = false;

  constructor(opts: MeloUpdaterOptions) {
    this.opts = opts;
    this.recoveryDir = opts.recoveryDir || path.join(path.dirname(opts.updatesDir), 'update-recovery');
    this.state = {
      status: 'idle',
      currentVersion: opts.currentVersion,
      currentDisplayVersion: opts.currentDisplayVersion,
      flavor: opts.flavor,
      channel: DEFAULT_UPDATE_SETTINGS.channel,
      lastCheckedAt: null,
      availableRelease: null,
      selectedArtifact: null,
      updateMode: 'full_package',
      deltaSummary: null,
      downloadedFilePath: null,
      progress: null,
      error: opts.updateFailedNotice ?? null,
      updatedFromVersion: opts.updatedFromVersion ?? null,
      pendingRecovery: null,
    };
  }

  public getRecoveryDir(): string {
    return this.recoveryDir;
  }

  public refreshPendingRecovery(opts?: {
    excludePids?: number[];
    checkLiveProcess?: (targetDir: string, childPid: number | null) => boolean;
  }): UpdateStateSnapshot {
    const pending = scanPendingUpdateTransactions(this.recoveryDir, opts);
    return this.setState({
      pendingRecovery: pending[0] ?? null,
    });
  }

  public recoverPendingTransaction(
    txId?: string,
    opts?: {
      excludePids?: number[];
      checkLiveProcess?: (targetDir: string, childPid: number | null) => boolean;
    }
  ): RecoveryExecutionResult & { state: UpdateStateSnapshot } {
    const list = scanPendingUpdateTransactions(this.recoveryDir, opts);
    const chosen = txId ? list.find((item) => item.txId === txId) : list[0];
    if (!chosen) {
      const state = this.setState({ pendingRecovery: null });
      return {
        ok: false,
        restoredCount: 0,
        deletedCount: 0,
        verifiedCount: 0,
        failedPaths: [],
        message: '未发现待恢复的未完成更新事务。',
        state,
      };
    }
    const result = executeTransactionRecovery(chosen.txDir, {
      excludePids: opts?.excludePids,
      checkLiveProcess: opts?.checkLiveProcess,
      verifyLibraryDbPath: this.opts.verifyLibraryDbPath,
    });
    const nextState = this.refreshPendingRecovery(opts);
    return { ...result, state: nextState };
  }

  public dismissPendingRecovery(txId?: string): UpdateStateSnapshot {
    const list = scanPendingUpdateTransactions(this.recoveryDir);
    const chosen = txId ? list.find((item) => item.txId === txId) : list[0];
    if (chosen) {
      dismissPendingTransaction(chosen.txDir);
    }
    return this.refreshPendingRecovery();
  }

  public getState(): UpdateStateSnapshot {
    return { ...this.state };
  }

  private setState(patch: Partial<UpdateStateSnapshot>): UpdateStateSnapshot {
    this.state = { ...this.state, ...patch };
    this.opts.onStateChange?.(this.getState());
    return this.getState();
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit = {},
    timeoutMs?: number,
    forceDirect = false
  ): Promise<Response> {
    const primaryFetcher =
      (forceDirect || this.preferDirectBypassProxy) && this.opts.directFetchImpl
        ? this.opts.directFetchImpl
        : (this.opts.fetchImpl ?? ((u: string, i?: RequestInit) => fetch(u, i)));
    const effectiveTimeout = timeoutMs ?? this.opts.requestTimeoutMs ?? 8000;

    const runWith = async (fetcher: (u: string, i?: RequestInit) => Promise<Response>): Promise<Response> => {
      const ctrl = new AbortController();
      const outerSignal = init.signal;
      const onOuterAbort = () => ctrl.abort();
      if (outerSignal) {
        if (outerSignal.aborted) ctrl.abort();
        else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
      }
      const timer = setTimeout(() => ctrl.abort(), effectiveTimeout);
      try {
        const res = await fetcher(url, { ...init, signal: ctrl.signal });
        clearTimeout(timer);
        // NOTE: Intentionally keep `outerSignal -> ctrl.abort()` active while response body streams
        // so stall watchdogs & user Cancel immediately tear down hung TCP sockets!
        return res;
      } catch (err) {
        clearTimeout(timer);
        if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
        throw err;
      }
    };

    try {
      return await runWith(primaryFetcher);
    } catch (err) {
      // Windows stale-proxy self-heal: when Electron net.fetch hits ERR_PROXY_CONNECTION_FAILED
      // (dead local proxy left behind after proxy app crash), transparently retry direct!
      if (!forceDirect && !this.preferDirectBypassProxy && this.opts.directFetchImpl && isProxyRefusedError(err)) {
        const directRes = await runWith(this.opts.directFetchImpl);
        this.preferDirectBypassProxy = true;
        return directRes;
      }
      // Reverse self-heal: if user previously had a dead proxy (preferDirectBypassProxy = true)
      // and later enabled a working VPN/proxy, probe primary fetchImpl once ONLY when caller wasn't aborted;
      // if proxy is STILL dead (ERR_PROXY_CONNECTION_FAILED), keep preferDirectBypassProxy = true and preserve direct error!
      if (!forceDirect && this.preferDirectBypassProxy && this.opts.fetchImpl && !init.signal?.aborted) {
        try {
          const proxyRes = await runWith(this.opts.fetchImpl);
          this.preferDirectBypassProxy = false;
          return proxyRes;
        } catch (proxyErr) {
          if (isProxyRefusedError(proxyErr)) {
            throw err;
          }
          throw proxyErr;
        }
      }
      throw err;
    }
  }

  public async syncInitialSettings(): Promise<void> {
    try {
      const cfg = await this.opts.getSettings();
      this.setState({
        channel: cfg.channel,
        lastCheckedAt: cfg.lastCheckedAt,
      });
    } catch {
      // Non-fatal
    }
  }

  public async updateSettings(patch: Partial<UpdateSettings>): Promise<UpdateSettings> {
    const updated = await this.opts.saveSettings(patch);
    this.setState({
      channel: updated.channel,
      lastCheckedAt: updated.lastCheckedAt,
    });
    return updated;
  }

  public async skipVersion(version: string | null): Promise<UpdateStateSnapshot> {
    await this.opts.saveSettings({ skippedVersion: version });
    if (version && this.state.availableRelease?.version === version && !this.state.availableRelease.forceUpdate) {
      return this.setState({
        status: 'up_to_date',
        availableRelease: null,
        selectedArtifact: null,
        downloadedFilePath: null,
        progress: null,
        error: null,
      });
    }
    return this.getState();
  }

  private async probeSingleFeed(
    feedUrl: string,
    allowLoopback: boolean,
    channel: UpdateChannel,
    timeoutMs: number,
    outerSignal?: AbortSignal
  ): Promise<
    | {
        ok: true;
        rawBytes: Buffer;
        manifest: ReturnType<typeof parseAndValidateManifest>;
        release: UpdateChannelRelease | null;
        host: string;
        feedUrl: string;
      }
    | {
        ok: false;
        host: string;
        reason: string;
        signatureRejected: boolean;
        proxyRefused: boolean;
      }
  > {
    const { manifestUrl, sigUrl, host } = resolveManifestPairUrls(feedUrl);
    const probeAbort = new AbortController();
    const onOuterAbort = () => probeAbort.abort();
    if (outerSignal) {
      if (outerSignal.aborted) probeAbort.abort();
      else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
    const probeDeadlineTimer = setTimeout(() => probeAbort.abort(), Math.max(500, timeoutMs));
    const cancelQuiet = async (r?: Response) => {
      try {
        await r?.body?.cancel?.();
      } catch {
        // ignore
      }
    };
    try {
      const [mRes, sRes] = await Promise.all([
        this.fetchWithTimeout(
          manifestUrl,
          { headers: { 'Cache-Control': 'no-cache' }, signal: probeAbort.signal },
          timeoutMs
        ),
        this.fetchWithTimeout(
          sigUrl,
          { headers: { 'Cache-Control': 'no-cache' }, signal: probeAbort.signal },
          timeoutMs
        ),
      ]);
      if (mRes.url && !isAllowedUpdateUrl(mRes.url, allowLoopback)) {
        await Promise.all([cancelQuiet(mRes), cancelQuiet(sRes)]);
        return {
          ok: false,
          host,
          reason: `镜像 ${host} 重定向至非 HTTPS 地址，已拒绝`,
          signatureRejected: false,
          proxyRefused: false,
        };
      }
      if (sRes.url && !isAllowedUpdateUrl(sRes.url, allowLoopback)) {
        await Promise.all([cancelQuiet(mRes), cancelQuiet(sRes)]);
        return {
          ok: false,
          host,
          reason: `镜像 ${host} 签名重定向至非 HTTPS 地址，已拒绝`,
          signatureRejected: false,
          proxyRefused: false,
        };
      }
      if (!mRes.ok) {
        await Promise.all([cancelQuiet(mRes), cancelQuiet(sRes)]);
        return { ok: false, host, reason: `HTTP ${mRes.status}`, signatureRejected: false, proxyRefused: false };
      }
      if (!sRes.ok) {
        await Promise.all([cancelQuiet(mRes), cancelQuiet(sRes)]);
        return {
          ok: false,
          host,
          reason: `缺少数字签名文件 (HTTP ${sRes.status})`,
          signatureRejected: false,
          proxyRefused: false,
        };
      }
      const mCt = String(mRes.headers?.get?.('content-type') || '').toLowerCase();
      const sCt = String(sRes.headers?.get?.('content-type') || '').toLowerCase();
      if (mCt.includes('text/html') || sCt.includes('text/html')) {
        await Promise.all([cancelQuiet(mRes), cancelQuiet(sRes)]);
        return {
          ok: false,
          host,
          reason: '返回异常 HTML 页面（非更新清单）',
          signatureRejected: false,
          proxyRefused: false,
        };
      }
      const manifestLen = Number(mRes.headers?.get?.('content-length') || 0);
      const sigLen = Number(sRes.headers?.get?.('content-length') || 0);
      if (manifestLen > 2 * 1024 * 1024 || sigLen > 4096) {
        await Promise.all([cancelQuiet(mRes), cancelQuiet(sRes)]);
        return { ok: false, host, reason: '清单或签名体积异常超限', signatureRejected: false, proxyRefused: false };
      }
      const [rawBuf, sigRaw] = await Promise.all([mRes.arrayBuffer(), sRes.text()]);
      const rawBytes = Buffer.from(rawBuf);
      const sigText = sigRaw.trim();
      if (rawBytes.byteLength === 0 || rawBytes.byteLength > 2 * 1024 * 1024 || sigText.length > 4096) {
        return { ok: false, host, reason: '清单或签名体积异常超限', signatureRejected: false, proxyRefused: false };
      }
      const sigOk = verifyManifestSignature(rawBytes, sigText, this.opts.publicKeyPem);
      if (!sigOk) {
        return {
          ok: false,
          host,
          reason: 'Ed25519 签名无效，已拒绝加载',
          signatureRejected: true,
          proxyRefused: false,
        };
      }
      const manifest = parseAndValidateManifest(rawBytes, allowLoopback);
      const release = selectChannelRelease(manifest, channel);
      return { ok: true, rawBytes, manifest, release, host, feedUrl };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const proxyRefused = isProxyRefusedError(err);
      const concise = proxyRefused
        ? '系统代理连接被拒绝 (ERR_PROXY_CONNECTION_FAILED)'
        : msg.toLowerCase().includes('abort')
          ? '请求超时'
          : msg;
      return { ok: false, host, reason: concise, signatureRejected: false, proxyRefused };
    } finally {
      clearTimeout(probeDeadlineTimer);
      if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
    }
  }

  private orderDownloadUrls(rawUrls: string[]): string[] {
    const valid = rawUrls.map((u) => u.trim()).filter(Boolean);
    if (valid.length <= 1) return valid;
    const hostOf = (u: string) => {
      try {
        return new URL(u).host.toLowerCase();
      } catch {
        return '';
      }
    };
    const winning = this.lastWinningFeedHost?.toLowerCase() || '';

    // Always keep self-host primary #1 unless checkForUpdates just proved self-host unreachable
    // and a different backup mirror succeeded (node affinity avoids double-stalling on a dead #1!).
    if (this.lastPrimaryFeedFailed && winning && winning !== SELF_HOST_URL_HOST) {
      const affinity = valid.filter((u) => hostOf(u) === winning);
      if (affinity.length > 0) {
        const rest = valid.filter((u) => hostOf(u) !== winning);
        return [...affinity, ...rest];
      }
    }
    // Otherwise ensure self-host URLs (if present anywhere in manifest) stay strictly first
    const selfUrls = valid.filter((u) => hostOf(u) === SELF_HOST_URL_HOST);
    if (selfUrls.length > 0) {
      const rest = valid.filter((u) => hostOf(u) !== SELF_HOST_URL_HOST);
      return [...selfUrls, ...rest];
    }
    return valid;
  }

  /**
   * Checks for updates across ordered mirrors:
   * 1. Probes customFeedUrls / self-hosted China-direct primary first with a bounded fast timeout (4.5s).
   * 2. If primary fails (or when racing multiple non-self-host mirrors), races backup mirrors in parallel
   *    and picks the HIGHEST Ed25519-verified SemVer release (prevents stale third-party CDN caches from masking updates!).
   */
  public async checkForUpdates(options?: {
    manual?: boolean;
    channel?: UpdateChannel;
    feedUrls?: string[];
  }): Promise<UpdateStateSnapshot> {
    if (this.checkInFlight) return this.checkInFlight;
    if (
      this.downloadInFlight ||
      this.state.status === 'downloading' ||
      this.state.status === 'verifying' ||
      this.state.status === 'installing'
    ) {
      return this.getState();
    }

    const run = async (): Promise<UpdateStateSnapshot> => {
      const cfg = await this.opts.getSettings();
      const channel: UpdateChannel = options?.channel ?? cfg.channel ?? DEFAULT_UPDATE_SETTINGS.channel;
      const allowLoopback = this.opts.allowLoopbackHttp !== false;

      const customSet = new Set(
        (cfg.customFeedUrls ?? []).map((u) => u.trim()).filter((u) => Boolean(u) && isAllowedUpdateUrl(u, allowLoopback))
      );
      const rawFeedList = [
        ...(options?.feedUrls ?? []),
        ...(cfg.customFeedUrls ?? []),
        ...(this.opts.defaultFeedUrls ?? DEFAULT_UPDATE_FEED_URLS),
      ]
        .map((u) => u.trim())
        .filter((u) => Boolean(u) && isAllowedUpdateUrl(u, allowLoopback));

      const dedupedFeeds = Array.from(new Set(rawFeedList));
      if (dedupedFeeds.length === 0) {
        return this.setState({
          status: 'error',
          channel,
          error: '未配置有效的 HTTPS 更新源地址',
        });
      }

      this.setState({
        status: 'checking',
        channel,
        error: null,
      });

      const baseTimeout = this.opts.requestTimeoutMs ?? 8000;
      const primaryTimeout = Math.min(baseTimeout, this.opts.primaryProbeTimeoutMs ?? 4500);
      const raceGraceMs = this.opts.raceGraceMs ?? Math.min(700, Math.max(120, Math.floor(baseTimeout * 0.5)));

      type VerifiedCandidate = {
        rawBytes: Buffer;
        manifest: ReturnType<typeof parseAndValidateManifest>;
        release: UpdateChannelRelease | null;
        host: string;
        feedUrl: string;
      };

      const verifiedCandidates: VerifiedCandidate[] = [];
      const feedDiagnostics: string[] = [];
      let signatureRejected = false;
      let sawProxyRefused = false;

      const pickBestCandidate = (list: VerifiedCandidate[]): VerifiedCandidate | null => {
        if (list.length === 0) return null;
        return list.reduce((best, cur) => {
          if (!best.release) return cur;
          if (!cur.release) return best;
          try {
            const cmp = compareSemVer(cur.release.version, best.release.version);
            if (cmp > 0) return cur;
            if (cmp === 0 && cur.host.toLowerCase() === SELF_HOST_URL_HOST && best.host.toLowerCase() !== SELF_HOST_URL_HOST) {
              return cur;
            }
            return best;
          } catch {
            return best;
          }
        });
      };

      // Step 1: Fast-probe authoritative primary feed (customFeedUrls or self-host China-direct primary)
      const primaryFeed = dedupedFeeds[0];
      const backupFeeds = dedupedFeeds.slice(1);
      const primaryHost = resolveManifestPairUrls(primaryFeed).host.toLowerCase();
      const isAuthoritativePrimary =
        primaryHost === SELF_HOST_URL_HOST || customSet.has(primaryFeed);

      const primaryRes = await this.probeSingleFeed(primaryFeed, allowLoopback, channel, primaryTimeout);
      if (primaryRes.ok) {
        verifiedCandidates.push(primaryRes);
        this.lastPrimaryFeedFailed = false;
      } else {
        this.lastPrimaryFeedFailed = true;
        if (primaryRes.signatureRejected) signatureRejected = true;
        if (primaryRes.proxyRefused) sawProxyRefused = true;
        feedDiagnostics.push(`${primaryRes.host}: ${primaryRes.reason}`);
      }

      // Step 2: If authoritative primary succeeded, return in 1 fast hop!
      // Otherwise (primary failed OR non-authoritative multi-mirror list), race remaining backup feeds in parallel
      // with a short grace window after the first valid Ed25519 manifest so fresher mirrors beat stale caches!
      const shouldRaceBackups = backupFeeds.length > 0 && (!primaryRes.ok || !isAuthoritativePrimary);
      if (shouldRaceBackups) {
        const raceAbort = new AbortController();
        await new Promise<void>((resolveRace) => {
          let remaining = backupFeeds.length;
          let graceTimer: ReturnType<typeof setTimeout> | null = null;
          let resolved = false;
          const finish = () => {
            if (resolved) return;
            resolved = true;
            if (graceTimer) clearTimeout(graceTimer);
            // Immediately cancel any losing slow mirrors (e.g. GFW-blocked workers.dev) to free sockets & timers!
            raceAbort.abort();
            resolveRace();
          };
          const armGraceIfNeeded = () => {
            if (!graceTimer && verifiedCandidates.length > 0) {
              graceTimer = setTimeout(finish, raceGraceMs);
            }
          };
          // If primary already yielded a candidate (non-authoritative stale-check race), arm grace immediately
          armGraceIfNeeded();

          for (const backupUrl of backupFeeds) {
            void this.probeSingleFeed(backupUrl, allowLoopback, channel, baseTimeout, raceAbort.signal).then((res) => {
              if (resolved) return;
              if (res.ok) {
                verifiedCandidates.push(res);
                armGraceIfNeeded();
              } else {
                if (res.signatureRejected) signatureRejected = true;
                if (res.proxyRefused) sawProxyRefused = true;
                feedDiagnostics.push(`${res.host}: ${res.reason}`);
              }
              remaining -= 1;
              if (remaining <= 0) {
                finish();
              }
            });
          }
        });
      }

      const winner = pickBestCandidate(verifiedCandidates);
      const checkedAt = new Date().toISOString();
      await this.opts.saveSettings({ lastCheckedAt: checkedAt });

      if (!winner) {
        this.lastWinningFeedHost = null;
        if (!options?.manual && !signatureRejected) {
          return this.setState({
            status: 'idle',
            channel,
            lastCheckedAt: checkedAt,
            error: null,
          });
        }
        const proxyHint = sawProxyRefused
          ? '（检测到系统代理连接被拒绝，请检查或关闭系统代理后重试）'
          : '';
        const detail = feedDiagnostics.length > 0 ? feedDiagnostics.join(' | ') : '所有更新镜像源均不可达';
        return this.setState({
          status: 'error',
          channel,
          lastCheckedAt: checkedAt,
          error: signatureRejected
            ? `安全校验失败：${detail}`
            : `检查更新失败：${detail}${proxyHint}`,
        });
      }

      this.lastWinningFeedHost = winner.host;

      try {
        const manifest = winner.manifest;
        let release = winner.release;
        if (!release) {
          return this.setState({
            status: 'up_to_date',
            channel,
            lastCheckedAt: checkedAt,
            availableRelease: null,
            selectedArtifact: null,
            error: null,
          });
        }

        const cmp = compareSemVer(release.version, this.opts.currentVersion);
        if (cmp <= 0) {
          return this.setState({
            status: 'up_to_date',
            channel,
            lastCheckedAt: checkedAt,
            availableRelease: null,
            selectedArtifact: null,
            downloadedFilePath: null,
            progress: null,
            error: null,
          });
        }

        // Versions older than the publisher's minimum have to update, whatever the release says.
        if (
          release.minRequiredVersion &&
          compareSemVer(this.opts.currentVersion, release.minRequiredVersion) < 0
        ) {
          release = { ...release, forceUpdate: true };
        }

        if (!options?.manual && !release.forceUpdate && cfg.skippedVersion === release.version) {
          return this.setState({
            status: 'up_to_date',
            channel,
            lastCheckedAt: checkedAt,
            availableRelease: null,
            selectedArtifact: null,
            error: null,
          });
        }

        const selection = await selectBestDeliveryForFlavor(release, {
          flavor: this.opts.flavor,
          execPath: this.opts.execPath,
          currentElectronVersion: this.opts.currentElectronVersion ?? process.versions.electron ?? '',
          arch: this.opts.arch ?? process.arch,
        });
        const artifact = selection.artifact;
        if (!artifact) {
          return this.setState({
            status: 'error',
            channel,
            lastCheckedAt: checkedAt,
            error: `新版本 ${release.displayVersion} 暂未提供适配当前运行形态的安装包`,
          });
        }

        // Check if this exact verified artifact was already downloaded previously
        const finalPath = path.join(this.opts.updatesDir, release.version, artifact.fileName);
        if (fs.existsSync(finalPath)) {
          const checkHash = await verifyFileSha256(finalPath, artifact.sha256);
          if (checkHash.ok) {
            return this.setState({
              status: 'ready_to_install',
              channel,
              lastCheckedAt: checkedAt,
              availableRelease: release,
              selectedArtifact: artifact,
              updateMode: selection.updateMode,
              deltaSummary: selection.deltaSummary,
              downloadedFilePath: finalPath,
              progress: {
                percent: 100,
                receivedBytes: artifact.size,
                totalBytes: artifact.size,
                bytesPerSec: 0,
                etaSeconds: 0,
                activeMirrorHost: null,
              },
              error: null,
            });
          }
          try {
            fs.unlinkSync(finalPath);
          } catch {
            // ignore
          }
        }

        return this.setState({
          status: 'available',
          channel,
          lastCheckedAt: checkedAt,
          availableRelease: release,
          selectedArtifact: artifact,
          updateMode: selection.updateMode,
          deltaSummary: selection.deltaSummary,
          downloadedFilePath: null,
          progress: null,
          error: null,
        });
      } catch (err) {
        return this.setState({
          status: 'error',
          channel,
          lastCheckedAt: checkedAt,
          error: `更新清单校验异常：${err instanceof Error ? err.message : String(err)}`,
        });
      }
    };

    this.checkInFlight = run().finally(() => {
      this.checkInFlight = null;
    });
    return this.checkInFlight;
  }

  /**
   * Downloads the selected update artifact with HTTP 206 Range resume, multi-mirror failover,
   * throttled speed/ETA progress broadcast, and mandatory full-file SHA-256 verification.
   */
  private async fallbackToFull(): Promise<UpdateStateSnapshot | null> {
    const release = this.state.availableRelease;
    if (!release || this.state.updateMode !== 'delta_patch') return null;
    if (this.fullFallbackAttemptedVersions.has(release.version)) return null;
    const full = pickFullArtifactForFlavor(release, this.opts.flavor, this.opts.arch ?? process.arch);
    if (!full || full.fileName === this.state.selectedArtifact?.fileName) return null;
    this.fullFallbackAttemptedVersions.add(release.version);
    this.setState({ status: 'available', selectedArtifact: full, updateMode: 'full_package',
      downloadedFilePath: null, deltaSummary: null, error: null, progress: null });
    this.downloadInFlight = null;
    this.downloadAbort = null;
    return this.downloadUpdate();
  }

  public async downloadUpdate(): Promise<UpdateStateSnapshot> {
    if (this.downloadInFlight) return this.downloadInFlight;
    const release = this.state.availableRelease;
    const artifact = this.state.selectedArtifact;
    if (!release || !artifact) {
      return this.setState({
        status: 'error',
        error: '当前没有可下载的更新版本，请先检查更新',
      });
    }

    const run = async (): Promise<UpdateStateSnapshot> => {
      // Physical safety gate: ensure >= 800 MB free disk space before downloading/extracting
      const diskCheck = checkFreeDiskSpace(this.opts.updatesDir, MIN_UPDATE_FREE_DISK_BYTES);
      if (!diskCheck.ok) {
        const availMb = diskCheck.availableBytes !== null ? Math.round(diskCheck.availableBytes / (1024 * 1024)) : 0;
        return this.setState({
          status: 'error',
          error: `磁盘剩余空间不足（当前约 ${availMb} MB，至少需要 800 MB 可用空间以确保安全原子更新）`,
        });
      }

      const verDir = path.join(this.opts.updatesDir, release.version);
      fs.mkdirSync(verDir, { recursive: true, mode: 0o700 });
      const partPath = path.join(verDir, `${artifact.fileName}.part`);
      const finalPath = path.join(verDir, artifact.fileName);

      // If final verified file already exists, re-verify and return immediately
      if (fs.existsSync(finalPath)) {
        const verified = await verifyFileSha256(finalPath, artifact.sha256);
        if (verified.ok) {
          return this.setState({
            status: 'ready_to_install',
            downloadedFilePath: finalPath,
            progress: {
              percent: 100,
              receivedBytes: artifact.size,
              totalBytes: artifact.size,
              bytesPerSec: 0,
              etaSeconds: 0,
              activeMirrorHost: null,
            },
            error: null,
          });
        }
        fs.rmSync(finalPath, { force: true });
      }

      const abortCtrl = new AbortController();
      this.downloadAbort = abortCtrl;
      const allowLoopback = this.opts.allowLoopbackHttp !== false;
      let downloadCompleted = false;
      let verifiedMirrorHost: string | null = null;
      const mirrorDiagnostics: string[] = [];
      let sawProxyRefused = false;
      const connectTimeoutMs =
        this.opts.requestTimeoutMs !== undefined
          ? Math.max(200, this.opts.requestTimeoutMs)
          : 6_000;
      const streamIdleTimeoutMs = this.opts.streamIdleTimeoutMs ?? 20_000;

      // Pre-check any pre-existing `.part` whose size already reached/exceeded `artifact.size`:
      // if SHA-256 matches, skip network immediately; if corrupt/oversized, discard BEFORE entering mirror loop!
      if (fs.existsSync(partPath)) {
        try {
          const preStat = fs.statSync(partPath);
          if (artifact.size > 0 && preStat.size >= artifact.size) {
            const preVerify = preStat.size === artifact.size ? await verifyFileSha256(partPath, artifact.sha256) : { ok: false };
            if (preVerify.ok) {
              downloadCompleted = true;
            } else {
              fs.rmSync(partPath, { force: true });
            }
          }
        } catch {
          try {
            fs.rmSync(partPath, { force: true });
          } catch {
            // ignore
          }
        }
      }

      const orderedUrls = downloadCompleted ? [] : this.orderDownloadUrls(artifact.urls);

      for (const mirrorUrl of orderedUrls) {
        if (abortCtrl.signal.aborted) break;
        if (!isAllowedUpdateUrl(mirrorUrl, allowLoopback)) {
          mirrorDiagnostics.push('非法非 HTTPS 下载地址已拒绝');
          continue;
        }
        const mirrorHost = new URL(mirrorUrl).host;

        let existingBytes = 0;
        if (fs.existsSync(partPath)) {
          const stat = fs.statSync(partPath);
          if (stat.size > 0 && stat.size < artifact.size) {
            existingBytes = stat.size;
          } else if (artifact.size > 0 && stat.size >= artifact.size) {
            fs.rmSync(partPath, { force: true });
            existingBytes = 0;
          }
        }

        this.setState({
          status: 'downloading',
          error: null,
          progress: {
            percent: artifact.size > 0 ? Math.min(99, Math.round((existingBytes / artifact.size) * 100)) : 0,
            receivedBytes: existingBytes,
            totalBytes: artifact.size,
            bytesPerSec: 0,
            etaSeconds: null,
            activeMirrorHost: mirrorHost,
          },
        });

        const mirrorAbort = new AbortController();
        const onOuterAbort = () => mirrorAbort.abort();
        abortCtrl.signal.addEventListener('abort', onOuterAbort, { once: true });

        try {
          const headers: Record<string, string> = {};
          if (existingBytes > 0) {
            headers.Range = `bytes=${existingBytes}-`;
          }
          let res = await this.fetchWithTimeout(
            mirrorUrl,
            { headers, signal: mirrorAbort.signal },
            connectTimeoutMs
          );

          // Self-heal HTTP 416 once on the SAME healthy mirror by clearing stale `.part` and retrying from byte 0
          if (res.status === 416 && existingBytes > 0) {
            try {
              await res.body?.cancel?.();
            } catch {
              // ignore
            }
            fs.rmSync(partPath, { force: true });
            existingBytes = 0;
            res = await this.fetchWithTimeout(
              mirrorUrl,
              { headers: {}, signal: mirrorAbort.signal },
              connectTimeoutMs
            );
          }

          if (res.url && !isAllowedUpdateUrl(res.url, allowLoopback)) {
            try {
              await res.body?.cancel?.();
            } catch {
              // ignore
            }
            mirrorDiagnostics.push(`${mirrorHost}: 重定向至非 HTTPS 地址已拒绝`);
            continue;
          }
          if (res.status === 416) {
            try {
              await res.body?.cancel?.();
            } catch {
              // ignore
            }
            fs.rmSync(partPath, { force: true });
            existingBytes = 0;
            mirrorDiagnostics.push(`${mirrorHost}: Range 416`);
            continue;
          }
          if (!res.ok && res.status !== 206) {
            try {
              await res.body?.cancel?.();
            } catch {
              // ignore
            }
            mirrorDiagnostics.push(`${mirrorHost}: HTTP ${res.status}`);
            continue;
          }

          // Guard against captive portals / rate-limit HTML pages returning HTTP 200 for binary artifacts
          const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
          if (contentType.includes('text/html') && !artifact.fileName.toLowerCase().endsWith('.html')) {
            try {
              await res.body?.cancel?.();
            } catch {
              // ignore
            }
            mirrorDiagnostics.push(`${mirrorHost}: 返回异常 HTML 响应页（疑似限流或劫持）`);
            continue;
          }

          // Strict HTTP 206 Content-Range start-offset validation (prevents proxy returning bytes 0-... from corrupting .part!)
          let isPartial = res.status === 206 && existingBytes > 0;
          if (isPartial) {
            const contentRange = String(res.headers?.get?.('content-range') || '').trim();
            if (contentRange) {
              const rangeMatch = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange);
              const rangeStart = rangeMatch ? Number(rangeMatch[1]) : -1;
              const rangeTotal = rangeMatch && rangeMatch[3] !== '*' ? Number(rangeMatch[3]) : null;
              if (
                !rangeMatch ||
                rangeStart !== existingBytes ||
                (artifact.size > 0 && rangeTotal !== null && rangeTotal !== artifact.size)
              ) {
                try {
                  await res.body?.cancel?.();
                } catch {
                  // ignore
                }
                mirrorDiagnostics.push(`${mirrorHost}: Content-Range 偏移不匹配 (${contentRange})`);
                continue;
              }
            }
          }
          const startOffset = isPartial ? existingBytes : 0;
          const contentLengthHeader = Number(res.headers.get('content-length') || 0);
          const totalBytes =
            artifact.size > 0
              ? artifact.size
              : isPartial && contentLengthHeader > 0
                ? startOffset + contentLengthHeader
                : contentLengthHeader;

          const writeStream = fs.createWriteStream(partPath, {
            flags: isPartial ? 'a' : 'w',
            mode: 0o600,
          });
          let writeStreamError: Error | null = null;
          writeStream.on('error', (streamErr) => {
            writeStreamError = streamErr instanceof Error ? streamErr : new Error(String(streamErr));
          });

          let receivedBytes = startOffset;
          let ewmaSpeed = 0;
          let lastEmitTs = Date.now();
          let lastEmitBytes = receivedBytes;

          const reader = res.body?.getReader();
          if (!reader) {
            writeStream.destroy();
            mirrorDiagnostics.push(`${mirrorHost}: 空响应体`);
            continue;
          }

          let streamStalled = false;
          try {
            while (true) {
              if (writeStreamError) throw writeStreamError;
              const { done, value } = await readChunkWithIdleTimeout(
                reader,
                streamIdleTimeoutMs,
                abortCtrl.signal
              );
              if (done || !value) break;
              if (abortCtrl.signal.aborted) {
                throw new Error('DOWNLOAD_CANCELLED');
              }
              if (writeStreamError) throw writeStreamError;
              const chunk = Buffer.from(value);
              await new Promise<void>((resolve, reject) => {
                if (writeStreamError) {
                  reject(writeStreamError);
                  return;
                }
                if (!writeStream.write(chunk)) {
                  const onDrain = () => {
                    writeStream.off('error', onErr);
                    resolve();
                  };
                  const onErr = (e: Error) => {
                    writeStream.off('drain', onDrain);
                    reject(e);
                  };
                  writeStream.once('drain', onDrain);
                  writeStream.once('error', onErr);
                } else {
                  resolve();
                }
              });
              receivedBytes += chunk.length;

              const now = Date.now();
              const dtMs = now - lastEmitTs;
              if (dtMs >= 160) {
                const instSpeed = ((receivedBytes - lastEmitBytes) * 1000) / Math.max(1, dtMs);
                ewmaSpeed = ewmaSpeed > 0 ? ewmaSpeed * 0.65 + instSpeed * 0.35 : instSpeed;
                const remaining = Math.max(0, totalBytes - receivedBytes);
                const etaSeconds = ewmaSpeed > 1 ? Math.ceil(remaining / ewmaSpeed) : null;
                const percent = totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0;
                const progress: UpdateDownloadProgress = {
                  percent,
                  receivedBytes,
                  totalBytes,
                  bytesPerSec: Math.round(ewmaSpeed),
                  etaSeconds,
                  activeMirrorHost: mirrorHost,
                };
                this.setState({ status: 'downloading', progress });
                lastEmitTs = now;
                lastEmitBytes = receivedBytes;
              }
            }
          } catch (readErr) {
            if (readErr instanceof Error && readErr.message.startsWith('STREAM_IDLE_TIMEOUT_')) {
              streamStalled = true;
              mirrorAbort.abort();
              try {
                await reader.cancel();
              } catch {
                // ignore
              }
              mirrorDiagnostics.push(`${mirrorHost}: 下载流空闲超时(${Math.max(1, Math.round(streamIdleTimeoutMs / 1000))}s)，已保留断点切源`);
            } else {
              mirrorAbort.abort();
              try {
                await reader.cancel();
              } catch {
                // ignore
              }
              throw readErr;
            }
          } finally {
            // Strictly await `'close'` (NOT `'finish'`) so Windows releases the OS file descriptor
            // BEFORE subsequent `verifyFileSha256`, `fs.rmSync`, or `fs.renameSync`!
            await new Promise<void>((resolve) => {
              if (writeStream.closed) {
                resolve();
                return;
              }
              let settled = false;
              const doneClose = () => {
                if (settled) return;
                settled = true;
                resolve();
              };
              writeStream.once('close', doneClose);
              writeStream.once('error', () => {
                writeStream.destroy();
                doneClose();
              });
              if (writeStream.destroyed) {
                doneClose();
              } else if (!writeStream.writableEnded) {
                writeStream.end();
              }
            });
          }

          if (streamStalled) {
            // Preserve partial `.part` on disk so next mirror seamlessly resumes via HTTP 206 Range!
            continue;
          }

          // Exact byte-size guard BEFORE SHA-256: if truncated, try next mirror cleanly (preserving partial if smaller)
          if (artifact.size > 0 && receivedBytes !== artifact.size) {
            if (receivedBytes > artifact.size) {
              fs.rmSync(partPath, { force: true });
            }
            mirrorDiagnostics.push(`${mirrorHost}: 文件体积不完整 (${receivedBytes}/${artifact.size} B)`);
            continue;
          }

          // Gate 2 (IN-LOOP!): Full-file streaming SHA-256 verification BEFORE breaking out of mirror loop!
          // If this mirror served corrupt/tampered bytes, delete `.part` immediately and seamlessly fail over to next healthy mirror!
          this.setState({
            status: 'verifying',
            progress: {
              percent: 100,
              receivedBytes: artifact.size > 0 ? artifact.size : receivedBytes,
              totalBytes: artifact.size > 0 ? artifact.size : receivedBytes,
              bytesPerSec: 0,
              etaSeconds: 0,
              activeMirrorHost: mirrorHost,
            },
          });

          const verified = await verifyFileSha256(partPath, artifact.sha256);
          if (!verified.ok) {
            fs.rmSync(partPath, { force: true });
            mirrorDiagnostics.push(`${mirrorHost}: SHA-256 校验未通过（已删除损坏文件）`);
            continue;
          }

          downloadCompleted = true;
          verifiedMirrorHost = mirrorHost;
          break;
        } catch (err) {
          if (abortCtrl.signal.aborted || (err instanceof Error && err.message === 'DOWNLOAD_CANCELLED')) {
            return this.setState({
              status: 'available',
              error: null,
              progress: null,
            });
          }
          if (isProxyRefusedError(err)) sawProxyRefused = true;
          const msg = err instanceof Error ? err.message : String(err);
          const concise = isProxyRefusedError(err)
            ? '系统代理连接被拒绝 (ERR_PROXY_CONNECTION_FAILED)'
            : msg.toLowerCase().includes('abort')
              ? '连接超时'
              : msg;
          mirrorDiagnostics.push(`${mirrorHost}: ${concise}`);
        } finally {
          abortCtrl.signal.removeEventListener('abort', onOuterAbort);
        }
      }

      if (abortCtrl.signal.aborted) {
        return this.setState({
          status: 'available',
          error: null,
          progress: null,
        });
      }

      if (!downloadCompleted) {
        // Automatic seamless fallback from delta_patch -> full_package per AGENTS.md Section 3.1
        const fallback = await this.fallbackToFull();
        if (fallback) return fallback;
        const proxyHint = sawProxyRefused
          ? '（检测到系统代理连接被拒绝，请检查或关闭系统代理后重试）'
          : '';
        const summary =
          mirrorDiagnostics.length > 0
            ? `所有下载节点均失败：${mirrorDiagnostics.join(' | ')}${proxyHint}`
            : `所有下载镜像均失败，请稍后重试${proxyHint}`;
        return this.setState({
          status: 'error',
          downloadedFilePath: null,
          progress: null,
          error: summary,
        });
      }

      // Retry rename briefly on Windows EBUSY/EPERM (e.g. Defender transient scan lock on freshly verified binary)
      let renameErr: unknown = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          if (fs.existsSync(finalPath)) fs.rmSync(finalPath, { force: true });
          fs.renameSync(partPath, finalPath);
          renameErr = null;
          break;
        } catch (err) {
          renameErr = err;
          await new Promise<void>((r) => setTimeout(r, 80 * (attempt + 1)));
        }
      }
      if (renameErr) throw renameErr;
      return this.setState({
        status: 'ready_to_install',
        downloadedFilePath: finalPath,
        progress: {
          percent: 100,
          receivedBytes: artifact.size,
          totalBytes: artifact.size,
          bytesPerSec: 0,
          etaSeconds: 0,
          activeMirrorHost: verifiedMirrorHost ?? this.state.progress?.activeMirrorHost ?? null,
        },
        error: null,
      });
    };

    const settled = run().catch((err: unknown) =>
      // Without this the state stays on "verifying" and neither checking nor retrying works until a restart.
      // A verified `.part` is kept, so retrying does not download it again.
      this.setState({
        status: 'error',
        downloadedFilePath: null,
        progress: null,
        error: `保存更新文件失败，请稍后重试：${err instanceof Error ? err.message : String(err)}`,
      })
    );
    this.downloadInFlight = settled.finally(() => {
      this.downloadInFlight = null;
      this.downloadAbort = null;
    });
    return this.downloadInFlight;
  }

  public cancelDownload(): UpdateStateSnapshot {
    if (this.downloadAbort) {
      this.downloadAbort.abort();
      this.downloadAbort = null;
    }
    if (this.state.status === 'downloading') {
      return this.setState({
        status: 'available',
        progress: null,
        error: null,
      });
    }
    return this.getState();
  }

  /**
   * Executes safe pre-exit teardown (Win11 wallpaper detach + core-service SQLite WAL flush)
   * and triggers the flavor-specific atomic installer/swapper.
   */
  public async installAndRestart(): Promise<{ started: boolean; mode: InstallFlavor; message: string }> {
    const flavor = this.opts.flavor;
    if (flavor === 'dev') {
      return {
        started: false,
        mode: 'dev',
        message: '当前处于开发运行模式，已阻止覆盖开发目录；可点击查看发布页或使用打包版测试完整重启安装。',
      };
    }

    const filePath = this.state.downloadedFilePath;
    const artifact = this.state.selectedArtifact;
    if (!filePath || !artifact || !fs.existsSync(filePath)) {
      return {
        started: false,
        mode: flavor,
        message: '尚未找到已校验的安装包，请重新下载',
      };
    }

    // Re-verify SHA-256 immediately prior to launching installer
    const verified = await verifyFileSha256(filePath, artifact.sha256);
    if (!verified.ok) {
      fs.rmSync(filePath, { force: true });
      const fallback = await this.fallbackToFull();
      if (fallback) return fallback.status === 'ready_to_install' ? this.installAndRestart()
        : { started: false, mode: flavor, message: fallback.error || '全量更新已取消' };
      this.setState({
        status: 'error',
        downloadedFilePath: null,
        error: '安装前二次校验失败，已删除异常文件，请重新下载',
      });
      return {
        started: false,
        mode: flavor,
        message: '安装包完整性校验失败，请重新下载',
      };
    }

    const cfg = await this.opts.getSettings();
    // Pre-write disk space gate on Windows BEFORE backup/staging/extraction so low disk aborts cleanly
    if (flavor === 'nsis' || flavor === 'portable_zip' || flavor === 'portable_exe') {
      const targetCheckDir = path.dirname(
        flavor === 'portable_exe' ? this.opts.portableExecutableFile || this.opts.execPath : this.opts.execPath
      );
      fs.mkdirSync(this.recoveryDir, { recursive: true, mode: 0o700 });
      for (const checkPath of [targetCheckDir, this.recoveryDir]) {
        const disk = checkFreeDiskSpace(checkPath, MIN_UPDATE_FREE_DISK_BYTES);
        if (!disk.ok) {
          const availMb = disk.availableBytes !== null ? Math.round(disk.availableBytes / (1024 * 1024)) : 0;
          const message = `目标磁盘剩余空间不足（约 ${availMb} MB，至少需要 800 MB 可用空间），已中止安装并保留原版本。`;
          this.setState({ status: 'ready_to_install', error: message });
          return { started: false, mode: flavor, message };
        }
      }
    }
    try {
      await this.opts.ensureBackup?.();
    } catch (error) {
      const message = '备份验证失败，已暂停升级并保留原版本。' + String(error);
      this.setState({status: 'ready_to_install', error: message});
      return {started: false, mode: flavor, message};
    }
    const oldVer = this.opts.currentVersion;
    this.setState({ status: 'installing', error: null });

    try {
      // macOS read-only fallback (no /Applications write permission, /Volumes/, or /AppTranslocation/):
      // NEVER escalate privileges via sudo/osascript; reveal the SHA-256 verified .dmg/.zip in Finder!
      if (flavor === 'mac_readonly') {
        this.opts.onOpenDmgFallback?.(filePath);
        this.setState({ status: 'ready_to_install', error: null });
        return {
          started: true,
          mode: 'mac_readonly',
          message: '当前安装目录无写权限或处于只读磁盘映像，已在访达中定位已验签的新版安装包，请双击拖入「应用程序」完成升级。',
        };
      }

      // macOS installed .app bundle (delta app_patch OR full .zip transactional POSIX swap — ALL staged inside 0o700 recoveryDir!)
      if (flavor === 'mac_app') {
        const targetAppPath = resolveMacAppBundlePath(this.opts.execPath);
        if (!targetAppPath) {
          this.setState({ status: 'error', error: '无法解析当前 Aurune.app 路径' });
          return { started: false, mode: 'mac_app', message: '无法解析当前 Aurune.app 路径' };
        }
        fs.mkdirSync(this.recoveryDir, { recursive: true, mode: 0o700 });
        if (process.platform !== 'win32') {
          try {
            fs.chmodSync(this.recoveryDir, 0o700);
          } catch {
            // non-fatal
          }
        }
        for (const checkPath of [path.dirname(targetAppPath), this.recoveryDir]) {
          const diskCheck = checkFreeDiskSpace(checkPath, MIN_UPDATE_FREE_DISK_BYTES);
          if (!diskCheck.ok) {
            const msg = '目标磁盘剩余空间不足 800 MB，已中止更新以防损坏应用包';
            this.setState({ status: 'error', error: msg });
            return { started: false, mode: 'mac_app', message: msg };
          }
        }

        const macTargetVersion = this.state.availableRelease?.version || '';
        const bucket = this.state.availableRelease
          ? resolveMacPlatformBucket(this.state.availableRelease, this.opts.arch ?? process.arch)
          : null;
        const macPatch = bucket?.app_patch ?? this.state.availableRelease?.artifacts.app_patch;
        if (this.state.updateMode === 'delta_patch' && macPatch) {
          fs.mkdirSync(this.recoveryDir, { recursive: true, mode: 0o700 });
          const tempRoot = path.join(this.recoveryDir, `mac-patch-stage-${Date.now()}`);
          const extractDir = path.join(tempRoot, 'extracted');
          const backupDir = path.join(tempRoot, 'backup');
          const extracted = await extractAndVerifyMacAppPatchZip(filePath, extractDir, macPatch);
          if (!extracted.ok || !extracted.rootDir) {
            getRawFs().rmSync(tempRoot, { recursive: true, force: true });
            const fallback = await this.fallbackToFull();
            if (fallback) {
              return fallback.status === 'ready_to_install'
                ? this.installAndRestart()
                : { started: false, mode: 'mac_app', message: fallback.error || '全量更新已取消' };
            }
            this.setState({ status: 'error', error: extracted.error || 'macOS 差异补丁校验失败' });
            return { started: false, mode: 'mac_app', message: extracted.error || 'macOS 差异补丁校验失败' };
          }
          const plan = await computeAppPatchPlan(targetAppPath, macPatch);
          const script = buildMacAppPatchSwapScript({
            oldPid: process.pid,
            targetAppPath,
            stagedRootDir: extracted.rootDir,
            backupDir,
            changedFiles: plan.changedFiles,
            obsoleteFiles: plan.obsoleteFiles,
            oldVersion: oldVer,
            targetVersion: macTargetVersion,
            cleanupTempDir: tempRoot,
          });
          await this.opts.onBeforeInstall?.();
          launchDetachedPosixShellScript(script, this.recoveryDir, 'aurune-mac-delta');
          this.opts.onQuitForInstall?.();
          return {
            started: true,
            mode: 'mac_app',
            message: `正在执行 macOS 文件级差异更新（仅替换 ${plan.changedFiles.length} 个变动文件）并重启…`,
          };
        }

        // Full macOS .zip atomic swap (pre-verifies Zip-Slip, BundleID, codesign & Anti-Signature-Strip!)
        if (filePath.toLowerCase().endsWith('.dmg')) {
          this.opts.onOpenDmgFallback?.(filePath);
          this.setState({ status: 'ready_to_install', error: null });
          return {
            started: true,
            mode: 'mac_app',
            message: '已在访达中打开已验签的 .dmg 安装映像，请拖入「应用程序」完成替换。',
          };
        }
        fs.mkdirSync(this.recoveryDir, { recursive: true, mode: 0o700 });
        const tempRoot = path.join(this.recoveryDir, `mac-zip-stage-${Date.now()}`);
        const verifyDir = path.join(tempRoot, 'verify');
        const verifiedBundle = await extractAndVerifyMacFullZip(filePath, verifyDir, targetAppPath);
        if (!verifiedBundle.ok) {
          getRawFs().rmSync(tempRoot, { recursive: true, force: true });
          this.setState({ status: 'error', error: verifiedBundle.error || 'macOS 更新包安全校验失败' });
          return { started: false, mode: 'mac_app', message: verifiedBundle.error || 'macOS 更新包安全校验失败' };
        }
        getRawFs().rmSync(verifyDir, { recursive: true, force: true });
        const script = buildMacFullZipSwapScript({
          oldPid: process.pid,
          targetAppPath,
          verifiedZipPath: filePath,
          stagingDir: path.join(tempRoot, 'extract'),
          bakAppPath: `${targetAppPath}.bak`,
          oldVersion: oldVer,
          targetVersion: macTargetVersion,
          cleanupTempDir: tempRoot,
        });
        await this.opts.onBeforeInstall?.();
        launchDetachedPosixShellScript(script, this.recoveryDir, 'aurune-mac-swap');
        this.opts.onQuitForInstall?.();
        return {
          started: true,
          mode: 'mac_app',
          message: '正在原子替换 Aurune.app 并自动重启…',
        };
      }

      // Fast-path: File-level delta patch (ONLY replaces changed files & prunes obsolete hashed assets;
      // untouched Electron runtime & user files remain completely untouched!)
      const appPatch = this.state.availableRelease?.artifacts.app_patch;
      const targetVersion = this.state.availableRelease?.version || '';
      if (this.state.updateMode === 'delta_patch' && appPatch && (flavor === 'nsis' || flavor === 'portable_zip')) {
        const targetDir = path.dirname(this.opts.execPath);
        fs.mkdirSync(this.recoveryDir, { recursive: true, mode: 0o700 });
        const tempRoot = path.join(this.recoveryDir, `meloharbor-patch-stage-${Date.now()}`);
        const extractDir = path.join(tempRoot, 'extracted');
        const backupDir = path.join(tempRoot, 'backup');

        const extracted = await extractAndVerifyAppPatchZip(filePath, extractDir, appPatch);
        if (!extracted.ok || !extracted.rootDir) {
          getRawFs().rmSync(tempRoot, { recursive: true, force: true });
          const fallback = await this.fallbackToFull();
          if (fallback) return fallback.status === 'ready_to_install' ? this.installAndRestart()
            : { started: false, mode: flavor, message: fallback.error || '全量更新已取消' };
          this.setState({ status: 'error', error: extracted.error || '差异补丁预解压校验失败' });
          return { started: false, mode: flavor, message: extracted.error || '差异补丁预解压校验失败' };
        }

        const plan = await computeAppPatchPlan(targetDir, appPatch);
        const script = buildAppPatchSwapScript({
          oldPid: process.pid,
          targetDir,
          stagedRootDir: extracted.rootDir,
          backupDir,
          exePath: this.opts.execPath,
          changedFiles: plan.changedFiles,
          obsoleteFiles: plan.obsoleteFiles,
          oldVersion: oldVer,
          targetVersion,
          cleanupTempDir: tempRoot,
        });
        await launchDetachedPowerShellScriptVerified(script, 'meloharbor-delta-patch');
        await this.opts.onBeforeInstall?.();
        this.opts.onQuitForInstall?.();
        return {
          started: true,
          mode: flavor,
          message: `正在执行文件级差异更新（仅替换 ${plan.changedFiles.length} 个变动文件，跳过 ${plan.unchangedFiles.length} 个未变文件）并重启…`,
        };
      }

      if (flavor === 'nsis') {
        const installDir = path.dirname(this.opts.execPath);
        const script = buildNsisUpgradeWatchdogScript({
          oldPid: process.pid,
          setupExePath: filePath,
          installDir,
          launchExePath: this.opts.execPath,
          oldVersion: oldVer,
          silent: cfg.silentInstall !== false,
        });
        await launchDetachedPowerShellScriptVerified(script, 'meloharbor-nsis-upgrade');
        await this.opts.onBeforeInstall?.();
        this.opts.onQuitForInstall?.();
        return { started: true, mode: 'nsis', message: '正在启动安装程序并重启 Aurune…' };
      }

      if (flavor === 'portable_exe') {
        const targetExe = this.opts.portableExecutableFile || this.opts.execPath;
        const targetDir = path.dirname(targetExe);
        const stagedNewExe = path.join(targetDir, `.meloharbor-new-${Date.now()}.exe`);
        const bakPath = `${targetExe}.bak`;
        // Copy verified EXE alongside target first so rename is atomic on the same volume
        fs.copyFileSync(filePath, stagedNewExe);
        const script = buildPortableExeSwapScript({
          oldPid: process.pid,
          targetExePath: targetExe,
          stagedNewExePath: stagedNewExe,
          bakPath,
          oldVersion: oldVer,
        });
        await launchDetachedPowerShellScriptVerified(script, 'meloharbor-portable-swap');
        await this.opts.onBeforeInstall?.();
        this.opts.onQuitForInstall?.();
        return { started: true, mode: 'portable_exe', message: '正在原地原子替换便携版并重启…' };
      }

      // flavor === 'portable_zip'
      const targetDir = path.dirname(this.opts.execPath);
      fs.mkdirSync(this.recoveryDir, { recursive: true, mode: 0o700 });
      const extractTempDir = path.join(this.recoveryDir, `meloharbor-zip-stage-${Date.now()}`);
      const extracted = await extractAndVerifyPortableZip(filePath, extractTempDir);
      if (!extracted.ok || !extracted.rootDir) {
        getRawFs().rmSync(extractTempDir, { recursive: true, force: true });
        this.setState({ status: 'error', error: extracted.error || '预解压校验失败' });
        return { started: false, mode: 'portable_zip', message: extracted.error || '预解压校验失败' };
      }

      const script = buildPortableZipSwapScript({
        oldPid: process.pid,
        targetDir,
        extractedRootDir: extracted.rootDir,
        exeName: extracted.exeName || path.basename(this.opts.execPath) || 'Aurune.exe',
        bakExePath: `${this.opts.execPath}.bak`,
        oldVersion: oldVer,
        targetVersion,
        cleanupTempDir: extractTempDir,
      });
      await launchDetachedPowerShellScriptVerified(script, 'meloharbor-zip-swap');
      await this.opts.onBeforeInstall?.();
      this.opts.onQuitForInstall?.();
      return { started: true, mode: 'portable_zip', message: '正在覆盖更新程序文件并重启（保留全部个人文件）…' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setState({ status: 'error', error: `启动更新失败：${msg}` });
      return { started: false, mode: flavor, message: `启动更新失败：${msg}` };
    }
  }
}
