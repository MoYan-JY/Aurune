// SPDX-License-Identifier: GPL-3.0-only
// Aurune Official Release Mirror Worker & Cloudflare Pages Function Core
// Mounted at:
//   - Primary Self-Host (China Direct): https://aurune.pages.dev/dl  (via functions/dl/[[path]].js)
//   - Custom Domain / Edge Worker:      https://dl.moyan-aurune.workers.dev (or custom domain)
//
// Strict allowlist: ONLY proxies MoYan-JY/Aurune GitHub Releases and the official portable Python
// builds of astral-sh/python-build-standalone (never an open proxy!).
// Streams response bodies directly with zero memory buffering (safe for 158MB+ installers),
// preserves HTTP 206 Range resume headers, NEVER caches 404s or manifest/sig torn-read windows.

const ALLOWED_REPO = 'MoYan-JY/Aurune';
const SAFE_TAG_RE = /^[A-Za-z0-9._-]{1,64}$/;
const SAFE_FILE_RE = /^[A-Za-z0-9._-]{1,140}$/;
const PYTHON_REPO = 'astral-sh/python-build-standalone';
const PYTHON_TAG_RE = /^20\d{6}$/;
const PYTHON_FILE_RE = /^cpython-3\.\d{1,2}\.\d{1,2}\+(20\d{6})-[a-z0-9_-]{1,60}-install_only_stripped\.tar\.gz$/;

function isManifestOrSig(fileName) {
  const lower = String(fileName || '').toLowerCase();
  return lower.endsWith('.json') || lower.endsWith('.sig') || lower.endsWith('.txt');
}

function safeDecodeSegment(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export function stripBasePath(pathname, basePath = '') {
  const cleanBase = String(basePath || '').replace(/\/+$/, '');
  if (!cleanBase) return pathname || '/';
  if (pathname === cleanBase) return '/';
  if (pathname.startsWith(`${cleanBase}/`)) {
    return pathname.slice(cleanBase.length) || '/';
  }
  return pathname || '/';
}

export function resolveUpstreamUrl(pathname, options = {}) {
  const normalizedPath = stripBasePath(pathname, options.basePath || '');

  // Route 1: /latest/<file> -> platform-isolated <stream>-stable tag (with phased 404 fallbacks)
  const latestMatch = normalizedPath.match(/^\/latest\/([^/]+)$/);
  if (latestMatch) {
    const file = safeDecodeSegment(latestMatch[1]);
    if (!file || !SAFE_FILE_RE.test(file) || file.includes('..')) return null;
    if (/^runtime-catalog\.(?:json|sig)$/.test(file)) {
      return {
        upstreamUrl: `https://github.com/${ALLOWED_REPO}/releases/download/runtime-catalog-stable/${file}`,
        fallbackUrls: [`https://github.com/${ALLOWED_REPO}/releases/latest/download/${file}`],
        fileName: file,
        isLatest: true,
        stream: 'runtime-catalog',
        parallelRaceFallback: false,
      };
    }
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
      stream: stream || null,
      // For win/android phased rollout, race primary (<stream>-stable) & fallback (releases/latest) in parallel
      // so missing <stream>-stable tags add ZERO extra RTT while still preferring <stream>-stable when present!
      parallelRaceFallback: stream === 'win' || stream === 'android',
    };
  }

  // Route 2 (compat alias): /mac/manifest-mac.(json|sig) -> mac-stable with 404 fallback to mac-latest
  const macLatestMatch = normalizedPath.match(/^\/mac\/(manifest-mac\.(?:json|sig))$/);
  if (macLatestMatch) {
    const file = safeDecodeSegment(macLatestMatch[1]);
    if (!file || !SAFE_FILE_RE.test(file) || file.includes('..')) return null;
    const encodedFile = encodeURIComponent(file);
    return {
      upstreamUrl: `https://github.com/${ALLOWED_REPO}/releases/download/mac-stable/${encodedFile}`,
      fallbackUrls: [`https://github.com/${ALLOWED_REPO}/releases/download/mac-latest/${encodedFile}`],
      fileName: file,
      isLatest: true,
      stream: 'mac',
      parallelRaceFallback: false,
    };
  }

  // Route: /runtime/python-standalone/<tag>/<file> -> official portable Python builds.
  // Clients check the SHA-256 from the signed runtime catalog, so these files may be cached.
  const pythonMatch = normalizedPath.match(/^\/runtime\/python-standalone\/([^/]+)\/([^/]+)$/);
  if (pythonMatch) {
    const tag = safeDecodeSegment(pythonMatch[1]);
    const file = safeDecodeSegment(pythonMatch[2]);
    if (!tag || !file || !PYTHON_TAG_RE.test(tag) || PYTHON_FILE_RE.exec(file)?.[1] !== tag) return null;
    return {
      upstreamUrl: `https://github.com/${PYTHON_REPO}/releases/download/${tag}/${encodeURIComponent(file)}`,
      fallbackUrls: [],
      fileName: file,
      isLatest: false,
      stream: null,
      parallelRaceFallback: false,
    };
  }

  // Route 3: /download/<tag>/<file> OR compat alias /mac/<tag>/<file> -> /releases/download/<tag>/<file>
  const tagMatch = normalizedPath.match(/^\/(?:download|mac)\/([^/]+)\/([^/]+)$/);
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
      stream: null,
      parallelRaceFallback: false,
    };
  }

  return null;
}

