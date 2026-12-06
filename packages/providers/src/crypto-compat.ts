// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

/**
 * Universal zero-Node-dependency crypto & encoding helpers that run identically
 * in Node 20+, Electron Main/Renderer, Modern Browsers, and Android Capacitor WebView.
 */

// ---- Pure-TS RFC 1321 MD5 (UTF-8 input -> lowercase 32-char hex) ----

const MD5_SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}

function rotl(x: number, c: number): number {
  return ((x << c) | (x >>> (32 - c))) >>> 0;
}

function toHexLE(n: number): string {
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
  }
  return out;
}

export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const padLen = ((bytes.length + 8) % 64 === 0 ? 0 : 64 - ((bytes.length + 8) % 64)) + bytes.length + 8;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 8, bitLen >>> 0, true);
  view.setUint32(padLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const M = new Uint32Array(16);
  for (let offset = 0; offset < padLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const nextF = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rotl(nextF, MD5_SHIFTS[i])) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  return toHexLE(a0) + toHexLE(b0) + toHexLE(c0) + toHexLE(d0);
}

// ---- Universal Base64 / UTF-8 / Hex / Random helpers ----

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function utf8ToBase64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

export function base64ToUtf8(b64: string): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(base64ToBytes(b64));
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function randomBytesCompat(len: number): Uint8Array {
  const out = new Uint8Array(len);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(out);
  } else {
    for (let i = 0; i < len; i++) {
      out[i] = Math.floor(Math.random() * 256);
    }
  }
  return out;
}

export function randomHexCompat(byteLen: number): string {
  return bytesToHex(randomBytesCompat(byteLen));
}

