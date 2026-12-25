// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_STAGE_MODE_IDS,
  METAMORPH_STAGE_MODE_IDS,
  LIVING_STAGE_MODE_IDS,
  KINETIC_TYPE_STAGE_MODE_IDS,
  MOVABLE_TYPE_STAGE_MODE_IDS,
  listAllAutoStageCandidates,
  resolveStageModeMeta,
  validateMeloScenePack,
  type ParsedLyrics,
} from '@meloharbor/shared';
import {
  assertStageRegistryConsistency,
  resolveStageModeComponent,
} from '../../apps/renderer/src/stage/registry';
import { PlaybackClock } from '../../apps/renderer/src/audio/playbackClock';
import type { EvaluatedCharState } from '../../apps/renderer/src/stage/core/lyricTokenEngine';
import { MetaGlyphBank } from '../../apps/renderer/src/stage/modes/cinema/metamorphEngine';
import {
  LINE_FADE_SEC,
  PHRASE_HOLD_MS,
  POSTER_PALETTE_COUNT,
  balancedBreak,
  buildLyricUnits,
  computeSignedDistance,
  currentUnitIndex,
  downsampleCoverage,
  duskHex,
  evalNeedleSwing,
  evalLineFade,
  evalPhraseFocus,
  groupLyricUnits,
  inflateHeight,
  layoutElasticCells,
  layoutMetaLine,
  morphDurationSec,
  posterLook,
  rgbToHsl,
  sampleBandCurve,
  sweepCells,
  synthesizeTitleChars,
  toneHex,
  wrapPhrases,
} from '../../apps/renderer/src/stage/modes/cinema/metamorphKernels';

import {
  buildRoute,
  evalArrival,
  evalRipple,
  evalSwell,
  followGuide,
  mixHex,
  routeAt,
  settleWindowSec,
} from '../../apps/renderer/src/stage/modes/cinema/livingKernels';

const CINEMA = resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema');

function chars(text: string, nowMs: number, stepMs = 200, startMs = 1000): EvaluatedCharState[] {
  return Array.from(text).map((char, i) => {
    const s = startMs + i * stepMs;
    const e = s + stepMs;
    return {
      char,
      startMs: s,
      endMs: e,
      progress01: Math.max(0, Math.min(1, (nowMs - s) / stepMs)),
      isActive: nowMs >= s && nowMs < e,
      isSung: nowMs >= e,
      onsetPulse01: 0,
    };
  });
}

/** A filled bar in the middle of a square grid */
function bar(n: number, x0: number, x1: number, y0: number, y1: number): Uint8Array {
  const a = new Uint8Array(n * n);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) a[y * n + x] = 255;
  return a;
}

