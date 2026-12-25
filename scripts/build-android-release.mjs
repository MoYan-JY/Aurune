// SPDX-License-Identifier: GPL-3.0-only
// Authoritative Android Release Pipeline with Mandatory Dual-Signer Rotation Continuity:
// 1. Verifies offline keystore, DPAPI credential, signing lineage, legacy debug keystore, apksigner & aapt2 exist.
//    Terminates immediately if any key or lineage is missing (NEVER ships an un-rotated Gradle intermediate APK!).
// 2. Runs build:android:web -> cap sync android -> Gradle assembleDirectRelease + assembleStoreRelease.
// 3. Re-signs BOTH APKs via scripts/sign-android-continuity.ps1 (--rotation-min-sdk-version 28 --lineage).
// 4. Verifies API 26 (legacy d31e49a14a3e9eae), API 28 & API 35 (rotated ebbea765fd858b8b) signatures + permissions.
// 5. Builds Ed25519-signed manifest-android.json + manifest-android.sig + web-patch.zip.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

export const EXPECTED_LEGACY_CERT_PREFIX = 'd31e49a14a3e9eae';
export const EXPECTED_ROTATED_CERT_PREFIX = 'ebbea765fd858b8b';

export function resolveAndroidReleasePaths(overrides = {}) {
  const keysDir = path.resolve(overrides.keysDir || path.join(rootDir, '..', 'MeloHarbor-Release-Keys'));
  const androidHome = overrides.androidHome || process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
  const userHome = overrides.userHome || process.env.USERPROFILE || os.homedir();
  const buildToolsDir = androidHome ? path.join(androidHome, 'build-tools', '35.0.1') : '';
  return {
    keysDir,
    releaseKeystore: path.join(keysDir, 'Aurune-Android-release.p12'),
    releaseCredDpapi: path.join(keysDir, 'Aurune-Android-release.dpapi'),
    signingLineage: path.join(keysDir, 'Aurune-Android-lineage.bin'),
    ed25519PrivateKey: path.join(keysDir, 'meloharbor-update-private.pem'),
    legacyDebugKeystore: path.join(userHome, '.android', 'debug.keystore'),
    apksigner: buildToolsDir ? path.join(buildToolsDir, 'apksigner.bat') : '',
    aapt2: buildToolsDir ? path.join(buildToolsDir, 'aapt2.exe') : '',
    signScript: path.join(rootDir, 'scripts', 'sign-android-continuity.ps1'),
  };
}

/**
 * Hard release gate: aborts compatible release immediately if ANY key, lineage, or signing tool is absent.
 */
export function assertAndroidContinuityPrerequisites(overrides = {}) {
  const paths = resolveAndroidReleasePaths(overrides);
  const required = [
    ['Release Keystore (.p12)', paths.releaseKeystore],
    ['Release DPAPI Credential (.dpapi)', paths.releaseCredDpapi],
    ['APK Signature Rotation Lineage (.bin)', paths.signingLineage],
    ['Legacy API 26/27 Continuity Keystore (debug.keystore)', paths.legacyDebugKeystore],
    ['Ed25519 Manifest Private Key (.pem)', paths.ed25519PrivateKey],
    ['Continuity Signing Script (sign-android-continuity.ps1)', paths.signScript],
    ['Android apksigner (35.0.1)', paths.apksigner],
    ['Android aapt2 (35.0.1)', paths.aapt2],
  ];
  const missing = required.filter(([, p]) => !p || !fs.existsSync(p));
  if (missing.length > 0) {
    const detail = missing.map(([label, p]) => `  - ${label}: ${p || '(unset)'}`).join('\n');
    throw new Error(
      `[pack:android] ABORTED: Missing required continuity signing keys/lineage/tools. ` +
        `Refusing to ship an un-rotated single-key Gradle APK:\n${detail}`
    );
  }
  return paths;
}

