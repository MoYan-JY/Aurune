// SPDX-License-Identifier: GPL-3.0-only

import {
  assertZeroCredentials,
  bucketIndexForKey,
  computeRootDigest,
  computeSyncBuckets,
  diffSyncBuckets,
  parseBuckets,
  reconcileSyncRecords,
  sanitizeSyncRecord,
  type SyncRecord,
} from './merkle.js';

export interface SyncClientOptions {
  endpointUrl: string;
  authToken?: string | null;
  /** Optional local-only passphrase; when provided, every record payload is encrypted with AES-256-GCM before upload. */
  e2eePassphrase?: string | null;
  deviceId: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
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
  error?: string;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const E2EE_MARKER = 'aes-256-gcm-v1';
const E2EE_PBKDF2_ITERATIONS = 210_000;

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
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);
  const key = await deriveAesKey(passphrase, salt);
  const plainBytes = new TextEncoder().encode(JSON.stringify(payload));
  const ctBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv).buffer as ArrayBuffer },
    key,
    new Uint8Array(plainBytes).buffer as ArrayBuffer
  );
  return {
    __e2ee: E2EE_MARKER,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ctBuf)),
  };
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
  const salt = base64ToBytes(String(payload.salt));
  const iv = base64ToBytes(String(payload.iv));
  const ct = base64ToBytes(String(payload.ct));
  const key = await deriveAesKey(passphrase, salt);
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv).buffer as ArrayBuffer },
      key,
      new Uint8Array(ct).buffer as ArrayBuffer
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

export class SyncProtocolClient {
  private readonly baseUrl: string;
  private readonly authToken: string | null;
  private readonly e2eePassphrase: string | null;
  private readonly deviceId: string;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly timeoutMs: number;

  constructor(options: SyncClientOptions) {
    this.baseUrl = validateSyncEndpointUrl(options.endpointUrl, {
      allowLoopbackHttp: options.allowLoopbackHttp,
    });
    this.authToken = options.authToken?.trim() || null;
    this.e2eePassphrase = options.e2eePassphrase?.trim() || null;
    this.deviceId = options.deviceId || 'meloharbor-desktop';
    this.fetchFn = options.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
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

  public async runSync(localRecordsInput: SyncRecord[]): Promise<SyncExchangeOutcome> {
    const sanitizedLocal = localRecordsInput.map((r) => sanitizeSyncRecord(r));
    assertZeroCredentials(sanitizedLocal);

    const localBuckets = computeSyncBuckets(sanitizedLocal);
    const localDigest = computeRootDigest(localBuckets);

    const remoteBucketResp = await this.requestJson<{ buckets: number[]; digest?: string }>(
      '/v1/buckets',
      'GET'
    );
    const remoteBuckets = parseBuckets(remoteBucketResp.buckets ?? []);
    const remoteDigest = remoteBucketResp.digest || computeRootDigest(remoteBuckets);

    const divergent = diffSyncBuckets(localBuckets, remoteBuckets);
    if (divergent.length === 0) {
      return {
        ok: true,
        divergentBuckets: 0,
        pushed: [],
        pulled: [],
        localDigest,
        remoteDigest,
        syncedAt: new Date().toISOString(),
      };
    }

    const divergentSet = new Set<number>(divergent);
    const localSubset = sanitizedLocal.filter((r) => divergentSet.has(bucketIndexForKey(r.key)));

    const diffResp = await this.requestJson<{ records: SyncRecord[] }>('/v1/diff', 'POST', {
      buckets: divergent,
    });
    const remoteSubsetRaw = (diffResp.records ?? []).map((r) => sanitizeSyncRecord(r));
    const remoteSubset: SyncRecord[] = [];
    for (const r of remoteSubsetRaw) {
      if (isEncryptedSyncPayload(r.payload)) {
        const decrypted = await decryptSyncPayloadE2EE(r.payload, this.e2eePassphrase ?? '');
        remoteSubset.push(sanitizeSyncRecord({ ...r, payload: decrypted }));
      } else {
        remoteSubset.push(r);
      }
    }

    const { toPush, toPull } = reconcileSyncRecords(localSubset, remoteSubset);

    if (toPush.length > 0) {
      assertZeroCredentials(toPush);
      const wirePush: SyncRecord[] = this.e2eePassphrase
        ? await Promise.all(
            toPush.map(async (rec) => ({
              ...rec,
              payload: await encryptSyncPayloadE2EE(rec.payload, this.e2eePassphrase!),
            }))
          )
        : toPush;
      await this.requestJson<{ accepted: number }>('/v1/push', 'POST', {
        deviceId: this.deviceId,
        records: wirePush,
      });
    }

    const mergedMap = new Map<string, SyncRecord>();
    for (const r of sanitizedLocal) mergedMap.set(r.key, r);
    for (const r of toPull) mergedMap.set(r.key, r);
    const finalLocalBuckets = computeSyncBuckets(Array.from(mergedMap.values()));

    return {
      ok: true,
      divergentBuckets: divergent.length,
      pushed: toPush,
      pulled: toPull,
      localDigest: computeRootDigest(finalLocalBuckets),
      remoteDigest: computeRootDigest(finalLocalBuckets),
      syncedAt: new Date().toISOString(),
    };
  }
}
