// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AcousticProfile,
  AppSettings,
  AudioSpec,
  HarborWrappedSummary,
  ListeningLogSummary,
  PlayHistoryEntry,
  PlayabilityState,
  Playlist,
  PlaylistKind,
  ProviderId,
  QueueItem,
  QueueOrigin,
  QueueSnapshot,
  SceneId,
  SongNote,
  Track,
  TrackBeatGrid,
  TrackLyricPrefs,
  TrackMoodTheme,
  TrackSource,
  TrackThemePalette,
  WrappedPeriod,
} from '@meloharbor/shared';
import { DEFAULT_APP_SETTINGS, withCurrentScene } from '@meloharbor/shared';

interface TrackRow {
  track_id: string;
  source: TrackSource;
  native_id: string;
  file_path: string | null;
  content_fingerprint: string | null;
  dedupe_key: string;
  title: string;
  artist: string;
  album: string;
  disc_number: number;
  track_number: number;
  duration_ms: number;
  audio_spec: string;
  cover_cache_key: string | null;
  lyric_ref: string | null;
  playability: PlayabilityState;
  playability_reason: string | null;
  external_url: string | null;
  is_favorite: number;
  added_at: string;
  deleted_at: string | null;
  folder_path: string | null;
  provider_meta: string | null;
}

interface PlaylistRow {
  playlist_id: string;
  kind: PlaylistKind;
  provider: TrackSource;
  provider_playlist_id: string | null;
  name: string;
  description: string | null;
  cover_override: string | null;
  is_private: number;
  updated_at: string;
  deleted_at: string | null;
  track_count?: number;
}

interface AcousticRow {
  track_id: string;
  integrated_lufs: number;
  true_peak_db: number;
  bpm: number;
  energy: number;
  vocalness: number;
  brightness: number;
  mood_tags: string;
  analyzed_at: string;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Detects URLs carrying embedded authentication credentials (e.g. Subsonic/Navidrome
 * `getCoverArt.view?u=...&t=...&s=...`, basic auth userinfo, password, or bearer/api tokens)
 * so they can NEVER be persisted into the plaintext library SQLite database.
 */
export function containsSensitiveUrlCredentials(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return true;
    const sp = parsed.searchParams;
    if (/\/rest\/getCoverArt/i.test(parsed.pathname) && (sp.has('t') || sp.has('s') || sp.has('p') || sp.has('u'))) {
      return true;
    }
    if (sp.has('t') && sp.has('s') && sp.has('u')) return true;
    if (sp.has('password') || sp.has('passwd') || sp.has('api_key') || sp.has('apikey') || sp.has('access_token')) {
      return true;
    }
    return false;
  } catch {
    return /[?&](?:t=|s=|p=|password=|api_key=|apikey=|access_token=)/i.test(trimmed);
  }
}

export function sanitizePersistedCoverRef(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (containsSensitiveUrlCredentials(trimmed)) return null;
  return trimmed;
}

import { buildDedupeKey } from './dedupe.js';
export { buildDedupeKey };

export const DB_APP_VERSION_KV_KEY = 'aurune_db_app_version';

export interface PreUpgradeSnapshotResult {
  created: boolean;
  skippedReason?: 'fresh_install' | 'snapshot_already_exists' | 'same_version_already_recorded';
  snapshotPath?: string;
  previousVersion?: string | null;
  usedWalStagingCopy?: boolean;
  quickCheck?: string;
}

