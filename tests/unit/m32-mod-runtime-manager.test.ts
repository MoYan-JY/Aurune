// SPDX-License-Identifier: GPL-3.0-only
// Copyright © 2026 MoYan

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAuruneModArchive,
  type MeloModItem,
  type ModCompanionBridgeStatus,
  type ModRuntimeInstallProgress,
} from '@meloharbor/shared';
import { MeloModManager } from '../../apps/desktop/src/melomod-loader.js';
import {
  ModCompanionBridgeSupervisor,
  resolvePipIndexUrls,
  type ModBridgeSupervisorHooks,
} from '../../apps/desktop/src/mod-bridge-supervisor.js';
import {
  DEFAULT_RUNTIME_CATALOG_URLS,
  ModRuntimeManager,
  parseRuntimeCatalog,
  type ModRuntimeManagerOptions,
} from '../../apps/desktop/src/mod-runtime-manager.js';
import builtinCatalog from '../../apps/desktop/src/runtime-catalog.builtin.json';
import { extractTarGz, inspectTarGz } from '../../apps/desktop/src/safe-tar.js';
import { signRuntimeCatalog, validateRuntimeCatalog } from '../../scripts/build-runtime-catalog.mjs';
import mirrorWorker, { resolveUpstreamUrl } from '../../tools/aurune-cf-mirror-worker/src/worker.js';

const RANGE = '>=3.10,<3.15';
const VERSION = '3.12.16';
const EXE_REL = 'python/bin/python3';

interface TarItem {
  name: string;
  data?: string | Buffer;
  type?: string;
  link?: string;
  mode?: number;
}

