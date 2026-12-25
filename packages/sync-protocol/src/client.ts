// SPDX-License-Identifier: GPL-3.0-only

import {
  assertZeroCredentials,
  bucketIndexForKey,
  computeRootDigest,
  computeSyncBuckets,
  diffSyncBuckets,
  parseBuckets,
  reconcileSyncRecords,
  recordHash32,
  sanitizeSyncRecord,
  SYNC_BUCKET_COUNT,
  type SyncRecord,
} from './merkle.js';

/** Hash of a record's plaintext next to the hash of the ciphertext the server stores for it. */
export type SyncWireHashes = Record<string, { plain: number; wire: number }>;

export interface SyncClientOptions {
  endpointUrl: string;
  authToken?: string | null;
  /** Optional local-only passphrase; when provided, every record payload is encrypted with AES-256-GCM before upload. */
  e2eePassphrase?: string | null;
  deviceId: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
  /**
   * `wireHashes` from the previous run. The server only sees ciphertext, so without them every encrypted
   * record looks changed and is downloaded again on each sync.
   */
  wireHashes?: SyncWireHashes | null;
  /** Test-only escape hatch allowing http://127.0.0.1 / localhost loopback mocks; NEVER enabled in production. */
  allowLoopbackHttp?: boolean;
}

export interface SyncExchangeOutcome {
  ok: boolean;
  divergentBuckets: number;
  pushed: SyncRecord[];
  pulled: SyncRecord[];
  localDigest: string;
  remoteDigest: string;
  syncedAt: string;
  /** Store and pass to the next run; empty without end-to-end encryption. */
  wireHashes: SyncWireHashes;
  error?: string;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const E2EE_MARKER = 'aes-256-gcm-v1';
const E2EE_PBKDF2_ITERATIONS = 210_000;
/** Self-hosted servers reject request bodies over 2 MB. */
const MAX_PUSH_BYTES = 900_000;
const MAX_PUSH_RECORDS = 500;
/** Cloudflare D1 allows at most 100 bound parameters per query. */
const MAX_DIFF_BUCKETS = 64;

/**
 * Validates that a Cloud Sync endpoint uses HTTPS so private song notes and Bearer tokens
 * are NEVER transmitted over plaintext HTTP.
 */
export function validateSyncEndpointUrl(
  rawUrl: string,
  options?: { allowLoopbackHttp?: boolean }
): string {
  const trimmed = String(rawUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('同步服务端地址不能为空');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('同步服务端地址格式无效，请填写完整的 https:// 地址');
  }
  if (parsed.username || parsed.password) {
    throw new Error('同步服务端地址不允许在 URL 中内嵌账号或密码，请使用下方的 Bearer Token 输入框');
  }
  const proto = parsed.protocol.toLowerCase();
  if (proto === 'https:') {
    return trimmed;
  }
  if (proto === 'http:' && options?.allowLoopbackHttp && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    return trimmed;
  }
  throw new Error('安全策略拦截：云同步强制要求 HTTPS 加密连接，已拒绝明文 HTTP 传输私密笔记与同步令牌');
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('当前运行环境不支持 WebCrypto SubtleCrypto，无法执行端到端加密');
  }
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const saltBuf = new Uint8Array(salt).buffer as ArrayBuffer;
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltBuf,
      iterations: E2EE_PBKDF2_ITERATIONS,
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** Derives each key once: PBKDF2 is deliberately slow and a sync can cover thousands of records. */
class SyncKeyring {
  private readonly keys = new Map<string, ReturnType<typeof deriveAesKey>>();
  private readonly ownSalt = globalThis.crypto.getRandomValues(new Uint8Array(16));

  constructor(private readonly passphrase: string) {}

  private keyFor(salt: Uint8Array): ReturnType<typeof deriveAesKey> {
    const id = bytesToBase64(salt);
    let key = this.keys.get(id);
    if (!key) {
      key = deriveAesKey(this.passphrase, salt);
      this.keys.set(id, key);
    }
    return key;
  }

  /** One random salt per keyring (one sync run); the IV is fresh for every record. */
  async encrypt(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const key = await this.keyFor(this.ownSalt);
    const plainBytes = new TextEncoder().encode(JSON.stringify(payload));
    const ctBuf = await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv).buffer as ArrayBuffer },
      key,
      new Uint8Array(plainBytes).buffer as ArrayBuffer
    );
    return {
      __e2ee: E2EE_MARKER,
      salt: bytesToBase64(this.ownSalt),
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(ctBuf)),
    };
  }

  async decrypt(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const key = await this.keyFor(base64ToBytes(String(payload.salt)));
    let plainBuf: ArrayBuffer;
    try {
      plainBuf = await globalThis.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: new Uint8Array(base64ToBytes(String(payload.iv))).buffer as ArrayBuffer },
        key,
        new Uint8Array(base64ToBytes(String(payload.ct))).buffer as ArrayBuffer
      );
    } catch {
      throw new Error('端到端解密失败：请确认当前设备与远端使用相同的同步加密口令');
    }
    const parsed = JSON.parse(new TextDecoder().decode(new Uint8Array(plainBuf))) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('端到端解密载荷结构无效');
    }
    return parsed as Record<string, unknown>;
  }
}

