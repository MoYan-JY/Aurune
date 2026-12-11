// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_STAGE_MODE_IDS,
  BUILTIN_STAGE_MODE_META,
  NEW_V29_STAGE_MODE_IDS,
  STAGE_MODE_CATEGORIES,
  isBuiltinStageModeId,
  resolveStageModeMeta,
  validateMeloScenePack,
  type ParsedLyrics,
} from '@meloharbor/shared';
import {
  assertStageRegistryConsistency,
  getStageModeEntry,
  isValidStageComponent,
  resolveStageModeComponent,
} from '../../apps/renderer/src/stage/registry';
import { PlaybackClock } from '../../apps/renderer/src/audio/playbackClock';
import { usePlayerStore } from '../../apps/renderer/src/stores/usePlayerStore';
import type { EvaluatedCharState } from '../../apps/renderer/src/stage/core/lyricTokenEngine';
import { computeSafeStageRect } from '../../apps/renderer/src/stage/modes/cinema/glyphFxKernels';
import {
  buildInterlockingMazeWorld,
  buildSplitShutterPanels,
  buildZineCollageWorld,
  classifySyllableWeight,
  computeOrbitalCartographyLayout,
  computeVelvetRadialRays,
  evalFlipMonolithMatrix,
  evalGravityDropGlyphPose,
  opticalDecayTail,
  projectCylindricalWallPoint,
  quinticEaseInOut,
  quinticEaseOut,
  resolveLineChoreography,
} from '../../apps/renderer/src/stage/modes/cinema/v29UnleashedKernels';

const EXPECTED_V29_IDS = [
  'monolith_atlas_overdrive',
  'zine_smash_collage',
  'orbital_cartography_pv',
  'kinetic_billboard_rush',
  'gravity_drop_typography',
  'split_shutter_cinema',
  'vortex_wall_whippan',
  'hyper_brush_poster',
  'origami_kinetic_monolith',
  'kaleidoscope_prism_pv',
] as const;

const V29_MODE_FILES = [
  'apps/renderer/src/stage/modes/cinema/MonolithAtlasOverdriveMode.tsx',
  'apps/renderer/src/stage/modes/cinema/ZineSmashCollageMode.tsx',
  'apps/renderer/src/stage/modes/cinema/OrbitalCartographyPvMode.tsx',
  'apps/renderer/src/stage/modes/cinema/KineticBillboardRushMode.tsx',
  'apps/renderer/src/stage/modes/cinema/GravityDropTypographyMode.tsx',
  'apps/renderer/src/stage/modes/cinema/SplitShutterCinemaMode.tsx',
  'apps/renderer/src/stage/modes/cinema/VortexWallWhippanMode.tsx',
  'apps/renderer/src/stage/modes/cinema/HyperBrushPosterMode.tsx',
  'apps/renderer/src/stage/modes/cinema/OrigamiKineticMonolithMode.tsx',
  'apps/renderer/src/stage/modes/cinema/KaleidoscopePrismPvMode.tsx',
] as const;

function makeChars(text: string): EvaluatedCharState[] {
  return Array.from(text).map((char, idx) => ({
    char,
    startMs: 1000 + idx * 350,
    endMs: 1350 + idx * 350,
    progress01: idx < 2 ? 1 : idx === 2 ? 0.5 : 0,
    isActive: idx === 2,
    isSung: idx < 2,
    onsetPulse01: idx === 2 ? 0.9 : 0,
  }));
}

