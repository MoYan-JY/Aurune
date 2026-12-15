import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { mergeTracksBySong, type Track } from '@meloharbor/shared';
import { LibraryDatabase, LibraryScanner } from '@meloharbor/library';
import { writeSyntheticWavFile } from '../helpers/synthetic-wav.js';
import {
  KugouMusicProvider,
  MockMusicProvider,
  NeteaseMusicProvider,
  PROVIDER_PRIORITY_ORDER,
  ProviderGateway,
  QishuiMusicProvider,
  parseKugouAuth,
  sanitizeCookieHeader,
  signKugouGateway,
  signKugouRegister,
  type CredentialVaultPort,
  type ProviderCredential,
} from '@meloharbor/providers';
import { DpapiCredentialVault } from '../../apps/desktop/src/vault.js';

describe('M3: Multi-Platform Gateway (NetEase -> KuGou -> QQ -> Qishui), DPAPI Vault & Logout Isolation', () => {
  it('enforces priority order NetEase -> KuGou -> QQ -> Qishui and encrypts credentials with zero plaintext on disk', () => {
    expect(PROVIDER_PRIORITY_ORDER).toEqual(['netease', 'kugou', 'qq', 'qishui']);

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
      const demoWav = writeSyntheticWavFile(path.join(tmpDir, 'lossless-local.wav'), { durationSec: 1.0, baseFreqHz: 220 });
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

  it('syncs BOTH NetEase (full trackIds batch + https cover) AND KuGou (cloudlist playlists + tracks + covers) without losing either, and caches remote covers locally', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-m3-multi-'));
    const origFetch = globalThis.fetch;
    try {
      // 1. Verify KuGou compound cookie parsing (including legacy %uXXXX UTF-16 nickname!) & ASCII cookie sanitization
      const parsedKg = parseKugouAuth({
        provider: 'kugou',
        cookieHeader:
          'kg_mid=abc123mid; kg_dfid=dfid999; KuGoo=KugooID=2218366288&NickName=%u6cab%u8a00&Pic=http%3A%2F%2Fimge.kugou.com%2Favatar.jpg&t=kg_secret_token_888',
        updatedAt: new Date().toISOString(),
      });
      expect(parsedKg).not.toBeNull();
      expect(parsedKg?.userId).toBe('2218366288');
      expect(parsedKg?.token).toBe('kg_secret_token_888');
      expect(parsedKg?.nickname).toBe('沫言');
      expect(parsedKg?.avatarUrl).toBe('https://imge.kugou.com/avatar.jpg');
      expect(parsedKg?.mid).toBe('abc123mid');
      expect(parsedKg?.dfid).toBe('dfid999');

      // Sanitizer guarantees non-ASCII cookie chars never trigger ByteString / fetch failed errors!
      const cleanCookie = sanitizeCookieHeader('KugooID=123; NickName=沫言\r\n; t=abc');
      expect(cleanCookie).not.toMatch(/[^\x20-\x7e]/);
      expect(cleanCookie).toContain('KugooID=123');

      // Verify cross-platform song merging collapses identical songs across Local/NetEase/KuGou/QQ into 1 row with ordered logos!
      const makeTrack = (partial: Partial<Track> & Pick<Track, 'trackId' | 'source' | 'title' | 'artist'>): Track => ({
        nativeId: partial.trackId,
        filePath: partial.source === 'local' ? `C:\\music\\${partial.trackId}.flac` : null,
        contentFingerprint: null,
        dedupeKey: '',
        album: '16未成年',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 234_000,
        audioSpec: { codec: partial.source === 'local' ? 'FLAC' : 'MP3', lossless: partial.source === 'local' },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
        addedAt: new Date().toISOString(),
        ...partial,
      });
      const merged = mergeTracksBySong([
        makeTrack({ trackId: 'netease:1', source: 'netease', title: '爱丫爱丫', artist: 'By2', coverCacheKey: 'https://p1.music.126.net/by2.jpg' }),
        makeTrack({ trackId: 'kugou:1', source: 'kugou', title: '爱丫爱丫', artist: 'BY2' }),
        makeTrack({ trackId: 'qq:1', source: 'qq', title: '爱丫爱丫', artist: 'By2' }),
        makeTrack({ trackId: 'qishui:1', source: 'qishui', title: '爱丫爱丫', artist: 'By2' }),
        makeTrack({ trackId: 'loc:1', source: 'local', title: '爱丫爱丫', artist: 'By2' }),
        makeTrack({ trackId: 'kugou:2', source: 'kugou', title: '晴天', artist: '周杰伦' }),
      ]);
      expect(merged.length).toBe(2);
      expect(merged[0].primary.trackId).toBe('loc:1'); // Local lossless prioritized!
      expect(merged[0].primary.coverCacheKey).toBe('https://p1.music.126.net/by2.jpg'); // Inherited cover cleanly!
      expect(merged[0].sources).toEqual(['local', 'netease', 'kugou', 'qq', 'qishui']);
      expect(merged[1].sources).toEqual(['kugou']);

      const sig = signKugouGateway({ appid: '1005', userid: '2218366288' }, 'OIlwieks28dk2k092lksi2UIkp');
      expect(sig).toMatch(/^[a-f0-9]{32}$/);
      const regSig = signKugouRegister({ appid: '1014', mid: '12345', platid: '4', userid: '0', uuid: '', 'p.token': '' });
      expect(regSig).toMatch(/^[a-f0-9]{32}$/);

      // 2. Mock network endpoints for NetEase trackIds batching, KuGou v7/get_all_list (asserting page/pagesize/uuid!) + pubsongs/v2/get_other_list_file_nofilt, and remote cover image download
      const fakePng = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(128, 0x42),
      ]);
      const seenKugouUrls: string[] = [];
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('kugou.com')) seenKugouUrls.push(url);
        // KuGou lyrics search & download (with numeric mixsongid nativeId -> real hash/keyword lookup!)
        if (url.includes('lyrics.kugou.com/search')) {
          return new Response(
            JSON.stringify({ candidates: [{ id: '99123', accesskey: 'ABC123KEY', score: 95 }] }),
            { status: 200 }
          );
        }
        if (url.includes('lyrics.kugou.com/download')) {
          const sampleLrc = '[00:01.00]故事的小黄花\n[00:05.20]从出生那年就飘着';
          return new Response(
            JSON.stringify({ content: Buffer.from(sampleLrc, 'utf8').toString('base64') }),
            { status: 200 }
          );
        }
        // KuGou device registration
        if (url.includes('r_register_dev')) {
          return new Response(JSON.stringify({ status: 1, error_code: 0, data: { dfid: 'registered_dfid_live' } }), { status: 200 });
        }
        // NetEase account
        if (url.includes('/api/nuser/account/get')) {
          return new Response(
            JSON.stringify({ code: 200, account: { id: 101, vipType: 11 }, profile: { userId: 101, nickname: '网易测试', vipType: 11 } }),
            { status: 200 }
          );
        }
        // NetEase playlist list
        if (url.includes('/api/user/playlist')) {
          return new Response(
            JSON.stringify({ code: 200, playlist: [{ id: 5001, name: '网易喜欢', coverImgUrl: 'http://p1.music.126.net/pl.jpg', privacy: 0 }] }),
            { status: 200 }
          );
        }
        // NetEase detail returns truncated tracks (1 item) while trackIds has 2 items!
        if (url.includes('/api/v6/playlist/detail')) {
          return new Response(
            JSON.stringify({
              code: 200,
              playlist: {
                tracks: [{ id: 11, name: '爱丫爱丫', dt: 234000, ar: [{ name: 'By2' }], al: { name: '16未成年', picUrl: 'http://p1.music.126.net/by2.jpg' } }],
                trackIds: [{ id: 11 }, { id: 12 }],
              },
              privileges: [{ id: 11, st: 0, maxBrLevel: 'lossless' }],
            }),
            { status: 200 }
          );
        }
        // NetEase batch v3/song/detail fills missing track #12!
        if (url.includes('/api/v3/song/detail')) {
          return new Response(
            JSON.stringify({
              code: 200,
              songs: [{ id: 12, name: '我知道', dt: 215000, ar: [{ name: 'By2' }], al: { name: '16未成年', picUrl: 'http://p1.music.126.net/by2.jpg' } }],
              privileges: [{ id: 12, st: 0, maxBrLevel: 'exhigh' }],
            }),
            { status: 200 }
          );
        }
        // KuGou VIP check (Super VIP busi_vip detection!)
        if (url.includes('v1/get_union_vip')) {
          return new Response(
            JSON.stringify({
              status: 1,
              error_code: 0,
              data: {
                is_vip: 1,
                vip_type: 6,
                busi_vip: [
                  { product_type: 'vip', is_vip: 1, vip_end_time: '2028-01-01 00:00:00' },
                  { product_type: 'svip', is_vip: 1, vip_end_time: '2028-06-01 00:00:00' },
                ],
              },
            }),
            { status: 200 }
          );
        }
        // KuGou v5/url tracker stream resolution (verifying quality & pidversion!)
        if (url.includes('/v5/url')) {
          return new Response(
            JSON.stringify({
              status: 1,
              error_code: 0,
              bitRate: 999,
              extName: 'flac',
              url: ['http://fsandroid.kugou.com/v3/hash_kg_001/yp/full/test_quflac.flac'],
            }),
            { status: 200 }
          );
        }
        // KuGou playlist list
        if (url.includes('v7/get_all_list')) {
          return new Response(
            JSON.stringify({
              status: 1,
              error_code: 0,
              data: {
                info: [
                  { listid: 2, global_collection_id: 'kg_fav_2', name: '我喜欢', pic: 'http://imge.kugou.com/{size}/fav.jpg', is_pri: 1 },
                ],
              },
            }),
            { status: 200 }
          );
        }
        // KuGou playlist songs (primary live-verified pubsongs/v2/get_other_list_file_nofilt!)
        if (url.includes('pubsongs/v2/get_other_list_file_nofilt')) {
          return new Response(
            JSON.stringify({
              status: 1,
              error_code: 0,
              data: {
                songs: [
                  {
                    hash: '48C685F679FFC7CF08B8A8341CA9DB44',
                    mixsongid: 9001,
                    name: '周杰伦 - 晴天',
                    albuminfo: { id: 77, name: '叶惠美' },
                    timelen: 269000,
                    trans_param: { union_cover: 'http://imge.kugou.com/stdmusic/{size}/yhm.jpg' },
                    relate_goods: [{ hash: '857879479E698D729640A5716DC3E56F', level: 4, bitrate: 999 }],
                  },
                  {
                    hash: 'HASH_KG_002',
                    mixsongid: 9002,
                    songname: '夜曲',
                    singerinfo: [{ name: '周杰伦' }],
                    album_name: '十一月的萧邦',
                    timelen: 226000,
                    cover: 'http://imge.kugou.com/stdmusic/{size}/xb.jpg',
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }
        // Remote cover download
        if (url.includes('p1.music.126.net/by2.jpg') || url.includes('imge.kugou.com')) {
          return new Response(fakePng, { status: 200, headers: { 'Content-Type': 'image/png' } });
        }
        return new Response('{}', { status: 404 });
      }) as unknown as typeof fetch;

      const db = new LibraryDatabase(path.join(tmpDir, 'multi.db'));
      const scanner = new LibraryScanner(db, path.join(tmpDir, 'covers'));
      const credStore = new Map<string, ProviderCredential>([
        ['netease', { provider: 'netease', cookieHeader: 'MUSIC_U=ne_valid_cookie', updatedAt: new Date().toISOString() }],
        [
          'kugou',
          {
            provider: 'kugou',
            cookieHeader: 'KugooID=2218366288; t=kg_token_123456; kg_mid=mid1; kg_dfid=df1',
            updatedAt: new Date().toISOString(),
          },
        ],
      ]);
      const vaultPort: CredentialVaultPort = {
        getCredential: async (p) => credStore.get(p) ?? null,
        saveCredential: async (c) => void credStore.set(c.provider, c),
        deleteCredential: async (p) => void credStore.delete(p),
        clearSessionPartition: async () => {},
      };

      const gw = new ProviderGateway(vaultPort, db, {
        netease: new NeteaseMusicProvider(),
        kugou: new KugouMusicProvider(),
      });

      const neSync = await gw.syncPlaylists('netease');
      expect(neSync.trackCount).toBe(2); // Both #11 and batched #12!
      const kgSync = await gw.syncPlaylists('kugou');
      expect(kgSync.playlists.length).toBe(1);
      expect(kgSync.trackCount).toBe(2); // Both KuGou songs imported!
      expect(kgSync.account.vipLabel).toBe('酷狗超级 VIP');
      // Verify live-critical KuGou gateway query params (preventing 20010 parameter rejection!)
      const v7Url = seenKugouUrls.find((u) => u.includes('v7/get_all_list')) || '';
      expect(v7Url).toContain('page=1');
      expect(v7Url).toContain('pagesize=100');
      expect(v7Url).toContain('uuid=');
      const vipUrl = seenKugouUrls.find((u) => u.includes('v1/get_union_vip')) || '';
      expect(vipUrl).toContain('busi_type=concept');

      // Verify KuGou v5/url stream playback resolution sends `quality=flac` & `pidversion=3001` and returns full playable URL!
      const kgStream = await gw.resolveStream('kugou:9001');
      expect(kgStream.playability).toBe('playable');
      expect(kgStream.url).toContain('https://fsandroid.kugou.com/');
      expect(kgStream.audioSpec?.lossless).toBe(true);
      const v5Url = seenKugouUrls.find((u) => u.includes('/v5/url')) || '';
      expect(v5Url).toContain('quality=flac');
      expect(v5Url).toContain('pidversion=3001');

      // Verify KuGou numeric mixsongid track fetches synced lyrics via meta.hash / keyword fallback!
      const kgLyrics = await gw.fetchLyrics('kugou:9001');
      expect(kgLyrics).not.toBeNull();
      expect(kgLyrics?.raw).toContain('故事的小黄花');
      const lrcSearchUrl = seenKugouUrls.find((u) => u.includes('lyrics.kugou.com/search')) || '';
      expect(lrcSearchUrl).toContain('hash=');

      // Confirm BOTH NetEase AND KuGou tracks coexist completely in unified library!
      const all = db.listTracks().tracks;
      expect(all.filter((t) => t.source === 'netease').length).toBe(2);
      expect(all.filter((t) => t.source === 'kugou').length).toBe(2);
      const by2 = db.getTrackById('netease:11');
      const jay = db.getTrackById('kugou:9001');
      expect(by2?.coverCacheKey).toBe('https://p1.music.126.net/by2.jpg');
      expect(jay?.title).toBe('晴天');
      expect(jay?.artist).toBe('周杰伦');
      expect(jay?.coverCacheKey).toBe('https://imge.kugou.com/stdmusic/400/yhm.jpg');

      // Confirm ensureTrackCover downloads remote https:// cover into local covers/ for CORS-free 3D Vinyl & Cover Relief!
      const cachedBy2 = await scanner.ensureTrackCover('netease:11');
      expect(cachedBy2?.coverCacheKey).toBeTruthy();
      expect(cachedBy2!.coverCacheKey!.startsWith('http')).toBe(false);
      expect(fs.existsSync(cachedBy2!.coverCacheKey!)).toBe(true);

      db.close();
    } finally {
      globalThis.fetch = origFetch;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('upgrades Qishui Music to car-protocol session validation and cleanly prompts legacy web cookies to re-scan', async () => {
    const provider = new QishuiMusicProvider();
    // Legacy creator.douyin.com web cookie without car-protocol JSON token must prompt clean re-scan instead of syncing 0 playlists
    const legacyStatus = await provider.checkAccount(
      {
        provider: 'qishui',
        cookieHeader: 'sessionid=legacy_web_cookie_123456789; uid_tt=123456',
        updatedAt: new Date().toISOString(),
      },
      1
    );
    expect(legacyStatus.loggedIn).toBe(false);
    expect(legacyStatus.lastError).toContain('扫码');

    await expect(
      provider.fetchUserPlaylists({
        provider: 'qishui',
        cookieHeader: 'sessionid=legacy_web_cookie_123456789',
        updatedAt: new Date().toISOString(),
      })
    ).rejects.toThrow(/扫码/);
  });

  it('auto-switches from Qishui trial_only to user authorized KuGou VIP full track for same song', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-m3-xfallback-'));
    let db: LibraryDatabase | null = null;
    try {
      db = new LibraryDatabase(path.join(tmpDir, 'xf.db'));
      const credStore = new Map<string, ProviderCredential>([
        ['qishui', { provider: 'qishui', cookieHeader: 'mock_qishui=1', token: '{"userId":"q1"}', updatedAt: new Date().toISOString() }],
        ['kugou', { provider: 'kugou', cookieHeader: 'KugooID=99; t=kg_vip_tok', updatedAt: new Date().toISOString() }],
      ]);
      const vaultPort: CredentialVaultPort = {
        getCredential: async (p) => credStore.get(p) ?? null,
        saveCredential: async (c) => void credStore.set(c.provider, c),
        deleteCredential: async (p) => void credStore.delete(p),
        clearSessionPartition: async () => {},
      };

      const qishuiMock = new MockMusicProvider({
        id: 'qishui',
        displayName: '汽水音乐',
        isVip: false,
        nickname: '汽水用户',
        userId: 'q1',
        playlists: [
          {
            playlist: {
              playlistId: 'pl_qs_1',
              kind: 'provider_synced',
              provider: 'qishui',
              providerPlaylistId: 'qs1',
              name: '汽水红心',
              isPrivate: false,
              coverOverride: null,
            },
            tracks: [
              {
                trackId: 'qishui:6804654043412039682',
                source: 'qishui',
                nativeId: '6804654043412039682',
                filePath: null,
                contentFingerprint: null,
                title: '多远都要在一起',
                artist: 'G.E.M.邓紫棋',
                album: '新的心跳',
                discNumber: 1,
                trackNumber: 1,
                durationMs: 216_000,
                audioSpec: { codec: 'AAC', lossless: false },
                coverCacheKey: null,
                lyricRef: null,
                playability: 'playable',
                isFavorite: false,
              },
            ],
          },
        ],
        streamResolver: () => ({
          trackId: 'qishui:6804654043412039682',
          provider: 'qishui',
          url: 'https://v5-se-ex-mc-default.365yg.com/preview.m4a',
          playability: 'trial_only',
          reason: '该曲目当前仅返回汽水试听片段',
          isTrial: true,
        }),
      });

      const kugouMock = new MockMusicProvider({
        id: 'kugou',
        displayName: '酷狗音乐',
        isVip: true,
        nickname: '酷狗超V',
        userId: '99',
        playlists: [
          {
            playlist: {
              playlistId: 'pl_kg_1',
              kind: 'provider_synced',
              provider: 'kugou',
              providerPlaylistId: 'kg1',
              name: '酷狗收藏',
              isPrivate: false,
              coverOverride: null,
            },
            tracks: [
              {
                trackId: 'kugou:555001',
                source: 'kugou',
                nativeId: '555001',
                filePath: null,
                contentFingerprint: null,
                title: '多远都要在一起',
                artist: 'G.E.M.邓紫棋',
                album: '新的心跳',
                discNumber: 1,
                trackNumber: 1,
                durationMs: 216_000,
                audioSpec: { codec: 'FLAC', lossless: true },
                coverCacheKey: null,
                lyricRef: null,
                playability: 'playable',
                isFavorite: false,
              },
            ],
          },
        ],
        streamResolver: () => ({
          trackId: 'kugou:555001',
          provider: 'kugou',
          url: 'https://fsandroid.kugou.com/full-lossless.flac',
          playability: 'playable',
          isTrial: false,
          audioSpec: { codec: 'FLAC', lossless: true },
        }),
      });

      const gw = new ProviderGateway(vaultPort, db, {
        qishui: qishuiMock,
        kugou: kugouMock,
      });

      await gw.syncPlaylists('qishui');
      await gw.syncPlaylists('kugou');
      expect(await gw.getAuthorizedProviders()).toEqual(['kugou', 'qishui']);

      const resolved = await gw.resolveStream('qishui:6804654043412039682');
      expect(resolved.playability).toBe('playable');
      expect(resolved.isTrial).toBe(false);
      expect(resolved.url).toBe('https://fsandroid.kugou.com/full-lossless.flac');
      expect(resolved.reason).toContain('酷狗音乐');
    } finally {
      db?.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
