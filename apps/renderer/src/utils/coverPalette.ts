const paletteCache = new Map<string, string | null>();

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue2rgb = (p: number, q: number, t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  let r: number;
  let g: number;
  let b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  const toHex = (x: number) =>
    Math.max(0, Math.min(255, Math.round(x * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Clean-room offscreen canvas perceptual accent color extractor for album covers.
 * Quantizes pixels into 24 hue buckets weighted by saturation & mid-luminance,
 * then lifts the winning accent into a luminous dark-stage-legible tone.
 */
export function extractCoverAccentColor(imageUrl: string): Promise<string | null> {
  const key = (imageUrl || '').trim();
  if (!key) return Promise.resolve(null);
  if (paletteCache.has(key)) {
    return Promise.resolve(paletteCache.get(key) ?? null);
  }

  return new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      try {
        const S = 48;
        const canvas = document.createElement('canvas');
        canvas.width = S;
        canvas.height = S;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, S, S);
        const data = ctx.getImageData(0, 0, S, S).data;

        const BINS = 24;
        const weights = new Float64Array(BINS);
        const sumH = new Float64Array(BINS);
        const sumS = new Float64Array(BINS);
        const sumL = new Float64Array(BINS);

        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 140) continue;
          const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
          if (s < 0.14 || l < 0.10 || l > 0.92) continue;
          const bin = Math.min(BINS - 1, Math.floor(h * BINS));
          const midFactor = 1 - Math.abs(l - 0.52) * 1.45;
          const w = Math.pow(s, 1.55) * Math.max(0.18, midFactor);
          weights[bin] += w;
          sumH[bin] += h * w;
          sumS[bin] += s * w;
          sumL[bin] += l * w;
        }

        let bestBin = -1;
        let bestW = 0;
        for (let b = 0; b < BINS; b++) {
          if (weights[b] > bestW) {
            bestW = weights[b];
            bestBin = b;
          }
        }

        let result: string | null = null;
        if (bestBin >= 0 && bestW > 1.2) {
          const avgH = sumH[bestBin] / bestW;
          const avgS = sumS[bestBin] / bestW;
          const avgL = sumL[bestBin] / bestW;
          // Harmonize into luminous jewel-like stage readability over dark obsidian backgrounds
          const finalS = Math.max(0.52, Math.min(0.84, avgS * 1.08));
          const finalL = Math.max(0.62, Math.min(0.76, avgL * 0.45 + 0.44));
          result = hslToHex(avgH, finalS, finalL);
        }

        if (paletteCache.size > 64) {
          const firstKey = paletteCache.keys().next().value;
          if (firstKey) paletteCache.delete(firstKey);
        }
        paletteCache.set(key, result);
        resolve(result);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      paletteCache.set(key, null);
      resolve(null);
    };
    img.src = key;
  });
}
