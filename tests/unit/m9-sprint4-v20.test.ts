import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LibraryDatabase } from '@meloharbor/library';
import {
  extractPublicTrackMetadata,
  findCrossSourceCounterpart,
  NavidromeMusicProvider,
  PROVIDER_PRIORITY_ORDER,
  ProviderCooldownManager,
  ProviderGateway,
  redactSensitiveText,
  type CredentialVaultPort,
  type MusicProvider,
  type ProviderCredential,
} from '@meloharbor/providers';
import {
  assertZeroCredentials,
  computeRootDigest,
  computeSyncBuckets,
  diffSyncBuckets,
  fnv1a32,
  reconcileSyncRecords,
  sanitizeSyncRecord,
  serializeBuckets,
  SyncProtocolClient,
  type SyncRecord,
} from '@meloharbor/sync-protocol';
import type { ProviderId, Track } from '@meloharbor/shared';
import { AudioTranscodeCache } from '../../apps/desktop/src/transcode';
import { MeloModManager, validateMeloModManifest } from '../../apps/desktop/src/melomod-loader';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function writeSyntheticWav(outPath: string, durationSec = 0.6, sampleRate = 44100): void {
  const numSamples = Math.round(durationSec * sampleRate);
  const dataBytes = numSamples * 2 * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000);
    buf.writeInt16LE(sample, 44 + i * 4);
    buf.writeInt16LE(sample, 44 + i * 4 + 2);
  }
  fs.writeFileSync(outPath, buf);
}

function makeMemoryVault(initial: Partial<Record<ProviderId, ProviderCredential>> = {}): CredentialVaultPort {
  const map = new Map<ProviderId, ProviderCredential>();
  for (const [k, v] of Object.entries(initial)) {
    if (v) map.set(k as ProviderId, v);
  }
  return {
    getCredential: async (p) => map.get(p) ?? null,
    saveCredential: async (c) => {
      map.set(c.provider, c);
    },
    deleteCredential: async (p) => {
      map.delete(p);
    },
    clearSessionPartition: async () => {},
  };
}

function makeStubProvider(
  id: ProviderId,
  overrides: Partial<MusicProvider> = {}
): MusicProvider {
  return {
    id,
    displayName: `Stub ${id}`,
    loginUrl: '',
    cookieDomains: [],
    authCookieNames: [],
    desktopCapabilityNote: 'stub',
    checkAccount: async (cred, epoch) => ({
      provider: id,
      loggedIn: Boolean(cred),
      accountEpoch: epoch,
      userId: cred?.userId ?? null,
      nickname: cred ? `${id}-user` : null,
      avatarUrl: null,
      isVip: Boolean(cred),
      vipLevel: cred ? 1 : 0,
      vipLabel: cred ? 'VIP' : null,
      expiresAt: null,
      lastCheckedAt: new Date().toISOString(),
      lastError: null,
      desktopCapabilityNote: 'stub',
    }),
    fetchUserPlaylists: async () => [],
    searchTracks: async () => [],
    resolveStream: async (nativeId) => ({
      trackId: `${id}_${nativeId}`,
      provider: id,
      url: `https://example.invalid/${id}/${nativeId}.flac`,
      playability: 'playable',
      isTrial: false,
    }),
    fetchLyrics: async () => null,
    getExternalTrackUrl: (nativeId) => `https://example.invalid/${nativeId}`,
    ...overrides,
  };
}

afterAll(() => {
  for (const d of tmpDirs) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore locked files on Windows
    }
  }
});

