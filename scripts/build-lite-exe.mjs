// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan
// Compiles Aurune-Lite single-HTML + minimal SHA-256 updater Windows .exe using built-in .NET csc.exe

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const shortVer = (pkg.version || '2.4.0').split('-')[0];
const outDir = path.join(root, 'release');
fs.mkdirSync(outDir, { recursive: true });

// 1. Ensure dist-single/aurune.html.gz is built
console.log('[lite-exe] Step 1: Building single-file HTML payload...');
execSync('node scripts/build-single-html.mjs', { cwd: root, stdio: 'inherit' });

const gzPath = path.join(root, 'dist-single', 'aurune.html.gz');
const csPath = path.join(root, 'apps', 'lite-shell', 'AuruneLite.cs');
const iconPath = path.join(root, 'build', 'icon.ico');
const outExe = path.join(outDir, `Aurune-Lite-Beta-v${shortVer}.exe`);

const cscCandidates = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
];
const cscExe = cscCandidates.find((p) => fs.existsSync(p));
if (!cscExe) {
  throw new Error('Windows built-in .NET csc.exe not found');
}

console.log(`[lite-exe] Step 2: Compiling ${path.basename(outExe)} with ${cscExe} ...`);
const cscArgs = [
  '/nologo',
  '/optimize+',
  '/target:winexe',
  `/out:${outExe}`,
  `/resource:${gzPath},aurune.html.gz`,
  '/r:System.dll',
  '/r:System.Windows.Forms.dll',
];
if (fs.existsSync(iconPath)) {
  cscArgs.push(`/win32icon:${iconPath}`);
}
cscArgs.push(csPath);

execFileSync(cscExe, cscArgs, { cwd: root, stdio: 'inherit' });

const exeBuf = fs.readFileSync(outExe);
const exeSha = crypto.createHash('sha256').update(exeBuf).digest('hex').toUpperCase();
console.log(`[lite-exe] SUCCESS: ${outExe}`);
console.log(`[lite-exe] Size: ${(exeBuf.length / 1024).toFixed(1)} KB (${(exeBuf.length / 1024 / 1024).toFixed(2)} MB)`);
console.log(`[lite-exe] SHA-256: ${exeSha}`);
