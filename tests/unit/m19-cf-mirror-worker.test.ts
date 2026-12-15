// SPDX-License-Identifier: GPL-3.0-only
// Copyright © 2026 MoYan

import { afterEach, describe, expect, it, vi } from 'vitest';
import mirrorWorker, { resolveUpstreamUrl } from '../../tools/aurune-cf-mirror-worker/src/worker.js';

const ORIGIN = 'https://dl.moyan-aurune.workers.dev';

describe('M19 — Cloudflare Release Mirror Worker Routing & Security Boundaries', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns /health and / metadata including latestMac endpoint with no-store caching', async () => {
    for (const p of ['/health', '/']) {
      const resp = await mirrorWorker.fetch(new Request(`${ORIGIN}${p}`, { method: 'GET' }));
      expect(resp.status).toBe(200);
      expect(resp.headers.get('Cache-Control')).toBe('no-store');
      const body = (await resp.json()) as {
        ok: boolean;
        repo: string;
        endpoints: Record<string, string>;
      };
      expect(body.ok).toBe(true);
      expect(body.repo).toBe('MoYan-JY/Aurune');
      expect(body.endpoints.latest).toBe(`${ORIGIN}/latest/update-manifest.json`);
      expect(body.endpoints.latestMac).toBe(`${ORIGIN}/latest/manifest-mac.json`);
      expect(body.endpoints.latestAndroid).toBe(`${ORIGIN}/latest/manifest-android.json`);
      expect(body.endpoints.download).toBe(`${ORIGIN}/download/<tag>/<file>`);
    }
  });

  it('handles OPTIONS preflight (204) and rejects non-GET/HEAD methods (405)', async () => {
    const optResp = await mirrorWorker.fetch(new Request(`${ORIGIN}/latest/manifest-mac.json`, { method: 'OPTIONS' }));
    expect(optResp.status).toBe(204);
    expect(optResp.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(optResp.headers.get('Access-Control-Allow-Methods')).toContain('GET');

    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const resp = await mirrorWorker.fetch(new Request(`${ORIGIN}/latest/manifest-mac.json`, { method }));
      expect(resp.status).toBe(405);
    }
  });

  it('routes /latest/manifest-mac.(json|sig) and compat /mac/manifest-mac.(json|sig) to mac-stable with 404 fallback to mac-latest', async () => {
    for (const file of ['manifest-mac.json', 'manifest-mac.sig']) {
      const latestRes = resolveUpstreamUrl(`/latest/${file}`);
      expect(latestRes?.upstreamUrl).toBe(`https://github.com/MoYan-JY/Aurune/releases/download/mac-stable/${file}`);
      expect(latestRes?.fallbackUrls).toEqual([
        `https://github.com/MoYan-JY/Aurune/releases/download/mac-latest/${file}`,
        `https://github.com/MoYan-JY/Aurune/releases/latest/download/${file}`,
      ]);

      const compatRes = resolveUpstreamUrl(`/mac/${file}`);
      expect(compatRes?.upstreamUrl).toBe(`https://github.com/MoYan-JY/Aurune/releases/download/mac-stable/${file}`);
      expect(compatRes?.fallbackUrls).toEqual([
        `https://github.com/MoYan-JY/Aurune/releases/download/mac-latest/${file}`,
      ]);
    }

    // Simulate mac-stable returning 404 -> transparently falls back to mac-latest and succeeds!
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/mac-stable/')) {
        return new Response('not found', { status: 404 });
      }
      if (url.includes('/mac-latest/')) {
        return new Response('{"schemaVersion":1,"platform":"darwin"}', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('unexpected', { status: 500 });
    });

    const resp = await mirrorWorker.fetch(new Request(`${ORIGIN}/latest/manifest-mac.json`));
    expect(resp.status).toBe(200);
    expect(resp.headers.get('Cache-Control')).toBe('no-store');
    expect(resp.headers.get('X-Aurune-Mirror')).toBe('cloudflare-edge');
    expect(await resp.text()).toContain('"platform":"darwin"');
    expect(calls).toEqual([
      'https://github.com/MoYan-JY/Aurune/releases/download/mac-stable/manifest-mac.json',
      'https://github.com/MoYan-JY/Aurune/releases/download/mac-latest/manifest-mac.json',
    ]);
  });

  it('proxies /download/<tag>/<file> and compat /mac/<tag>/<file> with immutable TTL and HTTP 206 Range pass-through', async () => {
    const seenRequests: Array<{ url: string; range: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers);
      seenRequests.push({ url: String(input), range: headers.get('Range') });
      return new Response('partial-bytes', {
        status: 206,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Range': 'bytes 0-12/1024',
          'Accept-Ranges': 'bytes',
          'Content-Length': '13',
        },
      });
    });

    const dlResp = await mirrorWorker.fetch(
      new Request(`${ORIGIN}/download/mac-v3.3.4-beta.0/Aurune-Beta-v3.3.4-macOS-arm64.zip`, {
        headers: { Range: 'bytes=0-12' },
      })
    );
    expect(dlResp.status).toBe(206);
    expect(dlResp.headers.get('Content-Range')).toBe('bytes 0-12/1024');
    expect(dlResp.headers.get('Accept-Ranges')).toBe('bytes');
    expect(dlResp.headers.get('Cache-Control')).toBe('public, max-age=86400, s-maxage=86400, immutable');

    const compatResp = await mirrorWorker.fetch(
      new Request(`${ORIGIN}/mac/mac-v3.3.4-beta.0/Aurune-Beta-v3.3.4-macOS-x64.dmg`, {
        headers: { Range: 'bytes=0-12' },
      })
    );
    expect(compatResp.status).toBe(206);

    expect(seenRequests).toEqual([
      {
        url: 'https://github.com/MoYan-JY/Aurune/releases/download/mac-v3.3.4-beta.0/Aurune-Beta-v3.3.4-macOS-arm64.zip',
        range: 'bytes=0-12',
      },
      {
        url: 'https://github.com/MoYan-JY/Aurune/releases/download/mac-v3.3.4-beta.0/Aurune-Beta-v3.3.4-macOS-x64.dmg',
        range: 'bytes=0-12',
      },
    ]);
  });

  it('preserves existing win-stable and android-stable routes while blocking traversal and arbitrary paths with 404', async () => {
    expect(resolveUpstreamUrl('/latest/update-manifest.json')?.upstreamUrl).toBe(
      'https://github.com/MoYan-JY/Aurune/releases/download/win-stable/update-manifest.json'
    );
    expect(resolveUpstreamUrl('/latest/manifest-android.json')?.upstreamUrl).toBe(
      'https://github.com/MoYan-JY/Aurune/releases/download/android-stable/manifest-android.json'
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const badPaths = [
      '/latest/..%2fsecret.json',
      '/download/..%2fother-repo/file.zip',
      '/mac/..%2fevil/Aurune.dmg',
      '/download/tag-ok/file..zip',
      '/proxy/https://evil.example/payload.bin',
      '/mac/manifest-other.json',
      '/unknown',
      `/download/v1/${'a'.repeat(160)}.zip`,
    ];
    for (const bad of badPaths) {
      const resp = await mirrorWorker.fetch(new Request(`${ORIGIN}${bad}`));
      expect(resp.status, `expected 404 for ${bad}`).toBe(404);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('never caches 404/5xx upstream error responses as immutable (prevents 24h negative-cache poisoning)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('Aurune-Beta-v3.3.5-macOS-arm64.dmg')) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response('Service Unavailable', { status: 503 });
    });

    const resp404 = await mirrorWorker.fetch(
      new Request(`${ORIGIN}/download/mac-v3.3.5-beta.0/Aurune-Beta-v3.3.5-macOS-arm64.dmg`)
    );
    expect(resp404.status).toBe(404);
    expect(resp404.headers.get('Cache-Control')).toBe('no-store');

    const resp503 = await mirrorWorker.fetch(new Request(`${ORIGIN}/latest/manifest-mac.json`));
    expect(resp503.status).toBe(503);
    expect(resp503.headers.get('Cache-Control')).toBe('no-store');
  });
});
