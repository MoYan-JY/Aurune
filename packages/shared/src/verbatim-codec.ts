// SPDX-License-Identifier: GPL-3.0-only

/**
 * Clean-room, zero-dependency, isomorphic (Node + Browser + Android WebView)
 * verbatim lyric codecs for:
 * - RFC 1950 / RFC 1951 zlib/DEFLATE inflater (stored, fixed Huffman, dynamic Huffman)
 * - KuGou KRC (`krc1` magic + 16-byte cyclic XOR + zlib inflate + embedded language JSON)
 * - QQ Music QRC (clean-room FIPS 46-3 Triple-DES ECB + zlib inflate + XML LyricContent extractor)
 */

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8', { fatal: false });

// ---- 1. Pure TypeScript RFC 1950 (zlib) + RFC 1951 (DEFLATE) Inflater ----

const LEN_BASE = new Uint16Array([
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
]);
const LEN_EXTRA = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
]);
const DIST_BASE = new Uint16Array([
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
  8193, 12289, 16385, 24577,
]);
const DIST_EXTRA = new Uint8Array([
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
]);
const CL_ORDER = new Uint8Array([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);

interface HuffTable {
  counts: Int32Array;
  symbols: Int32Array;
  maxBits: number;
}

function buildHuffmanTable(lengths: Uint8Array, offset: number, count: number): HuffTable {
  const counts = new Int32Array(16);
  let maxBits = 0;
  for (let i = 0; i < count; i++) {
    const len = lengths[offset + i];
    if (len > 0) {
      counts[len]++;
      if (len > maxBits) maxBits = len;
    }
  }
  const offsets = new Int32Array(16);
  let sum = 0;
  for (let b = 1; b <= 15; b++) {
    offsets[b] = sum;
    sum += counts[b];
  }
  const symbols = new Int32Array(sum);
  for (let i = 0; i < count; i++) {
    const len = lengths[offset + i];
    if (len > 0) {
      symbols[offsets[len]++] = i;
    }
  }
  return { counts, symbols, maxBits };
}

const FIXED_LIT_TABLE: HuffTable = (() => {
  const lens = new Uint8Array(288);
  for (let i = 0; i <= 143; i++) lens[i] = 8;
  for (let i = 144; i <= 255; i++) lens[i] = 9;
  for (let i = 256; i <= 279; i++) lens[i] = 7;
  for (let i = 280; i <= 287; i++) lens[i] = 8;
  return buildHuffmanTable(lens, 0, 288);
})();

const FIXED_DIST_TABLE: HuffTable = (() => {
  const lens = new Uint8Array(32);
  lens.fill(5);
  return buildHuffmanTable(lens, 0, 32);
})();

/**
 * Pure TypeScript RFC 1951 raw DEFLATE inflater (supports stored, fixed, and dynamic Huffman blocks).
 */
export function inflateRawSync(src: Uint8Array, maxOutputBytes = 8 * 1024 * 1024): Uint8Array {
  let bytePos = 0;
  let bitBuf = 0;
  let bitCount = 0;

  const needBits = (n: number): number => {
    while (bitCount < n) {
      if (bytePos >= src.length) {
        throw new Error('Unexpected end of DEFLATE stream');
      }
      bitBuf |= src[bytePos++] << bitCount;
      bitCount += 8;
    }
    const val = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCount -= n;
    return val;
  };

  const decodeSymbol = (table: HuffTable): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= table.maxBits; len++) {
      code |= needBits(1);
      const count = table.counts[len];
      if (code - count < first) {
        return table.symbols[index + (code - first)];
      }
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Error('Invalid Huffman symbol in DEFLATE stream');
  };

  let out = new Uint8Array(Math.min(maxOutputBytes, Math.max(256, src.length * 4)));
  let outPos = 0;

  const ensureCapacity = (extra: number) => {
    if (outPos + extra > maxOutputBytes) {
      throw new Error('Inflated output exceeds safety limit');
    }
    if (outPos + extra <= out.length) return;
    let nextLen = out.length * 2;
    while (nextLen < outPos + extra) nextLen *= 2;
    const grown = new Uint8Array(Math.min(maxOutputBytes, nextLen));
    grown.set(out.subarray(0, outPos));
    out = grown;
  };

  let isFinal = 0;
  while (!isFinal) {
    isFinal = needBits(1);
    const btype = needBits(2);

    if (btype === 0) {
      // Stored uncompressed block
      bitBuf = 0;
      bitCount = 0;
      if (bytePos + 4 > src.length) throw new Error('Truncated stored DEFLATE block');
      const len = src[bytePos] | (src[bytePos + 1] << 8);
      const nlen = src[bytePos + 2] | (src[bytePos + 3] << 8);
      bytePos += 4;
      if ((len ^ 0xffff) !== nlen) throw new Error('Corrupted stored DEFLATE block length');
      if (bytePos + len > src.length) throw new Error('Truncated stored DEFLATE payload');
      ensureCapacity(len);
      out.set(src.subarray(bytePos, bytePos + len), outPos);
      outPos += len;
      bytePos += len;
    } else if (btype === 1 || btype === 2) {
      let litTable: HuffTable;
      let distTable: HuffTable;

      if (btype === 1) {
        litTable = FIXED_LIT_TABLE;
        distTable = FIXED_DIST_TABLE;
      } else {
        const hlit = needBits(5) + 257;
        const hdist = needBits(5) + 1;
        const hclen = needBits(4) + 4;
        const clLens = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) {
          clLens[CL_ORDER[i]] = needBits(3);
        }
        const clTable = buildHuffmanTable(clLens, 0, 19);
        const totalLens = hlit + hdist;
        const lengths = new Uint8Array(totalLens);
        let idx = 0;
        while (idx < totalLens) {
          const sym = decodeSymbol(clTable);
          if (sym < 16) {
            lengths[idx++] = sym;
          } else if (sym === 16) {
            if (idx === 0) throw new Error('Invalid repeat-previous code length');
            const rep = needBits(2) + 3;
            const prev = lengths[idx - 1];
            for (let r = 0; r < rep && idx < totalLens; r++) lengths[idx++] = prev;
          } else if (sym === 17) {
            const rep = needBits(3) + 3;
            for (let r = 0; r < rep && idx < totalLens; r++) lengths[idx++] = 0;
          } else if (sym === 18) {
            const rep = needBits(7) + 11;
            for (let r = 0; r < rep && idx < totalLens; r++) lengths[idx++] = 0;
          } else {
            throw new Error('Invalid code length symbol');
          }
        }
        litTable = buildHuffmanTable(lengths, 0, hlit);
        distTable = buildHuffmanTable(lengths, hlit, hdist);
      }

      while (true) {
        const sym = decodeSymbol(litTable);
        if (sym < 256) {
          ensureCapacity(1);
          out[outPos++] = sym;
        } else if (sym === 256) {
          break;
        } else {
          const lenIdx = sym - 257;
          if (lenIdx < 0 || lenIdx >= LEN_BASE.length) throw new Error('Invalid DEFLATE length symbol');
          const length = LEN_BASE[lenIdx] + (LEN_EXTRA[lenIdx] ? needBits(LEN_EXTRA[lenIdx]) : 0);
          const distSym = decodeSymbol(distTable);
          if (distSym < 0 || distSym >= DIST_BASE.length) throw new Error('Invalid DEFLATE distance symbol');
          const distance = DIST_BASE[distSym] + (DIST_EXTRA[distSym] ? needBits(DIST_EXTRA[distSym]) : 0);
          if (distance > outPos) throw new Error('Invalid DEFLATE back-reference distance');
          ensureCapacity(length);
          for (let k = 0; k < length; k++) {
            out[outPos] = out[outPos - distance];
            outPos++;
          }
        }
      }
    } else {
      throw new Error('Reserved DEFLATE block type');
    }
  }

  return out.subarray(0, outPos);
}

