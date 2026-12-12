// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { SUPPORTED_AUDIO_EXTENSIONS } from '@meloharbor/shared';

const MIME_MAP: Record<string, string> = {
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.wma': 'audio/x-ms-wma',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.ape': 'audio/x-ape',
  '.alac': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.lrc': 'text/plain; charset=utf-8',
};

export const ALLOWED_MEDIA_EXTENSIONS = new Set<string>(Object.keys(MIME_MAP));

export function isAllowedMediaExtension(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return ext.length > 1 && ALLOWED_MEDIA_EXTENSIONS.has(ext);
}

export interface LocalProtocolPolicy {
  capabilityToken: string;
  /** Explicit allowlisted files (NFC-normalized; lowercase folded on win32 only) */
  allowedFiles: Set<string>;
  /** Explicit allowlisted directories (NFC-normalized with trailing sep; lowercase folded on win32 only) */
  allowedRoots: Set<string>;
  /** Target platform semantics (defaults to current runtime process.platform) */
  platform?: NodeJS.Platform;
}

function normalizePolicyPath(inputPath: string, platform: NodeJS.Platform = process.platform): string {
  const nfc = inputPath.normalize('NFC');
  return platform === 'win32' ? nfc.toLowerCase() : nfc;
}

function tryRealpath(targetPath: string): string | null {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return null;
  }
}

/**
 * Blocks broad system roots and user home directories from ever being added to `allowedRoots`
 * (SEC-MAC-4: prevents dragging `/`, `~`, `/Users`, `/System`, `/Library`, or `C:\` to expose the whole disk).
 */
export function isForbiddenRootDirectory(
  dirPath: string,
  options?: { platform?: NodeJS.Platform; homeDir?: string }
): boolean {
  const plat = options?.platform ?? process.platform;
  const raw = String(dirPath ?? '').trim();
  if (!raw || raw === '~' || raw === '~/' || raw === '~\\') return true;

  const isPosixStyle = plat !== 'win32' || raw.startsWith('/');
  if (isPosixStyle) {
    const cleaned = raw.normalize('NFC').replace(/\/+$/, '') || '/';
    const home = (options?.homeDir ?? os.homedir()).normalize('NFC').replace(/\/+$/, '');
    const forbiddenPosix = new Set([
      '/',
      '/users',
      '/system',
      '/library',
      '/applications',
      '/volumes',
      '/private',
      '/private/var',
      '/private/etc',
      '/etc',
      '/var',
      '/usr',
      '/bin',
      '/sbin',
      '/opt',
      '/home',
      '/root',
    ]);
    if (forbiddenPosix.has(cleaned.toLowerCase())) return true;
    if (home && cleaned === home) return true;
    // Also reject immediate /Users/<name> home folder root on macOS
    if (/^\/Users\/[^/]+$/i.test(cleaned)) return true;
    return false;
  }

  // Windows root checks
  const resolved = path.win32.resolve(raw).replace(/[\\/]+$/, '');
  if (/^[a-zA-Z]:$/.test(resolved)) return true; // Drive root e.g. C:\
  const lower = resolved.toLowerCase();
  const winHome = path.win32.resolve(options?.homeDir ?? os.homedir()).replace(/[\\/]+$/, '').toLowerCase();
  if (lower === winHome) return true;
  if (
    /^[a-z]:\\(users|windows|program files|program files \(x86\)|programdata)$/i.test(resolved) ||
    /^[a-z]:\\users\\[^\\]+$/i.test(resolved)
  ) {
    return true;
  }
  return false;
}

export function createLocalProtocolPolicy(
  initialRoots: string[] = [],
  platform: NodeJS.Platform = process.platform
): LocalProtocolPolicy {
  const token = crypto.randomBytes(24).toString('hex');
  const policy: LocalProtocolPolicy = {
    capabilityToken: token,
    allowedFiles: new Set(),
    allowedRoots: new Set(),
    platform,
  };
  for (const root of initialRoots) {
    allowRootDirectory(policy, root);
  }
  return policy;
}

function addResolvedFileKey(policy: LocalProtocolPolicy, filePath: string): void {
  const plat = policy.platform ?? process.platform;
  const normalized = normalizePolicyPath(filePath, plat);
  policy.allowedFiles.add(normalized);
}

function addResolvedRootKey(policy: LocalProtocolPolicy, dirPath: string): void {
  const plat = policy.platform ?? process.platform;
  const sep = plat === 'win32' ? '\\' : '/';
  const clean = dirPath.endsWith(sep) || dirPath.endsWith(path.sep) ? dirPath : `${dirPath}${path.sep}`;
  policy.allowedRoots.add(normalizePolicyPath(clean, plat));
}

export function allowLocalFile(policy: LocalProtocolPolicy, filePath: string): void {
  if (!filePath || typeof filePath !== 'string') return;
  const resolved = path.resolve(filePath);
  addResolvedFileKey(policy, resolved);
  // Register realpath alongside logical path so macOS symlinks (/tmp -> /private/tmp, /var -> /private/var) never 403
  const real = tryRealpath(resolved);
  if (real && real !== resolved) {
    addResolvedFileKey(policy, real);
  }
}

