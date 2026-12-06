// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APP_SEMVER,
  APP_VERSION,
  computeEscapementStepCurve,
  groupTracksByArtist,
  normalizeArtistGroupKey,
  type ProviderId,
  type Track,
} from '@meloharbor/shared';
import { LibraryDatabase } from '@meloharbor/library';
import {
  ProviderGateway,
  findPlayableAlternatives,
  scoreAlternativeMatch,
  type CredentialVaultPort,
  type MusicProvider,
  type ProviderCredential,
  type ProviderPlaylistPayload,
} from '@meloharbor/providers';
import { compareSemVer } from '../../apps/desktop/src/updater-verify.js';
import { PARTICLE_AUDIO_CALM_PROFILE } from '../../apps/renderer/src/stage/SpatialParticleUniverse.js';
import { PlaybackClock } from '../../apps/renderer/src/audio/playbackClock.js';

function makeTrack(overrides: Partial<Track>): Track {
  return {
    trackId: overrides.trackId || 'trk_default',
    source: overrides.source || 'netease',
    nativeId: overrides.nativeId || 'native_default',
    filePath: overrides.filePath ?? null,
    contentFingerprint: null,
    dedupeKey: overrides.dedupeKey || 'k_default',
    title: overrides.title || '红色高跟鞋',
    artist: overrides.artist || '蔡健雅',
    album: overrides.album || '若你碰到他',
    discNumber: 1,
    trackNumber: 1,
    durationMs: overrides.durationMs ?? 206_000,
    audioSpec: overrides.audioSpec || {
      codec: 'MP3',
      bitrate: 320_000,
      sampleRate: 44100,
      bitDepth: 16,
      lossless: false,
    },
    coverCacheKey: null,
    lyricRef: null,
    playability: overrides.playability || 'playable',
    playabilityReason: overrides.playabilityReason ?? null,
    isFavorite: false,
    addedAt: new Date().toISOString(),
  };
}

