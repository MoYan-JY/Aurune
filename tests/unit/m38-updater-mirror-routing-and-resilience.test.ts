// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';
// Copyright © 2026 MoYan
// M38 — Cross-Platform Online Updater: China Self-Host First, Smart Mirror Routing & Resilience

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AURUNE_SELF_HOST_ORIGIN,
  DEFAULT_ANDROID_UPDATE_FEED_URLS,
  DEFAULT_MAC_UPDATE_FEED_URLS,
  DEFAULT_UPDATE_SETTINGS,
  DEFAULT_WIN_UPDATE_FEED_URLS,
  buildOrderedReleaseBaseUrls,
  type UpdateManifest,
  type UpdateSettings,
} from '@meloharbor/shared';
import { DEFAULT_UPDATE_FEED_URLS, MeloUpdaterController } from '../../apps/desktop/src/updater.js';
import { createAndroidBridge } from '../../packages/android-bridge/src/index.js';
import mirrorWorker, { handleMirrorRequest } from '../../tools/aurune-cf-mirror-worker/src/worker.js';
import { onRequest as pagesDlOnRequest } from '../../functions/dl/[[path]].js';
import {
  assertResilientBaseUrls,
  buildOrderedReleaseBaseUrls as buildScriptOrderedBaseUrls,
} from '../../scripts/release-mirror-urls.mjs';
import { buildAndSignAndroidManifest } from '../../scripts/build-android-manifest.mjs';

const REPO_ROOT = path.resolve(__dirname, '../..');
const tempDirs: string[] = [];
const openServers: http.Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startHttpServer(
  handler: http.RequestListener
): Promise<{ server: http.Server; baseUrl: string; port: number }> {
  const server = http.createServer(handler);
  openServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { server, baseUrl: `http://127.0.0.1:${port}`, port };
}

function makeSignedManifest(
  privateKey: crypto.KeyObject,
  opts: {
    version: string;
    displayVersion: string;
    fileName: string;
    payload: Buffer;
    urls: string[];
  }
): { manifestJson: string; sigB64: string; sha256: string } {
  const sha256 = crypto.createHash('sha256').update(opts.payload).digest('hex');
  const manifest: UpdateManifest = {
    schemaVersion: 1,
    platform: 'win32',
    arch: 'x64',
    generatedAt: new Date().toISOString(),
    channels: {
      stable: {
        version: opts.version,
        displayVersion: opts.displayVersion,
        pubDate: new Date().toISOString(),
        forceUpdate: false,
        releaseNotesUrl: 'https://github.com/MoYan-JY/Aurune/releases/latest',
        highlights: [`Release ${opts.displayVersion}`],
        changelogMarkdown: `- ${opts.displayVersion}`,
        artifacts: {
          nsis: {
            fileName: opts.fileName,
            size: opts.payload.length,
            sha256,
            urls: opts.urls,
          },
          portable_exe: {
            fileName: opts.fileName,
            size: opts.payload.length,
            sha256,
            urls: opts.urls,
          },
        },
      },
    },
  };
  const manifestJson = JSON.stringify(manifest);
  const sigB64 = crypto.sign(null, Buffer.from(manifestJson, 'utf8'), privateKey).toString('base64');
  return { manifestJson, sigB64, sha256 };
}

