#!/usr/bin/env node
// SPDX-License-Identifier: MIT

/**
 * Aurune Mod Framework v2 — Zero-Dependency Developer CLI
 * Usage:
 *   node bin/aurune-mod.mjs init <mod-id> [--category ui_extension] [--dir ./my-mod]
 *   node bin/aurune-mod.mjs validate <mod-dir-or-file>
 *   node bin/aurune-mod.mjs pack <mod-dir> [-o ./dist/my-mod.aurunemod]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sdkRoot = path.resolve(__dirname, '..');

// Dynamically reuse @meloharbor/shared validator & archive builder when inside Aurune workspace,
// with standalone built-in fallback so external developers can run this CLI anywhere!
async function loadSharedTools() {
  const candidates = [
    path.resolve(sdkRoot, '..', 'packages', 'shared', 'dist', 'index.js'),
    path.resolve(sdkRoot, '..', 'MeloHarbor-Next', 'packages', 'shared', 'dist', 'index.js'),
  ];
  const workspaceShared = candidates.find((p) => fs.existsSync(p));
  if (workspaceShared) {
    const mod = await import(pathToFileURL(workspaceShared).href);
    return {
      validateAuruneModManifest: mod.validateAuruneModManifest,
      buildAuruneModArchive: mod.buildAuruneModArchive,
      parseAuruneModArchive: mod.parseAuruneModArchive,
    };
  }
  return buildStandaloneTools();
}

function buildStandaloneTools() {
  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLE[i] = c >>> 0;
  }
  const crc32 = (bytes) => {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const writeU16 = (b, o, v) => { b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff; };
  const writeU32 = (b, o, v) => {
    b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff; b[o + 2] = (v >>> 16) & 0xff; b[o + 3] = (v >>> 24) & 0xff;
  };

  function validateAuruneModManifest(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { valid: false, error: 'manifest 必须是 JSON 对象' };
    if (raw.schemaVersion !== 1 && raw.schemaVersion !== 2) return { valid: false, error: 'schemaVersion 仅支持 1 或 2' };
    if (!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(String(raw.id || ''))) return { valid: false, error: 'id 格式非法' };
    if (!String(raw.name || '').trim()) return { valid: false, error: '缺少 name' };
    if (raw.schemaVersion === 2 && (!Array.isArray(raw.categories) || raw.categories.length === 0)) {
      return { valid: false, error: 'schemaVersion 2 必须声明至少一个 categories 类别' };
    }
    return { valid: true, manifest: raw };
  }

  function buildAuruneModArchive(entries) {
    const enc = new TextEncoder();
    const names = Object.keys(entries).sort((a, b) => a.localeCompare(b));
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const name of names) {
      const data = typeof entries[name] === 'string' ? enc.encode(entries[name]) : entries[name];
      const nb = enc.encode(name);
      const sum = crc32(data);
      const lh = new Uint8Array(30 + nb.length);
      writeU32(lh, 0, 0x04034b50); writeU16(lh, 4, 20); writeU16(lh, 6, 0x0800);
      writeU32(lh, 14, sum); writeU32(lh, 18, data.byteLength); writeU32(lh, 22, data.byteLength);
      writeU16(lh, 26, nb.length); lh.set(nb, 30);
      const ch = new Uint8Array(46 + nb.length);
      writeU32(ch, 0, 0x02014b50); writeU16(ch, 4, 20); writeU16(ch, 6, 20); writeU16(ch, 8, 0x0800);
      writeU32(ch, 16, sum); writeU32(ch, 20, data.byteLength); writeU32(ch, 24, data.byteLength);
      writeU16(ch, 28, nb.length); writeU32(ch, 42, offset); ch.set(nb, 46);
      localParts.push(lh, data); centralParts.push(ch);
      offset += lh.byteLength + data.byteLength;
    }
    const cdSize = centralParts.reduce((s, p) => s + p.byteLength, 0);
    const eocd = new Uint8Array(22);
    writeU32(eocd, 0, 0x06054b50); writeU16(eocd, 8, names.length); writeU16(eocd, 10, names.length);
    writeU32(eocd, 12, cdSize); writeU32(eocd, 16, offset);
    const out = new Uint8Array(offset + cdSize + 22);
    let pos = 0;
    for (const p of [...localParts, ...centralParts, eocd]) { out.set(p, pos); pos += p.byteLength; }
    return out;
  }

  return { validateAuruneModManifest, buildAuruneModArchive, parseAuruneModArchive: null };
}

function collectFilesRecursively(baseDir, rel = '', acc = {}) {
  for (const entry of fs.readdirSync(path.join(baseDir, rel), { withFileTypes: true })) {
    if (
      entry.name.startsWith('.') ||
      entry.name === 'node_modules' ||
      entry.name === '__pycache__' ||
      entry.name.endsWith('.pyc') ||
      entry.name.endsWith('.aurunemod')
    )
      continue;
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      collectFilesRecursively(baseDir, nextRel, acc);
    } else if (entry.isFile()) {
      acc[nextRel] = new Uint8Array(fs.readFileSync(path.join(baseDir, nextRel)));
    }
  }
  return acc;
}

async function cmdInit(args) {
  const id = (args[0] || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(id)) {
    throw new Error('请提供合法的 Mod ID（2-40位小写字母/数字/连字符），例如：aurune-mod init my-cool-widget');
  }
  const catIdx = args.indexOf('--category');
  const category = catIdx >= 0 && args[catIdx + 1] ? args[catIdx + 1] : 'ui_extension';
  const dirIdx = args.indexOf('--dir');
  const targetDir = path.resolve(dirIdx >= 0 && args[dirIdx + 1] ? args[dirIdx + 1] : id);

  fs.mkdirSync(targetDir, { recursive: true });
  const manifest = {
    schemaVersion: 2,
    apiVersion: '2.0',
    id,
    name: `Aurune Mod · ${id}`,
    version: '1.0.0',
    author: 'Community Developer',
    description: '基于 Aurune Mod Framework v2 构建的自定义扩展插件',
    license: 'MIT',
    badgeText: 'MOD',
    categories: [category],
    permissions: ['player:read', 'ui:render', 'ui:toast', 'storage:kv'],
    entry: 'entry.js',
    slots: [
      { slot: 'home.widget', id: `${id}-card`, title: `Mod · ${id}`, icon: 'sparkles' }
    ],
    settingsSchema: [
      { key: 'showTrackHint', label: '显示当前曲目提示', type: 'boolean', defaultValue: true }
    ]
  };
  const entryJs = `import { defineAuruneMod, ui } from '@aurune/mod-sdk';

export default defineAuruneMod({
  async onActivate(ctx) {
    const count = Number(await ctx.storage.get('clicks')) || 0;
    const state = await ctx.player.getState();
    await render(ctx, count, state.track);

    ctx.events.on('track:changed', async (track) => {
      const c = Number(await ctx.storage.get('clicks')) || 0;
      await render(ctx, c, track);
    });
  },
  async onAction(ctx, { actionId }) {
    if (actionId === 'ping') {
      const next = (Number(await ctx.storage.get('clicks')) || 0) + 1;
      await ctx.storage.set('clicks', next);
      await ctx.ui.toast('Liquid Glass Mod 响应成功 · 第 ' + next + ' 次', 'success');
      const state = await ctx.player.getState();
      await render(ctx, next, state.track);
    }
  }
});

async function render(ctx, clicks, track) {
  const title = track ? track.title + ' · ' + track.artist : '等待播放音乐';
  await ctx.ui.updateSlot(
    'home.widget',
    ui.card(
      { title: ctx.manifest.name, subtitle: title, badge: 'v' + ctx.manifest.version },
      [
        ui.row([
          ui.stat('交互次数', String(clicks)),
          ui.button('测试 Liquid Glass 按钮', 'ping', { variant: 'gold', icon: 'sparkles' })
        ])
      ]
    )
  );
}
`;
  fs.writeFileSync(path.join(targetDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(targetDir, 'entry.js'), entryJs, 'utf8');
  console.log(`[aurune-mod] Initialized template at: ${targetDir}`);
}

async function cmdValidate(targetPath, tools) {
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) throw new Error(`路径不存在: ${abs}`);
  const stat = fs.statSync(abs);

  let manifestRaw;
  let baseDir = null;
  if (stat.isDirectory()) {
    baseDir = abs;
    const mPath = path.join(abs, 'manifest.json');
    if (!fs.existsSync(mPath)) throw new Error(`目录缺少 manifest.json: ${abs}`);
    manifestRaw = JSON.parse(fs.readFileSync(mPath, 'utf8'));
  } else {
    manifestRaw = JSON.parse(fs.readFileSync(abs, 'utf8'));
  }

  const res = tools.validateAuruneModManifest(manifestRaw);
  if (!res.valid || !res.manifest) {
    throw new Error(`校验未通过: ${res.error}`);
  }
  if (baseDir && res.manifest.entry) {
    const entryPath = path.join(baseDir, res.manifest.entry);
    if (!fs.existsSync(entryPath)) {
      throw new Error(`找不到 manifest.entry 声明的脚本文件: ${entryPath}`);
    }
    const size = fs.statSync(entryPath).size;
    if (size > 512 * 1024) throw new Error(`脚本文件超过 512 KB 上限 (${size} bytes)`);
  }
  console.log(
    `[aurune-mod] VALID (${res.manifest.schemaVersion === 2 ? 'v2' : 'v1'}): ${res.manifest.id} · ${res.manifest.name} v${res.manifest.version}`
  );
  return res.manifest;
}

async function cmdPack(args, tools) {
  const srcDir = path.resolve(args[0] || '.');
  const manifest = await cmdValidate(srcDir, tools);
  const outIdx = args.indexOf('-o');
  const outPath = path.resolve(
    outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : path.join(srcDir, `${manifest.id}.aurunemod`)
  );
  const files = collectFilesRecursively(srcDir);
  const zipBytes = tools.buildAuruneModArchive(files);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, zipBytes);
  console.log(
    `[aurune-mod] PACKED: ${outPath} (${(zipBytes.byteLength / 1024).toFixed(1)} KB, ${Object.keys(files).length} files)`
  );
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const tools = await loadSharedTools();
  if (cmd === 'init') {
    await cmdInit(rest);
  } else if (cmd === 'validate') {
    if (!rest[0]) throw new Error('用法: aurune-mod validate <dir-or-file>');
    await cmdValidate(rest[0], tools);
  } else if (cmd === 'pack') {
    if (!rest[0]) throw new Error('用法: aurune-mod pack <dir> [-o <out.aurunemod>]');
    await cmdPack(rest, tools);
  } else {
    console.log('Aurune Mod Framework v2 CLI');
    console.log('  init <mod-id> [--category ui_extension] [--dir <path>]');
    console.log('  validate <mod-dir-or-melomod.json>');
    console.log('  pack <mod-dir> [-o <output.aurunemod>]');
  }
}

main().catch((err) => {
  console.error('[aurune-mod] ERROR:', err?.message || err);
  process.exit(1);
});
