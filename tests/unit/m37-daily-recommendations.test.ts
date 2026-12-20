// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildHybridDailyRecommendations,
  extractDailySeedArtists,
  getLocalDateKey,
  getTimeSlotMood,
  normalizeDailySeed,
  type ProviderId,
  type Track,
} from '../../packages/shared/src/index.js';
import { LibraryDatabase } from '../../packages/library/src/database.js';
import { WebDatabase } from '../../packages/web-bridge/src/db.js';
import {
  KugouMusicProvider,
  NeteaseMusicProvider,
  ProviderGateway,
  QQMusicProvider,
  setProviderHttpTransport,
  type CredentialVaultPort,
  type MusicProvider,
  type ProviderCredential,
} from '../../packages/providers/src/index.js';

const REPO_ROOT = path.resolve(__dirname, '../..');

function makeTrack(
  trackId: string,
  source: Track['source'],
  title: string,
  artist: string,
  overrides?: Partial<Track>
): Track {
  return {
    trackId,
    source,
    nativeId: trackId.includes(':') ? trackId.split(':')[1] : trackId,
    filePath: source === 'local' ? `D:/Music/${title}.flac` : null,
    contentFingerprint: null,
    dedupeKey: `${title.toLowerCase()}::${artist.toLowerCase()}::210`,
    title,
    artist,
    album: '测试专辑',
    discNumber: 1,
    trackNumber: 1,
    durationMs: 210_000,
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

describe('M37 Hybrid Daily Recommendations (Online Platforms + Library Curation)', () => {
  it('fuses online discoveries and library gems deterministically, deduplicates songs, enforces artist cap, and rotates on seed change', () => {
    const libraryTracks: Track[] = [
      makeTrack('loc:1', 'local', '悬溺', '葛东琪', { isFavorite: true }),
      makeTrack('loc:2', 'local', '晴天', '周杰伦', { isFavorite: true }),
      makeTrack('loc:3', 'local', '七里香', '周杰伦'),
      makeTrack('loc:4', 'local', '夜曲', '周杰伦'),
      makeTrack('loc:5', 'local', '泡沫', '邓紫棋', { isFavorite: true }),
      makeTrack('loc:6', 'local', '光年之外', '邓紫棋'),
      makeTrack('loc:7', 'local', '红豆', '王菲'),
      makeTrack('loc:8', 'local', '富士山下', '陈奕迅'),
      makeTrack('loc:9', 'local', '十年', '陈奕迅'),
      makeTrack('loc:10', 'local', '消愁', '毛不易'),
    ];

    const onlineCandidates = [
      // Duplicate of library track '晴天 / 周杰伦' -> must NOT appear twice!
      { track: makeTrack('netease:dup_qt', 'netease', '晴天', '周杰伦'), reasonText: '网易云每日推荐', reasonKind: 'provider_daily' as const, sourceTag: '网易云' },
      { track: makeTrack('netease:n1', 'netease', '反方向的钟', '周杰伦'), reasonText: '超 89% 人播放', reasonKind: 'provider_daily' as const, sourceTag: '网易云' },
      { track: makeTrack('netease:n2', 'netease', '海阔天空', 'Beyond'), reasonText: '网易云每日推荐', reasonKind: 'provider_daily' as const, sourceTag: '网易云' },
      { track: makeTrack('qq:q1', 'qq', '稻香', '周杰伦'), reasonText: 'QQ 音乐每日精选', reasonKind: 'provider_daily' as const, sourceTag: 'QQ 音乐' },
      { track: makeTrack('qq:q2', 'qq', '句号', '邓紫棋'), reasonText: 'QQ 音乐每日精选', reasonKind: 'provider_daily' as const, sourceTag: 'QQ 音乐' },
      { track: makeTrack('kugou:k1', 'kugou', '孤勇者', '陈奕迅'), reasonText: '酷狗每日猜你喜欢', reasonKind: 'provider_daily' as const, sourceTag: '酷狗' },
      { track: makeTrack('qishui:qs1', 'qishui', '起风了', '买辣椒也用券'), reasonText: '汽水音乐 · 偏爱歌手发现', reasonKind: 'artist_discovery' as const, sourceTag: '汽水音乐' },
      { track: makeTrack('netease:bad', 'netease', '下架曲', '未知', { playability: 'unavailable' }), reasonText: '无效', reasonKind: 'provider_daily' as const, sourceTag: '网易云' },
    ];

    const run1 = buildHybridDailyRecommendations({
      dateKey: '2026-12-12',
      seed: 0,
      hour: 23,
      onlineCandidates,
      libraryTracks,
      recentTrackIds: ['loc:1'],
      limit: 12,
    });
    const run1Again = buildHybridDailyRecommendations({
      dateKey: '2026-12-12',
      seed: 0,
      hour: 23,
      onlineCandidates,
      libraryTracks,
      recentTrackIds: ['loc:1'],
      limit: 12,
    });
    const runNextBatch = buildHybridDailyRecommendations({
      dateKey: '2026-12-12',
      seed: 1,
      hour: 23,
      onlineCandidates,
      libraryTracks,
      recentTrackIds: ['loc:1'],
      limit: 12,
    });

    // Deterministic for same (dateKey, seed)
    expect(run1.items.map((i) => i.track.trackId)).toEqual(run1Again.items.map((i) => i.track.trackId));
    expect(run1.greetingTitle).toContain('夜色');
    // Unplayable track filtered out
    expect(run1.items.some((i) => i.track.trackId === 'netease:bad')).toBe(false);
    // Contains both online discoveries & library tracks
    expect(run1.items.some((i) => i.isDiscovery)).toBe(true);
    expect(run1.items.some((i) => !i.isDiscovery)).toBe(true);
    // Zero duplicate '晴天' across online + local
    expect(run1.items.filter((i) => i.track.title === '晴天').length).toBeLessThanOrEqual(1);
    // Artist diversity cap: max 2 songs per artist
    const byArtist = new Map<string, number>();
    for (const it of run1.items) {
      byArtist.set(it.track.artist, (byArtist.get(it.track.artist) ?? 0) + 1);
    }
    for (const cnt of byArtist.values()) {
      expect(cnt).toBeLessThanOrEqual(2);
    }
    // Incrementing seed (换一批) changes ordering / mix
    expect(runNextBatch.items.map((i) => i.track.trackId)).not.toEqual(run1.items.map((i) => i.track.trackId));

    // Offline fallback: zero online candidates cleanly produces 100% library curation
    const offline = buildHybridDailyRecommendations({
      dateKey: '2026-12-12',
      seed: 0,
      hour: 8,
      onlineCandidates: [],
      libraryTracks,
      recentTrackIds: [],
      limit: 8,
    });
    expect(offline.items.length).toBe(8);
    expect(offline.items.every((i) => !i.isDiscovery)).toBe(true);
    expect(offline.subtitle).toContain('离线智能精选');
    expect(getTimeSlotMood(8).label).toBe('清晨唤醒');
    expect(getLocalDateKey(new Date(2026, 11, 12))).toBe('2026-12-12');
    expect(extractDailySeedArtists(libraryTracks, ['loc:1'], '2026-12-12', 0, 3).length).toBe(3);

    // Edge cases: fully-parenthesized titles by same artist must NOT collide, and HTML/long reasonText must be sanitized
    const edgeRes = buildHybridDailyRecommendations({
      dateKey: '2026-12-12',
      seed: 0,
      onlineCandidates: [
        {
          track: makeTrack('netease:p1', 'netease', '(Everything I Do)', 'Bryan Adams'),
          reasonText: '<b>超长推荐语</b>\n这是一段非常非常非常非常非常非常非常长的平台推荐理由文本用来验证截断安全',
          reasonKind: 'provider_daily',
          sourceTag: '网易云',
        },
        {
          track: makeTrack('netease:p2', 'netease', '(I Do It For You)', 'Bryan Adams'),
          reasonText: '网易云每日推荐',
          reasonKind: 'provider_daily',
          sourceTag: '网易云',
        },
      ],
      libraryTracks: [],
      limit: 10,
    });
    expect(edgeRes.items.length).toBe(2);
    const p1 = edgeRes.items.find((i) => i.track.trackId === 'netease:p1');
    expect(p1?.reasonText).not.toContain('<b>');
    expect(p1?.reasonText).not.toContain('\n');
    expect((p1?.reasonText ?? '').length).toBeLessThanOrEqual(36);

    // Online overlap case: when online official daily songs are ALL already in user's synced library,
    // subtitle MUST credit the online provider rather than falsely claiming "离线智能精选"!
    const onlineOverlap = buildHybridDailyRecommendations({
      dateKey: '2026-12-12',
      seed: 0,
      onlineCandidates: [
        {
          track: makeTrack('netease:inlib1', 'netease', '晴天', '周杰伦'),
          reasonText: '网易云每日推荐',
          reasonKind: 'provider_daily',
          sourceTag: '网易云',
        },
      ],
      libraryTracks: [makeTrack('netease:inlib1', 'netease', '晴天', '周杰伦')],
      limit: 10,
    });
    expect(onlineOverlap.subtitle).toContain('网易云');
    expect(onlineOverlap.subtitle).not.toContain('离线');
  });

  it('ProviderGateway.fetchDailyRecommendations isolates online discoveries with inLibrary=false and supports one-click favorite promotion into All Songs', async () => {
    const db = new LibraryDatabase(':memory:');
    try {
      const localSeed = db.upsertTrack(
        makeTrack('loc:seed_1', 'local', '悬溺', '葛东琪', { isFavorite: true })
      );
      expect(db.listTracks().total).toBe(1);

      const creds: Partial<Record<ProviderId, ProviderCredential>> = {
        netease: { provider: 'netease', cookieHeader: 'MUSIC_U=ok', updatedAt: new Date().toISOString() },
        qishui: { provider: 'qishui', cookieHeader: 'token=ok', updatedAt: new Date().toISOString() },
      };
      const vault: CredentialVaultPort = {
        getCredential: async (id) => creds[id] ?? null,
        saveCredential: async (c) => {
          creds[c.provider] = c;
        },
        deleteCredential: async (id) => {
          delete creds[id];
        },
        clearSessionPartition: async () => {},
      };

      const makeStub = (
        id: ProviderId,
        displayName: string,
        opts: {
          daily?: Array<{ track: Omit<Track, 'addedAt' | 'dedupeKey'>; reasonText?: string }>;
          search?: Array<Omit<Track, 'addedAt' | 'dedupeKey'>>;
        }
      ): MusicProvider => ({
        id,
        displayName,
        loginUrl: 'https://example.com',
        cookieDomains: [],
        authCookieNames: [],
        desktopCapabilityNote: '',
        checkAccount: async () => ({
          provider: id,
          loggedIn: true,
          accountEpoch: 1,
          userId: 'u1',
          nickname: 'tester',
          avatarUrl: null,
          isVip: true,
          vipLevel: 1,
          vipLabel: 'VIP',
          expiresAt: null,
          lastCheckedAt: new Date().toISOString(),
          lastError: null,
          desktopCapabilityNote: '',
        }),
        fetchUserPlaylists: async () => [],
        fetchDailyRecommendations: opts.daily ? async () => opts.daily! : undefined,
        searchTracks: async () => opts.search ?? [],
        resolveStream: async (nid) => ({
          trackId: `${id}:${nid}`,
          provider: id,
          url: `https://stream.test/${nid}.mp3`,
          playability: 'playable',
          isTrial: false,
        }),
        fetchLyrics: async () => null,
        getExternalTrackUrl: (nid) => `https://example.com/${nid}`,
      });

      const gateway = new ProviderGateway(
        vault,
        {
          getAccountEpoch: (p) => db.getAccountEpoch(p),
          bumpAccountEpoch: (p) => db.bumpAccountEpoch(p),
          getTrackById: (id) => db.getTrackById(id),
          listTracks: () => db.listTracks(),
          upsertTrack: (t, o) => db.upsertTrack(t, o),
          createPlaylist: (a) => db.createPlaylist(a),
          replacePlaylistTracks: (pid, tids) => db.replacePlaylistTracks(pid, tids),
          purgeProviderData: (p) => db.purgeProviderData(p),
        },
        {
          netease: makeStub('netease', '网易云音乐', {
            daily: [
              { track: makeTrack('netease:daily_1', 'netease', '云端新曲A', '测试歌手甲'), reasonText: '根据你常听的曲风' },
              { track: makeTrack('netease:daily_2', 'netease', '云端新曲B', '测试歌手乙'), reasonText: '网易云每日推荐' },
              { track: makeTrack('netease:daily_3', 'netease', '云端新曲C', '测试歌手丙'), reasonText: '网易云每日推荐' },
              { track: makeTrack('netease:daily_4', 'netease', '云端新曲D', '测试歌手丁'), reasonText: '网易云每日推荐' },
            ],
          }),
          qishui: makeStub('qishui', '汽水音乐', {
            // No official daily method -> gateway automatically runs taste-seeded artist discovery!
            search: [
              makeTrack('qishui:disc_1', 'qishui', '囍', '葛东琪'),
            ],
          }),
        }
      );

      const res = await gateway.fetchDailyRecommendations({
        libraryTracks: [localSeed],
        recentTrackIds: [],
        dateKey: '2026-12-12',
        seed: 0,
        limit: 10,
      });

      expect(res.items.some((i) => i.track.trackId === 'netease:daily_1' && i.reasonText === '根据你常听的曲风')).toBe(true);
      expect(res.items.some((i) => i.track.trackId === 'qishui:disc_1' && i.reasonKind === 'artist_discovery')).toBe(true);
      expect(res.items.some((i) => i.track.trackId === 'loc:seed_1' && !i.isDiscovery)).toBe(true);

      // CRITICAL INVARIANT: Online discoveries MUST NOT pollute 「全部歌曲」 (count stays strictly 1!)
      expect(db.listTracks().total).toBe(1);
      // Yet they ARE cached in SQLite for instant playback & cover lookup!
      expect(db.getTrackById('netease:daily_1')?.title).toBe('云端新曲A');
      expect(db.getTrackById('qishui:disc_1')?.title).toBe('囍');

      // Favoriting an online discovery immediately promotes it into 「全部歌曲」 & 「我喜欢的」!
      const fav = db.toggleFavorite('netease:daily_1');
      expect(fav?.isFavorite).toBe(true);
      expect(db.listTracks().total).toBe(2);
      expect(db.listTracks({ favoriteOnly: true }).tracks.some((t) => t.trackId === 'netease:daily_1')).toBe(true);

      expect(await gateway.hasAnyLoggedInOnlineProvider()).toBe(true);
      await vault.deleteCredential('netease');
      await vault.deleteCredential('qishui');
      expect(await gateway.hasAnyLoggedInOnlineProvider()).toBe(false);
      await vault.saveCredential({ provider: 'netease', cookieHeader: 'MUSIC_U=ok', updatedAt: new Date().toISOString() });
      await vault.saveCredential({ provider: 'qishui', cookieHeader: 'token=ok', updatedAt: new Date().toISOString() });

      // Red-team: unplayable hits must NOT be persisted into tracks table
      const gatewayWithUnavail = new ProviderGateway(
        vault,
        {
          getAccountEpoch: (p) => db.getAccountEpoch(p),
          bumpAccountEpoch: (p) => db.bumpAccountEpoch(p),
          getTrackById: (id) => db.getTrackById(id),
          listTracks: () => db.listTracks(),
          upsertTrack: (t, o) => db.upsertTrack(t, o),
          createPlaylist: (a) => db.createPlaylist(a),
          replacePlaylistTracks: (pid, tids) => db.replacePlaylistTracks(pid, tids),
          purgeProviderData: (p) => db.purgeProviderData(p),
        },
        {
          netease: makeStub('netease', '网易云音乐', {
            daily: [
              { track: makeTrack('netease:unavail_only', 'netease', '无版权曲', '未知', { playability: 'unavailable' }) },
            ],
          }),
          qishui: makeStub('qishui', '汽水音乐', { search: [] }),
        }
      );
      await gatewayWithUnavail.fetchDailyRecommendations({
        libraryTracks: [localSeed],
        recentTrackIds: [],
        dateKey: '2026-12-12',
        seed: 2,
        limit: 10,
      });
      expect(db.getTrackById('netease:unavail_only')).toBeNull();

      // Chaos / Flaky network: if Stage A throws a network error, Stage B must be skipped immediately (no double hang!)
      let stageBCalls = 0;
      const flakyGateway = new ProviderGateway(
        vault,
        {
          getAccountEpoch: (p) => db.getAccountEpoch(p),
          bumpAccountEpoch: (p) => db.bumpAccountEpoch(p),
          getTrackById: (id) => db.getTrackById(id),
          listTracks: () => db.listTracks(),
          upsertTrack: (t, o) => db.upsertTrack(t, o),
          createPlaylist: (a) => db.createPlaylist(a),
          replacePlaylistTracks: (pid, tids) => db.replacePlaylistTracks(pid, tids),
          purgeProviderData: (p) => db.purgeProviderData(p),
        },
        {
          netease: {
            ...makeStub('netease', '网易云音乐', {}),
            fetchDailyRecommendations: async () => {
              throw new Error('ETIMEDOUT');
            },
            searchTracks: async () => {
              stageBCalls += 1;
              return [];
            },
          },
          qishui: makeStub('qishui', '汽水音乐', { search: [] }),
        }
      );
      await flakyGateway.fetchDailyRecommendations({
        libraryTracks: [localSeed],
        recentTrackIds: [],
        dateKey: '2026-12-12',
        seed: 3,
        limit: 10,
      });
      expect(stageBCalls).toBe(0);

      // Zero-residue logout & KV cache pruning invariants (SQLite)
      db.setKv('daily_recommendations_v1:2026-12-11:0', { dateKey: '2026-12-11', items: [] });
      db.setKv('daily_recommendations_v1:2026-12-12:0', res);
      db.setKv('unrelated_key', { ok: true });
      const pruned = db.deleteKvByPrefix('daily_recommendations_v1:', 'daily_recommendations_v1:2026-12-12:0');
      expect(pruned).toBe(1);
      expect(db.getKv('daily_recommendations_v1:2026-12-11:0')).toBeNull();
      expect(db.getKv('daily_recommendations_v1:2026-12-12:0')).not.toBeNull();
      expect(db.getKv('unrelated_key')).toEqual({ ok: true });

      db.purgeProviderData('netease');
      expect(db.getTrackById('netease:daily_1')).toBeNull();
      expect(db.getKv('daily_recommendations_v1:2026-12-12:0')).toBeNull();
      expect(db.getKv('unrelated_key')).toEqual({ ok: true });

      // Ephemeral GC: prune stale unreferenced inLibrary=0 rows beyond cap while sparing keepTrackIds, history, queue & library!
      for (let i = 0; i < 30; i++) {
        db.upsertTrack(
          makeTrack(`qq:eph_${i}`, 'qq', `临时曲${i}`, `歌手${i}`, {
            addedAt: new Date(Date.now() - i * 60_000).toISOString(),
          }),
          { inLibrary: false }
        );
      }
      db.recordPlayHistory('qq:eph_29', 'startide', 30_000);
      // 30 qq:eph_* + 1 qishui:disc_1 = 31 ephemeral tracks; keepTrackIds spares qq:eph_28, play_history spares qq:eph_29, cap keeps newest 20 -> removes exactly 9!
      const removedSql = db.pruneStaleEphemeralTracks(['qq:eph_28'], 20);
      expect(removedSql).toBe(9);
      // Spared: keepTrackIds (`qq:eph_28`), played track (`qq:eph_29`), library track (`loc:seed_1`), and newest 20
      expect(db.getTrackById('qq:eph_28')).not.toBeNull();
      expect(db.getTrackById('qq:eph_29')).not.toBeNull();
      expect(db.getTrackById('loc:seed_1')).not.toBeNull();
      expect(db.getTrackById('qq:eph_27')).toBeNull();
    } finally {
      db.close();
    }
  });

  it('WebDatabase (Web/Android) enforces genuine recent plays (no unplayed padding), ephemeral GC, deleteKvByPrefix & logout KV eviction', async () => {
    const wdb = new WebDatabase();
    await wdb.init();
    await wdb.upsertTrack(makeTrack('loc:unplayed', 'local', '未播放曲', '歌手L'));
    await wdb.upsertTrack(makeTrack('netease:w1', 'netease', '云端歌', '歌手A'), { inLibrary: false });
    await wdb.setKv('daily_recommendations_v1:2026-12-11:0', { old: true });
    await wdb.setKv('daily_recommendations_v1:2026-12-12:0', { today: true });
    await wdb.setKv('keep_me', { ok: 1 });

    // Genuine recent plays must NOT falsely include unplayed library tracks!
    expect(await wdb.getRecentPlayedTrackIds(40)).toEqual([]);
    await wdb.recordPlayHistory('loc:unplayed', 'startide', 15_000);
    expect(await wdb.getRecentPlayedTrackIds(40)).toEqual(['loc:unplayed']);

    // inLibrary: false must stay out of 「全部歌曲」
    expect((await wdb.listTracks()).total).toBe(1);
    expect(wdb.getTrackByIdSync('netease:w1')?.title).toBe('云端歌');

    // Ephemeral GC in WebDatabase (prevents Android IndexedDB / cold-start RAM bloat)
    for (let i = 0; i < 25; i++) {
      await wdb.upsertTrack(
        makeTrack(`qq:w_eph_${i}`, 'qq', `临时曲${i}`, `歌手${i}`, {
          addedAt: new Date(Date.now() - i * 60_000).toISOString(),
        }),
        { inLibrary: false }
      );
    }
    const removedWeb = await wdb.pruneStaleEphemeralTracks(['qq:w_eph_24', 'netease:w1'], 20);
    expect(removedWeb).toBe(4);
    expect(wdb.getTrackByIdSync('qq:w_eph_24')).not.toBeNull();
    expect(wdb.getTrackByIdSync('qq:w_eph_23')).toBeNull();

    const pruned = await wdb.deleteKvByPrefix('daily_recommendations_v1:', 'daily_recommendations_v1:2026-12-12:0');
    expect(pruned).toBe(1);
    expect(await wdb.getKv('daily_recommendations_v1:2026-12-11:0')).toBeNull();
    expect(await wdb.getKv('daily_recommendations_v1:2026-12-12:0')).toEqual({ today: true });

    await wdb.purgeTracksBySource('netease');
    expect(wdb.getTrackByIdSync('netease:w1')).toBeNull();
    expect(await wdb.getKv('daily_recommendations_v1:2026-12-12:0')).toBeNull();
    expect(await wdb.getKv('keep_me')).toEqual({ ok: 1 });
  });

  it('NetEase / QQ / KuGou fetchDailyRecommendations handle real-world protocol shapes (os=pc, comm.uin+v_shelf, POST+ori_audio_name/sizable_cover)', async () => {
    const seenReqs: Array<{ url: string; method?: string; headers?: Record<string, string>; body?: string }> = [];
    setProviderHttpTransport(async (req) => {
      seenReqs.push({ url: req.url, method: req.method, headers: req.headers, body: req.body });
      if (req.url.includes('discovery/recommend/songs')) {
        return {
          ok: true,
          status: 200,
          headers: {},
          text: JSON.stringify({
            code: 200,
            data: {
              dailySongs: [
                {
                  id: 1001,
                  name: '晴空',
                  dt: 215000,
                  ar: [{ name: '林忆莲' }],
                  al: { name: '盖亚', picUrl: 'http://p1.music.126.net/test.jpg' },
                },
              ],
              recommendReasons: [{ songId: 1001, reason: '超 85% 人播放' }],
            },
          }),
        };
      }
      if (req.url.includes('u.y.qq.com/cgi-bin/musicu.fcg')) {
        return {
          ok: true,
          status: 200,
          headers: {},
          text: JSON.stringify({
            code: 0,
            req: {
              code: 0,
              data: {
                v_shelf: [
                  {
                    v_niche: [
                      {
                        v_card: [
                          {
                            song: {
                              mid: 'qqmid888',
                              title: '夜航船',
                              singer: [{ name: '陈绮贞' }],
                              album: { name: '华丽的冒险', mid: 'alb888' },
                              interval: 242,
                              rcmdcontent: 'QQ 音乐私人定制',
                            },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          }),
        };
      }
      if (req.url.includes('everyday_song_recommend')) {
        return {
          ok: true,
          status: 200,
          headers: {},
          text: JSON.stringify({
            status: 1,
            data: {
              song_list: [
                {
                  hash: 'AABBCCDDEEFF00112233445566778899',
                  ori_audio_name: '浮光',
                  author_name: '周深',
                  album_name: '浮光专辑',
                  sizable_cover: 'http://imge.kugou.com/stdmusic/{size}/20240101.jpg',
                  time_length: 236,
                  recommend_reason: '根据近期常听推荐',
                },
              ],
            },
          }),
        };
      }
      return { ok: true, status: 200, headers: {}, text: '{}' };
    });

    try {
      const ne = new NeteaseMusicProvider();
      const neHits = await ne.fetchDailyRecommendations({
        provider: 'netease',
        cookieHeader: 'MUSIC_U=abc123',
        updatedAt: new Date().toISOString(),
      });
      expect(neHits).toHaveLength(1);
      expect(neHits[0].track.title).toBe('晴空');
      expect(neHits[0].track.coverCacheKey).toBe('https://p1.music.126.net/test.jpg');
      expect(neHits[0].reasonText).toBe('超 85% 人播放');
      expect(seenReqs.find((r) => r.url.includes('discovery/recommend/songs'))?.headers?.Cookie).toContain('os=pc');

      const qq = new QQMusicProvider();
      const qqHits = await qq.fetchDailyRecommendations({
        provider: 'qq',
        cookieHeader: 'uin=o123456789; qm_keyst=Q_H_L_ok',
        updatedAt: new Date().toISOString(),
      });
      expect(qqHits).toHaveLength(1);
      expect(qqHits[0].track.trackId).toBe('qq:qqmid888');
      expect(qqHits[0].track.durationMs).toBe(242_000);
      expect(qqHits[0].track.providerMeta?.remoteCoverUrl).toContain('alb888');
      expect(qqHits[0].reasonText).toBe('QQ 音乐私人定制');
      const qqReqBody = seenReqs.find((r) => r.url.includes('musicu.fcg'))?.body ?? '';
      expect(qqReqBody).toContain('"uin":"123456789"');

      const kg = new KugouMusicProvider();
      const kgHits = await kg.fetchDailyRecommendations({
        provider: 'kugou',
        cookieHeader: 'userid=998877; t=tok1234567890; dfid=df123; mid=mid123',
        updatedAt: new Date().toISOString(),
      });
      expect(kgHits).toHaveLength(1);
      expect(kgHits[0].track.title).toBe('浮光');
      expect(kgHits[0].track.artist).toBe('周深');
      expect(kgHits[0].track.durationMs).toBe(236_000);
      expect(kgHits[0].track.coverCacheKey).toBe('https://imge.kugou.com/stdmusic/400/20240101.jpg');
      expect(kgHits[0].reasonText).toBe('根据近期常听推荐');
      const kgReq = seenReqs.find((r) => r.url.includes('everyday_song_recommend'));
      expect(kgReq?.method).toBe('POST');
    } finally {
      setProviderHttpTransport(null);
    }
  });

  it('HomePage, App, CoreService, AndroidBridge & Store uphold all cross-platform, Android Back, cover proxy, and zero-ghost contracts', () => {
    const homeSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/pages/HomePage.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/App.tsx'), 'utf8');
    const storeSrc = readModularSource(REPO_ROOT, 'apps/renderer/src/stores/usePlayerStore.ts');
    const coreSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/core-service/src/index.ts'), 'utf8');
    const androidSrc = fs.readFileSync(path.join(REPO_ROOT, 'packages/android-bridge/src/android-bridge.ts'), 'utf8');

    const lowerRowIdx = homeSrc.indexOf('data-testid="home-lower-row"');
    const galleryIdx = homeSrc.indexOf('className="mh-home-gallery-panel"');
    const dailyIdx = homeSrc.indexOf('data-testid="home-daily-recommend-card"');
    expect(lowerRowIdx).toBeGreaterThan(0);
    expect(galleryIdx).toBeGreaterThan(lowerRowIdx);
    expect(dailyIdx).toBeGreaterThan(lowerRowIdx);
    // Gallery tab bar keeps ONLY 最近播放 & 我的喜欢 (3D 粒子形态 & 时光年鉴 tabs removed)
    expect(homeSrc).not.toContain('3D 粒子形态');
    expect(homeSrc).not.toContain("id: 'formations'");
    expect(homeSrc).not.toContain("id: 'wrapped'");
    expect(homeSrc).toContain('data-testid="home-daily-play-all-btn"');
    expect(homeSrc).toContain('data-testid="home-daily-refresh-btn"');
    expect(homeSrc).toContain('data-testid="home-daily-expand-btn"');
    expect(homeSrc).toContain('data-testid="home-daily-modal"');
    expect(homeSrc).toContain('createPortal(');

    // Android cover proxy parity: MUST NOT short-circuit https:// before toLocalMediaUrl!
    expect(homeSrc).not.toMatch(/if\s*\(\s*cacheKey\s*&&\s*\/\^https\?:\\\/\\\//);
    expect(homeSrc).toContain('window.meloharbor.toLocalMediaUrl(trimmedKey)');
    // Android hardware Back & macOS Cmd+W modal integration
    expect(homeSrc).toContain('__auruneCloseHomeOverlay');
    expect(appSrc).toContain('__auruneCloseHomeOverlay');
    // Recent gallery click always anchors non-library discoveries in deduplicated listIds
    expect(homeSrc).toContain('return matched ? ids : [clickedTrack.trackId, ...ids];');
    expect(homeSrc).toContain('const listIds = buildHomePlayOrder(t);');
    // CoreService & AndroidBridge strictly drop null/deleted live rows & prune stale KV entries
    expect(coreSrc).toContain('if (!live || live.deletedAt) return null;');
    expect(coreSrc).toContain("db.deleteKvByPrefix('daily_recommendations_v1:', cacheKey)");
    expect(androidSrc).toContain('if (!live || live.deletedAt) return null;');
    expect(androidSrc).toContain("this.db.deleteKvByPrefix('daily_recommendations_v1:', cacheKey)");
    // Store hydrates after bootstrap, clears on logout, prunes deleted tracks, coalesces loads & guards favorite double-clicks
    expect(storeSrc).toMatch(/logoutProvider:[\s\S]{0,400}dailyRecommendations:\s*null/);
    expect(storeSrc).toMatch(/deleteTracks:[\s\S]{0,2800}dailyRecommendations:/);
    expect(storeSrc).toContain('inFlightFavoriteTrackIds');
    expect(storeSrc).toContain('if (!forceRefresh && st.dailyRecommendationsLoading)');

    // Round-2 parity: Web Gateway /api/providers/daily, coverCacheId invalidation, ARIA dialog & light-backdrop contrast
    const webServerSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/web-server/src/server.ts'), 'utf8');
    const webBridgeSrc = fs.readFileSync(path.join(REPO_ROOT, 'packages/web-bridge/src/web-bridge.ts'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/styles/global.css'), 'utf8');
    expect(webServerSrc).toContain("pathname === '/api/providers/daily'");
    expect(webBridgeSrc).toContain('/api/providers/daily');
    expect(webBridgeSrc).toContain('getRecentPlayedTrackIds');
    expect(androidSrc).toContain('getRecentPlayedTrackIds');
    expect(homeSrc).toContain('coverCacheId');
    expect(homeSrc).toContain('coverProbeAttemptedRef');
    expect(homeSrc).toContain('getTimeSlotMood(clockStamp.hour)');
    expect(homeSrc).toContain('role="dialog"');
    expect(homeSrc).toContain('aria-modal="true"');
    expect(cssSrc).toContain("[data-light-backdrop='true'] .mh-home-daily-card");

    // Round-3 z-index & unified Escape/Back stacking discipline:
    // home-daily-modal (91) MUST sit above mobile-bottom-nav (68) & header (70), yet strictly BELOW
    // CommandBar (95), ScenePanel (95), UpdateModal (96), VipTrialAlternativeModal (97), and Toast (120)!
    const modalZMatch = /data-testid="home-daily-modal"[\s\S]{0,400}zIndex:\s*(\d+)/.exec(homeSrc);
    expect(Number(modalZMatch?.[1])).toBe(91);
    expect(homeSrc).not.toContain("window.addEventListener('keydown', onKeyDown, true)");
    // In App.tsx unified Escape/Back ladder, VipTrial & CommandBar MUST close BEFORE __auruneCloseHomeOverlay
    const escBlock = appSrc.slice(appSrc.indexOf("if (e.key === 'Escape')"), appSrc.indexOf("if (e.key === 'Escape')") + 3200);
    expect(escBlock.indexOf('vipTrialPromptOpen')).toBeGreaterThan(0);
    expect(escBlock.indexOf('closeHomeOverlay?.()')).toBeGreaterThan(escBlock.indexOf('vipTrialPromptOpen'));
    expect(escBlock.indexOf('closeHomeOverlay?.()')).toBeGreaterThan(escBlock.indexOf('commandBarOpen'));
    // Corrupted KV null-safety in CoreService & AndroidBridge
    expect(coreSrc).toContain('const tid = item?.track?.trackId;');
    expect(androidSrc).toContain('const tid = item?.track?.trackId;');
    // Android GPU backdrop-filter strip
    const mobileCssSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/styles/mobile.css'), 'utf8');
    expect(mobileCssSrc).toContain('[data-testid="home-daily-modal"]');
    // AGENTS.md compliance on new daily-recommend engine
    const sharedDailySrc = fs.readFileSync(path.join(REPO_ROOT, 'packages/shared/src/daily-recommend.ts'), 'utf8');
    expect(sharedDailySrc.startsWith('// SPDX-License-Identifier: GPL-3.0-only')).toBe(true);
    expect(sharedDailySrc).not.toContain('青岛萬视工坊');

    // Round-5/8/9 hardening assertions (security, contrast, shutdown drain, Android Edge-to-Edge safe-area)
    expect(webBridgeSrc).toContain('ALLOWED_DAILY_SOURCES');
    expect(webBridgeSrc).toContain('filePath: null');
    expect(cssSrc).toContain("[data-light-backdrop='true'] .mh-liquid-surface .mh-btn:not(.mh-btn-gold)");
    expect(storeSrc).toMatch(/logoutProvider:[\s\S]{0,400}cancelPendingVipAutoPlay\(\)[\s\S]{0,120}dailyRecommendReqSeq \+= 1/);
    expect(storeSrc).toMatch(/logoutAllAccounts:[\s\S]{0,450}cancelPendingVipAutoPlay\(\)[\s\S]{0,160}dailyRecommendations:\s*null/);
    const scenePanelSrc = readModularSource(REPO_ROOT, 'apps/renderer/src/components/ScenePanel.tsx');
    expect(scenePanelSrc).toContain('logoutAllAccounts()');
    expect(coreSrc).toContain('getAccountEpochSignature()');
    expect(coreSrc).toContain('coreShuttingDown');
    expect(androidSrc).toContain('getAccountEpochSignature()');
    expect(homeSrc).toContain('var(--mh-safe-top');
    expect(homeSrc).toContain('var(--mh-safe-left');
    expect(homeSrc).toContain('setBrokenCoverUrls');

    for (const rel of [
      'apps/desktop/src/main.ts',
      'apps/desktop/src/preload.ts',
      'apps/core-service/src/index.ts',
      'packages/web-bridge/src/web-bridge.ts',
      'packages/android-bridge/src/android-bridge.ts',
    ]) {
      const src = readModularSource(REPO_ROOT, rel);
      expect(src, `${rel} must wire daily recommendations`).toMatch(/providerGetDailyRecommendations|provider:getDailyRecommendations/);
    }
  });

  it('Round-5 concurrency, adversarial inputs & 10,000-track stress benchmark', async () => {
    // 1. Seed & malformed candidate resilience (Infinity / NaN / null candidate)
    expect(normalizeDailySeed(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeDailySeed(Number.NaN)).toBe(0);
    expect(normalizeDailySeed(-42)).toBe(0);
    expect(normalizeDailySeed(999_999)).toBe(100_000);

    const safeLib = Array.from({ length: 8 }, (_, i) =>
      makeTrack(`loc:safe_${i}`, 'local', `安全曲${i}`, `歌手${i}`, { isFavorite: i < 2 })
    );
    const malformedRes = buildHybridDailyRecommendations({
      dateKey: '2026-12-12',
      seed: Number.POSITIVE_INFINITY,
      limit: Number.NaN,
      libraryTracks: safeLib,
      onlineCandidates: [
        null as unknown as { track: Track; sourceTag: string },
        { track: null as unknown as Track, sourceTag: '网易云' },
        { track: makeTrack('netease:valid_1', 'netease', '合法新曲', '林俊杰'), sourceTag: '网易云' },
      ],
    });
    expect(malformedRes.seed).toBe(0);
    expect(malformedRes.items.length).toBeGreaterThanOrEqual(8);
    expect(malformedRes.items.some((x) => x.track.trackId === 'netease:valid_1')).toBe(true);

    // 2. Concurrent Logout Race: in-flight fetchDailyRecommendations MUST NOT resurrect tracks after logout!
    const db = new LibraryDatabase(':memory:');
    try {
      const localSeed = db.upsertTrack(makeTrack('loc:race_1', 'local', '海港灯塔', 'Aurune', { isFavorite: true }));
      const creds: Partial<Record<ProviderId, ProviderCredential>> = {
        netease: { provider: 'netease', cookieHeader: 'MUSIC_U=secret', updatedAt: new Date().toISOString() },
      };
      const vault: CredentialVaultPort = {
        getCredential: async (id) => creds[id] ?? null,
        saveCredential: async (c) => {
          creds[c.provider] = c;
        },
        deleteCredential: async (id) => {
          delete creds[id];
        },
        clearSessionPartition: async () => {},
      };
      let releaseFetch!: () => void;
      const fetchStarted = new Promise<void>((resolve) => {
        const delayedNetease: MusicProvider = {
          id: 'netease',
          displayName: '网易云音乐',
          loginUrl: 'https://music.163.com',
          cookieDomains: [],
          authCookieNames: [],
          desktopCapabilityNote: '',
          checkAccount: async () => ({
            provider: 'netease',
            loggedIn: true,
            accountEpoch: 1,
            userId: 'u1',
            nickname: 'u1',
            avatarUrl: null,
            isVip: true,
            vipLevel: 1,
            vipLabel: 'VIP',
            expiresAt: null,
            lastCheckedAt: new Date().toISOString(),
            lastError: null,
            desktopCapabilityNote: '',
          }),
          fetchUserPlaylists: async () => [],
          fetchDailyRecommendations: async () => {
            resolve();
            await new Promise<void>((r) => {
              releaseFetch = r;
            });
            return [
              { track: makeTrack('netease:private_leaked_1', 'netease', '私密日推曲', '私密歌手'), reasonText: '私密推荐' },
            ];
          },
          searchTracks: async () => [],
          resolveStream: async (nid) => ({
            trackId: `netease:${nid}`,
            provider: 'netease',
            url: null,
            mimeType: null,
            playability: 'unavailable',
            reason: null,
            externalUrl: null,
          }),
        };
        const raceGateway = new ProviderGateway(
          vault,
          {
            getAccountEpoch: (p) => db.getAccountEpoch(p),
            bumpAccountEpoch: (p) => db.bumpAccountEpoch(p),
            getTrackById: (id) => db.getTrackById(id),
            listTracks: () => db.listTracks(),
            upsertTrack: (t, o) => db.upsertTrack(t, o),
            createPlaylist: (a) => db.createPlaylist(a),
            replacePlaylistTracks: (pid, tids) => db.replacePlaylistTracks(pid, tids),
            purgeProviderData: (p) => db.purgeProviderData(p),
          },
          { netease: delayedNetease }
        );
        (globalThis as Record<string, unknown>).__raceGw = raceGateway;
      });
      const raceGateway = (globalThis as Record<string, unknown>).__raceGw as ProviderGateway;
      delete (globalThis as Record<string, unknown>).__raceGw;

      const sigBefore = raceGateway.getAccountEpochSignature();
      const pendingFetch = raceGateway.fetchDailyRecommendations({
        libraryTracks: [localSeed],
        recentTrackIds: [],
        dateKey: '2026-12-12',
        seed: 0,
        limit: 10,
      });
      await fetchStarted;
      // User clicks Logout NetEase while fetchDailyRecommendations is mid-flight!
      await raceGateway.logout('netease');
      releaseFetch();
      const raceRes = await pendingFetch;

      // Zero leaked tracks in DB AND zero leaked tracks in returned slate AND epoch signature diverged!
      expect(db.getTrackById('netease:private_leaked_1')).toBeNull();
      expect(raceRes.items.some((i) => i.track.trackId === 'netease:private_leaked_1')).toBe(false);
      expect(raceGateway.getAccountEpochSignature()).not.toBe(sigBefore);
    } finally {
      db.close();
    }

    // 3. 10,000-track scale performance stress test (must complete well under 400ms with strict invariants!)
    const bigLib: Track[] = Array.from({ length: 10_000 }, (_, i) =>
      makeTrack(`loc:big_${i}`, 'local', `大型曲库曲目_${i}`, `大库歌手_${i % 400}`, {
        isFavorite: i % 25 === 0,
        audioSpec: { codec: i % 3 === 0 ? 'FLAC' : 'MP3', lossless: i % 3 === 0 },
      })
    );
    const bigOnline = Array.from({ length: 120 }, (_, i) => ({
      track: makeTrack(`netease:big_on_${i}`, 'netease', `云端发现_${i}`, `云端歌手_${i % 60}`),
      sourceTag: '网易云',
      reasonText: '网易云每日推荐',
      reasonKind: 'provider_daily' as const,
    }));
    const t0 = performance.now();
    const seeds10k = extractDailySeedArtists(bigLib, ['loc:big_0', 'loc:big_1'], '2026-12-12', 0, 4);
    const res10k = buildHybridDailyRecommendations({
      dateKey: '2026-12-12',
      seed: 0,
      libraryTracks: bigLib,
      onlineCandidates: bigOnline,
      recentTrackIds: ['loc:big_0', 'loc:big_1'],
      limit: 20,
    });
    const elapsedMs = performance.now() - t0;
    expect(seeds10k.length).toBe(4);
    expect(res10k.items.length).toBe(20);
    expect(elapsedMs).toBeLessThan(400);
    const artistCounts = new Map<string, number>();
    for (const item of res10k.items) {
      artistCounts.set(item.track.artist, (artistCounts.get(item.track.artist) ?? 0) + 1);
    }
    for (const c of artistCounts.values()) {
      expect(c).toBeLessThanOrEqual(2);
    }

    // 4. Round-6 Data Integrity: WebDatabase partial daily hit MUST preserve existing library cover/duration/lossless/addedAt,
    //    AND permanently deleted tombstoned tracks MUST NEVER resurface in Daily Recommendations (SQLite + WebDatabase)!
    const wdb = new WebDatabase(`m37_r6_${Date.now()}`);
    await wdb.init();
    const origAddedAt = '2025-01-01T00:00:00.000Z';
    await wdb.upsertTrack(
      makeTrack('qq:lib_rich', 'qq', '晴天', '周杰伦', {
        coverCacheKey: 'https://y.gtimg.cn/music/photo_new/T002R500x500M000rich.jpg',
        durationMs: 269_000,
        audioSpec: { codec: 'FLAC', lossless: true },
        isFavorite: true,
        addedAt: origAddedAt,
      }),
      { inLibrary: true }
    );
    // Simulate a partial daily feed hit missing cover, duration=0, non-lossless, newer addedAt
    const merged = await wdb.upsertTrack(
      makeTrack('qq:lib_rich', 'qq', '晴天', '周杰伦', {
        coverCacheKey: null,
        durationMs: 0,
        audioSpec: { codec: 'ONLINE', lossless: false },
        isFavorite: false,
        addedAt: '2026-12-12T05:00:00.000Z',
      }),
      { inLibrary: false }
    );
    expect(merged.coverCacheKey).toBe('https://y.gtimg.cn/music/photo_new/T002R500x500M000rich.jpg');
    expect(merged.durationMs).toBe(269_000);
    expect(merged.audioSpec.lossless).toBe(true);
    expect(merged.isFavorite).toBe(true);
    expect(merged.addedAt).toBe(origAddedAt);

    // Permanently deleted tombstoned track in WebDatabase
    await wdb.upsertTrack(makeTrack('netease:perm_del_w', 'netease', '永久删除曲', '歌手W'), { inLibrary: true });
    await wdb.softDeleteTracks(['netease:perm_del_w']);
    await wdb.permanentlyDeleteTrack('netease:perm_del_w');
    expect(wdb.hasTrackTombstoneSync({ trackId: 'netease:perm_del_w', source: 'netease', nativeId: 'perm_del_w' })).toBe(true);

    // Permanently deleted tombstoned track in SQLite + ProviderGateway.fetchDailyRecommendations
    const tdb = new LibraryDatabase(':memory:');
    try {
      const keeper = tdb.upsertTrack(makeTrack('loc:tomb_keep', 'local', '保留曲', '保留歌手', { isFavorite: true }));
      tdb.upsertTrack(makeTrack('netease:perm_del_sql', 'netease', '永久删除曲SQL', '歌手S'), { inLibrary: true });
      tdb.softDeleteTracks(['netease:perm_del_sql']);
      tdb.permanentlyDeleteTrack('netease:perm_del_sql');
      expect(tdb.hasTrackTombstone({ trackId: 'netease:perm_del_sql', source: 'netease', nativeId: 'perm_del_sql' })).toBe(true);

      const tVault: CredentialVaultPort = {
        getCredential: async (id) =>
          id === 'netease'
            ? { provider: 'netease', cookieHeader: 'MUSIC_U=ok', updatedAt: new Date().toISOString() }
            : null,
        saveCredential: async () => {},
        deleteCredential: async () => {},
        clearSessionPartition: async () => {},
      };
      const tombGateway = new ProviderGateway(
        tVault,
        {
          getAccountEpoch: (p) => tdb.getAccountEpoch(p),
          bumpAccountEpoch: (p) => tdb.bumpAccountEpoch(p),
          getTrackById: (id) => tdb.getTrackById(id),
          hasTrackTombstone: (t) => tdb.hasTrackTombstone(t),
          listTracks: () => tdb.listTracks(),
          upsertTrack: (t, o) => tdb.upsertTrack(t, o),
          createPlaylist: (a) => tdb.createPlaylist(a),
          replacePlaylistTracks: (pid, tids) => tdb.replacePlaylistTracks(pid, tids),
          purgeProviderData: (p) => tdb.purgeProviderData(p),
        },
        {
          netease: {
            id: 'netease',
            displayName: '网易云音乐',
            loginUrl: 'https://music.163.com',
            cookieDomains: [],
            authCookieNames: [],
            desktopCapabilityNote: '',
            checkAccount: async () => ({
              provider: 'netease',
              loggedIn: true,
              accountEpoch: 1,
              userId: 'u',
              nickname: 'u',
              avatarUrl: null,
              isVip: true,
              vipLevel: 1,
              vipLabel: 'VIP',
              expiresAt: null,
              lastCheckedAt: new Date().toISOString(),
              lastError: null,
              desktopCapabilityNote: '',
            }),
            fetchUserPlaylists: async () => [],
            fetchDailyRecommendations: async () => [
              { track: makeTrack('netease:perm_del_sql', 'netease', '永久删除曲SQL', '歌手S'), reasonText: '官方日推' },
              { track: makeTrack('netease:fresh_ok', 'netease', '全新推荐曲', '新鲜歌手'), reasonText: '官方日推' },
            ],
            searchTracks: async () => [],
            resolveStream: async (nid) => ({
              trackId: `netease:${nid}`,
              provider: 'netease',
              url: null,
              mimeType: null,
              playability: 'unavailable',
              reason: null,
              externalUrl: null,
            }),
          },
        }
      );
      const tombRes = await tombGateway.fetchDailyRecommendations({
        libraryTracks: [keeper],
        recentTrackIds: [],
        dateKey: '2026-12-12',
        seed: 0,
        limit: 10,
      });
      expect(tdb.getTrackById('netease:perm_del_sql')).toBeNull();
      expect(tombRes.items.some((x) => x.track.trackId === 'netease:perm_del_sql')).toBe(false);
      expect(tombRes.items.some((x) => x.track.trackId === 'netease:fresh_ok')).toBe(true);
    } finally {
      tdb.close();
    }
  });
});
