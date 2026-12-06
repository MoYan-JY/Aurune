// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { LibraryDatabase } from '@meloharbor/library';
import { WebDatabase } from '@meloharbor/web-bridge';
import type { Track } from '@meloharbor/shared';

function makeTrack(overrides: Partial<Track> & { trackId: string; title: string }): Track {
  return {
    source: 'netease',
    nativeId: overrides.trackId.replace(/^[^:]+:/, ''),
    filePath: null,
    contentFingerprint: null,
    dedupeKey: '',
    artist: '测试歌手',
    album: '测试专辑',
    discNumber: 1,
    trackNumber: 1,
    durationMs: 210_000,
    audioSpec: { codec: 'FLAC', lossless: true },
    coverCacheKey: null,
    lyricRef: null,
    playability: 'playable',
    playabilityReason: null,
    externalUrl: null,
    isFavorite: false,
    addedAt: '2026-12-07T00:00:00.000Z',
    folderPath: null,
    providerMeta: null,
    ...overrides,
  };
}

describe('M18: Track & Playlist Soft-Delete, Deleted Module, Restore & Sync Tombstones', () => {
  it('SQLite LibraryDatabase: soft-deletes tracks/playlists out of active views, routes re-synced deleted items back into Deleted, and restores cleanly to normal', () => {
    const db = new LibraryDatabase(':memory:');
    try {
      const t1 = db.upsertTrack(makeTrack({ trackId: 'netease:1001', nativeId: '1001', title: '海港微风' }));
      const t2 = db.upsertTrack(
        makeTrack({
          trackId: 'local:fp_abc',
          source: 'local',
          nativeId: 'D:\\Music\\night.flac',
          filePath: 'D:\\Music\\night.flac',
          contentFingerprint: 'fp_abc_123',
          title: '夜航船',
        })
      );
      const customPl = db.createPlaylist({ playlistId: 'pl_custom_1', name: '深夜精选', kind: 'custom', provider: 'local' });
      const syncedPl = db.createPlaylist({
        playlistId: 'pl_netease_888',
        name: '网易云红心歌单',
        kind: 'provider_synced',
        provider: 'netease',
        providerPlaylistId: '888',
      });

      db.addTracksToPlaylist(customPl.playlistId, [t1.trackId, t2.trackId]);
      db.addTracksToPlaylist(syncedPl.playlistId, [t1.trackId]);
      db.setQueueTracks([t1.trackId, t2.trackId], t1.trackId, 'manual');
      db.recordPlayHistory(t1.trackId, 'startide', 65_000);

      expect(db.listTracks().total).toBe(2);
      expect(db.listPlaylists().length).toBe(2);
      expect(db.getQueueSnapshot().items.length).toBe(2);
      expect(db.getRecentTracks(10).map((t) => t.trackId)).toContain(t1.trackId);

      // 1. Soft-delete track t1 -> disappears from All Songs, playlists, recent tracks, and queue; appears in Deleted
      db.softDeleteTrack(t1.trackId);
      expect(db.listTracks().tracks.map((t) => t.trackId)).toEqual([t2.trackId]);
      expect(db.getPlaylistTracks(customPl.playlistId).map((t) => t.trackId)).toEqual([t2.trackId]);
      expect(db.listPlaylists().find((p) => p.playlistId === customPl.playlistId)?.trackCount).toBe(1);
      expect(db.getQueueSnapshot().items.map((q) => q.trackId)).toEqual([t2.trackId]);
      expect(db.getRecentTracks(10).map((t) => t.trackId)).not.toContain(t1.trackId);
      expect(db.listDeletedTracks().map((t) => t.trackId)).toEqual([t1.trackId]);

      // 2. Soft-delete synced playlist -> disappears from active playlists, appears in Deleted; tracks remain intact
      db.softDeletePlaylist(syncedPl.playlistId);
      expect(db.listPlaylists().map((p) => p.playlistId)).toEqual([customPl.playlistId]);
      expect(db.listDeletedPlaylists().map((p) => p.playlistId)).toEqual([syncedPl.playlistId]);

      // 3. Re-sync previously soft-deleted track & playlist -> BOTH stay inside Deleted, NEVER sneak back into All Songs / active playlists
      const resyncedTrack = db.upsertTrack(
        makeTrack({ trackId: 'netease:1001', nativeId: '1001', title: '海港微风 (Remastered)' })
      );
      const resyncedPl = db.createPlaylist({
        playlistId: 'pl_netease_888',
        name: '网易云红心歌单 (新)',
        kind: 'provider_synced',
        provider: 'netease',
        providerPlaylistId: '888',
      });
      expect(resyncedTrack.deletedAt).toBeTruthy();
      expect(resyncedPl.deletedAt).toBeTruthy();
      expect(db.listTracks().tracks.map((t) => t.trackId)).toEqual([t2.trackId]);
      expect(db.listPlaylists().map((p) => p.playlistId)).toEqual([customPl.playlistId]);
      expect(db.listDeletedTracks().map((t) => t.trackId)).toEqual([t1.trackId]);
      expect(db.listDeletedPlaylists().map((p) => p.playlistId)).toEqual([syncedPl.playlistId]);

      // 4. Permanently delete track & playlist -> cleared from Deleted UI, YET re-syncing later STILL routes them into Deleted via tombstones!
      db.permanentlyDeleteTrack(t1.trackId);
      db.permanentlyDeletePlaylist(syncedPl.playlistId);
      expect(db.listDeletedTracks().length).toBe(0);
      expect(db.listDeletedPlaylists().length).toBe(0);

      const resyncedAfterPurgeTrack = db.upsertTrack(
        makeTrack({ trackId: 'netease:1001', nativeId: '1001', title: '海港微风' })
      );
      const resyncedAfterPurgePl = db.createPlaylist({
        playlistId: 'pl_netease_888',
        name: '网易云红心歌单',
        kind: 'provider_synced',
        provider: 'netease',
        providerPlaylistId: '888',
      });
      expect(resyncedAfterPurgeTrack.deletedAt).toBeTruthy();
      expect(resyncedAfterPurgePl.deletedAt).toBeTruthy();
      expect(db.listTracks().tracks.map((t) => t.trackId)).toEqual([t2.trackId]);
      expect(db.listPlaylists().map((p) => p.playlistId)).toEqual([customPl.playlistId]);
      expect(db.listDeletedTracks().map((t) => t.trackId)).toEqual([t1.trackId]);
      expect(db.listDeletedPlaylists().map((p) => p.playlistId)).toEqual([syncedPl.playlistId]);

      // 5. Restore track & playlist -> returns to normal, clears tombstones, future re-sync keeps them normal!
      const restoredT = db.restoreTrack(t1.trackId);
      const restoredP = db.restorePlaylist(syncedPl.playlistId);
      expect(restoredT?.deletedAt).toBeNull();
      expect(restoredP?.deletedAt).toBeNull();
      expect(db.listTracks().total).toBe(2);
      expect(db.listPlaylists().length).toBe(2);
      expect(db.listDeletedTracks().length).toBe(0);
      expect(db.listDeletedPlaylists().length).toBe(0);

      const postRestoreSyncT = db.upsertTrack(
        makeTrack({ trackId: 'netease:1001', nativeId: '1001', title: '海港微风' })
      );
      const postRestoreSyncP = db.createPlaylist({
        playlistId: 'pl_netease_888',
        name: '网易云红心歌单',
        kind: 'provider_synced',
        provider: 'netease',
        providerPlaylistId: '888',
      });
      expect(postRestoreSyncT.deletedAt).toBeNull();
      expect(postRestoreSyncP.deletedAt).toBeNull();
      expect(db.listTracks().total).toBe(2);
      expect(db.listPlaylists().length).toBe(2);

      // 6. Local fingerprint tombstone also prevents deleted local file from reappearing on folder re-scan
      db.softDeleteTrack(t2.trackId);
      db.permanentlyDeleteTrack(t2.trackId);
      const rescannedLocal = db.upsertTrack(
        makeTrack({
          trackId: 'local:fp_abc_moved',
          source: 'local',
          nativeId: 'D:\\Music\\Archive\\night.flac',
          filePath: 'D:\\Music\\Archive\\night.flac',
          contentFingerprint: 'fp_abc_123',
          title: '夜航船',
        })
      );
      expect(rescannedLocal.deletedAt).toBeTruthy();
      expect(db.listTracks().tracks.map((t) => t.trackId)).toEqual([t1.trackId]);
      expect(db.listDeletedTracks().map((t) => t.trackId)).toEqual(['local:fp_abc_moved']);

      // 7. restoreAllDeleted & emptyDeletedTrash work cleanly
      const allRestored = db.restoreAllDeleted();
      expect(allRestored.restoredTracks).toBe(1);
      expect(db.listTracks().total).toBe(2);

      // 8. Deleting a playlist cascades soft-delete to exclusive tracks (drops All Songs count!) while keeping shared tracks active
      const tExclusive = db.upsertTrack(
        makeTrack({ trackId: 'netease:2002', nativeId: '2002', title: '仅属此歌单之歌' })
      );
      const tShared = db.upsertTrack(
        makeTrack({ trackId: 'netease:2003', nativeId: '2003', title: '跨歌单共享之歌' })
      );
      const plDrop = db.createPlaylist({
        playlistId: 'pl_netease_drop',
        name: '将被删除的同步歌单',
        kind: 'provider_synced',
        provider: 'netease',
        providerPlaylistId: 'drop_1',
      });
      const plKeep = db.createPlaylist({
        playlistId: 'pl_netease_keep',
        name: '保留的同步歌单',
        kind: 'provider_synced',
        provider: 'netease',
        providerPlaylistId: 'keep_1',
      });
      db.addTracksToPlaylist(plDrop.playlistId, [tExclusive.trackId, tShared.trackId]);
      db.addTracksToPlaylist(plKeep.playlistId, [tShared.trackId]);
      const countBeforePlDel = db.listTracks().total;

      db.softDeletePlaylist(plDrop.playlistId);
      // Exclusive track immediately disappears from All Songs; shared track stays active!
      expect(db.listTracks().total).toBe(countBeforePlDel - 1);
      expect(db.listTracks().tracks.map((t) => t.trackId)).not.toContain(tExclusive.trackId);
      expect(db.listTracks().tracks.map((t) => t.trackId)).toContain(tShared.trackId);
      expect(db.listDeletedTracks().map((t) => t.trackId)).toContain(tExclusive.trackId);

      // Restoring the deleted playlist brings its exclusive track right back into All Songs!
      db.restorePlaylist(plDrop.playlistId);
      expect(db.listTracks().total).toBe(countBeforePlDel);
      expect(db.listTracks().tracks.map((t) => t.trackId)).toContain(tExclusive.trackId);

      db.softDeleteTrack(t1.trackId);
      db.softDeletePlaylist(customPl.playlistId);
      const emptied = db.emptyDeletedTrash();
      expect(emptied.deletedPlaylists).toBe(1);
      expect(emptied.deletedTracks).toBeGreaterThanOrEqual(1);
      expect(db.listDeletedTracks().length).toBe(0);
      expect(db.listDeletedPlaylists().length).toBe(0);
    } finally {
      db.close();
    }
  });

  it('SQLite LibraryDatabase migrates legacy DB missing deleted_at columns cleanly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m18-mig-'));
    const dbPath = path.join(tmpDir, 'legacy.db');
    try {
      const legacy = new DatabaseSync(dbPath);
      legacy.exec(`
        CREATE TABLE tracks (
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
          folder_path TEXT,
          provider_meta TEXT
        );
        CREATE TABLE playlists (
          playlist_id TEXT PRIMARY KEY,
          kind TEXT NOT NULL DEFAULT 'custom',
          provider TEXT NOT NULL DEFAULT 'local',
          provider_playlist_id TEXT,
          name TEXT NOT NULL,
          description TEXT,
          cover_override TEXT,
          is_private INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );
        INSERT INTO tracks (track_id, source, native_id, title, added_at)
        VALUES ('legacy_1', 'local', 'a.flac', '旧库歌曲', '2026-01-01T00:00:00.000Z');
      `);
      legacy.close();

      const upgraded = new LibraryDatabase(dbPath);
      try {
        expect(upgraded.listTracks().total).toBe(1);
        upgraded.softDeleteTrack('legacy_1');
        expect(upgraded.listTracks().total).toBe(0);
        expect(upgraded.listDeletedTracks().map((t) => t.trackId)).toEqual(['legacy_1']);
        upgraded.restoreTrack('legacy_1');
        expect(upgraded.listTracks().total).toBe(1);
      } finally {
        upgraded.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('SQLite LibraryDatabase one-time migration reconciles tracks exclusive to already-deleted v2.5.2 playlists', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m18-reconcile-'));
    const dbPath = path.join(tmpDir, 'v252.db');
    try {
      const db1 = new LibraryDatabase(dbPath);
      const tExcl = db1.upsertTrack(makeTrack({ trackId: 'qq:excl_1', source: 'qq', nativeId: 'excl_1', title: '旧版孤儿曲' }));
      const tShare = db1.upsertTrack(makeTrack({ trackId: 'qq:share_1', source: 'qq', nativeId: 'share_1', title: '共享曲' }));
      const plDel = db1.createPlaylist({ playlistId: 'pl_old_del', name: '旧版已删歌单', kind: 'provider_synced', provider: 'qq', providerPlaylistId: 'old_del' });
      const plAct = db1.createPlaylist({ playlistId: 'pl_old_act', name: '保留歌单', kind: 'provider_synced', provider: 'qq', providerPlaylistId: 'old_act' });
      db1.addTracksToPlaylist(plDel.playlistId, [tExcl.trackId, tShare.trackId]);
      db1.addTracksToPlaylist(plAct.playlistId, [tShare.trackId]);
      // Simulate v2.5.2 state: playlist marked deleted_at, tracks still active, migration KV not yet set
      db1.db.prepare('UPDATE playlists SET deleted_at = ? WHERE playlist_id = ?').run('2026-12-06T16:00:00.000Z', plDel.playlistId);
      db1.db.prepare('DELETE FROM app_kv WHERE key = ?').run('migrated_deleted_playlist_cascade_v1');
      db1.close();

      // Re-open -> one-time migration immediately moves tExcl into Deleted while keeping tShare active!
      const db2 = new LibraryDatabase(dbPath);
      try {
        expect(db2.listTracks().tracks.map((t) => t.trackId)).toEqual([tShare.trackId]);
        expect(db2.listDeletedTracks().map((t) => t.trackId)).toEqual([tExcl.trackId]);
      } finally {
        db2.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('WebDatabase (Web & Android): mirrors soft-delete, playlist cascade, Deleted module, sync tombstones, and restore identically', async () => {
    const db = new WebDatabase('aurune-test-m18');
    await db.init();

    const t1 = await db.upsertTrack(makeTrack({ trackId: 'qq:song_1', source: 'qq', nativeId: 'song_1', title: '星辰大海' }));
    const t2 = await db.upsertTrack(makeTrack({ trackId: 'qq:song_2', source: 'qq', nativeId: 'song_2', title: '晴天' }));
    const t3 = await db.upsertTrack(makeTrack({ trackId: 'qq:song_3', source: 'qq', nativeId: 'song_3', title: '仅属歌单曲' }));
    const pl = await db.createPlaylist('QQ 同步歌单', null, {
      playlistId: 'pl_qq_555',
      kind: 'provider_synced',
      provider: 'qq',
      providerPlaylistId: '555',
    });
    const plKeep = await db.createPlaylist('QQ 保留歌单', null, {
      playlistId: 'pl_qq_keep',
      kind: 'provider_synced',
      provider: 'qq',
      providerPlaylistId: 'keep',
    });
    await db.addTracksToPlaylist(pl.playlistId, [t1.trackId, t2.trackId, t3.trackId]);
    await db.addTracksToPlaylist(plKeep.playlistId, [t2.trackId]);
    await db.setQueueTracks([t1.trackId, t2.trackId, t3.trackId], t1.trackId, 'manual');

    // Soft-delete song t1 & playlist pl -> t1 & exclusive t3 disappear from All Songs, shared t2 stays!
    await db.softDeleteTrack(t1.trackId);
    await db.softDeletePlaylist(pl.playlistId);

    expect((await db.listTracks()).tracks.map((t) => t.trackId)).toEqual([t2.trackId]);
    expect(db.getAllTracksSync().map((t) => t.trackId)).toEqual([t2.trackId]);
    expect(db.getQueueSnapshotSync().items.map((q) => q.trackId)).toEqual([t2.trackId]);
    expect((await db.listPlaylists()).map((p) => p.playlistId)).toEqual([plKeep.playlistId]);
    expect(db.listDeletedTracks().map((t) => t.trackId).sort()).toEqual([t1.trackId, t3.trackId].sort());
    expect((await db.listDeletedPlaylists()).map((p) => p.playlistId)).toEqual([pl.playlistId]);

    // Permanently purge -> then re-sync -> tombstone routes BOTH directly back into Deleted!
    await db.permanentlyDeleteTrack(t1.trackId);
    await db.permanentlyDeletePlaylist(pl.playlistId);
    expect(db.listDeletedTracks().length).toBe(0);
    expect((await db.listDeletedPlaylists()).length).toBe(0);

    const resyncT = await db.upsertTrack(
      makeTrack({ trackId: 'qq:song_1', source: 'qq', nativeId: 'song_1', title: '星辰大海' })
    );
    const resyncP = await db.createPlaylist('QQ 同步歌单', null, {
      playlistId: 'pl_qq_555',
      kind: 'provider_synced',
      provider: 'qq',
      providerPlaylistId: '555',
    });
    expect(resyncT.deletedAt).toBeTruthy();
    expect(resyncP.deletedAt).toBeTruthy();
    expect((await db.listTracks()).tracks.map((t) => t.trackId)).toEqual([t2.trackId]);
    expect((await db.listPlaylists()).map((p) => p.playlistId)).toEqual([plKeep.playlistId]);
    expect(db.listDeletedTracks().map((t) => t.trackId)).toEqual([t1.trackId]);
    expect((await db.listDeletedPlaylists()).map((p) => p.playlistId)).toEqual([pl.playlistId]);

    // Restore all -> back to normal + tombstones cleared
    const restored = await db.restoreAllDeleted();
    expect(restored).toEqual({ restoredTracks: 1, restoredPlaylists: 1 });
    expect((await db.listTracks()).total).toBe(2);
    expect((await db.listPlaylists()).length).toBe(2);

    const postSyncT = await db.upsertTrack(
      makeTrack({ trackId: 'qq:song_1', source: 'qq', nativeId: 'song_1', title: '星辰大海' })
    );
    const postSyncP = await db.createPlaylist('QQ 同步歌单', null, {
      playlistId: 'pl_qq_555',
      kind: 'provider_synced',
      provider: 'qq',
      providerPlaylistId: '555',
    });
    expect(postSyncT.deletedAt).toBeNull();
    expect(postSyncP.deletedAt).toBeNull();
  });
});
