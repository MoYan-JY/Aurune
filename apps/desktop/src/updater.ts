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
import { DEFAULT_UPDATE_SETTINGS } from '@meloharbor/shared';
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

export const DEFAULT_UPDATE_FEED_URLS: string[] = [
  'https://github.com/MoYan-JY/Aurune/releases/download/win-stable/update-manifest.json',
  // Layer 1: Aurune Official Cloudflare Edge Mirror (streamed, HTTP 206 Range, smart edge cache)
  'https://dl.moyan-aurune.workers.dev/latest/update-manifest.json',
  // Layer 2 & 3: Verified China Domestic GitHub Release Mirrors (Ed25519 + SHA-256 zero-trust guarded)
  'https://gh-proxy.org/https://github.com/MoYan-JY/Aurune/releases/latest/download/update-manifest.json',
  'https://ghfast.top/https://github.com/MoYan-JY/Aurune/releases/latest/download/update-manifest.json',
  // Layer 4: Official GitHub Releases Direct Fallback (Aurune primary + legacy MeloHarbor fallback)
  'https://github.com/MoYan-JY/Aurune/releases/latest/download/update-manifest.json',
  'https://github.com/MoYan-JY/MeloHarbor/releases/latest/download/update-manifest.json',
];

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
  allowLoopbackHttp?: boolean;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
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
    timeoutMs?: number
  ): Promise<Response> {
    const fetcher = this.opts.fetchImpl ?? ((u: string, i?: RequestInit) => fetch(u, i));
    const effectiveTimeout = timeoutMs ?? this.opts.requestTimeoutMs ?? 8000;
    const ctrl = new AbortController();
    const outerSignal = init.signal;
    const onOuterAbort = () => ctrl.abort();
    if (outerSignal) {
      if (outerSignal.aborted) ctrl.abort();
      else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
    const timer = setTimeout(() => ctrl.abort(), effectiveTimeout);
    try {
      return await fetcher(url, { ...init, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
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

  /**
   * Checks for updates across ordered mirrors (customFeedUrls -> defaultFeedUrls) with Ed25519 signature verification.
   */
  public async checkForUpdates(options?: {
    manual?: boolean;
    channel?: UpdateChannel;
    feedUrls?: string[];
  }): Promise<UpdateStateSnapshot> {
    if (this.checkInFlight) return this.checkInFlight;
    if (this.state.status === 'downloading' || this.state.status === 'verifying' || this.state.status === 'installing') {
      return this.getState();
    }

    const run = async (): Promise<UpdateStateSnapshot> => {
      const cfg = await this.opts.getSettings();
      const channel: UpdateChannel = options?.channel ?? cfg.channel ?? DEFAULT_UPDATE_SETTINGS.channel;
      const allowLoopback = this.opts.allowLoopbackHttp !== false;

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

      let verifiedManifestBytes: Buffer | null = null;
      let lastError = '所有更新镜像源均不可达，请稍后重试';
      let signatureRejected = false;

      for (const feedUrl of dedupedFeeds) {
        const { manifestUrl, sigUrl, host } = resolveManifestPairUrls(feedUrl);
        try {
          const [mRes, sRes] = await Promise.all([
            this.fetchWithTimeout(manifestUrl, { headers: { 'Cache-Control': 'no-cache' } }),
            this.fetchWithTimeout(sigUrl, { headers: { 'Cache-Control': 'no-cache' } }),
          ]);
          if (!mRes.ok) {
            lastError = `镜像 ${host} 返回 HTTP ${mRes.status}`;
            continue;
          }
          if (!sRes.ok) {
            lastError = `镜像 ${host} 缺少数字签名文件 (HTTP ${sRes.status})`;
            continue;
          }
          const rawBytes = Buffer.from(await mRes.arrayBuffer());
          const sigText = (await sRes.text()).trim();
          const sigOk = verifyManifestSignature(rawBytes, sigText, this.opts.publicKeyPem);
          if (!sigOk) {
            signatureRejected = true;
            lastError = `安全校验失败：镜像 ${host} 的更新清单 Ed25519 签名无效，已拒绝加载`;
            // Do NOT trust tampered mirror; try next mirror only if another healthy mirror exists
            continue;
          }
          verifiedManifestBytes = rawBytes;
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          lastError = `镜像 ${host} 连接失败：${msg.includes('abort') ? '请求超时' : msg}`;
        }
      }

      const checkedAt = new Date().toISOString();
      await this.opts.saveSettings({ lastCheckedAt: checkedAt });

      if (!verifiedManifestBytes) {
        if (!options?.manual && !signatureRejected) {
          // Silent background check failures stay unobtrusive in idle
          return this.setState({
            status: 'idle',
            channel,
            lastCheckedAt: checkedAt,
            error: null,
          });
        }
        return this.setState({
          status: 'error',
          channel,
          lastCheckedAt: checkedAt,
          error: lastError,
        });
      }

      try {
        const manifest = parseAndValidateManifest(verifiedManifestBytes, allowLoopback);
        const release = selectChannelRelease(manifest, channel);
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
      let downloadCompleted = false;
      let lastError = '所有下载镜像均失败，请稍后重试';

      for (const mirrorUrl of artifact.urls) {
        if (abortCtrl.signal.aborted) break;
        const mirrorHost = new URL(mirrorUrl).host;

        let existingBytes = 0;
        if (fs.existsSync(partPath)) {
          const stat = fs.statSync(partPath);
          if (stat.size > 0 && stat.size < artifact.size) {
            existingBytes = stat.size;
          } else if (stat.size >= artifact.size) {
            // Possibly already completed on disk, jump straight to verify
            downloadCompleted = true;
            break;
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

        try {
          const headers: Record<string, string> = {};
          if (existingBytes > 0) {
            headers.Range = `bytes=${existingBytes}-`;
          }
          const res = await this.fetchWithTimeout(
            mirrorUrl,
            { headers, signal: abortCtrl.signal },
            Math.max(15_000, this.opts.requestTimeoutMs ?? 15_000)
          );

          if (res.status === 416) {
            fs.rmSync(partPath, { force: true });
            existingBytes = 0;
            lastError = `镜像 ${mirrorHost} 返回 Range 416，正在重新尝试`;
            continue;
          }
          if (!res.ok && res.status !== 206) {
            lastError = `镜像 ${mirrorHost} 下载失败 (HTTP ${res.status})`;
            continue;
          }

          const isPartial = res.status === 206 && existingBytes > 0;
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
          });

          let receivedBytes = startOffset;
          let ewmaSpeed = 0;
          let lastEmitTs = Date.now();
          let lastEmitBytes = receivedBytes;

          const reader = res.body?.getReader();
          if (!reader) {
            writeStream.close();
            lastError = `镜像 ${mirrorHost} 返回空响应体`;
            continue;
          }

          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (abortCtrl.signal.aborted) {
                throw new Error('DOWNLOAD_CANCELLED');
              }
              const chunk = Buffer.from(value);
              await new Promise<void>((resolve, reject) => {
                if (!writeStream.write(chunk)) {
                  writeStream.once('drain', resolve);
                  writeStream.once('error', reject);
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
          } finally {
            await new Promise<void>((resolve) => writeStream.end(resolve));
          }

          downloadCompleted = true;
          break;
        } catch (err) {
          if (abortCtrl.signal.aborted || (err instanceof Error && err.message === 'DOWNLOAD_CANCELLED')) {
            return this.setState({
              status: 'available',
              error: null,
              progress: null,
            });
          }
          const msg = err instanceof Error ? err.message : String(err);
          lastError = `镜像 ${mirrorHost} 下载中断：${msg}`;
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
        return this.setState({
          status: 'error',
          error: lastError,
        });
      }

      // Gate 2: Full-file streaming SHA-256 verification against signed manifest
      this.setState({
        status: 'verifying',
        progress: {
          percent: 100,
          receivedBytes: artifact.size,
          totalBytes: artifact.size,
          bytesPerSec: 0,
          etaSeconds: 0,
          activeMirrorHost: this.state.progress?.activeMirrorHost ?? null,
        },
      });

      const verified = await verifyFileSha256(partPath, artifact.sha256);
      if (!verified.ok) {
        // Immediately destroy corrupt/tampered .part file!
        fs.rmSync(partPath, { force: true });
        const fallback = await this.fallbackToFull();
        if (fallback) return fallback;
        return this.setState({
          status: 'error',
          downloadedFilePath: null,
          progress: null,
          error: `安装包 SHA-256 校验未通过（已自动删除损坏文件），请重试或切换更新源`,
        });
      }

      fs.renameSync(partPath, finalPath);
      return this.setState({
        status: 'ready_to_install',
        downloadedFilePath: finalPath,
        progress: {
          percent: 100,
          receivedBytes: artifact.size,
          totalBytes: artifact.size,
          bytesPerSec: 0,
          etaSeconds: 0,
          activeMirrorHost: this.state.progress?.activeMirrorHost ?? null,
        },
        error: null,
      });
    };

    this.downloadInFlight = run().finally(() => {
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
