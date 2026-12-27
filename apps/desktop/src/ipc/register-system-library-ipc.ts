// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, ipcMain, net, session, shell } from 'electron';
import {
  isValidSavedWeatherLocation,
  type AppSettings,
  type MacMenuBarLyricsMode,
  type MasterFxPresetId,
  type PerformanceTelemetry,
  type ProviderAccountStatus,
  type ProviderId,
  type SavedWeatherLocation,
  type SmtcTrackPayload,
  type WeatherLocationSearchInput,
} from '@meloharbor/shared';
import {
  authorizeDroppedOrOpenedPaths,
  resolveAuthorizedLocalMediaUrl,
  validateRequestedPath,
} from '../protocol-core.js';
import { clearProviderSessionPartition, openIsolatedProviderLogin } from '../provider-login.js';
import { fetchLocalWeather, searchLocalWeatherLocations } from '../weather.js';
import { isAllowedExternalUrl, resolveRebuildableCacheRoot } from '../macos-security.js';
import type { DesktopIpcContext } from './types.js';

/**
 * Registers System, Weather, Settings, Shell, Library, Playlist, Queue, Lyrics, Providers, AI DJ & Sync IPCs.
 */
export function registerSystemLibraryIpcHandlers(ctx: DesktopIpcContext): void {
  const { callCore, proxy, protocolPolicy } = ctx;

  ipcMain.on('native:updateSmtc', (_ev, payload: SmtcTrackPayload) => {
    ctx.getNativeCtrl()?.updateTaskbarThumbar(ctx.getMainWindow(), payload.playing);
    ctx.getMacNativeCtrl()?.updatePlaybackMeta({
      title: payload.title,
      artist: payload.artist,
      playing: payload.playing,
    });
  });

  ipcMain.on(
    'native:updateMacMenuBarLyric',
    (_ev, payload: { text: string; title?: string; artist?: string; playing?: boolean; preset?: MasterFxPresetId }) => {
      ctx.getMacNativeCtrl()?.updatePlaybackMeta(payload);
    }
  );

  ipcMain.handle('system:setMacMenuBarLyricsMode', async (_ev, mode: MacMenuBarLyricsMode) => {
    const safeMode: MacMenuBarLyricsMode =
      mode === 'compact' || mode === 'standard' || mode === 'wide' ? mode : 'off';
    ctx.getMacNativeCtrl()?.setMenuBarLyricsMode(safeMode, false);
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
    const macNativeCtrl = ctx.getMacNativeCtrl();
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
    const updaterStatus = ctx.getUpdaterCtrl()?.getState()?.status;
    const updateInUse = ['downloading', 'verifying', 'ready_to_install', 'installing'];
    if (!updaterStatus || !updateInUse.includes(updaterStatus)) {
      removeDirContents(path.join(userDataDir, 'updates'));
    }
    const mb = (freedBytes / (1024 * 1024)).toFixed(1);
    return { ok: true, freedBytes, message: `已清理缓存（释放 ${mb} MB 可重建文件，曲库与歌单完好无损）` };
  });

  ipcMain.handle('system:backupDatabase', async () => {
    const mainWindow = ctx.getMainWindow();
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
    ctx.getVault().clearAllCredentials();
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

  ipcMain.handle('system:getTelemetry', async (): Promise<PerformanceTelemetry> => {
    const metrics = app.getAppMetrics();
    const totalKb = metrics.reduce((sum, m) => sum + (m.memory?.workingSetSize ?? 0), 0);
    const settings = await callCore<AppSettings>('settings:get');
    const windowMinimized = ctx.getWindowMinimized();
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
      crashRecoveryCount: ctx.getCrashRecoveryCount(),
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
    const resolved = resolveAuthorizedLocalMediaUrl(protocolPolicy, filePath);
    if (!resolved.ok) {
      return '';
    }
    return resolved.url;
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

  // Settings & GPU Acceleration
  ipcMain.handle('settings:get', () => callCore('settings:get'));
  ipcMain.handle('settings:update', async (_ev, patch: Partial<AppSettings>) => {
    const safePatch: Partial<AppSettings> = { ...(patch ?? {}) };
    if (safePatch.visual && typeof safePatch.visual.backdropPath === 'string' && safePatch.visual.backdropPath.trim()) {
      const bp = safePatch.visual.backdropPath.trim();
      if (!bp.startsWith('https://') && !bp.startsWith('meloharbor-local://')) {
        const check = validateRequestedPath(protocolPolicy, bp);
        if (!check.ok) {
          safePatch.visual = { ...safePatch.visual, backdropPath: '' };
        }
      }
    }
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
      ctx.getNativeCtrl()?.registerGlobalHotkeys(updated.desktop.globalHotkeysEnabled);
    }
    if (patch.desktop?.closeBehavior !== undefined || patch.desktop?.closeToTray !== undefined) {
      ctx.setCloseToTrayEnabled(
        updated.desktop.closeBehavior !== undefined
          ? updated.desktop.closeBehavior === 'tray'
          : Boolean(updated.desktop.closeToTray)
      );
    }
    return updated;
  });

  ipcMain.handle('system:gpuAcceleration:get', () => ({
    hardwareAcceleration: ctx.readGpuAccelerationPref(),
    adapter: ctx.getLastGpuInfo().adapter,
    isDiscrete: ctx.getLastGpuInfo().isDiscrete,
  }));

  ipcMain.handle('system:gpuAcceleration:set', (_ev, enabled: boolean) => {
    ctx.writeGpuAccelerationPref(Boolean(enabled));
    return { hardwareAcceleration: Boolean(enabled) };
  });

  ipcMain.handle('system:relaunch', () => {
    ctx.setIsQuitting(true);
    // The portable launcher deletes its unpacked folder as soon as this process ends: start the launcher again
    const portable = process.env.PORTABLE_EXECUTABLE_FILE;
    app.relaunch(portable ? { execPath: portable, args: process.argv.slice(1) } : undefined);
    app.quit();
  });

  // Library, Playlists, Trash, Queue, Lyrics, Theme & Wallpaper Engine Pass-through RPCs
  proxy('library:listTracks', 'library:listTracks', (query) => ({ query }));
  const importAuthorizedPaths = async (_ev: unknown, rawPaths: string[]) => {
    if (!Array.isArray(rawPaths) || rawPaths.length === 0) {
      return { added: 0, updated: 0, tracks: [], rejected: 0 };
    }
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
  };
  ipcMain.handle('library:importPaths', importAuthorizedPaths);
  ipcMain.handle('library:importDroppedPaths', importAuthorizedPaths);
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

  // Providers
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
      const hasVipMod = Boolean(ctx.getMeloModMgr()?.hasActiveCapability('vip_cross_source_fallback'));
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
    if (!ctx.getMeloModMgr()?.hasActiveCapability('vip_cross_source_fallback')) {
      return { sourceProviderName: '', searchedSources: [], candidates: [] };
    }
    return callCore('provider:findPlayableAlternatives', { trackId });
  });
  proxy('provider:getDailyRecommendations', 'provider:getDailyRecommendations', (options) => ({ options }));
  proxy('provider:logout', 'provider:logout', (provider) => ({ provider }));

  ipcMain.handle('provider:openLogin', async (_ev, provider: ProviderId) => {
    await openIsolatedProviderLogin(provider, ctx.getMainWindow(), ctx.getVault());
    return callCore<ProviderAccountStatus>('provider:checkSession', { provider });
  });

  // AI DJ
  ipcMain.handle('ai:setApiKey', async (_ev, apiKey: string) => {
    const vault = ctx.getVault();
    vault.setAiApiKey(apiKey);
    const hasApiKey = vault.hasAiApiKey();
    const cur = await callCore<AppSettings>('settings:get');
    await callCore('settings:update', { patch: { ai: { ...cur.ai, hasApiKey } } });
    return { saved: true, hasApiKey };
  });

  ipcMain.handle('ai:clearApiKey', async () => {
    ctx.getVault().setAiApiKey('');
    const cur = await callCore<AppSettings>('settings:get');
    await callCore('settings:update', { patch: { ai: { ...cur.ai, hasApiKey: false } } });
  });

  ipcMain.handle('ai:updateConfig', async (_ev, patch: Partial<AppSettings['ai']>) => {
    const cur = await callCore<AppSettings>('settings:get');
    const updated = await callCore<AppSettings>('settings:update', {
      patch: { ai: { ...cur.ai, ...patch, hasApiKey: ctx.getVault().hasAiApiKey() } },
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
  ipcMain.handle('sleepTimer:set', (_ev, config) => ctx.configureSleepTimer(config));
  ipcMain.handle('sleepTimer:get', () => ctx.getSleepTimerState());

  // Diagnostics, Navidrome, Notes, Wrapped, Batch Enrich & Sync
  proxy('provider:runDiagnostics', 'provider:runDiagnostics');
  proxy('provider:getCooldowns', 'provider:getCooldowns');
  proxy('navidrome:getStatus', 'navidrome:getStatus');
  proxy('navidrome:configure', 'navidrome:configure', (config) => ({ config }));
  proxy('navidrome:sync', 'navidrome:sync');
  proxy('navidrome:disconnect', 'navidrome:disconnect');

  proxy('notes:list', 'notes:list', (trackId) => ({ trackId }));
  proxy('notes:add', 'notes:add', (params) => (params as Record<string, unknown>) ?? {});
  proxy('notes:update', 'notes:update', (noteId, patch) => ({
    noteId,
    ...((patch as Record<string, unknown>) ?? {}),
  }));
  proxy('notes:delete', 'notes:delete', (noteId) => ({ noteId }));

  proxy('wrapped:getSummary', 'wrapped:getSummary', (period) => ({ period }));
  proxy('batchEnrich:preview', 'batchEnrich:preview');
  proxy('batchEnrich:start', 'batchEnrich:start', (options) => ({ options }));
  proxy('batchEnrich:cancel', 'batchEnrich:cancel');
  proxy('sync:getStatus', 'sync:getStatus');
  proxy('sync:configure', 'sync:configure', (patch) => ({ patch }));
  proxy('sync:runNow', 'sync:runNow');
}
