// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', (err: NodeJS.ErrnoException) => {
    if (err?.code === 'EPIPE' || err?.code === 'ERR_STREAM_DESTROYED' || err?.code === 'EOF') {
      return;
    }
  });
}
import type {
  AppSettings,
  BatchEnrichOptions,
  BatchEnrichProgress,
  CoreEventMessage,
  CoreRpcRequest,
  CoreRpcResponse,
  MeloScenePack,
  NavidromeServerConfig,
  ParsedLyrics,
  ProviderId,
  QueueOrigin,
  SceneId,
  StageGatewaySettings,
  StageLiveStatePayload,
  SyncRunResult,
  SyncSettings,
  SyncStatus,
  Track,
  TrackMetadataPatch,
  TrackMoodTheme,
  WrappedPeriod,
} from '@meloharbor/shared';
import {
  computeRootDigest,
  computeSyncBuckets,
  sanitizeSyncRecord,
  SyncProtocolClient,
  validateSyncEndpointUrl,
  type SyncRecord,
} from '@meloharbor/sync-protocol';
import {
  APP_SEMVER,
  buildCrossPlatformMergeKey,
  computeEffectiveLyricOffsetMs,
  computeLyricsStructureHash,
  DEFAULT_APP_SETTINGS,
  getLocalDateKey,
  normalizeDailySeed,
  TRUE_SYNC_ALIGNER_VERSION,
  TRUE_SYNC_CACHE_PREFIX,
  validateMeloScenePack,
  type DailyRecommendationsResult,
  type SyllableSyncCacheEntry,
} from '@meloharbor/shared';
import {
  DB_APP_VERSION_KV_KEY,
  ensurePreUpgradeDbSnapshot,
  LibraryDatabase,
  LibraryScanner,
  LibrarySearchIndex,
  applyTranslationMap,
  autoParseLyrics,
  computeLyricsFingerprint,
  findSidecarLyricFile,
  getDefaultV0SessionPath,
  hasVerbatimWordLyrics,
  loadLyricsFromFile,
  needsChineseTranslation,
  parseV0SessionXml,
  relocateMissingTracks,
  scanWallpaperEngineProjects,
  searchOnlineLyrics,
  translateLyricsToChinese,
} from '@meloharbor/library';
import {
  AudioAnalysisScheduler,
  analyzeTrackFile,
  probeFfmpeg,
  renderPitchShiftedWavWithFfmpeg,
} from '@meloharbor/audio-analysis';
import {
  ProviderGateway,
  setProviderHttpTransport,
  type CredentialVaultPort,
  type ProviderCredential,
  type ProviderHttpResponse,
} from '@meloharbor/providers';
import { AiDjService, generateTrackMoodTheme } from '@meloharbor/ai-dj';
import { StageGatewayServer } from './stage-server.js';
import { TrueSyncCtcModelManager } from './ctc-aligner.js';

interface ParentPortLike {
  on(event: 'message', listener: (ev: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

const parentPort = (process as unknown as { parentPort?: ParentPortLike }).parentPort;

let db: LibraryDatabase;
let scanner: LibraryScanner;
let searchIndex: LibrarySearchIndex;
let gateway: ProviderGateway;
let aiDj: AiDjService;
let analysisScheduler: AudioAnalysisScheduler;
let stageServer: StageGatewayServer;
let ctcModelManager: TrueSyncCtcModelManager | null = null;
let userDataDir = '';
let builtinAssetsDir = '';
let analysisRunning = false;
let coreShuttingDown = false;
const analysisQueue: string[] = [];
let batchEnrichActive = false;
let batchEnrichCancelled = false;
let syncInFlight = false;
let lastSyncAt: string | null = null;
let lastSyncResultText: string | null = null;

// Reverse RPC to Main process (for DPAPI vault & protocol allowlist updates)
const pendingMainRequests = new Map<
  string,
  { resolve: (val: unknown) => void; reject: (err: Error) => void }
>();

function callMain<T>(method: string, params?: unknown): Promise<T> {
  if (!parentPort) return Promise.reject(new Error('No parentPort available'));
  const id = `core_${crypto.randomUUID()}`;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingMainRequests.delete(id);
      reject(new Error(`Main RPC timeout: ${method}`));
    }, 25_000);
    pendingMainRequests.set(id, {
      resolve: (val) => {
        clearTimeout(timer);
        resolve(val as T);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });
    parentPort.postMessage({ __reverseRpc: true, id, method, params });
  });
}

function emitEvent(event: string, payload: unknown): void {
  const msg: CoreEventMessage = { event, payload };
  parentPort?.postMessage({ __event: true, ...msg });
}

function buildLocalSyncRecords(): SyncRecord[] {
  const records: SyncRecord[] = [];
  const settings = db.getSettings();
  const { backdropPath: _omitLocalPath, ...safeVisual } = settings.visual;
  const visualUpdatedAt = db.getKv<string>('syncVisualUpdatedAt') || new Date(0).toISOString();
  records.push(
    sanitizeSyncRecord({
      key: 'visual:default',
      namespace: 'visual_settings',
      updatedAt: visualUpdatedAt,
      payload: {
        ...safeVisual,
        backdropType:
          safeVisual.backdropType === 'builtin_video' ? 'builtin_video' : 'builtin_harbor',
      },
    })
  );

  for (const theme of db.listAllTrackThemes()) {
    records.push(
      sanitizeSyncRecord({
        key: `theme:${theme.trackId}`,
        namespace: 'ai_theme',
        updatedAt: theme.generatedAt,
        payload: {
          trackId: theme.trackId,
          moodLabel: theme.moodLabel,
          poetLine: theme.poetLine ?? null,
          dark: theme.dark,
          light: theme.light,
          source: theme.source,
          modelUsed: theme.modelUsed ?? null,
          generatedAt: theme.generatedAt,
        },
      })
    );
  }

  for (const pl of db.listCustomPlaylistsWithTrackIds()) {
    records.push(
      sanitizeSyncRecord({
        key: `playlist:${pl.playlistId}`,
        namespace: 'custom_playlist',
        updatedAt: pl.updatedAt,
        payload: {
          playlistId: pl.playlistId,
          name: pl.name,
          description: pl.description,
          trackIds: pl.trackIds,
        },
      })
    );
  }

  for (const pref of db.listAllTrackLyricPrefs()) {
    records.push(
      sanitizeSyncRecord({
        key: `lyric_offset:${pref.trackId}`,
        namespace: 'lyric_offset',
        updatedAt: pref.updatedAt,
        payload: {
          trackId: pref.trackId,
          offsetMs: pref.offsetMs,
          preferredSource: pref.preferredSource ?? null,
        },
      })
    );
  }

  for (const note of db.listSongNotes()) {
    records.push(
      sanitizeSyncRecord({
        key: `note:${note.noteId}`,
        namespace: 'song_note',
        updatedAt: note.updatedAt,
        payload: {
          noteId: note.noteId,
          trackId: note.trackId,
          timestampSec: note.timestampSec,
          lyricExcerpt: note.lyricExcerpt,
          content: note.content,
          moodTag: note.moodTag ?? null,
          createdAt: note.createdAt,
        },
      })
    );
  }

  return records;
}

function applyPulledSyncRecords(pulled: SyncRecord[]): void {
  for (const rec of pulled) {
    if (rec.deleted) continue;
    try {
      if (rec.namespace === 'visual_settings') {
        const cur = db.getSettings();
        const p = rec.payload as Partial<AppSettings['visual']>;
        db.updateSettings({
          visual: {
            ...cur.visual,
            ...p,
            backdropPath: cur.visual.backdropPath, // Never overwrite local machine paths
          },
        });
        db.setKv('syncVisualUpdatedAt', rec.updatedAt);
      } else if (rec.namespace === 'ai_theme') {
        const p = rec.payload as unknown as TrackMoodTheme;
        if (p.trackId && p.dark && p.light && db.getTrackById(p.trackId)) {
          db.saveTrackTheme(p);
        }
      } else if (rec.namespace === 'custom_playlist') {
        const p = rec.payload as {
          playlistId?: string;
          name?: string;
          description?: string | null;
          trackIds?: string[];
        };
        if (p.playlistId && p.name) {
          db.createPlaylist({
            playlistId: p.playlistId,
            name: p.name,
            kind: 'custom',
            provider: 'local',
            description: p.description ?? null,
          });
          if (Array.isArray(p.trackIds)) {
            const validIds = p.trackIds.filter((id) => Boolean(db.getTrackById(id)));
            db.replacePlaylistTracks(p.playlistId, validIds);
          }
        }
      } else if (rec.namespace === 'lyric_offset') {
        const p = rec.payload as { trackId?: string; offsetMs?: number; preferredSource?: string | null };
        if (p.trackId && db.getTrackById(p.trackId)) {
          db.saveTrackLyricPrefs(p.trackId, {
            offsetMs: Number(p.offsetMs ?? 0),
            preferredSource: p.preferredSource ?? null,
          });
        }
      } else if (rec.namespace === 'song_note') {
        const p = rec.payload as {
          noteId?: string;
          trackId?: string;
          timestampSec?: number;
          lyricExcerpt?: string;
          content?: string;
          moodTag?: string | null;
          createdAt?: string;
        };
        if (p.noteId && p.trackId && p.content && db.getTrackById(p.trackId)) {
          db.addSongNote({
            noteId: p.noteId,
            trackId: p.trackId,
            timestampSec: Number(p.timestampSec || 0),
            lyricExcerpt: String(p.lyricExcerpt || ''),
            content: String(p.content),
            moodTag: p.moodTag ?? null,
            createdAt: p.createdAt || rec.updatedAt,
            updatedAt: rec.updatedAt,
          });
        }
      }
    } catch {
      // Isolate single record merge error
    }
  }
}

async function allowPathsInProtocol(pathsToAllow: Array<string | null | undefined>, isDir = false): Promise<void> {
  const clean = pathsToAllow.filter((p): p is string => Boolean(p && !p.startsWith('http')));
  if (clean.length === 0) return;
  try {
    await callMain('protocol:allow', { paths: clean, isDir });
  } catch {
    // Non-fatal in isolated tests
  }
}

async function runBackgroundAnalysisLoop(): Promise<void> {
  if (analysisRunning || coreShuttingDown) return;
  analysisRunning = true;
  try {
    const totalInitial = analysisQueue.length;
    let doneCount = 0;
    while (!coreShuttingDown && analysisQueue.length > 0) {
      const trackId = analysisQueue.shift()!;
      if (coreShuttingDown) break;
      const track = db.getTrackById(trackId);
      if (!track) continue;

      const existing = db.getAcousticProfile(trackId);
      if (!existing && !coreShuttingDown) {
        let lyricLineCount = 0;
        if (track.lyricRef && fs.existsSync(track.lyricRef)) {
          const parsed = loadLyricsFromFile(track.lyricRef);
          lyricLineCount = parsed?.lines.length ?? 0;
        }
        const profile = analyzeTrackFile(track, {
          title: track.title,
          artist: track.artist,
          album: track.album,
          hasSyncedLyrics: lyricLineCount > 0,
          lyricLineCount,
        });
        if (!coreShuttingDown) {
          db.upsertAcousticProfile(profile);
        }
      }

      if (coreShuttingDown) break;
      doneCount += 1;
      emitEvent('analysis:progress', {
        analyzed: doneCount,
        total: Math.max(totalInitial, doneCount + analysisQueue.length),
        currentTrackTitle: track.title,
        done: analysisQueue.length === 0,
      });

      // Single-core idle throttle: yield 35ms between tracks so playback & UI stay locked at 60fps
      await new Promise((r) => setTimeout(r, 35));
    }
  } catch (err) {
    if (!coreShuttingDown) throw err;
  } finally {
    analysisRunning = false;
  }
}

function enqueueAcousticAnalysis(trackIds?: string[]): number {
  if (coreShuttingDown) return 0;
  const targetIds =
    trackIds && trackIds.length > 0
      ? trackIds
      : db
          .listTracks()
          .tracks.filter((t) => !db.getAcousticProfile(t.trackId))
          .map((t) => t.trackId);

  let queued = 0;
  for (const id of targetIds) {
    if (!analysisQueue.includes(id)) {
      analysisQueue.push(id);
      queued += 1;
    }
  }
  if (analysisQueue.length > 0) {
    void runBackgroundAnalysisLoop();
  }
  return queued;
}

