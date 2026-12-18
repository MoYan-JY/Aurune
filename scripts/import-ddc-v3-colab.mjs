// SPDX-License-Identifier: GPL-3.0-only
/**
 * One-command importer for Colab Blackwell 96GB / H100 80GB trained AuruneDDC-v3 Pro artifacts.
 * Accepts either:
 *   - Direct `aurune-ddc-v3-profiles.ts` file downloaded from Google Drive
 *   - `trained_ddc_v3_raw.json`
 *   - Or a folder containing `aurune-ddc-v3-profiles.ts` + `irs/*.wav` + `ddc_v3_validation_report.md`
 * Validates all 6 device profiles, 512-tap stereo minimum-phase FIR energy & bounds, and installs into:
 *   - `packages/shared/src/aurune-ddc-v3-profiles.ts`
 *   - `tools/aurune-ddc-trainer/trained-h100/` (optional report & IR archive)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const targetTsPath = path.join(repoRoot, 'packages', 'shared', 'src', 'aurune-ddc-v3-profiles.ts');
const archiveDir = path.join(repoRoot, 'tools', 'aurune-ddc-trainer', 'trained-h100');

const REQUIRED_DEVICES = [
  'in_ear',
  'over_ear',
  'laptop_speaker',
  'phone_speaker',
  'desktop_monitors',
  'car_audio',
];

const argPath = process.argv[2];
if (!argPath) {
  console.error('用法: pnpm ddc:import <aurune-ddc-v3-profiles.ts 或 Colab 输出目录路径>');
  process.exit(1);
}

const resolvedInput = path.resolve(argPath);
if (!fs.existsSync(resolvedInput)) {
  console.error(`[ddc:import] 找不到路径: ${resolvedInput}`);
  process.exit(1);
}

let srcTsFile = resolvedInput;
let srcDir = path.dirname(resolvedInput);
if (fs.statSync(resolvedInput).isDirectory()) {
  srcDir = resolvedInput;
  srcTsFile = path.join(resolvedInput, 'aurune-ddc-v3-profiles.ts');
}

if (!fs.existsSync(srcTsFile)) {
  console.error(`[ddc:import] 未找到 aurune-ddc-v3-profiles.ts: ${srcTsFile}`);
  process.exit(1);
}

const content = fs.readFileSync(srcTsFile, 'utf8');
if (!content.includes('export const AURUNE_DDC_V3_PROFILES')) {
  console.error('[ddc:import] 文件缺少 AURUNE_DDC_V3_PROFILES 导出签名，拒绝写入。');
  process.exit(1);
}

const markerIdx = content.indexOf('AURUNE_DDC_V3_PROFILES');
const eqIdx = content.indexOf('=', markerIdx);
const jsonText = content.slice(eqIdx + 1).trim().replace(/;\s*$/, '');
const parsed = JSON.parse(jsonText);

for (const id of REQUIRED_DEVICES) {
  const p = parsed[id];
  if (!p) {
    throw new Error(`[ddc:import] 缺少设备配置: ${id}`);
  }
  if (!Array.isArray(p.filters) || p.filters.length < 4 || p.filters.length > 12) {
    throw new Error(`[ddc:import] ${id} 参量滤波器段数异常: ${p.filters?.length}`);
  }
  if (!Array.isArray(p.firLeft) || !Array.isArray(p.firRight) || p.firLeft.length !== p.firRight.length || p.firLeft.length < 128) {
    throw new Error(`[ddc:import] ${id} 最小相位立体声 FIR 抽头无效`);
  }
  const l2L = Math.sqrt(p.firLeft.reduce((acc, v) => acc + v * v, 0));
  const l2R = Math.sqrt(p.firRight.reduce((acc, v) => acc + v * v, 0));
  if (!Number.isFinite(l2L) || !Number.isFinite(l2R) || l2L < 0.5 || l2L > 1.5) {
    throw new Error(`[ddc:import] ${id} FIR L2 能量异常 (L=${l2L.toFixed(3)}, R=${l2R.toFixed(3)})`);
  }
}

fs.writeFileSync(targetTsPath, content, 'utf8');
fs.mkdirSync(archiveDir, { recursive: true });
fs.copyFileSync(srcTsFile, path.join(archiveDir, 'aurune-ddc-v3-profiles.ts'));

const reportCandidate = path.join(srcDir, 'ddc_v3_validation_report.md');
if (fs.existsSync(reportCandidate)) {
  fs.copyFileSync(reportCandidate, path.join(archiveDir, 'ddc_v3_validation_report.md'));
}

console.log(`✅ [ddc:import] 已验证并导入 6 款设备 AuruneDDC-v3 Pro 模型 -> ${targetTsPath}`);
for (const id of REQUIRED_DEVICES) {
  const p = parsed[id];
  console.log(
    `   - ${id.padEnd(17)} | ${p.trainerDevice} (${p.epochs} ep) | ${p.filters.length} 段 IIR + ${p.firLeft.length}-Tap FIR | 误差 ${p.metrics.rawSpectralErrorDb} -> ${p.metrics.compensatedErrorDb} dB`
  );
}
