// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { LibraryDatabase } from '../../packages/library/src/database.js';
import { WebDatabase } from '../../packages/web-bridge/src/db.js';
import type { Track } from '../../packages/shared/src/types.js';

const REPO_ROOT = path.resolve(__dirname, '../..');

function makeTrack(
  trackId: string,
  source: Track['source'],
  title: string,
  overrides?: Partial<Track>
): Track {
  return {
    trackId,
    source,
    nativeId: trackId.includes(':') ? trackId.split(':')[1] : trackId,
    filePath: source === 'local' ? `D:/Music/${title}.flac` : null,
    contentFingerprint: null,
    dedupeKey: `${title.toLowerCase()}::artist::200`,
    title,
    artist: '测试歌手',
    album: '测试专辑',
    discNumber: 1,
    trackNumber: 1,
    durationMs: 200_000,
    audioSpec: { codec: source === 'local' ? 'FLAC' : 'MP3', lossless: source === 'local' },
    coverCacheKey: null,
    lyricRef: null,
    playability: 'playable',
    playabilityReason: null,
    externalUrl: null,
    isFavorite: false,
    addedAt: '2026-12-10T00:00:00.000Z',
    folderPath: source === 'local' ? 'D:/Music' : null,
    providerMeta: {},
    ...overrides,
  };
}

