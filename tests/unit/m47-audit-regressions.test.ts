// SPDX-License-Identifier: GPL-3.0-only

import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryDatabase, mergeSyncedTrackOrder } from '../../packages/library/src/database.js';
import {
  computeSyncBuckets,
  diffSyncBuckets,
  reconcileSyncRecords,
  type SyncRecord,
} from '../../packages/sync-protocol/src/index.js';
import { applyPulledSyncRecords, applySyncOutcome, buildLocalSyncRecords } from '../../apps/core-service/src/sync-records.js';
import { StageGatewayServer } from '../../apps/core-service/src/stage-server.js';
import { createAuruneWebServer } from '../../apps/web-server/src/server.js';
import { NeteaseMusicProvider } from '../../packages/providers/src/index.js';
import { WebBridge, WebDatabase } from '@meloharbor/web-bridge';
import { buildModWorkerBootstrapSource } from '../../packages/mod-runtime/src/index.js';

// `ws` is a dependency of core-service, not of the workspace root
const WebSocket = createRequire(path.resolve('apps/core-service/package.json'))('ws');

const PL = 'pl_11111111-2222-4333-8444-555555555555';
const tick = () => new Promise((r) => setTimeout(r, 5));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** In-memory stand-in for the sync server: last write wins, same tie-break as the real one. */
class FakeSyncServer {
  private store = new Map<string, SyncRecord>();

  async sync(db: LibraryDatabase): Promise<{ divergent: number }> {
    db.resolveMissingSyncedTracks();
    const local = buildLocalSyncRecords(db);
    const remote = [...this.store.values()];
    const divergent = diffSyncBuckets(computeSyncBuckets(local), computeSyncBuckets(remote)).length;
    const { toPush, toPull } = reconcileSyncRecords(local, remote);
    for (const r of toPush) this.store.set(r.key, structuredClone(r));
    applySyncOutcome(db, local, structuredClone(toPull));
    await tick();
    return { divergent };
  }

  put(rec: SyncRecord): void {
    this.store.set(rec.key, rec);
  }
}

function addTrack(db: LibraryDatabase, id: string): void {
  db.upsertTrack({
    trackId: id,
    source: 'local',
    nativeId: `/music/${id}.flac`,
    filePath: `/music/${id}.flac`,
    contentFingerprint: `fp-${id}`,
    title: id,
    artist: 'a',
    album: 'b',
    discNumber: 1,
    trackNumber: 1,
    durationMs: 1000,
    audioSpec: { codec: 'FLAC', lossless: true },
    coverCacheKey: null,
    lyricRef: null,
    playability: 'playable',
    isFavorite: false,
  });
}

function makeDb(...trackIds: string[]): LibraryDatabase {
  const db = new LibraryDatabase(':memory:');
  for (const id of trackIds) addTrack(db, id);
  return db;
}

const localIds = (db: LibraryDatabase) => db.getPlaylistTracks(PL).map((t) => t.trackId);
const syncedIds = (db: LibraryDatabase) =>
  db.listCustomPlaylistsWithTrackIds().find((p) => p.playlistId === PL)?.trackIds;

