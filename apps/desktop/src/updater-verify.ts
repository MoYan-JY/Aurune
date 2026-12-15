// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type {
  UpdateAppPatchArtifact,
  UpdateArtifact,
  UpdateChannel,
  UpdateChannelRelease,
  UpdateManifest,
  UpdatePatchFileEntry,
  UpdatePlatformArtifacts,
} from '@meloharbor/shared';

/**
 * Built-in Ed25519 SPKI Public Key (offline private key is NEVER committed to Git).
 * Rotate by running `node scripts/generate-update-keys.mjs` and replacing this constant.
 */
export const MELOHARBOR_UPDATE_PUBLIC_KEY_PEM = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEADquCerA3o3DQDwtTLmFQUJ+DEiwVic6xSGYk8Cjn/gs=',
  '-----END PUBLIC KEY-----',
].join('\n');

function isPackagedAsarRuntime(): boolean {
  try {
    const execDir = typeof __dirname === 'string' ? __dirname.toLowerCase() : '';
    const hasResources = Boolean((process as { resourcesPath?: string }).resourcesPath);
    const isDefaultApp = Boolean((process as { defaultApp?: boolean }).defaultApp);
    return hasResources && !isDefaultApp && execDir.includes('app.asar');
  } catch {
    return false;
  }
}

export function getEffectiveUpdatePublicKeyPem(overridePem?: string): string {
  const fromOverride = overridePem?.trim();
  if (fromOverride) return fromOverride;
  // Security hardening: NEVER allow environment-variable public key spoofing inside packaged production builds
  if (!isPackagedAsarRuntime()) {
    const fromEnv = process.env.MELOHARBOR_UPDATE_PUBLIC_KEY_OVERRIDE?.trim();
    if (fromEnv) return fromEnv.replace(/\\n/g, '\n');
  }
  return MELOHARBOR_UPDATE_PUBLIC_KEY_PEM;
}

export interface ParsedSemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<number | string>;
  raw: string;
}

const SEMVER_RE =
  /^(?:(?:beta|alpha|rc)\s+)?v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z.-]+))?$/i;

export function parseSemVer(input: string): ParsedSemVer | null {
  const trimmed = String(input || '').trim();
  const m = SEMVER_RE.exec(trimmed);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const prerelease: Array<number | string> = m[4]
    ? m[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part.toLowerCase()))
    : [];
  return { major, minor, patch, prerelease, raw: trimmed };
}

/**
 * Strict SemVer 2.0.0 comparator with prerelease precedence:
 * e.g. 2.2.0-beta.0 < 2.2.0-beta.1 < 2.2.0-beta.10 < 2.2.0-rc.1 < 2.2.0 < 2.2.1
 */
export function compareSemVer(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemVer(a);
  const pb = parseSemVer(b);
  if (!pa || !pb) {
    throw new Error(`Invalid SemVer comparison: "${a}" vs "${b}"`);
  }

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  // Release version ALWAYS has higher precedence than any prerelease
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const maxLen = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < maxLen; i++) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;

    const aNum = typeof ai === 'number';
    const bNum = typeof bi === 'number';
    if (aNum && bNum) return ai < bi ? -1 : 1;
    // SemVer 2.0.0: numeric identifiers always have lower precedence than non-numeric identifiers
    if (aNum && !bNum) return -1;
    if (!aNum && bNum) return 1;
    return String(ai) < String(bi) ? -1 : 1;
  }
  return 0;
}

const SINGLE_SEGMENT_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const WINDOWS_RESERVED_BASENAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

/**
 * Prevents path traversal, alternate data streams, command injection, and Windows reserved filenames.
 */
export function isSafeSingleSegmentFileName(fileName: string): boolean {
  const s = String(fileName || '');
  if (!SINGLE_SEGMENT_FILENAME_RE.test(s)) return false;
  if (s.includes('..') || s.includes('/') || s.includes('\\') || s.includes(':')) return false;
  if (WINDOWS_RESERVED_BASENAME_RE.test(s)) return false;
  return true;
}

/**
 * Only allows HTTPS URLs (and optional http://127.0.0.1 or http://localhost for local test/intranet harnesses).
 * Rejects file:, javascript:, ftp:, embedded credentials, and non-loopback HTTP.
 */
