// SPDX-License-Identifier: GPL-3.0-only
// Copyright © 2026 · 作者：MoYan

import fs from 'node:fs';
import path from 'node:path';
import { createGunzip } from 'node:zlib';

/**
 * Minimal streaming `.tar.gz` reader used for signed portable runtimes.
 *
 * The archive is parsed here instead of by the system `tar`, so the names that are checked are
 * exactly the names that are written: a second parser cannot read the same bytes differently.
 */
export interface SafeTarEntry {
  path: string;
  type: 'file' | 'dir' | 'symlink' | 'hardlink';
  size: number;
  mode: number;
  linkTarget?: string;
}

export interface SafeTarSummary {
  entries: SafeTarEntry[];
  totalBytes: number;
}

const BLOCK = 512;
const MAX_ENTRIES = 60_000;
const MAX_UNPACKED_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_META_BYTES = 1024 * 1024;

class ByteReader {
  private readonly it: AsyncIterator<Buffer>;
  private buf: Buffer = Buffer.alloc(0);

  constructor(source: AsyncIterable<Buffer>) {
    this.it = source[Symbol.asyncIterator]();
  }

  /** Returns up to `max` bytes, or null at the end of the stream. */
  public async readSome(max: number): Promise<Buffer | null> {
    while (this.buf.length === 0) {
      const next = await this.it.next();
      if (next.done) return null;
      this.buf = next.value;
    }
    const out = this.buf.subarray(0, max);
    this.buf = this.buf.subarray(out.length);
    return out;
  }

  public async readExact(size: number): Promise<Buffer | null> {
    const parts: Buffer[] = [];
    let left = size;
    while (left > 0) {
      const chunk = await this.readSome(left);
      if (!chunk) {
        if (left === size) return null;
        throw new Error('归档文件不完整');
      }
      parts.push(chunk);
      left -= chunk.length;
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts, size);
  }

  public async skip(size: number): Promise<void> {
    let left = size;
    while (left > 0) {
      const chunk = await this.readSome(left);
      if (!chunk) throw new Error('归档文件不完整');
      left -= chunk.length;
    }
  }
}

function readString(block: Buffer, offset: number, length: number): string {
  const raw = block.subarray(offset, offset + length);
  const end = raw.indexOf(0);
  return raw.subarray(0, end < 0 ? length : end).toString('utf8');
}

function readNumber(block: Buffer, offset: number, length: number): number {
  let value = 0;
  if (block[offset] & 0x80) {
    // GNU base-256 encoding for values that do not fit in octal
    value = block[offset] & 0x7f;
    for (let i = offset + 1; i < offset + length; i++) value = value * 256 + block[i];
  } else {
    const text = readString(block, offset, length).trim();
    if (text && !/^[0-7]+$/.test(text)) throw new Error('归档头部数值无效');
    value = text ? parseInt(text, 8) : 0;
  }
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('归档头部数值无效');
  return value;
}

function assertChecksum(block: Buffer): void {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : block[i];
  if (sum !== readNumber(block, 148, 8)) throw new Error('归档头部校验和不匹配');
}

function parsePax(data: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let pos = 0;
  while (pos < data.length) {
    const space = data.indexOf(0x20, pos);
    if (space < 0) break;
    const len = Number(data.subarray(pos, space).toString('ascii'));
    if (!Number.isInteger(len) || len <= space - pos + 1 || pos + len > data.length) {
      throw new Error('归档扩展头无效');
    }
    const record = data.subarray(space + 1, pos + len - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    pos += len;
  }
  return out;
}

/** Returns a clean relative path, '' for the archive root itself, or throws when it could escape. */
export function assertSafeTarPath(rawPath: string): string {
  const raw = String(rawPath ?? '');
  const clean = raw.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  if (clean === '' || clean === '.') {
    if (/^\.?\/?$/.test(raw) && raw !== '/' && raw !== '') return '';
    throw new Error(`归档包含非法路径：${raw.slice(0, 120)}`);
  }
  const segments = clean.split('/');
  if (
    raw.startsWith('/') ||
    clean.startsWith('/') ||
    clean.length > 1024 ||
    /[\\:\0]/.test(clean) ||
    segments.some((s) => s === '' || s === '.' || s === '..')
  ) {
    throw new Error(`归档包含非法路径：${raw.slice(0, 120)}`);
  }
  return clean;
}

function assertSafeSymlink(entryPath: string, target: string): void {
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(entryPath), target));
  if (
    !target ||
    target.startsWith('/') ||
    /[\\:\0]/.test(target) ||
    resolved === '..' ||
    resolved.startsWith('../')
  ) {
    throw new Error(`归档包含越界链接：${entryPath.slice(0, 120)}`);
  }
}

