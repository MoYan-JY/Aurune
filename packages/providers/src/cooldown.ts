// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { ProviderCooldownStatus, ProviderId } from '@meloharbor/shared';

export type ProviderRequestKind = 'explicit' | 'background';

export interface CooldownDecision {
  allowed: boolean;
  retryAfterMs: number;
  reason: string | null;
}

interface InternalCooldownEntry {
  rateLimitedUntilMs: number | null;
  backgroundPausedUntilMs: number | null;
  lastStatusCode: number | null;
  lastReason: string | null;
  consecutiveErrors: number;
}

const DEFAULT_429_MS = 30_000;
const MAX_429_MS = 30 * 60_000;
const SERVER_5XX_BG_PAUSE_MS = 30_000;

/**
 * Parses HTTP Retry-After header (delta-seconds or IMF-fixdate HTTP-date) into an epoch timestamp.
 */
export function parseRetryAfterMs(retryAfterHeader: string | null | undefined, nowMs = Date.now()): number {
  if (!retryAfterHeader) return nowMs + DEFAULT_429_MS;
  const trimmed = String(retryAfterHeader).trim();
  if (!trimmed) return nowMs + DEFAULT_429_MS;

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const sec = Number(trimmed);
    const deltaMs = Math.max(1_000, Math.min(MAX_429_MS, Math.round(sec * 1000)));
    return nowMs + deltaMs;
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const deltaMs = Math.max(1_000, Math.min(MAX_429_MS, parsedDate - nowMs));
    return nowMs + deltaMs;
  }

  return nowMs + DEFAULT_429_MS;
}

/**
 * Detects whether an error / HTTP status is a transient network/upstream fault that MUST NEVER
 * pollute a track's persisted local playability state in SQLite.
 */
export function isTransientProviderError(errOrMessage: unknown, statusCode?: number | null): boolean {
  if (typeof statusCode === 'number' && (statusCode === 429 || statusCode === 408 || statusCode >= 500)) {
    return true;
  }
  const msg =
    errOrMessage instanceof Error
      ? errOrMessage.message
      : typeof errOrMessage === 'string'
        ? errOrMessage
        : String(errOrMessage ?? '');
  if (!msg) return false;
  return (
    /\bHTTP\s*(408|429|5\d\d)\b/i.test(msg) ||
    /(ETIMEDOUT|ECONNRESET|ECONNREFUSED|EPIPE|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|AbortError|aborted|timeout|timed out|fetch failed|network error|socket hang up)/i.test(
      msg
    )
  );
}

/**
 * Extracts HTTP status code from Error objects or "HTTP 429" messages if present.
 */