/** Splits records into requests that stay below the server's body limit. */
function chunkForPush(records: SyncRecord[]): SyncRecord[][] {
  const chunks: SyncRecord[][] = [];
  const encoder = new TextEncoder();
  let current: SyncRecord[] = [];
  let bytes = 0;
  for (const rec of records) {
    const size = encoder.encode(JSON.stringify(rec)).length + 1;
    if (current.length > 0 && (bytes + size > MAX_PUSH_BYTES || current.length >= MAX_PUSH_RECORDS)) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(rec);
    bytes += size;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export function isEncryptedSyncPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const rec = payload as Record<string, unknown>;
  return (
    rec.__e2ee === E2EE_MARKER &&
    typeof rec.salt === 'string' &&
    typeof rec.iv === 'string' &&
    typeof rec.ct === 'string'
  );
}

/**
 * Encrypts a sync record payload client-side using PBKDF2-SHA256 + AES-256-GCM so the sync server
 * only stores opaque ciphertext and cannot read private song notes, lyric excerpts, or playlists.
 */
export async function encryptSyncPayloadE2EE(
  payload: Record<string, unknown>,
  passphrase: string
): Promise<Record<string, unknown>> {
  if (!passphrase || !passphrase.trim()) {
    throw new Error('端到端加密口令不能为空');
  }
  return new SyncKeyring(passphrase).encrypt(payload);
}

/**
 * Decrypts a client-side AES-256-GCM encrypted sync record payload.
 */
export async function decryptSyncPayloadE2EE(
  payload: Record<string, unknown>,
  passphrase: string
): Promise<Record<string, unknown>> {
  if (!isEncryptedSyncPayload(payload)) return payload;
  if (!passphrase || !passphrase.trim()) {
    throw new Error('远端同步记录已启用端到端加密，请先输入您的同步加密口令');
  }
  return new SyncKeyring(passphrase).decrypt(payload);
}

export class SyncProtocolClient {
  private readonly baseUrl: string;
  private readonly authToken: string | null;
  private readonly e2eePassphrase: string | null;
  private readonly deviceId: string;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly timeoutMs: number;
  private readonly wireHashes: SyncWireHashes;

  constructor(options: SyncClientOptions) {
    this.baseUrl = validateSyncEndpointUrl(options.endpointUrl, {
      allowLoopbackHttp: options.allowLoopbackHttp,
    });
    this.authToken = options.authToken?.trim() || null;
    this.e2eePassphrase = options.e2eePassphrase?.trim() || null;
    this.deviceId = options.deviceId || 'meloharbor-desktop';
    this.fetchFn = options.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.wireHashes = (this.e2eePassphrase && options.wireHashes) || {};
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-MeloHarbor-Device': this.deviceId,
    };
    if (this.authToken) {
      headers['Authorization'] = `Bearer ${this.authToken}`;
    }
    return headers;
  }

  private async requestJson<T>(pathSuffix: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchFn(`${this.baseUrl}${pathSuffix}`, {
        method,
        headers: this.buildHeaders(),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: 'manual',
        signal: ctrl.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        throw new Error(`Sync redirect blocked (HTTP ${res.status}): endpoint must not redirect`);
      }
      if (!res.ok) {
        throw new Error(`Sync HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The buckets the server would hold if it already had exactly these records. */
  private computeExpectedRemoteBuckets(records: SyncRecord[], plainHashes: Map<string, number>): Uint32Array {
    const buckets = new Uint32Array(SYNC_BUCKET_COUNT);
    for (const rec of records) {
      const plain = plainHashes.get(rec.key)!;
      const known = this.wireHashes[rec.key];
      const idx = bucketIndexForKey(rec.key);
      buckets[idx] = (buckets[idx] ^ (known && known.plain === plain ? known.wire : plain)) >>> 0;
    }
    return buckets;
  }

  public async runSync(localRecordsInput: SyncRecord[]): Promise<SyncExchangeOutcome> {
    const sanitizedLocal = localRecordsInput.map((r) => sanitizeSyncRecord(r));
    assertZeroCredentials(sanitizedLocal);

    const plainHashes = new Map(sanitizedLocal.map((r) => [r.key, recordHash32(r)]));
    const expectedBuckets = this.computeExpectedRemoteBuckets(sanitizedLocal, plainHashes);
    const localDigest = computeRootDigest(computeSyncBuckets(sanitizedLocal));

    const remoteBucketResp = await this.requestJson<{ buckets: number[]; digest?: string }>(
      '/v1/buckets',
      'GET'
    );
    const remoteBuckets = parseBuckets(remoteBucketResp.buckets ?? []);

    const divergentSet = new Set(diffSyncBuckets(expectedBuckets, remoteBuckets));
    if (this.e2eePassphrase) {
      // Never seen as ciphertext: a matching bucket would mean the server still holds the readable copy.
      for (const [key, plain] of plainHashes) {
        if (this.wireHashes[key]?.plain !== plain) divergentSet.add(bucketIndexForKey(key));
      }
    }
    const divergent = [...divergentSet].sort((a, b) => a - b);
    if (divergent.length === 0) {
      return {
        ok: true,
        divergentBuckets: 0,
        pushed: [],
        pulled: [],
        localDigest,
        // The server's own digest covers ciphertext, so with E2EE it cannot be compared with ours.
        remoteDigest: this.e2eePassphrase
          ? localDigest
          : remoteBucketResp.digest || computeRootDigest(remoteBuckets),
        syncedAt: new Date().toISOString(),
        wireHashes: this.wireHashes,
      };
    }

    const localSubset = sanitizedLocal.filter((r) => divergentSet.has(bucketIndexForKey(r.key)));

    const remoteWire: SyncRecord[] = [];
    for (let i = 0; i < divergent.length; i += MAX_DIFF_BUCKETS) {
      const diffResp = await this.requestJson<{ records: SyncRecord[] }>('/v1/diff', 'POST', {
        buckets: divergent.slice(i, i + MAX_DIFF_BUCKETS),
      });
      for (const r of diffResp.records ?? []) remoteWire.push(sanitizeSyncRecord(r));
    }

    const keyring = this.e2eePassphrase ? new SyncKeyring(this.e2eePassphrase) : null;
    const nextWireHashes: SyncWireHashes = {};
    for (const rec of sanitizedLocal) {
      const known = this.wireHashes[rec.key];
      if (known && !divergentSet.has(bucketIndexForKey(rec.key))) nextWireHashes[rec.key] = known;
    }

    const remoteSubset: SyncRecord[] = [];
    /** Uploaded before the user set a passphrase, so the server can still read them. */
    const remotePlaintext: SyncRecord[] = [];
    for (const r of remoteWire) {
      let plain = r;
      if (isEncryptedSyncPayload(r.payload)) {
        if (!keyring) throw new Error('远端同步记录已启用端到端加密，请先输入您的同步加密口令');
        plain = sanitizeSyncRecord({ ...r, payload: await keyring.decrypt(r.payload) });
      } else if (keyring) {
        remotePlaintext.push(r);
      }
      remoteSubset.push(plain);
      if (keyring) nextWireHashes[r.key] = { plain: recordHash32(plain), wire: recordHash32(r) };
    }

    const { toPush, toPull } = reconcileSyncRecords(localSubset, remoteSubset);

    const pushedKeys = new Set(toPush.map((r) => r.key));
    const outgoing = [...toPush, ...remotePlaintext.filter((r) => !pushedKeys.has(r.key))];
    if (outgoing.length > 0) {
      assertZeroCredentials(outgoing);
      const wirePush: SyncRecord[] = [];
      for (const rec of outgoing) {
        if (!keyring) {
          wirePush.push(rec);
          continue;
        }
        const wire = { ...rec, payload: await keyring.encrypt(rec.payload) };
        nextWireHashes[rec.key] = { plain: recordHash32(rec), wire: recordHash32(wire) };
        wirePush.push(wire);
      }
      for (const records of chunkForPush(wirePush)) {
        await this.requestJson<{ accepted: number }>('/v1/push', 'POST', { deviceId: this.deviceId, records });
      }
    }

    const mergedMap = new Map<string, SyncRecord>();
    for (const r of sanitizedLocal) mergedMap.set(r.key, r);
    for (const r of toPull) mergedMap.set(r.key, r);
    const finalDigest = computeRootDigest(computeSyncBuckets(Array.from(mergedMap.values())));

    return {
      ok: true,
      divergentBuckets: divergent.length,
      pushed: toPush,
      pulled: toPull,
      localDigest: finalDigest,
      remoteDigest: finalDigest,
      syncedAt: new Date().toISOString(),
      wireHashes: nextWireHashes,
    };
  }
}
