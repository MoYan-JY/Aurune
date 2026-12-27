// SPDX-License-Identifier: GPL-3.0-only

import type {
  AcousticProfile,
  AppSettings,
  HarborWrappedSummary,
  ListeningLogSummary,
  MeloModItem,
  NavidromeServerConfig,
  ParsedLyrics,
  Playlist,
  QueueItem,
  QueueOrigin,
  QueueSnapshot,
  SceneId,
  SongNote,
  Track,
  TrackBeatGrid,
  TrackLyricPrefs,
  TrackMoodTheme,
  WrappedPeriod,
} from '@meloharbor/shared';
import { DEFAULT_APP_SETTINGS, withCurrentScene } from '@meloharbor/shared';
import { buildDedupeKey, LibrarySearchIndex } from '@meloharbor/library/browser';

export type WebStoreName =
  | 'tracks'
  | 'playlists'
  | 'playlist_items'
  | 'queue_items'
  | 'acoustic_profiles'
  | 'track_beat_grids'
  | 'track_lyric_prefs'
  | 'track_themes'
  | 'song_notes'
  | 'play_history'
  | 'kv_settings'
  | 'file_handles'
  | 'blobs';

const ALL_STORES: readonly { name: WebStoreName; keyPath: string }[] = [
  { name: 'tracks', keyPath: 'trackId' },
  { name: 'playlists', keyPath: 'playlistId' },
  { name: 'playlist_items', keyPath: 'id' },
  { name: 'queue_items', keyPath: 'queueItemId' },
  { name: 'acoustic_profiles', keyPath: 'trackId' },
  { name: 'track_beat_grids', keyPath: 'trackId' },
  { name: 'track_lyric_prefs', keyPath: 'trackId' },
  { name: 'track_themes', keyPath: 'trackId' },
  { name: 'song_notes', keyPath: 'noteId' },
  { name: 'play_history', keyPath: 'id' },
  { name: 'kv_settings', keyPath: 'key' },
  { name: 'file_handles', keyPath: 'key' },
  { name: 'blobs', keyPath: 'key' },
];

export interface PlaylistItemRow {
  id: string;
  playlistId: string;
  trackId: string;
  position: number;
  addedAt: string;
}

export interface PlayHistoryRow {
  id: string;
  trackId: string;
  sceneUsed: SceneId;
  listenedMs: number;
  playedAt: string;
}

export interface StoredFileHandleRecord {
  key: string;
  kind: 'file' | 'directory';
  name: string;
  handle: unknown; // FileSystemFileHandle | FileSystemDirectoryHandle
  parentKey?: string;
  relativePath?: string;
  addedAt: string;
}

export interface StoredBlobRecord {
  key: string;
  mimeType: string;
  blob: Blob | Uint8Array;
  updatedAt: string;
}

