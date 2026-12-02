"use strict";

// src/preload.ts
var import_electron = require("electron");
var eventListeners = /* @__PURE__ */ new Map();
import_electron.ipcRenderer.on("meloharbor:event", (_ev, msg) => {
  if (!msg?.channel) return;
  const set = eventListeners.get(msg.channel);
  if (!set) return;
  for (const fn of set) {
    try {
      fn(msg.payload);
    } catch {
    }
  }
});
var api = {
  getBootstrap: () => import_electron.ipcRenderer.invoke("app:getBootstrap"),
  windowControl: (action) => import_electron.ipcRenderer.invoke("window:control", action),
  getWindowState: () => import_electron.ipcRenderer.invoke("window:getState"),
  toggleMiniCapsule: (open) => import_electron.ipcRenderer.invoke("overlay:toggleMini", open),
  toggleDesktopLyrics: (open) => import_electron.ipcRenderer.invoke("overlay:toggleLyrics", open),
  setDesktopLyricsLocked: (locked) => import_electron.ipcRenderer.invoke("overlay:setLyricsLocked", locked),
  broadcastDesktopLyrics: (payload) => import_electron.ipcRenderer.send("overlay:broadcastLyrics", payload),
  broadcastMiniCapsule: (payload) => import_electron.ipcRenderer.send("overlay:broadcastMini", payload),
  sendPlaybackCommandFromOverlay: (cmd) => import_electron.ipcRenderer.send("overlay:command", cmd),
  updateSmtc: (payload) => import_electron.ipcRenderer.send("native:updateSmtc", payload),
  getTelemetry: () => import_electron.ipcRenderer.invoke("system:getTelemetry"),
  triggerMemoryTrim: () => import_electron.ipcRenderer.invoke("system:trimMemory"),
  getLocalWeather: (customCity, forceRefresh) => import_electron.ipcRenderer.invoke("system:getLocalWeather", customCity, forceRefresh),
  toLocalMediaUrl: (filePath) => import_electron.ipcRenderer.invoke("media:toLocalUrl", filePath),
  pickFiles: (kind) => import_electron.ipcRenderer.invoke("dialog:pickFiles", kind),
  saveDataUrlPng: (dataUrl, defaultName) => import_electron.ipcRenderer.invoke("media:saveDataUrlPng", dataUrl, defaultName),
  copyDataUrlToClipboard: (dataUrl) => import_electron.ipcRenderer.invoke("media:copyDataUrlClipboard", dataUrl),
  openExternalUrl: (url) => import_electron.ipcRenderer.invoke("shell:openExternal", url),
  revealInFolder: (filePath) => import_electron.ipcRenderer.invoke("shell:revealInFolder", filePath),
  getSettings: () => import_electron.ipcRenderer.invoke("settings:get"),
  updateSettings: (patch) => import_electron.ipcRenderer.invoke("settings:update", patch),
  exportScenePack: (name, description) => import_electron.ipcRenderer.invoke("scene:export", name, description),
  importScenePack: (filePath) => import_electron.ipcRenderer.invoke("scene:import", filePath),
  libraryListTracks: (query) => import_electron.ipcRenderer.invoke("library:listTracks", query),
  libraryImportPaths: (paths) => import_electron.ipcRenderer.invoke("library:importPaths", paths),
  libraryDeleteTrack: (trackId) => import_electron.ipcRenderer.invoke("library:deleteTrack", trackId),
  libraryToggleFavorite: (trackId) => import_electron.ipcRenderer.invoke("library:toggleFavorite", trackId),
  libraryUpdateTrackMeta: (trackId, patch) => import_electron.ipcRenderer.invoke("library:updateTrackMeta", trackId, patch),
  libraryEnsureTrackCover: (trackId) => import_electron.ipcRenderer.invoke("library:ensureTrackCover", trackId),
  libraryRescanMissingCovers: () => import_electron.ipcRenderer.invoke("library:rescanMissingCovers"),
  libraryRelocateMissing: (searchFolder) => import_electron.ipcRenderer.invoke("library:relocateMissing", searchFolder),
  libraryAddWatchedFolder: (folder) => import_electron.ipcRenderer.invoke("library:addWatchedFolder", folder),
  libraryRemoveWatchedFolder: (folder) => import_electron.ipcRenderer.invoke("library:removeWatchedFolder", folder),
  libraryGetAcousticProfile: (trackId) => import_electron.ipcRenderer.invoke("library:getAcousticProfile", trackId),
  libraryTriggerAnalysis: (trackIds) => import_electron.ipcRenderer.invoke("library:triggerAnalysis", trackIds),
  libraryRecordPlayHistory: (trackId, sceneUsed, listenedMs) => import_electron.ipcRenderer.invoke("library:recordPlayHistory", trackId, sceneUsed, listenedMs),
  libraryGetListeningSummary: () => import_electron.ipcRenderer.invoke("library:getListeningSummary"),
  libraryGetRecentTracks: (limit) => import_electron.ipcRenderer.invoke("library:getRecentTracks", limit),
  playlistList: () => import_electron.ipcRenderer.invoke("playlist:list"),
  playlistCreate: (name, coverOverride) => import_electron.ipcRenderer.invoke("playlist:create", name, coverOverride),
  playlistRename: (playlistId, name) => import_electron.ipcRenderer.invoke("playlist:rename", playlistId, name),
  playlistDelete: (playlistId) => import_electron.ipcRenderer.invoke("playlist:delete", playlistId),
  playlistGetTracks: (playlistId) => import_electron.ipcRenderer.invoke("playlist:getTracks", playlistId),
  playlistAddTracks: (playlistId, trackIds) => import_electron.ipcRenderer.invoke("playlist:addTracks", playlistId, trackIds),
  playlistRemoveTrack: (playlistId, trackId) => import_electron.ipcRenderer.invoke("playlist:removeTrack", playlistId, trackId),
  playlistReorderTracks: (playlistId, orderedTrackIds) => import_electron.ipcRenderer.invoke("playlist:reorderTracks", playlistId, orderedTrackIds),
  queueGet: () => import_electron.ipcRenderer.invoke("queue:get"),
  queueSetTracks: (trackIds, startTrackId, origin) => import_electron.ipcRenderer.invoke("queue:setTracks", trackIds, startTrackId, origin),
  queueEnqueue: (trackIds, mode, origin, aiProposalId) => import_electron.ipcRenderer.invoke("queue:enqueue", trackIds, mode, origin, aiProposalId),
  queueRemoveItem: (queueItemId) => import_electron.ipcRenderer.invoke("queue:removeItem", queueItemId),
  queueReorder: (fromIndex, toIndex) => import_electron.ipcRenderer.invoke("queue:reorder", fromIndex, toIndex),
  queueClear: () => import_electron.ipcRenderer.invoke("queue:clear"),
  queueSetCurrent: (queueItemId) => import_electron.ipcRenderer.invoke("queue:setCurrent", queueItemId),
  lyricsLoadForTrack: (trackId) => import_electron.ipcRenderer.invoke("lyrics:loadForTrack", trackId),
  lyricsSearchOnlineAndSave: (trackId, query) => import_electron.ipcRenderer.invoke("lyrics:searchOnlineAndSave", trackId, query),
  lyricsGetTrackPrefs: (trackId) => import_electron.ipcRenderer.invoke("lyrics:getTrackPrefs", trackId),
  lyricsSaveTrackPrefs: (trackId, patch) => import_electron.ipcRenderer.invoke("lyrics:saveTrackPrefs", trackId, patch),
  themeGetForTrack: (trackId) => import_electron.ipcRenderer.invoke("theme:getForTrack", trackId),
  themeGenerateForTrack: (trackId, options) => import_electron.ipcRenderer.invoke("theme:generateForTrack", trackId, options),
  wallpaperEngineScan: (customRoot) => import_electron.ipcRenderer.invoke("wallpaperEngine:scan", customRoot),
  providerGetAccounts: () => import_electron.ipcRenderer.invoke("provider:getAccounts"),
  providerOpenLogin: (provider) => import_electron.ipcRenderer.invoke("provider:openLogin", provider),
  providerCheckSession: (provider) => import_electron.ipcRenderer.invoke("provider:checkSession", provider),
  providerSyncPlaylists: (provider) => import_electron.ipcRenderer.invoke("provider:syncPlaylists", provider),
  providerSearch: (query, providers) => import_electron.ipcRenderer.invoke("provider:search", query, providers),
  providerResolveStream: (trackId, playbackEpoch) => import_electron.ipcRenderer.invoke("provider:resolveStream", trackId, playbackEpoch),
  providerLogout: (provider) => import_electron.ipcRenderer.invoke("provider:logout", provider),
  aiSetApiKey: (apiKey) => import_electron.ipcRenderer.invoke("ai:setApiKey", apiKey),
  aiClearApiKey: () => import_electron.ipcRenderer.invoke("ai:clearApiKey"),
  aiUpdateConfig: (patch) => import_electron.ipcRenderer.invoke("ai:updateConfig", patch),
  aiRequestProposal: (prompt, currentTrackId, queueEpoch) => import_electron.ipcRenderer.invoke("ai:requestProposal", prompt, currentTrackId, queueEpoch),
  aiApplyProposal: (proposalId, selectedTrackIds, expectedQueueEpoch) => import_electron.ipcRenderer.invoke("ai:applyProposal", proposalId, selectedTrackIds, expectedQueueEpoch),
  aiUndoProposal: (proposalId) => import_electron.ipcRenderer.invoke("ai:undoProposal", proposalId),
  aiInvalidateProposals: (newQueueEpoch) => import_electron.ipcRenderer.invoke("ai:invalidateProposals", newQueueEpoch),
  sleepTimerSet: (config) => import_electron.ipcRenderer.invoke("sleepTimer:set", config),
  sleepTimerGet: () => import_electron.ipcRenderer.invoke("sleepTimer:get"),
  // Sprint 2 (T2.1 / T2.3 / T2.4)
  analysisGetBeatGrid: (trackId) => import_electron.ipcRenderer.invoke("analysis:getBeatGrid", trackId),
  analysisRequestTrack: (trackId, options) => import_electron.ipcRenderer.invoke("analysis:requestTrack", trackId, options),
  analysisGetStatus: () => import_electron.ipcRenderer.invoke("analysis:getStatus"),
  analysisSetFfmpegPath: (ffmpegPath) => import_electron.ipcRenderer.invoke("analysis:setFfmpegPath", ffmpegPath),
  analysisVerifyOrInstallModel: (modelId, localModelPath) => import_electron.ipcRenderer.invoke("analysis:verifyOrInstallModel", modelId, localModelPath),
  analysisRemoveModel: (modelId) => import_electron.ipcRenderer.invoke("analysis:removeModel", modelId),
  analysisRenderPitchShift: (trackId, semitones) => import_electron.ipcRenderer.invoke("analysis:renderPitchShift", trackId, semitones),
  hifiGetStatus: () => import_electron.ipcRenderer.invoke("hifi:getStatus"),
  hifiProbeMpv: (customPath) => import_electron.ipcRenderer.invoke("hifi:probeMpv", customPath),
  hifiLoadAndPlay: (trackId, startSec) => import_electron.ipcRenderer.invoke("hifi:loadAndPlay", trackId, startSec),
  hifiCommand: (command, value) => import_electron.ipcRenderer.invoke("hifi:command", command, value),
  onEvent: (channel, listener) => {
    let set = eventListeners.get(channel);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      eventListeners.set(channel, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }
};
import_electron.contextBridge.exposeInMainWorld("meloharbor", api);
//# sourceMappingURL=preload.cjs.map
