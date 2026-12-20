// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, afterEach } from 'vitest';
import {
  buildAuruneModArchive,
  computeMasterFxDspParams,
  isAllowedModNetworkUrl,
  parseAuruneModArchive,
  sanitizeModUiNode,
  validateAuruneModManifest,
} from '../../packages/shared/src/index.js';
import {
  AuruneModRuntimeManager,
  buildModWorkerBootstrapSource,
  type ModWorkerFactory,
  type ModWorkerLike,
} from '../../packages/mod-runtime/src/index.js';
import { MeloModManager } from '../../apps/desktop/src/melomod-loader.js';

const tmpDirs: string[] = [];
function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

/**
 * In-process isolated VM Worker factory for deterministic headless Vitest verification
 * of the real `buildModWorkerBootstrapSource` sandbox code.
 */
function createVmWorkerFactory(): ModWorkerFactory {
  return (_modId, bootstrapSource) => {
    let terminated = false;
    const workerProxy: ModWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(msg: unknown) {
        if (terminated) return;
        queueMicrotask(() => {
          if (terminated) return;
          if (typeof sandboxSelf.onmessage === 'function') {
            sandboxSelf.onmessage({ data: structuredClone(msg) });
          }
        });
      },
      terminate() {
        terminated = true;
      },
    };

    const sandboxSelf: Record<string, unknown> = {
      postMessage(msg: unknown) {
        if (terminated) return;
        queueMicrotask(() => {
          if (terminated) return;
          workerProxy.onmessage?.({ data: structuredClone(msg) });
        });
      },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      Map,
      Set,
      Promise,
      JSON,
      Object,
      Array,
      Number,
      String,
      Boolean,
      Math,
      Date,
      Error,
      encodeURIComponent,
      decodeURIComponent,
    };
    sandboxSelf.self = sandboxSelf;

    const ctx = vm.createContext(sandboxSelf);
    queueMicrotask(() => {
      if (terminated) return;
      try {
        vm.runInContext(bootstrapSource, ctx, { timeout: 2000 });
      } catch (err) {
        workerProxy.onerror?.({ message: (err as Error).message });
      }
    });

    return workerProxy;
  };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const SDK_DIST_DIR = fs.existsSync(path.join(REPO_ROOT, 'Aurune-Mod-SDK', 'dist-examples'))
  ? path.join(REPO_ROOT, 'Aurune-Mod-SDK', 'dist-examples')
  : path.resolve(REPO_ROOT, '..', 'Aurune-Mod-SDK', 'dist-examples');

