// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { WebBridge } from '@meloharbor/web-bridge';
import { AndroidBridge } from '@meloharbor/android-bridge';
import {
  APP_SEMVER,
  APP_VERSION,
  DEFAULT_VIP_AUTO_PLAY_DELAY_SEC,
  DEFAULT_VIP_AUTO_PLAY_MIN_SIMILARITY,
  DEFAULT_VIP_NO_MATCH_SKIP_DELAY_SEC,
  DEFAULT_VISUAL_SETTINGS,
  LYRIC_FONT_CATALOG,
  analyzeTrackRhythmAndEmotion,
  computeAdaptiveMusicMotion,
  computeEscapementStepCurve,
  groupTracksByArtist,
  normalizeArtistGroupKey,
  resolveLyricFontCss,
  resolveVipCrossSourceModConfig,
  selectAutoPlayAlternativeCandidate,
  validateAuruneModManifest,
  type MeloModItem,
  type PlayableAlternativeCandidate,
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
import { MeloModManager } from '../../apps/desktop/src/melomod-loader.js';
import { PARTICLE_AUDIO_CALM_PROFILE } from '../../apps/renderer/src/stage/SpatialParticleUniverse.js';
import { PlaybackClock } from '../../apps/renderer/src/audio/playbackClock.js';
import {
  STEM_PRESET_GAINS,
  SpectralStemSeparatorKernel,
  decodeAuruneVocalNetInt8,
} from '../../apps/renderer/src/audio/StemMixerWorklet.js';
import { AURUNE_VOCAL_NET_CONFIG } from '../../apps/renderer/src/audio/auruneVocalNetWeights.js';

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
  it('exposes Aurune Beta v3.4.8 / 3.4.8-beta.0 and sorts strictly newer than Beta v2.2.0..Beta v3.4.7', () => {
    expect(APP_VERSION).toBe('Beta v3.4.8');
    expect(APP_SEMVER).toBe('3.4.8-beta.0');
    expect(compareSemVer('3.4.6-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.4.7-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.4.5-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.4.4-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.4.3-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.4.2-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.4.1-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.4.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.3.8-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.3.7-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.3.6-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.3.5-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.3.4-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.3.3-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.3.2-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.3.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.2.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('3.1.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.2.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.3.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.3.1-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.3.2-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.4.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.5.0-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.5.1-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.5.2-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.5.3-beta.0', APP_SEMVER)).toBe(-1);
    expect(compareSemVer('2.6.0-beta.0', APP_SEMVER)).toBe(-1);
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

  it('defaults appearance theme to Black-Gold (#e6c37a) and applies theme color immediately without waiting for next track', () => {
    expect(DEFAULT_VISUAL_SETTINGS.themeAccent).toBe('#e6c37a');
    expect(DEFAULT_VISUAL_SETTINGS.aiThemeEnabled).toBe(false);
    expect(DEFAULT_VISUAL_SETTINGS.adaptiveCoverAccent).toBe(false);

    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const storeSrc = readModularSource(repoRoot, 'apps/renderer/src/stores/usePlayerStore.ts');
    const panelSrc = readModularSource(repoRoot, 'apps/renderer/src/components/ScenePanel.tsx');
    const dockSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/components/StageControlDock.tsx'), 'utf8');
    const layeredSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/stage/LayeredStageHost.tsx'), 'utf8');
    const silkSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/stage/AmbientSilkShader.tsx'), 'utf8');
    const universeSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/stage/SpatialParticleUniverse.tsx'), 'utf8');

    // 1. Store auto-disables AI/cover dynamic accent overrides & optimistically applies themeAccent in 0ms
    expect(storeSrc).toContain('normalizedPatch.themeAccent !== undefined');
    expect(storeSrc).toContain('normalizedPatch.aiThemeEnabled = false');
    expect(storeSrc).toContain('normalizedPatch.adaptiveCoverAccent = false');

    // 2. ScenePanel presets, color picker & restore-default all clear aiThemeEnabled/adaptiveCoverAccent and restore #e6c37a
    expect(panelSrc).toContain('theme-restore-default-btn');
    expect(panelSrc).toContain('theme-dynamic-override-banner');
    expect(panelSrc).toContain("themeAccent: '#e6c37a'");
    expect(panelSrc).toContain('aiThemeEnabled: false');
    expect(panelSrc).toContain('adaptiveCoverAccent: false');

    // 3. StageControlDock「自定义」must NOT silently turn on adaptiveCoverAccent: true, and「默认」must restore Black-Gold
    expect(dockSrc).not.toContain('updateVisualSettings({ aiThemeEnabled: false, adaptiveCoverAccent: true })');
    expect(dockSrc).toContain("openScenePanel('theme')");
    expect(dockSrc).toContain("themeAccent: '#e6c37a'");

    // 4. LayeredStageHost, AmbientSilkShader & SpatialParticleUniverse react immediately to themeAccent (not waiting for next track!)
    expect(layeredSrc).toContain('buildEditorialPaletteFromHex(themeAccent)');
    expect(silkSrc).toContain('buildSilkPaletteFromAccent(themeAccent)');
    expect(universeSrc).toContain('${propsRef.current.themeAccent}');
  });

  it('supports lyric font selector, black drop shadow, toolbar particle toggle, and audio stutter/silence safeguards', () => {
    expect(LYRIC_FONT_CATALOG.length).toBeGreaterThanOrEqual(7);
    expect(DEFAULT_VISUAL_SETTINGS.lyricFontFamily).toBe('system_sans');
    expect(resolveLyricFontCss('kaiti_calligraphy')).toContain('KaiTi');
    expect(resolveLyricFontCss('editorial_serif')).toContain('Songti');
    expect(resolveLyricFontCss('unknown_font' as never)).toBe(LYRIC_FONT_CATALOG[0].cssFamily);

    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const canvasesSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/stage/spatial/canvases.ts'), 'utf8');
    const lyricStageSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/lyrics/LyricStage.tsx'), 'utf8');
    const panelSrc = readModularSource(repoRoot, 'apps/renderer/src/components/ScenePanel.tsx');
    const audioSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/audio/AudioCraftEngine.ts'), 'utf8');
    const masterFxSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/audio/MasterEffectsDsp.ts'), 'utf8');
    const mainSrc = readModularSource(repoRoot, 'apps/desktop/src/main.ts');

    // Grounded black shadow under 3D lyrics & custom font family wiring
    expect(canvasesSrc).toContain("ctx.shadowColor = 'rgba(0, 0, 0, 0.86)'");
    expect(canvasesSrc).toContain('ctx.shadowOffsetY = 5');
    expect(canvasesSrc).toContain('params.fontFamilyCss');

    // One-click particle toggle button in the floating stage toolbar & lyric font UI in ScenePanel
    expect(lyricStageSrc).toContain('data-testid="stage-particles-toggle-btn"');
    expect(panelSrc).toContain('LYRIC_FONT_CATALOG');
    expect(panelSrc).toContain('lyric-font-');

    // Audio stutter & silence safeguards: Android deep-buffer 'playback' hint + dry bypass + 80ms desktop buffer + stall watchdog, AudioWorklet fail-safe, universal media CORS
    expect(audioSrc).toContain("latencyHint: 'playback'");
    expect(audioSrc).toContain('latencyHint: 0.08');
    expect(audioSrc).toContain('syncAndroidDryBypass');
    expect(audioSrc).toContain('scheduleStallRecovery');
    expect(audioSrc).toContain('ctx.onstatechange');
    expect(masterFxSrc).toContain('node.onprocessorerror');
    expect(mainSrc).toContain("details.resourceType === 'media'");

    // Custom backdrop live adjustment controls & high-contrast TideEditorial outline watermark
    const backdropSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/stage/StageBackdrop.tsx'), 'utf8');
    const tideSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/stage/modes/TideEditorialMode.tsx'), 'utf8');
    expect(DEFAULT_VISUAL_SETTINGS.backdropBrightness).toBe(1.0);
    expect(DEFAULT_VISUAL_SETTINGS.backdropBlur).toBe(0);
    expect(panelSrc).toContain('custom-backdrop-adjust-panel');
    expect(panelSrc).toContain('backdrop-brightness-slider');
    expect(panelSrc).toContain('backdrop-blur-slider');
    expect(backdropSrc).toContain('custom-backdrop-layer');
    expect(backdropSrc).toContain('backdropBrightness');
    expect(lyricStageSrc).toContain('stage-adjust-backdrop-btn');
    expect(tideSrc).toContain("p.transparentBg ? 'rgba(0, 0, 0, 0.44)' : 'rgba(0, 0, 0, 0.26)'");

    // Rhythm & emotion adaptive particle/animation pace (enabled by default)
    expect(DEFAULT_VISUAL_SETTINGS.rhythmEmotionMotionEnabled).toBe(true);
    const sereneBallad = computeAdaptiveMusicMotion({
      bpm: 66,
      energy: 0.22,
      brightness: 0.35,
      moodTags: ['静谧', '舒缓'],
      isChorus: false,
      playing: true,
    });
    const upbeatChorus = computeAdaptiveMusicMotion({
      bpm: 136,
      energy: 0.85,
      brightness: 0.78,
      moodTags: ['燃', '动感'],
      isChorus: true,
      playing: true,
    });
    expect(sereneBallad.emotionKind).toBe('serene');
    expect(upbeatChorus.emotionKind).toBe('euphoric');
    expect(sereneBallad.motionScale).toBeLessThan(0.75);
    expect(upbeatChorus.motionScale).toBeGreaterThan(1.35);
    expect(upbeatChorus.pulseScale).toBeGreaterThan(sereneBallad.pulseScale);
    expect(panelSrc).toContain('settings-rhythm-emotion-toggle');
    expect(backdropSrc).toContain('computeAdaptiveMusicMotion');

    // Live-scrub transparent 3D stage peek when dragging glass / custom backdrop / 3D stage sliders
    expect(panelSrc).toContain('scene-live-scrub-pill');
    expect(panelSrc).toContain("scrubLabelProps('glassOpacity', true)");
    expect(panelSrc).toContain("scrubLabelProps('backdropBlur')");
    expect(panelSrc).toContain("scrubLabelProps('stageLyricSize')");
    expect(backdropSrc).toContain('!sceneLiveScrubbing');
    expect(backdropSrc).toContain("page === 'stage' || sceneLiveScrubbing");

    // Deep anti-stutter guarantees: true pull-graph DSP disconnect, debounced slider SQLite persistence,
    // pointer-dirty raycast gating, converged color buffer skips, and zero heavy per-frame Canvas2D shadowBlur
    const binauralSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/audio/BinauralSpatialEngine.ts'), 'utf8');
    const chamberSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/audio/AcousticChamberDsp.ts'), 'utf8');
    const soundscapeSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/audio/SoundscapeMixer.ts'), 'utf8');
    const storeSrc = readModularSource(repoRoot, 'apps/renderer/src/stores/usePlayerStore.ts');
    const universeSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/stage/SpatialParticleUniverse.tsx'), 'utf8');
    const echoSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/stage/modes/EchoScrollMode.tsx'), 'utf8');

    expect(masterFxSrc).toContain('syncFxGraphConnections');
    expect(masterFxSrc).toContain('disconnectActiveFxCore');
    expect(masterFxSrc).toContain('this.fxBusGain.disconnect(this.output)');
    expect(binauralSrc).toContain('this.wetGain.disconnect(this.output)');
    expect(chamberSrc).toContain('this.wetBusGain.disconnect(this.output)');
    expect(soundscapeSrc).toContain('this.wetGain.disconnect(this.musicOutput)');

    expect(storeSrc).toContain('SETTINGS_PERSIST_DEBOUNCE_MS');
    expect(storeSrc).toContain('flushPendingVisualPersist');
    expect(storeSrc).toContain('flushPendingAudioPersist');

    expect(universeSrc).toContain('let pointerDirty = false;');
    expect(universeSrc).toContain('let colorLerpActive = false;');
    expect(universeSrc).toContain('Math.min(raw, 1.75)');
    expect(tideSrc).not.toContain('ctx.shadowBlur = 14');
    expect(tideSrc).not.toContain('ctx.shadowBlur = 16');
    expect(echoSrc).not.toContain('ctx.filter = `blur(');
  });

  it('sorts Wrapped & ListeningSummary Top 5 strictly by playCount DESC, analyzes rhythm/emotion before playback, and keeps particles clean/uncluttered', () => {
    // 1. Wrapped & ListeningSummary Top 5 must sort by playCount DESC (tie-break listenedMs DESC)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-wrapped-sort-'));
    const db = new LibraryDatabase(path.join(tmpDir, 'library.sqlite'));
    try {
      const makeT = (id: string, title: string) => ({
        trackId: id,
        source: 'local' as const,
        nativeId: id,
        filePath: null,
        contentFingerprint: null,
        title,
        artist: 'Test Artist',
        album: 'Test Album',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 240_000,
        audioSpec: { codec: 'FLAC', bitrate: 900_000, sampleRate: 44100, bitDepth: 16, lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable' as const,
        playabilityReason: null,
        isFavorite: false,
      });
      db.upsertTrack(makeT('t_10', '十次循环曲'));
      db.upsertTrack(makeT('t_9', '九次循环曲'));
      db.upsertTrack(makeT('t_2_long', '两次超长曲'));
      db.upsertTrack(makeT('t_7', '七次循环曲'));

      for (let i = 0; i < 10; i++) db.recordPlayHistory('t_10', 'startide', 15_000); // 10 plays, 150s
      for (let i = 0; i < 9; i++) db.recordPlayHistory('t_9', 'startide', 20_000); // 9 plays, 180s
      for (let i = 0; i < 2; i++) db.recordPlayHistory('t_2_long', 'startide', 500_000); // 2 plays, 1000s!
      for (let i = 0; i < 7; i++) db.recordPlayHistory('t_7', 'startide', 18_000); // 7 plays, 126s

      const wrapped = db.getHarborWrappedSummary('month');
      expect(wrapped.topTracks.map((t) => t.playCount)).toEqual([10, 9, 7, 2]);
      expect(wrapped.topTracks[0].trackId).toBe('t_10');

      const summary = db.getListeningSummary();
      expect(summary.topTracks.map((t) => t.playCount)).toEqual([10, 9, 7, 2]);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // 2. Pre-playback Rhythm & Emotion Analyzer distinguishes slow serene ballad vs fast energetic track via lyrics cadence + mood
    const slowBalladVerdict = analyzeTrackRhythmAndEmotion({
      track: { trackId: 'b1', title: '晚安月光', artist: '歌手A', album: '静谧夜色', durationMs: 260_000 },
      lyrics: {
        source: 'local_lrc',
        offsetMs: 0,
        lines: [
          { startMs: 0, endMs: 6200, text: '月光轻柔洒落湖面' },
          { startMs: 6200, endMs: 12800, text: '微风安眠静谧星河' },
          { startMs: 12800, endMs: 19400, text: '晚安今夜温柔陪伴' },
          { startMs: 19400, endMs: 26000, text: '钢琴安静缓缓流淌' },
          { startMs: 26000, endMs: 32500, text: '清风轻柔吹过梦乡' },
        ],
      },
      playing: true,
    });
    const upbeatRockVerdict = analyzeTrackRhythmAndEmotion({
      track: { trackId: 'r1', title: '热血燃情电音派对', artist: '歌手B', album: '狂欢霓虹', durationMs: 200_000 },
      lyrics: {
        source: 'local_lrc',
        offsetMs: 0,
        lines: [
          { startMs: 0, endMs: 2100, text: '加速奔跑跟着鼓点心跳狂欢节奏爆发' },
          { startMs: 2100, endMs: 4200, text: '燃起火焰霓虹派对动感摇滚全场炸裂' },
          { startMs: 4200, endMs: 6300, text: '飞翔青春无畏热血电音一起跃动疯狂' },
          { startMs: 6300, endMs: 8400, text: '高能节拍澎湃热浪奔向自由光芒四射' },
          { startMs: 8400, endMs: 10500, text: '心跳加速全力冲刺热血沸腾永不停歇' },
        ],
      },
      playing: true,
    });
    expect(slowBalladVerdict.source).toBe('lyrics_cadence');
    expect(upbeatRockVerdict.source).toBe('lyrics_cadence');
    expect(slowBalladVerdict.bpmUsed).toBeLessThan(88);
    expect(upbeatRockVerdict.bpmUsed).toBeGreaterThan(118);
    expect(upbeatRockVerdict.motionScale).toBeGreaterThan(slowBalladVerdict.motionScale * 1.45);
    expect(upbeatRockVerdict.pulseScale).toBeGreaterThan(slowBalladVerdict.pulseScale * 1.25);

    // 3. Pre-play analysis executes BEFORE audioEngine.loadAndPlay & particle field uses curated sparse coherent shaders
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const storeSrc = readModularSource(repoRoot, 'apps/renderer/src/stores/usePlayerStore.ts');
    const universeSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/stage/SpatialParticleUniverse.tsx'), 'utf8');
    const shadersSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/stage/spatial/shaders.ts'), 'utf8');
    const lyricStageSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/lyrics/LyricStage.tsx'), 'utf8');

    const verdictPos = storeSrc.indexOf('const prePlayVerdict = analyzeTrackRhythmAndEmotion(');
    const loadPlayPos = storeSrc.search(/const engineEpoch = await (?:rt\.)?audioEngine\.loadAndPlay\(/);
    expect(verdictPos).toBeGreaterThan(0);
    expect(loadPlayPos).toBeGreaterThan(verdictPos);
    expect(lyricStageSrc).toContain('stage-rhythm-verdict-pill');

    expect(universeSrc).toContain("qualityTier === 'ultra' ? 2600 : qualityTier === 'balanced' ? 1750 : 950");
    expect(universeSrc).toContain("qualityTier === 'ultra' ? 320 : qualityTier === 'balanced' ? 210 : 120");
    expect(shadersSrc).toContain('uniform float uRhythmPhase;');
    expect(shadersSrc).toContain('uniform float uSwayAmp;');
    expect(shadersSrc).toContain('uniform float uOverlayDim;');

    // 4. TideEditorial outline watermark style supports both current (`contrast_outline`) & original (`classic_subtle`) + `hidden` in Settings
    const tideSrc2 = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/stage/modes/TideEditorialMode.tsx'), 'utf8');
    const panelSrc2 = readModularSource(repoRoot, 'apps/renderer/src/components/ScenePanel.tsx');
    expect(DEFAULT_VISUAL_SETTINGS.editorialWatermarkStyle).toBe('contrast_outline');
    expect(tideSrc2).toContain("watermarkStyle === 'classic_subtle'");
    expect(tideSrc2).toContain("watermarkStyle !== 'hidden'");
    expect(panelSrc2).toContain('watermark-style-');
    expect(panelSrc2).toContain("'contrast_outline'");
    expect(panelSrc2).toContain("'classic_subtle'");

    // 5. Duplicate bottom stage toolbar AI button removed (only top-bar AI 副驾 kept)
    const appSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/App.tsx'), 'utf8');
    expect(lyricStageSrc).not.toContain('setAiDrawerOpen');
    expect(appSrc).toContain('setAiDrawerOpen(!aiDrawerOpen)');

    // 6. Silky play/pause audio fade-in/out, Global Unified iPhone Liquid Glass 4.0, adjustable PlayerBar width, and 4-in-1 stage tools menu
    const audioEngineSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/audio/AudioCraftEngine.ts'), 'utf8');
    const glassSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/glass/MeloGlass.tsx'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/styles/global.css'), 'utf8');
    const playerBarSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/components/PlayerBar.tsx'), 'utf8');
    const dirSrc = fs.readFileSync(path.join(repoRoot, 'apps/renderer/src/components/StageSongDirectory.tsx'), 'utf8');
    expect(audioEngineSrc).toContain('playPauseFadeGain');
    expect(audioEngineSrc).toContain('pausingFadeOut');
    expect(audioEngineSrc).toContain('export const PLAY_FADE_IN_SEC = 0.48');
    expect(audioEngineSrc).toContain('export const PAUSE_FADE_OUT_SEC = 0.46');
    expect(audioEngineSrc).toContain('export const TRACK_START_FADE_IN_SEC = 0.34');
    expect(audioEngineSrc).toContain('!deck.audio.paused && !deck.audio.ended && !this.pausingFadeOut');
    expect(audioEngineSrc).toContain('!this.pausingFadeOut &&');
    expect(glassSrc).toContain('melo-glass-meniscus');
    expect(glassSrc).toContain('melo-glass-rim');
    expect(cssSrc).toContain('.melo-glass-meniscus');
    expect(cssSrc).toContain('.melo-glass-rim');
    expect(cssSrc).toContain('.mh-liquid-surface');
    expect(cssSrc).toContain('.mh-liquid-popover');
    expect(lyricStageSrc).toContain('mh-liquid-surface');
    expect(lyricStageSrc).toContain('stage-tools-menu-btn');
    expect(lyricStageSrc).toContain('stage-tools-popover');
    expect(lyricStageSrc).not.toContain('stage-toolbar-directory-btn');
    expect(dirSrc).toContain('mh-liquid-surface');
    expect(appSrc).toContain('mh-liquid-surface');
    expect(DEFAULT_VISUAL_SETTINGS.playerBarWidthPct).toBe(82);
    expect(playerBarSrc).toContain('playerBarWidthPct');
    expect(panelSrc2).toContain('playerbar-width-slider');
    expect(panelSrc2).toContain('stream-quality-');
    expect(panelSrc2).not.toContain('如动态歌词 PV 导出、跨源试听检索等');
    const removedStudioTag = '\u9752\u5c9b\u842c\u89c6\u5de5\u574a';
    expect(fs.readFileSync(path.join(repoRoot, 'NOTICE'), 'utf8')).not.toContain(removedStudioTag);
    expect(fs.readFileSync(path.join(repoRoot, 'DISCLAIMER.md'), 'utf8')).not.toContain(removedStudioTag);
    expect(panelSrc2).not.toContain(removedStudioTag);
  });

  it('STFT SpectralStemSeparatorKernel delivers deep KTV vocal cancellation (>=18dB), crisp Pure Vocal isolation (>=18dB accompaniment rejection), and unity pass-through', () => {
    const sr = 48000;
    const total = sr * 1; // 1 second
    const inL = new Float32Array(total);
    const inR = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      // Centered sub-bass (65Hz) + centered vocal (440Hz, 2200Hz, 5800Hz sibilant)
      const sub = 0.22 * Math.sin(2 * Math.PI * 65 * t);
      const vox =
        0.18 * Math.sin(2 * Math.PI * 440 * t) +
        0.14 * Math.sin(2 * Math.PI * 2200 * t) +
        0.10 * Math.sin(2 * Math.PI * 5800 * t);
      // Stereo panned guitars (880Hz Left, 1320Hz Right)
      const gtrL = 0.20 * Math.sin(2 * Math.PI * 880 * t);
      const gtrR = 0.20 * Math.sin(2 * Math.PI * 1320 * t);
      inL[i] = sub + vox + gtrL;
      inR[i] = sub + vox + gtrR;
    }

    const measureToneDb = (buf: Float32Array, freqHz: number, startIdx: number): number => {
      let cSum = 0;
      let sSum = 0;
      const n = buf.length - startIdx;
      const w = (2 * Math.PI * freqHz) / sr;
      for (let i = startIdx; i < buf.length; i++) {
        cSum += buf[i] * Math.cos(w * i);
        sSum += buf[i] * Math.sin(w * i);
      }
      const amp = (2 / n) * Math.hypot(cSum, sSum);
      return 20 * Math.log10(Math.max(1e-9, amp));
    };

    const run = (gains: typeof STEM_PRESET_GAINS.original) => {
      const kernel = new SpectralStemSeparatorKernel(sr);
      kernel.gains = { ...gains };
      const outL = new Float32Array(total);
      const outR = new Float32Array(total);
      for (let off = 0; off < total; off += 128) {
        kernel.processBlock(
          inL.subarray(off, off + 128),
          inR.subarray(off, off + 128),
          outL.subarray(off, off + 128),
          outR.subarray(off, off + 128)
        );
      }
      return { outL, outR };
    };

    const settle = 8192;
    const orig = run(STEM_PRESET_GAINS.original);
    const ktv = run(STEM_PRESET_GAINS.ktv);
    const voxOnly = run(STEM_PRESET_GAINS.vocals_only);

    // 1. Unity pass-through preserves every tone within ±0.2 dB
    expect(Math.abs(measureToneDb(orig.outL, 440, settle) - measureToneDb(inL, 440, settle))).toBeLessThan(0.2);
    expect(Math.abs(measureToneDb(orig.outL, 880, settle) - measureToneDb(inL, 880, settle))).toBeLessThan(0.2);

    // 2. KTV vocal removal: centered vocal (440Hz, 2200Hz, AND 5800Hz consonant!) suppressed by >= 18 dB,
    //    while 65Hz sub-bass and stereo guitars (880Hz L / 1320Hz R) stay punchy & intact!
    expect(measureToneDb(inL, 440, settle) - measureToneDb(ktv.outL, 440, settle)).toBeGreaterThan(18);
    expect(measureToneDb(inL, 2200, settle) - measureToneDb(ktv.outL, 2200, settle)).toBeGreaterThan(18);
    expect(measureToneDb(inL, 5800, settle) - measureToneDb(ktv.outL, 5800, settle)).toBeGreaterThan(18);
    expect(Math.abs(measureToneDb(ktv.outL, 65, settle) - measureToneDb(inL, 65, settle))).toBeLessThan(2.5);
    expect(Math.abs(measureToneDb(ktv.outL, 880, settle) - measureToneDb(inL, 880, settle))).toBeLessThan(3.0);
    expect(Math.abs(measureToneDb(ktv.outR, 1320, settle) - measureToneDb(inR, 1320, settle))).toBeLessThan(3.0);

    // 3. Pure Vocals: centered vocal (440Hz + 2200Hz + 5800Hz air!) stays clear,
    //    while stereo guitars (880Hz L, 1320Hz R) & 65Hz sub-bass are rejected by >= 18 dB!
    expect(measureToneDb(voxOnly.outL, 440, settle)).toBeGreaterThan(measureToneDb(inL, 440, settle) - 1.5);
    expect(measureToneDb(voxOnly.outL, 2200, settle)).toBeGreaterThan(measureToneDb(inL, 2200, settle) - 1.5);
    expect(measureToneDb(voxOnly.outL, 5800, settle)).toBeGreaterThan(measureToneDb(inL, 5800, settle) - 2.0);
    expect(measureToneDb(inL, 880, settle) - measureToneDb(voxOnly.outL, 880, settle)).toBeGreaterThan(18);
    expect(measureToneDb(inR, 1320, settle) - measureToneDb(voxOnly.outR, 1320, settle)).toBeGreaterThan(18);
    expect(measureToneDb(inL, 65, settle) - measureToneDb(voxOnly.outL, 65, settle)).toBeGreaterThan(18);
  });

  it('AuruneVocalNet-v2 RTX 4070 Int8 neural weights load cleanly and suppress centered-piano bleed + stereo vocal reverb tail', () => {
    expect(AURUNE_VOCAL_NET_CONFIG.version).toBe('AuruneVocalNet-v2-RTX4070');
    expect(AURUNE_VOCAL_NET_CONFIG.valVocalSdrDb).toBeGreaterThan(5.0);
    expect(AURUNE_VOCAL_NET_CONFIG.valKtvAccSdrDb).toBeGreaterThan(12.0);
    const weights = decodeAuruneVocalNetInt8();
    expect(weights.length).toBe(106176);

    // Real-world Mandopop ballad test:
    // Segment 1 (0..1.0s): Centered singing voice (260Hz formant harmonics + 5.5Hz vibrato) + stereo hall reverb tail
    // Segment 2 (1.0..2.0s): Vocal pause — ONLY centered percussive piano chord (C4-E4-G4-C5, L==R!)
    const sr = 48000;
    const total = sr * 2;
    const inL = new Float32Array(total);
    const inR = new Float32Array(total);
    const voxDry = new Float32Array(total);
    let phase = 0;
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      const f0 = 260 * (1 + 0.02 * Math.sin(2 * Math.PI * 5.5 * t));
      phase += (2 * Math.PI * f0) / sr;
      const singing = t < 0.95 ? 1 : 0;
      let v = 0;
      for (let h = 1; h <= 12; h++) {
        const fh = f0 * h;
        const g1 = Math.exp(-0.5 * ((fh - 700) / 220) ** 2);
        const g2 = Math.exp(-0.5 * ((fh - 1800) / 360) ** 2) * 0.8;
        v += ((0.14 + g1 + g2) / Math.pow(h, 0.72)) * Math.sin(phase * h);
      }
      voxDry[i] = singing * v * 0.14;
    }
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      const revL = (i >= 1150 ? voxDry[i - 1150] * 0.32 : 0) - (i >= 2420 ? voxDry[i - 2420] * 0.22 : 0);
      const revR = -(i >= 1390 ? voxDry[i - 1390] * 0.30 : 0) + (i >= 2810 ? voxDry[i - 2810] * 0.21 : 0);
      // Centered percussive piano chord in second half (no singing!)
      let piano = 0;
      if (t >= 1.0) {
        const lt = (t - 1.0) % 0.45;
        const env = (1 - Math.exp(-lt / 0.005)) * Math.exp(-lt / 0.22);
        for (const f of [261.6, 329.6, 392.0, 523.2]) {
          piano += 0.08 * Math.sin(2 * Math.PI * f * t) + 0.03 * Math.sin(2 * Math.PI * f * 2.002 * t);
        }
        piano *= env;
      }
      inL[i] = voxDry[i] + revL + piano;
      inR[i] = voxDry[i] + revR + piano;
    }

    const rms = (buf: Float32Array, a: number, b: number) => {
      let s = 0;
      for (let i = a; i < b; i++) s += buf[i] * buf[i];
      return Math.sqrt(s / Math.max(1, b - a));
    };

    const run = (gains: typeof STEM_PRESET_GAINS.original) => {
      const k = new SpectralStemSeparatorKernel(sr);
      k.gains = { ...gains };
      const outL = new Float32Array(total);
      const outR = new Float32Array(total);
      for (let off = 0; off < total; off += 128) {
        k.processBlock(
          inL.subarray(off, off + 128),
          inR.subarray(off, off + 128),
          outL.subarray(off, off + 128),
          outR.subarray(off, off + 128)
        );
      }
      return { outL, outR };
    };

    const ktv = run(STEM_PRESET_GAINS.ktv);
    const voxOnly = run(STEM_PRESET_GAINS.vocals_only);

    // KTV deeply removes singing voice + stereo vocal reverb during singing segment (0.2s..0.9s)
    const inVoxRms = rms(inL, Math.floor(sr * 0.2), Math.floor(sr * 0.9));
    const ktvVoxRms = rms(ktv.outL, Math.floor(sr * 0.2), Math.floor(sr * 0.9));
    const ktvSuppressionDb = 20 * Math.log10((inVoxRms + 1e-9) / (ktvVoxRms + 1e-9));
    expect(ktvSuppressionDb).toBeGreaterThan(14);

    // Pure Vocals keeps singing voice strong while suppressing centered piano-only segment (1.2s..1.9s) significantly!
    const isoVoxRms = rms(voxOnly.outL, Math.floor(sr * 0.2), Math.floor(sr * 0.9));
    const inPianoRms = rms(inL, Math.floor(sr * 1.2), Math.floor(sr * 1.9));
    const isoPianoRms = rms(voxOnly.outL, Math.floor(sr * 1.2), Math.floor(sr * 1.9));
    expect(isoVoxRms).toBeGreaterThan(inVoxRms * 0.72);
    expect(isoPianoRms).toBeLessThan(inPianoRms * 0.55);
  });

  it('vip-cross-source-fallback Mod: auto-selects highest-similarity candidate (>=95%) with 5s idle countdown & honors Mod config/safe-mode', () => {
    expect(DEFAULT_VIP_AUTO_PLAY_MIN_SIMILARITY).toBe(95);
    expect(DEFAULT_VIP_AUTO_PLAY_DELAY_SEC).toBe(5);

    const makeCand = (
      id: string,
      matchScore: number,
      opts?: Partial<PlayableAlternativeCandidate>
    ): PlayableAlternativeCandidate => ({
      track: makeTrack({
        trackId: id,
        source: opts?.providerId === 'local' ? 'local' : (opts?.providerId ?? 'qq'),
        nativeId: id,
        audioSpec: opts?.audioSpec ?? {
          codec: 'MP3',
          bitrate: 320_000,
          sampleRate: 44100,
          bitDepth: 16,
          lossless: false,
        },
      }),
      providerId: opts?.providerId ?? 'qq',
      providerName: opts?.providerName ?? 'QQ 音乐',
      matchKind: opts?.matchKind ?? 'exact_vip',
      matchScore,
      badgeText: opts?.badgeText ?? '会员同曲完整版',
      reason: opts?.reason ?? '完整可播',
      streamUrl: opts?.streamUrl ?? `https://stream.test/${id}.mp3`,
      isVipSource: opts?.isVipSource ?? true,
      audioSpec: opts?.audioSpec,
    });

    // 1. Below 95% (94%, 92%, 84%) -> MUST NOT auto-play!
    expect(
      selectAutoPlayAlternativeCandidate([
        makeCand('c_94', 94),
        makeCand('c_92', 92),
        makeCand('c_84', 84),
      ])
    ).toBeNull();

    // 2. Exact boundary 95% -> triggers auto-play!
    const boundaryPick = selectAutoPlayAlternativeCandidate([
      makeCand('c_92', 92),
      makeCand('c_95', 95),
    ]);
    expect(boundaryPick?.track.trackId).toBe('c_95');

    // 3. Strictly picks HIGHEST similarity (99% beats 96% even if 96% is local lossless!)
    const highestPick = selectAutoPlayAlternativeCandidate([
      makeCand('local_96', 96, {
        providerId: 'local',
        matchKind: 'exact_local',
        isVipSource: false,
        audioSpec: { codec: 'FLAC', bitrate: 1_000_000, sampleRate: 44100, bitDepth: 16, lossless: true },
      }),
      makeCand('qq_99', 99, { providerId: 'qq', isVipSource: true }),
      makeCand('kg_97', 97, { providerId: 'kugou', isVipSource: false }),
    ]);
    expect(highestPick?.track.trackId).toBe('qq_99');

    // 4. Tied at highest similarity (100%): honors preferLocalLossless tie-breaker cleanly
    const tiedCandidates = [
      makeCand('qq_100', 100, { providerId: 'qq', isVipSource: true }),
      makeCand('local_flac_100', 100, {
        providerId: 'local',
        matchKind: 'exact_local',
        isVipSource: false,
        audioSpec: { codec: 'FLAC', bitrate: 1_000_000, sampleRate: 44100, bitDepth: 16, lossless: true },
      }),
    ];
    expect(
      selectAutoPlayAlternativeCandidate(tiedCandidates, { preferLocalLossless: true })?.track.trackId
    ).toBe('local_flac_100');
    expect(
      selectAutoPlayAlternativeCandidate(tiedCandidates, { preferLocalLossless: false })?.track.trackId
    ).toBe('qq_100');

    // 5. scoreAlternativeMatch awards >=95% for cross-platform artist-alias studio matches,
    //    while strictly rejecting Live / Mandarin / Female / Piano / Demo / 0.8x / 1-letter-artist false positives (<95%)
    const src = makeTrack({ title: '红色高跟鞋', artist: '蔡健雅', durationMs: 206_000 });
    const aliasStudio = makeTrack({
      title: '红色高跟鞋',
      artist: '蔡健雅 / Tanya Chua',
      source: 'qq',
      durationMs: 206_500,
    });
    const liveVariant = makeTrack({
      title: '红色高跟鞋 (Live)',
      artist: '蔡健雅',
      source: 'kugou',
      durationMs: 207_000,
    });
    const mandarinEdition = makeTrack({
      title: '红色高跟鞋 (国语版)',
      artist: '蔡健雅',
      source: 'qq',
      durationMs: 206_200,
    });
    const femaleEdition = makeTrack({
      title: '红色高跟鞋 (女生版)',
      artist: '蔡健雅',
      source: 'qq',
      durationMs: 206_200,
    });
    const pianoEdition = makeTrack({
      title: '红色高跟鞋 (钢琴版)',
      artist: '蔡健雅',
      source: 'qq',
      durationMs: 206_200,
    });
    const demoEdition = makeTrack({
      title: '红色高跟鞋 (Demo)',
      artist: '蔡健雅',
      source: 'qq',
      durationMs: 206_200,
    });
    const slowedEdition = makeTrack({
      title: '红色高跟鞋 (0.8x)',
      artist: '蔡健雅',
      source: 'qq',
      durationMs: 206_200,
    });
    const englishSrc = makeTrack({ title: 'Stay', artist: 'The Kid LAROI / Justin Bieber', durationMs: 141_000 });
    const oneLetterArtist = makeTrack({ title: 'Stay', artist: 'A', source: 'qq', durationMs: 141_000 });

    expect(scoreAlternativeMatch(src, aliasStudio).score).toBeGreaterThanOrEqual(95);
    expect(scoreAlternativeMatch(src, liveVariant).score).toBeLessThan(95);
    expect(scoreAlternativeMatch(src, mandarinEdition).score).toBeLessThan(95);
    expect(scoreAlternativeMatch(src, femaleEdition).score).toBeLessThan(95);
    expect(scoreAlternativeMatch(src, pianoEdition).score).toBeLessThan(95);
    expect(scoreAlternativeMatch(src, demoEdition).score).toBeLessThan(95);
    expect(scoreAlternativeMatch(src, slowedEdition).score).toBeLessThan(95);
    expect(scoreAlternativeMatch(englishSrc, oneLetterArtist).score).toBeLessThan(95);

    // 6. resolveVipCrossSourceModConfig: defaults for v1.0.0 manifest, respects overrides, disabled & Safe Mode
    const legacyV1Mod: MeloModItem = {
      id: 'vip-cross-source-fallback',
      enabled: true,
      installedAt: new Date().toISOString(),
      sourceFileName: 'aurune-mod-vip-cross-source.melomod.json',
      stageModeId: 'mod:vip-cross-source-fallback',
      manifest: validateAuruneModManifest({
        schemaVersion: 1,
        id: 'vip-cross-source-fallback',
        name: 'VIP 试听跨源替代检索',
        version: '1.0.0',
        author: 'Aurune External Mod',
        kind: 'feature_mod',
        capabilities: ['vip_cross_source_fallback'],
        config: { autoPromptOnTrial: true, preferLocalLossless: true },
      }).manifest!,
    };
    const defaultCfg = resolveVipCrossSourceModConfig([legacyV1Mod], false);
    expect(defaultCfg.active).toBe(true);
    expect(defaultCfg.autoPlayHighSimilarity).toBe(true);
    expect(defaultCfg.autoPlayMinSimilarity).toBe(95);
    expect(defaultCfg.autoPlayDelaySec).toBe(5);

    // Safe Mode or disabled Mod turns it off immediately
    expect(resolveVipCrossSourceModConfig([legacyV1Mod], true).active).toBe(false);
    expect(resolveVipCrossSourceModConfig([{ ...legacyV1Mod, enabled: false }], false).active).toBe(false);

    // Custom Mod config & v1 settingsSchema validation (v1.1.0 external manifest)
    const v11ManifestObj = {
      schemaVersion: 1,
      id: 'vip-cross-source-fallback',
      name: 'VIP 试听跨源替代检索',
      version: '1.1.0',
      author: 'Aurune External Mod',
      kind: 'feature_mod',
      capabilities: ['vip_cross_source_fallback'],
      config: {
        autoPromptOnTrial: true,
        preferLocalLossless: false,
        autoPlayHighSimilarity: false,
        autoPlayMinSimilarity: 97,
        autoPlayDelaySec: 8,
      },
      settingsSchema: [
        { key: 'autoPlayHighSimilarity', label: '高相似度自动播放', type: 'boolean', defaultValue: true },
        { key: 'autoPlayMinSimilarity', label: '最低相似度', type: 'number', defaultValue: 95, min: 80, max: 100 },
        { key: 'autoPlayDelaySec', label: '等待秒数', type: 'number', defaultValue: 5, min: 1, max: 30 },
      ],
    };
    const v11Validated = validateAuruneModManifest(v11ManifestObj);
    expect(v11Validated.valid).toBe(true);
    expect(v11Validated.manifest?.settingsSchema?.length).toBe(3);
    const customCfg = resolveVipCrossSourceModConfig(
      [{ ...legacyV1Mod, manifest: v11Validated.manifest! }],
      false
    );
    expect(customCfg.autoPlayHighSimilarity).toBe(false);
    expect(customCfg.autoPlayMinSimilarity).toBe(97);
    expect(customCfg.autoPlayDelaySec).toBe(8);
    expect(customCfg.preferLocalLossless).toBe(false);

    // 7. Real MeloModManager v1.0.0 -> v1.1.0 upgrade + backend updateConfig min/max clamping + reload persistence
    const tmpModDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-vip-mod-upgrade-'));
    try {
      const mgr = new MeloModManager(tmpModDir, { envForcedSafeMode: false });
      const r1 = mgr.importFromObject({
        schemaVersion: 1,
        id: 'vip-cross-source-fallback',
        name: 'VIP 试听跨源替代检索',
        version: '1.0.0',
        author: 'Aurune External Mod',
        kind: 'feature_mod',
        capabilities: ['vip_cross_source_fallback'],
        config: { autoPromptOnTrial: true, preferLocalLossless: false },
      });
      expect(r1.ok).toBe(true);
      const r2 = mgr.importFromObject({
        ...v11ManifestObj,
        config: {
          autoPromptOnTrial: true,
          preferLocalLossless: true,
          autoPlayHighSimilarity: true,
          autoPlayMinSimilarity: 95,
          autoPlayDelaySec: 5,
        },
      });
      expect(r2.ok).toBe(true);
      expect(r2.mod?.manifest.version).toBe('1.1.0');
      expect(r2.mod?.manifest.settingsSchema?.length).toBe(3);
      // Preserves user's prior preferLocalLossless=false across v1.0.0 -> v1.1.0 upgrade while adding new defaults!
      expect(r2.mod?.manifest.config?.preferLocalLossless).toBe(false);
      expect(r2.mod?.manifest.config?.autoPlayMinSimilarity).toBe(95);
      expect(r2.mod?.manifest.config?.autoPlayDelaySec).toBe(5);

      // Out-of-range IPC config patch MUST be clamped on disk!
      const clampedRes = mgr.updateConfig('vip-cross-source-fallback', {
        autoPlayMinSimilarity: 999,
        autoPlayDelaySec: -10,
      });
      expect(clampedRes.ok).toBe(true);
      expect(clampedRes.mod?.manifest.config?.autoPlayMinSimilarity).toBe(100);
      expect(clampedRes.mod?.manifest.config?.autoPlayDelaySec).toBe(1);

      // Survives fresh MeloModManager reload from disk!
      const mgrReloaded = new MeloModManager(tmpModDir, { envForcedSafeMode: false });
      const reloadedList = mgrReloaded.list();
      const reloadedCfg = resolveVipCrossSourceModConfig(reloadedList.mods, reloadedList.safeMode);
      expect(reloadedCfg.active).toBe(true);
      expect(reloadedCfg.autoPlayMinSimilarity).toBe(100);
      expect(reloadedCfg.autoPlayDelaySec).toBe(1);
    } finally {
      fs.rmSync(tmpModDir, { recursive: true, force: true });
    }

    // 8. Store & Modal wiring guards (zero-shift button suspend, stale request seq guard, auto-skip race guard)
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const storeSrc = readModularSource(repoRoot, 'apps/renderer/src/stores/usePlayerStore.ts');
    const modalSrc = fs.readFileSync(
      path.join(repoRoot, 'apps/renderer/src/components/VipTrialAlternativeModal.tsx'),
      'utf8'
    );
    expect(storeSrc).toContain('selectAutoPlayAlternativeCandidate(');
    expect(storeSrc).toContain('suspendVipAlternativeAutoPlayTimer:');
    expect(storeSrc).toContain('cancelVipAlternativeAutoPlay:');
    expect(storeSrc).toContain('triggeredByAutoPlay: true');
    expect(storeSrc).toContain('(st.vipTrialPrompt.autoPlay || st.vipTrialPrompt.autoPlayCancelledReason)');
    expect(storeSrc).toMatch(/const myReqSeq = \+\+(?:rt\.)?pendingPlayRequestSeq;/);
    expect(modalSrc).toContain('data-testid="vip-modal-autoplay-bar"');
    expect(modalSrc).toContain('data-testid="vip-modal-autoplay-now-btn"');
    expect(modalSrc).toContain('data-testid="vip-modal-cancel-autoplay-btn"');
    expect(modalSrc).toContain('data-testid="vip-modal-autoplay-cancelled"');
    expect(modalSrc).toContain('suspendVipAlternativeAutoPlayTimer();');
    expect(modalSrc).toContain('onPointerDownCapture={handleModalPointerDownCapture}');
    expect(modalSrc).toContain('onWheel={handleModalUserInteraction}');

    // 9. Round-14 regression guards: VIP fallback preserves playbackSource/trackHints and cancels stale timers across logout/clear/switch
    expect(storeSrc).toContain('playbackSource: nextPlaybackSource,');
    expect(storeSrc).toContain('playbackSource: playbackSource ?? { kind: \'unified\' },');
    expect(storeSrc).toContain('const mergedHints = trackHints && trackHints.length > 0 ? [candidate.track, ...trackHints] : [candidate.track];');
    expect(storeSrc).toContain('if (get().vipTrialPrompt && get().vipTrialPrompt!.track.trackId !== startTrackId)');
    expect(storeSrc).toContain('if (st.vipTrialPrompt && st.vipTrialPrompt.track.trackId !== track.trackId)');
  });

  it('vip-cross-source-fallback Mod v1.2.0: takes over no-copyright/no-source tracks, skips after 5s idle when no >=95% match, and reverts cleanly when disabled', async () => {
    expect(DEFAULT_VIP_NO_MATCH_SKIP_DELAY_SEC).toBe(5);

    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const externalModPath = path.resolve(
      repoRoot,
      '../Aurune-External-Mods/aurune-mod-vip-cross-source.melomod.json'
    );
    // Prefer local sibling external Mod file when present, else use exact self-contained v1.2.0 fixture for Linux/GitHub Actions CI
    const rawExternalMod = fs.existsSync(externalModPath)
      ? JSON.parse(fs.readFileSync(externalModPath, 'utf8'))
      : {
          schemaVersion: 1,
          id: 'vip-cross-source-fallback',
          name: '跨源替代检索（VIP / 无版权 / 无音源）',
          version: '1.2.0',
          author: 'Aurune External Mod',
          description:
            '可选外置功能 Mod：自动接管 VIP 试听、无版权、无音源或播流失败曲目，跨源检索替代版本；存在 ≥95% 匹配则 5 秒无操作自动播放，无则 5 秒无操作自动切下一首。',
          kind: 'feature_mod',
          capabilities: ['vip_cross_source_fallback'],
          badgeText: '跨源接管',
          config: {
            autoPromptOnTrial: true,
            takeoverUnplayable: true,
            preferLocalLossless: true,
            autoPlayHighSimilarity: true,
            autoPlayMinSimilarity: 95,
            autoPlayDelaySec: 5,
            autoSkipOnNoMatch: true,
            autoSkipDelaySec: 5,
          },
          settingsSchema: [
            { key: 'takeoverUnplayable', label: '接管无版权 / 无音源曲目', type: 'boolean', defaultValue: true },
            { key: 'autoPlayHighSimilarity', label: '高相似度自动播放', type: 'boolean', defaultValue: true },
            { key: 'autoPlayMinSimilarity', label: '自动播放最低相似度 (%)', type: 'number', defaultValue: 95, min: 80, max: 100, step: 1 },
            { key: 'autoPlayDelaySec', label: '高匹配无操作等待 (秒)', type: 'number', defaultValue: 5, min: 1, max: 30, step: 1 },
            { key: 'autoSkipOnNoMatch', label: '无高匹配时自动切下一首', type: 'boolean', defaultValue: true },
            { key: 'autoSkipDelaySec', label: '无高匹配无操作等待 (秒)', type: 'number', defaultValue: 5, min: 1, max: 30, step: 1 },
            { key: 'preferLocalLossless', label: '同相似度优先本地无损', type: 'boolean', defaultValue: true },
          ],
        };
    const validatedExternal = validateAuruneModManifest(rawExternalMod);
    expect(validatedExternal.valid).toBe(true);
    expect(validatedExternal.manifest?.id).toBe('vip-cross-source-fallback');
    expect(validatedExternal.manifest?.version).toBe('1.2.0');
    expect(validatedExternal.manifest?.settingsSchema?.length).toBe(7);

    const externalModItem: MeloModItem = {
      id: validatedExternal.manifest!.id,
      enabled: true,
      installedAt: new Date().toISOString(),
      sourceFileName: 'aurune-mod-vip-cross-source.melomod.json',
      stageModeId: 'mod:vip-cross-source-fallback',
      manifest: validatedExternal.manifest!,
    };

    // 1. Enabled v1.2.0 external Mod resolves full takeover + 95%/5s auto-play + 5s no-match auto-skip
    const activeCfg = resolveVipCrossSourceModConfig([externalModItem], false);
    expect(activeCfg.active).toBe(true);
    expect(activeCfg.takeoverUnplayable).toBe(true);
    expect(activeCfg.autoPlayHighSimilarity).toBe(true);
    expect(activeCfg.autoPlayMinSimilarity).toBe(95);
    expect(activeCfg.autoPlayDelaySec).toBe(5);
    expect(activeCfg.autoSkipOnNoMatch).toBe(true);
    expect(activeCfg.autoSkipDelaySec).toBe(5);

    // 2. Disabled or Safe Mode completely turns off takeover & auto-skip override
    const disabledCfg = resolveVipCrossSourceModConfig([{ ...externalModItem, enabled: false }], false);
    expect(disabledCfg.active).toBe(false);
    expect(disabledCfg.takeoverUnplayable).toBe(false);
    expect(disabledCfg.autoSkipOnNoMatch).toBe(false);
    const safeCfg = resolveVipCrossSourceModConfig([externalModItem], true);
    expect(safeCfg.active).toBe(false);
    expect(safeCfg.takeoverUnplayable).toBe(false);
    expect(safeCfg.autoSkipOnNoMatch).toBe(false);

    // 3. Real MeloModManager v1.1.0 -> v1.2.0 upgrade preserves existing overrides & clamps autoSkipDelaySec
    const tmpModDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-vip-mod-v12-'));
    try {
      const mgr = new MeloModManager(tmpModDir, { envForcedSafeMode: false });
      expect(
        mgr.importFromObject({
          schemaVersion: 1,
          id: 'vip-cross-source-fallback',
          name: 'VIP 试听跨源替代检索',
          version: '1.1.0',
          author: 'Aurune External Mod',
          kind: 'feature_mod',
          capabilities: ['vip_cross_source_fallback'],
          config: {
            autoPromptOnTrial: true,
            preferLocalLossless: false,
            autoPlayHighSimilarity: true,
            autoPlayMinSimilarity: 96,
            autoPlayDelaySec: 6,
          },
        }).ok
      ).toBe(true);

      const upgraded = mgr.importFromObject(rawExternalMod);
      expect(upgraded.ok).toBe(true);
      expect(upgraded.mod?.manifest.version).toBe('1.2.0');
      // Preserves user's v1.1.0 customizations while adding v1.2.0 defaults!
      expect(upgraded.mod?.manifest.config?.preferLocalLossless).toBe(false);
      expect(upgraded.mod?.manifest.config?.autoPlayMinSimilarity).toBe(96);
      expect(upgraded.mod?.manifest.config?.takeoverUnplayable).toBe(true);
      expect(upgraded.mod?.manifest.config?.autoSkipOnNoMatch).toBe(true);
      expect(upgraded.mod?.manifest.config?.autoSkipDelaySec).toBe(5);

      // Out-of-range autoSkipDelaySec clamped cleanly to [1, 30]
      const patched = mgr.updateConfig('vip-cross-source-fallback', { autoSkipDelaySec: 99 });
      expect(patched.ok).toBe(true);
      expect(patched.mod?.manifest.config?.autoSkipDelaySec).toBe(30);
    } finally {
      fs.rmSync(tmpModDir, { recursive: true, force: true });
    }

    // 4. Broken local track uses '本地曲库' as sourceProviderName and searches online full playable counterparts
    const brokenLocal = makeTrack({
      trackId: 'local:missing_file_1',
      source: 'local',
      nativeId: 'missing_file_1',
      title: '晴天',
      artist: '周杰伦',
      filePath: 'C:\\Missing\\晴天.flac',
      durationMs: 269_000,
    });
    const vault: CredentialVaultPort = {
      getCredential: async (id) =>
        id === 'qq' ? { provider: 'qq', cookieHeader: 'qqmusic_key=vip', updatedAt: new Date().toISOString() } : null,
      saveCredential: async () => {},
      deleteCredential: async () => {},
      clearSessionPartition: async () => {},
    };
    const qqMock: MusicProvider = {
      id: 'qq',
      displayName: 'QQ 音乐',
      loginUrl: 'https://y.qq.com',
      cookieDomains: [],
      authCookieNames: [],
      desktopCapabilityNote: '',
      checkAccount: async () => ({
        provider: 'qq',
        loggedIn: true,
        accountEpoch: 1,
        userId: 'u1',
        nickname: 'vip',
        avatarUrl: null,
        isVip: true,
        vipLevel: 3,
        vipLabel: '绿钻',
        expiresAt: null,
        lastCheckedAt: new Date().toISOString(),
        lastError: null,
        desktopCapabilityNote: '',
      }),
      fetchUserPlaylists: async () => [],
      searchTracks: async () => [
        makeTrack({
          trackId: 'qq:qingtian_full',
          source: 'qq',
          nativeId: 'qingtian_full',
          title: '晴天',
          artist: '周杰伦',
          durationMs: 269_200,
        }),
      ],
      resolveStream: async (nid) => ({
        trackId: `qq:${nid}`,
        provider: 'qq',
        url: 'https://stream.qq.test/qingtian.flac',
        playability: 'playable',
        isTrial: false,
        audioSpec: { codec: 'FLAC', lossless: true },
      }),
      fetchLyrics: async () => null,
      getExternalTrackUrl: (nid) => `https://y.qq.com/${nid}`,
    };
    const localAltRes = await findPlayableAlternatives({
      track: brokenLocal,
      sourceProviderId: 'qq',
      authorizedProviders: ['qq'],
      getProvider: (id) => (id === 'qq' ? qqMock : undefined),
      vault,
      upsertTrack: (raw) => ({ ...raw, addedAt: new Date().toISOString(), dedupeKey: raw.trackId }),
      isVipProvider: (id) => id === 'qq',
      priorityOrder: ['qq'],
    });
    expect(localAltRes.sourceProviderName).toBe('本地曲库');
    expect(localAltRes.candidates.length).toBe(1);
    expect(localAltRes.candidates[0].matchScore).toBeGreaterThanOrEqual(95);

    // 5. Store & Modal wiring guards for full unplayable takeover, 5s no-match skip, pendingListPlay skip, loop guard & interaction cancel
    const storeSrc = readModularSource(repoRoot, 'apps/renderer/src/stores/usePlayerStore.ts');
    const modalSrc = fs.readFileSync(
      path.join(repoRoot, 'apps/renderer/src/components/VipTrialAlternativeModal.tsx'),
      'utf8'
    );
    expect(storeSrc).toContain('const hitGeneralUnplayable =');
    expect(storeSrc).toContain('vipModCfg.takeoverUnplayable');
    expect(storeSrc).toContain('tryModTakeoverUnplayable(');
    expect(storeSrc).toContain('skipUnplayableTakeover: true');
    expect(storeSrc).toContain("source: 'mod_no_match'");
    expect(storeSrc).toContain('delayMsOverride: cfgNow.autoSkipDelaySec * 1000');
    expect(storeSrc).toContain('pickNextTrackFromPendingList(');
    expect(storeSrc).toContain('executeSkipAfterPrompt(');
    expect(storeSrc).toContain('suspendPendingAutoSkipTimer:');
    expect(modalSrc).toContain('无版权 / 无可用音源 · 跨源替代检索');
    expect(modalSrc).toContain('data-testid="vip-modal-autoskip-cancelled"');
    expect(modalSrc).toContain('suspendPendingAutoSkipTimer();');
    expect(modalSrc).toContain("cancelAutoSkip('user_interaction')");

    // 6. Adversarial multi-perspective audit guards (7 bugs locked down):
    // (a) Backend queueSetCurrent sync before inserting alternative 'next' so broken song is never re-hit
    expect(storeSrc).toContain('await window.meloharbor.queueSetCurrent(anchorQueueItemId).catch(() => {});');
    // (b) Live Mod disable / Safe Mode / autoSkipOnNoMatch toggle immediately cancels mod_no_match countdown & timeout re-checks config
    expect(storeSrc).toContain("if (!cfgNow.active || !cfgNow.autoSkipOnNoMatch)");
    expect(storeSrc).toContain("if (get().pendingAutoSkip?.source === 'mod_no_match')");
    // (c) Pre-flight & Phase-2 resolvePlayableUrl catches thrown network/IPC errors into Mod takeover / skip cleanly
    expect(storeSrc).toContain("reason: err instanceof Error && err.message ? err.message : '音源解析失败或网络异常'");
    // (d) Missing local files are never preloaded onto Deck B standby
    expect(storeSrc).toContain("nextTrack.playability === 'missing_file'");
    // (e) Frame-0 countdown display clamped to delayMs so stale nowMs never flashes >5s
    expect(modalSrc).toContain('Math.min(autoPlay.delayMs, Math.max(0, autoPlay.expiresAtMs - nowMs))');
    expect(modalSrc).toContain('Math.min(pendingAutoSkip.delayMs, Math.max(0, pendingAutoSkip.expiresAtMs - nowMs))');
    // (f) Web PWA bridge searches local & Navidrome playable alternatives instead of returning hardcoded empty stub
    const webBridgeSrc = fs.readFileSync(
      path.join(repoRoot, 'packages/web-bridge/src/web-bridge.ts'),
      'utf8'
    );
    expect(webBridgeSrc).toContain('buildCrossPlatformMergeKey(cand) === srcMergeKey');

    // 7. Round-2 orthogonal audit: Desktop/Android strict Mod isolation + SMTC sync + LIVE behavioral execution
    const mainSrc = readModularSource(repoRoot, 'apps/desktop/src/main.ts');
    expect(mainSrc).toContain('skipSilentFallback: !hasVipMod || Boolean(options?.skipSilentFallback)');
    expect(storeSrc).toContain('const syncPausedTrackOverlays = (');
    expect(storeSrc).toContain('syncPausedTrackOverlays(track, estDurSec);');

    // (a) Live behavioral execution of WebBridge.providerFindPlayableAlternatives
    const failedWebTrack = makeTrack({
      trackId: 'netease:no_copyright_1',
      source: 'netease',
      nativeId: 'no_copyright_1',
      title: '晴天',
      artist: '周杰伦',
      durationMs: 269_000,
      playability: 'unavailable',
    });
    const localFlacTrack = makeTrack({
      trackId: 'local:qingtian_flac',
      source: 'local',
      nativeId: 'qingtian_flac',
      title: '晴天',
      artist: '周杰伦',
      filePath: 'web-blob://qingtian.flac',
      durationMs: 269_300,
      audioSpec: { codec: 'FLAC', bitrate: 1_000_000, sampleRate: 44100, bitDepth: 16, lossless: true },
    });
    const localLiveTrack = makeTrack({
      trackId: 'local:qingtian_live',
      source: 'local',
      nativeId: 'qingtian_live',
      title: '晴天 (Live)',
      artist: '周杰伦',
      filePath: 'web-blob://qingtian-live.mp3',
      durationMs: 270_000,
    });
    const navTrack = makeTrack({
      trackId: 'navidrome:qingtian_nas',
      source: 'navidrome',
      nativeId: 'qingtian_nas',
      title: '晴天',
      artist: '周杰伦',
      durationMs: 269_100,
      audioSpec: { codec: 'FLAC', bitrate: 900_000, sampleRate: 44100, bitDepth: 16, lossless: true },
    });

    let webModActive = false;
    let navCfg: { serverUrl: string; username: string; password: string } | null = null;
    const mockWebSelf = {
      ensureReady: async () => {},
      hasActiveModCapability: async () => webModActive,
      db: {
        getTrackById: async (id: string) => (id === failedWebTrack.trackId ? failedWebTrack : null),
        listTracks: async () => ({ tracks: [failedWebTrack, localFlacTrack, localLiveTrack, navTrack], total: 4 }),
        getNavidromeConfig: async () => navCfg,
      },
    };

    // Mod OFF -> empty candidates & zero searched sources
    const webResOff = await WebBridge.prototype.providerFindPlayableAlternatives.call(
      mockWebSelf as unknown as WebBridge,
      failedWebTrack.trackId
    );
    expect(webResOff.candidates).toEqual([]);
    expect(webResOff.searchedSources).toEqual([]);

    // Mod ON + Navidrome disconnected -> finds local FLAC (100%) & local Live (86%), excludes disconnected Navidrome!
    webModActive = true;
    const webResLocalOnly = await WebBridge.prototype.providerFindPlayableAlternatives.call(
      mockWebSelf as unknown as WebBridge,
      failedWebTrack.trackId
    );
    expect(webResLocalOnly.sourceProviderName).toBe('网易云音乐');
    expect(webResLocalOnly.searchedSources).toEqual(['本地曲库']);
    expect(webResLocalOnly.candidates.map((c) => c.track.trackId)).toEqual([
      'local:qingtian_flac',
      'local:qingtian_live',
    ]);
    expect(webResLocalOnly.candidates[0].matchScore).toBe(100);
    expect(webResLocalOnly.candidates[1].matchScore).toBeLessThan(95);

    // Mod ON + Navidrome connected -> includes both local FLAC and Navidrome NAS track
    navCfg = { serverUrl: 'https://nas.example.com', username: 'u', password: 'p' };
    const webResWithNas = await WebBridge.prototype.providerFindPlayableAlternatives.call(
      mockWebSelf as unknown as WebBridge,
      failedWebTrack.trackId
    );
    expect(webResWithNas.searchedSources).toEqual(['本地曲库', 'Navidrome NAS']);
    expect(webResWithNas.candidates.some((c) => c.providerId === 'navidrome')).toBe(true);

    // (b) Live behavioral execution of AndroidBridge.providerResolveStream Mod isolation & quality forwarding
    const resolveStreamSpy = vi.fn(async () => ({
      trackId: failedWebTrack.trackId,
      provider: 'netease' as const,
      url: null,
      playability: 'unavailable' as const,
      isTrial: false,
    }));
    let androidModActive = false;
    const mockAndroidSelf = {
      ensureReady: async () => {},
      hasActiveModCapability: async () => androidModActive,
      providerGateway: { resolveStream: resolveStreamSpy },
      providerStore: { flush: async () => {} },
      wrapRemoteAudioStreamUrl: async (u: string) => u,
      db: {
        getTrackById: async () => failedWebTrack,
        getSettings: async () => ({
          desktop: { preferredLocalLossless: true, crossSourceFallbackEnabled: true },
          audio: { streamQuality: 'high' },
        }),
      },
    };

    // Mod OFF (even with crossSourceFallbackEnabled=true in DB) -> crossSourceFallback MUST be false!
    await AndroidBridge.prototype.providerResolveStream.call(
      mockAndroidSelf as unknown as AndroidBridge,
      failedWebTrack.trackId,
      1
    );
    expect(resolveStreamSpy).toHaveBeenLastCalledWith(failedWebTrack.trackId, {
      preferLocalLossless: true,
      crossSourceFallback: false,
      preferredQuality: 'high',
    });

    // Mod ON + skipSilentFallback=true -> crossSourceFallback MUST stay false!
    androidModActive = true;
    await AndroidBridge.prototype.providerResolveStream.call(
      mockAndroidSelf as unknown as AndroidBridge,
      failedWebTrack.trackId,
      2,
      { skipSilentFallback: true }
    );
    expect(resolveStreamSpy).toHaveBeenLastCalledWith(failedWebTrack.trackId, {
      preferLocalLossless: true,
      crossSourceFallback: false,
      preferredQuality: 'high',
    });

    // Mod ON + non-interactive resolve -> crossSourceFallback=true + quality & lossless forwarded!
    await AndroidBridge.prototype.providerResolveStream.call(
      mockAndroidSelf as unknown as AndroidBridge,
      failedWebTrack.trackId,
      3
    );
    expect(resolveStreamSpy).toHaveBeenLastCalledWith(failedWebTrack.trackId, {
      preferLocalLossless: true,
      crossSourceFallback: true,
      preferredQuality: 'high',
    });

    // (c) ScenePanel Mod cards default to collapsed with per-Mod expand/collapse toggle,
    //     reset cleanly on panel close, flush active input drafts before collapsing, and surface urgent bridge status inline
    const scenePanelSrc = readModularSource(repoRoot, 'apps/renderer/src/components/ScenePanel.tsx');
    expect(scenePanelSrc).toContain('const [expandedModIds, setExpandedModIds] = useState<Record<string, boolean>>({});');
    expect(scenePanelSrc).toContain('data-testid={`mod-expand-toggle-${mod.id}`}');
    expect(scenePanelSrc).toContain('data-testid={`mod-expand-body-${mod.id}`}');
    expect(scenePanelSrc).toContain('data-testid={`mod-collapsed-bridge-badge-${mod.id}`}');
    expect(scenePanelSrc).toContain('aria-expanded={isExpanded}');
    expect(scenePanelSrc).toContain('activeEl.blur();');
    expect(scenePanelSrc).toContain('setExpandedModIds({});');

    // (d) Live executable concurrency test: WebBridge/AndroidBridge Mod mutations serialize cleanly
    //     (concurrent updateConfig + setEnabled never drops either edit; remove + updateConfig never resurrects!)
    let persistedMods: MeloModItem[] = [
      {
        ...externalModItem,
        manifest: {
          ...externalModItem.manifest,
          config: { ...(externalModItem.manifest.config ?? {}) },
        },
      },
    ];
    const delayTick = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const kvStore = new Map<string, unknown>();
    const mockConcurrentWebSelf = {
      meloModWriteChain: Promise.resolve(),
      withMeloModLock: (WebBridge.prototype as unknown as { withMeloModLock: <T>(fn: () => Promise<T>) => Promise<T> })
        .withMeloModLock,
      checkWebModStorageAccess: (
        WebBridge.prototype as unknown as {
          checkWebModStorageAccess: (modId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
        }
      ).checkWebModStorageAccess,
      ensureReady: async () => {},
      getModPasswordKeys: () => new Set<string>(),
      maskModItemForList: async (m: MeloModItem) => m,
      meloModList: async () => ({ safeMode: false, mods: persistedMods }),
      db: {
        getMeloMods: async () => {
          await delayTick(8);
          return persistedMods.map((m) => ({
            ...m,
            manifest: { ...m.manifest, config: { ...(m.manifest.config ?? {}) } },
          }));
        },
        saveMeloMods: async (next: MeloModItem[]) => {
          await delayTick(8);
          persistedMods = next;
        },
        getKv: async (k: string) => {
          await delayTick(6);
          return kvStore.has(k) ? kvStore.get(k) : null;
        },
        setKv: async (k: string, v: unknown) => {
          await delayTick(6);
          if (v === null) kvStore.delete(k);
          else kvStore.set(k, v);
        },
      },
    };

    // Parallel Mod KV storage writes MUST NOT clobber each other!
    persistedMods[0] = {
      ...persistedMods[0],
      enabled: true,
      grantedPermissions: ['storage:kv'],
    };
    const [kvA, kvB] = await Promise.all([
      WebBridge.prototype.meloModStorageSet.call(
        mockConcurrentWebSelf as unknown as WebBridge,
        'vip-cross-source-fallback',
        'keyA',
        'alpha'
      ),
      WebBridge.prototype.meloModStorageSet.call(
        mockConcurrentWebSelf as unknown as WebBridge,
        'vip-cross-source-fallback',
        'keyB',
        'beta'
      ),
    ]);
    expect(kvA.ok).toBe(true);
    expect(kvB.ok).toBe(true);
    expect(kvStore.get('mod_kv:vip-cross-source-fallback')).toEqual({ keyA: 'alpha', keyB: 'beta' });

    await Promise.all([
      WebBridge.prototype.meloModUpdateConfig.call(
        mockConcurrentWebSelf as unknown as WebBridge,
        'vip-cross-source-fallback',
        { autoPlayMinSimilarity: 90 }
      ),
      WebBridge.prototype.meloModSetEnabled.call(
        mockConcurrentWebSelf as unknown as WebBridge,
        'vip-cross-source-fallback',
        false
      ),
    ]);
    expect(persistedMods).toHaveLength(1);
    expect(persistedMods[0].manifest.config?.autoPlayMinSimilarity).toBe(90);
    expect(persistedMods[0].enabled).toBe(false);

    // Concurrent remove + late config update + late KV write MUST NEVER resurrect the Mod or leave orphan KV!
    const [, latePatchRes, lateKvRes] = await Promise.all([
      WebBridge.prototype.meloModRemove.call(
        mockConcurrentWebSelf as unknown as WebBridge,
        'vip-cross-source-fallback'
      ),
      WebBridge.prototype.meloModUpdateConfig.call(
        mockConcurrentWebSelf as unknown as WebBridge,
        'vip-cross-source-fallback',
        { autoSkipDelaySec: 12 }
      ),
      WebBridge.prototype.meloModStorageSet.call(
        mockConcurrentWebSelf as unknown as WebBridge,
        'vip-cross-source-fallback',
        'zombieKey',
        'should-never-persist'
      ),
    ]);
    expect(persistedMods).toHaveLength(0);
    expect(latePatchRes.ok).toBe(false);
    expect(lateKvRes.ok).toBe(false);
    expect(kvStore.has('mod_kv:vip-cross-source-fallback')).toBe(false);
  });
});