/**
 * Pure TypeScript RFC 1950 zlib wrapper inflater (validates CMF/FLG header and strips trailer).
 */
export function inflateZlibSync(zlibBytes: Uint8Array, maxOutputBytes = 8 * 1024 * 1024): Uint8Array {
  if (zlibBytes.byteLength < 6) {
    throw new Error('Truncated zlib stream');
  }
  const cmf = zlibBytes[0];
  const flg = zlibBytes[1];
  if ((cmf & 0x0f) !== 8 || ((cmf << 8) | flg) % 31 !== 0) {
    throw new Error('Invalid zlib header');
  }
  const fdict = (flg & 0x20) !== 0;
  const startOffset = fdict ? 6 : 2;
  if (startOffset >= zlibBytes.byteLength) {
    throw new Error('Invalid zlib payload offset');
  }
  return inflateRawSync(zlibBytes.subarray(startOffset), maxOutputBytes);
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

/**
 * Pure TypeScript RFC 1950 zlib encoder using valid stored DEFLATE blocks (used for clean-room tests).
 */
export function deflateZlibStoredSync(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  // Standard zlib header: CMF=0x78 (32K window, deflate), FLG=0x01 (check bits valid: 0x7801 % 31 === 0)
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let srcPos = 0;
  for (let b = 0; b < blockCount; b++) {
    const remaining = raw.length - srcPos;
    const len = Math.min(maxBlock, remaining);
    const isFinal = b === blockCount - 1 ? 1 : 0;
    const nlen = len ^ 0xffff;
    out[pos++] = isFinal; // BFINAL | BTYPE=00
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(raw.subarray(srcPos, srcPos + len), pos);
      pos += len;
      srcPos += len;
    }
  }
  const sum = adler32(raw);
  out[pos++] = (sum >>> 24) & 0xff;
  out[pos++] = (sum >>> 16) & 0xff;
  out[pos++] = (sum >>> 8) & 0xff;
  out[pos++] = sum & 0xff;
  return out.subarray(0, pos);
}

