// SPDX-License-Identifier: GPL-3.0-only

const paletteCache = new Map<string, string | null>();
const editorialPaletteCache = new Map<string, EditorialPaletteBundle>();

export interface EditorialPaletteGroup {
  bg: string;
  surface: string;
  primaryText: string;
  secondaryText: string;
  accent: string;
  accentGlow: string;
  contrastRatio: number;
}

export interface EditorialPaletteBundle {
  morandiPaper: EditorialPaletteGroup;
  porcelainGlow: EditorialPaletteGroup;
  movableInk: EditorialPaletteGroup;
  dominantHex: string;
  dominantHsl: [number, number, number];
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#000000').replace('#', '').trim();
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.padEnd(6, '0').slice(0, 6);
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n)) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (x: number) =>
    Math.max(0, Math.min(255, Math.round(x)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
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

export function hslToHex(h: number, s: number, l: number): string {
  const hh = ((h % 1) + 1) % 1;
  const ss = Math.max(0, Math.min(1, s));
  const ll = Math.max(0, Math.min(1, l));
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
  if (ss === 0) {
    r = g = b = ll;
  } else {
    const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
    const p = 2 * ll - q;
    r = hue2rgb(p, q, hh + 1 / 3);
    g = hue2rgb(p, q, hh);
    b = hue2rgb(p, q, hh - 1 / 3);
  }
  return rgbToHex(r * 255, g * 255, b * 255);
}

/** WCAG 2.1 relative luminance (0..1) */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio (1..21) */
export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Ensures foreground text meets at least `minRatio` (default WCAG AA 4.5:1) against `bgHex`.
 * Adjusts lightness away from the background until contrast is strictly satisfied.
 */
export function ensureWcagAaContrast(fgHex: string, bgHex: string, minRatio = 4.5): string {
  if (contrastRatio(fgHex, bgHex) >= minRatio) return fgHex;
  const bgLum = relativeLuminance(bgHex);
  const [h, s, l0] = rgbToHsl(...hexToRgb(fgHex));
  const preferDark = bgLum > 0.36;
  let l = l0;
  for (let step = 0; step < 36; step++) {
    l = preferDark ? Math.max(0.04, l - 0.03) : Math.min(0.97, l + 0.03);
    const candidate = hslToHex(h, Math.min(s, 0.42), l);
    if (contrastRatio(candidate, bgHex) >= minRatio) {
      return candidate;
    }
  }
  return preferDark ? '#141311' : '#f8f6f1';
}

/**
 * Pure deterministic clean-room editorial palette builder from dominant cover RGB.
 * Generates 3 curated palettes (莫兰迪纸感 / 液态瓷光 / 活字油墨) with guaranteed WCAG AA >= 4.5:1 text contrast.
 */
export function buildEditorialPaletteFromRgb(r: number, g: number, b: number): EditorialPaletteBundle {
  const [h, s, l] = rgbToHsl(r, g, b);
  const warmH = s < 0.08 ? 0.095 : h;
  const mutedS = Math.max(0.12, Math.min(0.32, s * 0.48 + 0.08));
  const vividS = Math.max(0.54, Math.min(0.84, s * 1.05 + 0.14));

  // 1. 莫兰迪纸感 (Morandi Editorial Paper) — warm desaturated light paper + deep charcoal ink
  const morandiBg = hslToHex(warmH, mutedS * 0.65, 0.87);
  const morandiSurface = hslToHex(warmH, mutedS * 0.55, 0.92);
  const morandiTextRaw = hslToHex(warmH, mutedS * 0.6, 0.15);
  const morandiText = ensureWcagAaContrast(morandiTextRaw, morandiBg, 4.5);
  const morandiSub = ensureWcagAaContrast(hslToHex(warmH, mutedS * 0.45, 0.32), morandiBg, 4.5);
  const morandiAccent = ensureWcagAaContrast(hslToHex(warmH, Math.min(0.68, vividS), 0.34), morandiBg, 4.5);

  // 2. 液态瓷光 (Porcelain Liquid Glow) — deep charcoal valley + luminous pearl ridges + coral/amber SSS
  const porcelainBg = hslToHex(warmH, Math.min(0.22, mutedS), 0.13);
  const porcelainSurface = hslToHex(warmH, Math.min(0.28, mutedS * 1.15), 0.22);
  const porcelainText = ensureWcagAaContrast('#f6f1e9', porcelainBg, 4.5);
  const porcelainSub = ensureWcagAaContrast('#cfc5b8', porcelainBg, 4.5);
  const coralHue = s < 0.1 ? 0.045 : (warmH + 0.04) % 1;
  const porcelainAccent = ensureWcagAaContrast(hslToHex(coralHue, Math.max(0.64, vividS), 0.68), porcelainBg, 4.5);

  // 3. 活字油墨 (Movable-Type Xuan Ink) — antique xuan paper + pine soot ink + cinnabar seal red
  const inkBg = hslToHex(0.11, 0.19, 0.89);
  const inkSurface = hslToHex(0.105, 0.22, 0.83);
  const inkPrimary = ensureWcagAaContrast('#1b1917', inkBg, 4.5);
  const inkSecondary = ensureWcagAaContrast('#4d463e', inkBg, 4.5);
  const inkAccent = ensureWcagAaContrast(
    s > 0.2 ? hslToHex(warmH, Math.min(0.72, vividS), 0.36) : '#a82d2d',
    inkBg,
    4.5
  );

  const dominantHex = hslToHex(warmH, Math.max(0.5, Math.min(0.84, vividS)), Math.max(0.6, Math.min(0.76, l * 0.4 + 0.45)));

  return {
    morandiPaper: {
      bg: morandiBg,
      surface: morandiSurface,
      primaryText: morandiText,
      secondaryText: morandiSub,
      accent: morandiAccent,
      accentGlow: hslToHex(warmH, Math.min(0.72, vividS), 0.62),
      contrastRatio: Number(contrastRatio(morandiText, morandiBg).toFixed(2)),
    },
    porcelainGlow: {
      bg: porcelainBg,
      surface: porcelainSurface,
      primaryText: porcelainText,
      secondaryText: porcelainSub,
      accent: porcelainAccent,
      accentGlow: hslToHex(coralHue, Math.min(0.88, vividS + 0.08), 0.72),
      contrastRatio: Number(contrastRatio(porcelainText, porcelainBg).toFixed(2)),
    },
    movableInk: {
      bg: inkBg,
      surface: inkSurface,
      primaryText: inkPrimary,
      secondaryText: inkSecondary,
      accent: inkAccent,
      accentGlow: '#c94c38',
      contrastRatio: Number(contrastRatio(inkPrimary, inkBg).toFixed(2)),
    },
    dominantHex,
    dominantHsl: [warmH, s, l],
  };
}

export const DEFAULT_EDITORIAL_PALETTE: EditorialPaletteBundle = buildEditorialPaletteFromRgb(230, 195, 122);

/**
 * Synchronously builds a full WCAG-AA editorial palette directly from a hex theme color
 * (used when manual theme presets / Black-Gold default are active instead of cover color extraction).
 */
export function buildEditorialPaletteFromHex(accentHex = '#e6c37a'): EditorialPaletteBundle {
  const [r, g, b] = hexToRgb(accentHex || '#e6c37a');
  return buildEditorialPaletteFromRgb(r, g, b);
}

function extractDominantRgbFromImage(imageUrl: string): Promise<[number, number, number] | null> {
  return new Promise((resolve) => {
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
        const sumR = new Float64Array(BINS);
        const sumG = new Float64Array(BINS);
        const sumB = new Float64Array(BINS);

        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 140) continue;
          const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
          if (s < 0.14 || l < 0.10 || l > 0.92) continue;
          const bin = Math.min(BINS - 1, Math.floor(h * BINS));
          const midFactor = 1 - Math.abs(l - 0.52) * 1.45;
          const w = Math.pow(s, 1.55) * Math.max(0.18, midFactor);
          weights[bin] += w;
          sumR[bin] += data[i] * w;
          sumG[bin] += data[i + 1] * w;
          sumB[bin] += data[i + 2] * w;
        }

        let bestBin = -1;
        let bestW = 0;
        for (let b = 0; b < BINS; b++) {
          if (weights[b] > bestW) {
            bestW = weights[b];
            bestBin = b;
          }
        }

        if (bestBin >= 0 && bestW > 1.2) {
          resolve([
            Math.round(sumR[bestBin] / bestW),
            Math.round(sumG[bestBin] / bestW),
            Math.round(sumB[bestBin] / bestW),
          ]);
        } else {
          resolve(null);
        }
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imageUrl;
  });
}

