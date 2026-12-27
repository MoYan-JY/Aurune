import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { flipFuses, FuseState, FuseVersion, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { generateWindowsIcon } from './generate-icon.mjs';
import { generateSafeNsisInclude } from './nsis-safe-generator.mjs';
import { generateThirdPartyLicenses } from './generate-third-party-licenses.mjs';
import {
  buildAppPatchZip,
  computeDesktopCodeSha256,
  writeAppPatchVersionFile,
} from './app-patch-builder.mjs';

const require = createRequire(import.meta.url);
const rootDir = process.cwd();
const stageDir = path.join(rootDir, 'build', 'stage-app');
const koffiStageDir = path.join(rootDir, 'build', 'koffi-res');
const releaseDir = path.join(rootDir, 'release');
const iconIco = path.join(rootDir, 'build', 'icon.ico');
const iconPng = path.join(rootDir, 'assets', 'brand', 'aurune-icon-256.png');

// Read exact installed Electron version & root package version so electron-builder matches 100%
const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const appVersion = rootPkg.version || '2.5.0-beta.0';
const shortVer = appVersion.split('-')[0];
const displayVersion = appVersion.includes('beta') ? `Beta v${shortVer}` : `v${shortVer}`;
const artifactVersionTag = appVersion.includes('beta') ? `Beta-v${shortVer}` : `v${shortVer}`;
const electronPkgPath = require.resolve('electron/package.json');
const electronPkg = require(electronPkgPath);
const electronVersion = electronPkg.version;
const localElectronDist = path.join(path.dirname(electronPkgPath), 'dist');
const hasLocalElectronDist = fs.existsSync(path.join(localElectronDist, 'electron.exe'));
console.log(`[pack] Staging Aurune ${displayVersion} (${appVersion}) for Electron ${electronVersion}`);

// 0. Stage precompiled Win64 MIT `koffi.node` (zero-node_modules safe extraResources!)
function findKoffiWin64Native() {
  const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');
  const candidates = [];
  try {
    const desktopReq = createRequire(path.join(rootDir, 'apps', 'desktop', 'package.json'));
    const pkgPath = desktopReq.resolve('koffi/package.json');
    const pkgDir = path.dirname(pkgPath);
    candidates.push(path.join(pkgDir, 'build', 'koffi', 'win32_x64', 'koffi.node'));
    try {
      const koffiReq = createRequire(pkgPath);
      const binPkg = koffiReq.resolve('@koromix/koffi-win32-x64/package.json');
      candidates.push(path.join(path.dirname(binPkg), 'win32_x64', 'koffi.node'));
    } catch {
      // fallback to pnpm store scan below
    }
  } catch {
    // fallback below
  }
  if (fs.existsSync(pnpmDir)) {
    for (const entry of fs.readdirSync(pnpmDir)) {
      if (entry.startsWith('@koromix+koffi-win32-x64@')) {
        candidates.push(
          path.join(pnpmDir, entry, 'node_modules', '@koromix', 'koffi-win32-x64', 'win32_x64', 'koffi.node')
        );
      }
    }
  }
  const foundNode = candidates.find((p) => fs.existsSync(p));
  if (!foundNode) {
    throw new Error(`Could not locate Win64 precompiled koffi.node in: ${candidates.join(', ')}`);
  }
  let licensePath = null;
  try {
    const desktopReq = createRequire(path.join(rootDir, 'apps', 'desktop', 'package.json'));
    const koffiDir = path.dirname(desktopReq.resolve('koffi/package.json'));
    for (const lic of ['LICENSE.txt', 'LICENSE', 'LICENSE.md']) {
      const full = path.join(koffiDir, lic);
      if (fs.existsSync(full)) {
        licensePath = full;
        break;
      }
    }
  } catch {
    // non-fatal
  }
  return { foundNode, licensePath };
}

fs.rmSync(koffiStageDir, { recursive: true, force: true });
fs.mkdirSync(path.join(koffiStageDir, 'win32_x64'), { recursive: true });
const { foundNode: koffiNodeSrc, licensePath: koffiLicenseSrc } = findKoffiWin64Native();
fs.copyFileSync(koffiNodeSrc, path.join(koffiStageDir, 'win32_x64', 'koffi.node'));
if (koffiLicenseSrc) {
  fs.copyFileSync(koffiLicenseSrc, path.join(koffiStageDir, 'LICENSE.txt'));
}
console.log(
  `[pack] Staged Win64 MIT koffi.node (${(fs.statSync(koffiNodeSrc).size / 1024).toFixed(1)} KB) -> resources/koffi/win32_x64/koffi.node`
);

// 1. Package official Aurune A1 Vinyl-Orbit icon (.ico)
//    and refresh verbatim THIRD-PARTY-LICENSES.txt for all runtime dependencies
generateWindowsIcon(iconIco, iconPng);
const licMeta = generateThirdPartyLicenses();
console.log(
  `[pack] Refreshed THIRD-PARTY-LICENSES.txt (${licMeta.count} runtime components, ${(licMeta.bytes / 1024).toFixed(1)} KB)`
);

// 2. Prepare clean zero-symlink app stage directory
fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(path.join(stageDir, 'desktop'), { recursive: true });
fs.mkdirSync(releaseDir, { recursive: true });

fs.copyFileSync(path.join(rootDir, 'apps/desktop/dist/main.cjs'), path.join(stageDir, 'desktop/main.cjs'));
fs.copyFileSync(path.join(rootDir, 'apps/desktop/dist/preload.cjs'), path.join(stageDir, 'desktop/preload.cjs'));

fs.writeFileSync(
  path.join(stageDir, 'package.json'),
  JSON.stringify(
    {
      name: 'aurune',
      productName: 'Aurune',
      version: appVersion,
      description: `Aurune ${displayVersion} — 双层混搭舞台 · 沉浸式无损桌面音乐播放器`,
      author: '',
      license: 'GPL-3.0-only',
      main: 'desktop/main.cjs',
    },
    null,
    2
  )
);

// 3. Write electron-builder config (Phase 1: --dir unpack; Phase 2: hardened NSIS + Portable + ZIP)
// NOTE (Plan 1): appId stays 'com.meloharbor.player' so NSIS seamlessly upgrades existing MeloHarbor installs in-place!
const safeNshPath = path.join(rootDir, 'build', 'installer-safe.nsh');
const ebConfig = {
  appId: 'com.meloharbor.player',
  productName: 'Aurune',
  copyright: '',
  electronVersion,
  ...(hasLocalElectronDist ? { electronDist: localElectronDist } : {}),
  directories: {
    app: stageDir,
    output: releaseDir,
  },
  asar: true,
  files: ['desktop/**/*', 'package.json'],
  extraFiles: [
    { from: path.join(rootDir, 'LICENSE'), to: 'LICENSE' },
    { from: path.join(rootDir, 'THIRD-PARTY-LICENSES.txt'), to: 'THIRD-PARTY-LICENSES.txt' },
    { from: path.join(rootDir, 'NOTICE'), to: 'NOTICE' },
    { from: path.join(rootDir, 'DISCLAIMER.md'), to: 'DISCLAIMER.md' },
  ],
  extraResources: [
    { from: path.join(rootDir, 'assets', 'brand'), to: 'renderer/icons', filter: ['aurune-icon-*.png'] },
    { from: path.join(rootDir, 'apps/core-service/dist'), to: 'core-service', filter: ['**/*', '!**/*.map'] },
    { from: path.join(rootDir, 'apps/renderer/dist'), to: 'renderer', filter: ['**/*', '!**/*.map'] },
    { from: path.join(rootDir, 'assets'), to: 'assets' },
    { from: koffiStageDir, to: 'koffi' },
    { from: path.join(rootDir, 'LICENSE'), to: 'LICENSE' },
  ],
  win: {
    icon: iconIco,
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'portable', arch: ['x64'] },
      { target: 'zip', arch: ['x64'] },
    ],
    artifactName: `Aurune-${artifactVersionTag}-Windows-Portable.\${ext}`,
  },
  portable: {
    // Every start unpacks into a folder of its own. With the default, one folder per build, a second
    // start empties the folder the running copy still loads its scenes and pictures from.
    unpackDirName: true,
    artifactName: `Aurune-${artifactVersionTag}-Portable.\${ext}`,
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    perMachine: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Aurune',
    uninstallDisplayName: `Aurune ${displayVersion}`,
    deleteAppDataOnUninstall: false,
    include: safeNshPath,
    artifactName: `Aurune-Setup-${artifactVersionTag}.\${ext}`,
    installerIcon: iconIco,
    uninstallerIcon: iconIco,
  },
};

