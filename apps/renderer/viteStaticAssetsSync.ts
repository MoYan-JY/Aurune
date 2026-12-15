// SPDX-License-Identifier: GPL-3.0-only
// Single-source-of-truth static asset sync for Web / PWA & Android builds:
// Copies built-in visual assets (`assets/media/港湾环游.mp4`, `assets/art/`), brand icons (`assets/brand/`),
// and generates `favicon.ico` directly from `assets/brand/aurune-icon-*.png` so the repository
// never needs duplicate binary copies under `apps/renderer/public/`.

import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const WEB_ICON_SIZES = [32, 48, 64, 256, 512] as const;
const ICO_SIZES = [256, 64, 48, 32, 16] as const;

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.lrc': 'text/plain; charset=utf-8',
};

function buildFaviconIcoBuffer(brandDir: string): Buffer {
  const pngBuffers = ICO_SIZES.map((sz) => {
    const srcPng = path.join(brandDir, `aurune-icon-${sz}.png`);
    if (!fs.existsSync(srcPng)) {
      throw new Error(`[aurune-assets-sync] Missing brand icon PNG: ${srcPng}`);
    }
    return fs.readFileSync(srcPng);
  });

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(ICO_SIZES.length, 4);

  const entries: Buffer[] = [];
  let offset = 6 + ICO_SIZES.length * 16;
  for (let i = 0; i < ICO_SIZES.length; i++) {
    const sz = ICO_SIZES[i];
    const png = pngBuffers[i];
    const entry = Buffer.alloc(16);
    entry[0] = sz >= 256 ? 0 : sz;
    entry[1] = sz >= 256 ? 0 : sz;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...pngBuffers]);
}

function copyDirectoryFiles(srcDir: string, dstDir: string): void {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    fs.copyFileSync(path.join(srcDir, entry.name), path.join(dstDir, entry.name));
  }
}

export function syncSharedAssetsPlugin(outDir: string): Plugin {
  const repoRoot = path.resolve(__dirname, '../..');
  const assetsRoot = path.join(repoRoot, 'assets');
  const artDir = path.join(assetsRoot, 'art');
  const mediaDir = path.join(assetsRoot, 'media');
  const brandDir = path.join(assetsRoot, 'brand');
  let cachedIco: Buffer | null = null;

  const getFavicon = (): Buffer => {
    if (!cachedIco) cachedIco = buildFaviconIcoBuffer(brandDir);
    return cachedIco;
  };

  return {
    name: 'aurune-sync-shared-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = (req.url || '').split('?')[0];
        if (!rawUrl || (req.method !== 'GET' && req.method !== 'HEAD')) {
          next();
          return;
        }
        let decodedPath = '';
        try {
          decodedPath = decodeURIComponent(rawUrl);
        } catch {
          next();
          return;
        }
        if (decodedPath === '/favicon.ico') {
          const ico = getFavicon();
          res.statusCode = 200;
          res.setHeader('Content-Type', 'image/x-icon');
          res.setHeader('Content-Length', String(ico.length));
          res.end(req.method === 'HEAD' ? undefined : ico);
          return;
        }
        if (decodedPath.startsWith('/demo/')) {
          const fileName = decodedPath.slice('/demo/'.length);
          if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
            next();
            return;
          }
          const mediaCandidate = path.join(mediaDir, fileName);
          const artCandidate = path.join(artDir, fileName);
          const target = fs.existsSync(mediaCandidate)
            ? mediaCandidate
            : fs.existsSync(artCandidate)
              ? artCandidate
              : '';
          if (target) {
            const buf = fs.readFileSync(target);
            res.statusCode = 200;
            res.setHeader('Content-Type', MIME_BY_EXT[path.extname(target).toLowerCase()] || 'application/octet-stream');
            res.setHeader('Content-Length', String(buf.length));
            res.end(req.method === 'HEAD' ? undefined : buf);
            return;
          }
        }
        if (decodedPath.startsWith('/icons/')) {
          const fileName = decodedPath.slice('/icons/'.length);
          if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
            next();
            return;
          }
          const iconCandidate = path.join(brandDir, fileName);
          if (fs.existsSync(iconCandidate)) {
            const buf = fs.readFileSync(iconCandidate);
            res.statusCode = 200;
            res.setHeader('Content-Type', MIME_BY_EXT[path.extname(iconCandidate).toLowerCase()] || 'image/png');
            res.setHeader('Content-Length', String(buf.length));
            res.end(req.method === 'HEAD' ? undefined : buf);
            return;
          }
        }
        next();
      });
    },
    closeBundle() {
      const demoOut = path.join(outDir, 'demo');
      // Wipe stale files first so deleted built-in assets never linger across incremental rebuilds
      fs.rmSync(demoOut, { recursive: true, force: true });
      copyDirectoryFiles(artDir, demoOut);
      copyDirectoryFiles(mediaDir, demoOut);

      const iconsOut = path.join(outDir, 'icons');
      fs.mkdirSync(iconsOut, { recursive: true });
      for (const sz of WEB_ICON_SIZES) {
        const name = `aurune-icon-${sz}.png`;
        const src = path.join(brandDir, name);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(iconsOut, name));
        }
      }

      fs.writeFileSync(path.join(outDir, 'favicon.ico'), getFavicon());
    },
  };
}