describe('M36 Orphan Online Track Cleanup & Deleted/Active Playlist Sync Isolation', () => {
  it('SQLite one-time migration demotes historical leaked online search orphans while preserving active playlists, shared tracks, favorites, local files & play history', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m36-sql-'));
    const dbPath = path.join(tmpDir, 'legacy.db');
    try {
      // Phase 1: Seed a DB simulating pre-fix state (where core-service leaked in_library = 1 search hits)
      const seedDb = new LibraryDatabase(dbPath);
      const activePl = seedDb.createPlaylist({
        playlistId: 'kugou_pl_fav',
        name: '我喜欢',
        kind: 'provider_synced',
        provider: 'kugou',
        providerPlaylistId: 'fav',
      });
      const deletedPl = seedDb.createPlaylist({
        playlistId: 'kugou_pl_del',
        name: '已删歌单',
        kind: 'provider_synced',
        provider: 'kugou',
        providerPlaylistId: 'del',
      });

      const tActiveOnly = seedDb.upsertTrack(makeTrack('kugou:1', 'kugou', '有效歌单歌'));
      const tShared = seedDb.upsertTrack(makeTrack('kugou:2', 'kugou', '共有曲目'));
      const tDeletedExclusive = seedDb.upsertTrack(makeTrack('kugou:3', 'kugou', '已删歌单专属歌'));
      const tFavStandalone = seedDb.upsertTrack(
        makeTrack('netease:4', 'netease', '单独红心收藏', { isFavorite: true })
      );
      const tLocal = seedDb.upsertTrack(makeTrack('loc_5', 'local', '本地无损歌'));
      const tLeakedSearch = seedDb.upsertTrack(makeTrack('qishui:6', 'qishui', 'LAN 泄漏搜索歌'));

      seedDb.replacePlaylistTracks(activePl.playlistId, [tActiveOnly.trackId, tShared.trackId]);
      seedDb.replacePlaylistTracks(deletedPl.playlistId, [tShared.trackId, tDeletedExclusive.trackId]);
      seedDb.softDeletePlaylist(deletedPl.playlistId);
      seedDb.recordPlayHistory(tLeakedSearch.trackId, 'startide', 12000);
      seedDb.close();

      // Remove migration flag to simulate upgrading an existing user database
      const raw = new DatabaseSync(dbPath);
      raw.prepare("DELETE FROM app_kv WHERE key = 'migrated_orphan_online_in_library_v1'").run();
      raw.close();

      // Phase 2: Reopen with upgraded LibraryDatabase -> one-time migration runs cleanly
      const upgraded = new LibraryDatabase(dbPath);
      try {
        const listedIds = new Set(upgraded.listTracks().tracks.map((t) => t.trackId));
        // Kept: active-only, shared (still in 我喜欢), standalone favorite, local file
        expect(listedIds.has(tActiveOnly.trackId)).toBe(true);
        expect(listedIds.has(tShared.trackId)).toBe(true);
        expect(listedIds.has(tFavStandalone.trackId)).toBe(true);
        expect(listedIds.has(tLocal.trackId)).toBe(true);
        // Excluded: deleted-playlist exclusive track AND leaked orphan search track
        expect(listedIds.has(tDeletedExclusive.trackId)).toBe(false);
        expect(listedIds.has(tLeakedSearch.trackId)).toBe(false);
        expect(listedIds.size).toBe(4);

        // Leaked search row & its play_history remain intact (only in_library was demoted to 0!)
        expect(upgraded.getTrackById(tLeakedSearch.trackId)?.title).toBe('LAN 泄漏搜索歌');
        expect(upgraded.getRecentTracks(10).some((t) => t.trackId === tLeakedSearch.trackId)).toBe(true);
        // Deleted playlist exclusive track stays cleanly in Deleted trash
        expect(upgraded.listDeletedTracks().map((t) => t.trackId)).toEqual([tDeletedExclusive.trackId]);
      } finally {
        upgraded.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('SQLite replacePlaylistTracks / removeTrackFromPlaylist / restorePlaylist prevent deleted-playlist promotion and reclaim removed orphans', () => {
    const db = new LibraryDatabase(':memory:');
    try {
      const plActive = db.createPlaylist({
        playlistId: 'pl_active',
        name: '活跃歌单',
        kind: 'provider_synced',
        provider: 'netease',
        providerPlaylistId: 'a1',
      });
      const plOther = db.createPlaylist({
        playlistId: 'pl_other',
        name: '另一个歌单',
        kind: 'provider_synced',
        provider: 'netease',
        providerPlaylistId: 'a2',
      });
      const plDeleted = db.createPlaylist({
        playlistId: 'pl_deleted',
        name: '已删除歌单',
        kind: 'provider_synced',
        provider: 'netease',
        providerPlaylistId: 'd1',
      });
      db.softDeletePlaylist(plDeleted.playlistId);

      // 1. replacePlaylistTracks on a soft-deleted playlist MUST NOT promote in_library=0 tracks into 全部歌曲
      const tInDeletedOnly = db.upsertTrack(
        makeTrack('netease:del_sync', 'netease', '已删歌单同步曲'),
        { inLibrary: false }
      );
      db.replacePlaylistTracks(plDeleted.playlistId, [tInDeletedOnly.trackId]);
      expect(db.listTracks().tracks.some((t) => t.trackId === tInDeletedOnly.trackId)).toBe(false);

      // Restoring that deleted playlist re-promotes its track cleanly into 全部歌曲!
      db.restorePlaylist(plDeleted.playlistId);
      expect(db.listTracks().tracks.some((t) => t.trackId === tInDeletedOnly.trackId)).toBe(true);

      // 2. replacePlaylistTracks removing tracks from an active playlist reclaims ONLY non-favorite, non-local, non-shared orphans
      const tOrphan = db.upsertTrack(makeTrack('netease:o1', 'netease', '将移除的在线歌'));
      const tShared = db.upsertTrack(makeTrack('netease:s1', 'netease', '另一歌单共有歌'));
      const tFav = db.upsertTrack(makeTrack('netease:f1', 'netease', '红心收藏歌', { isFavorite: true }));
      const tLocal = db.upsertTrack(makeTrack('loc_keep', 'local', '本地歌曲'));
      db.replacePlaylistTracks(plActive.playlistId, [
        tOrphan.trackId,
        tShared.trackId,
        tFav.trackId,
        tLocal.trackId,
      ]);
      db.replacePlaylistTracks(plOther.playlistId, [tShared.trackId]);

      // Remove all 4 from plActive -> only tOrphan should be demoted out of 全部歌曲!
      db.replacePlaylistTracks(plActive.playlistId, []);
      const afterReplace = new Set(db.listTracks().tracks.map((t) => t.trackId));
      expect(afterReplace.has(tOrphan.trackId)).toBe(false);
      expect(afterReplace.has(tShared.trackId)).toBe(true);
      expect(afterReplace.has(tFav.trackId)).toBe(true);
      expect(afterReplace.has(tLocal.trackId)).toBe(true);

      // 3. removeTrackFromPlaylist also reclaims an online track once removed from its last active playlist
      db.removeTrackFromPlaylist(plOther.playlistId, tShared.trackId);
      expect(db.listTracks().tracks.some((t) => t.trackId === tShared.trackId)).toBe(false);

      // 4. Re-syncing a soft-deleted provider playlist MUST NEVER silently delete a track the user
      // explicitly favorited OR added to a local custom active playlist!
      const customPl = db.createPlaylist({
        playlistId: 'custom_local_pl',
        name: '我的自建歌单',
        kind: 'custom',
        provider: 'local',
      });
      const tFavProtected = db.upsertTrack(
        makeTrack('netease:prot_fav', 'netease', '红心防误删曲', { isFavorite: true })
      );
      const tCustomProtected = db.upsertTrack(makeTrack('netease:prot_custom', 'netease', '自建歌单防误删曲'));
      db.addTracksToPlaylist(customPl.playlistId, [tCustomProtected.trackId]);

      // Simulate provider sync passing deletedAt from a soft-deleted remote playlist
      const afterSyncFav = db.upsertTrack({ ...tFavProtected, deletedAt: '2026-12-11T00:00:00.000Z' });
      const afterSyncCustom = db.upsertTrack({ ...tCustomProtected, deletedAt: '2026-12-11T00:00:00.000Z' });
      expect(afterSyncFav.deletedAt).toBeNull();
      expect(afterSyncCustom.deletedAt).toBeNull();
      expect(db.listTracks().tracks.some((t) => t.trackId === tFavProtected.trackId)).toBe(true);
      expect(db.listTracks().tracks.some((t) => t.trackId === tCustomProtected.trackId)).toBe(true);
    } finally {
      db.close();
    }
  });

  it('WebDatabase (Web/Android IndexedDB) mirrors deleted-playlist non-promotion, orphan reclamation, and Android cover-rescan isolation', async () => {
    const webDb = new WebDatabase();
    await webDb.init();

    const plActive = await webDb.createPlaylist('活跃歌单', null, {
      playlistId: 'w_active',
      kind: 'provider_synced',
      provider: 'qq',
      providerPlaylistId: 'qa',
    });
    const plRemoved = await webDb.createPlaylist('远端已删歌单', null, {
      playlistId: 'w_removed',
      kind: 'provider_synced',
      provider: 'qq',
      providerPlaylistId: 'qr',
    });
    const plDeleted = await webDb.createPlaylist('回收站歌单', null, {
      playlistId: 'w_deleted',
      kind: 'provider_synced',
      provider: 'qq',
      providerPlaylistId: 'qd',
    });
    await webDb.softDeletePlaylist(plDeleted.playlistId);

    const tDelOnly = await webDb.upsertTrack(makeTrack('qq:wd1', 'qq', '回收站同步曲'), {
      inLibrary: false,
    });
    await webDb.replacePlaylistTracks(plDeleted.playlistId, [tDelOnly.trackId]);
    expect((await webDb.listTracks()).tracks.some((t) => t.trackId === tDelOnly.trackId)).toBe(false);

    const tKeep = await webDb.upsertTrack(makeTrack('qq:wk1', 'qq', '保留曲'));
    const tPrune = await webDb.upsertTrack(makeTrack('qq:wp1', 'qq', '远端删单孤儿曲'));
    await webDb.replacePlaylistTracks(plActive.playlistId, [tKeep.trackId]);
    await webDb.replacePlaylistTracks(plRemoved.playlistId, [tPrune.trackId]);

    const pruned = await webDb.pruneRemovedProviderPlaylists('qq', [plActive.playlistId]);
    expect(pruned.removedPlaylists).toBe(1);
    expect(pruned.removedOrphanTracks).toBe(1);
    expect((await webDb.listTracks()).tracks.some((t) => t.trackId === tPrune.trackId)).toBe(false);
    expect((await webDb.listTracks()).tracks.some((t) => t.trackId === tKeep.trackId)).toBe(true);

    // removeTrackFromPlaylist on WebDatabase also reclaims last-playlist online orphan
    await webDb.removeTrackFromPlaylist(plActive.playlistId, tKeep.trackId);
    expect((await webDb.listTracks()).tracks.some((t) => t.trackId === tKeep.trackId)).toBe(false);

    // WebDatabase.upsertTrackSync (used by AndroidProviderLibraryStore) MUST protect tracks in active custom playlists
    // AND softDeletePlaylist MUST preserve explicitly favorited tracks!
    const plCustom = await webDb.createPlaylist('本地自建', null, {
      playlistId: 'w_custom',
      kind: 'custom',
      provider: 'local',
    });
    const tCustomActive = await webDb.upsertTrack(makeTrack('qq:wc1', 'qq', '自建保护歌'));
    const tFavInDelPl = await webDb.upsertTrack(
      makeTrack('qq:wfav', 'qq', '红心收藏防删歌', { isFavorite: true })
    );
    await webDb.addTracksToPlaylist(plCustom.playlistId, [tCustomActive.trackId]);
    const syncAfterDel = webDb.upsertTrackSync({ ...tCustomActive, deletedAt: '2026-12-12T00:00:00.000Z' });
    expect(syncAfterDel.deletedAt).toBeNull();

    const plDropFav = await webDb.createPlaylist('含红心待删歌单', null, {
      playlistId: 'w_drop_fav',
      kind: 'provider_synced',
      provider: 'qq',
      providerPlaylistId: 'qdf',
    });
    await webDb.addTracksToPlaylist(plDropFav.playlistId, [tFavInDelPl.trackId]);
    await webDb.softDeletePlaylist(plDropFav.playlistId);
    expect((await webDb.getTrackById(tFavInDelPl.trackId))?.deletedAt ?? null).toBeNull();
    expect((await webDb.listTracks()).tracks.some((t) => t.trackId === tFavInDelPl.trackId)).toBe(true);

    // Static guard: Android libraryRescanMissingCovers must ONLY scan active in-library tracks
    const androidSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'packages/android-bridge/src/android-bridge.ts'),
      'utf8'
    );
    const rescanBlock = androidSrc.slice(
      androidSrc.indexOf('libraryRescanMissingCovers'),
      androidSrc.indexOf('public override async toLocalMediaUrl')
    );
    expect(rescanBlock).toContain('await this.db.listTracks()');
    expect(rescanBlock).not.toContain('getAllTracksSync');
    expect(rescanBlock).toContain('{ inLibrary: true }');
  });
});