describe('M13 v2.4.x — Non-VIP Trial Alternatives, Calmed Particles & Aurune Version Bump', () => {
  it('exposes Aurune Beta v2.5.2 / 2.5.2-beta.0 and sorts strictly newer than Beta v2.2.0..Beta v2.5.1', () => {
    expect(APP_VERSION).toBe('Beta v2.5.2');
    expect(APP_SEMVER).toBe('2.5.2-beta.0');
    expect(compareSemVer('2.2.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.3.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.3.1-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.3.2-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.4.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.5.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.5.1-beta.0', APP_SEMVER)).toBe(-1);
  });

  it('uses balanced moderate audio reactivity bounds for musical yet non-chaotic background particles', () => {
    expect(PARTICLE_AUDIO_CALM_PROFILE.bassGain).toBeGreaterThanOrEqual(0.75);
    expect(PARTICLE_AUDIO_CALM_PROFILE.bassGain).toBeLessThanOrEqual(1.0);
    expect(PARTICLE_AUDIO_CALM_PROFILE.maxPulseBass).toBeGreaterThanOrEqual(0.075);
    expect(PARTICLE_AUDIO_CALM_PROFILE.maxPulseBass).toBeLessThanOrEqual(0.12);
    expect(PARTICLE_AUDIO_CALM_PROFILE.flowBassBoost).toBeGreaterThanOrEqual(0.48);
    expect(PARTICLE_AUDIO_CALM_PROFILE.flowBassBoost).toBeLessThanOrEqual(0.75);
    expect(PARTICLE_AUDIO_CALM_PROFILE.bassAttack).toBeGreaterThanOrEqual(0.12);
    expect(PARTICLE_AUDIO_CALM_PROFILE.bassAttack).toBeLessThanOrEqual(0.20);
  });

  it('produces smooth mechanical escapement overshoot-and-recoil curve for clockwork gears', () => {
    expect(computeEscapementStepCurve(0)).toBe(0);
    expect(computeEscapementStepCurve(1)).toBe(1);
    // Smooth C1 launch near 0 (no abrupt vertical jump)
    expect(computeEscapementStepCurve(0.02)).toBeGreaterThan(0);
    expect(computeEscapementStepCurve(0.02)).toBeLessThan(0.08);
    // Overshoots slightly past 1.0 (~1.16) around u ≈ 0.27
    let peak = 0;
    let peakU = 0;
    let troughAfterPeak = 2;
    for (let i = 1; i < 100; i++) {
      const u = i / 100;
      const v = computeEscapementStepCurve(u);
      if (v > peak) {
        peak = v;
        peakU = u;
      }
      if (u > 0.4 && u < 0.7 && v < troughAfterPeak) {
        troughAfterPeak = v;
      }
    }
    expect(peak).toBeGreaterThan(1.08);
    expect(peak).toBeLessThan(1.24);
    expect(peakU).toBeGreaterThan(0.18);
    expect(peakU).toBeLessThan(0.38);
    // Elastic recoil back slightly below 1.0 before settling smoothly
    expect(troughAfterPeak).toBeLessThan(1.0);
    expect(troughAfterPeak).toBeGreaterThan(0.92);
    expect(Math.abs(computeEscapementStepCurve(0.95) - 1)).toBeLessThan(0.01);
  });

  it('keeps PlaybackClock strictly smooth across quantized audio frames while honoring pause & seek snaps', async () => {
    const clock = new PlaybackClock();
    clock.update(12.0, 200, true);
    await new Promise((r) => setTimeout(r, 22));
    // Repeated identical quantized audio.currentTime tick MUST NOT stall extrapolation
    clock.update(12.0, 200, true);
    const tAfterRepeat = clock.getTimeSec();
    expect(tAfterRepeat).toBeGreaterThan(12.012);

    // Explicit seek snap overrides immediately
    clock.update(45.5, 200, true, true);
    expect(clock.getTimeSec()).toBeGreaterThanOrEqual(45.5);
    expect(clock.getTimeSec()).toBeLessThan(45.6);

    // Pause snaps deterministically with zero drift
    clock.update(45.5, 200, false);
    await new Promise((r) => setTimeout(r, 15));
    expect(clock.getTimeSec()).toBe(45.5);
  });

  it('scores exact matches, live/acoustic versions, and same-artist tracks accurately', () => {
    const src = makeTrack({ title: '红色高跟鞋', artist: '蔡健雅', durationMs: 206_000 });
    const exact = makeTrack({ title: '红色高跟鞋', artist: '蔡健雅', source: 'qq', durationMs: 206_500 });
    const live = makeTrack({ title: '红色高跟鞋 (Live)', artist: '蔡健雅', source: 'netease', durationMs: 228_000 });
    const sameArtist = makeTrack({ title: '达尔文', artist: '蔡健雅', source: 'qq', durationMs: 240_000 });
    const unrelated = makeTrack({ title: '晴天', artist: '周杰伦', source: 'qq', durationMs: 269_000 });

    expect(scoreAlternativeMatch(src, exact).score).toBe(100);
    expect(scoreAlternativeMatch(src, live).score).toBeGreaterThanOrEqual(85);
    expect(scoreAlternativeMatch(src, sameArtist).score).toBeGreaterThanOrEqual(60);
    expect(scoreAlternativeMatch(src, unrelated).score).toBeLessThan(55);
  });

  it('finds verified full-length playable alternatives across local, VIP platforms, and free editions while filtering out trial/VIP-locked hits', async () => {
    const failedTrack = makeTrack({
      trackId: 'netease:vip_song_1',
      source: 'netease',
      nativeId: 'vip_song_1',
      title: '红色高跟鞋',
      artist: '蔡健雅',
      playability: 'trial_only',
    });

    const localLossless = makeTrack({
      trackId: 'local:flac_1',
      source: 'local',
      nativeId: 'flac_1',
      title: '红色高跟鞋',
      artist: '蔡健雅',
      filePath: 'C:\\Music\\红色高跟鞋.flac',
      audioSpec: { codec: 'FLAC', bitrate: 1_020_000, sampleRate: 44100, bitDepth: 16, lossless: true },
    });

    const persisted = new Map<string, Track>();
    const creds: Partial<Record<ProviderId, ProviderCredential>> = {
      netease: { provider: 'netease', cookieHeader: 'MUSIC_U=nonvip', updatedAt: new Date().toISOString() },
      qq: { provider: 'qq', cookieHeader: 'qqmusic_key=vip_user', updatedAt: new Date().toISOString() },
      kugou: { provider: 'kugou', cookieHeader: 'token=free_user', updatedAt: new Date().toISOString() },
    };

    const vault: CredentialVaultPort = {
      getCredential: async (id) => creds[id] ?? null,
      saveCredential: async () => {},
      deleteCredential: async () => {},
      clearSessionPartition: async () => {},
    };

    const makeMockProvider = (
      id: ProviderId,
      displayName: string,
      hits: Track[],
      resolver: (nativeId: string) => { url: string | null; playability: Track['playability']; isTrial: boolean }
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
        isVip: id === 'qq',
        vipLevel: id === 'qq' ? 3 : 0,
        vipLabel: id === 'qq' ? '绿钻会员' : null,
        expiresAt: null,
        lastCheckedAt: new Date().toISOString(),
        lastError: null,
        desktopCapabilityNote: '',
      }),
      fetchUserPlaylists: async () => [],
      searchTracks: async () => hits,
      resolveStream: async (nativeId) => {
        const r = resolver(nativeId);
        return {
          trackId: `${id}:${nativeId}`,
          provider: id,
          url: r.url,
          playability: r.playability,
          isTrial: r.isTrial,
          audioSpec: { codec: 'FLAC', lossless: id === 'qq' },
        };
      },
      fetchLyrics: async () => null,
      getExternalTrackUrl: (nid) => `https://example.com/${nid}`,
    });

    const qqProv = makeMockProvider(
      'qq',
      'QQ 音乐',
      [
        makeTrack({
          trackId: 'qq:qq_vip_full',
          source: 'qq',
          nativeId: 'qq_vip_full',
          title: '红色高跟鞋',
          artist: '蔡健雅',
          durationMs: 206_200,
        }),
      ],
      () => ({ url: 'https://stream.qq.test/full.flac', playability: 'playable', isTrial: false })
    );

    const kugouProv = makeMockProvider(
      'kugou',
      '酷狗音乐',
      [
        // This one is also VIP-trial only -> MUST be filtered out!
        makeTrack({
          trackId: 'kugou:kg_trial_only',
          source: 'kugou',
          nativeId: 'kg_trial_only',
          title: '红色高跟鞋',
          artist: '蔡健雅',
        }),
        // 35-second clip edition -> MUST be filtered out!
        makeTrack({
          trackId: 'kugou:kg_35s_clip',
          source: 'kugou',
          nativeId: 'kg_35s_clip',
          title: '红色高跟鞋 (35秒片段)',
          artist: '蔡健雅',
          durationMs: 35_000,
        }),
        // Free Live full version -> MUST be included!
        makeTrack({
          trackId: 'kugou:kg_live_free',
          source: 'kugou',
          nativeId: 'kg_live_free',
          title: '红色高跟鞋 (Live)',
          artist: '蔡健雅',
          durationMs: 224_000,
        }),
        // Duplicate same-provider Live edition -> MUST be deduplicated!
        makeTrack({
          trackId: 'kugou:kg_live_free_dup',
          source: 'kugou',
          nativeId: 'kg_live_free_dup',
          title: '红色高跟鞋 (Live)',
          artist: '蔡健雅',
          durationMs: 224_000,
        }),
      ],
      (nid) =>
        nid === 'kg_trial_only'
          ? { url: 'https://stream.kg.test/30s.mp3', playability: 'trial_only', isTrial: true }
          : { url: 'https://stream.kg.test/live-full.mp3', playability: 'playable', isTrial: false }
    );

    const neteaseProv = makeMockProvider(
      'netease',
      '网易云音乐',
      [failedTrack],
      () => ({ url: 'https://stream.163.test/trial.mp3', playability: 'trial_only', isTrial: true })
    );

    const providers = new Map<ProviderId, MusicProvider>([
      ['netease', neteaseProv],
      ['qq', qqProv],
      ['kugou', kugouProv],
    ]);

    const res = await findPlayableAlternatives({
      track: failedTrack,
      sourceProviderId: 'netease',
      authorizedProviders: ['netease', 'qq', 'kugou'],
      getProvider: (id) => providers.get(id),
      vault,
      listLibraryTracks: () => ({ tracks: [localLossless], total: 1 }),
      upsertTrack: (raw) => {
        const saved = { ...raw, addedAt: new Date().toISOString(), dedupeKey: raw.trackId };
        persisted.set(saved.trackId, saved);
        return saved;
      },
      isVipProvider: (id) => id === 'qq',
      priorityOrder: ['netease', 'kugou', 'qq', 'qishui'],
    });

    expect(res.candidates.length).toBe(3);
    // Ranked: 1) Local lossless exact -> 2) VIP QQ exact -> 3) Free KuGou Live full version
    expect(res.candidates[0].providerId).toBe('local');
    expect(res.candidates[0].badgeText).toBe('本地无损完整版');
    expect(res.candidates[1].providerId).toBe('qq');
    expect(res.candidates[1].badgeText).toBe('会员同曲完整版');
    expect(res.candidates[1].isVipSource).toBe(true);
    expect(res.candidates[2].providerId).toBe('kugou');
    expect(res.candidates[2].track.nativeId).toBe('kg_live_free');
    // Trial-only track MUST NEVER appear in recommendations!
    expect(res.candidates.some((c) => c.track.nativeId === 'kg_trial_only')).toBe(false);
    // Verified online tracks were persisted so one-click play works immediately
    expect(persisted.has('qq:qq_vip_full')).toBe(true);
    expect(persisted.has('kugou:kg_live_free')).toBe(true);
  });

  it('prunes remotely deleted NetEase playlists on sync while preserving local custom playlists, other providers & error safety', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-sync-prune-'));
    const db = new LibraryDatabase(path.join(tmpDir, 'library.sqlite'));
    try {
      let remotePlaylists: ProviderPlaylistPayload[] = [
        {
          playlist: {
            playlistId: 'netease_pl_keep',
            kind: 'provider_synced',
            provider: 'netease',
            providerPlaylistId: 'keep',
            name: '保留歌单',
            isPrivate: false,
            coverOverride: null,
          },
          tracks: [
            {
              trackId: 'netease:song_keep',
              source: 'netease',
              nativeId: 'song_keep',
              filePath: null,
              contentFingerprint: null,
              title: '保留曲目',
              artist: '测试歌手',
              album: '专辑A',
              discNumber: 1,
              trackNumber: 1,
              durationMs: 200_000,
              audioSpec: { codec: 'MP3', bitrate: 320_000, sampleRate: 44100, bitDepth: 16, lossless: false },
              coverCacheKey: null,
              lyricRef: null,
              playability: 'playable',
              playabilityReason: null,
              isFavorite: false,
            },
          ],
        },
        {
          playlist: {
            playlistId: 'netease_pl_deleted',
            kind: 'provider_synced',
            provider: 'netease',
            providerPlaylistId: 'deleted',
            name: '即将被删除的网易云歌单',
            isPrivate: false,
            coverOverride: null,
          },
          tracks: [
            {
              trackId: 'netease:song_orphan',
              source: 'netease',
              nativeId: 'song_orphan',
              filePath: null,
              contentFingerprint: null,
              title: '已删歌单里的独占曲目',
              artist: '测试歌手',
              album: '专辑B',
              discNumber: 1,
              trackNumber: 1,
              durationMs: 180_000,
              audioSpec: { codec: 'MP3', bitrate: 320_000, sampleRate: 44100, bitDepth: 16, lossless: false },
              coverCacheKey: null,
              lyricRef: null,
              playability: 'playable',
              playabilityReason: null,
              isFavorite: false,
            },
          ],
        },
      ];
      let simulateNetworkFailure = false;

      const vault: CredentialVaultPort = {
        getCredential: async (id) =>
          id === 'netease'
            ? { provider: 'netease', cookieHeader: 'MUSIC_U=ok', updatedAt: new Date().toISOString() }
            : null,
        saveCredential: async () => {},
        deleteCredential: async () => {},
        clearSessionPartition: async () => {},
      };

      const neteaseStub: MusicProvider = {
        id: 'netease',
        displayName: '网易云音乐',
        loginUrl: 'https://music.163.com',
        cookieDomains: [],
        authCookieNames: [],
        desktopCapabilityNote: '',
        checkAccount: async () => ({
          provider: 'netease',
          loggedIn: true,
          accountEpoch: 0,
          userId: 'u_999',
          nickname: '同步测试',
          avatarUrl: null,
          isVip: true,
          vipLevel: 1,
          vipLabel: '黑胶VIP',
          expiresAt: null,
          lastCheckedAt: new Date().toISOString(),
          lastError: null,
          desktopCapabilityNote: '',
        }),
        fetchUserPlaylists: async () => {
          if (simulateNetworkFailure) throw new Error('Simulated timeout');
          return remotePlaylists;
        },
        searchTracks: async () => [],
        resolveStream: async (nid) => ({
          trackId: `netease:${nid}`,
          provider: 'netease',
          url: null,
          playability: 'playable',
          isTrial: false,
        }),
        fetchLyrics: async () => null,
        getExternalTrackUrl: (nid) => `https://music.163.com/#/song?id=${nid}`,
      };

      // Seed 1 local custom playlist + 1 QQ synced playlist that MUST never be touched
      db.createPlaylist({ playlistId: 'pl_local_custom', name: '本地自建歌单', kind: 'custom', provider: 'local' });
      db.createPlaylist({ playlistId: 'qq_pl_other', name: 'QQ音乐歌单', kind: 'provider_synced', provider: 'qq' });

      const gateway = new ProviderGateway(
        vault,
        {
          getAccountEpoch: (p) => db.getAccountEpoch(p),
          bumpAccountEpoch: (p) => db.bumpAccountEpoch(p),
          getTrackById: (id) => db.getTrackById(id),
          upsertTrack: (t) => db.upsertTrack(t),
          createPlaylist: (args) => db.createPlaylist(args),
          replacePlaylistTracks: (pid, tids) => db.replacePlaylistTracks(pid, tids),
          pruneRemovedProviderPlaylists: (p, ids) => db.pruneRemovedProviderPlaylists(p, ids),
          purgeProviderData: (p) => db.purgeProviderData(p),
        },
        { netease: neteaseStub }
      );

      // Sync #1: both NetEase playlists imported
      const sync1 = await gateway.syncPlaylists('netease');
      expect(sync1.playlists).toHaveLength(2);
      expect(sync1.removedPlaylists).toBe(0);
      expect(db.listPlaylists().some((p) => p.playlistId === 'netease_pl_deleted')).toBe(true);
      expect(db.getTrackById('netease:song_orphan')).not.toBeNull();

      // User deletes `netease_pl_deleted` in NetEase app -> Sync #2 MUST prune it!
      remotePlaylists = [remotePlaylists[0]];
      const sync2 = await gateway.syncPlaylists('netease');
      expect(sync2.playlists).toHaveLength(1);
      expect(sync2.removedPlaylists).toBe(1);
      const idsAfterSync2 = db.listPlaylists().map((p) => p.playlistId);
      expect(idsAfterSync2).toContain('netease_pl_keep');
      expect(idsAfterSync2).not.toContain('netease_pl_deleted');
      expect(idsAfterSync2).toContain('pl_local_custom');
      expect(idsAfterSync2).toContain('qq_pl_other');
      expect(db.getTrackById('netease:song_orphan')).toBeNull();
      expect(db.getTrackById('netease:song_keep')).not.toBeNull();

      // Sync #3 network error MUST NOT wipe existing synced playlists!
      simulateNetworkFailure = true;
      await expect(gateway.syncPlaylists('netease')).rejects.toThrow('Simulated timeout');
      expect(db.listPlaylists().some((p) => p.playlistId === 'netease_pl_keep')).toBe(true);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('merges duplicate artist spelling variants such as G.E.M.邓紫棋 and G.E.M. 邓紫棋 into a single group', () => {
    expect(normalizeArtistGroupKey('G.E.M.邓紫棋')).toBe(normalizeArtistGroupKey('G.E.M. 邓紫棋'));
    expect(normalizeArtistGroupKey('en (王翊恩)')).toBe(normalizeArtistGroupKey('en（王翊恩）'));
    const tracks: Track[] = [
      ...Array.from({ length: 29 }, (_, i) =>
        makeTrack({ trackId: `gem_a_${i}`, title: `歌A${i}`, artist: 'G.E.M.邓紫棋' })
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        makeTrack({ trackId: `gem_b_${i}`, title: `歌B${i}`, artist: 'G.E.M. 邓紫棋' })
      ),
      makeTrack({ trackId: 'en_1', title: '嚣张', artist: 'en (王翊恩)' }),
      makeTrack({ trackId: 'en_2', title: '暗示分离', artist: 'en（王翊恩）' }),
    ];
    const groups = groupTracksByArtist(tracks);
    expect(groups).toHaveLength(2);
    expect(groups[0].artist).toBe('G.E.M.邓紫棋');
    expect(groups[0].count).toBe(33);
    expect(groups[1].count).toBe(2);
  });
});
