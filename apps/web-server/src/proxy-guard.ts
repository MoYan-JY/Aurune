// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import crypto from 'node:crypto';
import net from 'node:net';

/**
 * Security Guard for Aurune Optional Companion Gateway (`apps/web-server`):
 * 1. Strict CORS origin allowlist (no wildcard `*` when credentials are enabled).
 * 2. Strict SSRF defense: blocks loopback, RFC1918 private networks, link-local, metadata IPs, and non-HTTP(S) schemes.
 * 3. Media stream domain allowlist for `/api/providers/stream` proxy.
 * 4. Per-IP sliding-window rate limiter.
 * 5. AES-256-GCM encrypted `HttpOnly` cookie session serializer.
 */

export const DEFAULT_ALLOWED_STREAM_SUFFIXES = [
  '.126.net',
  '.music.163.com',
  '.qq.com',
  '.gtimg.cn',
  '.kugou.com',
  '.kgimg.com',
  '.douyinpic.com',
  '.douyinvod.com',
  '.byteimg.com',
  '.bytedance.com',
  '.qishui.com',
];

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;
  if (clean === '::1' || clean === '::' || clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) {
    return true;
  }
  const v4Mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(clean);
  const v4 = v4Mapped ? v4Mapped[1] : clean;
  if (net.isIPv4(v4)) {
    const parts = v4.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  return false;
}

export function validateExternalProxyUrl(
  rawUrl: string,
  options?: { allowedHostSuffixes?: string[] }
): { ok: boolean; url?: URL; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: '无效的目标 URL' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: `禁止的协议: ${parsed.protocol}` };
  }

  const host = parsed.hostname.trim().toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, reason: 'SSRF 防护已拦截本地或内网主机名' };
  }

  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    return { ok: false, reason: 'SSRF 防护已拦截私有/回环/保留 IP 地址' };
  }

  const suffixes = options?.allowedHostSuffixes;
  if (suffixes && suffixes.length > 0) {
    const matched = suffixes.some((s) => {
      const cleanSuffix = s.toLowerCase();
      return host === cleanSuffix.replace(/^\./, '') || host.endsWith(cleanSuffix);
    });
    if (!matched) {
      return { ok: false, reason: `目标域名 ${host} 不在媒体流代理白名单内` };
    }
  }

  return { ok: true, url: parsed };
}

export function isOriginAllowed(origin: string | undefined, allowlist: string[]): boolean {
  if (!origin) return false;
  const cleanOrigin = origin.trim().toLowerCase().replace(/\/+$/, '');
  for (const item of allowlist) {
    const cleanAllowed = item.trim().toLowerCase().replace(/\/+$/, '');
    if (!cleanAllowed || cleanAllowed === '*') continue;
    if (cleanAllowed === cleanOrigin) return true;
  }
  return false;
}

export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly hits = new Map<string, number[]>();

  constructor(maxRequests = 120, windowMs = 60_000) {
    this.maxRequests = Math.max(1, maxRequests);
    this.windowMs = Math.max(1000, windowMs);
  }

  public check(ip: string, nowMs = Date.now()): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const key = ip || 'unknown';
    const cutoff = nowMs - this.windowMs;
    const arr = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (arr.length >= this.maxRequests) {
      const oldest = arr[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.hits.set(key, arr);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    arr.push(nowMs);
    this.hits.set(key, arr);
    return { allowed: true, remaining: Math.max(0, this.maxRequests - arr.length), retryAfterSec: 0 };
  }
}

export class EncryptedCookieBox {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = crypto.createHash('sha256').update(secret || 'aurune-ephemeral-dev-key').digest();
  }

  public seal(payload: Record<string, unknown>): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
    const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, enc]).toString('base64url');
  }

  public open<T = Record<string, unknown>>(token: string | undefined | null): T | null {
    if (!token) return null;
    try {
      const buf = Buffer.from(token, 'base64url');
      if (buf.length < 29) return null;
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const data = buf.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAuthTag(tag);
      const dec = Buffer.concat([decipher.update(data), decipher.final()]);
      return JSON.parse(dec.toString('utf8')) as T;
    } catch {
      return null;
    }
  }
}
