import type { ProviderId } from '@meloharbor/shared';

export interface ProviderHttpRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  provider?: ProviderId;
}

export interface ProviderHttpResponse {
  ok: boolean;
  status: number;
  text: string;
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
    return { ok: res.ok, status: res.status, text };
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