// ---- 2. KuGou KRC Clean-Room Codec ----

export const KUGOU_KRC_XOR_KEY = new Uint8Array([
  64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105,
]);

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error('Invalid hex input');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out.toUpperCase();
}

/**
 * Decodes KuGou KRC binary bytes (`krc1` 4-byte magic + 16-byte cyclic XOR + zlib inflate)
 * into UTF-8 plaintext KRC. Returns null if bytes are not a valid KRC payload.
 */
export function decodeKugouKrcBytes(bytes: Uint8Array): string | null {
  if (!bytes || bytes.byteLength < 10) return null;
  // Check 4-byte magic "krc1"
  if (bytes[0] !== 0x6b || bytes[1] !== 0x72 || bytes[2] !== 0x63 || bytes[3] !== 0x31) {
    return null;
  }
  const payload = new Uint8Array(bytes.byteLength - 4);
  for (let i = 0; i < payload.length; i++) {
    payload[i] = bytes[i + 4] ^ KUGOU_KRC_XOR_KEY[i % KUGOU_KRC_XOR_KEY.length];
  }
  try {
    const inflated = inflateZlibSync(payload);
    return TEXT_DECODER.decode(inflated).replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

/**
 * Encodes UTF-8 KRC plaintext into binary `krc1` + XOR + zlib bytes (for clean-room tests).
 */
export function encodeKugouKrcBytes(plaintext: string): Uint8Array {
  const raw = TEXT_ENCODER.encode(plaintext);
  const zipped = deflateZlibStoredSync(raw);
  const out = new Uint8Array(4 + zipped.length);
  out[0] = 0x6b; // 'k'
  out[1] = 0x72; // 'r'
  out[2] = 0x63; // 'c'
  out[3] = 0x31; // '1'
  for (let i = 0; i < zipped.length; i++) {
    out[i + 4] = zipped[i] ^ KUGOU_KRC_XOR_KEY[i % KUGOU_KRC_XOR_KEY.length];
  }
  return out;
}

/**
 * Extracts embedded `[language:<base64>]` translation (type=1) and romaji/transliteration (type=0)
 * line arrays from decoded KuGou KRC plaintext.
 */
export function extractKrcEmbeddedLanguages(krcText: string): {
  translationLines: string[] | null;
  romajiLines: string[] | null;
} {
  const match = /^\[language:([^\]]+)\]/m.exec(krcText);
  if (!match?.[1]) {
    return { translationLines: null, romajiLines: null };
  }
  try {
    const jsonText = TEXT_DECODER.decode(base64ToBytes(match[1].trim()));
    const parsed = JSON.parse(jsonText) as {
      content?: Array<{ type?: number; lyricContent?: string[][] }>;
    };
    const entries = Array.isArray(parsed.content) ? parsed.content : [];
    let translationLines: string[] | null = null;
    let romajiLines: string[] | null = null;
    for (const item of entries) {
      if (!Array.isArray(item?.lyricContent)) continue;
      const flattened = item.lyricContent.map((row) =>
        Array.isArray(row) ? row.map((seg) => String(seg ?? '')).join('').trim() : ''
      );
      if (item.type === 1 && !translationLines) {
        translationLines = flattened;
      } else if (item.type === 0 && !romajiLines) {
        romajiLines = flattened;
      }
    }
    return { translationLines, romajiLines };
  } catch {
    return { translationLines: null, romajiLines: null };
  }
}

// ---- 3. Clean-Room FIPS 46-3 DES / 3DES-ECB + QQ Music QRC Codec ----

const DES_IP = [
  58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4,
  62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
  61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7,
];

const DES_FP = [
  40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31,
  38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27,
  34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25,
];

const DES_E = [
  32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9,
  8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17,
  16, 17, 18, 19, 20, 21, 20, 21, 22, 23, 24, 25,
  24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1,
];

const DES_P = [
  16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10,
  2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25,
];

const DES_PC1 = [
  57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18,
  10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22,
  14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4,
];

const DES_PC2 = [
  14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10,
  23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2,
  41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48,
  44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32,
];

const DES_SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];

