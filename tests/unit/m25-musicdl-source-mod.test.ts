// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  isAllowedModFetchUrl,
  isAllowedModLoopbackUrl,
  isAllowedModStreamUrl,
  parseAuruneModArchive,
  validateAuruneModManifest,
  type MeloModItem,
  type ModNetFetchRequest,
} from '@meloharbor/shared';
import {
  AuruneModRuntimeManager,
  type ModWorkerFactory,
  type ModWorkerLike,
} from '../../packages/mod-runtime/src/index';
import { MeloModManager } from '../../apps/desktop/src/melomod-loader';

const SDK_ROOT = path.resolve(process.cwd(), 'Aurune-Mod-SDK');
const MOD_DIR = path.join(SDK_ROOT, 'examples', '05-musicdl-source-bridge');
const PACKED_ARCHIVE = path.join(SDK_ROOT, 'dist-examples', 'musicdl-source-bridge.aurunemod');

/** Minimal VM-backed Web Worker harness executing the real `buildModWorkerBootstrapSource`. */
function createVmWorkerFactory(): ModWorkerFactory {
  return (_modId: string, bootstrapSource: string): ModWorkerLike => {
    let terminated = false;
    let workerOnMessage: ((ev: { data: unknown }) => void) | null = null;
    const handle: ModWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(data: unknown) {
        if (terminated) return;
        queueMicrotask(() => {
          if (!terminated && workerOnMessage) {
            workerOnMessage({ data });
          }
        });
      },
      terminate() {
        terminated = true;
      },
    };

    const sandboxSelf: Record<string, unknown> = {
      postMessage(data: unknown) {
        if (terminated) return;
        queueMicrotask(() => {
          if (!terminated && handle.onmessage) {
            handle.onmessage({ data });
          }
        });
      },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      URL,
      URLSearchParams,
      Map,
      Set,
      Promise,
      JSON,
      Math,
      Date,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      Error,
      encodeURIComponent,
      decodeURIComponent,
      console,
    };
    sandboxSelf.self = sandboxSelf;
    sandboxSelf.globalThis = sandboxSelf;

    const ctx = vm.createContext(sandboxSelf);
    vm.runInContext(bootstrapSource, ctx);
    workerOnMessage = sandboxSelf.onmessage as ((ev: { data: unknown }) => void) | null;
    return handle;
  };
}

