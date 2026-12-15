// SPDX-License-Identifier: GPL-3.0-only

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BrowserWindow,
  ClipboardItem as ElectronClipboardItem,
  app,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  systemPreferences,
  utilityProcess,
  type UtilityProcess,
} from 'electron';
import {
  classifyGpuHardware,
  type AppSettings,
  type CoreRpcRequest,
  type CoreRpcResponse,
  type DesktopLyricBroadcast,
  type GpuInfo,
  type MeloScenePack,
  type MacMenuBarLyricsMode,
  type MasterFxPresetId,
  type MiniCapsuleState,
  type PerformanceTelemetry,
  type ProviderAccountStatus,
  type ProviderId,
  type QualityTier,
  type SavedWeatherLocation,
  type SleepTimerState,
  type SmtcTrackPayload,
  type StageGatewaySettings,
  type StageLiveStatePayload,
  type UpdateChannel,
  type UpdateSettings,
  type UserProfileSettings,
  type VideoExportRequest,
  type WeatherLocationSearchInput,
} from '@meloharbor/shared';
import {
  APP_SEMVER,
  APP_VERSION,
  DEFAULT_MAC_UPDATE_FEED_URLS,
  DEFAULT_UPDATE_SETTINGS,
  executeSafeModNetFetch,
  isValidSavedWeatherLocation,
  LOCAL_PROTOCOL_SCHEME,
  MAC_APP_SEMVER,
  MAC_APP_VERSION,
  MAX_MELOSCENE_BYTES,
  type ModImportOptions,
  type ModNetFetchRequest,
  validateMeloScenePack,
} from '@meloharbor/shared';
import {
  allowLocalFile,
  allowRootDirectory,
  authorizeDroppedOrOpenedPaths,
  buildLocalMediaUrl,
  createLocalProtocolPolicy,
  handleLocalProtocolRequest,
  resolveAuthorizedLocalMediaUrl,
  validateRequestedPath,
} from './protocol-core.js';
import { DpapiCredentialVault, getProviderPartitionName, type StoredProviderCredential } from './vault.js';
import { clearProviderSessionPartition, openIsolatedProviderLogin } from './provider-login.js';
import { fetchLocalWeather, searchLocalWeatherLocations } from './weather.js';
import { WindowsNativeController } from './windows-native.js';
import { MacNativeController } from './macos-native.js';
import { HiFiMpvController, isSafeMpvBinaryPath } from './hifi-engine.js';
import { WallpaperModeController } from './wallpaper-mode.js';
import { VideoExportController, isSafeFfmpegBinaryPath, saveFastMp4WithDurationFix } from './video-export.js';
import { AudioTranscodeCache } from './transcode.js';
import { MeloModManager } from './melomod-loader.js';
import { ModCompanionBridgeSupervisor } from './mod-bridge-supervisor.js';
import { MeloUpdaterController } from './updater.js';
import {
  buildLocalFileUrl,
  clampWindowBoundsToDisplays,
  createDeepLinkRateLimiter,
  createOpenFileBatchQueue,
  detectMacInstallLocationNotice,
  isAllowedExternalUrl,
  isAllowedSessionPermission,
  parseSafeAuruneDeepLink,
  resolveRebuildableCacheRoot,
  sanitizeLogText,
} from './macos-security.js';
import {
  buildMacPendingRecoveryScript,
  buildPendingRecoveryScript,
  cleanupPostUpdateArtifacts,
  detectInstallFlavor,
  launchDetachedPosixShellScript,
  launchDetachedPowerShellScriptVerified,
  parseUpdatedFromArgs,
  resolveMacAppBundlePath,
  validateSwapReadyMarkerPath,
} from './updater-install.js';
import { compareSemVer, readLocalAppPatchVersion } from './updater-verify.js';
import { resolveWindowsUserDataDir } from './updater-recovery.js';
import {
  MAX_AVATAR_BYTES,
  clearManagedAvatars,
  detectImageBufferFormat,
  getManagedProfileDir,
  sanitizeNickname,
  sanitizeSignature,
  saveManagedAvatarBuffer,
  saveManagedAvatarDataUrl,
} from './profile-storage.js';

// Guard against Windows GUI broken-pipe (EPIPE) crashes when Electron or Node logs to a detached stdout/stderr pipe
for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', (err: NodeJS.ErrnoException) => {
    if (err?.code === 'EPIPE' || err?.code === 'ERR_STREAM_DESTROYED' || err?.code === 'EOF') {
      return;
    }
  });
}
process.on('uncaughtException', (err: NodeJS.ErrnoException) => {
  if (err?.code === 'EPIPE' || err?.code === 'ERR_STREAM_DESTROYED') {
    return;
  }
  try {
    const logDir = app.getPath('userData');
    fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
    const logFile = path.join(logDir, 'main-uncaught.log');
    const safeLine = sanitizeLogText(`[${new Date().toISOString()}] ${err?.stack || String(err)}\n`);
    fs.appendFileSync(logFile, safeLine, { encoding: 'utf-8', mode: 0o600 });
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(logFile, 0o600);
      } catch {
        // non-fatal
      }
    }
  } catch {
    // never cascade out of uncaughtException handler
  }
});

const RENDERER_DIAG_LOG_MAX_BYTES = 512 * 1024;
const RENDERER_DIAG_WINDOW_MS = 10_000;
const RENDERER_DIAG_MAX_PER_WINDOW = 30;
const RENDERER_DIAG_DEDUPE_MS = 5_000;
let rendererDiagWindowStart = 0;
let rendererDiagWindowCount = 0;
let rendererDiagLastKey = '';
let rendererDiagLastAt = 0;
let rendererDiagSuppressed = 0;

function sanitizeSingleLineToken(raw: string, maxLen: number): string {
  return String(raw || '')
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function appendRendererDiagnosticLog(category: string, detail: string): void {
  try {
    const now = Date.now();
    const safeCategory = sanitizeSingleLineToken(category || 'diag', 48) || 'diag';
    const bounded = String(detail || '').slice(0, 4096);
    const dedupeKey = `${safeCategory}|${bounded.slice(0, 240)}`;
    if (dedupeKey === rendererDiagLastKey && now - rendererDiagLastAt < RENDERER_DIAG_DEDUPE_MS) {
      rendererDiagSuppressed += 1;
      return;
    }
    if (now - rendererDiagWindowStart >= RENDERER_DIAG_WINDOW_MS) {
      rendererDiagWindowStart = now;
      rendererDiagWindowCount = 0;
    }
    if (rendererDiagWindowCount >= RENDERER_DIAG_MAX_PER_WINDOW) {
      rendererDiagSuppressed += 1;
      return;
    }
    rendererDiagWindowCount += 1;
    const suppressedNote =
      rendererDiagSuppressed > 0 ? ` (suppressed ${rendererDiagSuppressed} repeat/burst entries)` : '';
    rendererDiagSuppressed = 0;
    rendererDiagLastKey = dedupeKey;
    rendererDiagLastAt = now;

    const logDir = app.getPath('userData');
    fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
    const logFile = path.join(logDir, 'renderer-diagnostics.log');
    try {
      const st = fs.statSync(logFile);
      if (st.size >= RENDERER_DIAG_LOG_MAX_BYTES) {
        const prevFile = `${logFile}.prev`;
        try {
          fs.unlinkSync(prevFile);
        } catch {
          // ignore
        }
        fs.renameSync(logFile, prevFile);
      }
    } catch {
      // file does not exist yet
    }
    const safeLine = sanitizeLogText(`[${new Date().toISOString()}] [${safeCategory}]${suppressedNote} ${bounded}\n`);
    fs.appendFileSync(logFile, safeLine, { encoding: 'utf-8', mode: 0o600 });
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(logFile, 0o600);
      } catch {
        // non-fatal
      }
    }
  } catch {
    // never crash main process on diagnostics write
  }
}

// Register privileged custom protocol BEFORE app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: LOCAL_PROTOCOL_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: false,
    },
  },
]);

// Ensure consistent Windows AppUserModelId for SMTC & Taskbar grouping (kept stable across MeloHarbor -> Aurune upgrade)
if (process.platform === 'win32') {
  app.setAppUserModelId('com.meloharbor.player');
}

// Plan 1 Rebrand Data Continuity (Windows-only): preserve legacy MeloHarbor userData directory on upgrade so
// existing Windows users retain 100% of their SQLite library, playlists, vault.bin credentials, avatars, and settings.
// On macOS, cleanly use ~/Library/Application Support/Aurune (0o700) unless --user-data-dir is passed.
if (!process.argv.some((arg) => arg.startsWith('--user-data-dir'))) {
  if (process.platform === 'darwin') {
    try {
      const macUserData = path.join(app.getPath('appData'), 'Aurune');
      app.setPath('userData', macUserData);
      fs.mkdirSync(macUserData, { recursive: true, mode: 0o700 });
      fs.chmodSync(macUserData, 0o700);
    } catch {
      // Non-fatal
    }
  } else if (process.platform === 'win32') {
    try {
      const appDataDir = app.getPath('appData');
      const currentUserData = app.getPath('userData');
      const resolved = resolveWindowsUserDataDir({
        appDataDir,
        currentUserData,
        argv: process.argv,
      });
      if (resolved !== currentUserData) {
        app.setPath('userData', resolved);
      }
    } catch {
      // Non-fatal; proceed with default userData path
    }
  }
}

// ---- GPU hardware acceleration preference ----------------------------------
// Must be decided before `app.whenReady()`, so it is persisted as a tiny JSON
// file in userData instead of the SQLite-backed settings store (which is only
// reachable through the core service after boot).
function gpuPrefPath(): string {
  return path.join(app.getPath('userData'), 'gpu-pref.json');
}

function readGpuAccelerationPref(): boolean {
  try {
    const raw = fs.readFileSync(gpuPrefPath(), 'utf-8');
    const parsed = JSON.parse(raw) as { hardwareAcceleration?: boolean };
    return parsed.hardwareAcceleration !== false;
  } catch {
    return true;
  }
}

function writeGpuAccelerationPref(enabled: boolean): void {
  try {
    const p = gpuPrefPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ hardwareAcceleration: enabled }, null, 2), 'utf-8');
  } catch {
    /* non-fatal: the toggle falls back to the default on next launch */
  }
}

if (!readGpuAccelerationPref()) {
  app.disableHardwareAcceleration();
}

// Enforce strictly one live instance per userData profile — eliminates duplicate tray icons & competing SQLite/port locks!
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.exit(0);
}

const isDev = Boolean(process.env.MELOHARBOR_DEV_URL);
const devRendererUrl = process.env.MELOHARBOR_DEV_URL || '';