// Standard FIPS 46-3 DES S-Boxes (public NIST specification)
const DES_SBOX: readonly (readonly number[])[] = [
  [
    14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7,
    0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8,
    4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0,
    15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13,
  ],
  [
    15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10,
    3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5,
    0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15,
    13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9,
  ],
  [
    10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8,
    13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1,
    13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7,
    1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12,
  ],
  [
    7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15,
    13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9,
    10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4,
    3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14,
  ],
  [
    2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9,
    14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6,
    4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14,
    11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3,
  ],
  [
    12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11,
    10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8,
    9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6,
    4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13,
  ],
  [
    4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1,
    13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6,
    1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2,
    6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12,
  ],
  [
    13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7,
    1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2,
    7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8,
    2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11,
  ],
];

function getBit64(hi: number, lo: number, pos1Based: number): number {
  if (pos1Based <= 32) {
    return (hi >>> (32 - pos1Based)) & 1;
  }
  return (lo >>> (64 - pos1Based)) & 1;
}

function permute64(hi: number, lo: number, table: readonly number[]): [number, number] {
  let outHi = 0;
  let outLo = 0;
  for (let i = 0; i < 32; i++) {
    outHi = ((outHi << 1) | getBit64(hi, lo, table[i])) >>> 0;
  }
  for (let i = 32; i < 64; i++) {
    outLo = ((outLo << 1) | getBit64(hi, lo, table[i])) >>> 0;
  }
  return [outHi, outLo];
}

function desKeySchedule(keyBytes: Uint8Array, offset: number): Array<[number, number]> {
  const hi =
    ((keyBytes[offset] << 24) |
      (keyBytes[offset + 1] << 16) |
      (keyBytes[offset + 2] << 8) |
      keyBytes[offset + 3]) >>>
    0;
  const lo =
    ((keyBytes[offset + 4] << 24) |
      (keyBytes[offset + 5] << 16) |
      (keyBytes[offset + 6] << 8) |
      keyBytes[offset + 7]) >>>
    0;

  let c = 0;
  let d = 0;
  for (let i = 0; i < 28; i++) c = ((c << 1) | getBit64(hi, lo, DES_PC1[i])) >>> 0;
  for (let i = 28; i < 56; i++) d = ((d << 1) | getBit64(hi, lo, DES_PC1[i])) >>> 0;

  const subkeys: Array<[number, number]> = [];
  for (let r = 0; r < 16; r++) {
    const sh = DES_SHIFTS[r];
    c = (((c << sh) | (c >>> (28 - sh))) & 0x0fffffff) >>> 0;
    d = (((d << sh) | (d >>> (28 - sh))) & 0x0fffffff) >>> 0;
    let skHi = 0; // top 24 bits (bits 1..24 of 48-bit subkey)
    let skLo = 0; // bottom 24 bits (bits 25..48 of 48-bit subkey)
    for (let i = 0; i < 24; i++) {
      const p = DES_PC2[i];
      const bit = p <= 28 ? (c >>> (28 - p)) & 1 : (d >>> (56 - p)) & 1;
      skHi = ((skHi << 1) | bit) >>> 0;
    }
    for (let i = 24; i < 48; i++) {
      const p = DES_PC2[i];
      const bit = p <= 28 ? (c >>> (28 - p)) & 1 : (d >>> (56 - p)) & 1;
      skLo = ((skLo << 1) | bit) >>> 0;
    }
    subkeys.push([skHi, skLo]);
  }
  return subkeys;
}

