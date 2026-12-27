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
import { ModRuntimeManager } from './mod-runtime-manager.js';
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
import { registerModularDesktopIpcHandlers } from './ipc/index.js';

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
let modRuntimeMgr: ModRuntimeManager;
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

  const proxy = (
    ipcName: string,
    coreMethod: string,
    mapArgs?: (...args: unknown[]) => Record<string, unknown>
  ) => {
    ipcMain.handle(ipcName, (_ev, ...args) =>
      callCore(coreMethod, mapArgs ? mapArgs(...args) : (args[0] as Record<string, unknown>))
    );
  };

  registerModularDesktopIpcHandlers({
    getMainWindow: () => mainWindow,
    getCoreProc: () => coreProc,
    callCore,
    proxy,
    broadcastToMain,
    protocolPolicy,
    getVault: () => vault,
    getNativeCtrl: () => nativeCtrl,
    getMacNativeCtrl: () => macNativeCtrl,
    getHifiCtrl: () => hifiCtrl,
    getWallpaperCtrl: () => wallpaperCtrl,
    getVideoExportCtrl: () => videoExportCtrl,
    getTranscodeCache: () => transcodeCache,
    getMeloModMgr: () => meloModMgr,
    getModBridgeSupervisor: () => modBridgeSupervisor,
    getModRuntimeMgr: () => modRuntimeMgr,
    getUpdaterCtrl: () => updaterCtrl,
    getApprovedExternalFfmpegPath: () => approvedExternalFfmpegPath,
    setApprovedExternalFfmpegPath: (binPath) => {
      approvedExternalFfmpegPath = binPath;
    },
    getApprovedExternalMpvPath: () => approvedExternalMpvPath,
    setApprovedExternalMpvPath: (binPath) => {
      approvedExternalMpvPath = binPath;
    },
    getLastGpuInfo: () => lastGpuInfo,
    getWindowMinimized: () => windowMinimized,
    getCrashRecoveryCount: () => crashRecoveryCount,
    getIsQuitting: () => isQuitting,
    setIsQuitting: (quitting) => {
      isQuitting = quitting;
    },
    setQuitShutdownDone: (done) => {
      quitShutdownDone = done;
    },
    setCloseToTrayEnabled: (enabled) => {
      closeToTrayEnabled = enabled;
    },
    getPendingSwapReadyMarkerPath: () => pendingSwapReadyMarkerPath,
    clearPendingSwapReadyMarkerPath: () => {
      pendingSwapReadyMarkerPath = null;
    },
    consumePendingPostUpdateCleanup: () => {
      const fn = pendingPostUpdateCleanup;
      pendingPostUpdateCleanup = null;
      return fn;
    },
    getSleepTimerState: () => sleepTimerState,
    configureSleepTimer,
    readGpuAccelerationPref,
    writeGpuAccelerationPref,
    readBoundedUtf8File,
    getHardenedWebPreferences,
    getOverlayUrl,
    closeAllAuxiliaryWindows,
    sanitizeSingleLineToken,
    appendRendererDiagnosticLog,
    importScenePackFromLocalPath,
  });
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
  modRuntimeMgr = new ModRuntimeManager(userDataDir, {
    // Plain HTTP is only for automated tests, which run the unpackaged app.
    allowLoopbackHttp: !app.isPackaged,
    fetchImpl: (input, init) => net.fetch(input, init),
    directFetchImpl: (input, init) => globalThis.fetch(input, init),
    onProgress: (progress) => {
      broadcastToMain('melomod:runtimeInstallProgress', progress);
      modBridgeSupervisor?.applyRuntimeInstallProgress(progress);
    },
    onInstalled: (_runtime, modId) => {
      void modBridgeSupervisor?.restartBridgesAwaitingRuntime(modId);
    },
  });
  modBridgeSupervisor = new ModCompanionBridgeSupervisor(
    meloModMgr,
    (status) => {
      broadcastToMain('melomod:bridgeStatus', status);
    },
    {},
    modRuntimeMgr
  );
  process.on('exit', () => {
    try {
      modRuntimeMgr?.cancelAll();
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
    // Plain HTTP is only for automated tests, which run the unpackaged app.
    allowLoopbackHttp: !app.isPackaged,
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
      modRuntimeMgr?.cancelAll();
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
  modRuntimeMgr?.cancelAll();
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
  modRuntimeMgr?.cancelAll();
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
