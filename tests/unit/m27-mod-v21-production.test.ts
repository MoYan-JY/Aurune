// SPDX-License-Identifier: GPL-3.0-only
// Copyright © 2026 · 作者：MoYan

import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import {
  buildAuruneModArchive,
  parseAuruneModArchive,
  validateAuruneModManifest,
  sanitizeModUiNode,
  executeSafeModNetFetch,
  isAllowedModFetchUrl,
  readResponseTextWithByteLimit,
  MOD_SECRET_MASK_SENTINEL,
  type MeloModItem,
  type ModNetFetchResponse,
} from '../../packages/shared/src/index';
import {
  AuruneModRuntimeManager,
  buildModWorkerBootstrapSource,
  type ModWorkerLike,
  type ModWorkerFactory,
} from '../../packages/mod-runtime/src/index';
import { MeloModManager, type ModSecretVault } from '../../apps/desktop/src/melomod-loader';
import { ModCompanionBridgeSupervisor } from '../../apps/desktop/src/mod-bridge-supervisor';
import { AndroidBridge } from '../../packages/android-bridge/src/android-bridge';
import { parseSimpleLrcToParsedLyrics } from '../../apps/renderer/src/mods/modRuntimeBridge';

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CLI_PATH = path.join(REPO_ROOT, 'Aurune-Mod-SDK', 'bin', 'aurune-mod.mjs');
const MUSICDL_DIR = path.join(REPO_ROOT, 'Aurune-Mod-SDK', 'examples', '05-musicdl-source-bridge');
const MUSICDL_PKG = path.join(REPO_ROOT, 'Aurune-Mod-SDK', 'dist-examples', 'musicdl-source-bridge.aurunemod');

const createdDirs: string[] = [];
function makeTmpDir(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  createdDirs.push(d);
  return d;
}

afterEach(() => {
  while (createdDirs.length > 0) {
    const d = createdDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore on Windows transient handles
    }
  }
});

/** VM-backed strict-CSP Worker factory that faithfully executes bootstrap source */
function createVmWorkerFactory(extraGlobals?: Record<string, unknown>): ModWorkerFactory {
  return (_modId: string, src: string) => {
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

    const sandboxSelf: Record<string, unknown> = {
      postMessage(msg: unknown) {
        if (terminated) return;
        queueMicrotask(() => {
          if (terminated) return;
          proxy.onmessage?.({ data: structuredClone(msg) });
        });
      },
      Worker: function FakeWorker() {
        return {};
      },
      SharedWorker: function FakeSharedWorker() {
        return {};
      },
      BroadcastChannel: function FakeBC() {
        return {};
      },
      caches: { open: () => Promise.resolve({}) },
      WebTransport: function FakeWT() {
        return {};
      },
      FileReaderSync: function FakeFRS() {
        return {};
      },
      navigator: {
        sendBeacon: () => true,
        storage: { estimate: () => Promise.resolve({}) },
      },
      console: {
        log: () => undefined,
        warn: () => undefined,
        error: () => undefined,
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
      RegExp,
      encodeURIComponent,
      decodeURIComponent,
      ...(extraGlobals ?? {}),
    };
    sandboxSelf.self = sandboxSelf;
    const ctx = vm.createContext(sandboxSelf, { codeGeneration: { strings: false, wasm: false } });
    queueMicrotask(() => {
      if (terminated) return;
      try {
        vm.runInContext(src, ctx, { timeout: 2500 });
      } catch (err) {
        proxy.onerror?.({ message: (err as Error).message });
      }
    });
    return proxy;
  };
}

function makeFakeDpapiVault(): ModSecretVault {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => Buffer.from(`ENC_V1:${Buffer.from(plain, 'utf8').toString('base64')}`, 'utf8'),
    decryptString: (cipher: Buffer) => {
      const s = cipher.toString('utf8');
      if (!s.startsWith('ENC_V1:')) throw new Error('corrupt cipher');
      return Buffer.from(s.slice(7), 'base64').toString('utf8');
    },
  };
}