export function isAllowedUpdateUrl(urlStr: string, allowLoopbackHttp = true): boolean {
  try {
    const u = new URL(String(urlStr || '').trim());
    if (u.username || u.password) return false;
    if (u.protocol === 'https:') return Boolean(u.hostname);
    if (
      allowLoopbackHttp &&
      u.protocol === 'http:' &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Cryptographically verifies an Ed25519 signature (Base64 encoded 64-byte raw signature)
 * over the exact raw bytes of `update-manifest.json`.
 */
export function verifyManifestSignature(
  rawManifestBytes: Buffer,
  signatureBase64: string,
  publicKeyPem?: string
): boolean {
  try {
    const cleanB64 = String(signatureBase64 || '').replace(/\s+/g, '');
    if (!cleanB64) return false;
    const sigBuf = Buffer.from(cleanB64, 'base64');
    if (sigBuf.length !== 64) return false;
    const pem = getEffectiveUpdatePublicKeyPem(publicKeyPem);
    return crypto.verify(null, rawManifestBytes, pem, sigBuf);
  } catch {
    return false;
  }
}

function validateArtifact(art: unknown, allowLoopbackHttp: boolean, label: string): UpdateArtifact {
  if (!art || typeof art !== 'object') {
    throw new Error(`Invalid update artifact (${label})`);
  }
  const a = art as Record<string, unknown>;
  const fileName = String(a.fileName ?? '');
  if (!isSafeSingleSegmentFileName(fileName)) {
    throw new Error(`Unsafe update fileName (${label}): ${fileName}`);
  }
  const size = Number(a.size);
  if (!Number.isFinite(size) || size <= 0 || !Number.isInteger(size)) {
    throw new Error(`Invalid update artifact size (${label})`);
  }
  const sha256 = String(a.sha256 ?? '').trim().toUpperCase();
  if (!/^[A-F0-9]{64}$/.test(sha256)) {
    throw new Error(`Invalid update artifact sha256 (${label})`);
  }
  if (!Array.isArray(a.urls) || a.urls.length === 0) {
    throw new Error(`Missing download URLs (${label})`);
  }
  const urls: string[] = [];
  for (const rawUrl of a.urls) {
    const u = String(rawUrl ?? '').trim();
    if (!isAllowedUpdateUrl(u, allowLoopbackHttp)) {
      throw new Error(`Disallowed update download URL (${label}): ${u}`);
    }
    urls.push(u);
  }
  return { fileName, size, sha256, urls };
}

const ALLOWED_PATCH_EXACT_PATHS = new Set([
  'LICENSE',
  'THIRD-PARTY-LICENSES.txt',
  'NOTICE',
  'DISCLAIMER.md',
  'resources/app.asar',
  'resources/LICENSE',
  'resources/app-patch-version.json',
  'Contents/Resources/LICENSE',
  'Contents/Resources/THIRD-PARTY-LICENSES.txt',
  'Contents/Resources/NOTICE',
  'Contents/Resources/DISCLAIMER.md',
  'Contents/Resources/app-patch-version.json',
]);

const ALLOWED_PATCH_PREFIXES = [
  'resources/core-service/',
  'resources/renderer/',
  'Contents/Resources/core-service/',
  'Contents/Resources/renderer/',
] as const;

const ALLOWED_MANAGED_DIRS = new Set([
  'resources/renderer',
  'resources/core-service',
  'Contents/Resources/renderer',
  'Contents/Resources/core-service',
]);

/**
 * Validates a list of ZIP archive entry paths BEFORE extraction to block Zip-Slip
 * (`..`, leading `/`, backslashes, drive letters, NUL bytes).
 */
export function validateZipEntryNames(entryNames: string[]): { ok: boolean; badEntry?: string } {
  for (const raw of entryNames) {
    const entry = String(raw ?? '');
    if (!entry) continue;
    if (
      entry.includes('\0') ||
      entry.startsWith('/') ||
      entry.startsWith('\\') ||
      entry.includes('\\') ||
      /^[A-Za-z]:/.test(entry) ||
      /(^|\/)\.\.(\/|$)/.test(entry)
    ) {
      return { ok: false, badEntry: entry };
    }
  }
  return { ok: true };
}

/**
 * Parses `codesign -dvv <App.app>` output to distinguish formally signed Apple Developer Team ID
 * builds from Ad-hoc (`Signature=adhoc` / `TeamIdentifier=not set`) builds.
 */
export function parseCodesignInfo(codesignStderrOrStdout: string): {
  signed: boolean;
  adHoc: boolean;
  teamId: string | null;
} {
  const text = String(codesignStderrOrStdout ?? '');
  if (!text.trim() || /code object is not signed at all/i.test(text)) {
    return { signed: false, adHoc: false, teamId: null };
  }
  const isAdHoc = /Signature=adhoc/i.test(text);
  const teamMatch = /^TeamIdentifier=([A-Z0-9]{6,20})$/im.exec(text);
  const rawTeam = teamMatch?.[1] ?? null;
  const teamId = rawTeam && rawTeam.toLowerCase() !== 'not' ? rawTeam : null;
  const signed = /Identifier=/i.test(text) || /Authority=/i.test(text) || isAdHoc;
  return {
    signed,
    adHoc: isAdHoc || (signed && !teamId),
    teamId,
  };
}

/**
 * Anti-Signature-Strip Guard (SEC-MAC-3):
 * If the currently installed macOS `.app` carries a formal Apple Developer Team ID,
 * strictly refuses any candidate update that is unsigned, Ad-hoc, or signed by a different Team ID!
 */
export function verifyMacSignatureContinuity(params: {
  current: { signed: boolean; adHoc: boolean; teamId: string | null };
  candidate: { signed: boolean; adHoc: boolean; teamId: string | null };
}): { ok: boolean; reason?: string } {
  if (params.current.signed && !params.current.adHoc && params.current.teamId) {
    if (!params.candidate.signed || params.candidate.adHoc || !params.candidate.teamId) {
      return {
        ok: false,
        reason: '安全拦截：当前版本为 Apple Developer 正式签名版，禁止被未签名或 Ad-hoc 社区版覆盖（防签名剥离）',
      };
    }
    if (params.candidate.teamId !== params.current.teamId) {
      return {
        ok: false,
        reason: `安全拦截：更新包 Team ID (${params.candidate.teamId}) 与当前安装签名 (${params.current.teamId}) 不一致`,
      };
    }
  }
  return { ok: true };
}

/**
 * Strictly validates a POSIX relative path inside an `app_patch` delta archive.
 * ONLY permits app-layer code and legal/compliance files — NEVER native binaries, EXEs, DLLs, macOS Mach-O binaries, or path traversal.
 * Note: `Contents/Resources/app.asar` is intentionally NOT whitelisted on macOS due to Electron 45 ASAR Integrity Validation.
 */
export function isSafePatchRelativePath(relPath: string): boolean {
  const s = String(relPath || '');
  if (!s || s.startsWith('/') || s.endsWith('/') || s.includes('\\') || s.includes(':')) return false;
  const segments = s.split('/');
  if (segments.length === 0 || segments.length > 10) return false;
  for (const seg of segments) {
    if (!isSafeSingleSegmentFileName(seg)) return false;
  }
  if (ALLOWED_PATCH_EXACT_PATHS.has(s)) return true;
  return ALLOWED_PATCH_PREFIXES.some((prefix) => s.startsWith(prefix));
}

export function isSafeManagedPatchDir(dirRel: string): boolean {
  return ALLOWED_MANAGED_DIRS.has(String(dirRel || ''));
}

function validateAppPatchArtifact(
  art: unknown,
  allowLoopbackHttp: boolean,
  label: string
): UpdateAppPatchArtifact {
  const base = validateArtifact(art, allowLoopbackHttp, label);
  const a = art as Record<string, unknown>;
  const electronVersion = String(a.electronVersion ?? '').trim();
  if (!parseSemVer(electronVersion)) {
    throw new Error(`Invalid app_patch electronVersion (${label}): ${electronVersion}`);
  }
  let koffiSha256: string | undefined;
  if (a.koffiSha256 !== undefined && a.koffiSha256 !== null && String(a.koffiSha256).trim() !== '') {
    koffiSha256 = String(a.koffiSha256).trim().toUpperCase();
    if (!/^[A-F0-9]{64}$/.test(koffiSha256)) {
      throw new Error(`Invalid app_patch koffiSha256 (${label})`);
    }
  }
  let asarSha256: string | undefined;
  if (a.asarSha256 !== undefined && a.asarSha256 !== null && String(a.asarSha256).trim() !== '') {
    asarSha256 = String(a.asarSha256).trim().toUpperCase();
    if (!/^[A-F0-9]{64}$/.test(asarSha256)) {
      throw new Error(`Invalid app_patch asarSha256 (${label})`);
    }
  }
  let desktopCodeSha256: string | undefined;
  if (
    a.desktopCodeSha256 !== undefined &&
    a.desktopCodeSha256 !== null &&
    String(a.desktopCodeSha256).trim() !== ''
  ) {
    desktopCodeSha256 = String(a.desktopCodeSha256).trim().toUpperCase();
    if (!/^[A-F0-9]{64}$/.test(desktopCodeSha256)) {
      throw new Error(`Invalid app_patch desktopCodeSha256 (${label})`);
    }
  }
  if (!Array.isArray(a.files) || a.files.length === 0 || a.files.length > 2000) {
    throw new Error(`Invalid app_patch files list (${label})`);
  }
  const seenPaths = new Set<string>();
  const files: UpdatePatchFileEntry[] = [];
  for (const rawEntry of a.files) {
    if (!rawEntry || typeof rawEntry !== 'object') {
      throw new Error(`Invalid app_patch file entry (${label})`);
    }
    const e = rawEntry as Record<string, unknown>;
    const relPath = String(e.path ?? '');
    const dedupeKey = relPath.normalize('NFC').toLowerCase();
    if (!isSafePatchRelativePath(relPath) || seenPaths.has(dedupeKey)) {
      throw new Error(`Disallowed or duplicate app_patch file path (${label}): ${relPath}`);
    }
    seenPaths.add(dedupeKey);
    const size = Number(e.size);
    if (!Number.isFinite(size) || size < 0 || !Number.isInteger(size)) {
      throw new Error(`Invalid app_patch file size (${label}): ${relPath}`);
    }
    const sha256 = String(e.sha256 ?? '').trim().toUpperCase();
    if (!/^[A-F0-9]{64}$/.test(sha256)) {
      throw new Error(`Invalid app_patch file sha256 (${label}): ${relPath}`);
    }
    files.push({ path: relPath, size, sha256 });
  }
  let managedDirs: string[] | undefined;
  if (Array.isArray(a.managedDirs)) {
    managedDirs = [];
    for (const d of a.managedDirs) {
      const ds = String(d ?? '').trim();
      if (!isSafeManagedPatchDir(ds)) {
        throw new Error(`Disallowed app_patch managedDir (${label}): ${ds}`);
      }
      if (!managedDirs.includes(ds)) managedDirs.push(ds);
    }
  }
  return {
    ...base,
    electronVersion,
    koffiSha256,
    asarSha256,
    ...(desktopCodeSha256 ? { desktopCodeSha256 } : {}),
    files,
    managedDirs,
  };
}

function validateChannelRelease(
  rel: unknown,
  allowLoopbackHttp: boolean,
  channelName: string
): UpdateChannelRelease {
  if (!rel || typeof rel !== 'object') {
    throw new Error(`Invalid channel release (${channelName})`);
  }
  const r = rel as Record<string, unknown>;
  const version = String(r.version ?? '').trim();
  if (!parseSemVer(version)) {
    throw new Error(`Invalid SemVer in channel ${channelName}: ${version}`);
  }
  const displayVersion = String(r.displayVersion ?? version).trim() || version;
  const pubDate = String(r.pubDate ?? '').trim() || new Date().toISOString();
  const minRequiredVersion = r.minRequiredVersion ? String(r.minRequiredVersion).trim() : undefined;
  if (minRequiredVersion && !parseSemVer(minRequiredVersion)) {
    throw new Error(`Invalid minRequiredVersion in channel ${channelName}`);
  }
  const releaseNotesUrl = r.releaseNotesUrl ? String(r.releaseNotesUrl).trim() : undefined;
  if (releaseNotesUrl && !isAllowedUpdateUrl(releaseNotesUrl, allowLoopbackHttp)) {
    throw new Error(`Disallowed releaseNotesUrl in channel ${channelName}`);
  }
  const highlights = Array.isArray(r.highlights)
    ? r.highlights.map((h) => String(h).trim()).filter(Boolean).slice(0, 20)
    : [];
  const changelogMarkdown = String(r.changelogMarkdown ?? '').slice(0, 32_000);

  const rawArtifacts = (r.artifacts ?? {}) as Record<string, unknown>;
  const artifacts: UpdateChannelRelease['artifacts'] = {};
  for (const kind of ['nsis', 'portable_exe', 'portable_zip', 'dmg', 'zip'] as const) {
    if (rawArtifacts[kind]) {
      artifacts[kind] = validateArtifact(rawArtifacts[kind], allowLoopbackHttp, `${channelName}.${kind}`);
    }
  }
  if (rawArtifacts.app_patch) {
    artifacts.app_patch = validateAppPatchArtifact(
      rawArtifacts.app_patch,
      allowLoopbackHttp,
      `${channelName}.app_patch`
    );
  }

  // Forward-compatible multi-arch platforms map (e.g. 'darwin-arm64', 'darwin-x64')
  let platforms: Record<string, UpdatePlatformArtifacts> | undefined;
  if (r.platforms && typeof r.platforms === 'object' && !Array.isArray(r.platforms)) {
    platforms = {};
    for (const [platKey, rawPlat] of Object.entries(r.platforms as Record<string, unknown>)) {
      if (!rawPlat || typeof rawPlat !== 'object') continue;
      const pObj = rawPlat as Record<string, unknown>;
      const platEntry: UpdatePlatformArtifacts = {};
      for (const kind of ['dmg', 'zip'] as const) {
        if (pObj[kind]) {
          platEntry[kind] = validateArtifact(pObj[kind], allowLoopbackHttp, `${channelName}.platforms.${platKey}.${kind}`);
        }
      }
      if (pObj.app_patch) {
        platEntry.app_patch = validateAppPatchArtifact(
          pObj.app_patch,
          allowLoopbackHttp,
          `${channelName}.platforms.${platKey}.app_patch`
        );
      }
      if (Object.keys(platEntry).length > 0) {
        platforms[platKey] = platEntry;
      }
    }
    if (Object.keys(platforms).length === 0) {
      platforms = undefined;
    }
  }

  if (Object.keys(artifacts).length === 0 && !platforms) {
    throw new Error(`Channel ${channelName} has no valid artifacts`);
  }

  return {
    version,
    displayVersion,
    pubDate,
    minRequiredVersion,
    forceUpdate: Boolean(r.forceUpdate),
    releaseNotesUrl,
    highlights,
    changelogMarkdown,
    artifacts,
    ...(platforms ? { platforms } : {}),
  };
}

/**
 * Parses and strictly validates an already signature-verified `update-manifest.json` / `manifest-mac.json` buffer.
 * Forward-compatible: safely ignores unknown top-level or platform extension fields.
 */
export function parseAndValidateManifest(
  rawManifestBytes: Buffer,
  allowLoopbackHttp = true
): UpdateManifest {
  const parsed = JSON.parse(rawManifestBytes.toString('utf8')) as Record<string, unknown>;
  if (!parsed || parsed.schemaVersion !== 1 || !parsed.channels || typeof parsed.channels !== 'object') {
    throw new Error('Unsupported update manifest schemaVersion');
  }
  const rawChannels = parsed.channels as Record<string, unknown>;
  const channels: UpdateManifest['channels'] = {};
  if (rawChannels.stable) {
    channels.stable = validateChannelRelease(rawChannels.stable, allowLoopbackHttp, 'stable');
  }
  if (rawChannels.beta) {
    channels.beta = validateChannelRelease(rawChannels.beta, allowLoopbackHttp, 'beta');
  }
  if (!channels.stable && !channels.beta) {
    throw new Error('Update manifest contains neither stable nor beta channel');
  }
  return {
    schemaVersion: 1,
    ...(typeof parsed.platform === 'string' ? { platform: parsed.platform } : {}),
    generatedAt: String(parsed.generatedAt ?? new Date().toISOString()),
    channels,
  };
}

/**
 * Selects the best target release for a user's channel:
 * - `stable`: ONLY considers `channels.stable` (never pushes beta prereleases to stable users).
 * - `beta`: considers BOTH `channels.beta` and `channels.stable` and picks whichever has higher SemVer.
 */
export function selectChannelRelease(
  manifest: UpdateManifest,
  channel: UpdateChannel
): UpdateChannelRelease | null {
  if (channel === 'stable') {
    const stable = manifest.channels.stable ?? null;
    if (!stable) return null;
    const parsed = parseSemVer(stable.version);
    if (!parsed) return null;
    return stable;
  }
  const beta = manifest.channels.beta ?? null;
  const stable = manifest.channels.stable ?? null;
  if (beta && stable) {
    return compareSemVer(stable.version, beta.version) > 0 ? stable : beta;
  }
  return beta ?? stable;
}

let rawFsInstance: typeof fs | null = null;

/**
 * Returns raw OS filesystem bindings that bypass Electron's `.asar` virtual-directory monkey-patch.
 * Inside packaged Electron, standard `node:fs` treats any path ending in `.asar` as a virtual archive
 * directory (causing `fs.createReadStream('.../app.asar')` and `fs.rmSync(tempDir)` to throw ENOENT).
 * Using Electron's built-in `original-fs` (falling back to `node:fs` in plain Node/Vitest) guarantees
 * reliable raw binary hashing, extraction verification, and temp cleanup for `.asar` files.
 */
export function getRawFs(): typeof fs {
  if (rawFsInstance) return rawFsInstance;
  try {
    if (process.versions?.electron) {
      const req =
        typeof require === 'function'
          ? require
          : createRequire(import.meta.url);
      const origFs = req('original-fs') as typeof fs | undefined;
      if (origFs && typeof origFs.createReadStream === 'function') {
        rawFsInstance = origFs;
        return rawFsInstance;
      }
    }
  } catch {
    // Fallback to standard node:fs outside Electron
  }
  rawFsInstance = fs;
  return rawFsInstance;
}

/**
 * Streaming SHA-256 hash computation (constant memory regardless of installer size;
 * uses `original-fs` in Electron so `.asar` files are hashed as raw binary files).
 */
export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = getRawFs().createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', (err) => reject(err));
    stream.on('end', () => resolve(hash.digest('hex').toUpperCase()));
  });
}

