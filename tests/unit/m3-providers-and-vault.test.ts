import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LibraryDatabase } from '@meloharbor/library';
import {
  MockMusicProvider,
  PROVIDER_PRIORITY_ORDER,
  ProviderGateway,
  type CredentialVaultPort,
  type ProviderCredential,
} from '@meloharbor/providers';
import { DpapiCredentialVault } from '../../apps/desktop/src/vault.js';

describe('M3: Multi-Platform Gateway (NetEase -> KuGou -> QQ), DPAPI Vault & Logout Isolation', () => {
  it('enforces priority order NetEase -> KuGou -> QQ and encrypts credentials with zero plaintext on disk', () => {
    expect(PROVIDER_PRIORITY_ORDER).toEqual(['netease', 'kugou', 'qq']);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-vault-'));
    try {
      // Simulate Electron safeStorage DPAPI wrapper
      const mockSafeStorage = {
        isEncryptionAvailable: () => true,
        encryptString: (plain: string) => Buffer.from(`DPAPI::${Buffer.from(plain).toString('base64')}`),
        decryptString: (buf: Buffer) => Buffer.from(buf.toString().replace(/^DPAPI::/, ''), 'base64').toString('utf8'),
      };
      const vault = new DpapiCredentialVault(tmpDir, mockSafeStorage);
      const secretCookie = 'MUSIC_U=super_secret_vip_token_987654321; __csrf=abc';
      vault.saveProviderCredential({
        provider: 'netease',
        cookieHeader: secretCookie,
        userId: '10086',
        updatedAt: new Date().toISOString(),
      });

      const rawDisk = fs.readFileSync(vault.getVaultFilePath(), 'utf8');
      expect(rawDisk).not.toContain('super_secret_vip_token_987654321');
      expect(vault.getProviderCredential('netease')?.cookieHeader).toBe(secretCookie);

      vault.deleteProviderCredential('netease');
      expect(vault.getProviderCredential('netease')).toBeNull();
      expect(fs.readFileSync(vault.getVaultFilePath(), 'utf8')).not.toContain('netease');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('handles private playlist sync, VIP full vs 30s trial detection, local lossless priority, expiry recovery, and zero-residue logout', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-m3-gw-'));
    try {
      const db = new LibraryDatabase(path.join(tmpDir, 'm3.db'));
      const credStore = new Map<string, ProviderCredential>();
      const clearedPartitions: string[] = [];

      const vaultPort: CredentialVaultPort = {
        getCredential: async (p) => credStore.get(p) ?? null,
        saveCredential: async (c) => {
          credStore.set(c.provider, c);
        },
        deleteCredential: async (p) => {
          credStore.delete(p);
        },
        clearSessionPartition: async (p) => {
          clearedPartitions.push(p);
        },
      };

      const neteaseMock = new MockMusicProvider({
        id: 'netease',
        displayName: '网易云音乐',
        isVip: true,
        nickname: '港湾黑胶测试',
        userId: '88001',
        playlists: [
          {
            playlist: {
              playlistId: 'netease_pl_private_01',
              kind: 'provider_synced',
              provider: 'netease',
              providerPlaylistId: 'private_01',
              name: '仅我可见·深夜私藏',
              isPrivate: true,
              coverOverride: null,
            },
            tracks: [
              {
                trackId: 'netease:1001',
                source: 'netease',
                nativeId: '1001',
                filePath: null,
                contentFingerprint: null,
                title: '黑胶整曲测试',
                artist: '测试歌手',
                album: '夜航集',
                discNumber: 1,
                trackNumber: 1,
                durationMs: 240_000,
                audioSpec: { codec: 'FLAC', lossless: true },
                coverCacheKey: null,
                lyricRef: 'provider:netease:1001',
                playability: 'playable',
                isFavorite: false,
              },
              {
                trackId: 'netease:1002',
                source: 'netease',
                nativeId: '1002',
                filePath: null,
                contentFingerprint: null,
                title: '仅试听曲目',
                artist: '测试歌手',
                album: '夜航集',
                discNumber: 1,
                trackNumber: 2,
                durationMs: 210_000,
                audioSpec: { codec: 'MP3', lossless: false },
                coverCacheKey: null,
                lyricRef: null,
                playability: 'playable',
                isFavorite: false,
              },
            ],
          },
        ],
        streamResolver: (nativeId) => {
          if (nativeId === '1002') {
            return {
              trackId: 'netease:1002',
              provider: 'netease',
              url: 'https://stream.example.invalid/trial30s.mp3',
              playability: 'trial_only',
              reason: '仅开放 30 秒试听片段',
              externalUrl: 'https://music.163.com/#/song?id=1002',
              isTrial: true,
              trialDurationMs: 30_000,
            };
          }
          return {
            trackId: 'netease:1001',
            provider: 'netease',
            url: 'https://stream.example.invalid/full-vip.flac',
            playability: 'playable',
            externalUrl: 'https://music.163.com/#/song?id=1001',
            isTrial: false,
            audioSpec: { codec: 'FLAC', lossless: true },
          };
        },
      });

      const gw = new ProviderGateway(vaultPort, db, { netease: neteaseMock });
      credStore.set('netease', {
        provider: 'netease',
        cookieHeader: 'MUSIC_U=valid_vip_cookie',
        updatedAt: new Date().toISOString(),
      });

      // 1. Sync private playlist
      const syncRes = await gw.syncPlaylists('netease');
      expect(syncRes.account.isVip).toBe(true);
      expect(syncRes.playlists.length).toBe(1);
      expect(syncRes.playlists[0].isPrivate).toBe(true);
      expect(syncRes.playlists[0].name).toBe('仅我可见·深夜私藏');
      expect(syncRes.trackCount).toBe(2);

      // 2. VIP full track vs 30s trial detection
      const fullStream = await gw.resolveStream('netease:1001');
      expect(fullStream.playability).toBe('playable');
      expect(fullStream.isTrial).toBe(false);

      const trialStream = await gw.resolveStream('netease:1002');
      expect(trialStream.playability).toBe('trial_only');
      expect(trialStream.isTrial).toBe(true);
      expect(trialStream.trialDurationMs).toBe(30_000);
      expect(db.getTrackById('netease:1002')?.playability).toBe('trial_only');

      // 3. Local lossless priority matching
      const demoWav = path.resolve('assets/media/灯塔来信.wav');
      db.upsertTrack({
        trackId: 'loc_lossless_match',
        source: 'local',
        nativeId: demoWav,
        filePath: demoWav,
        contentFingerprint: 'fp_local_1001',
        title: '黑胶整曲测试',
        artist: '测试歌手',
        album: '本地无损版',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 240_000,
        audioSpec: { codec: 'FLAC', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
      });
      const prioritized = await gw.resolveStream('netease:1001', { preferLocalLossless: true });
      expect(prioritized.url).toBe('local-priority://loc_lossless_match');

      // 4. Simulated token expiry returns clean error without crashing
      neteaseMock.config.simulateExpired = true;
      const expiredStatus = await gw.checkSession('netease');
      expect(expiredStatus.loggedIn).toBe(false);
      expect(expiredStatus.lastError).toContain('过期');

      // 5. Zero-residue logout wipes DB private playlists, provider tracks, vault, and session partition
      const logoutRes = await gw.logout('netease');
      expect(logoutRes.purgedPlaylists).toBe(1);
      expect(logoutRes.purgedTracks).toBe(2);
      expect(clearedPartitions).toContain('netease');
      expect(credStore.has('netease')).toBe(false);
      expect(db.listPlaylists().some((p) => p.name.includes('仅我可见'))).toBe(false);
      expect(db.listTracks({ source: 'netease' }).total).toBe(0);
      // Local lossless track stays completely intact!
      expect(db.getTrackById('loc_lossless_match')).not.toBeNull();

      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