function resolveAssetsDir(): string {
  const candidates = [
    path.join(process.resourcesPath ?? '', 'assets'),
    path.resolve(__dirname, '../../../assets'),
    path.resolve(process.cwd(), 'assets'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return path.resolve(__dirname, '../../../assets');
}

function resolveRendererHtml(): string {
  const candidates = [
    path.resolve(__dirname, '../../renderer/dist/index.html'),
    path.join(process.resourcesPath ?? '', 'renderer/index.html'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function resolveCoreServiceEntry(): string {
  const candidates = [
    path.resolve(__dirname, '../../core-service/dist/index.mjs'),
    path.join(process.resourcesPath ?? '', 'core-service/index.mjs'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

const builtinAssetsDir = resolveAssetsDir();
const protocolPolicy = createLocalProtocolPolicy([builtinAssetsDir]);

let vault: DpapiCredentialVault;
let nativeCtrl: WindowsNativeController | MacNativeController;
let macNativeCtrl: MacNativeController | null = null;
let hifiCtrl: HiFiMpvController;
let wallpaperCtrl: WallpaperModeController;
let videoExportCtrl: VideoExportController;
let transcodeCache: AudioTranscodeCache;
let meloModMgr: MeloModManager;
let modBridgeSupervisor: ModCompanionBridgeSupervisor;
let updaterCtrl: MeloUpdaterController;
let appBootstrapReady = false;
let pendingSwapReadyMarkerPath: string | null = null;
let pendingPostUpdateCleanup: (() => void) | null = null;
const pendingOpenFilePaths: string[] = [];
const pendingOpenModPaths: string[] = [];
const pendingOpenScenePaths: string[] = [];

function isModPackageFilePath(rawPath: string): boolean {
  const lower = String(rawPath || '').trim().toLowerCase();
  return lower.endsWith('.aurunemod') || lower.endsWith('.melomod.json');
}

function isScenePackFilePath(rawPath: string): boolean {
  const lower = String(rawPath || '').trim().toLowerCase();
  return lower.endsWith('.meloscene');
}

/**
 * Non-blocking bounded UTF-8 file reader for untrusted import packs (.meloscene / .melomod).
 * Enforces regular-file check + hard size ceiling BEFORE reading and re-checks bytes read (TOCTOU-safe).
 */
async function readBoundedUtf8File(filePath: string, maxBytes: number): Promise<string> {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const st = await fh.stat();
    if (!st.isFile()) {
      throw new Error('仅允许导入普通本地文件');
    }
    if (st.size > maxBytes) {
      throw new Error(`文件体积超过安全上限（最大 ${Math.round(maxBytes / 1024)} KB）`);
    }
    const buf = Buffer.allocUnsafe(Math.min(st.size, maxBytes) + 1);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    if (bytesRead > maxBytes) {
      throw new Error(`文件体积超过安全上限（最大 ${Math.round(maxBytes / 1024)} KB）`);
    }
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

async function importScenePackFromLocalPath(
  targetPath: string
): Promise<{ imported: boolean; settings?: AppSettings; pack?: MeloScenePack; error?: string }> {
  try {
    const rawText = await readBoundedUtf8File(targetPath, MAX_MELOSCENE_BYTES);
    const parsed = JSON.parse(rawText) as unknown;
    const checked = validateMeloScenePack(parsed);
    if (!checked.ok) {
      return { imported: false, error: checked.error };
    }
    const res = await callCore<{ settings: AppSettings; pack: MeloScenePack }>('scene:import', {
      pack: checked.data.pack,
    });
    return { imported: true, settings: res.settings, pack: res.pack };
  } catch (err) {
    return { imported: false, error: (err as Error).message };
  }
}

function dispatchOpenModFile(rawPath: string): void {
  const p = String(rawPath || '').trim();
  if (!p || !isModPackageFilePath(p) || !fs.existsSync(p)) return;
  if (appBootstrapReady && mainWindow && !mainWindow.isDestroyed()) {
    showAndFocusMainWindow();
    broadcastToMain('melomod:openFile', p);
  } else if (pendingOpenModPaths.length < 16) {
    pendingOpenModPaths.push(p);
  }
}

function dispatchOpenSceneFile(rawPath: string): void {
  const p = String(rawPath || '').trim();
  if (!p || !isScenePackFilePath(p) || !fs.existsSync(p)) return;
  if (appBootstrapReady && mainWindow && !mainWindow.isDestroyed()) {
    showAndFocusMainWindow();
    void importScenePackFromLocalPath(p).then((res) => {
      broadcastToMain('scene:importedFromFile', res);
    });
  } else if (pendingOpenScenePaths.length < 8) {
    pendingOpenScenePaths.push(p);
  }
}
const pendingDeepLinks: string[] = [];
const deepLinkRateLimiter = createDeepLinkRateLimiter(6, 2000);
let approvedExternalFfmpegPath: string | null = null;
let approvedExternalMpvPath: string | null = null;
const updateLaunchArgs = parseUpdatedFromArgs(process.argv);
let coreProc: UtilityProcess | null = null;
let coreReadyPromise: Promise<void> | null = null;
let mainWindow: BrowserWindow | null = null;
let miniWindow: BrowserWindow | null = null;
let taskbarWindow: BrowserWindow | null = null;
let taskbarTopTimer: ReturnType<typeof setInterval> | null = null;
let lyricsWindow: BrowserWindow | null = null;
let isQuitting = false;
let quitShutdownDone = false;
let closeToTrayEnabled = true;
let desktopLyricsLocked = true;
let crashRecoveryCount = 0;
let windowMinimized = false;
let minimizeTrimTimer: ReturnType<typeof setTimeout> | null = null;
let lastGpuInfo: GpuInfo = {
  adapter: 'Hardware GPU',
  isDiscrete: true,
  recommendedTier: 'ultra',
  gpuClass: 'discrete',
  isSoftwareRenderer: false,
  onBattery: false,
  hardwareAcceleration: true,
};

let sleepTimerState: SleepTimerState = {
  active: false,
  mode: 'off',
  endsAtMs: null,
  fadeOutSec: 10,
  fading: false,
};
let sleepTimerHandle: ReturnType<typeof setTimeout> | null = null;

const pendingCoreCalls = new Map<
  string,
  { resolve: (val: unknown) => void; reject: (err: Error) => void }
>();

function broadcastToMain(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('meloharbor:event', { channel, payload });
  }
}

function callCore<T>(method: string, params?: Record<string, unknown>): Promise<T> {
  return new Promise<T>(async (resolve, reject) => {
    try {
      if (coreReadyPromise) await coreReadyPromise;
    } catch (err) {
      reject(err);
      return;
    }
    if (!coreProc) {
      reject(new Error('Core UtilityProcess is not running'));
      return;
    }
    const id = `rpc_${crypto.randomUUID()}`;
    const timeoutMs = method === 'provider:syncPlaylists' || method === 'library:importPaths' ? 120_000 : 30_000;
    const timer = setTimeout(() => {
      pendingCoreCalls.delete(id);
      reject(new Error(`Core RPC timeout (${method})`));
    }, timeoutMs);
    pendingCoreCalls.set(id, {
      resolve: (val) => {
        clearTimeout(timer);
        resolve(val as T);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });
    const req: CoreRpcRequest = { id, method, params };
    coreProc.postMessage(req);
  });
}

async function handleReverseCoreRpc(method: string, params: Record<string, unknown>): Promise<unknown> {
  switch (method) {
    case 'protocol:allow': {
      const paths = (params.paths as string[]) ?? [];
      const isDir = Boolean(params.isDir);
      for (const p of paths) {
        if (!p) continue;
        if (isDir) allowRootDirectory(protocolPolicy, p);
        else allowLocalFile(protocolPolicy, p);
      }
      return true;
    }
    case 'vault:getProvider':
      return vault.getProviderCredential(params.provider as ProviderId);
    case 'vault:saveProvider':
      vault.saveProviderCredential(params.cred as StoredProviderCredential);
      return true;
    case 'vault:deleteProvider':
      vault.deleteProviderCredential(params.provider as ProviderId);
      return true;
    case 'vault:clearPartition':
      await clearProviderSessionPartition(params.provider as ProviderId);
      return true;
    case 'vault:getAiKey':
      return vault.getAiApiKey();
    case 'vault:getSyncToken':
      return vault.getSyncAuthToken();
    case 'vault:setSyncToken':
      vault.setSyncAuthToken(String(params.token ?? ''));
      return true;
    case 'vault:hasSyncToken':
      return vault.hasSyncAuthToken();
    case 'vault:getSyncPassphrase':
      return vault.getSyncE2eePassphrase();
    case 'vault:setSyncPassphrase':
      vault.setSyncE2eePassphrase(String(params.passphrase ?? ''));
      return true;
    case 'vault:hasSyncPassphrase':
      return vault.hasSyncE2eePassphrase();
    case 'net:fetch': {
      const url = String(params.url || '').trim();
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(url);
      } catch {
        throw new Error('Invalid URL in net:fetch');
      }
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        throw new Error(`Blocked non-HTTP(S) protocol in net:fetch: ${parsedUrl.protocol}`);
      }
      const method = String(params.method || 'GET');
      const headers = (params.headers as Record<string, string>) ?? {};
      const body = typeof params.body === 'string' ? params.body : undefined;
      const timeoutMs = Math.max(3000, Math.min(30_000, Number(params.timeoutMs || 18_000)));
      const MAX_BODY_BYTES = 8 * 1024 * 1024;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await net.fetch(url, {
          method,
          headers,
          body,
          credentials: params.credentials === 'omit' ? 'omit' : undefined,
          signal: ctrl.signal,
          bypassCustomProtocolHandlers: true,
        });
        let text = '';
        if (method.toUpperCase() !== 'HEAD' && res.body) {
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let totalBytes = 0;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.byteLength > 0) {
                totalBytes += value.byteLength;
                if (totalBytes > MAX_BODY_BYTES) {
                  await reader.cancel().catch(() => undefined);
                  throw new Error(`Response body exceeded ${MAX_BODY_BYTES} bytes limit`);
                }
                chunks.push(value);
              }
            }
          } finally {
            reader.releaseLock();
          }
          text = Buffer.concat(chunks, totalBytes).toString('utf8');
        } else if (method.toUpperCase() !== 'HEAD') {
          text = await res.text();
        }
        const respHeaders: Record<string, string> = {};
        res.headers.forEach((v, k) => {
          respHeaders[k.toLowerCase()] = v;
        });
        return { ok: res.ok, status: res.status, text, headers: respHeaders };
      } finally {
        clearTimeout(timer);
      }
    }
    default:
      throw new Error(`Unknown reverse RPC: ${method}`);
  }
}

function spawnCoreService(): Promise<void> {
  const entry = resolveCoreServiceEntry();
  coreReadyPromise = new Promise<void>((resolve, reject) => {
    let settled = false;
    const proc = utilityProcess.fork(entry, [], {
      serviceName: 'MeloHarborCoreService',
      stdio: 'pipe',
    });
    coreProc = proc;

    proc.on('message', async (msg: Record<string, unknown>) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.__ready) {
        if (!settled) {
          settled = true;
          resolve();
        }
        return;
      }
      if (msg.__event && typeof msg.event === 'string') {
        broadcastToMain(msg.event, msg.payload);
        return;
      }
      if (msg.__reverseRpc && typeof msg.id === 'string' && typeof msg.method === 'string') {
        try {
          const result = await handleReverseCoreRpc(
            msg.method,
            (msg.params as Record<string, unknown>) ?? {}
          );
          proc.postMessage({ __reverseReply: true, id: msg.id, ok: true, result });
        } catch (err) {
          proc.postMessage({
            __reverseReply: true,
            id: msg.id,
            ok: false,
            error: { message: err instanceof Error ? err.message : String(err) },
          });
        }
        return;
      }

      const resp = msg as unknown as CoreRpcResponse;
      if (resp.id && pendingCoreCalls.has(resp.id)) {
        const p = pendingCoreCalls.get(resp.id)!;
        pendingCoreCalls.delete(resp.id);
        if (resp.ok) p.resolve(resp.result);
        else p.reject(new Error(resp.error?.message ?? 'Core RPC failed'));
      }
    });

    proc.on('exit', (code) => {
      if (!settled) {
        settled = true;
        reject(new Error(`Core service exited prematurely with code ${code}`));
      }
      for (const [id, p] of pendingCoreCalls) {
        p.reject(new Error('Core service exited'));
        pendingCoreCalls.delete(id);
      }
      coreProc = null;
      // Self-heal core utility process if not quitting
      if (!isQuitting) {
        setTimeout(async () => {
          try {
            await spawnCoreService();
            await initCoreService();
            broadcastToMain('system:coreRecovered', {});
          } catch {
            // Retry silently on next action
          }
        }, 500);
      }
    });
  });

  return coreReadyPromise;
}

async function initCoreService(): Promise<void> {
  const userDataDir = app.getPath('userData');
  const cacheRoot = resolveRebuildableCacheRoot(userDataDir);
  if (process.platform !== 'win32') {
    try {
      fs.mkdirSync(cacheRoot, { recursive: true, mode: 0o700 });
    } catch {
      // non-fatal
    }
  }
  allowRootDirectory(protocolPolicy, path.join(userDataDir, 'covers'));
  allowRootDirectory(protocolPolicy, path.join(cacheRoot, 'covers'));
  allowRootDirectory(protocolPolicy, getManagedProfileDir(userDataDir));
  await callCore('init', {
    userDataDir,
    cacheDir: cacheRoot,
    builtinAssetsDir,
    skipV0Migration: process.env.MELOHARBOR_SKIP_V0_MIGRATION === '1',
    v0SessionPathOverride: process.env.MELOHARBOR_V0_SESSION_OVERRIDE || undefined,
  });
}

async function detectGpuCapabilities(): Promise<void> {
  const hwAccelEnabled = readGpuAccelerationPref();
  let onBattery = false;
  try {
    onBattery = Boolean(powerMonitor.isOnBatteryPower());
  } catch {
    onBattery = false;
  }
  const cpuCores = os.cpus()?.length || 8;
  const deviceMemoryGb = Math.round(os.totalmem() / (1024 * 1024 * 1024));

  try {
    const info = (await app.getGPUInfo('basic')) as {
      gpuDevice?: Array<{ vendorId?: number; deviceId?: number; description?: string }>;
    };
    const devices = info.gpuDevice ?? [];
    const desc = devices.map((d) => d.description || '').filter(Boolean).join(' + ');
    const vendorIds = devices
      .map((d) => d.vendorId)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    lastGpuInfo = classifyGpuHardware({
      adapter: desc,
      vendorIds,
      hardwareAcceleration: hwAccelEnabled,
      onBattery,
      cpuCores,
      deviceMemoryGb,
    });
  } catch {
    lastGpuInfo = classifyGpuHardware({
      adapter: hwAccelEnabled ? 'Integrated Graphics' : '',
      hardwareAcceleration: hwAccelEnabled,
      onBattery,
      cpuCores,
      deviceMemoryGb,
    });
  }
}

function getOverlayUrl(hash: string): string {
  if (isDev) {
    return `${devRendererUrl}#${hash}`;
  }
  return buildLocalFileUrl(resolveRendererHtml(), hash);
}

function getHardenedWebPreferences(extra: Electron.WebPreferences = {}): Electron.WebPreferences {
  return {
    preload: path.join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webviewTag: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    navigateOnDragDrop: false,
    ...extra,
  };
}

function clampWindowToActiveDisplays(win: BrowserWindow): void {
  try {
    const displays = screen.getAllDisplays().map((d) => d.workArea);
    const primary = screen.getPrimaryDisplay().workArea;
    const current = win.getBounds();
    const clamped = clampWindowBoundsToDisplays(current, displays, primary);
    if (
      clamped.x !== current.x ||
      clamped.y !== current.y ||
      clamped.width !== current.width ||
      clamped.height !== current.height
    ) {
      win.setBounds(clamped);
    }
  } catch {
    // non-fatal
  }
}

function createMainWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin';
  const primaryWork = screen.getPrimaryDisplay().workArea;
  const initWidth = Math.min(1280, Math.max(900, primaryWork.width - 40));
  const initHeight = Math.min(800, Math.max(620, primaryWork.height - 40));
  const win = new BrowserWindow({
    width: initWidth,
    height: initHeight,
    minWidth: 900,
    minHeight: 620,
    frame: isMac,
    titleBarStyle: isMac ? 'hiddenInset' : undefined,
    trafficLightPosition: isMac ? { x: 20, y: 29 } : undefined,
    roundedCorners: isMac ? true : undefined,
    acceptFirstMouse: isMac ? true : undefined,
    show: false,
    backgroundColor: '#09090c',
    title: 'Aurune · 3D Spatial',
    icon: nativeCtrl.getAppIcon(),
    webPreferences: getHardenedWebPreferences({
      backgroundThrottling: false, // Keep audio clock accurate even when minimized
    }),
  });

  if (isMac && macNativeCtrl) {
    macNativeCtrl.attachEditableContextMenu(win);
  }

  // Ultra-fast <300ms mountain-beacon reveal on ready-to-show
  win.once('ready-to-show', () => {
    clampWindowToActiveDisplays(win);
    win.show();
    nativeCtrl.updateTaskbarThumbar(win, false);
  });

  const markWindowHiddenForPowerSave = () => {
    windowMinimized = true;
    broadcastToMain('window:state', {
      maximized: win.isMaximized(),
      fullscreen: win.isFullScreen(),
      minimized: true,
    });
    // Background working-set cache trim after 12s minimized/hidden
    if (minimizeTrimTimer) clearTimeout(minimizeTrimTimer);
    minimizeTrimTimer = setTimeout(() => {
      if (windowMinimized) {
        void session.defaultSession.clearCache();
      }
    }, 12_000);
  };

  win.on('minimize', markWindowHiddenForPowerSave);
  win.on('hide', markWindowHiddenForPowerSave);

  const markWindowVisible = () => {
    if (!windowMinimized) return;
    windowMinimized = false;
    if (minimizeTrimTimer) clearTimeout(minimizeTrimTimer);
    broadcastToMain('window:state', {
      maximized: win.isMaximized(),
      fullscreen: win.isFullScreen(),
      minimized: false,
    });
  };

  win.on('restore', () => {
    clampWindowToActiveDisplays(win);
    windowMinimized = false;
    if (minimizeTrimTimer) clearTimeout(minimizeTrimTimer);
    broadcastToMain('window:state', {
      maximized: win.isMaximized(),
      fullscreen: win.isFullScreen(),
      minimized: false,
    });
  });

  let pendingHideAfterLeaveFullscreen = false;

  win.on('show', () => {
    pendingHideAfterLeaveFullscreen = false;
    clampWindowToActiveDisplays(win);
    if (isMac) {
      try {
        win.setWindowButtonVisibility(true);
      } catch {
        // non-fatal
      }
    }
    markWindowVisible();
  });
  win.on('focus', () => {
    if (!win.isMinimized()) markWindowVisible();
  });

  win.on('maximize', () => {
    windowMinimized = false;
    broadcastToMain('window:state', { maximized: true, fullscreen: win.isFullScreen(), minimized: false });
  });
  win.on('unmaximize', () => {
    windowMinimized = false;
    broadcastToMain('window:state', { maximized: false, fullscreen: win.isFullScreen(), minimized: false });
  });
  win.on('enter-full-screen', () => {
    windowMinimized = false;
    syncTaskbarWidgetVisibility();
    broadcastToMain('window:state', { maximized: win.isMaximized(), fullscreen: true, minimized: false });
  });
  win.on('leave-full-screen', () => {
    windowMinimized = false;
    if (isMac) {
      try {
        win.setWindowButtonVisibility(true);
      } catch {
        // non-fatal
      }
    }
    syncTaskbarWidgetVisibility();
    broadcastToMain('window:state', { maximized: win.isMaximized(), fullscreen: false, minimized: false });
  });

  // SYNCHRONOUS close handler: calling e.preventDefault() after await is ignored by Electron!
  win.on('close', (e) => {
    if (isQuitting) return;
    // Standard macOS UX: clicking the red close button hides the window without interrupting audio playback!
    if (process.platform === 'darwin' || closeToTrayEnabled) {
      e.preventDefault();
      // CRITICAL macOS AppKit fix: calling win.hide() while in native Space Fullscreen leaves a permanent
      // black empty Space! Exit fullscreen first, then hide cleanly on leave-full-screen (deduped against rapid double clicks).
      if (process.platform === 'darwin' && win.isFullScreen()) {
        if (!pendingHideAfterLeaveFullscreen) {
          pendingHideAfterLeaveFullscreen = true;
          win.once('leave-full-screen', () => {
            const shouldHide = pendingHideAfterLeaveFullscreen;
            pendingHideAfterLeaveFullscreen = false;
            if (shouldHide && !isQuitting && !win.isDestroyed()) {
              win.hide();
              windowMinimized = true;
              broadcastToMain('window:state', { maximized: false, fullscreen: false, minimized: true });
            }
          });
          win.setFullScreen(false);
        }
        return;
      }
      win.hide();
      windowMinimized = true;
      broadcastToMain('window:state', { maximized: false, fullscreen: false, minimized: true });
      return;
    }
    // User explicitly closed mainWindow with closeToTray=false -> tear down all auxiliary overlays & tray so ZERO orphan processes linger!
    isQuitting = true;
    closeAllAuxiliaryWindows();
    nativeCtrl?.dispose();
    app.quit();
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
    if (!isQuitting && process.platform !== 'darwin' && !closeToTrayEnabled) {
      isQuitting = true;
      closeAllAuxiliaryWindows();
      nativeCtrl?.dispose();
      app.quit();
    }
  });

  // Renderer Crash & GPU TDR Self-Healing Guard (T5.3) + Persistent Diagnostics (v3.3.2+)
  win.webContents.on('console-message', (details) => {
    if (details.level === 'error') {
      const loc = details.sourceId ? ` (${details.sourceId}:${details.lineNumber})` : '';
      appendRendererDiagnosticLog('console-error', `${details.message}${loc}`);
    }
  });

  win.webContents.on('did-fail-load', (_ev, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (errorCode === -3) return; // ERR_ABORTED
    appendRendererDiagnosticLog(
      'did-fail-load',
      `code=${errorCode} mainFrame=${isMainFrame} desc=${errorDescription} url=${validatedURL}`
    );
  });

  win.webContents.on('render-process-gone', (_ev, details) => {
    appendRendererDiagnosticLog(
      'render-process-gone',
      `reason=${details.reason} exitCode=${details.exitCode}`
    );
    if (isQuitting) return;
    if (details.reason !== 'clean-exit') {
      crashRecoveryCount += 1;
      setTimeout(() => {
        if (!win.isDestroyed()) {
          void loadMainRenderer(win);
          win.webContents.once('did-finish-load', () => {
            broadcastToMain('system:crashRecovered', {
              count: crashRecoveryCount,
              reason: details.reason,
            });
          });
        }
      }, 300);
    }
  });

  void loadMainRenderer(win);
  return win;
}

async function loadMainRenderer(win: BrowserWindow): Promise<void> {
  if (isDev) {
    await win.loadURL(devRendererUrl);
  } else {
    await win.loadURL(buildLocalFileUrl(resolveRendererHtml()));
  }
}

function toggleMiniCapsuleWindow(forceOpen?: boolean): boolean {
  const shouldOpen = forceOpen !== undefined ? forceOpen : !(miniWindow && !miniWindow.isDestroyed());
  if (!shouldOpen) {
    if (miniWindow && !miniWindow.isDestroyed()) miniWindow.close();
    miniWindow = null;
    return false;
  }

  if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.show();
    return true;
  }

  const display = screen.getPrimaryDisplay().workArea;
  miniWindow = new BrowserWindow({
    width: 348,
    height: 76,
    x: display.x + display.width - 372,
    y: display.y + display.height - 100,
    type: process.platform === 'darwin' ? 'panel' : undefined,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: true,
    webPreferences: getHardenedWebPreferences(),
  });
  miniWindow.setAlwaysOnTop(true, 'floating');
  if (process.platform === 'darwin') {
    miniWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  miniWindow.on('closed', () => {
    miniWindow = null;
  });
  void miniWindow.loadURL(getOverlayUrl('mini-capsule'));
  return true;
}

let taskbarWidgetCustomX: number | null = null;
let taskbarWidgetDesiredOpen = false;
let desktopFullscreenOccluded = false;

function computeTaskbarGeometry() {
  const primary = screen.getPrimaryDisplay();
  const bounds = primary.bounds;
  const work = primary.workArea;
  const barH = Math.max(40, bounds.height - work.height);
  const widgetW = 356;
  const widgetH = Math.min(44, Math.max(36, barH - 4));
  const minX = bounds.x + 4;
  const maxX = Math.max(minX, bounds.x + bounds.width - widgetW - 4);
  const defaultX = bounds.x + 14;
  const posX =
    taskbarWidgetCustomX !== null
      ? Math.max(minX, Math.min(maxX, Math.round(taskbarWidgetCustomX)))
      : defaultX;
  const posY = bounds.y + bounds.height - widgetH - Math.max(2, Math.floor((barH - widgetH) / 2));
  return { posX, posY, widgetW, widgetH, minX, maxX };
}

function isAnyFullscreenOccludingTaskbar(): boolean {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()) {
    return true;
  }
  return desktopFullscreenOccluded;
}

function syncTaskbarWidgetVisibility(): void {
  if (!taskbarWindow || taskbarWindow.isDestroyed() || !taskbarWidgetDesiredOpen) return;
  if (isAnyFullscreenOccludingTaskbar()) {
    if (taskbarWindow.isVisible()) {
      taskbarWindow.hide();
    }
  } else {
    if (!taskbarWindow.isVisible()) {
      taskbarWindow.showInactive();
    }
    taskbarWindow.setAlwaysOnTop(true, 'pop-up-menu');
  }
}

function toggleTaskbarWidgetWindow(forceOpen?: boolean): boolean {
  const shouldOpen = forceOpen !== undefined ? forceOpen : !(taskbarWindow && !taskbarWindow.isDestroyed());
  taskbarWidgetDesiredOpen = shouldOpen;
  if (!shouldOpen) {
    if (taskbarTopTimer) {
      clearInterval(taskbarTopTimer);
      taskbarTopTimer = null;
    }
    if (taskbarWindow && !taskbarWindow.isDestroyed()) taskbarWindow.close();
    taskbarWindow = null;
    return false;
  }

  if (taskbarWindow && !taskbarWindow.isDestroyed()) {
    syncTaskbarWidgetVisibility();
    return true;
  }

  const { posX, posY, widgetW, widgetH } = computeTaskbarGeometry();

  taskbarWindow = new BrowserWindow({
    width: widgetW,
    height: widgetH,
    x: posX,
    y: posY,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    show: false,
    webPreferences: getHardenedWebPreferences(),
  });
  taskbarWindow.setAlwaysOnTop(true, 'pop-up-menu');
  taskbarWindow.once('ready-to-show', () => {
    syncTaskbarWidgetVisibility();
  });

  // Lock vertical position onto Windows taskbar while allowing free horizontal drag repositioning
  const clampTaskbarHorizontalPos = () => {
    if (!taskbarWindow || taskbarWindow.isDestroyed()) return;
    const geom = computeTaskbarGeometry();
    const cur = taskbarWindow.getBounds();
    const clampedX = Math.max(geom.minX, Math.min(geom.maxX, cur.x));
    taskbarWidgetCustomX = clampedX;
    if (cur.x !== clampedX || cur.y !== geom.posY || cur.width !== geom.widgetW || cur.height !== geom.widgetH) {
      taskbarWindow.setBounds(
        { x: clampedX, y: geom.posY, width: geom.widgetW, height: geom.widgetH },
        false
      );
    }
  };
  taskbarWindow.on('will-move', (ev, newBounds) => {
    const geom = computeTaskbarGeometry();
    const clampedX = Math.max(geom.minX, Math.min(geom.maxX, newBounds.x));
    taskbarWidgetCustomX = clampedX;
    if (newBounds.y !== geom.posY || newBounds.x !== clampedX) {
      ev.preventDefault();
      taskbarWindow?.setBounds(
        { x: clampedX, y: geom.posY, width: geom.widgetW, height: geom.widgetH },
        false
      );
    }
  });
  taskbarWindow.on('moved', clampTaskbarHorizontalPos);

  taskbarWindow.on('closed', () => {
    if (taskbarTopTimer) {
      clearInterval(taskbarTopTimer);
      taskbarTopTimer = null;
    }
    taskbarWindow = null;
  });

  // Sync visibility with fullscreen occlusion & gently keep docked on taskbar when not occluded
  if (taskbarTopTimer) clearInterval(taskbarTopTimer);
  taskbarTopTimer = setInterval(() => {
    syncTaskbarWidgetVisibility();
  }, 1000);

  void taskbarWindow.loadURL(getOverlayUrl('taskbar-widget'));
  return true;
}