export function verifyRotatedApkContinuity(apkPath, opts) {
  const { apksigner, aapt2, expectAllowApkInstall, expectedVersionCode, expectedVersionName } = opts;
  const runApksigner = (minSdk, maxSdk) => {
    const res = spawnSync(
      'cmd.exe',
      ['/c', apksigner, 'verify', '--verbose', '--print-certs', '--min-sdk-version', String(minSdk), '--max-sdk-version', String(maxSdk), apkPath],
      { encoding: 'utf8', windowsHide: true }
    );
    if (res.status !== 0) {
      throw new Error(`apksigner failed for API ${minSdk}-${maxSdk} on ${path.basename(apkPath)}:\n${res.stdout}\n${res.stderr}`);
    }
    return `${res.stdout}\n${res.stderr}`;
  };

  const out26 = runApksigner(26, 26);
  const out28 = runApksigner(28, 28);
  const out35 = runApksigner(35, 35);

  const extractCertHashes = (txt) =>
    Array.from(txt.matchAll(/certificate SHA-256 digest:\s*([0-9a-f]{64})/gi)).map((m) => m[1].toLowerCase());

  const hashes26 = extractCertHashes(out26);
  const hashes28 = extractCertHashes(out28);
  const hashes35 = extractCertHashes(out35);

  if (!hashes26.some((h) => h.startsWith(EXPECTED_LEGACY_CERT_PREFIX))) {
    throw new Error(`API 26 signature does not contain expected legacy cert prefix ${EXPECTED_LEGACY_CERT_PREFIX}: ${hashes26.join(', ')}`);
  }
  if (!hashes28.some((h) => h.startsWith(EXPECTED_ROTATED_CERT_PREFIX))) {
    throw new Error(`API 28 signature does not contain expected rotated cert prefix ${EXPECTED_ROTATED_CERT_PREFIX}: ${hashes28.join(', ')}`);
  }
  if (!hashes35.some((h) => h.startsWith(EXPECTED_ROTATED_CERT_PREFIX))) {
    throw new Error(`API 35 signature does not contain expected rotated cert prefix ${EXPECTED_ROTATED_CERT_PREFIX}: ${hashes35.join(', ')}`);
  }

  const badging = execFileSync(aapt2, ['dump', 'badging', apkPath], { encoding: 'utf8', windowsHide: true });
  if (!badging.includes("name='com.meloharbor.aurune'")) {
    throw new Error(`Unexpected Android package name in ${path.basename(apkPath)}`);
  }
  if (expectedVersionCode && !badging.includes(`versionCode='${expectedVersionCode}'`)) {
    throw new Error(`Expected versionCode='${expectedVersionCode}' missing in ${path.basename(apkPath)}`);
  }
  if (expectedVersionName && !badging.includes(`versionName='${expectedVersionName}'`)) {
    throw new Error(`Expected versionName='${expectedVersionName}' missing in ${path.basename(apkPath)}`);
  }

  const perms = execFileSync(aapt2, ['dump', 'permissions', apkPath], { encoding: 'utf8', windowsHide: true });
  const hasInstallPerm = perms.includes('android.permission.REQUEST_INSTALL_PACKAGES');
  if (expectAllowApkInstall && !hasInstallPerm) {
    throw new Error(`Direct APK missing REQUEST_INSTALL_PACKAGES: ${path.basename(apkPath)}`);
  }
  if (!expectAllowApkInstall && hasInstallPerm) {
    throw new Error(`Store APK MUST NOT declare REQUEST_INSTALL_PACKAGES: ${path.basename(apkPath)}`);
  }

  return {
    api26Certs: hashes26,
    api28Certs: hashes28,
    api35Certs: hashes35,
    hasInstallPerm,
  };
}