export function allowRootDirectory(policy: LocalProtocolPolicy, dirPath: string): boolean {
  if (!dirPath || typeof dirPath !== 'string') return false;
  if (isForbiddenRootDirectory(dirPath, { platform: policy.platform ?? process.platform })) {
    return false;
  }
  const resolved = path.resolve(dirPath);
  if (isForbiddenRootDirectory(resolved, { platform: policy.platform ?? process.platform })) {
    return false;
  }
  addResolvedRootKey(policy, resolved);
  // Sync realpath registration for macOS /var -> /private/var and /tmp -> /private/tmp symlinks
  const real = tryRealpath(resolved);
  if (real && real !== resolved && !isForbiddenRootDirectory(real, { platform: policy.platform ?? process.platform })) {
    addResolvedRootKey(policy, real);
  }
  return true;
}

/**
 * Main-process-only validator & authorizer for drag-and-drop (`webUtils.getPathForFile`) and `open-file` paths.
 * Enforces v2.5.1 least-privilege boundary:
 * - Rejects forbidden system/home roots (`/`, `~`, `/Users`, `/System`, `/Library`, drive roots)
 * - Authorizes ONLY safe subdirectories or audio files matching SUPPORTED_AUDIO_EXTENSIONS
 */
export function authorizeDroppedOrOpenedPaths(
  policy: LocalProtocolPolicy,
  rawPaths: string[],
  options?: { maxItems?: number }
): { acceptedPaths: string[]; rejectedPaths: string[] } {
  const maxItems = Math.max(1, Math.min(500, options?.maxItems ?? 200));
  const acceptedPaths: string[] = [];
  const rejectedPaths: string[] = [];
  const seen = new Set<string>();
  const plat = policy.platform ?? process.platform;

  for (const raw of rawPaths.slice(0, maxItems)) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed || trimmed.includes('\0') || /(^|[\\/])\.\.([\\/]|$)/.test(trimmed)) {
      rejectedPaths.push(trimmed);
      continue;
    }
    const resolved = path.resolve(trimmed);
    const key = normalizePolicyPath(resolved, plat);
    if (seen.has(key)) continue;
    seen.add(key);

    if (!fs.existsSync(resolved)) {
      rejectedPaths.push(trimmed);
      continue;
    }
    try {
      const real = fs.realpathSync(resolved);
      const stat = fs.statSync(real);
      if (stat.isDirectory()) {
        if (
          isForbiddenRootDirectory(resolved, { platform: plat }) ||
          isForbiddenRootDirectory(real, { platform: plat })
        ) {
          rejectedPaths.push(trimmed);
          continue;
        }
        allowRootDirectory(policy, resolved);
        acceptedPaths.push(resolved);
      } else if (stat.isFile()) {
        const ext = path.extname(real).toLowerCase();
        if (!SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
          rejectedPaths.push(trimmed);
          continue;
        }
        allowLocalFile(policy, resolved);
        acceptedPaths.push(resolved);
      } else {
        rejectedPaths.push(trimmed);
      }
    } catch {
      rejectedPaths.push(trimmed);
    }
  }

  return { acceptedPaths, rejectedPaths };
}

export function buildLocalMediaUrl(filePath: string, capabilityToken: string): string {
  const resolved = path.resolve(filePath);
  const encodedPath = Buffer.from(resolved, 'utf8').toString('base64url');
  return `meloharbor-local://media/file?p=${encodedPath}&token=${encodeURIComponent(capabilityToken)}`;
}

function timingSafeTokenMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function validateRequestedPath(
  policy: LocalProtocolPolicy,
  rawPath: string
): { ok: true; resolvedPath: string } | { ok: false; status: number; reason: string } {
  const plat = policy.platform ?? process.platform;
  if (!rawPath || rawPath.includes('\0')) {
    return { ok: false, status: 403, reason: 'Invalid or null-byte path' };
  }
  // Reject explicit traversal segments or Windows UNC/device paths
  if (rawPath.startsWith('\\\\') || rawPath.startsWith('//') || /(^|[\\/])\.\.([\\/]|$)/.test(rawPath)) {
    return { ok: false, status: 403, reason: 'Path traversal or UNC path denied' };
  }
  // NTFS Alternate Data Stream colon guard applies strictly on Windows (POSIX Finder allows `:` in filenames)
  if (plat === 'win32') {
    const colonIdx = rawPath.indexOf(':', 2);
    if (colonIdx !== -1 || rawPath.startsWith(':')) {
      return { ok: false, status: 403, reason: 'Alternate data stream or invalid colon denied' };
    }
  }

  const resolved = path.resolve(rawPath);
  // Enforce strict media-only extension allowlist even inside allowlisted directories
  if (!isAllowedMediaExtension(resolved)) {
    return { ok: false, status: 403, reason: 'File extension not permitted by media protocol' };
  }
  const normalized = normalizePolicyPath(resolved, plat);

  const isMatched = (candidateKey: string): boolean => {
    if (policy.allowedFiles.has(candidateKey)) return true;
    for (const root of policy.allowedRoots) {
      if (candidateKey.startsWith(root)) return true;
    }
    return false;
  };

  // Verify the resolved path matches either an explicitly allowed file or lies inside an allowed root
  let permitted = isMatched(normalized);

  // Also check realpath if the path traverses a macOS OS-level symlink like /tmp -> /private/tmp
  let cachedReal: string | null = null;
  if (fs.existsSync(resolved)) {
    try {
      cachedReal = fs.realpathSync(resolved);
    } catch {
      return { ok: false, status: 403, reason: 'Failed to verify real path' };
    }
    if (!permitted && cachedReal) {
      permitted = isMatched(normalizePolicyPath(cachedReal, plat));
    }
  }

  if (!permitted) {
    return { ok: false, status: 403, reason: 'Path is not in capability allowlist' };
  }

  // Symlink / realpath escape check
  if (cachedReal) {
    if (!isAllowedMediaExtension(cachedReal)) {
      return { ok: false, status: 403, reason: 'Symlink target extension not permitted' };
    }
    const realKey = normalizePolicyPath(cachedReal, plat);
    const realPermitted = isMatched(realKey) || policy.allowedFiles.has(normalized);
    if (!realPermitted) {
      return { ok: false, status: 403, reason: 'Symlink target outside allowlist' };
    }
  }

  return { ok: true, resolvedPath: resolved };
}

