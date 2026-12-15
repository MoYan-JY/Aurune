// SPDX-License-Identifier: GPL-3.0-only

/**
 * Pure TypeScript, zero-dependency `.aurunemod` ZIP archive reader & writer.
 * Runs identically in Node.js (Desktop / CLI), Web browsers, and Android WebView.
 * Enforces strict Zip Slip & Zip Bomb protections:
 * - Rejects absolute paths, drive letters, backslashes, null bytes, or `..` traversal
 * - Max archive size: 4 MB
 * - Max entries: 64
 * - Max total extracted size: 4 MB
 */

export const MAX_AURUNEMOD_ARCHIVE_BYTES = 4 * 1024 * 1024;
export const MAX_AURUNEMOD_ENTRIES = 64;
export const MAX_AURUNEMOD_UNCOMPRESSED_BYTES = 4 * 1024 * 1024;

export interface ParsedAuruneModArchive {
  ok: boolean;
  files?: Record<string, Uint8Array>;
  error?: string;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function isSafeArchiveRelativePath(rawPath: string): boolean {
  if (!rawPath || rawPath.length > 180) return false;
  if (rawPath.includes('\0') || rawPath.includes('\\') || rawPath.startsWith('/')) return false;
  if (/^[a-zA-Z]:/.test(rawPath)) return false;
  const segments = rawPath.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return false;
  }
  return true;
}

function readU16LE(buf: Uint8Array, offset: number): number {
  return buf[offset] | (buf[offset + 1] << 8);
}

function readU32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

function writeU16LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
}

function writeU32LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
  buf[offset + 3] = (val >>> 24) & 0xff;
}

async function inflateRawBytes(compressed: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  // 1) Web / Node 18+ DecompressionStream('deflate-raw')
  const DS = (globalThis as { DecompressionStream?: new (format: string) => TransformStream<Uint8Array, Uint8Array> })
    .DecompressionStream;
  if (typeof DS === 'function') {
    const stream = new DS('deflate-raw');
    const writer = stream.writable.getWriter();
    void writer.write(compressed).then(() => writer.close());
    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          throw new Error('ZIP 解压体积超过安全上限（防 Zip Bomb）');
        }
        chunks.push(value);
      }
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }
  throw new Error('当前运行环境不支持 deflate-raw 解压，请使用 STORE 打包或现代运行时');
}

export function isZipMagic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);
}

/**
 * Parses a `.aurunemod` ZIP archive safely in memory.
 */