function deepMerge<T extends Record<string, unknown>>(base: T, patch: Record<string, unknown>): T {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const prev = out[k];
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      prev &&
      typeof prev === 'object' &&
      !Array.isArray(prev)
    ) {
      out[k] = deepMerge(prev as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out as T;
}

function uid(prefix: string): string {
  const raw =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${raw}`;
}

/**
 * Browser IndexedDB full-schema database mirroring desktop SQLite `meloharbor.db`.
 * Automatically falls back to an in-memory store when `indexedDB` is unavailable (e.g. Node unit tests).
 */
export class WebDatabase {
  private readonly dbName: string;
  private idb: IDBDatabase | null = null;
  private openIdbPromise: Promise<IDBDatabase | null> | null = null;
  private readyPromise: Promise<void> | null = null;
  private readonly mem = new Map<WebStoreName, Map<string, unknown>>();
  private queueEpoch = 1;

  // In-memory hot caches hydrated at init() so sync AiDjStorePort queries stay O(1)
  private tracksCache = new Map<string, Track>();
  private acousticCache = new Map<string, AcousticProfile>();
  private beatGridCache = new Map<string, TrackBeatGrid>();
  private queueCache: QueueItem[] = [];
  private currentQueueItemId: string | null = null;
  private queuePersistChain: Promise<unknown> = Promise.resolve();
  private deletedTrackTombstones = new Map<string, string>();
  private deletedPlaylistTombstones = new Map<string, string>();
  private activePlaylistTrackIds = new Set<string>();

  constructor(dbName = 'aurune-web-db') {
    this.dbName = dbName;
    for (const s of ALL_STORES) {
      this.mem.set(s.name, new Map());
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.readyPromise && !this.idb) {
          void this.openIdbConnection();
        }
      });
    }
  }

  public async init(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = this.openAndHydrate();
    return this.readyPromise;
  }

  private async openIdbConnection(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return null;
    if (this.idb) return this.idb;
    if (this.openIdbPromise) return this.openIdbPromise;
    this.openIdbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(this.dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          for (const s of ALL_STORES) {
            if (!db.objectStoreNames.contains(s.name)) {
              db.createObjectStore(s.name, { keyPath: s.keyPath });
            }
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          // Critical for Android Chromium WebView: switching to another app (e.g. NetEase/QQ/WeChat)
          // frequently evicts/closes background IDBDatabase handles! Clear cached handle so next op auto-reopens.
          db.onclose = () => {
            if (this.idb === db) this.idb = null;
          };
          db.onabort = () => {
            if (this.idb === db) this.idb = null;
          };
          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              // ignore
            }
            if (this.idb === db) this.idb = null;
          };
          this.idb = db;
          resolve(db);
        };
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    }).finally(() => {
      this.openIdbPromise = null;
    });
    return this.openIdbPromise;
  }

  private isIdbClosingError(err: unknown): boolean {
    const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name || '') : '';
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return (
      name === 'InvalidStateError' ||
      name === 'UnknownError' ||
      /closing|closed|terminated|connection/i.test(msg)
    );
  }

  private async withIdb<R>(op: (db: IDBDatabase) => Promise<R>, fallback: () => R): Promise<R> {
    if (typeof indexedDB === 'undefined') return fallback();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const db = this.idb ?? (await this.openIdbConnection());
      if (!db) return fallback();
      try {
        return await op(db);
      } catch (err) {
        if (this.isIdbClosingError(err)) {
          if (this.idb === db) {
            try {
              db.close();
            } catch {
              // ignore
            }
            this.idb = null;
          }
          if (attempt === 0) continue;
          // Graceful resilience: keep app interactive via in-memory mirror rather than bricking playback/login!
          return fallback();
        }
        throw err;
      }
    }
    return fallback();
  }

  private async openAndHydrate(): Promise<void> {
    await this.openIdbConnection();

    // Hydrate hot caches
    const [tracks, acoustics, beatGrids, queueItems, qMeta, tombstones] = await Promise.all([
      this.getAll<Track>('tracks'),
      this.getAll<AcousticProfile>('acoustic_profiles'),
      this.getAll<TrackBeatGrid>('track_beat_grids'),
      this.getAll<QueueItem>('queue_items'),
      this.getKv<{ currentQueueItemId: string | null; queueEpoch: number }>('queue_meta'),
      this.getKv<{ tracks?: Record<string, string>; playlists?: Record<string, string> }>('deleted_tombstones'),
    ]);
    this.tracksCache = new Map(tracks.map((t) => [t.trackId, t]));
    // Self-heal any previously favorited non-deleted online tracks stuck with inLibrary: false
    const healedTracks: Track[] = [];
    for (const t of this.tracksCache.values()) {
      if (t.isFavorite && !t.deletedAt && !this.isTrackInLibrary(t)) {
        const fixed: Track & { inLibrary?: boolean } = { ...t };
        delete fixed.inLibrary;
        this.tracksCache.set(fixed.trackId, fixed);
        healedTracks.push(fixed);
      }
    }
    if (healedTracks.length > 0) {
      await Promise.all(
        healedTracks.map((t) => this.putRow('tracks', t as unknown as Record<string, unknown>))
      );
    }
    this.acousticCache = new Map(acoustics.map((a) => [a.trackId, a]));
    this.beatGridCache = new Map(beatGrids.map((b) => [b.trackId, b]));
    this.queueCache = queueItems.sort((a, b) => a.position - b.position);
    this.deletedTrackTombstones = new Map(Object.entries(tombstones?.tracks ?? {}));
    this.deletedPlaylistTombstones = new Map(Object.entries(tombstones?.playlists ?? {}));
    if (qMeta) {
      this.currentQueueItemId = qMeta.currentQueueItemId ?? null;
      this.queueEpoch = qMeta.queueEpoch || 1;
    }
    await this.reconcileLegacyDeletedPlaylists();
    await this.reconcileLegacyOrphanOnlineTracks();
    await this.refreshActivePlaylistTrackIds();
  }

  private async refreshActivePlaylistTrackIds(): Promise<void> {
    const [allPls, allItems] = await Promise.all([
      this.getAll<Playlist>('playlists'),
      this.getAll<PlaylistItemRow>('playlist_items'),
    ]);
    const activePlIds = new Set(allPls.filter((p) => !p.deletedAt).map((p) => p.playlistId));
    this.activePlaylistTrackIds = new Set(
      allItems.filter((i) => activePlIds.has(i.playlistId)).map((i) => i.trackId)
    );
  }

  /**
   * One-time idempotent migration demoting historical leaked online search/alternative tracks
   * (non-local, non-favorite, non-deleted, in zero playlists) out of `全部歌曲` (`inLibrary: false`),
   * while preserving play history, lyrics, favorites, local tracks, and all playlist memberships.
   */
  private async reconcileLegacyOrphanOnlineTracks(): Promise<void> {
    try {
      if (await this.getKv<boolean>('migrated_orphan_online_in_library_v1')) return;
      const items = await this.getAll<PlaylistItemRow>('playlist_items');
      const inAnyPlaylist = new Set(items.map((i) => i.trackId));
      const onlineSources = new Set<Track['source']>(['netease', 'kugou', 'qq', 'qishui', 'navidrome']);
      const demoted: Array<Track & { inLibrary?: boolean }> = [];
      for (const tr of this.tracksCache.values()) {
        if (
          onlineSources.has(tr.source) &&
          !tr.isFavorite &&
          !tr.deletedAt &&
          this.isTrackInLibrary(tr) &&
          !inAnyPlaylist.has(tr.trackId)
        ) {
          const next: Track & { inLibrary?: boolean } = { ...tr, inLibrary: false };
          this.tracksCache.set(tr.trackId, next);
          demoted.push(next);
        }
      }
      if (demoted.length > 0) {
        await Promise.all(
          demoted.map((t) => this.putRow('tracks', t as unknown as Record<string, unknown>))
        );
      }
      await this.setKv('migrated_orphan_online_in_library_v1', true);
    } catch {
      // non-fatal
    }
  }

  private async reconcileLegacyDeletedPlaylists(): Promise<void> {
    try {
      if (await this.getKv<boolean>('migrated_deleted_playlist_cascade_v1')) return;
      const [pls, items] = await Promise.all([
        this.getAll<Playlist>('playlists'),
        this.getAll<PlaylistItemRow>('playlist_items'),
      ]);
      const deletedPls = pls.filter((p) => Boolean(p.deletedAt));
      if (deletedPls.length > 0) {
        const activePlIds = new Set(pls.filter((p) => !p.deletedAt).map((p) => p.playlistId));
        const activeTrackIds = new Set(items.filter((i) => activePlIds.has(i.playlistId)).map((i) => i.trackId));
        const toSoftDelete = new Set<string>();
        for (const pl of deletedPls) {
          for (const item of items) {
            if (item.playlistId === pl.playlistId && !activeTrackIds.has(item.trackId)) {
              const tr = this.tracksCache.get(item.trackId);
              if (tr && !tr.deletedAt) toSoftDelete.add(tr.trackId);
            }
          }
        }
        if (toSoftDelete.size > 0) {
          await this.softDeleteTracks(Array.from(toSoftDelete));
        }
      }
      await this.setKv('migrated_deleted_playlist_cascade_v1', true);
    } catch {
      // non-fatal
    }
  }

  // ---- Low-level IDB / Memory primitives ----

  private async putRow<T extends Record<string, unknown>>(store: WebStoreName, value: T): Promise<void> {
    const keyPath = ALL_STORES.find((s) => s.name === store)!.keyPath;
    const key = String(value[keyPath]);
    this.mem.get(store)!.set(key, value);
    await this.withIdb(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(store, 'readwrite');
          tx.objectStore(store).put(value);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error(`IDB put failed on ${store}`));
          tx.onabort = () => reject(tx.error ?? new Error(`IDB put aborted on ${store}`));
        }),
      () => undefined
    );
  }

  private async getRow<T>(store: WebStoreName, key: string): Promise<T | null> {
    const memFallback = () => (this.mem.get(store)!.get(key) as T | undefined) ?? null;
    return this.withIdb(
      (db) =>
        new Promise<T | null>((resolve, reject) => {
          const tx = db.transaction(store, 'readonly');
          const req = tx.objectStore(store).get(key);
          req.onsuccess = () => {
            const res = (req.result as T | undefined) ?? null;
            if (res !== null) this.mem.get(store)!.set(key, res);
            resolve(res);
          };
          req.onerror = () => reject(req.error ?? new Error(`IDB get failed on ${store}`));
          tx.onabort = () => reject(tx.error ?? new Error(`IDB get aborted on ${store}`));
        }),
      memFallback
    );
  }

  private async deleteRow(store: WebStoreName, key: string): Promise<void> {
    this.mem.get(store)!.delete(key);
    await this.withIdb(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(store, 'readwrite');
          tx.objectStore(store).delete(key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error(`IDB delete failed on ${store}`));
          tx.onabort = () => reject(tx.error ?? new Error(`IDB delete aborted on ${store}`));
        }),
      () => undefined
    );
  }

  private async clearStore(store: WebStoreName): Promise<void> {
    this.mem.get(store)!.clear();
    await this.withIdb(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(store, 'readwrite');
          tx.objectStore(store).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error(`IDB clear failed on ${store}`));
          tx.onabort = () => reject(tx.error ?? new Error(`IDB clear aborted on ${store}`));
        }),
      () => undefined
    );
  }

  private async getAll<T>(store: WebStoreName): Promise<T[]> {
    const memFallback = () => Array.from(this.mem.get(store)!.values()) as T[];
    return this.withIdb(
      (db) =>
        new Promise<T[]>((resolve, reject) => {
          const tx = db.transaction(store, 'readonly');
          const req = tx.objectStore(store).getAll();
          req.onsuccess = () => {
            const rows = (req.result as T[]) ?? [];
            const keyPath = ALL_STORES.find((s) => s.name === store)!.keyPath;
            const bucket = this.mem.get(store)!;
            for (const row of rows) {
              if (row && typeof row === 'object' && keyPath in (row as Record<string, unknown>)) {
                bucket.set(String((row as Record<string, unknown>)[keyPath]), row);
              }
            }
            resolve(rows);
          };
          req.onerror = () => reject(req.error ?? new Error(`IDB getAll failed on ${store}`));
          tx.onabort = () => reject(tx.error ?? new Error(`IDB getAll aborted on ${store}`));
        }),
      memFallback
    );
  }

  // ---- KV Settings ----

  public async getKv<T>(key: string): Promise<T | null> {
    const row = await this.getRow<{ key: string; value: T }>('kv_settings', key);
    return row ? row.value : null;
  }

  public async setKv<T>(key: string, value: T): Promise<void> {
    await this.putRow('kv_settings', { key, value });
  }

  public async deleteKv(key: string): Promise<void> {
    await this.deleteRow('kv_settings', key);
  }

  public async deleteKvByPrefix(prefix: string, keepKey?: string): Promise<number> {
    if (!prefix) return 0;
    const rows = await this.getAll<{ key: string; value: unknown }>('kv_settings');
    let removed = 0;
    for (const row of rows) {
      if (typeof row?.key === 'string' && row.key.startsWith(prefix) && row.key !== keepKey) {
        await this.deleteRow('kv_settings', row.key);
        removed += 1;
      }
    }
    return removed;
  }

  public async getSettings(): Promise<AppSettings> {
    const saved = await this.getKv<Partial<AppSettings>>('app_settings');
    if (!saved) return structuredClone(DEFAULT_APP_SETTINGS);
    const merged = deepMerge(
      structuredClone(DEFAULT_APP_SETTINGS) as unknown as Record<string, unknown>,
      saved as unknown as Record<string, unknown>
    ) as unknown as AppSettings;
    return { ...merged, visual: withCurrentScene(merged.visual) };
  }

  public async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.getSettings();
    const merged = deepMerge(
      current as unknown as Record<string, unknown>,
      patch as unknown as Record<string, unknown>
    ) as unknown as AppSettings;
    await this.setKv('app_settings', merged);
    return merged;
  }

  // ---- Blobs & File Handles ----

  public async putBlob(key: string, blob: Blob | Uint8Array, mimeType?: string): Promise<void> {
    const type = mimeType || (typeof Blob !== 'undefined' && blob instanceof Blob ? blob.type : 'application/octet-stream');
    await this.putRow('blobs', {
      key,
      mimeType: type,
      blob,
      updatedAt: new Date().toISOString(),
    });
  }

  public async getBlob(key: string): Promise<StoredBlobRecord | null> {
    return this.getRow<StoredBlobRecord>('blobs', key);
  }

  public async deleteBlob(key: string): Promise<void> {
    await this.deleteRow('blobs', key);
  }

  public async putHandle(rec: StoredFileHandleRecord): Promise<void> {
    await this.putRow('file_handles', rec as unknown as Record<string, unknown>);
  }

  public async getHandle(key: string): Promise<StoredFileHandleRecord | null> {
    return this.getRow<StoredFileHandleRecord>('file_handles', key);
  }

  public async listHandles(kind?: 'file' | 'directory'): Promise<StoredFileHandleRecord[]> {
    const all = await this.getAll<StoredFileHandleRecord>('file_handles');
    return kind ? all.filter((h) => h.kind === kind) : all;
  }

  public async deleteHandle(key: string): Promise<void> {
    await this.deleteRow('file_handles', key);
  }

  // ---- Soft-Delete Tombstones (Persistent Sync Guard) ----

  private buildTrackTombstoneKeys(track: {
    trackId: string;
    source: Track['source'];
    nativeId?: string | null;
    filePath?: string | null;
    contentFingerprint?: string | null;
  }): string[] {
    const keys = new Set<string>();
    if (track.trackId) keys.add(`id:${track.trackId}`);
    if (track.nativeId && track.nativeId.trim()) {
      const norm = track.source === 'local' ? track.nativeId.trim().toLowerCase() : track.nativeId.trim();
      keys.add(`src:${track.source}:${norm}`);
    }
    if (track.source === 'local' && track.filePath && track.filePath.trim()) {
      keys.add(`src:local:${track.filePath.trim().toLowerCase()}`);
    }
    if (track.contentFingerprint && track.contentFingerprint.trim()) {
      keys.add(`fp:${track.contentFingerprint.trim()}`);
    }
    return Array.from(keys);
  }

  private buildPlaylistTombstoneKeys(pl: {
    playlistId: string;
    provider: Playlist['provider'];
    providerPlaylistId?: string | null;
  }): string[] {
    const keys = new Set<string>();
    if (pl.playlistId) keys.add(`id:${pl.playlistId}`);
    if (pl.providerPlaylistId && pl.providerPlaylistId.trim()) {
      keys.add(`src:${pl.provider}:${pl.providerPlaylistId.trim()}`);
    }
    return Array.from(keys);
  }

  private findTrackTombstoneSync(track: {
    trackId: string;
    source: Track['source'];
    nativeId?: string | null;
    filePath?: string | null;
    contentFingerprint?: string | null;
  }): string | null {
    for (const k of this.buildTrackTombstoneKeys(track)) {
      const hit = this.deletedTrackTombstones.get(k);
      if (hit) return hit;
    }
    return null;
  }

  public hasTrackTombstoneSync(track: {
    trackId: string;
    source: Track['source'];
    nativeId?: string | null;
    filePath?: string | null;
    contentFingerprint?: string | null;
  }): boolean {
    return Boolean(this.findTrackTombstoneSync(track));
  }

  public findPlaylistTombstoneSync(pl: {
    playlistId: string;
    provider: Playlist['provider'];
    providerPlaylistId?: string | null;
  }): string | null {
    for (const k of this.buildPlaylistTombstoneKeys(pl)) {
      const hit = this.deletedPlaylistTombstones.get(k);
      if (hit) return hit;
    }
    return null;
  }

  private async persistTombstones(): Promise<void> {
    await this.setKv('deleted_tombstones', {
      tracks: Object.fromEntries(this.deletedTrackTombstones.entries()),
      playlists: Object.fromEntries(this.deletedPlaylistTombstones.entries()),
    });
  }

  // ---- Tracks ----

  private isTrackInLibrary(track: Track | null | undefined): boolean {
    if (!track) return false;
    return (track as Track & { inLibrary?: boolean }).inLibrary !== false;
  }

  private normalizeStoredTrack(
    track: Track,
    existing: Track | undefined,
    options?: { inLibrary?: boolean; preserveFavorite?: boolean }
  ): Track {
    const incomingInLib = options?.inLibrary !== false;
    const existingInLib = existing ? this.isTrackInLibrary(existing) : false;
    const resolvedInLib = existingInLib || incomingInLib;
    const tombstoneAt = resolvedInLib ? this.findTrackTombstoneSync(track) : null;
    // Never let re-syncing a soft-deleted playlist overwrite an already-active favorited track into Deleted
    const protectActiveFavorite = Boolean(existing && !existing.deletedAt && existing.isFavorite);
    const incomingDeletedAt =
      resolvedInLib && !protectActiveFavorite ? track.deletedAt ?? tombstoneAt : null;
    const resolvedDeletedAt = existing?.deletedAt ?? incomingDeletedAt ?? null;
    const resolvedFavorite =
      options?.preserveFavorite === false
        ? Boolean(track.isFavorite)
        : Boolean(existing?.isFavorite || track.isFavorite);
    const resolvedDurationMs =
      Number.isFinite(track.durationMs) && track.durationMs > 0
        ? Math.round(track.durationMs)
        : existing?.durationMs ?? 0;
    const resolvedAudioSpec =
      existing?.audioSpec?.lossless && !track.audioSpec?.lossless
        ? existing.audioSpec
        : track.audioSpec ?? existing?.audioSpec ?? { codec: 'ONLINE', lossless: false };
    const normalized: Track & { inLibrary?: boolean } = {
      ...track,
      filePath: track.filePath ?? existing?.filePath ?? null,
      folderPath: track.folderPath ?? existing?.folderPath ?? null,
      contentFingerprint: track.contentFingerprint ?? existing?.contentFingerprint ?? null,
      durationMs: resolvedDurationMs,
      audioSpec: resolvedAudioSpec,
      coverCacheKey: track.coverCacheKey ?? existing?.coverCacheKey ?? null,
      lyricRef: track.lyricRef ?? existing?.lyricRef ?? null,
      externalUrl: track.externalUrl ?? existing?.externalUrl ?? null,
      providerMeta: track.providerMeta ?? existing?.providerMeta ?? null,
      addedAt: existing?.addedAt || track.addedAt,
      isFavorite: resolvedFavorite,
      deletedAt: resolvedDeletedAt,
      dedupeKey: track.dedupeKey || buildDedupeKey(track.title, track.artist, resolvedDurationMs),
    };
    if (resolvedInLib) {
      delete normalized.inLibrary;
    } else {
      normalized.inLibrary = false;
    }
    return normalized;
  }

  public getAllTracksSync(): Track[] {
    return Array.from(this.tracksCache.values()).filter(
      (t) => !t.deletedAt && this.isTrackInLibrary(t)
    );
  }

  public getTrackByIdSync(trackId: string): Track | null {
    return this.tracksCache.get(trackId) ?? null;
  }

  public upsertTrackSync(track: Track, options?: { inLibrary?: boolean }): Track {
    const existing = this.tracksCache.get(track.trackId);
    let effectiveTrack = track;
    if (
      existing &&
      !existing.deletedAt &&
      track.deletedAt &&
      this.activePlaylistTrackIds.has(track.trackId)
    ) {
      effectiveTrack = { ...track, deletedAt: null };
    }
    const normalized = this.normalizeStoredTrack(effectiveTrack, existing, options);
    this.tracksCache.set(normalized.trackId, normalized);
    void this.putRow('tracks', normalized as unknown as Record<string, unknown>);
    return normalized;
  }

  public async upsertTrack(track: Track, options?: { inLibrary?: boolean }): Promise<Track> {
    const existing = this.tracksCache.get(track.trackId);
    let effectiveTrack = track;
    // Never let re-syncing a soft-deleted playlist silently delete a track belonging to any active playlist
    if (existing && !existing.deletedAt && track.deletedAt) {
      const [allPls, allItems] = await Promise.all([
        this.getAll<Playlist>('playlists'),
        this.getAll<PlaylistItemRow>('playlist_items'),
      ]);
      const activePlIds = new Set(allPls.filter((p) => !p.deletedAt).map((p) => p.playlistId));
      const inActivePl = allItems.some(
        (i) => i.trackId === track.trackId && activePlIds.has(i.playlistId)
      );
      if (inActivePl) {
        effectiveTrack = { ...track, deletedAt: null };
      }
    }
    const normalized = this.normalizeStoredTrack(effectiveTrack, existing, options);
    this.tracksCache.set(normalized.trackId, normalized);
    await this.putRow('tracks', normalized as unknown as Record<string, unknown>);
    return normalized;
  }

  public async getTrackById(trackId: string): Promise<Track | null> {
    const cached = this.tracksCache.get(trackId);
    if (cached) return cached;
    const row = await this.getRow<Track>('tracks', trackId);
    if (row) this.tracksCache.set(row.trackId, row);
    return row;
  }

  public async listTracks(query?: {
    search?: string;
    source?: string;
    favoriteOnly?: boolean;
    folder?: string;
    album?: string;
    artist?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ tracks: Track[]; total: number }> {
    let list = this.getAllTracksSync();
    if (query?.source && query.source !== 'all') {
      list = list.filter((t) => t.source === query.source);
    }
    if (query?.favoriteOnly) {
      list = list.filter((t) => t.isFavorite);
    }
    if (query?.folder) {
      list = list.filter((t) => (t.folderPath ?? '') === query.folder);
    }
    if (query?.album) {
      list = list.filter((t) => t.album === query.album);
    }
    if (query?.artist) {
      list = list.filter((t) => t.artist === query.artist);
    }
    if (query?.search?.trim()) {
      const idx = new LibrarySearchIndex();
      list = idx.filter(list, query.search.trim());
    } else {
      list.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    }
    const total = list.length;
    const offset = Math.max(0, query?.offset ?? 0);
    const limit = query?.limit && query.limit > 0 ? query.limit : total;
    return { tracks: list.slice(offset, offset + limit), total };
  }

  public listDeletedTracks(): Track[] {
    return Array.from(this.tracksCache.values())
      .filter((t) => Boolean(t.deletedAt) && this.isTrackInLibrary(t))
      .sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''));
  }

  public async softDeleteTracks(trackIds: string[]): Promise<number> {
    const uniqueIds = Array.from(new Set(trackIds.map((id) => String(id || '').trim()).filter(Boolean)));
    if (uniqueIds.length === 0) return 0;
    const now = new Date().toISOString();
    const idSet = new Set(uniqueIds);
    let affected = 0;
    for (const tid of uniqueIds) {
      const existing = await this.getTrackById(tid);
      if (!existing) continue;
      if (!this.isTrackInLibrary(existing)) {
        // Ephemeral search candidate: remove cleanly without polluting deleted tombstones
        await this.deleteTrack(tid);
        continue;
      }
      const deletedAt = existing.deletedAt || now;
      const next: Track = { ...existing, deletedAt };
      this.tracksCache.set(tid, next);
      await this.putRow('tracks', next as unknown as Record<string, unknown>);
      for (const k of this.buildTrackTombstoneKeys(next)) {
        this.deletedTrackTombstones.set(k, deletedAt);
      }
      affected += 1;
    }
    await this.persistTombstones();
    const remainingQ = this.queueCache.filter((q) => !idSet.has(q.trackId));
    if (remainingQ.length !== this.queueCache.length) {
      await this.replaceQueueItems(remainingQ);
    }
    return affected;
  }

  public async softDeleteTrack(trackId: string): Promise<Track | null> {
    await this.softDeleteTracks([trackId]);
    return this.getTrackById(trackId);
  }

  public async restoreTrack(trackId: string): Promise<Track | null> {
    const existing = await this.getTrackById(trackId);
    if (!existing) return null;
    const next: Track & { inLibrary?: boolean } = { ...existing, deletedAt: null };
    delete next.inLibrary;
    this.tracksCache.set(trackId, next);
    await this.putRow('tracks', next as unknown as Record<string, unknown>);
    for (const k of this.buildTrackTombstoneKeys(next)) {
      this.deletedTrackTombstones.delete(k);
    }
    await this.persistTombstones();
    return next;
  }

  public async permanentlyDeleteTrack(trackId: string): Promise<void> {
    const existing = await this.getTrackById(trackId);
    const deletedAt = existing?.deletedAt || new Date().toISOString();
    if (existing) {
      for (const k of this.buildTrackTombstoneKeys(existing)) {
        this.deletedTrackTombstones.set(k, deletedAt);
      }
    } else if (trackId) {
      this.deletedTrackTombstones.set(`id:${trackId}`, deletedAt);
    }
    await this.persistTombstones();
    await this.deleteTrack(trackId);
  }

  public async deleteTrack(trackId: string): Promise<void> {
    this.tracksCache.delete(trackId);
    this.acousticCache.delete(trackId);
    this.beatGridCache.delete(trackId);
    await Promise.all([
      this.deleteRow('tracks', trackId),
      this.deleteRow('acoustic_profiles', trackId),
      this.deleteRow('track_beat_grids', trackId),
      this.deleteRow('track_lyric_prefs', trackId),
      this.deleteRow('track_themes', trackId),
      this.deleteKv(`lyric_cache:${trackId}`),
    ]);
    // Remove from playlists, queue, notes
    const [pItems, notes] = await Promise.all([
      this.getAll<PlaylistItemRow>('playlist_items'),
      this.getAll<SongNote>('song_notes'),
    ]);
    for (const pi of pItems) {
      if (pi.trackId === trackId) await this.deleteRow('playlist_items', pi.id);
    }
    for (const n of notes) {
      if (n.trackId === trackId) await this.deleteRow('song_notes', n.noteId);
    }
    const remainingQ = this.queueCache.filter((q) => q.trackId !== trackId);
    if (remainingQ.length !== this.queueCache.length) {
      await this.replaceQueueItems(remainingQ);
    }
  }

  /**
   * Surgically purges retired built-in Web/Android test tracks (灯塔来信 / 薄暮航线 / 山涧回声)
   * from upgraded IndexedDB profiles without writing sync tombstones or affecting user-imported music.
   */
  public async purgeLegacyBuiltinDemoTracks(): Promise<number> {
    const retiredIds = new Set([
      'demo_lighthouse_letter',
      'demo_dusk_route',
      'demo_valley_echo',
    ]);
    const retiredPaths = new Set([
      'web-demo://灯塔来信.wav',
      'web-demo://薄暮航线.wav',
      'web-demo://山涧回声.wav',
    ]);
    const toPurge: string[] = [];
    for (const track of this.tracksCache.values()) {
      if (retiredIds.has(track.trackId) || (track.filePath && retiredPaths.has(track.filePath))) {
        toPurge.push(track.trackId);
      }
    }
    if (toPurge.length === 0) return 0;

    const purgedSet = new Set(toPurge);
    for (const tid of toPurge) {
      await this.deleteTrack(tid);
      await Promise.all([
        this.deleteKv(`verbatim_lyrics_v2:${tid}`),
        this.deleteKv(`syllable_sync_v3:${tid}`),
      ]);
    }
    const historyRows = await this.getAll<PlayHistoryRow>('play_history');
    for (const row of historyRows) {
      if (purgedSet.has(row.trackId)) {
        await this.deleteRow('play_history', row.id);
      }
    }

    const settings = await this.getSettings();
    const nextQueue = this.queueCache;
    const curTrackPurged = Boolean(settings.playback.currentTrackId && purgedSet.has(settings.playback.currentTrackId));
    const curQueueOrphaned = Boolean(
      settings.playback.currentQueueItemId &&
        !nextQueue.some((item) => item.queueItemId === settings.playback.currentQueueItemId)
    );
    if (curTrackPurged || curQueueOrphaned) {
      await this.updateSettings({
        playback: {
          ...settings.playback,
          currentTrackId: nextQueue[0]?.trackId ?? null,
          currentQueueItemId: nextQueue[0]?.queueItemId ?? null,
          positionSec: 0,
        },
      });
    }
    return toPurge.length;
  }

  public async toggleFavorite(trackId: string, trackHint?: Track): Promise<Track | null> {
    const cleanId = String(trackId || '').trim();
    if (!cleanId || cleanId.startsWith('mod:')) return null;
    const t = await this.getTrackById(cleanId);
    const now = new Date().toISOString();

    if (!t) {
      const ALLOWED_HINT_SOURCES = new Set<Track['source']>(['netease', 'kugou', 'qq', 'qishui', 'navidrome']);
      if (
        !trackHint ||
        trackHint.trackId !== cleanId ||
        !ALLOWED_HINT_SOURCES.has(trackHint.source) ||
        !trackHint.title?.trim()
      ) {
        return null;
      }
      const safeCover =
        trackHint.coverCacheKey && /^https?:\/\//i.test(trackHint.coverCacheKey.trim())
          ? trackHint.coverCacheKey.trim().slice(0, 2048)
          : null;
      const safeLyricRef =
        trackHint.lyricRef && /^provider:[a-z]+:/i.test(trackHint.lyricRef.trim())
          ? trackHint.lyricRef.trim().slice(0, 512)
          : null;
      const safeExternalUrl =
        trackHint.externalUrl && /^https?:\/\//i.test(trackHint.externalUrl.trim())
          ? trackHint.externalUrl.trim().slice(0, 2048)
          : null;
      const safeTitle = trackHint.title.trim().slice(0, 300);
      const safeArtist = ((trackHint.artist || '未知歌手').trim() || '未知歌手').slice(0, 300);
      const safeAlbum = ((trackHint.album || '未知专辑').trim() || '未知专辑').slice(0, 300);
      const created: Track & { inLibrary?: boolean } = {
        trackId: cleanId,
        source: trackHint.source,
        nativeId: String(trackHint.nativeId || cleanId).slice(0, 256),
        filePath: null,
        contentFingerprint: null,
        dedupeKey: buildDedupeKey(safeTitle, safeArtist, trackHint.durationMs || 0),
        title: safeTitle,
        artist: safeArtist,
        album: safeAlbum,
        discNumber: Number.isFinite(trackHint.discNumber) ? trackHint.discNumber : 1,
        trackNumber: Number.isFinite(trackHint.trackNumber) ? trackHint.trackNumber : 0,
        durationMs: Math.max(0, Math.round(Number(trackHint.durationMs) || 0)),
        audioSpec: trackHint.audioSpec ?? { codec: 'ONLINE', lossless: false },
        coverCacheKey: safeCover,
        lyricRef: safeLyricRef,
        playability: trackHint.playability || 'playable',
        playabilityReason: trackHint.playabilityReason ?? null,
        externalUrl: safeExternalUrl,
        isFavorite: true,
        addedAt: now,
        deletedAt: null,
        folderPath: null,
        providerMeta: trackHint.providerMeta ?? null,
      };
      delete created.inLibrary;
      let clearedTombstone = false;
      for (const k of this.buildTrackTombstoneKeys(created)) {
        if (this.deletedTrackTombstones.delete(k)) clearedTombstone = true;
      }
      if (clearedTombstone) await this.persistTombstones();
      this.tracksCache.set(created.trackId, created);
      await this.putRow('tracks', created as unknown as Record<string, unknown>);
      return created;
    }

    // Mirror SQLite LibraryDatabase: a track is an active library favorite ONLY if it is
    // non-deleted AND already in 全部歌曲. Favoriting a search-cached or previously-deleted
    // track always restores/promotes it into 全部歌曲 & 我喜欢的 and clears sync tombstones!
    const isActiveFavorite = Boolean(t.isFavorite && !t.deletedAt && this.isTrackInLibrary(t));
    const nextFav = !isActiveFavorite;
    if (nextFav) {
      const promotingOrRestoring = !this.isTrackInLibrary(t) || Boolean(t.deletedAt);
      let clearedTombstone = false;
      for (const k of this.buildTrackTombstoneKeys(t)) {
        if (this.deletedTrackTombstones.delete(k)) clearedTombstone = true;
      }
      if (clearedTombstone) await this.persistTombstones();
      const next: Track & { inLibrary?: boolean } = {
        ...t,
        isFavorite: true,
        deletedAt: null,
        addedAt: promotingOrRestoring ? now : t.addedAt,
        dedupeKey: t.dedupeKey || buildDedupeKey(t.title, t.artist, t.durationMs),
      };
      delete next.inLibrary;
      this.tracksCache.set(next.trackId, next);
      await this.putRow('tracks', next as unknown as Record<string, unknown>);
      return next;
    }

    const next: Track & { inLibrary?: boolean } = { ...t, isFavorite: false };
    delete next.inLibrary;
    this.tracksCache.set(next.trackId, next);
    await this.putRow('tracks', next as unknown as Record<string, unknown>);
    return next;
  }

  public async updateTrackMeta(
    trackId: string,
    patch: { title?: string; artist?: string; album?: string; coverCacheKey?: string | null; lyricRef?: string | null }
  ): Promise<Track | null> {
    const t = await this.getTrackById(trackId);
    if (!t) return null;
    const next: Track = {
      ...t,
      title: patch.title !== undefined ? patch.title : t.title,
      artist: patch.artist !== undefined ? patch.artist : t.artist,
      album: patch.album !== undefined ? patch.album : t.album,
      coverCacheKey: patch.coverCacheKey !== undefined ? patch.coverCacheKey : t.coverCacheKey,
      lyricRef: patch.lyricRef !== undefined ? patch.lyricRef : t.lyricRef,
    };
    next.dedupeKey = buildDedupeKey(next.title, next.artist, next.durationMs);
    await this.upsertTrack(next, { inLibrary: this.isTrackInLibrary(t) });
    return next;
  }

  public async purgeTracksBySource(source: Track['source']): Promise<{ purgedPlaylists: number; purgedTracks: number }> {
    const toRemove = Array.from(this.tracksCache.values()).filter((t) => t.source === source);
    for (const t of toRemove) {
      await this.deleteTrack(t.trackId);
    }
    const pls = (await this.getAll<Playlist>('playlists')).filter((p) => p.provider === source);
    for (const p of pls) {
      await this.deletePlaylist(p.playlistId);
    }
    // Zero-residue: evict any cached daily recommendations so logged-out provider tracks never linger in KV
    await this.deleteKvByPrefix('daily_recommendations_v1:');
    return { purgedPlaylists: pls.length, purgedTracks: toRemove.length };
  }

  // ---- Playlists ----

  public async listPlaylists(): Promise<Playlist[]> {
    const [pls, items] = await Promise.all([
      this.getAll<Playlist>('playlists'),
      this.getAll<PlaylistItemRow>('playlist_items'),
    ]);
    const counts = new Map<string, number>();
    for (const item of items) {
      const tr = this.tracksCache.get(item.trackId);
      if (tr && !tr.deletedAt) {
        counts.set(item.playlistId, (counts.get(item.playlistId) ?? 0) + 1);
      }
    }
    return pls
      .filter((p) => !p.deletedAt)
      .map((p) => ({ ...p, deletedAt: null, trackCount: counts.get(p.playlistId) ?? 0 }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public async listDeletedPlaylists(): Promise<Playlist[]> {
    const [pls, items] = await Promise.all([
      this.getAll<Playlist>('playlists'),
      this.getAll<PlaylistItemRow>('playlist_items'),
    ]);
    const counts = new Map<string, number>();
    for (const item of items) {
      counts.set(item.playlistId, (counts.get(item.playlistId) ?? 0) + 1);
    }
    return pls
      .filter((p) => Boolean(p.deletedAt))
      .map((p) => ({ ...p, trackCount: counts.get(p.playlistId) ?? p.trackCount ?? 0 }))
      .sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''));
  }

  public async createPlaylist(
    name: string,
    coverOverride: string | null = null,
    opts?: {
      kind?: Playlist['kind'];
      provider?: Playlist['provider'];
      providerPlaylistId?: string | null;
      playlistId?: string;
      description?: string | null;
      isPrivate?: boolean;
    }
  ): Promise<Playlist> {
    const playlistId = opts?.playlistId ?? uid('pl');
    const provider = opts?.provider ?? 'local';
    const providerPlaylistId = opts?.providerPlaylistId ?? null;
    const existing = await this.getRow<Playlist>('playlists', playlistId);
    const tombstoneAt = this.findPlaylistTombstoneSync({ playlistId, provider, providerPlaylistId });
    const resolvedDeletedAt = existing?.deletedAt ?? tombstoneAt ?? null;
    const pl: Playlist = {
      playlistId,
      kind: opts?.kind ?? 'custom',
      provider,
      providerPlaylistId,
      name: name.trim() || '新建歌单',
      description: opts?.description ?? existing?.description ?? null,
      coverOverride: coverOverride ?? existing?.coverOverride ?? null,
      isPrivate: Boolean(opts?.isPrivate),
      trackCount: existing?.trackCount ?? 0,
      updatedAt: new Date().toISOString(),
      deletedAt: resolvedDeletedAt,
    };
    await this.putRow('playlists', pl as unknown as Record<string, unknown>);
    return pl;
  }

  public async renamePlaylist(playlistId: string, name: string): Promise<Playlist | null> {
    const existing = await this.getRow<Playlist>('playlists', playlistId);
    if (!existing) return null;
    const next: Playlist = { ...existing, name: name.trim() || existing.name, updatedAt: new Date().toISOString() };
    await this.putRow('playlists', next as unknown as Record<string, unknown>);
    return next;
  }

  public async softDeletePlaylist(playlistId: string): Promise<Playlist | null> {
    const existing = await this.getRow<Playlist>('playlists', playlistId);
    if (!existing) return null;
    const deletedAt = existing.deletedAt || new Date().toISOString();
    const next: Playlist = { ...existing, deletedAt };
    await this.putRow('playlists', next as unknown as Record<string, unknown>);
    for (const k of this.buildPlaylistTombstoneKeys(next)) {
      this.deletedPlaylistTombstones.set(k, deletedAt);
    }
    await this.persistTombstones();

    // Cascade soft-delete tracks exclusive to this deleted playlist (not in any remaining active playlist)
    const [allPls, allItems] = await Promise.all([
      this.getAll<Playlist>('playlists'),
      this.getAll<PlaylistItemRow>('playlist_items'),
    ]);
    const activePlIds = new Set(allPls.filter((p) => !p.deletedAt).map((p) => p.playlistId));
    const trackIdsInActivePls = new Set(
      allItems.filter((i) => activePlIds.has(i.playlistId)).map((i) => i.trackId)
    );
    const exclusiveTrackIds = Array.from(
      new Set(
        allItems
          .filter((i) => i.playlistId === playlistId && !trackIdsInActivePls.has(i.trackId))
          .map((i) => i.trackId)
      )
    ).filter((tid) => {
      const tr = this.tracksCache.get(tid);
      return Boolean(tr && !tr.deletedAt && !tr.isFavorite);
    });
    if (exclusiveTrackIds.length > 0) {
      await this.softDeleteTracks(exclusiveTrackIds);
    }
    this.activePlaylistTrackIds = trackIdsInActivePls;
    return next;
  }

  public async restorePlaylist(playlistId: string): Promise<Playlist | null> {
    const existing = await this.getRow<Playlist>('playlists', playlistId);
    if (!existing) return null;
    const next: Playlist = { ...existing, deletedAt: null };
    await this.putRow('playlists', next as unknown as Record<string, unknown>);
    for (const k of this.buildPlaylistTombstoneKeys(next)) {
      this.deletedPlaylistTombstones.delete(k);
    }
    const items = (await this.getAll<PlaylistItemRow>('playlist_items')).filter(
      (i) => i.playlistId === playlistId
    );
    for (const item of items) {
      const tr = this.tracksCache.get(item.trackId);
      if (tr && (tr.deletedAt || !this.isTrackInLibrary(tr))) {
        const restoredTrack: Track & { inLibrary?: boolean } = { ...tr, deletedAt: null };
        delete restoredTrack.inLibrary;
        this.tracksCache.set(tr.trackId, restoredTrack);
        await this.putRow('tracks', restoredTrack as unknown as Record<string, unknown>);
        for (const k of this.buildTrackTombstoneKeys(restoredTrack)) {
          this.deletedTrackTombstones.delete(k);
        }
      }
    }
    await this.persistTombstones();
    await this.refreshActivePlaylistTrackIds();
    return next;
  }

  public async permanentlyDeletePlaylist(playlistId: string): Promise<void> {
    const existing = await this.getRow<Playlist>('playlists', playlistId);
    const deletedAt = existing?.deletedAt || new Date().toISOString();
    if (existing) {
      for (const k of this.buildPlaylistTombstoneKeys(existing)) {
        this.deletedPlaylistTombstones.set(k, deletedAt);
      }
    } else if (playlistId) {
      this.deletedPlaylistTombstones.set(`id:${playlistId}`, deletedAt);
    }
    const allItems = await this.getAll<PlaylistItemRow>('playlist_items');
    const inOtherPl = new Set(allItems.filter((i) => i.playlistId !== playlistId).map((i) => i.trackId));
    const exclusiveDeletedTrackIds = Array.from(
      new Set(allItems.filter((i) => i.playlistId === playlistId && !inOtherPl.has(i.trackId)).map((i) => i.trackId))
    ).filter((tid) => Boolean(this.tracksCache.get(tid)?.deletedAt));

    await this.persistTombstones();
    for (const tid of exclusiveDeletedTrackIds) {
      await this.permanentlyDeleteTrack(tid);
    }
    await this.deletePlaylist(playlistId);
  }

  public async restoreAllDeleted(): Promise<{ restoredTracks: number; restoredPlaylists: number }> {
    const deletedTracks = this.listDeletedTracks();
    const deletedPlaylists = await this.listDeletedPlaylists();
    for (const tr of deletedTracks) {
      const next: Track & { inLibrary?: boolean } = { ...tr, deletedAt: null };
      delete next.inLibrary;
      this.tracksCache.set(tr.trackId, next);
      await this.putRow('tracks', next as unknown as Record<string, unknown>);
      for (const k of this.buildTrackTombstoneKeys(next)) {
        this.deletedTrackTombstones.delete(k);
      }
    }
    for (const pl of deletedPlaylists) {
      const next: Playlist = { ...pl, deletedAt: null };
      await this.putRow('playlists', next as unknown as Record<string, unknown>);
      for (const k of this.buildPlaylistTombstoneKeys(next)) {
        this.deletedPlaylistTombstones.delete(k);
      }
    }
    await this.persistTombstones();
    await this.refreshActivePlaylistTrackIds();
    return {
      restoredTracks: deletedTracks.length,
      restoredPlaylists: deletedPlaylists.length,
    };
  }

  public async emptyDeletedTrash(): Promise<{ deletedTracks: number; deletedPlaylists: number }> {
    const deletedTracks = this.listDeletedTracks();
    const deletedPlaylists = await this.listDeletedPlaylists();
    const now = new Date().toISOString();
    for (const tr of deletedTracks) {
      for (const k of this.buildTrackTombstoneKeys(tr)) {
        this.deletedTrackTombstones.set(k, tr.deletedAt || now);
      }
      await this.deleteTrack(tr.trackId);
    }
    for (const pl of deletedPlaylists) {
      for (const k of this.buildPlaylistTombstoneKeys(pl)) {
        this.deletedPlaylistTombstones.set(k, pl.deletedAt || now);
      }
      await this.deletePlaylist(pl.playlistId);
    }
    await this.persistTombstones();
    return {
      deletedTracks: deletedTracks.length,
      deletedPlaylists: deletedPlaylists.length,
    };
  }

  public async deletePlaylist(playlistId: string): Promise<void> {
    await this.deleteRow('playlists', playlistId);
    const items = await this.getAll<PlaylistItemRow>('playlist_items');
    for (const item of items) {
      if (item.playlistId === playlistId) {
        await this.deleteRow('playlist_items', item.id);
      }
    }
    await this.refreshActivePlaylistTrackIds();
  }

  public async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const items = (await this.getAll<PlaylistItemRow>('playlist_items'))
      .filter((i) => i.playlistId === playlistId)
      .sort((a, b) => a.position - b.position);
    const out: Track[] = [];
    for (const item of items) {
      const t = await this.getTrackById(item.trackId);
      if (t && !t.deletedAt) out.push(t);
    }
    return out;
  }

  public async addTracksToPlaylist(playlistId: string, trackIds: string[]): Promise<void> {
    if (!playlistId || playlistId.startsWith('modpl:')) return;
    const existing = (await this.getAll<PlaylistItemRow>('playlist_items')).filter((i) => i.playlistId === playlistId);
    let maxPos = existing.reduce((m, x) => Math.max(m, x.position), -1);
    const existingSet = new Set(existing.map((x) => x.trackId));
    let clearedAnyTombstone = false;
    const now = new Date().toISOString();
    for (const tid of trackIds) {
      if (!tid || tid.startsWith('mod:')) continue;
      // Promote ephemeral online search track (or restore soft-deleted track) into user library when explicitly added to a playlist
      const cachedTrack = this.tracksCache.get(tid);
      if (cachedTrack && (!this.isTrackInLibrary(cachedTrack) || Boolean(cachedTrack.deletedAt))) {
        for (const k of this.buildTrackTombstoneKeys(cachedTrack)) {
          if (this.deletedTrackTombstones.delete(k)) clearedAnyTombstone = true;
        }
        const promoted: Track & { inLibrary?: boolean } = {
          ...cachedTrack,
          deletedAt: null,
          addedAt: now,
          dedupeKey: cachedTrack.dedupeKey || buildDedupeKey(cachedTrack.title, cachedTrack.artist, cachedTrack.durationMs),
        };
        delete promoted.inLibrary;
        this.tracksCache.set(promoted.trackId, promoted);
        await this.putRow('tracks', promoted as unknown as Record<string, unknown>);
      }
      if (existingSet.has(tid)) continue;
      maxPos += 1;
      await this.putRow('playlist_items', {
        id: `${playlistId}:${tid}`,
        playlistId,
        trackId: tid,
        position: maxPos,
        addedAt: now,
      });
      existingSet.add(tid);
    }
    if (clearedAnyTombstone) {
      await this.persistTombstones();
    }
    const pl = await this.getRow<Playlist>('playlists', playlistId);
    if (pl) {
      await this.putRow('playlists', { ...pl, trackCount: existingSet.size, updatedAt: new Date().toISOString() });
    }
    await this.refreshActivePlaylistTrackIds();
  }

  private async demoteOrphanedOnlineTracks(candidateTrackIds: Iterable<string>): Promise<number> {
    const uniqueCandidates = Array.from(new Set(candidateTrackIds)).filter(Boolean);
    if (uniqueCandidates.length === 0) return 0;
    const onlineSources = new Set<Track['source']>(['netease', 'kugou', 'qq', 'qishui', 'navidrome']);
    const [allPls, allItems] = await Promise.all([
      this.getAll<Playlist>('playlists'),
      this.getAll<PlaylistItemRow>('playlist_items'),
    ]);
    const activePlIds = new Set(allPls.filter((p) => !p.deletedAt).map((p) => p.playlistId));
    const trackIdsInActivePls = new Set(
      allItems.filter((i) => activePlIds.has(i.playlistId)).map((i) => i.trackId)
    );
    let demotedCount = 0;
    for (const tid of uniqueCandidates) {
      if (trackIdsInActivePls.has(tid)) continue;
      const tr = this.tracksCache.get(tid);
      if (tr && onlineSources.has(tr.source) && !tr.isFavorite && !tr.deletedAt && this.isTrackInLibrary(tr)) {
        const next: Track & { inLibrary?: boolean } = { ...tr, inLibrary: false };
        this.tracksCache.set(tid, next);
        await this.putRow('tracks', next as unknown as Record<string, unknown>);
        demotedCount += 1;
      }
    }
    return demotedCount;
  }

  public async removeTrackFromPlaylist(playlistId: string, trackId: string): Promise<void> {
    await this.deleteRow('playlist_items', `${playlistId}:${trackId}`);
    const remaining = (await this.getAll<PlaylistItemRow>('playlist_items')).filter((i) => i.playlistId === playlistId);
    const pl = await this.getRow<Playlist>('playlists', playlistId);
    if (pl) {
      await this.putRow('playlists', { ...pl, trackCount: remaining.length, updatedAt: new Date().toISOString() });
    }
    await this.demoteOrphanedOnlineTracks([trackId]);
    await this.refreshActivePlaylistTrackIds();
  }

  public async reorderPlaylistTracks(playlistId: string, orderedTrackIds: string[]): Promise<void> {
    for (let i = 0; i < orderedTrackIds.length; i++) {
      const tid = orderedTrackIds[i];
      await this.putRow('playlist_items', {
        id: `${playlistId}:${tid}`,
        playlistId,
        trackId: tid,
        position: i,
        addedAt: new Date().toISOString(),
      });
    }
  }

  public async replacePlaylistTracks(playlistId: string, orderedTrackIds: string[]): Promise<void> {
    if (!playlistId || playlistId.startsWith('modpl:')) return;
    const pl = await this.getRow<Playlist>('playlists', playlistId);
    const isActivePlaylist = Boolean(pl && !pl.deletedAt);
    const existing = (await this.getAll<PlaylistItemRow>('playlist_items')).filter(
      (i) => i.playlistId === playlistId
    );
    const prevIds = existing.map((i) => i.trackId);
    for (const item of existing) {
      await this.deleteRow('playlist_items', item.id);
    }
    const now = new Date().toISOString();
    const seen = new Set<string>();
    let pos = 0;
    for (const tid of orderedTrackIds) {
      if (!tid || tid.startsWith('mod:') || seen.has(tid)) continue;
      seen.add(tid);
      const cachedTrack = this.tracksCache.get(tid);
      if (isActivePlaylist && cachedTrack && !this.isTrackInLibrary(cachedTrack)) {
        await this.upsertTrack(cachedTrack, { inLibrary: true });
      }
      await this.putRow('playlist_items', {
        id: `${playlistId}:${tid}`,
        playlistId,
        trackId: tid,
        position: pos++,
        addedAt: now,
      });
    }
    if (pl) {
      await this.putRow('playlists', { ...pl, trackCount: seen.size, updatedAt: now });
    }
    const removedIds = prevIds.filter((tid) => !seen.has(tid));
    if (removedIds.length > 0) {
      await this.demoteOrphanedOnlineTracks(removedIds);
    }
    await this.refreshActivePlaylistTrackIds();
  }

  public async pruneRemovedProviderPlaylists(
    provider: Track['source'],
    activePlaylistIds: readonly string[]
  ): Promise<{ removedPlaylists: number; removedOrphanTracks: number }> {
    const activeSet = new Set(activePlaylistIds);
    const pls = (await this.getAll<Playlist>('playlists')).filter(
      (p) => p.kind === 'provider_synced' && p.provider === provider && !p.deletedAt && !activeSet.has(p.playlistId)
    );
    if (pls.length === 0) {
      return { removedPlaylists: 0, removedOrphanTracks: 0 };
    }
    const staleIds = new Set(pls.map((p) => p.playlistId));
    const allItems = await this.getAll<PlaylistItemRow>('playlist_items');
    const candidateTrackIds = allItems
      .filter((i) => staleIds.has(i.playlistId))
      .map((i) => i.trackId);
    for (const pl of pls) {
      await this.deletePlaylist(pl.playlistId);
    }
    const removedOrphanTracks = await this.demoteOrphanedOnlineTracks(candidateTrackIds);
    return { removedPlaylists: pls.length, removedOrphanTracks };
  }

  // ---- Queue ----

  public getQueueSnapshotSync(): QueueSnapshot {
    const items: QueueItem[] = this.queueCache
      .map((item, idx) => ({
        ...item,
        position: idx,
        track: this.tracksCache.get(item.trackId) ?? item.track,
      }))
      .filter((i) => Boolean(i.track && !i.track.deletedAt));
    return {
      queueEpoch: this.queueEpoch,
      items,
      currentQueueItemId: this.currentQueueItemId,
    };
  }

  private enqueueQueuePersist<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.queuePersistChain ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(() => fn());
    this.queuePersistChain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async replaceQueueItems(items: QueueItem[], bumpEpoch = true): Promise<QueueSnapshot> {
    if (bumpEpoch) this.queueEpoch += 1;
    this.queueCache = items.map((item, idx) => ({
      queueItemId: item.queueItemId,
      trackId: item.trackId,
      position: idx,
      origin: item.origin,
      aiProposalId: item.aiProposalId ?? null,
    }));
    if (this.currentQueueItemId && !this.queueCache.some((q) => q.queueItemId === this.currentQueueItemId)) {
      this.currentQueueItemId = this.queueCache[0]?.queueItemId ?? null;
    }

    // Update in-memory mirrors immediately and commit a SINGLE atomic multi-store IDB transaction
    // serialized through `queuePersistChain` so 1,000-track Android queues commit in ~5ms with zero interleaving!
    const snapshotItems = [...this.queueCache];
    const snapshotMeta = { currentQueueItemId: this.currentQueueItemId, queueEpoch: this.queueEpoch };
    const queueMem = this.mem.get('queue_items')!;
    queueMem.clear();
    for (const item of snapshotItems) {
      queueMem.set(item.queueItemId, item);
    }
    this.mem.get('kv_settings')!.set('queue_meta', { key: 'queue_meta', value: snapshotMeta });

    await this.enqueueQueuePersist(async () => {
      await this.withIdb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(['queue_items', 'kv_settings'], 'readwrite');
            const qStore = tx.objectStore('queue_items');
            qStore.clear();
            for (const item of snapshotItems) {
              qStore.put(item as unknown as Record<string, unknown>);
            }
            tx.objectStore('kv_settings').put({ key: 'queue_meta', value: snapshotMeta });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error('IDB atomic queue replace failed'));
            tx.onabort = () => reject(tx.error ?? new Error('IDB atomic queue replace aborted'));
          }),
        () => undefined
      );
    });
    return this.getQueueSnapshotSync();
  }

  public async setQueueTracks(
    trackIds: string[],
    startTrackId?: string | null,
    origin: QueueOrigin = 'manual'
  ): Promise<QueueSnapshot> {
    const safeIds = trackIds.filter((tid) => Boolean(tid) && !tid.startsWith('mod:'));
    const items: QueueItem[] = safeIds.map((tid, idx) => ({
      queueItemId: uid('q'),
      trackId: tid,
      position: idx,
      origin,
      aiProposalId: null,
    }));
    const startItem = startTrackId ? items.find((i) => i.trackId === startTrackId) : items[0];
    this.currentQueueItemId = startItem?.queueItemId ?? null;
    return this.replaceQueueItems(items, true);
  }

  public async enqueueTracks(
    trackIds: string[],
    mode: 'next' | 'end',
    origin: QueueOrigin = 'manual',
    aiProposalId: string | null = null,
    options?: { skipEpochBump?: boolean }
  ): Promise<QueueSnapshot> {
    const safeIds = trackIds.filter((tid) => Boolean(tid) && !tid.startsWith('mod:'));
    if (safeIds.length === 0) return this.getQueueSnapshotSync();
    const newItems: QueueItem[] = safeIds.map((tid) => ({
      queueItemId: uid('q'),
      trackId: tid,
      position: 0,
      origin,
      aiProposalId,
    }));
    const list = [...this.queueCache];
    if (mode === 'next') {
      const curIdx = list.findIndex((x) => x.queueItemId === this.currentQueueItemId);
      const insertAt = curIdx >= 0 ? curIdx + 1 : 0;
      list.splice(insertAt, 0, ...newItems);
    } else {
      list.push(...newItems);
    }
    if (!this.currentQueueItemId && list[0]) {
      this.currentQueueItemId = list[0].queueItemId;
    }
    return this.replaceQueueItems(list, !options?.skipEpochBump);
  }

  public enqueueTracksSync(
    trackIds: string[],
    mode: 'next' | 'end',
    origin: QueueOrigin,
    aiProposalId: string | null,
    options?: { skipEpochBump?: boolean }
  ): QueueSnapshot {
    const safeIds = trackIds.filter((tid) => Boolean(tid) && !tid.startsWith('mod:'));
    if (safeIds.length === 0) return this.getQueueSnapshotSync();
    const newItems: QueueItem[] = safeIds.map((tid) => ({
      queueItemId: uid('q'),
      trackId: tid,
      position: 0,
      origin,
      aiProposalId,
    }));
    const list = [...this.queueCache];
    if (mode === 'next') {
      const curIdx = list.findIndex((x) => x.queueItemId === this.currentQueueItemId);
      list.splice(curIdx >= 0 ? curIdx + 1 : 0, 0, ...newItems);
    } else {
      list.push(...newItems);
    }
    if (!options?.skipEpochBump) this.queueEpoch += 1;
    this.queueCache = list.map((it, idx) => ({ ...it, position: idx }));
    void this.replaceQueueItems(this.queueCache, false);
    return this.getQueueSnapshotSync();
  }

  public removeQueueItemsByProposalSync(aiProposalId: string): QueueSnapshot {
    this.queueCache = this.queueCache
      .filter((x) => x.aiProposalId !== aiProposalId)
      .map((it, idx) => ({ ...it, position: idx }));
    void this.replaceQueueItems(this.queueCache, false);
    return this.getQueueSnapshotSync();
  }

  public async removeQueueItem(queueItemId: string): Promise<QueueSnapshot> {
    const next = this.queueCache.filter((q) => q.queueItemId !== queueItemId);
    return this.replaceQueueItems(next, true);
  }

  public async reorderQueue(fromIndex: number, toIndex: number): Promise<QueueSnapshot> {
    // Operate strictly on the visible (non-deleted) queue snapshot so UI drag indices match 1:1
    // even if a previously queued track was soft-deleted!
    const list = [...this.getQueueSnapshotSync().items];
    if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length) {
      return this.getQueueSnapshotSync();
    }
    const [moved] = list.splice(fromIndex, 1);
    list.splice(toIndex, 0, moved);
    return this.replaceQueueItems(list, true);
  }

  public async clearQueue(): Promise<QueueSnapshot> {
    this.currentQueueItemId = null;
    return this.replaceQueueItems([], true);
  }

  public async setCurrentQueueItem(queueItemId: string | null): Promise<QueueSnapshot> {
    this.currentQueueItemId = queueItemId;
    const snapshotMeta = { currentQueueItemId: this.currentQueueItemId, queueEpoch: this.queueEpoch };
    await this.enqueueQueuePersist(() => this.setKv('queue_meta', snapshotMeta));
    return this.getQueueSnapshotSync();
  }

  // ---- Acoustic Profiles & Beat Grids & Lyrics & Themes ----

  public getAcousticProfileSync(trackId: string): AcousticProfile | null {
    return this.acousticCache.get(trackId) ?? null;
  }

  public listAllAcousticProfilesSync(): Map<string, AcousticProfile> {
    return new Map(this.acousticCache);
  }

  public async saveAcousticProfile(profile: AcousticProfile): Promise<void> {
    this.acousticCache.set(profile.trackId, profile);
    await this.putRow('acoustic_profiles', profile as unknown as Record<string, unknown>);
  }

  public getBeatGridSync(trackId: string): TrackBeatGrid | null {
    return this.beatGridCache.get(trackId) ?? null;
  }

  public listAllBeatGridsSync(): Map<string, TrackBeatGrid> {
    return new Map(this.beatGridCache);
  }

  public async saveBeatGrid(grid: TrackBeatGrid): Promise<void> {
    this.beatGridCache.set(grid.trackId, grid);
    await this.putRow('track_beat_grids', grid as unknown as Record<string, unknown>);
  }

  public async getLyricPrefs(trackId: string): Promise<TrackLyricPrefs | null> {
    return this.getRow<TrackLyricPrefs>('track_lyric_prefs', trackId);
  }

  public async saveLyricPrefs(
    trackId: string,
    patch: { offsetMs?: number; preferredSource?: string | null }
  ): Promise<TrackLyricPrefs> {
    const prev = await this.getLyricPrefs(trackId);
    const next: TrackLyricPrefs = {
      trackId,
      offsetMs: patch.offsetMs !== undefined ? patch.offsetMs : prev?.offsetMs ?? 0,
      preferredSource: patch.preferredSource !== undefined ? patch.preferredSource : prev?.preferredSource ?? null,
      updatedAt: new Date().toISOString(),
    };
    await this.putRow('track_lyric_prefs', next as unknown as Record<string, unknown>);
    return next;
  }

  public async getCachedLyrics(trackId: string): Promise<ParsedLyrics | null> {
    return this.getKv<ParsedLyrics>(`lyric_cache:${trackId}`);
  }

  public async saveCachedLyrics(trackId: string, lyrics: ParsedLyrics): Promise<void> {
    await this.setKv(`lyric_cache:${trackId}`, lyrics);
  }

  public async getTrackTheme(trackId: string): Promise<TrackMoodTheme | null> {
    return this.getRow<TrackMoodTheme>('track_themes', trackId);
  }

  public async saveTrackTheme(theme: TrackMoodTheme): Promise<void> {
    await this.putRow('track_themes', theme as unknown as Record<string, unknown>);
  }

  // ---- Song Notes ----

  public async listSongNotes(trackId?: string): Promise<SongNote[]> {
    const all = await this.getAll<SongNote>('song_notes');
    const filtered = trackId ? all.filter((n) => n.trackId === trackId) : all;
    return filtered
      .map((n) => {
        const t = this.tracksCache.get(n.trackId);
        return {
          ...n,
          trackTitle: t?.title ?? n.trackTitle ?? '未知曲目',
          trackArtist: t?.artist ?? n.trackArtist ?? 'Aurune',
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addSongNote(params: {
    trackId: string;
    timestampSec: number;
    lyricExcerpt: string;
    content: string;
    moodTag?: string | null;
  }): Promise<SongNote> {
    const now = new Date().toISOString();
    const t = this.tracksCache.get(params.trackId);
    const note: SongNote = {
      noteId: uid('note'),
      trackId: params.trackId,
      timestampSec: Math.max(0, Number(params.timestampSec || 0)),
      lyricExcerpt: String(params.lyricExcerpt || '').trim(),
      content: String(params.content || '').trim(),
      moodTag: params.moodTag ?? null,
      createdAt: now,
      updatedAt: now,
      trackTitle: t?.title ?? '未知曲目',
      trackArtist: t?.artist ?? 'Aurune',
    };
    await this.putRow('song_notes', note as unknown as Record<string, unknown>);
    return note;
  }

  public async updateSongNote(
    noteId: string,
    patch: { content?: string; moodTag?: string | null }
  ): Promise<SongNote | null> {
    const existing = await this.getRow<SongNote>('song_notes', noteId);
    if (!existing) return null;
    const next: SongNote = {
      ...existing,
      content: patch.content !== undefined ? patch.content.trim() : existing.content,
      moodTag: patch.moodTag !== undefined ? patch.moodTag : existing.moodTag,
      updatedAt: new Date().toISOString(),
    };
    await this.putRow('song_notes', next as unknown as Record<string, unknown>);
    return next;
  }

  public async deleteSongNote(noteId: string): Promise<void> {
    await this.applyNoteChange(noteId, { kind: 'delete' });
  }

  /** Deleted note ids → deletion time, kept so cloud sync can tell other devices. */
  public async getSongNoteTombstones(): Promise<Record<string, string>> {
    return (await this.getKv<Record<string, string>>('sync_note_tombstones')) ?? {};
  }

  /** Applies a note deletion received from sync unless the note was edited here afterwards. */
  public async applySyncedSongNoteDeletion(noteId: string, deletedAt: string): Promise<void> {
    await this.applyNoteChange(noteId, { kind: 'delete', deletedAt });
  }

  /** Applies a new or edited note received from sync unless this device has a newer version or deletion. */
  public async applySyncedSongNote(note: SongNote): Promise<void> {
    await this.applyNoteChange(note.noteId, { kind: 'edit', note });
  }

  // All notes share one tombstone map. Read and change both stores in one transaction
  // so concurrent syncs (including other tabs) cannot overwrite each other's deletions.
  private async applyNoteChange(
    noteId: string,
    change: { kind: 'delete'; deletedAt?: string } | { kind: 'edit'; note: SongNote }
  ): Promise<void> {
    const key = 'sync_note_tombstones';
    type Tombstones = Record<string, string>;
    const resolveChange = (existing?: SongNote, tombstones: Tombstones = {}) => {
      const updated = existing ? Date.parse(existing.updatedAt) || 0 : 0;
      const previous = tombstones[noteId];
      const deleted = previous ? Date.parse(previous) : -Infinity;
      if (change.kind === 'delete') {
        if (!existing && change.deletedAt === undefined) return;
        const deletedAt = change.deletedAt ?? new Date(Math.max(Date.now(), updated + 1)).toISOString();
        const incoming = Date.parse(deletedAt);
        if (!Number.isFinite(incoming) || (existing && updated > incoming) || deleted >= incoming) return;
        return { note: null, tombstones: { ...tombstones, [noteId]: deletedAt } };
      }
      const incoming = Date.parse(change.note.updatedAt) || 0;
      if ((existing && updated > incoming) || deleted >= incoming) return;
      const note = { ...existing, ...change.note };
      if (!previous) return { note };
      const { [noteId]: _revived, ...rest } = tombstones;
      return { note, tombstones: rest };
    };

    const notes = this.mem.get('song_notes')!;
    const kv = this.mem.get('kv_settings')!;
    const mirror = (result: ReturnType<typeof resolveChange>) => {
      if (!result) return;
      if (result.note) notes.set(noteId, result.note);
      else notes.delete(noteId);
      if (result.tombstones) kv.set(key, { key, value: result.tombstones });
    };
    await this.withIdb(
      (db) => new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['song_notes', 'kv_settings'], 'readwrite');
        const store = tx.objectStore('song_notes');
        const settings = tx.objectStore('kv_settings');
        const row = store.get(noteId);
        const saved = settings.get(key);
        let result: ReturnType<typeof resolveChange>;
        saved.onsuccess = () => {
          result = resolveChange(row.result, saved.result?.value);
          if (!result) return;
          if (result.note) store.put(result.note);
          else store.delete(noteId);
          if (result.tombstones) settings.put({ key, value: result.tombstones });
        };
        tx.oncomplete = () => {
          mirror(result);
          resolve();
        };
        tx.onabort = () => reject(tx.error ?? new Error('IDB note change aborted'));
      }),
      () => {
        const saved = kv.get(key) as { value: Tombstones } | undefined;
        mirror(resolveChange(notes.get(noteId) as SongNote | undefined, saved?.value));
      }
    );
  }

  public async exportSongNotesMarkdown(trackId?: string): Promise<string> {
    const notes = await this.listSongNotes(trackId);
    const fmtTs = (sec: number) => {
      const m = Math.floor(sec / 60);
      const s = Math.floor(sec % 60);
      return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    };
    const lines: string[] = [
      '# Aurune · 私密听歌日记',
      '',
      `> 导出时间：${new Date().toISOString().slice(0, 19).replace('T', ' ')} · 共 ${notes.length} 条批注`,
      '',
    ];
    for (const n of notes) {
      lines.push(`## 《${n.trackTitle || '未知曲目'}》 — ${n.trackArtist || 'Aurune'}`);
      lines.push('');
      lines.push(`### [${fmtTs(n.timestampSec)}] ${n.moodTag ? `\`${n.moodTag}\`` : ''}`.trim());
      if (n.lyricExcerpt) lines.push(`> ${n.lyricExcerpt}`);
      lines.push('');
      lines.push(n.content);
      lines.push('');
      lines.push(`_${n.createdAt.slice(0, 16).replace('T', ' ')}_`);
      lines.push('');
    }
    return lines.join('\n');
  }

  // ---- Play History & Harbor Wrapped ----

  public async recordPlayHistory(trackId: string, sceneUsed: SceneId, listenedMs: number): Promise<void> {
    const row: PlayHistoryRow = {
      id: uid('hist'),
      trackId,
      sceneUsed,
      listenedMs: Math.max(0, Math.round(listenedMs)),
      playedAt: new Date().toISOString(),
    };
    await this.putRow('play_history', row as unknown as Record<string, unknown>);
  }

  public async getRecentPlayedTrackIds(limit = 40): Promise<string[]> {
    const rows = (await this.getAll<PlayHistoryRow>('play_history')).sort((a, b) =>
      b.playedAt.localeCompare(a.playedAt)
    );
    const seen = new Set<string>();
    const out: string[] = [];
    for (const r of rows) {
      if (seen.has(r.trackId)) continue;
      const t = this.tracksCache.get(r.trackId);
      if (t && !t.deletedAt) {
        seen.add(r.trackId);
        out.push(r.trackId);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  /**
   * Garbage-collects stale unreferenced ephemeral online cache tracks (`inLibrary: false`)
   * beyond `maxKeep` newest entries so Android/Web IndexedDB + cold-start `tracksCache` stay lean forever.
   */
  public async pruneStaleEphemeralTracks(keepTrackIds?: Iterable<string>, maxKeep = 120): Promise<number> {
    const cap = Math.max(20, Math.floor(maxKeep));
    const keepSet = new Set<string>(keepTrackIds ?? []);
    const ephemeral = Array.from(this.tracksCache.values()).filter(
      (t) => !this.isTrackInLibrary(t) && !t.isFavorite && !t.deletedAt && !keepSet.has(t.trackId)
    );
    if (ephemeral.length <= cap) return 0;

    const [pItems, history, notes] = await Promise.all([
      this.getAll<PlaylistItemRow>('playlist_items'),
      this.getAll<PlayHistoryRow>('play_history'),
      this.getAll<SongNote>('song_notes'),
    ]);
    const referenced = new Set<string>([
      ...pItems.map((i) => i.trackId),
      ...this.queueCache.map((q) => q.trackId),
      ...history.map((h) => h.trackId),
      ...notes.map((n) => n.trackId),
    ]);
    const unreferenced = ephemeral
      .filter((t) => !referenced.has(t.trackId))
      .sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''));

    if (unreferenced.length <= cap) return 0;
    const toDelete = unreferenced.slice(cap);
    for (const t of toDelete) {
      this.tracksCache.delete(t.trackId);
      await this.deleteRow('tracks', t.trackId);
    }
    return toDelete.length;
  }

  public async getRecentTracks(limit = 12): Promise<Track[]> {
    const rows = (await this.getAll<PlayHistoryRow>('play_history')).sort((a, b) =>
      b.playedAt.localeCompare(a.playedAt)
    );
    const seen = new Set<string>();
    const out: Track[] = [];
    for (const r of rows) {
      if (seen.has(r.trackId)) continue;
      const t = this.tracksCache.get(r.trackId);
      if (t && !t.deletedAt) {
        seen.add(r.trackId);
        out.push(t);
        if (out.length >= limit) break;
      }
    }
    if (out.length < limit) {
      const rest = this.getAllTracksSync().filter((t) => !seen.has(t.trackId));
      out.push(...rest.slice(0, limit - out.length));
    }
    return out;
  }

  public async getListeningSummary(): Promise<ListeningLogSummary> {
    const rows = await this.getAll<PlayHistoryRow>('play_history');
    let totalListenedMs = 0;
    let lateNightPlays = 0;
    const sceneCount = new Map<SceneId, number>();
    const trackStats = new Map<string, { playCount: number; listenedMs: number }>();
    const dayMap = new Map<string, number>();

    for (const r of rows) {
      totalListenedMs += r.listenedMs;
      const dt = new Date(r.playedAt);
      const h = dt.getHours();
      if (h >= 22 || h < 5) lateNightPlays += 1;
      sceneCount.set(r.sceneUsed, (sceneCount.get(r.sceneUsed) ?? 0) + 1);
      const prev = trackStats.get(r.trackId) ?? { playCount: 0, listenedMs: 0 };
      prev.playCount += 1;
      prev.listenedMs += r.listenedMs;
      trackStats.set(r.trackId, prev);
      const dateKey = r.playedAt.slice(0, 10);
      dayMap.set(dateKey, (dayMap.get(dateKey) ?? 0) + r.listenedMs);
    }

    let favoriteScene: SceneId = 'startide';
    let topSceneN = -1;
    for (const [s, n] of sceneCount.entries()) {
      if (n > topSceneN) {
        favoriteScene = s;
        topSceneN = n;
      }
    }

    const recentDaysMs = Array.from(dayMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-14)
      .map(([date, listenedMs]) => ({ date, listenedMs }));

    const topTracks: Array<{ track: Track; playCount: number; listenedMs: number }> = [];
    for (const [tid, st] of Array.from(trackStats.entries()).sort((a, b) => b[1].playCount - a[1].playCount)) {
      const t = this.tracksCache.get(tid);
      if (t && !t.deletedAt) {
        topTracks.push({ track: t, playCount: st.playCount, listenedMs: st.listenedMs });
        if (topTracks.length >= 5) break;
      }
    }

    return {
      totalListenedMs,
      totalPlays: rows.length,
      lateNightPlays,
      favoriteScene,
      recentDaysMs,
      topTracks,
    };
  }

  public async getHarborWrappedSummary(period: WrappedPeriod): Promise<HarborWrappedSummary> {
    const now = Date.now();
    const cutoffMs =
      period === 'month'
        ? now - 30 * 86400_000
        : period === 'quarter'
          ? now - 90 * 86400_000
          : period === 'year'
            ? now - 365 * 86400_000
            : 0;
    const periodLabel =
      period === 'month' ? '近 30 天' : period === 'quarter' ? '本季度' : period === 'year' ? '年度回忆' : '全部时光';

    const rows = (await this.getAll<PlayHistoryRow>('play_history')).filter(
      (r) => !cutoffMs || new Date(r.playedAt).getTime() >= cutoffMs
    );
    const hourlyDistribution = new Array<number>(24).fill(0);
    const sceneMap = new Map<SceneId, number>();
    const trackMap = new Map<string, { playCount: number; listenedMs: number }>();
    let totalListenedMs = 0;
    let lateNightPlays = 0;

    for (const r of rows) {
      totalListenedMs += r.listenedMs;
      const h = new Date(r.playedAt).getHours();
      hourlyDistribution[h] += 1;
      if (h >= 22 || h < 5) lateNightPlays += 1;
      sceneMap.set(r.sceneUsed, (sceneMap.get(r.sceneUsed) ?? 0) + 1);
      const prev = trackMap.get(r.trackId) ?? { playCount: 0, listenedMs: 0 };
      prev.playCount += 1;
      prev.listenedMs += r.listenedMs;
      trackMap.set(r.trackId, prev);
    }

    const sceneBreakdown = Array.from(sceneMap.entries())
      .map(([scene, count]) => ({ scene, count }))
      .sort((a, b) => b.count - a.count);
    const topScene: SceneId = sceneBreakdown[0]?.scene ?? 'startide';

    const bpmBuckets = [
      { label: '舒缓 <85', count: 0 },
      { label: '中板 85–110', count: 0 },
      { label: '轻快 110–130', count: 0 },
      { label: '高燃 >130', count: 0 },
    ];
    const camelotMap = new Map<string, number>();
    let bpmSum = 0;
    let bpmCount = 0;

    for (const [tid, stat] of trackMap.entries()) {
      const grid = this.beatGridCache.get(tid);
      const ac = this.acousticCache.get(tid);
      const bpm = grid?.bpm ?? ac?.bpm ?? 0;
      if (bpm > 0) {
        bpmSum += bpm * stat.playCount;
        bpmCount += stat.playCount;
        if (bpm < 85) bpmBuckets[0].count += stat.playCount;
        else if (bpm < 110) bpmBuckets[1].count += stat.playCount;
        else if (bpm < 130) bpmBuckets[2].count += stat.playCount;
        else bpmBuckets[3].count += stat.playCount;
      }
      if (grid?.camelotKey) {
        camelotMap.set(grid.camelotKey, (camelotMap.get(grid.camelotKey) ?? 0) + stat.playCount);
      }
    }

    const topTracks = Array.from(trackMap.entries())
      .sort((a, b) => b[1].playCount - a[1].playCount || b[1].listenedMs - a[1].listenedMs)
      .filter(([tid]) => {
        const t = this.tracksCache.get(tid);
        return Boolean(t && !t.deletedAt);
      })
      .slice(0, 5)
      .map(([tid, stat]) => {
        const t = this.tracksCache.get(tid);
        return {
          trackId: tid,
          title: t?.title ?? '未知曲目',
          artist: t?.artist ?? 'Aurune',
          album: t?.album ?? '',
          playCount: stat.playCount,
          listenedMs: stat.listenedMs,
          coverCacheKey: t?.coverCacheKey ?? null,
        };
      });

    const notes = await this.listSongNotes();
    const featuredNotes = notes.slice(0, 3).map((n) => ({
      noteId: n.noteId,
      trackTitle: n.trackTitle ?? '未知曲目',
      trackArtist: n.trackArtist ?? 'Aurune',
      timestampSec: n.timestampSec,
      lyricExcerpt: n.lyricExcerpt,
      content: n.content,
      createdAt: n.createdAt,
    }));

    const lateRatio = rows.length > 0 ? lateNightPlays / rows.length : 0;
    const personaTitle =
      lateRatio >= 0.45 ? '深夜星轨守望者' : bpmCount > 0 && bpmSum / bpmCount > 118 ? '高燃声场漫游者' : '沉浸光影拾音人';
    const personaSubtitle =
      lateRatio >= 0.45
        ? '你偏爱在夜色降临后，把旋律交予星海与空间混响'
        : '每一段无损旋律都在你的专属声场里留下清晰回响';

    return {
      period,
      periodLabel,
      generatedAt: new Date().toISOString(),
      totalListenedMs,
      totalPlays: rows.length,
      uniqueTracks: trackMap.size,
      lateNightPlays,
      hourlyDistribution,
      topScene,
      sceneBreakdown,
      avgBpm: bpmCount > 0 ? Math.round(bpmSum / bpmCount) : 96,
      bpmDistribution: bpmBuckets,
      topCamelotKeys: Array.from(camelotMap.entries())
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6),
      topTracks,
      featuredNotes,
      personaTitle,
      personaSubtitle,
    };
  }

  // ---- Auxiliary Stores (Navidrome / MeloMods) ----

  public async getNavidromeConfig(): Promise<NavidromeServerConfig | null> {
    return this.getKv<NavidromeServerConfig>('navidrome_cfg');
  }

  public async saveNavidromeConfig(cfg: NavidromeServerConfig | null): Promise<void> {
    if (!cfg) await this.deleteKv('navidrome_cfg');
    else await this.setKv('navidrome_cfg', cfg);
  }

  public async getMeloMods(): Promise<MeloModItem[]> {
    return (await this.getKv<MeloModItem[]>('melomods')) ?? [];
  }

  public async saveMeloMods(mods: MeloModItem[]): Promise<void> {
    await this.setKv('melomods', mods);
  }
}
