// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  buildAuruneModArchive,
  executeSafeModNetFetch,
  isAllowedModFetchUrl,
  isAllowedModLoopbackUrl,
  isAllowedModStreamUrl,
  parseAuruneModArchive,
  validateAuruneModManifest,
  type MeloModItem,
  type ModCompanionBridgeStatus,
  type ModNetFetchRequest,
} from '@meloharbor/shared';
import {
  AuruneModRuntimeManager,
  type ModWorkerFactory,
  type ModWorkerLike,
} from '../../packages/mod-runtime/src/index';
import { MeloModManager } from '../../apps/desktop/src/melomod-loader';
import {
  ModCompanionBridgeSupervisor,
  getWindowsPythonCandidates,
  isWindowsStorePythonStub,
  parseWindowsPyLauncherList,
  parseWindowsPythonRegistryOutput,
} from '../../apps/desktop/src/mod-bridge-supervisor';
import { LibraryDatabase } from '@meloharbor/library';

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
      expect(inspected.manifest?.localBridgePorts).toEqual([28419, 28420, 28421]);
      expect(inspected.permissions).toContain('net:loopback');

      const installed = await mgr.importFromFileAsync(PACKED_ARCHIVE);
      expect(installed.ok).toBe(true);

      // Forward: allowed loopback port passes
      expect(mgr.validateNetFetch('musicdl-source-bridge', 'http://127.0.0.1:28419/api/search?q=test').allowed).toBe(true);
      expect(mgr.validateNetFetch('musicdl-source-bridge', 'http://127.0.0.1:28420/api/search?q=test').allowed).toBe(true);
      // Reverse: unapproved port, LAN IP, and undeclared HTTPS domain all blocked
      expect(mgr.validateNetFetch('musicdl-source-bridge', 'http://127.0.0.1:28499/api/search?q=test').allowed).toBe(false);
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
    expect(candidates[0].sourceLabel).toBe('网易云');
    expect(candidates[0].modName).toBe('Musicdl');
    expect(candidates[0].modBadge).toBe('Musicdl · 网易云');
    expect(candidates[0].favorite).toBe(true);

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

  it('FORWARD + REVERSE: validates companionBridge security rules, extracts .py on install, and supervises real start/stop lifecycle', async () => {
    const baseManifest = {
      schemaVersion: 2,
      apiVersion: '2.0',
      id: 'companion-test-mod',
      name: 'Companion Test Mod',
      version: '1.0.0',
      author: 'Test',
      categories: ['source_provider'],
      permissions: ['net:loopback'],
      localBridgePorts: [29451],
      entry: 'entry.js',
    };

    // REVERSE: reject non-python runtime (.bat/shell), path traversal, undeclared port, shell metacharacters in pipPackages, missing net:loopback
    expect(
      validateAuruneModManifest({
        ...baseManifest,
        companionBridge: { runtime: 'bat', script: 'bridge/run.bat', port: 29451 },
      }).valid
    ).toBe(false);
    expect(
      validateAuruneModManifest({
        ...baseManifest,
        companionBridge: { runtime: 'python', script: '../evil.py', port: 29451 },
      }).valid
    ).toBe(false);
    expect(
      validateAuruneModManifest({
        ...baseManifest,
        companionBridge: { runtime: 'python', script: 'bridge/app.py', port: 29999 },
      }).valid
    ).toBe(false);
    expect(
      validateAuruneModManifest({
        ...baseManifest,
        companionBridge: {
          runtime: 'python',
          script: 'bridge/app.py',
          port: 29451,
          pipPackages: ['musicdl; rm -rf /'],
        },
      }).valid
    ).toBe(false);
    expect(
      validateAuruneModManifest({
        ...baseManifest,
        permissions: ['ui:render'],
        companionBridge: { runtime: 'python', script: 'bridge/app.py', port: 29451 },
      }).valid
    ).toBe(false);

    // FORWARD: build a minimal .aurunemod with a tiny stdlib Python loopback HTTP server (zero pip dependency needed for fast deterministic test)
    const validManifest = {
      ...baseManifest,
      companionBridge: {
        runtime: 'python',
        script: 'bridge/tiny_server.py',
        port: 29451,
        healthPath: '/api/health',
        autoInstallDeps: false,
        displayName: '测试伴生桥接服务',
      },
    };
    expect(validateAuruneModManifest(validManifest).valid).toBe(true);

    const tinyPy = [
      'import argparse, hashlib, hmac, json, os',
      'from http.server import BaseHTTPRequestHandler, HTTPServer',
      'from urllib.parse import parse_qs, urlparse',
      'class H(BaseHTTPRequestHandler):',
      '    def do_GET(self):',
      '        parsed = urlparse(self.path)',
      '        qs = parse_qs(parsed.query)',
      '        nonce = (self.headers.get("X-Aurune-Nonce") or (qs.get("aurune_nonce") or [""])[0] or "").strip()',
      '        token = os.environ.get("AURUNE_BRIDGE_TOKEN", "").strip()',
      '        hs = hmac.new(token.encode("utf-8"), nonce.encode("utf-8"), hashlib.sha256).hexdigest() if (token and nonce) else ""',
      '        body = json.dumps({',
      '            "ok": True,',
      '            "auruneBridgeProtocol": 2,',
      '            "modId": os.environ.get("AURUNE_MOD_ID", "companion-test-mod"),',
      '            "instanceId": os.environ.get("AURUNE_INSTANCE_ID", ""),',
      '            "handshake": hs,',
      '        }).encode("utf-8")',
      '        self.send_response(200)',
      '        self.send_header("Content-Type", "application/json")',
      '        self.send_header("Content-Length", str(len(body)))',
      '        self.end_headers()',
      '        self.wfile.write(body)',
      '    def log_message(self, *args): pass',
      'p = argparse.ArgumentParser()',
      'p.add_argument("--port", type=int, default=29451)',
      'a = p.parse_args()',
      'HTTPServer(("127.0.0.1", a.port), H).serve_forever()',
    ].join('\n');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m25-sup-'));
    const archivePath = path.join(tmpDir, 'companion-test.aurunemod');
    const statuses: ModCompanionBridgeStatus[] = [];
    const mgr = new MeloModManager(tmpDir);
    const supervisor = new ModCompanionBridgeSupervisor(mgr, (st) => statuses.push(st));

    try {
      const archiveBytes = buildAuruneModArchive({
        'manifest.json': JSON.stringify(validManifest),
        'entry.js': 'export default { onActivate() {} };',
        'bridge/tiny_server.py': tinyPy,
      });
      fs.writeFileSync(archivePath, archiveBytes);

      const installed = await mgr.importFromFileAsync(archivePath, { approveNativeCompanion: true });
      expect(installed.ok).toBe(true);
      const extractedPy = mgr.getCompanionBridgeScriptPath('companion-test-mod');
      expect(extractedPy).toBeTruthy();
      expect(fs.existsSync(extractedPy!)).toBe(true);

      // Start companion bridge automatically when enabled + native-approved
      await supervisor.syncAll();
      expect(statuses.some((s) => s.state === 'starting')).toBe(true);
      expect(statuses.some((s) => s.state === 'running' && s.port === 29451)).toBe(true);

      // Verify live loopback health responds HTTP 200
      const liveOk = await new Promise<boolean>((resolve) => {
        const req = http.get('http://127.0.0.1:29451/api/health', (res) => {
          res.resume();
          resolve(res.statusCode === 200);
        });
        req.on('error', () => resolve(false));
      });
      expect(liveOk).toBe(true);

      // Disabling Mod stops background bridge and emits stopped status toast
      mgr.setEnabled('companion-test-mod', false);
      await supervisor.syncAll();
      await supervisor.stopModBridgeAndWait('companion-test-mod');
      expect(statuses.some((s) => s.state === 'stopped')).toBe(true);

      // Removing Mod cleans up extracted bridge directory
      mgr.remove('companion-test-mod');
      expect(fs.existsSync(extractedPy!)).toBe(false);
    } finally {
      supervisor.stopAll(true);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 25000);

  it('REGRESSION: real Chromium DedicatedWorkerGlobalScope prototype onmessage setter + addEventListener delivers lifecycle:activate', async () => {
    const manifestRaw = JSON.parse(fs.readFileSync(path.join(MOD_DIR, 'manifest.json'), 'utf8'));
    const validated = validateAuruneModManifest(manifestRaw);
    expect(validated.valid && validated.manifest).toBeTruthy();
    const entryCode = fs.readFileSync(path.join(MOD_DIR, 'entry.js'), 'utf8');

    // Faithfully mimics Chromium DedicatedWorkerGlobalScope:
    // - `onmessage` is a prototype accessor setter (shadowing via Object.defineProperty does NOT invoke setter!)
    // - `addEventListener('message', fn)` registers real message listeners
    const chromiumWorkerFactory: ModWorkerFactory = (_modId, bootstrapSource) => {
      let terminated = false;
      const listeners = new Set<(ev: { data: unknown }) => void>();
      let setterListener: ((ev: { data: unknown }) => void) | null = null;

      const proto = {
        addEventListener(type: string, fn: (ev: { data: unknown }) => void) {
          if (type === 'message' && typeof fn === 'function') listeners.add(fn);
        },
        removeEventListener(type: string, fn: (ev: { data: unknown }) => void) {
          if (type === 'message') listeners.delete(fn);
        },
      };
      Object.defineProperty(proto, 'onmessage', {
        get() {
          return setterListener;
        },
        set(fn: ((ev: { data: unknown }) => void) | null) {
          setterListener = typeof fn === 'function' ? fn : null;
        },
        configurable: true,
        enumerable: true,
      });

      const handle: ModWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(data: unknown) {
          if (terminated) return;
          queueMicrotask(() => {
            if (terminated) return;
            for (const fn of listeners) fn({ data });
            if (setterListener) setterListener({ data });
          });
        },
        terminate() {
          terminated = true;
          listeners.clear();
          setterListener = null;
        },
      };

      const sandboxSelf = Object.create(proto) as Record<string, unknown>;
      Object.assign(sandboxSelf, {
        postMessage(data: unknown) {
          if (terminated) return;
          queueMicrotask(() => {
            if (!terminated && handle.onmessage) handle.onmessage({ data });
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
      });
      sandboxSelf.self = sandboxSelf;
      sandboxSelf.globalThis = sandboxSelf;

      const ctx = vm.createContext(sandboxSelf);
      vm.runInContext(bootstrapSource, ctx);
      return handle;
    };

    const runtime = new AuruneModRuntimeManager(
      {
        allowScriptMods: true,
        getBundle: async () => ({ ok: true, scriptCode: entryCode }),
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => {},
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        showToast: () => {},
        storageGet: async () => null,
        storageSet: async () => ({ ok: true }),
        netFetch: async () => ({ ok: false, status: 503, bodyText: '', error: 'offline' }),
      },
      { workerFactory: chromiumWorkerFactory, rpcTimeoutMs: 3000 }
    );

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
      ],
      false
    );

    const snap = runtime.getSnapshot();
    expect(snap.statuses['musicdl-source-bridge']?.state).toBe('running');
    expect(snap.statuses['musicdl-source-bridge']?.lastError).toBeNull();
    expect(snap.slots['nav.page'].some((s) => s.modId === 'musicdl-source-bridge')).toBe(true);
    runtime.terminateAll();
  });

  it('REGRESSION: SQLite setQueueTracks & enqueueTracks safely skip virtual mod:* track IDs without FOREIGN KEY failure', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m25-fk-'));
    const db = new LibraryDatabase(path.join(tmpDir, 'lib.db'));
    try {
      const nativeTrack = db.upsertTrack({
        trackId: 'netease:12345',
        source: 'netease',
        nativeId: '12345',
        filePath: null,
        contentFingerprint: null,
        title: '测试歌曲',
        artist: '测试歌手',
        album: '测试专辑',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 210000,
        audioSpec: { codec: 'FLAC', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
      });

      const snap = db.setQueueTracks(
        ['mod:musicdl-source-bridge:virtual_01', nativeTrack.trackId, 'mod:other:virtual_02'],
        nativeTrack.trackId,
        'manual'
      );
      expect(snap.items).toHaveLength(1);
      expect(snap.items[0].trackId).toBe(nativeTrack.trackId);
      expect(snap.currentQueueItemId).toBe(snap.items[0].queueItemId);

      const snap2 = db.enqueueTracks(['mod:musicdl-source-bridge:virtual_99'], 'next', 'manual');
      expect(snap2.items).toHaveLength(1);

      // Verify ALL other SQLite FK writers safely guard virtual mod:* & modpl:* IDs
      const realPl = db.createPlaylist({ name: '测试自建歌单' });
      db.addTracksToPlaylist('modpl:Musicdl', [nativeTrack.trackId]);
      db.addTracksToPlaylist(realPl.playlistId, ['mod:musicdl-source-bridge:virtual_01', nativeTrack.trackId]);
      expect(db.getPlaylistTracks(realPl.playlistId)).toHaveLength(1);

      const pref = db.saveTrackLyricPrefs('mod:musicdl-source-bridge:virtual_01', { offsetMs: 250 });
      expect(pref.offsetMs).toBe(250);
      db.recordPlayHistory('mod:musicdl-source-bridge:virtual_01', 'startide', 5000);
      expect(() =>
        db.addSongNote({
          trackId: 'mod:musicdl-source-bridge:virtual_01',
          timestampSec: 10,
          lyricExcerpt: '',
          content: 'test',
        })
      ).toThrow(/扩展音源曲目/);
    } finally {
      try {
        db.close();
      } catch {
        // ignore
      }
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // ignore transient Windows SQLite WAL handle
      }
    }
  });

  it('REGRESSION: musicdl_bridge.py persists TrackCache across disable/re-enable restarts, resurrects legacy IDs, and host self-healing rethrows play errors cleanly', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m25-persist-'));
    const cacheFile = path.join(tmpDir, 'track-cache-v1.json');
    const stubPkgDir = path.join(tmpDir, 'stub_py');
    fs.mkdirSync(path.join(stubPkgDir, 'musicdl', 'modules'), { recursive: true });
    fs.writeFileSync(path.join(stubPkgDir, 'musicdl', '__init__.py'), '__version__ = "2.14.2-stub"\n', 'utf8');
    fs.writeFileSync(
      path.join(stubPkgDir, 'musicdl', 'modules', '__init__.py'),
      '',
      'utf8'
    );
    fs.writeFileSync(
      path.join(stubPkgDir, 'musicdl', 'modules', 'sources.py'),
      `
class _FakeSong:
    def __init__(self, identifier, song_name, singers, download_url, ext="flac", lyric="[00:01.00]test"):
        self.identifier = identifier
        self.song_name = song_name
        self.singers = singers
        self.album = "StubAlbum"
        self.download_url = download_url
        self.ext = ext
        self.cover_url = "https://cdn.example.com/cover.jpg"
        self.lyric = lyric
        self.duration_s = 215
        self.source = "KuwoMusicClient"

class KuwoMusicClient:
    default_headers = {"Referer": "https://kuwo.cn/"}
    def __init__(self, **kwargs):
        pass
    def _constructsearchurls(self, keyword, rule, request_overrides):
        return ["https://api.example.com/search"]
    def _search(self, keyword, url, rule, items, prog):
        items.append(_FakeSong("kw_001", "稻香", "周杰伦", "https://cdn.example.com/daoxiang_fresh.flac"))

class MusicClientBuilder:
    REGISTERED_MODULES = {"KuwoMusicClient": KuwoMusicClient}
`,
      'utf8'
    );

    const bridgeDir = path.join(MOD_DIR, 'bridge');
    const { execFileSync } = await import('node:child_process');
    const pyBin = process.platform === 'win32' ? 'python' : 'python3';
    const pyEnv = {
      ...process.env,
      PYTHONUTF8: '1',
      AURUNE_MUSICDL_CACHE_PATH: cacheFile,
    };
    const pySetup = `import json, sys; sys.path.insert(0, ${JSON.stringify(bridgeDir)}); sys.path.insert(0, ${JSON.stringify(stubPkgDir)}); import musicdl_bridge as mb`;

    try {
      // Process #1 (before Mod disable): search populates CACHE and flushes track-cache-v1.json to disk
      const out1 = execFileSync(
        pyBin,
        [
          '-c',
          `${pySetup}; trs, _ = mb.search_all_sources("稻香", ["KuwoMusicClient"], 2, "http://127.0.0.1:28419"); print(json.dumps({"id": trs[0]["id"], "count": len(trs)}))`,
        ],
        { env: pyEnv, encoding: 'utf8', timeout: 15000 }
      ).trim();
      const parsed1 = JSON.parse(out1.split(/\r?\n/).pop() || '{}') as { id?: string; count?: number };
      expect(parsed1.count).toBe(1);
      expect(parsed1.id).toBeTruthy();
      expect(fs.existsSync(cacheFile)).toBe(true);

      // Process #2 (fresh process after Mod disable -> re-enable): reloads disk cache immediately + resurrects unknown legacy ID!
      const out2 = execFileSync(
        pyBin,
        [
          '-c',
          `${pySetup}
hit = mb.CACHE.get(${JSON.stringify(parsed1.id)})
lrc = mb.CACHE.find_lyric("稻香", "周杰伦")
res = mb._resurrect_track("legacy_old_id_888", "稻香", "周杰伦 [酷我]", "", "http://127.0.0.1:28419")
aliased = mb.CACHE.get("legacy_old_id_888")
print(json.dumps({
  "hitUrl": hit["directUrl"] if hit else None,
  "hasLyric": bool(lrc and lrc[0]),
  "resId": res["id"] if res else None,
  "aliasedUrl": aliased["directUrl"] if aliased else None,
}))`,
        ],
        { env: pyEnv, encoding: 'utf8', timeout: 15000 }
      ).trim();
      const parsed2 = JSON.parse(out2.split(/\r?\n/).pop() || '{}') as {
        hitUrl?: string | null;
        hasLyric?: boolean;
        resId?: string | null;
        aliasedUrl?: string | null;
      };
      expect(parsed2.hitUrl).toBe('https://cdn.example.com/daoxiang_fresh.flac');
      expect(parsed2.hasLyric).toBe(true);
      expect(parsed2.resId).toBe('legacy_old_id_888');
      expect(parsed2.aliasedUrl).toBe('https://cdn.example.com/daoxiang_fresh.flac');

      // Verify generic host self-healing wiring (AudioCraftEngine rethrows on healable probe; store persists healed streamUrl)
      const engineSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'apps', 'renderer', 'src', 'audio', 'AudioCraftEngine.ts'),
        'utf8'
      );
      const storeSrc = readModularSource(process.cwd(), 'apps/renderer/src/stores/usePlayerStore.ts');
      expect(engineSrc).toContain('rethrowOnPlayError');
      expect(engineSrc).toContain('suppressErrorToast');
      expect(storeSrc).toContain('rethrowOnPlayError');
      expect(storeSrc).toContain('当前已禁用，请先在设置中重新启用后再播放');
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // ignore
      }
    }
  });

  it('REGRESSION: Windows Python auto-discovery (non-PATH/Registry/py -0p), multi-version range selection, and musicdl v1.2.6 win32/offline UX', async () => {
    // 1. Windows Store stub filtering + py -0p & reg query parsing
    expect(isWindowsStorePythonStub('C:\\Users\\HeNan\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe')).toBe(true);
    expect(isWindowsStorePythonStub('C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python312\\python.exe')).toBe(false);

    const pyListOut = [
      ' -V:3.12 *        C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python312\\python.exe',
      ' -V:3.9           C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python39\\python.exe',
      ' -3.11-64         D:\\Tools\\Python 3.11\\python.exe',
    ].join('\r\n');
    expect(parseWindowsPyLauncherList(pyListOut)).toEqual([
      'C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python312\\python.exe',
      'C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python39\\python.exe',
      'D:\\Tools\\Python 3.11\\python.exe',
    ]);

    const regOut = [
      'HKEY_CURRENT_USER\\SOFTWARE\\Python\\PythonCore\\3.9\\InstallPath',
      '    (Default)    REG_SZ    C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python39\\',
      '    ExecutablePath    REG_SZ    C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python39\\python.exe',
      '',
      'HKEY_CURRENT_USER\\SOFTWARE\\Python\\PythonCore\\3.12\\InstallPath',
      '    (Default)    REG_SZ    C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python312\\',
      '    ExecutablePath    REG_SZ    C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python312\\python.exe',
    ].join('\r\n');
    // Newer 3.12 sorted ahead of 3.9
    expect(parseWindowsPythonRegistryOutput(regOut)).toEqual([
      'C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python312\\python.exe',
      'C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python39\\python.exe',
    ]);

    // Discovers LocalAppData Python even with empty/WindowsApps-only PATH and skips Store stub
    const existingSet = new Set([
      'c:\\users\\henan\\appdata\\local\\microsoft\\windowsapps\\python.exe',
      'c:\\users\\henan\\appdata\\local\\programs\\python\\python312\\python.exe',
      'c:\\users\\henan\\appdata\\local\\programs\\python\\python39\\python.exe',
    ]);
    const winCands = getWindowsPythonCandidates({
      pathEnv: 'C:\\Windows\\system32;C:\\Users\\HeNan\\AppData\\Local\\Microsoft\\WindowsApps',
      localAppData: 'C:\\Users\\HeNan\\AppData\\Local',
      userProfile: 'C:\\Users\\HeNan',
      programFiles: 'C:\\Program Files',
      existsSync: (p) => existingSet.has(p.toLowerCase()),
      readdirSync: (dir) =>
        dir.toLowerCase() === 'c:\\users\\henan\\appdata\\local\\programs\\python'
          ? ['Python39', 'Python312']
          : [],
    });
    expect(winCands.some((c) => isWindowsStorePythonStub(c.bin))).toBe(false);
    expect(winCands[0]?.bin).toBe('C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python312\\python.exe');
    expect(winCands[1]?.bin).toBe('C:\\Users\\HeNan\\AppData\\Local\\Programs\\Python\\Python39\\python.exe');

    // 2. Multi-version range selection: skips Python 3.9.13 and selects Python 3.12.8; reports clear error when only 3.9.13 exists
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m25-pyver-'));
    try {
      const mgr = new MeloModManager(tmp);
      const pkgPath = path.join(tmp, 'pyver.aurunemod');
      fs.writeFileSync(
        pkgPath,
        buildAuruneModArchive({
          'manifest.json': JSON.stringify({
            schemaVersion: 2,
            apiVersion: '2.1',
            id: 'pyver-range-mod',
            name: 'PyVer Range Mod',
            version: '1.0.0',
            author: 'Test',
            categories: ['source_provider'],
            permissions: ['net:loopback'],
            localBridgePorts: [29481],
            companionBridge: {
              runtime: 'python',
              script: 'bridge/app.py',
              port: 29481,
              healthPath: '/api/health',
              autoInstallDeps: false,
              pythonVersionRange: '>=3.10,<3.15',
              displayName: 'Python 版本筛选测试',
            },
            entry: 'entry.js',
          }),
          'entry.js': 'export default {};',
          'bridge/app.py': 'print("ok")',
        })
      );
      const imp = await mgr.importFromFileAsync(pkgPath, { approveNativeCompanion: true });
      expect(imp.ok).toBe(true);

      let onlyPy39 = true;
      const statuses: ModCompanionBridgeStatus[] = [];
      const sup = new ModCompanionBridgeSupervisor(mgr, (st) => statuses.push(st), {
        isPortFree: async () => true,
        execFileFn: async (bin, args) => {
          if (args.includes('--version')) {
            // The second interpreter each platform looks at; every other one is the old 3.9.
            const secondBin =
              process.platform === 'win32' ? 'py' : process.platform === 'darwin' ? '/usr/local/bin/python3' : 'python';
            if (bin !== secondBin) {
              return { ok: true, stdout: 'Python 3.9.13', stderr: '', code: 0 };
            }
            if (bin === secondBin) {
              return onlyPy39
                ? { ok: false, stdout: '', stderr: 'not found', code: 1 }
                : { ok: true, stdout: 'Python 3.12.8', stderr: '', code: 0 };
            }
          }
          return { ok: false, stdout: '', stderr: 'unexpected', code: 1 };
        },
      });

      try {
        await sup.startModBridge(imp.mod!);
        const errSt = statuses.find((s) => s.state === 'error');
        expect(errSt?.message).toContain('>=3.10,<3.15');
        expect(errSt?.message).toContain('Python 3.9.13');
        expect(sup.getBridgeLogs('pyver-range-mod').some((l) => l.includes('[python-error]'))).toBe(true);

        // Now simulate installing Python 3.12.8 on py launcher -> supervisor selects 3.12.8 instead of failing on 3.9.13
        onlyPy39 = false;
        const startP = sup.restartModBridge('pyver-range-mod');
        await new Promise((r) => setTimeout(r, 80));
        sup.stopAll(true);
        await startP;
        expect(sup.getBridgeLogs('pyver-range-mod').some((l) => l.includes('已选用 Python 3.12.8'))).toBe(true);
      } finally {
        sup.stopAll(true);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }

    // 3. executeSafeModNetFetch humanizes raw loopback `fetch failed`
    const loopbackErr = await executeSafeModNetFetch({
      req: { url: 'http://127.0.0.1:28419/api/health' },
      validateUrl: (u) => ({ allowed: true, normalizedUrl: u }),
      httpsFetch: async () => {
        throw new Error('should not use httpsFetch');
      },
      loopbackFetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    expect(loopbackErr.ok).toBe(false);
    expect(loopbackErr.error).toContain('本地桥接服务未连接');

    // 4. musicdl-source-bridge v1.2.6 manifest & entry.js win32 desktop handling + companion status error display
    const manifestRaw = JSON.parse(fs.readFileSync(path.join(MOD_DIR, 'manifest.json'), 'utf8'));
    expect(manifestRaw.version).toBe('1.2.6');
    expect(manifestRaw.companionBridge.pythonVersionRange).toBe('>=3.10,<3.15');

    const entryCode = fs.readFileSync(path.join(MOD_DIR, 'entry.js'), 'utf8');
    const runtime = new AuruneModRuntimeManager(
      {
        allowScriptMods: true,
        getHostInfo: () => ({
          appVersion: '3.4.8',
          apiVersion: '2.1',
          platform: 'win32',
          locale: 'zh-CN',
          accentHex: '#e6c37a',
        }),
        getBundle: async () => ({ ok: true, scriptCode: entryCode }),
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => {},
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        showToast: () => {},
        storageGet: async () => null,
        storageSet: async () => ({ ok: true }),
        netFetch: async () => ({ ok: false, status: 0, bodyText: '', error: 'fetch failed' }),
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 4000 }
    );
    const validated = validateAuruneModManifest(manifestRaw);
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
      ],
      false
    );
    await new Promise((r) => setTimeout(r, 30));
    const navJson = JSON.stringify(runtime.getSnapshot().slots['nav.page'][0]?.node || {});
    expect(navJson).toContain('桌面端启用 Mod 后由 Aurune 自动在后台启动');
    expect(navJson).not.toContain('Web / 移动端请在本机运行');
    expect(navJson).not.toContain('诊断信息：fetch failed');

    await expect(runtime.searchSourceProvider('musicdl-source-bridge', '稻香')).rejects.toThrow(
      /Python 3\.10/
    );
    runtime.terminateAll();
  });
});