export async function parseAuruneModArchive(bytes: Uint8Array): Promise<ParsedAuruneModArchive> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 22) {
    return { ok: false, error: '无效的 .aurunemod 压缩包（文件过小）' };
  }
  if (bytes.byteLength > MAX_AURUNEMOD_ARCHIVE_BYTES) {
    return { ok: false, error: '安全拦截：.aurunemod 体积超过 4 MB 上限' };
  }
  if (!isZipMagic(bytes)) {
    return { ok: false, error: '无效的 .aurunemod 压缩包头（非标准 ZIP）' };
  }

  // Locate End of Central Directory (EOCD: 0x06054b50)
  const minEocd = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minEocd; i--) {
    if (readU32LE(bytes, i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    return { ok: false, error: '压缩包损坏：未找到 ZIP 目录索引' };
  }

  const totalEntries = readU16LE(bytes, eocdOffset + 10);
  const cdSize = readU32LE(bytes, eocdOffset + 12);
  const cdOffset = readU32LE(bytes, eocdOffset + 16);

  if (totalEntries === 0 || totalEntries > MAX_AURUNEMOD_ENTRIES) {
    return { ok: false, error: `压缩包条目数非法（需在 1–${MAX_AURUNEMOD_ENTRIES} 之间）` };
  }
  if (cdOffset + cdSize > eocdOffset) {
    return { ok: false, error: '压缩包目录偏移越界' };
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const files: Record<string, Uint8Array> = Object.create(null);
  const seenCanonicalPaths = new Set<string>();
  let declaredTotalUncompressed = 0;
  let actualTotalUncompressed = 0;
  let ptr = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > bytes.byteLength || readU32LE(bytes, ptr) !== 0x02014b50) {
      return { ok: false, error: '压缩包目录头损坏' };
    }
    const versionMadeBy = readU16LE(bytes, ptr + 4);
    const method = readU16LE(bytes, ptr + 10);
    const expectedCrc = readU32LE(bytes, ptr + 16);
    const compSize = readU32LE(bytes, ptr + 20);
    const uncompSize = readU32LE(bytes, ptr + 24);
    const nameLen = readU16LE(bytes, ptr + 28);
    const extraLen = readU16LE(bytes, ptr + 30);
    const commentLen = readU16LE(bytes, ptr + 32);
    const extAttr = readU32LE(bytes, ptr + 38);
    const localHeaderOffset = readU32LE(bytes, ptr + 42);

    const rawName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    // Reject POSIX symbolic link entries for BOTH Unix (3) and macOS/Darwin (19) ZIP creators (mode S_IFLNK === 0o120000 / 0xa000)
    const creatorOs = versionMadeBy >>> 8;
    const unixFileType = (extAttr >>> 16) & 0xf000;
    if ((creatorOs === 3 || creatorOs === 19) && unixFileType === 0xa000) {
      return { ok: false, error: `安全拦截（Symlink）：压缩包禁止包含符号链接条目 "${rawName}"` };
    }

    // Skip explicit directory entries
    if (rawName.endsWith('/')) continue;

    if (!isSafeArchiveRelativePath(rawName)) {
      return { ok: false, error: `安全拦截（Zip Slip）：非法压缩包路径 "${rawName}"` };
    }

    // Block exact duplicates AND case-insensitive / Unicode NFC-NFD collisions (protects macOS APFS & Windows NTFS)
    const canonicalKey = rawName.normalize('NFC').toLowerCase();
    if (Object.prototype.hasOwnProperty.call(files, rawName) || seenCanonicalPaths.has(canonicalKey)) {
      return { ok: false, error: `安全拦截：压缩包包含重复或大小写/编码冲突路径 "${rawName}"` };
    }
    seenCanonicalPaths.add(canonicalKey);

    declaredTotalUncompressed += uncompSize;
    if (declaredTotalUncompressed > MAX_AURUNEMOD_UNCOMPRESSED_BYTES) {
      return { ok: false, error: '安全拦截（Zip Bomb）：解压后总大小超过 4 MB 上限' };
    }

    if (localHeaderOffset + 30 > bytes.byteLength || readU32LE(bytes, localHeaderOffset) !== 0x04034b50) {
      return { ok: false, error: `压缩包条目头损坏：${rawName}` };
    }
    const localNameLen = readU16LE(bytes, localHeaderOffset + 26);
    const localExtraLen = readU16LE(bytes, localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > bytes.byteLength) {
      return { ok: false, error: `压缩包数据区越界：${rawName}` };
    }

    const slice = bytes.subarray(dataStart, dataEnd);
    const remainingBudget = MAX_AURUNEMOD_UNCOMPRESSED_BYTES - actualTotalUncompressed;
    let content: Uint8Array;
    if (method === 0) {
      if (slice.byteLength > remainingBudget) {
        return { ok: false, error: '安全拦截（Zip Bomb）：实际解压总大小超过 4 MB 上限' };
      }
      content = new Uint8Array(slice);
    } else if (method === 8) {
      try {
        content = await inflateRawBytes(slice, remainingBudget);
      } catch (err) {
        return { ok: false, error: `解压条目 "${rawName}" 失败：${(err as Error).message}` };
      }
    } else {
      return { ok: false, error: `不支持的 ZIP 压缩算法 (${method})：${rawName}` };
    }

    actualTotalUncompressed += content.byteLength;
    if (actualTotalUncompressed > MAX_AURUNEMOD_UNCOMPRESSED_BYTES) {
      return { ok: false, error: '安全拦截（Zip Bomb）：实际解压总大小超过 4 MB 上限' };
    }

    if (content.byteLength !== uncompSize) {
      return {
        ok: false,
        error: `安全拦截（Zip Bomb）：条目 "${rawName}" 实际解压大小 (${content.byteLength}) 与目录声明 (${uncompSize}) 不一致`,
      };
    }

    if (crc32(content) !== expectedCrc) {
      return { ok: false, error: `压缩包条目 CRC-32 校验失败：${rawName}` };
    }

    files[rawName] = content;
  }

  return { ok: true, files: { ...files } };
}

