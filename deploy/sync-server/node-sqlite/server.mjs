#!/usr/bin/env node
/**
 * MeloHarbor v2.0 Self-Hosted 256-Bucket XOR Merkle Sync Server (Zero-Dependency Node 22 + node:sqlite).
 * Clean-room implementation. Copyright: 青岛萬视工坊传媒工作室 · 作者：MoYan.
 */
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';

const PORT = Number(process.env.SYNC_PORT || 8788);
const HOST = process.env.SYNC_HOST || '127.0.0.1';
const AUTH_TOKEN = (process.env.SYNC_AUTH_TOKEN || '').trim();
const DB_PATH = process.env.SYNC_DB_PATH || './meloharbor-sync.db';
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB cap

const ALLOWED_NAMESPACES = new Set([
  'visual_settings',
  'ai_theme',
  'custom_playlist',
  'lyric_offset',
  'song_note',
]);

const FORBIDDEN_KEY_RE =
  /(cookie|token|password|passwd|secret|authorization|apikey|api_key|credential|session_?id|music_u|qm_keyst|phone|mobile|client_?ip|public_?ip|private_?key|vault)/i;

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS sync_records (
    record_key TEXT PRIMARY KEY,
    namespace TEXT NOT NULL,
    bucket INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    record_hash INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sync_bucket ON sync_records(bucket);
`);

function fnv1a32(input) {
  let hash = 0x811c9dc5;
  const bytes = new TextEncoder().encode(input);
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function canonicalize(v) {
  if (v === null || v === undefined) return v;
  if (Array.isArray(v)) return v.map(canonicalize);
  if (typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = canonicalize(v[k]);
    return out;
  }
  return v;
}

function hasForbiddenKey(node) {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasForbiddenKey);
  for (const [k, v] of Object.entries(node)) {
    if (FORBIDDEN_KEY_RE.test(k)) return true;
    if (hasForbiddenKey(v)) return true;
  }
  return false;
}

function computeRecordHash(rec) {
  return fnv1a32(
    JSON.stringify(
      canonicalize({
        key: rec.key,
        namespace: rec.namespace,
        updatedAt: rec.updatedAt,
        deleted: Boolean(rec.deleted),
        payload: rec.payload ?? {},
      })
    )
  );
}

function computeBuckets() {
  const buckets = new Uint32Array(256);
  const rows = db.prepare('SELECT bucket, record_hash FROM sync_records').all();
  for (const r of rows) {
    const idx = Number(r.bucket) & 0xff;
    buckets[idx] = (buckets[idx] ^ (Number(r.record_hash) >>> 0)) >>> 0;
  }
  const arr = Array.from(buckets);
  const hex = arr.map((v) => (v >>> 0).toString(16).padStart(8, '0'));
  const digest =
    fnv1a32(hex.join(':')).toString(16).padStart(8, '0') +
    fnv1a32(hex.slice().reverse().join('|')).toString(16).padStart(8, '0');
  return { buckets: arr, digest };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname === '/v1/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, protocol: 'meloharbor-merkle-256' });
    }

    if (AUTH_TOKEN) {
      const auth = String(req.headers.authorization || '');
      if (auth !== `Bearer ${AUTH_TOKEN}`) {
        return sendJson(res, 401, { error: 'Unauthorized' });
      }
    }

    if (url.pathname === '/v1/buckets' && req.method === 'GET') {
      return sendJson(res, 200, computeBuckets());
    }

    if (url.pathname === '/v1/diff' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const list = Array.isArray(body.buckets)
        ? body.buckets.map((n) => Number(n) & 0xff).filter((n) => Number.isInteger(n))
        : [];
      if (list.length === 0) return sendJson(res, 200, { records: [] });
      const placeholders = list.map(() => '?').join(',');
      const rows = db
        .prepare(
          `SELECT record_key, namespace, updated_at, deleted, payload_json FROM sync_records WHERE bucket IN (${placeholders})`
        )
        .all(...list);
      const records = rows.map((r) => ({
        key: r.record_key,
        namespace: r.namespace,
        updatedAt: r.updated_at,
        deleted: Boolean(r.deleted),
        payload: JSON.parse(r.payload_json),
      }));
      return sendJson(res, 200, { records });
    }

    if (url.pathname === '/v1/push' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const records = Array.isArray(body.records) ? body.records : [];
      let accepted = 0;
      const getExisting = db.prepare('SELECT updated_at, record_hash FROM sync_records WHERE record_key = ?');
      const upsert = db.prepare(`
        INSERT INTO sync_records (record_key, namespace, bucket, updated_at, deleted, payload_json, record_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(record_key) DO UPDATE SET
          namespace = excluded.namespace,
          bucket = excluded.bucket,
          updated_at = excluded.updated_at,
          deleted = excluded.deleted,
          payload_json = excluded.payload_json,
          record_hash = excluded.record_hash
      `);
      db.exec('BEGIN');
      try {
        for (const rec of records) {
          if (!rec || typeof rec.key !== 'string' || !ALLOWED_NAMESPACES.has(rec.namespace)) continue;
          if (hasForbiddenKey(rec.payload)) {
            db.exec('ROLLBACK');
            return sendJson(res, 400, { error: 'Rejected credential field in sync payload' });
          }
          const hash = computeRecordHash(rec);
          const existing = getExisting.get(rec.key);
          const incTime = Date.parse(rec.updatedAt) || 0;
          const curTime = existing ? Date.parse(existing.updated_at) || 0 : -1;
          if (!existing || incTime > curTime || (incTime === curTime && hash > (existing.record_hash >>> 0))) {
            upsert.run(
              rec.key,
              rec.namespace,
              fnv1a32(rec.key) & 0xff,
              rec.updatedAt,
              rec.deleted ? 1 : 0,
              JSON.stringify(rec.payload ?? {}),
              hash
            );
            accepted += 1;
          }
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return sendJson(res, 200, { accepted, ...computeBuckets() });
    }

    sendJson(res, 404, { error: 'Not Found' });
  } catch (err) {
    sendJson(res, err.status || 500, { error: err.message || 'Internal Error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[MeloHarbor Sync] listening on http://${HOST}:${PORT} (db=${DB_PATH})`);
});
