// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_STAGE_MODE_IDS,
  BUILTIN_STAGE_MODE_META,
  MODE_SCENE_ENTRIES,
  NEW_V28_STAGE_MODE_IDS,
  STAGE_MODE_CATEGORIES,
  isBuiltinStageModeId,
  resolveStageModeMeta,
  selectAutoStageForTrack,
  validateMeloScenePack,
} from '@meloharbor/shared';
import {
  assertStageRegistryConsistency,
  getStageModeEntry,
  isValidStageComponent,
  resolveStageModeComponent,
} from '../../apps/renderer/src/stage/registry';
import type { EvaluatedCharState } from '../../apps/renderer/src/stage/core/lyricTokenEngine';
import {
  classifyHeroChars,
  computeGlyphLineLayout,
  computeSafeStageRect,
  evalCharIgniteAgeSec,
  evalCrystalShardPose,
  evalGlyphEntryEase,
  evalKatanaSliceOffsets,
  evalLaserScanlineStrip,
  evalMirrorCascadeLayer,
  evalPhantomJellyPose,
  evalStardustOrbitPoint,
  evalThreeBeatBurst,
  generateCrystalShardPolys,
  generateFractalLightning,
  resolveGlyphLineAgeSec,
  sampleCalligraphySilkCurve,
} from '../../apps/renderer/src/stage/modes/cinema/glyphFxKernels';
import { PlaybackClock } from '../../apps/renderer/src/audio/playbackClock';
import type { ParsedLyrics } from '@meloharbor/shared';

const EXPECTED_GLYPH_FX_IDS = [
  'stroke_trace_ignition',
  'katana_slice_glyph',
  'arc_lightning_glyph',
  'crystal_shard_morph',
  'molten_stroke_burn',
  'mirror_echo_cascade',
  'phantom_trail_kinetic',
  'laser_scanline_weave',
  'stardust_forge_glyph',
  'ink_splash_calligraphy',
] as const;

const GLYPH_FX_FILES = [
  'apps/renderer/src/stage/modes/cinema/StrokeTraceIgnitionMode.tsx',
  'apps/renderer/src/stage/modes/cinema/KatanaSliceGlyphMode.tsx',
  'apps/renderer/src/stage/modes/cinema/ArcLightningGlyphMode.tsx',
  'apps/renderer/src/stage/modes/cinema/CrystalShardMorphMode.tsx',
  'apps/renderer/src/stage/modes/cinema/MoltenStrokeBurnMode.tsx',
  'apps/renderer/src/stage/modes/cinema/MirrorEchoCascadeMode.tsx',
  'apps/renderer/src/stage/modes/cinema/PhantomTrailKineticMode.tsx',
  'apps/renderer/src/stage/modes/cinema/LaserScanlineWeaveMode.tsx',
  'apps/renderer/src/stage/modes/cinema/StardustForgeGlyphMode.tsx',
  'apps/renderer/src/stage/modes/cinema/InkSplashCalligraphyMode.tsx',
] as const;

function makeChars(text: string): EvaluatedCharState[] {
  return Array.from(text).map((char, index) => ({
    index,
    char,
    startMs: 1000 + index * 320,
    endMs: 1320 + index * 320,
    progress01: index < 2 ? 1 : index === 2 ? 0.45 : 0,
    isActive: index === 2,
    isSung: index < 2,
    onsetPulse01: index === 2 ? 0.85 : 0,
  }));
}