const ebConfigPath = path.join(rootDir, 'build', 'electron-builder.json');
fs.writeFileSync(ebConfigPath, JSON.stringify(ebConfig, null, 2));

const builderCli = require.resolve('electron-builder/cli.js');
const hasSigningConfig = Boolean(
  process.env.WIN_CSC_LINK || process.env.CSC_LINK || process.env.AZURE_SIGNING_ENDPOINT
);
const builderEnv = {
  ...process.env,
  ...(hasSigningConfig ? {} : { CSC_IDENTITY_AUTO_DISCOVERY: 'false' }),
};
if (!hasSigningConfig) {
  console.warn(
    '[pack] Notice: No Authenticode signing certificate configured (WIN_CSC_LINK / CSC_LINK). Binaries will still enforce hardened Electron Fuses + ASAR integrity validation.'
  );
}

// 4a. Phase 1: Build unpacked release/win-unpacked first so we can capture the exact file manifest
console.log('[pack] Phase 1/2: Building unpacked release/win-unpacked...');
const unpackRes = spawnSync(
  process.execPath,
  [builderCli, '--win', '--x64', '--dir', '--config', ebConfigPath, '--publish', 'never'],
  { stdio: 'inherit', env: builderEnv }
);
if (unpackRes.status !== 0) {
  console.error(`[pack] electron-builder (--dir) failed with exit code ${unpackRes.status}`);
  process.exit(unpackRes.status ?? 1);
}

