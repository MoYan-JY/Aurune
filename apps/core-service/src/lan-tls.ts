// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import crypto from 'node:crypto';

export interface SelfSignedLanTlsBundle {
  keyPem: string;
  certPem: string;
  fingerprintSha256: string;
}

function derLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derSequence(items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}

function derInteger(bytes: Buffer): Buffer {
  let b = bytes;
  while (b.length > 1 && b[0] === 0x00 && (b[1] & 0x80) === 0) {
    b = b.subarray(1);
  }
  if (b.length === 0 || (b[0] & 0x80) !== 0) {
    b = Buffer.concat([Buffer.from([0x00]), b]);
  }
  return derTag(0x02, b);
}

function derOid(dotOid: string): Buffer {
  const parts = dotOid.split('.').map((p) => Number(p));
  const out: number[] = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i];
    const enc: number[] = [v & 0x7f];
    v >>>= 7;
    while (v > 0) {
      enc.unshift((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    out.push(...enc);
  }
  return derTag(0x06, Buffer.from(out));
}

function derBitString(bytes: Buffer, unusedBits = 0): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([unusedBits]), bytes]));
}

function derOctetString(bytes: Buffer): Buffer {
  return derTag(0x04, bytes);
}

function derUtf8String(text: string): Buffer {
  return derTag(0x0c, Buffer.from(text, 'utf8'));
}

function derUtcTime(date: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yy = String(date.getUTCFullYear()).slice(-2);
  const str =
    yy +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z';
  return derTag(0x17, Buffer.from(str, 'ascii'));
}

function derExtension(oid: string, critical: boolean, valueDer: Buffer): Buffer {
  const items: Buffer[] = [derOid(oid)];
  if (critical) {
    items.push(Buffer.from([0x01, 0x01, 0xff])); // BOOLEAN TRUE
  }
  items.push(derOctetString(valueDer));
  return derSequence(items);
}

function parseIpv4Bytes(ip: string): Buffer | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return Buffer.from(nums);
}

function derToPem(label: string, der: Buffer): string {
  const b64 = der.toString('base64');
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

/**
 * Pure Node.js (`node:crypto`) RFC 5280 X.509 v3 self-signed ECDSA P-256 TLS certificate generator.
 * Zero external OpenSSL CLI dependency; includes Subject Alternative Names (localhost, 127.0.0.1, LAN IP)
 * so LAN Stage Gateway remote control runs strictly over TLS 1.2/1.3 (HTTPS + WSS).
 */
export function generateSelfSignedLanCert(lanIp?: string | null): SelfSignedLanTlsBundle {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });

  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

  const serialBytes = crypto.randomBytes(16);
  serialBytes[0] = (serialBytes[0] & 0x7f) | 0x01; // Strictly positive 128-bit serial

  // ecdsa-with-SHA256 (1.2.840.10045.4.3.2), no NULL parameters per RFC 5758
  const sigAlg = derSequence([derOid('1.2.840.10045.4.3.2')]);

  // Subject & Issuer: CN=Aurune Local Stage Gateway, O=Aurune
  const nameDer = derSequence([
    derSet([derSequence([derOid('2.5.4.10'), derUtf8String('Aurune')])]),
    derSet([derSequence([derOid('2.5.4.3'), derUtf8String('Aurune Local Stage Gateway')])]),
  ]);

  const now = new Date();
  const notBefore = new Date(now.getTime() - 5 * 60_000);
  const notAfter = new Date(now.getTime() + 365 * 24 * 60 * 60_000);
  const validity = derSequence([derUtcTime(notBefore), derUtcTime(notAfter)]);

  // SubjectAlternativeName (2.5.29.17): DNS:localhost, IP:127.0.0.1, + optional LAN IPv4
  const sanEntries: Buffer[] = [
    derTag(0x82, Buffer.from('localhost', 'ascii')),
    derTag(0x87, Buffer.from([127, 0, 0, 1])),
  ];
  if (lanIp && lanIp !== '127.0.0.1') {
    const ipBytes = parseIpv4Bytes(lanIp);
    if (ipBytes) {
      sanEntries.push(derTag(0x87, ipBytes));
    }
  }

  const extensions = derSequence([
    // BasicConstraints (2.5.29.19): CA=FALSE
    derExtension('2.5.29.19', true, derSequence([])),
    // KeyUsage (2.5.29.15): digitalSignature (bit 0 = 0x80)
    derExtension('2.5.29.15', true, derBitString(Buffer.from([0x80]), 7)),
    // ExtendedKeyUsage (2.5.29.37): id-kp-serverAuth (1.3.6.1.5.5.7.3.1)
    derExtension('2.5.29.37', false, derSequence([derOid('1.3.6.1.5.5.7.3.1')])),
    // SubjectAltName (2.5.29.17)
    derExtension('2.5.29.17', false, derSequence(sanEntries)),
  ]);

  const tbsCertificate = derSequence([
    derTag(0xa0, derInteger(Buffer.from([0x02]))), // v3 (2)
    derInteger(serialBytes),
    sigAlg,
    nameDer, // issuer
    validity,
    nameDer, // subject
    spkiDer, // subjectPublicKeyInfo
    derTag(0xa3, extensions), // [3] EXPLICIT Extensions
  ]);

  const signature = crypto.sign('sha256', tbsCertificate, privateKey);
  const certDer = derSequence([tbsCertificate, sigAlg, derBitString(signature, 0)]);
  const certPem = derToPem('CERTIFICATE', certDer);

  // Self-validate with Node's OpenSSL X509Certificate parser
  const parsed = new crypto.X509Certificate(certPem);
  return {
    keyPem,
    certPem,
    fingerprintSha256: parsed.fingerprint256,
  };
}