describe('字形幻变: registration', () => {
  it('adds the stages that every picker, scene pack and the auto director can reach', () => {
    expect(METAMORPH_STAGE_MODE_IDS).toHaveLength(8);
    expect(new Set(BUILTIN_STAGE_MODE_IDS).size).toBe(BUILTIN_STAGE_MODE_IDS.length);
    expect(assertStageRegistryConsistency().missing).toEqual([]);
    const auto = new Set(listAllAutoStageCandidates().map((c) => c.key));
    const names = new Set<string>();
    for (const id of METAMORPH_STAGE_MODE_IDS) {
      const meta = resolveStageModeMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.isMetamorph).toBe(true);
      names.add(meta.name);
      expect(auto.has(`preset:${id}`), id).toBe(true);
      const pack = validateMeloScenePack({
        format: 'meloharbor.scene',
        version: '1.0',
        name: id,
        visual: { scene: 'startide', startidePreset: id },
      });
      expect(pack.ok, id).toBe(true);
    }
    expect(names.size).toBe(8);
  });

  it('adds the living scenes to the same pickers, scene packs and auto director', () => {
    expect(LIVING_STAGE_MODE_IDS).toHaveLength(4);
    const auto = new Set(listAllAutoStageCandidates().map((c) => c.key));
    const names = new Set(METAMORPH_STAGE_MODE_IDS.map((id) => resolveStageModeMeta(id).name));
    for (const id of LIVING_STAGE_MODE_IDS) {
      const meta = resolveStageModeMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.isLivingScene).toBe(true);
      names.add(meta.name);
      expect(auto.has(`preset:${id}`), id).toBe(true);
      expect(
        validateMeloScenePack({ format: 'meloharbor.scene', version: '1.0', name: id, visual: { scene: 'startide', startidePreset: id } }).ok,
        id
      ).toBe(true);
    }
    expect(names.size).toBe(12);
  });

  it('keeps randomness, wall clocks and shadowBlur out of the series', () => {
    const files = [
      'metamorphKernels.ts',
      'metamorphEngine.ts',
      'MetamorphStage.tsx',
      'GlyphJumpcutPosterMode.tsx',
      'ElasticFullbleedTypeMode.tsx',
      'SdfIsolineMorphMode.tsx',
      'InflatedPearlGlyphMode.tsx',
      'NeedleFieldGlyphMode.tsx',
      'RidgeLineGlyphMode.tsx',
      'GlyphMosaicSwarmMode.tsx',
      'CrossStitchGlyphMode.tsx',
      'livingKernels.ts',
      'BlossomBranchMode.tsx',
      'WatercolorReserveMode.tsx',
      'MetroRouteMode.tsx',
      'PoolRippleMode.tsx',
      'kineticTypeKernels.ts',
      'kineticTypeStage.ts',
      'kineticTypeSet.ts',
      'TapeRushMode.tsx',
      'DepthWalkMode.tsx',
      'movableType.ts',
      'typeColor.ts',
      'typeSetting.ts',
      'typeStage.tsx',
      'MovableTypeMode.tsx',
      'StickerPopMode.tsx',
      'CoasterTypeMode.tsx',
      'BlockTowerMode.tsx',
      'BokehFocusMode.tsx',
      'RetroTrailsMode.tsx',
      'SliceTypeMode.tsx',
      'ComicPanelsMode.tsx',
      'SlowJournalMode.tsx',
    ];
    for (const f of files) {
      const src = readFileSync(resolve(CINEMA, f), 'utf8');
      expect(src.startsWith('// SPDX-License-Identifier: GPL-3.0-only'), f).toBe(true);
      expect(src, f).not.toMatch(/Math\.random\(|Date\.now\(|\.shadowBlur\s*=/);
    }
  });
});