function readRecordedDbAppVersion(conn: DatabaseSync): string | null {
  try {
    const hasTable = conn
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_kv'")
      .get() as { name?: string } | undefined;
    if (!hasTable?.name) return null;
    const row = conn
      .prepare('SELECT value FROM app_kv WHERE key = ?')
      .get(DB_APP_VERSION_KV_KEY) as { value?: string } | undefined;
    if (!row?.value) return null;
    const parsed = safeJsonParse<unknown>(row.value, row.value);
    return typeof parsed === 'string' && parsed.trim() ? parsed.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Safely creates a one-time verified SQLite snapshot (`aurune-before-<shortVer>.db`) BEFORE opening
 * or migrating an existing library database from an older Aurune version:
 * - Never generates a false pre-upgrade snapshot on a brand-new install's 1st or 2nd launch
 *   (checks `kv_store[aurune_db_app_version]`).
 * - Handles unflushed SQLite WAL pages (including missing `-shm` crash states) by staging a
 *   read-only copy of `db + -wal + -shm` into a private temp dir before running `VACUUM INTO`,
 *   leaving live database files 100% untouched until verification succeeds.
 */
export function ensurePreUpgradeDbSnapshot(opts: {
  userDataDir: string;
  dbPath: string;
  currentSemVer: string;
  snapshotFileName?: string;
}): PreUpgradeSnapshotResult {
  const { userDataDir, dbPath, currentSemVer } = opts;
  if (!dbPath || dbPath === ':memory:' || !fs.existsSync(dbPath)) {
    return { created: false, skippedReason: 'fresh_install' };
  }
  const st = fs.statSync(dbPath);
  if (st.size <= 0) {
    return { created: false, skippedReason: 'fresh_install' };
  }

  const shortVer = String(currentSemVer || '3.3.2').split('-')[0].replace(/[^0-9A-Za-z._-]/g, '_') || '3.3.2';
  const backupRoot = path.join(userDataDir, 'backups');
  const prior = path.join(backupRoot, opts.snapshotFileName || `aurune-before-${shortVer}.db`);
  if (fs.existsSync(prior)) {
    return { created: false, skippedReason: 'snapshot_already_exists', snapshotPath: prior };
  }

  const walPath = `${dbPath}-wal`;
  const shmPath = `${dbPath}-shm`;
  const needsWalStaging =
    fs.existsSync(walPath) && (fs.statSync(walPath).size > 0 || !fs.existsSync(shmPath));

  const inspectAndVacuumFrom = (
    sourceDbPath: string,
    openReadOnly: boolean,
    usedWalStagingCopy: boolean
  ): PreUpgradeSnapshotResult => {
    const conn = openReadOnly ? new DatabaseSync(sourceDbPath, { readOnly: true }) : new DatabaseSync(sourceDbPath);
    const staged = `${prior}.${crypto.randomUUID()}.tmp`;
    try {
      const previousVersion = readRecordedDbAppVersion(conn);
      if (previousVersion && previousVersion === currentSemVer) {
        return {
          created: false,
          skippedReason: 'same_version_already_recorded',
          previousVersion,
          usedWalStagingCopy,
        };
      }
      fs.mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
      conn.prepare('VACUUM INTO ?').run(staged);
      const verify = new DatabaseSync(staged, { readOnly: true });
      let qc = '';
      try {
        qc = String((verify.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined)?.quick_check ?? '');
        if (qc !== 'ok') {
          throw new Error(`升级前曲库备份校验失败 (${qc || 'unknown'})`);
        }
      } finally {
        verify.close();
      }
      if (process.platform !== 'win32') {
        try {
          fs.chmodSync(staged, 0o600);
        } catch {
          // non-fatal
        }
      }
      fs.renameSync(staged, prior);
      return {
        created: true,
        snapshotPath: prior,
        previousVersion,
        usedWalStagingCopy,
        quickCheck: qc,
      };
    } finally {
      conn.close();
      fs.rmSync(staged, { force: true, maxRetries: 3, retryDelay: 50 });
    }
  };

  if (!needsWalStaging) {
    try {
      return inspectAndVacuumFrom(dbPath, true, false);
    } catch {
      // Fall through to isolated WAL staging copy if read-only open hits WAL recovery requirements
    }
  }

  // Isolated WAL-safe staging copy: live meloharbor.db / -wal / -shm are NEVER modified during snapshot!
  fs.mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
  const walStageDir = path.join(backupRoot, `.wal-stage-${crypto.randomUUID()}`);
  fs.mkdirSync(walStageDir, { recursive: true, mode: 0o700 });
  try {
    const stagedSrcDb = path.join(walStageDir, path.basename(dbPath));
    fs.copyFileSync(dbPath, stagedSrcDb);
    if (fs.existsSync(walPath)) fs.copyFileSync(walPath, `${stagedSrcDb}-wal`);
    if (fs.existsSync(shmPath)) fs.copyFileSync(shmPath, `${stagedSrcDb}-shm`);
    return inspectAndVacuumFrom(stagedSrcDb, false, true);
  } finally {
    fs.rmSync(walStageDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
  }
}

type TombstoneEntity = 'track' | 'playlist' | 'song_note';

/** Only locally created playlists are synced; provider playlists use `pl_qishui_…`, `netease_pl_…` etc. */
const CUSTOM_PLAYLIST_ID_RE = /^pl_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Current time, but always later than `previous` so a local change wins even if another device's clock runs ahead. */
function timestampAfter(previous: string | null | undefined): string {
  const prev = previous ? Date.parse(previous) : NaN;
  return new Date(Number.isFinite(prev) ? Math.max(Date.now(), prev + 1) : Date.now()).toISOString();
}

/** True when `a` is strictly newer than `b`. */
function isNewer(a: string | null | undefined, b: string): boolean {
  return Boolean(a) && Date.parse(a!) > Date.parse(b);
}

/**
 * Re-inserts tracks that exist in the synced order but not on this device into the local order,
 * each one directly after the track it followed. Returns the synced order unchanged if the local
 * playlist was not edited, so the record hash stays identical on every device.
 */
export function mergeSyncedTrackOrder(synced: readonly string[], local: readonly string[]): string[] {
  const localSet = new Set(local);
  const known = synced.filter((id) => localSet.has(id));
  if (known.length === local.length && known.every((id, i) => id === local[i])) return [...synced];

  const missingAfter = new Map<string | null, string[]>();
  let anchor: string | null = null;
  for (const id of synced) {
    if (localSet.has(id)) {
      anchor = id;
    } else {
      const group = missingAfter.get(anchor) ?? [];
      group.push(id);
      missingAfter.set(anchor, group);
    }
  }
  const out = [...(missingAfter.get(null) ?? [])];
  for (const id of local) out.push(id, ...(missingAfter.get(id) ?? []));
  return out;
}

export class LibraryDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;
  private queueEpoch = 1;
  private accountEpochs: Record<ProviderId, number> = {
    netease: 1,
    kugou: 1,
    qq: 1,
    qishui: 1,
    navidrome: 1,
  };

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      const parentDir = path.dirname(dbPath);
      fs.mkdirSync(parentDir, { recursive: true, mode: 0o700 });
      if (process.platform !== 'win32') {
        try {
          fs.chmodSync(parentDir, 0o700);
        } catch {
          // non-fatal
        }
      }
    }
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
    if (dbPath !== ':memory:' && process.platform !== 'win32') {
      try {
        if (fs.existsSync(dbPath)) fs.chmodSync(dbPath, 0o600);
      } catch {
        // non-fatal
      }
    }
    this.scrubSensitiveCoverUrls();
    this.reconcileLegacyDeletedPlaylists();
    this.reconcileLegacyOrphanOnlineTracks();
    this.loadEpochs();
  }

  /**
   * One-time idempotent migration cleaning historical online search/alternative tracks that were
   * leaked into `全部歌曲` (`in_library = 1`) before core-service forwarded `{ inLibrary: false }`.
   * Strictly preserves local files, Mod tracks, favorites (`is_favorite = 1`), any track belonging
   * to a playlist, and all play_history / lyric / theme / note records (only sets `in_library = 0`).
   */
  private reconcileLegacyOrphanOnlineTracks(): void {
    try {
      if (this.getKv<boolean>('migrated_orphan_online_in_library_v1')) return;
      this.db
        .prepare(
          `UPDATE tracks
           SET in_library = 0
           WHERE source IN ('netease', 'kugou', 'qq', 'qishui', 'navidrome')
             AND is_favorite = 0
             AND deleted_at IS NULL
             AND in_library = 1
             AND NOT EXISTS (
               SELECT 1 FROM playlist_items pi WHERE pi.track_id = tracks.track_id
             )`
        )
        .run();
      this.setKv('migrated_orphan_online_in_library_v1', true);
    } catch {
      // non-fatal
    }
  }

  /**
   * One-time idempotent migration for databases where playlists were soft-deleted on v2.5.2
   * before cascading exclusive tracks into the Deleted module was introduced.
   */
  private reconcileLegacyDeletedPlaylists(): void {
    try {
      if (this.getKv<boolean>('migrated_deleted_playlist_cascade_v1')) return;
      const deletedPls = this.db
        .prepare('SELECT playlist_id, deleted_at FROM playlists WHERE deleted_at IS NOT NULL')
        .all() as unknown as Array<{ playlist_id: string; deleted_at: string }>;
      if (deletedPls.length > 0) {
        let queueRemoved = 0;
        const exclusiveQuery = this.db.prepare(
          `SELECT DISTINCT t.*
           FROM playlist_items pi
           JOIN tracks t ON t.track_id = pi.track_id
           WHERE pi.playlist_id = ?
             AND t.deleted_at IS NULL
             AND NOT EXISTS (
               SELECT 1
               FROM playlist_items pi2
               JOIN playlists p2 ON p2.playlist_id = pi2.playlist_id
               WHERE pi2.track_id = t.track_id
                 AND p2.deleted_at IS NULL
             )`
        );
        const markTrackDeleted = this.db.prepare(
          'UPDATE tracks SET deleted_at = COALESCE(deleted_at, ?) WHERE track_id = ?'
        );
        const delQueue = this.db.prepare('DELETE FROM queue_items WHERE track_id = ?');
        this.db.exec('BEGIN');
        try {
          for (const pl of deletedPls) {
            const rows = exclusiveQuery.all(pl.playlist_id) as unknown as TrackRow[];
            for (const row of rows) {
              const tr = this.mapTrackRow(row);
              markTrackDeleted.run(pl.deleted_at, tr.trackId);
              this.recordTombstones('track', this.buildTrackTombstoneKeys(tr), pl.deleted_at);
              const qRes = delQueue.run(tr.trackId);
              queueRemoved += Number(qRes.changes ?? 0);
            }
          }
          if (queueRemoved > 0) {
            this.renumberQueue();
          }
          this.db.exec('COMMIT');
        } catch (err) {
          this.db.exec('ROLLBACK');
          throw err;
        }
        if (queueRemoved > 0) {
          this.bumpQueueEpoch();
        }
      }
      this.setKv('migrated_deleted_playlist_cascade_v1', true);
    } catch {
      // non-fatal
    }
  }

  /**
   * Idempotent migration/scrubber: removes any legacy persisted Subsonic/Navidrome
   * authenticated cover URLs from SQLite so credentials never remain on disk.
   */
  private scrubSensitiveCoverUrls(): void {
    try {
      const trackRows = this.db
        .prepare(`SELECT track_id, cover_cache_key FROM tracks WHERE cover_cache_key LIKE 'http%'`)
        .all() as unknown as Array<{ track_id: string; cover_cache_key: string | null }>;
      const clearTrack = this.db.prepare('UPDATE tracks SET cover_cache_key = NULL WHERE track_id = ?');
      for (const r of trackRows) {
        if (containsSensitiveUrlCredentials(r.cover_cache_key)) {
          clearTrack.run(r.track_id);
        }
      }
      const plRows = this.db
        .prepare(`SELECT playlist_id, cover_override FROM playlists WHERE cover_override LIKE 'http%'`)
        .all() as unknown as Array<{ playlist_id: string; cover_override: string | null }>;
      const clearPl = this.db.prepare('UPDATE playlists SET cover_override = NULL WHERE playlist_id = ?');
      for (const r of plRows) {
        if (containsSensitiveUrlCredentials(r.cover_override)) {
          clearPl.run(r.playlist_id);
        }
      }
    } catch {
      // non-fatal
    }
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA temp_store = MEMORY;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS tracks (
        track_id TEXT PRIMARY KEY,
        source TEXT NOT NULL DEFAULT 'local',
        native_id TEXT NOT NULL,
        file_path TEXT,
        content_fingerprint TEXT,
        dedupe_key TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        artist TEXT NOT NULL DEFAULT '未知歌手',
        album TEXT NOT NULL DEFAULT '未知专辑',
        disc_number INTEGER NOT NULL DEFAULT 1,
        track_number INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        audio_spec TEXT NOT NULL DEFAULT '{}',
        cover_cache_key TEXT,
        lyric_ref TEXT,
        playability TEXT NOT NULL DEFAULT 'playable',
        playability_reason TEXT,
        external_url TEXT,
        is_favorite INTEGER NOT NULL DEFAULT 0,
        added_at TEXT NOT NULL,
        deleted_at TEXT,
        in_library INTEGER NOT NULL DEFAULT 1,
        folder_path TEXT,
        provider_meta TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_tracks_source_native ON tracks(source, native_id);
      CREATE INDEX IF NOT EXISTS idx_tracks_fingerprint ON tracks(content_fingerprint);
      CREATE INDEX IF NOT EXISTS idx_tracks_dedupe ON tracks(dedupe_key);
      CREATE INDEX IF NOT EXISTS idx_tracks_album ON tracks(album);
      CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist);
      CREATE INDEX IF NOT EXISTS idx_tracks_folder ON tracks(folder_path);
      CREATE INDEX IF NOT EXISTS idx_tracks_favorite ON tracks(is_favorite);

      CREATE TABLE IF NOT EXISTS playlists (
        playlist_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'custom',
        provider TEXT NOT NULL DEFAULT 'local',
        provider_playlist_id TEXT,
        name TEXT NOT NULL,
        description TEXT,
        cover_override TEXT,
        is_private INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_playlists_provider ON playlists(provider, provider_playlist_id);

      CREATE TABLE IF NOT EXISTS deleted_tombstones (
        entity_type TEXT NOT NULL,
        match_key TEXT NOT NULL,
        deleted_at TEXT NOT NULL,
        PRIMARY KEY (entity_type, match_key)
      );

      CREATE TABLE IF NOT EXISTS playlist_items (
        playlist_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        added_at TEXT NOT NULL,
        PRIMARY KEY (playlist_id, track_id),
        FOREIGN KEY (playlist_id) REFERENCES playlists(playlist_id) ON DELETE CASCADE,
        FOREIGN KEY (track_id) REFERENCES tracks(track_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_playlist_items_pos ON playlist_items(playlist_id, position);

      -- Full track order last agreed with the sync server, including tracks this device does not have.
      CREATE TABLE IF NOT EXISTS sync_playlist_shadow (
        playlist_id TEXT PRIMARY KEY,
        track_ids_json TEXT NOT NULL,
        FOREIGN KEY (playlist_id) REFERENCES playlists(playlist_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS queue_items (
        queue_item_id TEXT PRIMARY KEY,
        track_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        origin TEXT NOT NULL DEFAULT 'manual',
        ai_proposal_id TEXT,
        FOREIGN KEY (track_id) REFERENCES tracks(track_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_queue_pos ON queue_items(position);

      CREATE TABLE IF NOT EXISTS acoustic_profiles (
        track_id TEXT PRIMARY KEY,
        integrated_lufs REAL NOT NULL DEFAULT -14.0,
        true_peak_db REAL NOT NULL DEFAULT -1.0,
        bpm REAL NOT NULL DEFAULT 100.0,
        energy REAL NOT NULL DEFAULT 0.5,
        vocalness REAL NOT NULL DEFAULT 0.5,
        brightness REAL NOT NULL DEFAULT 0.5,
        mood_tags TEXT NOT NULL DEFAULT '[]',
        analyzed_at TEXT NOT NULL,
        FOREIGN KEY (track_id) REFERENCES tracks(track_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS play_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        track_id TEXT NOT NULL,
        scene_used TEXT NOT NULL DEFAULT 'harbor',
        played_at TEXT NOT NULL,
        listened_ms INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (track_id) REFERENCES tracks(track_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_history_played ON play_history(played_at DESC);

      CREATE TABLE IF NOT EXISTS app_kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS track_lyric_prefs (
        track_id TEXT PRIMARY KEY,
        offset_ms INTEGER NOT NULL DEFAULT 0,
        preferred_source TEXT,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (track_id) REFERENCES tracks(track_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS track_themes (
        track_id TEXT PRIMARY KEY,
        mood_label TEXT NOT NULL,
        poet_line TEXT,
        dark_palette TEXT NOT NULL,
        light_palette TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'cover_fallback',
        model_used TEXT,
        generated_at TEXT NOT NULL,
        FOREIGN KEY (track_id) REFERENCES tracks(track_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS track_beat_grids (
        track_id TEXT PRIMARY KEY,
        bpm REAL NOT NULL DEFAULT 100.0,
        confidence REAL NOT NULL DEFAULT 0.5,
        beats_json TEXT NOT NULL DEFAULT '[]',
        downbeats_json TEXT NOT NULL DEFAULT '[]',
        drum_onsets_json TEXT NOT NULL DEFAULT '[]',
        outro_slope REAL NOT NULL DEFAULT -1.0,
        intro_silence REAL NOT NULL DEFAULT 0.0,
        chroma_json TEXT NOT NULL DEFAULT '[]',
        musical_key TEXT NOT NULL DEFAULT 'C major',
        camelot_key TEXT NOT NULL DEFAULT '8B',
        decoder_used TEXT NOT NULL DEFAULT 'heuristic',
        engine_used TEXT NOT NULL DEFAULT 'ts_spectral_flux',
        analyzed_at TEXT NOT NULL,
        FOREIGN KEY (track_id) REFERENCES tracks(track_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS song_notes (
        note_id TEXT PRIMARY KEY,
        track_id TEXT NOT NULL,
        timestamp_sec REAL NOT NULL DEFAULT 0,
        lyric_excerpt TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        mood_tag TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (track_id) REFERENCES tracks(track_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_song_notes_track_ts ON song_notes(track_id, timestamp_sec);
    `);

    // Idempotent schema migration for pre-v2.5.2 SQLite databases missing `deleted_at`
    const trackCols = (
      this.db.prepare('PRAGMA table_info(tracks)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    if (!trackCols.includes('deleted_at')) {
      this.db.exec('ALTER TABLE tracks ADD COLUMN deleted_at TEXT');
    }
    if (!trackCols.includes('in_library')) {
      this.db.exec('ALTER TABLE tracks ADD COLUMN in_library INTEGER NOT NULL DEFAULT 1');
    }
    const playlistCols = (
      this.db.prepare('PRAGMA table_info(playlists)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    if (!playlistCols.includes('deleted_at')) {
      this.db.exec('ALTER TABLE playlists ADD COLUMN deleted_at TEXT');
    }
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_tracks_deleted ON tracks(deleted_at);
      CREATE INDEX IF NOT EXISTS idx_tracks_in_library ON tracks(in_library);
      CREATE INDEX IF NOT EXISTS idx_playlists_deleted ON playlists(deleted_at);
      UPDATE tracks SET in_library = 1 WHERE is_favorite = 1 AND deleted_at IS NULL AND in_library = 0;
    `);
  }

  private loadEpochs(): void {
    const qe = this.getKv<number>('queueEpoch');
    if (typeof qe === 'number' && qe >= 1) this.queueEpoch = qe;
    const ae = this.getKv<Record<ProviderId, number>>('accountEpochs');
    if (ae) {
      this.accountEpochs = {
        netease: ae.netease || 1,
        kugou: ae.kugou || 1,
        qq: ae.qq || 1,
        qishui: ae.qishui || 1,
        navidrome: ae.navidrome || 1,
      };
    }
  }

  public getJournalMode(): string {
    const row = this.db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
    return String(row?.journal_mode ?? '').toLowerCase();
  }

  /**
   * Forces SQLite WAL checkpoint (TRUNCATE) so all committed transactions are safely flushed
   * into the primary `.db` file before suspend, OS shutdown, backup, or app update restart.
   */
  public walCheckpointTruncate(): boolean {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Verifies live SQLite library readability and structural integrity for startup health confirmation.
   */
  public checkIntegrityHealth(): {
    ok: boolean;
    quickCheck: string;
    trackCount: number;
    playlistCount: number;
    recordedAppVersion: string | null;
  } {
    try {
      const qcRow = this.db.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined;
      const quickCheck = String(qcRow?.quick_check ?? '');
      const trackRow = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM tracks WHERE deleted_at IS NULL')
        .get() as { cnt?: number } | undefined;
      const playlistRow = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM playlists WHERE deleted_at IS NULL')
        .get() as { cnt?: number } | undefined;
      const recordedAppVersion = this.getKv<string>(DB_APP_VERSION_KV_KEY);
      return {
        ok: quickCheck === 'ok',
        quickCheck,
        trackCount: Number(trackRow?.cnt ?? 0),
        playlistCount: Number(playlistRow?.cnt ?? 0),
        recordedAppVersion: typeof recordedAppVersion === 'string' ? recordedAppVersion : null,
      };
    } catch (err) {
      return {
        ok: false,
        quickCheck: err instanceof Error ? err.message : String(err),
        trackCount: 0,
        playlistCount: 0,
        recordedAppVersion: null,
      };
    }
  }

  /**
   * Exports a clean, WAL-checkpointed snapshot of the database with 0o600 permissions.
   */
  public exportBackupToFile(destFilePath: string): { ok: boolean; filePath?: string; error?: string } {
    if (this.dbPath === ':memory:' || !fs.existsSync(this.dbPath)) {
      return { ok: false, error: 'Database is in-memory or unavailable' };
    }
    try {
      this.walCheckpointTruncate();
      const destDir = path.dirname(destFilePath);
      fs.mkdirSync(destDir, { recursive: true, mode: 0o700 });
      const tmpPath = `${destFilePath}.${process.pid}.tmp`;
      // Produce a consistent SQLite snapshot even with committed pages still in WAL.
      const snapshot = tmpPath + '.' + Date.now();
      try {
        this.db.prepare('VACUUM INTO ?').run(snapshot);
        const check = new DatabaseSync(snapshot, { readOnly: true });
        try {
          if (check.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('SQLite backup verification failed');
        } finally { check.close(); }
        fs.renameSync(snapshot, tmpPath);
      } finally { fs.rmSync(snapshot, { force: true }); }
      if (process.platform !== 'win32') {
        try {
          fs.chmodSync(tmpPath, 0o600);
        } catch {
          // non-fatal
        }
      }
      fs.renameSync(tmpPath, destFilePath);
      if (process.platform !== 'win32') {
        try {
          fs.chmodSync(destFilePath, 0o600);
        } catch {
          // non-fatal
        }
      }
      return { ok: true, filePath: destFilePath };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Creates a rotating pre-update cold backup (`meloharbor-pre-update-<ver>.db`, 0o600, max 3 kept)
   * inside `<userDataDir>/backups/` so any cross-version migration anomaly is 100% recoverable.
   */
  public createPreUpdateBackup(
    userDataDir: string,
    versionTag: string,
    maxKeep = 3
  ): { ok: boolean; filePath?: string; error?: string } {
    const safeVer = String(versionTag || 'unknown').replace(/[^0-9A-Za-z._-]/g, '_').slice(0, 40) || 'unknown';
    const backupsDir = path.join(userDataDir, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(backupsDir, 0o700);
      } catch {
        // non-fatal
      }
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outPath = path.join(backupsDir, `meloharbor-pre-update-${safeVer}-${stamp}.db`);
    const res = this.exportBackupToFile(outPath);
    if (res.ok) {
      try {
        const files = fs
          .readdirSync(backupsDir)
          .filter((name) => name.startsWith('meloharbor-pre-update-') && name.endsWith('.db'))
          .map((name) => {
            const full = path.join(backupsDir, name);
            return { full, name, mtimeMs: fs.statSync(full).mtimeMs };
          })
          .sort((a, b) => {
            if (a.full === outPath) return -1;
            if (b.full === outPath) return 1;
            if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
            return b.name.localeCompare(a.name);
          });
        for (const stale of files.slice(Math.max(1, maxKeep))) {
          try {
            fs.unlinkSync(stale.full);
          } catch {
            // ignore
          }
        }
      } catch {
        // non-fatal rotation failure
      }
    }
    return res;
  }

  public close(): void {
    this.walCheckpointTruncate();
    this.db.close();
  }

  public getKv<T>(key: string): T | null {
    const row = this.db.prepare('SELECT value FROM app_kv WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    if (!row) return null;
    return safeJsonParse<T | null>(row.value, null);
  }

  public setKv(key: string, value: unknown): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO app_kv (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), now);
  }

  public deleteKvByPrefix(prefix: string, keepKey?: string): number {
    if (!prefix) return 0;
    const escaped = prefix.replace(/[\\%_]/g, '\\$&');
    const pattern = `${escaped}%`;
    const res = keepKey
      ? this.db
          .prepare("DELETE FROM app_kv WHERE key LIKE ? ESCAPE '\\' AND key != ?")
          .run(pattern, keepKey)
      : this.db.prepare("DELETE FROM app_kv WHERE key LIKE ? ESCAPE '\\'").run(pattern);
    return Number(res.changes ?? 0);
  }

  public getSettings(): AppSettings {
    const stored = this.getKv<Partial<AppSettings>>('settings');
    if (!stored) return structuredClone(DEFAULT_APP_SETTINGS);
    const audioStored = stored.audio ?? ({} as Partial<AppSettings['audio']>);
    return {
      visual: withCurrentScene({ ...DEFAULT_APP_SETTINGS.visual, ...(stored.visual ?? {}) }),
      audio: {
        ...DEFAULT_APP_SETTINGS.audio,
        ...audioStored,
        stemMixer: {
          ...DEFAULT_APP_SETTINGS.audio.stemMixer!,
          ...(audioStored.stemMixer ?? {}),
          gains: {
            ...DEFAULT_APP_SETTINGS.audio.stemMixer!.gains,
            ...(audioStored.stemMixer?.gains ?? {}),
          },
        },
        soundscape: {
          ...DEFAULT_APP_SETTINGS.audio.soundscape!,
          ...(audioStored.soundscape ?? {}),
          ambientMix: {
            ...DEFAULT_APP_SETTINGS.audio.soundscape!.ambientMix,
            ...(audioStored.soundscape?.ambientMix ?? {}),
          },
        },
        hifi: {
          ...DEFAULT_APP_SETTINGS.audio.hifi!,
          ...(audioStored.hifi ?? {}),
        },
        masterFx: {
          ...DEFAULT_APP_SETTINGS.audio.masterFx!,
          ...(audioStored.masterFx ?? {}),
        },
      },
      desktop: (() => {
        const storedDesktop = stored.desktop ?? ({} as Partial<AppSettings['desktop']>);
        // Legacy pre-3.2 databases stored `closeToTray: false` with no explicit `closeBehavior`;
        // default them cleanly to minimize-to-tray (`'tray'`) unless the user explicitly selects `'quit'`.
        const resolvedCloseBehavior: 'tray' | 'quit' =
          storedDesktop.closeBehavior === 'quit' ? 'quit' : 'tray';
        return {
          ...DEFAULT_APP_SETTINGS.desktop,
          ...storedDesktop,
          closeBehavior: resolvedCloseBehavior,
          closeToTray: resolvedCloseBehavior === 'tray',
          wallpaper: {
            ...DEFAULT_APP_SETTINGS.desktop.wallpaper!,
            ...(storedDesktop.wallpaper ?? {}),
          },
          stageGateway: {
            ...DEFAULT_APP_SETTINGS.desktop.stageGateway!,
            ...(storedDesktop.stageGateway ?? {}),
          },
          lattice: {
            ...DEFAULT_APP_SETTINGS.desktop.lattice!,
            ...(storedDesktop.lattice ?? {}),
          },
          onboardingSeen: {
            ...(DEFAULT_APP_SETTINGS.desktop.onboardingSeen ?? {}),
            ...(storedDesktop.onboardingSeen ?? {}),
          },
          sync: {
            ...DEFAULT_APP_SETTINGS.desktop.sync!,
            ...(storedDesktop.sync ?? {}),
          },
          updater: {
            ...DEFAULT_APP_SETTINGS.desktop.updater!,
            ...(storedDesktop.updater ?? {}),
          },
        };
      })(),
      ai: { ...DEFAULT_APP_SETTINGS.ai, ...(stored.ai ?? {}) },
      playback: { ...DEFAULT_APP_SETTINGS.playback, ...(stored.playback ?? {}) },
      profile: {
        ...DEFAULT_APP_SETTINGS.profile,
        ...(stored.profile ?? {}),
      },
      migratedFromV0: Boolean(stored.migratedFromV0),
    };
  }

  public updateSettings(patch: Partial<AppSettings>): AppSettings {
    const current = this.getSettings();
    const audioPatch: Partial<AppSettings['audio']> = patch.audio ?? {};
    const desktopPatch: Partial<AppSettings['desktop']> = patch.desktop ?? {};
    const merged: AppSettings = {
      visual: { ...current.visual, ...(patch.visual ?? {}) },
      audio: {
        ...current.audio,
        ...audioPatch,
        stemMixer: {
          ...current.audio.stemMixer!,
          ...(audioPatch.stemMixer ?? {}),
          gains: {
            ...current.audio.stemMixer!.gains,
            ...(audioPatch.stemMixer?.gains ?? {}),
          },
        },
        soundscape: {
          ...current.audio.soundscape!,
          ...(audioPatch.soundscape ?? {}),
          ambientMix: {
            ...current.audio.soundscape!.ambientMix,
            ...(audioPatch.soundscape?.ambientMix ?? {}),
          },
        },
        hifi: {
          ...current.audio.hifi!,
          ...(audioPatch.hifi ?? {}),
        },
        masterFx: {
          ...current.audio.masterFx!,
          ...(audioPatch.masterFx ?? {}),
        },
      },
      desktop: (() => {
        const nextCloseBehavior: 'tray' | 'quit' =
          desktopPatch.closeBehavior !== undefined
            ? desktopPatch.closeBehavior
            : desktopPatch.closeToTray !== undefined
              ? desktopPatch.closeToTray
                ? 'tray'
                : 'quit'
              : current.desktop.closeBehavior === 'quit'
                ? 'quit'
                : 'tray';
        return {
          ...current.desktop,
          ...desktopPatch,
          closeBehavior: nextCloseBehavior,
          closeToTray: nextCloseBehavior === 'tray',
          wallpaper: {
            ...current.desktop.wallpaper!,
            ...(desktopPatch.wallpaper ?? {}),
          },
          stageGateway: {
            ...current.desktop.stageGateway!,
            ...(desktopPatch.stageGateway ?? {}),
          },
          lattice: {
            ...current.desktop.lattice!,
            ...(desktopPatch.lattice ?? {}),
          },
          onboardingSeen: {
            ...(current.desktop.onboardingSeen ?? {}),
            ...(desktopPatch.onboardingSeen ?? {}),
          },
          sync: {
            ...current.desktop.sync!,
            ...(desktopPatch.sync ?? {}),
          },
          updater: {
            ...current.desktop.updater!,
            ...(desktopPatch.updater ?? {}),
          },
        };
      })(),
      ai: { ...current.ai, ...(patch.ai ?? {}) },
      playback: { ...current.playback, ...(patch.playback ?? {}) },
      profile: {
        ...current.profile,
        ...(patch.profile ?? {}),
      },
      migratedFromV0:
        patch.migratedFromV0 !== undefined ? patch.migratedFromV0 : current.migratedFromV0,
    };
    this.setKv('settings', merged);
    return merged;
  }

  public getQueueEpoch(): number {
    return this.queueEpoch;
  }

  public bumpQueueEpoch(): number {
    this.queueEpoch += 1;
    this.setKv('queueEpoch', this.queueEpoch);
    return this.queueEpoch;
  }

  public getAccountEpoch(provider: ProviderId): number {
    return this.accountEpochs[provider] ?? 1;
  }

  public bumpAccountEpoch(provider: ProviderId): number {
    this.accountEpochs[provider] = (this.accountEpochs[provider] ?? 1) + 1;
    this.setKv('accountEpochs', this.accountEpochs);
    return this.accountEpochs[provider];
  }

  private buildTrackTombstoneKeys(track: {
    trackId: string;
    source: TrackSource;
    nativeId?: string | null;
    filePath?: string | null;
    contentFingerprint?: string | null;
  }): string[] {
    const keys = new Set<string>();
    if (track.trackId) keys.add(`id:${track.trackId}`);
    if (track.nativeId) {
      const normNative =
        track.source === 'local' ? path.resolve(track.nativeId).toLowerCase() : track.nativeId.trim();
      if (normNative) keys.add(`src:${track.source}:${normNative}`);
    }
    if (track.source === 'local' && track.filePath) {
      keys.add(`src:local:${path.resolve(track.filePath).toLowerCase()}`);
    }
    if (track.contentFingerprint) {
      keys.add(`fp:${track.contentFingerprint}`);
    }
    return Array.from(keys);
  }

  private buildPlaylistTombstoneKeys(pl: {
    playlistId: string;
    provider: TrackSource;
    providerPlaylistId?: string | null;
  }): string[] {
    const keys = new Set<string>();
    if (pl.playlistId) keys.add(`id:${pl.playlistId}`);
    if (pl.providerPlaylistId && pl.providerPlaylistId.trim()) {
      keys.add(`src:${pl.provider}:${pl.providerPlaylistId.trim()}`);
    }
    return Array.from(keys);
  }

  private recordTombstones(entityType: TombstoneEntity, keys: string[], deletedAt: string): void {
    if (keys.length === 0) return;
    const stmt = this.db.prepare(
      `INSERT INTO deleted_tombstones (entity_type, match_key, deleted_at)
       VALUES (?, ?, ?)
       ON CONFLICT(entity_type, match_key) DO UPDATE SET deleted_at = excluded.deleted_at`
    );
    for (const k of keys) {
      stmt.run(entityType, k, deletedAt);
    }
  }

  private clearTombstones(entityType: TombstoneEntity, keys: string[]): void {
    if (keys.length === 0) return;
    const stmt = this.db.prepare(
      'DELETE FROM deleted_tombstones WHERE entity_type = ? AND match_key = ?'
    );
    for (const k of keys) {
      stmt.run(entityType, k);
    }
  }

  private findTombstoneDeletedAt(entityType: TombstoneEntity, keys: string[]): string | null {
    if (keys.length === 0) return null;
    const stmt = this.db.prepare(
      'SELECT deleted_at FROM deleted_tombstones WHERE entity_type = ? AND match_key = ?'
    );
    for (const k of keys) {
      const row = stmt.get(entityType, k) as { deleted_at?: string } | undefined;
      if (row?.deleted_at) return row.deleted_at;
    }
    return null;
  }

  public hasTrackTombstone(track: {
    trackId: string;
    source: Track['source'];
    nativeId?: string | null;
    filePath?: string | null;
    contentFingerprint?: string | null;
  }): boolean {
    return Boolean(this.findTombstoneDeletedAt('track', this.buildTrackTombstoneKeys(track)));
  }

  private mapTrackRow(row: TrackRow, localLosslessIndex?: Map<string, string>): Track {
    const audioSpec = safeJsonParse<AudioSpec>(row.audio_spec, {
      codec: 'unknown',
      lossless: false,
    });
    const localMatch =
      row.source !== 'local' && localLosslessIndex && row.dedupe_key
        ? localLosslessIndex.get(row.dedupe_key) ?? null
        : null;
    return {
      trackId: row.track_id,
      source: row.source,
      nativeId: row.native_id,
      filePath: row.file_path,
      contentFingerprint: row.content_fingerprint,
      dedupeKey: row.dedupe_key,
      title: row.title,
      artist: row.artist,
      album: row.album,
      discNumber: row.disc_number,
      trackNumber: row.track_number,
      durationMs: row.duration_ms,
      audioSpec,
      coverCacheKey: row.cover_cache_key,
      lyricRef: row.lyric_ref,
      playability: row.playability,
      playabilityReason: row.playability_reason,
      externalUrl: row.external_url,
      isFavorite: Boolean(row.is_favorite),
      addedAt: row.added_at,
      deletedAt: row.deleted_at ?? null,
      folderPath: row.folder_path,
      localLosslessMatchId: localMatch,
      providerMeta: safeJsonParse<Record<string, unknown> | null>(row.provider_meta, null),
    };
  }

  private buildLocalLosslessIndex(): Map<string, string> {
    const rows = this.db
      .prepare(
        `SELECT track_id, dedupe_key, audio_spec FROM tracks
         WHERE source = 'local' AND playability = 'playable' AND deleted_at IS NULL AND dedupe_key != ''`
      )
      .all() as unknown as Array<{ track_id: string; dedupe_key: string; audio_spec: string }>;
    const map = new Map<string, string>();
    for (const r of rows) {
      const spec = safeJsonParse<AudioSpec>(r.audio_spec, { codec: '', lossless: false });
      if (spec.lossless && !map.has(r.dedupe_key)) {
        map.set(r.dedupe_key, r.track_id);
      }
    }
    return map;
  }

  public upsertTrack(
    track: Omit<Track, 'addedAt' | 'dedupeKey'> & { addedAt?: string; dedupeKey?: string },
    options?: { inLibrary?: boolean }
  ): Track {
    const now = track.addedAt ?? new Date().toISOString();
    const dedupeKey = track.dedupeKey || buildDedupeKey(track.title, track.artist, track.durationMs);
    const folderPath = track.filePath ? path.dirname(track.filePath) : track.folderPath ?? null;
    const inLibrary = options?.inLibrary === false ? 0 : 1;
    const tombstoneAt =
      inLibrary === 1
        ? this.findTombstoneDeletedAt(
            'track',
            this.buildTrackTombstoneKeys({
              trackId: track.trackId,
              source: track.source,
              nativeId: track.nativeId,
              filePath: track.filePath,
              contentFingerprint: track.contentFingerprint,
            })
          )
        : null;
    const resolvedDeletedAt = track.deletedAt ?? tombstoneAt ?? null;

    this.db
      .prepare(
        `INSERT INTO tracks (
          track_id, source, native_id, file_path, content_fingerprint, dedupe_key,
          title, artist, album, disc_number, track_number, duration_ms,
          audio_spec, cover_cache_key, lyric_ref, playability, playability_reason,
          external_url, is_favorite, added_at, deleted_at, in_library, folder_path, provider_meta
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?
        )
        ON CONFLICT(track_id) DO UPDATE SET
          file_path = excluded.file_path,
          content_fingerprint = COALESCE(excluded.content_fingerprint, tracks.content_fingerprint),
          dedupe_key = excluded.dedupe_key,
          title = excluded.title,
          artist = excluded.artist,
          album = excluded.album,
          disc_number = excluded.disc_number,
          track_number = excluded.track_number,
          duration_ms = CASE WHEN excluded.duration_ms > 0 THEN excluded.duration_ms ELSE tracks.duration_ms END,
          audio_spec = excluded.audio_spec,
          cover_cache_key = COALESCE(excluded.cover_cache_key, tracks.cover_cache_key),
          lyric_ref = COALESCE(excluded.lyric_ref, tracks.lyric_ref),
          playability = excluded.playability,
          playability_reason = excluded.playability_reason,
          external_url = COALESCE(excluded.external_url, tracks.external_url),
          deleted_at = CASE
            WHEN tracks.deleted_at IS NOT NULL THEN tracks.deleted_at
            WHEN excluded.deleted_at IS NOT NULL AND (
              tracks.is_favorite = 1
              OR EXISTS (
                SELECT 1
                FROM playlist_items pi
                JOIN playlists p ON p.playlist_id = pi.playlist_id
                WHERE pi.track_id = tracks.track_id
                  AND p.deleted_at IS NULL
              )
            ) THEN NULL
            ELSE excluded.deleted_at
          END,
          in_library = MAX(tracks.in_library, excluded.in_library),
          folder_path = excluded.folder_path,
          provider_meta = COALESCE(excluded.provider_meta, tracks.provider_meta)`
      )
      .run(
        track.trackId,
        track.source,
        track.nativeId,
        track.filePath,
        track.contentFingerprint,
        dedupeKey,
        track.title,
        track.artist,
        track.album,
        track.discNumber,
        track.trackNumber,
        Math.round(track.durationMs),
        JSON.stringify(track.audioSpec),
        sanitizePersistedCoverRef(track.coverCacheKey),
        track.lyricRef,
        track.playability,
        track.playabilityReason ?? null,
        track.externalUrl ?? null,
        track.isFavorite ? 1 : 0,
        now,
        resolvedDeletedAt,
        inLibrary,
        folderPath,
        track.providerMeta ? JSON.stringify(track.providerMeta) : null
      );

    return this.getTrackById(track.trackId)!;
  }

  public getTrackById(trackId: string): Track | null {
    const row = this.db.prepare('SELECT * FROM tracks WHERE track_id = ?').get(trackId) as unknown as
      | TrackRow
      | undefined;
    if (!row) return null;
    const localIdx = row.source !== 'local' ? this.buildLocalLosslessIndex() : undefined;
    return this.mapTrackRow(row, localIdx);
  }

  public getTrackByFilePath(filePath: string): Track | null {
    const normalized = path.resolve(filePath);
    const row = this.db
      .prepare('SELECT * FROM tracks WHERE source = ? AND lower(file_path) = lower(?)')
      .get('local', normalized) as unknown as TrackRow | undefined;
    return row ? this.mapTrackRow(row) : null;
  }

  public findTrackByFingerprint(fingerprint: string): Track | null {
    const row = this.db
      .prepare('SELECT * FROM tracks WHERE source = ? AND content_fingerprint = ?')
      .get('local', fingerprint) as unknown as TrackRow | undefined;
    return row ? this.mapTrackRow(row) : null;
  }

  public listTracks(filters?: {
    source?: string;
    favoriteOnly?: boolean;
    folder?: string;
    album?: string;
    artist?: string;
    limit?: number;
    offset?: number;
  }): { tracks: Track[]; total: number } {
    const clauses: string[] = ['deleted_at IS NULL', 'in_library = 1'];
    const args: Array<string | number> = [];

    if (filters?.source && filters.source !== 'all') {
      clauses.push('source = ?');
      args.push(filters.source);
    }
    if (filters?.favoriteOnly) {
      clauses.push('is_favorite = 1');
    }
    if (filters?.folder) {
      clauses.push('lower(folder_path) = lower(?)');
      args.push(path.resolve(filters.folder));
    }
    if (filters?.album) {
      clauses.push('album = ?');
      args.push(filters.album);
    }
    if (filters?.artist) {
      clauses.push('artist = ?');
      args.push(filters.artist);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const countRow = this.db
      .prepare(`SELECT COUNT(*) as cnt FROM tracks ${where}`)
      .get(...args) as { cnt: number };

    const orderClause = filters?.album
      ? 'ORDER BY disc_number ASC, track_number ASC, added_at DESC'
      : 'ORDER BY added_at DESC, album COLLATE NOCASE ASC, disc_number ASC, track_number ASC';
    let sql = `SELECT * FROM tracks ${where} ${orderClause}`;
    const listArgs = [...args];
    if (typeof filters?.limit === 'number' && filters.limit > 0) {
      sql += ' LIMIT ? OFFSET ?';
      listArgs.push(filters.limit, Math.max(0, filters.offset ?? 0));
    }

    const rows = this.db.prepare(sql).all(...listArgs) as unknown as TrackRow[];
    const localIdx = this.buildLocalLosslessIndex();
    return {
      tracks: rows.map((r) => this.mapTrackRow(r, localIdx)),
      total: Number(countRow.cnt ?? 0),
    };
  }

  public listDeletedTracks(): Track[] {
    const rows = this.db
      .prepare('SELECT * FROM tracks WHERE deleted_at IS NOT NULL AND in_library = 1 ORDER BY deleted_at DESC, added_at DESC')
      .all() as unknown as TrackRow[];
    return rows.map((r) => this.mapTrackRow(r));
  }

  public softDeleteTracks(trackIds: string[]): number {
    const uniqueIds = Array.from(new Set(trackIds.map((id) => String(id || '').trim()).filter(Boolean)));
    if (uniqueIds.length === 0) return 0;
    const now = new Date().toISOString();
    let affected = 0;
    let queueRemoved = 0;
    this.db.exec('BEGIN');
    try {
      const updateStmt = this.db.prepare(
        'UPDATE tracks SET deleted_at = COALESCE(deleted_at, ?) WHERE track_id = ?'
      );
      const delQueueStmt = this.db.prepare('DELETE FROM queue_items WHERE track_id = ?');
      for (const tid of uniqueIds) {
        const track = this.getTrackById(tid);
        if (!track) continue;
        const deletedAt = track.deletedAt || now;
        const res = updateStmt.run(deletedAt, tid);
        if (Number(res.changes ?? 0) > 0) affected += 1;
        this.recordTombstones('track', this.buildTrackTombstoneKeys(track), deletedAt);
        const qRes = delQueueStmt.run(tid);
        queueRemoved += Number(qRes.changes ?? 0);
      }
      if (queueRemoved > 0) {
        this.renumberQueue();
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    if (queueRemoved > 0) {
      this.bumpQueueEpoch();
    }
    return affected;
  }

  public softDeleteTrack(trackId: string): Track | null {
    this.softDeleteTracks([trackId]);
    return this.getTrackById(trackId);
  }

  public restoreTrack(trackId: string): Track | null {
    const track = this.getTrackById(trackId);
    if (!track) return null;
    this.db.exec('BEGIN');
    try {
      this.db.prepare('UPDATE tracks SET deleted_at = NULL, in_library = 1 WHERE track_id = ?').run(trackId);
      this.clearTombstones('track', this.buildTrackTombstoneKeys(track));
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.getTrackById(trackId);
  }

  public permanentlyDeleteTrack(trackId: string): void {
    const track = this.getTrackById(trackId);
    const now = track?.deletedAt || new Date().toISOString();
    let queueRemoved = 0;
    this.db.exec('BEGIN');
    try {
      if (track) {
        this.recordTombstones('track', this.buildTrackTombstoneKeys(track), now);
      } else if (trackId) {
        this.recordTombstones('track', [`id:${trackId}`], now);
      }
      const qRes = this.db.prepare('DELETE FROM queue_items WHERE track_id = ?').run(trackId);
      queueRemoved = Number(qRes.changes ?? 0);
      this.db.prepare('DELETE FROM tracks WHERE track_id = ?').run(trackId);
      if (queueRemoved > 0) {
        this.renumberQueue();
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    if (queueRemoved > 0) {
      this.bumpQueueEpoch();
    }
  }

  public deleteTrack(trackId: string): void {
    this.db.prepare('DELETE FROM tracks WHERE track_id = ?').run(trackId);
  }

  /**
   * Surgically removes retired built-in test tracks (灯塔来信 / 薄暮航线 / 山涧回声) from upgraded
   * databases WITHOUT creating sync tombstones and WITHOUT ever touching existing user-owned files on disk.
   */
  public purgeLegacyBuiltinDemoTracks(builtinMediaDir?: string): number {
    const retiredBaseNames = new Set(['灯塔来信.wav', '薄暮航线.wav', '山涧回声.wav']);
    const normBuiltin = builtinMediaDir
      ? path.resolve(builtinMediaDir).replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '')
      : '';
    const rows = this.db
      .prepare(
        `SELECT track_id, file_path, artist, album
         FROM tracks
         WHERE source = 'local' AND file_path IS NOT NULL`
      )
      .all() as unknown as Array<{
      track_id: string;
      file_path: string | null;
      artist: string;
      album: string;
    }>;

    const toPurge: string[] = [];
    for (const row of rows) {
      const fp = String(row.file_path || '').trim();
      if (!fp) continue;
      // Paths may come from another OS (e.g. a Windows library opened elsewhere), so split on both separators.
      const base = fp.split(/[\\/]/).pop() ?? '';
      if (!retiredBaseNames.has(base)) continue;
      // Never delete any audio file that genuinely exists on the user's disk!
      if (fs.existsSync(fp)) continue;
      const normFp = fp.replace(/\\/g, '/').toLowerCase();
      const isBuiltinPath =
        (Boolean(normBuiltin) && normFp.startsWith(`${normBuiltin}/`)) ||
        normFp.endsWith(`/assets/media/${base.toLowerCase()}`);
      const isBuiltinMeta =
        row.artist === 'Aurune 原创器乐' &&
        (row.album === '港湾来信 · 演示专辑' || row.album === 'Aurune Spatial');
      if (isBuiltinPath || isBuiltinMeta) {
        toPurge.push(row.track_id);
      }
    }

    if (toPurge.length === 0) return 0;

    let queueRemoved = 0;
    const delQueue = this.db.prepare('DELETE FROM queue_items WHERE track_id = ?');
    const delTrack = this.db.prepare('DELETE FROM tracks WHERE track_id = ?');
    const delKv = this.db.prepare('DELETE FROM app_kv WHERE key = ?');
    this.db.exec('BEGIN');
    try {
      for (const tid of toPurge) {
        const qRes = delQueue.run(tid);
        queueRemoved += Number(qRes.changes ?? 0);
        delTrack.run(tid);
        delKv.run(`lyric_cache:${tid}`);
        delKv.run(`verbatim_lyrics_v2:${tid}`);
        delKv.run(`syllable_sync_v3:${tid}`);
      }
      if (queueRemoved > 0) {
        this.renumberQueue();
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    if (queueRemoved > 0) {
      this.bumpQueueEpoch();
    }

    const purgedSet = new Set(toPurge);
    const settings = this.getSettings();
    const nextQueue = this.getQueueSnapshot().items;
    const curTrackPurged = Boolean(settings.playback.currentTrackId && purgedSet.has(settings.playback.currentTrackId));
    const curQueueOrphaned = Boolean(
      settings.playback.currentQueueItemId &&
        !nextQueue.some((item) => item.queueItemId === settings.playback.currentQueueItemId)
    );
    if (curTrackPurged || curQueueOrphaned) {
      this.updateSettings({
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

  /**
   * Garbage-collects stale unreferenced ephemeral online cache tracks (`in_library = 0`)
   * beyond `maxKeep` newest entries so daily recommendations & online search never bloat SQLite over months.
   * Strictly spares favorites, playlist members, active queue items, play history, song notes, and `keepTrackIds`.
   */
  public pruneStaleEphemeralTracks(keepTrackIds?: Iterable<string>, maxKeep = 120): number {
    const cap = Math.max(20, Math.floor(maxKeep));
    const keepSet = new Set<string>(keepTrackIds ?? []);
    const candidates = this.db
      .prepare(
        `SELECT t.track_id
         FROM tracks t
         WHERE t.in_library = 0
           AND t.is_favorite = 0
           AND t.deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM playlist_items pi WHERE pi.track_id = t.track_id)
           AND NOT EXISTS (SELECT 1 FROM queue_items qi WHERE qi.track_id = t.track_id)
           AND NOT EXISTS (SELECT 1 FROM play_history ph WHERE ph.track_id = t.track_id)
           AND NOT EXISTS (SELECT 1 FROM song_notes sn WHERE sn.track_id = t.track_id)
         ORDER BY t.added_at DESC`
      )
      .all() as unknown as Array<{ track_id: string }>;

    const toDelete: string[] = [];
    let kept = 0;
    for (const row of candidates) {
      if (keepSet.has(row.track_id)) continue;
      if (kept < cap) {
        kept += 1;
        continue;
      }
      toDelete.push(row.track_id);
    }
    if (toDelete.length === 0) return 0;

    this.db.exec('BEGIN');
    try {
      const del = this.db.prepare('DELETE FROM tracks WHERE track_id = ? AND in_library = 0 AND is_favorite = 0');
      let removed = 0;
      for (const tid of toDelete) {
        removed += Number(del.run(tid).changes ?? 0);
      }
      this.db.exec('COMMIT');
      return removed;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public toggleFavorite(trackId: string, trackHint?: Track): Track | null {
    const cleanId = String(trackId || '').trim();
    if (!cleanId || cleanId.startsWith('mod:')) return null;
    const rawRow = this.db
      .prepare('SELECT is_favorite, deleted_at, in_library FROM tracks WHERE track_id = ?')
      .get(cleanId) as
      | { is_favorite: number; deleted_at: string | null; in_library: number }
      | undefined;

    if (!rawRow) {
      // Fallback for online provider search candidates that were evicted or came from a stateless search response.
      // Strict source allowlist: reject `local`, `mod`, or any unknown source so renderer callers can NEVER
      // inject arbitrary filesystem paths or malformed domain rows!
      const ALLOWED_HINT_SOURCES = new Set<TrackSource>(['netease', 'kugou', 'qq', 'qishui', 'navidrome']);
      if (
        !trackHint ||
        trackHint.trackId !== cleanId ||
        !ALLOWED_HINT_SOURCES.has(trackHint.source) ||
        !trackHint.title?.trim()
      ) {
        return null;
      }
      const now = new Date().toISOString();
      const safeCover =
        trackHint.coverCacheKey && /^https?:\/\//i.test(trackHint.coverCacheKey.trim())
          ? sanitizePersistedCoverRef(trackHint.coverCacheKey.trim().slice(0, 2048))
          : null;
      const safeLyricRef =
        trackHint.lyricRef && /^provider:[a-z]+:/i.test(trackHint.lyricRef.trim())
          ? trackHint.lyricRef.trim().slice(0, 512)
          : null;
      const safeExternalUrl =
        trackHint.externalUrl && /^https?:\/\//i.test(trackHint.externalUrl.trim())
          ? trackHint.externalUrl.trim().slice(0, 2048)
          : null;
      const sanitizedHint: Omit<Track, 'addedAt' | 'dedupeKey'> & { addedAt: string } = {
        trackId: cleanId,
        source: trackHint.source,
        nativeId: String(trackHint.nativeId || cleanId).slice(0, 256),
        filePath: null,
        contentFingerprint: null,
        title: trackHint.title.trim().slice(0, 300),
        artist: ((trackHint.artist || '未知歌手').trim() || '未知歌手').slice(0, 300),
        album: ((trackHint.album || '未知专辑').trim() || '未知专辑').slice(0, 300),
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
      this.db.exec('BEGIN');
      try {
        this.clearTombstones('track', this.buildTrackTombstoneKeys(sanitizedHint));
        this.upsertTrack(sanitizedHint, { inLibrary: true });
        this.db
          .prepare('UPDATE tracks SET is_favorite = 1, in_library = 1, deleted_at = NULL, added_at = ? WHERE track_id = ?')
          .run(now, cleanId);
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
      return this.getTrackById(cleanId);
    }

    const existing = this.getTrackById(cleanId);
    if (!existing) return null;

    // A track is only considered an active library favorite if it is non-deleted AND already in 全部歌曲.
    // Favoriting a search-cached (in_library=0) or previously-deleted (deleted_at!=NULL) track ALWAYS
    // restores/promotes it cleanly into 全部歌曲 & 我喜欢的 and clears any sync tombstones!
    const isActiveFavorite = Boolean(
      rawRow.is_favorite && !rawRow.deleted_at && Number(rawRow.in_library ?? 1) === 1
    );
    const next = isActiveFavorite ? 0 : 1;
    const promotingOrRestoring =
      next === 1 && (Number(rawRow.in_library ?? 1) === 0 || Boolean(rawRow.deleted_at));
    const now = new Date().toISOString();

    this.db.exec('BEGIN');
    try {
      if (next === 1) {
        if (promotingOrRestoring) {
          this.db
            .prepare(
              'UPDATE tracks SET is_favorite = 1, in_library = 1, deleted_at = NULL, added_at = ? WHERE track_id = ?'
            )
            .run(now, cleanId);
        } else {
          this.db
            .prepare('UPDATE tracks SET is_favorite = 1, in_library = 1, deleted_at = NULL WHERE track_id = ?')
            .run(cleanId);
        }
        this.clearTombstones('track', this.buildTrackTombstoneKeys(existing));
      } else {
        this.db.prepare('UPDATE tracks SET is_favorite = 0 WHERE track_id = ?').run(cleanId);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.getTrackById(cleanId);
  }

  public updateTrackMetadata(
    trackId: string,
    patch: { title?: string; artist?: string; album?: string; coverCacheKey?: string | null; lyricRef?: string | null }
  ): Track | null {
    const existing = this.getTrackById(trackId);
    if (!existing) return null;
    const title = patch.title !== undefined ? patch.title.trim() || existing.title : existing.title;
    const artist = patch.artist !== undefined ? patch.artist.trim() || existing.artist : existing.artist;
    const album = patch.album !== undefined ? patch.album.trim() || existing.album : existing.album;
    const coverCacheKey =
      patch.coverCacheKey !== undefined
        ? sanitizePersistedCoverRef(patch.coverCacheKey)
        : sanitizePersistedCoverRef(existing.coverCacheKey);
    const lyricRef = patch.lyricRef !== undefined ? patch.lyricRef : existing.lyricRef;
    const dedupeKey = buildDedupeKey(title, artist, existing.durationMs);

    this.db
      .prepare(
        `UPDATE tracks SET title = ?, artist = ?, album = ?, dedupe_key = ?, cover_cache_key = ?, lyric_ref = ?
         WHERE track_id = ?`
      )
      .run(title, artist, album, dedupeKey, coverCacheKey, lyricRef, trackId);
    return this.getTrackById(trackId);
  }

  public markLocalTrackPlayability(trackId: string, playability: PlayabilityState, filePath?: string | null): void {
    if (filePath !== undefined) {
      const folderPath = filePath ? path.dirname(filePath) : null;
      this.db
        .prepare(
          `UPDATE tracks SET playability = ?, file_path = ?, folder_path = ?, native_id = COALESCE(?, native_id)
           WHERE track_id = ?`
        )
        .run(playability, filePath, folderPath, filePath, trackId);
    } else {
      this.db.prepare('UPDATE tracks SET playability = ? WHERE track_id = ?').run(playability, trackId);
    }
  }

  public refreshLocalMissingStatuses(): { missingCount: number; restoredCount: number } {
    const rows = this.db
      .prepare(`SELECT track_id, file_path, playability FROM tracks WHERE source = 'local' AND deleted_at IS NULL`)
      .all() as unknown as Array<{ track_id: string; file_path: string | null; playability: PlayabilityState }>;
    let missingCount = 0;
    let restoredCount = 0;
    const stmt = this.db.prepare('UPDATE tracks SET playability = ? WHERE track_id = ?');
    for (const r of rows) {
      const exists = Boolean(r.file_path && fs.existsSync(r.file_path));
      if (!exists && r.playability !== 'missing_file') {
        stmt.run('missing_file', r.track_id);
        missingCount += 1;
      } else if (exists && r.playability === 'missing_file') {
        stmt.run('playable', r.track_id);
        restoredCount += 1;
      } else if (!exists) {
        missingCount += 1;
      }
    }
    return { missingCount, restoredCount };
  }

  // ---- Playlists ----

  private mapPlaylistRow(r: PlaylistRow): Playlist {
    return {
      playlistId: r.playlist_id,
      kind: r.kind,
      provider: r.provider,
      providerPlaylistId: r.provider_playlist_id,
      name: r.name,
      description: r.description,
      coverOverride: r.cover_override,
      isPrivate: Boolean(r.is_private),
      trackCount: Number(r.track_count ?? 0),
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at ?? null,
    };
  }

  public getPlaylistById(playlistId: string): Playlist | null {
    const row = this.db
      .prepare(
        `SELECT p.*, COUNT(t.track_id) AS track_count
         FROM playlists p
         LEFT JOIN playlist_items pi ON p.playlist_id = pi.playlist_id
         LEFT JOIN tracks t ON t.track_id = pi.track_id AND t.deleted_at IS NULL
         WHERE p.playlist_id = ?
         GROUP BY p.playlist_id`
      )
      .get(playlistId) as unknown as PlaylistRow | undefined;
    return row ? this.mapPlaylistRow(row) : null;
  }

  public listPlaylists(): Playlist[] {
    const rows = this.db
      .prepare(
        `SELECT p.*, COUNT(t.track_id) AS track_count
         FROM playlists p
         LEFT JOIN playlist_items pi ON p.playlist_id = pi.playlist_id
         LEFT JOIN tracks t ON t.track_id = pi.track_id AND t.deleted_at IS NULL
         WHERE p.deleted_at IS NULL
         GROUP BY p.playlist_id
         ORDER BY p.kind ASC, p.updated_at DESC`
      )
      .all() as unknown as PlaylistRow[];
    return rows.map((r) => this.mapPlaylistRow(r));
  }

  public listDeletedPlaylists(): Playlist[] {
    const rows = this.db
      .prepare(
        `SELECT p.*, COUNT(pi.track_id) AS track_count
         FROM playlists p
         LEFT JOIN playlist_items pi ON p.playlist_id = pi.playlist_id
         WHERE p.deleted_at IS NOT NULL
         GROUP BY p.playlist_id
         ORDER BY p.deleted_at DESC, p.updated_at DESC`
      )
      .all() as unknown as PlaylistRow[];
    return rows.map((r) => this.mapPlaylistRow(r));
  }

  public createPlaylist(params: {
    playlistId?: string;
    name: string;
    kind?: PlaylistKind;
    provider?: TrackSource;
    providerPlaylistId?: string | null;
    description?: string | null;
    coverOverride?: string | null;
    isPrivate?: boolean;
  }): Playlist {
    const playlistId = params.playlistId ?? `pl_${crypto.randomUUID()}`;
    const provider = params.provider ?? 'local';
    const providerPlaylistId = params.providerPlaylistId ?? null;
    const now = new Date().toISOString();
    const tombstoneAt = this.findTombstoneDeletedAt(
      'playlist',
      this.buildPlaylistTombstoneKeys({ playlistId, provider, providerPlaylistId })
    );
    this.db
      .prepare(
        `INSERT INTO playlists (
          playlist_id, kind, provider, provider_playlist_id, name, description, cover_override, is_private, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(playlist_id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          cover_override = COALESCE(excluded.cover_override, playlists.cover_override),
          is_private = excluded.is_private,
          updated_at = excluded.updated_at,
          deleted_at = COALESCE(playlists.deleted_at, excluded.deleted_at)`
      )
      .run(
        playlistId,
        params.kind ?? 'custom',
        provider,
        providerPlaylistId,
        params.name.trim() || '未命名歌单',
        params.description ?? null,
        sanitizePersistedCoverRef(params.coverOverride),
        params.isPrivate ? 1 : 0,
        now,
        tombstoneAt ?? null
      );
    return this.getPlaylistById(playlistId)!;
  }

  private nextPlaylistTimestamp(playlistId: string): string {
    const row = this.db.prepare('SELECT updated_at FROM playlists WHERE playlist_id = ?').get(playlistId) as
      | { updated_at: string }
      | undefined;
    return timestampAfter(row?.updated_at);
  }

  public renamePlaylist(playlistId: string, name: string): Playlist | null {
    const now = this.nextPlaylistTimestamp(playlistId);
    const res = this.db
      .prepare('UPDATE playlists SET name = ?, updated_at = ? WHERE playlist_id = ?')
      .run(name.trim() || '未命名歌单', now, playlistId);
    if (res.changes === 0) return null;
    return this.getPlaylistById(playlistId);
  }

  public softDeletePlaylist(playlistId: string): Playlist | null {
    const pl = this.getPlaylistById(playlistId);
    if (!pl) return null;
    const deletedAt = pl.deletedAt || timestampAfter(pl.updatedAt);
    let queueRemoved = 0;
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('UPDATE playlists SET deleted_at = COALESCE(deleted_at, ?) WHERE playlist_id = ?')
        .run(deletedAt, playlistId);
      this.recordTombstones('playlist', this.buildPlaylistTombstoneKeys(pl), deletedAt);

      // Cascade soft-delete tracks that ONLY belong to this deleted playlist (not in any remaining active playlist)
      // Explicitly favorited tracks (`is_favorite = 1`) are always preserved in 「我喜欢的」 and 「全部歌曲」!
      const exclusiveRows = this.db
        .prepare(
          `SELECT DISTINCT t.*
           FROM playlist_items pi
           JOIN tracks t ON t.track_id = pi.track_id
           WHERE pi.playlist_id = ?
             AND t.deleted_at IS NULL
             AND t.is_favorite = 0
             AND NOT EXISTS (
               SELECT 1
               FROM playlist_items pi2
               JOIN playlists p2 ON p2.playlist_id = pi2.playlist_id
               WHERE pi2.track_id = t.track_id
                 AND p2.deleted_at IS NULL
             )`
        )
        .all(playlistId) as unknown as TrackRow[];

      const markTrackDeleted = this.db.prepare(
        'UPDATE tracks SET deleted_at = COALESCE(deleted_at, ?) WHERE track_id = ?'
      );
      const delQueue = this.db.prepare('DELETE FROM queue_items WHERE track_id = ?');
      for (const row of exclusiveRows) {
        const tr = this.mapTrackRow(row);
        markTrackDeleted.run(deletedAt, tr.trackId);
        this.recordTombstones('track', this.buildTrackTombstoneKeys(tr), deletedAt);
        const qRes = delQueue.run(tr.trackId);
        queueRemoved += Number(qRes.changes ?? 0);
      }
      if (queueRemoved > 0) {
        this.renumberQueue();
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    if (queueRemoved > 0) {
      this.bumpQueueEpoch();
    }
    return this.getPlaylistById(playlistId);
  }

  public restorePlaylist(playlistId: string): Playlist | null {
    const pl = this.getPlaylistById(playlistId);
    if (!pl) return null;
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('UPDATE playlists SET deleted_at = NULL, updated_at = ? WHERE playlist_id = ?')
        .run(timestampAfter(pl.deletedAt), playlistId);
      this.clearTombstones('playlist', this.buildPlaylistTombstoneKeys(pl));

      // Restore soft-deleted tracks belonging to this playlist so all its songs return cleanly to All Songs & the playlist
      const deletedRows = this.db
        .prepare(
          `SELECT DISTINCT t.*
           FROM playlist_items pi
           JOIN tracks t ON t.track_id = pi.track_id
           WHERE pi.playlist_id = ?
             AND t.deleted_at IS NOT NULL`
        )
        .all(playlistId) as unknown as TrackRow[];
      const restoreTr = this.db.prepare('UPDATE tracks SET deleted_at = NULL, in_library = 1 WHERE track_id = ?');
      for (const row of deletedRows) {
        const tr = this.mapTrackRow(row);
        restoreTr.run(tr.trackId);
        this.clearTombstones('track', this.buildTrackTombstoneKeys(tr));
      }
      // Also re-promote any non-deleted tracks in this playlist that were previously demoted to in_library = 0
      this.db
        .prepare(
          `UPDATE tracks SET in_library = 1
           WHERE track_id IN (SELECT track_id FROM playlist_items WHERE playlist_id = ?)
             AND deleted_at IS NULL AND in_library = 0`
        )
        .run(playlistId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.getPlaylistById(playlistId);
  }

  public permanentlyDeletePlaylist(playlistId: string): void {
    const pl = this.getPlaylistById(playlistId);
    const now = pl?.deletedAt || timestampAfter(pl?.updatedAt);
    let queueRemoved = 0;
    this.db.exec('BEGIN');
    try {
      if (pl) {
        this.recordTombstones('playlist', this.buildPlaylistTombstoneKeys(pl), now);
      } else if (playlistId) {
        this.recordTombstones('playlist', [`id:${playlistId}`], now);
      }

      // Also permanently remove soft-deleted tracks exclusive to this playlist while preserving their sync tombstones
      const exclusiveDeletedRows = this.db
        .prepare(
          `SELECT DISTINCT t.*
           FROM playlist_items pi
           JOIN tracks t ON t.track_id = pi.track_id
           WHERE pi.playlist_id = ?
             AND t.deleted_at IS NOT NULL
             AND NOT EXISTS (
               SELECT 1
               FROM playlist_items pi2
               WHERE pi2.track_id = t.track_id
                 AND pi2.playlist_id != ?
             )`
        )
        .all(playlistId, playlistId) as unknown as TrackRow[];

      const delQueue = this.db.prepare('DELETE FROM queue_items WHERE track_id = ?');
      const delTrack = this.db.prepare('DELETE FROM tracks WHERE track_id = ?');
      for (const row of exclusiveDeletedRows) {
        const tr = this.mapTrackRow(row);
        this.recordTombstones('track', this.buildTrackTombstoneKeys(tr), tr.deletedAt || now);
        const qRes = delQueue.run(tr.trackId);
        queueRemoved += Number(qRes.changes ?? 0);
        delTrack.run(tr.trackId);
      }

      this.db.prepare('DELETE FROM playlists WHERE playlist_id = ?').run(playlistId);
      if (queueRemoved > 0) {
        this.renumberQueue();
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    if (queueRemoved > 0) {
      this.bumpQueueEpoch();
    }
  }

  public restoreAllDeleted(): { restoredTracks: number; restoredPlaylists: number } {
    const deletedTracks = this.listDeletedTracks();
    const deletedPlaylists = this.listDeletedPlaylists();
    this.db.exec('BEGIN');
    try {
      for (const tr of deletedTracks) {
        this.db.prepare('UPDATE tracks SET deleted_at = NULL WHERE track_id = ?').run(tr.trackId);
        this.clearTombstones('track', this.buildTrackTombstoneKeys(tr));
      }
      for (const pl of deletedPlaylists) {
        this.db
          .prepare('UPDATE playlists SET deleted_at = NULL, updated_at = ? WHERE playlist_id = ?')
          .run(timestampAfter(pl.deletedAt), pl.playlistId);
        this.clearTombstones('playlist', this.buildPlaylistTombstoneKeys(pl));
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return {
      restoredTracks: deletedTracks.length,
      restoredPlaylists: deletedPlaylists.length,
    };
  }

  public emptyDeletedTrash(): { deletedTracks: number; deletedPlaylists: number } {
    const deletedTracks = this.listDeletedTracks();
    const deletedPlaylists = this.listDeletedPlaylists();
    const now = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      for (const tr of deletedTracks) {
        this.recordTombstones('track', this.buildTrackTombstoneKeys(tr), tr.deletedAt || now);
        this.db.prepare('DELETE FROM tracks WHERE track_id = ?').run(tr.trackId);
      }
      for (const pl of deletedPlaylists) {
        this.recordTombstones('playlist', this.buildPlaylistTombstoneKeys(pl), pl.deletedAt || now);
        this.db.prepare('DELETE FROM playlists WHERE playlist_id = ?').run(pl.playlistId);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return {
      deletedTracks: deletedTracks.length,
      deletedPlaylists: deletedPlaylists.length,
    };
  }

  public deletePlaylist(playlistId: string): void {
    this.db.prepare('DELETE FROM playlists WHERE playlist_id = ?').run(playlistId);
  }

  /**
   * Reconciles synced playlists for one online provider after a successful remote fetch:
   * removes stale `provider_synced` playlists that were deleted remotely (cascading playlist_items),
   * and cleans up orphaned non-favorite, non-queued tracks from that provider.
   * Local custom playlists, soft-deleted items, and other providers are strictly untouched.
   */
  public pruneRemovedProviderPlaylists(
    provider: ProviderId,
    activePlaylistIds: readonly string[]
  ): { removedPlaylists: number; removedOrphanTracks: number } {
    const keepSet = new Set(activePlaylistIds);
    const existing = this.db
      .prepare(
        "SELECT playlist_id FROM playlists WHERE provider = ? AND kind = 'provider_synced' AND deleted_at IS NULL"
      )
      .all(provider) as Array<{ playlist_id: string }>;
    const staleIds = existing.map((r) => r.playlist_id).filter((id) => !keepSet.has(id));
    if (staleIds.length === 0) {
      return { removedPlaylists: 0, removedOrphanTracks: 0 };
    }

    let removedPlaylists = 0;
    let removedOrphanTracks = 0;
    this.db.exec('BEGIN');
    try {
      const delPl = this.db.prepare(
        "DELETE FROM playlists WHERE playlist_id = ? AND provider = ? AND kind = 'provider_synced' AND deleted_at IS NULL"
      );
      for (const pid of staleIds) {
        const res = delPl.run(pid, provider);
        removedPlaylists += Number(res.changes ?? 0);
      }

      const delOrphans = this.db
        .prepare(
          `DELETE FROM tracks
           WHERE source = ?
             AND is_favorite = 0
             AND deleted_at IS NULL
             AND track_id NOT IN (SELECT track_id FROM playlist_items)
             AND track_id NOT IN (SELECT track_id FROM queue_items)`
        )
        .run(provider);
      removedOrphanTracks = Number(delOrphans.changes ?? 0);

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { removedPlaylists, removedOrphanTracks };
  }

  public getPlaylistTracks(playlistId: string): Track[] {
    const rows = this.db
      .prepare(
        `SELECT t.* FROM playlist_items pi
         JOIN tracks t ON t.track_id = pi.track_id
         WHERE pi.playlist_id = ? AND t.deleted_at IS NULL
         ORDER BY pi.position ASC`
      )
      .all(playlistId) as unknown as TrackRow[];
    const localIdx = this.buildLocalLosslessIndex();
    return rows.map((r) => this.mapTrackRow(r, localIdx));
  }

  public addTracksToPlaylist(playlistId: string, trackIds: string[]): void {
    const hasPl = this.db.prepare('SELECT 1 FROM playlists WHERE playlist_id = ? LIMIT 1').get(playlistId);
    if (!hasPl) return;
    const maxRow = this.db
      .prepare('SELECT COALESCE(MAX(position), -1) AS maxPos FROM playlist_items WHERE playlist_id = ?')
      .get(playlistId) as { maxPos: number };
    let pos = Number(maxRow.maxPos ?? -1) + 1;
    const now = new Date().toISOString();
    const trackStateStmt = this.db.prepare(
      'SELECT in_library, deleted_at FROM tracks WHERE track_id = ? LIMIT 1'
    );
    const promoteLibraryFresh = this.db.prepare(
      'UPDATE tracks SET in_library = 1, deleted_at = NULL, added_at = ? WHERE track_id = ?'
    );
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO playlist_items (playlist_id, track_id, position, added_at)
       VALUES (?, ?, ?, ?)`
    );
    this.db.exec('BEGIN');
    try {
      for (const tid of trackIds) {
        if (!tid) continue;
        const row = trackStateStmt.get(tid) as
          | { in_library: number; deleted_at: string | null }
          | undefined;
        if (!row) continue;
        if (Number(row.in_library ?? 1) === 0 || Boolean(row.deleted_at)) {
          const track = this.getTrackById(tid);
          promoteLibraryFresh.run(now, tid);
          if (track) {
            this.clearTombstones('track', this.buildTrackTombstoneKeys(track));
          }
        }
        const res = stmt.run(playlistId, tid, pos, now);
        if (res.changes > 0) pos += 1;
      }
      this.db
        .prepare('UPDATE playlists SET updated_at = ? WHERE playlist_id = ?')
        .run(this.nextPlaylistTimestamp(playlistId), playlistId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private demoteOrphanedOnlineTrack(trackId: string): void {
    this.db
      .prepare(
        `UPDATE tracks
         SET in_library = 0
         WHERE track_id = ?
           AND source IN ('netease', 'kugou', 'qq', 'qishui', 'navidrome')
           AND is_favorite = 0
           AND deleted_at IS NULL
           AND in_library = 1
           AND NOT EXISTS (
             SELECT 1
             FROM playlist_items pi
             JOIN playlists p ON p.playlist_id = pi.playlist_id
             WHERE pi.track_id = tracks.track_id
               AND p.deleted_at IS NULL
           )`
      )
      .run(trackId);
  }

  public replacePlaylistTracks(playlistId: string, trackIds: string[]): void {
    const plRow = this.db
      .prepare('SELECT deleted_at FROM playlists WHERE playlist_id = ? LIMIT 1')
      .get(playlistId) as { deleted_at: string | null } | undefined;
    if (!plRow) return;
    const isActivePlaylist = !plRow.deleted_at;
    const now = new Date().toISOString();
    const prevRows = this.db
      .prepare('SELECT track_id FROM playlist_items WHERE playlist_id = ?')
      .all(playlistId) as Array<{ track_id: string }>;
    const existsTrack = this.db.prepare('SELECT 1 FROM tracks WHERE track_id = ? LIMIT 1');
    const promoteLibrary = this.db.prepare('UPDATE tracks SET in_library = 1 WHERE track_id = ?');
    const nextIdSet = new Set<string>();
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM playlist_items WHERE playlist_id = ?').run(playlistId);
      const stmt = this.db.prepare(
        `INSERT OR IGNORE INTO playlist_items (playlist_id, track_id, position, added_at)
         VALUES (?, ?, ?, ?)`
      );
      let pos = 0;
      for (const tid of trackIds) {
        if (!tid || !existsTrack.get(tid)) continue;
        nextIdSet.add(tid);
        if (isActivePlaylist) {
          promoteLibrary.run(tid);
        }
        stmt.run(playlistId, tid, pos++, now);
      }
      this.dropFromPlaylistShadow(
        playlistId,
        prevRows.map((r) => r.track_id).filter((id) => !nextIdSet.has(id))
      );
      // Reclaim orphaned non-favorite online tracks that were removed from this playlist and belong to no remaining active playlist
      for (const prev of prevRows) {
        if (!nextIdSet.has(prev.track_id)) {
          this.demoteOrphanedOnlineTrack(prev.track_id);
        }
      }
      this.db
        .prepare('UPDATE playlists SET updated_at = ? WHERE playlist_id = ?')
        .run(this.nextPlaylistTimestamp(playlistId), playlistId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public removeTrackFromPlaylist(playlistId: string, trackId: string): void {
    this.db.exec('BEGIN');
    try {
      const res = this.db
        .prepare('DELETE FROM playlist_items WHERE playlist_id = ? AND track_id = ?')
        .run(playlistId, trackId);
      if (res.changes > 0) {
        this.dropFromPlaylistShadow(playlistId, [trackId]);
        this.db
          .prepare('UPDATE playlists SET updated_at = ? WHERE playlist_id = ?')
          .run(this.nextPlaylistTimestamp(playlistId), playlistId);
      }
      this.demoteOrphanedOnlineTrack(trackId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ---- Decoupled Playback Queue (with queueEpoch) ----

  public getQueueSnapshot(): QueueSnapshot {
    const rows = this.db
      .prepare(
        `SELECT q.queue_item_id, q.track_id, q.position, q.origin, q.ai_proposal_id, t.*
         FROM queue_items q
         JOIN tracks t ON t.track_id = q.track_id
         WHERE t.deleted_at IS NULL
         ORDER BY q.position ASC`
      )
      .all() as unknown as Array<
      TrackRow & {
        queue_item_id: string;
        position: number;
        origin: QueueOrigin;
        ai_proposal_id: string | null;
      }
    >;
    const localIdx = this.buildLocalLosslessIndex();
    const items: QueueItem[] = rows.map((r) => ({
      queueItemId: r.queue_item_id,
      trackId: r.track_id,
      position: r.position,
      origin: r.origin,
      aiProposalId: r.ai_proposal_id,
      track: this.mapTrackRow(r, localIdx),
    }));
    const currentQueueItemId = this.getKv<string>('currentQueueItemId');
    const validCurrent =
      currentQueueItemId && items.some((i) => i.queueItemId === currentQueueItemId)
        ? currentQueueItemId
        : items[0]?.queueItemId ?? null;
    return {
      queueEpoch: this.queueEpoch,
      items,
      currentQueueItemId: validCurrent,
    };
  }

  public setQueueTracks(
    trackIds: string[],
    startTrackId?: string | null,
    origin: QueueOrigin = 'manual'
  ): QueueSnapshot {
    this.db.exec('BEGIN');
    let startQueueItemId: string | null = null;
    try {
      this.db.prepare('DELETE FROM queue_items').run();
      const existsStmt = this.db.prepare('SELECT 1 FROM tracks WHERE track_id = ? LIMIT 1');
      const stmt = this.db.prepare(
        `INSERT INTO queue_items (queue_item_id, track_id, position, origin, ai_proposal_id)
         VALUES (?, ?, ?, ?, NULL)`
      );
      let pos = 0;
      for (const tid of trackIds) {
        if (!tid || !existsStmt.get(tid)) continue;
        const qid = `qi_${crypto.randomUUID()}`;
        stmt.run(qid, tid, pos++, origin);
        if (startTrackId && tid === startTrackId && !startQueueItemId) {
          startQueueItemId = qid;
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.bumpQueueEpoch();
    this.setKv('currentQueueItemId', startQueueItemId);
    return this.getQueueSnapshot();
  }

  public enqueueTracks(
    trackIds: string[],
    mode: 'next' | 'end',
    origin: QueueOrigin = 'manual',
    aiProposalId: string | null = null,
    options?: { skipEpochBump?: boolean }
  ): QueueSnapshot {
    const snap = this.getQueueSnapshot();
    const existing = snap.items;
    let insertPos = existing.length;

    if (mode === 'next' && snap.currentQueueItemId) {
      const idx = existing.findIndex((i) => i.queueItemId === snap.currentQueueItemId);
      insertPos = idx >= 0 ? idx + 1 : 0;
    } else if (mode === 'next') {
      insertPos = 0;
    }

    const existsStmt = this.db.prepare('SELECT 1 FROM tracks WHERE track_id = ? LIMIT 1');
    const newEntries = trackIds
      .filter((tid) => Boolean(tid && existsStmt.get(tid)))
      .map((tid) => ({
        queueItemId: `qi_${crypto.randomUUID()}`,
        trackId: tid,
        origin,
        aiProposalId,
      }));

    const combined = [
      ...existing.slice(0, insertPos).map((e) => ({
        queueItemId: e.queueItemId,
        trackId: e.trackId,
        origin: e.origin,
        aiProposalId: e.aiProposalId,
      })),
      ...newEntries,
      ...existing.slice(insertPos).map((e) => ({
        queueItemId: e.queueItemId,
        trackId: e.trackId,
        origin: e.origin,
        aiProposalId: e.aiProposalId,
      })),
    ];

    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM queue_items').run();
      const stmt = this.db.prepare(
        `INSERT INTO queue_items (queue_item_id, track_id, position, origin, ai_proposal_id)
         VALUES (?, ?, ?, ?, ?)`
      );
      combined.forEach((item, idx) => {
        stmt.run(item.queueItemId, item.trackId, idx, item.origin, item.aiProposalId);
      });
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    if (!options?.skipEpochBump) {
      this.bumpQueueEpoch();
    }
    return this.getQueueSnapshot();
  }

  public removeQueueItem(queueItemId: string): QueueSnapshot {
    this.db.prepare('DELETE FROM queue_items WHERE queue_item_id = ?').run(queueItemId);
    this.renumberQueue();
    this.bumpQueueEpoch();
    return this.getQueueSnapshot();
  }

  public removeQueueItemsByProposal(aiProposalId: string): QueueSnapshot {
    this.db.prepare('DELETE FROM queue_items WHERE ai_proposal_id = ?').run(aiProposalId);
    this.renumberQueue();
    this.bumpQueueEpoch();
    return this.getQueueSnapshot();
  }

  public reorderQueue(fromIndex: number, toIndex: number): QueueSnapshot {
    const snap = this.getQueueSnapshot();
    const items = [...snap.items];
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= items.length ||
      toIndex >= items.length ||
      fromIndex === toIndex
    ) {
      return snap;
    }
    const [moved] = items.splice(fromIndex, 1);
    items.splice(toIndex, 0, moved);

    this.db.exec('BEGIN');
    try {
      const stmt = this.db.prepare('UPDATE queue_items SET position = ? WHERE queue_item_id = ?');
      items.forEach((item, idx) => stmt.run(idx, item.queueItemId));
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.bumpQueueEpoch();
    return this.getQueueSnapshot();
  }

  public clearQueue(): QueueSnapshot {
    this.db.prepare('DELETE FROM queue_items').run();
    this.setKv('currentQueueItemId', null);
    this.bumpQueueEpoch();
    return this.getQueueSnapshot();
  }

  public setCurrentQueueItem(queueItemId: string | null): QueueSnapshot {
    this.setKv('currentQueueItemId', queueItemId);
    this.bumpQueueEpoch();
    return this.getQueueSnapshot();
  }

  private renumberQueue(): void {
    const rows = this.db
      .prepare('SELECT queue_item_id FROM queue_items ORDER BY position ASC')
      .all() as unknown as Array<{ queue_item_id: string }>;
    const stmt = this.db.prepare('UPDATE queue_items SET position = ? WHERE queue_item_id = ?');
    rows.forEach((r, idx) => stmt.run(idx, r.queue_item_id));
  }

  // ---- Acoustic Profiles ----

  public upsertAcousticProfile(profile: AcousticProfile): void {
    if (!this.getTrackById(profile.trackId)) return;
    this.db
      .prepare(
        `INSERT INTO acoustic_profiles (
          track_id, integrated_lufs, true_peak_db, bpm, energy, vocalness, brightness, mood_tags, analyzed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(track_id) DO UPDATE SET
          integrated_lufs = excluded.integrated_lufs,
          true_peak_db = excluded.true_peak_db,
          bpm = excluded.bpm,
          energy = excluded.energy,
          vocalness = excluded.vocalness,
          brightness = excluded.brightness,
          mood_tags = excluded.mood_tags,
          analyzed_at = excluded.analyzed_at`
      )
      .run(
        profile.trackId,
        profile.integratedLufs,
        profile.truePeakDb,
        profile.bpm,
        profile.energy,
        profile.vocalness,
        profile.brightness,
        JSON.stringify(profile.moodTags),
        profile.analyzedAt
      );
  }

  public getAcousticProfile(trackId: string): AcousticProfile | null {
    const row = this.db
      .prepare('SELECT * FROM acoustic_profiles WHERE track_id = ?')
      .get(trackId) as unknown as AcousticRow | undefined;
    if (!row) return null;
    return {
      trackId: row.track_id,
      integratedLufs: row.integrated_lufs,
      truePeakDb: row.true_peak_db,
      bpm: row.bpm,
      energy: row.energy,
      vocalness: row.vocalness,
      brightness: row.brightness,
      moodTags: safeJsonParse<string[]>(row.mood_tags, []),
      analyzedAt: row.analyzed_at,
    };
  }

  public listAllAcousticProfiles(): Map<string, AcousticProfile> {
    const rows = this.db.prepare('SELECT * FROM acoustic_profiles').all() as unknown as AcousticRow[];
    const map = new Map<string, AcousticProfile>();
    for (const row of rows) {
      map.set(row.track_id, {
        trackId: row.track_id,
        integratedLufs: row.integrated_lufs,
        truePeakDb: row.true_peak_db,
        bpm: row.bpm,
        energy: row.energy,
        vocalness: row.vocalness,
        brightness: row.brightness,
        moodTags: safeJsonParse<string[]>(row.mood_tags, []),
        analyzedAt: row.analyzed_at,
      });
    }
    return map;
  }

  // ---- Play History & Harbor Listening Log ----

  public recordPlayHistory(trackId: string, sceneUsed: SceneId, listenedMs: number): void {
    const track = this.getTrackById(trackId);
    if (!track) return;
    this.db
      .prepare(
        `INSERT INTO play_history (track_id, scene_used, played_at, listened_ms)
         VALUES (?, ?, ?, ?)`
      )
      .run(trackId, sceneUsed, new Date().toISOString(), Math.max(0, Math.round(listenedMs)));
  }

  public getRecentTracks(limit = 20): Track[] {
    const rows = this.db
      .prepare(
        `SELECT t.* FROM tracks t
         JOIN (
           SELECT track_id, MAX(played_at) AS last_played
           FROM play_history
           GROUP BY track_id
         ) h ON h.track_id = t.track_id
         WHERE t.deleted_at IS NULL
         ORDER BY h.last_played DESC
         LIMIT ?`
      )
      .all(limit) as unknown as TrackRow[];
    const localIdx = this.buildLocalLosslessIndex();
    return rows.map((r) => this.mapTrackRow(r, localIdx));
  }

  public getListeningSummary(): ListeningLogSummary {
    const entries = this.db
      .prepare('SELECT id, track_id, scene_used, played_at, listened_ms FROM play_history ORDER BY played_at DESC')
      .all() as unknown as Array<{
      id: number;
      track_id: string;
      scene_used: SceneId;
      played_at: string;
      listened_ms: number;
    }>;

    let totalListenedMs = 0;
    let lateNightPlays = 0;
    const sceneCount: Record<SceneId, number> = {
      harbor: 0,
      startide: 0,
      silk: 0,
      darkroom: 0,
    };
    const dayMap = new Map<string, number>();
    const trackStats = new Map<string, { playCount: number; listenedMs: number }>();

    for (const e of entries) {
      totalListenedMs += e.listened_ms;
      const dt = new Date(e.played_at);
      const hr = dt.getHours();
      if (hr >= 22 || hr < 5) lateNightPlays += 1;
      if (e.scene_used in sceneCount) sceneCount[e.scene_used] += 1;
      const dayKey = dt.toISOString().slice(0, 10);
      dayMap.set(dayKey, (dayMap.get(dayKey) ?? 0) + e.listened_ms);

      const cur = trackStats.get(e.track_id) ?? { playCount: 0, listenedMs: 0 };
      cur.playCount += 1;
      cur.listenedMs += e.listened_ms;
      trackStats.set(e.track_id, cur);
    }

    let favoriteScene: SceneId = 'harbor';
    let bestCount = -1;
    (Object.keys(sceneCount) as SceneId[]).forEach((s) => {
      if (sceneCount[s] > bestCount) {
        bestCount = sceneCount[s];
        favoriteScene = s;
      }
    });

    const recentDaysMs = Array.from(dayMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-7)
      .map(([date, listenedMs]) => ({ date, listenedMs }));

    const topTracks: ListeningLogSummary['topTracks'] = [];
    const sortedTrackStats = Array.from(trackStats.entries())
      .sort((a, b) => b[1].playCount - a[1].playCount || b[1].listenedMs - a[1].listenedMs)
      .slice(0, 12);
    for (const [tid, st] of sortedTrackStats) {
      const tr = this.getTrackById(tid);
      if (tr && !tr.deletedAt) {
        topTracks.push({ track: tr, playCount: st.playCount, listenedMs: st.listenedMs });
        if (topTracks.length >= 5) break;
      }
    }

    return {
      totalListenedMs,
      totalPlays: entries.length,
      lateNightPlays,
      favoriteScene,
      recentDaysMs,
      topTracks,
    };
  }

  public getPlayHistory(limit = 50): PlayHistoryEntry[] {
    const rows = this.db
      .prepare('SELECT id, track_id, scene_used, played_at, listened_ms FROM play_history ORDER BY played_at DESC LIMIT ?')
      .all(limit) as unknown as Array<{
      id: number;
      track_id: string;
      scene_used: SceneId;
      played_at: string;
      listened_ms: number;
    }>;
    return rows.map((r) => ({
      id: r.id,
      trackId: r.track_id,
      sceneUsed: r.scene_used,
      playedAt: r.played_at,
      listenedMs: r.listened_ms,
      track: this.getTrackById(r.track_id) ?? undefined,
    }));
  }

  // ---- Provider Logout Zero-Residue Purge (M3 Security Gate) ----

  public purgeProviderData(provider: ProviderId): {
    accountEpoch: number;
    purgedPlaylists: number;
    purgedTracks: number;
  } {
    const accountEpoch = this.bumpAccountEpoch(provider);
    let purgedPlaylists = 0;
    let purgedTracks = 0;

    this.db.exec('BEGIN');
    try {
      const pRes = this.db.prepare('DELETE FROM playlists WHERE provider = ?').run(provider);
      purgedPlaylists = Number(pRes.changes ?? 0);

      // Remove provider tracks (cascades playlist_items, queue_items, acoustic_profiles, play_history)
      const tRes = this.db.prepare('DELETE FROM tracks WHERE source = ?').run(provider);
      purgedTracks = Number(tRes.changes ?? 0);

      // Zero-residue: evict any cached daily recommendations so logged-out provider tracks never linger in KV
      this.deleteKvByPrefix('daily_recommendations_v1:');

      this.renumberQueue();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    this.bumpQueueEpoch();
    return { accountEpoch, purgedPlaylists, purgedTracks };
  }

  // ---- Per-Track Lyric Offset & Source Preferences (T1.3) ----

  public getTrackLyricPrefs(trackId: string): TrackLyricPrefs | null {
    const row = this.db
      .prepare('SELECT track_id, offset_ms, preferred_source, updated_at FROM track_lyric_prefs WHERE track_id = ?')
      .get(trackId) as
      | {
          track_id: string;
          offset_ms: number;
          preferred_source: string | null;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      trackId: row.track_id,
      offsetMs: Number(row.offset_ms) || 0,
      preferredSource: row.preferred_source ?? null,
      updatedAt: row.updated_at,
    };
  }

  public saveTrackLyricPrefs(
    trackId: string,
    patch: { offsetMs: number; preferredSource?: string | null; updatedAt?: string }
  ): TrackLyricPrefs {
    const clampedOffset = Math.max(-15000, Math.min(15000, Math.round(patch.offsetMs)));
    const existing = this.getTrackLyricPrefs(trackId);
    if (existing && patch.updatedAt && isNewer(existing.updatedAt, patch.updatedAt)) return existing;
    const now = patch.updatedAt ?? timestampAfter(existing?.updatedAt);
    const preferredSource =
      patch.preferredSource !== undefined ? patch.preferredSource : (existing?.preferredSource ?? null);

    if (!this.getTrackById(trackId)) {
      return {
        trackId,
        offsetMs: clampedOffset,
        preferredSource,
        updatedAt: now,
      };
    }

    this.db
      .prepare(
        `INSERT INTO track_lyric_prefs (track_id, offset_ms, preferred_source, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(track_id) DO UPDATE SET
           offset_ms = excluded.offset_ms,
           preferred_source = excluded.preferred_source,
           updated_at = excluded.updated_at`
      )
      .run(trackId, clampedOffset, preferredSource, now);

    return {
      trackId,
      offsetMs: clampedOffset,
      preferredSource,
      updatedAt: now,
    };
  }

  // ---- Per-Track AI Mood Themes Cache (T1.4) ----

  public getTrackTheme(trackId: string): TrackMoodTheme | null {
    const row = this.db
      .prepare(
        `SELECT track_id, mood_label, poet_line, dark_palette, light_palette, source, model_used, generated_at
         FROM track_themes WHERE track_id = ?`
      )
      .get(trackId) as
      | {
          track_id: string;
          mood_label: string;
          poet_line: string | null;
          dark_palette: string;
          light_palette: string;
          source: TrackMoodTheme['source'];
          model_used: string | null;
          generated_at: string;
        }
      | undefined;
    if (!row) return null;
    const dark = safeJsonParse<TrackThemePalette | null>(row.dark_palette, null);
    const light = safeJsonParse<TrackThemePalette | null>(row.light_palette, null);
    if (!dark || !light) return null;
    return {
      trackId: row.track_id,
      moodLabel: row.mood_label,
      poetLine: row.poet_line ?? undefined,
      dark,
      light,
      source: row.source,
      modelUsed: row.model_used ?? undefined,
      generatedAt: row.generated_at,
    };
  }

  public saveTrackTheme(theme: TrackMoodTheme): TrackMoodTheme {
    if (!this.getTrackById(theme.trackId)) return theme;
    this.db
      .prepare(
        `INSERT INTO track_themes (
          track_id, mood_label, poet_line, dark_palette, light_palette, source, model_used, generated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(track_id) DO UPDATE SET
          mood_label = excluded.mood_label,
          poet_line = excluded.poet_line,
          dark_palette = excluded.dark_palette,
          light_palette = excluded.light_palette,
          source = excluded.source,
          model_used = excluded.model_used,
          generated_at = excluded.generated_at`
      )
      .run(
        theme.trackId,
        theme.moodLabel,
        theme.poetLine ?? null,
        JSON.stringify(theme.dark),
        JSON.stringify(theme.light),
        theme.source,
        theme.modelUsed ?? null,
        theme.generatedAt
      );
    return theme;
  }

  public deleteTrackTheme(trackId: string): void {
    this.db.prepare('DELETE FROM track_themes WHERE track_id = ?').run(trackId);
  }

  // ---- Per-Track Beat & Musical Key Grids (Sprint 2 T2.1) ----

  public upsertTrackBeatGrid(grid: TrackBeatGrid): TrackBeatGrid {
    if (!this.getTrackById(grid.trackId)) return grid;
    this.db
      .prepare(
        `INSERT INTO track_beat_grids (
          track_id, bpm, confidence, beats_json, downbeats_json, drum_onsets_json,
          outro_slope, intro_silence, chroma_json, musical_key, camelot_key,
          decoder_used, engine_used, analyzed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(track_id) DO UPDATE SET
          bpm = excluded.bpm,
          confidence = excluded.confidence,
          beats_json = excluded.beats_json,
          downbeats_json = excluded.downbeats_json,
          drum_onsets_json = excluded.drum_onsets_json,
          outro_slope = excluded.outro_slope,
          intro_silence = excluded.intro_silence,
          chroma_json = excluded.chroma_json,
          musical_key = excluded.musical_key,
          camelot_key = excluded.camelot_key,
          decoder_used = excluded.decoder_used,
          engine_used = excluded.engine_used,
          analyzed_at = excluded.analyzed_at`
      )
      .run(
        grid.trackId,
        grid.bpm,
        grid.confidence,
        JSON.stringify(grid.beats),
        JSON.stringify(grid.downbeats),
        JSON.stringify(grid.drumOnsets ?? []),
        grid.outroSlopeDbPerSec,
        grid.introSilenceSec,
        JSON.stringify(grid.chromaProfile),
        grid.musicalKey,
        grid.camelotKey,
        grid.decoderUsed,
        grid.engineUsed,
        grid.analyzedAt
      );
    return grid;
  }

  public getTrackBeatGrid(trackId: string): TrackBeatGrid | null {
    const row = this.db
      .prepare('SELECT * FROM track_beat_grids WHERE track_id = ?')
      .get(trackId) as
      | {
          track_id: string;
          bpm: number;
          confidence: number;
          beats_json: string;
          downbeats_json: string;
          drum_onsets_json: string;
          outro_slope: number;
          intro_silence: number;
          chroma_json: string;
          musical_key: string;
          camelot_key: string;
          decoder_used: TrackBeatGrid['decoderUsed'];
          engine_used: TrackBeatGrid['engineUsed'];
          analyzed_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      trackId: row.track_id,
      bpm: Number(row.bpm) || 100,
      confidence: Number(row.confidence) || 0,
      beats: safeJsonParse<number[]>(row.beats_json, []),
      downbeats: safeJsonParse<number[]>(row.downbeats_json, []),
      drumOnsets: safeJsonParse<number[]>(row.drum_onsets_json, []),
      outroSlopeDbPerSec: Number(row.outro_slope) || -1,
      introSilenceSec: Number(row.intro_silence) || 0,
      chromaProfile: safeJsonParse<number[]>(row.chroma_json, []),
      musicalKey: row.musical_key,
      camelotKey: row.camelot_key,
      decoderUsed: row.decoder_used,
      engineUsed: row.engine_used,
      analyzedAt: row.analyzed_at,
    };
  }

  public listAllTrackBeatGrids(): Map<string, TrackBeatGrid> {
    const rows = this.db.prepare('SELECT * FROM track_beat_grids').all() as Array<{
      track_id: string;
      bpm: number;
      confidence: number;
      beats_json: string;
      downbeats_json: string;
      drum_onsets_json: string;
      outro_slope: number;
      intro_silence: number;
      chroma_json: string;
      musical_key: string;
      camelot_key: string;
      decoder_used: TrackBeatGrid['decoderUsed'];
      engine_used: TrackBeatGrid['engineUsed'];
      analyzed_at: string;
    }>;
    const map = new Map<string, TrackBeatGrid>();
    for (const row of rows) {
      map.set(row.track_id, {
        trackId: row.track_id,
        bpm: Number(row.bpm) || 100,
        confidence: Number(row.confidence) || 0,
        beats: safeJsonParse<number[]>(row.beats_json, []),
        downbeats: safeJsonParse<number[]>(row.downbeats_json, []),
        drumOnsets: safeJsonParse<number[]>(row.drum_onsets_json, []),
        outroSlopeDbPerSec: Number(row.outro_slope) || -1,
        introSilenceSec: Number(row.intro_silence) || 0,
        chromaProfile: safeJsonParse<number[]>(row.chroma_json, []),
        musicalKey: row.musical_key,
        camelotKey: row.camelot_key,
        decoderUsed: row.decoder_used,
        engineUsed: row.engine_used,
        analyzedAt: row.analyzed_at,
      });
    }
    return map;
  }

  // ---- Private Song Notes (Sprint 4 T4.3) ----

  public listSongNotes(trackId?: string): SongNote[] {
    const sql = trackId
      ? `SELECT n.*, t.title AS track_title, t.artist AS track_artist
         FROM song_notes n
         LEFT JOIN tracks t ON t.track_id = n.track_id
         WHERE n.track_id = ?
         ORDER BY n.timestamp_sec ASC, n.created_at ASC`
      : `SELECT n.*, t.title AS track_title, t.artist AS track_artist
         FROM song_notes n
         LEFT JOIN tracks t ON t.track_id = n.track_id
         ORDER BY n.created_at DESC`;
    const rows = (trackId
      ? this.db.prepare(sql).all(trackId)
      : this.db.prepare(sql).all()) as Array<{
      note_id: string;
      track_id: string;
      timestamp_sec: number;
      lyric_excerpt: string;
      content: string;
      mood_tag: string | null;
      created_at: string;
      updated_at: string;
      track_title: string | null;
      track_artist: string | null;
    }>;

    return rows.map((r) => ({
      noteId: r.note_id,
      trackId: r.track_id,
      timestampSec: Number(r.timestamp_sec) || 0,
      lyricExcerpt: r.lyric_excerpt || '',
      content: r.content,
      moodTag: r.mood_tag ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      trackTitle: r.track_title ?? undefined,
      trackArtist: r.track_artist ?? undefined,
    }));
  }

  public addSongNote(params: {
    noteId?: string;
    trackId: string;
    timestampSec: number;
    lyricExcerpt: string;
    content: string;
    moodTag?: string | null;
    createdAt?: string;
    updatedAt?: string;
  }): SongNote {
    const content = params.content.trim();
    if (!content) {
      throw new Error('笔记内容不能为空');
    }
    const noteId = params.noteId || `note_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const createdAt = params.createdAt || now;
    const updatedAt = params.updatedAt || now;
    const ts = Math.max(0, Number(params.timestampSec) || 0);
    const excerpt = String(params.lyricExcerpt || '').trim().slice(0, 280);
    const moodTag = params.moodTag ? String(params.moodTag).trim().slice(0, 32) : null;

    const existingTrack = this.getTrackById(params.trackId);
    if (!existingTrack) {
      throw new Error('该扩展音源曲目暂不支持保存本地歌曲笔记');
    }

    this.db
      .prepare(
        `INSERT INTO song_notes (
          note_id, track_id, timestamp_sec, lyric_excerpt, content, mood_tag, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(note_id) DO UPDATE SET
          timestamp_sec = excluded.timestamp_sec,
          lyric_excerpt = excluded.lyric_excerpt,
          content = excluded.content,
          mood_tag = excluded.mood_tag,
          updated_at = excluded.updated_at`
      )
      .run(noteId, params.trackId, ts, excerpt, content, moodTag, createdAt, updatedAt);

    const track = this.getTrackById(params.trackId);
    return {
      noteId,
      trackId: params.trackId,
      timestampSec: ts,
      lyricExcerpt: excerpt,
      content,
      moodTag,
      createdAt,
      updatedAt,
      trackTitle: track?.title,
      trackArtist: track?.artist,
    };
  }

  public updateSongNote(
    noteId: string,
    patch: { content?: string; moodTag?: string | null }
  ): SongNote | null {
    const existing = this.db
      .prepare('SELECT * FROM song_notes WHERE note_id = ?')
      .get(noteId) as
      | {
          note_id: string;
          track_id: string;
          timestamp_sec: number;
          lyric_excerpt: string;
          content: string;
          mood_tag: string | null;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!existing) return null;

    const nextContent =
      patch.content !== undefined ? patch.content.trim() || existing.content : existing.content;
    const nextMood =
      patch.moodTag !== undefined
        ? patch.moodTag
          ? patch.moodTag.trim().slice(0, 32)
          : null
        : existing.mood_tag;
    const now = timestampAfter(existing.updated_at);

    this.db
      .prepare('UPDATE song_notes SET content = ?, mood_tag = ?, updated_at = ? WHERE note_id = ?')
      .run(nextContent, nextMood, now, noteId);

    const track = this.getTrackById(existing.track_id);
    return {
      noteId: existing.note_id,
      trackId: existing.track_id,
      timestampSec: existing.timestamp_sec,
      lyricExcerpt: existing.lyric_excerpt,
      content: nextContent,
      moodTag: nextMood,
      createdAt: existing.created_at,
      updatedAt: now,
      trackTitle: track?.title,
      trackArtist: track?.artist,
    };
  }

  private getSongNoteUpdatedAt(noteId: string): string | null {
    const row = this.db.prepare('SELECT updated_at FROM song_notes WHERE note_id = ?').get(noteId) as
      | { updated_at: string }
      | undefined;
    return row?.updated_at ?? null;
  }

  public deleteSongNote(noteId: string): void {
    const updatedAt = this.getSongNoteUpdatedAt(noteId);
    if (updatedAt === null) return;
    this.db.prepare('DELETE FROM song_notes WHERE note_id = ?').run(noteId);
    this.recordTombstones('song_note', [`id:${noteId}`], timestampAfter(updatedAt));
  }

  public exportSongNotesMarkdown(trackId?: string): string {
    const notes = this.listSongNotes(trackId);
    const fmtTs = (sec: number): string => {
      const s = Math.max(0, Math.floor(sec));
      return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    };

    const lines: string[] = [
      '# Aurune · 私密听歌日记',
      '',
      `> 导出时间：${new Date().toISOString().slice(0, 19).replace('T', ' ')} · 共 ${notes.length} 条批注`,
      '',
    ];

    if (notes.length === 0) {
      lines.push('_当前暂无歌曲笔记。在 3D 舞台中按下批注按钮即可随时记录此刻心境。_');
      return lines.join('\n');
    }

    const byTrack = new Map<string, SongNote[]>();
    for (const n of notes) {
      const group = byTrack.get(n.trackId) ?? [];
      group.push(n);
      byTrack.set(n.trackId, group);
    }

    for (const [, group] of byTrack.entries()) {
      const first = group[0];
      const heading = first.trackTitle
        ? `## 《${first.trackTitle}》 — ${first.trackArtist || '未知歌手'}`
        : `## 曲目 ${first.trackId}`;
      lines.push(heading, '');
      for (const n of group) {
        const tag = n.moodTag ? ` \`#${n.moodTag}\`` : '';
        lines.push(`### [${fmtTs(n.timestampSec)}]${tag}`);
        if (n.lyricExcerpt) {
          lines.push(`> ${n.lyricExcerpt}`);
          lines.push('');
        }
        lines.push(n.content);
        lines.push('', `_${n.createdAt.slice(0, 16).replace('T', ' ')}_`, '');
      }
    }

    return lines.join('\n');
  }

  // ---- Harbor Wrapped Visual Annual/Quarterly/Monthly Summary (Sprint 4 E8.1, Zero PII) ----

  public getHarborWrappedSummary(period: WrappedPeriod = 'month'): HarborWrappedSummary {
    const now = Date.now();
    const cutoffMs =
      period === 'month'
        ? now - 30 * 24 * 3600 * 1000
        : period === 'quarter'
          ? now - 90 * 24 * 3600 * 1000
          : period === 'year'
            ? now - 365 * 24 * 3600 * 1000
            : 0;
    const periodLabelMap: Record<WrappedPeriod, string> = {
      month: '近 30 天 · 月度港湾手记',
      quarter: '近 90 天 · 季度星港志',
      year: '近 365 天 · 年度港湾年鉴',
      all: '全部时光 · 星港编年史',
    };

    const allEntries = this.db
      .prepare('SELECT id, track_id, scene_used, played_at, listened_ms FROM play_history ORDER BY played_at DESC')
      .all() as Array<{
      id: number;
      track_id: string;
      scene_used: SceneId;
      played_at: string;
      listened_ms: number;
    }>;

    const entries =
      cutoffMs > 0
        ? allEntries.filter((e) => {
            const t = Date.parse(e.played_at);
            return Number.isFinite(t) && t >= cutoffMs;
          })
        : allEntries;

    let totalListenedMs = 0;
    let lateNightPlays = 0;
    const hourlyDistribution = new Array<number>(24).fill(0);
    const sceneCount: Record<SceneId, number> = {
      startide: 0,
      silk: 0,
      darkroom: 0,
      harbor: 0,
    };
    const trackStats = new Map<string, { playCount: number; listenedMs: number }>();

    for (const e of entries) {
      totalListenedMs += Number(e.listened_ms) || 0;
      const dt = new Date(e.played_at);
      const hr = dt.getHours();
      if (hr >= 0 && hr < 24) hourlyDistribution[hr] += 1;
      if (hr >= 22 || hr < 5) lateNightPlays += 1;
      if (e.scene_used in sceneCount) sceneCount[e.scene_used] += 1;
      const cur = trackStats.get(e.track_id) ?? { playCount: 0, listenedMs: 0 };
      cur.playCount += 1;
      cur.listenedMs += Number(e.listened_ms) || 0;
      trackStats.set(e.track_id, cur);
    }

    const sceneBreakdown = (Object.keys(sceneCount) as SceneId[])
      .map((scene) => ({ scene, count: sceneCount[scene] }))
      .sort((a, b) => b.count - a.count);
    const topScene: SceneId = sceneBreakdown[0]?.count > 0 ? sceneBreakdown[0].scene : 'startide';

    const beatGrids = this.listAllTrackBeatGrids();
    const acoustics = this.listAllAcousticProfiles();

    const bpmBuckets = [
      { label: '<85 舒缓', count: 0 },
      { label: '85-105 漫步', count: 0 },
      { label: '105-128 律动', count: 0 },
      { label: '>128 炽热', count: 0 },
    ];
    const camelotCounts = new Map<string, number>();
    let bpmSum = 0;
    let bpmSamples = 0;

    const sampledTrackIds =
      trackStats.size > 0
        ? Array.from(trackStats.keys())
        : this.listTracks({ limit: 80 }).tracks.map((t) => t.trackId);

    for (const tid of sampledTrackIds) {
      const grid = beatGrids.get(tid);
      const ac = acoustics.get(tid);
      const bpm = grid?.bpm || ac?.bpm || 0;
      if (bpm > 30 && bpm < 240) {
        bpmSum += bpm;
        bpmSamples += 1;
        if (bpm < 85) bpmBuckets[0].count += 1;
        else if (bpm < 105) bpmBuckets[1].count += 1;
        else if (bpm < 128) bpmBuckets[2].count += 1;
        else bpmBuckets[3].count += 1;
      }
      if (grid?.camelotKey) {
        camelotCounts.set(grid.camelotKey, (camelotCounts.get(grid.camelotKey) ?? 0) + 1);
      }
    }

    const avgBpm = bpmSamples > 0 ? Math.round(bpmSum / bpmSamples) : 96;
    const topCamelotKeys = Array.from(camelotCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([key, count]) => ({ key, count }));

    const topTracks: HarborWrappedSummary['topTracks'] = [];
    const sortedTrackStats = Array.from(trackStats.entries())
      .sort((a, b) => b[1].playCount - a[1].playCount || b[1].listenedMs - a[1].listenedMs)
      .slice(0, 12);
    for (const [tid, st] of sortedTrackStats) {
      const tr = this.getTrackById(tid);
      if (tr && !tr.deletedAt) {
        topTracks.push({
          trackId: tr.trackId,
          title: tr.title,
          artist: tr.artist,
          album: tr.album,
          playCount: st.playCount,
          listenedMs: st.listenedMs,
          coverCacheKey: tr.coverCacheKey,
        });
        if (topTracks.length >= 5) break;
      }
    }

    const allNotes = this.listSongNotes();
    const filteredNotes =
      cutoffMs > 0
        ? allNotes.filter((n) => {
            const t = Date.parse(n.createdAt);
            return Number.isFinite(t) && t >= cutoffMs;
          })
        : allNotes;
    const featuredNotes = (filteredNotes.length > 0 ? filteredNotes : allNotes)
      .slice(0, 4)
      .map((n) => ({
        noteId: n.noteId,
        trackTitle: n.trackTitle || '未知曲目',
        trackArtist: n.trackArtist || '未知歌手',
        timestampSec: n.timestampSec,
        lyricExcerpt: n.lyricExcerpt,
        content: n.content,
        createdAt: n.createdAt,
      }));

    const lateRatio = entries.length > 0 ? lateNightPlays / entries.length : 0;
    let personaTitle = '星港漫游者';
    let personaSubtitle = '在光尘与旋律之间缓缓航行';
    if (lateRatio >= 0.45) {
      personaTitle = '深夜灯塔守望者';
      personaSubtitle = '偏爱在零点后的静谧声场里收藏心事';
    } else if (avgBpm >= 115) {
      personaTitle = '引力节拍领航员';
      personaSubtitle = '高能脉动与强劲律动是你的精神燃料';
    } else if (topScene === 'darkroom') {
      personaTitle = '极简暗室聆听家';
      personaSubtitle = '卸下繁杂视效，把全部感官交还给无损细节';
    } else if (featuredNotes.length >= 2) {
      personaTitle = '词境拾光记录者';
      personaSubtitle = '习惯把每句击中灵魂的歌词写成私密注脚';
    }

    return {
      period,
      periodLabel: periodLabelMap[period],
      generatedAt: new Date().toISOString(),
      totalListenedMs,
      totalPlays: entries.length,
      uniqueTracks: trackStats.size,
      lateNightPlays,
      hourlyDistribution,
      topScene,
      sceneBreakdown,
      avgBpm,
      bpmDistribution: bpmBuckets,
      topCamelotKeys,
      topTracks,
      featuredNotes,
      personaTitle,
      personaSubtitle,
    };
  }

  // ---- Cloud Sync Helpers (E8.3, Strictly Non-Credential Scope) ----

  public listAllTrackThemes(): TrackMoodTheme[] {
    const rows = this.db
      .prepare(
        `SELECT track_id, mood_label, poet_line, dark_palette, light_palette, source, model_used, generated_at
         FROM track_themes`
      )
      .all() as Array<{
      track_id: string;
      mood_label: string;
      poet_line: string | null;
      dark_palette: string;
      light_palette: string;
      source: TrackMoodTheme['source'];
      model_used: string | null;
      generated_at: string;
    }>;
    const out: TrackMoodTheme[] = [];
    for (const row of rows) {
      const dark = safeJsonParse<TrackThemePalette | null>(row.dark_palette, null);
      const light = safeJsonParse<TrackThemePalette | null>(row.light_palette, null);
      if (!dark || !light) continue;
      out.push({
        trackId: row.track_id,
        moodLabel: row.mood_label,
        poetLine: row.poet_line ?? undefined,
        dark,
        light,
        source: row.source,
        modelUsed: row.model_used ?? undefined,
        generatedAt: row.generated_at,
      });
    }
    return out;
  }

  public listAllTrackLyricPrefs(): TrackLyricPrefs[] {
    const rows = this.db
      .prepare('SELECT track_id, offset_ms, preferred_source, updated_at FROM track_lyric_prefs')
      .all() as Array<{
      track_id: string;
      offset_ms: number;
      preferred_source: string | null;
      updated_at: string;
    }>;
    return rows.map((r) => ({
      trackId: r.track_id,
      offsetMs: Number(r.offset_ms) || 0,
      preferredSource: r.preferred_source ?? null,
      updatedAt: r.updated_at,
    }));
  }

  public listCustomPlaylistsWithTrackIds(): Array<{
    playlistId: string;
    name: string;
    description: string | null;
    updatedAt: string;
    trackIds: string[];
  }> {
    const pls = this.listPlaylists().filter((p) => p.kind === 'custom');
    return pls.map((p) => {
      const items = this.db
        .prepare('SELECT track_id FROM playlist_items WHERE playlist_id = ? ORDER BY position ASC')
        .all(p.playlistId) as Array<{ track_id: string }>;
      return {
        playlistId: p.playlistId,
        name: p.name,
        description: p.description ?? null,
        updatedAt: p.updatedAt,
        trackIds: mergeSyncedTrackOrder(
          this.getPlaylistShadow(p.playlistId) ?? [],
          items.map((i) => i.track_id)
        ),
      };
    });
  }

  // ---- Cloud sync: applying remote state without losing or re-stamping it ----

  private getPlaylistShadow(playlistId: string): string[] | null {
    const row = this.db
      .prepare('SELECT track_ids_json FROM sync_playlist_shadow WHERE playlist_id = ?')
      .get(playlistId) as { track_ids_json: string } | undefined;
    return row ? (JSON.parse(row.track_ids_json) as string[]) : null;
  }

  private setPlaylistShadow(playlistId: string, trackIds: readonly string[]): void {
    this.db
      .prepare(
        `INSERT INTO sync_playlist_shadow (playlist_id, track_ids_json) VALUES (?, ?)
         ON CONFLICT(playlist_id) DO UPDATE SET track_ids_json = excluded.track_ids_json`
      )
      .run(playlistId, JSON.stringify(trackIds));
  }

  /** Tracks the user removed must not be mistaken for tracks this device merely lacks. */
  private dropFromPlaylistShadow(playlistId: string, removedIds: readonly string[]): void {
    if (removedIds.length === 0) return;
    const shadow = this.getPlaylistShadow(playlistId);
    if (!shadow) return;
    const removed = new Set(removedIds);
    this.setPlaylistShadow(playlistId, shadow.filter((id) => !removed.has(id)));
  }

  private writeSyncedPlaylistItems(playlistId: string, trackIds: readonly string[]): void {
    const existsTrack = this.db.prepare('SELECT 1 FROM tracks WHERE track_id = ? LIMIT 1');
    const promoteLibrary = this.db.prepare('UPDATE tracks SET in_library = 1 WHERE track_id = ?');
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO playlist_items (playlist_id, track_id, position, added_at)
       VALUES (?, ?, ?, ?)`
    );
    const now = new Date().toISOString();
    this.db.prepare('DELETE FROM playlist_items WHERE playlist_id = ?').run(playlistId);
    let pos = 0;
    for (const tid of trackIds) {
      if (!existsTrack.get(tid)) continue;
      promoteLibrary.run(tid);
      insert.run(playlistId, tid, pos++, now);
    }
  }

  /**
   * Applies a playlist received from sync. Keeps the sender's `updatedAt` and remembers tracks that
   * are missing here, so this device never pushes a shortened copy back to the others.
   * Returns false if the local version (or local deletion) is newer.
   */
  public applySyncedPlaylist(remote: {
    playlistId: string;
    name: string;
    description: string | null;
    trackIds: string[] | null;
    updatedAt: string;
  }): boolean {
    const { playlistId, updatedAt } = remote;
    const existing = this.getPlaylistById(playlistId);
    if (existing && existing.kind !== 'custom') return false;
    const deletedAt = this.findTombstoneDeletedAt('playlist', [`id:${playlistId}`]);
    if (isNewer(existing?.updatedAt, updatedAt) || isNewer(existing?.deletedAt, updatedAt)) return false;
    if (isNewer(deletedAt, updatedAt)) return false;

    if (existing?.deletedAt) this.restorePlaylist(playlistId);
    this.clearTombstones('playlist', [`id:${playlistId}`]);

    this.db.exec('BEGIN');
    try {
      this.createPlaylist({
        playlistId,
        name: remote.name,
        description: remote.description,
        isPrivate: existing?.isPrivate,
      });
      if (remote.trackIds) {
        const previous = this.db
          .prepare('SELECT track_id FROM playlist_items WHERE playlist_id = ?')
          .all(playlistId) as Array<{ track_id: string }>;
        this.writeSyncedPlaylistItems(playlistId, remote.trackIds);
        this.setPlaylistShadow(playlistId, remote.trackIds);
        const kept = new Set(remote.trackIds);
        for (const { track_id } of previous) {
          if (!kept.has(track_id)) this.demoteOrphanedOnlineTrack(track_id);
        }
      }
      this.db.prepare('UPDATE playlists SET updated_at = ? WHERE playlist_id = ?').run(updatedAt, playlistId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return true;
  }

  /**
   * Applies a playlist deletion received from sync. The playlist goes to Trash (restorable), and its
   * tracks stay in this device's library. Returns false if the playlist was edited here afterwards.
   */
  public applySyncedPlaylistDeletion(playlistId: string, deletedAt: string): boolean {
    return this.applySyncDeletion('playlist', playlistId, deletedAt);
  }

  /** Applies a note received from sync. Returns false if it was deleted or edited here more recently. */
  public applySyncedSongNote(note: Parameters<LibraryDatabase['addSongNote']>[0] & {
    noteId: string;
    updatedAt: string;
  }): boolean {
    const deletedAt = this.findTombstoneDeletedAt('song_note', [`id:${note.noteId}`]);
    if (deletedAt && !isNewer(note.updatedAt, deletedAt)) return false;
    if (isNewer(this.getSongNoteUpdatedAt(note.noteId), note.updatedAt)) return false;
    if (!this.getTrackById(note.trackId)) return false;
    this.addSongNote(note);
    this.clearTombstones('song_note', [`id:${note.noteId}`]);
    return true;
  }

  public applySyncedSongNoteDeletion(noteId: string, deletedAt: string): boolean {
    return this.applySyncDeletion('song_note', noteId, deletedAt);
  }

  private applySyncDeletion(entity: 'playlist' | 'song_note', id: string, deletedAt: string): boolean {
    // Another deletion may have arrived since the sync snapshot, even if the row is gone.
    const incoming = Date.parse(deletedAt);
    if (!Number.isFinite(incoming)) return false;
    let committed = false;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const keys = [`id:${id}`];
      const previous = this.findTombstoneDeletedAt(entity, keys);
      if (previous && Date.parse(previous) >= incoming) return false;
      if (entity === 'playlist') {
        const existing = this.getPlaylistById(id);
        if (existing && (existing.kind !== 'custom' || isNewer(existing.updatedAt, deletedAt))) return false;
        if (isNewer(existing?.deletedAt, deletedAt)) return false;
        this.db.prepare('UPDATE playlists SET deleted_at = ? WHERE playlist_id = ?').run(deletedAt, id);
      } else {
        if (isNewer(this.getSongNoteUpdatedAt(id), deletedAt)) return false;
        this.db.prepare('DELETE FROM song_notes WHERE note_id = ?').run(id);
      }
      this.recordTombstones(entity, keys, deletedAt);
      this.db.exec('COMMIT');
      committed = true;
      return true;
    } finally {
      if (!committed) this.db.exec('ROLLBACK');
    }
  }

  /** Deletions that other devices still need to hear about. */
  public listSyncDeletions(): Array<{ entity: 'playlist' | 'song_note'; id: string; deletedAt: string }> {
    const rows = this.db
      .prepare(
        `SELECT t.entity_type, substr(t.match_key, 4) AS id, t.deleted_at, p.kind, p.deleted_at AS row_deleted_at
         FROM deleted_tombstones t
         LEFT JOIN playlists p ON t.entity_type = 'playlist' AND p.playlist_id = substr(t.match_key, 4)
         WHERE t.entity_type IN ('playlist', 'song_note') AND t.match_key LIKE 'id:%'
         ORDER BY t.entity_type, t.match_key`
      )
      .all() as Array<{
      entity_type: 'playlist' | 'song_note';
      id: string;
      deleted_at: string;
      kind: PlaylistKind | null;
      row_deleted_at: string | null;
    }>;
    return rows
      .filter((r) => {
        if (r.entity_type === 'song_note') return true;
        // Row still in Trash → trust its kind; row gone → only ids this app generates for custom playlists.
        return r.kind ? r.kind === 'custom' && r.row_deleted_at !== null : CUSTOM_PLAYLIST_ID_RE.test(r.id);
      })
      .map((r) => ({ entity: r.entity_type, id: r.id, deletedAt: r.deleted_at }));
  }

  /** Remembers what the server now holds for a playlist, unless the user edited it during the sync. */
  public confirmSyncedPlaylist(playlistId: string, updatedAt: string, trackIds: readonly string[]): void {
    const existing = this.getPlaylistById(playlistId);
    if (existing?.kind === 'custom' && existing.updatedAt === updatedAt) {
      this.setPlaylistShadow(playlistId, trackIds);
    }
  }

  /** Adds previously missing tracks to synced playlists once they have been imported on this device. */
  public resolveMissingSyncedTracks(): void {
    const rows = this.db.prepare('SELECT playlist_id FROM sync_playlist_shadow').all() as Array<{
      playlist_id: string;
    }>;
    const existsTrack = this.db.prepare('SELECT 1 FROM tracks WHERE track_id = ? AND deleted_at IS NULL LIMIT 1');
    for (const { playlist_id: playlistId } of rows) {
      const local = (
        this.db
          .prepare('SELECT track_id FROM playlist_items WHERE playlist_id = ? ORDER BY position ASC')
          .all(playlistId) as Array<{ track_id: string }>
      ).map((r) => r.track_id);
      const localSet = new Set(local);
      const shadow = this.getPlaylistShadow(playlistId) ?? [];
      if (!shadow.some((id) => !localSet.has(id) && existsTrack.get(id))) continue;
      this.db.exec('BEGIN');
      try {
        this.writeSyncedPlaylistItems(playlistId, mergeSyncedTrackOrder(shadow, local));
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }
  }
}
