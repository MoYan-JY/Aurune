// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

/**
 * MeloHarbor v2.0 Optional Cloud Sync Protocol — 256-Bucket XOR Merkle Digest (Clean-Room Pure TS).
 *
 * Syncs ONLY user creative/aesthetic state:
 * - visual_settings (scene tuning, accents, layout)
 * - ai_theme (AI mood themes)
 * - custom_playlist (user-created playlist structures)
 * - lyric_offset (per-track lyric timing offsets)
 * - song_note (user song notes)
 *
 * Strictly forbids and strips ALL credentials, cookies, tokens, passwords, phone numbers, or IPs.
 */

export const SYNC_BUCKET_COUNT = 256;

export type SyncRecordNamespace =
  | 'visual_settings'
  | 'ai_theme'
  | 'custom_playlist'
  | 'lyric_offset'
  | 'song_note';

export const ALLOWED_SYNC_NAMESPACES = new Set<SyncRecordNamespace>([
  'visual_settings',
  'ai_theme',
  'custom_playlist',
  'lyric_offset',
  'song_note',
]);

export interface SyncRecord {
  key: string;
  namespace: SyncRecordNamespace;
  updatedAt: string;
  deleted?: boolean;
  payload: Record<string, unknown>;
}

const FORBIDDEN_KEY_PATTERN =
  /(cookie|token|password|passwd|secret|authorization|apikey|api_key|credential|session_?id|music_u|qm_keyst|phone|mobile|client_?ip|public_?ip|private_?key|vault)/i;

const FORBIDDEN_VALUE_PATTERNS: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/i,
  /\bMUSIC_U=[A-Za-z0-9%_-]{8,}/i,
  /\bqm_keyst=[A-Za-z0-9%_-]{6,}/i,
  /\bCookie:\s*[^\r\n]{6,}/i,
  /\bAuthorization:\s*[^\r\n]{6,}/i,
];

export function isForbiddenCredentialKey(key: string): boolean {
  return FORBIDDEN_KEY_PATTERN.test(key);
}

/**
 * Pure 32-bit FNV-1a hash (UTF-8 encoded bytes, unsigned 32-bit integer).
 */
export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  const bytes = new TextEncoder().encode(input);
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort();
    for (const k of keys) {
      out[k] = canonicalizeValue((value as Record<string, unknown>)[k]);
    }
    return out;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

/**
 * Recursively strips any credential/secret/PII keys or values from a sync payload.
 */
export function sanitizeSyncPayload(input: unknown): Record<string, unknown> {
  const cleanNode = (node: unknown): unknown => {
    if (node === null || node === undefined) return node;
    if (typeof node === 'string') {
      let s = node;
      for (const pat of FORBIDDEN_VALUE_PATTERNS) {
        s = s.replace(pat, '[REDACTED]');
      }
      return s;
    }
    if (typeof node !== 'object') return node;
    if (Array.isArray(node)) {
      return node.map((item) => cleanNode(item));
    }
    const res: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (isForbiddenCredentialKey(k)) continue;
      res[k] = cleanNode(v);
    }
    return res;
  };

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  return cleanNode(input) as Record<string, unknown>;
}

/**
 * Hard security assertion that throws if ANY credential/secret key or sensitive pattern
 * exists anywhere inside a record or payload before leaving the device.
 */
