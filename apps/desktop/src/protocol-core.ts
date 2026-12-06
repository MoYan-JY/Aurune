// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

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
  /** Explicit allowlisted files (resolved lowercase paths) */
  allowedFiles: Set<string>;
  /** Explicit allowlisted directories (resolved lowercase paths with trailing sep) */
  allowedRoots: Set<string>;
}

export function createLocalProtocolPolicy(initialRoots: string[] = []): LocalProtocolPolicy {
  const token = crypto.randomBytes(24).toString('hex');
  const policy: LocalProtocolPolicy = {
    capabilityToken: token,
    allowedFiles: new Set(),
    allowedRoots: new Set(),
  };
  for (const root of initialRoots) {
    allowRootDirectory(policy, root);
  }
  return policy;
}

export function allowLocalFile(policy: LocalProtocolPolicy, filePath: string): void {
  const resolved = path.resolve(filePath);
  policy.allowedFiles.add(resolved.toLowerCase());
}

export function allowRootDirectory(policy: LocalProtocolPolicy, dirPath: string): void {
  const resolved = path.resolve(dirPath);
  const withSep = resolved.endsWith(path.sep) ? resolved : `${resolved}${path.sep}`;
  policy.allowedRoots.add(withSep.toLowerCase());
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
  if (!rawPath || rawPath.includes('\0')) {
    return { ok: false, status: 403, reason: 'Invalid or null-byte path' };
  }
  // Reject explicit traversal segments, Windows UNC/device paths, or NTFS Alternate Data Streams
  if (rawPath.startsWith('\\\\') || rawPath.startsWith('//') || /(^|[\\/])\.\.([\\/]|$)/.test(rawPath)) {
    return { ok: false, status: 403, reason: 'Path traversal or UNC path denied' };
  }
  // Allow single Windows drive colon at index 1 (e.g. C:\...), reject any other ':' (NTFS ADS)
  const colonIdx = rawPath.indexOf(':', 2);
  if (colonIdx !== -1 || (rawPath.startsWith(':'))) {
    return { ok: false, status: 403, reason: 'Alternate data stream or invalid colon denied' };
  }

  const resolved = path.resolve(rawPath);
  // Enforce strict media-only extension allowlist even inside allowlisted directories
  if (!isAllowedMediaExtension(resolved)) {
    return { ok: false, status: 403, reason: 'File extension not permitted by media protocol' };
  }
  const lower = resolved.toLowerCase();

  // Verify the resolved path matches either an explicitly allowed file or lies inside an allowed root
  let permitted = policy.allowedFiles.has(lower);
  if (!permitted) {
    for (const root of policy.allowedRoots) {
      if (lower.startsWith(root)) {
        permitted = true;
        break;
      }
    }
  }

  if (!permitted) {
    return { ok: false, status: 403, reason: 'Path is not in capability allowlist' };
  }

  // Symlink / realpath escape check
  if (fs.existsSync(resolved)) {
    try {
      const real = fs.realpathSync(resolved);
      if (!isAllowedMediaExtension(real)) {
        return { ok: false, status: 403, reason: 'Symlink target extension not permitted' };
      }
      const realLower = real.toLowerCase();
      let realPermitted = policy.allowedFiles.has(realLower) || policy.allowedFiles.has(lower);
      if (!realPermitted) {
        for (const root of policy.allowedRoots) {
          if (realLower.startsWith(root)) {
            realPermitted = true;
            break;
          }
        }
      }
      if (!realPermitted) {
        return { ok: false, status: 403, reason: 'Symlink target outside allowlist' };
      }
    } catch {
      return { ok: false, status: 403, reason: 'Failed to verify real path' };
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
    rawPath = url.searchParams.get('path') ?? decodeURIComponent(url.pathname);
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
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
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
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
}