function createController(opts: {
  publicKeyPem: string;
  userDataDir: string;
  feedUrls: string[];
  currentVersion?: string;
  streamIdleTimeoutMs?: number;
  primaryProbeTimeoutMs?: number;
  raceGraceMs?: number;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  directFetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
}): MeloUpdaterController {
  let settings: UpdateSettings = {
    ...DEFAULT_UPDATE_SETTINGS,
    customFeedUrls: opts.feedUrls,
  };
  return new MeloUpdaterController({
    currentVersion: opts.currentVersion ?? '3.3.4-beta.0',
    currentDisplayVersion: 'Beta v3.3.4',
    platform: 'win32',
    arch: 'x64',
    flavor: 'nsis',
    execPath: path.join(opts.userDataDir, 'Aurune.exe'),
    updatesDir: path.join(opts.userDataDir, 'updates'),
    allowLoopbackHttp: true,
    publicKeyPem: opts.publicKeyPem,
    defaultFeedUrls: opts.feedUrls,
    getSettings: async () => settings,
    saveSettings: async (patch) => {
      settings = { ...settings, ...patch };
      return settings;
    },
    onStateChange: () => {},
    streamIdleTimeoutMs: opts.streamIdleTimeoutMs,
    primaryProbeTimeoutMs: opts.primaryProbeTimeoutMs,
    raceGraceMs: opts.raceGraceMs,
    fetchImpl: opts.fetchImpl,
    directFetchImpl: opts.directFetchImpl,
  });
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (openServers.length > 0) {
    const s = openServers.pop()!;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('M38 — Cross-Platform Online Updater: China Self-Host First, Smart Mirror Routing & Resilience', () => {
  describe('1. Single-Source China Self-Host Priority & Zero Nonexistent Direct Probes', () => {
    it('places AURUNE_SELF_HOST_ORIGIN strictly at index 0 across Win, macOS, Android, and Lite', () => {
      expect(AURUNE_SELF_HOST_ORIGIN).toBe('https://aurune.pages.dev/dl');

      expect(DEFAULT_WIN_UPDATE_FEED_URLS[0]).toBe('https://aurune.pages.dev/dl/latest/update-manifest.json');
      expect(DEFAULT_UPDATE_FEED_URLS[0]).toBe('https://aurune.pages.dev/dl/latest/update-manifest.json');
      expect(DEFAULT_MAC_UPDATE_FEED_URLS[0]).toBe('https://aurune.pages.dev/dl/latest/manifest-mac.json');
      expect(DEFAULT_ANDROID_UPDATE_FEED_URLS[0]).toBe('https://aurune.pages.dev/dl/latest/manifest-android.json');

      // China verified fallback must be #2
      expect(DEFAULT_UPDATE_FEED_URLS[1]).toContain('https://gh-proxy.org/');
      expect(DEFAULT_ANDROID_UPDATE_FEED_URLS[1]).toContain('https://gh-proxy.org/');

      // Must NOT contain nonexistent win-stable or android-stable direct GitHub URLs
      for (const u of DEFAULT_UPDATE_FEED_URLS) {
        expect(u).not.toContain('/releases/download/win-stable/');
        expect(u).not.toContain('ghfast.top');
      }
      for (const u of DEFAULT_ANDROID_UPDATE_FEED_URLS) {
        expect(u).not.toContain('/releases/download/android-stable/');
        expect(u).not.toContain('ghfast.top');
      }

      // Verify AuruneLite.cs includes multi-mirror self-host list
      const liteCs = fs.readFileSync(path.join(REPO_ROOT, 'apps/lite-shell/AuruneLite.cs'), 'utf8');
      expect(liteCs).toContain('DefaultFallbackManifestUrls');
      expect(liteCs).toContain('https://aurune.pages.dev/dl/latest/aurune-lite-manifest.json');
      expect(liteCs).toContain('https://gh-proxy.org/');
    });
  });

  describe('2. Desktop Download Failover on Corrupt HTTP 200 & HTML Intercept Pages', () => {
    it('deletes corrupt .part from Mirror #1 and seamlessly succeeds via Mirror #2 (never breaks before SHA-256)', async () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const goodPayload = crypto.randomBytes(64 * 1024);
      const corruptPayload = Buffer.alloc(goodPayload.length, 0xaa); // Same size, wrong SHA-256!

      let m1Hits = 0;
      let m2Hits = 0;

      const mirror2 = await startHttpServer((req, res) => {
        if (req.url === '/Aurune-Setup.exe') {
          m2Hits += 1;
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(goodPayload.length),
          });
          res.end(goodPayload);
          return;
        }
        res.writeHead(404).end();
      });

      let signed!: ReturnType<typeof makeSignedManifest>;
      const mirror1 = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(signed.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(signed.sigB64);
          return;
        }
        if (req.url === '/Aurune-Setup.exe') {
          m1Hits += 1;
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(corruptPayload.length),
          });
          res.end(corruptPayload);
          return;
        }
        res.writeHead(404).end();
      });

      signed = makeSignedManifest(privateKey, {
        version: '3.3.5-beta.0',
        displayVersion: 'Beta v3.3.5',
        fileName: 'Aurune-Setup.exe',
        payload: goodPayload,
        urls: [`${mirror1.baseUrl}/Aurune-Setup.exe`, `${mirror2.baseUrl}/Aurune-Setup.exe`],
      });

      const userDataDir = makeTempDir('aurune-m38-corrupt-');
      const ctrl = createController({
        publicKeyPem: pubPem,
        userDataDir,
        feedUrls: [`${mirror1.baseUrl}/update-manifest.json`],
      });

      const checkSnap = await ctrl.checkForUpdates({ manual: true });
      expect(checkSnap.status).toBe('available');

      const dlSnap = await ctrl.downloadUpdate();
      expect(dlSnap.status).toBe('ready_to_install');
      expect(dlSnap.downloadedFilePath).toBeTruthy();
      expect(m1Hits).toBe(1);
      expect(m2Hits).toBe(1);
      expect(fs.readFileSync(dlSnap.downloadedFilePath!)).toEqual(goodPayload);
    });

    it('rejects text/html rate-limit page on Mirror #1 and succeeds via Mirror #2', async () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const goodPayload = crypto.randomBytes(32 * 1024);

      const mirror2 = await startHttpServer((req, res) => {
        if (req.url === '/Aurune-Setup.exe') {
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(goodPayload.length),
          });
          res.end(goodPayload);
          return;
        }
        res.writeHead(404).end();
      });

      let signed!: ReturnType<typeof makeSignedManifest>;
      const mirror1 = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(signed.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(signed.sigB64);
          return;
        }
        if (req.url === '/Aurune-Setup.exe') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<html><body>Cloudflare rate limit</body></html>');
          return;
        }
        res.writeHead(404).end();
      });

      signed = makeSignedManifest(privateKey, {
        version: '3.3.5-beta.0',
        displayVersion: 'Beta v3.3.5',
        fileName: 'Aurune-Setup.exe',
        payload: goodPayload,
        urls: [`${mirror1.baseUrl}/Aurune-Setup.exe`, `${mirror2.baseUrl}/Aurune-Setup.exe`],
      });

      const ctrl = createController({
        publicKeyPem: pubPem,
        userDataDir: makeTempDir('aurune-m38-html-'),
        feedUrls: [`${mirror1.baseUrl}/update-manifest.json`],
      });

      await ctrl.checkForUpdates({ manual: true });
      const dlSnap = await ctrl.downloadUpdate();
      expect(dlSnap.status).toBe('ready_to_install');
      expect(fs.readFileSync(dlSnap.downloadedFilePath!)).toEqual(goodPayload);
    });
  });

  describe('3. Desktop Stream Stall Watchdog + Cross-Mirror HTTP 206 Resume', () => {
    it('aborts stalled stream at 40%, preserves .part, and completes via HTTP 206 Range resume on Mirror #2', async () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const goodPayload = crypto.randomBytes(100 * 1024);
      const splitOffset = Math.floor(goodPayload.length * 0.4);
      let mirror2RangeHeader: string | undefined;

      const mirror2 = await startHttpServer((req, res) => {
        if (req.url === '/Aurune-Setup.exe') {
          mirror2RangeHeader = req.headers.range;
          const m = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
          if (m) {
            const start = Number(m[1]);
            const slice = goodPayload.subarray(start);
            res.writeHead(206, {
              'Content-Type': 'application/octet-stream',
              'Content-Range': `bytes ${start}-${goodPayload.length - 1}/${goodPayload.length}`,
              'Content-Length': String(slice.length),
              'Accept-Ranges': 'bytes',
            });
            res.end(slice);
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(goodPayload.length),
          });
          res.end(goodPayload);
          return;
        }
        res.writeHead(404).end();
      });

      let signed!: ReturnType<typeof makeSignedManifest>;
      const activeSockets = new Set<import('node:net').Socket>();
      const mirror1 = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(signed.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(signed.sigB64);
          return;
        }
        if (req.url === '/Aurune-Setup.exe') {
          if (req.socket) activeSockets.add(req.socket);
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(goodPayload.length),
            'Accept-Ranges': 'bytes',
          });
          // Send first 40% then intentionally hang without calling res.end()!
          res.write(goodPayload.subarray(0, splitOffset));
          return;
        }
        res.writeHead(404).end();
      });

      signed = makeSignedManifest(privateKey, {
        version: '3.3.5-beta.0',
        displayVersion: 'Beta v3.3.5',
        fileName: 'Aurune-Setup.exe',
        payload: goodPayload,
        urls: [`${mirror1.baseUrl}/Aurune-Setup.exe`, `${mirror2.baseUrl}/Aurune-Setup.exe`],
      });

      const ctrl = createController({
        publicKeyPem: pubPem,
        userDataDir: makeTempDir('aurune-m38-stall-'),
        feedUrls: [`${mirror1.baseUrl}/update-manifest.json`],
        streamIdleTimeoutMs: 250,
      });

      await ctrl.checkForUpdates({ manual: true });
      const dlSnap = await ctrl.downloadUpdate();

      for (const sock of activeSockets) sock.destroy();

      expect(dlSnap.status).toBe('ready_to_install');
      expect(mirror2RangeHeader).toBe(`bytes=${splitOffset}-`);
      expect(fs.readFileSync(dlSnap.downloadedFilePath!)).toEqual(goodPayload);
    });
  });

  describe('4. Parallel Backup Race Anti-Stale-Mirror & Node Affinity + Diagnostics', () => {
    it('picks highest SemVer when fast stale Mirror #1 serves older signed version and slower Mirror #2 serves newer signed version', async () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const payload = Buffer.from('aurune-v336-binary');

      const staleSigned = makeSignedManifest(privateKey, {
        version: '3.3.5-beta.0',
        displayVersion: 'Beta v3.3.5',
        fileName: 'Aurune-v335.exe',
        payload,
        urls: ['http://127.0.0.1:9999/Aurune-v335.exe'],
      });
      const freshSigned = makeSignedManifest(privateKey, {
        version: '3.3.6-beta.0',
        displayVersion: 'Beta v3.3.6',
        fileName: 'Aurune-v336.exe',
        payload,
        urls: ['http://127.0.0.1:9999/Aurune-v336.exe'],
      });

      const staleMirror = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(staleSigned.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(staleSigned.sigB64);
          return;
        }
        res.writeHead(404).end();
      });

      const freshMirror = await startHttpServer((req, res) => {
        setTimeout(() => {
          if (req.url === '/update-manifest.json') {
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(freshSigned.manifestJson);
            return;
          }
          if (req.url === '/update-manifest.sig') {
            res.writeHead(200, { 'Content-Type': 'text/plain' }).end(freshSigned.sigB64);
            return;
          }
          res.writeHead(404).end();
        }, 70);
      });

      // Mirror #0 fails with 503 -> triggers parallel race across staleMirror & freshMirror
      const failingPrimary = await startHttpServer((_req, res) => {
        res.writeHead(503).end('unavailable');
      });

      const ctrl = createController({
        publicKeyPem: pubPem,
        userDataDir: makeTempDir('aurune-m38-race-'),
        currentVersion: '3.3.4-beta.0',
        feedUrls: [
          `${failingPrimary.baseUrl}/update-manifest.json`,
          `${staleMirror.baseUrl}/update-manifest.json`,
          `${freshMirror.baseUrl}/update-manifest.json`,
        ],
        raceGraceMs: 400,
      });

      const snap = await ctrl.checkForUpdates({ manual: true });
      expect(snap.status).toBe('available');
      expect(snap.availableRelease?.version).toBe('3.3.6-beta.0');
    });

    it('prioritizes winning backup mirror host on download after primary failure and summarizes all mirror errors if all fail', async () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const payload = Buffer.from('aurune-affinity-payload');
      const downloadAttemptOrder: string[] = [];

      const deadPrimary = await startHttpServer((req, res) => {
        if (req.url === '/Aurune.exe') downloadAttemptOrder.push('deadPrimary');
        res.writeHead(502).end('bad gateway');
      });

      let signed!: ReturnType<typeof makeSignedManifest>;
      const healthyBackup = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(signed.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(signed.sigB64);
          return;
        }
        if (req.url === '/Aurune.exe') {
          downloadAttemptOrder.push('healthyBackup');
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(payload.length),
          });
          res.end(payload);
          return;
        }
        res.writeHead(404).end();
      });

      signed = makeSignedManifest(privateKey, {
        version: '3.3.5-beta.0',
        displayVersion: 'Beta v3.3.5',
        fileName: 'Aurune.exe',
        payload,
        urls: [`${deadPrimary.baseUrl}/Aurune.exe`, `${healthyBackup.baseUrl}/Aurune.exe`],
      });

      const ctrl = createController({
        publicKeyPem: pubPem,
        userDataDir: makeTempDir('aurune-m38-affinity-'),
        feedUrls: [`${deadPrimary.baseUrl}/update-manifest.json`, `${healthyBackup.baseUrl}/update-manifest.json`],
      });

      await ctrl.checkForUpdates({ manual: true });
      const dlSnap = await ctrl.downloadUpdate();
      expect(dlSnap.status).toBe('ready_to_install');
      // Node affinity MUST hit healthyBackup FIRST without wasting time on deadPrimary!
      expect(downloadAttemptOrder).toEqual(['healthyBackup']);

      // Now verify full-failure diagnostic aggregation across all mirrors
      const deadA = await startHttpServer((_req, res) => res.writeHead(502).end());
      const deadB = await startHttpServer((_req, res) => res.writeHead(404).end());
      const allFailSigned = makeSignedManifest(privateKey, {
        version: '3.3.6-beta.0',
        displayVersion: 'Beta v3.3.6',
        fileName: 'Aurune-fail.exe',
        payload,
        urls: [`${deadA.baseUrl}/Aurune-fail.exe`, `${deadB.baseUrl}/Aurune-fail.exe`],
      });
      const feedOnly = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(allFailSigned.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(allFailSigned.sigB64);
          return;
        }
        res.writeHead(404).end();
      });

      const ctrlFail = createController({
        publicKeyPem: pubPem,
        userDataDir: makeTempDir('aurune-m38-diag-'),
        feedUrls: [`${feedOnly.baseUrl}/update-manifest.json`],
      });
      await ctrlFail.checkForUpdates({ manual: true });
      const errSnap = await ctrlFail.downloadUpdate();
      expect(errSnap.status).toBe('error');
      expect(errSnap.error).toContain('HTTP 502');
      expect(errSnap.error).toContain('HTTP 404');
    });

    it('auto-recovers from Windows ERR_PROXY_CONNECTION_FAILED using directFetchImpl fallback', async () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const payload = Buffer.from('direct-ok');
      const signed = makeSignedManifest(privateKey, {
        version: '3.3.5-beta.0',
        displayVersion: 'Beta v3.3.5',
        fileName: 'Aurune.exe',
        payload,
        urls: ['http://127.0.0.1:1/Aurune.exe'],
      });

      const liveServer = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(signed.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(signed.sigB64);
          return;
        }
        res.writeHead(404).end();
      });

      let directFallbackCount = 0;
      const brokenProxyFetch: typeof fetch = async () => {
        throw new Error('net::ERR_PROXY_CONNECTION_FAILED');
      };
      const directFetch: typeof fetch = async (input, init) => {
        directFallbackCount += 1;
        return globalThis.fetch(input, init);
      };

      const ctrl = createController({
        publicKeyPem: pubPem,
        userDataDir: makeTempDir('aurune-m38-proxy-'),
        feedUrls: [`${liveServer.baseUrl}/update-manifest.json`],
        fetchImpl: brokenProxyFetch,
        directFetchImpl: directFetch,
      });

      const snap = await ctrl.checkForUpdates({ manual: true });
      expect(snap.status).toBe('available');
      expect(snap.availableRelease?.version).toBe('3.3.5-beta.0');
      expect(directFallbackCount).toBeGreaterThanOrEqual(2);
    });
  });

  describe('5. Cloudflare Pages Function (/dl/*) & Worker Anti-Torn-Read + Zero-404-Cache', () => {
    it('serves /dl/health and enforces Cache-Control: no-store + cacheTtlByStatus[404]=0 on manifests/sigs', async () => {
      const healthResp = await pagesDlOnRequest({
        request: new Request('https://aurune.pages.dev/dl/health', { method: 'GET' }),
      });
      expect(healthResp.status).toBe(200);
      expect(healthResp.headers.get('Cache-Control')).toBe('no-store');
      expect(healthResp.headers.get('X-Aurune-Mirror')).toBe('cloudflare-pages');
      const health = (await healthResp.json()) as { ok: boolean; repo: string; endpoints: Record<string, string> };
      expect(health.ok).toBe(true);
      expect(health.repo).toBe('MoYan-JY/Aurune');
      expect(health.endpoints.latest).toBe('https://aurune.pages.dev/dl/latest/update-manifest.json');
      expect(health.endpoints.latestAndroid).toBe('https://aurune.pages.dev/dl/latest/manifest-android.json');

      const seenCfOpts: Array<{ url: string; cf: Record<string, unknown> | undefined }> = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = String(input);
        const cf = (init as unknown as { cf?: Record<string, unknown> })?.cf;
        seenCfOpts.push({ url, cf });
        if (url.includes('/releases/latest/download/manifest-android.json')) {
          return new Response('{"schemaVersion":1,"platform":"android"}', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('not found', { status: 404 });
      });

      const manifestResp = await pagesDlOnRequest({
        request: new Request('https://aurune.pages.dev/dl/latest/manifest-android.json', { method: 'GET' }),
      });
      expect(manifestResp.status).toBe(200);
      expect(manifestResp.headers.get('Cache-Control')).toBe('no-store');
      expect(manifestResp.headers.get('X-Aurune-Mirror')).toBe('cloudflare-pages');
      expect(seenCfOpts.length).toBeGreaterThanOrEqual(1);
      for (const entry of seenCfOpts) {
        expect(entry.cf?.cacheEverything).toBe(false);
        const ttl = entry.cf?.cacheTtlByStatus as Record<string, number> | undefined;
        expect(ttl?.['404']).toBe(0);
        expect(ttl?.['200-299']).toBe(0);
      }
    });

    it('passes HTTP 206 Range headers on /dl/download/<tag>/<file> and blocks arbitrary repos/traversal', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = String(input);
        const range = new Headers(init?.headers).get('Range');
        expect(url).toBe('https://github.com/MoYan-JY/Aurune/releases/download/v3.3.5-beta.0/Aurune.apk');
        expect(range).toBe('bytes=1024-2047');
        return new Response('partial-apk', {
          status: 206,
          headers: {
            'Content-Type': 'application/vnd.android.package-archive',
            'Content-Range': 'bytes 1024-2047/8192',
            'Accept-Ranges': 'bytes',
            'Content-Length': '11',
          },
        });
      });

      const resp = await pagesDlOnRequest({
        request: new Request('https://aurune.pages.dev/dl/download/v3.3.5-beta.0/Aurune.apk', {
          headers: { Range: 'bytes=1024-2047' },
        }),
      });
      expect(resp.status).toBe(206);
      expect(resp.headers.get('Content-Range')).toBe('bytes 1024-2047/8192');
      expect(resp.headers.get('Accept-Ranges')).toBe('bytes');

      // Security check: blocks traversal & arbitrary paths
      const badResp = await handleMirrorRequest(
        new Request('https://aurune.pages.dev/dl/download/..%2fother/evil.apk'),
        { basePath: '/dl', mirrorHeader: 'cloudflare-pages' }
      );
      expect(badResp.status).toBe(404);
      const workerResp = await mirrorWorker.fetch(
        new Request('https://dl.moyan-aurune.workers.dev/proxy/https://evil.test/x.bin')
      );
      expect(workerResp.status).toBe(404);
    });
  });

  describe('6. Manifest Builder 4-Tier Ordered URLs & Anti-Regression Gate', () => {
    it('builds 4-tier ordered URLs with self-host #1 and blocks workers.dev+github-only regression', () => {
      const sharedUrls = buildOrderedReleaseBaseUrls('v3.3.5-beta.0');
      const scriptUrls = buildScriptOrderedBaseUrls('v3.3.5-beta.0');
      expect(scriptUrls).toEqual(sharedUrls);
      expect(scriptUrls).toEqual([
        'https://aurune.pages.dev/dl/download/v3.3.5-beta.0',
        'https://gh-proxy.org/https://github.com/MoYan-JY/Aurune/releases/download/v3.3.5-beta.0',
        'https://dl.moyan-aurune.workers.dev/download/v3.3.5-beta.0',
        'https://github.com/MoYan-JY/Aurune/releases/download/v3.3.5-beta.0',
      ]);

      // Passes gate
      expect(() => assertResilientBaseUrls(scriptUrls)).not.toThrow();
      // Skips loopback-only unit-test URLs
      expect(() => assertResilientBaseUrls(['http://127.0.0.1:18899'])).not.toThrow();
      // MUST REJECT broken legacy workers.dev + github.com only list!
      expect(() =>
        assertResilientBaseUrls([
          'https://dl.moyan-aurune.workers.dev/download/v3.3.5-beta.0',
          'https://github.com/MoYan-JY/Aurune/releases/download/v3.3.5-beta.0',
        ])
      ).toThrow(/Mirror resilience gate FAILED/);

      // Build signed Android manifest using ordered URLs and verify artifact order
      const tmp = makeTempDir('aurune-m38-manifest-');
      const fakeApk = path.join(tmp, 'Aurune-Android-Beta-v2.3.5-direct-arm64-v8a.apk');
      fs.writeFileSync(fakeApk, Buffer.from('PK\x03\x04apk-bytes'));
      const { privateKey } = crypto.generateKeyPairSync('ed25519');
      const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      const res = buildAndSignAndroidManifest({
        apkPath: fakeApk,
        version: '2.3.5-beta.0',
        versionCode: 20305,
        displayVersion: 'Beta v2.3.5',
        baseUrls: scriptUrls,
        privateKeyPem: privPem,
        outDir: path.join(tmp, 'out'),
      });
      const apkUrls = res.manifest.channels.stable.artifacts['arm64-v8a'].urls;
      expect(apkUrls[0]).toBe('https://aurune.pages.dev/dl/download/v3.3.5-beta.0/Aurune-Android-Beta-v2.3.5-direct-arm64-v8a.apk');
      expect(apkUrls[1]).toBe('https://gh-proxy.org/https://github.com/MoYan-JY/Aurune/releases/download/v3.3.5-beta.0/Aurune-Android-Beta-v2.3.5-direct-arm64-v8a.apk');
    });
  });

  describe('7. Android Native Kotlin Guard/Updater & AndroidBridge + UI Verification', () => {
    it('verifies SafeNetworkGuard VPN Fake-IP allowance, mixed-IP filtering & AuruneUpdaterPlugin resilience', () => {
      const guardKt = fs.readFileSync(
        path.join(REPO_ROOT, 'apps/android/android/app/src/main/java/com/meloharbor/aurune/network/SafeNetworkGuard.kt'),
        'utf8'
      );
      expect(guardKt).toContain('TRANSPORT_VPN');
      expect(guardKt).toContain('isVpnFakeIpAddress');
      expect(guardKt).toContain('createUpdaterDns');
      expect(guardKt).toContain('Inet4Address');
      expect(guardKt).toContain('isPureLoopbackOrUnspecified');

      const pluginKt = fs.readFileSync(
        path.join(REPO_ROOT, 'apps/android/android/app/src/main/java/com/meloharbor/aurune/updater/AuruneUpdaterPlugin.kt'),
        'utf8'
      );
      expect(pluginKt).toContain('SELF_HOST_ORIGIN = "https://aurune.pages.dev/dl"');
      expect(pluginKt).toContain('"$SELF_HOST_ORIGIN/latest/manifest-android.json"');
      expect(pluginKt).not.toContain('https://github.com/MoYan-JY/Aurune/releases/download/android-stable/');
      expect(pluginKt).toContain('SafeNetworkGuard.createUpdaterDns');
      expect(pluginKt).toContain('SafeNetworkGuard.executeWithSafeRedirects');
      expect(pluginKt).toContain('Range');
      expect(pluginKt).toContain('text/html');
      expect(pluginKt).toContain('PARTIAL_WAKE_LOCK');
      expect(pluginKt).toContain('WifiLock');
      expect(pluginKt).toContain('StatFs');
      expect(pluginKt).toContain('pruneOrphanStagingDirs');
      expect(pluginKt).toContain('probeExecutor.shutdownNow');

      const verifierKt = fs.readFileSync(
        path.join(REPO_ROOT, 'apps/android/android/app/src/main/java/com/meloharbor/aurune/updater/Ed25519ManifestVerifier.kt'),
        'utf8'
      );
      expect(verifierKt).toContain('val releaseNotesUrl: String');
      expect(verifierKt).toContain('optString("releaseNotesUrl"');

      const updateModalTsx = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/components/UpdateModal.tsx'), 'utf8');
      expect(updateModalTsx).toContain('update-modal-retry-download-btn');
      expect(updateModalTsx).toContain('正在连接镜像节点');

      const scenePanelTsx = readModularSource(REPO_ROOT, 'apps/renderer/src/components/ScenePanel.tsx');
      expect(scenePanelTsx).toContain('android-custom-feed-toggle');
    });

    it('forwards persisted customFeedUrls, exposes direct releaseNotesUrl, and syncs UI state on delta_patch -> full APK fallback', async () => {
      const checkUpdateSpy = vi.fn().mockResolvedValue({
        status: 'available',
        flavor: 'direct',
        currentVersion: '2.3.4-beta.0',
        currentVersionCode: 20304,
        availableVersion: '2.3.5-beta.0',
        availableVersionCode: 20305,
        displayVersion: 'Beta v2.3.5',
        updateMode: 'delta_patch',
        highlights: ['Self-host mirror test'],
        releaseNotesUrl: 'https://github.com/MoYan-JY/Aurune/releases/tag/v3.3.5-beta.0',
        storeUrl: 'https://play.google.com/store/apps/details?id=com.meloharbor.aurune',
        patchFileName: 'Aurune-Android-Beta-v2.3.5-web-patch.zip',
        patchSize: 4_000_000,
        patchSha256: 'a'.repeat(64),
        patchUrls: ['https://aurune.pages.dev/dl/download/v3.3.5-beta.0/Aurune-Android-Beta-v2.3.5-web-patch.zip'],
        patchFileCount: 18,
        apkFileName: 'Aurune-Android-Beta-v2.3.5-direct-arm64-v8a.apk',
        apkSize: 22_000_000,
        apkSha256: 'b'.repeat(64),
        apkUrls: ['https://aurune.pages.dev/dl/download/v3.3.5-beta.0/Aurune-Android-Beta-v2.3.5-direct-arm64-v8a.apk'],
      });

      let progressCb: ((data: Record<string, unknown>) => void) | null = null;
      const emittedStates: Array<{ status: string; updateMode?: string; totalBytes?: number; host?: string | null }> = [];

      const bridge = createAndroidBridge({
        flavor: 'direct',
        plugins: {
          AuruneUpdater: {
            getFlavorInfo: async () => ({ flavor: 'direct', versionName: '2.3.4-beta.0', versionCode: 20304, abi: 'arm64-v8a' }),
            confirmWebPatchHealthy: async () => ({ ok: true }),
            addListener: async (_ev, cb) => {
              progressCb = cb as (data: Record<string, unknown>) => void;
              return { remove: async () => {} };
            },
            checkUpdate: checkUpdateSpy,
            downloadAndStageWebPatch: async () => ({ ok: false, error: '补丁节点临时不可用' }),
            downloadAndVerifyApk: async () => {
              progressCb?.({ phase: 'connecting', receivedBytes: 0, totalBytes: 22_000_000, percent: 0, activeMirrorHost: 'aurune.pages.dev' });
              return { ok: true, filePath: '/data/cache/updates/Aurune-Android-Beta-v2.3.5-direct-arm64-v8a.apk' };
            },
            installVerifiedApk: async () => ({ ok: true }),
            openStorePage: async () => ({ ok: true }),
          },
        },
      });

      await bridge.updaterUpdateSettings({
        customFeedUrls: ['https://my-cn-mirror.example.com/latest/manifest-android.json'],
      });

      bridge.onEvent('updater:state', (snap: unknown) => {
        const s = snap as {
          status: string;
          updateMode?: string;
          progress?: { totalBytes?: number; activeMirrorHost?: string | null } | null;
        };
        emittedStates.push({
          status: s.status,
          updateMode: s.updateMode,
          totalBytes: s.progress?.totalBytes,
          host: s.progress?.activeMirrorHost,
        });
      });

      const checked = await bridge.updaterCheck({ manual: true });
      // Must have automatically read & forwarded saved customFeedUrls!
      expect(checkUpdateSpy).toHaveBeenCalledWith({
        manifestUrls: ['https://my-cn-mirror.example.com/latest/manifest-android.json'],
      });
      // Direct flavor releaseNotesUrl must NOT point to Google Play!
      expect(checked.availableRelease?.releaseNotesUrl).toBe(
        'https://github.com/MoYan-JY/Aurune/releases/tag/v3.3.5-beta.0'
      );
      expect(checked.updateMode).toBe('delta_patch');

      const finalDl = await bridge.updaterDownload();
      expect(finalDl.status).toBe('ready_to_install');
      expect(finalDl.updateMode).toBe('full_package');
      // Must have emitted immediate fallback state with full_package + APK size + connecting host
      expect(
        emittedStates.some(
          (e) => e.status === 'downloading' && e.updateMode === 'full_package' && e.totalBytes === 22_000_000
        )
      ).toBe(true);
      expect(emittedStates.some((e) => e.host === 'aurune.pages.dev')).toBe(true);
    });
  });

  describe('8. Zero-Trust Deep Audit Regression Guards (5xx Race, Content-Range Mismatch, 416 Self-Heal, Header-Then-Hang)', () => {
    it('Worker parallel race selects healthy 200 fallback when <stream>-stable returns 503', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/win-stable/')) {
          return new Response('upstream 503', { status: 503 });
        }
        if (url.includes('/releases/latest/download/update-manifest.json')) {
          return new Response('{"schemaVersion":1,"ok":true}', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('not found', { status: 404 });
      });

      const resp = await pagesDlOnRequest({
        request: new Request('https://aurune.pages.dev/dl/latest/update-manifest.json'),
      });
      expect(resp.status).toBe(200);
      expect(await resp.text()).toContain('"ok":true');
    });

    it('rejects bogus HTTP 206 Content-Range start offset (prevents .part corruption) and self-heals HTTP 416 on single mirror', async () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const goodPayload = crypto.randomBytes(40 * 1024);
      const splitOffset = 12 * 1024;

      // Mirror #1 returns bogus Content-Range starting at 0 when asked for bytes=12288-
      const badRangeMirror = await startHttpServer((req, res) => {
        if (req.url === '/Aurune-Setup.exe') {
          res.writeHead(206, {
            'Content-Type': 'application/octet-stream',
            'Content-Range': `bytes 0-${goodPayload.length - 1}/${goodPayload.length}`,
            'Content-Length': String(goodPayload.length),
          });
          res.end(goodPayload);
          return;
        }
        res.writeHead(404).end();
      });

      // Mirror #2 honors Range accurately
      const goodRangeMirror = await startHttpServer((req, res) => {
        if (req.url === '/Aurune-Setup.exe') {
          const m = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
          const start = m ? Number(m[1]) : 0;
          const slice = goodPayload.subarray(start);
          res.writeHead(m ? 206 : 200, {
            'Content-Type': 'application/octet-stream',
            ...(m ? { 'Content-Range': `bytes ${start}-${goodPayload.length - 1}/${goodPayload.length}` } : {}),
            'Content-Length': String(slice.length),
          });
          res.end(slice);
          return;
        }
        res.writeHead(404).end();
      });

      const signed = makeSignedManifest(privateKey, {
        version: '3.3.5-beta.0',
        displayVersion: 'Beta v3.3.5',
        fileName: 'Aurune-Setup.exe',
        payload: goodPayload,
        urls: [`${badRangeMirror.baseUrl}/Aurune-Setup.exe`, `${goodRangeMirror.baseUrl}/Aurune-Setup.exe`],
      });
      const feedServer = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(signed.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(signed.sigB64);
          return;
        }
        res.writeHead(404).end();
      });

      const userDataDir = makeTempDir('aurune-m38-range-guard-');
      const partDir = path.join(userDataDir, 'updates', '3.3.5-beta.0');
      fs.mkdirSync(partDir, { recursive: true });
      fs.writeFileSync(path.join(partDir, 'Aurune-Setup.exe.part'), goodPayload.subarray(0, splitOffset));

      const ctrl = createController({
        publicKeyPem: pubPem,
        userDataDir,
        feedUrls: [`${feedServer.baseUrl}/update-manifest.json`],
      });
      await ctrl.checkForUpdates({ manual: true });
      const dlSnap = await ctrl.downloadUpdate();
      expect(dlSnap.status).toBe('ready_to_install');
      expect(fs.readFileSync(dlSnap.downloadedFilePath!)).toEqual(goodPayload);

      // Single-mirror HTTP 416 self-heal: returns 416 when Range sent, 200 when retried from byte 0
      let hits416 = 0;
      const healMirror = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(signed416.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(signed416.sigB64);
          return;
        }
        if (req.url === '/Aurune-416.exe') {
          hits416 += 1;
          if (req.headers.range) {
            res.writeHead(416).end();
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(goodPayload.length),
          });
          res.end(goodPayload);
          return;
        }
        res.writeHead(404).end();
      });
      const signed416 = makeSignedManifest(privateKey, {
        version: '3.3.5-beta.0',
        displayVersion: 'Beta v3.3.5',
        fileName: 'Aurune-416.exe',
        payload: goodPayload,
        urls: [`${healMirror.baseUrl}/Aurune-416.exe`],
      });

      const dir416 = makeTempDir('aurune-m38-416-');
      const pDir416 = path.join(dir416, 'updates', '3.3.5-beta.0');
      fs.mkdirSync(pDir416, { recursive: true });
      fs.writeFileSync(path.join(pDir416, 'Aurune-416.exe.part'), Buffer.alloc(1024, 0x11));

      const ctrl416 = createController({
        publicKeyPem: pubPem,
        userDataDir: dir416,
        feedUrls: [`${healMirror.baseUrl}/update-manifest.json`],
      });
      await ctrl416.checkForUpdates({ manual: true });
      const snap416 = await ctrl416.downloadUpdate();
      expect(snap416.status).toBe('ready_to_install');
      expect(hits416).toBe(2);
      expect(fs.readFileSync(snap416.downloadedFilePath!)).toEqual(goodPayload);
    });

    it('bounds mid-body manifest stall under probe timeout and enforces distinct China hosts in assertResilientBaseUrls', async () => {
      // Reject duplicate China host bypass
      expect(() =>
        assertResilientBaseUrls([
          'https://gh-proxy.org/https://github.com/MoYan-JY/Aurune/releases/download/v1',
          'https://gh-proxy.org/https://github.com/MoYan-JY/Aurune/releases/download/v2',
        ])
      ).toThrow(/at least 2 distinct China-direct origins/);

      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const payload = Buffer.from('body-stall-recovery');
      const signed = makeSignedManifest(privateKey, {
        version: '3.3.6-beta.0',
        displayVersion: 'Beta v3.3.6',
        fileName: 'Aurune.exe',
        payload,
        urls: ['http://127.0.0.1:1/Aurune.exe'],
      });

      const sockets = new Set<import('node:net').Socket>();
      const stallingFeed = await startHttpServer((req, res) => {
        if (req.socket) sockets.add(req.socket);
        // Sends HTTP 200 headers immediately then hangs mid-JSON body!
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{"partial":');
      });
      const healthyFeed = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(signed.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(signed.sigB64);
          return;
        }
        res.writeHead(404).end();
      });

      const ctrl = createController({
        publicKeyPem: pubPem,
        userDataDir: makeTempDir('aurune-m38-bodystall-'),
        feedUrls: [`${stallingFeed.baseUrl}/update-manifest.json`, `${healthyFeed.baseUrl}/update-manifest.json`],
        primaryProbeTimeoutMs: 500,
      });

      const snap = await ctrl.checkForUpdates({ manual: true });
      for (const s of sockets) s.destroy();
      expect(snap.status).toBe('available');
      expect(snap.availableRelease?.version).toBe('3.3.6-beta.0');

      // Static check for Android Content-Range + 416 retry & Lite in-loop Ed25519 verification
      const pluginKt = fs.readFileSync(
        path.join(REPO_ROOT, 'apps/android/android/app/src/main/java/com/meloharbor/aurune/updater/AuruneUpdaterPlugin.kt'),
        'utf8'
      );
      expect(pluginKt).toContain('Content-Range 偏移不匹配');
      expect(pluginKt).toContain('retryFromZero = true');

      const liteCs = fs.readFileSync(path.join(REPO_ROOT, 'apps/lite-shell/AuruneLite.cs'), 'utf8');
      expect(liteCs).toContain('Cache-Control');
      expect(liteCs).toContain('INSIDE the mirror loop');
    });

    it('Worker safely handles HTTP 304 null-body responses and bounds stalled <stream>-stable race', async () => {
      // 1) Upstream 304 Not Modified MUST return 304 with null body (never throw TypeError -> 502!)
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        return new Response(null, {
          status: 304,
          headers: { ETag: '"abc123"' },
        });
      });
      const r304 = await handleMirrorRequest(
        new Request('https://aurune.pages.dev/dl/download/v3.3.5-beta.0/Aurune.apk', {
          headers: { 'If-None-Match': '"abc123"' },
        }),
        { basePath: '/dl', mirrorHeader: 'cloudflare-pages' }
      );
      expect(r304.status).toBe(304);
      expect(r304.body).toBeNull();

      // 2) Hung win-stable MUST NOT stall a healthy /releases/latest/download response!
      vi.restoreAllMocks();
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.includes('/win-stable/')) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          });
        }
        return new Response('{"schemaVersion":1,"from":"latest"}', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });
      const t0 = Date.now();
      const raceResp = await handleMirrorRequest(
        new Request('https://aurune.pages.dev/dl/latest/update-manifest.json'),
        { basePath: '/dl', mirrorHeader: 'cloudflare-pages', parallelPrimaryTimeoutMs: 120 }
      );
      expect(raceResp.status).toBe(200);
      expect(await raceResp.text()).toContain('"from":"latest"');
      expect(Date.now() - t0).toBeLessThan(1000);
    });

    it('preserves preferDirectBypassProxy when proxy stays dead and reverse-heals when proxy later recovers', async () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const payload = Buffer.from('proxy-reverse-heal');
      const signed = makeSignedManifest(privateKey, {
        version: '3.3.6-beta.0',
        displayVersion: 'Beta v3.3.6',
        fileName: 'Aurune.exe',
        payload,
        urls: ['http://127.0.0.1:1/Aurune.exe'],
      });

      const liveServer = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(signed.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(signed.sigB64);
          return;
        }
        res.writeHead(404).end();
      });

      let proxyAlive = false;
      let directBlocked = false;
      const proxyFetch = vi.fn(async (input: string, init?: RequestInit) => {
        if (!proxyAlive) throw new Error('net::ERR_PROXY_CONNECTION_FAILED');
        return globalThis.fetch(input, init);
      });
      const directFetch = vi.fn(async (input: string, init?: RequestInit) => {
        if (directBlocked) throw new Error('ETIMEDOUT');
        return globalThis.fetch(input, init);
      });

      const ctrl = createController({
        publicKeyPem: pubPem,
        userDataDir: makeTempDir('aurune-m38-revproxy-'),
        feedUrls: [`${liveServer.baseUrl}/update-manifest.json`],
        fetchImpl: proxyFetch,
        directFetchImpl: directFetch,
      });

      // Step 1: Proxy dead -> self-heals to directFetch and sets preferDirectBypassProxy = true
      const s1 = await ctrl.checkForUpdates({ manual: true });
      expect(s1.status).toBe('available');

      // Step 2: Direct fails while proxy is STILL dead -> error reports ETIMEDOUT (NOT proxy refused!)
      directBlocked = true;
      const s2 = await ctrl.checkForUpdates({ manual: true });
      expect(s2.status).toBe('error');
      expect(s2.error).toContain('ETIMEDOUT');

      // Step 3: User turns ON a working VPN/proxy while direct is blocked -> reverse self-heal succeeds via proxy!
      proxyAlive = true;
      const s3 = await ctrl.checkForUpdates({ manual: true });
      expect(s3.status).toBe('available');
    });

    it('rejects SPA 200 text/html fallback cleanly without false Ed25519 alarm and keeps signing keys out of android-release CI', async () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
      const payload = Buffer.from('spa-fallback-recovery');
      const signed = makeSignedManifest(privateKey, {
        version: '3.3.6-beta.0',
        displayVersion: 'Beta v3.3.6',
        fileName: 'Aurune.exe',
        payload,
        urls: ['http://127.0.0.1:1/Aurune.exe'],
      });

      const spaFallbackPrimary = await startHttpServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body>Aurune SPA index.html</body></html>');
      });
      const healthyBackup = await startHttpServer((req, res) => {
        if (req.url === '/update-manifest.json') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(signed.manifestJson);
          return;
        }
        if (req.url === '/update-manifest.sig') {
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end(signed.sigB64);
          return;
        }
        res.writeHead(404).end();
      });

      // 1) SPA HTML on #1 -> seamlessly fails over to #2
      const ctrlOk = createController({
        publicKeyPem: pubPem,
        userDataDir: makeTempDir('aurune-m38-spa-ok-'),
        feedUrls: [`${spaFallbackPrimary.baseUrl}/update-manifest.json`, `${healthyBackup.baseUrl}/update-manifest.json`],
      });
      const okSnap = await ctrlOk.checkForUpdates({ manual: true });
      expect(okSnap.status).toBe('available');
      expect(okSnap.availableRelease?.version).toBe('3.3.6-beta.0');

      // 2) Only SPA HTML -> reports non-manifest HTML, NOT false Ed25519 security alarm!
      const ctrlOnlySpa = createController({
        publicKeyPem: pubPem,
        userDataDir: makeTempDir('aurune-m38-spa-only-'),
        feedUrls: [`${spaFallbackPrimary.baseUrl}/update-manifest.json`],
      });
      const spaSnap = await ctrlOnlySpa.checkForUpdates({ manual: true });
      expect(spaSnap.status).toBe('error');
      expect(spaSnap.error).toContain('HTML');
      expect(spaSnap.error).not.toContain('安全校验失败');

      // 3) android-release.yml only compiles; signing keys stay offline and `--tag` (4-tier China mirrors)
      //    belongs to the offline release script
      const androidCi = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/android-release.yml'), 'utf8');
      expect(androidCi).not.toContain('secrets.');
      expect(androidCi).not.toContain('action-gh-release');
      expect(androidCi).toContain('contents: read');
      const offlineRelease = fs.readFileSync(path.join(REPO_ROOT, 'scripts/build-android-release.mjs'), 'utf8');
      expect(offlineRelease).toContain("manifestArgs.push('--tag', opts.tag)");

      // 4) Verify Android Kotlin HTML guard + MAX_SIG_BYTES & ScenePanel retry buttons
      const pluginKt = fs.readFileSync(
        path.join(REPO_ROOT, 'apps/android/android/app/src/main/java/com/meloharbor/aurune/updater/AuruneUpdaterPlugin.kt'),
        'utf8'
      );
      expect(pluginKt).toContain('MAX_SIG_BYTES = 4096');
      expect(pluginKt).toContain('返回异常 HTML 页面（非更新清单）');

      const scenePanel = readModularSource(REPO_ROOT, 'apps/renderer/src/components/ScenePanel.tsx');
      expect(scenePanel).toContain('updater-retry-download-btn');
      expect(scenePanel).toContain('android-retry-download-btn');

      // 5) Android silent background check offline stays quietly idle (no red error banner), while manual check surfaces error
      const offlineBridge = createAndroidBridge({
        flavor: 'direct',
        plugins: {
          AuruneUpdater: {
            getFlavorInfo: async () => ({ flavor: 'direct', versionName: '2.3.4-beta.0', versionCode: 20304, abi: 'arm64-v8a' }),
            confirmWebPatchHealthy: async () => ({ ok: true }),
            checkUpdate: async () => ({ status: 'error', flavor: 'direct', error: '检查更新失败：网络不可达' }),
            downloadAndVerifyApk: async () => ({ ok: false }),
            installVerifiedApk: async () => ({ ok: false }),
            openStorePage: async () => ({ ok: false }),
          },
        },
      });
      const silentOffline = await offlineBridge.updaterCheck({ manual: false });
      expect(silentOffline.status).toBe('idle');
      expect(silentOffline.error).toBeNull();
      const manualOffline = await offlineBridge.updaterCheck({ manual: true });
      expect(manualOffline.status).toBe('error');
      expect(manualOffline.error).toContain('网络不可达');
    });
  });
});