function desBlock(hi: number, lo: number, subkeys: Array<[number, number]>, decrypt: boolean): [number, number] {
  let [l, r] = permute64(hi, lo, DES_IP);

  for (let round = 0; round < 16; round++) {
    const [skHi, skLo] = subkeys[decrypt ? 15 - round : round];
    let eHi = 0;
    let eLo = 0;
    for (let i = 0; i < 24; i++) {
      eHi = ((eHi << 1) | ((r >>> (32 - DES_E[i])) & 1)) >>> 0;
    }
    for (let i = 24; i < 48; i++) {
      eLo = ((eLo << 1) | ((r >>> (32 - DES_E[i])) & 1)) >>> 0;
    }
    eHi = (eHi ^ skHi) >>> 0;
    eLo = (eLo ^ skLo) >>> 0;

    let sOut = 0;
    for (let s = 0; s < 4; s++) {
      const b6 = (eHi >>> ((3 - s) * 6)) & 0x3f;
      const row = ((b6 & 0x20) >>> 4) | (b6 & 1);
      const col = (b6 >>> 1) & 0x0f;
      sOut = ((sOut << 4) | DES_SBOX[s][row * 16 + col]) >>> 0;
    }
    for (let s = 0; s < 4; s++) {
      const b6 = (eLo >>> ((3 - s) * 6)) & 0x3f;
      const row = ((b6 & 0x20) >>> 4) | (b6 & 1);
      const col = (b6 >>> 1) & 0x0f;
      sOut = ((sOut << 4) | DES_SBOX[s + 4][row * 16 + col]) >>> 0;
    }

    let fOut = 0;
    for (let i = 0; i < 32; i++) {
      fOut = ((fOut << 1) | ((sOut >>> (32 - DES_P[i])) & 1)) >>> 0;
    }

    const nextL = r;
    const nextR = (l ^ fOut) >>> 0;
    l = nextL;
    r = nextR;
  }

  // Final swap (R16 || L16) before FP
  return permute64(r, l, DES_FP);
}

const QQ_QRC_KEY_BYTES = TEXT_ENCODER.encode('!@#)(*$%123ZXC!@!@#)(NHL');
const QQ_SK1 = desKeySchedule(QQ_QRC_KEY_BYTES, 0);
const QQ_SK2 = desKeySchedule(QQ_QRC_KEY_BYTES, 8);
const QQ_SK3 = desKeySchedule(QQ_QRC_KEY_BYTES, 16);

function transform3DesEcb(
  input: Uint8Array,
  order: 'qq_decrypt' | 'qq_encrypt' | 'std_decrypt'
): Uint8Array {
  const usableLen = input.length - (input.length % 8);
  const out = new Uint8Array(usableLen);
  for (let off = 0; off < usableLen; off += 8) {
    let hi = ((input[off] << 24) | (input[off + 1] << 16) | (input[off + 2] << 8) | input[off + 3]) >>> 0;
    let lo = ((input[off + 4] << 24) | (input[off + 5] << 16) | (input[off + 6] << 8) | input[off + 7]) >>> 0;

    if (order === 'qq_decrypt') {
      [hi, lo] = desBlock(hi, lo, QQ_SK1, true);
      [hi, lo] = desBlock(hi, lo, QQ_SK2, false);
      [hi, lo] = desBlock(hi, lo, QQ_SK3, true);
    } else if (order === 'qq_encrypt') {
      [hi, lo] = desBlock(hi, lo, QQ_SK3, false);
      [hi, lo] = desBlock(hi, lo, QQ_SK2, true);
      [hi, lo] = desBlock(hi, lo, QQ_SK1, false);
    } else {
      [hi, lo] = desBlock(hi, lo, QQ_SK3, true);
      [hi, lo] = desBlock(hi, lo, QQ_SK2, false);
      [hi, lo] = desBlock(hi, lo, QQ_SK1, true);
    }

    out[off] = (hi >>> 24) & 0xff;
    out[off + 1] = (hi >>> 16) & 0xff;
    out[off + 2] = (hi >>> 8) & 0xff;
    out[off + 3] = hi & 0xff;
    out[off + 4] = (lo >>> 24) & 0xff;
    out[off + 5] = (lo >>> 16) & 0xff;
    out[off + 6] = (lo >>> 8) & 0xff;
    out[off + 7] = lo & 0xff;
  }
  return out;
}

