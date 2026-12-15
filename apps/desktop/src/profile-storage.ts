// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB hard cap
export const MAX_NICKNAME_CHARS = 24;
export const MAX_SIGNATURE_CHARS = 48;

const CONTROL_AND_BIDI_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/**
 * Sanitizes a user nickname: strips control/bidi/zero-width characters, collapses whitespace,
 * and caps cleanly at 24 Unicode code points (never splitting surrogate pairs/emoji).
 */
export function sanitizeNickname(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(cleaned).slice(0, MAX_NICKNAME_CHARS).join('').trim();
}

/**
 * Sanitizes a user signature: strips control/bidi/zero-width characters, collapses whitespace,
 * and caps cleanly at 48 Unicode code points.
 */
export function sanitizeSignature(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(cleaned).slice(0, MAX_SIGNATURE_CHARS).join('').trim();
}

export function detectImageBufferFormat(buf: Buffer): { mime: 'image/png' | 'image/jpeg' | 'image/webp'; ext: 'png' | 'jpg' | 'webp' } | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

const AVATAR_DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/i;

export type DecodedAvatarResult =
  | { ok: true; mime: 'image/png' | 'image/jpeg' | 'image/webp'; ext: 'png' | 'jpg' | 'webp'; buffer: Buffer }
  | { ok: false; error: string };

/**
 * Strictly validates a base64 DataURL for PNG/JPEG/WebP image MIME, <= 2MB payload, and matching magic bytes.
 * Rejects SVG, HTML, scripts, spoofed MIME headers, and oversized payloads.
 */
export function validateAndDecodeAvatarDataUrl(dataUrl: string): DecodedAvatarResult {
  const s = String(dataUrl ?? '').trim();
  const match = AVATAR_DATA_URL_RE.exec(s);
  if (!match) {
    return { ok: false, error: '仅支持 PNG / JPEG / WebP 格式的头像图片' };
  }
  const declaredMime = match[1].toLowerCase() as 'image/png' | 'image/jpeg' | 'image/webp';
  const b64 = match[2].replace(/\s+/g, '');

  // Fast pre-check before allocating full Buffer (base64 expands by ~4/3)
  if (b64.length > Math.ceil((MAX_AVATAR_BYTES * 4) / 3) + 64) {
    return { ok: false, error: '头像体积超出 2 MB 上限，请重新裁剪后上传' };
  }

  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length === 0) {
    return { ok: false, error: '头像图片数据为空' };
  }
  if (buffer.length > MAX_AVATAR_BYTES) {
    return { ok: false, error: '头像体积超出 2 MB 上限，请重新裁剪后上传' };
  }

  const detected = detectImageBufferFormat(buffer);
  if (!detected || detected.mime !== declaredMime) {
    return { ok: false, error: '头像文件头与声明格式不匹配，已拦截异常载荷' };
  }
  return { ok: true, mime: detected.mime, ext: detected.ext, buffer };
}

export function getManagedProfileDir(userDataDir: string): string {
  return path.join(userDataDir, 'profile');
}

/**
 * Atomically writes the avatar buffer into `userDataDir/profile/avatar-<ts>-<rand>.<ext>`
 * and removes all previous `avatar-*` files so external source images can be deleted safely with zero broken links.
 */
export function saveManagedAvatarBuffer(
  userDataDir: string,
  buffer: Buffer,
  ext: 'png' | 'jpg' | 'webp'
): string {
  const profileDir = getManagedProfileDir(userDataDir);
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });

  const suffix = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const finalName = `avatar-${suffix}.${ext}`;
  const finalPath = path.join(profileDir, finalName);
  const tmpPath = path.join(profileDir, `.${finalName}.tmp`);

  fs.writeFileSync(tmpPath, buffer, { mode: 0o600 });
  fs.renameSync(tmpPath, finalPath);
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(finalPath, 0o600);
    } catch {
      // non-fatal
    }
  }

  // Clean up all previous managed avatar files
  try {
    for (const entry of fs.readdirSync(profileDir)) {
      if (entry === finalName) continue;
      if (/^(?:\.)?avatar-/i.test(entry)) {
        try {
          fs.unlinkSync(path.join(profileDir, entry));
        } catch {
          // ignore if temporarily locked
        }
      }
    }
  } catch {
    // non-fatal
  }

  return finalPath;
}

export function clearManagedAvatars(userDataDir: string): void {
  const profileDir = getManagedProfileDir(userDataDir);
  if (!fs.existsSync(profileDir)) return;
  try {
    for (const entry of fs.readdirSync(profileDir)) {
      if (/^(?:\.)?avatar-/i.test(entry)) {
        try {
          fs.unlinkSync(path.join(profileDir, entry));
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // non-fatal
  }
}

export function saveManagedAvatarDataUrl(
  userDataDir: string,
  dataUrl: string
): { ok: true; filePath: string } | { ok: false; error: string } {
  const decoded = validateAndDecodeAvatarDataUrl(dataUrl);
  if (!decoded.ok) return decoded;
  const filePath = saveManagedAvatarBuffer(userDataDir, decoded.buffer, decoded.ext);
  return { ok: true, filePath };
}