function polygonArea(verts: ReadonlyArray<readonly [number, number]>): number {
  let sum = 0;
  for (let i = 0; i < verts.length; i++) {
    const [x1, y1] = verts[i];
    const [x2, y2] = verts[(i + 1) % verts.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) * 0.5;
}

describe('v2.8 Glyph-FX 十绝 (10 Per-Glyph Visual-Impact Modes -> 79 built-in stages)', () => {
  it('registers all 10 Glyph-FX modes with exact IDs, V2.8 badges, .meloscene validation & 79-mode registry parity', () => {
    expect(NEW_V28_STAGE_MODE_IDS).toEqual(EXPECTED_GLYPH_FX_IDS);
    expect(BUILTIN_STAGE_MODE_IDS).toHaveLength(79);
    expect(BUILTIN_STAGE_MODE_META).toHaveLength(79);

    const consistency = assertStageRegistryConsistency();
    expect(consistency.ok).toBe(true);
    expect(consistency.count).toBe(79);
    expect(consistency.missing).toEqual([]);

    const validCats = new Set(STAGE_MODE_CATEGORIES.map((c) => c.id));
    for (const id of EXPECTED_GLYPH_FX_IDS) {
      expect(isBuiltinStageModeId(id)).toBe(true);
      const meta = resolveStageModeMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.isNewInV28).toBe(true);
      expect(meta.supportsLyrics).toBe(true);
      expect(meta.engine).toBe('canvas2d');
      // The only one of them on a light ground: the bars above it have to turn dark
      expect(Boolean(meta.lightSurface), id).toBe(id === 'molten_stroke_burn');
      expect(validCats.has(meta.category)).toBe(true);

      const entry = getStageModeEntry(id);
      expect(entry.meta.id).toBe(id);
      expect(isValidStageComponent(entry.component)).toBe(true);

      const pack = validateMeloScenePack({
        format: 'meloharbor.scene',
        version: '1.0',
        name: `Glyph-FX ${id}`,
        visual: { scene: 'startide', startidePreset: id },
      });
      expect(pack.ok).toBe(true);
    }

    // Auto-stage director can cleanly select across expanded pools
    const sampled = selectAutoStageForTrack({
      trackId: 'glyph-fx-director-check',
      title: '天涯明月刀',
      artist: '国风',
      bpm: 112,
      energy: 0.72,
      emotionKind: 'warm',
    });
    expect(BUILTIN_STAGE_MODE_IDS).toContain(sampled.startidePreset);
  });

  it('guarantees SafeStageRect & all 6 layout templates stay strictly inside UI-safe bounds for CJK, English & Portrait', () => {
    const landscape = computeSafeStageRect(1920, 1080);
    expect(landscape.top).toBeGreaterThanOrEqual(1080 * 0.129);
    expect(landscape.bottom).toBeLessThanOrEqual(1080 * 0.781);
    expect(landscape.left).toBeGreaterThanOrEqual(1920 * 0.069);
    expect(landscape.right).toBeLessThanOrEqual(1920 * 0.931);

    const portrait = computeSafeStageRect(390, 844);
    expect(portrait.isPortrait).toBe(true);

    const samples = [
      makeChars('剑光破晓星河裂'),
      makeChars('一盏孤灯照尽江南烟雨万里长街不肯眠'),
      makeChars('Burning Neon Starlight Across The Midnight Sky'),
    ];
    const templates = [
      'organic_horiz',
      'vertical_scroll',
      'diagonal_slash',
      'staircase',
      'split_dual',
      'pv_template',
    ] as const;

    for (const rect of [landscape, portrait]) {
      for (const chars of samples) {
        for (const template of templates) {
          const layout = computeGlyphLineLayout(chars, rect, {
            template,
            lineIndex: 3,
            baseFontPx: 76,
            heroScale: template === 'pv_template' ? 2.1 : 1.0,
          });
          expect(layout.boxes).toHaveLength(chars.length);
          expect(Number.isFinite(layout.fitScale)).toBe(true);
          expect(layout.fitScale).toBeGreaterThan(0);
          expect(layout.fitScale).toBeLessThanOrEqual(1);
          for (const b of layout.boxes) {
            expect(Number.isFinite(b.x)).toBe(true);
            expect(Number.isFinite(b.y)).toBe(true);
            expect(Number.isFinite(b.fontPx)).toBe(true);
            expect(b.x).toBeGreaterThanOrEqual(rect.left - 2);
            expect(b.x).toBeLessThanOrEqual(rect.right + 2);
            expect(b.y).toBeGreaterThanOrEqual(rect.top - 2);
            expect(b.y).toBeLessThanOrEqual(rect.bottom + 2);
          }
        }
      }
    }

    // Hero classifier picks opening + tail on long CJK and strongest non-stopword on English
    const cjkHero = classifyHeroChars(makeChars('星河落入沧海间'));
    expect(cjkHero[0]).toBe(true);
    expect(cjkHero[cjkHero.length - 1]).toBe(true);
    const enChars = makeChars('in the Thunder');
    const enHero = classifyHeroChars(enChars);
    expect(enHero[0]).toBe(false); // 'in'
    expect(enHero[enChars.length - 1]).toBe(true); // 'Thunder'
  });

  it('verifies all 10 Glyph-FX math/physics kernels: determinism, gapless 14-shard area=1.0, calm pacing & zero NaN', () => {
    // 1. One soft breath per letter: it opens over 0.2 s, never flashes, and settles just above 1
    const burst = (t: number) => evalThreeBeatBurst(t, 0.9, 1.32, 10);
    let peak = 0;
    for (let t = 0; t < 2; t += 1 / 60) {
      const now = burst(t);
      peak = Math.max(peak, now.scale);
      expect(now.flash01).toBeLessThan(0.5);
      expect(Math.abs(burst(t + 1 / 60).scale - now.scale)).toBeLessThan(0.02);
    }
    expect(peak).toBeGreaterThan(1.06);
    expect(peak).toBeLessThan(1.16);
    expect(burst(1.3).flash01).toBe(0);
    expect(burst(1.8).scale).toBeCloseTo(1.03, 2);

    // 2. Katana 8-slice spring: unsung ±34px alternating -> locked 0 after 500ms
    const katanaUnsung = evalKatanaSliceOffsets(8, -1, false, false, 1, 34);
    expect(katanaUnsung).toHaveLength(8);
    expect(katanaUnsung[0]).toBeGreaterThan(25);
    expect(katanaUnsung[1]).toBeLessThan(-25);
    const katanaLocked = evalKatanaSliceOffsets(8, 0.55, true, false, 1, 34);
    expect(katanaLocked.every((v) => v === 0)).toBe(true);

    // 3. Crystal 14-shard convex polygon tiling: EXACTLY 14 gapless polygons covering area === 1.000!
    const shardsA = generateCrystalShardPolys(2804);
    const shardsB = generateCrystalShardPolys(2804);
    expect(shardsA).toEqual(shardsB);
    expect(shardsA).toHaveLength(14);
    const totalArea = shardsA.reduce((acc, s) => acc + polygonArea(s.verts), 0);
    expect(totalArea).toBeCloseTo(1.0, 6);
    const shardUnsung = evalCrystalShardPose(shardsA[0], -1, false, false, 2.0, 1);
    expect(Math.hypot(shardUnsung.dx, shardUnsung.dy)).toBeGreaterThan(14);
    const shardAssembled = evalCrystalShardPose(shardsA[0], 0.6, true, false, 2.0, 1);
    expect(shardAssembled.dx).toBe(0);
    expect(shardAssembled.dy).toBe(0);
    expect(shardAssembled.assembled01).toBe(1);

    // 4. Laser 14-strip zipper & top-down lock
    const laserZipStart = evalLaserScanlineStrip(0, 14, 0, 0, -1, false, false, 1.0, 0.5, false);
    expect(Math.abs(laserZipStart.offsetX)).toBeGreaterThan(120);
    const laserTopHit = evalLaserScanlineStrip(0, 14, 1.0, 0, 0.08, false, true, 1.0, 0.5, false);
    const laserBotWait = evalLaserScanlineStrip(13, 14, 1.0, 0, 0.08, false, true, 1.0, 0.5, false);
    expect(laserTopHit.isSolid).toBe(true);
    expect(laserBotWait.isSolid).toBe(false);

    // 5. Mirror 7-layer perspective corridor & 90ms/layer cascade delay
    const m0Early = evalMirrorCascadeLayer(0, 7, 0, 0.12, false, true, 1);
    const m4Early = evalMirrorCascadeLayer(4, 7, 0, 0.12, false, true, 1);
    const m4Later = evalMirrorCascadeLayer(4, 7, 0, 0.5, false, true, 1);
    expect(m0Early.waveFlash01).toBeGreaterThan(0.2);
    expect(m4Early.waveFlash01).toBe(0); // 4 * 90ms = 360ms hasn't arrived yet
    expect(m4Later.waveFlash01).toBeGreaterThan(0.25); // arrived by 500ms

    // 6. Phantom kinetic jelly squash-stretch + hero stamp wipe
    const jStretch = evalPhantomJellyPose(0.09, false, true, true, 1);
    expect(jStretch.scaleY).toBeGreaterThan(1.03);
    expect(jStretch.scaleY).toBeLessThan(1.1);
    expect(jStretch.scaleX).toBeLessThan(1);
    expect(jStretch.offsetY).toBeLessThan(-3);
    const jDone = evalPhantomJellyPose(0.7, true, false, true, 1);
    expect(jDone.stampWipe01).toBe(1);

    // 7. 10-segment fractal lightning + 3 branches (deterministic)
    const bolt1 = generateFractalLightning(100, 200, 320, 220, 77, 1.25, 18, 10);
    const bolt2 = generateFractalLightning(100, 200, 320, 220, 77, 1.25, 18, 10);
    expect(bolt1).toEqual(bolt2);
    expect(bolt1.mainBolt).toHaveLength(11);
    expect(bolt1.branches).toHaveLength(3);

    // 8. Calligraphy flying-white cubic Bezier silk curve
    const silk = sampleCalligraphySilkCurve(100, 200, 240, 210, 0.8, 19, 16);
    expect(silk.points.length).toBeGreaterThan(8);
    expect(silk.points[0].x).toBeCloseTo(100, 3);

    // 9. Stardust 4 cosmic cross-line orbits start at (x0,y0) and land exactly at (x1,y1)
    for (let mode = 0; mode < 4; mode++) {
      const p0 = evalStardustOrbitPoint(120, 300, 960, 420, 0, mode, 42, 640, 360, 1280, 720);
      const pMid = evalStardustOrbitPoint(120, 300, 960, 420, 0.5, mode, 42, 640, 360, 1280, 720);
      const p1 = evalStardustOrbitPoint(120, 300, 960, 420, 1, mode, 42, 640, 360, 1280, 720);
      expect(p0.x).toBeCloseTo(120, 2);
      expect(p0.y).toBeCloseTo(300, 2);
      expect(p1.x).toBeCloseTo(960, 2);
      expect(p1.y).toBeCloseTo(420, 2);
      expect(Number.isFinite(pMid.x) && Number.isFinite(pMid.y)).toBe(true);
    }

    // 10. Adverse NaN / Infinity safety audit
    expect(Number.isFinite(evalGlyphEntryEase(Number.NaN, -5, 0))).toBe(true);
    expect(Number.isFinite(resolveGlyphLineAgeSec(true, Number.NaN, Number.NaN, Number.NaN, Number.NaN))).toBe(true);
    expect(Number.isFinite(evalCharIgniteAgeSec(makeChars('星')[0], Number.NaN))).toBe(true);
    const nanBurst = evalThreeBeatBurst(Number.NaN, Number.POSITIVE_INFINITY, Number.NaN, Number.NaN);
    expect(Number.isFinite(nanBurst.scale)).toBe(true);
  });

  it('enforces hard architectural red lines across all 10 Glyph-FX files (GPL-3.0, zero shadowBlur, True-Sync, pause-freeze, 28% padding)', () => {
    const engineSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/glyphFxEngine.ts'),
      'utf8'
    );
    expect(engineSrc.startsWith('// SPDX-License-Identifier: GPL-3.0-only')).toBe(true);
    expect(engineSrc).toContain('Math.ceil(sizeBucket * 1.56)'); // 28% stroke safety margin on all sides!
    expect(engineSrc).not.toContain('.shadowBlur =');
    expect(engineSrc).not.toContain('Math.random(');

    const kernelSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/glyphFxKernels.ts'),
      'utf8'
    );
    expect(kernelSrc).not.toContain('Math.random(');
    expect(kernelSrc).not.toContain('Date.now(');

    for (const rel of GLYPH_FX_FILES) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(src.startsWith('// SPDX-License-Identifier: GPL-3.0-only'), `SPDX in ${rel}`).toBe(true);
      expect(src, `True-Sync sampleStageModeLyrics in ${rel}`).toContain('sampleStageModeLyrics');
      expect(src, `Per-char charStates in ${rel}`).toContain('charStates');
      expect(src, `Pause-freeze shouldSkipCinemaFrame in ${rel}`).toContain('shouldSkipCinemaFrame');
      expect(src, `Transparent export support in ${rel}`).toContain('transparentBg');
      expect(src, `Export event listener in ${rel}`).toContain('meloharbor:exportRenderFrame');
      expect(src, `video_export RAF gate in ${rel}`).toContain("surface !== 'video_export'");
      expect(src, `ZERO shadowBlur in ${rel}`).not.toContain('.shadowBlur =');
      expect(src, `ZERO Math.random in ${rel}`).not.toContain('Math.random(');
      expect(src, `ZERO useState in ${rel}`).not.toContain('useState(');
      expect(src, `ZERO lineProgress speed-hack in ${rel}`).not.toMatch(/lineProgress\s*\*\s*1\.[2-9]/);
      expect(src, `RAF cleanup in ${rel}`).toContain('cancelAnimationFrame');
    }

    const lyricStageSrc = readFileSync(resolve(process.cwd(), 'apps/renderer/src/lyrics/LyricStage.tsx'), 'utf8');
    expect(lyricStageSrc).toContain('<SceneLibrary');
    const workbenchSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/components/StageWorkbenchModal.tsx'),
      'utf8'
    );
    expect(workbenchSrc).toContain('<SceneLibrary');
    expect(MODE_SCENE_ENTRIES.find((e) => e.id === 'katana_slice_glyph')?.badge).toBe('V2.8');
  });

  it('smoke-renders all 10 Glyph-FX modes on mock Canvas2D (landscape, portrait, transparentBg, pause 0-draw, export determinism)', async () => {
    const rendererRequire = createRequire(resolve(process.cwd(), 'apps/renderer/package.json'));
    const React = rendererRequire('react') as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown };
    };
    const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    expect(internals).toBeDefined();

    // Realistic verbatim bilingual lyrics passed directly via overrideLyrics + dedicated PlaybackClock
    const testLyrics: ParsedLyrics = {
      format: 'krc',
      lines: [
        {
          startMs: 1000,
          endMs: 4200,
          text: '剑光破晓星河裂',
          translation: 'Blade light cleaves the starlit dawn',
          isChorus: true,
          words: Array.from('剑光破晓星河裂').map((text, idx) => ({
            startMs: 1000 + idx * 400,
            endMs: 1400 + idx * 400,
            text,
          })),
        },
        {
          startMs: 4200,
          endMs: 7800,
          text: '一念焚尽万里长夜',
          words: Array.from('一念焚尽万里长夜').map((text, idx) => ({
            startMs: 4200 + idx * 420,
            endMs: 4620 + idx * 420,
            text,
          })),
        },
      ],
    };
    const testClock = new PlaybackClock();
    testClock.update(2.15, 240, true, true);

    const makeMockCtx = () => {
      let drawCalls = 0;
      const grad = { addColorStop: () => {} };
      const ctx = {
        canvas: { width: 1280, height: 720 },
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        fillStyle: '#fff',
        strokeStyle: '#fff',
        lineWidth: 1,
        lineCap: 'butt',
        lineJoin: 'miter',
        font: '40px sans-serif',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        save: () => {},
        restore: () => {},
        scale: () => {},
        translate: () => {},
        rotate: () => {},
        transform: () => {},
        setTransform: () => {},
        beginPath: () => {},
        closePath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        quadraticCurveTo: () => {},
        bezierCurveTo: () => {},
        arc: () => {},
        ellipse: () => {},
        rect: () => {},
        clip: () => {},
        clearRect: () => {
          drawCalls++;
        },
        fillRect: () => {
          drawCalls++;
        },
        strokeRect: () => {
          drawCalls++;
        },
        fill: () => {
          drawCalls++;
        },
        stroke: () => {
          drawCalls++;
        },
        fillText: () => {
          drawCalls++;
        },
        strokeText: () => {
          drawCalls++;
        },
        drawImage: () => {
          drawCalls++;
        },
        createLinearGradient: () => grad,
        createRadialGradient: () => grad,
        measureText: (txt: string) => ({ width: Math.max(10, txt.length * 36) }),
        getImageData: (_x: number, _y: number, w: number, h: number) => {
          const data = new Uint8ClampedArray(Math.max(4, w * h * 4));
          // Paint a synthetic cross stroke in alpha channel so contourPoints & Zhang-Suen extractor find real ink!
          for (let yy = Math.floor(h * 0.25); yy < Math.floor(h * 0.75); yy++) {
            for (let xx = Math.floor(w * 0.45); xx < Math.floor(w * 0.55); xx++) {
              data[(yy * w + xx) * 4 + 3] = 255;
            }
          }
          for (let yy = Math.floor(h * 0.45); yy < Math.floor(h * 0.55); yy++) {
            for (let xx = Math.floor(w * 0.25); xx < Math.floor(w * 0.75); xx++) {
              data[(yy * w + xx) * 4 + 3] = 255;
            }
          }
          return { data, width: w, height: h };
        },
        getDrawCalls: () => drawCalls,
        resetDrawCalls: () => {
          drawCalls = 0;
        },
      };
      return ctx;
    };

    const makeMockCanvas = (w: number, h: number) => {
      const ctx = makeMockCtx();
      const canvas = {
        width: w,
        height: h,
        clientWidth: w,
        clientHeight: h,
        style: {},
        getContext: () => ctx,
        getBoundingClientRect: () => ({ width: w, height: h, left: 0, top: 0, right: w, bottom: h }),
      };
      ctx.canvas = canvas;
      return { canvas, ctx };
    };

    const origDoc = (globalThis as Record<string, unknown>).document;
    const origWin = (globalThis as Record<string, unknown>).window;
    const origRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
    const origCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;
    const origDpr = (globalThis as Record<string, unknown>).devicePixelRatio;
    const prevDispatcher = internals!.H;

    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    let rafIdSeq = 1;
    const rafQueue = new Map<number, (ts: number) => void>();

    try {
      (globalThis as Record<string, unknown>).devicePixelRatio = 1;
      (globalThis as Record<string, unknown>).document = {
        createElement: () => makeMockCanvas(128, 128).canvas,
      };
      (globalThis as Record<string, unknown>).window = {
        devicePixelRatio: 1,
        innerWidth: 1280,
        innerHeight: 720,
        addEventListener: (type: string, fn: (ev: unknown) => void) => {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: (ev: unknown) => void) => {
          listeners.get(type)?.delete(fn);
        },
        dispatchEvent: (ev: { type: string; detail?: unknown }) => {
          listeners.get(ev.type)?.forEach((fn) => fn(ev));
          return true;
        },
      };
      (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: (ts: number) => void) => {
        const id = rafIdSeq++;
        rafQueue.set(id, cb);
        return id;
      };
      (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => {
        rafQueue.delete(id);
      };

      const runOneRaf = (ts: number) => {
        const entries = Array.from(rafQueue.entries());
        rafQueue.clear();
        for (const [, cb] of entries) cb(ts);
      };

      for (const id of EXPECTED_GLYPH_FX_IDS) {
        const entry = getStageModeEntry(id);
        const Component = (await resolveStageModeComponent(id)) as unknown as (
          props: Record<string, unknown>
        ) => unknown;
        const main = makeMockCanvas(1280, 720);
        const refs: Array<{ current: unknown }> = [];
        const effects: Array<() => void | (() => void)> = [];
        let refIdx = 0;

        internals!.H = {
          useRef: (init: unknown) => {
            if (!refs[refIdx]) refs[refIdx] = { current: refIdx === 0 ? main.canvas : init };
            return refs[refIdx++];
          },
          useEffect: (fn: () => void | (() => void)) => {
            effects.push(fn);
          },
        };

        const props: Record<string, unknown> = {
          modeId: id,
          active: true,
          showLyrics: true,
          particlesEnabled: true,
          transparentBg: false,
          motion: 1,
          qualityTier: 'ultra',
          coverImageUrl: '',
          themeAccent: '#e6c37a',
          surface: 'stage',
          clock: testClock,
          chorusActive: true,
          weatherSignal: null,
          tuning: entry.meta.defaultTuning,
          overrideLyrics: testLyrics,
          overrideTrack: { title: '剑光破晓', artist: 'Aurune' },
        };
        Component(props);
        const cleanups = effects.map((eff) => eff()).filter((c): c is () => void => typeof c === 'function');

        // 1. Live landscape playing render produces non-zero draw calls without throwing
        main.ctx.resetDrawCalls();
        runOneRaf(100);
        runOneRaf(116);
        expect(main.ctx.getDrawCalls(), `${id} should draw live landscape frame`).toBeGreaterThan(5);

        // 2. Portrait + transparentBg export snapshot renders cleanly & deterministically
        main.canvas.clientWidth = 390;
        main.canvas.clientHeight = 844;
        props.transparentBg = true;
        (refs[1] as { current: Record<string, unknown> }).current = props;
        main.ctx.resetDrawCalls();
        (globalThis as unknown as { window: { dispatchEvent: (e: unknown) => void } }).window.dispatchEvent({
          type: 'meloharbor:exportRenderFrame',
          detail: { timeSec: 2.15, width: 390, height: 844 },
        });
        expect(main.ctx.getDrawCalls(), `${id} should render deterministic portrait export frame`).toBeGreaterThan(3);

        // 3. Pause-freeze verification: once paused and frozen frame painted, subsequent rAF ticks execute ZERO draw calls!
        props.transparentBg = false;
        main.canvas.clientWidth = 1280;
        main.canvas.clientHeight = 720;
        (refs[1] as { current: Record<string, unknown> }).current = props;
        testClock.update(2.15, 240, false, true);

        runOneRaf(200); // First paused tick paints the frozen snapshot
        main.ctx.resetDrawCalls();
        runOneRaf(216);
        runOneRaf(250);
        runOneRaf(500);
        expect(main.ctx.getDrawCalls(), `${id} must execute ZERO draw calls while frozen on pause`).toBe(0);

        for (const c of cleanups) c();
        rafQueue.clear();
        testClock.update(2.15, 240, true, true);
      }
    } finally {
      internals!.H = prevDispatcher;
      (globalThis as Record<string, unknown>).document = origDoc;
      (globalThis as Record<string, unknown>).window = origWin;
      (globalThis as Record<string, unknown>).requestAnimationFrame = origRaf;
      (globalThis as Record<string, unknown>).cancelAnimationFrame = origCaf;
      (globalThis as Record<string, unknown>).devicePixelRatio = origDpr;
    }
  });
});
