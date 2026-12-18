import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { collectAppPatchEntries } from './app-patch-builder.mjs';
import {
  assertResilientBaseUrls,
  buildOrderedReleaseBaseUrls,
  resolveSelfHostOrigin,
} from './release-mirror-urls.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

/**
 * Scans `release/` for the 3 Windows artifacts (NSIS Setup, Portable EXE, Portable ZIP),
 * computes exact byte sizes + SHA-256 digests, builds `update-manifest.json`,
 * and signs the raw bytes with an Ed25519 private key -> `update-manifest.sig`.
 *
 * Usage:
 *   node scripts/build-update-manifest.mjs \
 *     --base-urls "https://github.com/MoYan-JY/Aurune/releases/latest/download" \
 *     --private-key-file /path/to/offline-keys/aurune-update-private.pem \
 *     --channel stable
 */
function parseArgs(argv) {
  const opts = {
    releaseDir: path.join(rootDir, 'release'),
    outDir: path.join(rootDir, 'release'),
    tag: '',
    selfHostBase: '',
    baseUrls: [],
    releaseNotesUrl: '',
    highlights: [],
    forceUpdate: false,
    omitAppPatch: false,
    allowSingleMirror: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--release-dir') opts.releaseDir = path.resolve(next());
    else if (a === '--out-dir') opts.outDir = path.resolve(next());
    else if (a === '--tag') opts.tag = next().trim();
    else if (a === '--self-host-base') opts.selfHostBase = next().trim();
    else if (a === '--version') opts.version = next();
    else if (a === '--display-version') opts.displayVersion = next();
    else if (a === '--channel') opts.channel = next();
    else if (a === '--base-urls') {
      opts.baseUrls = next()
        .split(',')
        .map((s) => s.trim().replace(/\/+$/, ''))
        .filter(Boolean);
    } else if (a === '--notes') opts.notesPath = path.resolve(next());
    else if (a === '--highlights') {
      opts.highlights = next()
        .split(/[;|]/)
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (a === '--release-notes-url') opts.releaseNotesUrl = next();
    else if (a === '--private-key-file') opts.privateKeyFile = path.resolve(next());
    else if (a === '--force-update') opts.forceUpdate = true;
    else if (a === '--omit-app-patch') opts.omitAppPatch = true;
    else if (a === '--allow-single-mirror') opts.allowSingleMirror = true;
  }
  return opts;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toUpperCase()));
  });
}