async function walkTarGz(
  archivePath: string,
  visit: (entry: SafeTarEntry, body: () => AsyncGenerator<Buffer>) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  const source = fs.createReadStream(archivePath);
  const gunzip = createGunzip();
  source.on('error', (err) => gunzip.destroy(err));
  source.pipe(gunzip);
  const reader = new ByteReader(gunzip as AsyncIterable<Buffer>);
  const linkPaths = new Set<string>();
  let entries = 0;
  let total = 0;
  let pax: Record<string, string> = {};
  let longName = '';
  let longLink = '';

  try {
    for (;;) {
      if (signal?.aborted) throw new Error('DOWNLOAD_CANCELLED');
      const header = await reader.readExact(BLOCK);
      if (!header || header.every((b) => b === 0)) break;
      assertChecksum(header);
      const typeflag = String.fromCharCode(header[156]);
      const headerSize = readNumber(header, 124, 12);
      const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK;

      if (typeflag === 'x' || typeflag === 'g' || typeflag === 'L' || typeflag === 'K') {
        if (headerSize > MAX_META_BYTES) throw new Error('归档扩展头过大');
        const data = headerSize > 0 ? await reader.readExact(headerSize) : Buffer.alloc(0);
        if (!data) throw new Error('归档文件不完整');
        await reader.skip(padding(headerSize));
        if (typeflag === 'x') pax = parsePax(data);
        else if (typeflag === 'L') longName = data.toString('utf8').replace(/\0+$/, '');
        else if (typeflag === 'K') longLink = data.toString('utf8').replace(/\0+$/, '');
        else if (parsePax(data).path || parsePax(data).linkpath) throw new Error('归档全局头无效');
        continue;
      }

      const isUstar = header.subarray(257, 262).toString('ascii') === 'ustar';
      const isPosixUstar = isUstar && header[262] === 0;
      const prefix = isPosixUstar ? readString(header, 345, 155) : '';
      const shortName = readString(header, 0, 100);
      const rawName = pax.path ?? (longName || (prefix ? `${prefix}/${shortName}` : shortName));
      const linkTarget = pax.linkpath ?? (longLink || readString(header, 157, 100));
      const size = pax.size !== undefined ? Number(pax.size) : headerSize;
      pax = {};
      longName = '';
      longLink = '';
      if (!Number.isSafeInteger(size) || size < 0) throw new Error('归档条目大小无效');

      const type =
        typeflag === '0' || typeflag === '\0' || typeflag === '7'
          ? 'file'
          : typeflag === '5'
            ? 'dir'
            : typeflag === '2'
              ? 'symlink'
              : typeflag === '1'
                ? 'hardlink'
                : null;
      if (!type) throw new Error(`归档包含不支持的条目类型：${rawName.slice(0, 120)}`);

      const cleanPath = assertSafeTarPath(rawName);
      const bodySize = type === 'file' ? size : 0;
      if (type !== 'file' && size > 0) throw new Error('归档条目大小无效');
      if (cleanPath === '') {
        if (type !== 'dir') throw new Error('归档包含非法路径');
        continue;
      }
      // An entry placed below a link could be written through it, outside the target folder.
      for (let dir = path.posix.dirname(cleanPath); dir !== '.'; dir = path.posix.dirname(dir)) {
        if (linkPaths.has(dir)) throw new Error(`归档包含越界链接：${cleanPath.slice(0, 120)}`);
      }
      if (linkPaths.has(cleanPath)) throw new Error(`归档包含重复链接：${cleanPath.slice(0, 120)}`);

      const entry: SafeTarEntry = { path: cleanPath, type, size: bodySize, mode: readNumber(header, 100, 8) };
      if (type === 'symlink') {
        assertSafeSymlink(cleanPath, linkTarget);
        linkPaths.add(cleanPath);
        entry.linkTarget = linkTarget;
      } else if (type === 'hardlink') {
        entry.linkTarget = assertSafeTarPath(linkTarget);
        if (!entry.linkTarget) throw new Error('归档包含非法路径');
      }

      entries += 1;
      total += bodySize;
      if (entries > MAX_ENTRIES || total > MAX_UNPACKED_BYTES) throw new Error('归档内容超出允许的大小');

      let left = bodySize;
      const body = async function* (): AsyncGenerator<Buffer> {
        while (left > 0) {
          if (signal?.aborted) throw new Error('DOWNLOAD_CANCELLED');
          const chunk = await reader.readSome(left);
          if (!chunk) throw new Error('归档文件不完整');
          left -= chunk.length;
          yield chunk;
        }
      };
      await visit(entry, body);
      await reader.skip(left + padding(bodySize));
    }
  } finally {
    source.destroy();
    gunzip.destroy();
  }
}