function buildTarGz(items: TarItem[]): Buffer {
  const blocks: Buffer[] = [];
  for (const item of items) {
    const data = Buffer.from(item.data ?? '');
    const header = Buffer.alloc(512);
    header.write(item.name, 0, 100, 'utf8');
    header.write(`${(item.mode ?? 0o644).toString(8).padStart(7, '0')}\0`, 100);
    header.write('0000000\0', 108);
    header.write('0000000\0', 116);
    header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
    header.write('00000000000\0', 136);
    header.write('        ', 148);
    header.write(item.type ?? '0', 156);
    if (item.link) header.write(item.link, 157, 100, 'utf8');
    header.write('ustar\0' + '00', 257);
    const sum = header.reduce((a, b) => a + b, 0);
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

const goodArchive = () =>
  buildTarGz([
    { name: 'python/', type: '5', mode: 0o755 },
    {
      name: EXE_REL,
      mode: 0o755,
      data: `#!/bin/sh\ncase "$*" in *pip*) echo "pip 25.0";; *) echo "Python ${VERSION}";; esac\n`,
    },
    // Random bytes keep the file large enough to be sent in several pieces.
    { name: 'python/lib/data.bin', data: crypto.randomBytes(300_000) },
  ]);

const sha256 = (buf: Buffer) => crypto.createHash('sha256').update(buf).digest('hex');

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

describe('M32 — portable runtimes for Mod companion services', () => {
  let tmp = '';
  let server: http.Server;
  let base = '';
  let routes: Record<string, Handler> = {};
  let hits: Array<{ url: string; range?: string }> = [];
  const keys = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const cleanups: Array<() => void> = [];

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m32-'));
    routes = {};
    hits = [];
    server = http.createServer((req, res) => {
      hits.push({ url: req.url!, range: req.headers.range });
      const handler = routes[req.url!];
      if (handler) handler(req, res);
      else res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) fn();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    vi.restoreAllMocks();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  });

  const send =
    (body: Buffer | string): Handler =>
    (req, res) => {
      const buf = Buffer.from(body);
      const start = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? '')?.[1] ?? 0);
      if (start > 0) {
        res.writeHead(206, {
          'content-range': `bytes ${start}-${buf.length - 1}/${buf.length}`,
          'content-length': buf.length - start,
        });
      } else {
        res.writeHead(200, { 'content-length': buf.length });
      }
      res.end(buf.subarray(start));
    };

  const catalogOf = (archive: Buffer, urls: string[], patch: Record<string, unknown> = {}) => ({
    schemaVersion: 1,
    generatedAt: '2026-12-27T00:00:00.000Z',
    futureField: { ignored: true },
    runtimes: [
      { runtime: 'deno', version: '2.0.0', artifacts: {} },
      {
        runtime: 'python',
        version: VERSION,
        label: '独立 Python',
        recommended: true,
        artifacts: {
          'linux-x64': {
            archiveType: 'tar.gz',
            sizeBytes: archive.length,
            sha256: sha256(archive),
            executableRelPath: EXE_REL,
            urls,
            ...patch,
          },
        },
      },
    ],
  });

  const publishCatalog = (prefix: string, catalog: unknown, opts: { tamper?: boolean; badSig?: boolean } = {}) => {
    const raw = Buffer.from(JSON.stringify(catalog));
    const sig = opts.badSig ? crypto.randomBytes(64) : crypto.sign(null, raw, keys.privateKey);
    const served = Buffer.from(raw);
    if (opts.tamper) served[served.length - 3] ^= 1;
    routes[`${prefix}/runtime-catalog.json`] = send(served);
    routes[`${prefix}/runtime-catalog.sig`] = send(sig.toString('base64'));
    return `${base}${prefix}/runtime-catalog.json`;
  };

  const goodExec: NonNullable<ModRuntimeManagerOptions['execFileFn']> = async (_file, args) => ({
    ok: true,
    stdout: args.includes('pip') ? 'pip 25.0' : `Python ${VERSION}`,
    stderr: '',
    code: 0,
  });

  const makeManager = (opts: ModRuntimeManagerOptions = {}) => {
    const progress: ModRuntimeInstallProgress[] = [];
    const mgr = new ModRuntimeManager(tmp, {
      platform: 'linux',
      arch: 'x64',
      publicKeyPem,
      allowLoopbackHttp: true,
      catalogUrls: [],
      connectTimeoutMs: 2000,
      streamIdleTimeoutMs: 300,
      execFileFn: goodExec,
      ...opts,
      onProgress: (p) => {
        progress.push(p);
        opts.onProgress?.(p);
      },
    });
    cleanups.push(() => mgr.cancelAll());
    return { mgr, progress };
  };

  const runtimeRoot = () => path.join(tmp, 'melomods', '_runtime');
  const leftovers = () => {
    const dir = path.join(runtimeRoot(), '.downloads');
    return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  };

  const importMod = async (id = 'runtime-mod', port = 29511): Promise<{ mods: MeloModManager; mod: MeloModItem }> => {
    const mods = new MeloModManager(tmp);
    const pkg = path.join(tmp, `${id}.aurunemod`);
    fs.writeFileSync(
      pkg,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify({
          schemaVersion: 2,
          apiVersion: '2.1',
          id,
          name: 'Runtime Mod',
          version: '1.0.0',
          author: 'Test',
          categories: ['source_provider'],
          permissions: ['net:loopback'],
          localBridgePorts: [port],
          companionBridge: {
            runtime: 'python',
            script: 'bridge/app.py',
            port,
            healthPath: '/api/health',
            pipPackages: ['demo-pkg==1.0.0'],
            importCheckModule: 'demo_pkg',
            pythonVersionRange: RANGE,
            displayName: '测试伴生服务',
          },
          entry: 'entry.js',
        }),
        'entry.js': 'export default {};',
        'bridge/app.py': 'print("ok")',
      })
    );
    const res = await mods.importFromFileAsync(pkg, { approveNativeCompanion: true });
    expect(res.ok).toBe(true);
    return { mods, mod: res.mod! };
  };

  const makeSupervisor = (mods: MeloModManager, hooks: ModBridgeSupervisorHooks, mgr: ModRuntimeManager) => {
    const statuses: ModCompanionBridgeStatus[] = [];
    const sup = new ModCompanionBridgeSupervisor(
      mods,
      (st) => statuses.push(st),
      { isPortFree: async () => true, ...hooks },
      mgr
    );
    cleanups.push(() => sup.stopAll(true));
    return { sup, statuses };
  };

  /** Python and pip answer, but the import check fails and pip cannot install: stops before spawning. */
  const pipFails: NonNullable<ModBridgeSupervisorHooks['execFileFn']> = async (_bin, args) =>
    args.includes('--version')
      ? { ok: true, stdout: `Python ${VERSION}`, stderr: '', code: 0 }
      : { ok: false, stdout: '', stderr: 'network down', code: 1 };

  it('uses a compatible Python already on the computer and never offers an installation', async () => {
    const { mods, mod } = await importMod();
    const { mgr } = makeManager();
    const { sup, statuses } = makeSupervisor(
      mods,
      { detectPython: async () => ({ bin: '/usr/bin/python3', prefixArgs: [], versionTuple: [3, 11, 4] }), execFileFn: pipFails },
      mgr
    );
    await sup.startModBridge(mod);
    const last = statuses.at(-1)!;
    expect(last).toMatchObject({
      resolvedRuntimeSource: 'host',
      resolvedRuntimeVersion: '3.11.4',
      errorCode: 'pip_install_failed',
      actionHint: 'retry_bridge',
    });
    expect(statuses.some((s) => s.actionHint === 'install_runtime')).toBe(false);
    expect(hits).toEqual([]);
  });

  it('offers the installation when Python is missing or too old, and only retry when there is no build', async () => {
    const { mods, mod } = await importMod();
    for (const [tuple, code] of [
      [null, 'missing_python'],
      [[3, 9, 13], 'incompatible_python'],
    ] as const) {
      const { mgr } = makeManager();
      const { sup, statuses } = makeSupervisor(
        mods,
        {
          detectPython: async () =>
            tuple ? { bin: 'python', prefixArgs: [], versionTuple: [...tuple] as [number, number, number] } : null,
        },
        mgr
      );
      await sup.startModBridge(mod);
      expect(statuses.at(-1)).toMatchObject({
        state: 'error',
        errorCode: code,
        actionHint: 'install_runtime',
        recommendedRuntime: { version: VERSION, sizeBytes: 31010528, canOneClickInstall: true },
      });
    }
    const { mgr } = makeManager({ arch: 'riscv64' });
    const { sup, statuses } = makeSupervisor(mods, { detectPython: async () => null }, mgr);
    await sup.startModBridge(mod);
    expect(statuses.at(-1)).toMatchObject({ actionHint: 'retry_bridge', recommendedRuntime: null });
  });

  it('accepts only catalogs signed by the offline key and falls through to the next source', async () => {
    const archive = goodArchive();
    const good = catalogOf(archive, [`${base}/py.tar.gz`]);
    const newer = structuredClone(good);
    (newer.runtimes[1] as { version: string }).version = '3.13.9';

    const forged = publishCatalog('/forged', newer, { badSig: true });
    const tampered = publishCatalog('/tampered', newer, { tamper: true });
    const bad = makeManager({ catalogUrls: [forged, tampered, 'http://example.com/runtime-catalog.json'] });
    expect(await bad.mgr.refreshCatalog()).toBe(false);
    expect(bad.mgr.resolveBestOffer('python', RANGE)?.version).toBe(VERSION);
    expect(bad.mgr.resolveBestOffer('python', '>=3.13')).toBeNull();

    const ok = makeManager({ catalogUrls: [forged, publishCatalog('/ok', newer)] });
    expect(await ok.mgr.refreshCatalog()).toBe(true);
    expect(ok.mgr.resolveBestOffer('python', '>=3.13')?.version).toBe('3.13.9');
  });

  it('drops catalog entries with plain HTTP, a missing hash or an unsafe path', () => {
    const archive = goodArchive();
    const count = (patch: Record<string, unknown>, urls = ['https://example.com/a.tar.gz']) =>
      parseRuntimeCatalog(catalogOf(archive, urls, patch)).runtimes.length;
    expect(count({})).toBe(1);
    expect(count({}, ['http://example.com/a.tar.gz'])).toBe(0);
    expect(count({}, ['http://127.0.0.1/a.tar.gz'])).toBe(0);
    expect(count({ sha256: 'abc' })).toBe(0);
    expect(count({ executableRelPath: '../python.exe' })).toBe(0);
    expect(count({ archiveType: 'exe' })).toBe(0);
    expect(() => parseRuntimeCatalog({ schemaVersion: 2, runtimes: [] })).toThrow();
  });

  it('falls back through every source, resumes a stalled download and starts the waiting Mod', async () => {
    const archive = goodArchive();
    const half = Math.floor(archive.length / 2);
    routes['/a'] = (_req, res) => res.writeHead(502).end();
    routes['/b'] = (_req, res) => {
      res.writeHead(200, { 'content-length': archive.length });
      res.write(archive.subarray(0, half)); // then silence
    };
    routes['/c'] = send(archive);
    const catalogUrl = publishCatalog('/cat', catalogOf(archive, [`${base}/a`, `${base}/b`, `${base}/c`]));

    const { mods, mod } = await importMod();
    let sup!: ModCompanionBridgeSupervisor;
    let restarted: Promise<void> | undefined;
    const { mgr, progress } = makeManager({
      catalogUrls: [catalogUrl],
      onProgress: (p) => sup.applyRuntimeInstallProgress(p),
      onInstalled: (_rt, modId) => {
        restarted = sup.restartBridgesAwaitingRuntime(modId);
      },
    });
    const made = makeSupervisor(mods, { detectPython: async () => null, execFileFn: pipFails }, mgr);
    sup = made.sup;
    await sup.startModBridge(mod);
    expect(made.statuses.at(-1)?.actionHint).toBe('install_runtime');

    const [first, second] = await Promise.all([
      mgr.installRuntime({ runtime: 'python', versionRange: RANGE, modId: mod.id }),
      mgr.installRuntime({ runtime: 'python', versionRange: RANGE, modId: mod.id }),
    ]);
    expect(first).toMatchObject({ ok: true, runtime: { version: VERSION } });
    expect(second).toEqual(first);
    expect(hits.filter((h) => /^\/[abc]$/.test(h.url))).toEqual([
      { url: '/a', range: undefined },
      { url: '/b', range: undefined },
      { url: '/c', range: `bytes=${half}-` },
    ]);
    expect([...new Set(progress.map((p) => p.phase))]).toEqual([
      'fetching_catalog',
      'downloading',
      'verifying',
      'extracting',
      'self_checking',
      'done',
    ]);
    expect(progress.map((p) => p.percent)).toEqual([...progress.map((p) => p.percent)].sort((a, b) => a - b));
    expect(fs.existsSync(first.runtime!.executablePath)).toBe(true);
    expect(first.runtime!.installDir).toBe(path.join(runtimeRoot(), 'python', VERSION));
    expect(leftovers()).toEqual([]);

    await restarted;
    // Every status pops up a notice, so the whole installation reports only once.
    expect(made.statuses.filter((s) => s.state === 'installing_runtime')).toHaveLength(1);
    expect(made.statuses.at(-1)).toMatchObject({
      resolvedRuntimeSource: 'managed',
      resolvedRuntimeVersion: VERSION,
      errorCode: 'pip_install_failed',
    });
    // A new session finds it again without any download.
    expect(makeManager().mgr.findInstalledRuntime('python', RANGE)?.version).toBe(VERSION);
  });

  it('deletes a file with a wrong SHA-256 and continues with the next source', async () => {
    const archive = goodArchive();
    const evil = Buffer.from(archive);
    evil[100] ^= 0xff;
    routes['/evil'] = send(evil);
    routes['/good'] = send(archive);
    const { mgr } = makeManager({ builtinCatalog: catalogOf(archive, [`${base}/evil`, `${base}/good`]) });
    expect((await mgr.installRuntime({ runtime: 'python' })).ok).toBe(true);
    expect(hits).toEqual([
      { url: '/evil', range: undefined },
      { url: '/good', range: undefined },
    ]);

    fs.rmSync(runtimeRoot(), { recursive: true });
    const only = makeManager({ builtinCatalog: catalogOf(archive, [`${base}/evil`]) });
    const res = await only.mgr.installRuntime({ runtime: 'python' });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('SHA-256');
    expect(leftovers()).toEqual([]);
    expect(fs.existsSync(path.join(runtimeRoot(), 'python'))).toBe(false);
  });

  it('retries a source from the start when the damaged bytes came from the previous one', async () => {
    const archive = goodArchive();
    const half = Math.floor(archive.length / 2);
    routes['/bad-half'] = (_req, res) => {
      res.writeHead(200, { 'content-length': archive.length });
      res.write(Buffer.alloc(half, 7));
    };
    routes['/good'] = send(archive);
    const { mgr } = makeManager({ builtinCatalog: catalogOf(archive, [`${base}/bad-half`, `${base}/good`]) });
    expect((await mgr.installRuntime({ runtime: 'python' })).ok).toBe(true);
    expect(hits.map((h) => h.range)).toEqual([undefined, `bytes=${half}-`, undefined]);
  });

  it('connects directly when the system proxy refuses the connection', async () => {
    const archive = goodArchive();
    routes['/py'] = send(archive);
    const { mgr } = makeManager({
      builtinCatalog: catalogOf(archive, [`${base}/py`]),
      fetchImpl: async () => {
        throw new Error('net::ERR_PROXY_CONNECTION_FAILED');
      },
      directFetchImpl: (u, i) => fetch(u, i),
    });
    expect((await mgr.installRuntime({ runtime: 'python' })).ok).toBe(true);
  });

  it('cancels at once, removes every temporary file and shows the offer again', async () => {
    const archive = goodArchive();
    routes['/slow'] = (_req, res) => {
      res.writeHead(200, { 'content-length': archive.length });
      res.write(archive.subarray(0, 5000));
    };
    const { mods, mod } = await importMod();
    let sup!: ModCompanionBridgeSupervisor;
    const { mgr } = makeManager({
      streamIdleTimeoutMs: 20_000,
      builtinCatalog: catalogOf(archive, [`${base}/slow`]),
      onProgress: (p) => {
        sup.applyRuntimeInstallProgress(p);
        if (p.phase === 'downloading') setTimeout(() => mgr.cancelInstall(), 50);
      },
    });
    const made = makeSupervisor(mods, { detectPython: async () => null }, mgr);
    sup = made.sup;
    await sup.startModBridge(mod);
    const started = Date.now();
    const res = await mgr.installRuntime({ runtime: 'python', modId: mod.id });
    expect(res).toMatchObject({ ok: false, cancelled: true });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(leftovers()).toEqual([]);
    expect(made.statuses.at(-1)).toMatchObject({ state: 'error', actionHint: 'install_runtime' });
  });

  it('refuses archives whose paths or links leave the target folder', async () => {
    const cases: TarItem[][] = [
      [{ name: '../evil', data: 'x' }],
      [{ name: 'python/../../evil', data: 'x' }],
      [{ name: '/etc/evil', data: 'x' }],
      [{ name: 'C:/evil', data: 'x' }],
      [{ name: 'python\\..\\evil', data: 'x' }],
      [{ name: 'python/link', type: '2', link: '../../outside' }],
      [{ name: 'python/link', type: '2', link: '/etc/passwd' }],
      [
        { name: 'python/dir', type: '2', link: 'lib' },
        { name: 'python/dir/evil', data: 'x' },
      ],
      [{ name: 'python/hard', type: '1', link: '../evil' }],
      [{ name: 'python/device', type: '3' }],
    ];
    for (const [index, items] of cases.entries()) {
      const file = path.join(tmp, `case-${index}.tar.gz`);
      fs.writeFileSync(file, buildTarGz(items));
      await expect(inspectTarGz(file), JSON.stringify(items)).rejects.toThrow(/归档/);
      await expect(extractTarGz(file, path.join(tmp, 'out', String(index)))).rejects.toThrow(/归档/);
    }
    expect(fs.existsSync(path.join(tmp, 'evil'))).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'out', 'evil'))).toBe(false);

    const archive = buildTarGz([
      { name: EXE_REL, data: 'x', mode: 0o755 },
      { name: '../evil', data: 'x' },
    ]);
    routes['/evil'] = send(archive);
    const { mgr } = makeManager({ builtinCatalog: catalogOf(archive, [`${base}/evil`]) });
    expect((await mgr.installRuntime({ runtime: 'python' })).error).toContain('非法路径');
    expect(leftovers()).toEqual([]);
    expect(mgr.listManagedRuntimes()).toEqual([]);
  });

  it('commits nothing when the self check fails', async () => {
    const archive = goodArchive();
    routes['/py'] = send(archive);
    for (const [stdout, pipOk, message] of [
      ['Python 3.11.1', true, '版本不符'],
      [`Python ${VERSION}`, false, 'pip'],
    ] as const) {
      const { mgr } = makeManager({
        builtinCatalog: catalogOf(archive, [`${base}/py`]),
        execFileFn: async (_f, args) =>
          args.includes('pip')
            ? { ok: pipOk, stdout: '', stderr: 'No module named pip', code: 1 }
            : { ok: true, stdout, stderr: '', code: 0 },
      });
      const res = await mgr.installRuntime({ runtime: 'python' });
      expect(res.error).toContain(message);
      expect(mgr.listManagedRuntimes()).toEqual([]);
      expect(leftovers()).toEqual([]);
    }
  });

  it.skipIf(process.platform === 'win32')('runs the installed interpreter for real', async () => {
    const archive = goodArchive();
    routes['/py'] = send(archive);
    const { mgr } = makeManager({
      builtinCatalog: catalogOf(archive, [`${base}/py`]),
      execFileFn: undefined,
    });
    expect(await mgr.installRuntime({ runtime: 'python' })).toMatchObject({ ok: true });
  });

  it('saves a hand-picked interpreter, refuses unsuitable ones and prefers it over the private copy', async () => {
    const exe = path.join(tmp, process.platform === 'win32' ? 'python.exe' : 'python3');
    const other = path.join(tmp, 'notepad.exe');
    fs.writeFileSync(exe, '');
    fs.writeFileSync(other, '');
    let reported = 'Python 3.9.13';
    const { mgr } = makeManager({
      execFileFn: async () => ({ ok: true, stdout: reported, stderr: '', code: 0 }),
    });
    const old = await mgr.setCustomExecutablePath('python', exe, RANGE);
    expect(old.ok).toBe(false);
    expect(old.error).toContain('3.9.13');
    expect((await mgr.setCustomExecutablePath('python', other, RANGE)).ok).toBe(false);
    expect((await mgr.setCustomExecutablePath('python', 'python', RANGE)).ok).toBe(false);
    expect(mgr.getCustomExecutablePath('python')).toBeNull();

    reported = 'Python 3.13.1';
    expect(await mgr.setCustomExecutablePath('python', exe, RANGE)).toMatchObject({ ok: true, version: '3.13.1' });
    const next = makeManager().mgr;
    expect(next.getCustomExecutablePath('python')).toBe(exe);

    const { mods, mod } = await importMod();
    const { sup, statuses } = makeSupervisor(mods, { detectPython: async () => null, execFileFn: pipFails }, next);
    await sup.startModBridge(mod);
    expect(statuses.at(-1)?.resolvedRuntimeSource).toBe('custom');
    next.clearCustomExecutablePath('python');
    await sup.restartModBridge(mod.id);
    expect(statuses.at(-1)?.actionHint).toBe('install_runtime');
  });

  it('stops dependent services before the private runtime is removed', async () => {
    const archive = goodArchive();
    routes['/py'] = send(archive);
    const { mgr } = makeManager({ builtinCatalog: catalogOf(archive, [`${base}/py`]) });
    const { runtime } = await mgr.installRuntime({ runtime: 'python' });
    const { mods, mod } = await importMod();
    let pipStarted!: () => void;
    const started = new Promise<void>((r) => (pipStarted = r));
    let releasePip!: () => void;
    const { sup, statuses } = makeSupervisor(
      mods,
      {
        detectPython: async () => null,
        execFileFn: async (bin, args) => {
          if (args.includes('install')) {
            pipStarted();
            await new Promise<void>((r) => (releasePip = r));
          }
          return pipFails(bin, args);
        },
      },
      mgr
    );
    const start = sup.startModBridge(mod);
    await started;
    expect(statuses.at(-1)).toMatchObject({ state: 'installing', resolvedRuntimeSource: 'managed' });
    expect(await sup.stopBridgesUsingManagedRuntime()).toEqual([mod.id]);
    releasePip();
    await start;
    expect(statuses.at(-1)?.state).toBe('installing'); // the stopped start reports nothing more
    expect(await mgr.removeManagedRuntime('python')).toEqual({ ok: true });
    expect(fs.existsSync(runtime!.installDir)).toBe(false);
    expect(mgr.listManagedRuntimes()).toEqual([]);
    await sup.restartModBridge(mod.id);
    expect(statuses.at(-1)?.actionHint).toBe('install_runtime');
  });

  it('installs Mod dependencies from domestic indexes first and always into the isolated folder', async () => {
    expect(resolvePipIndexUrls('').map((u) => new URL(u).host)).toEqual([
      'pypi.tuna.tsinghua.edu.cn',
      'mirrors.aliyun.com',
      'pypi.org',
    ]);
    expect(resolvePipIndexUrls('https://pip.example.com/simple')[0]).toBe('https://pip.example.com/simple');
    expect(resolvePipIndexUrls('http://pip.example.com/simple')).toHaveLength(3);

    const { mods, mod } = await importMod();
    const runs: string[][] = [];
    const { sup, statuses } = makeSupervisor(
      mods,
      {
        detectPython: async () => ({ bin: 'python3', prefixArgs: [], versionTuple: [3, 12, 1] }),
        pipIndexUrls: resolvePipIndexUrls(''),
        execFileFn: async (_bin, args) => {
          if (args.includes('install')) runs.push(args);
          return { ok: false, stdout: '', stderr: 'timeout', code: 1 };
        },
      },
      makeManager().mgr
    );
    await sup.startModBridge(mod);
    expect(runs.map((a) => a[a.indexOf('--index-url') + 1])).toEqual(resolvePipIndexUrls(''));
    for (const args of runs) expect(args[args.indexOf('--target') + 1]).toContain('.staging-');
    expect(statuses.at(-1)?.errorCode).toBe('pip_install_failed');
  });

  it('offers a private Python when the one on the computer cannot install dependencies', async () => {
    for (const [stderr, reason] of [
      ['/usr/bin/python3: No module named pip', '缺少 pip'],
      ['error: Microsoft Visual C++ 14.0 or greater is required.\nerror: metadata-generation-failed', '无法编译'],
    ]) {
      const id = `broken-${reason === '缺少 pip' ? 'pip' : 'build'}`;
      const { mods, mod } = await importMod(id);
      const archive = goodArchive();
      routes['/py'] = send(archive);
      const used: string[] = [];
      let sup: ModCompanionBridgeSupervisor;
      let restarted: Promise<void> | undefined;
      const { mgr } = makeManager({
        builtinCatalog: catalogOf(archive, [`${base}/py`]),
        onInstalled: (_r, modId) => (restarted = sup.restartBridgesAwaitingRuntime(modId)),
      });
      const made = makeSupervisor(
        mods,
        {
          detectPython: async () => ({ bin: '/usr/bin/python3', prefixArgs: [], versionTuple: [3, 12, 3] }),
          execFileFn: async (bin, args) => {
            if (args.includes('--version')) return { ok: true, stdout: `Python ${VERSION}`, stderr: '', code: 0 };
            if (args.includes('install')) used.push(bin);
            return { ok: false, stdout: '', stderr: bin === '/usr/bin/python3' ? stderr : 'network down', code: 1 };
          },
        },
        mgr
      );
      sup = made.sup;
      await sup.startModBridge(mod);
      const st = made.statuses.at(-1)!;
      expect(st.actionHint).toBe('install_runtime');
      expect(st.message).toContain(reason);

      expect((await mgr.installRuntime({ runtime: 'python', versionRange: RANGE, modId: mod.id })).ok).toBe(true);
      await restarted;
      expect(used.at(-1)).toBe(mgr.findInstalledRuntime('python', RANGE)!.executablePath);
      expect(made.statuses.at(-1)).toMatchObject({ resolvedRuntimeSource: 'managed', actionHint: 'retry_bridge' });
      await mgr.removeManagedRuntime('python');
      sup.stopAll(true);
    }
  });

  it('remembers an unsuitable Python across app starts while the private one is installed', async () => {
    const { mods, mod } = await importMod();
    const archive = goodArchive();
    routes['/py'] = send(archive);
    const { mgr } = makeManager({ builtinCatalog: catalogOf(archive, [`${base}/py`]) });
    await mgr.installRuntime({ runtime: 'python', versionRange: RANGE });
    const start = async () => {
      const installs: string[] = [];
      const { sup, statuses } = makeSupervisor(
        mods,
        {
          detectPython: async () => ({ bin: '/usr/bin/python3', prefixArgs: [], versionTuple: [3, 13, 1] }),
          pipIndexUrls: resolvePipIndexUrls(''),
          probeHealth: async () => ({ ok: false }) as never,
          execFileFn: async (bin, args) => {
            const host = bin === '/usr/bin/python3';
            if (args.includes('--version')) return { ok: true, stdout: `Python ${VERSION}`, stderr: '', code: 0 };
            if (args.includes('install')) installs.push(host ? 'host' : 'managed');
            const ok = !host && (args.includes('install') || installs.includes('managed') || fs.existsSync(mods.getIsolatedPyDepsDir(mod.id)!));
            return { ok, stdout: '', stderr: ok ? '' : 'error: metadata-generation-failed', code: ok ? 0 : 1 };
          },
        },
        mgr
      );
      await sup.startModBridge(mod);
      const source = statuses.at(-1)?.resolvedRuntimeSource;
      sup.stopAll(true);
      return { installs, source };
    };
    // Another index may still have a ready-made package, so each one is asked before giving up.
    expect(await start()).toEqual({ installs: ['host', 'host', 'host', 'managed'], source: 'managed' });
    expect(await start()).toEqual({ installs: [], source: 'managed' });
    await mgr.removeManagedRuntime('python');
    expect((await start()).installs).toEqual(['host', 'host', 'host']);
  });

  it('rebuilds dependencies that belong to another Python version, and gives slow disks enough time', async () => {
    const { mods, mod } = await importMod();
    const depsDir = mods.getIsolatedPyDepsDir(mod.id)!;
    const run = async (tuple: [number, number, number]) => {
      let installs = 0;
      const timeouts: number[] = [];
      const { sup } = makeSupervisor(
        mods,
        {
          detectPython: async () => ({ bin: process.execPath, prefixArgs: [], versionTuple: tuple }),
          probeHealth: async () => ({ ok: false }) as never,
          execFileFn: async (_bin, args, options) => {
            if (args.includes('install')) {
              installs += 1;
              fs.writeFileSync(path.join(args[args.indexOf('--target') + 1], 'demo_pkg.py'), '');
            } else if (args.includes('-c')) timeouts.push(options?.timeoutMs ?? 0);
            return { ok: args.includes('install') || fs.existsSync(depsDir) || installs > 0, stdout: '', stderr: '', code: 0 };
          },
        },
        makeManager().mgr
      );
      await sup.startModBridge(mod);
      sup.stopAll(true);
      expect(Math.min(...timeouts)).toBeGreaterThanOrEqual(45_000);
      return installs;
    };
    expect(await run([3, 12, 3])).toBe(1);
    expect(await run([3, 12, 16])).toBe(0);
    expect(await run([3, 13, 1])).toBe(1);
    expect(await run([3, 13, 1])).toBe(0);
  });

  it('clears dependency folders left by a crash and restores the last working one', async () => {
    const { mods, mod } = await importMod();
    const depsDir = mods.getIsolatedPyDepsDir(mod.id)!;
    fs.mkdirSync(path.join(path.dirname(depsDir), `.staging-${mod.id}-0a1b2c3d`), { recursive: true });
    fs.mkdirSync(`${depsDir}.bak-a1b2c3`, { recursive: true });
    fs.writeFileSync(path.join(`${depsDir}.bak-a1b2c3`, 'keep.py'), '');
    makeSupervisor(mods, {}, makeManager().mgr).sup.cleanupOrphanedBridges();
    await vi.waitFor(() => expect(fs.readdirSync(path.dirname(depsDir))).toEqual([mod.id]));
    expect(fs.existsSync(path.join(depsDir, 'keep.py'))).toBe(true);
  });

  it('ignores a signed catalog that is older than the built-in one', async () => {
    const archive = goodArchive();
    const older = { ...catalogOf(archive, [`${base}/py`]), generatedAt: '2026-01-01T00:00:00.000Z' };
    older.runtimes[1].version = '3.11.1';
    const { mgr } = makeManager({
      builtinCatalog: catalogOf(archive, [`${base}/py`]),
      catalogUrls: [publishCatalog('/old', older)],
    });
    expect(await mgr.refreshCatalog()).toBe(false);
    expect(mgr.resolveBestOffer('python', RANGE)?.version).toBe(VERSION);
  });

  it('leaves a source that only trickles, and returns to it when nothing else works', async () => {
    const archive = goodArchive();
    let trickled = 0;
    routes['/slow'] = (req, res) => {
      const start = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? '')?.[1] ?? 0);
      trickled += 1;
      if (trickled > 1) return send(archive)(req, res);
      res.writeHead(200, { 'content-length': archive.length });
      let pos = start;
      const timer = setInterval(() => res.write(archive.subarray(pos, (pos += 200))), 20);
      res.on('close', () => clearInterval(timer));
    };
    routes['/fast'] = send(archive);
    const slowOpts = { slowSourceWindowMs: 250, minSourceBytesPerSecond: 100_000 };
    const first = makeManager({
      builtinCatalog: catalogOf(archive, [`${base}/slow`, `${base}/fast`]),
      ...slowOpts,
    });
    expect((await first.mgr.installRuntime({ runtime: 'python', versionRange: RANGE })).ok).toBe(true);
    expect(hits.map((h) => h.url)).toEqual(['/slow', '/fast']);
    expect(hits[1].range).toMatch(/^bytes=[1-9]/);

    await first.mgr.removeManagedRuntime('python');
    hits = [];
    trickled = 0;
    const second = makeManager({
      builtinCatalog: catalogOf(archive, [`${base}/slow`, `${base}/gone`]),
      ...slowOpts,
    });
    expect((await second.mgr.installRuntime({ runtime: 'python', versionRange: RANGE })).ok).toBe(true);
    expect(hits.map((h) => h.url)).toEqual(['/slow', '/gone', '/slow']);
  });

  it('cancels before the catalog request and keeps settings saved while a runtime is removed', async () => {
    const archive = goodArchive();
    routes['/py'] = send(archive);
    routes['/hang/runtime-catalog.json'] = () => undefined;
    const { mgr } = makeManager({
      builtinCatalog: catalogOf(archive, [`${base}/py`]),
      catalogUrls: [`${base}/hang/runtime-catalog.json`],
    });
    const started = Date.now();
    const job = mgr.installRuntime({ runtime: 'python', versionRange: RANGE });
    mgr.cancelInstall();
    expect(await job).toMatchObject({ ok: false, cancelled: true });
    expect(Date.now() - started).toBeLessThan(1000);

    expect((await mgr.installRuntime({ runtime: 'python', versionRange: RANGE })).ok).toBe(true);
    const custom = path.join(tmp, 'python3');
    fs.writeFileSync(custom, '');
    const removing = mgr.removeManagedRuntime('python');
    expect((await mgr.installRuntime({ runtime: 'python', versionRange: RANGE })).ok).toBe(false);
    const saved = mgr.setCustomExecutablePath('python', custom, RANGE);
    expect(await removing).toEqual({ ok: true });
    expect((await saved).ok).toBe(true);
    expect(mgr.getCustomExecutablePath('python')).toBe(custom);
    expect(mgr.listManagedRuntimes()).toEqual([]);
  });

  it('ships a built-in catalog that passes the release gate, and signs only outside the repository', () => {
    expect(validateRuntimeCatalog(builtinCatalog)).toBe(6);
    expect(DEFAULT_RUNTIME_CATALOG_URLS.map((u) => new URL(u).host)).toEqual([
      'aurune.pages.dev',
      'gh-proxy.org',
      'dl.moyan-aurune.workers.dev',
      'github.com',
    ]);
    const broken = structuredClone(builtinCatalog);
    broken.runtimes[0].artifacts['win32-x64'].urls.shift();
    expect(() => validateRuntimeCatalog(broken)).toThrow();

    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(repo);
    const catalogPath = path.join(repo, 'runtime-catalog.json');
    fs.writeFileSync(catalogPath, JSON.stringify(builtinCatalog));
    const pem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    fs.writeFileSync(path.join(repo, 'inside.pem'), pem);
    fs.writeFileSync(path.join(tmp, 'outside.pem'), pem);
    const sign = (key: string, pub = publicKeyPem) =>
      signRuntimeCatalog({ catalogPath, privateKeyFile: key, publicKeyPem: pub, repoDir: repo });
    expect(() => sign(path.join(repo, 'inside.pem'))).toThrow(/outside/);
    const stranger = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
    expect(() => sign(path.join(tmp, 'outside.pem'), stranger.toString())).toThrow(/does not match/);
    expect(fs.existsSync(path.join(repo, 'runtime-catalog.sig'))).toBe(false);
    const sig = fs.readFileSync(sign(path.join(tmp, 'outside.pem')), 'utf8');
    expect(crypto.verify(null, fs.readFileSync(catalogPath), publicKeyPem, Buffer.from(sig, 'base64'))).toBe(true);
  });

  it('mirrors only the signed catalog and official portable Python builds', async () => {
    const file = `cpython-${VERSION}+20261215-x86_64-pc-windows-msvc-install_only_stripped.tar.gz`;
    const route = `/runtime/python-standalone/20261215/${encodeURIComponent(file)}`;
    const upstream = `https://github.com/astral-sh/python-build-standalone/releases/download/20261215/${encodeURIComponent(file)}`;
    expect(resolveUpstreamUrl(route)?.upstreamUrl).toBe(upstream);
    expect(resolveUpstreamUrl(`/dl${route}`, { basePath: '/dl' })?.upstreamUrl).toBe(upstream);
    for (const bad of [
      '/runtime/python-standalone/latest/' + encodeURIComponent(file),
      '/runtime/python-standalone/20261214/' + encodeURIComponent(file),
      '/runtime/python-standalone/20261215/evil.exe',
      '/runtime/python-standalone/20261215/' + encodeURIComponent(file.replace('.tar.gz', '.zip')),
      '/runtime/python-standalone/20261215/' + encodeURIComponent('../' + file),
      '/runtime/other-repo/20261215/' + encodeURIComponent(file),
    ]) {
      expect(resolveUpstreamUrl(bad), bad).toBeNull();
    }

    const calls: string[] = [];
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      calls.push(String(input));
      return new Response('x', { status: 200 });
    });
    const origin = 'https://dl.moyan-aurune.workers.dev';
    for (const ext of ['json', 'sig']) {
      const res = await mirrorWorker.fetch(new Request(`${origin}/latest/runtime-catalog.${ext}`));
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
    expect(calls[0]).toBe(
      'https://github.com/MoYan-JY/Aurune/releases/download/runtime-catalog-stable/runtime-catalog.json'
    );
    const bin = await mirrorWorker.fetch(new Request(`${origin}${route}`));
    expect(bin.headers.get('Cache-Control')).toContain('max-age=86400');
  });
});
