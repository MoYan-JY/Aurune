#!/usr/bin/env node
// SPDX-License-Identifier: MIT

/**
 * Aurune Mod Framework v2.1 — Zero-Dependency Developer CLI
 * Usage:
 *   node bin/aurune-mod.mjs init <mod-id> [--category ui_extension] [--with-companion] [--dir ./my-mod]
 *   node bin/aurune-mod.mjs validate <mod-dir-or-file-or-aurunemod>
 *   node bin/aurune-mod.mjs pack <mod-dir> [-o ./dist/my-mod.aurunemod]
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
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
  const readU16 = (b, o) => b[o] | (b[o + 1] << 8);
  const readU32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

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

  function parseAuruneModArchive(bytes) {
    const dec = new TextDecoder();
    let eocdPos = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (readU32(bytes, i) === 0x06054b50) { eocdPos = i; break; }
    }
    if (eocdPos < 0) throw new Error('无效的 .aurunemod ZIP 压缩包');
    const total = readU16(bytes, eocdPos + 10);
    const cdOff = readU32(bytes, eocdPos + 16);
    const files = {};
    const seenNormalized = new Set();
    let pos = cdOff;
    let totalUncomp = 0;
    for (let i = 0; i < total; i++) {
      if (readU32(bytes, pos) !== 0x02014b50) throw new Error('中央目录损坏');
      const versionMadeBy = readU16(bytes, pos + 4);
      const method = readU16(bytes, pos + 10);
      const compSize = readU32(bytes, pos + 20);
      const uncompSize = readU32(bytes, pos + 24);
      const nameLen = readU16(bytes, pos + 28);
      const extraLen = readU16(bytes, pos + 30);
      const commentLen = readU16(bytes, pos + 32);
      const externalAttr = readU32(bytes, pos + 38);
      const localOff = readU32(bytes, pos + 42);
      const name = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      pos += 46 + nameLen + extraLen + commentLen;
      // Reject POSIX symlink entries (Unix / macOS creator OS 3 or 19, S_IFLNK = 0o120000 = 0xa000)
      const creatorOs = (versionMadeBy >>> 8) & 0xff;
      const unixFileType = (externalAttr >>> 16) & 0xf000;
      if ((creatorOs === 3 || creatorOs === 19) && unixFileType === 0xa000) {
        throw new Error(`压缩包包含禁止的符号链接条目: ${name}`);
      }
      if (name.endsWith('/')) continue;
      // Reject Zip-Slip traversal, absolute paths, backslashes, and NUL bytes
      if (
        !name ||
        name.includes('\0') ||
        name.includes('\\') ||
        name.startsWith('/') ||
        /^[a-zA-Z]:/.test(name) ||
        name.split('/').some((seg) => !seg || seg === '.' || seg === '..')
      ) {
        throw new Error(`压缩包包含非法路径: ${name}`);
      }
      const normKey = name.normalize('NFC').toLowerCase();
      if (Object.prototype.hasOwnProperty.call(files, name) || seenNormalized.has(normKey)) {
        throw new Error(`重复文件路径（含大小写或 Unicode 归一化冲突）: ${name}`);
      }
      seenNormalized.add(normKey);
      const lhNameLen = readU16(bytes, localOff + 26);
      const lhExtraLen = readU16(bytes, localOff + 28);
      const dataStart = localOff + 30 + lhNameLen + lhExtraLen;
      const raw = bytes.subarray(dataStart, dataStart + compSize);
      const content = method === 0 ? raw : method === 8 ? new Uint8Array(zlib.inflateRawSync(raw)) : (() => { throw new Error('不支持的压缩方式'); })();
      if (content.byteLength !== uncompSize) throw new Error(`解压大小不一致: ${name}`);
      totalUncomp += content.byteLength;
      if (totalUncomp > 4 * 1024 * 1024) throw new Error('压缩包解压总大小超过 4 MB 上限');
      files[name] = content;
    }
    if (!files['manifest.json']) throw new Error('压缩包缺少 manifest.json');
    const manifestRaw = JSON.parse(dec.decode(files['manifest.json']));
    return { manifestRaw, files };
  }

  return { validateAuruneModManifest, buildAuruneModArchive, parseAuruneModArchive };
}

const FORBIDDEN_PACK_EXTS = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.sh', '.ps1', '.msi', '.so', '.dylib', '.com', '.vbs',
]);

function collectFilesRecursively(baseDir, rel = '', acc = {}) {
  for (const entry of fs.readdirSync(path.join(baseDir, rel), { withFileTypes: true })) {
    const lower = entry.name.toLowerCase();
    const ext = path.extname(lower);
    if (
      entry.name.startsWith('.') ||
      entry.name === '__MACOSX' ||
      entry.name === 'node_modules' ||
      entry.name === '__pycache__' ||
      lower.endsWith('.pyc') ||
      lower.endsWith('.aurunemod') ||
      FORBIDDEN_PACK_EXTS.has(ext)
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
  const withCompanion = args.includes('--with-companion');
  const category = catIdx >= 0 && args[catIdx + 1]
    ? args[catIdx + 1]
    : withCompanion
      ? 'source_provider'
      : 'ui_extension';
  const dirIdx = args.indexOf('--dir');
  const targetDir = path.resolve(dirIdx >= 0 && args[dirIdx + 1] ? args[dirIdx + 1] : id);

  fs.mkdirSync(targetDir, { recursive: true });
  const manifest = {
    schemaVersion: 2,
    apiVersion: '2.1',
    id,
    name: `Aurune Mod · ${id}`,
    version: '1.0.0',
    author: 'Community Developer',
    description: withCompanion
      ? '基于 Aurune Mod Framework v2.1 与本地 Python 伴生服务构建的扩展插件'
      : '基于 Aurune Mod Framework v2.1 构建的自定义扩展插件',
    license: 'MIT',
    badgeText: withCompanion ? '伴生服务' : 'MOD',
    categories: withCompanion ? [category, 'ui_extension'] : [category],
    permissions: withCompanion
      ? ['player:read', 'ui:render', 'ui:toast', 'storage:kv', 'net:loopback']
      : ['player:read', 'ui:render', 'ui:toast', 'storage:kv'],
    ...(withCompanion
      ? {
          localBridgePorts: [28430, 28431],
          companionBridge: {
            runtime: 'python',
            script: 'bridge/bridge.py',
            port: 28430,
            healthPath: '/api/health',
            pipPackages: [],
            autoInstallDeps: false,
            displayName: `${id} 本地伴生服务`,
          },
        }
      : {}),
    entry: 'entry.js',
    slots: [
      {
        slot: withCompanion ? 'nav.page' : 'home.widget',
        id: `${id}-card`,
        title: `Mod · ${id}`,
        icon: withCompanion ? 'radio' : 'sparkles',
      },
    ],
    settingsSchema: [
      { key: 'showTrackHint', label: '显示当前曲目提示', type: 'boolean', defaultValue: true },
    ],
  };

  const entryJs = withCompanion
    ? `import { defineAuruneMod, ui } from '@aurune/mod-sdk';

let activePort = 28430;
let bridgeOnline = false;
let hostPlatform = 'desktop';

async function checkHealth(ctx) {
  try {
    const resp = await ctx.net.fetch('http://127.0.0.1:' + activePort + '/api/health', { timeoutMs: 3000 });
    bridgeOnline = Boolean(resp.ok);
  } catch {
    bridgeOnline = false;
  }
}

async function render(ctx) {
  const hint =
    hostPlatform === 'desktop'
      ? '桌面端启用 Mod 后由 Aurune 自动托管启动/停止'
      : 'Web / 移动端请在本机运行 python bridge/bridge.py --port ' + activePort;
  await ctx.ui.updateSlot(
    'nav.page',
    ui.card(
      {
        title: ctx.manifest.name,
        subtitle: '127.0.0.1:' + activePort + ' · ' + hint,
        badge: bridgeOnline ? '伴生在线' : '等待启动',
      },
      [
        ui.row([
          ui.badge(bridgeOnline ? '健康检查通过' : '未连接', bridgeOnline ? 'success' : 'warn'),
          ui.button('重新检测', 'check', { variant: 'gold', icon: 'refresh', size: 'sm' }),
        ]),
      ]
    ),
    ctx.manifest.name
  );
}

export default defineAuruneMod({
  async onActivate(ctx) {
    const info = await ctx.host.getInfo();
    hostPlatform = info.platform || 'desktop';
    ctx.events.on('companion:status', async (st) => {
      if (st && Number.isInteger(st.port)) activePort = st.port;
      bridgeOnline = Boolean(st && st.state === 'running');
      await render(ctx);
    });
    await render(ctx);
    void checkHealth(ctx).then(() => render(ctx));
  },
  async onAction(ctx, { actionId }) {
    if (actionId === 'check') {
      await checkHealth(ctx);
      await ctx.ui.toast(bridgeOnline ? '伴生服务在线' : '伴生服务未响应', bridgeOnline ? 'success' : 'warn');
      await render(ctx);
    }
  },
});
`
    : `import { defineAuruneMod, ui } from '@aurune/mod-sdk';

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

  if (withCompanion) {
    const bridgeDir = path.join(targetDir, 'bridge');
    fs.mkdirSync(bridgeDir, { recursive: true });
    const bridgePy = `#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
import argparse
import hashlib
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/health":
            qs = parse_qs(parsed.query)
            nonce = (self.headers.get("X-Aurune-Nonce") or (qs.get("aurune_nonce") or [""])[0] or "").strip()
            token = os.environ.get("AURUNE_BRIDGE_TOKEN", "").strip()
            mod_id = os.environ.get("AURUNE_MOD_ID", "${id}").strip() or "${id}"
            instance_id = os.environ.get("AURUNE_INSTANCE_ID", "").strip()
            handshake = (
                hmac.new(token.encode("utf-8"), nonce.encode("utf-8"), hashlib.sha256).hexdigest()
                if (token and nonce)
                else ""
            )
            payload = json.dumps({
                "ok": True,
                "auruneBridgeProtocol": 2,
                "modId": mod_id,
                "instanceId": instance_id,
                "handshake": handshake,
            }).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        self.send_response(404)
        self.end_headers()

    def log_message(self, format, *args):
        return

def main():
    default_port = int(os.environ.get("AURUNE_BRIDGE_PORT", "28430"))
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=default_port)
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.serve_forever()

if __name__ == "__main__":
    main()
`;
    fs.writeFileSync(path.join(bridgeDir, 'bridge.py'), bridgePy, 'utf8');
  }

  console.log(`[aurune-mod] Initialized ${withCompanion ? 'companion ' : ''}template at: ${targetDir}`);
}

async function cmdValidate(targetPath, tools) {
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) throw new Error(`路径不存在: ${abs}`);
  const stat = fs.statSync(abs);

  let manifestRaw;
  let baseDir = null;
  let archiveFiles = null;

  if (stat.isDirectory()) {
    baseDir = abs;
    const mPath = path.join(abs, 'manifest.json');
    if (!fs.existsSync(mPath)) throw new Error(`目录缺少 manifest.json: ${abs}`);
    manifestRaw = JSON.parse(fs.readFileSync(mPath, 'utf8'));
  } else if (abs.toLowerCase().endsWith('.aurunemod') || abs.toLowerCase().endsWith('.zip')) {
    if (!tools.parseAuruneModArchive) {
      throw new Error('当前环境不支持直接解析 .aurunemod 压缩包');
    }
    const rawBytes = new Uint8Array(fs.readFileSync(abs));
    const parsed = await tools.parseAuruneModArchive(rawBytes);
    if (!parsed || parsed.ok === false || !parsed.files) {
      throw new Error(`解析 .aurunemod 失败: ${parsed?.error || '未知错误'}`);
    }
    const manifestBytes = parsed.files['manifest.json'];
    if (!manifestBytes) {
      throw new Error('压缩包缺少 manifest.json');
    }
    manifestRaw = JSON.parse(new TextDecoder().decode(manifestBytes));
    archiveFiles = parsed.files;
  } else {
    manifestRaw = JSON.parse(fs.readFileSync(abs, 'utf8'));
  }

  const res = tools.validateAuruneModManifest(manifestRaw);
  if (!res.valid || !res.manifest) {
    throw new Error(`校验未通过: ${res.error}`);
  }

  const checkRelFile = (relPath, label, maxBytes) => {
    const cleanRel = String(relPath).replace(/\\/g, '/').replace(/^\/+/, '');
    if (baseDir) {
      const full = path.join(baseDir, cleanRel);
      if (!fs.existsSync(full)) {
        throw new Error(`找不到 ${label} 声明的文件: ${full}`);
      }
      const size = fs.statSync(full).size;
      if (maxBytes && size > maxBytes) {
        throw new Error(`${label} 文件超过 ${Math.round(maxBytes / 1024)} KB 上限 (${size} bytes)`);
      }
    } else if (archiveFiles) {
      const bytes = archiveFiles[cleanRel];
      if (!bytes) {
        throw new Error(`压缩包中找不到 ${label} 声明的文件: ${cleanRel}`);
      }
      if (maxBytes && bytes.byteLength > maxBytes) {
        throw new Error(`${label} 文件超过 ${Math.round(maxBytes / 1024)} KB 上限 (${bytes.byteLength} bytes)`);
      }
    }
  };

  if (res.manifest.entry) {
    checkRelFile(res.manifest.entry, 'manifest.entry', 512 * 1024);
  }
  if (res.manifest.companionBridge && res.manifest.companionBridge.script) {
    checkRelFile(res.manifest.companionBridge.script, 'companionBridge.script', 1024 * 1024);
  }

  console.log(
    `[aurune-mod] VALID (${res.manifest.schemaVersion === 2 ? `v${res.manifest.apiVersion || '2.0'}` : 'v1'}): ${res.manifest.id} · ${res.manifest.name} v${res.manifest.version}`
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
    if (!rest[0]) throw new Error('用法: aurune-mod validate <dir-or-file-or-aurunemod>');
    await cmdValidate(rest[0], tools);
  } else if (cmd === 'pack') {
    if (!rest[0]) throw new Error('用法: aurune-mod pack <dir> [-o <out.aurunemod>]');
    await cmdPack(rest, tools);
  } else {
    console.log('Aurune Mod Framework v2.1 CLI');
    console.log('  init <mod-id> [--category ui_extension] [--with-companion] [--dir <path>]');
    console.log('  validate <mod-dir | manifest.json | package.aurunemod>');
    console.log('  pack <mod-dir> [-o <output.aurunemod>]');
  }
}

main().catch((err) => {
  console.error('[aurune-mod] ERROR:', err?.message || err);
  process.exit(1);
});
