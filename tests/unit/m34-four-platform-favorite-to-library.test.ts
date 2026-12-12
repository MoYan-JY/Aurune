// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { LibraryDatabase } from '../../packages/library/src/database.js';
import { ProviderGateway } from '../../packages/providers/src/gateway.js';
import type { CredentialVaultPort, MusicProvider, ProviderCredential } from '../../packages/providers/src/types.js';
import { WebDatabase } from '../../packages/web-bridge/src/db.js';
import { WebBridge } from '../../packages/web-bridge/src/web-bridge.js';
import type { ProviderId, Track } from '../../packages/shared/src/types.js';

function makeOnlineTrack(
  source: Exclude<ProviderId, 'navidrome'>,
  nativeId: string,
  title: string,
  overrides?: Partial<Track>
): Track {
  return {
    trackId: `${source}:${nativeId}`,
    source,
    nativeId,
    filePath: null,
    contentFingerprint: null,
    dedupeKey: `${title.toLowerCase()}::歌手::210`,
    title,
    artist: '测试歌手',
    album: `${source}-专辑`,
    discNumber: 1,
    trackNumber: 1,
    durationMs: 210_000,
    audioSpec: { codec: 'FLAC', lossless: true },
    coverCacheKey: `https://cdn.example.com/${source}/${nativeId}.jpg`,
    lyricRef: `provider:${source}:${nativeId}`,
    playability: 'playable',
    playabilityReason: null,
    externalUrl: `https://music.example.com/${source}/${nativeId}`,
    isFavorite: false,
    addedAt: '2026-12-01T00:00:00.000Z',
    folderPath: null,
    providerMeta: {},
    ...overrides,
  };
}

function makeFakeProvider(
  id: Exclude<ProviderId, 'navidrome'>,
  results: Track[],
  streamPlayability: Track['playability'] = 'playable'
): MusicProvider {
  return {
    id,
    displayName: id,
    desktopCapabilityNote: 'mock',
    async checkAccount(_cred, epoch) {
      return {
        provider: id,
        loggedIn: true,
        accountEpoch: epoch,
        userId: `u_${id}`,
        nickname: `nick_${id}`,
        avatarUrl: null,
        isVip: true,
        vipLevel: 1,
        vipLabel: 'VIP',
        expiresAt: null,
        lastCheckedAt: new Date().toISOString(),
        lastError: null,
        desktopCapabilityNote: 'mock',
      };
    },
    async fetchUserPlaylists() {
      return [];
    },
    async searchTracks() {
      return results;
    },
    async resolveStream(nativeId) {
      return {
        trackId: `${id}:${nativeId}`,
        provider: id,
        url: streamPlayability === 'playable' ? `https://stream.example.com/${id}/${nativeId}.flac` : null,
        playability: streamPlayability,
        reason: streamPlayability === 'vip_required' ? '需会员播放' : undefined,
        isTrial: false,
      };
    },
    async fetchLyrics() {
      return null;
    },
    getExternalTrackUrl(nativeId) {
      return `https://music.example.com/${id}/${nativeId}`;
    },
  };
}

const dummyVault: CredentialVaultPort = {
  async getCredential(provider: ProviderId): Promise<ProviderCredential | null> {
    return { provider, cookieHeader: `sid=${provider}`, updatedAt: new Date().toISOString() };
  },
  async saveCredential() {},
  async deleteCredential() {},
};