function sanitizePrivacyString(input: string): string {
  return String(input || '')
    .replace(/\/Users\/[^/\s"'<>]+/g, '/Users/<user>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"'<>]+/g, '<drive>\\Users\\<user>')
    .replace(/(?:cookie|authorization|obsToken|pairingCode|passphrase|api[_-]?key|access[_-]?token)\s*[:=]\s*[^\s;,&"']+/gi, '[REDACTED]')
    .replace(/([?&])(u|t|s|p|token|auth|password)=[^&\s]+/gi, '$1$2=[REDACTED]');
}

async function initCore(params: {
  userDataDir: string;
  cacheDir?: string;
  builtinAssetsDir: string;
  skipV0Migration?: boolean;
  v0SessionPathOverride?: string;
}): Promise<{ settings: AppSettings; trackCount: number; migratedV0: boolean }> {
  coreShuttingDown = false;
  userDataDir = params.userDataDir;
  builtinAssetsDir = params.builtinAssetsDir;
  ctcModelManager = new TrueSyncCtcModelManager(userDataDir);

  const dbPath = path.join(userDataDir, 'meloharbor.db');
  // Separate rebuildable cover cache into ~/Library/Caches/com.aurune.player/covers on macOS (excluded from Time Machine)
  const coverCacheDir = params.cacheDir ? path.join(params.cacheDir, 'covers') : path.join(userDataDir, 'covers');
  const profileDir = path.join(userDataDir, 'profile');
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  // Older installers may skip their backup. Take a verified one-time snapshot before opening
  // an existing older-version schema (WAL-safe, and never falsely triggered on fresh 3.3.5 installs).
  ensurePreUpgradeDbSnapshot({
    userDataDir,
    dbPath,
    currentSemVer: APP_SEMVER,
    snapshotFileName: 'aurune-before-3.3.5.db',
  });
  db = new LibraryDatabase(dbPath);
  db.setKv(DB_APP_VERSION_KV_KEY, APP_SEMVER);
  scanner = new LibraryScanner(db, coverCacheDir);
  searchIndex = new LibrarySearchIndex();

  await allowPathsInProtocol([coverCacheDir, path.join(userDataDir, 'covers'), profileDir, builtinAssetsDir], true);

  // Route provider HTTP calls through Electron Main net.fetch (honors Windows system proxy, HTTP/2, BoringSSL!)
  if (parentPort) {
    setProviderHttpTransport((req) =>
      callMain<ProviderHttpResponse>('net:fetch', {
        url: req.url,
        method: req.method ?? 'GET',
        headers: req.headers ?? {},
        body: req.body,
        timeoutMs: req.timeoutMs ?? 18_000,
        provider: req.provider,
        credentials: req.credentials,
      })
    );
  }

  const vaultPort: CredentialVaultPort = {
    getCredential: (provider) => callMain<ProviderCredential | null>('vault:getProvider', { provider }),
    saveCredential: (cred) => callMain<void>('vault:saveProvider', { cred }),
    deleteCredential: (provider) => callMain<void>('vault:deleteProvider', { provider }),
    clearSessionPartition: (provider) => callMain<void>('vault:clearPartition', { provider }),
  };

  gateway = new ProviderGateway(vaultPort, {
    getAccountEpoch: (p) => db.getAccountEpoch(p),
    bumpAccountEpoch: (p) => db.bumpAccountEpoch(p),
    getTrackById: (id) => db.getTrackById(id),
    hasTrackTombstone: (t) => db.hasTrackTombstone(t),
    listTracks: (f) => {
      const all = db.listTracks();
      if (!f?.search) return all;
      const q = f.search.trim().toLowerCase();
      const matched = all.tracks.filter(
        (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)
      );
      return { tracks: matched, total: matched.length };
    },
    upsertTrack: (t, options) => db.upsertTrack(t, options),
    createPlaylist: (args) => db.createPlaylist(args),
    replacePlaylistTracks: (pid, tids) => db.replacePlaylistTracks(pid, tids),
    pruneRemovedProviderPlaylists: (p, activeIds) => db.pruneRemovedProviderPlaylists(p, activeIds),
    purgeProviderData: (p) => db.purgeProviderData(p),
  });

  analysisScheduler = new AudioAnalysisScheduler({
    idleExitMs: 30_000,
    modelsDir: path.join(userDataDir, 'models'),
  });

  if (stageServer) {
    await stageServer.stop();
  }
  stageServer = new StageGatewayServer({
    onCommand: (cmd) => {
      emitEvent('stageGateway:command', cmd);
    },
    onStatusChange: (status) => {
      emitEvent('stageGateway:status', status);
    },
  });

  aiDj = new AiDjService({
    listAllTracks: () => db.listTracks().tracks,
    getTrackById: (id) => db.getTrackById(id),
    getAcousticProfile: (id) => db.getAcousticProfile(id),
    listAllAcousticProfiles: () => db.listAllAcousticProfiles(),
    getTrackBeatGrid: (id) => db.getTrackBeatGrid(id),
    listAllTrackBeatGrids: () => db.listAllTrackBeatGrids(),
    getQueueSnapshot: () => db.getQueueSnapshot(),
    enqueueTracks: (ids, mode, origin, propId, opts) =>
      db.enqueueTracks(ids, mode, origin, propId, opts),
    removeQueueItemsByProposal: (propId) => db.removeQueueItemsByProposal(propId),
    getAuthorizedProviders: () => gateway.getAuthorizedProviders(),
    searchOnlineTracks: (query) => gateway.search(query),
  });

  let settings = db.getSettings();
  let migratedV0 = false;

  if (settings.desktop.stageGateway?.enabled) {
    await stageServer.configure(settings.desktop.stageGateway);
  }

  // One-time upgrade from legacy fjord harbor default to new 3D Spatial Particle Universe theme
  if (!db.getKv<boolean>('spatialThemeV2Applied')) {
    if (settings.visual.scene === 'harbor' && settings.visual.backdropType === 'builtin_harbor') {
      settings = db.updateSettings({
        visual: {
          ...settings.visual,
          scene: 'startide',
          startidePreset: 'nebula_vortex',
          dim: 0.14,
        },
      });
    }
    db.setKv('spatialThemeV2Applied', true);
  }

  // One-time upgrade for Ultra-Clear Liquid Crystal Glass 3.0 defaults (2% tint, 4px feather blur)
  if (!db.getKv<boolean>('liquidCrystalGlassV4Applied')) {
    settings = db.updateSettings({
      visual: {
        ...settings.visual,
        themeAccent: settings.visual.themeAccent || '#e6c37a',
        glassOpacity: 0.02,
        glassBlur: 4,
      },
    });
    db.setKv('liquidCrystalGlassV4Applied', true);
  }

  // One-time upgrade: raise default lyric font size from 54px -> 62px (preserves user-customized sizes)
  if (!db.getKv<boolean>('defaultLyricSize62Applied')) {
    if (settings.visual.lyricSize === 54) {
      settings = db.updateSettings({
        visual: {
          ...settings.visual,
          lyricSize: 62,
        },
      });
    }
    db.setKv('defaultLyricSize62Applied', true);
  }

  // T0.4 Lossless READ-ONLY migration from legacy %LOCALAPPDATA%\NightListeningDesk\session.xml (Windows-only unless explicit override)
  if (
    !settings.migratedFromV0 &&
    !params.skipV0Migration &&
    (process.platform === 'win32' || Boolean(params.v0SessionPathOverride))
  ) {
    const v0Path = params.v0SessionPathOverride || getDefaultV0SessionPath();
    const demoDir = path.join(builtinAssetsDir, 'media');
    const mig = parseV0SessionXml(v0Path, { fallbackDemoDir: demoDir });
    if (mig.found) {
      const existingFiles = mig.trackPaths.filter((p) => fs.existsSync(p));
      if (existingFiles.length > 0) {
        const res = await scanner.importPaths(existingFiles);
        const importedIds = res.tracks.map((t) => t.trackId);
        let startTrackId: string | null = null;
        if (mig.lastTrackPath) {
          const matched = db.getTrackByFilePath(mig.lastTrackPath);
          startTrackId = matched?.trackId ?? importedIds[0] ?? null;
        }
        if (importedIds.length > 0 && db.getQueueSnapshot().items.length === 0) {
          db.setQueueTracks(importedIds, startTrackId, 'manual');
        }
        settings = db.updateSettings({
          visual: { ...settings.visual, ...mig.settingsPatch.visual },
          audio: { ...settings.audio, ...mig.settingsPatch.audio },
          playback: {
            ...settings.playback,
            currentTrackId: startTrackId,
            positionSec: mig.resumePositionSec,
          },
          migratedFromV0: true,
        });
      } else {
        settings = db.updateSettings({
          visual: { ...settings.visual, ...mig.settingsPatch.visual },
          audio: { ...settings.audio, ...mig.settingsPatch.audio },
          migratedFromV0: true,
        });
      }
      migratedV0 = true;
    } else {
      settings = db.updateSettings({ migratedFromV0: true });
    }
  }

  // Ensure built-in original MeloHarbor demo tracks are present on first boot
  const currentLib = db.listTracks();
  if (currentLib.total === 0) {
    const demoMediaDir = path.join(builtinAssetsDir, 'media');
    if (fs.existsSync(demoMediaDir)) {
      const imported = await scanner.importPaths([demoMediaDir]);
      // Annotate built-in demo tracks with clean original MeloHarbor metadata
      for (const tr of imported.tracks) {
        if (tr.title === '灯塔来信' || tr.title === '薄暮航线' || tr.title === '山涧回声') {
          db.updateTrackMetadata(tr.trackId, {
            artist: 'Aurune 原创器乐',
            album: '港湾来信 · 演示专辑',
          });
        }
      }
      const updatedTracks = db.listTracks().tracks;
      const lighthouse = updatedTracks.find((t) => t.title === '灯塔来信') ?? updatedTracks[0];
      if (updatedTracks.length > 0) {
        db.setQueueTracks(
          updatedTracks.map((t) => t.trackId),
          lighthouse?.trackId ?? null,
          'manual'
        );
      }
    }
  }

  // Refresh local missing statuses & allowlist all existing local files + custom backdrop
  db.refreshLocalMissingStatuses();
  const allTracks = db.listTracks().tracks;
  searchIndex.indexTracks(allTracks);
  await allowPathsInProtocol([
    ...allTracks.map((t) => t.filePath),
    ...allTracks.map((t) => t.coverCacheKey),
    settings.visual.backdropPath || null,
  ]);

  // Activate watched folders
  for (const folder of settings.desktop.watchedFolders) {
    scanner.watchFolder(folder, () => emitEvent('library:changed', {}));
  }

  // Kick off low-priority background acoustic analysis for unanalyzed tracks
  enqueueAcousticAnalysis();

  // Non-blocking background backfill for any previously scanned local tracks missing extracted covers
  void scanner
    .rescanMissingCovers({
      resolveNavidromeCoverUrl: (cid) => gateway.resolveNavidromeCoverArtUrl(cid, 600),
    })
    .then(async (rep) => {
      if (rep.extracted > 0) {
        await allowPathsInProtocol(rep.coverPaths);
        emitEvent('library:changed', { coversExtracted: rep.extracted });
      }
    });

  return {
    settings: db.getSettings(),
    trackCount: allTracks.length,
    migratedV0,
  };
}

async function handleRpc(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  switch (method) {
    case 'init':
      return initCore(params as Parameters<typeof initCore>[0]);

    case 'settings:get':
      return db.getSettings();

    case 'settings:update': {
      const rawPatch = (params.patch ?? {}) as Partial<AppSettings>;
      const safePatch: Partial<AppSettings> = { ...rawPatch };
      // Defense-in-depth: never allow external executable paths to be overwritten via settings:update
      if (safePatch.audio) {
        const cleanAudio = { ...safePatch.audio };
        delete (cleanAudio as Record<string, unknown>).ffmpegPath;
        if (cleanAudio.hifi) {
          const cleanHifi = { ...cleanAudio.hifi };
          delete (cleanHifi as Record<string, unknown>).mpvPath;
          cleanAudio.hifi = cleanHifi;
        }
        safePatch.audio = cleanAudio;
      }
      const updated = db.updateSettings(safePatch);
      if (safePatch.visual) {
        db.setKv('syncVisualUpdatedAt', new Date().toISOString());
      }
      // Security: backdropPath authorization is exclusively owned by main process native file dialogs
      // and verified Wallpaper Engine items — never auto-allowlist arbitrary renderer-supplied paths here.
      return updated;
    }

    case 'scene:export': {
      const name = sanitizePrivacyString(String(params.name || '我的 Aurune 氛围'));
      const description = params.description ? sanitizePrivacyString(String(params.description)) : undefined;
      const settings = db.getSettings();
      // Strictly strip local private paths & account data — zero privacy leakage!
      const { backdropPath, ...safeVisual } = settings.visual;
      const pack: MeloScenePack = {
        format: 'meloharbor.scene',
        version: '1.0',
        name,
        description,
        createdAt: new Date().toISOString(),
        visual: {
          ...safeVisual,
          backdropType:
            safeVisual.backdropType === 'builtin_video' ? 'builtin_video' : 'builtin_harbor',
          backdropHint: backdropPath
            ? sanitizePrivacyString(backdropPath.split(/[\\/]/).filter(Boolean).pop() || '')
            : undefined,
        },
        eqPreset: settings.audio.eqPreset,
        eqBands: settings.audio.eqBands,
      };
      return pack;
    }

    case 'scene:import': {
      const checked = validateMeloScenePack(params.pack);
      if (!checked.ok) {
        throw new Error(checked.error);
      }
      const { pack, visualPatch, eqPreset, eqBands } = checked.data;
      const current = db.getSettings();
      const nextVisual = {
        ...current.visual,
        ...visualPatch,
        backdropPath: '', // Never blindly trust external absolute paths
      };
      const nextAudio = {
        ...current.audio,
        ...(eqPreset ? { eqPreset } : {}),
        ...(eqBands ? { eqBands } : {}),
      };
      const updated = db.updateSettings({ visual: nextVisual, audio: nextAudio });
      return { settings: updated, pack };
    }

    // ---- Library ----
    case 'library:listTracks': {
      const q = (params.query ?? {}) as {
        search?: string;
        source?: string;
        favoriteOnly?: boolean;
        folder?: string;
        album?: string;
        artist?: string;
        limit?: number;
        offset?: number;
      };
      if (q.search && q.search.trim()) {
        const all = db.listTracks({
          source: q.source,
          favoriteOnly: q.favoriteOnly,
          folder: q.folder,
          album: q.album,
          artist: q.artist,
        });
        const filtered = searchIndex.filter(all.tracks, q.search);
        const start = Math.max(0, q.offset ?? 0);
        const sliced =
          typeof q.limit === 'number' && q.limit > 0
            ? filtered.slice(start, start + q.limit)
            : filtered;
        return { tracks: sliced, total: filtered.length };
      }
      return db.listTracks(q);
    }

    case 'library:importPaths': {
      const paths = Array.isArray(params.paths) ? (params.paths as string[]) : [];
      const res = await scanner.importPaths(paths, {
        concurrency: 4,
        onProgress: (ev) => emitEvent('scan:progress', ev),
      });
      const activeTracks = res.tracks.filter((t) => !t.deletedAt);
      searchIndex.indexTracks(activeTracks);
      await allowPathsInProtocol([
        ...activeTracks.map((t) => t.filePath),
        ...activeTracks.map((t) => t.coverCacheKey),
      ]);
      enqueueAcousticAnalysis(activeTracks.map((t) => t.trackId));
      emitEvent('library:changed', { added: res.added, updated: res.updated });
      return res;
    }

    case 'library:deleteTrack': {
      db.softDeleteTrack(String(params.trackId));
      emitEvent('library:changed', {});
      emitEvent('queue:changed', db.getQueueSnapshot());
      return true;
    }

    case 'library:deleteTracks': {
      const ids = Array.isArray(params.trackIds) ? (params.trackIds as string[]) : [];
      const deleted = db.softDeleteTracks(ids);
      emitEvent('library:changed', { deleted });
      emitEvent('queue:changed', db.getQueueSnapshot());
      return { deleted };
    }

    case 'library:listDeletedTracks':
      return db.listDeletedTracks();

    case 'library:restoreTrack': {
      const restored = db.restoreTrack(String(params.trackId));
      if (restored) {
        searchIndex.indexTracks([restored]);
        await allowPathsInProtocol([restored.filePath, restored.coverCacheKey]);
      }
      emitEvent('library:changed', { restored: restored?.trackId ?? null });
      return restored;
    }

    case 'library:permanentlyDeleteTrack': {
      db.permanentlyDeleteTrack(String(params.trackId));
      emitEvent('library:changed', {});
      emitEvent('queue:changed', db.getQueueSnapshot());
      return true;
    }

    case 'library:toggleFavorite': {
      const hint =
        params.trackHint && typeof params.trackHint === 'object'
          ? (params.trackHint as Track)
          : undefined;
      const updated = db.toggleFavorite(String(params.trackId), hint);
      if (updated) {
        searchIndex.indexTracks([updated]);
      }
      emitEvent('library:changed', { trackId: String(params.trackId) });
      return updated;
    }

    case 'library:updateTrackMeta': {
      const trackId = String(params.trackId);
      const patch = (params.patch ?? {}) as TrackMetadataPatch;
      let coverCacheKey: string | null | undefined;
      if (patch.coverFilePath) {
        coverCacheKey = scanner.saveCustomCoverFromFile(patch.coverFilePath);
        if (coverCacheKey) await allowPathsInProtocol([coverCacheKey]);
      } else if (patch.coverFilePath === null) {
        coverCacheKey = null;
      }
      const updated = db.updateTrackMetadata(trackId, {
        title: patch.title,
        artist: patch.artist,
        album: patch.album,
        ...(coverCacheKey !== undefined ? { coverCacheKey } : {}),
      });
      if (updated) searchIndex.indexTracks([updated]);
      emitEvent('library:changed', {});
      return updated;
    }

    case 'library:ensureTrackCover': {
      const trackId = String(params.trackId);
      const updated = await scanner.ensureTrackCover(trackId, {
        resolveNavidromeCoverUrl: (cid) => gateway.resolveNavidromeCoverArtUrl(cid, 600),
      });
      if (updated?.coverCacheKey) {
        await allowPathsInProtocol([updated.coverCacheKey]);
      }
      return updated;
    }

    case 'library:rescanMissingCovers': {
      // Phase 1 & 2: Local embedded/sidecar extraction + full-library remote cover URL caching (Local / NetEase / KuGou / QQ / Qishui / NAS)
      const rep = await scanner.rescanMissingCovers({
        resolveNavidromeCoverUrl: (cid) => gateway.resolveNavidromeCoverArtUrl(cid, 600),
      });
      const bySource: Record<string, number> = { ...rep.bySource };
      let checked = rep.checked;
      let extracted = rep.extracted;
      const newCoverPaths = [...rep.coverPaths];

      // Phase 3: Zero-network cross-platform same-song cover inheritance
      const allTracksNow = db.listTracks().tracks;
      const coverBySongKey = new Map<string, string>();
      for (const t of allTracksNow) {
        if (t.coverCacheKey && !/^https?:\/\//i.test(t.coverCacheKey) && fs.existsSync(t.coverCacheKey)) {
          const mk = buildCrossPlatformMergeKey(t);
          if (!coverBySongKey.has(mk)) coverBySongKey.set(mk, t.coverCacheKey);
        }
      }
      const stillMissing: typeof allTracksNow = [];
      for (const t of allTracksNow) {
        const hasValidLocal = Boolean(
          t.coverCacheKey && !/^https?:\/\//i.test(t.coverCacheKey) && fs.existsSync(t.coverCacheKey)
        );
        if (hasValidLocal) continue;
        const inherited = coverBySongKey.get(buildCrossPlatformMergeKey(t));
        if (inherited) {
          db.updateTrackMetadata(t.trackId, { coverCacheKey: inherited });
          extracted += 1;
          bySource[t.source] = (bySource[t.source] ?? 0) + 1;
          continue;
        }
        stillMissing.push(t);
      }

      // Phase 4: Read-only online cover lookup across NetEase / KuGou / QQ / Qishui / Navidrome NAS for tracks still missing covers
      const onlineCap = stillMissing.slice(0, 80);
      let idx = 0;
      const runOnlineCoverWorker = async () => {
        while (idx < onlineCap.length) {
          const t = onlineCap[idx++];
          checked += 1;
          try {
            const url = await gateway.findCoverUrlForTrack(t);
            if (!url) continue;
            const localPath = await scanner.cacheRemoteCoverUrl(url);
            if (localPath) {
              db.updateTrackMetadata(t.trackId, { coverCacheKey: localPath });
              newCoverPaths.push(localPath);
              extracted += 1;
              bySource[t.source] = (bySource[t.source] ?? 0) + 1;
            }
          } catch {
            // single track lookup failure is non-fatal
          }
        }
      };
      if (onlineCap.length > 0) {
        await Promise.all(
          Array.from({ length: Math.min(4, onlineCap.length) }, () => runOnlineCoverWorker())
        );
      }

      if (newCoverPaths.length > 0) {
        await allowPathsInProtocol(newCoverPaths);
      }
      if (extracted > 0) {
        emitEvent('library:changed', { coversExtracted: extracted });
      }
      return { checked, extracted, bySource };
    }

    case 'library:relocateMissing': {
      const folder = String(params.searchFolder || '');
      const report = relocateMissingTracks(db, folder);
      if (report.relocatedTrackIds.length > 0) {
        const paths = report.relocatedTrackIds
          .map((id) => db.getTrackById(id)?.filePath)
          .filter(Boolean);
        await allowPathsInProtocol(paths);
      }
      emitEvent('library:changed', { relocated: report.matched });
      return report;
    }

    case 'library:addWatchedFolder': {
      const folder = path.resolve(String(params.folder || ''));
      const settings = db.getSettings();
      const set = new Set(settings.desktop.watchedFolders);
      set.add(folder);
      const next = Array.from(set);
      db.updateSettings({ desktop: { ...settings.desktop, watchedFolders: next } });
      scanner.watchFolder(folder, () => emitEvent('library:changed', {}));
      await scanner.importPaths([folder], {
        onProgress: (ev) => emitEvent('scan:progress', ev),
      });
      return next;
    }

    case 'library:removeWatchedFolder': {
      const folder = path.resolve(String(params.folder || ''));
      const settings = db.getSettings();
      const next = settings.desktop.watchedFolders.filter(
        (f) => f.toLowerCase() !== folder.toLowerCase()
      );
      db.updateSettings({ desktop: { ...settings.desktop, watchedFolders: next } });
      await scanner.unwatchFolder(folder);
      return next;
    }

    case 'library:getAcousticProfile':
      return db.getAcousticProfile(String(params.trackId));

    case 'library:triggerAnalysis': {
      const ids = Array.isArray(params.trackIds) ? (params.trackIds as string[]) : undefined;
      return { queued: enqueueAcousticAnalysis(ids) };
    }

    case 'library:recordPlayHistory': {
      db.recordPlayHistory(
        String(params.trackId),
        (params.sceneUsed as SceneId) || 'harbor',
        Number(params.listenedMs || 0)
      );
      return true;
    }

    case 'library:getListeningSummary':
      return db.getListeningSummary();

    case 'library:getRecentTracks':
      return db.getRecentTracks(Number(params.limit || 20));

    // ---- Playlists ----
    case 'playlist:list':
      return db.listPlaylists();

    case 'playlist:listDeleted':
      return db.listDeletedPlaylists();

    case 'playlist:create':
      return db.createPlaylist({
        name: String(params.name || '新建歌单'),
        coverOverride: (params.coverOverride as string | null) ?? null,
      });

    case 'playlist:rename':
      return db.renamePlaylist(String(params.playlistId), String(params.name || ''));

    case 'playlist:delete':
      db.softDeletePlaylist(String(params.playlistId));
      emitEvent('library:changed', {});
      emitEvent('queue:changed', db.getQueueSnapshot());
      return true;

    case 'playlist:restore': {
      const restored = db.restorePlaylist(String(params.playlistId));
      if (restored) {
        const restoredTracks = db.getPlaylistTracks(restored.playlistId);
        searchIndex.indexTracks(restoredTracks);
        await allowPathsInProtocol([
          ...restoredTracks.map((t) => t.filePath),
          ...restoredTracks.map((t) => t.coverCacheKey),
        ]);
      }
      emitEvent('library:changed', { restoredPlaylist: restored?.playlistId ?? null });
      return restored;
    }

    case 'playlist:permanentlyDelete':
      db.permanentlyDeletePlaylist(String(params.playlistId));
      emitEvent('library:changed', {});
      emitEvent('queue:changed', db.getQueueSnapshot());
      return true;

    case 'trash:restoreAll': {
      const res = db.restoreAllDeleted();
      const activeTracks = db.listTracks().tracks;
      searchIndex.indexTracks(activeTracks);
      await allowPathsInProtocol([
        ...activeTracks.map((t) => t.filePath),
        ...activeTracks.map((t) => t.coverCacheKey),
      ]);
      emitEvent('library:changed', { restoredAll: true });
      return res;
    }

    case 'trash:empty': {
      const res = db.emptyDeletedTrash();
      emitEvent('library:changed', { emptiedTrash: true });
      emitEvent('queue:changed', db.getQueueSnapshot());
      return res;
    }

    case 'playlist:getTracks':
      return db.getPlaylistTracks(String(params.playlistId));

    case 'playlist:addTracks': {
      const pid = String(params.playlistId);
      const ids = Array.isArray(params.trackIds) ? (params.trackIds as string[]) : [];
      db.addTracksToPlaylist(pid, ids);
      const addedTracks = ids
        .map((id) => db.getTrackById(id))
        .filter((t): t is Track => Boolean(t && !t.deletedAt));
      if (addedTracks.length > 0) {
        searchIndex.indexTracks(addedTracks);
      }
      emitEvent('library:changed', { playlistId: pid });
      return true;
    }

    case 'playlist:removeTrack':
      db.removeTrackFromPlaylist(String(params.playlistId), String(params.trackId));
      return true;

    case 'playlist:reorderTracks':
      db.replacePlaylistTracks(
        String(params.playlistId),
        Array.isArray(params.orderedTrackIds) ? (params.orderedTrackIds as string[]) : []
      );
      return true;

    // ---- Decoupled Playback Queue ----
    case 'queue:get':
      return db.getQueueSnapshot();

    case 'queue:setTracks': {
      const snap = db.setQueueTracks(
        (params.trackIds as string[]) ?? [],
        (params.startTrackId as string | null) ?? null,
        (params.origin as QueueOrigin) ?? 'manual'
      );
      aiDj.invalidateProposalsForEpoch(snap.queueEpoch);
      emitEvent('queue:changed', snap);
      return snap;
    }

    case 'queue:enqueue': {
      const snap = db.enqueueTracks(
        (params.trackIds as string[]) ?? [],
        (params.mode as 'next' | 'end') ?? 'end',
        (params.origin as QueueOrigin) ?? 'manual',
        (params.aiProposalId as string | null) ?? null
      );
      aiDj.invalidateProposalsForEpoch(snap.queueEpoch);
      emitEvent('queue:changed', snap);
      return snap;
    }

    case 'queue:removeItem': {
      const snap = db.removeQueueItem(String(params.queueItemId));
      aiDj.invalidateProposalsForEpoch(snap.queueEpoch);
      emitEvent('queue:changed', snap);
      return snap;
    }

    case 'queue:reorder': {
      const snap = db.reorderQueue(Number(params.fromIndex), Number(params.toIndex));
      aiDj.invalidateProposalsForEpoch(snap.queueEpoch);
      emitEvent('queue:changed', snap);
      return snap;
    }

    case 'queue:clear': {
      const snap = db.clearQueue();
      aiDj.invalidateProposalsForEpoch(snap.queueEpoch);
      emitEvent('queue:changed', snap);
      return snap;
    }

    case 'queue:setCurrent': {
      const snap = db.setCurrentQueueItem((params.queueItemId as string | null) ?? null);
      aiDj.invalidateProposalsForEpoch(snap.queueEpoch);
      emitEvent('queue:changed', snap);
      return snap;
    }

    // ---- Lyrics 2.0 + True-Sync Engine v1.0 Verbatim Complementation ----
    case 'lyrics:loadForTrack': {
      const track = db.getTrackById(String(params.trackId));
      if (!track) return null;

      const hydrateCached = (parsed: ParsedLyrics | null): ParsedLyrics | null => {
        if (!parsed || !parsed.lines.length) return parsed;
        const fp = computeLyricsFingerprint(parsed.lines);
        const cached = db.getKv<{ map?: Record<string, string> }>(`lyric_trans_v2:${track.trackId}:${fp}`);
        if (cached?.map && Object.keys(cached.map).length > 0) {
          return applyTranslationMap(parsed, cached.map);
        }
        return parsed;
      };

      const parseProviderLyricPayload = (provLrc: ParsedLyrics | null): ParsedLyrics | null => {
        if (!provLrc?.raw) return provLrc && provLrc.lines.length > 0 ? provLrc : null;
        const attachProviderMeta = (parsed: ParsedLyrics) => {
          parsed.sourceLabel = provLrc.sourceLabel;
          if (typeof provLrc.offsetMs === 'number' && provLrc.offsetMs !== 0) {
            parsed.offsetMs = (parsed.offsetMs || 0) + provLrc.offsetMs;
          }
          if (typeof provLrc.audioClipStartMs === 'number' && provLrc.audioClipStartMs > 0) {
            parsed.audioClipStartMs = provLrc.audioClipStartMs;
          }
          if (typeof provLrc.masterShiftMs === 'number' && Number.isFinite(provLrc.masterShiftMs)) {
            parsed.masterShiftMs = provLrc.masterShiftMs;
          }
          if (provLrc.syllableAlignedBy) {
            parsed.syllableAlignedBy = provLrc.syllableAlignedBy;
          }
          return parsed;
        };
        try {
          const bundle = JSON.parse(provLrc.raw) as {
            primary: string;
            translation?: string | null;
            romaji?: string | null;
            hintFormat?: ParsedLyrics['format'];
          };
          const parsed = autoParseLyrics(bundle.primary, {
            translationRaw: bundle.translation,
            romajiRaw: bundle.romaji,
            hintFormat: bundle.hintFormat,
          });
          if (parsed.lines.length > 0) {
            return attachProviderMeta(parsed);
          }
        } catch {
          const parsed = autoParseLyrics(provLrc.raw);
          if (parsed.lines.length > 0) {
            return attachProviderMeta(parsed);
          }
        }
        return null;
      };

      // 0. Instant 0ms hit from True-Sync v2.2 calibrated cache (`syllable_sync_v3:<trackId>`).
      //    Legacy uncalibrated `verbatim_lyrics_v2:*` entries are intentionally bypassed & retired.
      //    For local files, verify `audioContentSig` (size + mtime) still matches disk so replaced audio files auto-invalidate!
      const cachedV3 = db.getKv<SyllableSyncCacheEntry>(`${TRUE_SYNC_CACHE_PREFIX}${track.trackId}`);
      let cachedV3AudioValid = true;
      if (
        cachedV3 &&
        track.filePath &&
        cachedV3.audioContentSig &&
        cachedV3.audioContentSig.startsWith('f:') &&
        fs.existsSync(track.filePath)
      ) {
        try {
          const st = fs.statSync(track.filePath);
          const currentLocalSig = `f:${st.size}:${Math.round(st.mtimeMs)}`;
          if (currentLocalSig !== cachedV3.audioContentSig) {
            cachedV3AudioValid = false;
          }
        } catch {
          // non-fatal stat failure
        }
      }
      if (
        cachedV3 &&
        cachedV3AudioValid &&
        cachedV3.schemaVersion === 3 &&
        cachedV3.alignerVersion === TRUE_SYNC_ALIGNER_VERSION &&
        cachedV3.lyrics?.lines?.length > 0 &&
        hasVerbatimWordLyrics(cachedV3.lyrics)
      ) {
        return hydrateCached({
          ...cachedV3.lyrics,
          masterShiftMs: cachedV3.masterShiftMs ?? cachedV3.lyrics.masterShiftMs ?? 0,
          syllableAlignedBy: cachedV3.syllableAlignedBy ?? cachedV3.lyrics.syllableAlignedBy,
          audioContentSig: cachedV3.audioContentSig ?? cachedV3.lyrics.audioContentSig,
          lyricsHash: cachedV3.lyricsHash ?? cachedV3.lyrics.lyricsHash,
          alignerVersion: cachedV3.alignerVersion,
        });
      }

      if (track.lyricRef && !track.lyricRef.startsWith('provider:') && fs.existsSync(track.lyricRef)) {
        return hydrateCached(loadLyricsFromFile(track.lyricRef));
      }

      if (track.filePath) {
        const sibling = findSidecarLyricFile(track.filePath);
        if (sibling) {
          return hydrateCached(loadLyricsFromFile(sibling));
        }
      }

      // Provider online lyrics (KuGou KRC / NetEase YRC / QQ QRC / Qishui KRC+Words preferred!)
      if (track.source !== 'local') {
        const provLrc = await gateway.fetchLyrics(track.trackId);
        const parsedPrimary = parseProviderLyricPayload(provLrc);
        if (parsedPrimary && parsedPrimary.lines.length > 0) {
          if (hasVerbatimWordLyrics(parsedPrimary)) {
            parsedPrimary.verbatimSource = parsedPrimary.verbatimSource ?? 'native_platform';
            parsedPrimary.syllableAlignedBy = parsedPrimary.syllableAlignedBy ?? 'native_verbatim';
          }
          return hydrateCached(parsedPrimary);
        }

        // Cross-source verbatim complementation (AMLL TTML -> KRC -> YRC -> QRC) before line-only LRCLIB
        // Note: NOT permanently locked into `syllable_sync_v3:` until MasterOffsetCalibrator verifies masterShiftMs!
        try {
          const crossRaw = await gateway.findVerbatimLyricsForTrack({
            title: track.title,
            artist: track.artist,
            album: track.album,
            durationMs: track.durationMs,
            excludeProvider: track.source as ProviderId,
            neteaseId: track.source === 'netease' ? track.nativeId : undefined,
            qqId: track.source === 'qq' ? track.nativeId : undefined,
          });
          const crossParsed = parseProviderLyricPayload(crossRaw);
          if (crossParsed && hasVerbatimWordLyrics(crossParsed)) {
            crossParsed.sourceLabel = crossRaw?.sourceLabel
              ? `跨源真逐字 · ${crossRaw.sourceLabel}`
              : '跨源真逐字歌词';
            crossParsed.verbatimSource = 'cross_source_verbatim';
            if (crossRaw?.syllableAlignedBy) {
              crossParsed.syllableAlignedBy = crossRaw.syllableAlignedBy;
            }
            return hydrateCached(crossParsed);
          }
        } catch {
          // Non-fatal fallback
        }

        // Fallback: auto-match synced lyrics via LRCLIB when providers return empty
        try {
          const fallback = await searchOnlineLyrics(
            track.title,
            track.artist,
            track.durationMs > 0 ? track.durationMs / 1000 : undefined
          );
          if (fallback?.rawLrc) {
            const parsedFallback = autoParseLyrics(fallback.rawLrc);
            if (parsedFallback.lines.length > 0) {
              parsedFallback.sourceLabel = fallback.sourceLabel;
              return hydrateCached(parsedFallback);
            }
          }
        } catch {
          // Graceful degradation if offline
        }
      }
      return null;
    }

    case 'lyrics:upgradeVerbatim': {
      const track = db.getTrackById(String(params.trackId));
      if (!track || !track.title?.trim()) return null;

      const cacheKey = `${TRUE_SYNC_CACHE_PREFIX}${track.trackId}`;
      const existingV3 = db.getKv<SyllableSyncCacheEntry>(cacheKey);
      if (
        existingV3 &&
        existingV3.schemaVersion === 3 &&
        existingV3.alignerVersion === TRUE_SYNC_ALIGNER_VERSION &&
        existingV3.lyrics?.lines?.length > 0 &&
        hasVerbatimWordLyrics(existingV3.lyrics)
      ) {
        return {
          ...existingV3.lyrics,
          masterShiftMs: existingV3.masterShiftMs ?? existingV3.lyrics.masterShiftMs ?? 0,
          syllableAlignedBy: existingV3.syllableAlignedBy ?? existingV3.lyrics.syllableAlignedBy,
          audioContentSig: existingV3.audioContentSig ?? existingV3.lyrics.audioContentSig,
          lyricsHash: existingV3.lyricsHash ?? existingV3.lyrics.lyricsHash,
          alignerVersion: existingV3.alignerVersion,
        };
      }

      const crossRaw = await gateway.findVerbatimLyricsForTrack({
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationMs: track.durationMs,
        neteaseId: track.source === 'netease' ? track.nativeId : undefined,
        qqId: track.source === 'qq' ? track.nativeId : undefined,
      });
      if (!crossRaw?.raw) return null;

      let parsed: ParsedLyrics | null = null;
      try {
        const bundle = JSON.parse(crossRaw.raw) as {
          primary: string;
          translation?: string | null;
          romaji?: string | null;
          hintFormat?: ParsedLyrics['format'];
        };
        parsed = autoParseLyrics(bundle.primary, {
          translationRaw: bundle.translation,
          romajiRaw: bundle.romaji,
          hintFormat: bundle.hintFormat,
        });
      } catch {
        parsed = autoParseLyrics(crossRaw.raw);
      }

      if (!parsed || !hasVerbatimWordLyrics(parsed)) return null;
      if (typeof crossRaw.offsetMs === 'number' && crossRaw.offsetMs !== 0) {
        parsed.offsetMs = (parsed.offsetMs || 0) + crossRaw.offsetMs;
      }
      if (typeof crossRaw.audioClipStartMs === 'number' && crossRaw.audioClipStartMs > 0) {
        parsed.audioClipStartMs = crossRaw.audioClipStartMs;
      }
      parsed.sourceLabel = crossRaw.sourceLabel
        ? `跨源真逐字 · ${crossRaw.sourceLabel}`
        : '跨源真逐字歌词';
      parsed.verbatimSource = 'cross_source_verbatim';
      if (crossRaw.syllableAlignedBy) {
        parsed.syllableAlignedBy = crossRaw.syllableAlignedBy;
      }
      const fp = computeLyricsFingerprint(parsed.lines);
      const cachedTrans = db.getKv<{ map?: Record<string, string> }>(`lyric_trans_v2:${track.trackId}:${fp}`);
      return cachedTrans?.map ? applyTranslationMap(parsed, cachedTrans.map) : parsed;
    }

    case 'lyrics:saveCalibratedCache': {
      const trackId = String(params.trackId ?? '').trim();
      const rawLyrics = params.lyrics as ParsedLyrics | undefined;
      if (!trackId || !rawLyrics || !Array.isArray(rawLyrics.lines) || rawLyrics.lines.length === 0) {
        return { saved: false };
      }
      const masterShiftMs = Number.isFinite(Number(params.masterShiftMs))
        ? Math.round(Number(params.masterShiftMs))
        : Math.round(Number(rawLyrics.masterShiftMs ?? 0));
      const alignerVersion = String(params.alignerVersion || rawLyrics.alignerVersion || TRUE_SYNC_ALIGNER_VERSION);
      const lyricsHash = String(params.lyricsHash || rawLyrics.lyricsHash || computeLyricsStructureHash(rawLyrics));
      const audioContentSig =
        typeof params.audioContentSig === 'string' && params.audioContentSig
          ? params.audioContentSig
          : rawLyrics.audioContentSig;
      const syllableAlignedBy = rawLyrics.syllableAlignedBy ?? 'cross_source_calibrated';
      const normalizedLyrics: ParsedLyrics = {
        ...rawLyrics,
        masterShiftMs,
        syllableAlignedBy,
        alignerVersion,
        audioContentSig,
        lyricsHash,
      };
      const entry: SyllableSyncCacheEntry = {
        schemaVersion: 3,
        alignerVersion,
        audioContentSig,
        lyricsHash,
        masterShiftMs,
        syllableAlignedBy,
        savedAt: new Date().toISOString(),
        lyrics: normalizedLyrics,
      };
      db.setKv(`${TRUE_SYNC_CACHE_PREFIX}${trackId}`, entry);
      return { saved: true };
    }

    case 'lyrics:clearCalibratedCache': {
      const trackId = String(params.trackId ?? '').trim();
      if (!trackId) return { cleared: false };
      db.setKv(`${TRUE_SYNC_CACHE_PREFIX}${trackId}`, null);
      return { cleared: true };
    }

    case 'lyrics:alignWithCtc': {
      if (!ctcModelManager) {
        return { ok: false, engine: 'unavailable', reason: 'core_not_initialized' };
      }
      const lyrics = params.lyrics as ParsedLyrics | undefined;
      const rawLeft = params.pcmLeft as Float32Array | number[] | undefined;
      if (!lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0 || !rawLeft || rawLeft.length < 1600) {
        return { ok: false, engine: 'unavailable', reason: 'invalid_ctc_input' };
      }
      const pcmLeft = rawLeft instanceof Float32Array ? rawLeft : new Float32Array(rawLeft);
      const rawRight = params.pcmRight as Float32Array | number[] | null | undefined;
      const pcmRight =
        rawRight && rawRight.length > 0
          ? rawRight instanceof Float32Array
            ? rawRight
            : new Float32Array(rawRight)
          : null;
      const sampleRate = Number(params.sampleRate) || 16000;
      const maxAudioMs =
        typeof params.maxAudioMs === 'number' && params.maxAudioMs > 0 ? params.maxAudioMs : undefined;
      const aligned = await ctcModelManager.alignWithOnnxCtc({
        lyrics,
        pcmLeft,
        pcmRight,
        sampleRate,
        maxAudioMs,
      });
      if (aligned.ok && aligned.lyrics && !maxAudioMs && params.trackId) {
        // Persist completed full-track CTC alignment directly into `syllable_sync_v3:<trackId>`
        await handleRpc('lyrics:saveCalibratedCache', {
          trackId: String(params.trackId),
          lyrics: aligned.lyrics,
          masterShiftMs: aligned.lyrics.masterShiftMs ?? 0,
          alignerVersion: TRUE_SYNC_ALIGNER_VERSION,
        });
      }
      return aligned;
    }

    case 'trueSync:getModelStatus': {
      if (!ctcModelManager) {
        return {
          installed: false,
          ready: false,
          runtimeAvailable: false,
          runtimeKind: 'none',
          modelId: 'aurune-ctc-bilingual-int8-v2',
          modelDir: '',
          modelPath: '',
        };
      }
      return ctcModelManager.getStatus();
    }

    case 'trueSync:downloadModel': {
      if (!ctcModelManager) throw new Error('Core service not initialized');
      return ctcModelManager.downloadModel();
    }

    case 'trueSync:removeModel': {
      if (!ctcModelManager) throw new Error('Core service not initialized');
      return ctcModelManager.removeModel();
    }

    case 'lyrics:translateTrack': {
      const trackId = String(params.trackId ?? '');
      const force = Boolean(params.force);
      const track = db.getTrackById(trackId);
      if (!track) {
        return { translated: false, lyrics: null, source: 'none', count: 0, message: '曲目不存在' };
      }

      const loaded = (await handleRpc('lyrics:loadForTrack', { trackId })) as ParsedLyrics | null;
      if (!loaded || !loaded.lines.length) {
        return { translated: false, lyrics: loaded, source: 'none', count: 0, message: '当前曲目暂无可翻译的歌词' };
      }

      const fp = computeLyricsFingerprint(loaded.lines);
      const cacheKey = `lyric_trans_v2:${track.trackId}:${fp}`;
      if (!force) {
        const cached = db.getKv<{ map?: Record<string, string>; source?: string }>(cacheKey);
        if (cached?.map && Object.keys(cached.map).length > 0) {
          const applied = applyTranslationMap(loaded, cached.map);
          if (!needsChineseTranslation(applied.lines)) {
            return {
              translated: true,
              lyrics: applied,
              source: cached.source || 'cache',
              count: Object.keys(cached.map).length,
              cached: true,
              message: '已从本地缓存恢复中文翻译',
            };
          }
        }
        if (!needsChineseTranslation(loaded.lines)) {
          const existingCount = loaded.lines.filter((l) => Boolean(l.translation?.trim())).length;
          return {
            translated: existingCount > 0,
            lyrics: loaded,
            source: existingCount > 0 ? 'existing' : 'chinese_native',
            count: existingCount,
            cached: existingCount > 0,
            message: existingCount > 0 ? '已加载双语歌词翻译' : '当前歌词已为中文，无需翻译',
          };
        }
      }

      const res = await translateLyricsToChinese(
        loaded,
        {
          title: track.title,
          artist: track.artist,
          durationSec: track.durationMs > 0 ? track.durationMs / 1000 : undefined,
        },
        { force }
      );

      if (res.translatedCount > 0 && Object.keys(res.translationMap).length > 0) {
        db.setKv(cacheKey, {
          map: res.translationMap,
          source: res.source,
          updatedAt: Date.now(),
        });
      }

      const sourceLabel =
        res.source === 'netease_tlyric'
          ? '官方双语译文'
          : res.source === 'hybrid'
            ? '官方译文 + 智能补译'
            : res.source === 'auto_mt'
              ? '智能中文翻译'
              : res.source === 'existing'
                ? '内置译文'
                : '';

      return {
        translated: res.translatedCount > 0,
        lyrics: res.lyrics,
        source: res.source,
        count: res.translatedCount,
        cached: false,
        message:
          res.translatedCount > 0
            ? `已加载歌词翻译（${sourceLabel} · ${res.translatedCount} 句）`
            : res.source === 'chinese_native'
              ? '当前歌词已为中文'
              : '暂未获取到在线翻译，请稍后重试',
      };
    }

    case 'lyrics:searchOnlineAndSave': {
      const track = db.getTrackById(String(params.trackId));
      if (!track) {
        return { saved: false, lyrics: null, message: '曲目不存在' };
      }
      const queryTitle = params.query ? String(params.query) : track.title;
      const found = await searchOnlineLyrics(
        queryTitle,
        track.artist,
        track.durationMs > 0 ? track.durationMs / 1000 : undefined
      );
      if (!found) {
        return { saved: false, lyrics: null, message: '未在线匹配到可用歌词，可调整关键词重试' };
      }

      let savedPath: string;
      if (track.filePath && fs.existsSync(path.dirname(track.filePath))) {
        savedPath = track.filePath.replace(/\.[^.]+$/, '.lrc');
      } else {
        const lyricDir = path.join(userDataDir, 'lyrics');
        fs.mkdirSync(lyricDir, { recursive: true });
        savedPath = path.join(lyricDir, `${track.trackId.replace(/[^a-zA-Z0-9_-]/g, '_')}.lrc`);
      }

      fs.writeFileSync(savedPath, found.rawLrc, 'utf8');
      db.updateTrackMetadata(track.trackId, { lyricRef: savedPath });
      // Invalidate any prior `syllable_sync_v3:<trackId>` entry so the newly saved lyrics take immediate effect
      db.setKv(`${TRUE_SYNC_CACHE_PREFIX}${track.trackId}`, null);
      const parsed = autoParseLyrics(found.rawLrc);
      parsed.sourceLabel = found.sourceLabel;
      return { saved: true, lyrics: parsed, savedPath, message: `已保存歌词至 ${path.basename(savedPath)}` };
    }

    case 'lyrics:getTrackPrefs':
      return db.getTrackLyricPrefs(String(params.trackId));

    case 'lyrics:saveTrackPrefs':
      return db.saveTrackLyricPrefs(String(params.trackId), {
        offsetMs: Number(params.offsetMs ?? 0),
        preferredSource:
          params.preferredSource !== undefined
            ? (params.preferredSource as string | null)
            : undefined,
      });

    // ---- AI Mood Theme (T1.4) ----
    case 'theme:getForTrack':
      return db.getTrackTheme(String(params.trackId));

    case 'theme:generateForTrack': {
      const trackId = String(params.trackId);
      const force = Boolean(params.force);
      const fallbackAccentHex =
        typeof params.fallbackAccent === 'string'
          ? params.fallbackAccent
          : typeof params.fallbackAccentHex === 'string'
            ? params.fallbackAccentHex
            : null;
      const lyricSampleOverride =
        typeof params.lyricSample === 'string' ? params.lyricSample : undefined;

      if (!force) {
        const cached = db.getTrackTheme(trackId);
        if (cached) return cached;
      }

      const track = db.getTrackById(trackId);
      if (!track) return null;

      let lyricSample = lyricSampleOverride;
      if (!lyricSample) {
        const loaded = (await handleRpc('lyrics:loadForTrack', { trackId })) as ParsedLyrics | null;
        if (loaded?.lines?.length) {
          lyricSample = loaded.lines
            .slice(0, 14)
            .map((l) => l.text)
            .join('\n');
        }
      }

      const settings = db.getSettings();
      const apiKey = await callMain<string | null>('vault:getAiKey');
      const generated = await generateTrackMoodTheme({
        track,
        lyricSample,
        config: settings.ai,
        apiKey,
        fallbackAccentHex,
      });
      return db.saveTrackTheme(generated);
    }

    // ---- Wallpaper Engine ----
    case 'wallpaperEngine:scan': {
      const customRoot = params.customRoot ? String(params.customRoot) : undefined;
      const settings = db.getSettings();
      const res = scanWallpaperEngineProjects(customRoot || settings.desktop.wallpaperEnginePath || undefined);
      // Security: allowlist ONLY discovered validated Wallpaper Engine media files (never entire arbitrary directory!)
      const validatedMediaPaths = res.items.flatMap((item) =>
        [item.filePath, item.previewPath].filter((p): p is string => Boolean(p))
      );
      if (validatedMediaPaths.length > 0) {
        await allowPathsInProtocol(validatedMediaPaths, false);
      }
      return res;
    }

    // ---- Providers (M3) ----
    case 'provider:getAccounts':
      return gateway.getAllAccountStatuses();

    case 'provider:checkSession':
      return gateway.checkSession(params.provider as ProviderId);

    case 'provider:syncPlaylists': {
      const result = await gateway.syncPlaylists(params.provider as ProviderId);
      const allTracks = db.listTracks().tracks;
      searchIndex.indexTracks(allTracks);
      enqueueAcousticAnalysis();
      emitEvent('library:changed', { provider: params.provider });
      // Immediately cache first-screen synced remote album covers so login auto-sync displays covers right away,
      // then continue background caching up to 500 covers for CORS-free 3D Vinyl & Relief!
      try {
        const firstBatch = await scanner.cacheRemoteTrackCovers(24, {
          resolveNavidromeCoverUrl: (cid) => gateway.resolveNavidromeCoverArtUrl(cid, 600),
        });
        if (firstBatch.cached > 0) {
          await allowPathsInProtocol(firstBatch.coverPaths);
          emitEvent('library:changed', { coversCached: firstBatch.cached });
        }
      } catch {
        // non-fatal
      }
      void scanner
        .cacheRemoteTrackCovers(500, {
          resolveNavidromeCoverUrl: (cid) => gateway.resolveNavidromeCoverArtUrl(cid, 600),
        })
        .then(async (rep) => {
          if (rep.cached > 0) {
            await allowPathsInProtocol(rep.coverPaths);
            emitEvent('library:changed', { coversCached: rep.cached });
          }
        });
      return result;
    }

    case 'provider:search':
      return gateway.search(
        String(params.query || ''),
        Array.isArray(params.providers) ? (params.providers as ProviderId[]) : undefined
      );

    case 'provider:resolveStream': {
      const settings = db.getSettings();
      const skipSilentFallback = Boolean((params.options as { skipSilentFallback?: boolean } | undefined)?.skipSilentFallback);
      return gateway.resolveStream(String(params.trackId), {
        preferLocalLossless: settings.desktop.preferredLocalLossless,
        crossSourceFallback: skipSilentFallback ? false : settings.desktop.crossSourceFallbackEnabled === true,
        preferredQuality: settings.audio.streamQuality ?? 'max',
      });
    }

    case 'provider:findPlayableAlternatives':
      return gateway.findPlayableAlternatives(String(params.trackId));

    case 'provider:getDailyRecommendations': {
      const opts = (params.options as { forceRefresh?: boolean; seed?: number } | undefined) ?? {};
      const dateKey = getLocalDateKey();
      const seed = normalizeDailySeed(opts.seed);
      const cacheKey = `daily_recommendations_v1:${dateKey}:${seed}`;
      if (!opts.forceRefresh) {
        const cached = db.getKv<DailyRecommendationsResult>(cacheKey);
        if (cached && cached.dateKey === dateKey && Array.isArray(cached.items) && cached.items.length > 0) {
          // If the cached slate was built while offline (no online sources) yet the user has logged-in online
          // providers, expire it after 5 minutes so reconnecting to Wi-Fi / restarting heals automatically!
          const generatedMs = Date.parse(cached.generatedAt || '');
          const hasCachedOnlineSource = (cached.sourcesUsed ?? []).some((s) => s !== '港湾曲库');
          const offlineDegradedStale =
            !hasCachedOnlineSource &&
            (!Number.isFinite(generatedMs) || Date.now() - generatedMs > 5 * 60_000) &&
            (await gateway.hasAnyLoggedInOnlineProvider());
          if (!offlineDegradedStale) {
            // Re-hydrate live DB track records: strictly drop corrupted, purged, or soft-deleted entries (zero ghosts!)
            const liveItems = cached.items
              .map((item) => {
                const tid = item?.track?.trackId;
                if (typeof tid !== 'string' || !tid) return null;
                const live = db.getTrackById(tid);
                if (!live || live.deletedAt) return null;
                return {
                  ...item,
                  track: live,
                  isDiscovery: live.isFavorite ? false : item.isDiscovery,
                };
              })
              .filter((x): x is NonNullable<typeof x> => Boolean(x));
            const minSurvive = Math.min(5, cached.items.length);
            if (liveItems.length >= minSurvive) {
              return { ...cached, items: liveItems };
            }
          }
        }
      }
      const libraryTracks = db.listTracks().tracks;
      const recentTracks = db.getRecentTracks(40);
      const epochSigBefore = gateway.getAccountEpochSignature();
      const result = await gateway.fetchDailyRecommendations({
        libraryTracks,
        recentTrackIds: recentTracks.map((t) => t.trackId),
        dateKey,
        seed,
        limit: 20,
      });
      // Do not persist stale daily KV cache if any account logged out / switched while network fetch was in-flight!
      if (result.items.length > 0 && gateway.getAccountEpochSignature() === epochSigBefore) {
        db.setKv(cacheKey, result);
        // Prune previous-day & superseded daily cache entries so SQLite app_kv never grows unbounded
        db.deleteKvByPrefix('daily_recommendations_v1:', cacheKey);
        db.pruneStaleEphemeralTracks(
          result.items.map((item) => item.track.trackId),
          120
        );
      }
      return result;
    }

    case 'provider:logout': {
      const res = await gateway.logout(params.provider as ProviderId);
      emitEvent('library:changed', { provider: params.provider, loggedOut: true });
      emitEvent('queue:changed', db.getQueueSnapshot());
      return res;
    }

    // ---- AI DJ 2.0 (M4) ----
    case 'ai:requestProposal': {
      const settings = db.getSettings();
      const apiKey = await callMain<string | null>('vault:getAiKey');
      const proposal = await aiDj.createProposal({
        prompt: String(params.prompt || ''),
        currentTrackId: (params.currentTrackId as string | null) ?? null,
        expectedQueueEpoch: Number(params.queueEpoch ?? db.getQueueEpoch()),
        config: settings.ai,
        apiKey,
      });
      return proposal;
    }

    case 'ai:applyProposal': {
      const res = aiDj.applyProposal(
        String(params.proposalId),
        Array.isArray(params.selectedTrackIds) ? (params.selectedTrackIds as string[]) : [],
        Number(params.expectedQueueEpoch)
      );
      if (res.applied) emitEvent('queue:changed', res.queue);
      return res;
    }

    case 'ai:undoProposal': {
      const res = aiDj.undoProposal(String(params.proposalId));
      emitEvent('queue:changed', res.queue);
      return res;
    }

    case 'ai:invalidateProposals': {
      aiDj.invalidateProposalsForEpoch(Number(params.newQueueEpoch));
      return true;
    }

    // ---- Sprint 2 (T2.1 / T2.3 / T2.4): Beat/Key Analysis, Pitch Shift & Hi-Fi Source ----
    case 'analysis:getBeatGrid':
      return db.getTrackBeatGrid(String(params.trackId));

    case 'analysis:requestTrack': {
      const trackId = String(params.trackId);
      const force = Boolean(params.force);
      const priority =
        params.priority === 'transition' || params.priority === 'on_screen' || params.priority === 'background'
          ? params.priority
          : 'on_screen';
      const playbackEpoch =
        typeof params.playbackEpoch === 'number' ? params.playbackEpoch : undefined;
      const deadlineMs =
        typeof params.deadlineMs === 'number' ? params.deadlineMs : undefined;

      if (playbackEpoch !== undefined) {
        analysisScheduler.updatePlaybackEpoch(playbackEpoch);
      }

      if (!force) {
        const cached = db.getTrackBeatGrid(trackId);
        if (cached) return cached;
      }

      const track = db.getTrackById(trackId);
      if (!track) return null;

      if (track.filePath && fs.existsSync(track.filePath)) {
        const settings = db.getSettings();
        const grid = await analysisScheduler.schedule({
          trackId,
          filePath: track.filePath,
          kind: 'beats_and_key',
          priority,
          playbackEpoch,
          deadlineMs,
          ffmpegPath: null,
        });
        if (grid) {
          db.upsertTrackBeatGrid(grid);
          emitEvent('analysis:beatGridReady', grid);
          return grid;
        }
        return null;
      }

      // Deterministic lightweight fallback for remote streams without local file
      const profile = db.getAcousticProfile(trackId);
      const bpm = Math.max(68, Math.min(168, Math.round(profile?.bpm || 104)));
      const durSec = Math.max(15, (track.durationMs || 180_000) / 1000);
      const interval = 60 / bpm;
      const beats: number[] = [];
      const downbeats: number[] = [];
      for (let t = 0.25, idx = 0; t < durSec; t += interval, idx++) {
        const rounded = Math.round(t * 1000) / 1000;
        beats.push(rounded);
        if (idx % 4 === 0) downbeats.push(rounded);
      }
      const fallbackGrid = {
        trackId,
        bpm,
        confidence: 0.42,
        beats,
        downbeats,
        drumOnsets: beats.slice(0, 600),
        outroSlopeDbPerSec: -1.1,
        introSilenceSec: 0.25,
        chromaProfile: Array.from({ length: 12 }, (_, i) => (i === 0 ? 1 : 0.25)),
        musicalKey: 'A minor',
        camelotKey: '8A',
        decoderUsed: 'heuristic' as const,
        engineUsed: 'ts_spectral_flux' as const,
        analyzedAt: new Date().toISOString(),
      };
      db.upsertTrackBeatGrid(fallbackGrid);
      emitEvent('analysis:beatGridReady', fallbackGrid);
      return fallbackGrid;
    }

    case 'analysis:getStatus': {
      return analysisScheduler.buildRuntimeStatus(null);
    }

    case 'analysis:setFfmpegPath': {
      const ffmpegPath = String(params.ffmpegPath || '').trim();
      if (ffmpegPath) {
        throw new Error('安全策略拦截：不允许指定任意 FFmpeg 可执行文件路径，仅支持系统默认自动探测');
      }
      const cur = db.getSettings();
      db.updateSettings({
        audio: {
          ...cur.audio,
          ffmpegPath: '',
        },
      });
      probeFfmpeg(null, true);
      return analysisScheduler.buildRuntimeStatus(null);
    }

    case 'analysis:verifyOrInstallModel': {
      const modelId = String(params.modelId) as 'beat_key_onnx' | 'demucs_stem_onnx';
      const localModelPath = typeof params.localModelPath === 'string' ? params.localModelPath : '';
      const mgr = analysisScheduler.getModelManager();
      const settings = db.getSettings();
      if (!mgr) {
        return {
          ok: false,
          message: '模型目录未初始化',
          status: analysisScheduler.buildRuntimeStatus(settings.audio.ffmpegPath || null),
        };
      }
      if (!localModelPath) {
        return {
          ok: false,
          message: '请选择本地 .onnx 模型文件进行 SHA-256 校验与安装',
          status: analysisScheduler.buildRuntimeStatus(settings.audio.ffmpegPath || null),
        };
      }
      const res = mgr.verifyAndInstallLocalModel(modelId, localModelPath);
      return {
        ok: res.ok,
        message: res.message,
        status: analysisScheduler.buildRuntimeStatus(settings.audio.ffmpegPath || null),
      };
    }

    case 'analysis:removeModel': {
      const modelId = String(params.modelId) as 'beat_key_onnx' | 'demucs_stem_onnx';
      analysisScheduler.getModelManager()?.removeModel(modelId);
      return analysisScheduler.buildRuntimeStatus(null);
    }

    case 'analysis:renderPitchShift': {
      const trackId = String(params.trackId);
      const semitones = Math.max(-6, Math.min(6, Math.round(Number(params.semitones || 0))));
      if (semitones === 0) {
        return { ok: true, method: 'webaudio_fallback' as const, message: '原调无需重采样' };
      }
      const track = db.getTrackById(trackId);
      if (!track?.filePath || !fs.existsSync(track.filePath)) {
        return {
          ok: false,
          method: 'webaudio_fallback' as const,
          message: '在线曲目或缺失本地文件，将使用实时前端变调兜底',
        };
      }
      const pitchCacheDir = path.join(userDataDir, 'pitch-cache');
      const res = await renderPitchShiftedWavWithFfmpeg({
        inputPath: track.filePath,
        semitones,
        cacheDir: pitchCacheDir,
        ffmpegPath: null,
      });
      if (res.ok && res.outputPath) {
        await allowPathsInProtocol([res.outputPath]);
        return {
          ok: true,
          outputPath: res.outputPath,
          method: 'ffmpeg_rubberband' as const,
          message: `FFmpeg librubberband ${semitones > 0 ? `+${semitones}` : semitones} 半音渲染完成`,
        };
      }
      return {
        ok: false,
        method: 'webaudio_fallback' as const,
        message: res.message || 'FFmpeg 变调不可用，回退至前端实时变调',
      };
    }

    case 'hifi:resolveTrackSource': {
      const trackId = String(params.trackId);
      const track = db.getTrackById(trackId);
      if (!track) return { ok: false, error: '曲目不存在' };
      if (track.filePath && fs.existsSync(track.filePath)) {
        return { ok: true, sourcePathOrUrl: track.filePath };
      }
      const settings = db.getSettings();
      const resolved = await gateway.resolveStream(trackId, {
        preferLocalLossless: settings.desktop.preferredLocalLossless,
        crossSourceFallback: false,
        preferredQuality: settings.audio.streamQuality ?? 'max',
      });
      if (resolved.url?.startsWith('local-priority://')) {
        const localId = resolved.url.replace('local-priority://', '');
        const localTrack = db.getTrackById(localId);
        if (localTrack?.filePath && fs.existsSync(localTrack.filePath)) {
          return { ok: true, sourcePathOrUrl: localTrack.filePath };
        }
      }
      if (resolved.url && /^https?:\/\//i.test(resolved.url)) {
        return { ok: true, sourcePathOrUrl: resolved.url };
      }
      return { ok: false, error: resolved.reason || '该曲目无法获取 Hi-Fi 音频流' };
    }

    // ---- Sprint 3 (T3.2 / T3.3): Video Export Track Payload & Open Stage Gateway ----
    case 'videoExport:getTrackPayload': {
      const trackId = String(params.trackId || '');
      const track = trackId ? db.getTrackById(trackId) : null;
      const loadedLyrics = track ? ((await handleRpc('lyrics:loadForTrack', { trackId: track.trackId })) as ParsedLyrics | null) : null;
      const curSettings = db.getSettings();
      const trackPref = track ? db.getTrackLyricPrefs(track.trackId) : null;
      const lyricOffsetMs = computeEffectiveLyricOffsetMs(
        loadedLyrics,
        (curSettings.visual.lyricOffsetMs ?? 0) + (trackPref?.offsetMs ?? 0)
      );
      return {
        title: track?.title || 'Aurune',
        artist: track?.artist || 'Aurune',
        album: track?.album || '3D Spatial',
        filePath: track?.filePath && fs.existsSync(track.filePath) ? track.filePath : null,
        coverPath:
          track?.coverCacheKey && !track.coverCacheKey.startsWith('http') && fs.existsSync(track.coverCacheKey)
            ? track.coverCacheKey
            : null,
        coverUrl:
          track?.coverCacheKey && /^https?:\/\//i.test(track.coverCacheKey)
            ? track.coverCacheKey
            : null,
        lyricOffsetMs,
        lines: (loadedLyrics?.lines ?? []).map((l) => ({
          startMs: l.startMs,
          endMs: l.endMs,
          text: l.text,
          translation: l.translation,
          isChorus: l.isChorus,
        })),
      };
    }

    case 'stageGateway:getStatus': {
      return stageServer.getStatus();
    }

    case 'stageGateway:configure': {
      const cur = db.getSettings();
      const base: StageGatewaySettings = cur.desktop.stageGateway ?? {
        enabled: false,
        port: 19735,
        allowLanRemote: false,
        autoEcoOnObsConnect: true,
      };
      const patch = (params.patch as Partial<StageGatewaySettings>) ?? {};
      const nextCfg: StageGatewaySettings = {
        enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : base.enabled,
        port: patch.port !== undefined ? Number(patch.port) : base.port,
        allowLanRemote:
          patch.allowLanRemote !== undefined ? Boolean(patch.allowLanRemote) : base.allowLanRemote,
        autoEcoOnObsConnect:
          patch.autoEcoOnObsConnect !== undefined
            ? Boolean(patch.autoEcoOnObsConnect)
            : base.autoEcoOnObsConnect,
      };
      db.updateSettings({
        desktop: {
          ...cur.desktop,
          stageGateway: nextCfg,
        },
      });
      return stageServer.configure(nextCfg);
    }

    case 'stageGateway:publishState': {
      const state = params.state as StageLiveStatePayload | undefined;
      if (state) stageServer.publishState(state);
      return true;
    }

    case 'stageGateway:rotateCode': {
      return stageServer.rotateCode();
    }

    // ---- Sprint 4 (v2.0.0): Diagnostics, Navidrome NAS, Song Notes, Wrapped, Batch Enrich & Cloud Sync ----

    case 'track:getLocalFilePath': {
      const track = db.getTrackById(String(params.trackId || ''));
      return {
        filePath: track?.filePath && fs.existsSync(track.filePath) ? track.filePath : null,
      };
    }

    case 'provider:runDiagnostics': {
      return gateway.runDiagnostics();
    }

    case 'provider:getCooldowns': {
      return gateway.getCooldownStatuses();
    }

    case 'navidrome:getStatus': {
      return gateway.inspectNavidromeConnection();
    }

    case 'navidrome:configure': {
      const cfg = (params.config as NavidromeServerConfig) ?? { serverUrl: '', username: '' };
      const existing = await callMain<ProviderCredential | null>('vault:getProvider', {
        provider: 'navidrome',
      });
      const secret = cfg.password && cfg.password.length > 0 ? cfg.password : existing?.secret || '';
      if (!cfg.serverUrl?.trim() || !cfg.username?.trim() || !secret) {
        return {
          configured: false,
          connected: false,
          serverUrl: cfg.serverUrl || '',
          username: cfg.username || '',
          serverName: cfg.serverName || 'Navidrome NAS',
          serverVersion: null,
          openSubsonic: false,
          extensions: [],
          lastError: '请完整填写服务器地址、用户名与密码',
        };
      }
      const cred: ProviderCredential = {
        provider: 'navidrome',
        cookieHeader: '',
        userId: cfg.username.trim(),
        serverUrl: cfg.serverUrl.trim(),
        username: cfg.username.trim(),
        secret,
        serverName: cfg.serverName?.trim() || 'Navidrome NAS',
        updatedAt: new Date().toISOString(),
      };
      await callMain<void>('vault:saveProvider', { cred });
      return gateway.inspectNavidromeConnection();
    }

    case 'navidrome:sync': {
      const result = await gateway.syncPlaylists('navidrome');
      const allTracks = db.listTracks().tracks;
      searchIndex.indexTracks(allTracks);
      enqueueAcousticAnalysis();
      emitEvent('library:changed', { provider: 'navidrome' });
      void scanner
        .cacheRemoteTrackCovers(80, {
          resolveNavidromeCoverUrl: (cid) => gateway.resolveNavidromeCoverArtUrl(cid, 600),
        })
        .then(async (rep) => {
          if (rep.cached > 0) {
            await allowPathsInProtocol(rep.coverPaths);
            emitEvent('library:changed', { coversCached: rep.cached });
          }
        });
      const status = await gateway.inspectNavidromeConnection();
      return {
        playlists: result.playlists,
        trackCount: result.trackCount,
        status,
      };
    }

    case 'navidrome:disconnect': {
      const purged = await gateway.logout('navidrome');
      emitEvent('library:changed', { provider: 'navidrome', loggedOut: true });
      emitEvent('queue:changed', db.getQueueSnapshot());
      return {
        purgedPlaylists: purged.purgedPlaylists,
        purgedTracks: purged.purgedTracks,
      };
    }

    case 'notes:list': {
      const trackId = typeof params.trackId === 'string' && params.trackId ? params.trackId : undefined;
      return db.listSongNotes(trackId);
    }

    case 'notes:add': {
      return db.addSongNote({
        trackId: String(params.trackId || ''),
        timestampSec: Number(params.timestampSec || 0),
        lyricExcerpt: String(params.lyricExcerpt || ''),
        content: String(params.content || ''),
        moodTag: params.moodTag ? String(params.moodTag) : null,
      });
    }

    case 'notes:update': {
      return db.updateSongNote(String(params.noteId || ''), {
        content: params.content !== undefined ? String(params.content) : undefined,
        moodTag: params.moodTag !== undefined ? (params.moodTag ? String(params.moodTag) : null) : undefined,
      });
    }

    case 'notes:delete': {
      db.deleteSongNote(String(params.noteId || ''));
      return true;
    }

    case 'notes:exportMarkdown': {
      const trackId = typeof params.trackId === 'string' && params.trackId ? params.trackId : undefined;
      return { markdown: db.exportSongNotesMarkdown(trackId) };
    }

    case 'wrapped:getSummary': {
      const period = (params.period as WrappedPeriod) || 'month';
      return db.getHarborWrappedSummary(period);
    }

    case 'batchEnrich:preview': {
      const localTracks = db.listTracks().tracks.filter((t) => t.source === 'local' && t.playability === 'playable');
      const beatGrids = db.listAllTrackBeatGrids();
      let missingCovers = 0;
      let missingLyrics = 0;
      let missingBeatGrid = 0;
      for (const t of localTracks) {
        if (!t.coverCacheKey || (!t.coverCacheKey.startsWith('http') && !fs.existsSync(t.coverCacheKey))) {
          missingCovers += 1;
        }
        if (!t.lyricRef || !fs.existsSync(t.lyricRef)) {
          missingLyrics += 1;
        }
        if (!beatGrids.has(t.trackId)) {
          missingBeatGrid += 1;
        }
      }
      return {
        totalLocalTracks: localTracks.length,
        missingCovers,
        missingLyrics,
        missingBeatGrid,
      };
    }

    case 'batchEnrich:cancel': {
      batchEnrichCancelled = true;
      return { cancelled: true };
    }

    case 'batchEnrich:start': {
      const opts = (params.options as BatchEnrichOptions) ?? {
        fillCovers: true,
        fillLyrics: true,
        fillAcousticAndBeat: true,
      };
      if (batchEnrichActive) {
        return {
          jobId: 'enrich_busy',
          running: true,
          cancelled: false,
          done: false,
          processed: 0,
          total: 0,
          coversFilled: 0,
          lyricsFilled: 0,
          beatsFilled: 0,
          message: '批量洗库任务正在运行中',
        } satisfies BatchEnrichProgress;
      }

      const localTracks = db
        .listTracks()
        .tracks.filter((t) => t.source === 'local' && t.playability === 'playable');
      const beatGrids = db.listAllTrackBeatGrids();
      const candidates = localTracks
        .filter((t) => {
          const needCover =
            opts.fillCovers &&
            (!t.coverCacheKey || (!t.coverCacheKey.startsWith('http') && !fs.existsSync(t.coverCacheKey)));
          const needLyrics = opts.fillLyrics && (!t.lyricRef || !fs.existsSync(t.lyricRef));
          const needBeat = opts.fillAcousticAndBeat && !beatGrids.has(t.trackId);
          return needCover || needLyrics || needBeat;
        })
        .slice(0, Math.max(1, Math.min(200, opts.maxTracks ?? 80)));

      const jobId = `enrich_${Date.now()}`;
      batchEnrichActive = true;
      batchEnrichCancelled = false;

      const initial: BatchEnrichProgress = {
        jobId,
        running: candidates.length > 0,
        cancelled: false,
        done: candidates.length === 0,
        processed: 0,
        total: candidates.length,
        coversFilled: 0,
        lyricsFilled: 0,
        beatsFilled: 0,
        message: candidates.length === 0 ? '曲库资料已全部齐备，无需补全' : `准备整备 ${candidates.length} 首本地曲目…`,
      };

      if (candidates.length === 0) {
        batchEnrichActive = false;
        emitEvent('library:enrichProgress', initial);
        return initial;
      }

      void (async () => {
        const progress: BatchEnrichProgress = { ...initial };
        const settings = db.getSettings();
        try {
          for (const t of candidates) {
            if (batchEnrichCancelled) {
              progress.cancelled = true;
              progress.running = false;
              progress.done = true;
              progress.message = `已安全中止（已完成 ${progress.processed}/${progress.total} 首）`;
              emitEvent('library:enrichProgress', { ...progress });
              break;
            }

            progress.currentTrackTitle = t.title;
            emitEvent('library:enrichProgress', { ...progress });

            // 1. Missing cover extraction
            if (
              opts.fillCovers &&
              (!t.coverCacheKey || (!t.coverCacheKey.startsWith('http') && !fs.existsSync(t.coverCacheKey)))
            ) {
              try {
                const updated = await scanner.ensureTrackCover(t.trackId, {
                  resolveNavidromeCoverUrl: (cid) => gateway.resolveNavidromeCoverArtUrl(cid, 600),
                });
                if (updated?.coverCacheKey) {
                  await allowPathsInProtocol([updated.coverCacheKey]);
                  progress.coversFilled += 1;
                }
              } catch {
                // non-fatal
              }
            }

            // 2. Missing synced lyrics online fetch
            if (opts.fillLyrics && (!t.lyricRef || !fs.existsSync(t.lyricRef))) {
              try {
                const found = await searchOnlineLyrics(
                  t.title,
                  t.artist,
                  t.durationMs > 0 ? t.durationMs / 1000 : undefined
                );
                if (found?.rawLrc) {
                  const savedPath =
                    t.filePath && fs.existsSync(path.dirname(t.filePath))
                      ? t.filePath.replace(/\.[^.]+$/, '.lrc')
                      : path.join(userDataDir, 'lyrics', `${t.trackId.replace(/[^a-zA-Z0-9_-]/g, '_')}.lrc`);
                  fs.mkdirSync(path.dirname(savedPath), { recursive: true });
                  fs.writeFileSync(savedPath, found.rawLrc, 'utf8');
                  db.updateTrackMetadata(t.trackId, { lyricRef: savedPath });
                  progress.lyricsFilled += 1;
                }
              } catch {
                // Offline-safe
              }
            }

            // 3. Acoustic profile + beat/key grid analysis
            if (opts.fillAcousticAndBeat && !db.getTrackBeatGrid(t.trackId)) {
              try {
                if (!db.getAcousticProfile(t.trackId)) {
                  const prof = analyzeTrackFile(t, {
                    title: t.title,
                    artist: t.artist,
                    album: t.album,
                    hasSyncedLyrics: Boolean(t.lyricRef),
                    lyricLineCount: 12,
                  });
                  db.upsertAcousticProfile(prof);
                }
                if (t.filePath && fs.existsSync(t.filePath)) {
                  const grid = await analysisScheduler.schedule({
                    trackId: t.trackId,
                    filePath: t.filePath,
                    kind: 'beats_and_key',
                    priority: 'background',
                    playbackEpoch: 0,
                    ffmpegPath: null,
                  });
                  if (grid) {
                    db.upsertTrackBeatGrid(grid);
                    progress.beatsFilled += 1;
                  }
                }
              } catch {
                // non-fatal
              }
            }

            progress.processed += 1;
            emitEvent('library:enrichProgress', { ...progress });
            await new Promise((r) => setTimeout(r, 25));
          }

          if (!batchEnrichCancelled) {
            progress.running = false;
            progress.done = true;
            progress.currentTrackTitle = undefined;
            progress.message = `整备完成：补齐封面 ${progress.coversFilled}、歌词 ${progress.lyricsFilled}、节拍调性 ${progress.beatsFilled}`;
            emitEvent('library:enrichProgress', { ...progress });
          }
          emitEvent('library:changed', { batchEnriched: true });
        } finally {
          batchEnrichActive = false;
        }
      })();

      return initial;
    }

    case 'sync:getStatus': {
      const settings = db.getSettings();
      const syncCfg = settings.desktop.sync ?? DEFAULT_APP_SETTINGS.desktop.sync!;
      const records = buildLocalSyncRecords();
      const digest = computeRootDigest(computeSyncBuckets(records));
      const [hasAuthToken, e2eeEnabled] = await Promise.all([
        callMain<boolean>('vault:hasSyncToken').catch(() => false),
        callMain<boolean>('vault:hasSyncPassphrase').catch(() => false),
      ]);
      const status: SyncStatus = {
        enabled: Boolean(syncCfg.enabled),
        endpointUrl: syncCfg.endpointUrl || '',
        deviceId: syncCfg.deviceId || 'meloharbor-desktop',
        hasAuthToken,
        e2eeEnabled,
        localBucketDigest: digest,
        localRecordCount: records.length,
        lastSyncedAt: lastSyncAt,
        lastResult: lastSyncResultText,
        syncing: syncInFlight,
      };
      return status;
    }

    case 'sync:configure': {
      const patch =
        (params.patch as Partial<SyncSettings> & { authToken?: string; e2eePassphrase?: string }) ?? {};
      const cur = db.getSettings();
      const prevSync = cur.desktop.sync ?? DEFAULT_APP_SETTINGS.desktop.sync!;
      const nextEndpointRaw =
        patch.endpointUrl !== undefined ? patch.endpointUrl.trim() : prevSync.endpointUrl;
      // Enforce HTTPS strictly whenever an endpoint URL is provided (never persist/send over plaintext HTTP!)
      const validatedEndpoint = nextEndpointRaw ? validateSyncEndpointUrl(nextEndpointRaw) : '';
      if (patch.authToken !== undefined) {
        await callMain<boolean>('vault:setSyncToken', { token: patch.authToken });
      }
      if (patch.e2eePassphrase !== undefined) {
        await callMain<boolean>('vault:setSyncPassphrase', { passphrase: patch.e2eePassphrase });
      }
      const [hasAuthToken, e2eeEnabled] = await Promise.all([
        callMain<boolean>('vault:hasSyncToken').catch(() => false),
        callMain<boolean>('vault:hasSyncPassphrase').catch(() => false),
      ]);
      const deviceId =
        patch.deviceId?.trim() ||
        prevSync.deviceId ||
        `mh-${crypto.randomBytes(4).toString('hex')}`;
      const nextSync: SyncSettings = {
        enabled: patch.enabled !== undefined ? Boolean(patch.enabled) && Boolean(validatedEndpoint) : prevSync.enabled,
        endpointUrl: validatedEndpoint,
        deviceId,
        hasAuthToken,
        e2eeEnabled,
        autoSyncOnStartup:
          patch.autoSyncOnStartup !== undefined
            ? Boolean(patch.autoSyncOnStartup)
            : prevSync.autoSyncOnStartup,
      };
      db.updateSettings({
        desktop: {
          ...cur.desktop,
          sync: nextSync,
        },
      });
      return handleRpc('sync:getStatus');
    }

    case 'sync:runNow': {
      const settings = db.getSettings();
      const syncCfg = settings.desktop.sync ?? DEFAULT_APP_SETTINGS.desktop.sync!;
      const localRecords = buildLocalSyncRecords();
      const localDigest = computeRootDigest(computeSyncBuckets(localRecords));
      if (!syncCfg.endpointUrl) {
        return {
          ok: false,
          pushed: 0,
          pulled: 0,
          divergentBuckets: 0,
          localDigest,
          syncedAt: new Date().toISOString(),
          error: '尚未配置云同步服务端地址（强制 HTTPS，支持 Node+SQLite 或 Cloudflare Workers 自托管）',
        } satisfies SyncRunResult;
      }
      if (syncInFlight) {
        return {
          ok: false,
          pushed: 0,
          pulled: 0,
          divergentBuckets: 0,
          localDigest,
          syncedAt: new Date().toISOString(),
          error: '云同步任务正在进行中',
        } satisfies SyncRunResult;
      }

      syncInFlight = true;
      try {
        // Re-validate stored endpoint URL strictly before making any network request or attaching Bearer token
        const safeEndpoint = validateSyncEndpointUrl(syncCfg.endpointUrl);
        const [authToken, e2eePassphrase] = await Promise.all([
          callMain<string | null>('vault:getSyncToken').catch(() => null),
          callMain<string | null>('vault:getSyncPassphrase').catch(() => null),
        ]);
        const client = new SyncProtocolClient({
          endpointUrl: safeEndpoint,
          authToken,
          e2eePassphrase,
          deviceId: syncCfg.deviceId || 'meloharbor-desktop',
        });
        const outcome = await client.runSync(localRecords);
        applyPulledSyncRecords(outcome.pulled);
        lastSyncAt = outcome.syncedAt;
        lastSyncResultText = `已同步${e2eePassphrase ? ' (E2EE 密文)' : ' (HTTPS)'}：差异桶 ${outcome.divergentBuckets} · 推送 ${outcome.pushed.length} · 拉取 ${outcome.pulled.length}`;
        emitEvent('library:changed', { cloudSynced: true });
        return {
          ok: true,
          pushed: outcome.pushed.length,
          pulled: outcome.pulled.length,
          divergentBuckets: outcome.divergentBuckets,
          localDigest: outcome.localDigest,
          remoteDigest: outcome.remoteDigest,
          syncedAt: outcome.syncedAt,
        } satisfies SyncRunResult;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastSyncResultText = `同步失败：${msg}`;
        return {
          ok: false,
          pushed: 0,
          pulled: 0,
          divergentBuckets: 0,
          localDigest,
          syncedAt: new Date().toISOString(),
          error: msg,
        } satisfies SyncRunResult;
      } finally {
        syncInFlight = false;
      }
    }

    case 'db:walCheckpoint': {
      return { ok: db?.walCheckpointTruncate() ?? false };
    }

    case 'db:healthCheck': {
      return (
        db?.checkIntegrityHealth() ?? {
          ok: false,
          quickCheck: 'db_unavailable',
          trackCount: 0,
          playlistCount: 0,
          recordedAppVersion: null,
        }
      );
    }

    case 'db:backupPreUpdate': {
      const versionTag = String(params.versionTag || 'current');
      const maxKeep = typeof params.maxKeep === 'number' ? params.maxKeep : 3;
      return db?.createPreUpdateBackup(userDataDir, versionTag, maxKeep) ?? { ok: false, error: 'DB unavailable' };
    }

    case 'db:exportBackup': {
      const destPath = String(params.destPath || '');
      if (!destPath) return { ok: false, error: 'Missing destination path' };
      return db?.exportBackupToFile(destPath) ?? { ok: false, error: 'DB unavailable' };
    }

    case 'shutdown': {
      coreShuttingDown = true;
      batchEnrichCancelled = true;
      analysisQueue.length = 0;
      await stageServer?.stop();
      analysisScheduler?.dispose();
      await scanner?.closeAllWatchers();
      // Wait briefly for any in-flight background analysis / batch-enrich yield to exit cleanly before closing SQLite
      const waitDeadline = Date.now() + 250;
      while ((analysisRunning || batchEnrichActive) && Date.now() < waitDeadline) {
        await new Promise((r) => setTimeout(r, 15));
      }
      db?.close();
      return true;
    }

    default:
      throw new Error(`Unknown core RPC method: ${method}`);
  }
}

if (parentPort) {
  parentPort.on('message', async (ev) => {
    const data = ev.data as Record<string, unknown>;
    if (!data || typeof data !== 'object') return;

    // Reverse RPC reply from Main
    if (data.__reverseReply && typeof data.id === 'string') {
      const pending = pendingMainRequests.get(data.id);
      if (pending) {
        pendingMainRequests.delete(data.id);
        if (data.ok) pending.resolve(data.result);
        else pending.reject(new Error(String((data.error as { message?: string })?.message || 'Main RPC error')));
      }
      return;
    }

    const req = data as unknown as CoreRpcRequest;
    if (!req.id || !req.method) return;

    try {
      const result = await handleRpc(req.method, (req.params as Record<string, unknown>) ?? {});
      const resp: CoreRpcResponse = { id: req.id, ok: true, result };
      parentPort.postMessage(resp);
    } catch (err) {
      const resp: CoreRpcResponse = {
        id: req.id,
        ok: false,
        error: {
          code: 'CORE_ERROR',
          message: err instanceof Error ? err.message : String(err),
        },
      };
      parentPort.postMessage(resp);
    }
  });

  parentPort.postMessage({ __ready: true });
}