describe('字形幻变: lyric units and layout', () => {
  it('treats a CJK syllable and a whole Latin word as one unit, and drops punctuation', () => {
    const units = buildLyricUnits(chars("星河，don't stop", 1000), 1000);
    expect(units.map((u) => u.text)).toEqual(['星', '河', "don't", 'stop']);
    expect(units[2].startMs).toBe(1000 + 3 * 200);
    expect(units[2].endMs).toBe(1000 + 8 * 200);
  });

  it('follows real syllable timing without lighting anything early', () => {
    const units = buildLyricUnits(chars('星河落', 1199), 1199);
    expect(units.map((u) => u.isActive)).toEqual([true, false, false]);
    expect(units[1].ageSec).toBe(-1);
    expect(currentUnitIndex(units)).toBe(0);
    const next = buildLyricUnits(chars('星河落', 1200), 1200);
    expect(next[0].isSung).toBe(true);
    expect(next[1].isActive).toBe(true);
    expect(currentUnitIndex(next)).toBe(1);
  });

  it('breaks rows evenly instead of leaving a lone character', () => {
    expect(balancedBreak([1, 1, 1, 1, 1, 1, 1], 2).map(([a, b]) => b - a).sort()).toEqual([3, 4]);
    expect(balancedBreak(new Array(9).fill(1), 4).map(([a, b]) => b - a)).not.toContain(1);
    const groups = balancedBreak([3, 1, 1, 5, 2, 2], 3);
    expect(groups[0][0]).toBe(0);
    expect(groups[groups.length - 1][1]).toBe(6);
    for (let i = 1; i < groups.length; i++) expect(groups[i][0]).toBe(groups[i - 1][1]);
    expect(balancedBreak([], 3)).toEqual([]);
  });

  it('keeps every box inside the lyric area for CJK, Latin, mixed sizes and vertical setting', () => {
    const rects = [
      { left: 90, top: 104, width: 1100, height: 520 },
      { left: 27, top: 118, width: 335, height: 500 },
    ];
    const lines = ['风', '星河落入沧海间', '把所有来不及说的话都写进这场雨里面，直到天亮', 'We run through the neon midnight'];
    for (const rect of rects) {
      for (const text of lines) {
        for (const vertical of [false, true]) {
          const states = chars(text, 0);
          const boxes = layoutMetaLine(states, rect, {
            maxPx: 300,
            scales: states.map((_, i) => (i % 5 === 0 ? 1.5 : 1)),
            vertical,
            stagger: 0.6,
          });
          expect(boxes.map((b) => b.index)).toEqual(states.map((_, i) => i));
          for (const b of boxes) {
            expect(b.x).toBeGreaterThanOrEqual(rect.left);
            expect(b.x).toBeLessThanOrEqual(rect.left + rect.width);
            expect(b.y).toBeGreaterThanOrEqual(rect.top);
            expect(b.y).toBeLessThanOrEqual(rect.top + rect.height);
            expect(b.fontPx).toBeGreaterThan(5);
          }
        }
      }
    }
  });

  it('never sets a short line as several one-character columns, which would read backwards', () => {
    const boxes = layoutMetaLine(chars('风起时', 0), { left: 0, top: 0, width: 1200, height: 500 }, { maxPx: 400, vertical: true });
    expect(new Set(boxes.map((b) => b.row)).size).toBe(1);
    expect(boxes[0].y).toBeLessThan(boxes[1].y);
  });

  it('never breaks a word across rows', () => {
    const text = 'We run through the neon midnight';
    const boxes = layoutMetaLine(chars(text, 0), { left: 0, top: 0, width: 300, height: 500 }, { maxPx: 200 });
    const at = text.indexOf('midnight');
    expect(new Set(boxes.slice(at, at + 8).map((b) => b.row)).size).toBe(1);
  });

  it('loops the title when there is no line to sing', () => {
    const early = synthesizeTitleChars(['星', '河'], 0.1);
    expect(early.chars[0].isActive).toBe(true);
    expect(early.chars[1].isSung).toBe(false);
    expect(synthesizeTitleChars(['星', '河'], 1.4).chars.every((c) => c.isSung)).toBe(true);
    expect(synthesizeTitleChars(['星', '河'], Number.NaN).chars).toHaveLength(2);
  });
});

