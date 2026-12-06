// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { ProviderId } from '@meloharbor/shared';

export interface ProviderHttpRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  provider?: ProviderId;
  credentials?: 'omit' | 'include';
}

export interface ProviderHttpResponse {
  ok: boolean;
  status: number;
  text: string;
  headers?: Record<string, string>;
  setCookies?: string[];
}

export type ProviderHttpTransport = (req: ProviderHttpRequest) => Promise<ProviderHttpResponse>;

let customTransport: ProviderHttpTransport | null = null;

/**
 * Registers an elevated Chromium-backed transport (Electron Main net.fetch)
 * so provider API calls automatically inherit Windows WinINET system proxies,
 * HTTP/2 pooling, and BoringSSL without Node undici timeout quirks.
 */
export function setProviderHttpTransport(transport: ProviderHttpTransport | null): void {
  customTransport = transport;
}

/**
 * Ensures Cookie headers strictly contain printable ISO-8859-1 ASCII bytes
 * so neither Node undici nor Chromium rejects non-ASCII cookie characters.
 */
export function sanitizeCookieHeader(cookieHeader: string): string {
  if (!cookieHeader) return '';
  let out = '';
  for (let i = 0; i < cookieHeader.length; i++) {
    const code = cookieHeader.charCodeAt(i);
    if (code === 0x0d || code === 0x0a) continue;
    if (code >= 0x20 && code <= 0x7e) {
      out += cookieHeader[i];
    } else {
      out += encodeURIComponent(cookieHeader[i]);
    }
  }
  return out;
}

export async function providerFetchText(req: ProviderHttpRequest): Promise<ProviderHttpResponse> {
  const cleanHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers ?? {})) {
    if (v === undefined || v === null) continue;
    cleanHeaders[k] = k.toLowerCase() === 'cookie' ? sanitizeCookieHeader(String(v)) : String(v);
  }

  if (customTransport) {
    return customTransport({ ...req, headers: cleanHeaders });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), req.timeoutMs ?? 15_000);
  try {
    const res = await fetch(req.url, {
      method: req.method ?? 'GET',
      headers: cleanHeaders,
      body: req.body,
      signal: ctrl.signal,
    });
    const text = await res.text();
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    const setCookies =
      typeof (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === 'function'
        ? (res.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
        : headers['set-cookie']
          ? [headers['set-cookie']]
          : undefined;
    return { ok: res.ok, status: res.status, text, headers, setCookies };
  } catch (err) {
    const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
    const detail = cause?.code || cause?.message || '';
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(detail ? `${msg} (${detail})` : msg);
  } finally {
    clearTimeout(timer);
  }
}

export async function providerFetchJson<T>(req: ProviderHttpRequest): Promise<T> {
  const res = await providerFetchText(req);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return JSON.parse(res.text) as T;
}

/**
 * Wraps providerFetchText into a WHATWG fetch()-compatible adapter so third-party
 * MIT protocol SDKs (such as qishui-music-api) transparently inherit Electron Main's
 * net.fetch Windows proxy, BoringSSL TLS, and response headers (e.g. bd-ticket-guard-server-data).
 */
export function createProviderCompatibleFetch(provider: ProviderId): typeof globalThis.fetch {
  return (async (
    input: string | URL | { url: string },
    init?: RequestInit
  ): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = ((init?.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET') as 'GET' | 'POST';
    const headersObj: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          headersObj[k] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) headersObj[k] = v;
      } else {
        for (const [k, v] of Object.entries(init.headers)) {
          if (v !== undefined) headersObj[k] = String(v);
        }
      }
    }
    const body = typeof init?.body === 'string' ? init.body : undefined;
    const res = await providerFetchText({
      url,
      method,
      headers: headersObj,
      body,
      provider,
      credentials: 'omit',
      timeoutMs: 22_000,
    });
    const respHeaders = new Headers(res.headers ?? {});
    return {
      ok: res.ok,
      status: res.status,
      statusText: res.ok ? 'OK' : `HTTP ${res.status}`,
      headers: respHeaders,
      text: async () => res.text,
      json: async () => JSON.parse(res.text),
    } as unknown as Response;
  }) as typeof globalThis.fetch;
}