export function extractHttpStatusFromError(err: unknown): number | null {
  if (err && typeof err === 'object') {
    const obj = err as { status?: unknown; statusCode?: unknown };
    if (typeof obj.status === 'number') return obj.status;
    if (typeof obj.statusCode === 'number') return obj.statusCode;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const m = msg.match(/\bHTTP\s*(\d{3})\b/i);
  if (m) return Number(m[1]);
  return null;
}

/**
 * Production-grade tiered provider cooldown state machine (T4.1):
 * - HTTP 429: locks provider until exact Retry-After timestamp.
 * - HTTP 5xx: pauses background prefetch for 30s WITHOUT blocking explicit user playback.
 * - Transient network errors: pauses background prefetch only, never taints local playability.
 */
export class ProviderCooldownManager {
  private readonly entries = new Map<ProviderId, InternalCooldownEntry>();

  private getOrCreate(provider: ProviderId): InternalCooldownEntry {
    let entry = this.entries.get(provider);
    if (!entry) {
      entry = {
        rateLimitedUntilMs: null,
        backgroundPausedUntilMs: null,
        lastStatusCode: null,
        lastReason: null,
        consecutiveErrors: 0,
      };
      this.entries.set(provider, entry);
    }
    return entry;
  }

  public canRunRequest(
    provider: ProviderId,
    kind: ProviderRequestKind,
    nowMs = Date.now()
  ): CooldownDecision {
    const entry = this.entries.get(provider);
    if (!entry) {
      return { allowed: true, retryAfterMs: 0, reason: null };
    }

    if (entry.rateLimitedUntilMs && entry.rateLimitedUntilMs > nowMs) {
      return {
        allowed: false,
        retryAfterMs: entry.rateLimitedUntilMs - nowMs,
        reason: entry.lastReason || '触发平台限流 (HTTP 429)，冷却保护中',
      };
    }

    if (kind === 'background' && entry.backgroundPausedUntilMs && entry.backgroundPausedUntilMs > nowMs) {
      return {
        allowed: false,
        retryAfterMs: entry.backgroundPausedUntilMs - nowMs,
        reason: entry.lastReason || '上游服务临时波动 (5xx)，后台预取已暂停 30 秒',
      };
    }

    return { allowed: true, retryAfterMs: 0, reason: null };
  }

  public recordHttpResponse(
    provider: ProviderId,
    statusCode: number,
    retryAfterHeader?: string | null,
    reason?: string,
    nowMs = Date.now()
  ): ProviderCooldownStatus {
    const entry = this.getOrCreate(provider);
    entry.lastStatusCode = statusCode;

    if (statusCode === 429) {
      const until = parseRetryAfterMs(retryAfterHeader, nowMs);
      entry.rateLimitedUntilMs = until;
      entry.backgroundPausedUntilMs = Math.max(entry.backgroundPausedUntilMs ?? 0, until);
      entry.consecutiveErrors += 1;
      entry.lastReason = reason || `HTTP 429 限流冷却至 ${new Date(until).toISOString()}`;
    } else if (statusCode >= 500 && statusCode <= 599) {
      // 5xx ONLY pauses background prefetch for 30s — explicit user play stays unblocked!
      entry.backgroundPausedUntilMs = nowMs + SERVER_5XX_BG_PAUSE_MS;
      entry.consecutiveErrors += 1;
      entry.lastReason = reason || `HTTP ${statusCode} 服务端异常，后台预取暂停 30s`;
    } else if (statusCode >= 200 && statusCode < 400) {
      this.recordSuccess(provider, nowMs);
    }

    return this.getStatus(provider, nowMs);
  }

  public recordError(provider: ProviderId, err: unknown, nowMs = Date.now()): ProviderCooldownStatus {
    const status = extractHttpStatusFromError(err);
    const retryAfter =
      err && typeof err === 'object' && 'retryAfter' in err
        ? String((err as { retryAfter?: unknown }).retryAfter ?? '')
        : undefined;
    const msg = err instanceof Error ? err.message : String(err ?? '网络波动');

    if (status === 429 || (status !== null && status >= 500)) {
      return this.recordHttpResponse(provider, status, retryAfter, msg, nowMs);
    }

    const entry = this.getOrCreate(provider);
    entry.consecutiveErrors += 1;
    entry.lastReason = msg;
    if (isTransientProviderError(err, status)) {
      entry.backgroundPausedUntilMs = nowMs + SERVER_5XX_BG_PAUSE_MS;
    }
    return this.getStatus(provider, nowMs);
  }

  public recordSuccess(provider: ProviderId, nowMs = Date.now()): void {
    const entry = this.getOrCreate(provider);
    entry.consecutiveErrors = 0;
    entry.lastStatusCode = 200;
    entry.lastReason = null;
    if (entry.rateLimitedUntilMs && entry.rateLimitedUntilMs <= nowMs) {
      entry.rateLimitedUntilMs = null;
    }
    if (entry.backgroundPausedUntilMs && entry.backgroundPausedUntilMs <= nowMs) {
      entry.backgroundPausedUntilMs = null;
    }
  }

  public clear(provider: ProviderId): void {
    this.entries.delete(provider);
  }

  public getStatus(provider: ProviderId, nowMs = Date.now()): ProviderCooldownStatus {
    const entry = this.entries.get(provider);
    if (!entry) {
      return {
        provider,
        rateLimitedUntilMs: null,
        backgroundPausedUntilMs: null,
        lastStatusCode: null,
        lastReason: null,
        consecutiveErrors: 0,
      };
    }
    return {
      provider,
      rateLimitedUntilMs:
        entry.rateLimitedUntilMs && entry.rateLimitedUntilMs > nowMs ? entry.rateLimitedUntilMs : null,
      backgroundPausedUntilMs:
        entry.backgroundPausedUntilMs && entry.backgroundPausedUntilMs > nowMs
          ? entry.backgroundPausedUntilMs
          : null,
      lastStatusCode: entry.lastStatusCode,
      lastReason: entry.lastReason,
      consecutiveErrors: entry.consecutiveErrors,
    };
  }

  public getAllStatuses(providers: ProviderId[], nowMs = Date.now()): ProviderCooldownStatus[] {
    return providers.map((p) => this.getStatus(p, nowMs));
  }
}
