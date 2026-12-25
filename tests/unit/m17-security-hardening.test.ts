// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import WebSocket from '../../apps/core-service/node_modules/ws/index.js';
import {
  MAX_MELOSCENE_BYTES,
  validateMeloScenePack,
  type StageRemoteCommand,
} from '@meloharbor/shared';
import { isSafeExternalToolPath } from '@meloharbor/audio-analysis';
import { LibraryDatabase, LibraryScanner } from '@meloharbor/library';
import { NavidromeMusicProvider, type ProviderCredential } from '@meloharbor/providers';
import { writeSyntheticWavFile } from '../helpers/synthetic-wav.js';
import {
  SyncProtocolClient,
  computeRootDigest,
  computeSyncBuckets,
  fnv1a32,
  isEncryptedSyncPayload,
  serializeBuckets,
  validateSyncEndpointUrl,
  type SyncRecord,
} from '@meloharbor/sync-protocol';
import {
  allowLocalFile,
  allowRootDirectory,
  createLocalProtocolPolicy,
  handleLocalProtocolRequest,
  resolveAuthorizedLocalMediaUrl,
} from '../../apps/desktop/src/protocol-core.js';
import { DpapiCredentialVault } from '../../apps/desktop/src/vault.js';
import { HiFiMpvController, isSafeMpvBinaryPath } from '../../apps/desktop/src/hifi-engine.js';
import { isSafeFfmpegBinaryPath } from '../../apps/desktop/src/video-export.js';
import { StageGatewayServer } from '../../apps/core-service/src/stage-server.js';
import { generateSelfSignedLanCert } from '../../apps/core-service/src/lan-tls.js';
import { validateExternalProxyUrl } from '../../apps/web-server/src/proxy-guard.js';
import { createAuruneWebServer } from '../../apps/web-server/src/server.js';
import { AuruneModRuntimeManager, type ModWorkerLike } from '../../packages/mod-runtime/src/mod-runtime-manager.js';

const require = createRequire(import.meta.url);

function httpsJsonRequest(
  urlStr: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ status: number; body: string; certFingerprint: string | null }> {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: `${u.pathname}${u.search}`,
        method: options.method || 'GET',
        headers: options.headers,
        rejectUnauthorized: false, // Self-signed LAN TLS verified via fingerprint!
      },
      (res) => {
        const chunks: Buffer[] = [];
        const tlsSocket = res.socket as { getPeerCertificate?: () => { fingerprint256?: string } };
        const fp = tlsSocket.getPeerCertificate?.().fingerprint256 ?? null;
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode || 0,
            body: Buffer.concat(chunks).toString('utf8'),
            certFingerprint: fp,
          })
        );
      }
    );
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

