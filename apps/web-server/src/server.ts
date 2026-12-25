// SPDX-License-Identifier: GPL-3.0-only

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import {
  APP_VERSION,
  type ProviderAccountStatus,
  type ProviderId,
} from '@meloharbor/shared';
import {
  NeteaseMusicProvider,
  KugouMusicProvider,
  QQMusicProvider,
  QishuiMusicProvider,
  type MusicProvider,
  type ProviderCredential,
} from '@meloharbor/providers';
import {
  DEFAULT_ALLOWED_STREAM_SUFFIXES,
  EncryptedCookieBox,
  isOriginAllowed,
  SlidingWindowRateLimiter,
  validateExternalProxyUrl,
} from './proxy-guard.js';

export interface WebServerConfig {
  port: number;
  host: string;
  corsAllowedOrigins: string[];
  cookieSecret: string;
  staticDir: string | null;
  rateLimitPerMin: number;
}

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.lrc': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

async function readJsonBody(req: http.IncomingMessage, maxBytes = 256 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new Error('Payload too large');
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

/** How long the music platform may take to start answering. Playback itself is not time-limited. */
const UPSTREAM_CONNECT_TIMEOUT_MS = 25_000;

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

function sanitizeStreamContentType(raw: string | null): string {
  const base = (raw || '').split(';')[0].trim().toLowerCase();
  if (
    base.startsWith('audio/') ||
    base === 'video/mp4' ||
    base === 'application/ogg' ||
    base === 'application/octet-stream'
  ) {
    return base;
  }
  return 'application/octet-stream';
}

function writeJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>
): void {
  const data = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(data.length),
    'Cache-Control': 'no-store',
    ...(extraHeaders ?? {}),
  });
  res.end(data);
}

