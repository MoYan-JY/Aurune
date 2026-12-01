import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderMeloHarborIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4, 0);
  const blendPx = (x, y, r, g, b, a) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= size || yi >= size) return;
    const idx = (yi * size + xi) * 4;
    const srcA = Math.max(0, Math.min(1, a));
    const dstA = buf[idx + 3] / 255;
    const outA = srcA + dstA * (1 - srcA);
    if (outA <= 0) return;
    buf[idx] = Math.round((r * srcA + buf[idx] * dstA * (1 - srcA)) / outA);
    buf[idx + 1] = Math.round((g * srcA + buf[idx + 1] * dstA * (1 - srcA)) / outA);
    buf[idx + 2] = Math.round((b * srcA + buf[idx + 2] * dstA * (1 - srcA)) / outA);
    buf[idx + 3] = Math.round(outA * 255);
  };

  // Squircle / rounded dark nocturnal fjord medallion with subtle golden rim
  const half = size / 2;
  const cornerR = size * 0.24;
  const boxHalf = size * 0.45;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.abs(x + 0.5 - half) - (boxHalf - cornerR);
      const dy = Math.abs(y + 0.5 - half) - (boxHalf - cornerR);
      const dist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - cornerR;
      if (dist <= 0.8) {
        const aa = Math.max(0, Math.min(1, 0.8 - dist));
        const gradT = y / size;
        const r = Math.round(11 + gradT * 10);
        const g = Math.round(18 + gradT * 4);
        const b = Math.round(44 - gradT * 16);
        blendPx(x, y, r, g, b, aa);
        if (dist > -Math.max(1.2, size * 0.028)) {
          blendPx(x, y, 124, 232, 255, aa * 0.62);
        }
      }
    }
  }

  // Soft cyan-violet quantum glow behind peak
  const peakX = size * 0.41;
  const peakY = size * 0.27;
  const glowR = size * 0.36;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - peakX, y - peakY);
      if (d < glowR) {
        const falloff = Math.pow(1 - d / glowR, 2.1) * 0.34;
        blendPx(x, y, 120, 214, 255, falloff);
      }
    }
  }

  // Spatial Peak + Orbit Crest
  const pts = [
    [0.17, 0.71],
    [0.41, 0.27],
    [0.58, 0.64],
    [0.69, 0.43],
    [0.83, 0.71],
  ];
  const strokeR = Math.max(1.1, size * 0.044);
  for (let s = 0; s < pts.length - 1; s++) {
    const [x0, y0] = [pts[s][0] * size, pts[s][1] * size];
    const [x1, y1] = [pts[s + 1][0] * size, pts[s + 1][1] * size];
    const steps = Math.max(24, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 3));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      const rad = Math.ceil(strokeR + 1.5);
      const gradX = px / size;
      const sr = Math.round(112 + gradX * 68);
      const sg = Math.round(234 - gradX * 82);
      const sb = 255;
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const d = Math.hypot(dx, dy);
          if (d <= strokeR + 0.9) {
            const aa = Math.max(0, Math.min(1, strokeR + 0.9 - d));
            blendPx(px + dx, py + dy, sr, sg, sb, aa);
          }
        }
      }
    }
  }

  // Luminous starlight beacon dot at summit
  const dotR = Math.max(1.3, size * 0.038);
  for (let dy = -Math.ceil(dotR + 2); dy <= Math.ceil(dotR + 2); dy++) {
    for (let dx = -Math.ceil(dotR + 2); dx <= Math.ceil(dotR + 2); dx++) {
      const d = Math.hypot(dx, dy);
      if (d <= dotR + 0.8) {
        blendPx(peakX + dx, peakY + dy, 238, 250, 255, Math.max(0, Math.min(1, dotR + 0.8 - d)));
      }
    }
  }

  return buf;
}

export function generateWindowsIcon(outIcoPath, outPngPath) {
  const sizes = [256, 64, 48, 32, 16];
  const pngBuffers = sizes.map((sz) => encodeRgbaPng(sz, sz, renderMeloHarborIconRgba(sz)));

  fs.mkdirSync(path.dirname(outIcoPath), { recursive: true });
  if (outPngPath) {
    fs.writeFileSync(outPngPath, pngBuffers[0]);
  }

  // Build ICO container (PNG-compressed entries supported natively by Windows Vista+ / Win11)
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
  console.log(`[icon] generated ${outIcoPath} (${ico.length} bytes)`);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  generateWindowsIcon(
    path.resolve('build/icon.ico'),
    path.resolve('assets/brand/meloharbor-icon-256.png')
  );
}