describe('v2.9 Kinetic Unleashed「狂潮十幕」10 Silky Unleashed Cinema Stages -> 61 built-ins / 42 cinema', () => {
  it('registers all 10 v2.9 modes with exact IDs, V2.9 badges, 61-mode parity & .meloscene validation', () => {
    expect(NEW_V29_STAGE_MODE_IDS).toEqual(EXPECTED_V29_IDS);
    expect(BUILTIN_STAGE_MODE_IDS).toHaveLength(61);
    expect(BUILTIN_STAGE_MODE_META).toHaveLength(61);

    const consistency = assertStageRegistryConsistency();
    expect(consistency.ok).toBe(true);
    expect(consistency.count).toBe(61);
    expect(consistency.missing).toEqual([]);

    const validCats = new Set(STAGE_MODE_CATEGORIES.map((c) => c.id));
    for (const id of EXPECTED_V29_IDS) {
      expect(isBuiltinStageModeId(id)).toBe(true);
      const meta = resolveStageModeMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.isNewInV29).toBe(true);
      expect(meta.supportsLyrics).toBe(true);
      expect(meta.engine).toBe('canvas2d');
      expect(validCats.has(meta.category)).toBe(true);

      const entry = getStageModeEntry(id);
      expect(entry.meta.id).toBe(id);
      expect(isValidStageComponent(entry.component)).toBe(true);

      const pack = validateMeloScenePack({
        format: 'meloharbor.scene',
        version: '1.0',
        name: `v2.9 ${id}`,
        visual: { scene: 'startide', startidePreset: id },
      });
      expect(pack.ok).toBe(true);
    }

    const lyricStageSrc = readFileSync(resolve(process.cwd(), 'apps/renderer/src/lyrics/LyricStage.tsx'), 'utf8');
    expect(lyricStageSrc).toContain('isNewInV29');
    expect(lyricStageSrc).toContain("'V2.9'");

    const workbenchSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/components/StageWorkbenchModal.tsx'),
      'utf8'
    );
    expect(workbenchSrc).toContain('isNewInV29');
    expect(workbenchSrc).toContain("'V2.9'");
  });

  it('guarantees zero adjacent repetition across 40 consecutive lines in resolveLineChoreography & exact syllable tiers', () => {
    let prev = resolveLineChoreography(0, '星河初醒', 4, false);
    expect(prev.isShortHeroLine).toBe(true);
    expect(prev.lengthBucket).toBe('short');

    const seenCombos = new Set<number>([prev.comboId]);
    for (let idx = 1; idx < 40; idx++) {
      const sampleLen = idx % 3 === 0 ? 4 : idx % 3 === 1 ? 8 : 14;
      const cur = resolveLineChoreography(idx, '星'.repeat(sampleLen), sampleLen, idx % 4 === 0);
      expect(cur.layoutVariant, `line ${idx} layoutVariant must differ from ${idx - 1}`).not.toBe(prev.layoutVariant);
      expect(cur.cameraMove, `line ${idx} cameraMove must differ from ${idx - 1}`).not.toBe(prev.cameraMove);
      expect(cur.burstVariant, `line ${idx} burstVariant must differ from ${idx - 1}`).not.toBe(prev.burstVariant);
      expect(cur.entrySide, `line ${idx} entrySide must alternate`).not.toBe(prev.entrySide);
      expect(cur.tiltSign, `line ${idx} tiltSign must alternate`).not.toBe(prev.tiltSign);
      seenCombos.add(cur.comboId);
      prev = cur;
    }
    expect(seenCombos.size).toBeGreaterThanOrEqual(20);

    // Syllable duration tiers: <190ms rapid, 190..460ms normal, >460ms sustained
    const rapid = classifySyllableWeight(110);
    const normal = classifySyllableWeight(310);
    const sustained = classifySyllableWeight(680);
    expect(rapid.tier).toBe('rapid');
    expect(rapid.scaleMul).toBeLessThan(1.3);
    expect(rapid.sustainGlow01).toBe(0);

    expect(normal.tier).toBe('normal');
    expect(normal.scaleMul).toBeGreaterThanOrEqual(1.38);
    expect(normal.sustainGlow01).toBe(0);

    expect(sustained.tier).toBe('sustained');
    expect(sustained.sustainGlow01).toBeGreaterThan(0.4);
    expect(Number.isFinite(classifySyllableWeight(Number.NaN).scaleMul)).toBe(true);
  });

  it('verifies all 10 v2.9 math & physics kernels for determinism, physical bounds and zero NaN on adverse inputs', () => {
    expect(quinticEaseOut(0)).toBe(0);
    expect(quinticEaseOut(1)).toBe(1);
    expect(quinticEaseInOut(0.5)).toBeCloseTo(0.5, 5);
    expect(opticalDecayTail(-0.1)).toBe(0);
    expect(opticalDecayTail(0.028)).toBeGreaterThan(0.95);
    expect(opticalDecayTail(0.6)).toBeLessThan(0.2);

    // 1. Interlocking 90° maze world
    const mazeA = buildInterlockingMazeWorld([{ text: '剑光破晓' }, { text: '星河碎裂' }, { text: '万象燃尽' }]);
    const mazeB = buildInterlockingMazeWorld([{ text: '剑光破晓' }, { text: '星河碎裂' }, { text: '万象燃尽' }]);
    expect(mazeA).toEqual(mazeB);
    expect(Math.abs(mazeA[1].orientationRad)).toBeCloseTo(Math.PI * 0.5, 4);
    expect(buildInterlockingMazeWorld([])).toEqual([]);

    // 2. Zine collage wall
    const zine = buildZineCollageWorld([{ text: '流金潮壁', isChorus: true }, { text: '狂飙诗墙' }], ['AURUNE']);
    expect(zine.some((n) => n.isPullQuote)).toBe(true);

    // 3. 5 Polar orbital layouts stay strictly inside SafeStageRect
    const rect = computeSafeStageRect(1280, 720);
    const chars = makeChars('星图测绘耀沧海');
    for (let v = 0; v < 5; v++) {
      const poses = computeOrbitalCartographyLayout(chars, v, rect, 1.0);
      expect(poses).toHaveLength(chars.length);
      for (const po of poses) {
        expect(Number.isFinite(po.x) && Number.isFinite(po.y)).toBe(true);
        expect(po.x).toBeGreaterThanOrEqual(rect.left - 1);
        expect(po.x).toBeLessThanOrEqual(rect.right + 1);
        expect(po.y).toBeGreaterThanOrEqual(rect.top - 1);
        expect(po.y).toBeLessThanOrEqual(rect.bottom + 1);
      }
    }
    expect(computeOrbitalCartographyLayout([], 0, rect)).toEqual([]);

    // 4. Gravity drop rigid-body physics: hovering -> free-fall -> floor impact -> bounce -> settle
    const hover = evalGravityDropGlyphPose(-0.2, 0, true, 480, 'normal', 0);
    expect(hover.hasLanded).toBe(false);
    expect(hover.offsetY).toBeLessThan(-200);
    const landed = evalGravityDropGlyphPose(0.15, 0, true, 480, 'normal', 0);
    expect(landed.hasLanded).toBe(true);
    expect(landed.impactBurst01).toBeGreaterThan(0);
    const tilted = evalGravityDropGlyphPose(0.5, 1, false, 480, 'normal', 0.9);
    expect(Math.abs(tilted.tiltRad)).toBeGreaterThan(0.12);

    // 5. Split shutter 6 panel layouts
    for (let v = 0; v < 6; v++) {
      const split = buildSplitShutterPanels(v, 1280, 720, 0.7);
      expect(split.panels.length).toBeGreaterThanOrEqual(2);
      expect(split.blades.length).toBeGreaterThanOrEqual(1);
    }

    // 6. Cylindrical 3D inner-wall projection & forward Z-lunge
    const wallPt = projectCylindricalWallPoint(0.15, 20, 1150, 820, 0);
    const lungePt = projectCylindricalWallPoint(0.15, 20, 1150, 820, 360);
    expect(wallPt.visible).toBe(true);
    expect(lungePt.scale).toBeGreaterThan(wallPt.scale * 1.35);

    // 7. 3D Flip monolith elastic overshoot (>180° peak then settles to 180°)
    const flipBack = evalFlipMonolithMatrix(0.1, 'y');
    const flipOvershoot = evalFlipMonolithMatrix(0.75, 'y');
    const flipEnd = evalFlipMonolithMatrix(1.0, 'y');
    expect(flipBack.isFrontFace).toBe(false);
    expect(flipOvershoot.isFrontFace).toBe(true);
    expect(flipOvershoot.angleDeg).toBeGreaterThan(180);
    expect(flipEnd.angleDeg).toBeCloseTo(180, 3);

    // 8. Velvet radial rays & 16-petal star crown
    const rays = computeVelvetRadialRays(640, 360, 1280, 720, 42, 0.8, 48);
    expect(rays.rays).toHaveLength(48);
    expect(rays.crownVerts).toHaveLength(32);

    // 9. Adverse NaN / Infinity / 0-size inputs NEVER throw or return NaN
    expect(Number.isFinite(quinticEaseOut(Number.NaN))).toBe(true);
    expect(Number.isFinite(opticalDecayTail(Number.POSITIVE_INFINITY, 0, 0))).toBe(true);
    expect(Number.isFinite(evalGravityDropGlyphPose(Number.NaN, 0, false, Number.NaN, 'rapid', Number.NaN).offsetY)).toBe(true);
    expect(Number.isFinite(projectCylindricalWallPoint(Number.NaN, Number.NaN, 0, 0, Number.NaN).scale)).toBe(true);
    expect(Number.isFinite(evalFlipMonolithMatrix(Number.NaN, 'diag').scaleX)).toBe(true);
    expect(buildSplitShutterPanels(Number.NaN, 0, 0, Number.NaN).panels.length).toBeGreaterThanOrEqual(2);
    expect(computeVelvetRadialRays(Number.NaN, Number.NaN, 0, 0, Number.NaN, Number.NaN, 0).rays.length).toBeGreaterThanOrEqual(12);
  });

  it('enforces GPL-3.0 SPDX, zero shadowBlur, zero Math.random/Date.now, pause-skip, export gate & maxDutchRollDeg: 96', () => {
    const kernelSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/v29UnleashedKernels.ts'),
      'utf8'
    );
    expect(kernelSrc.startsWith('// SPDX-License-Identifier: GPL-3.0-only')).toBe(true);
    expect(kernelSrc).not.toContain('Math.random(');
    expect(kernelSrc).not.toContain('Date.now(');

    const engineSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/v29UnleashedEngine.ts'),
      'utf8'
    );
    expect(engineSrc.startsWith('// SPDX-License-Identifier: GPL-3.0-only')).toBe(true);
    expect(engineSrc).not.toContain('.shadowBlur =');
    expect(engineSrc).not.toContain('Math.random(');

    for (const rel of V29_MODE_FILES) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(src.startsWith('// SPDX-License-Identifier: GPL-3.0-only'), `SPDX in ${rel}`).toBe(true);
      expect(src, `True-Sync sampleStageModeLyrics in ${rel}`).toContain('sampleStageModeLyrics');
      expect(src, `Anti-repetition resolveLineChoreography in ${rel}`).toContain('resolveLineChoreography');
      expect(src, `Duration-aware classifySyllableWeight in ${rel}`).toContain('classifySyllableWeight');
      expect(src, `Pause-freeze shouldSkipCinemaFrame in ${rel}`).toContain('shouldSkipCinemaFrame');
      expect(src, `Export listener in ${rel}`).toContain('meloharbor:exportRenderFrame');
      expect(src, `video_export RAF gate in ${rel}`).toContain("surface !== 'video_export'");
      expect(src, `reducedMotion guard in ${rel}`).toContain('reducedMotion');
      expect(src, `ZERO shadowBlur in ${rel}`).not.toContain('.shadowBlur =');
      expect(src, `ZERO Math.random in ${rel}`).not.toContain('Math.random(');
      expect(src, `ZERO Date.now in ${rel}`).not.toContain('Date.now(');
      expect(src, `ZERO useState in ${rel}`).not.toContain('useState(');
    }

    // Critical guardrail: MonolithAtlasOverdriveMode MUST pass maxDutchRollDeg: 96 so ±90° architectural flips aren't clamped to 15°!
    const monolithSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/MonolithAtlasOverdriveMode.tsx'),
      'utf8'
    );
    expect(monolithSrc).toContain('maxDutchRollDeg: 96');
    expect(monolithSrc).toContain('${lyric.fontCss}');

    // Regression guardrail: KaleidoscopePrismPvMode must never quantize timeSec into ray seed (prevents 2Hz ray jump flicker)
    const prismSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/KaleidoscopePrismPvMode.tsx'),
      'utf8'
    );
    expect(prismSrc).not.toMatch(/Math\.floor\(\s*timeSec/);
  });

  it('smoke-renders all 10 v2.9 modes on mock Canvas2D (singing, sustained note, line switch, chorus, interlude, transparentBg, pause 0-draw)', async () => {
    const rendererRequire = createRequire(resolve(process.cwd(), 'apps/renderer/package.json'));
    const React = rendererRequire('react') as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown };
    };
    const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    expect(internals).toBeDefined();

    const testLyrics: ParsedLyrics = {
      format: 'krc',
      lines: [
        {
          startMs: 1000,
          endMs: 4200,
          text: '狂潮破晓星河裂',
          isChorus: true,
          words: [
            { startMs: 1000, endMs: 1150, text: '狂' }, // rapid (<190ms)
            { startMs: 1150, endMs: 1300, text: '潮' }, // rapid
            { startMs: 1300, endMs: 1650, text: '破' }, // normal
            { startMs: 1650, endMs: 2450, text: '晓' }, // sustained (>460ms!)
            { startMs: 2450, endMs: 2800, text: '星' },
            { startMs: 2800, endMs: 3200, text: '河' },
            { startMs: 3200, endMs: 4200, text: '裂' },
          ],
        },
        {
          startMs: 4200,
          endMs: 7600,
          text: '一念焚尽Starlight夜',
          isChorus: true,
          words: Array.from('一念焚尽Starlight夜').map((text, idx) => ({
            startMs: 4200 + idx * 240,
            endMs: 4440 + idx * 240,
            text,
          })),
        },
      ],
    };
    const testClock = new PlaybackClock();
    testClock.update(1.95, 240, true, true); // Inside sustained syllable '晓' (1650..2450ms)!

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
        setLineDash: () => {},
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
        clearRect: () => { drawCalls++; },
        fillRect: () => { drawCalls++; },
        strokeRect: () => { drawCalls++; },
        fill: () => { drawCalls++; },
        stroke: () => { drawCalls++; },
        fillText: () => { drawCalls++; },
        strokeText: () => { drawCalls++; },
        drawImage: () => { drawCalls++; },
        createLinearGradient: () => grad,
        createRadialGradient: () => grad,
        measureText: (txt: string) => ({ width: Math.max(10, txt.length * 36) }),
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(Math.max(4, w * h * 4)),
          width: w,
          height: h,
        }),
        getDrawCalls: () => drawCalls,
        resetDrawCalls: () => { drawCalls = 0; },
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

      for (const id of EXPECTED_V29_IDS) {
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
          overrideTrack: { title: '狂潮破晓', artist: 'Aurune' },
        };
        Component(props);
        const cleanups = effects.map((eff) => eff()).filter((c): c is () => void => typeof c === 'function');

        // 1. Live sustained-syllable chorus render
        usePlayerStore.setState({ playing: true, positionSec: 1.95 });
        main.ctx.resetDrawCalls();
        runOneRaf(100);
        runOneRaf(116);
        expect(main.ctx.getDrawCalls(), `${id} should draw live sustained chorus frame`).toBeGreaterThan(5);

        // 2. Switch to line 2 (transition + CJK/English mixed)
        testClock.update(4.45, 240, true, true);
        usePlayerStore.setState({ playing: true, positionSec: 4.45 });
        main.ctx.resetDrawCalls();
        runOneRaf(136);
        expect(main.ctx.getDrawCalls(), `${id} should draw line-2 transition frame`).toBeGreaterThan(5);

        // 3. Interlude empty line (`overrideLyrics: null`) + `transparentBg: true` export frame
        props.overrideLyrics = null;
        props.transparentBg = true;
        (refs[1] as { current: Record<string, unknown> }).current = props;
        main.ctx.resetDrawCalls();
        (globalThis as unknown as { window: { dispatchEvent: (e: unknown) => void } }).window.dispatchEvent({
          type: 'meloharbor:exportRenderFrame',
          detail: { clockMs: 500 },
        });
        expect(main.ctx.getDrawCalls(), `${id} should draw interlude transparent export frame`).toBeGreaterThan(2);

        // 4. Pause-freeze verification: ZERO draw calls on subsequent paused rAF ticks!
        props.overrideLyrics = testLyrics;
        props.transparentBg = false;
        (refs[1] as { current: Record<string, unknown> }).current = props;
        testClock.update(1.95, 240, false, true);
        usePlayerStore.setState({ playing: false, positionSec: 1.95 });
        runOneRaf(200);
        main.ctx.resetDrawCalls();
        runOneRaf(216);
        runOneRaf(400);
        expect(main.ctx.getDrawCalls(), `${id} must execute ZERO draw calls when frozen on pause`).toBe(0);

        for (const c of cleanups) c();
        rafQueue.clear();
        testClock.update(1.95, 240, true, true);
        usePlayerStore.setState({ playing: true, positionSec: 1.95 });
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