export function unescapeXmlEntities(str: string): string {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Extracts raw QRC lines from QQ Music XML wrapper (`<Lyric_1 LyricType="1" LyricContent="..."/>`).
 * If the string is already plain QRC/LRC text, returns it directly.
 */
export function extractQrcLyricContentFromXml(raw: string): string {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return '';
  const attrMatch = /LyricContent\s*=\s*"([\s\S]*?)"/i.exec(trimmed) ?? /LyricContent\s*=\s*'([\s\S]*?)'/i.exec(trimmed);
  if (attrMatch?.[1]) {
    return unescapeXmlEntities(attrMatch[1]).replace(/^\uFEFF/, '').trim();
  }
  return trimmed;
}

/**
 * Decodes QQ Music QRC payload (hex-encoded 3DES-ECB + zlib, base64-encoded 3DES/plaintext,
 * or direct XML/QRC plaintext) into plaintext QRC lines.
 */
export function decodeQqQrcPayload(payload: string): string | null {
  const trimmed = (payload ?? '').trim();
  if (!trimmed) return null;

  // Already plaintext XML or QRC/LRC
  if (trimmed.includes('LyricContent=') || /^\[\d+,\d+\]/m.test(trimmed) || /^\[\d{1,2}:\d{2}/m.test(trimmed)) {
    return extractQrcLyricContentFromXml(trimmed);
  }

  let cipherBytes: Uint8Array;
  if (/^[0-9a-fA-F\s]+$/.test(trimmed) && trimmed.replace(/\s+/g, '').length >= 16) {
    try {
      cipherBytes = hexToBytes(trimmed);
    } catch {
      return null;
    }
  } else {
    try {
      const b64Bytes = base64ToBytes(trimmed);
      const asText = TEXT_DECODER.decode(b64Bytes).replace(/^\uFEFF/, '').trim();
      if (asText.includes('LyricContent=') || /^\[\d+,\d+\]/m.test(asText) || /^\[\d{1,2}:\d{2}/m.test(asText)) {
        return extractQrcLyricContentFromXml(asText);
      }
      cipherBytes = b64Bytes;
    } catch {
      return null;
    }
  }

  if (cipherBytes.length < 8) return null;

  // Try QQ key order first (D_K1 -> E_K2 -> D_K3), then standard EDE order (D_K3 -> E_K2 -> D_K1)
  for (const mode of ['qq_decrypt', 'std_decrypt'] as const) {
    try {
      const decrypted = transform3DesEcb(cipherBytes, mode);
      const inflated = inflateZlibSync(decrypted);
      const text = TEXT_DECODER.decode(inflated).replace(/^\uFEFF/, '').trim();
      if (text) {
        return extractQrcLyricContentFromXml(text);
      }
    } catch {
      // Try next order
    }
  }
  return null;
}

/**
 * Clean-room QQ QRC hex encoder (UTF-8 -> zlib -> zero-padded 8-byte blocks -> 3DES-ECB -> HEX)
 * for deterministic round-trip verification tests.
 */
export function encodeQqQrcHex(xmlOrQrcPlaintext: string): string {
  const raw = TEXT_ENCODER.encode(xmlOrQrcPlaintext);
  const zipped = deflateZlibStoredSync(raw);
  const paddedLen = Math.ceil(zipped.length / 8) * 8;
  const padded = new Uint8Array(paddedLen);
  padded.set(zipped);
  const encrypted = transform3DesEcb(padded, 'qq_encrypt');
  return bytesToHex(encrypted);
}
