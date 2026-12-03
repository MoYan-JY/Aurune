/**
 * MeloHarbor v2.0 Self-Hosted Cloudflare Workers + D1 256-Bucket XOR Merkle Sync Worker.
 * Clean-room implementation. Zero platform credentials accepted.
 */

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

export interface Env {
  SYNC_DB: D1Database;
  SYNC_AUTH_TOKEN?: string;
}

const ALLOWED_NAMESPACES = new Set([
  'visual_settings',
  'ai_theme',
  'custom_playlist',
  'lyric_offset',
  'song_note',
]);

const FORBIDDEN_KEY_RE =
  /(cookie|token|password|passwd|secret|authorization|apikey|api_key|credential|session_?id|music_u|qm_keyst|phone|mobile|client_?ip|public_?ip|private_?key|vault)/i;

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  const bytes = new TextEncoder().encode(input);
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function canonicalize(v: unknown): unknown {
  if (v === null || v === undefined) return v;
  if (Array.isArray(v)) return v.map(canonicalize);
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      out[k] = canonicalize((v as Record<string, unknown>)[k]);
    }
    return out;
  }
  return v;
}

function hasForbiddenKey(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasForbiddenKey);
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (FORBIDDEN_KEY_RE.test(k)) return true;
    if (hasForbiddenKey(v)) return true;
  }
  return false;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function computeBuckets(db: D1Database): Promise<{ buckets: number[]; digest: string }> {
  const buckets = new Uint32Array(256);
  const { results } = await db
    .prepare('SELECT bucket, record_hash FROM sync_records')
    .all<{ bucket: number; record_hash: number }>();
  for (const r of results) {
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/v1/health' && request.method === 'GET') {
      return jsonResponse({ ok: true, protocol: 'meloharbor-merkle-256' });
    }

    const expectedToken = (env.SYNC_AUTH_TOKEN || '').trim();
    if (expectedToken && request.headers.get('Authorization') !== `Bearer ${expectedToken}`) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    if (url.pathname === '/v1/buckets' && request.method === 'GET') {
      return jsonResponse(await computeBuckets(env.SYNC_DB));
    }

    if (url.pathname === '/v1/diff' && request.method === 'POST') {
      const body = (await request.json()) as { buckets?: number[] };
      const list = Array.isArray(body.buckets)
        ? body.buckets.map((n) => Number(n) & 0xff).filter((n) => Number.isInteger(n))
        : [];
      if (list.length === 0) return jsonResponse({ records: [] });
      const placeholders = list.map(() => '?').join(',');
      const { results } = await env.SYNC_DB
        .prepare(
          `SELECT record_key, namespace, updated_at, deleted, payload_json FROM sync_records WHERE bucket IN (${placeholders})`
        )
        .bind(...list)
        .all<{
          record_key: string;
          namespace: string;
          updated_at: string;
          deleted: number;
          payload_json: string;
        }>();
      return jsonResponse({
        records: results.map((r) => ({
          key: r.record_key,
          namespace: r.namespace,
          updatedAt: r.updated_at,
          deleted: Boolean(r.deleted),
          payload: JSON.parse(r.payload_json),
        })),
      });
    }

    if (url.pathname === '/v1/push' && request.method === 'POST') {
      const body = (await request.json()) as {
        records?: Array<{
          key: string;
          namespace: string;
          updatedAt: string;
          deleted?: boolean;
          payload: Record<string, unknown>;
        }>;
      };
      const records = Array.isArray(body.records) ? body.records : [];
      let accepted = 0;
      for (const rec of records) {
        if (!rec || typeof rec.key !== 'string' || !ALLOWED_NAMESPACES.has(rec.namespace)) continue;
        if (hasForbiddenKey(rec.payload)) {
          return jsonResponse({ error: 'Rejected credential field in sync payload' }, 400);
        }
        const hash = fnv1a32(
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
        const existing = await env.SYNC_DB
          .prepare('SELECT updated_at, record_hash FROM sync_records WHERE record_key = ?')
          .bind(rec.key)
          .first<{ updated_at: string; record_hash: number }>();
        const incTime = Date.parse(rec.updatedAt) || 0;
        const curTime = existing ? Date.parse(existing.updated_at) || 0 : -1;
        if (!existing || incTime > curTime || (incTime === curTime && hash > (existing.record_hash >>> 0))) {
          await env.SYNC_DB
            .prepare(
              `INSERT INTO sync_records (record_key, namespace, bucket, updated_at, deleted, payload_json, record_hash)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(record_key) DO UPDATE SET
                 namespace = excluded.namespace,
                 bucket = excluded.bucket,
                 updated_at = excluded.updated_at,
                 deleted = excluded.deleted,
                 payload_json = excluded.payload_json,
                 record_hash = excluded.record_hash`
            )
            .bind(
              rec.key,
              rec.namespace,
              fnv1a32(rec.key) & 0xff,
              rec.updatedAt,
              rec.deleted ? 1 : 0,
              JSON.stringify(rec.payload ?? {}),
              hash
            )
            .run();
          accepted += 1;
        }
      }
      return jsonResponse({ accepted, ...(await computeBuckets(env.SYNC_DB)) });
    }

    return jsonResponse({ error: 'Not Found' }, 404);
  },
};