/**
 * Clean-room offscreen canvas perceptual accent color extractor for album covers.
 */
export function extractCoverAccentColor(imageUrl: string): Promise<string | null> {
  const key = (imageUrl || '').trim();
  if (!key) return Promise.resolve(null);
  if (paletteCache.has(key)) {
    return Promise.resolve(paletteCache.get(key) ?? null);
  }

  return extractDominantRgbFromImage(key).then((rgb) => {
    let result: string | null = null;
    if (rgb) {
      const [avgH, avgS, avgL] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
      const finalS = Math.max(0.52, Math.min(0.84, avgS * 1.08));
      const finalL = Math.max(0.62, Math.min(0.76, avgL * 0.45 + 0.44));
      result = hslToHex(avgH, finalS, finalL);
    }
    if (paletteCache.size > 64) {
      const firstKey = paletteCache.keys().next().value;
      if (firstKey) paletteCache.delete(firstKey);
    }
    paletteCache.set(key, result);
    return result;
  });
}

/**
 * Extracts 3 editorial palette groups (莫兰迪纸感 / 液态瓷光 / 活字油墨) with WCAG AA >= 4.5:1 guarantee.
 */
export async function extractEditorialPalette(
  imageUrl: string,
  fallbackAccent = '#e6c37a'
): Promise<EditorialPaletteBundle> {
  const key = (imageUrl || '').trim();
  if (!key) {
    return buildEditorialPaletteFromHex(fallbackAccent);
  }
  const cacheKey = `${key}|${fallbackAccent.toLowerCase()}`;
  const cached = editorialPaletteCache.get(cacheKey);
  if (cached) return cached;

  const rgb = await extractDominantRgbFromImage(key);
  const bundle = rgb
    ? buildEditorialPaletteFromRgb(rgb[0], rgb[1], rgb[2])
    : buildEditorialPaletteFromHex(fallbackAccent);

  if (editorialPaletteCache.size > 48) {
    const firstKey = editorialPaletteCache.keys().next().value;
    if (firstKey) editorialPaletteCache.delete(firstKey);
  }
  editorialPaletteCache.set(cacheKey, bundle);
  return bundle;
}