function findLatestMatching(dir, predicate) {
  const entries = fs
    .readdirSync(dir)
    .filter((name) => predicate(name))
    .map((name) => {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      return { name, full, size: st.size, mtimeMs: st.mtimeMs };
    })
    .filter((x) => x.size > 0)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return entries[0] ?? null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const version = (opts.version || rootPkg.version || '3.3.8-beta.0').trim();
  const tag = opts.tag || `v${version}`;
  const selfHostOrigin = resolveSelfHostOrigin(opts.selfHostBase);
  if (!opts.baseUrls.length) {
    opts.baseUrls = buildOrderedReleaseBaseUrls(tag, selfHostOrigin);
  }
  if (!opts.allowSingleMirror) {
    assertResilientBaseUrls(opts.baseUrls, {
      expectedSelfHostOrigin: opts.baseUrls.length && opts.selfHostBase ? selfHostOrigin : undefined,
    });
  }
  opts.releaseNotesUrl ||= 'https://github.com/MoYan-JY/Aurune/releases/tag/' + encodeURIComponent(tag);
  const isPrerelease = version.includes('-');
  const displayVersion = opts.displayVersion || (isPrerelease ? `Beta v${version.split('-')[0]}` : `v${version}`);
  const channelArg = (opts.channel || 'stable').toLowerCase();

  if (!fs.existsSync(opts.releaseDir)) {
    throw new Error(`Release directory not found: ${opts.releaseDir}`);
  }

  let privateKeyPem = '';
  if (opts.privateKeyFile) {
    privateKeyPem = fs.readFileSync(opts.privateKeyFile, 'utf8').trim();
  } else if (process.env.AURUNE_UPDATE_PRIVATE_KEY || process.env.MELOHARBOR_UPDATE_PRIVATE_KEY) {
    privateKeyPem = (process.env.AURUNE_UPDATE_PRIVATE_KEY || process.env.MELOHARBOR_UPDATE_PRIVATE_KEY)
      .trim()
      .replace(/\\n/g, '\n');
  }
  if (!privateKeyPem) {
    throw new Error(
      'Missing Ed25519 private key! Provide --private-key-file <path> or set AURUNE_UPDATE_PRIVATE_KEY.'
    );
  }

  // Prefer artifacts matching current version tag if present, else newest matching in releaseDir
  const verCore = version.split('-')[0];
  const pickArtifact = (rePrimary) =>
    findLatestMatching(opts.releaseDir, (n) => rePrimary.test(n) &&
      (n.includes('-v' + verCore + '-') || n.endsWith('-v' + verCore + '.exe') || n.endsWith('-v' + verCore + '.zip')));

  const nsis = pickArtifact(/^(?:Aurune|MeloHarbor)-Setup-.*\.exe$/i);
  const portableExe = pickArtifact(/^(?:Aurune|MeloHarbor)-.*-Portable\.exe$/i);
  const portableZip = pickArtifact(/^(?:Aurune|MeloHarbor)-.*-Windows-Portable\.zip$/i);
  const appPatchZip = pickArtifact(/^(?:Aurune|MeloHarbor)-AppPatch-.*\.zip$/i);

  const artifacts = {};
  for (const [kind, item] of [
    ['nsis', nsis],
    ['portable_exe', portableExe],
    ['portable_zip', portableZip],
  ]) {
    if (!item) continue;
    const sha256 = await sha256File(item.full);
    artifacts[kind] = {
      fileName: item.name,
      size: item.size,
      sha256,
      urls: opts.baseUrls.map((base) => `${base}/${encodeURIComponent(item.name)}`),
    };
    console.log(`[manifest] ${kind}: ${item.name} (${(item.size / 1024 / 1024).toFixed(2)} MB) SHA256=${sha256.slice(0, 16)}...`);
  }

  // Attach compact file-level delta patch metadata if AppPatch ZIP & win-unpacked exist (unless --omit-app-patch bridge release)
  const unpackedDir = path.join(opts.releaseDir, 'win-unpacked');
  if (opts.omitAppPatch) {
    console.log('[manifest] --omit-app-patch enabled: omitting app_patch so legacy v2.2.0/v2.3.0 clients seamlessly fall back to full package upgrade');
  } else if (appPatchZip && fs.existsSync(unpackedDir)) {
    const patchSha256 = await sha256File(appPatchZip.full);
    const patchMeta = collectAppPatchEntries(unpackedDir);
    let electronVersion = '';
    try {
      electronVersion = require(require.resolve('electron/package.json')).version;
    } catch {
      const verFile = path.join(unpackedDir, 'version');
      if (fs.existsSync(verFile)) electronVersion = fs.readFileSync(verFile, 'utf8').trim();
    }
    if (electronVersion && patchMeta.files.length > 0) {
      artifacts.app_patch = {
        fileName: appPatchZip.name,
        size: appPatchZip.size,
        sha256: patchSha256,
        urls: opts.baseUrls.map((base) => `${base}/${encodeURIComponent(appPatchZip.name)}`),
        electronVersion,
        koffiSha256: patchMeta.koffiSha256,
        asarSha256: patchMeta.asarSha256,
        ...(patchMeta.desktopCodeSha256 ? { desktopCodeSha256: patchMeta.desktopCodeSha256 } : {}),
        files: patchMeta.files,
        managedDirs: patchMeta.managedDirs,
      };
      console.log(
        `[manifest] app_patch: ${appPatchZip.name} (${(appPatchZip.size / 1024 / 1024).toFixed(2)} MB, ${patchMeta.files.length} files, Electron ${electronVersion}) SHA256=${patchSha256.slice(0, 16)}...`
      );
    }
  }

  if (Object.keys(artifacts).length === 0) {
    throw new Error(`No Aurune release artifacts found in ${opts.releaseDir}. Run pnpm pack:win first.`);
  }

  let changelogMarkdown = '';
  if (opts.notesPath && fs.existsSync(opts.notesPath)) {
    changelogMarkdown = fs.readFileSync(opts.notesPath, 'utf8').trim();
  }
  const highlights =
    opts.highlights.length > 0
      ? opts.highlights
      : [
          '全新品牌正式升级为 Aurune，并启用全新黑胶微纹星轨品牌 Logo 与视觉识别',
          '请保留原安装目录和用户资料，升级前先备份本地曲库与歌单',
          '内置自研在线更新引擎（Ed25519 数字签名 + SHA-256 校验 + HTTP 206 断点续传）',
        ];
  if (!changelogMarkdown) {
    changelogMarkdown = `## ${displayVersion} 更新内容\n` + highlights.map((h) => `- ${h}`).join('\n');
  }

  const channelRelease = {
    version,
    displayVersion,
    pubDate: new Date().toISOString(),
    minRequiredVersion: '1.0.0',
    forceUpdate: Boolean(opts.forceUpdate),
    releaseNotesUrl: opts.releaseNotesUrl || undefined,
    highlights,
    changelogMarkdown,
    artifacts,
  };

  if (channelArg !== 'stable') throw new Error('Only stable is supported');
  const channels = { stable: channelRelease };

  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    channels,
  };

  const rawManifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  const signatureBuf = crypto.sign(null, rawManifestBytes, privateKeyPem);
  const signatureB64 = signatureBuf.toString('base64');

  // Immediate self-verification against derived public key
  const derivedPub = crypto.createPublicKey(privateKeyPem);
  const verified = crypto.verify(null, rawManifestBytes, derivedPub, signatureBuf);
  if (!verified) {
    throw new Error('Ed25519 self-verification failed!');
  }

  fs.mkdirSync(opts.outDir, { recursive: true });
  const manifestPath = path.join(opts.outDir, 'update-manifest.json');
  const sigPath = path.join(opts.outDir, 'update-manifest.sig');
  fs.writeFileSync(manifestPath, rawManifestBytes);
  fs.writeFileSync(sigPath, `${signatureB64}\n`, 'utf8');

  console.log(`[manifest] Written & Ed25519 self-verified:`);
  console.log(`  - ${manifestPath}`);
  console.log(`  - ${sigPath}`);
}

main().catch((err) => {
  console.error('[manifest] ERROR:', err instanceof Error ? err.message : err);
  process.exit(1);
});