function toggleDesktopLyricsWindow(forceOpen?: boolean): boolean {
  const shouldOpen = forceOpen !== undefined ? forceOpen : !(lyricsWindow && !lyricsWindow.isDestroyed());
  if (!shouldOpen) {
    if (lyricsWindow && !lyricsWindow.isDestroyed()) lyricsWindow.close();
    lyricsWindow = null;
    return false;
  }

  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    lyricsWindow.show();
    return true;
  }

  const display = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1260, Math.round(display.width * 0.78));
  const height = 168;
  lyricsWindow = new BrowserWindow({
    width,
    height,
    x: Math.round(display.x + (display.width - width) / 2),
    y: Math.round(display.y + display.height - height - 38),
    type: process.platform === 'darwin' ? 'panel' : undefined,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: true,
    skipTaskbar: true,
    focusable: !desktopLyricsLocked,
    hasShadow: false,
    webPreferences: getHardenedWebPreferences(),
  });
  if (process.platform === 'darwin') {
    lyricsWindow.setAlwaysOnTop(true, 'floating');
    lyricsWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } else {
    lyricsWindow.setAlwaysOnTop(true, 'screen-saver');
  }
  applyDesktopLyricsLock(desktopLyricsLocked);
  lyricsWindow.on('closed', () => {
    lyricsWindow = null;
  });
  void lyricsWindow.loadURL(getOverlayUrl('desktop-lyrics'));
  return true;
}

function applyDesktopLyricsLock(locked: boolean): void {
  desktopLyricsLocked = locked;
  nativeCtrl?.setDesktopLyricsLockState(locked);
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    lyricsWindow.setIgnoreMouseEvents(locked, { forward: true });
    lyricsWindow.setFocusable(!locked);
    lyricsWindow.webContents.send('meloharbor:event', {
      channel: 'overlay:lyricsLockChanged',
      payload: { locked },
    });
  }
  broadcastToMain('overlay:lyricsLockChanged', { locked });
}

function configureSleepTimer(config: {
  mode: SleepTimerState['mode'];
  minutes?: number;
  fadeOutSec?: number;
}): SleepTimerState {
  if (sleepTimerHandle) {
    clearTimeout(sleepTimerHandle);
    sleepTimerHandle = null;
  }
  const fadeOutSec = Math.max(3, Math.min(30, config.fadeOutSec ?? 10));

  if (config.mode === 'off') {
    sleepTimerState = { active: false, mode: 'off', endsAtMs: null, fadeOutSec, fading: false };
    broadcastToMain('sleepTimer:changed', sleepTimerState);
    return sleepTimerState;
  }

  if (config.mode === 'minutes') {
    const mins = Math.max(1, Math.min(360, config.minutes ?? 30));
    const endsAtMs = Date.now() + mins * 60_000;
    sleepTimerState = { active: true, mode: 'minutes', endsAtMs, fadeOutSec, fading: false };
    const triggerInMs = Math.max(500, mins * 60_000 - fadeOutSec * 1000);
    sleepTimerHandle = setTimeout(() => {
      sleepTimerState = { ...sleepTimerState, fading: true };
      broadcastToMain('sleepTimer:fadeNow', { fadeOutSec });
      broadcastToMain('sleepTimer:changed', sleepTimerState);
      setTimeout(() => {
        sleepTimerState = { active: false, mode: 'off', endsAtMs: null, fadeOutSec, fading: false };
        broadcastToMain('sleepTimer:changed', sleepTimerState);
      }, fadeOutSec * 1000 + 500);
    }, triggerInMs);
  } else {
    // end_of_track / end_of_album handled cooperatively with renderer playback engine
    sleepTimerState = {
      active: true,
      mode: config.mode,
      endsAtMs: null,
      fadeOutSec,
      fading: false,
    };
  }

  broadcastToMain('sleepTimer:changed', sleepTimerState);
  return sleepTimerState;
}

