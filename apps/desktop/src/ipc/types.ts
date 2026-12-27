// SPDX-License-Identifier: GPL-3.0-only

import type { BrowserWindow, UtilityProcess } from 'electron';
import type {
  AppSettings,
  GpuInfo,
  MeloScenePack,
  SleepTimerState,
} from '@meloharbor/shared';
import type { LocalProtocolPolicy } from '../protocol-core.js';
import type { DpapiCredentialVault } from '../vault.js';
import type { WindowsNativeController } from '../windows-native.js';
import type { MacNativeController } from '../macos-native.js';
import type { HiFiMpvController } from '../hifi-engine.js';
import type { WallpaperModeController } from '../wallpaper-mode.js';
import type { VideoExportController } from '../video-export.js';
import type { AudioTranscodeCache } from '../transcode.js';
import type { MeloModManager } from '../melomod-loader.js';
import type { ModCompanionBridgeSupervisor } from '../mod-bridge-supervisor.js';
import type { ModRuntimeManager } from '../mod-runtime-manager.js';
import type { MeloUpdaterController } from '../updater.js';

export type CoreCallFn = <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;

export type ProxyRegisterFn = (
  ipcName: string,
  coreMethod: string,
  mapArgs?: (...args: unknown[]) => Record<string, unknown>
) => void;

/**
 * Strongly-typed dependency contract shared between `apps/desktop/src/main.ts`
 * and modular IPC domain registrars under `apps/desktop/src/ipc/`.
 */
export interface DesktopIpcContext {
  getMainWindow: () => BrowserWindow | null;
  getCoreProc: () => UtilityProcess | null;
  callCore: CoreCallFn;
  proxy: ProxyRegisterFn;
  broadcastToMain: (channel: string, payload: unknown) => void;
  protocolPolicy: LocalProtocolPolicy;
  getVault: () => DpapiCredentialVault;
  getNativeCtrl: () => WindowsNativeController | MacNativeController | undefined;
  getMacNativeCtrl: () => MacNativeController | null;
  getHifiCtrl: () => HiFiMpvController;
  getWallpaperCtrl: () => WallpaperModeController;
  getVideoExportCtrl: () => VideoExportController;
  getTranscodeCache: () => AudioTranscodeCache;
  getMeloModMgr: () => MeloModManager;
  getModBridgeSupervisor: () => ModCompanionBridgeSupervisor | undefined;
  getModRuntimeMgr: () => ModRuntimeManager | undefined;
  getUpdaterCtrl: () => MeloUpdaterController;
  getApprovedExternalFfmpegPath: () => string | null;
  setApprovedExternalFfmpegPath: (binPath: string | null) => void;
  getApprovedExternalMpvPath: () => string | null;
  setApprovedExternalMpvPath: (binPath: string | null) => void;
  getLastGpuInfo: () => GpuInfo;
  getWindowMinimized: () => boolean;
  getCrashRecoveryCount: () => number;
  getIsQuitting: () => boolean;
  setIsQuitting: (quitting: boolean) => void;
  setQuitShutdownDone: (done: boolean) => void;
  setCloseToTrayEnabled: (enabled: boolean) => void;
  getPendingSwapReadyMarkerPath: () => string | null;
  clearPendingSwapReadyMarkerPath: () => void;
  consumePendingPostUpdateCleanup: () => (() => void) | null;
  getSleepTimerState: () => SleepTimerState;
  configureSleepTimer: (config: {
    mode: SleepTimerState['mode'];
    minutes?: number;
    fadeOutSec?: number;
  }) => SleepTimerState;
  readGpuAccelerationPref: () => boolean;
  writeGpuAccelerationPref: (enabled: boolean) => void;
  readBoundedUtf8File: (filePath: string, maxBytes: number) => Promise<string>;
  getHardenedWebPreferences: (extra?: Electron.WebPreferences) => Electron.WebPreferences;
  getOverlayUrl: (hash: string) => string;
  closeAllAuxiliaryWindows: () => void;
  sanitizeSingleLineToken: (raw: string, maxLen: number) => string;
  appendRendererDiagnosticLog: (category: string, detail: string) => void;
  importScenePackFromLocalPath?: (
    targetPath: string
  ) => Promise<{ imported: boolean; settings?: AppSettings; pack?: MeloScenePack; error?: string }>;
}