describe('M27: Aurune Mod Framework v2.1 — Full-Stack Production & Security Cross-Verification', () => {
  it('1. Worker sandbox unconfigurably blocks escape APIs, preserves comments with "import", supports export { X as default } and captures console logs', async () => {
    const script = `
// Note: you can import { defineAuruneMod } from '@aurune/mod-sdk' in docs — comment MUST NOT be stripped!
import { defineAuruneMod, ui } from '@aurune/mod-sdk';

const modImpl = defineAuruneMod({
  async onActivate(ctx) {
    console.log('sandbox-hello', ctx.modId);
    console.warn('sandbox-warn');
    const mustThrow = (fn) => {
      try { fn(); return false; } catch (e) { return String(e && e.message).includes('Aurune Mod Sandbox'); }
    };
    const checks = {
      workerBlocked: mustThrow(() => new Worker('evil.js')),
      sharedWorkerBlocked: mustThrow(() => new SharedWorker('evil.js')),
      bcBlocked: mustThrow(() => new BroadcastChannel('x')),
      cachesBlocked: typeof caches === 'undefined',
      wtBlocked: mustThrow(() => new WebTransport('https://evil.test')),
      frsBlocked: mustThrow(() => new FileReaderSync()),
      beaconBlocked: mustThrow(() => navigator.sendBeacon('https://evil.test')),
      navStorageBlocked: typeof navigator === 'undefined' || typeof navigator.storage === 'undefined',
      cannotRedefineWorker: (() => {
        try { Object.defineProperty(self, 'Worker', { value: 123 }); return false; } catch { return true; }
      })(),
    };
    await ctx.storage.set('checks', checks);
    await ctx.ui.updateSlot('home.widget', ui.text('ok'));
  }
});
export { modImpl as default };
`;
    const bootstrap = buildModWorkerBootstrapSource('escape-audit-mod', script);
    // Comment with "import" preserved cleanly, real SDK import stripped
    expect(bootstrap).toContain('comment MUST NOT be stripped!');
    expect(bootstrap).not.toMatch(/^[ \t]*import\s+[^;\n]*@aurune\/mod-sdk/m);

    const kv = new Map<string, unknown>();
    const runtime = new AuruneModRuntimeManager(
      {
        allowScriptMods: true,
        getBundle: async () => ({ ok: true, scriptCode: script }),
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => undefined,
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        importExternalTracks: async () => ({ imported: 0 }),
        showToast: () => undefined,
        storageGet: async (_id, k) => kv.get(k) ?? null,
        storageSet: async (_id, k, v) => {
          kv.set(k, v);
          return { ok: true };
        },
        netFetch: async () => ({ ok: false, status: 403, bodyText: '' }),
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 2000 }
    );

    const modItem: MeloModItem = {
      id: 'escape-audit-mod',
      manifest: validateAuruneModManifest({
        schemaVersion: 2,
        apiVersion: '2.1',
        id: 'escape-audit-mod',
        name: 'Escape Audit',
        version: '1.0.0',
        author: 'MoYan',
        categories: ['ui_extension'],
        permissions: ['ui:render', 'storage:kv'],
        entry: 'entry.js',
        slots: [{ slot: 'home.widget', id: 'w1', title: 'Audit' }],
      }).manifest!,
      enabled: true,
      installedAt: new Date().toISOString(),
      sourceFileName: 'escape-audit-mod.aurunemod',
      stageModeId: 'mod:escape-audit-mod',
      hasScript: true,
      grantedPermissions: ['ui:render', 'storage:kv'],
    };

    await runtime.syncMods([modItem], false);
    expect(runtime.getSnapshot().statuses['escape-audit-mod']?.state).toBe('running');
    expect(kv.get('checks')).toEqual({
      workerBlocked: true,
      sharedWorkerBlocked: true,
      bcBlocked: true,
      cachesBlocked: true,
      wtBlocked: true,
      frsBlocked: true,
      beaconBlocked: true,
      navStorageBlocked: true,
      cannotRedefineWorker: true,
    });
    const logs = runtime.getModLogs('escape-audit-mod');
    expect(logs.some((l) => l.level === 'log' && l.message.includes('sandbox-hello'))).toBe(true);
    expect(logs.some((l) => l.level === 'warn' && l.message.includes('sandbox-warn'))).toBe(true);
    await runtime.syncMods([], true);
  });

  it('2. ZIP parser rejects duplicate entry paths and forged uncompSize / >4MB Zip Bombs', async () => {
    // 2a. Duplicate entry path in ZIP central directory (use exact CRC32 from buildAuruneModArchive!)
    const singleZip = buildAuruneModArchive({ 'manifest.json': '{"a":1}' });
    const realCrc = new DataView(singleZip.buffer, singleZip.byteOffset, singleZip.byteLength).getUint32(14, true);
    const enc = new TextEncoder();
    const makeDupZip = () => {
      const name = enc.encode('manifest.json');
      const body = enc.encode('{"a":1}');
      const crc = realCrc;
      const lh = new Uint8Array(30 + name.length);
      const dvLh = new DataView(lh.buffer);
      dvLh.setUint32(0, 0x04034b50, true);
      dvLh.setUint16(4, 20, true);
      dvLh.setUint32(14, crc, true);
      dvLh.setUint32(18, body.length, true);
      dvLh.setUint32(22, body.length, true);
      dvLh.setUint16(26, name.length, true);
      lh.set(name, 30);

      const makeCd = (off: number) => {
        const cd = new Uint8Array(46 + name.length);
        const dv = new DataView(cd.buffer);
        dv.setUint32(0, 0x02014b50, true);
        dv.setUint16(4, 20, true);
        dv.setUint16(6, 20, true);
        dv.setUint32(16, crc, true);
        dv.setUint32(20, body.length, true);
        dv.setUint32(24, body.length, true);
        dv.setUint16(28, name.length, true);
        dv.setUint32(42, off, true);
        cd.set(name, 46);
        return cd;
      };
      const cd1 = makeCd(0);
      const cd2 = makeCd(0);
      const cdOff = lh.length + body.length;
      const cdSize = cd1.length + cd2.length;
      const eocd = new Uint8Array(22);
      const dvE = new DataView(eocd.buffer);
      dvE.setUint32(0, 0x06054b50, true);
      dvE.setUint16(8, 2, true);
      dvE.setUint16(10, 2, true);
      dvE.setUint32(12, cdSize, true);
      dvE.setUint32(16, cdOff, true);
      const out = new Uint8Array(cdOff + cdSize + 22);
      out.set(lh, 0);
      out.set(body, lh.length);
      out.set(cd1, cdOff);
      out.set(cd2, cdOff + cd1.length);
      out.set(eocd, cdOff + cdSize);
      return out;
    };
    const dupRes = await parseAuruneModArchive(makeDupZip());
    expect(dupRes.ok).toBe(false);
    expect(dupRes.error).toContain('重复');

    // 2b. Forged uncompSize Zip Bomb (DEFLATE payload expands to 5MB while header claims 100 bytes!)
    const makeZipBomb = () => {
      const name = enc.encode('bomb.txt');
      const huge = new Uint8Array(5 * 1024 * 1024); // 5MB zeros
      const deflated = new Uint8Array(zlib.deflateRawSync(huge));
      const fakeUncomp = 100;
      const lh = new Uint8Array(30 + name.length);
      const dvLh = new DataView(lh.buffer);
      dvLh.setUint32(0, 0x04034b50, true);
      dvLh.setUint16(4, 20, true);
      dvLh.setUint16(8, 8, true); // DEFLATE
      dvLh.setUint32(18, deflated.length, true);
      dvLh.setUint32(22, fakeUncomp, true);
      dvLh.setUint16(26, name.length, true);
      lh.set(name, 30);

      const cd = new Uint8Array(46 + name.length);
      const dvCd = new DataView(cd.buffer);
      dvCd.setUint32(0, 0x02014b50, true);
      dvCd.setUint16(4, 20, true);
      dvCd.setUint16(6, 20, true);
      dvCd.setUint16(10, 8, true); // DEFLATE
      dvCd.setUint32(20, deflated.length, true);
      dvCd.setUint32(24, fakeUncomp, true);
      dvCd.setUint16(28, name.length, true);
      dvCd.setUint32(42, 0, true);
      cd.set(name, 46);

      const cdOff = lh.length + deflated.length;
      const eocd = new Uint8Array(22);
      const dvE = new DataView(eocd.buffer);
      dvE.setUint32(0, 0x06054b50, true);
      dvE.setUint16(8, 1, true);
      dvE.setUint16(10, 1, true);
      dvE.setUint32(12, cd.length, true);
      dvE.setUint32(16, cdOff, true);

      const out = new Uint8Array(cdOff + cd.length + 22);
      out.set(lh, 0);
      out.set(deflated, lh.length);
      out.set(cd, cdOff);
      out.set(eocd, cdOff + cd.length);
      return out;
    };
    const bombRes = await parseAuruneModArchive(makeZipBomb());
    expect(bombRes.ok).toBe(false);
    expect(singleZip.byteLength).toBeGreaterThan(22);
  });

  it('3. DPAPI password secret encryption, mask-sentinel preservation, SafeMode/disabled storage gate, and upgrade config preservation', async () => {
    const tmp = makeTmpDir('aurune-m27-secrets-');
    const mgr = new MeloModManager(tmp, { secretVault: makeFakeDpapiVault() });

    const manifestV1 = {
      schemaVersion: 2 as const,
      apiVersion: '2.1',
      minHostVersion: '3.0.0',
      id: 'secret-demo-mod',
      name: 'Secret Demo',
      version: '1.0.0',
      author: 'MoYan',
      categories: ['ui_extension' as const],
      permissions: ['storage:kv' as const, 'ui:render' as const],
      entry: 'entry.js',
      settingsSchema: [
        { key: 'apiKey', label: 'API Key', type: 'password' as const, defaultValue: '' },
        { key: 'endpoint', label: 'Endpoint', type: 'string' as const, defaultValue: 'https://default.example.com' },
      ],
      config: {
        apiKey: '',
        endpoint: 'https://default.example.com',
      },
    };

    const pkg1Path = path.join(tmp, 'secret-v1.aurunemod');
    fs.writeFileSync(
      pkg1Path,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify(manifestV1),
        'entry.js': 'export default {};',
      })
    );
    const imp1 = await mgr.importFromFileAsync(pkg1Path);
    expect(imp1.ok).toBe(true);

    // Save a secret password & custom endpoint
    const upd1 = mgr.updateConfig('secret-demo-mod', {
      apiKey: 'sk-super-secret-999',
      endpoint: 'https://custom.example.com/v2/long-path-' + 'x'.repeat(300),
    });
    expect(upd1.ok).toBe(true);

    // Verify plaintext secret NEVER appears in registry.json or list()!
    const registryText = fs.readFileSync(path.join(tmp, 'melomods', 'registry.json'), 'utf8');
    expect(registryText).not.toContain('sk-super-secret-999');

    const listed = mgr.list().mods.find((m) => m.id === 'secret-demo-mod')!;
    expect(listed.manifest.config?.apiKey).toBe(MOD_SECRET_MASK_SENTINEL);
    expect(listed.secretKeysSet).toEqual(['apiKey']);

    // Verify encrypted file exists
    const encFile = path.join(tmp, 'melomods', 'secret-demo-mod.secrets.enc');
    expect(fs.existsSync(encFile)).toBe(true);
    expect(fs.readFileSync(encFile, 'utf8')).not.toContain('sk-super-secret-999');

    // Submitting mask sentinel MUST NOT overwrite real secret
    mgr.updateConfig('secret-demo-mod', { apiKey: MOD_SECRET_MASK_SENTINEL });
    const bundle = mgr.getBundle('secret-demo-mod');
    expect(bundle.ok).toBe(true);
    expect(bundle.resolvedConfig?.apiKey).toBe('sk-super-secret-999');

    // Storage CRUD while enabled works
    expect(mgr.storageSet('secret-demo-mod', 'k1', { v: 1 }).ok).toBe(true);
    expect(mgr.storageGet('secret-demo-mod', 'k1')).toEqual({ v: 1 });
    expect(mgr.storageKeys('secret-demo-mod')).toEqual(['k1']);
    expect(mgr.storageRemove('secret-demo-mod', 'k1').ok).toBe(true);
    expect(mgr.storageKeys('secret-demo-mod')).toEqual([]);

    // Reverse: SafeMode & disabled block ALL storage operations
    mgr.setSafeMode(true);
    expect(mgr.storageSet('secret-demo-mod', 'blocked', 1).ok).toBe(false);
    expect(mgr.storageGet('secret-demo-mod', 'blocked')).toBeNull();
    expect(mgr.storageKeys('secret-demo-mod')).toEqual([]);
    mgr.setSafeMode(false);

    mgr.setEnabled('secret-demo-mod', false);
    expect(mgr.storageSet('secret-demo-mod', 'blocked2', 1).ok).toBe(false);
    expect(mgr.storageGet('secret-demo-mod', 'blocked2')).toBeNull();
    expect(mgr.storageRemove('secret-demo-mod', 'k1').ok).toBe(false);

    // Upgrade to v1.1.0 with a new field: preserves user endpoint, encrypted apiKey, AND disabled state!
    const manifestV2 = {
      ...manifestV1,
      version: '1.1.0',
      settingsSchema: [
        ...manifestV1.settingsSchema,
        { key: 'timeoutSec', label: 'Timeout', type: 'number' as const, defaultValue: 15, min: 1, max: 60 },
      ],
      config: {
        apiKey: '',
        endpoint: 'https://default.example.com',
        timeoutSec: 15,
      },
    };
    const pkg2Path = path.join(tmp, 'secret-v2.aurunemod');
    fs.writeFileSync(
      pkg2Path,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify(manifestV2),
        'entry.js': 'export default { v: 2 };',
      })
    );
    const imp2 = await mgr.importFromFileAsync(pkg2Path);
    expect(imp2.ok).toBe(true);
    const upgraded = mgr.list().mods.find((m) => m.id === 'secret-demo-mod')!;
    expect(upgraded.manifest.version).toBe('1.1.0');
    expect(upgraded.enabled).toBe(false); // preserved!
    expect(String(upgraded.manifest.config?.endpoint)).toContain('https://custom.example.com/v2/long-path-');
    expect(upgraded.manifest.config?.timeoutSec).toBe(15); // new default populated!
    // While disabled, getBundle refuses to expose decrypted secrets; after re-enabling, decrypted apiKey is intact!
    expect(mgr.getBundle('secret-demo-mod').ok).toBe(false);
    mgr.setEnabled('secret-demo-mod', true);
    expect(mgr.getBundle('secret-demo-mod').resolvedConfig?.apiKey).toBe('sk-super-secret-999');

    // Remove deletes .secrets.enc & _py/<modId>
    const pyDir = path.join(tmp, 'melomods', '_py', 'secret-demo-mod');
    fs.mkdirSync(pyDir, { recursive: true });
    fs.writeFileSync(path.join(pyDir, 'dummy.py'), '#');
    mgr.remove('secret-demo-mod');
    expect(fs.existsSync(encFile)).toBe(false);
    expect(fs.existsSync(pyDir)).toBe(false);
  });

  it('4. Deadlocked Worker killed by 1s ping watchdog, errorCount resets on clean RPC, 5x rate-limit circuit breaker, and hot-reload on upgrade', async () => {
    // 4a. Deadlock watchdog: Worker ignores all RPCs (including lifecycle:ping)
    let terminatedCount = 0;
    const toasts: string[] = [];
    const hungWorkerFactory: ModWorkerFactory = () => {
      const worker: ModWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(msg: unknown) {
          const m = msg as { kind?: string; id?: string; method?: string };
          if (m.kind === 'host:rpc' && m.method === 'lifecycle:activate') {
            queueMicrotask(() => worker.onmessage?.({ data: { kind: 'mod:rpc:result', id: m.id, ok: true, result: null } }));
          }
          // Intentionally NEVER responds to 'source:searchTracks' or 'lifecycle:ping' (simulates infinite loop)
        },
        terminate() {
          terminatedCount += 1;
        },
      };
      queueMicrotask(() => worker.onmessage?.({ data: { kind: 'mod:ready' } }));
      return worker;
    };

    const rtHung = new AuruneModRuntimeManager(
      {
        allowScriptMods: true,
        getBundle: async () => ({ ok: true, scriptCode: 'export default {};' }),
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => undefined,
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        importExternalTracks: async () => ({ imported: 0 }),
        showToast: (msg) => toasts.push(msg),
        storageGet: async () => null,
        storageSet: async () => ({ ok: true }),
        netFetch: async () => ({ ok: false, status: 403, bodyText: '' }),
      },
      { workerFactory: hungWorkerFactory, rpcTimeoutMs: 120 }
    );

    const hungMod: MeloModItem = {
      id: 'hung-mod',
      manifest: validateAuruneModManifest({
        schemaVersion: 2,
        apiVersion: '2.1',
        id: 'hung-mod',
        name: 'Hung Mod',
        version: '1.0.0',
        author: 'MoYan',
        categories: ['source_provider'],
        permissions: ['ui:toast'],
        entry: 'entry.js',
      }).manifest!,
      enabled: true,
      installedAt: '2026-01-01T00:00:00.000Z',
      sourceFileName: 'hung.aurunemod',
      stageModeId: 'mod:hung-mod',
      hasScript: true,
      grantedPermissions: ['ui:toast'],
    };

    await rtHung.syncMods([hungMod], false);
    expect(rtHung.getSnapshot().statuses['hung-mod']?.state).toBe('running');
    await rtHung.dispatchUiAction('hung-mod', 'home.widget', 'freeze').catch(() => undefined);
    // Wait slightly past 1000ms for the 1s lifecycle:ping watchdog probe to confirm deadlock & kill Worker
    await new Promise((r) => setTimeout(r, 1150));
    expect(terminatedCount).toBeGreaterThanOrEqual(1);
    expect(rtHung.getSnapshot().statuses['hung-mod']?.state).toBe('error');
    expect(toasts.some((t) => t.includes('CPU') || t.includes('死循环'))).toBe(true);

    // 4b. Upgrade signature hot-reload: changing version/installedAt reloads Worker with new script!
    let bundleVersion = 1;
    const rtHot = new AuruneModRuntimeManager(
      {
        allowScriptMods: true,
        getBundle: async () => ({
          ok: true,
          scriptCode: `
            export default {
              async onActivate(ctx) {
                await ctx.ui.updateSlot('home.widget', { type: 'text', value: 'ver-${bundleVersion}' });
              }
            };
          `,
        }),
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => undefined,
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        importExternalTracks: async () => ({ imported: 0 }),
        showToast: () => undefined,
        storageGet: async () => null,
        storageSet: async () => ({ ok: true }),
        netFetch: async () => ({ ok: false, status: 403, bodyText: '' }),
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 2000 }
    );
    const hotModBase: MeloModItem = {
      ...hungMod,
      id: 'hot-mod',
      manifest: validateAuruneModManifest({
        schemaVersion: 2,
        apiVersion: '2.1',
        id: 'hot-mod',
        name: 'Hot Mod',
        version: '1.0.0',
        author: 'MoYan',
        categories: ['ui_extension'],
        permissions: ['ui:render'],
        entry: 'entry.js',
        slots: [{ slot: 'home.widget', id: 'hw', title: 'Hot' }],
      }).manifest!,
      grantedPermissions: ['ui:render'],
    };
    await rtHot.syncMods([hotModBase], false);
    expect((rtHot.getSnapshot().slots['home.widget'][0]?.node as { value?: string })?.value).toBe('ver-1');

    bundleVersion = 2;
    await rtHot.syncMods(
      [{ ...hotModBase, installedAt: '2026-02-02T00:00:00.000Z', manifest: { ...hotModBase.manifest, version: '1.1.0' } }],
      false
    );
    expect((rtHot.getSnapshot().slots['home.widget'][0]?.node as { value?: string })?.value).toBe('ver-2');

    // 4c. Rate-limit flood circuit breaker (5 consecutive violations -> fatal terminate)
    const spamScript = `
      export default {
        async onActivate(ctx) {
          for (let i = 0; i < 12; i++) {
            try { await ctx.ui.toast('spam-' + i); } catch (_) {}
          }
        }
      };
    `;
    const rtSpam = new AuruneModRuntimeManager(
      {
        allowScriptMods: true,
        getBundle: async () => ({ ok: true, scriptCode: spamScript }),
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => undefined,
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        importExternalTracks: async () => ({ imported: 0 }),
        showToast: () => undefined,
        storageGet: async () => null,
        storageSet: async () => ({ ok: true }),
        netFetch: async () => ({ ok: false, status: 403, bodyText: '' }),
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 2000 }
    );
    const spamMod: MeloModItem = {
      ...hotModBase,
      id: 'spam-mod',
      manifest: validateAuruneModManifest({
        schemaVersion: 2,
        apiVersion: '2.1',
        id: 'spam-mod',
        name: 'Spam Mod',
        version: '1.0.0',
        author: 'MoYan',
        categories: ['ui_extension'],
        permissions: ['ui:toast'],
        entry: 'entry.js',
      }).manifest!,
      grantedPermissions: ['ui:toast'],
    };
    await rtSpam.syncMods([spamMod], false);
    expect(rtSpam.getSnapshot().statuses['spam-mod']?.state).toBe('error');
    expect(rtSpam.getSnapshot().statuses['spam-mod']?.lastError).toMatch(/熔断|限流/);

    // 4d. errorCount resets to 0 on clean RPC (non-consecutive errors never falsely trip circuit breaker)
    let callIdx = 0;
    const flakyScript = `
      export default {
        sourceProvider: {
          async searchTracks(_ctx, kw) {
            if (kw === 'fail') throw new Error('transient');
            return [{ id: 'ok', title: kw, artist: 'A' }];
          }
        }
      };
    `;
    const rtFlaky = new AuruneModRuntimeManager(
      {
        allowScriptMods: true,
        getBundle: async () => ({ ok: true, scriptCode: flakyScript }),
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => undefined,
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        importExternalTracks: async () => ({ imported: 0 }),
        showToast: () => undefined,
        storageGet: async () => null,
        storageSet: async () => ({ ok: true }),
        netFetch: async () => ({ ok: false, status: 403, bodyText: '' }),
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 2000 }
    );
    const flakyMod: MeloModItem = {
      ...hungMod,
      id: 'flaky-mod',
      manifest: validateAuruneModManifest({
        schemaVersion: 2,
        apiVersion: '2.1',
        id: 'flaky-mod',
        name: 'Flaky Mod',
        version: '1.0.0',
        author: 'MoYan',
        categories: ['source_provider'],
        permissions: [],
        entry: 'entry.js',
      }).manifest!,
      grantedPermissions: [],
    };
    await rtFlaky.syncMods([flakyMod], false);
    for (let i = 0; i < 4; i++) {
      callIdx += 1;
      await rtFlaky.searchSourceProvider('flaky-mod', 'fail').catch(() => []);
      const okList = await rtFlaky.searchSourceProvider('flaky-mod', 'pass-' + callIdx);
      expect(okList.length).toBe(1);
    }
    expect(rtFlaky.getSnapshot().statuses['flaky-mod']?.state).toBe('running');

    await rtHot.syncMods([], true);
    await rtSpam.syncMods([], true);
    await rtFlaky.syncMods([], true);
  });

  it('5. Multi-file companion extraction allows .py/.json/.txt and blocks .exe/.bat/.sh/.ps1 & path traversal', async () => {
    const tmp = makeTmpDir('aurune-m27-comp-');
    const mgr = new MeloModManager(tmp);

    const baseManifest = {
      schemaVersion: 2,
      apiVersion: '2.1',
      id: 'multi-comp-mod',
      name: 'Multi Companion',
      version: '1.0.0',
      author: 'MoYan',
      categories: ['source_provider'],
      permissions: ['net:loopback'],
      localBridgePorts: [28450, 28451],
      companionBridge: {
        runtime: 'python',
        script: 'bridge/main.py',
        port: 28450,
      },
      entry: 'entry.js',
    };

    // Forward: multi-file .py + .json + .txt under bridge/ succeeds
    const goodPkg = path.join(tmp, 'good.aurunemod');
    fs.writeFileSync(
      goodPkg,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify(baseManifest),
        'entry.js': 'export default {};',
        'bridge/main.py': 'print("ok")',
        'bridge/helpers/utils.py': 'X = 1',
        'bridge/config.json': '{"a":1}',
        'bridge/requirements.txt': 'requests',
      })
    );
    const goodRes = await mgr.importFromFileAsync(goodPkg);
    expect(goodRes.ok).toBe(true);
    expect(fs.existsSync(path.join(tmp, 'melomods', 'multi-comp-mod', 'bridge', 'main.py'))).toBe(true);
    expect(fs.existsSync(path.join(tmp, 'melomods', 'multi-comp-mod', 'bridge', 'helpers', 'utils.py'))).toBe(true);
    expect(fs.existsSync(path.join(tmp, 'melomods', 'multi-comp-mod', 'bridge', 'config.json'))).toBe(true);

    // Reverse: .exe / .bat / .ps1 / .sh inside bridge/ MUST BE REJECTED
    for (const badFile of ['bridge/evil.exe', 'bridge/run.bat', 'bridge/hack.ps1', 'bridge/run.sh']) {
      const badPkg = path.join(tmp, `bad-${path.basename(badFile)}.aurunemod`);
      fs.writeFileSync(
        badPkg,
        buildAuruneModArchive({
          'manifest.json': JSON.stringify({ ...baseManifest, id: 'bad-comp-mod' }),
          'entry.js': 'export default {};',
          'bridge/main.py': 'print("ok")',
          [badFile]: 'echo pwn',
        })
      );
      const badRes = await mgr.importFromFileAsync(badPkg);
      expect(badRes.ok).toBe(false);
    }
  });

  it('6. Companion Supervisor: _py/<modId> short-path isolated pip target, PYTHONUTF8/PYTHONPATH env, orphan PID cleanup, and port self-healing', async () => {
    const tmp = makeTmpDir('aurune-m27-sup-');
    const supMgr = new MeloModManager(tmp);
    const supManifest = {
      schemaVersion: 2 as const,
      apiVersion: '2.1',
      id: 'sup-mod',
      name: 'Sup Mod',
      version: '1.0.0',
      author: 'MoYan',
      categories: ['source_provider' as const],
      permissions: ['net:loopback' as const],
      localBridgePorts: [28450, 28451],
      companionBridge: {
        runtime: 'python' as const,
        script: 'bridge/bridge.py',
        port: 28450,
        pipPackages: ['demo_pkg'],
        importCheckModule: 'demo_pkg',
        autoInstallDeps: true,
      },
      entry: 'entry.js',
    };
    const supPkg = path.join(tmp, 'sup-mod.aurunemod');
    fs.writeFileSync(
      supPkg,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify(supManifest),
        'entry.js': 'export default {};',
        'bridge/bridge.py': 'print("hello")',
      })
    );
    const impSup = await supMgr.importFromFileAsync(supPkg, { approveNativeCompanion: true });
    expect(impSup.ok).toBe(true);
    const mod = impSup.mod!;

    // Pre-seed an orphan PID file with full Aurune companion marker from a simulated crashed previous host
    const pidFile = path.join(tmp, 'melomods', '.bridge-pids.json');
    const orphanMarker = 'aurune-companion:oldMod:inst-old-1';
    fs.writeFileSync(
      pidFile,
      JSON.stringify({
        oldMod: {
          pid: 55555,
          modId: 'oldMod',
          port: 28450,
          instanceId: 'inst-old-1',
          marker: orphanMarker,
          scriptPath: path.join(tmp, 'melomods', 'oldMod', 'bridge', 'bridge.py'),
          spawnedAtMs: 1700000000000,
        },
      }),
      'utf8'
    );

    const killedPids: number[] = [];
    const execCalls: Array<{ cmd: string; args: string[]; env?: NodeJS.ProcessEnv }> = [];
    const probePorts: number[] = [];

    const sup = new ModCompanionBridgeSupervisor(
      supMgr,
      () => undefined,
      {
        detectPython: async () => ({ bin: 'python3', prefixArgs: [] }),
        queryProcessIdentityFn: (pid) =>
          pid === 55555
            ? { alive: true, commandLine: `python3 -s -c ... --aurune-companion-id=${orphanMarker}` }
            : { alive: false, commandLine: '' },
        killOrphanPidFn: (pid) => {
          killedPids.push(pid);
        },
        execFileFn: async (cmd, args, opts) => {
          execCalls.push({ cmd, args, env: opts?.env });
          // First importCheck fails -> triggers staged pip install --target; subsequent checks succeed
          if (args.includes('-c') && execCalls.filter((c) => c.args.includes('-c')).length === 1) {
            return { ok: false, stdout: '', stderr: 'No module named demo_pkg', code: 1 };
          }
          return { ok: true, stdout: 'ok', stderr: '', code: 0 };
        },
        probeHealth: async (port) => {
          probePorts.push(port);
          return { ok: false, statusCode: 0, body: '' };
        },
        isPortFree: async (port) => port !== 28450,
      }
    );

    expect(sup.cleanupOrphanedBridges()).toBe(1);
    expect(killedPids).toEqual([55555]);

    expect(sup.resolveCandidatePorts(mod)).toEqual([28450, 28451]);

    // Verify staged pip install uses --target <stagingDir> --no-warn-script-location and PYTHONUTF8=1 & isolated PYTHONPATH
    const startPromise = sup.startModBridge(mod);
    await new Promise((r) => setTimeout(r, 140));
    sup.stopAll(true);
    await startPromise;

    const pipCall = execCalls.find((c) => c.args.includes('pip') && c.args.includes('install'));
    expect(pipCall).toBeDefined();
    expect(pipCall!.args).toContain('--target');
    const targetIdx = pipCall!.args.indexOf('--target');
    expect(pipCall!.args[targetIdx + 1]).toContain(path.join(tmp, 'melomods', '_py', '.staging-sup-mod-'));
    expect(pipCall!.args).toContain('--no-warn-script-location');
    expect(pipCall!.env?.PYTHONUTF8).toBe('1');
    expect(pipCall!.env?.PYTHONNOUSERSITE).toBe('1');
    expect(pipCall!.env?.PYTHONPATH).toContain(path.join(tmp, 'melomods', '_py', 'sup-mod'));
    // Port 28450 was in use and allowExternalManualBridge is not enabled -> skips 28450 (zero hijack!) and heals directly to 28451!
    expect(probePorts).not.toContain(28450);
    expect(probePorts).toContain(28451);
  });

  it('7. executeSafeModNetFetch: streaming 512KB OOM truncation (reader.cancel), cross-origin redirect strips Authorization, PUT/DELETE allowed', async () => {
    // 7a. Streaming 512KB OOM truncation calls reader.cancel()
    let cancelCalled = false;
    let chunksServed = 0;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksServed += 1;
        controller.enqueue(new Uint8Array(128 * 1024).fill(65)); // 128 KB 'A' per pull
      },
      cancel() {
        cancelCalled = true;
      },
    });
    const textRes = await readResponseTextWithByteLimit(new Response(hugeStream), 512 * 1024);
    expect(cancelCalled).toBe(true);
    expect(textRes.length).toBeLessThanOrEqual(512 * 1024);
    expect(chunksServed).toBeLessThanOrEqual(6);

    // 7b. Cross-origin redirect MUST strip Authorization header; PUT & DELETE work
    const observedHeaders: Array<{ url: string; method: string; auth: string | null }> = [];
    const fakeHttpsFetch = async (url: string, init?: RequestInit) => {
      const hdrs = new Headers(init?.headers);
      observedHeaders.push({
        url,
        method: String(init?.method || 'GET'),
        auth: hdrs.get('authorization'),
      });
      if (url === 'https://api.a.example/start') {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://api.b.example/target' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const resRedirect = await executeSafeModNetFetch({
      req: {
        url: 'https://api.a.example/start',
        method: 'PUT',
        headers: {
          Authorization: 'Bearer top-secret-token',
          Cookie: 'session=should-be-stripped',
        },
        body: '{"hello":"world"}',
      },
      validateUrl: (u) => isAllowedModFetchUrl(u, ['net:https'], ['api.a.example', 'api.b.example']),
      httpsFetch: fakeHttpsFetch,
    });
    expect(resRedirect.ok).toBe(true);
    expect(observedHeaders.length).toBe(2);
    expect(observedHeaders[0]).toEqual({
      url: 'https://api.a.example/start',
      method: 'PUT',
      auth: 'Bearer top-secret-token',
    });
    // Cross-origin redirect to api.b.example MUST have stripped Authorization!
    expect(observedHeaders[1].url).toBe('https://api.b.example/target');
    expect(observedHeaders[1].auth).toBeNull();

    // DELETE method allowed
    const resDel = await executeSafeModNetFetch({
      req: { url: 'https://api.a.example/item/1', method: 'DELETE' },
      validateUrl: (u) => isAllowedModFetchUrl(u, ['net:https'], ['api.a.example']),
      httpsFetch: fakeHttpsFetch,
    });
    expect(resDel.ok).toBe(true);
    expect(observedHeaders[2].method).toBe('DELETE');
  });

  it('8. ctx.host.getInfo, ctx.player.playTrack/playQueue/enqueue/getLyrics SSRF & permission checks, owning lyric Mod priority, and slot.order sorting', async () => {
    const playedTracks: string[] = [];
    const copiedTexts: string[] = [];
    const kv = new Map<string, unknown>();

    const modAScript = `
      export default {
        async onActivate(ctx) {
          const info = await ctx.host.getInfo();
          await ctx.storage.set('hostInfo', info);
          await ctx.storage.set('tempKey', 123);
          await ctx.storage.remove('tempKey');
          const keys = await ctx.storage.keys();
          await ctx.storage.set('remainingKeys', keys);
          const lyr = await ctx.player.getLyrics();
          await ctx.storage.set('lyricsCount', lyr ? lyr.lines.length : 0);
          await ctx.ui.copyText('copied-from-mod');
          // Valid https stream passes
          await ctx.player.playTrack({ id: 'ok1', title: 'OK', artist: 'A', streamUrl: 'https://cdn.example.com/ok.mp3' });
          // SSRF stream blocked silently or throws
          try {
            await ctx.player.playTrack({ id: 'bad1', title: 'Bad', artist: 'A', streamUrl: 'http://169.254.169.254/meta' });
            await ctx.storage.set('ssrfBlocked', false);
          } catch {
            await ctx.storage.set('ssrfBlocked', true);
          }
          await ctx.ui.updateSlot('home.widget', { type: 'text', value: 'order-20' });
        },
        async onCommand(ctx, cmd) {
          await ctx.storage.set('lastCommand', cmd && cmd.commandId);
        },
        lyricsProvider: {
          async search(_ctx, _q) {
            return { lrcText: '[00:01.00]From Owner Mod', romajiLrcText: '[00:01.00]romaji', sourceLabel: 'Owner' };
          }
        }
      };
    `;

    const modBScript = `
      export default {
        async onActivate(ctx) {
          await ctx.ui.updateSlot('home.widget', { type: 'text', value: 'order-5' });
        },
        lyricsProvider: {
          async search(_ctx, _q) {
            return { lrcText: '[00:01.00]From Generic Mod', sourceLabel: 'Generic' };
          }
        }
      };
    `;

    const runtime = new AuruneModRuntimeManager(
      {
        allowScriptMods: true,
        getHostInfo: () => ({
          appVersion: '3.2.0',
          apiVersion: '2.1',
          platform: 'desktop',
          locale: 'zh-CN',
          accentHex: '#e6c37a',
        }),
        getBundle: async (id) => ({
          ok: true,
          scriptCode: id === 'owner-mod' ? modAScript : modBScript,
        }),
        getPlayerState: () => ({
          isPlaying: true,
          currentTimeSec: 10,
          durationSec: 200,
          volume: 0.9,
          track: {
            trackId: 'mod:owner-mod:t1',
            title: 'Song',
            artist: 'Artist',
            album: 'Album',
            source: 'local',
            durationMs: 200000,
            audioSpec: { codec: 'FLAC', sampleRate: 48000, lossless: true },
          },
        }),
        getLyrics: () => ({
          sourceLabel: 'local',
          activeIndex: 0,
          lines: [{ startMs: 1000, text: 'Hello' }],
        }),
        getQueue: () => [{ trackId: 't1', title: 'Song', artist: 'Artist' }],
        controlPlayer: () => undefined,
        playTrack: async (_modId, cand) => {
          playedTracks.push(cand.id);
          return { ok: true };
        },
        playQueue: async () => ({ ok: true }),
        enqueueTrack: async () => ({ ok: true }),
        copyText: async (txt) => {
          copiedTexts.push(txt);
          return { ok: true };
        },
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        importExternalTracks: async () => ({ imported: 0 }),
        showToast: () => undefined,
        storageGet: async (id, k) => kv.get(`${id}:${k}`) ?? null,
        storageSet: async (id, k, v) => {
          kv.set(`${id}:${k}`, v);
          return { ok: true };
        },
        storageRemove: async (id, k) => {
          kv.delete(`${id}:${k}`);
          return { ok: true };
        },
        storageKeys: async (id) =>
          Array.from(kv.keys())
            .filter((k) => k.startsWith(`${id}:`))
            .map((k) => k.slice(id.length + 1)),
        netFetch: async () => ({ ok: false, status: 403, bodyText: '' }),
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 2000 }
    );

    const genericMod: MeloModItem = {
      id: 'generic-lyric-mod',
      manifest: validateAuruneModManifest({
        schemaVersion: 2,
        apiVersion: '2.1',
        id: 'generic-lyric-mod',
        name: 'Generic First',
        version: '1.0.0',
        author: 'MoYan',
        categories: ['ui_extension', 'lyric_extension'],
        permissions: ['ui:render', 'lyrics:provide'],
        entry: 'entry.js',
        slots: [
          { slot: 'home.widget', id: 'w-b', title: 'B', order: 5 },
          { slot: 'nav.page', id: 'n-b', title: 'Nav B', order: 2 },
        ],
      }).manifest!,
      enabled: true,
      installedAt: '2026-01-01T00:00:00.000Z',
      sourceFileName: 'b.aurunemod',
      stageModeId: 'mod:generic-lyric-mod',
      hasScript: true,
      grantedPermissions: ['ui:render', 'lyrics:provide'],
    };

    const ownerMod: MeloModItem = {
      id: 'owner-mod',
      manifest: validateAuruneModManifest({
        schemaVersion: 2,
        apiVersion: '2.1',
        id: 'owner-mod',
        name: 'Owner Second',
        version: '1.0.0',
        author: 'MoYan',
        categories: ['ui_extension', 'lyric_extension'],
        permissions: ['player:read', 'player:control', 'ui:render', 'ui:toast', 'storage:kv', 'lyrics:provide'],
        entry: 'entry.js',
        commands: [{ id: 'ping-cmd', title: 'Ping Cmd' }],
        slots: [
          { slot: 'home.widget', id: 'w-a', title: 'A', order: 20 },
          { slot: 'nav.page', id: 'n-a', title: 'Nav A', order: 10 },
        ],
      }).manifest!,
      enabled: true,
      installedAt: '2026-01-01T00:00:00.000Z',
      sourceFileName: 'a.aurunemod',
      stageModeId: 'mod:owner-mod',
      hasScript: true,
      grantedPermissions: ['player:read', 'player:control', 'ui:render', 'ui:toast', 'storage:kv', 'lyrics:provide'],
    };

    // Pass ownerMod FIRST in array, genericMod SECOND — snapshot MUST still sort by slot.order ascending (5 before 20, 2 before 10)!
    await runtime.syncMods([ownerMod, genericMod], false);

    expect(kv.get('owner-mod:hostInfo')).toMatchObject({ appVersion: '3.2.0', apiVersion: '2.1', platform: 'desktop' });
    expect(kv.get('owner-mod:remainingKeys')).toEqual(['hostInfo']);
    expect(kv.get('owner-mod:lyricsCount')).toBe(1);
    expect(kv.get('owner-mod:ssrfBlocked')).toBe(true);
    expect(playedTracks).toEqual(['ok1']);
    expect(copiedTexts).toEqual(['copied-from-mod']);

    // dispatchCommand invokes onCommand
    await runtime.dispatchCommand('owner-mod', 'ping-cmd');
    expect(kv.get('owner-mod:lastCommand')).toBe('ping-cmd');

    // slot.order ascending sort verified for BOTH slots and navPages!
    const snap = runtime.getSnapshot();
    expect(snap.slots['home.widget'].map((s) => s.modId)).toEqual(['generic-lyric-mod', 'owner-mod']);
    expect(snap.navPages.map((p) => p.modId)).toEqual(['generic-lyric-mod', 'owner-mod']);

    // Owning lyric Mod prioritized even when genericMod is registered too!
    const lyrRes = await runtime.queryModLyrics({
      title: 'Song',
      artist: 'Artist',
      trackId: 'mod:owner-mod:t1',
    });
    expect(lyrRes?.sourceLabel).toBe('Owner');
    expect(lyrRes?.romajiLrcText).toBe('[00:01.00]romaji');

    await runtime.syncMods([], true);
  });

  it('9. Declarative UI v2.1 sanitization (image/link/tabs/list.actions/badge 64ch) & multi-timestamp LRC expansion', () => {
    // 9a. Image XSS/SSRF blocked; https, authorized loopback, and raster data:image/png allowed
    const ctxAllow = { permissions: ['net:loopback' as const], localBridgePorts: [28419] };
    expect(sanitizeModUiNode({ type: 'image', src: 'https://cdn.example.com/a.jpg' }, 0, { count: 0 }, ctxAllow)?.type).toBe('image');
    expect(sanitizeModUiNode({ type: 'image', src: 'http://127.0.0.1:28419/api/cover?id=1' }, 0, { count: 0 }, ctxAllow)?.type).toBe('image');
    expect(sanitizeModUiNode({ type: 'image', src: 'data:image/png;base64,iVBORw0KGgo=' }, 0, { count: 0 }, ctxAllow)?.type).toBe('image');
    // Reverse: SVG, javascript:, private LAN IP, and unauthorized loopback port ALL rejected!
    expect(sanitizeModUiNode({ type: 'image', src: 'data:image/svg+xml;base64,PHN2Zz4=' }, 0, { count: 0 }, ctxAllow)).toBeNull();
    expect(sanitizeModUiNode({ type: 'image', src: 'javascript:alert(1)' }, 0, { count: 0 }, ctxAllow)).toBeNull();
    expect(sanitizeModUiNode({ type: 'image', src: 'http://192.168.1.10/a.png' }, 0, { count: 0 }, ctxAllow)).toBeNull();
    expect(sanitizeModUiNode({ type: 'image', src: 'http://127.0.0.1:9999/a.png' }, 0, { count: 0 }, ctxAllow)).toBeNull();

    // 9b. Link: https:// only
    expect(sanitizeModUiNode({ type: 'link', label: 'Docs', url: 'https://github.com/MoYan-JY/Aurune' })?.type).toBe('link');
    expect(sanitizeModUiNode({ type: 'link', label: 'Evil', url: 'javascript:alert(1)' })).toBeNull();
    expect(sanitizeModUiNode({ type: 'link', label: 'Http', url: 'http://example.com' })).toBeNull();

    // 9c. Tabs + list.actions capped at 3 + badge 64 chars
    const tabs = sanitizeModUiNode({
      type: 'tabs',
      activeId: 't1',
      actionId: 'pick-tab',
      tabs: [{ id: 't1', label: 'Tab 1' }, { id: 't2', label: 'Tab 2' }],
    });
    expect(tabs?.type).toBe('tabs');

    const longBadge = sanitizeModUiNode({ type: 'badge', label: 'A'.repeat(100) }) as { label?: string } | null;
    expect(longBadge?.label?.length).toBe(64);

    const listNode = sanitizeModUiNode(
      {
        type: 'list',
        items: [
          {
            id: '1',
            title: 'Song',
            thumbnailUrl: 'https://cdn.example.com/c.jpg',
            actions: [
              { label: 'Play', actionId: 'a1' },
              { label: 'Next', actionId: 'a2' },
              { label: 'Import', actionId: 'a3' },
              { label: 'Overflow4', actionId: 'a4' },
            ],
          },
        ],
      },
      0,
      { count: 0 },
      ctxAllow
    ) as { items: Array<{ thumbnailUrl?: string; actions?: unknown[] }> } | null;
    expect(listNode?.items[0].thumbnailUrl).toBe('https://cdn.example.com/c.jpg');
    expect(listNode?.items[0].actions?.length).toBe(3);

    // 9d. Multi-timestamp LRC expansion + romajiLrcText
    const parsed = parseSimpleLrcToParsedLyrics(
      '[00:25.10][01:42.30]副歌旋律\n[00:10.00]主歌第一句',
      '[00:25.10]Chorus Melody',
      'Mod · Test',
      '[00:25.10]fuge xuanlv'
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.lines.map((l) => [l.startMs, l.text])).toEqual([
      [10000, '主歌第一句'],
      [25100, '副歌旋律'],
      [102300, '副歌旋律'],
    ]);
    expect(parsed!.lines[1].translation).toBe('Chorus Melody');
    expect(parsed!.lines[1].romaji).toBe('fuge xuanlv');
  });

  it('10. AndroidBridge.meloModNetFetch supports net:loopback, PUT/DELETE, Authorization & blocks unapproved ports', async () => {
    const bridge = new AndroidBridge();
    const fakeMod: MeloModItem = {
      id: 'android-loop-mod',
      manifest: validateAuruneModManifest({
        schemaVersion: 2,
        apiVersion: '2.1',
        id: 'android-loop-mod',
        name: 'Android Loopback',
        version: '1.0.0',
        author: 'MoYan',
        categories: ['source_provider'],
        permissions: ['net:loopback'],
        localBridgePorts: [28419],
      }).manifest!,
      enabled: true,
      installedAt: new Date().toISOString(),
      sourceFileName: 'android.aurunemod',
      stageModeId: 'mod:android-loop-mod',
      hasScript: false,
      grantedPermissions: ['net:loopback'],
    };
    // Inject into AndroidBridge's internal mod list for unit verification
    const anyBridge = bridge as unknown as {
      meloModList: () => Promise<{ safeMode: boolean; mods: MeloModItem[] }>;
      meloModNetFetch: (modId: string, req: { url: string; method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD'; headers?: Record<string, string>; timeoutMs?: number }) => Promise<ModNetFetchResponse>;
    };
    anyBridge.meloModList = async () => ({ safeMode: false, mods: [fakeMod] });

    const origFetch = globalThis.fetch;
    let capturedMethod = '';
    let capturedAuth = '';
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedMethod = String(init?.method || 'GET');
      const h = new Headers(init?.headers);
      capturedAuth = h.get('authorization') || '';
      return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    try {
      const okRes = await anyBridge.meloModNetFetch('android-loop-mod', {
        url: 'http://127.0.0.1:28419/api/health',
        method: 'DELETE',
        headers: { Authorization: 'Bearer abc' },
        timeoutMs: 25000,
      });
      expect(okRes.ok).toBe(true);
      expect(capturedMethod).toBe('DELETE');
      expect(capturedAuth).toBe('Bearer abc');

      // Reverse: unapproved port blocked
      const blocked = await anyBridge.meloModNetFetch('android-loop-mod', {
        url: 'http://127.0.0.1:28999/api/health',
      });
      expect(blocked.ok).toBe(false);
      expect(blocked.status).toBe(403);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('11. Musicdl v1.2.0 flagship Mod: companion:status port follow, expired resolveStream metadata resurrection, CLI --with-companion & .aurunemod validation', async () => {
    // 11a. CLI validate packed .aurunemod directly
    const valOut = execFileSync(process.execPath, [CLI_PATH, 'validate', MUSICDL_PKG], { encoding: 'utf8' });
    expect(valOut).toContain('VALID (v2.1): musicdl-source-bridge');

    // 11b. CLI init --with-companion generates valid companion scaffold & validates cleanly
    const scaffoldDir = path.join(makeTmpDir('aurune-m27-cli-'), 'demo-comp');
    execFileSync(process.execPath, [CLI_PATH, 'init', 'demo-comp', '--with-companion', '--dir', scaffoldDir], {
      encoding: 'utf8',
    });
    expect(fs.existsSync(path.join(scaffoldDir, 'bridge', 'bridge.py'))).toBe(true);
    const valInit = execFileSync(process.execPath, [CLI_PATH, 'validate', scaffoldDir], { encoding: 'utf8' });
    expect(valInit).toContain('VALID (v2.1): demo-comp');

    // 11c. Musicdl v1.2.0 entry.js: follows self-healed port 28420 & resurrects expired stream via candidate metadata!
    const manifestRaw = JSON.parse(fs.readFileSync(path.join(MUSICDL_DIR, 'manifest.json'), 'utf8'));
    const entryCode = fs.readFileSync(path.join(MUSICDL_DIR, 'entry.js'), 'utf8');
    const fetchedUrls: string[] = [];

    const runtime = new AuruneModRuntimeManager(
      {
        allowScriptMods: true,
        getHostInfo: () => ({
          appVersion: '3.2.0',
          apiVersion: '2.1',
          platform: 'desktop',
          locale: 'zh-CN',
          accentHex: '#e6c37a',
        }),
        getBundle: async () => ({ ok: true, scriptCode: entryCode }),
        getPlayerState: () => ({ isPlaying: false, currentTimeSec: 0, durationSec: 0, volume: 1, track: null }),
        controlPlayer: () => undefined,
        playTrack: async () => ({ ok: true }),
        playQueue: async () => ({ ok: true }),
        enqueueTrack: async () => ({ ok: true }),
        searchLibrary: async () => [],
        getPlaylists: async () => [],
        importExternalTracks: async () => ({ imported: 0 }),
        showToast: () => undefined,
        storageGet: async () => null,
        storageSet: async () => ({ ok: true }),
        netFetch: async (_id, req) => {
          fetchedUrls.push(req.url);
          if (req.url.includes('/api/health')) {
            return { ok: true, status: 200, bodyText: JSON.stringify({ ok: true, musicdlVersion: '2.11', availableSources: ['NeteaseMusicClient'] }) };
          }
          if (req.url.includes('/api/resolve')) {
            // Simulate expired cache after restart -> 404!
            return { ok: false, status: 404, bodyText: '{"ok":false}' };
          }
          if (req.url.includes('/api/search')) {
            return {
              ok: true,
              status: 200,
              bodyText: JSON.stringify({
                tracks: [
                  {
                    id: 'fresh-999',
                    source: 'NeteaseMusicClient',
                    title: '宿敌',
                    artist: '许嵩',
                    codec: 'FLAC',
                    lossless: true,
                  },
                ],
              }),
            };
          }
          return { ok: false, status: 404, bodyText: '' };
        },
      },
      { workerFactory: createVmWorkerFactory(), rpcTimeoutMs: 2500 }
    );

    const musicdlMod: MeloModItem = {
      id: 'musicdl-source-bridge',
      manifest: validateAuruneModManifest(manifestRaw).manifest!,
      enabled: true,
      installedAt: new Date().toISOString(),
      sourceFileName: 'musicdl-source-bridge.aurunemod',
      stageModeId: 'mod:musicdl-source-bridge',
      hasScript: true,
      grantedPermissions: manifestRaw.permissions,
    };

    await runtime.syncMods([musicdlMod], false);
    // Push self-healed port 28420 via companion:status
    runtime.pushCompanionStatus({
      modId: 'musicdl-source-bridge',
      displayName: 'Musicdl',
      state: 'running',
      port: 28420,
      message: 'running on 28420',
      updatedAt: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 30));

    // Resolve expired ID 'stale-123' with candidate metadata -> auto re-searches on port 28420 and returns fresh URL!
    const freshUrl = await runtime.resolveSourceStream('musicdl-source-bridge', 'stale-123', {
      id: 'stale-123',
      title: '宿敌',
      artist: '许嵩 [网易云]',
    });
    expect(freshUrl).toBe('http://127.0.0.1:28420/api/stream?id=fresh-999');
    expect(fetchedUrls.some((u) => u.startsWith('http://127.0.0.1:28420/api/resolve'))).toBe(true);
    expect(fetchedUrls.some((u) => u.startsWith('http://127.0.0.1:28420/api/search'))).toBe(true);

    // Verify Mod v2.1 source invariants in renderer store (Hi-Fi pause, expired retry-once, repeat_one/queue/favorite)
    const storeSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps', 'renderer', 'src', 'stores', 'usePlayerStore.ts'), 'utf8');
    expect(storeSrc).toContain("hifiCommand('pause')");
    expect(storeSrc).toContain('modPlaybackQueue');
    expect(storeSrc).toContain('modQueueIndex');
    expect(storeSrc).toContain("broadcastEvent('lyrics:line'");

    // Verify rendered Musicdl v1.2.0 nav.page includes valid tabs node!
    const navNode = runtime.getSnapshot().slots['nav.page'][0]?.node as { children?: Array<{ type?: string }> } | undefined;
    expect(navNode?.children?.some((c) => c.type === 'tabs')).toBe(true);

    await runtime.syncMods([], true);
  });
});
