// SPDX-License-Identifier: GPL-3.0-only
// Compiles Aurune-Lite single-HTML + Ed25519-verified atomic updater Windows .exe using built-in .NET csc.exe
// Generates apps/lite-shell/GeneratedVersion.cs directly from package.json (A15 single version source of truth)
// and syncs consistent outputs to apps/renderer/public/lite/.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { generateWindowsIcon } from './generate-icon.mjs';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const fullVer = String(pkg.version || '3.3.2-beta.0').trim();
const shortVer = fullVer.split('-')[0];
const outDir = path.join(root, 'release');
fs.mkdirSync(outDir, { recursive: true });

// 1. Build single-file HTML payload + schema v2 manifest (forwarding optional --private-key-file)
console.log('[lite-exe] Step 1: Building single-file HTML payload...');
const passthroughArgs = process.argv.slice(2).map((a) => `"${a.replace(/"/g, '\\"')}"`).join(' ');
execSync(`node scripts/build-single-html.mjs ${passthroughArgs}`, { cwd: root, stdio: 'inherit' });

const distSingleDir = path.join(root, 'dist-single');
const gzPath = path.join(distSingleDir, 'aurune.html.gz');
const htmlPath = path.join(distSingleDir, 'aurune.html');
const manifestPath = path.join(distSingleDir, 'aurune-lite-manifest.json');
const sigPath = path.join(distSingleDir, 'aurune-lite-manifest.sig');
const manifestObj = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (!fs.existsSync(sigPath)) throw new Error('Lite requires an offline signed manifest');
const releaseSeq = Number(manifestObj.releaseSeq) || 1;

// 2. Generate GeneratedVersion.cs from package.json & manifest releaseSeq (A15)
const generatedCsPath = path.join(root, 'apps', 'lite-shell', 'GeneratedVersion.cs');
const generatedCs = `// SPDX-License-Identifier: GPL-3.0-only
// Auto-generated from package.json by scripts/build-lite-exe.mjs — do not edit manually.

[assembly: System.Reflection.AssemblyFileVersion("${fullVer.split('-')[0]}.0")]
[assembly: System.Reflection.AssemblyInformationalVersion("${fullVer}")]
namespace AuruneLite
{
    internal static class BuildVersionInfo
    {
        public const string ShellVersion = "${fullVer.replace(/"/g, '')}";
        public const string BundledVersion = "${fullVer.replace(/"/g, '')}";
        public const long BundledReleaseSeq = ${releaseSeq}L;
    }
}
`;
fs.writeFileSync(generatedCsPath, generatedCs, 'utf8');

const csPath = path.join(root, 'apps', 'lite-shell', 'AuruneLite.cs');
const iconPath = path.join(root, 'build', 'icon.ico');
if (!fs.existsSync(iconPath)) {
  generateWindowsIcon(iconPath);
}
const exeFileName = `Aurune-Lite-Beta-v${shortVer}.exe`;
const outExe = path.join(outDir, exeFileName);

const cscCandidates = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
];
const cscExe = cscCandidates.find((p) => fs.existsSync(p));
if (!cscExe) {
  throw new Error('Windows built-in .NET csc.exe not found');
}

console.log(`[lite-exe] Step 2: Compiling ${exeFileName} with ${cscExe} ...`);
const cscArgs = [
  '/nologo',
  '/optimize+',
  '/target:winexe',
  `/out:${outExe}`,
  `/resource:${gzPath},aurune.html.gz`,
  '/r:System.dll',
  '/r:System.Numerics.dll',
  '/r:System.Windows.Forms.dll',
];
if (fs.existsSync(iconPath)) {
  cscArgs.push(`/win32icon:${iconPath}`);
}
cscArgs.push(csPath, generatedCsPath);

execFileSync(cscExe, cscArgs, { cwd: root, stdio: 'inherit' });

// 3. Sync consistent Aurune Lite artifacts to apps/renderer/public/lite/ (A15)
const publicLiteDir = path.join(root, 'apps', 'renderer', 'public', 'lite');
fs.mkdirSync(publicLiteDir, { recursive: true });
for (const entry of fs.readdirSync(publicLiteDir)) {
  if (/^Aurune-Lite-.*\.exe$/i.test(entry) && entry !== exeFileName) {
    fs.rmSync(path.join(publicLiteDir, entry), { force: true });
  }
}
fs.copyFileSync(htmlPath, path.join(publicLiteDir, 'aurune.html'));
fs.copyFileSync(manifestPath, path.join(publicLiteDir, 'aurune-lite-manifest.json'));
if (fs.existsSync(sigPath)) {
  fs.copyFileSync(sigPath, path.join(publicLiteDir, 'aurune-lite-manifest.sig'));
} else if (fs.existsSync(path.join(publicLiteDir, 'aurune-lite-manifest.sig'))) {
  fs.rmSync(path.join(publicLiteDir, 'aurune-lite-manifest.sig'), { force: true });
}
fs.copyFileSync(outExe, path.join(publicLiteDir, exeFileName));

const exeBuf = fs.readFileSync(outExe);
const exeSha = crypto.createHash('sha256').update(exeBuf).digest('hex').toUpperCase();
console.log(`[lite-exe] SUCCESS: ${outExe}`);
console.log(`[lite-exe] Synced public/lite/: ${exeFileName}, aurune.html (${manifestObj.size} B), aurune-lite-manifest.json`);
console.log(`[lite-exe] Size: ${(exeBuf.length / 1024).toFixed(1)} KB (${(exeBuf.length / 1024 / 1024).toFixed(2)} MB)`);
console.log(`[lite-exe] SHA-256: ${exeSha}`);