export function createAuruneWebServer(config: WebServerConfig): http.Server {
  const rateLimiter = new SlidingWindowRateLimiter(config.rateLimitPerMin, 60_000);
  const cookieBox = new EncryptedCookieBox(config.cookieSecret);

  const providers = new Map<ProviderId, MusicProvider>([
    ['netease', new NeteaseMusicProvider()],
    ['kugou', new KugouMusicProvider()],
    ['qq', new QQMusicProvider()],
    ['qishui', new QishuiMusicProvider()],
  ]);

  const toCredential = (provider: ProviderId, cookieHeader: string | undefined): ProviderCredential | null =>
    cookieHeader
      ? { provider, cookieHeader, updatedAt: new Date().toISOString() }
      : null;

  const getSessionCookies = (req: http.IncomingMessage): Record<string, string> => {
    const raw = parseCookies(req.headers.cookie)['aurune_gw_session'];
    return cookieBox.open<Record<string, string>>(raw) ?? {};
  };

  const applyCorsHeaders = (req: http.IncomingMessage, res: http.ServerResponse): boolean => {
    const origin = req.headers.origin;
    if (!origin) return true;
    if (isOriginAllowed(origin, config.corsAllowedOrigins)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
      return true;
    }
    return false;
  };

  return http.createServer(async (req, res) => {
    try {
      const remoteAddr = req.socket.remoteAddress || 'unknown';
      const isTrustedLocalProxy =
        remoteAddr === '127.0.0.1' || remoteAddr === '::1' || remoteAddr === '::ffff:127.0.0.1';
      const clientIp =
        (isTrustedLocalProxy
          ? (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim()
          : undefined) || remoteAddr;
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const pathname = urlObj.pathname;

      const corsAllowed = applyCorsHeaders(req, res);
      if (req.method === 'OPTIONS') {
        res.writeHead(corsAllowed ? 204 : 403);
        res.end();
        return;
      }

      if (pathname.startsWith('/api/')) {
        if (req.headers.origin && !corsAllowed) {
          writeJson(res, 403, { error: 'Origin not allowed by CORS policy' });
          return;
        }
        const rate = rateLimiter.check(clientIp);
        if (!rate.allowed) {
          writeJson(
            res,
            429,
            { error: '请求过于频繁，请稍后重试' },
            { 'Retry-After': String(rate.retryAfterSec) }
          );
          return;
        }

        // 1. Health endpoint (auto-probed by Aurune Web UI)
        if (pathname === '/api/health' && req.method === 'GET') {
          writeJson(res, 200, {
            ok: true,
            service: 'aurune-web-server',
            version: APP_VERSION,
            providers: ['netease', 'kugou', 'qq', 'qishui'],
            timestamp: new Date().toISOString(),
          });
          return;
        }

        // 2. Provider account statuses (reads per-user AES-GCM encrypted HttpOnly cookie)
        if (pathname === '/api/providers/accounts' && req.method === 'GET') {
          const session = getSessionCookies(req);
          const list: ProviderAccountStatus[] = [];
          for (const [pid, prov] of providers.entries()) {
            const cookie = session[pid] ?? null;
            if (!cookie) {
              list.push({
                provider: pid,
                loggedIn: false,
                accountEpoch: 0,
                userId: null,
                nickname: null,
                avatarUrl: null,
                isVip: false,
                vipLevel: 0,
                vipLabel: null,
                expiresAt: null,
                lastCheckedAt: new Date().toISOString(),
                lastError: null,
                desktopCapabilityNote: '伴生网关已就绪，可通过浏览器登录态同步歌单',
              });
              continue;
            }
            try {
              const st = await prov.checkAccount(toCredential(pid, cookie), 1);
              list.push(st);
            } catch (err) {
              list.push({
                provider: pid,
                loggedIn: false,
                accountEpoch: 0,
                userId: null,
                nickname: null,
                avatarUrl: null,
                isVip: false,
                vipLevel: 0,
                vipLabel: null,
                expiresAt: null,
                lastCheckedAt: new Date().toISOString(),
                lastError: err instanceof Error ? err.message : String(err),
                desktopCapabilityNote: '伴生网关会话检查失败',
              });
            }
          }
          writeJson(res, 200, list);
          return;
        }

        // 3. Cross-platform search via @meloharbor/providers
        if (pathname === '/api/providers/search' && req.method === 'GET') {
          const q = (urlObj.searchParams.get('q') || '').trim();
          if (!q) {
            writeJson(res, 200, []);
            return;
          }
          const session = getSessionCookies(req);
          const requested = (urlObj.searchParams.get('providers') || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean) as ProviderId[];
          const targets = requested.length > 0 ? requested : (['netease', 'kugou', 'qq', 'qishui'] as ProviderId[]);
          const results = await Promise.all(
            targets.map(async (pid) => {
              const prov = providers.get(pid);
              if (!prov) return [];
              try {
                return await prov.searchTracks(q, toCredential(pid, session[pid]), 12);
              } catch {
                return [];
              }
            })
          );
          writeJson(res, 200, results.flat());
          return;
        }

        // 3b. Hybrid Daily Recommendations online candidate fetcher (per-user session cookies, bounded 4.5s)
        if (pathname === '/api/providers/daily' && req.method === 'GET') {
          const session = getSessionCookies(req);
          const providerTagMap: Record<string, string> = {
            netease: '网易云',
            kugou: '酷狗',
            qq: 'QQ 音乐',
            qishui: '汽水音乐',
          };
          const hitsNested = await Promise.all(
            Array.from(providers.entries()).map(async ([pid, prov]) => {
              const cookie = session[pid];
              if (!cookie || typeof prov.fetchDailyRecommendations !== 'function') return [];
              let timer: ReturnType<typeof setTimeout> | null = null;
              try {
                const hits = await Promise.race([
                  prov.fetchDailyRecommendations(toCredential(pid, cookie)!, 16),
                  new Promise<Array<{ track: unknown; reasonText?: string | null }>>((resolve) => {
                    timer = setTimeout(() => resolve([]), 4_500);
                  }),
                ]);
                return hits.map((h) => ({
                  track: h.track,
                  reasonText: h.reasonText ?? null,
                  reasonKind: 'provider_daily' as const,
                  sourceTag: providerTagMap[pid] || prov.displayName,
                }));
              } catch {
                return [];
              } finally {
                if (timer) clearTimeout(timer);
              }
            })
          );
          writeJson(res, 200, { candidates: hitsNested.flat() });
          return;
        }

        // 4. Guarded media stream proxy with SSRF + domain allowlist + HTTP Range 206 passthrough
        if (pathname === '/api/providers/stream' && req.method === 'GET') {
          const providerId = urlObj.searchParams.get('provider') as ProviderId | null;
          const nativeId = (urlObj.searchParams.get('id') || '').trim();
          const prov = providerId ? providers.get(providerId) : undefined;
          if (!prov || !nativeId) {
            writeJson(res, 400, { error: '缺少 provider 或 id 参数' });
            return;
          }
          const session = getSessionCookies(req);
          const resolved = await prov.resolveStream(nativeId, toCredential(providerId!, session[providerId!]));
          if (!resolved.url) {
            writeJson(res, 404, { error: resolved.reason || '未获取到可播放音源地址' });
            return;
          }
          const guard = validateExternalProxyUrl(resolved.url, {
            allowedHostSuffixes: DEFAULT_ALLOWED_STREAM_SUFFIXES,
          });
          if (!guard.ok || !guard.url) {
            writeJson(res, 403, { error: guard.reason || '目标音源域名未通过安全白名单校验' });
            return;
          }

          if (res.destroyed) return; // Listener left while the stream URL was being resolved
          const abortCtrl = new AbortController();
          const onClientClose = () => abortCtrl.abort();
          res.once('close', onClientClose);
          let connectTimedOut = false;
          const timeoutId = setTimeout(() => {
            connectTimedOut = true;
            abortCtrl.abort();
          }, UPSTREAM_CONNECT_TIMEOUT_MS);
          try {
            let currentUrl = guard.url;
            let currentHeaders: Record<string, string> = {
              ...(resolved.headers ?? {}),
              ...(req.headers.range ? { Range: String(req.headers.range) } : {}),
            };
            let upstream: Response | null = null;
            for (let hop = 0; hop <= 5; hop++) {
              const resp = await fetch(currentUrl.toString(), {
                headers: currentHeaders,
                redirect: 'manual',
                signal: abortCtrl.signal,
              });
              if (resp.status >= 300 && resp.status < 400) {
                const loc = resp.headers.get('location');
                if (!loc || hop === 5) {
                  void resp.body?.cancel().catch(() => {});
                  writeJson(res, 502, { error: '媒体流重定向次数超限或缺少目标地址' });
                  return;
                }
                const nextResolved = new URL(loc, currentUrl).toString();
                const nextGuard = validateExternalProxyUrl(nextResolved, {
                  allowedHostSuffixes: DEFAULT_ALLOWED_STREAM_SUFFIXES,
                });
                if (!nextGuard.ok || !nextGuard.url) {
                  void resp.body?.cancel().catch(() => {});
                  writeJson(res, 403, { error: nextGuard.reason || '重定向目标域名未通过安全白名单校验' });
                  return;
                }
                if (currentUrl.protocol === 'https:' && nextGuard.url.protocol === 'http:') {
                  void resp.body?.cancel().catch(() => {});
                  writeJson(res, 403, { error: '安全拦截：禁止媒体流从 HTTPS 降级重定向至 HTTP' });
                  return;
                }
                if (nextGuard.url.origin !== currentUrl.origin) {
                  const stripped: Record<string, string> = {};
                  for (const [hk, hv] of Object.entries(currentHeaders)) {
                    const low = hk.toLowerCase();
                    if (low === 'cookie' || low === 'authorization' || low === 'referer') continue;
                    stripped[hk] = hv;
                  }
                  currentHeaders = stripped;
                }
                void resp.body?.cancel().catch(() => {});
                currentUrl = nextGuard.url;
                continue;
              }
              upstream = resp;
              break;
            }
            clearTimeout(timeoutId);
            if (!upstream) {
              writeJson(res, 502, { error: '上游媒体流不可用' });
              return;
            }
            const passHeaders: Record<string, string> = {
              'Content-Type': sanitizeStreamContentType(upstream.headers.get('content-type')),
              'Accept-Ranges': 'bytes',
              'X-Content-Type-Options': 'nosniff',
            };
            for (const h of ['content-length', 'content-range']) {
              const v = upstream.headers.get(h);
              if (v) passHeaders[h] = v;
            }
            res.writeHead(upstream.status, passHeaders);
            if (upstream.body) {
              // pipeline() waits for slow clients instead of buffering, and cleans up both ends on disconnect
              await pipeline(Readable.fromWeb(upstream.body as NodeWebReadableStream<Uint8Array>), res);
            } else {
              res.end();
            }
          } catch (err) {
            if (!connectTimedOut || res.headersSent) throw err;
            writeJson(res, 504, { error: '上游媒体流响应超时' });
          } finally {
            clearTimeout(timeoutId);
            res.off('close', onClientClose);
          }
          return;
        }

        // 5. Save per-user provider cookie into AES-256-GCM HttpOnly session cookie (never persisted to disk!)
        if (pathname === '/api/providers/session' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const pid = String(body.provider || '') as ProviderId;
          const cookie = String(body.cookie || '');
          if (!providers.has(pid)) {
            writeJson(res, 400, { error: '不支持的平台标识' });
            return;
          }
          const session = getSessionCookies(req);
          if (cookie.trim()) session[pid] = cookie.trim();
          else delete session[pid];
          const sealed = cookieBox.seal(session);
          const isHttps =
            Boolean((req.socket as { encrypted?: boolean }).encrypted) ||
            (isTrustedLocalProxy && req.headers['x-forwarded-proto'] === 'https');
          const secureFlag = isHttps ? '; Secure' : '';
          res.setHeader(
            'Set-Cookie',
            `aurune_gw_session=${encodeURIComponent(sealed)}; HttpOnly; SameSite=Lax; Path=/${secureFlag}`
          );
          writeJson(res, 200, { ok: true, provider: pid });
          return;
        }

        writeJson(res, 404, { error: 'API 端点不存在' });
        return;
      }

      // Optional static hosting of dist-web/ when STATIC_DIR is configured
      if (config.staticDir && (req.method === 'GET' || req.method === 'HEAD')) {
        let decodedPath: string;
        try {
          decodedPath = decodeURIComponent(pathname);
        } catch {
          res.writeHead(400);
          res.end('Bad Request');
          return;
        }
        if (decodedPath.includes('\0') || decodedPath.includes('\\')) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        const rootDir = path.resolve(config.staticDir);
        const relPath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
        let targetFile = path.resolve(rootDir, relPath);
        if (targetFile !== rootDir && !targetFile.startsWith(rootDir + path.sep)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
          targetFile = path.resolve(rootDir, 'index.html');
        }
        if (fs.existsSync(targetFile)) {
          const ext = path.extname(targetFile).toLowerCase();
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
            'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
            ...(ext === '.svg' ? { 'Content-Security-Policy': "default-src 'none'; sandbox" } : {}),
          });
          if (req.method === 'HEAD') {
            res.end();
          } else {
            await pipeline(fs.createReadStream(targetFile), res);
          }
          return;
        }
      }

      writeJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      if (res.headersSent || res.destroyed) {
        // Too late for an error page (e.g. the listener closed the tab mid-song): just drop this connection
        res.destroy();
        return;
      }
      writeJson(res, 500, { error: err instanceof Error ? err.message : 'Internal Server Error' });
    }
  });
}