describe('M25: Forward & Reverse Cross-Verification for CharlesPikachu/musicdl Aurune Source Mod', () => {
  it('REVERSE: strictly enforces loopback port whitelist and blocks SSRF / privilege escalation', () => {
    expect(isAllowedModLoopbackUrl('http://127.0.0.1:28419/api/search?q=test', [28419]).allowed).toBe(true);
    expect(isAllowedModLoopbackUrl('http://localhost:28419/api/health', [28419]).allowed).toBe(true);

    // Reverse attacks: undeclared port, privileged port, RFC1918 LAN, AWS metadata, credentials, protocol mismatch
    expect(isAllowedModLoopbackUrl('http://127.0.0.1:28420/api/health', [28419]).allowed).toBe(false);
    expect(isAllowedModLoopbackUrl('http://127.0.0.1:80/api/health', [80]).allowed).toBe(false);
    expect(isAllowedModLoopbackUrl('http://192.168.1.10:28419/api/health', [28419]).allowed).toBe(false);
    expect(isAllowedModLoopbackUrl('http://169.254.169.254:28419/latest/meta-data/', [28419]).allowed).toBe(false);
    expect(isAllowedModLoopbackUrl('http://10.0.0.1:28419/api/health', [28419]).allowed).toBe(false);
    expect(isAllowedModLoopbackUrl('http://user:pass@127.0.0.1:28419/api/health', [28419]).allowed).toBe(false);
    expect(isAllowedModLoopbackUrl('https://127.0.0.1:28419/api/health', [28419]).allowed).toBe(false);

    // Without net:loopback permission, loopback fetch & loopback audio stream are both strictly denied
    expect(
      isAllowedModFetchUrl('http://127.0.0.1:28419/api/health', ['net:https'], ['lrclib.net'], [28419]).allowed
    ).toBe(false);
    expect(
      isAllowedModStreamUrl('http://127.0.0.1:28419/api/stream?id=abc', ['net:https'], [28419]).allowed
    ).toBe(false);

    // With net:loopback permission, authorized loopback stream & public HTTPS stream pass, while LAN HTTPS stays blocked
    expect(
      isAllowedModStreamUrl('http://127.0.0.1:28419/api/stream?id=abc', ['net:loopback'], [28419]).allowed
    ).toBe(true);
    expect(
      isAllowedModStreamUrl('https://cdn.example.com/audio.flac', ['net:loopback'], [28419]).allowed
    ).toBe(true);
    expect(
      isAllowedModStreamUrl('https://192.168.1.5/audio.flac', ['net:loopback'], [28419]).allowed
    ).toBe(false);

    // Manifest rejecting net:loopback without valid localBridgePorts
    expect(
      validateAuruneModManifest({
        schemaVersion: 2,
        apiVersion: '2.0',
        id: 'bad-loopback-mod',
        name: 'Bad Loopback Mod',
        version: '1.0.0',
        author: 'Test',
        categories: ['source_provider'],
        permissions: ['net:loopback'],
        entry: 'entry.js',
      }).valid
    ).toBe(false);
    expect(
      validateAuruneModManifest({
        schemaVersion: 2,
        apiVersion: '2.0',
        id: 'bad-port-mod',
        name: 'Bad Port Mod',
        version: '1.0.0',
        author: 'Test',
        categories: ['source_provider'],
        permissions: ['net:loopback'],
        localBridgePorts: [80],
        entry: 'entry.js',
      }).valid
    ).toBe(false);
  });

  it('FORWARD + REVERSE: desktop MeloModManager inspects, installs, and enforces net:loopback + safeMode on packed .aurunemod', async () => {
    expect(fs.existsSync(PACKED_ARCHIVE)).toBe(true);
    const parsedArchive = await parseAuruneModArchive(new Uint8Array(fs.readFileSync(PACKED_ARCHIVE)));
    expect(parsedArchive.ok).toBe(true);
    expect(parsedArchive.files?.['manifest.json']).toBeDefined();
    expect(parsedArchive.files?.['entry.js']).toBeDefined();
    expect(parsedArchive.files?.['bridge/musicdl_bridge.py']).toBeDefined();

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m25-'));
    try {
      const mgr = new MeloModManager(tmpDir);
      const inspected = await mgr.inspectFile(PACKED_ARCHIVE);
      expect(inspected.ok).toBe(true);
      expect(inspected.manifest?.id).toBe('musicdl-source-bridge');
      expect(inspected.manifest?.localBridgePorts).toEqual([28419]);
      expect(inspected.permissions).toContain('net:loopback');

      const installed = await mgr.importFromFileAsync(PACKED_ARCHIVE);
      expect(installed.ok).toBe(true);

      // Forward: allowed loopback port passes
      expect(mgr.validateNetFetch('musicdl-source-bridge', 'http://127.0.0.1:28419/api/search?q=test').allowed).toBe(true);
      // Reverse: unapproved port, LAN IP, and undeclared HTTPS domain all blocked
      expect(mgr.validateNetFetch('musicdl-source-bridge', 'http://127.0.0.1:28420/api/search?q=test').allowed).toBe(false);
      expect(mgr.validateNetFetch('musicdl-source-bridge', 'http://192.168.1.5:28419/api/health').allowed).toBe(false);
      expect(mgr.validateNetFetch('musicdl-source-bridge', 'https://evil.example.com/steal').allowed).toBe(false);

      // Reverse: safeMode cuts off loopback immediately
      mgr.setSafeMode(true);
      expect(mgr.validateNetFetch('musicdl-source-bridge', 'http://127.0.0.1:28419/api/health').allowed).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('FORWARD: executes real musicdl entry.js inside sandboxed Worker for search, resolveStream, lyrics, import with modId, and config reload', async () => {
    const manifestRaw = JSON.parse(fs.readFileSync(path.join(MOD_DIR, 'manifest.json'), 'utf8'));
    const validated = validateAuruneModManifest(manifestRaw);
    expect(validated.valid && validated.manifest).toBeTruthy();
    const entryCode = fs.readFileSync(path.join(MOD_DIR, 'entry.js'), 'utf8');

    const kv = new Map<string, unknown>();
    const importedCalls: Array<{ playlistName: string; count: number; modId?: string }> = [];
    const fetchedUrls: string[] = [];

    const runtime = new AuruneModRuntimeManager(
      {
        allowScriptMods: true,
        getBundle: async () => ({ ok: true, scriptCode: entryCode }),
        getPlayerState: () => ({
          isPlaying: true,
          currentTimeSec: 12,
          durationSec: 240,
          volume: 0.8,
          track: {
            trackId: 't1',
            title: '宿敌',
            artist: '许嵩',
            album: '天龙八部',
            source: 'local',
            durationMs: 240000,
          },
        }),
        controlPlayer: () => {},
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        importExternalTracks: async (playlistName, tracks, modId) => {
          importedCalls.push({ playlistName, count: tracks.length, modId });
          return { imported: tracks.length };
        },
        showToast: () => {},
        storageGet: async (_modId, key) => kv.get(key) ?? null,
        storageSet: async (_modId, key, val) => {
          kv.set(key, val);
          return { ok: true };
        },
        netFetch: async (_modId, req: ModNetFetchRequest) => {
          fetchedUrls.push(req.url);
          if (req.url.includes('/api/health')) {
            return {
              ok: true,
              status: 200,
              bodyText: JSON.stringify({
                ok: true,
                musicdlVersion: '2.5.1',
                availableSources: ['NeteaseMusicClient', 'QQMusicClient'],
              }),
            };
          }
          if (req.url.includes('/api/search')) {
            return {
              ok: true,
              status: 200,
              bodyText: JSON.stringify({
                ok: true,
                tracks: [
                  {
                    id: 'trk_flac_01',
                    source: 'NeteaseMusicClient',
                    sourceLabel: '网易云',
                    title: '宿敌',
                    artist: '许嵩',
                    album: '天龙八部',
                    durationMs: 263000,
                    codec: 'FLAC',
                    lossless: true,
                    directUrl: 'https://cdn.example.com/sudi.flac',
                    coverProxyUrl: 'http://127.0.0.1:28419/api/cover?id=trk_flac_01',
                  },
                ],
              }),
            };
          }
          if (req.url.includes('/api/resolve')) {
            return {
              ok: true,
              status: 200,
              bodyText: JSON.stringify({
                ok: true,
                id: 'trk_flac_01',
                proxyUrl: 'http://127.0.0.1:28419/api/stream?id=trk_flac_01',
                streamUrl: 'https://cdn.example.com/sudi.flac',
              }),
            };
          }
          if (req.url.includes('/api/lyrics')) {
            return {
              ok: true,
              status: 200,
              bodyText: JSON.stringify({
                ok: true,
                lrcText: '[00:01.00]当恩怨各一半 我怎么圈揽',
                sourceLabel: 'Mod · Musicdl (网易云)',
              }),
            };
          }
          return { ok: false, status: 404, bodyText: '' };
        },
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 5000 }
    );

    const modItem: MeloModItem = {
      id: 'musicdl-source-bridge',
      manifest: validated.manifest!,
      enabled: true,
      installedAt: new Date().toISOString(),
      sourceFileName: 'musicdl-source-bridge.aurunemod',
      stageModeId: 'mod:musicdl-source-bridge',
      runtimeFormat: 'archive_v2',
      hasScript: true,
      grantedPermissions: validated.manifest!.permissions,
    };

    await runtime.syncMods([modItem], false);
    const snap = runtime.getSnapshot();
    expect(snap.statuses['musicdl-source-bridge']?.state).toBe('running');
    expect(snap.sourceProviders.some((s) => s.modId === 'musicdl-source-bridge')).toBe(true);
    expect(snap.lyricProviders.some((s) => s.modId === 'musicdl-source-bridge')).toBe(true);
    expect(snap.slots['nav.page'].some((s) => s.modId === 'musicdl-source-bridge')).toBe(true);

    // 1. Search tracks via sourceProvider
    const candidates = await runtime.searchSourceProvider('musicdl-source-bridge', '宿敌');
    expect(candidates).toHaveLength(1);
    expect(candidates[0].id).toBe('trk_flac_01');
    expect(candidates[0].lossless).toBe(true);
    expect(candidates[0].codec).toBe('FLAC');
    expect(candidates[0].streamUrl).toBe('http://127.0.0.1:28419/api/stream?id=trk_flac_01');

    // 2. Resolve playable stream URL
    const resolvedStream = await runtime.resolveSourceStream('musicdl-source-bridge', 'trk_flac_01');
    expect(resolvedStream).toBe('http://127.0.0.1:28419/api/stream?id=trk_flac_01');

    // 3. Query synced lyrics via lyricsProvider (verifies platform suffix `[网易云]` is stripped cleanly)
    const lyricRes = await runtime.queryModLyrics({ title: '宿敌', artist: '许嵩 [网易云]' });
    expect(lyricRes?.lrcText).toContain('当恩怨各一半');
    expect(fetchedUrls.some((u) => u.includes('/api/lyrics') && u.includes(encodeURIComponent('许嵩')) && !u.includes(encodeURIComponent('网易云')))).toBe(true);

    // 4. Import from nav.page preserves modId binding for later loopback playback
    await runtime.dispatchUiAction('musicdl-source-bridge', 'nav.page', 'import-one', 'trk_flac_01');
    expect(importedCalls).toEqual([{ playlistName: 'Musicdl 聚合', count: 1, modId: 'musicdl-source-bridge' }]);

    // 5. Live config:changed event updates selectedSources via ctx.events.on('config:changed')
    runtime.broadcastEvent('config:changed', {
      port: 28419,
      enabledSources: 'QQMusicClient,QobuzMusicClient',
      searchLimitPerSource: 3,
      preferProxyStream: true,
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(kv.get('selectedSources')).toEqual(['QQMusicClient', 'QobuzMusicClient']);

    runtime.terminateAll();
  });

  it('REVERSE: handles offline bridge gracefully without crashing worker and rejects forged loopback stream from non-loopback Mod', async () => {
    const manifestRaw = JSON.parse(fs.readFileSync(path.join(MOD_DIR, 'manifest.json'), 'utf8'));
    const validated = validateAuruneModManifest(manifestRaw);
    const entryCode = fs.readFileSync(path.join(MOD_DIR, 'entry.js'), 'utf8');

    const runtime = new AuruneModRuntimeManager(
      {
        allowScriptMods: true,
        getBundle: async (modId) => {
          if (modId === 'musicdl-source-bridge') return { ok: true, scriptCode: entryCode };
          return {
            ok: true,
            scriptCode: `
              export default defineAuruneMod({
                sourceProvider: {
                  async resolveStream() { return "http://127.0.0.1:28419/api/stream?id=forged"; }
                }
              });
            `,
          };
        },
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => {},
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        showToast: () => {},
        storageGet: async () => null,
        storageSet: async () => ({ ok: true }),
        netFetch: async () => ({ ok: false, status: 503, bodyText: '', error: 'ECONNREFUSED' }),
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 5000 }
    );

    const forgedManifest = validateAuruneModManifest({
      schemaVersion: 2,
      apiVersion: '2.0',
      id: 'untrusted-https-mod',
      name: 'Untrusted HTTPS Mod',
      version: '1.0.0',
      author: 'Test',
      categories: ['source_provider'],
      permissions: ['net:https'],
      networkDomains: ['example.com'],
      entry: 'entry.js',
    });

    await runtime.syncMods(
      [
        {
          id: 'musicdl-source-bridge',
          manifest: validated.manifest!,
          enabled: true,
          installedAt: new Date().toISOString(),
          sourceFileName: 'musicdl-source-bridge.aurunemod',
          stageModeId: 'mod:musicdl-source-bridge',
          runtimeFormat: 'archive_v2',
          hasScript: true,
          grantedPermissions: validated.manifest!.permissions,
        },
        {
          id: 'untrusted-https-mod',
          manifest: forgedManifest.manifest!,
          enabled: true,
          installedAt: new Date().toISOString(),
          sourceFileName: 'forged.aurunemod',
          stageModeId: 'mod:untrusted-https-mod',
          runtimeFormat: 'archive_v2',
          hasScript: true,
          grantedPermissions: ['net:https'],
        },
      ],
      false
    );

    // Offline bridge leaves musicdl worker alive & healthy (degraded UI, zero crash)
    expect(runtime.getSnapshot().statuses['musicdl-source-bridge']?.state).toBe('running');
    // Forged loopback stream from a Mod without `net:loopback` is strictly rejected (returns null)
    const forgedStream = await runtime.resolveSourceStream('untrusted-https-mod', 'any');
    expect(forgedStream).toBeNull();

    runtime.terminateAll();
  });
});