/**
 * Main-process-only helper that issues a capability-signed `meloharbor-local://` URL ONLY
 * when the target file is ALREADY authorized inside `policy` (never delegates authorization to renderer).
 */
export function resolveAuthorizedLocalMediaUrl(
  policy: LocalProtocolPolicy,
  filePath: string
): { ok: true; url: string } | { ok: false; reason: string } {
  const check = validateRequestedPath(policy, filePath);
  if (!check.ok) {
    return { ok: false, reason: check.reason };
  }
  return { ok: true, url: buildLocalMediaUrl(check.resolvedPath, policy.capabilityToken) };
}

export function parseByteRange(
  rangeHeader: string,
  fileSize: number
): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;

  const [, startStr, endStr] = match;
  if (startStr === '' && endStr === '') return null;

  if (startStr === '') {
    // Suffix range: bytes=-500
    const suffix = Number(endStr);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    const start = Math.max(0, fileSize - suffix);
    const end = fileSize - 1;
    return start <= end ? { start, end } : null;
  }

  const start = Number(startStr);
  const end = endStr === '' ? fileSize - 1 : Math.min(fileSize - 1, Number(endStr));
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || start > end) {
    return null;
  }
  return { start, end };
}

export function handleLocalProtocolRequest(
  request: Request,
  policy: LocalProtocolPolicy
): Response {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return new Response('Malformed URL', { status: 400 });
  }

  if (url.protocol !== 'meloharbor-local:') {
    return new Response('Invalid protocol', { status: 403 });
  }

  const token =
    url.searchParams.get('token') ??
    request.headers.get('x-meloharbor-token') ??
    '';

  if (!token || !timingSafeTokenMatch(policy.capabilityToken, token)) {
    return new Response('Forbidden: invalid capability token', { status: 403 });
  }

  // Decode file path from base64url query param `p` (or fallback raw `path` for explicit tests)
  let rawPath = '';
  const b64 = url.searchParams.get('p');
  if (b64) {
    try {
      rawPath = Buffer.from(b64, 'base64url').toString('utf8');
    } catch {
      return new Response('Bad encoded path', { status: 400 });
    }
  } else {
    const rawParam = url.searchParams.get('path');
    if (rawParam !== null) {
      rawPath = rawParam;
    } else {
      try {
        rawPath = decodeURIComponent(url.pathname);
      } catch {
        return new Response('Bad encoded path', { status: 400 });
      }
    }
  }

  const check = validateRequestedPath(policy, rawPath);
  if (!check.ok) {
    return new Response(`Forbidden: ${check.reason}`, { status: check.status });
  }

  const filePath = check.resolvedPath;
  if (!fs.existsSync(filePath)) {
    return new Response('Not Found', { status: 404 });
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return new Response('Forbidden: not a file', { status: 403 });
    }
  } catch {
    return new Response('Not Found', { status: 404 });
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_MAP[ext] ?? 'application/octet-stream';
  const fileSize = stat.size;
  const rangeHeader = request.headers.get('range');

  if (rangeHeader) {
    const parsed = parseByteRange(rangeHeader, fileSize);
    if (!parsed) {
      return new Response('Range Not Satisfiable', {
        status: 416,
        headers: {
          'Content-Range': `bytes */${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
        },
      });
    }

    const { start, end } = parsed;
    const chunkSize = end - start + 1;
    const nodeStream = fs.createReadStream(filePath, { start, end });
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;

    return new Response(webStream, {
      status: 206,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(chunkSize),
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        ...(ext === '.svg' ? { 'Content-Security-Policy': "default-src 'none'; sandbox" } : {}),
      },
    });
  }

  const nodeStream = fs.createReadStream(filePath);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream;
  return new Response(webStream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(fileSize),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      ...(ext === '.svg' ? { 'Content-Security-Policy': "default-src 'none'; sandbox" } : {}),
    },
  });
}
