// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest';
import { LibraryDatabase } from '../../packages/library/src/database.js';
import { ProviderGateway } from '../../packages/providers/src/gateway.js';
import type { CredentialVaultPort, MusicProvider, ProviderCredential } from '../../packages/providers/src/types.js';
import type { ProviderAccountStatus, ProviderId, Track } from '../../packages/shared/src/types.js';
import {
  formatLoggedInFourPlatformsLabel,
  getLoggedInFourProviders,
} from '../../apps/renderer/src/utils/fourPlatformSearch.js';

function makeRawTrack(
  source: ProviderId,
  nativeId: string,
  title: string,
  artist = '测试歌手'
): Omit<Track, 'addedAt' | 'dedupeKey'> {
  return {
    trackId: `${source}:${nativeId}`,
    source,
    nativeId,
    filePath: null,
    contentFingerprint: null,
    title,
    artist,
    album: `${source}-album`,
    discNumber: 1,
    trackNumber: 1,
    durationMs: 210_000,
    audioSpec: { codec: 'FLAC', lossless: true },
    coverCacheKey: null,
    lyricRef: `provider:${source}:${nativeId}`,
    playability: 'playable',
    playabilityReason: null,
    externalUrl: `https://example.com/${source}/${nativeId}`,
    isFavorite: false,
    folderPath: null,
    providerMeta: {},
  };
}

function makeFakeProvider(
  id: ProviderId,
  results: Array<Omit<Track, 'addedAt' | 'dedupeKey'>>,
  calls: ProviderId[]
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
      calls.push(id);
      return results;
    },
    async resolveStream(nativeId) {
      return {
        trackId: `${id}:${nativeId}`,
        provider: id,
        url: `https://stream.example.com/${id}/${nativeId}.flac`,
        playability: 'playable',
        isTrial: false,
      };
    },
    async fetchLyrics() {
      return null;
    },
    getExternalTrackUrl(nativeId) {
      return `https://example.com/${id}/${nativeId}`;
    },
  };
}

const dummyVault: CredentialVaultPort = {
  async getCredential(provider: ProviderId): Promise<ProviderCredential | null> {
    return { provider, cookieHeader: `sid=${provider}_token`, updatedAt: new Date().toISOString() };
  },
  async saveCredential() {},
  async deleteCredential() {},
};

