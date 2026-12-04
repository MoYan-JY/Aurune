// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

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
  deviceId: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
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

export class SyncProtocolClient {
  private readonly baseUrl: string;
  private readonly authToken: string | null;
  private readonly deviceId: string;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly timeoutMs: number;

  constructor(options: SyncClientOptions) {
    this.baseUrl = options.endpointUrl.replace(/\/+$/, '');
    this.authToken = options.authToken?.trim() || null;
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
        signal: ctrl.signal,
      });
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
    const remoteSubset = (diffResp.records ?? []).map((r) => sanitizeSyncRecord(r));
    const { toPush, toPull } = reconcileSyncRecords(localSubset, remoteSubset);

    if (toPush.length > 0) {
      assertZeroCredentials(toPush);
      await this.requestJson<{ accepted: number }>('/v1/push', 'POST', {
        deviceId: this.deviceId,
        records: toPush,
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
