// SPDX-License-Identifier: GPL-3.0-only
// Aurune Official Release Mirror Worker -> https://dl.moyan-aurune.workers.dev
//
// Strict allowlist: ONLY proxies MoYan-JY/Aurune GitHub Releases (never an open proxy!).
// Streams response bodies directly with zero memory buffering (safe for 120MB+ installers),
// preserves HTTP 206 Range resume headers, and applies smart Cloudflare edge caching.

const ALLOWED_REPO = 'MoYan-JY/Aurune';
const SAFE_TAG_RE = /^[A-Za-z0-9._-]{1,64}$/;
const SAFE_FILE_RE = /^[A-Za-z0-9._-]{1,140}$/;

function isManifestOrSig(fileName) {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.json') || lower.endsWith('.sig') || lower.endsWith('.txt');
}

function safeDecodeSegment(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export function resolveUpstreamUrl(pathname) {
  // Route 1: /latest/<file> -> platform-isolated <stream>-stable tag (with phased 404 fallbacks)
  const latestMatch = pathname.match(/^\/latest\/([^/]+)$/);
  if (latestMatch) {
    const file = safeDecodeSegment(latestMatch[1]);
    if (!file || !SAFE_FILE_RE.test(file) || file.includes('..')) return null;
    const platform = /^(update-manifest|manifest-android|manifest-mac|manifest-ios)\.(json|sig)$/.exec(file)?.[1];
    const stream = platform && ({'update-manifest':'win','manifest-android':'android','manifest-mac':'mac','manifest-ios':'ios'})[platform];
    const encodedFile = encodeURIComponent(file);
    const route = stream ? 'download/' + stream + '-stable' : 'latest/download';
    const fallbackUrls = [];
    if (stream === 'mac') {
      fallbackUrls.push(
        `https://github.com/${ALLOWED_REPO}/releases/download/mac-latest/${encodedFile}`,
        `https://github.com/${ALLOWED_REPO}/releases/latest/download/${encodedFile}`
      );
    } else if (stream) {
      fallbackUrls.push(`https://github.com/${ALLOWED_REPO}/releases/latest/download/${encodedFile}`);
    }
    return {
      upstreamUrl: `https://github.com/${ALLOWED_REPO}/releases/${route}/${encodedFile}`,
      fallbackUrls,
      fileName: file,
      isLatest: true,
    };
  }

  // Route 2 (compat alias): /mac/manifest-mac.(json|sig) -> mac-stable with 404 fallback to mac-latest
  const macLatestMatch = pathname.match(/^\/mac\/(manifest-mac\.(?:json|sig))$/);
  if (macLatestMatch) {
    const file = safeDecodeSegment(macLatestMatch[1]);
    if (!file || !SAFE_FILE_RE.test(file) || file.includes('..')) return null;
    const encodedFile = encodeURIComponent(file);
    return {
      upstreamUrl: `https://github.com/${ALLOWED_REPO}/releases/download/mac-stable/${encodedFile}`,
      fallbackUrls: [`https://github.com/${ALLOWED_REPO}/releases/download/mac-latest/${encodedFile}`],
      fileName: file,
      isLatest: true,
    };
  }

  // Route 3: /download/<tag>/<file> OR compat alias /mac/<tag>/<file> -> /releases/download/<tag>/<file>
  const tagMatch = pathname.match(/^\/(?:download|mac)\/([^/]+)\/([^/]+)$/);
  if (tagMatch) {
    const tag = safeDecodeSegment(tagMatch[1]);
    const file = safeDecodeSegment(tagMatch[2]);
    if (
      !tag ||
      !file ||
      !SAFE_TAG_RE.test(tag) ||
      !SAFE_FILE_RE.test(file) ||
      tag.includes('..') ||
      file.includes('..')
    ) {
      return null;
    }
    return {
      upstreamUrl: `https://github.com/${ALLOWED_REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(file)}`,
      fallbackUrls: [],
      fileName: file,
      isLatest: false,
    };
  }

  return null;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range, If-None-Match, If-Modified-Since',
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    if (method !== 'GET' && method !== 'HEAD') {
      return Response.json({ ok: false, error: 'Method Not Allowed' }, { status: 405 });
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      return Response.json(
        {
          ok: true,
          service: 'aurune-release-mirror',
          repo: ALLOWED_REPO,
          endpoints: {
            latest: `${url.origin}/latest/update-manifest.json`,
            latestMac: `${url.origin}/latest/manifest-mac.json`,
            latestAndroid: `${url.origin}/latest/manifest-android.json`,
            download: `${url.origin}/download/<tag>/<file>`,
          },
        },
        {
          headers: {
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          },
        }
      );
    }

    const resolved = resolveUpstreamUrl(url.pathname);
    if (!resolved) {
      return Response.json({ ok: false, error: 'Not Found' }, { status: 404 });
    }

    const upstreamHeaders = new Headers({
      'User-Agent': 'Aurune-Release-Mirror/2.5',
      Accept: '*/*',
    });
    for (const h of ['Range', 'If-None-Match', 'If-Modified-Since']) {
      const val = request.headers.get(h);
      if (val) upstreamHeaders.set(h, val);
    }

    const manifestLike = isManifestOrSig(resolved.fileName);
    const edgeTtlSec = manifestLike ? 60 : resolved.isLatest ? 300 : 86400;

    const t0 = Date.now();
    try {
      const fetchOpts = {
        method,
        headers: upstreamHeaders,
        redirect: 'follow',
        cf: {
          cacheEverything: !request.headers.has('Range'),
          cacheTtlByStatus: {
            '200-299': edgeTtlSec,
            '404': 30,
            '500-599': 0,
          },
        },
      };
      let upstreamResp = await fetch(resolved.upstreamUrl, fetchOpts);
      // Phased rollout safety: if a platform-specific `<stream>-stable` tag is not yet published,
      // walk the ordered 404 fallback chain (e.g. mac-stable -> mac-latest -> legacy latest).
      for (const fallbackUrl of resolved.fallbackUrls ?? []) {
        if (upstreamResp.status !== 404) break;
        try {
          await upstreamResp.body?.cancel?.();
        } catch {
          // ignore
        }
        upstreamResp = await fetch(fallbackUrl, fetchOpts);
      }

      const outHeaders = new Headers();
      for (const h of [
        'Content-Type',
        'Content-Length',
        'Content-Range',
        'Accept-Ranges',
        'ETag',
        'Last-Modified',
        'Content-Disposition',
      ]) {
        const val = upstreamResp.headers.get(h);
        if (val) outHeaders.set(h, val);
      }
      if (!outHeaders.has('Accept-Ranges')) {
        outHeaders.set('Accept-Ranges', 'bytes');
      }
      outHeaders.set(
        'Cache-Control',
        manifestLike
          ? 'public, max-age=60, s-maxage=60'
          : resolved.isLatest
            ? 'public, max-age=300, s-maxage=300'
            : 'public, max-age=86400, s-maxage=86400, immutable'
      );
      outHeaders.set('Access-Control-Allow-Origin', '*');
      outHeaders.set('X-Aurune-Mirror', 'cloudflare-edge');

      console.log(
        JSON.stringify({
          event: 'mirror_fetch',
          path: url.pathname,
          status: upstreamResp.status,
          range: request.headers.get('Range') || null,
          durationMs: Date.now() - t0,
        })
      );

      return new Response(method === 'HEAD' ? null : upstreamResp.body, {
        status: upstreamResp.status,
        statusText: upstreamResp.statusText,
        headers: outHeaders,
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'mirror_error',
          path: url.pathname,
          error: err instanceof Error ? err.message : String(err),
          durationMs: Date.now() - t0,
        })
      );
      return Response.json(
        { ok: false, error: 'Upstream GitHub Release unreachable' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } }
      );
    }
  },
};