/**
 * Packs a map of `{ relativePath: string | Uint8Array }` into a deterministic standard ZIP (STORE method).
 * 100% compatible with Windows Explorer, macOS Archive Utility, unzip, and `parseAuruneModArchive`.
 */
export function buildAuruneModArchive(entries: Record<string, string | Uint8Array>): Uint8Array {
  const encoder = new TextEncoder();
  const names = Object.keys(entries).sort((a, b) => a.localeCompare(b));
  if (names.length === 0 || names.length > MAX_AURUNEMOD_ENTRIES) {
    throw new Error(`Invalid archive entry count: ${names.length}`);
  }

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const name of names) {
    if (!isSafeArchiveRelativePath(name)) {
      throw new Error(`Unsafe archive path: ${name}`);
    }
    const rawVal = entries[name];
    const data = typeof rawVal === 'string' ? encoder.encode(rawVal) : rawVal;
    const nameBytes = encoder.encode(name);
    const checksum = crc32(data);

    // Local file header (30 + nameBytes.length)
    const lh = new Uint8Array(30 + nameBytes.length);
    writeU32LE(lh, 0, 0x04034b50);
    writeU16LE(lh, 4, 20); // version needed
    writeU16LE(lh, 6, 0x0800); // UTF-8 flag
    writeU16LE(lh, 8, 0); // STORE
    writeU16LE(lh, 10, 0);
    writeU16LE(lh, 12, 0);
    writeU32LE(lh, 14, checksum);
    writeU32LE(lh, 18, data.byteLength);
    writeU32LE(lh, 22, data.byteLength);
    writeU16LE(lh, 26, nameBytes.length);
    writeU16LE(lh, 28, 0);
    lh.set(nameBytes, 30);

    // Central directory header (46 + nameBytes.length)
    const ch = new Uint8Array(46 + nameBytes.length);
    writeU32LE(ch, 0, 0x02014b50);
    writeU16LE(ch, 4, 20);
    writeU16LE(ch, 6, 20);
    writeU16LE(ch, 8, 0x0800); // UTF-8 flag
    writeU16LE(ch, 10, 0); // STORE
    writeU16LE(ch, 12, 0);
    writeU16LE(ch, 14, 0);
    writeU32LE(ch, 16, checksum);
    writeU32LE(ch, 20, data.byteLength);
    writeU32LE(ch, 24, data.byteLength);
    writeU16LE(ch, 28, nameBytes.length);
    writeU16LE(ch, 30, 0);
    writeU16LE(ch, 32, 0);
    writeU16LE(ch, 34, 0);
    writeU16LE(ch, 36, 0);
    writeU32LE(ch, 38, 0);
    writeU32LE(ch, 42, offset);
    ch.set(nameBytes, 46);

    localParts.push(lh, data);
    centralParts.push(ch);
    offset += lh.byteLength + data.byteLength;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const cp of centralParts) cdSize += cp.byteLength;

  const eocd = new Uint8Array(22);
  writeU32LE(eocd, 0, 0x06054b50);
  writeU16LE(eocd, 4, 0);
  writeU16LE(eocd, 6, 0);
  writeU16LE(eocd, 8, names.length);
  writeU16LE(eocd, 10, names.length);
  writeU32LE(eocd, 12, cdSize);
  writeU32LE(eocd, 16, cdOffset);
  writeU16LE(eocd, 20, 0);

  const totalSize = cdOffset + cdSize + eocd.byteLength;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  out.set(eocd, pos);
  return out;
}
