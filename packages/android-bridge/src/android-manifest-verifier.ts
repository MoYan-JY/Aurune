// SPDX-License-Identifier: GPL-3.0-only

import type {
  AndroidUpdateArtifact,
  AndroidUpdateChannelRelease,
  AndroidUpdateManifest,
} from '@meloharbor/shared';

/**
 * Unified Ed25519 SPKI Public Key (identical to Electron desktop & AGENTS.md Section 2).
 * Private key stays strictly offline in `D:\AI-My Player\MeloHarbor-Release-Keys\`.
 */
export const AURUNE_UNIFIED_ED25519_PUBLIC_KEY_PEM = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEADquCerA3o3DQDwtTLmFQUJ+DEiwVic6xSGYk8Cjn/gs=',
  '-----END PUBLIC KEY-----',
].join('\n');

const SAFE_APK_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.apk$/i;
const SAFE_ZIP_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.zip$/i;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

function decodeBase64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toArrayBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(bytes.byteLength);
  const view = new Uint8Array(buf);
  view.set(bytes);
  return view;
}

function pemToSpkiDerBytes(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');
  return decodeBase64ToBytes(body);
}

/**
 * Pure WebCrypto Ed25519 verifier (zero node:* imports, works in Android WebView & Node 22 Vitest).
 */
export async function verifyAndroidManifestSignature(
  manifestBytes: Uint8Array,
  signatureBase64OrBytes: string | Uint8Array,
  publicKeyPem: string = AURUNE_UNIFIED_ED25519_PUBLIC_KEY_PEM
): Promise<boolean> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return false;
    const spkiBytes = pemToSpkiDerBytes(publicKeyPem);
    const sigBytes =
      typeof signatureBase64OrBytes === 'string'
        ? decodeBase64ToBytes(signatureBase64OrBytes)
        : toArrayBufferView(signatureBase64OrBytes);
    if (sigBytes.length !== 64) return false;

    const cryptoKey = await subtle.importKey('spki', spkiBytes, { name: 'Ed25519' }, false, ['verify']);
    return await subtle.verify('Ed25519', cryptoKey, sigBytes, toArrayBufferView(manifestBytes));
  } catch {
    return false;
  }
}

export function isAllowedAndroidUpdateUrl(rawUrl: string, allowLoopbackHttp = true): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.username || u.password) return false;
    if (u.protocol === 'https:') return true;
    if (allowLoopbackHttp && u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isValidSha256Hex(hex: string): boolean {
  return SHA256_HEX_RE.test((hex || '').trim());
}

export function isSafeApkFileName(fileName: string): boolean {
  const s = (fileName || '').trim();
  return SAFE_APK_FILENAME_RE.test(s) && !s.includes('..') && !s.includes('/') && !s.includes('\\');
}

export function isSafeZipFileName(fileName: string): boolean {
  const s = (fileName || '').trim();
  return SAFE_ZIP_FILENAME_RE.test(s) && !s.includes('..') && !s.includes('/') && !s.includes('\\');
}

export interface ParsedAndroidWebPatch {
  fileName: string;
  size: number;
  sha256: string;
  nativeMinVersionCode: number;
  fileCount: number;
  urls: string[];
}

export interface ParsedAndroidStableRelease {
  ok: boolean;
  release?: AndroidUpdateChannelRelease;
  artifact?: AndroidUpdateArtifact;
  webPatch?: ParsedAndroidWebPatch | null;
  error?: string;
}

/**
 * Forward-compatible parser for `manifest-android.json`:
 * - Strictly enforces `platform === 'android'` and `channels.stable` single channel (AGENTS.md Section 1).
 * - Safely ignores unknown future extension fields (e.g. `platforms`, `arm64-v9a`, `rolloutPercent`, etc.).
 * - Validates HTTPS URLs, single-segment `.apk` fileName, positive size, and 64-char SHA-256 hex.
 */
export function parseAndroidManifestForwardCompat(
  rawJsonText: string,
  options?: { abi?: string; allowLoopbackHttp?: boolean }
): ParsedAndroidStableRelease {
  let obj: unknown;
  try {
    obj = JSON.parse(rawJsonText);
  } catch {
    return { ok: false, error: 'manifest-android.json 不是有效的 JSON' };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: 'manifest-android.json 顶层必须为对象' };
  }
  const m = obj as Partial<AndroidUpdateManifest>;
  if (m.schemaVersion !== 1 || m.platform !== 'android') {
    return { ok: false, error: '清单 schemaVersion 或 platform 不匹配 android' };
  }

  // Strictly consume ONLY channels.stable (never expose or read beta channel!)
  const stable = m.channels?.stable;
  if (!stable || typeof stable !== 'object') {
    return { ok: false, error: '清单缺少 channels.stable 正式通道定义' };
  }
  if (!stable.version || typeof stable.versionCode !== 'number' || stable.versionCode <= 0) {
    return { ok: false, error: 'channels.stable 缺少合法 version 或 versionCode' };
  }

  const abi = options?.abi || 'arm64-v8a';
  const art = stable.artifacts?.[abi];
  if (!art || typeof art !== 'object') {
    return { ok: false, error: `清单缺少目标架构 ${abi} 的 APK 制品定义` };
  }
  if (!isSafeApkFileName(art.fileName)) {
    return { ok: false, error: `非法 APK 文件名: ${art.fileName}` };
  }
  if (typeof art.size !== 'number' || art.size <= 0) {
    return { ok: false, error: 'APK 体积字段非法' };
  }
  if (!isValidSha256Hex(art.sha256)) {
    return { ok: false, error: 'APK SHA-256 摘要格式非法' };
  }
  const allowLoopback = options?.allowLoopbackHttp ?? false;
  if (!Array.isArray(art.urls) || art.urls.length === 0 || !art.urls.every((u) => isAllowedAndroidUpdateUrl(u, allowLoopback))) {
    return { ok: false, error: 'APK 下载地址未通过 HTTPS 安全白名单校验' };
  }

  // Optional forward-compatible incremental webPatch
  let webPatch: ParsedAndroidWebPatch | null = null;
  const rawPatch = (stable as unknown as { webPatch?: Record<string, unknown> }).webPatch;
  if (rawPatch && typeof rawPatch === 'object') {
    const pName = String(rawPatch.fileName || '').trim();
    const pSize = Number(rawPatch.size || 0);
    const pSha = String(rawPatch.sha256 || '').trim().toLowerCase();
    const pMinNative = Number(rawPatch.nativeMinVersionCode ?? stable.versionCode);
    const pFileCount = Math.max(0, Number(rawPatch.fileCount || 0));
    const pUrls = Array.isArray(rawPatch.urls)
      ? rawPatch.urls.map((u) => String(u || '').trim()).filter((u) => isAllowedAndroidUpdateUrl(u, allowLoopback))
      : [];
    if (isSafeZipFileName(pName) && pSize > 0 && isValidSha256Hex(pSha) && pUrls.length > 0) {
      webPatch = {
        fileName: pName,
        size: pSize,
        sha256: pSha,
        nativeMinVersionCode: Number.isFinite(pMinNative) ? pMinNative : stable.versionCode,
        fileCount: Number.isFinite(pFileCount) ? pFileCount : 0,
        urls: pUrls,
      };
    }
  }

  return { ok: true, release: stable, artifact: art, webPatch };
}