function resolveEffectiveDesktopVersion(): { semVer: string; displayVersion: string } {
  const fallbackSemVer = process.platform === 'darwin' ? MAC_APP_SEMVER : APP_SEMVER;
  const fallbackDisplayVersion = process.platform === 'darwin' ? MAC_APP_VERSION : APP_VERSION;
  const baseSemVer =
    app.isPackaged && /^\d+\.\d+\.\d+/.test(app.getVersion())
      ? app.getVersion()
      : fallbackSemVer;
  const baseDisplayVersion =
    baseSemVer === fallbackSemVer
      ? fallbackDisplayVersion
      : baseSemVer.includes('beta')
        ? `Beta v${baseSemVer.split('-')[0]}`
        : `v${baseSemVer.split('-')[0]}`;
  if (!app.isPackaged) {
    return { semVer: baseSemVer, displayVersion: baseDisplayVersion };
  }
  const installRoot =
    process.platform === 'darwin'
      ? resolveMacAppBundlePath(process.execPath) ?? path.dirname(process.execPath)
      : path.dirname(process.execPath);
  const localPatchVer = readLocalAppPatchVersion(installRoot, process.platform);
  if (localPatchVer && localPatchVer.electronVersion === process.versions.electron) {
    try {
      if (compareSemVer(localPatchVer.version, baseSemVer) >= 0) {
        return {
          semVer: localPatchVer.version,
          displayVersion: localPatchVer.displayVersion || baseDisplayVersion,
        };
      }
    } catch {
      // Ignore malformed SemVer comparison
    }
  }
  return { semVer: baseSemVer, displayVersion: baseDisplayVersion };
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:getBootstrap', async () => {
    const settings = await callCore<AppSettings>('settings:get');
    const demoDir = path.join(builtinAssetsDir, 'media');
    const effVer = resolveEffectiveDesktopVersion();
    return {
      settings,
      // Never expose raw capability token directly to renderer; main process validates & signs each URL.
      protocolToken: '',
      builtinAssets: {
        harborImage: buildLocalMediaUrl(path.join(builtinAssetsDir, 'art/harbor.jpg'), protocolPolicy.capabilityToken),
        tideImage: buildLocalMediaUrl(path.join(builtinAssetsDir, 'art/tide.jpg'), protocolPolicy.capabilityToken),
        harborVideo: buildLocalMediaUrl(path.join(builtinAssetsDir, 'media/港湾环游.mp4'), protocolPolicy.capabilityToken),
        demoTracksDir: demoDir,
      },
      appVersion: effVer.semVer || app.getVersion() || '1.0.0',
      platform: process.platform,
      arch: process.arch,
      userDataDir: app.getPath('userData'),
      gpuInfo: lastGpuInfo,
      installLocationNotice: detectMacInstallLocationNotice(process.execPath),
      capabilities: {
        runtime: 'electron' as const,
        isMobileViewport: false,
        isMac: process.platform === 'darwin',
        supportsWinWallpaper: process.platform === 'win32',
        supportsTaskbarWidget: process.platform === 'win32',
        supportsMenuBarLyrics: process.platform === 'darwin',
        supportsLoginItem: process.platform === 'darwin',
        supportsNativeLyricsWindow: true,
        supportsDocumentPiP: false,
        supportsFileSystemAccess: false,
        supportsHiFiMpv: true,
        supportsFfmpegExport: true,
        supportsProviders: true,
        supportsDesktopUpdater: true,
        gatewayBaseUrl: null,
      },
    };
  });

  ipcMain.handle('window:setButtonVisibility', (_ev, visible: boolean) => {
    if (process.platform === 'darwin' && mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.setWindowButtonVisibility(Boolean(visible));
      } catch {
        // non-fatal
      }
    }
  });

  ipcMain.handle('window:control', (_ev, action: string) => {
    if (action === 'showMain') {
      showAndFocusMainWindow();
      return;
    }
    if (!mainWindow || mainWindow.isDestroyed()) return;
    switch (action) {
      case 'minimize':
        mainWindow.minimize();
        break;
      case 'maximize':
        mainWindow.maximize();
        break;
      case 'unmaximize':
        mainWindow.unmaximize();
        break;
      case 'toggleMaximize':
        if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
        else if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
        break;
      case 'titlebarDoubleClick':
        if (process.platform === 'darwin') {
          let dblAction = 'Maximize';
          try {
            dblAction = String(systemPreferences.getUserDefault('AppleActionOnDoubleClick', 'string') || 'Maximize');
          } catch {
            dblAction = 'Maximize';
          }
          if (dblAction === 'Minimize') {
            mainWindow.minimize();
          } else if (dblAction !== 'None') {
            if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
            else if (mainWindow.isMaximized()) mainWindow.unmaximize();
            else mainWindow.maximize();
          }
        } else {
          if (mainWindow.isMaximized()) mainWindow.unmaximize();
          else mainWindow.maximize();
        }
        break;
      case 'fullscreen':
        mainWindow.setFullScreen(!mainWindow.isFullScreen());
        break;
      case 'close':
        mainWindow.close();
        break;
    }
  });

  ipcMain.handle('window:getState', () => ({
    maximized: Boolean(mainWindow?.isMaximized()),
    fullscreen: Boolean(mainWindow?.isFullScreen()),
    minimized: Boolean(mainWindow?.isMinimized() || windowMinimized),
  }));

  ipcMain.handle('overlay:toggleMini', (_ev, open?: boolean) => toggleMiniCapsuleWindow(open));
  ipcMain.handle('overlay:toggleTaskbarWidget', (_ev, open?: boolean) => toggleTaskbarWidgetWindow(open));
  ipcMain.handle('overlay:toggleLyrics', (_ev, open?: boolean) => toggleDesktopLyricsWindow(open));
  ipcMain.handle('overlay:setLyricsLocked', (_ev, locked: boolean) => {
    applyDesktopLyricsLock(Boolean(locked));
    return desktopLyricsLocked;
  });

  ipcMain.on('overlay:broadcastLyrics', (_ev, payload: DesktopLyricBroadcast) => {
    if (lyricsWindow && !lyricsWindow.isDestroyed()) {
      lyricsWindow.webContents.send('meloharbor:event', {
        channel: 'overlay:lyricsData',
        payload: { ...payload, locked: desktopLyricsLocked },
      });
    }
  });

  ipcMain.on('overlay:broadcastMini', (_ev, payload: MiniCapsuleState) => {
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.webContents.send('meloharbor:event', {
        channel: 'overlay:miniData',
        payload,
      });
    }
  });

  ipcMain.on('overlay:broadcastTaskbar', (_ev, payload: MiniCapsuleState) => {
    if (taskbarWindow && !taskbarWindow.isDestroyed()) {
      taskbarWindow.webContents.send('meloharbor:event', {
        channel: 'overlay:taskbarData',
        payload,
      });
    }
  });

  ipcMain.on('overlay:command', (_ev, cmd: string, value?: number) => {
    if (cmd === 'showMain') {
      showAndFocusMainWindow();
      return;
    }
    if (cmd === 'closeMini') {
      toggleMiniCapsuleWindow(false);
      return;
    }
    if (cmd === 'closeTaskbarWidget') {
      toggleTaskbarWidgetWindow(false);
      return;
    }
    if (cmd === 'toggleLyricsLock') {
      applyDesktopLyricsLock(!desktopLyricsLocked);
      return;
    }
    broadcastToMain('playback:command', { command: cmd, value });
  });

  ipcMain.on('native:updateSmtc', (_ev, payload: SmtcTrackPayload) => {
    nativeCtrl?.updateTaskbarThumbar(mainWindow, payload.playing);
    macNativeCtrl?.updatePlaybackMeta({
      title: payload.title,
      artist: payload.artist,
      playing: payload.playing,
    });
  });

  ipcMain.on(
    'native:updateMacMenuBarLyric',
    (_ev, payload: { text: string; title?: string; artist?: string; playing?: boolean; preset?: MasterFxPresetId }) => {
      macNativeCtrl?.updatePlaybackMeta(payload);
    }
  );

  ipcMain.handle('system:setMacMenuBarLyricsMode', async (_ev, mode: MacMenuBarLyricsMode) => {
    const safeMode: MacMenuBarLyricsMode =
      mode === 'compact' || mode === 'standard' || mode === 'wide' ? mode : 'off';
    macNativeCtrl?.setMenuBarLyricsMode(safeMode, false);
    try {
      const cur = await callCore<AppSettings>('settings:get');
      await callCore('settings:update', {
        patch: { desktop: { ...cur.desktop, macMenuBarLyricsMode: safeMode } },
      });
    } catch {
      // non-fatal
    }
    return { ok: true, mode: safeMode };
  });

  ipcMain.handle('system:setLaunchAtLogin', async (_ev, enabled: boolean) => {
    const applied = macNativeCtrl ? macNativeCtrl.setLoginItemEnabled(Boolean(enabled)) : false;
    try {
      const cur = await callCore<AppSettings>('settings:get');
      await callCore('settings:update', {
        patch: { desktop: { ...cur.desktop, launchAtLogin: applied } },
      });
    } catch {
      // non-fatal
    }
    return { ok: true, enabled: applied };
  });

  ipcMain.handle('system:clearCache', async () => {
    let freedBytes = 0;
    const sumDirBytesSafe = (targetPath: string, depth = 0): number => {
      if (depth > 8) return 0;
      try {
        const lst = fs.lstatSync(targetPath);
        if (lst.isSymbolicLink()) return 0;
        if (lst.isFile()) return lst.size;
        if (lst.isDirectory()) {
          let total = 0;
          for (const child of fs.readdirSync(targetPath)) {
            total += sumDirBytesSafe(path.join(targetPath, child), depth + 1);
          }
          return total;
        }
      } catch {
        // ignore
      }
      return 0;
    };
    const removeDirContents = (dirPath: string) => {
      if (!dirPath || !fs.existsSync(dirPath)) return;
      for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
        const full = path.join(dirPath, entry.name);
        try {
          const bytes = sumDirBytesSafe(full);
          fs.rmSync(full, { recursive: true, force: true });
          freedBytes += bytes;
        } catch {
          // ignore locked cache files
        }
      }
    };
    try {
      await session.defaultSession.clearCache();
    } catch {
      // non-fatal
    }
    const userDataDir = app.getPath('userData');
    const cacheRoot = resolveRebuildableCacheRoot(userDataDir);
    removeDirContents(path.join(cacheRoot, 'transcode-cache'));
    removeDirContents(path.join(userDataDir, 'transcode-cache'));
    const updaterStatus = updaterCtrl?.getState()?.status;
    if (updaterStatus !== 'downloading' && updaterStatus !== 'verifying' && updaterStatus !== 'installing') {
      removeDirContents(path.join(userDataDir, 'updates'));
    }
    const mb = (freedBytes / (1024 * 1024)).toFixed(1);
    return { ok: true, freedBytes, message: `已清理缓存（释放 ${mb} MB 可重建文件，曲库与歌单完好无损）` };
  });

  ipcMain.handle('system:backupDatabase', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { ok: false, message: '主窗口不可用' };
    }
    const stamp = new Date().toISOString().slice(0, 10);
    const res = await dialog.showSaveDialog(mainWindow, {
      title: '导出 Aurune 数据库备份 (.db)',
      defaultPath: path.join(app.getPath('downloads'), `Aurune-Library-Backup-${stamp}.db`),
      filters: [{ name: 'SQLite 数据库备份', extensions: ['db'] }],
    });
    if (res.canceled || !res.filePath) {
      return { ok: false, message: '已取消备份' };
    }
    const result = await callCore<{ ok: boolean; filePath?: string; error?: string }>('db:exportBackup', {
      destPath: res.filePath,
    });
    return {
      ok: result.ok,
      filePath: result.filePath,
      message: result.ok ? `已导出完整数据库备份至 ${path.basename(res.filePath)}` : result.error || '导出备份失败',
    };
  });

  ipcMain.handle('system:logoutAllAndClearCredentials', async () => {
    const providers: ProviderId[] = ['netease', 'kugou', 'qq', 'qishui', 'navidrome'];
    let clearedProviders = 0;
    for (const p of providers) {
      try {
        await callCore('provider:logout', { provider: p });
        clearedProviders += 1;
      } catch {
        // non-fatal
      }
      try {
        await clearProviderSessionPartition(p);
      } catch {
        // non-fatal
      }
    }
    vault.clearAllCredentials();
    try {
      const cur = await callCore<AppSettings>('settings:get');
      await callCore('settings:update', {
        patch: {
          ai: { ...cur.ai, hasApiKey: false },
          desktop: {
            ...cur.desktop,
            sync: cur.desktop.sync
              ? { ...cur.desktop.sync, hasAuthToken: false, e2eeEnabled: false }
              : cur.desktop.sync,
          },
        },
      });
    } catch {
      // non-fatal
    }
    return {
      ok: true,
      clearedProviders,
      message: '已注销全部音乐平台账号并清除所有本地加密凭据（Keychain / Vault）与登录会话缓存',
    };
  });

  ipcMain.handle('dialog:pickExternalBinary', async (_ev, tool: 'ffmpeg' | 'mpv') => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const isMac = process.platform === 'darwin';
    const isWin = process.platform === 'win32';
    const defaultDir = isMac && fs.existsSync('/opt/homebrew/bin') ? '/opt/homebrew/bin' : undefined;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: tool === 'mpv' ? '选择外部 mpv 可执行文件' : '选择外部 FFmpeg 可执行文件',
      defaultPath: defaultDir,
      properties: isMac ? ['openFile', 'showHiddenFiles'] : ['openFile'],
      filters: isWin
        ? [{ name: `${tool.toUpperCase()} 可执行文件`, extensions: ['exe'] }]
        : undefined,
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const chosen = res.filePaths[0];
    if (tool === 'mpv') {
      if (!isSafeMpvBinaryPath(chosen)) {
        throw new Error('安全策略拦截：所选文件不是合法的本地 mpv 可执行文件');
      }
      approvedExternalMpvPath = chosen;
      hifiCtrl.probe(chosen);
      return chosen;
    }
    if (!isSafeFfmpegBinaryPath(chosen)) {
      throw new Error('安全策略拦截：所选文件不是合法的本地 FFmpeg 可执行文件');
    }
    approvedExternalFfmpegPath = chosen;
    videoExportCtrl.getCapabilities(chosen, true);
    return chosen;
  });

  ipcMain.handle('system:getTelemetry', async (): Promise<PerformanceTelemetry> => {
    const metrics = app.getAppMetrics();
    const totalKb = metrics.reduce((sum, m) => sum + (m.memory?.workingSetSize ?? 0), 0);
    const settings = await callCore<AppSettings>('settings:get');
    return {
      fps: 60,
      frameTimeMs: 16.6,
      gpuTier: settings.visual.qualityTier,
      memoryRssMb: Math.round(totalKb / 1024),
      rendererHeapMb: Math.round(process.memoryUsage().heapUsed / (1024 * 1024)),
      videoDecodingActive:
        !windowMinimized &&
        settings.visual.scene === 'harbor' &&
        (settings.visual.backdropType === 'video' ||
          settings.visual.backdropType === 'builtin_video' ||
          settings.visual.backdropType === 'wallpaper_engine'),
      activeScene: settings.visual.scene,
      windowMinimized,
      crashRecoveryCount,
    };
  });

  ipcMain.handle('system:trimMemory', async () => {
    await session.defaultSession.clearCache();
    return { trimmed: true };
  });

  ipcMain.handle(
    'system:getLocalWeather',
    async (_ev, customCity?: string, forceRefresh?: boolean, locationOverride?: SavedWeatherLocation | null) => {
      const currentSettings = await callCore<AppSettings>('settings:get');
      const targetCity = typeof customCity === 'string' ? customCity.trim() : '';
      const savedLoc = isValidSavedWeatherLocation(currentSettings.desktop.weatherLocation)
        ? currentSettings.desktop.weatherLocation
        : null;

      let effectiveLocation: SavedWeatherLocation | null = null;
      if (locationOverride === null) {
        effectiveLocation = null;
      } else if (isValidSavedWeatherLocation(locationOverride)) {
        effectiveLocation = locationOverride;
      } else if (
        savedLoc &&
        (!targetCity || targetCity === savedLoc.city || targetCity === (currentSettings.desktop.weatherCity || '').trim())
      ) {
        effectiveLocation = savedLoc;
      }

      if (!effectiveLocation && !targetCity) {
        if (currentSettings.desktop.weatherLocationEnabled !== true) {
          return null;
        }
      }
      return fetchLocalWeather(
        effectiveLocation ? undefined : (targetCity || undefined),
        Boolean(forceRefresh),
        (url, init) => net.fetch(url, init),
        effectiveLocation
      );
    }
  );

  ipcMain.handle('system:searchWeatherLocations', async (_ev, input: WeatherLocationSearchInput) => {
    const safeInput: WeatherLocationSearchInput = {
      city: typeof input?.city === 'string' ? input.city : '',
      region: typeof input?.region === 'string' ? input.region : undefined,
      country: typeof input?.country === 'string' ? input.country : undefined,
    };
    return searchLocalWeatherLocations(safeInput, (url, init) => net.fetch(url, init), 8);
  });

  ipcMain.handle('media:toLocalUrl', (_ev, filePath: string) => {
    if (!filePath || typeof filePath !== 'string') return '';
    if (filePath.startsWith('http://')) {
      return filePath.replace(/^http:\/\//i, 'https://');
    }
    if (filePath.startsWith('https://') || filePath.startsWith('meloharbor-local://')) {
      return filePath;
    }
    // Security: NEVER authorize renderer-supplied paths here!
    // Only issue capability-signed URLs for paths ALREADY authorized in main process
    // (OS native file dialogs, DB-imported tracks, covers, managed profile, builtin assets).
    const resolved = resolveAuthorizedLocalMediaUrl(protocolPolicy, filePath);
    if (!resolved.ok) {
      return '';
    }
    return resolved.url;
  });

  ipcMain.handle('dialog:pickFiles', async (_ev, kind: string): Promise<string[]> => {
    if (!mainWindow) return [];
    if (kind === 'save_meloscene') {
      const r = await dialog.showSaveDialog(mainWindow, {
        title: '导出 Aurune 场景包 (.meloscene)',
        defaultPath: path.join(app.getPath('downloads'), '我的氛围场景.meloscene'),
        filters: [{ name: 'Aurune 场景包', extensions: ['meloscene'] }],
      });
      return r.canceled || !r.filePath ? [] : [r.filePath];
    }
    if (kind === 'save_png') {
      const r = await dialog.showSaveDialog(mainWindow, {
        title: '导出歌词海报卡 PNG',
        defaultPath: path.join(app.getPath('downloads'), 'Aurune-歌词海报.png'),
        filters: [{ name: 'PNG 图像', extensions: ['png'] }],
      });
      return r.canceled || !r.filePath ? [] : [r.filePath];
    }
    if (kind === 'folder') {
      const r = await dialog.showOpenDialog(mainWindow, {
        title: '选择本地音乐文件夹',
        properties: ['openDirectory'],
      });
      if (!r.canceled) {
        for (const dir of r.filePaths) allowRootDirectory(protocolPolicy, dir);
      }
      return r.canceled ? [] : r.filePaths;
    }

    const filtersMap: Record<string, Electron.FileFilter[]> = {
      audio: [
        { name: '音频文件', extensions: ['flac', 'wav', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'wma', 'ape', 'alac', 'aiff'] },
      ],
      image: [{ name: '背景图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }],
      cover: [{ name: '专辑封面图片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
      video: [{ name: '循环视频背景', extensions: ['mp4', 'm4v', 'mov', 'webm'] }],
      meloscene: [{ name: 'Aurune 场景包', extensions: ['meloscene', 'json'] }],
      melomod: [{ name: 'Aurune 开放扩展 Mod 插件', extensions: ['aurunemod', 'melomod', 'json'] }],
    };

    const r = await dialog.showOpenDialog(mainWindow, {
      title: '选择文件',
      properties: kind === 'audio' ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: filtersMap[kind] ?? [],
    });
    if (!r.canceled && (kind === 'audio' || kind === 'image' || kind === 'cover' || kind === 'video')) {
      for (const fp of r.filePaths) allowLocalFile(protocolPolicy, fp);
    }
    return r.canceled ? [] : r.filePaths;
  });

  ipcMain.handle('media:saveDataUrlPng', async (_ev, dataUrl: string, defaultName: string) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { saved: false };
    const safeFileName = path.basename(String(defaultName || 'Aurune-歌词海报.png')).replace(/[\\/:*?"<>|\0]/g, '_') || 'Aurune-歌词海报.png';
    const r = await dialog.showSaveDialog(mainWindow, {
      title: '保存 Aurune 歌词海报卡',
      defaultPath: path.join(app.getPath('downloads'), safeFileName),
      filters: [{ name: 'PNG 图像', extensions: ['png'] }],
    });
    if (r.canceled || !r.filePath) return { saved: false };
    try {
      const base64 = String(dataUrl || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
      fs.writeFileSync(r.filePath, Buffer.from(base64, 'base64'));
      return { saved: true, filePath: r.filePath };
    } catch {
      return { saved: false };
    }
  });

  ipcMain.handle('media:copyDataUrlClipboard', async (_ev, dataUrl: string) => {
    const img = nativeImage.createFromDataURL(dataUrl);
    if (img.isEmpty()) return false;
    const pngBuf = img.toPNG();
    await clipboard.write([
      new ElectronClipboardItem({
        'image/png': new Blob([new Uint8Array(pngBuf)], { type: 'image/png' }),
      }),
    ]);
    return true;
  });

  ipcMain.handle('shell:openExternal', async (_ev, url: string) => {
    if (isAllowedExternalUrl(url)) {
      await shell.openExternal(url.trim());
    }
  });

  ipcMain.handle('shell:revealInFolder', (_ev, filePath: string) => {
    if (!filePath || typeof filePath !== 'string') return;
    const check = validateRequestedPath(protocolPolicy, filePath);
    if (check.ok && fs.existsSync(check.resolvedPath)) {
      shell.showItemInFolder(check.resolvedPath);
    }
  });

  // Settings & Scene Pack
  ipcMain.handle('settings:get', () => callCore('settings:get'));
  ipcMain.handle('settings:update', async (_ev, patch: Partial<AppSettings>) => {
    const safePatch: Partial<AppSettings> = { ...(patch ?? {}) };
    // Never let renderer inject arbitrary unauthorized local paths into visual.backdropPath
    if (safePatch.visual && typeof safePatch.visual.backdropPath === 'string' && safePatch.visual.backdropPath.trim()) {
      const bp = safePatch.visual.backdropPath.trim();
      if (!bp.startsWith('https://') && !bp.startsWith('meloharbor-local://')) {
        const check = validateRequestedPath(protocolPolicy, bp);
        if (!check.ok) {
          safePatch.visual = { ...safePatch.visual, backdropPath: '' };
        }
      }
    }
    // Never let renderer inject arbitrary executable paths for FFmpeg or mpv via settings:update
    if (safePatch.audio) {
      const sanitizedAudio = { ...safePatch.audio };
      delete (sanitizedAudio as Record<string, unknown>).ffmpegPath;
      if (sanitizedAudio.hifi) {
        const sanitizedHifi = { ...sanitizedAudio.hifi };
        delete (sanitizedHifi as Record<string, unknown>).mpvPath;
        sanitizedAudio.hifi = sanitizedHifi;
      }
      safePatch.audio = sanitizedAudio;
    }
    const updated = await callCore<AppSettings>('settings:update', { patch: safePatch });
    if (patch.desktop?.globalHotkeysEnabled !== undefined) {
      nativeCtrl?.registerGlobalHotkeys(updated.desktop.globalHotkeysEnabled);
    }
    if (patch.desktop?.closeBehavior !== undefined || patch.desktop?.closeToTray !== undefined) {
      closeToTrayEnabled =
        updated.desktop.closeBehavior !== undefined
          ? updated.desktop.closeBehavior === 'tray'
          : Boolean(updated.desktop.closeToTray);
    }
    return updated;
  });

  // GPU hardware acceleration (applied on next launch)
  ipcMain.handle('system:gpuAcceleration:get', () => ({
    hardwareAcceleration: readGpuAccelerationPref(),
    adapter: lastGpuInfo.adapter,
    isDiscrete: lastGpuInfo.isDiscrete,
  }));

  ipcMain.handle('system:gpuAcceleration:set', (_ev, enabled: boolean) => {
    writeGpuAccelerationPref(Boolean(enabled));
    return { hardwareAcceleration: Boolean(enabled) };
  });

  ipcMain.handle('system:relaunch', () => {
    // Graceful relaunch: run before-quit teardown (detach koffi wallpaper, destroy tray, stop core-service)
    // before spawning the fresh instance so no ghost tray icons or SQLite/port locks linger.
    isQuitting = true;
    app.relaunch();
    app.quit();
  });

  ipcMain.handle('scene:export', async (_ev, name: string, description?: string) => {
    const pack = await callCore<MeloScenePack>('scene:export', { name, description });
    if (!mainWindow) return { saved: false, pack };
    const safeSceneFileName = `${name.replace(/[\\/:*?"<>|]/g, '_') || 'aurune-scene'}.meloscene`;
    const r = await dialog.showSaveDialog(mainWindow, {
      title: '导出 .meloscene 场景包',
      defaultPath: path.join(app.getPath('downloads'), safeSceneFileName),
      filters: [{ name: 'Aurune 场景包', extensions: ['meloscene'] }],
    });
    if (r.canceled || !r.filePath) return { saved: false, pack };
    fs.writeFileSync(r.filePath, JSON.stringify(pack, null, 2), 'utf8');
    return { saved: true, filePath: r.filePath, pack };
  });

  ipcMain.handle('scene:import', async () => {
    // Always require OS native file dialog owned by main process; never accept arbitrary renderer paths
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { imported: false, error: '主窗口不可用' };
    }
    const r = await dialog.showOpenDialog(mainWindow, {
      title: '导入 .meloscene 场景包',
      properties: ['openFile'],
      filters: [{ name: 'Aurune 场景包', extensions: ['meloscene', 'json'] }],
    });
    if (r.canceled || r.filePaths.length === 0) return { imported: false };
    const targetPath = r.filePaths[0];
    try {
      const rawText = await readBoundedUtf8File(targetPath, MAX_MELOSCENE_BYTES);
      const parsed = JSON.parse(rawText) as unknown;
      const checked = validateMeloScenePack(parsed);
      if (!checked.ok) {
        return { imported: false, error: checked.error };
      }
      const res = await callCore<{ settings: AppSettings; pack: MeloScenePack }>('scene:import', {
        pack: checked.data.pack,
      });
      return { imported: true, settings: res.settings, pack: res.pack };
    } catch (err) {
      return { imported: false, error: (err as Error).message };
    }
  });

  // Core Service Pass-through RPCs
  const proxy = (ipcName: string, coreMethod: string, mapArgs?: (...args: unknown[]) => Record<string, unknown>) => {
    ipcMain.handle(ipcName, (_ev, ...args) =>
      callCore(coreMethod, mapArgs ? mapArgs(...args) : (args[0] as Record<string, unknown>))
    );
  };

  proxy('library:listTracks', 'library:listTracks', (query) => ({ query }));
  proxy('library:importPaths', 'library:importPaths', (paths) => ({ paths }));
  ipcMain.handle('library:importDroppedPaths', async (_ev, rawPaths: string[]) => {
    if (!Array.isArray(rawPaths) || rawPaths.length === 0) {
      return { added: 0, updated: 0, tracks: [], rejected: 0 };
    }
    // Strictly validate & authorize dropped paths in Main process ONLY (rejects `/`, `~`, `/Users`, non-audio files)
    const { acceptedPaths, rejectedPaths } = authorizeDroppedOrOpenedPaths(protocolPolicy, rawPaths, {
      maxItems: 200,
    });
    if (acceptedPaths.length === 0) {
      return { added: 0, updated: 0, tracks: [], rejected: rejectedPaths.length };
    }
    const res = await callCore<{ added: number; updated: number; tracks: unknown[] }>('library:importPaths', {
      paths: acceptedPaths,
    });
    return { ...res, rejected: rejectedPaths.length };
  });
  proxy('library:deleteTrack', 'library:deleteTrack', (trackId) => ({ trackId }));
  proxy('library:deleteTracks', 'library:deleteTracks', (trackIds) => ({ trackIds }));
  proxy('library:listDeletedTracks', 'library:listDeletedTracks');
  proxy('library:restoreTrack', 'library:restoreTrack', (trackId) => ({ trackId }));
  proxy('library:permanentlyDeleteTrack', 'library:permanentlyDeleteTrack', (trackId) => ({ trackId }));
  proxy('library:toggleFavorite', 'library:toggleFavorite', (trackId, trackHint) => ({ trackId, trackHint }));
  ipcMain.handle('library:updateTrackMeta', (_ev, trackId: string, patch: Record<string, unknown>) => {
    const safePatch = { ...(patch ?? {}) };
    if (typeof safePatch.coverFilePath === 'string' && safePatch.coverFilePath.trim()) {
      const check = validateRequestedPath(protocolPolicy, safePatch.coverFilePath.trim());
      if (!check.ok) {
        delete safePatch.coverFilePath;
      }
    }
    return callCore('library:updateTrackMeta', { trackId, patch: safePatch });
  });
  proxy('library:ensureTrackCover', 'library:ensureTrackCover', (trackId) => ({ trackId }));
  proxy('library:rescanMissingCovers', 'library:rescanMissingCovers');
  proxy('library:relocateMissing', 'library:relocateMissing', (searchFolder) => ({ searchFolder }));
  proxy('library:addWatchedFolder', 'library:addWatchedFolder', (folder) => ({ folder }));
  proxy('library:removeWatchedFolder', 'library:removeWatchedFolder', (folder) => ({ folder }));
  proxy('library:getAcousticProfile', 'library:getAcousticProfile', (trackId) => ({ trackId }));
  proxy('library:triggerAnalysis', 'library:triggerAnalysis', (trackIds) => ({ trackIds }));
  proxy('library:recordPlayHistory', 'library:recordPlayHistory', (trackId, sceneUsed, listenedMs) => ({
    trackId,
    sceneUsed,
    listenedMs,
  }));
  proxy('library:getListeningSummary', 'library:getListeningSummary');
  proxy('library:getRecentTracks', 'library:getRecentTracks', (limit) => ({ limit }));

  proxy('playlist:list', 'playlist:list');
  proxy('playlist:listDeleted', 'playlist:listDeleted');
  proxy('playlist:create', 'playlist:create', (name, coverOverride) => ({ name, coverOverride }));
  proxy('playlist:rename', 'playlist:rename', (playlistId, name) => ({ playlistId, name }));
  proxy('playlist:delete', 'playlist:delete', (playlistId) => ({ playlistId }));
  proxy('playlist:restore', 'playlist:restore', (playlistId) => ({ playlistId }));
  proxy('playlist:permanentlyDelete', 'playlist:permanentlyDelete', (playlistId) => ({ playlistId }));
  proxy('playlist:getTracks', 'playlist:getTracks', (playlistId) => ({ playlistId }));
  proxy('playlist:addTracks', 'playlist:addTracks', (playlistId, trackIds) => ({ playlistId, trackIds }));
  proxy('playlist:removeTrack', 'playlist:removeTrack', (playlistId, trackId) => ({ playlistId, trackId }));
  proxy('playlist:reorderTracks', 'playlist:reorderTracks', (playlistId, orderedTrackIds) => ({
    playlistId,
    orderedTrackIds,
  }));
  proxy('trash:restoreAll', 'trash:restoreAll');
  proxy('trash:empty', 'trash:empty');

  proxy('queue:get', 'queue:get');
  proxy('queue:setTracks', 'queue:setTracks', (trackIds, startTrackId, origin) => ({
    trackIds,
    startTrackId,
    origin,
  }));
  proxy('queue:enqueue', 'queue:enqueue', (trackIds, mode, origin, aiProposalId) => ({
    trackIds,
    mode,
    origin,
    aiProposalId,
  }));
  proxy('queue:removeItem', 'queue:removeItem', (queueItemId) => ({ queueItemId }));
  proxy('queue:reorder', 'queue:reorder', (fromIndex, toIndex) => ({ fromIndex, toIndex }));
  proxy('queue:clear', 'queue:clear');
  proxy('queue:setCurrent', 'queue:setCurrent', (queueItemId) => ({ queueItemId }));

  proxy('lyrics:loadForTrack', 'lyrics:loadForTrack', (trackId) => ({ trackId }));
  proxy('lyrics:upgradeVerbatim', 'lyrics:upgradeVerbatim', (trackId) => ({ trackId }));
  proxy('lyrics:saveCalibratedCache', 'lyrics:saveCalibratedCache', (trackId, payload) => ({
    trackId,
    ...(payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}),
  }));
  proxy('lyrics:clearCalibratedCache', 'lyrics:clearCalibratedCache', (trackId) => ({ trackId }));
  proxy('lyrics:alignWithCtc', 'lyrics:alignWithCtc', (params) => ({
    ...(params && typeof params === 'object' ? (params as Record<string, unknown>) : {}),
  }));
  proxy('trueSync:getModelStatus', 'trueSync:getModelStatus');
  proxy('trueSync:downloadModel', 'trueSync:downloadModel');
  proxy('trueSync:removeModel', 'trueSync:removeModel');
  ipcMain.handle(
    'audio:fetchForVocalAlign',
    async (_ev, params: { trackId?: string; url?: string; provider?: string }) => {
      try {
        const rawUrl = String(params?.url || '').trim();
        const providerHint = String(params?.provider || '').trim().toLowerCase();
        const computeBytesSig = (buf: Uint8Array): string => {
          const h = crypto.createHash('sha256');
          h.update(String(buf.byteLength));
          const sliceLen = Math.min(buf.byteLength, 32 * 1024);
          h.update(buf.subarray(0, sliceLen));
          if (buf.byteLength > 64 * 1024) {
            const mid = Math.floor(buf.byteLength / 2);
            h.update(buf.subarray(mid, Math.min(buf.byteLength, mid + 16 * 1024)));
            h.update(buf.subarray(Math.max(0, buf.byteLength - 16 * 1024)));
          }
          return `b:${buf.byteLength}:${h.digest('hex').slice(0, 16)}`;
        };
        const streamDecodeWithExternalFfmpeg = async (
          ffmpegBin: string,
          inputSource: string,
          extraInputArgs: string[] = [],
          allowNetwork = false
        ): Promise<{ left: Float32Array; right: Float32Array } | null> => {
          return new Promise<{ left: Float32Array; right: Float32Array } | null>((resolve) => {
            const chunks: Buffer[] = [];
            let totalBytes = 0;
            // Cap at 12 minutes of 16kHz stereo float32 (~92 MB max)
            const MAX_PCM_BYTES = 12 * 60 * 16000 * 2 * 4;
            const whitelist = allowNetwork ? 'file,http,https,tcp,tls,crypto' : 'file';
            const child = spawn(
              ffmpegBin,
              [
                '-v',
                'error',
                '-protocol_whitelist',
                whitelist,
                ...extraInputArgs,
                '-i',
                inputSource,
                '-vn',
                '-ac',
                '2',
                '-ar',
                '16000',
                '-f',
                'f32le',
                'pipe:1',
              ],
              { windowsHide: true }
            );
            const timer = setTimeout(() => {
              try {
                child.kill();
              } catch {
                /* ignore */
              }
              resolve(null);
            }, 15_000);
            child.stdout.on('data', (chunk: Buffer) => {
              if (totalBytes + chunk.length <= MAX_PCM_BYTES) {
                chunks.push(chunk);
                totalBytes += chunk.length;
              } else {
                try {
                  child.kill();
                } catch {
                  /* ignore */
                }
              }
            });
            child.on('error', () => {
              clearTimeout(timer);
              resolve(null);
            });
            child.on('close', (code) => {
              clearTimeout(timer);
              if (code !== 0 && totalBytes < 16000 * 8) {
                resolve(null);
                return;
              }
              const merged = Buffer.concat(chunks, totalBytes);
              const frames = Math.floor(merged.byteLength / 8);
              if (frames < 1600) {
                resolve(null);
                return;
              }
              const view = new DataView(merged.buffer, merged.byteOffset, frames * 8);
              const left = new Float32Array(frames);
              const right = new Float32Array(frames);
              for (let i = 0; i < frames; i++) {
                left[i] = view.getFloat32(i * 8, true);
                right[i] = view.getFloat32(i * 8 + 4, true);
              }
              resolve({ left, right });
            });
          });
        };

        let localFilePath: string | null = null;
        if (params?.trackId) {
          const info = await callCore<{ filePath: string | null }>('track:getLocalFilePath', {
            trackId: String(params.trackId),
          }).catch(() => null);
          if (info?.filePath && fs.existsSync(info.filePath)) {
            localFilePath = info.filePath;
          }
        }
        // 1. Local file path: if user-installed FFmpeg is available, stream-downsample to anti-aliased 16kHz stereo PCM
        //    (handles >65MB 24-bit/192kHz lossless masters with minimal RAM and zero bundling!)
        if (localFilePath) {
          const stat = fs.statSync(localFilePath);
          const localSig = `f:${stat.size}:${Math.round(stat.mtimeMs)}`;
          const analysisSt = await callCore<{ ffmpegPath?: string | null }>('analysis:getStatus').catch(() => null);
          const ffmpegBin = analysisSt?.ffmpegPath;
          if (ffmpegBin && fs.existsSync(ffmpegBin)) {
            const pcmResult = await streamDecodeWithExternalFfmpeg(ffmpegBin, localFilePath);
            if (pcmResult) {
              return {
                ok: true,
                pcmLeft: pcmResult.left,
                pcmRight: pcmResult.right,
                sampleRate: 16000,
                audioContentSig: localSig,
              };
            }
          }
          // Without external FFmpeg, read bounded local file bytes directly
          if (stat.size > 0 && stat.size <= 65 * 1024 * 1024) {
            const buf = fs.readFileSync(localFilePath);
            return {
              ok: true,
              encodedBytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
              audioContentSig: localSig,
            };
          }
          return { ok: false, error: '本地无损母带体积超过 65MB 且未安装外部 FFmpeg，跳过离线解码' };
        }

        // 2. Trusted local loopback proxy stream (STRICTLY http://127.0.0.1 or http://localhost — anti-SSRF!)
        let parsedUrl: URL | null = null;
        try {
          parsedUrl = new URL(rawUrl);
        } catch {
          parsedUrl = null;
        }
        const isTrustedLoopback =
          Boolean(parsedUrl) &&
          parsedUrl!.protocol === 'http:' &&
          (parsedUrl!.hostname === '127.0.0.1' || parsedUrl!.hostname === 'localhost');

        if (isTrustedLoopback && parsedUrl) {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 12_000);
          try {
            // Use Node native fetch for loopback so system proxies NEVER hijack 127.0.0.1
            const resp = await fetch(parsedUrl.toString(), { signal: ctrl.signal });
            if (resp.url) {
              try {
                const finalU = new URL(resp.url);
                const safeFinal =
                  finalU.protocol === 'https:' ||
                  (finalU.protocol === 'http:' &&
                    (finalU.hostname === '127.0.0.1' || finalU.hostname === 'localhost'));
                if (!safeFinal) {
                  return { ok: false, error: '已拦截回环代理的跨主机非安全重定向' };
                }
              } catch {
                return { ok: false, error: '无效的代理重定向地址' };
              }
            }
            if (!resp.ok) return { ok: false, error: `Loopback HTTP ${resp.status}` };
            const cl = Number(resp.headers.get('content-length') || 0);
            if (cl > 65 * 1024 * 1024) {
              const analysisSt = await callCore<{ ffmpegPath?: string | null }>('analysis:getStatus').catch(() => null);
              if (analysisSt?.ffmpegPath && fs.existsSync(analysisSt.ffmpegPath)) {
                const pcmResult = await streamDecodeWithExternalFfmpeg(
                  analysisSt.ffmpegPath,
                  resp.url || parsedUrl.toString(),
                  [],
                  true
                );
                if (pcmResult) {
                  return {
                    ok: true,
                    pcmLeft: pcmResult.left,
                    pcmRight: pcmResult.right,
                    sampleRate: 16000,
                    audioContentSig: `lb:${cl}:${pcmResult.left.length}`,
                  };
                }
              }
              return { ok: false, error: '本地代理流体积超限' };
            }
            const ab = await resp.arrayBuffer();
            if (ab.byteLength === 0 || ab.byteLength > 65 * 1024 * 1024) {
              return { ok: false, error: '本地代理流为空或超限' };
            }
            const bytes = new Uint8Array(ab);
            return { ok: true, encodedBytes: bytes, audioContentSig: computeBytesSig(bytes) };
          } finally {
            clearTimeout(timer);
          }
        }

        // 3. Online HTTPS stream: CORS-free fetch via Electron net.fetch with compliant User-Agent & safe Referer fallback
        if (parsedUrl && parsedUrl.protocol === 'https:') {
          const hostLower = parsedUrl.hostname.toLowerCase();
          const inferSafeReferer = (): string => {
            if (providerHint === 'netease' || /(?:126\.net|163\.com)$/.test(hostLower)) {
              return 'https://music.163.com/';
            }
            if (providerHint === 'qq' || /(?:qq\.com|gtimg\.cn)$/.test(hostLower)) {
              return 'https://y.qq.com/';
            }
            if (providerHint === 'kugou' || /kugou\.com$/.test(hostLower)) {
              return 'https://www.kugou.com/';
            }
            if (providerHint === 'qishui' || /(?:douyin|bytedance|byteimg|bytecdn|snssdk|luna)/.test(hostLower)) {
              return 'https://music.douyin.com/';
            }
            return `${parsedUrl!.origin}/`;
          };
          const reqHeaders: Record<string, string> = {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Referer: inferSafeReferer(),
            Accept: 'audio/*,*/*;q=0.8',
          };
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 14_000);
          try {
            let resp = await net.fetch(rawUrl, { signal: ctrl.signal, headers: reqHeaders });
            if (resp.status === 403 || resp.status === 401) {
              // Retry once without Referer for strict signed CDNs that reject mismatched referers
              resp = await net.fetch(rawUrl, {
                signal: ctrl.signal,
                headers: { 'User-Agent': reqHeaders['User-Agent'], Accept: reqHeaders.Accept },
              });
            }
            if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
            if (resp.url) {
              try {
                if (new URL(resp.url).protocol !== 'https:') {
                  return { ok: false, error: '已拒绝 HTTPS 降级重定向' };
                }
              } catch {
                return { ok: false, error: '无效的重定向地址' };
              }
            }
            const cl = Number(resp.headers.get('content-length') || 0);
            if (cl > 65 * 1024 * 1024) {
              const analysisSt = await callCore<{ ffmpegPath?: string | null }>('analysis:getStatus').catch(() => null);
              if (analysisSt?.ffmpegPath && fs.existsSync(analysisSt.ffmpegPath)) {
                const pcmResult = await streamDecodeWithExternalFfmpeg(
                  analysisSt.ffmpegPath,
                  resp.url || rawUrl,
                  [
                    '-user_agent',
                    reqHeaders['User-Agent'],
                    '-headers',
                    `Referer: ${reqHeaders.Referer}\r\n`,
                  ],
                  true
                );
                if (pcmResult) {
                  return {
                    ok: true,
                    pcmLeft: pcmResult.left,
                    pcmRight: pcmResult.right,
                    sampleRate: 16000,
                    audioContentSig: `https:${cl}:${pcmResult.left.length}`,
                  };
                }
              }
              return { ok: false, error: '在线流体积超限' };
            }
            const ab = await resp.arrayBuffer();
            if (ab.byteLength === 0 || ab.byteLength > 65 * 1024 * 1024) {
              return { ok: false, error: '在线流为空或超限' };
            }
            const bytes = new Uint8Array(ab);
            return { ok: true, encodedBytes: bytes, audioContentSig: computeBytesSig(bytes) };
          } finally {
            clearTimeout(timer);
          }
        }
        return { ok: false, error: '不支持的音频对齐源地址' };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );
  proxy('lyrics:searchOnlineAndSave', 'lyrics:searchOnlineAndSave', (trackId, query) => ({
    trackId,
    query,
  }));
  proxy('lyrics:translateTrack', 'lyrics:translateTrack', (trackId, options) => ({
    trackId,
    ...((options as Record<string, unknown>) ?? {}),
  }));
  proxy('lyrics:getTrackPrefs', 'lyrics:getTrackPrefs', (trackId) => ({ trackId }));
  proxy('lyrics:saveTrackPrefs', 'lyrics:saveTrackPrefs', (trackId, patch) => ({
    trackId,
    ...((patch as Record<string, unknown>) ?? {}),
  }));

  proxy('theme:getForTrack', 'theme:getForTrack', (trackId) => ({ trackId }));
  proxy('theme:generateForTrack', 'theme:generateForTrack', (trackId, options) => ({
    trackId,
    ...((options as Record<string, unknown>) ?? {}),
  }));

  proxy('wallpaperEngine:scan', 'wallpaperEngine:scan', (customRoot) => ({ customRoot }));

  // Providers (M3)
  proxy('provider:getAccounts', 'provider:getAccounts');
  proxy('provider:checkSession', 'provider:checkSession', (provider) => ({ provider }));
  proxy('provider:syncPlaylists', 'provider:syncPlaylists', (provider) => ({ provider }));
  proxy('provider:search', 'provider:search', (query, providers) => ({ query, providers }));
  ipcMain.handle(
    'provider:resolveStream',
    async (
      _ev,
      trackId: string,
      playbackEpoch: number,
      options?: { skipSilentFallback?: boolean }
    ) => {
      const hasVipMod = Boolean(meloModMgr?.hasActiveCapability('vip_cross_source_fallback'));
      return callCore('provider:resolveStream', {
        trackId,
        playbackEpoch,
        options: {
          ...(options ?? {}),
          // Enforce strict Mod isolation in main process: silent cross-source fallback is ONLY
          // permitted while the external `vip_cross_source_fallback` Mod is active!
          skipSilentFallback: !hasVipMod || Boolean(options?.skipSilentFallback),
        },
      });
    }
  );
  ipcMain.handle('provider:findPlayableAlternatives', async (_ev, trackId: string) => {
    if (!meloModMgr?.hasActiveCapability('vip_cross_source_fallback')) {
      return { sourceProviderName: '', searchedSources: [], candidates: [] };
    }
    return callCore('provider:findPlayableAlternatives', { trackId });
  });
  proxy('provider:getDailyRecommendations', 'provider:getDailyRecommendations', (options) => ({ options }));
  proxy('provider:logout', 'provider:logout', (provider) => ({ provider }));

  ipcMain.handle('provider:openLogin', async (_ev, provider: ProviderId) => {
    await openIsolatedProviderLogin(provider, mainWindow, vault);
    return callCore<ProviderAccountStatus>('provider:checkSession', { provider });
  });

  // AI DJ 2.0 (M4)
  ipcMain.handle('ai:setApiKey', async (_ev, apiKey: string) => {
    vault.setAiApiKey(apiKey);
    const hasApiKey = vault.hasAiApiKey();
    const cur = await callCore<AppSettings>('settings:get');
    await callCore('settings:update', { patch: { ai: { ...cur.ai, hasApiKey } } });
    return { saved: true, hasApiKey };
  });

  ipcMain.handle('ai:clearApiKey', async () => {
    vault.setAiApiKey('');
    const cur = await callCore<AppSettings>('settings:get');
    await callCore('settings:update', { patch: { ai: { ...cur.ai, hasApiKey: false } } });
  });

  ipcMain.handle('ai:updateConfig', async (_ev, patch: Partial<AppSettings['ai']>) => {
    const cur = await callCore<AppSettings>('settings:get');
    const updated = await callCore<AppSettings>('settings:update', {
      patch: { ai: { ...cur.ai, ...patch, hasApiKey: vault.hasAiApiKey() } },
    });
    return updated.ai;
  });

  proxy('ai:requestProposal', 'ai:requestProposal', (prompt, currentTrackId, queueEpoch) => ({
    prompt,
    currentTrackId,
    queueEpoch,
  }));
  proxy('ai:applyProposal', 'ai:applyProposal', (proposalId, selectedTrackIds, expectedQueueEpoch) => ({
    proposalId,
    selectedTrackIds,
    expectedQueueEpoch,
  }));
  proxy('ai:undoProposal', 'ai:undoProposal', (proposalId) => ({ proposalId }));
  proxy('ai:invalidateProposals', 'ai:invalidateProposals', (newQueueEpoch) => ({ newQueueEpoch }));

  // Sleep Timer
  ipcMain.handle('sleepTimer:set', (_ev, config) => configureSleepTimer(config));
  ipcMain.handle('sleepTimer:get', () => sleepTimerState);

  // Sprint 2 (T2.1 / T2.3 / T2.4): Beat/Key Analysis, Pitch Shift & Hi-Fi WASAPI
  proxy('analysis:getBeatGrid', 'analysis:getBeatGrid', (trackId) => ({ trackId }));
  proxy('analysis:requestTrack', 'analysis:requestTrack', (trackId, options) => ({
    trackId,
    ...((options as Record<string, unknown>) ?? {}),
  }));
  proxy('analysis:getStatus', 'analysis:getStatus');
  ipcMain.handle('analysis:setFfmpegPath', async (_ev, ffmpegPath?: string) => {
    if (typeof ffmpegPath === 'string' && ffmpegPath.trim()) {
      throw new Error('安全策略拦截：渲染进程不允许指定外部 FFmpeg 可执行文件路径');
    }
    return callCore('analysis:setFfmpegPath', { ffmpegPath: '' });
  });
  proxy('analysis:removeModel', 'analysis:removeModel', (modelId) => ({ modelId }));

  ipcMain.handle(
    'analysis:verifyOrInstallModel',
    async (_ev, modelId: 'beat_key_onnx' | 'demucs_stem_onnx', localModelPath?: string) => {
      let chosenPath = localModelPath;
      if (!chosenPath && mainWindow) {
        const res = await dialog.showOpenDialog(mainWindow, {
          title: '选择本地可选 ONNX 模型文件（SHA-256 校验安装）',
          properties: ['openFile'],
          filters: [{ name: 'ONNX 模型', extensions: ['onnx'] }],
        });
        if (!res.canceled && res.filePaths[0]) {
          chosenPath = res.filePaths[0];
        }
      }
      return callCore('analysis:verifyOrInstallModel', {
        modelId,
        localModelPath: chosenPath ?? '',
      });
    }
  );

  ipcMain.handle('analysis:renderPitchShift', async (_ev, trackId: string, semitones: number) => {
    const res = await callCore<{
      ok: boolean;
      outputPath?: string;
      method: 'ffmpeg_rubberband' | 'webaudio_fallback';
      message?: string;
    }>('analysis:renderPitchShift', { trackId, semitones });
    if (res.ok && res.outputPath) {
      allowLocalFile(protocolPolicy, res.outputPath);
      return {
        ok: true,
        shiftedUrl: buildLocalMediaUrl(res.outputPath, protocolPolicy.capabilityToken),
        method: res.method,
        message: res.message,
      };
    }
    return {
      ok: res.ok,
      method: res.method,
      message: res.message,
    };
  });

  ipcMain.handle('hifi:getStatus', () => hifiCtrl.getStatus());
  ipcMain.handle('hifi:probeMpv', async (_ev, customPath?: string) => {
    // SECURITY: Renderer must never dictate arbitrary executables to launch.
    if (typeof customPath === 'string' && customPath.trim()) {
      throw new Error('安全策略拦截：渲染进程不允许指定外部 mpv 可执行文件路径');
    }
    return hifiCtrl.probe(approvedExternalMpvPath);
  });

  ipcMain.handle('hifi:loadAndPlay', async (_ev, trackId: string, startSec?: number) => {
    const settings = await callCore<AppSettings>('settings:get');
    const resolved = await callCore<{ ok: boolean; sourcePathOrUrl?: string; error?: string }>(
      'hifi:resolveTrackSource',
      { trackId }
    );
    if (!resolved.ok || !resolved.sourcePathOrUrl) {
      return {
        ...hifiCtrl.getStatus(),
        active: false,
        lastError: resolved.error || '无法解析 Hi-Fi 音源路径',
      };
    }
    return hifiCtrl.loadAndPlay({
      sourcePathOrUrl: resolved.sourcePathOrUrl,
      startSec,
      customMpvPath: approvedExternalMpvPath,
      exclusiveMode: settings.audio.hifi?.exclusiveMode ?? true,
      audioDevice: settings.audio.hifi?.audioDevice || null,
    });
  });

  ipcMain.handle('hifi:command', (_ev, command: 'play' | 'pause' | 'seek' | 'stop', value?: number) =>
    hifiCtrl.command(command, value)
  );

  // Sprint 3 (T3.1): Win10 Classic + Win11 24H2 Dynamic Lyrics Wallpaper Mode
  ipcMain.handle('wallpaper:getDisplays', () => wallpaperCtrl.getDisplays());
  ipcMain.handle('wallpaper:getStatus', () => wallpaperCtrl.getStatus());
  ipcMain.handle(
    'wallpaper:enable',
    async (_ev, options?: { displayId?: number | null; skipConfirm?: boolean }) => {
      const settings = await callCore<AppSettings>('settings:get');
      const wpCfg = settings.desktop.wallpaper;
      const st = await wallpaperCtrl.enable(mainWindow, {
        displayId: options?.displayId ?? wpCfg?.displayId ?? null,
        skipConfirm: options?.skipConfirm ?? Boolean(wpCfg?.confirmedFirstWarning),
        interactiveMouse: wpCfg?.interactiveMouse ?? true,
        pauseOnFullscreen: wpCfg?.pauseOnFullscreen ?? true,
      });
      if (st.active && !wpCfg?.confirmedFirstWarning) {
        await callCore('settings:update', {
          patch: {
            desktop: {
              ...settings.desktop,
              wallpaper: {
                displayId: st.targetDisplayId,
                interactiveMouse: wpCfg?.interactiveMouse ?? true,
                pauseOnFullscreen: wpCfg?.pauseOnFullscreen ?? true,
                confirmedFirstWarning: true,
              },
            },
          },
        });
      }
      nativeCtrl?.setWallpaperActiveState(st.active);
      return st;
    }
  );
  ipcMain.handle('wallpaper:disable', () => {
    const st = wallpaperCtrl.disable();
    nativeCtrl?.setWallpaperActiveState(st.active);
    return st;
  });

  // Sprint 3 (T3.2 + E7): Dual-Channel Lyric PV Video Export
  ipcMain.handle('videoExport:getCapabilities', async () => {
    return videoExportCtrl.getCapabilities(approvedExternalFfmpegPath, false);
  });

  ipcMain.handle('videoExport:cancel', (_ev, jobId?: string) => videoExportCtrl.cancel(jobId));

  ipcMain.handle(
    'videoExport:saveFastMp4',
    async (
      _ev,
      params: { bytes: Uint8Array; durationSec: number; defaultFileName: string; explicitPath?: string }
    ) => {
      let targetPath = params.explicitPath;
      if (!targetPath) {
        if (!mainWindow || mainWindow.isDestroyed()) {
          return { ok: false, jobId: 'fast_cancel', error: '主窗口不可用' };
        }
        const isWebm = params.defaultFileName.toLowerCase().endsWith('.webm');
        const safeFastName = path.basename(params.defaultFileName || 'aurune-pv.mp4').replace(/[\\/:*?"<>|]/g, '_') || 'aurune-pv.mp4';
        const res = await dialog.showSaveDialog(mainWindow, {
          title: '保存动态歌词 PV（通道 A 免 FFmpeg 极速导出）',
          defaultPath: path.join(app.getPath('downloads'), safeFastName),
          filters: isWebm
            ? [{ name: 'WebM 视频', extensions: ['webm'] }]
            : [{ name: 'MP4 视频', extensions: ['mp4'] }],
        });
        if (res.canceled || !res.filePath) {
          return { ok: false, jobId: 'fast_cancel', error: '用户已取消保存' };
        }
        targetPath = res.filePath;
      }
      return saveFastMp4WithDurationFix({
        bytes: params.bytes instanceof Uint8Array ? params.bytes : new Uint8Array(params.bytes),
        durationSec: params.durationSec,
        outputPath: targetPath,
      });
    }
  );

  ipcMain.handle('videoExport:start', async (_ev, request: VideoExportRequest) => {
    if (!meloModMgr?.hasActiveCapability('lyric_pv_export')) {
      return {
        ok: false,
        jobId: 'exp_mod_required',
        error: '「动态歌词 PV 导出」已拆分为独立外置 Mod，请先在「空间调景 & 设置 → 开放 Mod 插件中心」导入并启用',
      };
    }
    const settings = await callCore<AppSettings>('settings:get');
    const trackMeta = await callCore<{
      title: string;
      artist: string;
      album: string;
      filePath: string | null;
      coverPath: string | null;
      coverUrl: string | null;
      lyricOffsetMs?: number;
      lines: Array<{ startMs: number; endMs?: number; text: string; translation?: string; isChorus?: boolean }>;
    }>('videoExport:getTrackPayload', { trackId: request.trackId });

    let targetPath = request.outputPath;
    if (!targetPath) {
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, jobId: 'exp_cancel', error: '主窗口不可用' };
      }
      const ext =
        request.format === 'mov_alpha' ? 'mov' : request.format === 'webm_alpha' ? 'webm' : 'mp4';
      const safeTitle = (trackMeta.title || 'Aurune-PV').replace(/[\\/:*?"<>|]/g, '_');
      const r = await dialog.showSaveDialog(mainWindow, {
        title: '保存专业级动态歌词 PV（通道 B FFmpeg 管道导出）',
        defaultPath: path.join(app.getPath('downloads'), `${safeTitle}-${request.aspectRatio.replace(':', 'x')}.${ext}`),
        filters: [
          ext === 'mov'
            ? { name: 'ProRes 4444 透明 MOV', extensions: ['mov'] }
            : ext === 'webm'
              ? { name: 'VP9 透明 WebM', extensions: ['webm'] }
              : { name: 'MP4 视频', extensions: ['mp4'] },
        ],
      });
      if (r.canceled || !r.filePath) {
        return { ok: false, jobId: 'exp_cancel', error: '用户已取消保存' };
      }
      targetPath = r.filePath;
    }

    let resolvedCoverUrl = trackMeta.coverUrl;
    if (!resolvedCoverUrl && trackMeta.coverPath) {
      allowLocalFile(protocolPolicy, trackMeta.coverPath);
      resolvedCoverUrl = buildLocalMediaUrl(trackMeta.coverPath, protocolPolicy.capabilityToken);
    }

    let resolvedAudioPath: string | null = null;
    if (request.includeAudio === true) {
      resolvedAudioPath = trackMeta.filePath;
      if (!resolvedAudioPath && request.trackId) {
        try {
          const hasVipMod = Boolean(meloModMgr?.hasActiveCapability('vip_cross_source_fallback'));
          const stream = await callCore<{ url?: string | null }>('provider:resolveStream', {
            trackId: request.trackId,
            playbackEpoch: 0,
            options: { skipSilentFallback: !hasVipMod },
          });
          if (stream?.url?.startsWith('local-priority://')) {
            const localId = stream.url.replace('local-priority://', '');
            const localInfo = await callCore<{ filePath: string | null }>('track:getLocalFilePath', {
              trackId: localId,
            });
            resolvedAudioPath = localInfo?.filePath ?? null;
          } else if (stream?.url && /^https?:\/\//i.test(stream.url)) {
            resolvedAudioPath = stream.url;
          }
        } catch {
          resolvedAudioPath = null;
        }
      }
    }

    const selectedSet =
      Array.isArray(request.selectedLineIndices) && request.selectedLineIndices.length > 0
        ? new Set(request.selectedLineIndices)
        : null;
    const filteredLines = selectedSet
      ? trackMeta.lines.filter((_line, idx) => selectedSet.has(idx))
      : trackMeta.lines;
    const resolvedOffsetMs =
      typeof request.lyricOffsetMs === 'number' && Number.isFinite(request.lyricOffsetMs)
        ? request.lyricOffsetMs
        : trackMeta.lyricOffsetMs ?? 0;

    return videoExportCtrl.runOffscreenChannelBExport({
      request,
      outputPath: targetPath,
      audioFilePath: resolvedAudioPath,
      ffmpegPath: approvedExternalFfmpegPath,
      trackPayload: {
        title: trackMeta.title,
        artist: trackMeta.artist,
        album: trackMeta.album,
        coverUrl: resolvedCoverUrl,
        offsetMs: resolvedOffsetMs,
        lines: filteredLines,
      },
      loadExportWindow: async (width, height, transparent) => {
        const offWin = new BrowserWindow({
          width,
          height,
          useContentSize: true,
          enableLargerThanScreen: true,
          show: false,
          frame: false,
          transparent,
          backgroundColor: transparent ? '#00000000' : '#020203',
          webPreferences: getHardenedWebPreferences({
            offscreen: true,
          }),
        });
        offWin.setContentSize(width, height);
        await offWin.loadURL(getOverlayUrl('video-export'));
        return offWin;
      },
    });
  });

  // Sprint 3 (T3.3): Core-Service Open Stage Gateway (OBS + LAN Mobile Remote)
  proxy('stageGateway:getStatus', 'stageGateway:getStatus');
  proxy('stageGateway:configure', 'stageGateway:configure', (patch) => ({
    patch: (patch as Partial<StageGatewaySettings>) ?? {},
  }));
  proxy('stageGateway:rotateCode', 'stageGateway:rotateCode');
  ipcMain.on('stageGateway:publishState', (_ev, state: StageLiveStatePayload) => {
    if (!coreProc) return;
    void callCore('stageGateway:publishState', { state }).catch(() => {
      // ignore transient core restarts
    });
  });

  // Sprint 4 (v2.0.0): Provider Reliability, Navidrome NAS, Transcode Fallback, Song Notes, Wrapped, Batch Enrich, Sync & MeloMod
  proxy('provider:runDiagnostics', 'provider:runDiagnostics');
  proxy('provider:getCooldowns', 'provider:getCooldowns');
  proxy('navidrome:getStatus', 'navidrome:getStatus');
  proxy('navidrome:configure', 'navidrome:configure', (config) => ({ config }));
  proxy('navidrome:sync', 'navidrome:sync');
  proxy('navidrome:disconnect', 'navidrome:disconnect');

  ipcMain.handle('audio:transcodeFallback', async (_ev, trackId: string) => {
    const info = await callCore<{ filePath: string | null }>('track:getLocalFilePath', { trackId });
    if (!info?.filePath) {
      return { ok: false, error: '当前曲目非本地文件或路径已缺失，无法执行本地转码兜底' };
    }
    const res = await transcodeCache.transcodeForPlayback(info.filePath, approvedExternalFfmpegPath);
    if (res.ok && res.outputPath) {
      allowLocalFile(protocolPolicy, res.outputPath);
      return {
        ...res,
        url: buildLocalMediaUrl(res.outputPath, protocolPolicy.capabilityToken),
      };
    }
    return res;
  });

  proxy('notes:list', 'notes:list', (trackId) => ({ trackId }));
  proxy('notes:add', 'notes:add', (params) => (params as Record<string, unknown>) ?? {});
  proxy('notes:update', 'notes:update', (noteId, patch) => ({
    noteId,
    ...((patch as Record<string, unknown>) ?? {}),
  }));
  proxy('notes:delete', 'notes:delete', (noteId) => ({ noteId }));

  ipcMain.handle('notes:exportMarkdown', async (_ev, trackId?: string) => {
    const res = await callCore<{ markdown: string }>('notes:exportMarkdown', { trackId });
    const markdown = res?.markdown || '';
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { saved: false, markdown };
    }
    const pick = await dialog.showSaveDialog(mainWindow, {
      title: '导出 Aurune 听歌日记 (Markdown)',
      defaultPath: path.join(app.getPath('downloads'), `Aurune-听歌日记-${new Date().toISOString().slice(0, 10)}.md`),
      filters: [{ name: 'Markdown 日记', extensions: ['md'] }],
    });
    if (pick.canceled || !pick.filePath) {
      return { saved: false, markdown };
    }
    try {
      fs.writeFileSync(pick.filePath, markdown, 'utf8');
      return { saved: true, filePath: pick.filePath, markdown };
    } catch {
      return { saved: false, markdown };
    }
  });

  proxy('wrapped:getSummary', 'wrapped:getSummary', (period) => ({ period }));

  proxy('batchEnrich:preview', 'batchEnrich:preview');
  proxy('batchEnrich:start', 'batchEnrich:start', (options) => ({ options }));
  proxy('batchEnrich:cancel', 'batchEnrich:cancel');

  proxy('sync:getStatus', 'sync:getStatus');
  proxy('sync:configure', 'sync:configure', (patch) => ({ patch }));
  proxy('sync:runNow', 'sync:runNow');

  ipcMain.handle('melomod:list', () => meloModMgr.list());
  ipcMain.handle('melomod:inspect', async (_ev, filePath?: string) => {
    let targetPath = typeof filePath === 'string' && filePath.trim() ? filePath.trim() : '';
    if (!targetPath) {
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, error: '主窗口不可用' };
      }
      const r = await dialog.showOpenDialog(mainWindow, {
        title: '选择 Aurune 扩展 Mod 插件 (.aurunemod / .melomod.json)',
        properties: ['openFile'],
        filters: [{ name: 'Aurune 扩展 Mod', extensions: ['aurunemod', 'json', 'melomod'] }],
      });
      if (r.canceled || r.filePaths.length === 0) {
        return { ok: false, error: '已取消导入' };
      }
      targetPath = r.filePaths[0];
    }
    const res = await meloModMgr.inspectFile(targetPath);
    const { scriptCode: _omit, companionFiles: _omitBridge, ...safeInspect } = res;
    return safeInspect;
  });
  ipcMain.handle('melomod:import', async (_ev, filePath?: string, options?: ModImportOptions) => {
    const safeOptions: ModImportOptions | undefined =
      options && typeof options === 'object'
        ? {
            approvalTicket:
              typeof options.approvalTicket === 'string' && options.approvalTicket.trim()
                ? options.approvalTicket.trim()
                : undefined,
            approveNativeCompanion: options.approveNativeCompanion === true,
          }
        : undefined;
    // Security gate (A01/A07): renderer IPC may NEVER grant native companion execution without a valid inspect ticket!
    if (safeOptions?.approveNativeCompanion && !safeOptions.approvalTicket) {
      return {
        ok: false,
        error: '安全拦截：授予本机原生伴生进程权限必须携带经权限审查签发的一次性 approvalTicket',
      };
    }

    let targetPath = typeof filePath === 'string' && filePath.trim() ? filePath.trim() : '';
    if (!targetPath) {
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, error: '主窗口不可用' };
      }
      const r = await dialog.showOpenDialog(mainWindow, {
        title: '导入 Aurune 扩展 Mod 插件 (.aurunemod / .melomod.json)',
        properties: ['openFile'],
        filters: [{ name: 'Aurune 扩展 Mod', extensions: ['aurunemod', 'json', 'melomod'] }],
      });
      if (r.canceled || r.filePaths.length === 0) {
        return { ok: false, error: '已取消导入' };
      }
      targetPath = r.filePaths[0];
    }
    let stoppedModId: string | null = null;
    try {
      // Resolve target modId without creating a redundant approval ticket when one is already supplied.
      let targetModId: string | null = safeOptions?.approvalTicket
        ? meloModMgr.peekTicketModId(safeOptions.approvalTicket)
        : null;
      if (!targetModId) {
        const preInspect = await meloModMgr.inspectFile(targetPath);
        if (preInspect.ok && preInspect.manifest?.id) {
          targetModId = preInspect.manifest.id;
        }
      }
      // Wait for real process exit before overwriting companion files so Windows locks are cleanly released.
      if (targetModId) {
        stoppedModId = targetModId;
        await modBridgeSupervisor?.stopModBridgeAndWait(targetModId, { silent: true });
      }
      return await meloModMgr.importFromFileAsync(targetPath, safeOptions);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      // A06: ALWAYS re-reconcile bridges even if overwrite fails, so previously installed Mod recovers cleanly.
      if (stoppedModId || modBridgeSupervisor) {
        void modBridgeSupervisor?.syncAll();
      }
    }
  });
  ipcMain.handle('melomod:getBundle', (_ev, modId: string) => meloModMgr.getBundle(modId));
  ipcMain.handle(
    'melomod:updateConfig',
    (_ev, modId: string, patch: Record<string, string | number | boolean>) => {
      const res = meloModMgr.updateConfig(modId, patch);
      if (res.ok) {
        void modBridgeSupervisor?.syncAll();
      }
      return res;
    }
  );
  ipcMain.handle(
    'melomod:netFetch',
    async (_ev, modId: string, req: ModNetFetchRequest) => {
      return executeSafeModNetFetch({
        req,
        validateUrl: (url) => meloModMgr.validateNetFetch(modId, url),
        // External HTTPS uses Electron net.fetch (inherits system proxy & OS root CAs)
        httpsFetch: (input, init) => net.fetch(input, init),
        // Loopback 127.0.0.1 uses Node native fetch directly (prevents proxy hijacking)
        loopbackFetch: (input, init) => fetch(input, init),
      });
    }
  );
  ipcMain.handle('melomod:storageGet', (_ev, modId: string, key: string) =>
    meloModMgr.storageGet(modId, key)
  );
  ipcMain.handle('melomod:storageSet', (_ev, modId: string, key: string, value: unknown) =>
    meloModMgr.storageSet(modId, key, value)
  );
  ipcMain.handle('melomod:storageRemove', (_ev, modId: string, key: string) =>
    meloModMgr.storageRemove(modId, key)
  );
  ipcMain.handle('melomod:storageKeys', (_ev, modId: string) =>
    meloModMgr.storageKeys(modId)
  );
  ipcMain.handle('melomod:setEnabled', (_ev, modId: string, enabled: boolean) => {
    const res = meloModMgr.setEnabled(modId, enabled);
    void modBridgeSupervisor?.syncAll();
    return res;
  });
  ipcMain.handle('melomod:setNativeApproval', (_ev, modId: string, approved: boolean) => {
    const res = meloModMgr.setNativeCompanionApproval(modId, approved);
    void modBridgeSupervisor?.syncAll();
    return res;
  });
  ipcMain.handle('melomod:remove', async (_ev, modId: string) => {
    await modBridgeSupervisor?.stopModBridgeAndWait(modId);
    return meloModMgr.remove(modId);
  });
  ipcMain.handle('melomod:getBridgeStatuses', () => modBridgeSupervisor?.getStatuses() ?? []);
  ipcMain.handle('melomod:restartBridge', (_ev, modId: string) =>
    modBridgeSupervisor
      ? modBridgeSupervisor.restartModBridge(modId)
      : { ok: false, error: '后台伴生管理器未就绪' }
  );
  ipcMain.handle('melomod:getBridgeLogs', (_ev, modId: string) =>
    modBridgeSupervisor?.getBridgeLogs(modId) ?? []
  );
  ipcMain.handle('melomod:setSafeMode', async (_ev, safeMode: boolean) => {
    const res = meloModMgr.setSafeMode(safeMode);
    void modBridgeSupervisor?.syncAll();
    try {
      const cur = await callCore<AppSettings>('settings:get');
      await callCore('settings:update', {
        patch: { desktop: { ...cur.desktop, meloModSafeMode: res.safeMode } },
      });
    } catch {
      // non-fatal
    }
    return res;
  });

  // MeloUpdater (v2.2.0): Unified Online Check & One-Click Update
  ipcMain.handle('updater:getState', () => updaterCtrl.getState());
  ipcMain.handle(
    'updater:check',
    (_ev, options?: { manual?: boolean; channel?: UpdateChannel; feedUrls?: string[] }) =>
      updaterCtrl.checkForUpdates(options)
  );
  ipcMain.handle('updater:download', () => updaterCtrl.downloadUpdate());
  ipcMain.handle('updater:cancelDownload', () => updaterCtrl.cancelDownload());
  ipcMain.handle('updater:installAndRestart', () => updaterCtrl.installAndRestart());
  ipcMain.handle('updater:skipVersion', (_ev, version: string | null) =>
    updaterCtrl.skipVersion(version)
  );
  ipcMain.handle('updater:updateSettings', (_ev, patch: Partial<UpdateSettings>) =>
    updaterCtrl.updateSettings(patch)
  );
  ipcMain.handle('updater:recoverPending', async (_ev, txId?: string) => {
    const snap = updaterCtrl.refreshPendingRecovery({ excludePids: [process.pid] });
    const pending = snap.pendingRecovery;
    if (!pending || (txId && pending.txId !== txId)) {
      return updaterCtrl.recoverPendingTransaction(txId, { excludePids: [process.pid] });
    }
    if (pending.processStillRunning) {
      return {
        ok: false,
        blockedByRunningProcess: true,
        restoredCount: 0,
        deletedCount: 0,
        verifiedCount: 0,
        message: '检测到目标目录中仍有其他 Aurune 进程正在运行，已禁止强制覆盖。请先完全退出后再重试恢复。',
        state: snap,
      };
    }
    const ownInstallDir = path.resolve(path.dirname(process.execPath)).toLowerCase();
    const pendingTargetDir = path.resolve(pending.targetDir).toLowerCase();
    if (process.platform === 'win32' && app.isPackaged && ownInstallDir === pendingTargetDir) {
      const script = buildPendingRecoveryScript({
        oldPid: process.pid,
        txDir: pending.txDir,
        targetDir: pending.targetDir,
        backupDir: path.join(pending.txDir, 'backup'),
        exePath: process.execPath,
      });
      await launchDetachedPowerShellScriptVerified(script, 'meloharbor-tx-recover');
      isQuitting = true;
      quitShutdownDone = true;
      closeAllAuxiliaryWindows();
      videoExportCtrl?.cancel();
      wallpaperCtrl?.dispose();
      hifiCtrl?.stop();
      nativeCtrl?.dispose();
      modBridgeSupervisor?.stopAll(true);
      if (coreProc) {
        await Promise.race([
          callCore('shutdown').catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      }
      app.exit(0);
      return {
        ok: true,
        restoredCount: 0,
        deletedCount: 0,
        verifiedCount: 0,
        message: '已启动离线恢复程序，正在退出并还原上一版本文件后重新启动…',
        state: snap,
      };
    }
    const ownMacApp = process.platform === 'darwin' ? resolveMacAppBundlePath(process.execPath) : null;
    if (
      process.platform === 'darwin' &&
      app.isPackaged &&
      ownMacApp &&
      path.resolve(ownMacApp).toLowerCase() === pendingTargetDir
    ) {
      const recoveryRoot = path.join(app.getPath('userData'), 'update-recovery');
      const script = buildMacPendingRecoveryScript({
        oldPid: process.pid,
        txDir: pending.txDir,
        targetAppPath: ownMacApp,
        backupDir: path.join(pending.txDir, 'backup'),
        // Only allow full `.app.bak` Priority-1 restore for full_zip transactions; never let a stale `.app.bak` hijack delta_patch recovery!
        bakAppPath: pending.mode === 'full_zip' ? `${ownMacApp}.bak` : '',
      });
      launchDetachedPosixShellScript(script, recoveryRoot, 'aurune-mac-recover');
      isQuitting = true;
      quitShutdownDone = true;
      closeAllAuxiliaryWindows();
      videoExportCtrl?.cancel();
      hifiCtrl?.stop();
      nativeCtrl?.dispose();
      modBridgeSupervisor?.stopAll(true);
      if (coreProc) {
        await Promise.race([
          callCore('shutdown').catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      }
      app.exit(0);
      return {
        ok: true,
        restoredCount: 0,
        deletedCount: 0,
        verifiedCount: 0,
        message: '已启动 macOS 离线恢复程序，正在退出并还原上一版本应用包后重新启动…',
        state: snap,
      };
    }
    return updaterCtrl.recoverPendingTransaction(txId, { excludePids: [process.pid] });
  });
  ipcMain.handle('updater:dismissPendingRecovery', (_ev, txId?: string) =>
    updaterCtrl.dismissPendingRecovery(txId)
  );
  ipcMain.handle(
    'app:confirmInteractiveReady',
    async (ev, proof?: { mountedRoot?: boolean; page?: string }) => {
      if (!mainWindow || mainWindow.isDestroyed() || ev.sender.id !== mainWindow.webContents.id) {
        return { ok: false, readyMarkerWritten: false, reason: 'invalid_sender' };
      }
      if (!proof?.mountedRoot || isQuitting || mainWindow.webContents.isCrashed()) {
        return { ok: false, readyMarkerWritten: false, reason: 'ui_not_interactive' };
      }
      let dbHealth: {
        ok: boolean;
        quickCheck: string;
        trackCount: number;
        playlistCount: number;
      } | null = null;
      try {
        dbHealth = await callCore('db:healthCheck');
      } catch {
        dbHealth = null;
      }
      if (!dbHealth?.ok || dbHealth.quickCheck !== 'ok') {
        return { ok: false, readyMarkerWritten: false, reason: 'core_or_db_unhealthy' };
      }
      if (!pendingSwapReadyMarkerPath) {
        return { ok: true, readyMarkerWritten: false };
      }
      const targetMarker = pendingSwapReadyMarkerPath;
      try {
        const payload = JSON.stringify({
          ready: true,
          coreReady: true,
          dbReadable: true,
          uiInteractive: true,
          page: typeof proof.page === 'string' ? proof.page : 'home',
          trackCount: dbHealth.trackCount,
          playlistCount: dbHealth.playlistCount,
          confirmedAt: new Date().toISOString(),
        });
        fs.writeFileSync(targetMarker, payload, { encoding: 'utf8', flag: 'wx' });
        pendingSwapReadyMarkerPath = null;
        if (pendingPostUpdateCleanup) {
          const deferredCleanup = pendingPostUpdateCleanup;
          pendingPostUpdateCleanup = null;
          // Allow the external swap watchdog ~3s (12 polling ticks) to observe `renderer.ready` and commit `tx-meta.json` before pruning backups
          setTimeout(() => {
            if (!isQuitting) deferredCleanup();
          }, 3000);
        }
        return { ok: true, readyMarkerWritten: true };
      } catch {
        return { ok: false, readyMarkerWritten: false, reason: 'marker_write_failed' };
      }
    }
  );

  // User Profile (v2.2.0): Custom Nickname, Signature & Managed Local Avatar
  ipcMain.handle(
    'profile:update',
    async (_ev, patch: { nickname?: string; signature?: string }): Promise<UserProfileSettings> => {
      const cur = await callCore<AppSettings>('settings:get');
      const nextProfile: UserProfileSettings = {
        ...cur.profile,
        nickname:
          patch.nickname !== undefined ? sanitizeNickname(patch.nickname) : cur.profile.nickname,
        signature:
          patch.signature !== undefined ? sanitizeSignature(patch.signature) : cur.profile.signature,
        updatedAt: new Date().toISOString(),
      };
      const updated = await callCore<AppSettings>('settings:update', {
        patch: { profile: nextProfile },
      });
      return updated.profile;
    }
  );

  ipcMain.handle('profile:saveAvatarDataUrl', async (_ev, dataUrl: string) => {
    const userDataDir = app.getPath('userData');
    const saved = saveManagedAvatarDataUrl(userDataDir, dataUrl);
    if (!saved.ok) {
      const cur = await callCore<AppSettings>('settings:get');
      return { ok: false, profile: cur.profile, avatarUrl: null, error: saved.error };
    }
    allowRootDirectory(protocolPolicy, getManagedProfileDir(userDataDir));
    allowLocalFile(protocolPolicy, saved.filePath);
    const cur = await callCore<AppSettings>('settings:get');
    const nextProfile: UserProfileSettings = {
      ...cur.profile,
      avatarPath: saved.filePath,
      updatedAt: new Date().toISOString(),
    };
    const updated = await callCore<AppSettings>('settings:update', {
      patch: { profile: nextProfile },
    });
    const avatarUrl = buildLocalMediaUrl(saved.filePath, protocolPolicy.capabilityToken);
    return { ok: true, profile: updated.profile, avatarUrl };
  });

  ipcMain.handle('profile:clearAvatar', async () => {
    const userDataDir = app.getPath('userData');
    clearManagedAvatars(userDataDir);
    const cur = await callCore<AppSettings>('settings:get');
    const nextProfile: UserProfileSettings = {
      ...cur.profile,
      avatarPath: null,
      updatedAt: new Date().toISOString(),
    };
    const updated = await callCore<AppSettings>('settings:update', {
      patch: { profile: nextProfile },
    });
    return { ok: true, profile: updated.profile };
  });

  ipcMain.handle('profile:importFromProvider', async (_ev, requestedProvider?: ProviderId) => {
    const accounts = await callCore<ProviderAccountStatus[]>('provider:getAccounts');
    const loggedIn = accounts.filter((a) => a.loggedIn);
    const chosen = requestedProvider
      ? loggedIn.find((a) => a.provider === requestedProvider) ?? loggedIn[0]
      : loggedIn[0];

    const cur = await callCore<AppSettings>('settings:get');
    if (!chosen) {
      return {
        ok: false,
        profile: cur.profile,
        avatarUrl: cur.profile.avatarPath
          ? buildLocalMediaUrl(cur.profile.avatarPath, protocolPolicy.capabilityToken)
          : null,
        message: '尚未登录任何音乐平台账号，请先在下方授权登录网易云/酷狗/QQ/汽水音乐',
      };
    }

    let nextAvatarPath = cur.profile.avatarPath;
    let importedAvatar = false;
    if (chosen.avatarUrl && /^https?:\/\//i.test(chosen.avatarUrl)) {
      try {
        const res = await net.fetch(chosen.avatarUrl, { method: 'GET' });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          const fmt = buf.length > 0 && buf.length <= MAX_AVATAR_BYTES ? detectImageBufferFormat(buf) : null;
          if (fmt) {
            const userDataDir = app.getPath('userData');
            const savedPath = saveManagedAvatarBuffer(userDataDir, buf, fmt.ext);
            allowRootDirectory(protocolPolicy, getManagedProfileDir(userDataDir));
            allowLocalFile(protocolPolicy, savedPath);
            nextAvatarPath = savedPath;
            importedAvatar = true;
          }
        }
      } catch {
        // Non-fatal: still import nickname even if avatar CDN fails
      }
    }

    const importedNick = chosen.nickname ? sanitizeNickname(chosen.nickname) : cur.profile.nickname;
    const nextProfile: UserProfileSettings = {
      ...cur.profile,
      nickname: importedNick || cur.profile.nickname,
      avatarPath: nextAvatarPath,
      updatedAt: new Date().toISOString(),
    };
    const updated = await callCore<AppSettings>('settings:update', {
      patch: { profile: nextProfile },
    });
    const avatarUrl = updated.profile.avatarPath
      ? buildLocalMediaUrl(updated.profile.avatarPath, protocolPolicy.capabilityToken)
      : null;

    return {
      ok: true,
      profile: updated.profile,
      avatarUrl,
      sourceProvider: chosen.provider,
      message: importedAvatar
        ? `已导入平台昵称与高清头像并安全托管至本地`
        : `已导入平台昵称「${updated.profile.nickname || '默认'}」`,
    };
  });

  ipcMain.on(
    'diagnostics:reportRendererError',
    (
      ev,
      payload?: {
        source?: string;
        message?: string;
        stack?: string;
        componentStack?: string;
        route?: string;
      }
    ) => {
      // Reject reports from isolated third-party provider login BrowserWindow partitions
      const senderPath = String(ev.sender?.session?.getStoragePath?.() ?? '');
      if (senderPath.includes('meloharbor-provider-')) return;
      if (!payload || typeof payload !== 'object') return;
      const source = sanitizeSingleLineToken(payload.source || 'renderer', 120) || 'renderer';
      const message = String(payload.message || 'Unknown renderer error').slice(0, 1200);
      const safeRoute = payload.route ? sanitizeSingleLineToken(payload.route, 120) : '';
      const route = safeRoute ? ` route=${safeRoute}` : '';
      const stack = payload.stack ? `\n  stack: ${String(payload.stack).slice(0, 1600)}` : '';
      const comp = payload.componentStack
        ? `\n  componentStack: ${String(payload.componentStack).slice(0, 1000)}`
        : '';
      appendRendererDiagnosticLog('renderer-error', `source=${source}${route} message=${message}${stack}${comp}`);
    }
  );
}

function showAndFocusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (!isQuitting && app.isReady()) {
      mainWindow = createMainWindow();
    }
    return;
  }
  // If Windows Dynamic Desktop Wallpaper mode is active, mainWindow is currently a WS_CHILDWINDOW
  // parented inside WorkerW behind desktop icons (WS_EX_NOACTIVATE + skipTaskbar=true).
  // Detach from WorkerW first so clicking "显示 Aurune 主窗口" in the tray reliably restores & surfaces it!
  if (wallpaperCtrl?.getStatus().active) {
    const st = wallpaperCtrl.disable(mainWindow);
    nativeCtrl?.setWallpaperActiveState(st.active);
  }
  mainWindow.setSkipTaskbar(false);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.moveTop();
  if (process.platform === 'win32') {
    // Brief topmost pulse ensures Explorer's tray context menu cannot steal foreground Z-order on Windows
    mainWindow.setAlwaysOnTop(true);
    mainWindow.setAlwaysOnTop(false);
  }
  mainWindow.focus();
  windowMinimized = false;
  broadcastToMain('window:state', {
    maximized: mainWindow.isMaximized(),
    fullscreen: mainWindow.isFullScreen(),
    minimized: false,
  });
}

function closeAllAuxiliaryWindows(): void {
  if (taskbarTopTimer) {
    clearInterval(taskbarTopTimer);
    taskbarTopTimer = null;
  }
  for (const w of [taskbarWindow, miniWindow, lyricsWindow]) {
    if (w && !w.isDestroyed()) {
      try {
        w.destroy();
      } catch {
        // ignore
      }
    }
  }
  taskbarWindow = null;
  miniWindow = null;
  lyricsWindow = null;
}

function dispatchDeepLinkUrl(rawUrl: string): void {
  if (!deepLinkRateLimiter()) return;
  const parsed = parseSafeAuruneDeepLink(rawUrl);
  if (!parsed.ok) return;
  if (!appBootstrapReady) {
    if (pendingDeepLinks.length < 8) pendingDeepLinks.push(rawUrl);
    return;
  }
  if (parsed.kind === 'focus') {
    showAndFocusMainWindow();
  } else if (parsed.kind === 'playback') {
    broadcastToMain('playback:command', { command: parsed.command });
  } else if (parsed.kind === 'stage') {
    showAndFocusMainWindow();
    broadcastToMain('native:navigate', { page: 'stage', modeId: parsed.modeId ?? null });
  }
}

async function importAndPlayExternalFiles(rawPaths: string[]): Promise<void> {
  const { acceptedPaths } = authorizeDroppedOrOpenedPaths(protocolPolicy, rawPaths, { maxItems: 200 });
  if (acceptedPaths.length === 0) return;
  try {
    const res = await callCore<{ added: number; updated: number; tracks: Array<{ trackId: string }> }>(
      'library:importPaths',
      { paths: acceptedPaths }
    );
    showAndFocusMainWindow();
    const trackIds = (res.tracks ?? []).map((t) => t.trackId).filter(Boolean);
    if (trackIds.length > 0) {
      broadcastToMain('library:externalOpened', { trackIds });
    }
  } catch {
    // non-fatal
  }
}

const openFileBatchQueue = createOpenFileBatchQueue(
  (batch) => {
    if (!appBootstrapReady) {
      for (const p of batch) {
        if (pendingOpenFilePaths.length < 200) pendingOpenFilePaths.push(p);
      }
      return;
    }
    void importAndPlayExternalFiles(batch);
  },
  { delayMs: 150, maxBatch: 200 }
);

// Global Defense-in-Depth (SEC-MAC-2): lock down ALL webContents except isolated provider-login sessions
app.on('web-contents-created', (_ev, contents) => {
  const isProviderPartition =
    typeof contents.session?.getStoragePath === 'function' &&
    String(contents.session.getStoragePath() ?? '').includes('meloharbor-provider-');
  if (isProviderPartition) return;

  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (ev, targetUrl) => {
    const allowedDevPrefix = isDev && devRendererUrl ? devRendererUrl : '';
    if (allowedDevPrefix && targetUrl.startsWith(allowedDevPrefix)) return;
    if (targetUrl.startsWith(buildLocalFileUrl(resolveRendererHtml()).split('#')[0])) return;
    ev.preventDefault();
  });
});

// macOS Standard Lifecycle: Dock click restores hidden or closed main window
app.on('activate', () => {
  if (!isQuitting && app.isReady()) {
    showAndFocusMainWindow();
  }
});

// macOS Finder double-click / Dock drag-and-drop audio, Mod, or .meloscene Scene Pack files
app.on('open-file', (ev, filePath) => {
  ev.preventDefault();
  if (filePath) {
    if (isModPackageFilePath(filePath)) {
      dispatchOpenModFile(filePath);
    } else if (isScenePackFilePath(filePath)) {
      dispatchOpenSceneFile(filePath);
    } else {
      openFileBatchQueue.push(filePath);
    }
  }
});

// macOS aurune:// deep link protocol handler (strict action allowlist + <=512B + rate limited)
app.on('open-url', (ev, rawUrl) => {
  ev.preventDefault();
  if (rawUrl) {
    dispatchDeepLinkUrl(rawUrl);
  }
});

app.on('second-instance', (_ev, argv) => {
  showAndFocusMainWindow();
  if (Array.isArray(argv)) {
    for (const arg of argv.slice(1)) {
      if (typeof arg === 'string' && !arg.startsWith('-')) {
        if (isModPackageFilePath(arg)) {
          dispatchOpenModFile(arg);
        } else if (isScenePackFilePath(arg)) {
          dispatchOpenSceneFile(arg);
        }
      }
    }
  }
});

app.on('child-process-gone', (_ev, details) => {
  if (isQuitting) return;
  if (details.type === 'GPU') {
    crashRecoveryCount += 1;
    appendRendererDiagnosticLog(
      'gpu-gone',
      `reason=${details.reason} exitCode=${details.exitCode} count=${crashRecoveryCount}`
    );
    broadcastToMain('system:gpuReset', { count: crashRecoveryCount, reason: details.reason });
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        try {
          mainWindow.webContents.invalidate();
        } catch {
          // non-fatal
        }
      }
    }, 250);
  }
});