describe('M47 cloud sync keeps playlists intact', () => {
  const ALL = ['t0', 't1', 't2', 't3', 't4', 't5'];

  async function twoDevices() {
    const server = new FakeSyncServer();
    const a = makeDb(...ALL);
    const b = makeDb('t1', 't3');
    a.createPlaylist({ playlistId: PL, name: 'mix' });
    a.replacePlaylistTracks(PL, ALL);
    await tick();
    await server.sync(a);
    await server.sync(b);
    return { server, a, b };
  }

  it('does not shorten the playlist when another device lacks some tracks, and settles', async () => {
    const { server, a, b } = await twoDevices();
    expect(localIds(b)).toEqual(['t1', 't3']);
    await server.sync(b);
    await server.sync(a);
    expect(localIds(a)).toEqual(ALL);
    expect((await server.sync(b)).divergent).toBe(0);
    expect((await server.sync(a)).divergent).toBe(0);
  });

  it('merges edits made on the device with missing tracks', async () => {
    const { server, a, b } = await twoDevices();
    addTrack(a, 'new');
    addTrack(b, 'new');
    b.removeTrackFromPlaylist(PL, 't1');
    b.addTracksToPlaylist(PL, ['new']);
    await server.sync(b);
    await server.sync(a);
    expect(localIds(a)).toEqual(['t0', 't2', 't3', 't4', 't5', 'new']);
    expect(localIds(b)).toEqual(['t3', 'new']);
  });

  it('propagates a plain track removal', async () => {
    const { server, a, b } = await twoDevices();
    a.removeTrackFromPlaylist(PL, 't1');
    await server.sync(a);
    await server.sync(b);
    expect(localIds(b)).toEqual(['t3']);
    expect(syncedIds(b)).toEqual(['t0', 't2', 't3', 't4', 't5']);
  });

  it('keeps tracks for other devices when a file disappears from one library', async () => {
    const { server, a, b } = await twoDevices();
    a.db.prepare('DELETE FROM tracks WHERE track_id = ?').run('t3');
    a.renamePlaylist(PL, 'renamed');
    await server.sync(a);
    await server.sync(b);
    expect(b.getPlaylistById(PL)?.name).toBe('renamed');
    expect(localIds(b)).toEqual(['t1', 't3']);
  });

  it('fills in tracks imported later without creating a new version', async () => {
    const { server, b } = await twoDevices();
    addTrack(b, 't2');
    expect((await server.sync(b)).divergent).toBe(0);
    expect(localIds(b)).toEqual(['t1', 't2', 't3']);
  });

  it('lets a local edit win even if the other device had a clock running ahead', async () => {
    const { server, a, b } = await twoDevices();
    const future = new Date(Date.now() + 3_600_000).toISOString();
    a.db.prepare('UPDATE playlists SET updated_at = ? WHERE playlist_id = ?').run(future, PL);
    await server.sync(a);
    await server.sync(b);
    b.renamePlaylist(PL, 'from b');
    await server.sync(b);
    await server.sync(a);
    expect(a.getPlaylistById(PL)?.name).toBe('from b');
  });

  it('mergeSyncedTrackOrder keeps missing tracks next to their neighbours', () => {
    expect(mergeSyncedTrackOrder(['x', 'a', 'y', 'b'], ['b', 'a'])).toEqual(['x', 'b', 'a', 'y']);
    expect(mergeSyncedTrackOrder([], ['a'])).toEqual(['a']);
  });
});

describe('M47 deletions sync', () => {
  async function withNote() {
    const server = new FakeSyncServer();
    const a = makeDb('t0');
    const b = makeDb('t0');
    a.addSongNote({ noteId: 'n1', trackId: 't0', timestampSec: 1, lyricExcerpt: '', content: 'hello' });
    a.createPlaylist({ playlistId: PL, name: 'mix' });
    a.replacePlaylistTracks(PL, ['t0']);
    await tick();
    await server.sync(a);
    await server.sync(b);
    expect(b.listSongNotes()).toHaveLength(1);
    return { server, a, b };
  }

  it('a deleted note stays deleted and disappears from the other device', async () => {
    const { server, a, b } = await withNote();
    a.deleteSongNote('n1');
    await server.sync(a);
    expect(a.listSongNotes()).toHaveLength(0);
    await server.sync(b);
    expect(b.listSongNotes()).toHaveLength(0);
    expect((await server.sync(a)).divergent).toBe(0);
  });

  it('a stale copy under the old web key does not revive a deleted note', async () => {
    const { server, a } = await withNote();
    const note = buildLocalSyncRecords(a).find((r) => r.key === 'note:n1')!;
    server.put({ ...note, key: 'song_note:n1' });
    a.deleteSongNote('n1');
    await server.sync(a);
    expect(a.listSongNotes()).toHaveLength(0);
    const fresh = makeDb('t0');
    await server.sync(fresh);
    expect(fresh.listSongNotes()).toHaveLength(0);
  });

  it('a deleted playlist goes to Trash elsewhere, keeps its tracks there, and can be restored', async () => {
    const { server, a, b } = await withNote();
    a.softDeletePlaylist(PL);
    a.permanentlyDeletePlaylist(PL);
    await server.sync(a);
    await server.sync(b);
    expect(b.listPlaylists().some((p) => p.playlistId === PL)).toBe(false);
    expect(b.listDeletedPlaylists().map((p) => p.playlistId)).toEqual([PL]);
    expect(b.getTrackById('t0')?.deletedAt ?? null).toBeNull();
    b.restorePlaylist(PL);
    await server.sync(b);
    await server.sync(a);
    expect(a.getPlaylistById(PL)?.deletedAt ?? null).toBeNull();
  });

  it('an edit made after the deletion wins', async () => {
    const { server, a, b } = await withNote();
    a.deleteSongNote('n1');
    await tick();
    b.updateSongNote('n1', { content: 'edited later' });
    await server.sync(a);
    await server.sync(b);
    await server.sync(a);
    expect(a.listSongNotes().map((n) => n.content)).toEqual(['edited later']);
  });

  it('never announces provider playlists as deleted', () => {
    const db = makeDb();
    db.createPlaylist({ playlistId: 'netease_pl_1', name: 'x', kind: 'provider_synced', provider: 'netease', providerPlaylistId: '1' });
    db.softDeletePlaylist('netease_pl_1');
    expect(db.listSyncDeletions()).toEqual([]);
    db.permanentlyDeletePlaylist('netease_pl_1');
    expect(db.listSyncDeletions()).toEqual([]);
  });
});

