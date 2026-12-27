// SPDX-License-Identifier: GPL-3.0-only
// Copyright © 2026 MoYan

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertResilientBaseUrls } from './release-mirror-urls.mjs';
import { isPathInsideRepo, readBuiltinUpdatePublicKeyPem } from './sign-mac-manifest-offline.mjs';

/**
 * Builds `runtime-catalog.json` and signs it offline (`runtime-catalog.sig`). Upload both files to the
 * permanent GitHub Release tag `runtime-catalog-stable`; installed clients pick them up by themselves.
 *
 *   node scripts/build-runtime-catalog.mjs [--source <catalog.json>] [--out-dir release/runtime-catalog]
 *     [--private-key-file <pem outside the repository>] [--check-upstream] [--unsigned]
 *
 * The default source is the list shipped inside the client. `--check-upstream` compares every size and
 * SHA-256 with the official release before signing.
 */
const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');
const DEFAULT_SOURCE = path.join(rootDir, 'apps', 'desktop', 'src', 'runtime-catalog.builtin.json');
const DEFAULT_PRIVATE_KEY = path.resolve(rootDir, '..', 'MeloHarbor-Release-Keys', 'meloharbor-update-private.pem');
const OFFICIAL_URL_RE =
  /^https:\/\/github\.com\/astral-sh\/python-build-standalone\/releases\/download\/(20\d{6})\/([^/]+)$/;

export function validateRuntimeCatalog(catalog) {
  if (catalog?.schemaVersion !== 1 || !Array.isArray(catalog.runtimes) || catalog.runtimes.length === 0) {
    throw new Error('runtime-catalog.json must have schemaVersion 1 and at least one runtime');
  }
  let count = 0;
  for (const entry of catalog.runtimes) {
    const label = `${entry?.runtime} ${entry?.version}`;
    if (entry?.runtime !== 'python' || !/^3\.\d{1,2}\.\d{1,2}$/.test(entry.version)) {
      throw new Error(`Unsupported runtime: ${label}`);
    }
    for (const [platformArch, art] of Object.entries(entry.artifacts ?? {})) {
      const where = `${label} ${platformArch}`;
      if (!/^(?:win32|darwin|linux)-(?:x64|arm64)$/.test(platformArch)) throw new Error(`Unknown platform: ${where}`);
      if (art.archiveType !== 'tar.gz') throw new Error(`Unsupported archive type: ${where}`);
      if (!Number.isSafeInteger(art.sizeBytes) || art.sizeBytes <= 0) throw new Error(`Invalid size: ${where}`);
      if (!/^[0-9a-f]{64}$/.test(art.sha256)) throw new Error(`Invalid SHA-256: ${where}`);
      const rel = String(art.executableRelPath || '');
      if (!rel || /[\\:]/.test(rel) || rel.split('/').some((s) => !s || s === '.' || s === '..')) {
        throw new Error(`Invalid executable path: ${where}`);
      }
      assertResilientBaseUrls(art.urls, { expectedSelfHostOrigin: 'https://aurune.pages.dev/dl' });
      const official = OFFICIAL_URL_RE.exec(art.urls.at(-1));
      if (!official) throw new Error(`The last URL must be the official release: ${where}`);
      if (!decodeURIComponent(official[2]).startsWith(`cpython-${entry.version}+${official[1]}-`)) {
        throw new Error(`Version and file name disagree: ${where}`);
      }
      if (!art.urls.every((u) => u.endsWith(`/${official[1]}/${official[2]}`))) {
        throw new Error(`All URLs must point at the same file: ${where}`);
      }
      count += 1;
    }
  }
  if (count === 0) throw new Error('runtime-catalog.json has no artifacts');
  return count;
}

/** Signs the exact bytes on disk and removes the signature again when it does not verify. */
export function signRuntimeCatalog({ catalogPath, privateKeyFile, publicKeyPem, repoDir = rootDir }) {
  if (!fs.existsSync(privateKeyFile)) throw new Error(`Offline private key not found: ${privateKeyFile}`);
  if (isPathInsideRepo(privateKeyFile, repoDir)) {
    throw new Error('SECURITY BLOCKED: the private key must stay outside the Git repository');
  }
  const rawBytes = fs.readFileSync(catalogPath);
  validateRuntimeCatalog(JSON.parse(rawBytes.toString('utf8')));
  const signature = crypto.sign(null, rawBytes, fs.readFileSync(privateKeyFile, 'utf8').trim());
  if (!crypto.verify(null, rawBytes, publicKeyPem ?? readBuiltinUpdatePublicKeyPem(repoDir), signature)) {
    throw new Error('The signature does not match the public key built into the client');
  }
  const sigPath = catalogPath.replace(/\.json$/i, '.sig');
  fs.writeFileSync(sigPath, `${signature.toString('base64')}\n`, 'utf8');
  return sigPath;
}

async function assertMatchesUpstream(catalog) {
  const releases = new Map();
  for (const entry of catalog.runtimes) {
    for (const [platformArch, art] of Object.entries(entry.artifacts)) {
      const [, tag, encodedName] = OFFICIAL_URL_RE.exec(art.urls.at(-1));
      if (!releases.has(tag)) {
        const res = await fetch(
          `https://api.github.com/repos/astral-sh/python-build-standalone/releases/tags/${tag}`,
          { headers: { 'User-Agent': 'aurune-release-tool' } }
        );
        if (!res.ok) throw new Error(`GitHub API returned HTTP ${res.status} for ${tag}`);
        releases.set(tag, new Map((await res.json()).assets.map((a) => [a.name, a])));
      }
      const asset = releases.get(tag).get(decodeURIComponent(encodedName));
      if (!asset || asset.size !== art.sizeBytes || asset.digest !== `sha256:${art.sha256}`) {
        throw new Error(`Does not match the official release: ${entry.version} ${platformArch}`);
      }
    }
  }
}

async function main(argv) {
  const opts = {
    source: DEFAULT_SOURCE,
    outDir: path.join(rootDir, 'release', 'runtime-catalog'),
    privateKeyFile: DEFAULT_PRIVATE_KEY,
    checkUpstream: false,
    unsigned: false,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source') opts.source = path.resolve(argv[++i]);
    else if (argv[i] === '--out-dir') opts.outDir = path.resolve(argv[++i]);
    else if (argv[i] === '--private-key-file') opts.privateKeyFile = path.resolve(argv[++i]);
    else if (argv[i] === '--check-upstream') opts.checkUpstream = true;
    else if (argv[i] === '--unsigned') opts.unsigned = true;
    else throw new Error(`Unknown option: ${argv[i]}`);
  }

  const catalog = { ...JSON.parse(fs.readFileSync(opts.source, 'utf8')), generatedAt: new Date().toISOString() };
  const count = validateRuntimeCatalog(catalog);
  if (opts.checkUpstream) await assertMatchesUpstream(catalog);

  fs.mkdirSync(opts.outDir, { recursive: true });
  const catalogPath = path.join(opts.outDir, 'runtime-catalog.json');
  fs.rmSync(path.join(opts.outDir, 'runtime-catalog.sig'), { force: true });
  fs.writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
  console.log(`[runtime-catalog] ${count} artifacts -> ${catalogPath}`);
  if (opts.unsigned) return;
  console.log(`[runtime-catalog] signed -> ${signRuntimeCatalog({ catalogPath, privateKeyFile: opts.privateKeyFile })}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`[runtime-catalog] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