export interface AndroidUpdateActionDecision {
  hasUpdate: boolean;
  action: 'none' | 'delta_patch' | 'download_and_fileprovider_install' | 'open_store_page';
  targetUrl?: string;
  fileName?: string;
  sha256?: string;
  size?: number;
  version?: string;
  displayVersion?: string;
  highlights?: string[];
  forceUpdate?: boolean;
}

/**
 * Decides update action strictly separating `direct` (delta_patch or APK + FileProvider) and `store` (redirect only) flavors.
 */
export function resolveAndroidUpdateDecision(params: {
  flavor: 'direct' | 'store';
  currentVersionCode: number;
  currentNativeVersionCode?: number;
  release: AndroidUpdateChannelRelease;
  artifact: AndroidUpdateArtifact;
  webPatch?: ParsedAndroidWebPatch | null;
}): AndroidUpdateActionDecision {
  if (params.release.versionCode <= params.currentVersionCode) {
    return { hasUpdate: false, action: 'none' };
  }

  if (params.flavor === 'store') {
    const storeUrl =
      params.release.storeUrls?.googlePlay?.trim() ||
      params.release.storeUrls?.githubRelease?.trim() ||
      params.release.releaseNotesUrl?.trim() ||
      'https://github.com/MoYan-JY/Aurune/releases/latest';
    return {
      hasUpdate: true,
      action: 'open_store_page',
      targetUrl: storeUrl,
      version: params.release.version,
      displayVersion: params.release.displayVersion,
      highlights: params.release.highlights ?? [],
      forceUpdate: Boolean(params.release.forceUpdate),
    };
  }

  const nativeCode = params.currentNativeVersionCode ?? params.currentVersionCode;
  if (params.webPatch && nativeCode >= params.webPatch.nativeMinVersionCode) {
    return {
      hasUpdate: true,
      action: 'delta_patch',
      targetUrl: params.webPatch.urls[0],
      fileName: params.webPatch.fileName,
      sha256: params.webPatch.sha256,
      size: params.webPatch.size,
      version: params.release.version,
      displayVersion: params.release.displayVersion,
      highlights: params.release.highlights ?? [],
      forceUpdate: Boolean(params.release.forceUpdate),
    };
  }

  return {
    hasUpdate: true,
    action: 'download_and_fileprovider_install',
    targetUrl: params.artifact.urls[0],
    fileName: params.artifact.fileName,
    sha256: params.artifact.sha256,
    size: params.artifact.size,
    version: params.release.version,
    displayVersion: params.release.displayVersion,
    highlights: params.release.highlights ?? [],
    forceUpdate: Boolean(params.release.forceUpdate),
  };
}