describe('M47 out-of-order sync deletions', () => {
  const first = '2025-01-01T00:00:00.000Z';
  const stale = '2025-01-02T00:00:00.000Z';
  const latest = '2025-01-03T00:00:00.000Z';
  const sameInstant = '2025-01-03T08:00:00.000+08:00';
  const newer = '2025-01-04T00:00:00.000Z';
  const note = {
    noteId: 'n1', trackId: 't0', timestampSec: 1, lyricExcerpt: '', content: 'hello', createdAt: first,
  };

  it.each(['desktop', 'web'])('keeps the latest note deletion until a newer edit on %s', async (platform) => {
    const db = platform === 'desktop' ? makeDb('t0') : new WebDatabase();
    const tombstones = () => db instanceof WebDatabase
      ? db.getSongNoteTombstones()
      : Object.fromEntries(db.listSyncDeletions().map((d) => [d.id, d.deletedAt]));
    for (const time of [first, latest, latest, sameInstant, first]) {
      await db.applySyncedSongNoteDeletion('n1', time);
    }
    expect(await tombstones()).toEqual({ n1: latest });
    for (const updatedAt of [stale, sameInstant]) {
      await db.applySyncedSongNote({ ...note, updatedAt });
      expect(await db.listSongNotes()).toEqual([]);
    }
    await db.applySyncedSongNote({ ...note, updatedAt: newer });
    await db.applySyncedSongNoteDeletion('n1', latest);
    expect(await db.listSongNotes()).toMatchObject([{ noteId: 'n1', updatedAt: newer }]);
    expect(await tombstones()).toEqual({});
  });

  it('rejects a stale edit after a delayed deletion under the legacy note key', () => {
    const db = makeDb('t0');
    db.applySyncedSongNoteDeletion('n1', latest);
    applyPulledSyncRecords(db, [
      { key: 'song_note:n1', namespace: 'song_note', updatedAt: first, deleted: true, payload: {} },
      { key: 'note:n1', namespace: 'song_note', updatedAt: stale, payload: note },
    ]);
    expect(db.listSongNotes()).toEqual([]);
    expect(db.listSyncDeletions()).toEqual([{ entity: 'song_note', id: 'n1', deletedAt: latest }]);
  });

  it('rolls back the playlist deletion if writing the tombstone fails', () => {
    const db = makeDb();
    db.applySyncedPlaylist({ playlistId: PL, name: 'mix', description: null, trackIds: [], updatedAt: first });
    db.db.exec(`CREATE TEMP TRIGGER fail_delete BEFORE INSERT ON deleted_tombstones
      BEGIN SELECT RAISE(ABORT, 'write failed'); END`);
    expect(() => db.applySyncedPlaylistDeletion(PL, latest)).toThrow('write failed');
    expect(db.getPlaylistById(PL)?.deletedAt).toBeNull();
    expect(db.listSyncDeletions()).toEqual([]);
  });

  it.each([true, false])('protects a playlist deletion with a local row: %s', (hasRow) => {
    const db = makeDb();
    const playlist = { playlistId: PL, name: 'mix', description: null, trackIds: [] };
    if (hasRow) db.applySyncedPlaylist({ ...playlist, updatedAt: first });
    for (const time of [stale, latest, latest, sameInstant, first]) {
      db.applySyncedPlaylistDeletion(PL, time);
    }
    expect(db.listSyncDeletions()).toEqual([{ entity: 'playlist', id: PL, deletedAt: latest }]);
    if (hasRow) expect(db.getPlaylistById(PL)?.deletedAt).toBe(latest);
    expect(db.applySyncedPlaylist({ ...playlist, updatedAt: stale })).toBe(false);
    expect(db.applySyncedPlaylist({ ...playlist, updatedAt: newer })).toBe(true);
    expect(db.applySyncedPlaylistDeletion(PL, latest)).toBe(false);
    expect(db.getPlaylistById(PL)?.deletedAt).toBeNull();
    expect(db.listSyncDeletions()).toEqual([]);
  });

  it('keeps concurrent Web deletions for the same and different notes', async () => {
    const db = new WebDatabase();
    await Promise.all([
      db.applySyncedSongNoteDeletion('n1', latest),
      db.applySyncedSongNoteDeletion('n2', stale),
      db.applySyncedSongNoteDeletion('n1', first),
    ]);
    expect(await db.getSongNoteTombstones()).toEqual({ n1: latest, n2: stale });
  });
});