/** Reads every header and rejects the archive if any path or link could leave the target folder. */
export async function inspectTarGz(archivePath: string, signal?: AbortSignal): Promise<SafeTarSummary> {
  const entries: SafeTarEntry[] = [];
  let totalBytes = 0;
  await walkTarGz(
    archivePath,
    async (entry) => {
      entries.push(entry);
      totalBytes += entry.size;
    },
    signal
  );
  if (entries.length === 0) throw new Error('归档为空');
  return { entries, totalBytes };
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Extracts into an empty `destDir`. The caller must run `inspectTarGz` first and own the folder. */
export async function extractTarGz(
  archivePath: string,
  destDir: string,
  options: { signal?: AbortSignal; onBytes?: (written: number) => void } = {}
): Promise<void> {
  const root = path.resolve(destDir);
  const links: SafeTarEntry[] = [];
  const knownDirs = new Set<string>();
  let written = 0;

  const ensureDir = async (dir: string) => {
    if (knownDirs.has(dir)) return;
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o755 });
    knownDirs.add(dir);
  };
  const resolveInside = (rel: string): string => {
    const abs = path.resolve(root, ...rel.split('/'));
    if (!isInside(root, abs)) throw new Error(`归档包含非法路径：${rel.slice(0, 120)}`);
    return abs;
  };

  await ensureDir(root);
  await walkTarGz(
    archivePath,
    async (entry, body) => {
      const abs = resolveInside(entry.path);
      if (entry.type === 'dir') {
        await ensureDir(abs);
        return;
      }
      await ensureDir(path.dirname(abs));
      if (entry.type !== 'file') {
        links.push(entry);
        return;
      }
      const handle = await fs.promises.open(abs, 'w', entry.mode & 0o111 ? 0o755 : 0o644);
      try {
        for await (const chunk of body()) {
          await handle.writeFile(chunk);
          written += chunk.length;
          options.onBytes?.(written);
        }
      } finally {
        await handle.close();
      }
    },
    options.signal
  );

  // Links are created only after every file is in place, so no file can be written through one.
  for (const link of links.filter((l) => l.type === 'hardlink')) {
    const source = resolveInside(link.linkTarget!);
    if (!(await fs.promises.lstat(source)).isFile()) throw new Error('归档硬链接目标无效');
    await fs.promises.copyFile(source, resolveInside(link.path));
  }
  const symlinks = links.filter((l) => l.type === 'symlink');
  for (const link of symlinks) {
    await fs.promises.symlink(link.linkTarget!, resolveInside(link.path));
  }
  if (symlinks.length > 0) {
    const realRoot = await fs.promises.realpath(root);
    for (const link of symlinks) {
      const real = await fs.promises.realpath(resolveInside(link.path)).catch(() => null);
      // A dangling link is harmless only while its target stays inside, which was checked above.
      if (real && !isInside(realRoot, real)) throw new Error(`归档包含越界链接：${link.path.slice(0, 120)}`);
    }
  }
}