async function cancelBodyQuietly(resp) {
  try {
    await resp?.body?.cancel?.();
  } catch {
    // ignore
  }
}

export async function handleMirrorRequest(request, options = {}) {
  const url = new URL(request.url);
  const basePath = String(options.basePath || '').replace(/\/+$/, '');
  const mirrorTag = String(options.mirrorHeader || 'cloudflare-edge');
  const routePath = stripBasePath(url.pathname, basePath);
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range, If-None-Match, If-Modified-Since, Cache-Control',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  if (method !== 'GET' && method !== 'HEAD') {
    return Response.json({ ok: false, error: 'Method Not Allowed' }, { status: 405 });
  }

  const publicPrefix = `${url.origin}${basePath}`;
  if (routePath === '/' || routePath === '/health') {
    return Response.json(
      {
        ok: true,
        service: 'aurune-release-mirror',
        mirror: mirrorTag,
        repo: ALLOWED_REPO,
        endpoints: {
          latest: `${publicPrefix}/latest/update-manifest.json`,
          latestMac: `${publicPrefix}/latest/manifest-mac.json`,
          latestAndroid: `${publicPrefix}/latest/manifest-android.json`,
          download: `${publicPrefix}/download/<tag>/<file>`,
          latestRuntimeCatalog: `${publicPrefix}/latest/runtime-catalog.json`,
          pythonRuntime: `${publicPrefix}/runtime/python-standalone/<tag>/<file>`,
        },
      },
      {
        headers: {
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
          'X-Aurune-Mirror': mirrorTag,
        },
      }
    );
  }

  const resolved = resolveUpstreamUrl(routePath);
  if (!resolved) {
    return Response.json({ ok: false, error: 'Not Found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const upstreamHeaders = new Headers({
    'User-Agent': 'Aurune-Release-Mirror/3.3.6',
    Accept: '*/*',
  });
  for (const h of ['Range', 'If-None-Match', 'If-Modified-Since']) {
    const val = request.headers.get(h);
    if (val) upstreamHeaders.set(h, val);
  }

  const manifestLike = isManifestOrSig(resolved.fileName);
  const hasRange = request.headers.has('Range');
  // Security & consistency rule:
  // - NEVER cache .json/.sig/.txt at the edge (eliminates 60s manifest-vs-sig Ed25519 torn-read window!)
  // - NEVER cache 404 responses (cacheTtlByStatus['404'] = 0 prevents 30s negative-cache lock during uploads!)
  // - ONLY cache immutable versioned binary artifacts (/download/<tag>/<binary>) for 24h.
  const canEdgeCacheBinary = !manifestLike && !resolved.isLatest && !hasRange;
  const edgeTtlSec = canEdgeCacheBinary ? 86400 : 0;

  const t0 = Date.now();
  try {
    const fetchOpts = {
      method,
      headers: upstreamHeaders,
      redirect: 'follow',
      cf: {
        cacheEverything: canEdgeCacheBinary,
        cacheTtlByStatus: {
          '200-299': edgeTtlSec,
          '404': 0,
          '500-599': 0,
        },
      },
    };

    let upstreamResp;
    const fallbacks = resolved.fallbackUrls ?? [];
    if (resolved.parallelRaceFallback && manifestLike && fallbacks.length === 1) {
      // Zero-extra-RTT phased-rollout lookup: query <stream>-stable & /releases/latest/download in parallel;
      // ALWAYS prefer <stream>-stable when it succeeds, while bounding <stream>-stable with a 2.5s timeout
      // so a hung unused tag can NEVER stall a healthy /releases/latest/download response!
      const primaryTimeoutMs =
        typeof options.parallelPrimaryTimeoutMs === 'number' && options.parallelPrimaryTimeoutMs > 0
          ? options.parallelPrimaryTimeoutMs
          : 2500;
      const primaryAbort = new AbortController();
      const primaryTimer = setTimeout(() => primaryAbort.abort(), primaryTimeoutMs);
      const [primaryRes, fallbackRes] = await Promise.all([
        fetch(resolved.upstreamUrl, { ...fetchOpts, signal: primaryAbort.signal })
          .catch(() => null)
          .finally(() => clearTimeout(primaryTimer)),
        fetch(fallbacks[0], fetchOpts).catch(() => null),
      ]);
      if (primaryRes && primaryRes.ok) {
        await cancelBodyQuietly(fallbackRes);
        upstreamResp = primaryRes;
      } else if (fallbackRes && fallbackRes.ok) {
        await cancelBodyQuietly(primaryRes);
        upstreamResp = fallbackRes;
      } else if (primaryRes && primaryRes.status !== 404) {
        await cancelBodyQuietly(fallbackRes);
        upstreamResp = primaryRes;
      } else if (fallbackRes) {
        await cancelBodyQuietly(primaryRes);
        upstreamResp = fallbackRes;
      } else if (primaryRes) {
        upstreamResp = primaryRes;
      } else {
        throw new Error('All upstream GitHub Release fetches failed');
      }
    } else {
      upstreamResp = await fetch(resolved.upstreamUrl, fetchOpts);
      // Sequential fallback chain (e.g. mac-stable -> mac-latest -> legacy latest)
      for (const fallbackUrl of fallbacks) {
        if (upstreamResp.status !== 404) break;
        await cancelBodyQuietly(upstreamResp);
        upstreamResp = await fetch(fallbackUrl, fetchOpts);
      }
    }

    const outHeaders = new Headers();
    const hasUpstreamEncoding = Boolean(upstreamResp.headers.get('Content-Encoding'));
    for (const h of [
      'Content-Type',
      'Content-Length',
      'Content-Range',
      'Accept-Ranges',
      'ETag',
      'Last-Modified',
      'Content-Disposition',
    ]) {
      if (h === 'Content-Length' && hasUpstreamEncoding) continue;
      const val = upstreamResp.headers.get(h);
      if (val) outHeaders.set(h, val);
    }
    if (!outHeaders.has('Accept-Ranges')) {
      outHeaders.set('Accept-Ranges', 'bytes');
    }
    if (upstreamResp.status >= 400 || manifestLike) {
      outHeaders.set('Cache-Control', 'no-store');
    } else if (resolved.isLatest) {
      outHeaders.set('Cache-Control', 'public, max-age=300, s-maxage=300');
    } else {
      outHeaders.set('Cache-Control', 'public, max-age=86400, s-maxage=86400, immutable');
    }
    outHeaders.set('Access-Control-Allow-Origin', '*');
    outHeaders.set('X-Aurune-Mirror', mirrorTag);

    console.log(
      JSON.stringify({
        event: 'mirror_fetch',
        mirror: mirrorTag,
        path: routePath,
        status: upstreamResp.status,
        range: request.headers.get('Range') || null,
        durationMs: Date.now() - t0,
      })
    );

    const nullBodyStatus =
      method === 'HEAD' || upstreamResp.status === 204 || upstreamResp.status === 205 || upstreamResp.status === 304;
    if (nullBodyStatus) {
      await cancelBodyQuietly(upstreamResp);
    }
    return new Response(nullBodyStatus ? null : upstreamResp.body, {
      status: upstreamResp.status,
      statusText: upstreamResp.statusText,
      headers: outHeaders,
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'mirror_error',
        mirror: mirrorTag,
        path: routePath,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - t0,
      })
    );
    return Response.json(
      { ok: false, error: 'Upstream GitHub Release unreachable' },
      { status: 502, headers: { 'Cache-Control': 'no-store', 'X-Aurune-Mirror': mirrorTag } }
    );
  }
}

export default {
  async fetch(request) {
    return handleMirrorRequest(request, { mirrorHeader: 'cloudflare-edge' });
  },
};