describe('M17 Security Hardening — All 5 High-Severity Findings Remediation Gates', () => {
  it('SEC-1: Electron runtime is on an actively security-maintained release (>= 43.x, never EOL 36.x)', () => {
    const electronPkg = require('electron/package.json') as { version: string };
    const major = Number(electronPkg.version.split('.')[0]);
    expect(major, `Electron ${electronPkg.version} is EOL!`).toBeGreaterThanOrEqual(43);
  });

  it('SEC-2: StageGateway enforces mandatory OBS token auth (even on loopback), CSWSH origin guard, LAN TLS 1.2+ HTTPS/WSS, and pairing brute-force lockout', async () => {
    // 1) Self-signed X.509 v3 ECDSA P-256 certificate generator sanity check
    const certBundle = generateSelfSignedLanCert('192.168.1.42');
    const x509 = new crypto.X509Certificate(certBundle.certPem);
    expect(x509.subjectAltName).toContain('DNS:localhost');
    expect(x509.subjectAltName).toContain('IP Address:127.0.0.1');
    expect(x509.subjectAltName).toContain('IP Address:192.168.1.42');
    expect(certBundle.fingerprintSha256).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);

    // 2) LAN Remote mode MUST start over HTTPS + WSS (zero plaintext over LAN!)
    const cmds: StageRemoteCommand[] = [];
    const srv = new StageGatewayServer({
      onCommand: (c) => cmds.push(c),
      rateLimitMax: 40,
      rateWindowMs: 10_000,
    });
    try {
      const st = await srv.configure({
        enabled: true,
        port: 0,
        allowLanRemote: true,
        autoEcoOnObsConnect: true,
      });
      expect(st.running).toBe(true);
      expect(st.tlsEnabled).toBe(true);
      expect(st.tlsFingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
      expect(st.obsUrl.startsWith('https://')).toBe(true);
      expect(st.obsTransparentUrl).toContain(`token=${st.obsToken}`);
      // Pairing code uses URL #fragment, never cleartext query string!
      expect(st.remoteLocalUrl).toContain(`#code=${st.pairingCode}`);
      if (st.remoteLanUrl) {
        expect(st.remoteLanUrl.startsWith('https://')).toBe(true);
        expect(st.remoteLanUrl).toContain(`#code=${st.pairingCode}`);
      }

      const base = `https://127.0.0.1:${st.port}`;

      // Unauthenticated OBS over HTTPS -> 401
      const unauthObs = await httpsJsonRequest(`${base}/obs?transparent=1&card=1`);
      expect(unauthObs.status).toBe(401);
      expect(unauthObs.certFingerprint).toBe(st.tlsFingerprint);

      // Authenticated OBS over HTTPS -> 200
      const authObs = await httpsJsonRequest(st.obsTransparentUrl);
      expect(authObs.status).toBe(200);
      expect(authObs.body).toContain('OBS 透明舞台源');

      // Cross-Site WebSocket Hijacking (evil Origin header) -> rejected with 4403
      const cswshCode = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`wss://127.0.0.1:${st.port}/ws?role=obs&token=${encodeURIComponent(st.obsToken!)}`, {
          rejectUnauthorized: false,
          headers: { Origin: 'https://evil-attacker.example' },
        });
        ws.on('close', (code) => resolve(code));
      });
      expect(cswshCode).toBe(4403);

      // Pair over HTTPS -> obtain Bearer token -> connect WSS via first-frame JSON auth (no token in URL!)
      const pairRes = await httpsJsonRequest(`${base}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: st.pairingCode }),
      });
      expect(pairRes.status).toBe(200);
      const { token } = JSON.parse(pairRes.body) as { token: string };

      const wss = new WebSocket(`wss://127.0.0.1:${st.port}/ws?role=remote`, {
        rejectUnauthorized: false,
      });
      await new Promise<void>((resolve, reject) => {
        wss.once('open', () => wss.send(JSON.stringify({ type: 'auth', token })));
        wss.on('message', (d) => {
          if (d.toString('utf8').includes('"auth_ok"')) resolve();
        });
        wss.once('close', (code) => reject(new Error(`Unexpected close ${code}`)));
      });
      const ackPromise = new Promise<string>((resolve) => {
        wss.on('message', (d) => {
          const t = d.toString('utf8');
          if (t.includes('"ack"')) resolve(t);
        });
      });
      wss.send(JSON.stringify({ type: 'playback:toggle' }));
      expect(JSON.parse(await ackPromise)).toEqual({ type: 'ack', accepted: 'playback:toggle' });
      expect(cmds[0]).toEqual({ type: 'playback:toggle' });
      wss.close();

      // Brute-force lockout on /api/pair: 5 wrong codes -> 6th attempt returns 429
      const wrongCode = st.pairingCode === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) {
        const r = await httpsJsonRequest(`${base}/api/pair`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: wrongCode }),
        });
        expect(r.status).toBe(401);
      }
      const lockedRes = await httpsJsonRequest(`${base}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: st.pairingCode }),
      });
      expect(lockedRes.status).toBe(429);
    } finally {
      await srv.stop();
    }
  });

  it('SEC-3: Local media protocol refuses renderer-controlled arbitrary paths, non-media extensions, and NTFS ADS', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-sec-proto-'));
    const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-sec-wav-'));
    try {
      const secretTxt = path.join(tmpDir, 'secrets.txt');
      const secretPem = path.join(tmpDir, 'private.pem');
      const validWav = writeSyntheticWavFile(path.join(otherDir, 'sample.wav'), { durationSec: 0.5, baseFreqHz: 220 });
      fs.writeFileSync(secretTxt, 'TOP_SECRET', 'utf8');
      fs.writeFileSync(secretPem, 'PRIVATE_KEY', 'utf8');

      const policy = createLocalProtocolPolicy();
      // Even if a directory is allowlisted, non-media extensions MUST be blocked (403)!
      allowRootDirectory(policy, tmpDir);
      expect(resolveAuthorizedLocalMediaUrl(policy, secretTxt).ok).toBe(false);
      expect(resolveAuthorizedLocalMediaUrl(policy, secretPem).ok).toBe(false);

      // Unauthorized media file MUST be denied until explicitly authorized by main process
      expect(resolveAuthorizedLocalMediaUrl(policy, validWav).ok).toBe(false);

      // NTFS Alternate Data Stream MUST be denied
      allowLocalFile(policy, validWav);
      expect(resolveAuthorizedLocalMediaUrl(policy, `${validWav}:hidden`).ok).toBe(false);

      // Legitimate main-process-authorized media file succeeds
      const okUrl = resolveAuthorizedLocalMediaUrl(policy, validWav);
      expect(okUrl.ok).toBe(true);
      if (okUrl.ok) {
        const res = handleLocalProtocolRequest(new Request(okUrl.url), policy);
        expect(res.status).toBe(200);
      }

      // Source invariant: media:toLocalUrl handler in main.ts MUST NOT call allowLocalFile!
      const mainSrc = readModularSource(process.cwd(), 'apps/desktop/src/main.ts');
      const handlerMatch = mainSrc.match(/ipcMain\.handle\('media:toLocalUrl'[\s\S]*?\}\);/);
      expect(handlerMatch).not.toBeNull();
      expect(handlerMatch![0]).not.toContain('allowLocalFile(');
      expect(handlerMatch![0]).toContain('resolveAuthorizedLocalMediaUrl(');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.rmSync(otherDir, { recursive: true, force: true });
    }
  });

  it('SEC-4: Credential vault fails closed without OS DPAPI/Keychain and contains zero derivable fallback keys', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-sec-vault-'));
    try {
      const unavailableSafeStorage = {
        isEncryptionAvailable: () => false,
        encryptString: () => {
          throw new Error('should not be called');
        },
        decryptString: () => {
          throw new Error('should not be called');
        },
      };

      // Production default: MUST fail closed and write nothing to disk!
      const prodVault = new DpapiCredentialVault(tmpDir, unavailableSafeStorage);
      expect(() =>
        prodVault.saveProviderCredential({
          provider: 'netease',
          cookieHeader: 'MUSIC_U=secret',
          updatedAt: new Date().toISOString(),
        })
      ).toThrow(/unavailable|refusing/i);
      expect(() => prodVault.setAiApiKey('sk-secret-key')).toThrow(/unavailable|refusing/i);
      expect(() => prodVault.setSyncAuthToken('sync-secret')).toThrow(/unavailable|refusing/i);
      expect(fs.existsSync(prodVault.getVaultFilePath())).toBe(false);

      // Explicit opt-in ephemeral test key uses non-derivable CSPRNG bytes (different per instance!)
      const testVaultA = new DpapiCredentialVault(tmpDir, unavailableSafeStorage, {
        allowEphemeralTestKey: true,
      });
      testVaultA.setAiApiKey('sk-ephemeral-123');
      expect(testVaultA.getAiApiKey()).toBe('sk-ephemeral-123');

      const testVaultB = new DpapiCredentialVault(tmpDir, unavailableSafeStorage, {
        allowEphemeralTestKey: true,
      });
      // Because key is fresh random CSPRNG (NOT derived from userDataDir/COMPUTERNAME), B cannot decrypt A!
      expect(testVaultB.getAiApiKey()).toBeNull();

      // Verify zero deterministic key derivation string remains in vault.ts
      const vaultSrc = fs.readFileSync(path.resolve('apps/desktop/src/vault.ts'), 'utf8');
      expect(vaultSrc).not.toContain('COMPUTERNAME');
      expect(vaultSrc).not.toContain('meloharbor-vault:');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('SEC-5: Windows packaging script enforces hardened Electron Fuses + ASAR integrity validation & ASAR-safe AppPatch', () => {
    const packSrc = fs.readFileSync(path.resolve('scripts/package-win.mjs'), 'utf8');
    expect(packSrc).toContain('flipFuses');
    expect(packSrc).toContain('EnableEmbeddedAsarIntegrityValidation]: true');
    expect(packSrc).toContain('OnlyLoadAppFromAsar]: true');
    expect(packSrc).toContain('RunAsNode]: false');
    expect(packSrc).toContain('EnableNodeOptionsEnvironmentVariable]: false');
    expect(packSrc).toContain('EnableNodeCliInspectArguments]: false');
    expect(packSrc).toContain('EnableCookieEncryption]: true');
    expect(packSrc).toContain('getCurrentFuseWire');

    const patchSrc = fs.readFileSync(path.resolve('scripts/app-patch-builder.mjs'), 'utf8');
    expect(patchSrc).toContain('asarSha256');
    expect(patchSrc).not.toMatch(/['"]resources\/app\.asar['"],/);
  });

  it('SEC-6: External mpv / FFmpeg binary validation blocks arbitrary executables, UNC shares, scripts, and renderer IPC override', () => {
    const maliciousPaths = [
      'C:\\Windows\\System32\\cmd.exe',
      'C:\\Windows\\System32\\calc.exe',
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      '\\\\evil-smb.example\\share\\ffmpeg.exe',
      '\\\\evil-smb.example\\share\\mpv.exe',
      '//evil-smb.example/share/ffmpeg.exe',
      'C:\\Tools\\ffmpeg.bat',
      'C:\\Tools\\mpv.ps1',
      'C:\\Tools\\..\\Windows\\System32\\cmd.exe',
      'C:\\Tools\\ffmpeg.exe:evil',
      '',
    ];
    for (const bad of maliciousPaths) {
      expect(isSafeExternalToolPath(bad, 'ffmpeg'), `ffmpeg must reject ${bad}`).toBe(false);
      expect(isSafeExternalToolPath(bad, 'mpv'), `mpv must reject ${bad}`).toBe(false);
      expect(isSafeMpvBinaryPath(bad), `hifi-engine must reject ${bad}`).toBe(false);
      expect(isSafeFfmpegBinaryPath(bad), `video-export must reject ${bad}`).toBe(false);
    }

    // Bare trusted commands on PATH are allowed
    expect(isSafeExternalToolPath('ffmpeg', 'ffmpeg')).toBe(true);
    expect(isSafeExternalToolPath('mpv', 'mpv')).toBe(true);
    expect(isSafeMpvBinaryPath('mpv')).toBe(true);
    expect(isSafeFfmpegBinaryPath('ffmpeg')).toBe(true);

    // Main process IPC handlers must reject renderer-supplied arbitrary binary paths
    const mainSrc = readModularSource(process.cwd(), 'apps/desktop/src/main.ts');
    const mpvHandler = mainSrc.match(/ipcMain\.handle\('hifi:probeMpv'[\s\S]*?\}\);/);
    const ffHandler = mainSrc.match(/ipcMain\.handle\('analysis:setFfmpegPath'[\s\S]*?\}\);/);
    expect(mpvHandler?.[0]).toContain('渲染进程不允许指定外部 mpv');
    expect(ffHandler?.[0]).toContain('渲染进程不允许指定外部 FFmpeg');
  });

  it('SEC-7: Navidrome cover URLs NEVER write Subsonic auth credentials (u/t/s) into library SQLite DB and cache locally via ephemeral URL', async () => {
    // 1x1 valid PNG bytes
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64'
    );
    const server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (u.pathname === '/rest/getCoverArt.view') {
        expect(u.searchParams.get('id')).toBe('cov99');
        expect(u.searchParams.get('u')).toBe('nasuser');
        expect(u.searchParams.get('t')).toBeTruthy();
        expect(u.searchParams.get('s')).toBeTruthy();
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(tinyPng);
        return;
      }
      if (u.pathname === '/rest/getPlaylists.view') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              version: '1.16.1',
              playlists: { playlist: [{ id: 'pl99', name: 'NAS Priv', coverArt: 'cov99' }] },
            },
          })
        );
        return;
      }
      if (u.pathname === '/rest/getPlaylist.view') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              version: '1.16.1',
              playlist: {
                id: 'pl99',
                name: 'NAS Priv',
                entry: [
                  {
                    id: 'song99',
                    title: '星港夜曲',
                    artist: 'MoYan',
                    album: '私有母带',
                    duration: 200,
                    suffix: 'flac',
                    coverArt: 'cov99',
                  },
                ],
              },
            },
          })
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 'subsonic-response': { status: 'ok', version: '1.16.1', albumList2: { album: [] } } }));
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-sec-nav-'));

    try {
      const nav = new NavidromeMusicProvider();
      const cred: ProviderCredential = {
        provider: 'navidrome',
        cookieHeader: '',
        serverUrl: `http://127.0.0.1:${port}`,
        username: 'nasuser',
        secret: 'SuperSecretNasPass!',
        serverName: 'HomeNAS',
        updatedAt: new Date().toISOString(),
      };

      const pls = await nav.fetchUserPlaylists(cred);
      expect(pls.length).toBeGreaterThanOrEqual(1);
      // Track & playlist objects MUST NOT contain Subsonic auth URLs!
      expect(pls[0].playlist.coverOverride).toBeNull();
      expect(pls[0].tracks[0].coverCacheKey).toBeNull();
      expect(pls[0].tracks[0].providerMeta?.coverArtId).toBe('cov99');
      expect(JSON.stringify(pls)).not.toContain('getCoverArt.view');
      expect(JSON.stringify(pls)).not.toContain('&t=');

      // Even if a caller directly attempts to persist a Subsonic auth URL into SQLite, DB layer MUST strip it!
      const dbPath = path.join(tmpDir, 'lib.db');
      const db = new LibraryDatabase(dbPath);
      const saved = db.upsertTrack({
        ...pls[0].tracks[0],
        coverCacheKey: `http://127.0.0.1:${port}/rest/getCoverArt.view?u=nasuser&t=deadbeef&s=abc123&id=cov99`,
      });
      expect(saved.coverCacheKey).toBeNull();

      const pl = db.createPlaylist({
        playlistId: 'pl_nav_test',
        name: 'NAS',
        kind: 'provider_synced',
        provider: 'navidrome',
        coverOverride: `http://127.0.0.1:${port}/rest/getCoverArt.view?u=nasuser&t=deadbeef&s=abc123&id=cov99`,
      });
      expect(pl.coverOverride).toBeNull();

      // Ephemeral cover cache downloads actual PNG into local covers/ and stores ONLY the local file path!
      const scanner = new LibraryScanner(db, path.join(tmpDir, 'covers'));
      const rep = await scanner.cacheRemoteTrackCovers(10, {
        resolveNavidromeCoverUrl: async (cid) => nav.buildEphemeralCoverArtUrl(cid, cred, 600),
      });
      expect(rep.cached).toBe(1);
      const after = db.getTrackById(saved.trackId);
      expect(after?.coverCacheKey).toBeTruthy();
      expect(after?.coverCacheKey?.startsWith('http')).toBe(false);
      expect(fs.existsSync(after!.coverCacheKey!)).toBe(true);
      db.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('SEC-8: Cloud Sync rejects plaintext HTTP endpoints and supports client-side AES-256-GCM E2EE before upload', async () => {
    // Plaintext HTTP MUST be rejected everywhere by default
    expect(() => validateSyncEndpointUrl('http://sync.example.com')).toThrow(/HTTPS/i);
    expect(() => validateSyncEndpointUrl('http://192.168.1.10:8788')).toThrow(/HTTPS/i);
    expect(() => validateSyncEndpointUrl('http://127.0.0.1:8788')).toThrow(/HTTPS/i);
    expect(() => validateSyncEndpointUrl('https://user:pass@sync.example.com')).toThrow(/内嵌账号或密码/);
    expect(
      () =>
        new SyncProtocolClient({
          endpointUrl: 'http://sync.example.com',
          authToken: 'secret-token',
          deviceId: 'dev-1',
        })
    ).toThrow(/HTTPS/i);
    expect(validateSyncEndpointUrl('https://sync.example.com/')).toBe('https://sync.example.com');

    // Client-side AES-256-GCM E2EE: remote server ONLY sees opaque ciphertext, NEVER plaintext notes!
    const secretNoteText = '这是深夜私密听歌日记正文_DO_NOT_READ_ON_SERVER';
    const secretLyricExcerpt = '远方灯塔下的私密摘录_CONFIDENTIAL';
    const noteRec: SyncRecord = {
      key: 'note:private_1',
      namespace: 'song_note',
      updatedAt: '2026-12-06T23:00:00.000Z',
      payload: {
        noteId: 'private_1',
        trackId: 'tr_1',
        content: secretNoteText,
        lyricExcerpt: secretLyricExcerpt,
      },
    };

    const serverStore = new Map<string, SyncRecord>();
    let lastPushedWireBody = '';
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/buckets')) {
        const b = computeSyncBuckets(Array.from(serverStore.values()));
        return new Response(JSON.stringify({ buckets: serializeBuckets(b), digest: computeRootDigest(b) }), {
          status: 200,
        });
      }
      if (url.endsWith('/v1/diff')) {
        const body = JSON.parse(String(init?.body || '{}')) as { buckets: number[] };
        const set = new Set(body.buckets);
        const subset = Array.from(serverStore.values()).filter((r) => set.has(fnv1a32(r.key) & 0xff));
        return new Response(JSON.stringify({ records: subset }), { status: 200 });
      }
      if (url.endsWith('/v1/push')) {
        lastPushedWireBody = String(init?.body || '');
        const body = JSON.parse(lastPushedWireBody) as { records: SyncRecord[] };
        for (const r of body.records) serverStore.set(r.key, r);
        return new Response(JSON.stringify({ accepted: body.records.length }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof globalThis.fetch;

    const clientA = new SyncProtocolClient({
      endpointUrl: 'https://sync.example.invalid',
      authToken: 'tok-123',
      e2eePassphrase: 'CorrectHorseBatteryStaple#2026',
      deviceId: 'dev-a',
      fetchImpl: mockFetch,
    });
    const pushOutcome = await clientA.runSync([noteRec]);
    expect(pushOutcome.ok).toBe(true);
    expect(pushOutcome.pushed.length).toBe(1);
    // Wire payload seen by sync server MUST NOT contain plaintext!
    expect(lastPushedWireBody).not.toContain(secretNoteText);
    expect(lastPushedWireBody).not.toContain(secretLyricExcerpt);
    expect(isEncryptedSyncPayload(serverStore.get('note:private_1')?.payload)).toBe(true);

    // Device B with SAME passphrase decrypts cleanly
    const clientB = new SyncProtocolClient({
      endpointUrl: 'https://sync.example.invalid',
      authToken: 'tok-123',
      e2eePassphrase: 'CorrectHorseBatteryStaple#2026',
      deviceId: 'dev-b',
      fetchImpl: mockFetch,
    });
    const pullOutcome = await clientB.runSync([]);
    expect(pullOutcome.ok).toBe(true);
    expect(pullOutcome.pulled.length).toBe(1);
    expect(pullOutcome.pulled[0].payload.content).toBe(secretNoteText);
    expect(pullOutcome.pulled[0].payload.lyricExcerpt).toBe(secretLyricExcerpt);

    // Device C with WRONG passphrase MUST fail cleanly
    const clientWrong = new SyncProtocolClient({
      endpointUrl: 'https://sync.example.invalid',
      authToken: 'tok-123',
      e2eePassphrase: 'WrongPassphrase!',
      deviceId: 'dev-c',
      fetchImpl: mockFetch,
    });
    await expect(clientWrong.runSync([])).rejects.toThrow(/解密失败/);
  });

  it('SEC-9: .meloscene import enforces 256 KiB async bounded read and strict field-by-field schema validation', () => {
    expect(MAX_MELOSCENE_BYTES).toBe(256 * 1024);

    // Valid pack passes & strips/coerces unsafe backdrop fields
    const valid = validateMeloScenePack({
      format: 'meloharbor.scene',
      version: '1.0',
      name: '深海静听场景',
      description: '黑金玻璃与适中歌词尺寸',
      createdAt: '2026-12-06T00:00:00.000Z',
      visual: {
        scene: 'startide',
        startidePreset: 'nebula_vortex',
        backdropType: 'video',
        dim: 0.4,
        lyricSize: 64,
        themeAccent: '#e6c37a',
        spark: true,
      },
      eqPreset: 'harbor_warm',
      eqBands: [2, 1.5, 0, -1, 0, 1, 2, 1, 0, -0.5],
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.visualPatch.backdropPath).toBe('');
      expect(valid.data.visualPatch.backdropType).toBe('builtin_harbor');
      expect(valid.data.eqBands).toEqual([2, 1.5, 0, -1, 0, 1, 2, 1, 0, -0.5]);
    }

    // Reject unknown injected field in visual (no blind spread!)
    expect(
      validateMeloScenePack({
        format: 'meloharbor.scene',
        version: '1.0',
        name: 'Bad',
        visual: { scene: 'startide', backdropPath: 'C:\\Windows\\win.ini' },
      }).ok
    ).toBe(false);

    // Reject prototype pollution payload
    const protoJson = JSON.parse(
      '{"format":"meloharbor.scene","version":"1.0","name":"Proto","visual":{"scene":"startide","__proto__":{"polluted":true}}}'
    );
    expect(validateMeloScenePack(protoJson).ok).toBe(false);

    // Reject out-of-range numeric values & NaN/Infinity
    expect(
      validateMeloScenePack({
        format: 'meloharbor.scene',
        version: '1.0',
        name: 'RangeBad',
        visual: { scene: 'startide', dim: 9.9 },
      }).ok
    ).toBe(false);
    expect(
      validateMeloScenePack({
        format: 'meloharbor.scene',
        version: '1.0',
        name: 'NaNBad',
        visual: { scene: 'startide', lyricSize: Number.NaN },
      }).ok
    ).toBe(false);

    // Reject invalid eqBands elements (previously only length === 10 was checked!)
    expect(
      validateMeloScenePack({
        format: 'meloharbor.scene',
        version: '1.0',
        name: 'EqBad',
        visual: { scene: 'startide' },
        eqBands: [0, 0, 0, 0, 999, 0, 0, 0, 0, 0],
      }).ok
    ).toBe(false);
    expect(
      validateMeloScenePack({
        format: 'meloharbor.scene',
        version: '1.0',
        name: 'EqTypeBad',
        visual: { scene: 'startide' },
        eqBands: [0, 0, 'bad', 0, 0, 0, 0, 0, 0, 0],
      }).ok
    ).toBe(false);

    // Main process scene:import MUST NOT call blocking fs.readFileSync and MUST use bounded async read!
    const mainSrc = readModularSource(process.cwd(), 'apps/desktop/src/main.ts');
    const sceneImportIdx = mainSrc.indexOf("ipcMain.handle('scene:import'");
    expect(sceneImportIdx).toBeGreaterThan(-1);
    const sceneImportBlock = mainSrc.slice(sceneImportIdx, sceneImportIdx + 1200);
    expect(sceneImportBlock).not.toContain('readFileSync');
    expect(sceneImportBlock).toContain('readBoundedUtf8File');
    expect(sceneImportBlock).toContain('MAX_MELOSCENE_BYTES');
  });

  it('SEC-10 (Playback UX): Global Spacebar strictly toggles Play/Pause in capture phase and yields only to text inputs / IME', () => {
    const appSrc = fs.readFileSync(path.resolve('apps/renderer/src/App.tsx'), 'utf8');
    expect(appSrc).toContain('isTextEditableElement');
    expect(appSrc).toContain("window.addEventListener('keydown', onKeyDown, true);");
    expect(appSrc).toContain("window.addEventListener('keyup', onKeyUp, true);");
    expect(appSrc).toContain('void togglePlay();');
  });

  it('SEC-11 (Hardening Audit): Strict static-dir boundary check, packaged Ed25519 key pinning, web-bridge URL guard & constant-time Android token check', () => {
    const webSrvSrc = fs.readFileSync(path.resolve('apps/web-server/src/server.ts'), 'utf8');
    expect(webSrvSrc).toContain('targetFile !== rootDir && !targetFile.startsWith(rootDir + path.sep)');
    expect(webSrvSrc).toContain("decodedPath.includes('\\0')");

    const updaterVerifySrc = fs.readFileSync(path.resolve('apps/desktop/src/updater-verify.ts'), 'utf8');
    expect(updaterVerifySrc).toContain('isPackagedAsarRuntime');
    expect(updaterVerifySrc).toContain('if (!isPackagedAsarRuntime())');

    const webBridgeSrc = fs.readFileSync(path.resolve('packages/web-bridge/src/web-bridge.ts'), 'utf8');
    expect(webBridgeSrc).toContain('parsed.username || parsed.password');

    const androidStreamSrc = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/library/LocalMediaStreamServer.kt'),
      'utf8'
    );
    expect(androidStreamSrc).toContain('MessageDigest.isEqual');
  });

  it('SEC-12 (Round-15 Red-Team): IPv6 bracket & hex-mapped IPv4 SSRF defense, malformed Cookie resilience, StageGateway cross-origin API rejection & HiFi mpv protocol guard', async () => {
    // 1. Web-server proxy-guard MUST block IPv6 bracketed loopback, hex-mapped IPv4-in-IPv6, trailing-dot localhost, and embedded credentials
    expect(validateExternalProxyUrl('http://[::1]/secret').ok).toBe(false);
    expect(validateExternalProxyUrl('http://[::ffff:127.0.0.1]/admin').ok).toBe(false);
    expect(validateExternalProxyUrl('http://[::ffff:169.254.169.254]/latest/meta-data').ok).toBe(false);
    expect(validateExternalProxyUrl('http://[::ffff:10.0.0.1]/internal').ok).toBe(false);
    expect(validateExternalProxyUrl('http://localhost./api').ok).toBe(false);
    expect(validateExternalProxyUrl('http://sub.localhost/api').ok).toBe(false);
    expect(validateExternalProxyUrl('https://user:pass@m7.music.126.net/a.mp3').ok).toBe(false);
    expect(
      validateExternalProxyUrl('https://m7.music.126.net/a.mp3', {
        allowedHostSuffixes: ['.126.net'],
      }).ok
    ).toBe(true);

    // 2. Web-server MUST NOT crash with HTTP 500 on malformed percent-encoded Cookie headers
    const webSrv = createAuruneWebServer({
      port: 0,
      host: '127.0.0.1',
      corsAllowedOrigins: ['http://127.0.0.1:5180'],
      cookieSecret: 'test-secret-r15',
      staticDir: null,
      rateLimitPerMin: 60,
    });
    await new Promise<void>((resolve) => webSrv.listen(0, '127.0.0.1', () => resolve()));
    const wAddr = webSrv.address();
    const wPort = typeof wAddr === 'object' && wAddr ? wAddr.port : 0;
    try {
      const resp = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port: wPort,
            path: '/api/providers/accounts',
            method: 'GET',
            headers: { Cookie: 'broken=%E0%A4%A; other=ok' },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
          }
        );
        req.on('error', reject);
        req.end();
      });
      expect(resp.status).toBe(200);
      expect(JSON.parse(resp.body)).toHaveLength(4);
    } finally {
      await new Promise<void>((resolve) => webSrv.close(() => resolve()));
    }

    // 3. StageGatewayServer MUST reject cross-origin POST /api/pair (prevents cross-site pairing lockout DoS)
    const gw = new StageGatewayServer({ onCommand: () => {} });
    const st = await gw.configure({ enabled: true, port: 0, allowLanRemote: false, autoEcoOnObsConnect: false });
    try {
      const evilPair = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const payload = JSON.stringify({ code: '000000' });
        const req = http.request(
          {
            host: '127.0.0.1',
            port: st.port,
            path: '/api/pair',
            method: 'POST',
            headers: {
              Origin: 'https://evil.example',
              'Content-Type': 'text/plain',
              'Content-Length': Buffer.byteLength(payload),
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
          }
        );
        req.on('error', reject);
        req.write(payload);
        req.end();
      });
      expect(evilPair.status).toBe(403);

      const remoteHtmlRes = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        http
          .get(`http://127.0.0.1:${st.port}/remote`, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
          })
          .on('error', reject);
      });
      expect(remoteHtmlRes.status).toBe(200);
      expect(remoteHtmlRes.body).toContain('79 套 3D / 词境舞台模式');
    } finally {
      await gw.stop();
    }

    // 4. HiFiMpvController MUST block dangerous mpv pseudo-protocols & flag smuggling before spawning mpv
    const hifi = new HiFiMpvController({
      onClock: () => {},
      onStatus: () => {},
      onTrackEnded: () => {},
    });
    for (const bad of ['edl://!new_stream', 'lavfi://anullsrc', 'av://lavfi:sine', '--script=/tmp/evil.lua', '']) {
      const res = await hifi.loadAndPlay({ sourcePathOrUrl: bad, exclusiveMode: false });
      expect(res.active).toBe(false);
      expect(res.lastError).toContain('不合法');
    }
  });

  it('SEC-13 (Full-Stack Deep Audit): Protocol nosniff/SVG sandbox/bad-URI, Sync 3xx block, ModRuntime pending-RPC non-recursion, Vault concurrency & Android/Audio/UI guards', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-sec13-'));
    try {
      // 1. protocol-core: malformed percent-encoding -> HTTP 400; valid media -> nosniff; SVG -> sandbox CSP
      const policy = createLocalProtocolPolicy();
      allowRootDirectory(policy, tmpDir);
      const svgFile = path.join(tmpDir, 'badge.svg');
      const pngFile = path.join(tmpDir, 'cover.png');
      fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8');
      fs.writeFileSync(pngFile, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      allowLocalFile(policy, svgFile);
      allowLocalFile(policy, pngFile);

      const badResp = await handleLocalProtocolRequest(
        new Request(`meloharbor-local://media/%E0%A4%A?token=${encodeURIComponent(policy.capabilityToken)}`),
        policy
      );
      expect(badResp.status).toBe(400);

      const svgRes = resolveAuthorizedLocalMediaUrl(policy, svgFile);
      expect(svgRes.ok).toBe(true);
      const svgResp = await handleLocalProtocolRequest(new Request(svgRes.ok ? svgRes.url : ''), policy);
      expect(svgResp.status).toBe(200);
      expect(svgResp.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(svgResp.headers.get('Content-Security-Policy')).toContain('sandbox');

      const pngRes = resolveAuthorizedLocalMediaUrl(policy, pngFile);
      expect(pngRes.ok).toBe(true);
      const pngResp = await handleLocalProtocolRequest(new Request(pngRes.ok ? pngRes.url : ''), policy);
      expect(pngResp.status).toBe(200);
      expect(pngResp.headers.get('X-Content-Type-Options')).toBe('nosniff');

      // 2. SyncProtocolClient MUST pass redirect: 'manual' and reject 3xx redirects so Bearer tokens cannot leak off-origin
      let capturedRedirect: RequestInit['redirect'] | undefined;
      const syncClient = new SyncProtocolClient({
        endpointUrl: 'https://sync.example.invalid',
        authToken: 'super-secret-bearer',
        deviceId: 'test-dev',
        fetchImpl: (async (_input: string | URL | Request, init?: RequestInit) => {
          capturedRedirect = init?.redirect;
          return new Response(null, {
            status: 302,
            headers: { Location: 'https://evil.example/steal-token' },
          });
        }) as typeof globalThis.fetch,
      });
      await expect(syncClient.runSync([])).rejects.toThrow(/重定向|302/);
      expect(capturedRedirect).toBe('manual');

      // 3. DpapiCredentialVault writes with unique temp nonce MUST persist cleanly without leaving stale .tmp files
      const vault = new DpapiCredentialVault(
        tmpDir,
        {
          isEncryptionAvailable: () => true,
          encryptString: (s: string) => Buffer.from(s, 'utf8'),
          decryptString: (b: Buffer) => b.toString('utf8'),
        }
      );
      vault.saveProviderCredential({ provider: 'netease', cookieHeader: 'MUSIC_U=aaa', updatedAt: new Date().toISOString() });
      vault.saveProviderCredential({ provider: 'qq', cookieHeader: 'qm_keyst=bbb', updatedAt: new Date().toISOString() });
      vault.saveProviderCredential({ provider: 'kugou', cookieHeader: 't=ccc', updatedAt: new Date().toISOString() });
      expect(vault.getProviderCredential('netease')?.cookieHeader).toBe('MUSIC_U=aaa');
      expect(vault.getProviderCredential('qq')?.cookieHeader).toBe('qm_keyst=bbb');
      expect(vault.getProviderCredential('kugou')?.cookieHeader).toBe('t=ccc');
      expect(fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp'))).toHaveLength(0);

      // 4. AuruneModRuntimeManager MUST NOT stack-overflow on fatal error / terminateMod with multiple in-flight RPCs
      let mockWorkerRef: ModWorkerLike | null = null;
      const mgr = new AuruneModRuntimeManager(
        {
          getBundle: async () => ({ ok: true, scriptCode: 'export default {}' }),
          getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
          controlPlayer: () => {},
          searchLibrary: async () => [],
          getPlaylists: async () => [],
          showToast: () => {},
          storageGet: async () => null,
          storageSet: async () => ({ ok: true }),
          netFetch: async () => ({ ok: false, status: 403, bodyText: '' }),
        },
        {
          rpcTimeoutMs: 5000,
          workerFactory: () => {
            const w: ModWorkerLike = {
              onmessage: null,
              onerror: null,
              postMessage: (msg: unknown) => {
                const m = msg as { kind?: string; id?: number; method?: string };
                if (m.kind === 'host:rpc' && m.method === 'lifecycle:activate') {
                  queueMicrotask(() => w.onmessage?.({ data: { kind: 'mod:rpc:result', id: m.id, ok: true, result: null } }));
                }
                // Deliberately never answer subsequent RPCs to hold multiple pending calls in flight
              },
              terminate: () => {},
            };
            mockWorkerRef = w;
            queueMicrotask(() => w.onmessage?.({ data: { kind: 'mod:ready' } }));
            return w;
          },
        }
      );

      await mgr.syncMods(
        [
          {
            id: 'crash-pending-mod',
            enabled: true,
            installedAt: '2026-12-12T00:00:00Z',
            hasScript: true,
            grantedPermissions: ['player:read'],
            manifest: {
              id: 'crash-pending-mod',
              name: 'Crash Pending Test',
              version: '1.0.0',
              apiVersion: '2.1',
              author: 'MoYan',
              categories: ['source_provider'],
              permissions: ['player:read'],
              entry: 'index.js',
            },
          },
        ],
        false
      );

      const p1 = mgr.searchSourceProvider('crash-pending-mod', 'alpha').catch((e: Error) => e.message);
      const p2 = mgr.searchSourceProvider('crash-pending-mod', 'beta').catch((e: Error) => e.message);
      // Trigger fatal Worker crash while 2 RPCs are pending — previously caused infinite recursion!
      mockWorkerRef!.onmessage?.({ data: { kind: 'mod:fatal', error: 'simulated fatal boom' } });
      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toContain('simulated fatal boom');
      expect(r2).toContain('simulated fatal boom');
      expect(mgr.getSnapshot().statuses['crash-pending-mod']?.state).toBe('error');
      mgr.terminateAll();

      // 5. Static regression guards for Android Kotlin, FFmpeg decoder, AudioCraftEngine, LibraryPage, ScenePanel, PlayerBar & AndroidBridge
      const updaterKt = fs.readFileSync(
        path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/updater/AuruneUpdaterPlugin.kt'),
        'utf8'
      );
      expect(updaterKt).toContain('SafeNetworkGuard.createUpdaterDns');
      expect(updaterKt).toContain('SafeNetworkGuard.executeWithSafeRedirects');
      expect(updaterKt).toContain('MAX_DOWNLOAD_BYTES');

      const sysKt = fs.readFileSync(
        path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/system/AuruneSystemPlugin.kt'),
        'utf8'
      );
      expect(sysKt).toContain('val allowedMimes = setOf("image/png", "image/jpeg", "image/webp", "video/mp4", "video/webm")');
      expect(sysKt).toContain('b64.length > 64 * 1024 * 1024');

      const localStreamKt = fs.readFileSync(
        path.resolve('apps/android/android/app/src/main/java/com/meloharbor/aurune/library/LocalMediaStreamServer.kt'),
        'utf8'
      );
      expect(localStreamKt).toContain('runCatching { afd?.close() }');

      const decoderSrc = fs.readFileSync(path.resolve('packages/audio-analysis/src/decoder.ts'), 'utf8');
      expect(decoderSrc).toContain("stdio: ['ignore', 'pipe', 'ignore']");
      expect(decoderSrc).toContain('fs.renameSync(tmpOut, outputPath)');

      const audioSrc = fs.readFileSync(path.resolve('apps/renderer/src/audio/AudioCraftEngine.ts'), 'utf8');
      expect(audioSrc).toContain('Finaliz');

      const libPageSrc = fs.readFileSync(path.resolve('apps/renderer/src/pages/LibraryPage.tsx'), 'utf8');
      expect(libPageSrc).toContain('const playlistsHydrated = ready || playlists.length > 0;');

      const scenePanelSrc = readModularSource(process.cwd(), 'apps/renderer/src/components/ScenePanel.tsx');
      expect(scenePanelSrc).toContain('if (!open || !sleepTimer.active) return;');

      const androidBridgeSrc = fs.readFileSync(path.resolve('packages/android-bridge/src/android-bridge.ts'), 'utf8');
      expect(androidBridgeSrc).toContain('URL.revokeObjectURL(oldest[1])');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Round 5: closes renderer arbitrary file-write IPC, HTTPS vocal-align SSRF/OOM, web-server SVG/MIME/headers, CSP defense-in-depth, and SPDX/Android notices compliance', async () => {
    // 1. Desktop IPC: videoExport & saveDataUrlPng strictly reject renderer-controlled paths / non-PNG payloads
    const mediaIpc = fs.readFileSync(
      path.resolve('apps/desktop/src/ipc/register-media-export-ipc.ts'),
      'utf8'
    );
    expect(mediaIpc).not.toContain('let targetPath = params.explicitPath');
    expect(mediaIpc).not.toContain('let targetPath = request.outputPath');
    expect(mediaIpc).toContain('PNG_MAGIC');
    expect(mediaIpc).toContain('MAX_PNG_DATA_URL_BYTES');
    expect(mediaIpc).toContain('MAX_FAST_MP4_BYTES');

    // 2. Desktop IPC: audio:fetchForVocalAlign enforces public HTTPS anti-SSRF + bounded streaming reader
    const vocalIpc = fs.readFileSync(
      path.resolve('apps/desktop/src/ipc/register-audio-vocal-ipc.ts'),
      'utf8'
    );
    expect(vocalIpc).toContain('isSafePublicHttpsUrl');
    expect(vocalIpc).toContain('readBoundedResponseBytes');
    expect(vocalIpc).not.toContain('const ab = await resp.arrayBuffer();');

    // 3. Renderer CSP defense-in-depth (object-src 'none', base-uri 'self', form-action 'self', zero 'unsafe-eval')
    const indexHtml = fs.readFileSync(path.resolve('apps/renderer/index.html'), 'utf8');
    expect(indexHtml).toContain("object-src 'none'");
    expect(indexHtml).toContain("base-uri 'self'");
    expect(indexHtml).toContain("form-action 'self'");
    expect(indexHtml).toContain("'wasm-unsafe-eval'");
    expect(indexHtml).not.toContain("'unsafe-eval'");

    // 4. Companion web-server LIVE HTTP check: SVG sandbox CSP + X-Content-Type-Options + X-Frame-Options + trusted proxy Secure cookie
    const tmpStatic = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-sec-web-'));
    let srv: ReturnType<typeof createAuruneWebServer> | null = null;
    try {
      fs.writeFileSync(path.join(tmpStatic, 'test.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8');
      srv = createAuruneWebServer({
        port: 0,
        host: '127.0.0.1',
        corsAllowedOrigins: ['http://127.0.0.1:5180'],
        cookieSecret: 'sec-round5-test-secret',
        staticDir: tmpStatic,
        rateLimitPerMin: 60,
      });
      await new Promise<void>((resolve) => srv!.listen(0, '127.0.0.1', () => resolve()));
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      const svgRes = await fetch(`http://127.0.0.1:${port}/test.svg`);
      expect(svgRes.status).toBe(200);
      expect(svgRes.headers.get('content-security-policy')).toContain('sandbox');
      expect(svgRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(svgRes.headers.get('x-frame-options')).toBe('DENY');

      const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(healthRes.headers.get('referrer-policy')).toBe('no-referrer');

      const webSrvSrc = fs.readFileSync(path.resolve('apps/web-server/src/server.ts'), 'utf8');
      expect(webSrvSrc).toContain('sanitizeStreamContentType');
      expect(webSrvSrc).toContain('isTrustedLocalProxy && req.headers[\'x-forwarded-proto\'] === \'https\'');
    } finally {
      if (srv) await new Promise<void>((resolve) => srv!.close(() => resolve()));
      fs.rmSync(tmpStatic, { recursive: true, force: true });
    }

    // 5. Open-source license & SPDX compliance: global.css SPDX + Android THIRD-PARTY-LICENSES includes chinese-s2t (ISC)
    const globalCssHead = fs.readFileSync(path.resolve('apps/renderer/src/styles/global.css'), 'utf8').slice(0, 120);
    expect(globalCssHead).toContain('SPDX-License-Identifier: GPL-3.0-only');
    const androidLicenses = fs.readFileSync(
      path.resolve('apps/android/android/app/src/main/assets/notices/THIRD-PARTY-LICENSES.txt'),
      'utf8'
    );
    expect(androidLicenses).toContain('chinese-s2t');
    expect(androidLicenses).toContain('aurune-dsp');
  });
});
