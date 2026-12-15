// SPDX-License-Identifier: GPL-3.0-only

import type { ProviderId } from '@meloharbor/shared';

export interface CapacitorPluginListenerHandle {
  remove: () => Promise<void> | void;
}

export interface AuruneMediaPlugin {
  startForegroundPlayback(options: {
    title: string;
    artist: string;
    album?: string;
    coverUrl?: string | null;
    durationMs?: number;
    positionMs?: number;
    playing: boolean;
  }): Promise<{ active: boolean }>;
  updateMetadata(options: {
    title: string;
    artist: string;
    album?: string;
    coverUrl?: string | null;
    durationMs?: number;
    positionMs?: number;
    playing: boolean;
  }): Promise<void>;
  stopForegroundPlayback(): Promise<void>;
  addListener?(
    eventName: 'mediaCommand' | 'visibilityChanged' | 'audioNoisy',
    listener: (data: Record<string, unknown>) => void
  ): Promise<CapacitorPluginListenerHandle> | CapacitorPluginListenerHandle;
}

export interface NativeMediaStoreTrack {
  mediaStoreId: string;
  contentUri: string;
  streamUrl: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  sizeBytes: number;
  mimeType: string;
  relativePath: string;
  coverUrl?: string | null;
  lyricContent?: string | null;
  lyricFormat?: string | null;
}

export interface AuruneLibraryPlugin {
  requestAudioPermission(): Promise<{ granted: boolean; fallbackSaf?: boolean }>;
  scanMediaStore(): Promise<{
    tracks: NativeMediaStoreTrack[];
    streamBaseUrl: string;
    capabilityToken: string;
  }>;
  pickSafAudioFiles(): Promise<{ tracks: NativeMediaStoreTrack[] }>;
  readSiblingLyric(options: { contentUri: string }): Promise<{ found: boolean; text?: string }>;
  resolveContentUriStream?(options: {
    contentUri?: string;
    mediaStoreId?: string;
  }): Promise<{ ok: boolean; streamUrl?: string; mediaStoreId?: string; mimeType?: string }>;
}

export interface NativeFetchRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  followRedirects?: boolean;
  maxBodyBytes?: number;
}

export interface NativeFetchResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  setCookies?: string[];
  bodyText: string;
}

export interface AuruneNetVaultPlugin {
  nativeFetch(req: NativeFetchRequest): Promise<NativeFetchResponse>;
  getAudioProxyConfig?(): Promise<{ baseUrl: string; token: string }>;
  fetchImageBase64?(options: {
    url: string;
  }): Promise<{ ok: boolean; base64?: string; mimeType?: string; status?: number; error?: string }>;
  openIsolatedLogin(options: {
    provider: ProviderId;
    loginUrl: string;
    fallbackUrl?: string;
    cookieDomain: string;
    cookieDomains?: string[];
  }): Promise<{ loggedIn: boolean; cancelled?: boolean; cookieHeader?: string; userId?: string; nickname?: string }>;
  saveCredential(options: { provider: ProviderId; cookieHeader: string; metaJson?: string }): Promise<{ ok?: boolean; saved?: boolean }>;
  getCredential(options: { provider: ProviderId }): Promise<{ exists: boolean; cookieHeader?: string; metaJson?: string }>;
  clearCredential(options: { provider: ProviderId }): Promise<{ cleared: boolean }>;
}

export interface AuruneOverlayPlugin {
  getSafeAreaInsets(): Promise<{
    top: number;
    bottom: number;
    left: number;
    right: number;
    stableTop?: number;
    stableBottom?: number;
    cutoutTop?: number;
    cutoutLeft?: number;
    cutoutRight?: number;
  }>;
  checkOverlayPermission(): Promise<{ granted: boolean }>;
  requestOverlayPermission(): Promise<{ granted: boolean }>;
  toggleFloatingLyrics(options: { open?: boolean; locked?: boolean; fontSize?: number }): Promise<{ open: boolean; locked: boolean }>;
  setFloatingLyricsLocked(options: { locked: boolean }): Promise<{ locked: boolean }>;
  updateFloatingLyrics(options: {
    currentLine: string;
    translation?: string;
    nextLine?: string;
    trackTitle?: string;
    trackArtist?: string;
    playing?: boolean;
  }): Promise<void>;
  updateAppWidget(options: {
    title: string;
    artist: string;
    lyric: string;
    playing: boolean;
  }): Promise<void>;
  setLightStatusBars?(options: { light: boolean }): Promise<{ ok: boolean; light?: boolean }>;
}

