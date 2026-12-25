// SPDX-License-Identifier: GPL-3.0-only

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { type Env } from '../../deploy/sync-server/cloudflare-worker/worker.js';
import {
  encryptSyncPayloadE2EE,
  isEncryptedSyncPayload,
  sanitizeSyncRecord,
  SyncProtocolClient,
  type SyncRecord,
  type SyncWireHashes,
} from '../../packages/sync-protocol/src/index.js';
import { MeloUpdaterController } from '../../apps/desktop/src/updater.js';
import { DEFAULT_UPDATE_SETTINGS } from '@meloharbor/shared';
import { WebBridge } from '@meloharbor/web-bridge';

const TOKEN = 'test-token';
const SERVER = path.resolve('deploy/sync-server/node-sqlite/server.mjs');
const children: ChildProcess[] = [];
const tempDirs: string[] = [];
const httpServers: http.Server[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m48-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await Promise.all(
    children.splice(0).map(
      (c) =>
        new Promise<void>((resolve) => {
          if (c.exitCode !== null) return resolve();
          c.once('exit', () => resolve());
          c.kill();
        })
    )
  );
  await Promise.all(httpServers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
  const { port } = s.address() as net.AddressInfo;
  await new Promise((resolve) => s.close(resolve));
  return port;
}

async function startNodeServer(): Promise<string> {
  const port = await freePort();
  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      SYNC_PORT: String(port),
      SYNC_AUTH_TOKEN: TOKEN,
      SYNC_DB_PATH: path.join(tempDir(), 'sync.db'),
    },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  children.push(child);
  await new Promise<void>((resolve, reject) => {
    child.stdout!.on('data', (d) => String(d).includes('listening') && resolve());
    child.once('exit', (code) => reject(new Error(`sync server exited with ${code}`)));
  });
  return `http://127.0.0.1:${port}`;
}

/** Cloudflare D1 on top of node:sqlite, enforcing the limits of the free plan. */
function createWorkerFetch(): { fetch: typeof globalThis.fetch; maxQueries: () => number } {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(path.resolve('deploy/sync-server/cloudflare-worker/schema.sql'), 'utf8'));
  let queries = 0;
  let max = 0;
  const statement = (sql: string, params: unknown[] = []) => {
    const run = <T>(fn: () => T): T => {
      queries += 1;
      max = Math.max(max, queries);
      if (queries > 50) throw new Error('Too many API requests by single Worker invocation');
      if (params.length > 100) throw new Error('D1_ERROR: too many SQL variables');
      if (params.some((p) => typeof p === 'string' && Buffer.byteLength(p) > 2_000_000)) {
        throw new Error('D1_ERROR: string or blob too big');
      }
      return fn();
    };
    const bound = params as Array<string | number>;
    return {
      bind: (...values: unknown[]) => statement(sql, values),
      all: async () => run(() => ({ results: db.prepare(sql).all(...bound) })),
      first: async () => run(() => db.prepare(sql).get(...bound) ?? null),
      run: async () => run(() => db.prepare(sql).run(...bound)),
    };
  };
  const env = { SYNC_DB: { prepare: statement }, SYNC_AUTH_TOKEN: TOKEN } as unknown as Env;
  return {
    fetch: async (input, init) => {
      queries = 0;
      return worker.fetch(new Request(String(input), init), env);
    },
    maxQueries: () => max,
  };
}

const note = (id: string, content: string, updatedAt = '2026-12-01T00:00:00.000Z'): SyncRecord => ({
  key: `note:${id}`,
  namespace: 'song_note',
  updatedAt,
  payload: { noteId: id, trackId: 't', content },
});

type Backend = { url: string; fetchImpl?: typeof globalThis.fetch };

/** A device that keeps its records and wire hashes between runs, like the real apps do. */
class Device {
  records = new Map<string, SyncRecord>();
  wireHashes: SyncWireHashes = {};

  constructor(
    private readonly backend: Backend,
    private readonly passphrase: string | null,
    records: SyncRecord[] = []
  ) {
    for (const r of records) this.records.set(r.key, r);
  }

  async sync() {
    const client = new SyncProtocolClient({
      endpointUrl: this.backend.url,
      fetchImpl: this.backend.fetchImpl,
      authToken: TOKEN,
      e2eePassphrase: this.passphrase,
      deviceId: 'd',
      allowLoopbackHttp: true,
      wireHashes: this.wireHashes,
    });
    const res = await client.runSync([...this.records.values()]);
    for (const r of res.pulled) this.records.set(r.key, r);
    this.wireHashes = res.wireHashes;
    return res;
  }

  content(id: string) {
    return this.records.get(`note:${id}`)?.payload.content;
  }
}