describe('字形幻变: motion', () => {
  it('changes the picture by phrase, never faster than the hold, however fast the singing is', () => {
    for (const step of [60, 90, 160, 300, 420, 700, 1500]) {
      const units = buildLyricUnits(chars('把所有来不及说的话都写进这场雨里面', 0, step), 0);
      const phrases = groupLyricUnits(units);
      expect(phrases.map((p) => p.text).join('')).toBe('把所有来不及说的话都写进这场雨里面');
      phrases.forEach((p, i) => {
        expect(p.index).toBe(i);
        expect(p.unitFrom).toBe(i === 0 ? 0 : phrases[i - 1].unitTo);
        if (i > 0) expect(p.startMs - phrases[i - 1].startMs).toBeGreaterThanOrEqual(PHRASE_HOLD_MS);
      });
      const last = phrases[phrases.length - 1];
      expect(last.unitTo).toBe(units.length);
      // A leftover syllable never flashes by on its own
      if (phrases.length > 1) expect(last.endMs - last.startMs).toBeGreaterThanOrEqual(PHRASE_HOLD_MS * 0.6);
    }
    expect(groupLyricUnits([])).toEqual([]);
    expect(groupLyricUnits(buildLyricUnits(chars('We run 风起', 0), 0)).map((p) => p.text).join('|')).toBe('We run 风起');
  });

  it('sets wide phrases in even rows on a narrow stage', () => {
    const units = buildLyricUnits(chars('把所有来不及', 0, 200), 0);
    const [wide] = wrapPhrases(groupLyricUnits(units), units, () => 1, 7);
    expect(wide.text).toBe('把所有来不及');
    const [tall] = wrapPhrases(groupLyricUnits(units), units, () => 1, 3.3);
    expect(tall.text).toBe('把所有\n来不及');
    expect(tall.rows).toEqual([[0, 3], [3, 6]]);
  });

  it('hands attention smoothly from one phrase to the next', () => {
    const at = (now: number) => {
      const phrases = groupLyricUnits(buildLyricUnits(chars('星河落入', now, 700, 1000), now));
      return phrases.map((_, i) => evalPhraseFocus(phrases, i));
    };
    expect(at(500)).toEqual([0, 0]);
    expect(at(2300)).toEqual([1, 0]);
    const mid = at(2400 + 275);
    expect(mid[0] + mid[1]).toBeCloseTo(1, 6);
    expect(mid[1]).toBeCloseTo(0.5, 6);
    expect(at(9000)).toEqual([0, 1]);
  });

  it('gives neighbouring lines different posters but keeps one look within a line', () => {
    for (let line = 0; line < 24; line++) {
      const a = posterLook(line);
      const b = posterLook(line + 1);
      expect(a.palette).toBeLessThan(POSTER_PALETTE_COUNT);
      expect(a.palette).not.toBe(b.palette);
      expect(a.composition).not.toBe(b.composition);
    }
  });

  it('gives the singing cell more room without overflowing the frame', () => {
    const rect = { left: 10, top: 20, width: 800, height: 400 };
    const rest = layoutElasticCells([1, 1, 1, 1], [0, 0, 0, 0], rect, 1, 6);
    const lit = layoutElasticCells([1, 1, 1, 1], [0, 1, 0, 0], rect, 1, 6);
    expect(lit[1].w).toBeGreaterThan(rest[1].w * 1.5);
    expect(lit[0].w).toBeLessThan(rest[0].w);
    const last = lit[3];
    expect(last.x + last.w).toBeCloseTo(810, 4);
    const two = layoutElasticCells([1, 1, 1, 1], [0, 0, 0, 1], rect, 2, 6);
    expect(two[3].h).toBeGreaterThan(two[0].h);
    expect(two[3].y + two[3].h).toBeCloseTo(420, 4);
  });

  it('settles every envelope and survives broken input', () => {
    expect(evalNeedleSwing(0)).toBe(1);
    expect(Math.abs(evalNeedleSwing(1.5))).toBeLessThan(0.001);
    expect(evalLineFade(0)).toBe(1);
    expect(evalLineFade(LINE_FADE_SEC / 2)).toBeLessThan(0.3);
    expect(evalLineFade(LINE_FADE_SEC)).toBe(0);
    expect(morphDurationSec(1000, 1100, 0.34)).toBeLessThan(0.1);
    expect(morphDurationSec(1000, 3000, 0.34)).toBe(0.34);
    expect(sampleBandCurve([1, 0, 0, 0, 0.5], 0)).toBe(1);
    expect(sampleBandCurve([1, 0, 0, 0, 0.5], 1)).toBe(0.5);
    for (const v of [evalNeedleSwing(Number.NaN), sampleBandCurve([Number.NaN, 0, 0, 0, 0], Number.NaN), evalLineFade(Number.NaN)]) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe('字景相生: how letters and scenery move each other', () => {
  it('gives syllables time to settle without leaving slow lines half visible', () => {
    expect(settleWindowSec(1000, 1200)).toBeCloseTo(0.45, 5);
    expect(settleWindowSec(1000, 4000)).toBeGreaterThan(settleWindowSec(3000, 4000));
    expect(settleWindowSec(0, 60_000)).toBeLessThanOrEqual(1.2);
    expect(evalArrival(999, 1000, 4000)).toBe(0);
    expect(evalArrival(2300, 1000, 4000)).toBe(1);
  });

  it('glides along the sentence without jumping at row changes', () => {
    const path = [
      { ms: 0, x: 0, y: 0 },
      { ms: 1000, x: 100, y: 0 },
      { ms: 1000, x: 0, y: 50 },
      { ms: 2000, x: 100, y: 50 },
    ];
    let last = followGuide(path, 0, 600);
    for (let ms = 16; ms <= 2000; ms += 16) {
      const p = followGuide(path, ms, 600);
      expect(Math.hypot(p.x - last.x, p.y - last.y)).toBeLessThan(26);
      last = p;
    }
    expect(followGuide(path, 500, 600).x).toBeCloseTo(50, 5);
    expect(followGuide([], 500, 600)).toEqual({ x: 0, y: 0 });
  });

  it('swells with a sung syllable and lets go of it slowly', () => {
    expect(evalSwell(-0.1, 0.4)).toBe(0);
    expect(evalSwell(0.5, 0.4)).toBeCloseTo(1, 5);
    expect(evalSwell(1.35, 0.5)).toBeGreaterThan(0.3);
    expect(evalSwell(9, 0.4)).toBe(0);
    let last = 0;
    for (let t = 0; t < 5; t += 1 / 60) {
      const v = evalSwell(t, 0.4);
      expect(Math.abs(v - last)).toBeLessThan(0.06);
      last = v;
    }
  });

  it('sends one ring outwards and lets the water come to rest', () => {
    expect(evalRipple(3, 0.1, 1.9, 1)).toBe(0);
    const crest = (age: number) => Math.max(...Array.from({ length: 200 }, (_, k) => Math.abs(evalRipple(k * 0.05, age, 1.9, 1))));
    expect(crest(0.6)).toBeGreaterThan(crest(2));
    expect(crest(5.1)).toBe(0);
    expect(evalRipple(Number.NaN, 1, 1.9, 1)).toBe(0);
  });

  it('measures the city line so the train stops at every station in order', () => {
    const route = buildRoute([[0, 0], [100, 0], [150, 50], [250, 50]], 20);
    expect(route.stops).toHaveLength(4);
    for (let i = 1; i < 4; i++) expect(route.stops[i]).toBeGreaterThan(route.stops[i - 1]);
    expect(routeAt(route, 0)).toMatchObject({ x: 0, y: 0 });
    expect(routeAt(route, 1e9).x).toBeCloseTo(250, 5);
    expect(routeAt(route, 50).y).toBeCloseTo(0, 5);
    expect(routeAt({ x: [], y: [], len: [], stops: [] }, 5).x).toBe(0);
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
  });
});

describe('字形幻变: glyph fields', () => {
  const n = 40;
  const ink = bar(n, 10, 30, 14, 26);

  it('measures exact distances on both sides of the outline', () => {
    const sdf = computeSignedDistance(ink, n, n);
    expect(sdf[20 * n + 20]).toBeCloseTo(-6, 5);
    expect(sdf[20 * n + 5]).toBeCloseTo(5, 5);
    expect(sdf[10 * n + 6]).toBeCloseTo(Math.hypot(4, 4), 5);
    const empty = computeSignedDistance(new Uint8Array(64), 8, 8);
    expect(empty.every((v) => Number.isFinite(v) && v > 0)).toBe(true);
  });

  it('inflates a stroke into a smooth dome with no crease along its centre', () => {
    const height = inflateHeight(computeSignedDistance(ink, n, n), n, n, 0, 200);
    const mid = (y: number) => height[y * n + 20];
    expect(mid(20)).toBeGreaterThan(mid(16));
    expect(mid(16)).toBeGreaterThan(mid(14));
    expect(height[5 * n + 20]).toBe(0);
    // The slope vanishes at the crown instead of flipping sign across a ridge
    expect(Math.abs(mid(20) - mid(19))).toBeLessThan(0.2);
  });

  it('samples coverage, stitch order and column ends from the real ink', () => {
    const cover = downsampleCoverage(ink, n, n, 10, 10);
    expect(cover[5 * 10 + 5]).toBe(1);
    expect(cover[0]).toBe(0);
    const order = Array.from(sweepCells(cover, 10, 10, 0.5));
    expect(new Set(order).size).toBe(cover.filter((v) => v >= 0.5).length);
    // One leaning front from left to right, never jumping back by more than its lean
    const col = order.map((c) => c % 10);
    col.forEach((c, i) => i > 0 && expect(c).toBeGreaterThanOrEqual(Math.max(...col.slice(0, i)) - 3));
    expect(col[0]).toBeLessThan(col[col.length - 1]);
  });

  it('derives colours that keep grey accents grey and avoid muddy backdrops', () => {
    expect(toneHex('#808080', 90, 0.9, 0.5)).toBe('#808080');
    for (const accent of ['#e6c37a', '#7cc6ff', '#ff7a90', '#63e6be', '#b89cff']) {
      const hex = duskHex(accent, 0.4, 0.2);
      const [h] = rgbToHsl(parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16));
      expect(h > 24 && h < 170, `${accent} -> ${hex}`).toBe(false);
    }
  });
});

describe('字形幻变: rendering', () => {
  const saved = new Map<string, unknown>();
  const g = globalThis as Record<string, unknown>;
  const setGlobal = (key: string, value: unknown) => {
    if (!saved.has(key)) saved.set(key, g[key]);
    g[key] = value;
  };
  afterEach(() => {
    for (const [k, v] of saved) g[k] = v;
    saved.clear();
  });

  const lyrics: ParsedLyrics = {
    format: 'krc',
    lines: [
      { startMs: 1000, endMs: 3100, text: '星河落入沧海间', words: Array.from('星河落入沧海间').map((text, i) => ({ startMs: 1000 + i * 300, endMs: 1300 + i * 300, text })) },
      { startMs: 3100, endMs: 5000, text: 'Run, 风起时', translation: 'the wind rises', words: Array.from('Run, 风起时').map((text, i) => ({ startMs: 3100 + i * 200, endMs: 3300 + i * 200, text })) },
    ],
  };

  /** Canvas stand-in that records every call and numeric argument */
  const makeCanvas = (log: { push(call: string): unknown }, w = 300, h = 150) => {
    const canvas: Record<string, unknown> = { width: w, height: h, clientWidth: w, clientHeight: h, parentElement: null, style: {} };
    const image = (iw: number, ih: number) => {
      const data = new Uint8ClampedArray(iw * ih * 4);
      for (let y = Math.floor(ih * 0.3); y < ih * 0.7; y++) for (let x = Math.floor(iw * 0.4); x < iw * 0.6; x++) data[(y * iw + x) * 4 + 3] = 255;
      return { data, width: iw, height: ih };
    };
    const special: Record<string, (...a: number[]) => unknown> = {
      getImageData: (_x, _y, iw, ih) => image(iw, ih),
      createImageData: (iw, ih) => image(iw, ih),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      measureText: (t) => ({ width: Math.max(10, String(t).length * 100) }),
    };
    const state: Record<string, unknown> = { canvas };
    const ctx = new Proxy(state, {
      get: (t, k: string) => {
        if (k in special) return special[k];
        if (k in t) return t[k];
        return (...args: unknown[]) => {
          for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) throw new Error(`${k} received ${a}`);
          log.push(`${k}:${args.filter((a) => typeof a !== 'object').join(',')}`);
        };
      },
      set: (t, k: string, v) => {
        t[k] = v;
        return true;
      },
    });
    canvas.getContext = () => ctx;
    return canvas;
  };

  it('does not blow a hairline glyph up into a slab, yet fills a box cut to its own ink', () => {
    // 一: 0.9 em wide, 0.1 em tall
    const ink = { width: 200, actualBoundingBoxLeft: -10, actualBoundingBoxRight: 190, actualBoundingBoxAscent: 90, actualBoundingBoxDescent: -70 };
    let scale = 0;
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (_t, k) => (k === 'measureText' ? () => ink : k === 'scale' ? (x: number) => (scale = x) : () => {}),
      set: () => true,
    });
    setGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
    const bank = new MetaGlyphBank();
    const c = ctx as unknown as CanvasRenderingContext2D;
    bank.fillFitted(c, '一', 'serif', 0, 0, 2000, 500);
    expect(0.1 * 200 * scale).toBeLessThan(100);
    bank.fillFitted(c, '一', 'serif', 0, 0, 180, 20, { minInkH: 0 });
    expect(0.9 * 200 * scale).toBeCloseTo(180, 4);
  });

  it('paints finite, repeatable frames for every scene, surface shape and lyric state', async () => {
    const React = createRequire(resolve(process.cwd(), 'apps/renderer/package.json'))('react') as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    };
    const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const previous = internals.H;
    const listeners = new Set<(ev: unknown) => void>();
    // Offscreen layers are part of the picture too: their calls are folded into one number
    let layers = { calls: 0, digest: 7 };
    const hidden = {
      push: (call: string) => {
        layers.calls++;
        for (let i = 0; i < call.length; i++) layers.digest = (Math.imul(layers.digest, 31) + call.charCodeAt(i)) | 0;
      },
    };
    setGlobal('document', { createElement: () => makeCanvas(hidden) });
    setGlobal('window', {
      devicePixelRatio: 1,
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: (_t: string, fn: (ev: unknown) => void) => listeners.add(fn),
      removeEventListener: (_t: string, fn: (ev: unknown) => void) => listeners.delete(fn),
    });
    setGlobal('Path2D', class { moveTo() {} lineTo() {} quadraticCurveTo() {} bezierCurveTo() {} ellipse() {} arc() {} rect() {} roundRect() {} closePath() {} addPath() {} });
    setGlobal('requestAnimationFrame', () => 1);
    setGlobal('cancelAnimationFrame', () => {});

    try {
      for (const id of [...METAMORPH_STAGE_MODE_IDS, ...LIVING_STAGE_MODE_IDS, ...KINETIC_TYPE_STAGE_MODE_IDS, ...MOVABLE_TYPE_STAGE_MODE_IDS]) {
        const Component = (await resolveStageModeComponent(id)) as unknown as (p: unknown) => { props: Record<string, unknown> };
        const render = (size: [number, number], extra: Record<string, unknown>, times: number[]): string[] => {
          const log: string[] = [];
          layers = { calls: 0, digest: 7 };
          const main = makeCanvas(log, size[0], size[1]);
          let refs = 0;
          const effects: Array<() => void | (() => void)> = [];
          internals.H = {
            useRef: (init: unknown) => ({ current: refs++ === 0 ? main : init }),
            useEffect: (fn: () => void | (() => void)) => effects.push(fn),
          };
          const clock = new PlaybackClock();
          const element = Component({
            modeId: id,
            active: true,
            showLyrics: true,
            motion: 1,
            qualityTier: 'ultra',
            coverImageUrl: '',
            themeAccent: '#e6c37a',
            surface: 'video_export',
            clock,
            chorusActive: true,
            weatherSignal: null,
            tuning: resolveStageModeMeta(id).defaultTuning,
            overrideLyrics: lyrics,
            overrideTrack: { title: '星河', artist: 'Aurune' },
            ...extra,
          });
          expect(element.props['data-testid']).toBe(`stage-mode-${id.replace(/_/g, '-')}`);
          const stop = effects.map((fn) => fn());
          for (const t of times) {
            // A stopped clock does not extrapolate, exactly like offline export
            clock.update(t, 60, false, true);
            for (const fn of listeners) fn({ detail: { clockMs: t * 1000 } });
          }
          stop.forEach((fn) => typeof fn === 'function' && fn());
          expect(listeners.size, `${id} removes its export listener`).toBe(0);
          log.push(`layers:${layers.calls}:${layers.digest}`);
          return log;
        };
        const painted = (log: string[]) => log.length + Number(log[log.length - 1].split(':')[1]);

        // Before the first line, across syllables, through the line change, and after the last line
        const times = [0.2, 1.05, 1.4, 2.2, 3.0, 3.12, 3.3, 4.3, 9];
        const wide = render([1280, 800], {}, times);
        expect(painted(wide), id).toBeGreaterThan(120);
        expect(render([1280, 800], {}, times), `${id} is deterministic`).toEqual(wide);
        expect(painted(render([390, 844], { transparentBg: true, qualityTier: 'eco', motion: 0 }, times)), id).toBeGreaterThan(80);
        expect(() => render([1280, 800], { showLyrics: false }, [1.2, 3.3])).not.toThrow();
        expect(() => render([640, 360], { overrideLyrics: { format: 'plain', lines: [] } }, [0.5, 2])).not.toThrow();
      }
    } finally {
      internals.H = previous;
    }
  }, 60_000);
});