// 4b. Verify strict packaging invariants: koffi.node + LICENSE present & ZERO bundled ffmpeg/ffprobe/mpv CLI binaries!
// Note: Electron ships Chromium's own LGPL media runtime `ffmpeg.dll` at the top level; we strictly prohibit
// any `ffmpeg.exe` / `ffprobe.exe` / `mpv.exe` anywhere and any ffmpeg/mpv/rubberband files under `resources/`.
const unpackedDir = path.join(releaseDir, 'win-unpacked');
const packedKoffi = path.join(unpackedDir, 'resources', 'koffi', 'win32_x64', 'koffi.node');
const packedLicense = path.join(unpackedDir, 'resources', 'LICENSE');
const requiredRootComplianceFiles = [
  'LICENSE',
  'THIRD-PARTY-LICENSES.txt',
  'NOTICE',
  'DISCLAIMER.md',
  'LICENSE.electron.txt',
  'LICENSES.chromium.html',
];
if (!fs.existsSync(packedKoffi)) {
  throw new Error(`Missing packaged Win64 koffi binary: ${packedKoffi}`);
}
if (!fs.existsSync(packedLicense)) {
  throw new Error(`Missing packaged GPL-3.0 LICENSE file: ${packedLicense}`);
}
for (const fileName of requiredRootComplianceFiles) {
  const full = path.join(unpackedDir, fileName);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required root compliance file: ${full}`);
  }
}
const forbiddenBinaries = [];
const walkCheck = (dir, insideResources = false) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const inRes = insideResources || entry.name.toLowerCase() === 'resources';
    if (entry.isDirectory()) {
      walkCheck(full, inRes);
    } else if (/^(ffmpeg|ffprobe|mpv)\.exe$/i.test(entry.name)) {
      forbiddenBinaries.push(full);
    } else if (
      inRes &&
      (/(ffmpeg|ffprobe|rubberband)/i.test(entry.name) ||
        /(^|[-_.\s])(lib)?mpv($|[-_.\s])/i.test(entry.name))
    ) {
      forbiddenBinaries.push(full);
    }
  }
};
if (fs.existsSync(unpackedDir)) walkCheck(unpackedDir, false);
if (forbiddenBinaries.length > 0) {
  throw new Error(`License isolation violation! Forbidden binaries found: ${forbiddenBinaries.join(', ')}`);
}
console.log(
  '[pack] Verified koffi.node + root LICENSE/THIRD-PARTY-LICENSES.txt/NOTICE/DISCLAIMER.md bundled & external ffmpeg/ffprobe/mpv binary count = 0'
);

// 4b-2. Harden Aurune.exe with Electron Security Fuses (enforces startup ASAR integrity validation!)
const unpackedExe = path.join(unpackedDir, 'Aurune.exe');
await flipFuses(unpackedExe, {
  version: FuseVersion.V1,
  resetAdHocDarwinSignature: false,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
});
const verifiedFuses = await getCurrentFuseWire(unpackedExe);
const expectedFuses = [
  [FuseV1Options.RunAsNode, FuseState.DISABLE, 'RunAsNode=DISABLE'],
  [FuseV1Options.EnableCookieEncryption, FuseState.ENABLE, 'EnableCookieEncryption=ENABLE'],
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable, FuseState.DISABLE, 'EnableNodeOptionsEnvironmentVariable=DISABLE'],
  [FuseV1Options.EnableNodeCliInspectArguments, FuseState.DISABLE, 'EnableNodeCliInspectArguments=DISABLE'],
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation, FuseState.ENABLE, 'EnableEmbeddedAsarIntegrityValidation=ENABLE'],
  [FuseV1Options.OnlyLoadAppFromAsar, FuseState.ENABLE, 'OnlyLoadAppFromAsar=ENABLE'],
];
for (const [opt, want, label] of expectedFuses) {
  if (verifiedFuses[opt] !== want) {
    throw new Error(`Security fuse verification failed for ${label} (got ${verifiedFuses[opt]})`);
  }
}
console.log(
  '[pack] Hardened & verified Electron Fuses on Aurune.exe: EnableEmbeddedAsarIntegrityValidation=ON, OnlyLoadAppFromAsar=ON, RunAsNode=OFF, NodeOptions=OFF, NodeCliInspect=OFF, CookieEncryption=ON'
);

// 4b-3. Stamp resources/app-patch-version.json with desktop host code fingerprint (main.cjs + preload.cjs)
// so cross-version file-level delta updates work whenever Electron + main/preload are unchanged,
// and cleanly advance runtime version without ever modifying integrity-pinned app.asar!
const desktopCodeSha256 = computeDesktopCodeSha256(
  path.join(rootDir, 'apps/desktop/dist/main.cjs'),
  path.join(rootDir, 'apps/desktop/dist/preload.cjs')
);
writeAppPatchVersionFile(unpackedDir, {
  version: appVersion,
  displayVersion,
  electronVersion,
  desktopCodeSha256,
  platform: 'win32',
});
console.log(
  `[pack] Wrote resources/renderer/app-patch-version.json (${appVersion}, desktopCodeSha256=${desktopCodeSha256.slice(0, 16)}...)`
);

// 4c. Generate Zero-Collateral-Damage NSIS safety include (exact manifest whitelist, ZERO RMDir /r)
const safeMeta = generateSafeNsisInclude(unpackedDir, safeNshPath);
console.log(
  `[pack] Generated safe NSIS include (${safeMeta.fileCount} whitelisted files, ${safeMeta.dirCount} non-recursive dirs) -> ${safeMeta.outFilePath}`
);

// 4d. Phase 2: Package hardened NSIS Setup EXE + Portable EXE + Portable ZIP from verified win-unpacked
console.log('[pack] Phase 2/2: Packaging hardened NSIS Setup + Portable EXE + Portable ZIP...');
const res = spawnSync(
  process.execPath,
  [builderCli, '--win', '--x64', '--prepackaged', unpackedDir, '--config', ebConfigPath, '--publish', 'never'],
  { stdio: 'inherit', env: builderEnv }
);

if (res.status !== 0) {
  console.error(`[pack] electron-builder (--prepackaged) failed with exit code ${res.status}`);
  process.exit(res.status ?? 1);
}

// 4e. Build compact AppPatch delta ZIP (~1 MB, app-layer files ONLY for fast file-level incremental updates)
const appPatchFileName = `Aurune-AppPatch-${artifactVersionTag}.zip`;
const appPatchPath = path.join(releaseDir, appPatchFileName);
const patchMeta = buildAppPatchZip(unpackedDir, appPatchPath);
console.log(
  `[pack] Built file-level AppPatch delta ZIP: ${appPatchFileName} (${(patchMeta.size / (1024 * 1024)).toFixed(2)} MB, ${patchMeta.files.length} app files)`
);

// 5. Compute SHA-256 verification report for all deliverables (3 full tracks + compact delta patch)
const artifacts = [
  `Aurune-Setup-${artifactVersionTag}.exe`,
  `Aurune-${artifactVersionTag}-Portable.exe`,
  `Aurune-${artifactVersionTag}-Windows-Portable.zip`,
  appPatchFileName,
];

const hashLines = [];
for (const name of artifacts) {
  const full = path.join(releaseDir, name);
  if (!fs.existsSync(full)) {
    throw new Error(`Expected release artifact missing: ${full}`);
  }
  const stat = fs.statSync(full);
  const hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex').toUpperCase();
  hashLines.push(`${hash}  ${name}  (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
  console.log(`[SHA-256] ${hash}  ${name}  (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
}

const sumsPath = path.join(releaseDir, 'SHA256SUMS.txt');
fs.writeFileSync(
  sumsPath,
  `# Aurune ${displayVersion} Windows 三轨发版 SHA-256 校验清单\n# 生成时间: ${new Date().toISOString()}\n\n${hashLines.join('\n')}\n`,
  'utf8'
);
console.log(`[pack] SHA-256 report written to ${sumsPath}`);