export function randomUuidCompat(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const b = randomBytesCompat(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = bytesToHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ---- Universal ASN.1 DER + WebCrypto ECDSA P-256 (Qishui Ticket-Guard CSR & Request Signing) ----

export function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

export function derEncode(tag: number, ...values: Uint8Array[]): Uint8Array {
  const value = concatBytes(...values);
  let lenBytes: Uint8Array;
  if (value.length < 128) {
    lenBytes = new Uint8Array([value.length]);
  } else if (value.length < 256) {
    lenBytes = new Uint8Array([0x81, value.length]);
  } else {
    lenBytes = new Uint8Array([0x82, (value.length >> 8) & 0xff, value.length & 0xff]);
  }
  return concatBytes(new Uint8Array([tag]), lenBytes, value);
}

function derIntegerFromUnsigned(raw: Uint8Array): Uint8Array {
  let start = 0;
  while (start < raw.length - 1 && raw[start] === 0) start += 1;
  const trimmed = raw.subarray(start);
  if ((trimmed[0] & 0x80) !== 0) {
    return derEncode(0x02, new Uint8Array([0x00]), trimmed);
  }
  return derEncode(0x02, trimmed);
}

/**
 * Converts a WebCrypto IEEE P1363 ECDSA P-256 signature (64 bytes: r || s)
 * into ASN.1 DER SEQUENCE { INTEGER r, INTEGER s } matching OpenSSL / Node crypto.sign().
 */
export function p1363ToDerSignature(sig: Uint8Array): Uint8Array {
  if (sig.length !== 64) {
    // Already DER-encoded (e.g. from native platform signer)
    if (sig.length > 8 && sig[0] === 0x30) return sig;
    throw new Error(`Unexpected ECDSA P-256 signature length: ${sig.length}`);
  }
  const r = derIntegerFromUnsigned(sig.subarray(0, 32));
  const s = derIntegerFromUnsigned(sig.subarray(32, 64));
  return derEncode(0x30, r, s);
}

function wrapPem(label: string, derBytes: Uint8Array): string {
  const b64 = bytesToBase64(derBytes);
  const lines = b64.match(/.{1,64}/g) ?? [b64];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

function unwrapPem(pem: string): Uint8Array {
  const stripped = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  return base64ToBytes(stripped);
}

interface CryptoKeyLike {
  readonly type?: string;
}

interface SubtleCryptoLike {
  generateKey(
    algorithm: { name: string; namedCurve: string },
    extractable: boolean,
    keyUsages: string[]
  ): Promise<{ publicKey: CryptoKeyLike; privateKey: CryptoKeyLike }>;
  importKey(
    format: 'pkcs8',
    keyData: ArrayBuffer,
    algorithm: { name: string; namedCurve: string },
    extractable: boolean,
    keyUsages: string[]
  ): Promise<CryptoKeyLike>;
  exportKey(format: 'spki' | 'pkcs8', key: CryptoKeyLike): Promise<ArrayBuffer>;
  sign(
    algorithm: { name: string; hash: string },
    key: CryptoKeyLike,
    data: ArrayBuffer
  ): Promise<ArrayBuffer>;
}

function getSubtleCrypto(): SubtleCryptoLike {
  const subtle = (globalThis.crypto as unknown as { subtle?: SubtleCryptoLike } | undefined)?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto SubtleCrypto is unavailable in this runtime');
  }
  return subtle;
}

const importedKeyCache = new Map<string, CryptoKeyLike>();

async function importPkcs8P256PrivateKey(pkcs8Pem: string): Promise<CryptoKeyLike> {
  const cached = importedKeyCache.get(pkcs8Pem);
  if (cached) return cached;
  const subtle = getSubtleCrypto();
  const derKey = unwrapPem(pkcs8Pem);
  const key = await subtle.importKey(
    'pkcs8',
    derKey.buffer.slice(derKey.byteOffset, derKey.byteOffset + derKey.byteLength) as ArrayBuffer,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  if (importedKeyCache.size > 16) importedKeyCache.clear();
  importedKeyCache.set(pkcs8Pem, key);
  return key;
}

export async function signEcP256DerBase64(pkcs8Pem: string, content: string): Promise<string> {
  const subtle = getSubtleCrypto();
  const key = await importPkcs8P256PrivateKey(pkcs8Pem);
  const data = new TextEncoder().encode(content);
  const rawSig = new Uint8Array(
    await subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
    )
  );
  return bytesToBase64(p1363ToDerSignature(rawSig));
}

/**
 * Generates a fresh ECDSA P-256 key pair and PKCS#10 Certificate Signing Request (CSR)
 * byte-compatible with Qishui car-protocol `bd-ticket-guard-client-csr`.
 */
export async function createEcP256GuardCsr(): Promise<{ guardKey: string; csr: string }> {
  const subtle = getSubtleCrypto();
  const pair = await subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const spki = new Uint8Array(await subtle.exportKey('spki', pair.publicKey));
  const pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey));
  const te = new TextEncoder();

  const subjectParts = (
    [
      [3, 'bd-ticket-guard'],
      [11, ''],
      [10, ''],
    ] as const
  ).map(([oidLast, val]) =>
    derEncode(
      0x31,
      derEncode(
        0x30,
        derEncode(0x06, new Uint8Array([0x55, 0x04, oidLast])),
        derEncode(0x0c, te.encode(val))
      )
    )
  );
  const subject = derEncode(0x30, ...subjectParts);
  const certReqInfo = derEncode(
    0x30,
    derEncode(0x02, new Uint8Array([0])),
    subject,
    spki,
    derEncode(0xa0)
  );

  // OID 1.2.840.10045.4.3.2 (ecdsa-with-SHA256)
  const algorithm = derEncode(0x30, derEncode(0x06, hexToBytes('2a8648ce3d040302')));
  const rawSig = new Uint8Array(
    await subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      pair.privateKey,
      certReqInfo.buffer.slice(certReqInfo.byteOffset, certReqInfo.byteOffset + certReqInfo.byteLength) as ArrayBuffer
    )
  );
  const derSig = p1363ToDerSignature(rawSig);
  const csrDer = derEncode(
    0x30,
    certReqInfo,
    algorithm,
    derEncode(0x03, new Uint8Array([0]), derSig)
  );

  const csrPem = wrapPem('CERTIFICATE REQUEST', csrDer);
  const guardKeyPem = wrapPem('PRIVATE KEY', pkcs8);
  return {
    guardKey: guardKeyPem,
    csr: utf8ToBase64(csrPem),
  };
}
