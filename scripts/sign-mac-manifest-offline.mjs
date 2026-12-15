// SPDX-License-Identifier: GPL-3.0-only
// Copyright © 2026 MoYan

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const DEFAULT_OFFLINE_PRIVATE_KEY_PATH = path.resolve(
  rootDir,
  '..',
  'MeloHarbor-Release-Keys',
  'meloharbor-update-private.pem'
);

const HEX_SHA256_RE = /^[0-9a-f]{64}$/i;

function safeRealpath(targetPath) {
  const resolved = path.resolve(targetPath);
  try {
    return typeof fs.realpathSync.native === 'function'
      ? fs.realpathSync.native(resolved)
      : fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

/**
 * Returns true if `candidatePath` (resolved via realpath to block symlink escapes)
 * resides anywhere inside the Git repository directory.
 */
export function isPathInsideRepo(candidatePath, repoDir = rootDir) {
  const realRepo = safeRealpath(repoDir);
  const realTarget = safeRealpath(candidatePath);
  const normRepo = process.platform === 'win32' ? realRepo.toLowerCase() : realRepo;
  const normTarget = process.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
  if (normTarget === normRepo) return true;
  const rel = path.relative(normRepo, normTarget);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Extracts the client's built-in Ed25519 SPKI public key directly from
 * `apps/desktop/src/updater-verify.ts` (single source of truth).
 */
export function readBuiltinUpdatePublicKeyPem(repoDir = rootDir) {
  const verifyTsPath = path.join(repoDir, 'apps', 'desktop', 'src', 'updater-verify.ts');
  const src = fs.readFileSync(verifyTsPath, 'utf8');
  const match = /MELOHARBOR_UPDATE_PUBLIC_KEY_PEM\s*=\s*\[([\s\S]*?)\]\.join\('\\n'\)/.exec(src);
  if (!match) {
    throw new Error(`Could not locate MELOHARBOR_UPDATE_PUBLIC_KEY_PEM in ${verifyTsPath}`);
  }
  const lines = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const pem = lines.join('\n').trim();
  if (!pem.includes('-----BEGIN PUBLIC KEY-----') || !pem.includes('-----END PUBLIC KEY-----')) {
    throw new Error(`Invalid built-in SPKI public key extracted from ${verifyTsPath}`);
  }
  return pem;
}

function assertArtifactValid(artifact, label) {
  if (!artifact || typeof artifact !== 'object') {
    throw new Error(`Invalid macOS manifest artifact: ${label}`);
  }
  if (typeof artifact.fileName !== 'string' || !artifact.fileName.trim()) {
    throw new Error(`Missing fileName on ${label}`);
  }
  if (typeof artifact.sha256 !== 'string' || !HEX_SHA256_RE.test(artifact.sha256.trim())) {
    throw new Error(`Invalid 64-hex SHA-256 on ${label}: ${artifact.sha256}`);
  }
  if (!Array.isArray(artifact.urls) || artifact.urls.length === 0) {
    throw new Error(`Missing download urls array on ${label}`);
  }
  for (const url of artifact.urls) {
    if (typeof url !== 'string' || !url.startsWith('https://')) {
      throw new Error(`Non-HTTPS download URL rejected on ${label}: ${url}`);
    }
  }
  if (Array.isArray(artifact.files)) {
    for (const f of artifact.files) {
      if (
        !f ||
        typeof f.path !== 'string' ||
        !f.path.trim() ||
        f.path.startsWith('/') ||
        f.path.includes('\\') ||
        /(^|\/)\.\.(\/|$)/.test(f.path) ||
        !HEX_SHA256_RE.test(String(f.sha256 || '').trim())
      ) {
        throw new Error(`Invalid app_patch file entry on ${label}: ${f?.path}`);
      }
    }
  }
}

/**
 * Validates `manifest-mac.json` structure before signing:
 * - schemaVersion === 1
 * - platform === 'darwin'
 * - channels.stable.platforms includes at least darwin-arm64 or darwin-x64
 * - All download URLs are strictly HTTPS and all SHA-256 hashes are 64-char hex
 */
export function validateMacManifestStructure(manifest) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('manifest-mac.json must be a JSON object');
  }
  if (manifest.schemaVersion !== 1) {
    throw new Error(`Unsupported schemaVersion: ${manifest.schemaVersion} (expected 1)`);
  }
  if (manifest.platform !== 'darwin') {
    throw new Error(`Invalid platform: "${manifest.platform}" (expected "darwin")`);
  }
  const stable = manifest.channels?.stable;
  if (!stable || typeof stable !== 'object') {
    throw new Error('Missing channels.stable in manifest-mac.json');
  }
  if (typeof stable.version !== 'string' || !stable.version.trim()) {
    throw new Error('Missing channels.stable.version in manifest-mac.json');
  }
  if (stable.releaseNotesUrl && !String(stable.releaseNotesUrl).startsWith('https://')) {
    throw new Error(`Non-HTTPS releaseNotesUrl rejected: ${stable.releaseNotesUrl}`);
  }
  const platforms = stable.platforms;
  if (!platforms || typeof platforms !== 'object') {
    throw new Error('Missing channels.stable.platforms in manifest-mac.json');
  }
  const validKeys = ['darwin-arm64', 'darwin-x64'].filter((k) => Boolean(platforms[k]));
  if (validKeys.length === 0) {
    throw new Error('channels.stable.platforms must contain at least darwin-arm64 or darwin-x64');
  }
  for (const platKey of validKeys) {
    const bucket = platforms[platKey];
    let artifactCount = 0;
    for (const kind of ['dmg', 'zip', 'app_patch']) {
      if (bucket[kind]) {
        assertArtifactValid(bucket[kind], `platforms.${platKey}.${kind}`);
        artifactCount += 1;
      }
    }
    if (artifactCount === 0) {
      throw new Error(`Platform bucket ${platKey} has no dmg/zip/app_patch artifacts`);
    }
  }
  return {
    version: stable.version.trim(),
    displayVersion: String(stable.displayVersion || stable.version).trim(),
    platforms: validKeys,
  };
}

/**
 * Signs `manifest-mac.json` exact raw bytes offline with an Ed25519 private key stored OUTSIDE the repository,
 * writes Base64 `manifest-mac.sig`, and immediately self-verifies against the built-in SPKI public key.
 * If self-verification fails, immediately deletes the `.sig` file and throws.
 */
export function signMacManifestOffline(options) {
  const {
    manifestPath,
    privateKeyFile,
    outPath,
    publicKeyPem,
    repoDir = rootDir,
  } = options;

  if (!manifestPath || !fs.existsSync(manifestPath)) {
    throw new Error(`manifest-mac.json not found: ${manifestPath}`);
  }
  if (!privateKeyFile || !fs.existsSync(privateKeyFile)) {
    throw new Error(`Offline Ed25519 private key file not found: ${privateKeyFile}`);
  }
  // Security Gate 1: Hard block any private key residing inside the Git repository!
  if (isPathInsideRepo(privateKeyFile, repoDir)) {
    throw new Error(
      `SECURITY BLOCKED: Offline Ed25519 private key MUST stay strictly OUTSIDE the Git repository! Refused path: ${privateKeyFile}`
    );
  }

  // Security Gate 2: Read exact raw bytes (NEVER re-stringify!) and validate manifest structure
  const rawBytes = fs.readFileSync(manifestPath);
  let parsed;
  try {
    parsed = JSON.parse(rawBytes.toString('utf8'));
  } catch (err) {
    throw new Error(`Failed to parse JSON in ${manifestPath}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const summary = validateMacManifestStructure(parsed);

  // Security Gate 3: Sign raw manifest bytes with offline Ed25519 private key
  const privateKeyPem = fs.readFileSync(privateKeyFile, 'utf8').trim();
  const sigBuf = crypto.sign(null, rawBytes, privateKeyPem);
  const sigBase64 = sigBuf.toString('base64');

  const sigPath =
    outPath ||
    (manifestPath.toLowerCase().endsWith('.json')
      ? manifestPath.replace(/\.json$/i, '.sig')
      : `${manifestPath}.sig`);
  fs.mkdirSync(path.dirname(sigPath), { recursive: true });
  fs.writeFileSync(sigPath, `${sigBase64}\n`, 'utf8');

  // Security Gate 4: Self-verify generated signature against built-in client SPKI public key
  const verifyPubPem = publicKeyPem || readBuiltinUpdatePublicKeyPem(repoDir);
  const verified = crypto.verify(null, rawBytes, verifyPubPem, Buffer.from(sigBase64, 'base64'));
  if (!verified) {
    try {
      fs.rmSync(sigPath, { force: true });
    } catch {
      // ignore
    }
    throw new Error(
      'Ed25519 self-verification FAILED against client built-in SPKI public key! Deleted invalid .sig file.'
    );
  }

  return {
    manifestPath: path.resolve(manifestPath),
    sigPath: path.resolve(sigPath),
    version: summary.version,
    displayVersion: summary.displayVersion,
    platforms: summary.platforms,
    sigBase64,
    byteLength: rawBytes.length,
  };
}

function parseCliArgs(argv) {
  const opts = {
    manifest: '',
    privateKeyFile: DEFAULT_OFFLINE_PRIVATE_KEY_PATH,
    out: '',
    tag: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--manifest' && argv[i + 1]) opts.manifest = path.resolve(argv[++i]);
    else if (a === '--private-key-file' && argv[i + 1]) opts.privateKeyFile = path.resolve(argv[++i]);
    else if (a === '--out' && argv[i + 1]) opts.out = path.resolve(argv[++i]);
    else if (a === '--tag' && argv[i + 1]) opts.tag = argv[++i].trim();
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.manifest) {
    console.error(
      [
        'Usage:',
        '  node scripts/sign-mac-manifest-offline.mjs \\',
        '    --manifest "<path-to-manifest-mac.json>" \\',
        '    --private-key-file "D:\\AI-My Player\\MeloHarbor-Release-Keys\\meloharbor-update-private.pem" \\',
        '    [--out "<path-to-manifest-mac.sig>"] [--tag "mac-v3.3.6-beta.0"]',
      ].join('\n')
    );
    process.exit(1);
  }

  const res = signMacManifestOffline({
    manifestPath: opts.manifest,
    privateKeyFile: opts.privateKeyFile,
    outPath: opts.out || undefined,
  });
  const tag = opts.tag || `mac-v${res.version}`;

  console.log(`\n[sign-mac-offline] SUCCESS — Ed25519 signature generated & self-verified!`);
  console.log(`  Manifest : ${res.manifestPath} (${res.byteLength} bytes)`);
  console.log(`  Signature: ${res.sigPath}`);
  console.log(`  Version  : ${res.displayVersion} (${res.version})`);
  console.log(`  Platforms: ${res.platforms.join(', ')}`);
  console.log('\n--- Dual-Tag Publishing Commands (mac-vX.Y.Z + mac-stable rolling pointer) ---');
  console.log('# 1. Upload manifest-mac.sig to the Draft Release and publish (DO NOT check "Set as latest"!):');
  console.log(`gh release upload "${tag}" "${res.sigPath}" --repo MoYan-JY/Aurune --clobber`);
  console.log(`gh release edit "${tag}" --repo MoYan-JY/Aurune --draft=false --latest=false`);
  console.log('');
  console.log('# 2. Sync manifest-mac.json + manifest-mac.sig to the independent mac-stable rolling pointer:');
  console.log(`gh release view mac-stable --repo MoYan-JY/Aurune >/dev/null 2>&1 || gh release create mac-stable --repo MoYan-JY/Aurune --title "Aurune macOS Stable Pointer" --notes "Independent macOS rolling update manifest pointer (AGENTS.md)" --latest=false`);
  console.log(`gh release upload mac-stable "${res.manifestPath}" "${res.sigPath}" --repo MoYan-JY/Aurune --clobber`);
  console.log('');
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectEntry) {
  try {
    main();
  } catch (err) {
    console.error('[sign-mac-offline] FAILED:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