describe('M47 web edition note sync', () => {
  it('uses the desktop record format, announces deletions and applies remote ones', async () => {
    const store = new Map<string, SyncRecord>();
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      if (url.endsWith('/v1/buckets')) {
        return Response.json({ buckets: Array.from(computeSyncBuckets([...store.values()])) });
      }
      if (url.endsWith('/v1/diff')) return Response.json({ records: [...store.values()] });
      for (const r of body.records as SyncRecord[]) store.set(r.key, r);
      return Response.json({ accepted: body.records.length });
    });
    const web = new WebBridge();
    await web.syncConfigure({ enabled: true, endpointUrl: 'https://sync.example.com' });
    const first = await web.notesAdd({ trackId: 't0', timestampSec: 1, lyricExcerpt: '', content: 'one' });
    const second = await web.notesAdd({ trackId: 't0', timestampSec: 2, lyricExcerpt: '', content: 'two' });
    expect((await web.syncRunNow()).ok).toBe(true);

    // The desktop app produces an identical record for the same note
    const desktop = makeDb('t0');
    applySyncOutcome(desktop, [], [...store.values()]);
    const desktopNotes = buildLocalSyncRecords(desktop).filter((r) => r.namespace === 'song_note');
    expect(diffSyncBuckets(computeSyncBuckets(desktopNotes), computeSyncBuckets([...store.values()]))).toEqual([]);

    await web.notesDelete(first.noteId);
    await web.syncRunNow();
    expect(store.get(`note:${first.noteId}`)?.deleted).toBe(true);

    await tick();
    const key = `note:${second.noteId}`;
    store.set(key, { key, namespace: 'song_note', updatedAt: new Date().toISOString(), deleted: true, payload: {} });
    await web.syncRunNow();
    expect(await web.notesList()).toEqual([]);
    expect((await web.syncRunNow()).divergentBuckets).toBe(0);
  });
});