describe('M20 Aurune Mod Framework v2 — Backward Compatibility, Sandbox, UI Schema & SDK', () => {
  it('stays 100% backward-compatible with v1 schemaVersion 1 declarative feature Mods', async () => {
    const mgr = new MeloModManager(makeTmpDir('aurune-mod-v1-'));
    expect(mgr.hasActiveCapability('vip_cross_source_fallback')).toBe(false);
    expect(mgr.hasActiveCapability('lyric_pv_export')).toBe(false);

    const r1 = mgr.importFromObject({
      schemaVersion: 1,
      id: 'compat-v1-cap-a',
      name: 'V1 Feature Compat A',
      version: '1.0.0',
      author: 'QA',
      kind: 'feature_mod',
      capabilities: ['vip_cross_source_fallback'],
    });
    const r2 = mgr.importFromObject({
      schemaVersion: 1,
      id: 'compat-v1-cap-b',
      name: 'V1 Feature Compat B',
      version: '1.0.0',
      author: 'QA',
      kind: 'feature_mod',
      capabilities: ['lyric_pv_export'],
    });
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(mgr.hasActiveCapability('vip_cross_source_fallback')).toBe(true);
    expect(mgr.hasActiveCapability('lyric_pv_export')).toBe(true);

    // Safe Mode immediately suspends both capabilities
    mgr.setSafeMode(true);
    expect(mgr.hasActiveCapability('vip_cross_source_fallback')).toBe(false);
    expect(mgr.hasActiveCapability('lyric_pv_export')).toBe(false);
  });

  it('blocks malicious manifests, wildcards, SSRF hosts, non---mh- CSS, and Zip Slip archives', async () => {
    // 1. Script / prototype injection in declarative manifest
    const badScript = validateAuruneModManifest({
      schemaVersion: 2,
      id: 'evil-mod',
      name: '<script>alert(1)</script>',
      version: '1.0.0',
      author: 'bad',
      categories: ['stage_theme'],
      permissions: [],
    });
    expect(badScript.valid).toBe(false);

    // 2. Wildcard domain and SSRF private IP rejection
    const badWildcard = validateAuruneModManifest({
      schemaVersion: 2,
      id: 'wild-mod',
      name: 'Wildcard',
      version: '1.0.0',
      author: 'dev',
      categories: ['lyric_extension'],
      permissions: ['net:https'],
      networkDomains: ['*.example.com'],
    });
    expect(badWildcard.valid).toBe(false);

    expect(isAllowedModNetworkUrl('https://127.0.0.1/secret', ['127.0.0.1']).allowed).toBe(false);
    expect(isAllowedModNetworkUrl('https://192.168.1.1/admin', ['192.168.1.1']).allowed).toBe(false);
    expect(isAllowedModNetworkUrl('https://169.254.169.254/latest', ['169.254.169.254']).allowed).toBe(false);
    expect(isAllowedModNetworkUrl('http://lrclib.net/api', ['lrclib.net']).allowed).toBe(false);
    expect(isAllowedModNetworkUrl('https://evil.com/api', ['lrclib.net']).allowed).toBe(false);
    expect(isAllowedModNetworkUrl('https://lrclib.net/api/search?q=test', ['lrclib.net']).allowed).toBe(true);

    // 3. Non --mh- CSS variable rejection
    const badCss = validateAuruneModManifest({
      schemaVersion: 2,
      id: 'bad-css-mod',
      name: 'Bad CSS',
      version: '1.0.0',
      author: 'dev',
      categories: ['stage_theme'],
      permissions: [],
      theme: { cssVariables: { '--evil-var': '#ffffff' } },
    });
    expect(badCss.valid).toBe(false);

    // 4. Zip Slip archive rejection
    const cleanZip = buildAuruneModArchive({ 'manifest.json': '{"schemaVersion":2}' });
    // Tamper filename inside central directory + local header to "../evil.json" (same byte length 12 -> wait 13 bytes)
    const rawStr = Buffer.from(cleanZip).toString('latin1');
    const tamperedStr = rawStr.replaceAll('manifest.json', '../evil1.json');
    const tamperedZip = new Uint8Array(Buffer.from(tamperedStr, 'latin1'));
    const parsedSlip = await parseAuruneModArchive(tamperedZip);
    expect(parsedSlip.ok).toBe(false);
    expect(parsedSlip.error).toContain('Zip Slip');
  });

  it('imports all 4 packed Aurune-Mod-SDK examples, runs isolated Worker sandbox, enforces permissions, and honors Safe Mode', async () => {
    const distDir = SDK_DIST_DIR;
    const mgr = new MeloModManager(makeTmpDir('aurune-mod-v2-'));

    const rTheme = await mgr.importFromFileAsync(path.join(distDir, 'midnight-amber.melomod.json'));
    const rPomo = await mgr.importFromFileAsync(path.join(distDir, 'focus-pomodoro-widget.aurunemod'));
    const rFx = await mgr.importFromFileAsync(path.join(distDir, 'warm-vinyl-fx.melomod.json'));
    const rLyric = await mgr.importFromFileAsync(path.join(distDir, 'open-lyric-source-demo.aurunemod'));

    expect(rTheme.ok).toBe(true);
    expect(rPomo.ok).toBe(true);
    expect(rPomo.mod?.hasScript).toBe(true);
    expect(rFx.ok).toBe(true);
    expect(rLyric.ok).toBe(true);

    // Verify domain-whitelisted net validation on open-lyric-source-demo
    expect(mgr.validateNetFetch('open-lyric-source-demo', 'https://lrclib.net/api/search?q=hi').allowed).toBe(true);
    expect(mgr.validateNetFetch('open-lyric-source-demo', 'https://unlisted.example.org/').allowed).toBe(false);
    expect(mgr.validateNetFetch('focus-pomodoro-widget', 'https://lrclib.net/').allowed).toBe(false);

    // Spin up AuruneModRuntimeManager with in-process isolated VM Workers
    const toasts: string[] = [];
    const runtime = new AuruneModRuntimeManager(
      {
        getBundle: async (id) => mgr.getBundle(id),
        getPlayerState: () => ({
          isPlaying: true,
          currentTimeSec: 42,
          durationSec: 210,
          volume: 0.85,
          track: {
            trackId: 't1',
            title: '灯塔来信',
            artist: 'Aurune Demo',
            album: 'Harbor',
            source: 'local',
            durationMs: 210000,
          },
        }),
        controlPlayer: () => undefined,
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        showToast: (m) => toasts.push(m),
        storageGet: async (id, k) => mgr.storageGet(id, k),
        storageSet: async (id, k, v) => mgr.storageSet(id, k, v),
        netFetch: async (id, req) => {
          const check = mgr.validateNetFetch(id, req.url);
          if (!check.allowed) return { ok: false, status: 403, bodyText: '', error: check.reason };
          return {
            ok: true,
            status: 200,
            bodyText: JSON.stringify([
              { id: 1, trackName: '灯塔来信', artistName: 'Aurune Demo', syncedLyrics: '[00:01.00]海风吹过港湾' },
            ]),
          };
        },
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 3000 }
    );

    const { mods, safeMode } = mgr.list();
    await runtime.syncMods(mods, safeMode);

    const snap = runtime.getSnapshot();
    // Declarative AAE-2 presets registered immediately
    expect(snap.audioPresets.length).toBe(2);
    expect(snap.audioPresets.map((p) => p.preset.id)).toContain('warm-vinyl-master');

    // Focus Pomodoro Worker rendered into BOTH home.widget and player.tools
    expect(snap.slots['home.widget'].length).toBe(1);
    expect(snap.slots['home.widget'][0].modId).toBe('focus-pomodoro-widget');
    expect(snap.slots['player.tools'].length).toBe(1);

    // Nav page registered by open-lyric-source-demo
    expect(snap.navPages.length).toBe(1);
    expect(snap.navPages[0].modId).toBe('open-lyric-source-demo');

    // Dispatch UI action to Pomodoro Mod -> triggers toast
    await runtime.dispatchUiAction('focus-pomodoro-widget', 'home.widget', 'toggle-timer');
    expect(toasts.some((t) => t.includes('番茄钟已启动'))).toBe(true);

    // Lyric Provider & Source Provider RPCs work end-to-end
    const lyricRes = await runtime.queryModLyrics({ title: '灯塔来信', artist: 'Aurune Demo' });
    expect(lyricRes?.lrcText).toContain('海风吹过港湾');

    const srcTracks = await runtime.searchSourceProvider('open-lyric-source-demo', '夜曲');
    expect(srcTracks.length).toBe(1);
    expect(srcTracks[0].title).toContain('夜曲');

    // Store flavor compliance: allowScriptMods=false keeps declarative AAE-2 presets but skips scripts
    await runtime.syncMods(mods, true);
    const safeSnap = runtime.getSnapshot();
    expect(safeSnap.slots['home.widget'].length).toBe(0);
    expect(safeSnap.audioPresets.length).toBe(0);
    expect(safeSnap.navPages.length).toBe(0);

    // Clean removal wipes KV and scripts
    mgr.remove('focus-pomodoro-widget');
    expect(mgr.storageGet('focus-pomodoro-widget', 'completedCount')).toBeNull();
  });

  it('sanitizes declarative UI nodes against excessive depth and invalid types', () => {
    expect(sanitizeModUiNode({ type: 'raw_html', html: '<img onerror=alert(1)>' })).toBeNull();
    const clean = sanitizeModUiNode({
      type: 'card',
      title: 'Safe Card',
      children: [{ type: 'button', label: 'Click', actionId: 'go', variant: 'gold' }],
    });
    expect(clean?.type).toBe('card');
  });

  it('hardens against multiline imports, toast/UI floods, modId path traversal, and store-flavor script restrictions', async () => {
    const mgr = new MeloModManager(makeTmpDir('aurune-mod-hardening-'));

    // 1. Path traversal modId guard
    expect(mgr.getBundle('../evil').ok).toBe(false);
    expect(mgr.storageGet('../evil', 'k')).toBeNull();
    expect(mgr.storageSet('../evil', 'k', 'v').ok).toBe(false);

    // 2. Multiline import + toast flood rate limit test
    const multilineScript = `
import {
  defineAuruneMod,
  ui
} from '@aurune/mod-sdk';

export default defineAuruneMod({
  async onActivate(ctx) {
    await ctx.ui.updateSlot('home.widget', ui.text('Multiline OK'));
  },
  async onAction(ctx, { actionId }) {
    if (actionId === 'flood-toast') {
      let blocked = 0;
      for (let i = 0; i < 6; i++) {
        try { await ctx.ui.toast('spam ' + i); } catch (_) { blocked++; }
      }
      await ctx.storage.set('blockedToasts', blocked);
    }
  }
});
`;
    const floodZip = buildAuruneModArchive({
      'manifest.json': JSON.stringify({
        schemaVersion: 2,
        apiVersion: '2.0',
        id: 'multiline-flood-test',
        name: 'Multiline & Flood Test',
        version: '1.0.0',
        author: 'QA',
        categories: ['ui_extension'],
        permissions: ['ui:render', 'ui:toast', 'storage:kv'],
        entry: 'entry.js',
        slots: [{ slot: 'home.widget', id: 'mf-home', title: 'MF' }],
      }),
      'entry.js': multilineScript,
    });
    const zipPath = path.join(makeTmpDir('aurune-mod-pkg-'), 'multiline-flood-test.aurunemod');
    fs.writeFileSync(zipPath, floodZip);
    const imp = await mgr.importFromFileAsync(zipPath);
    expect(imp.ok).toBe(true);

    const toasts: string[] = [];
    const runtime = new AuruneModRuntimeManager(
      {
        getBundle: async (id) => mgr.getBundle(id),
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => undefined,
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        showToast: (m) => toasts.push(m),
        storageGet: async (id, k) => mgr.storageGet(id, k),
        storageSet: async (id, k, v) => mgr.storageSet(id, k, v),
        netFetch: async () => ({ ok: false, status: 403, bodyText: '' }),
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 3000 }
    );

    const { mods } = mgr.list();
    await runtime.syncMods(mods, false);
    expect(runtime.getSnapshot().slots['home.widget'].length).toBe(1);

    await runtime.dispatchUiAction('multiline-flood-test', 'home.widget', 'flood-toast');
    // Only 2 toasts/sec allowed -> 4 out of 6 must be rate-limited!
    expect(toasts.length).toBe(2);
    expect(mgr.storageGet('multiline-flood-test', 'blockedToasts')).toBe(4);
    runtime.terminateAll();

    // 3. Store flavor (allowScriptMods: false) skips scripts cleanly while keeping declarative audio_fx presets
    const distDir = SDK_DIST_DIR;
    await mgr.importFromFileAsync(path.join(distDir, 'warm-vinyl-fx.melomod.json'));
    const storeRuntime = new AuruneModRuntimeManager(
      {
        allowScriptMods: false,
        getBundle: async (id) => mgr.getBundle(id),
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => undefined,
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        showToast: () => undefined,
        storageGet: async () => null,
        storageSet: async () => ({ ok: false }),
        netFetch: async () => ({ ok: false, status: 403, bodyText: '' }),
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 3000 }
    );
    await storeRuntime.syncMods(mgr.list().mods, false);
    const storeSnap = storeRuntime.getSnapshot();
    expect(storeSnap.audioPresets.length).toBe(2);
    expect(storeSnap.slots['home.widget'].length).toBe(0);
    expect(storeSnap.statuses['multiline-flood-test']?.state).toBe('disabled');
  });

  it('runs script Mods with ZERO new Function/eval under strict CSP, fires onDeactivate, honors AAE-2 Mod voicing/spatialMode, guards storageGet & blocks SSRF streams', async () => {
    // 1. P0 CSP Verification: bootstrap MUST contain zero `new Function` / `eval` AND run cleanly when Function/eval throw EvalError!
    const testScript = `
import { defineAuruneMod, ui } from '@aurune/mod-sdk';
export default defineAuruneMod({
  async onActivate(ctx) {
    await ctx.ui.updateSlot('home.widget', ui.text('CSP Strict OK'));
    await ctx.library.importTracks('Mod Playlist', [
      { id: 's1', title: 'Test Song', artist: 'Mod Artist', streamUrl: 'https://cdn.example.com/song.mp3' }
    ]);
  },
  async onDeactivate(ctx) {
    await ctx.ui.toast('clean-deactivated', 'info');
    await ctx.storage.set('cleanDeactivated', true);
  },
  sourceProvider: {
    async searchTracks(_ctx, kw) {
      return [{ id: 't-pub', title: kw, artist: 'A' }, { id: 't-ssrf', title: kw, artist: 'B' }];
    },
    async resolveStream(_ctx, id) {
      if (id === 't-ssrf') return 'https://127.0.0.1/secret.mp3';
      return 'https://cdn.example.com/audio/' + id + '.mp3';
    }
  }
});
`;
    const bootstrap = buildModWorkerBootstrapSource('strict-csp-mod', testScript);
    expect(bootstrap).not.toContain('new Function');
    expect(bootstrap).not.toMatch(/\beval\s*\(/);

    const mgr = new MeloModManager(makeTmpDir('aurune-mod-csp-'));
    const pkg = buildAuruneModArchive({
      'manifest.json': JSON.stringify({
        schemaVersion: 2,
        apiVersion: '2.0',
        id: 'strict-csp-mod',
        name: 'Strict CSP & Lifecycle Mod',
        version: '1.0.0',
        author: 'QA',
        categories: ['ui_extension', 'source_provider'],
        permissions: ['ui:render', 'ui:toast', 'storage:kv', 'library:import'],
        entry: 'entry.js',
        slots: [{ slot: 'home.widget', id: 'csp-home', title: 'CSP' }],
      }),
      'entry.js': testScript,
    });
    const pkgPath = path.join(makeTmpDir('aurune-mod-csp-pkg-'), 'strict-csp-mod.aurunemod');
    fs.writeFileSync(pkgPath, pkg);
    const imp = await mgr.importFromFileAsync(pkgPath);
    expect(imp.ok).toBe(true);

    // Build a strict-CSP VM factory where `eval` & `Function` throw EvalError (mirroring real Electron/Chrome CSP without unsafe-eval!)
    const strictCspWorkerFactory: ModWorkerFactory = (_modId, src) => {
      let terminated = false;
      const proxy: ModWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(msg: unknown) {
          if (terminated) return;
          queueMicrotask(() => {
            if (terminated) return;
            if (typeof sandboxSelf.onmessage === 'function') {
              sandboxSelf.onmessage({ data: structuredClone(msg) });
            }
          });
        },
        terminate() {
          terminated = true;
        },
      };
      const cspBlocked = () => {
        throw new EvalError("Refused to evaluate a string as JavaScript because 'unsafe-eval' is not allowed");
      };
      const sandboxSelf: Record<string, unknown> = {
        postMessage(msg: unknown) {
          if (terminated) return;
          queueMicrotask(() => {
            if (terminated) return;
            proxy.onmessage?.({ data: structuredClone(msg) });
          });
        },
        Function: cspBlocked,
        eval: cspBlocked,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        Map,
        Set,
        Promise,
        JSON,
        Object,
        Array,
        Number,
        String,
        Boolean,
        Math,
        Date,
        Error,
      };
      sandboxSelf.self = sandboxSelf;
      const ctx = vm.createContext(sandboxSelf, { codeGeneration: { strings: false, wasm: false } });
      queueMicrotask(() => {
        if (terminated) return;
        try {
          vm.runInContext(src, ctx, { timeout: 2000 });
        } catch (err) {
          proxy.onerror?.({ message: (err as Error).message });
        }
      });
      return proxy;
    };

    const importedPlaylists: Array<{ name: string; count: number }> = [];
    const toasts: string[] = [];
    const runtime = new AuruneModRuntimeManager(
      {
        getBundle: async (id) => mgr.getBundle(id),
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => undefined,
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        importExternalTracks: async (name, list) => {
          importedPlaylists.push({ name, count: list.length });
          return { imported: list.length };
        },
        showToast: (msg) => {
          toasts.push(msg);
        },
        storageGet: async (id, k) => mgr.storageGet(id, k),
        storageSet: async (id, k, v) => mgr.storageSet(id, k, v),
        netFetch: async () => ({ ok: false, status: 403, bodyText: '' }),
      },
      { workerFactory: strictCspWorkerFactory, rpcTimeoutMs: 3000 }
    );

    await runtime.syncMods(mgr.list().mods, false);
    expect(runtime.getSnapshot().statuses['strict-csp-mod']?.state).toBe('running');
    expect(runtime.getSnapshot().slots['home.widget'].length).toBe(1);
    expect(importedPlaylists).toEqual([{ name: 'Mod Playlist', count: 1 }]);

    // 2. SSRF protection on sourceProvider.resolveStream
    expect(await runtime.resolveSourceStream('strict-csp-mod', 't-pub')).toBe('https://cdn.example.com/audio/t-pub.mp3');
    expect(await runtime.resolveSourceStream('strict-csp-mod', 't-ssrf')).toBeNull();

    // 3. Graceful onDeactivate executes before termination on disable, AND v2.1 blocks storage access once disabled!
    const disabledMods = mgr.setEnabled('strict-csp-mod', false).mods;
    await runtime.syncMods(disabledMods, false);
    expect(toasts.some((t) => t.includes('clean-deactivated'))).toBe(true);
    expect(mgr.storageGet('strict-csp-mod', 'cleanDeactivated')).toBeNull();

    // 3b. Concurrency race test: rapid overlapping re-enable -> disable -> re-enable stays cleanly running!
    const reEnabledMods = mgr.setEnabled('strict-csp-mod', true).mods;
    await Promise.all([
      runtime.syncMods(reEnabledMods, false),
      runtime.syncMods(disabledMods, false),
      runtime.syncMods(reEnabledMods, false),
    ]);
    expect(runtime.getSnapshot().statuses['strict-csp-mod']?.state).toBe('running');
    expect(runtime.getSnapshot().slots['home.widget'].length).toBe(1);
    await runtime.syncMods(disabledMods, false);

    // 4. storageGet defense-in-depth: Mod without storage:kv permission cannot read KV
    const noKvRes = mgr.importFromObject({
      schemaVersion: 2,
      apiVersion: '2.0',
      id: 'no-kv-mod',
      name: 'No KV Mod',
      version: '1.0.0',
      author: 'QA',
      categories: ['stage_theme'],
      permissions: [],
    });
    expect(noKvRes.ok).toBe(true);
    expect(mgr.storageGet('no-kv-mod', 'secret')).toBeNull();

    // 5. AAE-2 Mod Audio Preset customSpatialMode & 5-band customVoicing honored accurately
    const dsp = computeMasterFxDspParams({
      preset: 'custom',
      modPresetId: 'mod:warm-vinyl-audio-fx:warm-vinyl-master',
      customSpatialMode: 'bs2b_nearfield',
      customVoicing: {
        lowShelfDb: 1.6,
        mudCutDb: -0.8,
        presenceDb: 0.9,
        airShelfDb: 0.4,
        fatigueCutDb: -1.2,
      },
      bassBoost: 0.36,
      clarity: 0.28,
      stereoWidth: 0.52,
      tubeWarmth: 0.62,
      crossfeed: 0.38,
      surroundReverb: 0.14,
      convolverEnabled: false,
      convolverMix: 0,
      effectIntensity: 1.0,
    });
    expect(dsp.isBypassed).toBe(false);
    expect(dsp.spatialMode).toBe('bs2b_nearfield');
    expect(dsp.lowShelfDb).toBeCloseTo(1.6, 2);
    expect(dsp.mudCutDb).toBeCloseTo(-0.8, 2);
    expect(dsp.presenceDb).toBeCloseTo(0.9, 2);
    expect(dsp.airShelfDb).toBeCloseTo(0.4, 2);
    expect(dsp.fatigueCutDb).toBeCloseTo(-1.2, 2);

    // 6. Renderer wiring invariants (no theme CSS race, v2 non-theme stage filtering, source playback, canvas roundRect)
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/App.tsx'), 'utf8');
    expect(appSrc).toContain('Unified Theme Token Pipeline');
    expect(appSrc).toContain('mod-nav-tab-');
    const storeSrc = readModularSource(REPO_ROOT, 'apps/renderer/src/stores/usePlayerStore.ts');
    expect(storeSrc).toContain('playExternalModStream');
    expect(storeSrc).toContain('importExternalModTracks');
    expect(storeSrc).toContain("cats.includes('stage_theme')");
    const sourcePanelSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/mods/ModSourceSearchPanel.tsx'), 'utf8');
    expect(sourcePanelSrc).toContain('playModTrackCandidate');
    expect(storeSrc).toContain('resolveSourceStream');
    expect(storeSrc).toContain('playExternalModStream');
    const uiRendererSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/mods/ModUiRenderer.tsx'), 'utf8');
    expect(uiRendererSrc).toContain('traceRoundedRect');
    expect(uiRendererSrc).toContain('resetKey');
  });
});
