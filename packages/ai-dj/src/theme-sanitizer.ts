// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { TrackMoodTheme, TrackThemePalette } from '@meloharbor/shared';

export function normalizeHex(input: unknown, fallback = '#e6c37a'): string {
  if (typeof input !== 'string') return fallback;
  let s = input.trim().toLowerCase();
  if (!s.startsWith('#')) s = `#${s}`;
  if (/^#[0-9a-f]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  if (/^#[0-9a-f]{6}$/.test(s)) {
    return s;
  }
  if (/^#[0-9a-f]{8}$/.test(s)) {
    return s.slice(0, 7);
  }
  return fallback;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = normalizeHex(hex, '#888888').slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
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
  return [h * 60, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hn < 60) [r1, g1, b1] = [c, x, 0];
  else if (hn < 120) [r1, g1, b1] = [x, c, 0];
  else if (hn < 180) [r1, g1, b1] = [0, c, x];
  else if (hn < 240) [r1, g1, b1] = [0, x, c];
  else if (hn < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return [Math.round((r1 + m) * 255), Math.round((g1 + m) * 255), Math.round((b1 + m) * 255)];
}

export function hexWithHslShift(
  hex: string,
  deltaH: number,
  targetS?: number,
  targetL?: number
): string {
  const [r, g, b] = hexToRgb(hex);
  const [h, s, l] = rgbToHsl(r, g, b);
  const nextS = targetS !== undefined ? Math.max(0, Math.min(1, targetS)) : s;
  const nextL = targetL !== undefined ? Math.max(0, Math.min(1, targetL)) : l;
  const [nr, ng, nb] = hslToRgb(h + deltaH, nextS, nextL);
  return rgbToHex(nr, ng, nb);
}

/**
 * Computes WCAG 2.1 relative luminance in range [0, 1].
 */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Computes WCAG 2.1 contrast ratio in range [1, 21].
 */
export function contrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Adjusts foreground lightness along its hue until its contrast against BOTH
 * `bgPrimary` and `bgSecondary` meets or exceeds `minRatio` (e.g. 4.5 for WCAG AA).
 */
export function enforceWcagContrast(
  fgHex: string,
  bgPrimary: string,
  bgSecondary: string,
  minRatio: number,
  preferLighter: boolean
): string {
  const start = normalizeHex(fgHex, preferLighter ? '#f5f2eb' : '#161b24');
  const worst = (c: string) => Math.min(contrastRatio(c, bgPrimary), contrastRatio(c, bgSecondary));
  if (worst(start) >= minRatio) return start;

  const [r, g, b] = hexToRgb(start);
  const [h, s, l0] = rgbToHsl(r, g, b);
  let bestHex = start;
  let bestRatio = worst(start);

  for (let step = 1; step <= 28; step++) {
    const t = step / 28;
    const nextL = preferLighter ? l0 + (0.98 - l0) * t : l0 * (1 - t) + 0.04 * t;
    const nextS = s * (1 - t * 0.45);
    const [nr, ng, nb] = hslToRgb(h, Math.max(0.02, nextS), Math.max(0.02, Math.min(0.98, nextL)));
    const candidate = rgbToHex(nr, ng, nb);
    const ratio = worst(candidate);
    if (ratio > bestRatio) {
      bestRatio = ratio;
      bestHex = candidate;
    }
    if (ratio >= minRatio) return candidate;
  }

  // Final deterministic WCAG safety net
  const fallbackLight = '#f7f8fb';
  const fallbackDark = '#10141c';
  const lightRatio = worst(fallbackLight);
  const darkRatio = worst(fallbackDark);
  if (bestRatio >= minRatio) return bestHex;
  return lightRatio >= darkRatio ? fallbackLight : fallbackDark;
}

function clampBackgroundForMode(hex: string, mode: 'dark' | 'light', fallbackHex: string): string {
  const clean = normalizeHex(hex, fallbackHex);
  const [r, g, b] = hexToRgb(clean);
  const [h, s, l] = rgbToHsl(r, g, b);
  if (mode === 'dark') {
    const clampedL = Math.max(0.05, Math.min(0.16, l));
    const clampedS = Math.min(0.45, s);
    const [nr, ng, nb] = hslToRgb(h, clampedS, clampedL);
    return rgbToHex(nr, ng, nb);
  }
  const clampedL = Math.max(0.84, Math.min(0.96, l));
  const clampedS = Math.min(0.32, s);
  const [nr, ng, nb] = hslToRgb(h, clampedS, clampedL);
  return rgbToHex(nr, ng, nb);
}

export function sanitizeThemePalette(
  raw: Partial<TrackThemePalette> | undefined,
  mode: 'dark' | 'light',
  seedAccentHex = '#e6c37a'
): TrackThemePalette {
  const seed = normalizeHex(seedAccentHex, '#e6c37a');
  const [sr, sg, sb] = hexToRgb(seed);
  const [seedH, seedS] = rgbToHsl(sr, sg, sb);

  const defaultBgPrimary =
    mode === 'dark'
      ? rgbToHex(...hslToRgb(seedH, Math.min(0.34, seedS * 0.65), 0.08))
      : rgbToHex(...hslToRgb(seedH, Math.min(0.24, seedS * 0.45), 0.94));
  const defaultBgSecondary =
    mode === 'dark'
      ? rgbToHex(...hslToRgb(seedH + 14, Math.min(0.38, seedS * 0.7), 0.13))
      : rgbToHex(...hslToRgb(seedH + 10, Math.min(0.26, seedS * 0.5), 0.88));

  const bgPrimary = clampBackgroundForMode(raw?.bgPrimary ?? defaultBgPrimary, mode, defaultBgPrimary);
  const bgSecondary = clampBackgroundForMode(raw?.bgSecondary ?? defaultBgSecondary, mode, defaultBgSecondary);

  const preferLighter = mode === 'dark';

  const rawAccent = normalizeHex(raw?.accent, seed);
  const accent = enforceWcagContrast(rawAccent, bgPrimary, bgSecondary, 3.2, preferLighter);
  const accentSoft = hexWithHslShift(accent, 10, undefined, preferLighter ? 0.78 : 0.36);

  const defaultTextPrimary = preferLighter ? '#f4f0e8' : '#171c26';
  const defaultTextSecondary = preferLighter ? '#c7cedb' : '#434d60';

  // Hard WCAG AA gate: >= 4.5:1 for primary text against BOTH primary and secondary backgrounds
  const textPrimary = enforceWcagContrast(
    raw?.textPrimary ?? defaultTextPrimary,
    bgPrimary,
    bgSecondary,
    4.6,
    preferLighter
  );
  const textSecondary = enforceWcagContrast(
    raw?.textSecondary ?? defaultTextSecondary,
    bgPrimary,
    bgSecondary,
    3.5,
    preferLighter
  );

  const wordGradientFrom = enforceWcagContrast(
    raw?.wordGradientFrom ?? accent,
    bgPrimary,
    bgSecondary,
    3.4,
    preferLighter
  );
  const wordGradientTo = enforceWcagContrast(
    raw?.wordGradientTo ?? hexWithHslShift(accent, 26, Math.min(0.85, seedS + 0.12), preferLighter ? 0.76 : 0.34),
    bgPrimary,
    bgSecondary,
    3.4,
    preferLighter
  );

  const verifiedContrast = Number(
    Math.min(contrastRatio(textPrimary, bgPrimary), contrastRatio(textPrimary, bgSecondary)).toFixed(2)
  );

  return {
    accent,
    accentSoft,
    bgPrimary,
    bgSecondary,
    textPrimary,
    textSecondary,
    wordGradientFrom,
    wordGradientTo,
    contrastRatio: verifiedContrast,
  };
}

export interface RawMoodThemeCandidate {
  trackId: string;
  moodLabel?: string;
  poetLine?: string;
  dark?: Partial<TrackThemePalette>;
  light?: Partial<TrackThemePalette>;
  source: TrackMoodTheme['source'];
  modelUsed?: string;
  generatedAt?: string;
}

export function sanitizeMoodTheme(
  candidate: RawMoodThemeCandidate,
  fallbackAccentHex = '#e6c37a'
): TrackMoodTheme {
  const seed = normalizeHex(candidate.dark?.accent ?? fallbackAccentHex, '#e6c37a');
  const moodLabel = (candidate.moodLabel ?? '').trim().slice(0, 24) || '星港流光';
  const poetLine = (candidate.poetLine ?? '').trim().slice(0, 48) || undefined;

  return {
    trackId: candidate.trackId,
    moodLabel,
    poetLine,
    dark: sanitizeThemePalette(candidate.dark, 'dark', seed),
    light: sanitizeThemePalette(candidate.light, 'light', seed),
    source: candidate.source,
    modelUsed: candidate.modelUsed,
    generatedAt: candidate.generatedAt ?? new Date().toISOString(),
  };
}