if (gotSingleInstanceLock) {
app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  const rebuildableCacheRoot = resolveRebuildableCacheRoot(userDataDir);
  if (process.platform !== 'win32') {
    try {
      fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });
      fs.chmodSync(userDataDir, 0o700);
      fs.mkdirSync(rebuildableCacheRoot, { recursive: true, mode: 0o700 });
    } catch {
      // non-fatal
    }
  }

  vault = new DpapiCredentialVault(userDataDir, safeStorage);
  transcodeCache = new AudioTranscodeCache({
    cacheDir: path.join(rebuildableCacheRoot, 'transcode-cache'),
    maxCacheBytes: 512 * 1024 * 1024,
  });
  meloModMgr = new MeloModManager(userDataDir, { secretVault: safeStorage });
  modBridgeSupervisor = new ModCompanionBridgeSupervisor(meloModMgr, (status) => {
    broadcastToMain('melomod:bridgeStatus', status);
  });
  process.on('exit', () => {
    try {
      modBridgeSupervisor?.stopAll(true);
    } catch {
      // ignore
    }
  });

  // SEC-MAC-6: Deny-by-default permissions on main session AND every provider partition
  // (Blocks media/mic to prevent AirPods HFP 16kHz drop, plus geo/usb/hid/bluetooth/openExternal)
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(isAllowedSessionPermission(permission, true));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
    isAllowedSessionPermission(permission, true)
  );
  for (const p of ['netease', 'kugou', 'qq', 'qishui', 'navidrome'] as ProviderId[]) {
    const pSes = session.fromPartition(getProviderPartitionName(p));
    pSes.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(isAllowedSessionPermission(permission, false));
    });
    pSes.setPermissionCheckHandler((_wc, permission) => isAllowedSessionPermission(permission, false));
  }

  // Register capability-token secured meloharbor-local:// protocol with Range 206 support
  protocol.handle(LOCAL_PROTOCOL_SCHEME, async (request) => {
    try {
      return await handleLocalProtocolRequest(request, protocolPolicy);
    } catch {
      return new Response('Local media unavailable', { status: 500 });
    }
  });

  const qishuiCdnUrls = [
    'https://*.365yg.com/*',
    'https://*.zjcdn.com/*',
    'https://*.douyinvod.com/*',
    'https://*.douyinscdn.com/*',
    'https://*.douyinpic.com/*',
    'https://*.bytefcdn.com/*',
    'https://*.bytecdn.cn/*',
    'https://*.byteicdn.com/*',
    'https://*.volccdn.com/*',
    'https://*.volces.com/*',
    'https://*.snssdk.com/*',
    'https://*.ibytedtos.com/*',
    'https://*.bytetos.com/*',
    'https://*.pstatp.com/*',
  ];

  // ByteDance / Qishui audio & cover CDNs reject file:// Referer headers with 403 Forbidden in packaged Electron!
  // Stripping Referer on these trusted media CDNs restores clean 206 Partial Content playback.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: qishuiCdnUrls },
    (details, callback) => {
      const requestHeaders = { ...details.requestHeaders };
      for (const k of Object.keys(requestHeaders)) {
        if (k.toLowerCase() === 'referer') {
          delete requestHeaders[k];
        }
      }
      callback({ requestHeaders });
    }
  );

  // Ensure ALL media audio/video streams (including HTTP redirects, multi-CDN edge nodes, & Navidrome NAS)
  // and trusted music/cover CDNs return permissive CORS headers so WebAudio <audio crossOrigin="anonymous">
  // NEVER gets silently zeroed-out by Chromium MediaElementAudioSourceNode!
  const corsTrustedMediaHostRe =
    /(?:^|\.)(?:126\.net|kugou\.com|kugou\.net|kgimg\.com|qq\.com|qpic\.cn|qcloud\.com|myqcloud\.com|kuwo\.cn|gtimg\.cn|douyinvod\.com|byteimg\.com|bytedance\.com|qishui\.com|luna\.com|migu\.cn|bilivideo\.com|alicdn\.com|ksyuncdn\.com|ourdvsss\.com)$/i;
  session.defaultSession.webRequest.onHeadersReceived(
    {
      urls: ['http://*/*', 'https://*/*'],
    },
    (details, callback) => {
      let shouldInjectCors = details.resourceType === 'media';
      if (!shouldInjectCors) {
        try {
          const parsedUrl = new URL(details.url);
          shouldInjectCors = corsTrustedMediaHostRe.test(parsedUrl.hostname);
        } catch {
          shouldInjectCors = false;
        }
      }
      if (!shouldInjectCors) {
        callback({});
        return;
      }
      const responseHeaders = { ...(details.responseHeaders ?? {}) };
      for (const k of Object.keys(responseHeaders)) {
        const lower = k.toLowerCase();
        if (
          lower === 'access-control-allow-origin' ||
          lower === 'access-control-expose-headers' ||
          lower === 'access-control-allow-credentials'
        ) {
          delete responseHeaders[k];
        }
      }
      responseHeaders['Access-Control-Allow-Origin'] = ['*'];
      responseHeaders['Access-Control-Expose-Headers'] = [
        'Content-Length, Content-Range, Accept-Ranges',
      ];
      callback({ responseHeaders });
    }
  );

  const handleSystemSuspend = () => {
    hifiCtrl?.stop();
    if (coreProc) {
      void callCore('db:walCheckpoint').catch(() => {});
    }
    broadcastToMain('system:powerState', { suspended: true });
  };

  const handleSystemResume = () => {
    broadcastToMain('system:powerState', { suspended: false });
  };

  const handleSystemShutdown = () => {
    isQuitting = true;
    hifiCtrl?.stop();
    if (coreProc) {
      void callCore('db:walCheckpoint').catch(() => {});
    }
    app.quit();
  };

  if (process.platform === 'darwin') {
    macNativeCtrl = new MacNativeController(
      {
        onShowMain: () => showAndFocusMainWindow(),
        onPlaybackCommand: (cmd) => broadcastToMain('playback:command', { command: cmd }),
        onToggleMiniCapsule: () => toggleMiniCapsuleWindow(),
        onToggleDesktopLyrics: () => toggleDesktopLyricsWindow(),
        onToggleDesktopLyricsLock: () => applyDesktopLyricsLock(!desktopLyricsLocked),
        onOpenSettings: () => broadcastToMain('native:openSettings', {}),
        onNavigate: (page) => broadcastToMain('native:navigate', { page }),
        onSelectMasterFxPreset: (preset) => broadcastToMain('native:selectMasterFxPreset', { preset }),
        onSetMenuBarLyricsMode: (mode) => {
          broadcastToMain('native:macMenuBarLyricsMode', { mode });
          void callCore<AppSettings>('settings:get')
            .then((cur) =>
              callCore('settings:update', {
                patch: { desktop: { ...cur.desktop, macMenuBarLyricsMode: mode } },
              })
            )
            .catch(() => {});
        },
        onCheckForUpdates: () => {
          showAndFocusMainWindow();
          void updaterCtrl?.checkForUpdates({ manual: true });
        },
        onOpenExternalUrl: (url) => {
          if (isAllowedExternalUrl(url)) void shell.openExternal(url);
        },
        onQuit: () => {
          isQuitting = true;
          app.quit();
        },
        onSystemSuspend: handleSystemSuspend,
        onSystemResume: handleSystemResume,
        onSystemShutdown: handleSystemShutdown,
      },
      builtinAssetsDir
    );
    nativeCtrl = macNativeCtrl;
  } else {
    nativeCtrl = new WindowsNativeController(
      {
        onShowMain: () => {
          showAndFocusMainWindow();
        },
        onPlaybackCommand: (cmd) => broadcastToMain('playback:command', { command: cmd }),
        onToggleMiniCapsule: () => {
          toggleMiniCapsuleWindow();
        },
        onToggleDesktopLyrics: () => {
          toggleDesktopLyricsWindow();
        },
        onToggleDesktopLyricsLock: () => {
          applyDesktopLyricsLock(!desktopLyricsLocked);
        },
        onToggleWallpaper: () => {
          if (!wallpaperCtrl) return;
          if (wallpaperCtrl.getStatus().active) {
            const st = wallpaperCtrl.disable();
            nativeCtrl?.setWallpaperActiveState(st.active);
          } else {
            void (async () => {
              const cur = await callCore<AppSettings>('settings:get');
              const wp = cur.desktop.wallpaper;
              const st = await wallpaperCtrl.enable(mainWindow, {
                displayId: wp?.displayId ?? null,
                skipConfirm: Boolean(wp?.confirmedFirstWarning),
                interactiveMouse: wp?.interactiveMouse ?? true,
                pauseOnFullscreen: wp?.pauseOnFullscreen ?? true,
              });
              nativeCtrl?.setWallpaperActiveState(st.active);
            })();
          }
        },
        onQuit: () => {
          isQuitting = true;
          app.quit();
        },
        onSystemSuspend: handleSystemSuspend,
        onSystemResume: handleSystemResume,
      },
      builtinAssetsDir
    );
  }

  hifiCtrl = new HiFiMpvController({
    onClock: (ev) => broadcastToMain('hifi:clock', ev),
    onStatus: (st) => broadcastToMain('hifi:status', st),
    onTrackEnded: () => broadcastToMain('hifi:ended', {}),
  });

  wallpaperCtrl = new WallpaperModeController({
    onStatusChange: (st) => {
      nativeCtrl?.setWallpaperActiveState(st.active);
      broadcastToMain('wallpaper:status', st);
    },
    onOccludedChange: (occluded) => {
      desktopFullscreenOccluded = Boolean(occluded);
      syncTaskbarWidgetVisibility();
      broadcastToMain('wallpaper:occluded', { occluded });
    },
    onDesktopMouse: (ev) => {
      broadcastToMain('wallpaper:mouse', ev);
    },
  });

  videoExportCtrl = new VideoExportController({
    onProgress: (p) => broadcastToMain('videoExport:progress', p),
  });

  const effectiveVersion = resolveEffectiveDesktopVersion();
  const currentSemVer = effectiveVersion.semVer;
  const currentDisplayVersion = effectiveVersion.displayVersion;

  if (process.env.MELOHARBOR_WRITE_DIAGNOSTICS === '1') {
    try {
      const wpSt = wallpaperCtrl.getStatus();
      const diagPath = path.join(userDataDir, 'runtime-diagnostics.json');
      fs.mkdirSync(path.dirname(diagPath), { recursive: true, mode: 0o700 });
      fs.writeFileSync(
        diagPath,
        JSON.stringify(
          {
            appVersion: currentDisplayVersion,
            semVer: currentSemVer,
            platform: process.platform,
            arch: process.arch,
            resourcesPath: process.resourcesPath,
            koffiLoaded: wpSt.koffiLoaded,
            koffiVersion: wpSt.koffiVersion,
            wallpaperSupported: wpSt.supported,
            wallpaperError: wpSt.lastError,
            timestamp: new Date().toISOString(),
          },
          null,
          2
        ),
        'utf8'
      );
    } catch {
      // non-fatal
    }
  }

  registerIpcHandlers();
  await detectGpuCapabilities();
  await spawnCoreService();
  await initCoreService();

  if (process.platform === 'darwin') {
    try {
      const aboutIconPath = path.join(builtinAssetsDir, 'brand', 'aurune-icon-512.png');
      app.setAboutPanelOptions({
        applicationName: 'Aurune',
        applicationVersion: currentDisplayVersion,
        version: currentSemVer,
        copyright: 'Copyright © 2026 MoYan · GNU GPL-3.0-only',
        website: 'https://github.com/MoYan-JY/Aurune',
        ...(fs.existsSync(aboutIconPath) ? { iconPath: aboutIconPath } : {}),
      });
    } catch {
      // non-fatal
    }
  }
  let updateActuallySucceeded = false;
  if (updateLaunchArgs.updatedFrom) {
    try {
      updateActuallySucceeded = compareSemVer(currentSemVer, updateLaunchArgs.updatedFrom) > 0;
    } catch {
      updateActuallySucceeded = false;
    }
  }
  const updateDidNotTakeEffect =
    Boolean(updateLaunchArgs.updateFailed) ||
    (Boolean(updateLaunchArgs.updatedFrom) && !updateActuallySucceeded);
  const updateFailedNotice = updateDidNotTakeEffect
    ? updateLaunchArgs.updateFailed
      ? `上次重启安装未能完成（代码：${updateLaunchArgs.updateFailed}），当前仍为 ${currentDisplayVersion}。已保留下载好的安装包，请重新点击「检查更新」重试安装。`
      : `上次更新重启后版本未发生变化（仍为 ${currentDisplayVersion}），可能是安装程序被拦截或旧进程尚未完全释放。已保留安装包，请重试安装。`
    : null;
  const currentFlavor = detectInstallFlavor({
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    portableExecutableFile: process.env.PORTABLE_EXECUTABLE_FILE,
    platform: process.platform,
  });
  // SEC-MAC-3: Keep all update staging & swap scripts strictly inside 0o700 userData/updates/ (NEVER shared /tmp!)
  const updatesCacheDir = path.join(userDataDir, 'updates');
  const updateRecoveryDir = path.join(userDataDir, 'update-recovery');
  fs.mkdirSync(updatesCacheDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(updateRecoveryDir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(updatesCacheDir, 0o700);
      fs.chmodSync(updateRecoveryDir, 0o700);
    } catch {
      // non-fatal
    }
  }

  // Capture and validate optional transactional swap readiness marker (ONLY written on 3-factor health confirmation!)
  const swapReadyArg = process.argv.find((a) => a.startsWith('--swap-ready='));
  const rawSwapMarker =
    (swapReadyArg ? swapReadyArg.slice('--swap-ready='.length).trim() : '') ||
    process.env.AURUNE_SWAP_READY;
  delete process.env.AURUNE_SWAP_READY;
  pendingSwapReadyMarkerPath = validateSwapReadyMarkerPath(rawSwapMarker, [
    updateRecoveryDir,
    os.tmpdir(),
  ]);

  updaterCtrl = new MeloUpdaterController({
    currentVersion: currentSemVer,
    currentDisplayVersion,
    flavor: currentFlavor,
    execPath: process.execPath,
    portableExecutableFile: process.env.PORTABLE_EXECUTABLE_FILE,
    updatesDir: updatesCacheDir,
    recoveryDir: updateRecoveryDir,
    verifyLibraryDbPath: path.join(userDataDir, 'meloharbor.db'),
    defaultFeedUrls: process.platform === 'darwin' ? [...DEFAULT_MAC_UPDATE_FEED_URLS] : undefined,
    updatedFromVersion: updateActuallySucceeded ? updateLaunchArgs.updatedFrom : null,
    updateFailedNotice,
    fetchImpl: (input, init) => net.fetch(input, init),
    directFetchImpl: (input, init) => globalThis.fetch(input, init),
    getSettings: async () => {
      const s = await callCore<AppSettings>('settings:get');
      return { ...DEFAULT_UPDATE_SETTINGS, ...(s.desktop.updater ?? {}) };
    },
    saveSettings: async (patch) => {
      const s = await callCore<AppSettings>('settings:get');
      const nextUpdater: UpdateSettings = {
        ...DEFAULT_UPDATE_SETTINGS,
        ...(s.desktop.updater ?? {}),
        ...patch,
      };
      await callCore('settings:update', {
        patch: { desktop: { ...s.desktop, updater: nextUpdater } },
      });
      return nextUpdater;
    },
    onStateChange: (snapshot) => {
      broadcastToMain('updater:state', snapshot);
    },
    onOpenDmgFallback: (dmgPath: string) => {
      shell.showItemInFolder(dmgPath);
    },
    ensureBackup: async () => {
      const result = await callCore<{ok: boolean; error?: string}>('db:backupPreUpdate', { versionTag: currentSemVer, maxKeep: 3 });
      if (!result?.ok) throw new Error(result?.error || '无法完成曲库快照');
    },
    onBeforeInstall: async () => {
      // Mandatory safe teardown + pre-update cold DB backup (0o600, max 3 rotated) + WAL checkpoint!
      isQuitting = true;
      closeAllAuxiliaryWindows();
      if (sleepTimerHandle) {
        clearTimeout(sleepTimerHandle);
        sleepTimerHandle = null;
      }
      videoExportCtrl?.cancel();
      wallpaperCtrl?.dispose();
      hifiCtrl?.stop();
      nativeCtrl?.dispose();
      if (coreProc) {
        quitShutdownDone = true;
        const procToStop = coreProc;
        await Promise.race([
          callCore('shutdown').catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
        try {
          procToStop.kill();
        } catch {
          // ignore
        }
        coreProc = null;
      }
    },
    onQuitForInstall: () => {
      isQuitting = true;
      quitShutdownDone = true;
      modBridgeSupervisor?.stopAll(true);
      app.exit(0);
    },
  });
  await updaterCtrl.syncInitialSettings();
  updaterCtrl.refreshPendingRecovery({ excludePids: [process.pid] });

  // Arm post-update welcome cleanup BEFORE createMainWindow() so there is ZERO race with `app:confirmInteractiveReady`!
  // CRITICAL TRANSACTIONAL SAFETY (BUG-19/BUG-29):
  // - Only delete downloaded installers inside updatesCacheDir when the version ACTUALLY advanced!
  // - When a transactional `--swap-ready` marker is pending, NEVER delete `.bak` or `cleanupTempDir`
  //   on a blind 3s timer (which would destroy rollback/recovery on slow boots or white screens);
  //   defer until `app:confirmInteractiveReady` writes `renderer.ready` and the watchdog commits!
  if (updateActuallySucceeded || updateLaunchArgs.cleanupBak || updateLaunchArgs.cleanupTempDir) {
    const ownMacAppForCleanup =
      process.platform === 'darwin' ? resolveMacAppBundlePath(process.execPath) : null;
    const allowedBakPaths = [
      ownMacAppForCleanup ? `${ownMacAppForCleanup}.bak` : null,
      `${process.execPath}.bak`,
      process.env.PORTABLE_EXECUTABLE_FILE ? `${process.env.PORTABLE_EXECUTABLE_FILE}.bak` : null,
    ];
    const runPostUpdateCleanup = () => {
      cleanupPostUpdateArtifacts({
        updatesCacheDir: updateActuallySucceeded ? updatesCacheDir : null,
        allowedTempRoots: [updatesCacheDir, updateRecoveryDir],
        allowedBakPaths,
        cleanupBak: updateLaunchArgs.cleanupBak,
        cleanupTempDir: updateLaunchArgs.cleanupTempDir,
      });
    };
    if (pendingSwapReadyMarkerPath) {
      pendingPostUpdateCleanup = runPostUpdateCleanup;
    } else {
      setTimeout(runPostUpdateCleanup, 3000);
    }
  }

  mainWindow = createMainWindow();
  nativeCtrl.setupTray();
  nativeCtrl.attachPowerMonitor();
  // Ultrabook battery optimization: notify renderer immediately on AC <-> Battery switch
  try {
    powerMonitor.on('on-battery', () => {
      lastGpuInfo = { ...lastGpuInfo, onBattery: true };
      broadcastToMain('system:powerState', { onBattery: true });
    });
    powerMonitor.on('on-ac', () => {
      lastGpuInfo = { ...lastGpuInfo, onBattery: false };
      broadcastToMain('system:powerState', { onBattery: false });
    });
    powerMonitor.on('resume', () => {
      if (!isQuitting) {
        void modBridgeSupervisor?.recheckOnResume();
      }
    });
  } catch {
    // Non-fatal on headless Linux
  }

  const settings = await callCore<AppSettings>('settings:get');
  closeToTrayEnabled = settings.desktop.closeBehavior !== 'quit';
  nativeCtrl.registerGlobalHotkeys(settings.desktop.globalHotkeysEnabled);
  desktopLyricsLocked = settings.desktop.desktopLyricsLocked;
  if (macNativeCtrl && settings.desktop.macMenuBarLyricsMode) {
    macNativeCtrl.setMenuBarLyricsMode(settings.desktop.macMenuBarLyricsMode, false);
  }
  if (macNativeCtrl && settings.audio.masterFx?.preset) {
    macNativeCtrl.updatePlaybackMeta({ preset: settings.audio.masterFx.preset });
  }
  hifiCtrl.probe(approvedExternalMpvPath);

  // Flush cold-start macOS open-file / open-url queues once main renderer finishes loading.
  // NOTE: `renderer.ready` is NEVER written on `did-finish-load` alone — it requires explicit
  // 3-factor confirmation via `app:confirmInteractiveReady` (core-service + SQLite DB + interactive React UI).
  mainWindow.webContents.once('did-finish-load', () => {
    appBootstrapReady = true;
    if (pendingOpenFilePaths.length > 0) {
      const queued = pendingOpenFilePaths.splice(0, 200);
      void importAndPlayExternalFiles(queued);
    }
    // Cold-start .aurunemod / .melomod.json / .meloscene CLI argument handling + queued open-file flush
    for (const arg of process.argv.slice(1)) {
      if (typeof arg === 'string' && !arg.startsWith('-') && fs.existsSync(arg)) {
        if (isModPackageFilePath(arg) && !pendingOpenModPaths.includes(arg)) {
          pendingOpenModPaths.push(arg);
        } else if (isScenePackFilePath(arg) && !pendingOpenScenePaths.includes(arg)) {
          pendingOpenScenePaths.push(arg);
        }
      }
    }
    if (pendingOpenModPaths.length > 0) {
      const queuedMods = pendingOpenModPaths.splice(0, 16);
      for (const mp of queuedMods) dispatchOpenModFile(mp);
    }
    if (pendingOpenScenePaths.length > 0) {
      const queuedScenes = pendingOpenScenePaths.splice(0, 8);
      for (const sp of queuedScenes) dispatchOpenSceneFile(sp);
    }
    if (pendingDeepLinks.length > 0) {
      const links = pendingDeepLinks.splice(0, 8);
      for (const link of links) dispatchDeepLinkUrl(link);
    }
    // Open bottom Windows Taskbar Widget only when explicitly enabled by user (Windows-only, defaults OFF)
    if (process.platform === 'win32' && settings.desktop.taskbarWidgetEnabled === true && !isQuitting) {
      toggleTaskbarWidgetWindow(true);
    }
    // Auto-start companion bridge services for enabled Mods (silently in background + toast status)
    if (!isQuitting) {
      void modBridgeSupervisor?.syncAll();
    }
  });

  // Unobtrusive silent background update check 8 seconds after cold startup
  if (
    settings.desktop.updater?.autoCheckOnStartup !== false &&
    process.env.MELOHARBOR_SKIP_AUTO_UPDATE_CHECK !== '1'
  ) {
    setTimeout(() => {
      if (!isQuitting) {
        void updaterCtrl?.checkForUpdates({ manual: false });
      }
    }, 8000);
  }
});
}

app.on('before-quit', (e) => {
  isQuitting = true;
  openFileBatchQueue.dispose();
  closeAllAuxiliaryWindows();
  if (sleepTimerHandle) {
    clearTimeout(sleepTimerHandle);
    sleepTimerHandle = null;
  }
  videoExportCtrl?.cancel();
  wallpaperCtrl?.dispose();
  hifiCtrl?.stop();
  modBridgeSupervisor?.stopAll(true);
  // Destroy Tray icon SYNCHRONOUSLY before any async teardown so ZERO ghost icons ever remain!
  nativeCtrl?.dispose();

  if (coreProc && !quitShutdownDone) {
    e.preventDefault();
    quitShutdownDone = true;
    const procToStop = coreProc;
    void Promise.race([
      callCore('shutdown').catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 1200)),
    ]).finally(() => {
      try {
        procToStop.kill();
      } catch {
        // ignore
      }
      coreProc = null;
      app.quit();
    });
  }
});

app.on('will-quit', () => {
  modBridgeSupervisor?.stopAll(true);
  nativeCtrl?.dispose();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !closeToTrayEnabled) {
    isQuitting = true;
    nativeCtrl?.dispose();
    app.quit();
  }
});
