// SPDX-License-Identifier: GPL-3.0-only

import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { MeloHarborBridge } from '@meloharbor/shared';

const eventListeners = new Map<string, Set<(payload: unknown) => void>>();

ipcRenderer.on('meloharbor:event', (_ev, msg: { channel?: string; payload?: unknown }) => {
  if (!msg?.channel) return;
  const set = eventListeners.get(msg.channel);
  if (!set) return;
  for (const fn of set) {
    try {
      fn(msg.payload);
    } catch {
      // isolate subscriber errors
    }
  }
});

const api: MeloHarborBridge = {
  platform: process.platform,
  arch: process.arch,
  getPathForDroppedFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
  libraryImportDroppedPaths: (paths) => ipcRenderer.invoke('library:importDroppedPaths', paths),
  setWindowButtonVisibility: (visible) => ipcRenderer.invoke('window:setButtonVisibility', visible),
  systemClearCache: () => ipcRenderer.invoke('system:clearCache'),
  systemBackupDatabase: () => ipcRenderer.invoke('system:backupDatabase'),
  systemLogoutAllAndClearCredentials: () => ipcRenderer.invoke('system:logoutAllAndClearCredentials'),
  systemSetLaunchAtLogin: (enabled) => ipcRenderer.invoke('system:setLaunchAtLogin', enabled),
  systemSetMacMenuBarLyricsMode: (mode) => ipcRenderer.invoke('system:setMacMenuBarLyricsMode', mode),
  updateMacMenuBarLyric: (payload) => ipcRenderer.send('native:updateMacMenuBarLyric', payload),
  pickExternalBinary: (tool) => ipcRenderer.invoke('dialog:pickExternalBinary', tool),
  getBootstrap: () => ipcRenderer.invoke('app:getBootstrap'),
  windowControl: (action) => ipcRenderer.invoke('window:control', action),
  getWindowState: () => ipcRenderer.invoke('window:getState'),
  toggleMiniCapsule: (open) => ipcRenderer.invoke('overlay:toggleMini', open),
  toggleTaskbarWidget: (open) => ipcRenderer.invoke('overlay:toggleTaskbarWidget', open),
  toggleDesktopLyrics: (open) => ipcRenderer.invoke('overlay:toggleLyrics', open),
  setDesktopLyricsLocked: (locked) => ipcRenderer.invoke('overlay:setLyricsLocked', locked),
  broadcastDesktopLyrics: (payload) => ipcRenderer.send('overlay:broadcastLyrics', payload),
  broadcastMiniCapsule: (payload) => ipcRenderer.send('overlay:broadcastMini', payload),
  broadcastTaskbarWidget: (payload) => ipcRenderer.send('overlay:broadcastTaskbar', payload),
  sendPlaybackCommandFromOverlay: (cmd, value) => ipcRenderer.send('overlay:command', cmd, value),
  updateSmtc: (payload) => ipcRenderer.send('native:updateSmtc', payload),
  getTelemetry: () => ipcRenderer.invoke('system:getTelemetry'),
  triggerMemoryTrim: () => ipcRenderer.invoke('system:trimMemory'),
  getLocalWeather: (customCity, forceRefresh, locationOverride) =>
    ipcRenderer.invoke('system:getLocalWeather', customCity, forceRefresh, locationOverride),
  searchWeatherLocations: (input) =>
    ipcRenderer.invoke('system:searchWeatherLocations', input),

  toLocalMediaUrl: (filePath) => ipcRenderer.invoke('media:toLocalUrl', filePath),
  pickFiles: (kind) => ipcRenderer.invoke('dialog:pickFiles', kind),
  saveDataUrlPng: (dataUrl, defaultName) => ipcRenderer.invoke('media:saveDataUrlPng', dataUrl, defaultName),
  copyDataUrlToClipboard: (dataUrl) => ipcRenderer.invoke('media:copyDataUrlClipboard', dataUrl),
  openExternalUrl: (url) => ipcRenderer.invoke('shell:openExternal', url),
  revealInFolder: (filePath) => ipcRenderer.invoke('shell:revealInFolder', filePath),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  getGpuAcceleration: () => ipcRenderer.invoke('system:gpuAcceleration:get'),
  setGpuAcceleration: (enabled) => ipcRenderer.invoke('system:gpuAcceleration:set', enabled),
  relaunchApp: () => ipcRenderer.invoke('system:relaunch'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  exportScenePack: (name, description) => ipcRenderer.invoke('scene:export', name, description),
  importScenePack: (filePath) => ipcRenderer.invoke('scene:import', filePath),

  libraryListTracks: (query) => ipcRenderer.invoke('library:listTracks', query),
  libraryImportPaths: (paths) => ipcRenderer.invoke('library:importPaths', paths),
  libraryDeleteTrack: (trackId) => ipcRenderer.invoke('library:deleteTrack', trackId),
  libraryDeleteTracks: (trackIds) => ipcRenderer.invoke('library:deleteTracks', trackIds),
  libraryListDeletedTracks: () => ipcRenderer.invoke('library:listDeletedTracks'),
  libraryRestoreTrack: (trackId) => ipcRenderer.invoke('library:restoreTrack', trackId),
  libraryPermanentlyDeleteTrack: (trackId) => ipcRenderer.invoke('library:permanentlyDeleteTrack', trackId),
  libraryToggleFavorite: (trackId, trackHint) => ipcRenderer.invoke('library:toggleFavorite', trackId, trackHint),
  libraryUpdateTrackMeta: (trackId, patch) => ipcRenderer.invoke('library:updateTrackMeta', trackId, patch),
  libraryEnsureTrackCover: (trackId) => ipcRenderer.invoke('library:ensureTrackCover', trackId),
  libraryRescanMissingCovers: () => ipcRenderer.invoke('library:rescanMissingCovers'),
  libraryRelocateMissing: (searchFolder) => ipcRenderer.invoke('library:relocateMissing', searchFolder),
  libraryAddWatchedFolder: (folder) => ipcRenderer.invoke('library:addWatchedFolder', folder),
  libraryRemoveWatchedFolder: (folder) => ipcRenderer.invoke('library:removeWatchedFolder', folder),
  libraryGetAcousticProfile: (trackId) => ipcRenderer.invoke('library:getAcousticProfile', trackId),
  libraryTriggerAnalysis: (trackIds) => ipcRenderer.invoke('library:triggerAnalysis', trackIds),
  libraryRecordPlayHistory: (trackId, sceneUsed, listenedMs) =>
    ipcRenderer.invoke('library:recordPlayHistory', trackId, sceneUsed, listenedMs),
  libraryGetListeningSummary: () => ipcRenderer.invoke('library:getListeningSummary'),
  libraryGetRecentTracks: (limit) => ipcRenderer.invoke('library:getRecentTracks', limit),

  playlistList: () => ipcRenderer.invoke('playlist:list'),
  playlistListDeleted: () => ipcRenderer.invoke('playlist:listDeleted'),
  playlistCreate: (name, coverOverride) => ipcRenderer.invoke('playlist:create', name, coverOverride),
  playlistRename: (playlistId, name) => ipcRenderer.invoke('playlist:rename', playlistId, name),
  playlistDelete: (playlistId) => ipcRenderer.invoke('playlist:delete', playlistId),
  playlistRestore: (playlistId) => ipcRenderer.invoke('playlist:restore', playlistId),
  playlistPermanentlyDelete: (playlistId) => ipcRenderer.invoke('playlist:permanentlyDelete', playlistId),
  playlistGetTracks: (playlistId) => ipcRenderer.invoke('playlist:getTracks', playlistId),
  playlistAddTracks: (playlistId, trackIds) => ipcRenderer.invoke('playlist:addTracks', playlistId, trackIds),
  playlistRemoveTrack: (playlistId, trackId) => ipcRenderer.invoke('playlist:removeTrack', playlistId, trackId),
  playlistReorderTracks: (playlistId, orderedTrackIds) =>
    ipcRenderer.invoke('playlist:reorderTracks', playlistId, orderedTrackIds),
  trashRestoreAll: () => ipcRenderer.invoke('trash:restoreAll'),
  trashEmpty: () => ipcRenderer.invoke('trash:empty'),

  queueGet: () => ipcRenderer.invoke('queue:get'),
  queueSetTracks: (trackIds, startTrackId, origin) =>
    ipcRenderer.invoke('queue:setTracks', trackIds, startTrackId, origin),
  queueEnqueue: (trackIds, mode, origin, aiProposalId) =>
    ipcRenderer.invoke('queue:enqueue', trackIds, mode, origin, aiProposalId),
  queueRemoveItem: (queueItemId) => ipcRenderer.invoke('queue:removeItem', queueItemId),
  queueReorder: (fromIndex, toIndex) => ipcRenderer.invoke('queue:reorder', fromIndex, toIndex),
  queueClear: () => ipcRenderer.invoke('queue:clear'),
  queueSetCurrent: (queueItemId) => ipcRenderer.invoke('queue:setCurrent', queueItemId),

  lyricsLoadForTrack: (trackId) => ipcRenderer.invoke('lyrics:loadForTrack', trackId),
  lyricsUpgradeVerbatim: (trackId) => ipcRenderer.invoke('lyrics:upgradeVerbatim', trackId),
  audioFetchForVocalAlign: (params) => ipcRenderer.invoke('audio:fetchForVocalAlign', params),
  lyricsSaveCalibratedCache: (trackId, payload) =>
    ipcRenderer.invoke('lyrics:saveCalibratedCache', trackId, payload),
  lyricsClearCalibratedCache: (trackId) => ipcRenderer.invoke('lyrics:clearCalibratedCache', trackId),
  lyricsAlignWithCtc: (params) => ipcRenderer.invoke('lyrics:alignWithCtc', params),
  trueSyncGetModelStatus: () => ipcRenderer.invoke('trueSync:getModelStatus'),
  trueSyncDownloadModel: () => ipcRenderer.invoke('trueSync:downloadModel'),
  trueSyncRemoveModel: () => ipcRenderer.invoke('trueSync:removeModel'),
  lyricsSearchOnlineAndSave: (trackId, query) => ipcRenderer.invoke('lyrics:searchOnlineAndSave', trackId, query),
  lyricsTranslateTrack: (trackId, options) => ipcRenderer.invoke('lyrics:translateTrack', trackId, options),
  lyricsGetTrackPrefs: (trackId) => ipcRenderer.invoke('lyrics:getTrackPrefs', trackId),
  lyricsSaveTrackPrefs: (trackId, patch) => ipcRenderer.invoke('lyrics:saveTrackPrefs', trackId, patch),

  themeGetForTrack: (trackId) => ipcRenderer.invoke('theme:getForTrack', trackId),
  themeGenerateForTrack: (trackId, options) =>
    ipcRenderer.invoke('theme:generateForTrack', trackId, options),

  wallpaperEngineScan: (customRoot) => ipcRenderer.invoke('wallpaperEngine:scan', customRoot),

  providerGetAccounts: () => ipcRenderer.invoke('provider:getAccounts'),
  providerOpenLogin: (provider) => ipcRenderer.invoke('provider:openLogin', provider),
  providerCheckSession: (provider) => ipcRenderer.invoke('provider:checkSession', provider),
  providerSyncPlaylists: (provider) => ipcRenderer.invoke('provider:syncPlaylists', provider),
  providerSearch: (query, providers) => ipcRenderer.invoke('provider:search', query, providers),
  providerResolveStream: (trackId, playbackEpoch, options) =>
    ipcRenderer.invoke('provider:resolveStream', trackId, playbackEpoch, options),
  providerFindPlayableAlternatives: (trackId) =>
    ipcRenderer.invoke('provider:findPlayableAlternatives', trackId),
  providerGetDailyRecommendations: (options) =>
    ipcRenderer.invoke('provider:getDailyRecommendations', options),
  providerLogout: (provider) => ipcRenderer.invoke('provider:logout', provider),

  aiSetApiKey: (apiKey) => ipcRenderer.invoke('ai:setApiKey', apiKey),
  aiClearApiKey: () => ipcRenderer.invoke('ai:clearApiKey'),
  aiUpdateConfig: (patch) => ipcRenderer.invoke('ai:updateConfig', patch),
  aiRequestProposal: (prompt, currentTrackId, queueEpoch) =>
    ipcRenderer.invoke('ai:requestProposal', prompt, currentTrackId, queueEpoch),
  aiApplyProposal: (proposalId, selectedTrackIds, expectedQueueEpoch) =>
    ipcRenderer.invoke('ai:applyProposal', proposalId, selectedTrackIds, expectedQueueEpoch),
  aiUndoProposal: (proposalId) => ipcRenderer.invoke('ai:undoProposal', proposalId),
  aiInvalidateProposals: (newQueueEpoch) => ipcRenderer.invoke('ai:invalidateProposals', newQueueEpoch),

  sleepTimerSet: (config) => ipcRenderer.invoke('sleepTimer:set', config),
  sleepTimerGet: () => ipcRenderer.invoke('sleepTimer:get'),

  // Sprint 2 (T2.1 / T2.3 / T2.4)
  analysisGetBeatGrid: (trackId) => ipcRenderer.invoke('analysis:getBeatGrid', trackId),
  analysisRequestTrack: (trackId, options) => ipcRenderer.invoke('analysis:requestTrack', trackId, options),
  analysisGetStatus: () => ipcRenderer.invoke('analysis:getStatus'),
  analysisSetFfmpegPath: (ffmpegPath) => ipcRenderer.invoke('analysis:setFfmpegPath', ffmpegPath),
  analysisVerifyOrInstallModel: (modelId, localModelPath) =>
    ipcRenderer.invoke('analysis:verifyOrInstallModel', modelId, localModelPath),
  analysisRemoveModel: (modelId) => ipcRenderer.invoke('analysis:removeModel', modelId),
  analysisRenderPitchShift: (trackId, semitones) =>
    ipcRenderer.invoke('analysis:renderPitchShift', trackId, semitones),

  hifiGetStatus: () => ipcRenderer.invoke('hifi:getStatus'),
  hifiProbeMpv: (customPath) => ipcRenderer.invoke('hifi:probeMpv', customPath),
  hifiLoadAndPlay: (trackId, startSec) => ipcRenderer.invoke('hifi:loadAndPlay', trackId, startSec),
  hifiCommand: (command, value) => ipcRenderer.invoke('hifi:command', command, value),

  // Sprint 3 (T3.1 / T3.2 / T3.3)
  wallpaperGetDisplays: () => ipcRenderer.invoke('wallpaper:getDisplays'),
  wallpaperGetStatus: () => ipcRenderer.invoke('wallpaper:getStatus'),
  wallpaperEnable: (options) => ipcRenderer.invoke('wallpaper:enable', options),
  wallpaperDisable: () => ipcRenderer.invoke('wallpaper:disable'),

  videoExportGetCapabilities: () => ipcRenderer.invoke('videoExport:getCapabilities'),
  videoExportStart: (request) => ipcRenderer.invoke('videoExport:start', request),
  videoExportCancel: (jobId) => ipcRenderer.invoke('videoExport:cancel', jobId),
  videoExportSaveFastMp4: (params) => ipcRenderer.invoke('videoExport:saveFastMp4', params),

  stageGatewayGetStatus: () => ipcRenderer.invoke('stageGateway:getStatus'),
  stageGatewayConfigure: (patch) => ipcRenderer.invoke('stageGateway:configure', patch),
  stageGatewayPublishState: (state) => ipcRenderer.send('stageGateway:publishState', state),
  stageGatewayRotateCode: () => ipcRenderer.invoke('stageGateway:rotateCode'),

  // Sprint 4 (v2.0.0)
  providerRunDiagnostics: () => ipcRenderer.invoke('provider:runDiagnostics'),
  providerGetCooldowns: () => ipcRenderer.invoke('provider:getCooldowns'),
  navidromeGetStatus: () => ipcRenderer.invoke('navidrome:getStatus'),
  navidromeConfigure: (config) => ipcRenderer.invoke('navidrome:configure', config),
  navidromeSync: () => ipcRenderer.invoke('navidrome:sync'),
  navidromeDisconnect: () => ipcRenderer.invoke('navidrome:disconnect'),
  audioTranscodeFallback: (trackId) => ipcRenderer.invoke('audio:transcodeFallback', trackId),

  notesList: (trackId) => ipcRenderer.invoke('notes:list', trackId),
  notesAdd: (params) => ipcRenderer.invoke('notes:add', params),
  notesUpdate: (noteId, patch) => ipcRenderer.invoke('notes:update', noteId, patch),
  notesDelete: (noteId) => ipcRenderer.invoke('notes:delete', noteId),
  notesExportMarkdown: (trackId) => ipcRenderer.invoke('notes:exportMarkdown', trackId),

  wrappedGetSummary: (period) => ipcRenderer.invoke('wrapped:getSummary', period),

  batchEnrichPreview: () => ipcRenderer.invoke('batchEnrich:preview'),
  batchEnrichStart: (options) => ipcRenderer.invoke('batchEnrich:start', options),
  batchEnrichCancel: () => ipcRenderer.invoke('batchEnrich:cancel'),

  syncGetStatus: () => ipcRenderer.invoke('sync:getStatus'),
  syncConfigure: (patch) => ipcRenderer.invoke('sync:configure', patch),
  syncRunNow: () => ipcRenderer.invoke('sync:runNow'),

  meloModList: () => ipcRenderer.invoke('melomod:list'),
  meloModInspect: (filePath) => ipcRenderer.invoke('melomod:inspect', filePath),
  meloModImport: (filePath, options) => ipcRenderer.invoke('melomod:import', filePath, options),
  meloModSetEnabled: (modId, enabled) => ipcRenderer.invoke('melomod:setEnabled', modId, enabled),
  meloModSetNativeApproval: (modId, approved) =>
    ipcRenderer.invoke('melomod:setNativeApproval', modId, approved),
  meloModRemove: (modId) => ipcRenderer.invoke('melomod:remove', modId),
  meloModSetSafeMode: (safeMode) => ipcRenderer.invoke('melomod:setSafeMode', safeMode),
  meloModGetBundle: (modId) => ipcRenderer.invoke('melomod:getBundle', modId),
  meloModUpdateConfig: (modId, patch) => ipcRenderer.invoke('melomod:updateConfig', modId, patch),
  meloModNetFetch: (modId, req) => ipcRenderer.invoke('melomod:netFetch', modId, req),
  meloModStorageGet: (modId, key) => ipcRenderer.invoke('melomod:storageGet', modId, key),
  meloModStorageSet: (modId, key, value) => ipcRenderer.invoke('melomod:storageSet', modId, key, value),
  meloModStorageRemove: (modId, key) => ipcRenderer.invoke('melomod:storageRemove', modId, key),
  meloModStorageKeys: (modId) => ipcRenderer.invoke('melomod:storageKeys', modId),
  meloModGetBridgeStatuses: () => ipcRenderer.invoke('melomod:getBridgeStatuses'),
  meloModRestartBridge: (modId) => ipcRenderer.invoke('melomod:restartBridge', modId),
  meloModGetBridgeLogs: (modId) => ipcRenderer.invoke('melomod:getBridgeLogs', modId),
  onMeloModBridgeStatus: (listener) => {
    let set = eventListeners.get('melomod:bridgeStatus');
    if (!set) {
      set = new Set();
      eventListeners.set('melomod:bridgeStatus', set);
    }
    const wrapped = (payload: unknown) => {
      if (payload && typeof payload === 'object') {
        listener(payload as Parameters<typeof listener>[0]);
      }
    };
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  },
  meloModGetManagedRuntimes: () => ipcRenderer.invoke('melomod:getManagedRuntimes'),
  meloModInstallRuntime: (req) => ipcRenderer.invoke('melomod:installRuntime', req),
  meloModCancelRuntimeInstall: (runtime) => ipcRenderer.invoke('melomod:cancelRuntimeInstall', runtime),
  meloModSelectCustomRuntimePath: (req) => ipcRenderer.invoke('melomod:selectCustomRuntimePath', req),
  meloModRemoveManagedRuntime: (req) => ipcRenderer.invoke('melomod:removeManagedRuntime', req),
  onMeloModRuntimeInstallProgress: (listener) => {
    let set = eventListeners.get('melomod:runtimeInstallProgress');
    if (!set) {
      set = new Set();
      eventListeners.set('melomod:runtimeInstallProgress', set);
    }
    const wrapped = (payload: unknown) => {
      if (payload && typeof payload === 'object') {
        listener(payload as Parameters<typeof listener>[0]);
      }
    };
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  },
  onMeloModOpenFile: (listener) => {
    let set = eventListeners.get('melomod:openFile');
    if (!set) {
      set = new Set();
      eventListeners.set('melomod:openFile', set);
    }
    const wrapped = (payload: unknown) => {
      if (typeof payload === 'string' && payload.trim()) {
        listener(payload);
      }
    };
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  },

  // MeloUpdater (v2.2.0)
  updaterGetState: () => ipcRenderer.invoke('updater:getState'),
  updaterCheck: (options) => ipcRenderer.invoke('updater:check', options),
  updaterDownload: () => ipcRenderer.invoke('updater:download'),
  updaterCancelDownload: () => ipcRenderer.invoke('updater:cancelDownload'),
  updaterInstallAndRestart: () => ipcRenderer.invoke('updater:installAndRestart'),
  updaterSkipVersion: (version) => ipcRenderer.invoke('updater:skipVersion', version),
  updaterUpdateSettings: (patch) => ipcRenderer.invoke('updater:updateSettings', patch),
  updaterRecoverPending: (txId) => ipcRenderer.invoke('updater:recoverPending', txId),
  updaterDismissPendingRecovery: (txId) => ipcRenderer.invoke('updater:dismissPendingRecovery', txId),
  appConfirmInteractiveReady: (proof) => ipcRenderer.invoke('app:confirmInteractiveReady', proof),

  // User Profile (v2.2.0)
  profileUpdate: (patch) => ipcRenderer.invoke('profile:update', patch),
  profileSaveAvatarDataUrl: (dataUrl) => ipcRenderer.invoke('profile:saveAvatarDataUrl', dataUrl),
  profileClearAvatar: () => ipcRenderer.invoke('profile:clearAvatar'),
  profileImportFromProvider: (provider) => ipcRenderer.invoke('profile:importFromProvider', provider),

  diagnosticsReportRendererError: (payload) => {
    ipcRenderer.send('diagnostics:reportRendererError', payload);
  },

  onEvent: (channel, listener) => {
    let set = eventListeners.get(channel);
    if (!set) {
      set = new Set();
      eventListeners.set(channel, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  },
};

contextBridge.exposeInMainWorld('meloharbor', api);