describe('M34 Four-Platform Favorite -> 全部歌曲 Guarantee (SQLite, IndexedDB & Renderer Wiring)', () => {
  it('SQLite: favoriting searched tracks from all 4 platforms promotes them to the top of 全部歌曲 and survives re-search & DB reopen', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m34-sql-'));
    const dbPath = path.join(tmpDir, 'lib.db');
    try {
      const db = new LibraryDatabase(dbPath);
      // Pre-existing older track with album starting with '000' (would sort ahead of everything under old album ASC!)
      const existing = db.upsertTrack(
        makeOnlineTrack('netease', 'old_lib', '老曲目', {
          album: '000_AAA_OlderAlbum',
          addedAt: '2026-01-01T00:00:00.000Z',
        })
      );
      expect(db.listTracks().tracks.map((t) => t.trackId)).toEqual([existing.trackId]);

      const fourTracks = [
        makeOnlineTrack('netease', 'n100', '网易云搜歌', { album: 'ZZZ_网易专辑' }),
        makeOnlineTrack('kugou', 'k100', '酷狗搜歌', { album: 'ZZZ_酷狗专辑' }),
        makeOnlineTrack('qq', 'q100', 'QQ音乐搜歌', { album: 'ZZZ_QQ专辑' }),
        makeOnlineTrack('qishui', 'qs100', '汽水音乐搜歌', { album: 'ZZZ_汽水专辑' }),
      ];
      const gateway = new ProviderGateway(dummyVault, db, {
        netease: makeFakeProvider('netease', [fourTracks[0]]),
        kugou: makeFakeProvider('kugou', [fourTracks[1]]),
        qq: makeFakeProvider('qq', [fourTracks[2]]),
        qishui: makeFakeProvider('qishui', [fourTracks[3]]),
      });

      const found = await gateway.search('测试', ['netease', 'kugou', 'qq', 'qishui']);
      expect(found).toHaveLength(4);
      // Search hits remain isolated from 全部歌曲 before favoriting
      expect(db.listTracks().tracks.map((t) => t.trackId)).toEqual([existing.trackId]);

      // Favorite every one of the 4 platforms -> each enters 全部歌曲 + 我喜欢的 cleanly!
      for (const tr of found) {
        const fav = db.toggleFavorite(tr.trackId, tr);
        expect(fav?.isFavorite).toBe(true);
        expect(fav?.deletedAt).toBeNull();
      }

      const listed = db.listTracks();
      expect(listed.total).toBe(5);
      // Newly favorited tracks must appear ABOVE the older '000_AAA_OlderAlbum' track!
      expect(listed.tracks[listed.tracks.length - 1].trackId).toBe(existing.trackId);
      for (const tr of found) {
        expect(listed.tracks.some((x) => x.trackId === tr.trackId && x.isFavorite)).toBe(true);
      }

      // Re-searching with inLibrary: false NEVER downgrades favorited tracks out of 全部歌曲 or wipes isFavorite
      await gateway.search('测试', ['netease', 'kugou', 'qq', 'qishui']);
      expect(db.listTracks().total).toBe(5);
      expect(db.listTracks({ favoriteOnly: true }).total).toBe(4);

      // Unfavoriting an active library track turns off isFavorite while keeping it in 全部歌曲
      const unfav = db.toggleFavorite('qq:q100');
      expect(unfav?.isFavorite).toBe(false);
      expect(db.listTracks().tracks.some((x) => x.trackId === 'qq:q100')).toBe(true);
      expect(db.listTracks({ favoriteOnly: true }).total).toBe(3);

      db.close();

      // Re-open DB from disk: all promoted tracks persist
      const reopened = new LibraryDatabase(dbPath);
      try {
        expect(reopened.listTracks().total).toBe(5);
        expect(reopened.listTracks({ favoriteOnly: true }).total).toBe(3);
      } finally {
        reopened.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('SQLite: favoriting a previously soft-deleted (including previously-favorited!) or permanently tombstoned 4-platform track restores it into 全部歌曲 and clears tombstones', () => {
    const db = new LibraryDatabase(':memory:');
    try {
      // Case 1: Soft-deleted non-favorite track -> re-searched -> favorited -> restored into 全部歌曲
      const t1 = db.upsertTrack(makeOnlineTrack('netease', 'del_1', '曾删曲目'));
      db.softDeleteTrack(t1.trackId);
      expect(db.listTracks().tracks).toHaveLength(0);
      expect(db.listDeletedTracks().map((t) => t.trackId)).toEqual([t1.trackId]);

      // Search re-encounters it with inLibrary: false
      db.upsertTrack(makeOnlineTrack('netease', 'del_1', '曾删曲目'), { inLibrary: false });
      const restored1 = db.toggleFavorite(t1.trackId);
      expect(restored1?.isFavorite).toBe(true);
      expect(restored1?.deletedAt).toBeNull();
      expect(db.listTracks().tracks.map((t) => t.trackId)).toEqual([t1.trackId]);
      expect(db.listDeletedTracks()).toHaveLength(0);
      // Subsequent playlist sync does NOT re-delete it via stale tombstone!
      const synced1 = db.upsertTrack(makeOnlineTrack('netease', 'del_1', '曾删曲目'));
      expect(synced1.deletedAt).toBeNull();
      expect(db.listTracks().tracks.map((t) => t.trackId)).toEqual([t1.trackId]);

      // Case 2: Soft-deleted ALREADY-FAVORITED track -> clicking favorite restores it as favorite instead of toggling to 0!
      const t2 = db.upsertTrack(makeOnlineTrack('qq', 'del_fav_2', '曾收藏后删除'));
      db.toggleFavorite(t2.trackId);
      db.softDeleteTrack(t2.trackId);
      expect(db.listTracks().tracks.some((t) => t.trackId === t2.trackId)).toBe(false);
      const restored2 = db.toggleFavorite(t2.trackId);
      expect(restored2?.isFavorite).toBe(true);
      expect(restored2?.deletedAt).toBeNull();
      expect(db.listTracks().tracks.some((t) => t.trackId === t2.trackId)).toBe(true);

      // Case 3: Permanently deleted (tombstoned) track -> re-searched -> favorited -> tombstone cleared & visible
      const t3 = db.upsertTrack(makeOnlineTrack('kugou', 'purged_3', '曾彻底清除'));
      db.permanentlyDeleteTrack(t3.trackId);
      db.upsertTrack(makeOnlineTrack('kugou', 'purged_3', '曾彻底清除'), { inLibrary: false });
      const restored3 = db.toggleFavorite(t3.trackId);
      expect(restored3?.isFavorite).toBe(true);
      expect(restored3?.deletedAt).toBeNull();
      expect(db.listTracks().tracks.some((t) => t.trackId === t3.trackId)).toBe(true);
      const synced3 = db.upsertTrack(makeOnlineTrack('kugou', 'purged_3', '曾彻底清除'));
      expect(synced3.deletedAt).toBeNull();

      // Case 4: Adding a previously soft-deleted track to a custom playlist also restores & promotes it
      const t4 = db.upsertTrack(makeOnlineTrack('qishui', 'del_pl_4', '删后加歌单'));
      db.softDeleteTrack(t4.trackId);
      const pl = db.createPlaylist({ name: '自建精选' });
      db.addTracksToPlaylist(pl.playlistId, [t4.trackId]);
      expect(db.listTracks().tracks.some((t) => t.trackId === t4.trackId)).toBe(true);
      expect(db.getPlaylistTracks(pl.playlistId).map((t) => t.trackId)).toEqual([t4.trackId]);
    } finally {
      db.close();
    }
  });

  it('SQLite: supports evicted/stateless online trackHint fallback while rejecting local/mod injection and self-healing stuck rows', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m34-heal-'));
    const dbPath = path.join(tmpDir, 'heal.db');
    try {
      const db = new LibraryDatabase(dbPath);
      // Evicted/missing online track recovers via sanitized online trackHint
      const evictedHint = makeOnlineTrack('qishui', 'evicted_1', '被清理的汽水热歌', {
        coverCacheKey: 'C:\\Users\\secret\\private.jpg', // MUST be stripped
        lyricRef: 'C:\\Users\\secret\\private.lrc', // MUST be stripped
      });
      const recovered = db.toggleFavorite(evictedHint.trackId, evictedHint);
      expect(recovered?.isFavorite).toBe(true);
      expect(recovered?.filePath).toBeNull();
      expect(recovered?.coverCacheKey).toBeNull();
      expect(recovered?.lyricRef).toBeNull();
      expect(db.listTracks().tracks.map((t) => t.trackId)).toEqual([evictedHint.trackId]);

      // Security reverse tests: NEVER allow renderer trackHint to inject local filePath or mod track or mismatched ID!
      const evilLocalHint: Track = {
        ...makeOnlineTrack('netease', 'evil', 'Evil Local'),
        trackId: 'local:evil_1',
        source: 'local',
        filePath: 'C:\\Windows\\System32\\cmd.exe',
      };
      expect(db.toggleFavorite('local:evil_1', evilLocalHint)).toBeNull();
      expect(db.getTrackById('local:evil_1')).toBeNull();

      const evilModHint: Track = {
        ...makeOnlineTrack('netease', 'evil_mod', 'Evil Mod'),
        trackId: 'mod:demo:1',
        source: 'mod',
      };
      expect(db.toggleFavorite('mod:demo:1', evilModHint)).toBeNull();
      const evilUnknownSourceHint = {
        ...makeOnlineTrack('netease', 'evil_src', 'Evil Source'),
        trackId: 'evil:1',
        source: 'arbitrary_evil_source' as Track['source'],
      };
      expect(db.toggleFavorite('evil:1', evilUnknownSourceHint)).toBeNull();
      expect(db.getTrackById('evil:1')).toBeNull();
      expect(
        db.toggleFavorite('qq:other_id', makeOnlineTrack('qq', 'mismatch', 'Mismatch'))
      ).toBeNull();

      // ProviderGateway.resolveStream playability update on an un-favorited search track NEVER leaks it into 全部歌曲
      const gw = new ProviderGateway(dummyVault, db, {
        qq: makeFakeProvider('qq', [makeOnlineTrack('qq', 'vip_only', '会员试听曲')], 'vip_required'),
      });
      await gw.search('会员', ['qq']);
      expect(db.listTracks().tracks.some((t) => t.trackId === 'qq:vip_only')).toBe(false);
      await gw.resolveStream('qq:vip_only', { crossSourceFallback: false });
      expect(db.listTracks().tracks.some((t) => t.trackId === 'qq:vip_only')).toBe(false);

      // Simulate a broken legacy row stuck at is_favorite = 1, in_library = 0
      db.upsertTrack(makeOnlineTrack('netease', 'stuck_fav', '卡住的收藏'), { inLibrary: false });
      db.close();
      const rawSql = new DatabaseSync(dbPath);
      rawSql.prepare('UPDATE tracks SET is_favorite = 1, in_library = 0 WHERE track_id = ?').run('netease:stuck_fav');
      rawSql.close();

      // Re-opening LibraryDatabase automatically self-heals stuck_fav into 全部歌曲!
      const healedDb = new LibraryDatabase(dbPath);
      try {
        expect(healedDb.listTracks().tracks.some((t) => t.trackId === 'netease:stuck_fav' && t.isFavorite)).toBe(true);
      } finally {
        healedDb.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('WebDatabase & WebBridge (Web/Android): promotes tombstoned/searched 4-platform tracks into 全部歌曲, preserves isFavorite on re-sync, caches gateway searches, and rejects local hints', async () => {
    const db = new WebDatabase('aurune-m34-web');
    await db.init();

    // 1. Permanently delete + tombstone a 4-platform track, then re-search (inLibrary: false) and favorite it!
    const tDel = await db.upsertTrack(makeOnlineTrack('qq', 'tomb_1', '安卓曾删曲'));
    await db.permanentlyDeleteTrack(tDel.trackId);
    expect((await db.listTracks()).tracks).toHaveLength(0);

    await db.upsertTrack(makeOnlineTrack('qq', 'tomb_1', '安卓曾删曲'), { inLibrary: false });
    const favTomb = await db.toggleFavorite('qq:tomb_1');
    expect(favTomb?.isFavorite).toBe(true);
    expect(favTomb?.deletedAt).toBeNull();
    expect((await db.listTracks()).tracks.map((t) => t.trackId)).toEqual(['qq:tomb_1']);

    // Re-syncing from provider with isFavorite: false MUST preserve isFavorite: true and NOT re-delete via tombstone!
    const resynced = await db.upsertTrack(
      makeOnlineTrack('qq', 'tomb_1', '安卓曾删曲', { isFavorite: false })
    );
    expect(resynced.isFavorite).toBe(true);
    expect(resynced.deletedAt).toBeNull();
    expect((await db.listTracks()).tracks.map((t) => t.trackId)).toEqual(['qq:tomb_1']);

    // 2. Evicted online trackHint recovers while local/mod hints are strictly rejected
    const hint = makeOnlineTrack('qishui', 'web_hint_1', '汽水网页热歌');
    const favHint = await db.toggleFavorite(hint.trackId, hint);
    expect(favHint?.isFavorite).toBe(true);
    expect((await db.listTracks()).tracks.some((t) => t.trackId === hint.trackId)).toBe(true);

    expect(
      await db.toggleFavorite('local:evil_web', {
        ...hint,
        trackId: 'local:evil_web',
        source: 'local',
        filePath: '/etc/passwd',
      })
    ).toBeNull();
    expect(await db.toggleFavorite('mod:demo:1', { ...hint, trackId: 'mod:demo:1', source: 'mod' })).toBeNull();

    // 3. WebBridge.providerSearch (gateway mode) caches search results with inLibrary: false so libraryToggleFavorite promotes them into 全部歌曲
    const origFetch = globalThis.fetch;
    const gwTrack = makeOnlineTrack('kugou', 'gw_search_1', '网关酷狗搜歌');
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => [gwTrack],
    })) as unknown as typeof fetch;
    try {
      const bridge = new WebBridge({
        dbName: 'aurune-m34-bridge-gw',
        gatewayBaseUrl: 'https://gw.example.com',
      });
      const searched = await bridge.providerSearch('网关酷狗', ['kugou']);
      expect(searched.map((t) => t.trackId)).toEqual(['kugou:gw_search_1']);
      // Still isolated from 全部歌曲 before clicking favorite
      expect((await bridge.libraryListTracks()).tracks.some((t) => t.trackId === 'kugou:gw_search_1')).toBe(false);
      // Clicking favorite immediately adds it to 全部歌曲 & 我喜欢的!
      const liked = await bridge.libraryToggleFavorite('kugou:gw_search_1');
      expect(liked?.isFavorite).toBe(true);
      expect((await bridge.libraryListTracks()).tracks.some((t) => t.trackId === 'kugou:gw_search_1')).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('Renderer wiring audit: all 4-platform search surfaces, PlayerBar, StageControlDock & cover race protection are wired', () => {
    const quickSearch = fs.readFileSync(
      path.resolve('apps/renderer/src/components/HeaderQuickSearch.tsx'),
      'utf8'
    );
    const libPage = fs.readFileSync(path.resolve('apps/renderer/src/pages/LibraryPage.tsx'), 'utf8');
    const playerBar = fs.readFileSync(
      path.resolve('apps/renderer/src/components/PlayerBar.tsx'),
      'utf8'
    );
    const dock = fs.readFileSync(
      path.resolve('apps/renderer/src/components/StageControlDock.tsx'),
      'utf8'
    );
    const store = fs.readFileSync(
      path.resolve('apps/renderer/src/stores/usePlayerStore.ts'),
      'utf8'
    );

    // Every UI heart button passes the Track hint & uses library truth for search results
    expect(quickSearch).toContain('toggleFavorite(t.trackId, t)');
    expect(quickSearch).toContain('const isFav = Boolean(libHit?.isFavorite)');
    expect(libPage).toContain('toggleFavorite(t.trackId, t)');
    expect(libPage).toContain('data-testid={`provider-online-fav-${t.trackId}`}');
    expect(playerBar).toContain('toggleFavorite(currentTrack.trackId, currentTrack)');
    expect(dock).toContain('toggleFavorite(currentTrack.trackId, currentTrack)');
    // Cover hydration preserves latest isFavorite & store updates queueItems + deletedTracks
    expect(store).toContain('{ ...res.trackWithCover, isFavorite: cur.isFavorite }');
    expect(store).toContain('libraryToggleFavorite(trackId, resolvedHint ?? undefined)');
    expect(store).toContain("已加入「我喜欢的」与「全部歌曲」");
  });
});