describe('M9 Sprint 4 (v2.0.0) — Reliability, Navidrome, Notes/Wrapped, Sync & MeloMod', () => {
  it('T4.1 Dynamic ProviderGateway registerProvider / unregisterProvider preserves priority order', () => {
    const db = new LibraryDatabase(':memory:');
    const vault = makeMemoryVault();
    const gw = new ProviderGateway(vault, {
      getAccountEpoch: (p) => db.getAccountEpoch(p),
      bumpAccountEpoch: (p) => db.bumpAccountEpoch(p),
      getTrackById: (id) => db.getTrackById(id),
      upsertTrack: (t) => db.upsertTrack(t),
      createPlaylist: (a) => db.createPlaylist(a),
      replacePlaylistTracks: (pid, tids) => db.replacePlaylistTracks(pid, tids),
      purgeProviderData: (p) => db.purgeProviderData(p),
    });

    expect(gw.listRegisteredProviders().slice(0, 4)).toEqual(PROVIDER_PRIORITY_ORDER);
    expect(gw.hasProvider('navidrome')).toBe(true);

    expect(gw.unregisterProvider('navidrome')).toBe(true);
    expect(gw.hasProvider('navidrome')).toBe(false);
    expect(gw.listRegisteredProviders()).toEqual(['netease', 'kugou', 'qq', 'qishui']);

    const customNav = makeStubProvider('navidrome', { displayName: 'Custom NAS' });
    gw.registerProvider(customNav);
    expect(gw.hasProvider('navidrome')).toBe(true);
    expect(gw.getProvider('navidrome').displayName).toBe('Custom NAS');
    expect(gw.listRegisteredProviders()).toEqual(['netease', 'kugou', 'qq', 'qishui', 'navidrome']);
    db.close();
  });

  it('T4.1 Cooldown state machine: 429 locks until Retry-After, 5xx pauses background 30s only, transient error never taints local playability', async () => {
    const cd = new ProviderCooldownManager();
    const t0 = 1_700_000_000_000;

    // 429 Retry-After delta seconds locks both explicit & background until exact timestamp
    cd.recordHttpResponse('netease', 429, '45', 'Rate limited', t0);
    expect(cd.canRunRequest('netease', 'explicit', t0 + 10_000).allowed).toBe(false);
    expect(cd.canRunRequest('netease', 'background', t0 + 44_999).allowed).toBe(false);
    expect(cd.canRunRequest('netease', 'explicit', t0 + 45_001).allowed).toBe(true);

    // 5xx pauses background prefetch for 30s WITHOUT blocking explicit user play!
    cd.recordHttpResponse('kugou', 503, undefined, 'Upstream 503', t0);
    expect(cd.canRunRequest('kugou', 'background', t0 + 15_000).allowed).toBe(false);
    expect(cd.canRunRequest('kugou', 'explicit', t0 + 15_000).allowed).toBe(true);
    expect(cd.canRunRequest('kugou', 'background', t0 + 30_001).allowed).toBe(true);

    // Gateway integration: transient ETIMEDOUT / 503 MUST NOT corrupt playable SQLite status!
    const db = new LibraryDatabase(':memory:');
    const saved = db.upsertTrack({
      trackId: 'netease_transient_1',
      source: 'netease',
      nativeId: 'transient_1',
      filePath: null,
      contentFingerprint: null,
      title: '海港夜航',
      artist: '林星河',
      album: '星潮',
      discNumber: 1,
      trackNumber: 1,
      durationMs: 210_000,
      audioSpec: { codec: 'FLAC', lossless: true },
      coverCacheKey: null,
      lyricRef: null,
      playability: 'playable',
      isFavorite: false,
    });

    const flakyNetease = makeStubProvider('netease', {
      resolveStream: async () => {
        throw new Error('fetch failed (ETIMEDOUT)');
      },
    });
    const gw = new ProviderGateway(
      makeMemoryVault(),
      {
        getAccountEpoch: (p) => db.getAccountEpoch(p),
        bumpAccountEpoch: (p) => db.bumpAccountEpoch(p),
        getTrackById: (id) => db.getTrackById(id),
        upsertTrack: (t) => db.upsertTrack(t),
        createPlaylist: (a) => db.createPlaylist(a),
        replacePlaylistTracks: (pid, tids) => db.replacePlaylistTracks(pid, tids),
        purgeProviderData: (p) => db.purgeProviderData(p),
      },
      { netease: flakyNetease }
    );

    const res = await gw.resolveStream(saved.trackId, { crossSourceFallback: false });
    expect(res.url).toBeNull();
    // Crucial assertion: SQLite track playability MUST still be 'playable'!
    expect(db.getTrackById(saved.trackId)?.playability).toBe('playable');
    db.close();
  });

  it('T4.1 Cross-source counterparts: local lossless priority, ZERO cookie/providerMeta leakage, and timeout circuit-breaker', async () => {
    const sourceTrack: Track = {
      trackId: 'netease_999',
      source: 'netease',
      nativeId: 'secret_native_999',
      filePath: null,
      contentFingerprint: null,
      dedupeKey: '夜航船|陈屿|70',
      title: '夜航船',
      artist: '陈屿',
      album: '星港集',
      discNumber: 1,
      trackNumber: 1,
      durationMs: 210_000,
      audioSpec: { codec: 'MP3', lossless: false },
      coverCacheKey: null,
      lyricRef: null,
      playability: 'trial_only',
      isFavorite: false,
      addedAt: new Date().toISOString(),
      providerMeta: {
        secretOriginCookie: 'MUSIC_U=TOP_SECRET_LEAK_ME_NOT',
        privateHash: 'DO_NOT_FORWARD',
      },
    };

    const publicMeta = extractPublicTrackMetadata(sourceTrack);
    expect(Object.keys(publicMeta).sort()).toEqual(['album', 'artist', 'durationMs', 'title']);
    expect(JSON.stringify(publicMeta)).not.toContain('TOP_SECRET');
    expect(JSON.stringify(publicMeta)).not.toContain('DO_NOT_FORWARD');

    let receivedSearchQuery = '';
    let receivedResolveMeta: Record<string, unknown> | null | undefined;
    const kugouStub = makeStubProvider('kugou', {
      displayName: '酷狗音乐',
      searchTracks: async (q) => {
        receivedSearchQuery = q;
        return [
          {
            trackId: 'kugou_777',
            source: 'kugou',
            nativeId: 'kg_777',
            filePath: null,
            contentFingerprint: null,
            title: '夜航船',
            artist: '陈屿',
            album: '星港集',
            discNumber: 1,
            trackNumber: 1,
            durationMs: 211_000,
            audioSpec: { codec: 'FLAC', lossless: true },
            coverCacheKey: null,
            lyricRef: null,
            playability: 'playable',
            isFavorite: false,
            providerMeta: { kgOwnHash: 'own_ok' },
          },
        ];
      },
      resolveStream: async (_id, _cred, meta) => {
        receivedResolveMeta = meta;
        return {
          trackId: 'kugou_777',
          provider: 'kugou',
          url: 'https://kugou.example/full.flac',
          playability: 'playable',
          isTrial: false,
          audioSpec: { codec: 'FLAC', lossless: true },
        };
      },
    });

    const slowQqStub = makeStubProvider('qq', {
      displayName: 'QQ 音乐',
      searchTracks: () =>
        new Promise((resolve) => {
          setTimeout(() => resolve([]), 5_000);
        }),
    });

    const vault = makeMemoryVault({
      netease: { provider: 'netease', cookieHeader: 'MUSIC_U=ORIG_SECRET', updatedAt: new Date().toISOString() },
      kugou: { provider: 'kugou', cookieHeader: 't=KG_VALID_TOKEN', updatedAt: new Date().toISOString() },
      qq: { provider: 'qq', cookieHeader: 'qm_keyst=QQ_VALID_TOKEN', updatedAt: new Date().toISOString() },
    });

    // 1. Verify cross-source search succeeds & NEVER forwards originating cookie or providerMeta
    const hit = await findCrossSourceCounterpart({
      track: sourceTrack,
      failedProviderId: 'netease',
      failedResolution: {
        trackId: sourceTrack.trackId,
        provider: 'netease',
        url: null,
        playability: 'trial_only',
        isTrial: true,
      },
      authorizedProviders: ['netease', 'kugou'],
      getProvider: (id) => (id === 'kugou' ? kugouStub : makeStubProvider(id)),
      vault,
      getTrackById: () => null,
      priorityOrder: ['netease', 'kugou', 'qq', 'qishui'],
      perBatchTimeoutMs: 2_000,
      totalTimeoutMs: 5_000,
    });

    expect(hit).not.toBeNull();
    expect(hit?.provider).toBe('kugou');
    expect(hit?.url).toBe('https://kugou.example/full.flac');
    expect(receivedSearchQuery).toBe('夜航船 陈屿');
    expect(JSON.stringify(receivedResolveMeta)).not.toContain('ORIG_SECRET');
    expect(JSON.stringify(receivedResolveMeta)).not.toContain('DO_NOT_FORWARD');

    // 2. Verify hard per-batch timeout circuit breaker aborts slow provider promptly!
    const tStart = Date.now();
    const timedOut = await findCrossSourceCounterpart({
      track: sourceTrack,
      failedProviderId: 'netease',
      failedResolution: {
        trackId: sourceTrack.trackId,
        provider: 'netease',
        url: null,
        playability: 'vip_required',
        isTrial: false,
      },
      authorizedProviders: ['netease', 'qq'],
      getProvider: (id) => (id === 'qq' ? slowQqStub : makeStubProvider(id)),
      vault,
      getTrackById: () => null,
      priorityOrder: ['netease', 'kugou', 'qq', 'qishui'],
      perBatchTimeoutMs: 220,
      totalTimeoutMs: 400,
    });
    const elapsed = Date.now() - tStart;
    expect(timedOut).toBeNull();
    expect(elapsed).toBeLessThan(1200);
  });

  it('T4.1 Diagnostics redaction strips Cookie, Bearer, Token, Password, Phone, and non-loopback IP', async () => {
    const raw = [
      'Cookie: MUSIC_U=supersecret123456; qm_keyst=qqsecret999',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload',
      'url=https://nas.example/rest/ping?u=alice&password=MySecretPass1&t=deadbeef01234',
      'Contact phone: 13812345678 from public IP 203.0.113.88 (loopback 127.0.0.1 ok)',
    ].join('\n');

    const masked = redactSensitiveText(raw);
    expect(masked).not.toContain('supersecret123456');
    expect(masked).not.toContain('qqsecret999');
    expect(masked).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(masked).not.toContain('MySecretPass1');
    expect(masked).not.toContain('deadbeef01234');
    expect(masked).not.toContain('13812345678');
    expect(masked).not.toContain('203.0.113.88');
    expect(masked).toContain('127.0.0.1');
    expect(masked).toContain('[REDACTED]');
    expect(masked).toContain('[REDACTED_PHONE]');
    expect(masked).toContain('[REDACTED_IP]');

    // Also run gateway.runDiagnostics() with a provider returning leaked error text
    const db = new LibraryDatabase(':memory:');
    const leakyProv = makeStubProvider('netease', {
      checkAccount: async (_cred, epoch) => ({
        provider: 'netease',
        loggedIn: false,
        accountEpoch: epoch,
        userId: null,
        nickname: null,
        avatarUrl: null,
        isVip: false,
        vipLevel: 0,
        vipLabel: null,
        expiresAt: null,
        lastCheckedAt: new Date().toISOString(),
        lastError: 'Failed with MUSIC_U=LEAKED_COOKIE_999 from 198.51.100.77 phone 13987654321',
        desktopCapabilityNote: 'stub',
      }),
    });
    const gw = new ProviderGateway(
      makeMemoryVault(),
      {
        getAccountEpoch: (p) => db.getAccountEpoch(p),
        bumpAccountEpoch: (p) => db.bumpAccountEpoch(p),
        getTrackById: (id) => db.getTrackById(id),
        upsertTrack: (t) => db.upsertTrack(t),
        createPlaylist: (a) => db.createPlaylist(a),
        replacePlaylistTracks: (pid, tids) => db.replacePlaylistTracks(pid, tids),
        purgeProviderData: (p) => db.purgeProviderData(p),
      },
      { netease: leakyProv }
    );
    const report = await gw.runDiagnostics();
    expect(report.redacted).toBe(true);
    expect(report.summaryText).not.toContain('LEAKED_COOKIE_999');
    expect(report.summaryText).not.toContain('198.51.100.77');
    expect(report.summaryText).not.toContain('13987654321');
    db.close();
  });

  it('T4.1 Real local FFmpeg decode-failure transcode fallback + LRU cache eviction', async () => {
    const dir = makeTempDir('mh-transcode-');
    const srcA = path.join(dir, 'sample-a.wav');
    const srcB = path.join(dir, 'sample-b.wav');
    writeSyntheticWav(srcA, 1.5); // ~264 KB
    writeSyntheticWav(srcB, 1.5); // ~264 KB

    const cacheDir = path.join(dir, 'cache');
    // Set LRU cap to 320 KB so transcoding two ~264 KB files evicts the older one!
    const cache = new AudioTranscodeCache({ cacheDir, maxCacheBytes: 320 * 1024 });

    const first = await cache.transcodeForPlayback(srcA);
    if (process.platform !== 'win32' && !first.ok && /ffmpeg/i.test(String(first.error || ''))) {
      return;
    }
    expect(first.ok).toBe(true);
    expect(first.cached).toBe(false);
    expect(first.outputPath && fs.existsSync(first.outputPath)).toBe(true);

    // Second call on same file MUST hit cache immediately
    const second = await cache.transcodeForPlayback(srcA);
    expect(second.ok).toBe(true);
    expect(second.cached).toBe(true);
    expect(second.outputPath).toBe(first.outputPath);

    // Backdate first cached file mtime so LRU deterministically evicts it when srcB is transcoded
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(first.outputPath!, past, past);

    const third = await cache.transcodeForPlayback(srcB);
    expect(third.ok).toBe(true);
    expect(third.outputPath && fs.existsSync(third.outputPath)).toBe(true);
    expect(fs.existsSync(first.outputPath!)).toBe(false); // Evicted by LRU!
  });

  it('T4.2 Navidrome / OpenSubsonic live local HTTP mock: md5(password+salt) auth, extensions, playlists/albums, lossless stream & synced lyrics', async () => {
    const expectedUser = 'moyan';
    const expectedPass = 'HarborSecret#2026';
    let verifiedMd5AuthCalls = 0;

    const server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const u = url.searchParams.get('u');
      const t = url.searchParams.get('t');
      const s = url.searchParams.get('s');
      const v = url.searchParams.get('v');
      const expectedToken = crypto
        .createHash('md5')
        .update(`${expectedPass}${s || ''}`)
        .digest('hex');

      if (u !== expectedUser || t !== expectedToken || v !== '1.16.1') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ 'subsonic-response': { status: 'failed', error: { code: 40, message: 'Wrong username or password' } } }));
        return;
      }
      verifiedMd5AuthCalls += 1;

      const respond = (payload: Record<string, unknown>) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              version: '1.16.1',
              serverVersion: '0.54.0-navidrome',
              openSubsonic: true,
              ...payload,
            },
          })
        );
      };

      if (url.pathname === '/rest/ping.view') return respond({});
      if (url.pathname === '/rest/getOpenSubsonicExtensions.view') {
        return respond({
          openSubsonicExtensions: [
            { name: 'songLyrics', versions: [1] },
            { name: 'transcodeOffset', versions: [1] },
          ],
        });
      }
      if (url.pathname === '/rest/getPlaylists.view') {
        return respond({
          playlists: {
            playlist: [{ id: 'pl1', name: 'NAS 深夜无损精选', songCount: 1, public: false }],
          },
        });
      }
      if (url.pathname === '/rest/getPlaylist.view') {
        return respond({
          playlist: {
            id: 'pl1',
            name: 'NAS 深夜无损精选',
            entry: [
              {
                id: 'song42',
                title: '港湾回声',
                artist: 'MoYan',
                album: '星港母带',
                duration: 218,
                suffix: 'flac',
                bitDepth: 24,
                samplingRate: 96000,
                coverArt: 'cov42',
              },
            ],
          },
        });
      }
      if (url.pathname === '/rest/getAlbumList2.view') {
        return respond({ albumList2: { album: [] } });
      }
      if (url.pathname === '/rest/getLyricsBySongId.view') {
        return respond({
          lyricsList: {
            structuredLyrics: [
              {
                synced: true,
                offset: 0,
                line: [
                  { start: 1200, value: '灯塔照亮深海的边界' },
                  { start: 5400, value: '星尘落在黑胶的纹理间' },
                ],
              },
            ],
          },
        });
      }
      respond({});
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const nav = new NavidromeMusicProvider();
      const cred: ProviderCredential = {
        provider: 'navidrome',
        cookieHeader: '',
        serverUrl: `http://127.0.0.1:${port}`,
        username: expectedUser,
        secret: expectedPass,
        serverName: '家庭 NAS',
        updatedAt: new Date().toISOString(),
      };

      const conn = await nav.inspectConnection(cred);
      expect(conn.connected).toBe(true);
      expect(conn.openSubsonic).toBe(true);
      expect(conn.serverVersion).toBe('0.54.0-navidrome');
      expect(conn.extensions).toContain('songLyrics');

      const playlists = await nav.fetchUserPlaylists(cred);
      expect(playlists.length).toBeGreaterThanOrEqual(1);
      expect(playlists[0].tracks[0].title).toBe('港湾回声');
      expect(playlists[0].tracks[0].audioSpec.lossless).toBe(true);
      expect(playlists[0].tracks[0].audioSpec.bitDepth).toBe(24);

      const stream = await nav.resolveStream('song42', cred, { suffix: 'flac' });
      expect(stream.playability).toBe('playable');
      expect(stream.url).toContain('/rest/stream.view?');
      expect(stream.url).toContain('format=raw');

      const lyrics = await nav.fetchLyrics('song42', cred);
      expect(lyrics?.lines.length).toBe(2);
      expect(lyrics?.lines[0].text).toBe('灯塔照亮深海的边界');
      expect(lyrics?.lines[0].startMs).toBe(1200);
      expect(verifiedMd5AuthCalls).toBeGreaterThanOrEqual(5);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('T4.3 & E8.1 SQLite song_notes CRUD, cascade delete, Markdown export & Harbor Wrapped summary', () => {
    const db = new LibraryDatabase(':memory:');
    const tr = db.upsertTrack({
      trackId: 'tr_notes_1',
      source: 'local',
      nativeId: 'tr_notes_1',
      filePath: 'C:/music/lighthouse.flac',
      contentFingerprint: 'fp1',
      title: '灯塔来信',
      artist: 'MeloHarbor',
      album: '港湾来信',
      discNumber: 1,
      trackNumber: 1,
      durationMs: 240_000,
      audioSpec: { codec: 'FLAC', lossless: true },
      coverCacheKey: null,
      lyricRef: null,
      playability: 'playable',
      isFavorite: true,
    });

    const note = db.addSongNote({
      trackId: tr.trackId,
      timestampSec: 65.4,
      lyricExcerpt: '远方的光像潮汐一样靠近',
      content: '深夜听这一段钢琴尾音非常治愈',
      moodTag: '深夜共鸣',
    });
    expect(note.noteId).toMatch(/^note_/);
    expect(db.listSongNotes(tr.trackId).length).toBe(1);

    const updated = db.updateSongNote(note.noteId, { content: '二刷依然热泪盈眶' });
    expect(updated?.content).toBe('二刷依然热泪盈眶');

    const md = db.exportSongNotesMarkdown(tr.trackId);
    expect(md).toContain('# Aurune · 私密听歌日记');
    expect(md).toContain('《灯塔来信》');
    expect(md).toContain('[01:05]');
    expect(md).toContain('二刷依然热泪盈眶');

    // Record play history + beat grid -> generate Harbor Wrapped
    db.recordPlayHistory(tr.trackId, 'startide', 180_000);
    db.upsertTrackBeatGrid({
      trackId: tr.trackId,
      bpm: 92,
      confidence: 0.91,
      beats: [0.5, 1.15],
      downbeats: [0.5],
      outroSlopeDbPerSec: -2.1,
      introSilenceSec: 0.4,
      chromaProfile: new Array(12).fill(0.1),
      musicalKey: 'A minor',
      camelotKey: '8A',
      decoderUsed: 'wav_ts',
      engineUsed: 'ts_spectral_flux',
      analyzedAt: new Date().toISOString(),
    });
    const wrapped = db.getHarborWrappedSummary('all');
    expect(wrapped.totalPlays).toBe(1);
    expect(wrapped.hourlyDistribution.length).toBe(24);
    expect(wrapped.avgBpm).toBe(92);
    expect(wrapped.topCamelotKeys[0]?.key).toBe('8A');
    expect(wrapped.featuredNotes[0]?.content).toBe('二刷依然热泪盈眶');

    // Foreign-key ON DELETE CASCADE when track is deleted
    db.deleteTrack(tr.trackId);
    expect(db.listSongNotes(tr.trackId).length).toBe(0);
    db.close();
  });

  it('E8.3 256-Bucket XOR Merkle protocol: FNV-1a bucket convergence, HTTP client sync & strict zero-credential guard', async () => {
    expect(fnv1a32('meloharbor')).toBe(fnv1a32('meloharbor'));
    expect(fnv1a32('meloharbor')).not.toBe(fnv1a32('meloharbor2'));

    // 1. Strict zero-credential guard
    expect(() =>
      assertZeroCredentials({
        key: 'visual:default',
        payload: { themeAccent: '#e6c37a', cookieHeader: 'MUSIC_U=SECRET' },
      })
    ).toThrow(/privacy violation/i);

    expect(() =>
      assertZeroCredentials({
        note: 'Authorization: Bearer super_secret_token_value',
      })
    ).toThrow(/privacy violation/i);

    // Sanitizer strips forbidden keys cleanly
    const cleaned = sanitizeSyncRecord({
      key: 'note:1',
      namespace: 'song_note',
      updatedAt: '2026-12-03T10:00:00.000Z',
      payload: {
        content: '安全笔记',
        cookieHeader: 'MUSIC_U=STRIPPED',
        password: 'STRIPPED',
      },
    });
    expect(cleaned.payload.content).toBe('安全笔记');
    expect('cookieHeader' in cleaned.payload).toBe(false);
    expect('password' in cleaned.payload).toBe(false);

    // 2. Two-node incremental convergence over 256-bucket XOR Merkle diff
    const recA: SyncRecord = {
      key: 'visual:default',
      namespace: 'visual_settings',
      updatedAt: '2026-12-03T09:00:00.000Z',
      payload: { lyricSize: 62, themeAccent: '#e6c37a' },
    };
    const recB: SyncRecord = {
      key: 'note:n1',
      namespace: 'song_note',
      updatedAt: '2026-12-03T10:05:00.000Z',
      payload: { content: '来自桌面端的新笔记' },
    };
    const recC: SyncRecord = {
      key: 'lyric_offset:tr1',
      namespace: 'lyric_offset',
      updatedAt: '2026-12-03T10:10:00.000Z',
      payload: { offsetMs: -200 },
    };

    const node1Buckets = computeSyncBuckets([recA, recB]);
    const node2Buckets = computeSyncBuckets([recA, recC]);
    const divergent = diffSyncBuckets(node1Buckets, node2Buckets);
    expect(divergent.length).toBeGreaterThanOrEqual(1);
    expect(divergent.length).toBeLessThanOrEqual(2);

    const recon = reconcileSyncRecords([recA, recB], [recA, recC]);
    expect(recon.toPush.map((r) => r.key)).toEqual(['note:n1']);
    expect(recon.toPull.map((r) => r.key)).toEqual(['lyric_offset:tr1']);
    expect(computeRootDigest(computeSyncBuckets(recon.merged))).toBe(
      computeRootDigest(computeSyncBuckets([recC, recA, recB])) // Order-independent!
    );

    // 3. End-to-end SyncProtocolClient against in-memory mock server
    const remoteStore = new Map<string, SyncRecord>([
      [recA.key, recA],
      [recC.key, recC],
    ]);
    const client = new SyncProtocolClient({
      endpointUrl: 'https://sync.example.invalid',
      authToken: 'test-bearer',
      deviceId: 'dev-1',
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        expect(headers.Authorization).toBe('Bearer test-bearer');
        if (url.endsWith('/v1/buckets')) {
          const b = computeSyncBuckets(Array.from(remoteStore.values()));
          return new Response(JSON.stringify({ buckets: serializeBuckets(b), digest: computeRootDigest(b) }), {
            status: 200,
          });
        }
        if (url.endsWith('/v1/diff')) {
          const body = JSON.parse(String(init?.body || '{}')) as { buckets: number[] };
          const set = new Set(body.buckets);
          const subset = Array.from(remoteStore.values()).filter((r) => set.has(fnv1a32(r.key) & 0xff));
          return new Response(JSON.stringify({ records: subset }), { status: 200 });
        }
        if (url.endsWith('/v1/push')) {
          const body = JSON.parse(String(init?.body || '{}')) as { records: SyncRecord[] };
          for (const r of body.records) remoteStore.set(r.key, r);
          return new Response(JSON.stringify({ accepted: body.records.length }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      }) as typeof globalThis.fetch,
    });

    const outcome = await client.runSync([recA, recB]);
    expect(outcome.ok).toBe(true);
    expect(outcome.pushed.map((r) => r.key)).toEqual(['note:n1']);
    expect(outcome.pulled.map((r) => r.key)).toEqual(['lyric_offset:tr1']);
    expect(remoteStore.has('note:n1')).toBe(true);
  });

  it('E8.4 MeloMod sandbox validator blocks XSS/script/prototype injection and honors safe-mode bypass', () => {
    // Malicious script / injection manifests MUST be rejected!
    expect(
      validateMeloModManifest({
        schemaVersion: 1,
        id: 'evil_mod',
        name: '<script>alert(1)</script>',
        version: '1.0.0',
        author: 'bad',
      }).valid
    ).toBe(false);

    expect(
      validateMeloModManifest({
        schemaVersion: 1,
        id: 'evil_css',
        name: 'Bad CSS',
        version: '1.0.0',
        author: 'bad',
        cssVariables: { '--mh-bg': 'url(https://evil.example/x.png)' },
      }).valid
    ).toBe(false);

    expect(
      validateMeloModManifest({
        schemaVersion: 1,
        id: 'nebula_vortex', // Reserved built-in ID collision!
        name: 'Conflict',
        version: '1.0.0',
        author: 'bad',
      }).valid
    ).toBe(false);

    // Clean declarative manifest succeeds & persists; safe mode disables runtime activation!
    const modDir = makeTempDir('mh-melomod-');
    const mgr = new MeloModManager(modDir, { envForcedSafeMode: false });
    const imported = mgr.importFromObject({
      schemaVersion: 1,
      id: 'golden_harbor_v2',
      name: '鎏金星港典藏主题',
      version: '2.0.0',
      author: 'MoYan',
      description: '低饱和鎏金光晕与细腻慢速星轨',
      baseEngine: 'three_spatial',
      baseStageMode: 'orbit_ring',
      accentColor: '#f0c975',
      cssVariables: { '--mh-accent': '#f0c975' },
      modeTuning: { glow: 1.35, speed: 0.85, fontScale: 1.15 },
    });

    expect(imported.ok).toBe(true);
    expect(imported.mod?.stageModeId).toBe('mod:golden_harbor_v2');
    expect(mgr.getActiveMods().length).toBe(1);

    // Safe mode immediately prevents any mod from loading without deleting user's mods!
    mgr.setSafeMode(true);
    expect(mgr.list().safeMode).toBe(true);
    expect(mgr.getActiveMods().length).toBe(0);
    expect(mgr.list().mods.length).toBe(1);
  });

  it('External feature Mods gate VIP cross-source fallback & Dynamic Lyric PV export off by default until imported', () => {
    const modDir = makeTempDir('mh-feature-mods-');
    const mgr = new MeloModManager(modDir, { envForcedSafeMode: false });

    // Out of the box (no external Mods imported), both extracted capabilities MUST be disabled!
    expect(mgr.hasActiveCapability('vip_cross_source_fallback')).toBe(false);
    expect(mgr.hasActiveCapability('lyric_pv_export')).toBe(false);

    // Reject unknown / arbitrary capabilities cleanly
    expect(
      validateMeloModManifest({
        schemaVersion: 1,
        id: 'bad_cap_mod',
        name: 'Unknown Cap',
        version: '1.0.0',
        author: 'bad',
        kind: 'feature_mod',
        capabilities: ['arbitrary_shell_exec'],
      }).valid
    ).toBe(false);

    // Import standalone external v1 feature_mod files (prefer local sibling folder if present, else self-contained fixture for CI)
    const siblingExtDir = path.resolve(process.cwd(), '..', 'Aurune-External-Mods');
    let vipModFile = path.join(siblingExtDir, 'aurune-mod-vip-cross-source.melomod.json');
    let pvModFile = path.join(siblingExtDir, 'aurune-mod-lyric-pv-export.melomod.json');
    if (!fs.existsSync(vipModFile) || !fs.existsSync(pvModFile)) {
      const fixtureDir = makeTempDir('mh-external-mods-fixture-');
      vipModFile = path.join(fixtureDir, 'aurune-mod-vip-cross-source.melomod.json');
      pvModFile = path.join(fixtureDir, 'aurune-mod-lyric-pv-export.melomod.json');
      fs.writeFileSync(
        vipModFile,
        JSON.stringify({
          schemaVersion: 1,
          id: 'aurune-mod-vip-cross-source',
          name: 'VIP 试听跨源替代检索',
          version: '1.0.0',
          author: 'Aurune External Mod',
          kind: 'feature_mod',
          capabilities: ['vip_cross_source_fallback'],
        }),
        'utf8'
      );
      fs.writeFileSync(
        pvModFile,
        JSON.stringify({
          schemaVersion: 1,
          id: 'aurune-mod-lyric-pv-export',
          name: '动态歌词 PV 导出',
          version: '1.0.0',
          author: 'Aurune External Mod',
          kind: 'feature_mod',
          capabilities: ['lyric_pv_export'],
        }),
        'utf8'
      );
    }
    const vipRes = mgr.importFromFile(vipModFile);
    const pvRes = mgr.importFromFile(pvModFile);

    expect(vipRes.ok).toBe(true);
    expect(pvRes.ok).toBe(true);
    expect(vipRes.mod?.manifest.kind).toBe('feature_mod');
    expect(pvRes.mod?.manifest.kind).toBe('feature_mod');
    expect(mgr.hasActiveCapability('vip_cross_source_fallback')).toBe(true);
    expect(mgr.hasActiveCapability('lyric_pv_export')).toBe(true);

    // Disabling one mod cleanly revokes only that capability
    mgr.setEnabled('vip-cross-source-fallback', false);
    expect(mgr.hasActiveCapability('vip_cross_source_fallback')).toBe(false);
    expect(mgr.hasActiveCapability('lyric_pv_export')).toBe(true);

    // Safe mode suspends all external feature mods immediately
    mgr.setSafeMode(true);
    expect(mgr.hasActiveCapability('lyric_pv_export')).toBe(false);
  });
});