function parseArgs(argv) {
  const opts = {
    outDir: path.join(rootDir, 'release'),
    skipWebBuild: false,
    selfHostBase: '',
    tag: '',
    highlights: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--out-dir') opts.outDir = path.resolve(next());
    else if (a === '--skip-web-build') opts.skipWebBuild = true;
    else if (a === '--native-min-version-code') opts.nativeMinVersionCode = Number(next());
    else if (a === '--self-host-base') opts.selfHostBase = next().trim();
    else if (a === '--tag') opts.tag = next().trim();
    else if (a === '--highlights') opts.highlights.push(next());
  }
  return opts;
}

function runCli() {
  if (process.platform !== 'win32') {
    throw new Error('[pack:android] Windows DPAPI continuity signing pipeline must run on Windows.');
  }
  const opts = parseArgs(process.argv.slice(2));
  const paths = assertAndroidContinuityPrerequisites();

  const androidPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'apps', 'android', 'package.json'), 'utf8'));
  const version = String(androidPkg.version || '').trim();
  const verCore = version.split('-')[0];
  const displayVersion = version.includes('-') ? `Beta v${verCore}` : `v${verCore}`;
  const gradleText = fs.readFileSync(path.join(rootDir, 'apps', 'android', 'android', 'app', 'build.gradle'), 'utf8');
  const vcMatch = gradleText.match(/AURUNE_ANDROID_VERSION_CODE\)\s*\?:\s*'(\d+)'/);
  const versionCode = vcMatch ? Number(vcMatch[1]) : 20407;
  const nativeMinVersionCode = opts.nativeMinVersionCode || versionCode;

  if (!opts.skipWebBuild) {
    console.log('[pack:android] Step 1/4: Building Android web bundle...');
    execFileSync('cmd.exe', ['/c', 'pnpm.cmd', 'build:android:web'], { cwd: rootDir, stdio: 'inherit' });
  }
  console.log('[pack:android] Step 1b/4: Syncing apps/android/www into Android native assets...');
  execFileSync('cmd.exe', ['/c', 'pnpm.cmd', 'run', 'sync'], {
    cwd: path.join(rootDir, 'apps', 'android'),
    stdio: 'inherit',
  });
  const wwwIdx = fs.readFileSync(path.join(rootDir, 'apps', 'android', 'www', 'index.html'));
  const apkPubIdx = fs.readFileSync(
    path.join(rootDir, 'apps', 'android', 'android', 'app', 'src', 'main', 'assets', 'public', 'index.html')
  );
  if (!wwwIdx.equals(apkPubIdx)) {
    throw new Error('[pack:android] ABORTED: apps/android/www/index.html differs from native assets/public/index.html after cap sync!');
  }

  console.log('[pack:android] Step 2/4: Compiling direct & store release APKs via Gradle...');
  const gradleCandidates = [
    path.join(os.homedir(), '.gradle', 'local-dists', 'gradle-8.11.1', 'bin', 'gradle.bat'),
    'gradle.bat',
  ];
  const gradleBat = gradleCandidates.find((p) => p === 'gradle.bat' || fs.existsSync(p));
  const javaHome = process.env.JAVA_HOME || path.join(os.homedir(), 'AppData', 'Local', 'Android', 'jdk-21');

  // Decrypt DPAPI credential strictly in memory inside the child PowerShell scope and clear on exit
  const psGradle = [
    "$ErrorActionPreference = 'Stop'",
    `$env:JAVA_HOME = '${javaHome.replace(/'/g, "''")}'`,
    `$env:PATH = "$env:JAVA_HOME\\bin;$env:PATH"`,
    `$pw = ([PSCredential]::new('aurune', (Get-Content -Raw '${paths.releaseCredDpapi.replace(/'/g, "''")}' | ConvertTo-SecureString))).GetNetworkCredential().Password`,
    'try {',
    `  $env:AURUNE_ANDROID_KEYSTORE_PATH = '${paths.releaseKeystore.replace(/'/g, "''")}'`,
    '  $env:AURUNE_ANDROID_KEYSTORE_PASSWORD = $pw',
    "  $env:AURUNE_ANDROID_KEY_ALIAS = 'aurune'",
    '  $env:AURUNE_ANDROID_KEY_PASSWORD = $pw',
    `  & '${gradleBat.replace(/'/g, "''")}' assembleDirectRelease assembleStoreRelease --no-daemon`,
    '  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
    '} finally {',
    '  Remove-Item Env:AURUNE_ANDROID_KEYSTORE_PATH,Env:AURUNE_ANDROID_KEYSTORE_PASSWORD,Env:AURUNE_ANDROID_KEY_ALIAS,Env:AURUNE_ANDROID_KEY_PASSWORD -ErrorAction SilentlyContinue',
    '}',
  ].join('\n');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psGradle], {
    cwd: path.join(rootDir, 'apps', 'android', 'android'),
    stdio: 'inherit',
  });

  console.log('[pack:android] Step 3/4: Applying mandatory dual-signer rotation lineage & verifying API 26/28/35...');
  fs.mkdirSync(opts.outDir, { recursive: true });
  const tag = displayVersion.replace(/\s+/g, '-');
  const directOut = path.join(opts.outDir, `Aurune-Android-${tag}-direct-arm64-v8a.apk`);
  const storeOut = path.join(opts.outDir, `Aurune-Android-${tag}-store-arm64-v8a.apk`);
  const rawDirect = path.join(rootDir, 'apps', 'android', 'android', 'app', 'build', 'outputs', 'apk', 'direct', 'release', 'app-direct-release.apk');
  const rawStore = path.join(rootDir, 'apps', 'android', 'android', 'app', 'build', 'outputs', 'apk', 'store', 'release', 'app-store-release.apk');

  for (const [src, dst, allowInstall] of [
    [rawDirect, directOut, true],
    [rawStore, storeOut, false],
  ]) {
    if (fs.existsSync(dst)) fs.unlinkSync(dst);
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', paths.signScript, '-SourceApk', src, '-OutputApk', dst],
      { cwd: rootDir, stdio: 'inherit' }
    );
    const v = verifyRotatedApkContinuity(dst, {
      apksigner: paths.apksigner,
      aapt2: paths.aapt2,
      expectAllowApkInstall: allowInstall,
      expectedVersionCode: versionCode,
      expectedVersionName: version,
    });
    console.log(
      `[pack:android] Verified ${path.basename(dst)} | API26=${v.api26Certs[0].slice(0, 16)}... | API28/35=${v.api35Certs[0].slice(0, 16)}... | REQUEST_INSTALL_PACKAGES=${v.hasInstallPerm}`
    );
  }

  console.log('[pack:android] Step 4/4: Building Ed25519-signed manifest-android.json + web-patch.zip...');
  const manifestArgs = [
    path.join(rootDir, 'scripts', 'build-android-manifest.mjs'),
    '--apk',
    directOut,
    '--web-dir',
    path.join(rootDir, 'apps', 'android', 'www'),
    '--out-dir',
    opts.outDir,
    '--version',
    version,
    '--version-code',
    String(versionCode),
    '--display-version',
    displayVersion,
    '--native-min-version-code',
    String(nativeMinVersionCode),
    '--private-key-file',
    paths.ed25519PrivateKey,
  ];
  if (opts.selfHostBase) {
    manifestArgs.push('--self-host-base', opts.selfHostBase);
  }
  if (opts.tag) {
    manifestArgs.push('--tag', opts.tag);
  }
  if (opts.highlights.length > 0) {
    manifestArgs.push('--highlights', opts.highlights.join(';'));
  }
  execFileSync(process.execPath, manifestArgs, { cwd: rootDir, stdio: 'inherit' });
  console.log('[pack:android] SUCCESS: Rotated direct/store APKs + Ed25519 manifest ready in', opts.outDir);
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectEntry) {
  try {
    runCli();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
