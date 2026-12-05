import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

/**
 * Packages the official Aurune A1 Vinyl-Orbit transparent brand PNGs (256/64/48/32/16)
 * into a crisp multi-resolution Windows `.ico` file (PNG-compressed ICO entries supported natively by Windows Vista+/10/11).
 */
export function generateWindowsIcon(outIcoPath, outPngPath) {
  const sizes = [256, 64, 48, 32, 16];
  const brandDir = path.join(rootDir, 'assets', 'brand');

  const pngBuffers = sizes.map((sz) => {
    const srcPng = path.join(brandDir, `aurune-icon-${sz}.png`);
    if (!fs.existsSync(srcPng)) {
      throw new Error(`[icon] Missing Aurune brand icon asset: ${srcPng}`);
    }
    return fs.readFileSync(srcPng);
  });

  fs.mkdirSync(path.dirname(outIcoPath), { recursive: true });
  if (outPngPath && path.resolve(outPngPath) !== path.resolve(path.join(brandDir, 'aurune-icon-256.png'))) {
    fs.mkdirSync(path.dirname(outPngPath), { recursive: true });
    fs.writeFileSync(outPngPath, pngBuffers[0]);
  }

  // Build ICO container (PNG-compressed entries supported natively by Windows Vista+ / Win10 / Win11)
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = ICO
  header.writeUInt16LE(sizes.length, 4);

  const dirEntries = [];
  let offset = 6 + sizes.length * 16;
  for (let i = 0; i < sizes.length; i++) {
    const sz = sizes[i];
    const png = pngBuffers[i];
    const entry = Buffer.alloc(16);
    entry[0] = sz >= 256 ? 0 : sz;
    entry[1] = sz >= 256 ? 0 : sz;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += png.length;
  }

  const ico = Buffer.concat([header, ...dirEntries, ...pngBuffers]);
  fs.writeFileSync(outIcoPath, ico);
  console.log(`[icon] generated ${outIcoPath} (${ico.length} bytes, ${sizes.join('/')}px A1 Vinyl-Orbit)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  generateWindowsIcon(
    path.resolve('build/icon.ico'),
    path.resolve('assets/brand/aurune-icon-256.png')
  );
}