/**
 * Timing-safe verification of a downloaded file's SHA-256 digest against the signed manifest.
 */
export async function verifyFileSha256(
  filePath: string,
  expectedSha256: string
): Promise<{ ok: boolean; actual: string }> {
  const actual = await computeFileSha256(filePath);
  const expected = String(expectedSha256 || '').trim().toUpperCase();
  if (actual.length !== 64 || expected.length !== 64) {
    return { ok: false, actual };
  }
  const ok = crypto.timingSafeEqual(Buffer.from(actual, 'utf8'), Buffer.from(expected, 'utf8'));
  return { ok, actual };
}

export interface LocalAppPatchVersion {
  schemaVersion: 1;
  version: string;
  displayVersion: string;
  electronVersion: string;
  desktopCodeSha256?: string;
}

/**
 * Safely reads `resources/renderer/app-patch-version.json` (Windows/Linux) or
 * `Contents/Resources/renderer/app-patch-version.json` (macOS) from an installed build
 * (with fallback to legacy `resources/app-patch-version.json`).
 * Keeping the metadata under `renderer/` ensures 100% forward compatibility with ALL
 * legacy v2.2.0~v2.6.0 clients' `isSafePatchRelativePath` allowlist!
 */
export function readLocalAppPatchVersion(
  installRoot: string,
  platform: NodeJS.Platform = process.platform
): LocalAppPatchVersion | null {
  try {
    const rawFs = getRawFs();
    const isMac = platform === 'darwin' || installRoot.endsWith('.app');
    const candidates = isMac
      ? [
          path.join(installRoot, 'Contents', 'Resources', 'renderer', 'app-patch-version.json'),
          path.join(installRoot, 'Contents', 'Resources', 'app-patch-version.json'),
        ]
      : [
          path.join(installRoot, 'resources', 'renderer', 'app-patch-version.json'),
          path.join(installRoot, 'resources', 'app-patch-version.json'),
        ];
    const metaPath = candidates.find((p) => rawFs.existsSync(p));
    if (!metaPath) return null;
    const parsed = JSON.parse(rawFs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
    if (!parsed || parsed.schemaVersion !== 1) return null;
    const version = String(parsed.version ?? '').trim();
    if (!parseSemVer(version)) return null;
    const displayVersion = String(parsed.displayVersion ?? version).trim() || version;
    const electronVersion = String(parsed.electronVersion ?? '').trim();
    if (!parseSemVer(electronVersion)) return null;
    let desktopCodeSha256: string | undefined;
    if (
      parsed.desktopCodeSha256 !== undefined &&
      parsed.desktopCodeSha256 !== null &&
      String(parsed.desktopCodeSha256).trim() !== ''
    ) {
      const clean = String(parsed.desktopCodeSha256).trim().toUpperCase();
      if (/^[A-F0-9]{64}$/.test(clean)) {
        desktopCodeSha256 = clean;
      }
    }
    return {
      schemaVersion: 1,
      version,
      displayVersion,
      electronVersion,
      ...(desktopCodeSha256 ? { desktopCodeSha256 } : {}),
    };
  } catch {
    return null;
  }
}