// Direct CLI execution entry point
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  const port = Number(process.env.PORT || 4290);
  const host = process.env.HOST || '0.0.0.0';
  const corsRaw = process.env.CORS_ALLOWED_ORIGINS || 'http://127.0.0.1:5180,http://localhost:5180,http://127.0.0.1:4173,http://localhost:4173';
  const corsAllowedOrigins = corsRaw.split(',').map((s) => s.trim()).filter(Boolean);
  if (process.env.COOKIE_SECRET === 'change-me-to-a-32-char-random-secret') {
    console.error(
      '[aurune-web-server] COOKIE_SECRET is still the published example value, so session cookies could be forged. ' +
        'Generate your own, for example with: openssl rand -hex 32'
    );
    process.exit(1);
  }
  const cookieSecret = process.env.COOKIE_SECRET || crypto.randomBytes(32).toString('hex');
  const staticDir = process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : null;
  const rateLimitPerMin = Number(process.env.RATE_LIMIT_PER_MIN || 120);

  const server = createAuruneWebServer({
    port,
    host,
    corsAllowedOrigins,
    cookieSecret,
    staticDir,
    rateLimitPerMin,
  });

  server.listen(port, host, () => {
    console.log(`[aurune-web-server] Listening on http://${host}:${port} (staticDir=${staticDir || 'disabled'})`);
  });
}