export function assertZeroCredentials(input: unknown, pathPrefix = 'root'): void {
  if (input === null || input === undefined) return;
  if (typeof input === 'string') {
    for (const pat of FORBIDDEN_VALUE_PATTERNS) {
      if (pat.test(input)) {
        throw new Error(`Sync privacy violation: sensitive credential pattern detected at ${pathPrefix}`);
      }
    }
    return;
  }
  if (typeof input !== 'object') return;
  if (Array.isArray(input)) {
    input.forEach((item, idx) => assertZeroCredentials(item, `${pathPrefix}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (isForbiddenCredentialKey(k)) {
      throw new Error(`Sync privacy violation: forbidden credential key "${k}" at ${pathPrefix}.${k}`);
    }
    assertZeroCredentials(v, `${pathPrefix}.${k}`);
  }
}

export function sanitizeSyncRecord(record: SyncRecord): SyncRecord {
  if (!ALLOWED_SYNC_NAMESPACES.has(record.namespace)) {
    throw new Error(`Disallowed sync namespace: ${String(record.namespace)}`);
  }
  const cleanPayload = sanitizeSyncPayload(record.payload);
  const sanitized: SyncRecord = {
    key: String(record.key),
    namespace: record.namespace,
    updatedAt: String(record.updatedAt || new Date(0).toISOString()),
    deleted: Boolean(record.deleted),
    payload: cleanPayload,
  };
  assertZeroCredentials(sanitized);
  return sanitized;
}

export function bucketIndexForKey(key: string): number {
  return fnv1a32(key) & 0xff;
}

export function recordHash32(record: SyncRecord): number {
  const clean = sanitizeSyncRecord(record);
  const serialized = canonicalJson({
    key: clean.key,
    namespace: clean.namespace,
    updatedAt: clean.updatedAt,
    deleted: Boolean(clean.deleted),
    payload: clean.payload,
  });
  return fnv1a32(serialized);
}

/**
 * Computes the 256-bucket XOR Merkle digest array over a set of SyncRecords.
 * Order-independent because XOR is commutative & associative.
 */
export function computeSyncBuckets(records: SyncRecord[]): Uint32Array {
  const buckets = new Uint32Array(SYNC_BUCKET_COUNT);
  for (const rec of records) {
    const idx = bucketIndexForKey(rec.key);
    buckets[idx] = (buckets[idx] ^ recordHash32(rec)) >>> 0;
  }
  return buckets;
}

export function serializeBuckets(buckets: Uint32Array): number[] {
  const out: number[] = new Array(SYNC_BUCKET_COUNT);
  for (let i = 0; i < SYNC_BUCKET_COUNT; i++) {
    out[i] = (buckets[i] ?? 0) >>> 0;
  }
  return out;
}

export function parseBuckets(arr: number[]): Uint32Array {
  const out = new Uint32Array(SYNC_BUCKET_COUNT);
  for (let i = 0; i < SYNC_BUCKET_COUNT; i++) {
    out[i] = Number(arr[i] ?? 0) >>> 0;
  }
  return out;
}

export function computeRootDigest(buckets: Uint32Array): string {
  const hexParts: string[] = [];
  for (let i = 0; i < SYNC_BUCKET_COUNT; i++) {
    hexParts.push((buckets[i] >>> 0).toString(16).padStart(8, '0'));
  }
  const combined = fnv1a32(hexParts.join(':'));
  const secondary = fnv1a32(hexParts.slice().reverse().join('|'));
  return `${combined.toString(16).padStart(8, '0')}${secondary.toString(16).padStart(8, '0')}`;
}

export function diffSyncBuckets(localBuckets: Uint32Array, remoteBuckets: Uint32Array): number[] {
  const divergent: number[] = [];
  for (let i = 0; i < SYNC_BUCKET_COUNT; i++) {
    if ((localBuckets[i] >>> 0) !== (remoteBuckets[i] >>> 0)) {
      divergent.push(i);
    }
  }
  return divergent;
}

export interface ReconcileResult {
  merged: SyncRecord[];
  toPush: SyncRecord[];
  toPull: SyncRecord[];
}

/**
 * Deterministic Last-Write-Wins (LWW) reconciliation between local and remote record sets.
 */
export function reconcileSyncRecords(
  localRecords: SyncRecord[],
  remoteRecords: SyncRecord[]
): ReconcileResult {
  const localMap = new Map<string, SyncRecord>();
  const remoteMap = new Map<string, SyncRecord>();

  for (const r of localRecords) {
    const clean = sanitizeSyncRecord(r);
    localMap.set(clean.key, clean);
  }
  for (const r of remoteRecords) {
    const clean = sanitizeSyncRecord(r);
    remoteMap.set(clean.key, clean);
  }

  const allKeys = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const merged: SyncRecord[] = [];
  const toPush: SyncRecord[] = [];
  const toPull: SyncRecord[] = [];

  for (const key of Array.from(allKeys).sort()) {
    const l = localMap.get(key);
    const r = remoteMap.get(key);
    if (l && !r) {
      merged.push(l);
      toPush.push(l);
      continue;
    }
    if (!l && r) {
      merged.push(r);
      toPull.push(r);
      continue;
    }
    if (l && r) {
      const lHash = recordHash32(l);
      const rHash = recordHash32(r);
      if (lHash === rHash) {
        merged.push(l);
        continue;
      }
      const lTime = Date.parse(l.updatedAt) || 0;
      const rTime = Date.parse(r.updatedAt) || 0;
      if (lTime > rTime || (lTime === rTime && lHash > rHash)) {
        merged.push(l);
        toPush.push(l);
      } else {
        merged.push(r);
        toPull.push(r);
      }
    }
  }

  return { merged, toPush, toPull };
}