describe('M30 Search Isolation & Four-Platform Routing', () => {
  it('isolates online search cache tracks from 全部歌曲 until favorited or added to a playlist', () => {
    const db = new LibraryDatabase(':memory:');
    try {
      const libTrack = db.upsertTrack(makeRawTrack('netease', 'lib_1', '库内原曲'));
      const cachedTrack = db.upsertTrack(makeRawTrack('qq', 'search_1', '全网搜候选曲'), {
        inLibrary: false,
      });

      // Only libTrack appears in 全部歌曲 (listTracks), while cachedTrack is still playable/queueable by trackId!
      const listed = db.listTracks();
      expect(listed.tracks.map((t) => t.trackId)).toEqual([libTrack.trackId]);
      expect(db.getTrackById(cachedTrack.trackId)?.title).toBe('全网搜候选曲');

      const qSnap = db.setQueueTracks([cachedTrack.trackId], cachedTrack.trackId, 'manual');
      expect(qSnap.items).toHaveLength(1);
      expect(qSnap.items[0].trackId).toBe(cachedTrack.trackId);

      // Re-searching an existing library track with inLibrary: false NEVER downgrades it out of 全部歌曲!
      db.upsertTrack(makeRawTrack('netease', 'lib_1', '库内原曲'), { inLibrary: false });
      expect(db.listTracks().tracks.map((t) => t.trackId)).toEqual([libTrack.trackId]);

      // Favoriting a search-cached track automatically promotes it into 全部歌曲 & 我喜欢的
      const fav = db.toggleFavorite(cachedTrack.trackId);
      expect(fav?.isFavorite).toBe(true);
      expect(db.listTracks().tracks.map((t) => t.trackId).sort()).toEqual(
        [libTrack.trackId, cachedTrack.trackId].sort()
      );

      // Adding another search-cached track to a custom playlist also promotes it into 全部歌曲
      const cached2 = db.upsertTrack(makeRawTrack('kugou', 'search_2', '歌单加入候选'), {
        inLibrary: false,
      });
      expect(db.listTracks().tracks.some((t) => t.trackId === cached2.trackId)).toBe(false);
      const pl = db.createPlaylist({ name: '我的歌单' });
      db.addTracksToPlaylist(pl.playlistId, [cached2.trackId]);
      expect(db.listTracks().tracks.some((t) => t.trackId === cached2.trackId)).toBe(true);
      expect(db.getPlaylistTracks(pl.playlistId).map((t) => t.trackId)).toEqual([cached2.trackId]);
    } finally {
      db.close();
    }
  });

  it('ProviderGateway.search respects explicit logged-in providers, returns [] on empty list, interleaves results, and never pollutes 全部歌曲', async () => {
    const db = new LibraryDatabase(':memory:');
    try {
      const calls: ProviderId[] = [];
      const gateway = new ProviderGateway(dummyVault, db, {
        netease: makeFakeProvider(
          'netease',
          [makeRawTrack('netease', 'n1', '稻香 N1'), makeRawTrack('netease', 'n2', '稻香 N2')],
          calls
        ),
        kugou: makeFakeProvider('kugou', [makeRawTrack('kugou', 'k1', '稻香 K1')], calls),
        qq: makeFakeProvider(
          'qq',
          [makeRawTrack('qq', 'q1', '稻香 Q1'), makeRawTrack('qq', 'q2', '稻香 Q2')],
          calls
        ),
        qishui: makeFakeProvider('qishui', [makeRawTrack('qishui', 'qs1', '稻香 QS1')], calls),
      });

      // Explicit empty provider list returns [] and calls ZERO providers
      const emptyRes = await gateway.search('稻香', []);
      expect(emptyRes).toEqual([]);
      expect(calls).toEqual([]);

      // Explicit logged-in subset ['netease', 'qq'] calls ONLY those two and interleaves evenly
      const res = await gateway.search('稻香', ['netease', 'qq']);
      expect(calls.sort()).toEqual(['netease', 'qq']);
      expect(res.map((t) => t.trackId)).toEqual([
        'netease:n1',
        'qq:q1',
        'netease:n2',
        'qq:q2',
      ]);

      // Crucial: user's 全部歌曲 (db.listTracks()) remains completely unpolluted!
      expect(db.listTracks().tracks).toEqual([]);
      // Yet every returned track exists in DB for instant queue/stream resolution!
      expect(db.getTrackById('qq:q1')?.title).toBe('稻香 Q1');
    } finally {
      db.close();
    }
  });

  it('filters strictly to logged-in four major music platforms in canonical order', () => {
    const mk = (provider: ProviderId, loggedIn: boolean): ProviderAccountStatus => ({
      provider,
      loggedIn,
      accountEpoch: 1,
      userId: loggedIn ? `u_${provider}` : null,
      nickname: loggedIn ? `user_${provider}` : null,
      avatarUrl: null,
      isVip: false,
      vipLevel: 0,
      vipLabel: null,
      expiresAt: null,
      lastCheckedAt: new Date().toISOString(),
      lastError: null,
      desktopCapabilityNote: '',
    });

    const logged = getLoggedInFourProviders([
      mk('qishui', true),
      mk('navidrome', true),
      mk('kugou', false),
      mk('netease', true),
      mk('qq', false),
    ]);
    expect(logged).toEqual(['netease', 'qishui']);
    expect(formatLoggedInFourPlatformsLabel(logged)).toBe('网易云 / 汽水');
    expect(getLoggedInFourProviders([mk('navidrome', true), mk('netease', false)])).toEqual([]);
  });
});