export interface AuruneUpdaterPlugin {
  getFlavorInfo(): Promise<{
    flavor: 'direct' | 'store';
    versionName: string;
    versionCode: number;
    nativeVersionName?: string;
    nativeVersionCode?: number;
    activeWebPatchDisplayVersion?: string;
    abi: string;
  }>;
  confirmWebPatchHealthy?(): Promise<{ ok: boolean }>;
  cancelDownload?(): Promise<{ ok: boolean }>;
  checkUpdate(options?: { manifestUrl?: string; manifestUrls?: string[] }): Promise<{
    status: 'up_to_date' | 'available' | 'error';
    flavor: 'direct' | 'store';
    currentVersion: string;
    currentVersionCode?: number;
    availableVersion?: string;
    availableVersionCode?: number;
    displayVersion?: string;
    highlights?: string[];
    forceUpdate?: boolean;
    updateMode?: 'delta_patch' | 'full';
    apkFileName?: string;
    apkUrl?: string;
    apkUrls?: string[];
    apkSha256?: string;
    apkSize?: number;
    patchFileName?: string;
    patchSize?: number;
    patchSha256?: string;
    patchUrls?: string[];
    patchFileCount?: number;
    nativeMinVersionCode?: number;
    releaseNotesUrl?: string;
    storeUrl?: string;
    error?: string;
  }>;
  downloadAndStageWebPatch?(options: {
    url?: string;
    urls?: string[];
    sha256: string;
    fileName: string;
    versionCode: number;
  }): Promise<{
    ok: boolean;
    stagedPath?: string;
    changedFiles?: number;
    unchangedFiles?: number;
    removedFiles?: number;
    error?: string;
  }>;
  applyStagedWebPatch?(options: {
    stagedPath: string;
    version: string;
    versionCode: number;
    displayVersion: string;
  }): Promise<{ ok: boolean; appliedPath?: string; version?: string; versionCode?: number; error?: string }>;
  downloadAndVerifyApk(options: {
    url?: string;
    urls?: string[];
    sha256: string;
    fileName: string;
  }): Promise<{ ok: boolean; filePath?: string; error?: string }>;
  installVerifiedApk(options: { filePath: string }): Promise<{ ok: boolean; needsPermission?: boolean; error?: string }>;
  openStorePage(options: { url: string }): Promise<{ ok: boolean }>;
  addListener?(
    eventName: 'downloadProgress',
    cb: (data: {
      phase?: 'connecting' | 'downloading' | 'verifying';
      receivedBytes?: number;
      totalBytes?: number;
      percent?: number;
      bytesPerSec?: number;
      etaSeconds?: number;
      activeMirrorHost?: string;
    }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export interface AuruneSystemPlugin {
  hapticFeedback(options: { style: 'light' | 'medium' | 'heavy' | 'tick' }): Promise<void>;
  setKeepScreenOn(options: { enabled: boolean }): Promise<void>;
  setImmersiveMode?(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  getDeviceHealth(): Promise<{
    batteryPercent: number;
    isCharging?: boolean;
    lowPowerMode: boolean;
    thermalStatus: number; // 0=NONE, 1=LIGHT, 2=MODERATE, 3=SEVERE, 4=CRITICAL
  }>;
  saveToGallery(options: {
    base64Data: string;
    mimeType: string;
    fileName: string;
  }): Promise<{ saved: boolean; uri?: string; error?: string }>;
  shareMedia(options: {
    title: string;
    text?: string;
    uri?: string;
    mimeType?: string;
  }): Promise<{ shared: boolean }>;
  shareContent?(options: {
    title: string;
    text?: string;
  }): Promise<{ shared: boolean }>;
  openExternalUrl?(options: { url: string }): Promise<{ ok: boolean }>;
  openExternalApp?(options: {
    packageNames: string[];
    deepLinkUrl?: string;
  }): Promise<{ opened: boolean; packageName?: string; via?: string }>;
  addListener?(
    eventName: 'thermalChanged' | 'batteryChanged',
    listener: (data: Record<string, unknown>) => void
  ): Promise<CapacitorPluginListenerHandle> | CapacitorPluginListenerHandle;
}

export interface AuruneNativePluginsBundle {
  AuruneMedia?: AuruneMediaPlugin;
  AuruneLibrary?: AuruneLibraryPlugin;
  AuruneNetVault?: AuruneNetVaultPlugin;
  AuruneOverlay?: AuruneOverlayPlugin;
  AuruneUpdater?: AuruneUpdaterPlugin;
  AuruneSystem?: AuruneSystemPlugin;
}

interface CapacitorWindowLike {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: Record<string, unknown>;
  };
}

export function isCapacitorAndroidRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as CapacitorWindowLike).Capacitor;
  if (!cap) return false;
  const isNative = typeof cap.isNativePlatform === 'function' ? cap.isNativePlatform() : false;
  const platform = typeof cap.getPlatform === 'function' ? cap.getPlatform() : '';
  return isNative && platform.toLowerCase() === 'android';
}

export function resolveNativePlugins(injected?: AuruneNativePluginsBundle): AuruneNativePluginsBundle {
  if (injected) return injected;
  if (typeof window === 'undefined') return {};
  const plugins = (window as unknown as CapacitorWindowLike).Capacitor?.Plugins ?? {};
  return {
    AuruneMedia: plugins.AuruneMedia as AuruneMediaPlugin | undefined,
    AuruneLibrary: plugins.AuruneLibrary as AuruneLibraryPlugin | undefined,
    AuruneNetVault: plugins.AuruneNetVault as AuruneNetVaultPlugin | undefined,
    AuruneOverlay: plugins.AuruneOverlay as AuruneOverlayPlugin | undefined,
    AuruneUpdater: plugins.AuruneUpdater as AuruneUpdaterPlugin | undefined,
    AuruneSystem: plugins.AuruneSystem as AuruneSystemPlugin | undefined,
  };
}