async function storedRecords(backend: Backend): Promise<SyncRecord[]> {
  const out: SyncRecord[] = [];
  for (let start = 0; start < 256; start += 64) {
    const res = await (backend.fetchImpl ?? fetch)(`${backend.url}/v1/diff`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ buckets: Array.from({ length: 64 }, (_, i) => start + i) }),
    });
    out.push(...((await res.json()) as { records: SyncRecord[] }).records);
  }
  return out;
}

const backends: Array<[string, () => Promise<Backend>]> = [
  ['Node server', async () => ({ url: await startNodeServer() })],
  ['Cloudflare worker', async () => ({ url: 'https://sync.test', fetchImpl: createWorkerFetch().fetch })],
];

describe.each(backends)('M48 cloud sync against the %s', (_name, start) => {
  it('settles with end-to-end encryption instead of downloading everything again', async () => {
    const backend = await start();
    const a = new Device(backend, 'pass', [note('1', 'one'), note('2', 'two'), note('3', 'three')]);
    const b = new Device(backend, 'pass');
    expect((await a.sync()).pushed).toHaveLength(3);
    expect((await b.sync()).pulled).toHaveLength(3);
    expect((await a.sync()).divergentBuckets).toBe(0);
    expect((await b.sync()).divergentBuckets).toBe(0);
    expect((await storedRecords(backend)).every((r) => isEncryptedSyncPayload(r.payload))).toBe(true);

    b.records.set('note:2', note('2', 'edited', '2026-12-02T00:00:00.000Z'));
    expect((await b.sync()).pushed.map((r) => r.key)).toEqual(['note:2']);
    expect((await a.sync()).pulled.map((r) => r.key)).toEqual(['note:2']);
    expect(a.content('2')).toBe('edited');
    expect((await a.sync()).divergentBuckets).toBe(0);
    expect((await b.sync()).divergentBuckets).toBe(0);
  });

  it('encrypts what was uploaded before a passphrase was set, and keeps it encrypted', async () => {
    const backend = await start();
    const records = Array.from({ length: 12 }, (_, i) => note(String(i), `secret ${i}`));
    await new Device(backend, null, records).sync();
    expect(JSON.stringify(await storedRecords(backend))).toContain('secret 3');

    const encrypted = new Device(backend, 'pass', records);
    await encrypted.sync();
    expect(JSON.stringify(await storedRecords(backend))).not.toContain('secret');
    expect((await encrypted.sync()).divergentBuckets).toBe(0);

    await (backend.fetchImpl ?? fetch)(`${backend.url}/v1/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ records }),
    });
    expect(JSON.stringify(await storedRecords(backend))).not.toContain('secret');
  });

  it('reads records written by older versions, which used one salt per record', async () => {
    const backend = await start();
    const old = await Promise.all(
      ['1', '2'].map(async (id) => {
        const rec = note(id, `old ${id}`);
        return { ...rec, payload: await encryptSyncPayloadE2EE(rec.payload, 'pass') };
      })
    );
    await new Device(backend, null, old).sync();
    const b = new Device(backend, 'pass');
    await b.sync();
    expect([b.content('1'), b.content('2')]).toEqual(['old 1', 'old 2']);
    await expect(new Device(backend, 'wrong').sync()).rejects.toThrow('口令');
  });

  it('uploads a large library on the first sync', async () => {
    const backend = await start();
    const records = Array.from({ length: 3000 }, (_, i) => note(`n${i}`, 'x'.repeat(1000)));
    const a = new Device(backend, null, records);
    await a.sync();
    expect((await a.sync()).divergentBuckets).toBe(0);
    const b = new Device(backend, null);
    expect((await b.sync()).pulled).toHaveLength(3000);
  });

  it('rejects requests without the right token', async () => {
    const backend = await start();
    for (const Authorization of ['', 'Bearer wrong']) {
      const res = await (backend.fetchImpl ?? fetch)(`${backend.url}/v1/buckets`, { headers: { Authorization } });
      expect(res.status).toBe(401);
    }
  });
});

describe('M48 sync servers need a token', () => {
  it('the Node server refuses to start without one', () => {
    const env: NodeJS.ProcessEnv = { ...process.env, SYNC_DB_PATH: path.join(tempDir(), 'x.db') };
    delete env.SYNC_AUTH_TOKEN;
    delete env.SYNC_ALLOW_NO_AUTH;
    expect(() => execFileSync(process.execPath, [SERVER], { env, stdio: 'pipe', timeout: 10_000 })).toThrow(
      /SYNC_AUTH_TOKEN is not set/
    );
  });

  it('the worker answers 503 without one', async () => {
    const res = await worker.fetch(new Request('https://sync.test/v1/buckets'), {} as Env);
    expect(res.status).toBe(503);
  });

  it('the Node server answers 413 to an oversized request and keeps running', async () => {
    const url = await startNodeServer();
    const headers = { Authorization: `Bearer ${TOKEN}` };
    const res = await fetch(`${url}/v1/push`, { method: 'POST', headers, body: 'x'.repeat(3 * 1024 * 1024) });
    expect(res.status).toBe(413);
    expect((await fetch(`${url}/v1/buckets`, { headers })).status).toBe(200);
  });
});

it('M48 redacts every credential-like string in a note instead of blocking the sync', () => {
  const rec = sanitizeSyncRecord(note('1', 'Cookie: aaaaaaaa\nhello\nCookie: bbbbbbbb\nBearer abc Bearer def'));
  expect(rec.payload.content).toBe('[REDACTED]\nhello\n[REDACTED]\n[REDACTED] [REDACTED]');
});

describe('M48 web edition notes', () => {
  it('shows new and edited notes from other devices, unless this device has a newer version', async () => {
    const remote = createWorkerFetch();
    const backend: Backend = { url: 'https://sync.test', fetchImpl: remote.fetch };
    const other = new Device(backend, null, [note('note_a', 'from desktop')]);
    await other.sync();

    const web = new WebBridge();
    vi.stubGlobal('fetch', remote.fetch);
    await web.syncConfigure({ enabled: true, endpointUrl: backend.url, authToken: TOKEN, autoSyncOnStartup: true });
    expect((await web.syncGetStatus()).autoSyncOnStartup).toBe(true);
    expect(await web.syncRunNow()).toMatchObject({ ok: true, pulled: 1 });
    expect((await web.notesList()).map((n) => n.content)).toEqual(['from desktop']);

    other.records.set('note:note_a', note('note_a', 'edited', '2026-12-02T00:00:00.000Z'));
    await other.sync();
    await web.syncRunNow();
    expect((await web.notesList()).map((n) => n.content)).toEqual(['edited']);

    await web.notesDelete('note_a');
    await web.syncRunNow();
    expect(await web.notesList()).toEqual([]);
    expect((await other.sync()).pulled[0]).toMatchObject({ key: 'note:note_a', deleted: true });
  });
});

describe('M48 desktop updater', () => {
  async function createUpdater(release: Record<string, unknown>, settings = {}) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const payload = Buffer.from('portable build');
    const server = http.createServer((req, res) => {
      if (req.url?.endsWith('.json')) res.end(manifest);
      else if (req.url?.endsWith('.sig')) res.end(signature);
      else res.end(payload);
    });
    httpServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
    const manifest = JSON.stringify({
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      channels: {
        stable: {
          version: '9.0.0',
          displayVersion: 'v9.0.0',
          releasedAt: new Date().toISOString(),
          highlights: ['x'],
          artifacts: {
            portable_exe: {
              fileName: 'Aurune-Portable.exe',
              size: payload.length,
              sha256: crypto.createHash('sha256').update(payload).digest('hex'),
              urls: [`${base}/Aurune-Portable.exe`],
            },
          },
          ...release,
        },
      },
    });
    const signature = crypto.sign(null, Buffer.from(manifest), privateKey).toString('base64');
    const dir = tempDir();
    return new MeloUpdaterController({
      currentVersion: '3.0.0',
      currentDisplayVersion: 'v3.0.0',
      platform: 'win32',
      arch: 'x64',
      flavor: 'portable_exe',
      execPath: path.join(dir, 'Aurune.exe'),
      updatesDir: path.join(dir, 'updates'),
      allowLoopbackHttp: true,
      publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      defaultFeedUrls: [`${base}/update-manifest.json`],
      getSettings: async () => ({ ...DEFAULT_UPDATE_SETTINGS, ...settings }),
      saveSettings: async (patch) => ({ ...DEFAULT_UPDATE_SETTINGS, ...settings, ...patch }),
    });
  }

  it('reports a locked file and lets the user retry instead of hanging on "verifying"', async () => {
    const updater = await createUpdater({});
    expect((await updater.checkForUpdates({ manual: true })).status).toBe('available');
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('EBUSY: file is locked'), { code: 'EBUSY' });
    });
    const failed = await updater.downloadUpdate();
    expect(failed.status).toBe('error');
    expect(failed.error).toContain('EBUSY');
    rename.mockRestore();
    expect((await updater.downloadUpdate()).status).toBe('ready_to_install');
  });

  it('makes the update mandatory below the minimum version, even if it was skipped', async () => {
    const skipped = { skippedVersion: '9.0.0' };
    const old = await createUpdater({ minRequiredVersion: '3.5.0' }, skipped);
    expect((await old.checkForUpdates()).availableRelease?.forceUpdate).toBe(true);
    const recent = await createUpdater({ minRequiredVersion: '2.0.0' }, skipped);
    expect((await recent.checkForUpdates()).status).toBe('up_to_date');
  });
});

it('M48 deployment files ship no default secret', () => {
  expect(fs.readFileSync('docker-compose.web.yml', 'utf8')).toContain('${AURUNE_COOKIE_SECRET:?');
});