describe('M47 stage gateway survives bad clients and busy ports', () => {
  const settings = (port: number) => ({ enabled: true, port, allowLanRemote: false, autoEcoOnObsConnect: true });

  it('drops a client that sends an oversized frame before authenticating and keeps serving', async () => {
    const srv = new StageGatewayServer({ onCommand: () => {} });
    const { port } = await srv.configure(settings(0));
    try {
      for (const origin of [undefined, 'https://evil.example']) {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=remote`, { origin });
        ws.on('error', () => {});
        ws.once('open', () => ws.send('x'.repeat(20 * 1024)));
        await new Promise((resolve) => ws.once('close', resolve));
      }
      expect((await fetch(`http://127.0.0.1:${port}/remote`)).status).toBe(200);
    } finally {
      await srv.stop();
    }
  });

  it('reports a busy port instead of throwing', async () => {
    const blocker = net.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const { port } = blocker.address() as net.AddressInfo;
    const srv = new StageGatewayServer({ onCommand: () => {} });
    try {
      const status = await srv.configure(settings(port));
      expect(status.running).toBe(false);
      expect(status.lastError).toContain('EADDRINUSE');
    } finally {
      await srv.stop();
      blocker.close();
    }
  });
});

describe('M47 web server streaming', () => {
  async function startStream(chunkDelayMs: number) {
    const stats = { produced: 0, aborted: false };
    const realFetch = globalThis.fetch;
    vi.spyOn(NeteaseMusicProvider.prototype, 'resolveStream').mockResolvedValue({
      url: 'https://m1.music.126.net/a.mp3',
    } as Awaited<ReturnType<NeteaseMusicProvider['resolveStream']>>);
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const signal = init.signal!;
      return new Response(
        new ReadableStream({
          start(c) {
            signal.addEventListener('abort', () => {
              stats.aborted = true;
              c.error(signal.reason);
            });
          },
          async pull(c) {
            await new Promise((r) => setTimeout(r, chunkDelayMs));
            if (signal.aborted) return;
            stats.produced += 65536;
            c.enqueue(new Uint8Array(65536));
          },
        }),
        { status: 200, headers: { 'content-type': 'audio/mpeg' } }
      );
    });
    const srv = createAuruneWebServer({
      port: 0,
      host: '127.0.0.1',
      corsAllowedOrigins: [],
      cookieSecret: 'x',
      staticDir: null,
      rateLimitPerMin: 100,
    });
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const { port } = srv.address() as net.AddressInfo;
    const req = http.get(`http://127.0.0.1:${port}/api/providers/stream?provider=netease&id=1`);
    req.on('error', () => {});
    const res = await new Promise<http.IncomingMessage>((resolve) => req.once('response', resolve));
    res.on('error', () => {});
    return { srv, port, req, res, stats, realFetch };
  }

  it('survives a listener leaving mid-song and stops the upstream download', async () => {
    const { srv, port, req, res, stats, realFetch } = await startStream(2);
    await new Promise((resolve) => res.once('data', resolve));
    req.destroy();
    await vi.waitFor(() => expect(stats.aborted).toBe(true));
    await tick();
    expect((await realFetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200);
    srv.close();
  });

  it('does not keep buffering for a client that stopped reading', async () => {
    const { srv, req, res, stats } = await startStream(0);
    res.pause();
    await vi.waitFor(async () => {
      const before = stats.produced;
      await new Promise((r) => setTimeout(r, 300));
      expect(stats.produced).toBe(before);
    }, 8000);
    expect(stats.produced).toBeLessThan(20 * 1024 * 1024);
    req.destroy();
    srv.close();
  });
});

describe('M47 Mod sandbox', () => {
  it('blocks network and storage APIs on the prototype chain, not just on self', () => {
    const real = () => 'REAL';
    const workerGlobalScope = Object.create(Object.prototype, {
      fetch: { value: real, configurable: true, writable: true },
      importScripts: { value: real, configurable: true, writable: true },
      indexedDB: { get: real, configurable: true },
      caches: { get: real, configurable: true },
      fonts: { get: real, configurable: true },
    });
    const dedicatedScope = Object.create(workerGlobalScope, {
      postMessage: { value: real, configurable: true, writable: true },
    });
    const navigatorProto = Object.create(Object.prototype, { storage: { get: real, configurable: true } });
    const self = Object.create(dedicatedScope);
    self.navigator = Object.create(navigatorProto);
    self.FontFace = real;
    self.probe = {};
    const script = `
      const out = self.probe;
      const reach = (root, name) => {
        for (let o = root; o; o = Object.getPrototypeOf(o)) {
          const d = Object.getOwnPropertyDescriptor(o, name);
          if (!d) continue;
          try { if ((d.get ? d.get.call(root) : typeof d.value === 'function' ? d.value() : d.value) === 'REAL') return true; } catch (_) {}
        }
        return false;
      };
      for (const n of ['fetch', 'importScripts', 'indexedDB', 'caches', 'fonts', 'postMessage', 'FontFace']) out[n] = reach(self, n);
      out.storage = reach(self.navigator, 'storage');
      module.exports = {};
    `;
    vm.runInNewContext(buildModWorkerBootstrapSource('probe', script), { self, console: {}, setTimeout, clearTimeout });
    expect(Object.keys(self.probe)).toHaveLength(8);
    expect(Object.values(self.probe).every((reachable) => reachable === false)).toBe(true);
  });
});
