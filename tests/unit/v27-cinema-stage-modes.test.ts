// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_STAGE_MODE_IDS,
  BUILTIN_STAGE_MODE_META,
  NEW_V27_STAGE_MODE_IDS,
  STAGE_MODE_CATEGORIES,
  isBuiltinStageModeId,
  resolveStageModeMeta,
} from '@meloharbor/shared';
import {
  assertStageRegistryConsistency,
  getStageModeEntry,
  isValidStageComponent,
} from '../../apps/renderer/src/stage/registry';
import {
  buildLissajousLabPoints,
  buildRoseWindowRings,
  computeAuroraRibbonY,
  computeByobuPanelMetrics,
  computeCountdownDialState,
  computeFilmFrameTelemetry,
  computeInkDissolveState,
  computeKoiFishPose,
  computeOrigamiFlipProgress,
  computeReelChangeJitterPx,
  computeRoseStainedLightBeam,
  computeSynthSunSlices,
  computeVhsTrackingOffsetPx,
  computeVinylArcGlyphPoses,
  computeVinylTonearmAngleRad,
  computeVuNeedleAngleRad,
  decodeCipherText,
  evaluateFrostMeltFraction,
  evaluateOrigamiFoldLighting,
  evaluatePhosphorDecayColor,
  evaluatePondRippleRing,
  evaluatePondWaveDisplacement,
  formatHexSpectrumRow,
  generateFrostCrystalBranches,
  generateSynthMountainProfile,
  projectSynthGridPoint,
  sampleWaveformVoltageOffset,
} from '../../apps/renderer/src/stage/modes/cinema/v27StageKernels';

const V27_MODE_FILES = [
  'apps/renderer/src/stage/modes/cinema/InkLotusPondMode.tsx',
  'apps/renderer/src/stage/modes/cinema/FrostAuroraPaneMode.tsx',
  'apps/renderer/src/stage/modes/cinema/VinylChronicleMode.tsx',
  'apps/renderer/src/stage/modes/cinema/CinemaFilmStripMode.tsx',
  'apps/renderer/src/stage/modes/cinema/NeonSynthHorizonMode.tsx',
  'apps/renderer/src/stage/modes/cinema/CathedralStainedGlassMode.tsx',
  'apps/renderer/src/stage/modes/cinema/CyberTerminalMatrixMode.tsx',
  'apps/renderer/src/stage/modes/cinema/UkiyoeGoldScreenMode.tsx',
  'apps/renderer/src/stage/modes/cinema/OrigamiPrismTheatreMode.tsx',
  'apps/renderer/src/stage/modes/cinema/OscilloscopeBloomLabMode.tsx',
] as const;

describe('v2.7 Cinema Stage Modes (10 bespoke integrated stages -> 61 total with v2.8 & v2.9)', () => {
  it('registers all 10 v2.7 modes with 1:1 parity across shared manifest, categories & renderer registry', () => {
    expect(NEW_V27_STAGE_MODE_IDS).toHaveLength(10);
    expect(BUILTIN_STAGE_MODE_IDS).toHaveLength(61);
    expect(BUILTIN_STAGE_MODE_META).toHaveLength(61);

    const consistency = assertStageRegistryConsistency();
    expect(consistency.ok).toBe(true);
    expect(consistency.count).toBe(61);
    expect(consistency.missing).toEqual([]);

    const validCategories = new Set(STAGE_MODE_CATEGORIES.map((c) => c.id));
    expect(validCategories.size).toBe(4);
    for (const meta of BUILTIN_STAGE_MODE_META) {
      expect(validCategories.has(meta.category)).toBe(true);
    }

    for (const id of NEW_V27_STAGE_MODE_IDS) {
      expect(isBuiltinStageModeId(id)).toBe(true);
      const meta = resolveStageModeMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.isNewInV27).toBe(true);
      expect(meta.supportsLyrics).toBe(true);
      const entry = getStageModeEntry(id);
      expect(entry.meta.id).toBe(id);
      expect(isValidStageComponent(entry.component)).toBe(true);
    }
  });

  it('1. Ink Lotus Pond: decays shallow water ripples monotonically, tracks koi poses & ink dissolution', () => {
    expect(evaluatePondRippleRing(-0.5).alive).toBe(false);
    const rEarly = evaluatePondRippleRing(0.15, 240, 120, 1.15);
    const rMid = evaluatePondRippleRing(0.75, 240, 120, 1.15);
    const rLate = evaluatePondRippleRing(1.6, 240, 120, 1.15);
    expect(rEarly.alive).toBe(true);
    expect(rEarly.radius).toBeLessThan(rMid.radius);
    expect(rMid.radius).toBeLessThan(rLate.radius);
    expect(rEarly.alpha).toBeGreaterThan(rMid.alpha);
    expect(rMid.alpha).toBeGreaterThan(rLate.alpha);
    expect(evaluatePondRippleRing(8.0, 240, 120, 1.15).alive).toBe(false);

    const disp = evaluatePondWaveDisplacement(150, 120, [{ x: 100, y: 120, birthSec: 1.0, strength: 1 }], 1.45);
    expect(Number.isFinite(disp.dx)).toBe(true);
    expect(Number.isFinite(disp.dy)).toBe(true);

    const koi = computeKoiFishPose(3.2, 0, 1280, 720);
    expect(koi.x).toBeGreaterThan(0);
    expect(koi.x).toBeLessThan(1280);
    expect(koi.y).toBeGreaterThan(0);
    expect(koi.y).toBeLessThan(720);

    const d0 = computeInkDissolveState(0);
    const d1 = computeInkDissolveState(1.2);
    const d2 = computeInkDissolveState(3.0);
    expect(d0.alpha).toBe(1);
    expect(d1.alpha).toBeLessThan(d0.alpha);
    expect(d2.alpha).toBeLessThan(d1.alpha);
    expect(d2.stretchPx).toBeGreaterThan(d1.stretchPx);
  });

  it('2. Frost Aurora Pane: rises monotonically during vocal melt, refreezes monotonically, and scales fractals', () => {
    expect(evaluateFrostMeltFraction(-10)).toBe(0);
    const m1 = evaluateFrostMeltFraction(80, 420, 2400);
    const m2 = evaluateFrostMeltFraction(220, 420, 2400);
    const mPeak = evaluateFrostMeltFraction(420, 420, 2400);
    expect(m1).toBeGreaterThan(0);
    expect(m2).toBeGreaterThan(m1);
    expect(mPeak).toBeGreaterThanOrEqual(m2);

    const c1 = evaluateFrostMeltFraction(1200, 420, 2400);
    const c2 = evaluateFrostMeltFraction(3600, 420, 2400);
    const c3 = evaluateFrostMeltFraction(8000, 420, 2400);
    expect(c1).toBeLessThan(mPeak);
    expect(c2).toBeLessThan(c1);
    expect(c3).toBeLessThan(c2);

    const ecoBranches = generateFrostCrystalBranches(1280, 720, 42, 'eco');
    const ultraBranches = generateFrostCrystalBranches(1280, 720, 42, 'ultra');
    expect(ecoBranches.length).toBeGreaterThan(0);
    expect(ultraBranches.length).toBeGreaterThan(ecoBranches.length);

    const aurora = computeAuroraRibbonY(0.5, 4.2, 0, 0.6);
    expect(aurora.ny).toBeGreaterThanOrEqual(0.08);
    expect(aurora.ny).toBeLessThanOrEqual(0.78);
  });

  it('3. Vinyl Chronicle: advances tonearm angle strictly monotonically and focuses arc glyph at stylus', () => {
    const a0 = computeVinylTonearmAngleRad(0);
    const a25 = computeVinylTonearmAngleRad(0.25);
    const a50 = computeVinylTonearmAngleRad(0.5);
    const a100 = computeVinylTonearmAngleRad(1);
    expect(a0).toBeLessThan(a25);
    expect(a25).toBeLessThan(a50);
    expect(a50).toBeLessThan(a100);
    expect(computeVinylTonearmAngleRad(1.8)).toBe(a100);

    const poses = computeVinylArcGlyphPoses(['黑', '胶', '纪', '年', '光', '纹'], 400, 360, 220, 2.0);
    expect(poses).toHaveLength(6);
    expect(poses[2].needleProximity).toBeGreaterThan(poses[0].needleProximity);
    expect(poses[2].scale).toBeGreaterThan(poses[5].scale);

    expect(computeVuNeedleAngleRad(0)).toBeCloseTo(-0.72, 2);
    expect(computeVuNeedleAngleRad(1)).toBeCloseTo(0.72, 2);
  });

  it('4. Cinema Film Strip: computes 24fps frame counter, damped reel jitter & 3-2-1 interlude countdown', () => {
    const t625 = computeFilmFrameTelemetry(62.5, 24, 1);
    expect(t625.frameNumber).toBe(1500);
    expect(t625.timecode).toBe('00:01:02:12');
    expect(t625.sprocketPhase).toBeGreaterThanOrEqual(0);
    expect(t625.sprocketPhase).toBeLessThan(1);

    expect(computeReelChangeJitterPx(40, 0.1)).toBe(0);
    expect(computeReelChangeJitterPx(320, 1)).toBe(0);
    expect(Math.abs(computeReelChangeJitterPx(20, 1))).toBeGreaterThan(0);

    expect(computeCountdownDialState(2.7)).toMatchObject({ visible: true, digit: 3 });
    expect(computeCountdownDialState(1.4)).toMatchObject({ visible: true, digit: 2 });
    expect(computeCountdownDialState(0.5)).toMatchObject({ visible: true, digit: 1 });
    expect(computeCountdownDialState(-1).visible).toBe(false);
    expect(computeCountdownDialState(5.0).visible).toBe(false);
  });

  it('5. Neon Synth Horizon: projects perspective grid monotonically, sculpts mountains & guards VHS glitch', () => {
    const far = projectSynthGridPoint(1.5, 8.0, 360, 720, 1280);
    const mid = projectSynthGridPoint(1.5, 4.0, 360, 720, 1280);
    const near = projectSynthGridPoint(1.5, 1.5, 360, 720, 1280);
    expect(far.sy).toBeLessThan(mid.sy);
    expect(mid.sy).toBeLessThan(near.sy);
    expect(near.depthScale).toBeGreaterThan(mid.depthScale);
    expect(near.sx).toBeGreaterThan(far.sx);

    const lowBass = generateSynthMountainProfile('left', 1.0, 0.1, 10);
    const highBass = generateSynthMountainProfile('left', 1.0, 0.95, 10);
    expect(lowBass[lowBass.length - 1].heightNorm).toBeCloseTo(0, 3);
    expect(highBass[4].heightNorm).toBeGreaterThan(lowBass[4].heightNorm);

    const slices = computeSynthSunSlices(300, 120, 1.5, 8);
    expect(slices).toHaveLength(8);
    expect(computeVhsTrackingOffsetPx(0.95, 1.23, 0.2)).toBe(0);
  });

  it('6. Cathedral Stained Glass: constructs rotationally symmetric rose window petals & bounded beams', () => {
    const petals = buildRoseWindowRings(12, 260, 0);
    expect(petals).toHaveLength(12 + 12 + 24);
    const innerRing = petals.filter((p) => p.ring === 0);
    expect(innerRing).toHaveLength(12);
    const expectedStep = (Math.PI * 2) / 12;
    for (let i = 1; i < innerRing.length; i++) {
      expect(innerRing[i].angleRad - innerRing[i - 1].angleRad).toBeCloseTo(expectedStep, 6);
    }

    const beam = computeRoseStainedLightBeam(0.5, 0.5, 0.8, 0.9);
    expect(beam).toBeGreaterThan(0.5);
    expect(beam).toBeLessThanOrEqual(1);
  });

  it('7. Cyber Terminal Matrix: converges cipher scramble decode monotonically to exact target text', () => {
    const target = 'AURUNE 终端协议';
    const d0 = decodeCipherText(target, 0, 1.2, 42);
    const dHalf = decodeCipherText(target, 0.55, 1.2, 42);
    const dFull = decodeCipherText(target, 1.0, 1.2, 42);
    expect(Array.from(d0)).toHaveLength(Array.from(target).length);
    expect(d0).not.toBe(target);
    expect(dHalf.startsWith('AURUN')).toBe(true);
    expect(dFull).toBe(target);

    const hexRow = formatHexSpectrumRow(2.5, 0.7, 0.5, 0.3, 1);
    expect(hexRow).toMatch(/^0x[0-9A-F]{4} :: ([0-9A-F]{2} ){7}[0-9A-F]{2}$/);
  });

  it('8. Ukiyoe Gold Screen: computes contiguous 6-panel zigzag Byobu geometry & directional gold sheen', () => {
    const panels = computeByobuPanelMetrics(6, 1200, 720, 0.65, 1);
    expect(panels).toHaveLength(6);
    expect(panels[0].x0).toBe(0);
    expect(panels[5].x1).toBeCloseTo(1200, 4);
    for (let i = 0; i < panels.length; i++) {
      expect(panels[i].foldSign).toBe(i % 2 === 0 ? 1 : -1);
      expect(panels[i].goldSheen).toBeGreaterThanOrEqual(0.35);
      expect(panels[i].goldSheen).toBeLessThanOrEqual(1);
      expect(panels[i].foldShadow).toBeGreaterThanOrEqual(0.14);
      expect(panels[i].foldShadow).toBeLessThanOrEqual(0.5);
    }
  });

  it('9. Origami Prism Theatre: evaluates analytic crease AO, back-face flip & low-motion safety', () => {
    const flatFront = evaluateOrigamiFoldLighting(0);
    const edgeOn = evaluateOrigamiFoldLighting(Math.PI * 0.5);
    const flatBack = evaluateOrigamiFoldLighting(Math.PI);

    expect(flatFront.showBackAccent).toBe(false);
    expect(flatBack.showBackAccent).toBe(true);
    expect(edgeOn.creaseAo).toBeLessThan(flatFront.creaseAo);
    expect(edgeOn.creaseAo).toBeLessThan(flatBack.creaseAo);
    expect(edgeOn.creaseAo).toBeGreaterThanOrEqual(0.25);

    expect(computeOrigamiFlipProgress(180, 0.9, 0.1)).toBe(0);
    expect(computeOrigamiFlipProgress(260, 0.5, 1)).toBeGreaterThan(1.0);
  });

  it('10. Oscilloscope Bloom Lab: bounds XY Lissajous coordinates strictly & decays phosphor color cleanly', () => {
    const extremeL = new Float32Array([5.0, -4.0, 0.5, 0.0, 1.2]);
    const extremeR = new Float32Array([-3.0, 6.0, -0.5, 0.8, -1.5]);
    const pts = buildLissajousLabPoints(extremeL, extremeR, 640, 360, 240, 180, 0.9, 64);
    expect(pts).toHaveLength(5);
    for (const pt of pts) {
      expect(pt.x).toBeGreaterThanOrEqual(640 - 240);
      expect(pt.x).toBeLessThanOrEqual(640 + 240);
      expect(pt.y).toBeGreaterThanOrEqual(360 - 180);
      expect(pt.y).toBeLessThanOrEqual(360 + 180);
    }

    const p0 = evaluatePhosphorDecayColor(0, 1.6);
    const p1 = evaluatePhosphorDecayColor(0.5, 1.6);
    const p2 = evaluatePhosphorDecayColor(1.5, 1.6);
    expect(p0.alpha).toBe(1);
    expect(p1.alpha).toBeLessThan(p0.alpha);
    expect(p2.alpha).toBeLessThan(p1.alpha);
    expect(p0.r).toBeGreaterThan(p1.r);

    expect(sampleWaveformVoltageOffset(extremeL, 0, 10)).toBe(10);
    expect(sampleWaveformVoltageOffset(extremeL, 0.25, 10)).toBe(-10);
  });

  it('enforces SPDX GPL-3.0, zero 60Hz setState, zero shadowBlur, deterministic export & 41-mode filter UI', () => {
    const kernelSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/v27StageKernels.ts'),
      'utf8'
    );
    expect(kernelSrc.startsWith('// SPDX-License-Identifier: GPL-3.0-only')).toBe(true);

    for (const rel of V27_MODE_FILES) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(src.startsWith('// SPDX-License-Identifier: GPL-3.0-only'), `SPDX header in ${rel}`).toBe(true);
      expect(src, `No useState in ${rel}`).not.toContain('useState(');
      expect(src, `No shadowBlur in ${rel}`).not.toContain('.shadowBlur =');
      expect(src, `No wall-clock Date.now in ${rel}`).not.toContain('Date.now(');
      expect(src, `No performance.now in ${rel}`).not.toContain('performance.now(');
      expect(src, `transparentBg support in ${rel}`).toContain('transparentBg');
      expect(src, `video_export RAF gate in ${rel}`).toContain("surface !== 'video_export'");
      expect(src, `exportRenderFrame listener in ${rel}`).toContain('meloharbor:exportRenderFrame');
      expect(src, `RAF cleanup in ${rel}`).toContain('cancelAnimationFrame');
    }

    const lyricStageSrc = readFileSync(resolve(process.cwd(), 'apps/renderer/src/lyrics/LyricStage.tsx'), 'utf8');
    expect(lyricStageSrc).toContain('stage-preset-cat-all');
    expect(lyricStageSrc).toContain('STAGE_MODE_CATEGORIES');
    expect(lyricStageSrc).toContain('p.isNewInV27');

    const workbenchSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/components/StageWorkbenchModal.tsx'),
      'utf8'
    );
    expect(workbenchSrc).toContain('workbench-mode-cat-all');
    expect(workbenchSrc).toContain('STAGE_MODE_CATEGORIES');
    expect(workbenchSrc).toContain('meta.isNewInV27');
  });

  it('reverse audit: survives NaN/Infinity/zero-dimension/empty-buffer adverse inputs & enforces light-surface contrast', () => {
    // 1. Adverse / malformed numeric inputs across all 10 kernels must NEVER throw or emit NaN/Infinity
    const rNan = evaluatePondRippleRing(Number.NaN, -50, 0, -2);
    expect(rNan.alive).toBe(false);
    expect(Number.isFinite(rNan.radius)).toBe(true);

    const dispNan = evaluatePondWaveDisplacement(
      Number.NaN,
      100,
      [{ x: Number.NaN, y: 0, birthSec: 0, strength: Number.POSITIVE_INFINITY }],
      Number.NaN
    );
    expect(Number.isFinite(dispNan.dx)).toBe(true);
    expect(Number.isFinite(dispNan.height)).toBe(true);

    const koiNan = computeKoiFishPose(Number.NaN, -3, 0, -10);
    expect(Number.isFinite(koiNan.x)).toBe(true);
    expect(Number.isFinite(koiNan.headingRad)).toBe(true);

    expect(generateFrostCrystalBranches(0, 0, Number.NaN, 'ultra')).toEqual([]);
    expect(Number.isFinite(evaluateFrostMeltFraction(Number.POSITIVE_INFINITY))).toBe(true);
    expect(Number.isFinite(computeVinylTonearmAngleRad(Number.NaN))).toBe(true);
    expect(computeVinylArcGlyphPoses([], 0, 0, -10, Number.NaN)).toEqual([]);

    const projNan = projectSynthGridPoint(Number.NaN, Number.NaN, Number.NaN, Number.NaN, 0);
    expect(Number.isFinite(projNan.sx)).toBe(true);
    expect(Number.isFinite(projNan.sy)).toBe(true);

    const roseNan = buildRoseWindowRings(0, -100, Number.NaN);
    expect(roseNan.length).toBeGreaterThanOrEqual(24);
    expect(Number.isFinite(roseNan[0].outerR)).toBe(true);

    expect(decodeCipherText('', 0.5, Number.NaN)).toBe('');

    const byobuNan = computeByobuPanelMetrics(1, 0, -50, Number.NaN, Number.NaN);
    expect(byobuNan.length).toBe(2);
    expect(Number.isFinite(byobuNan[0].goldSheen)).toBe(true);

    const origamiNan = evaluateOrigamiFoldLighting(Number.NaN);
    expect(Number.isFinite(origamiNan.creaseAo)).toBe(true);

    const lissNan = buildLissajousLabPoints(
      [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
      [Number.NaN, -10, 10],
      640,
      360,
      200,
      150,
      Number.NaN
    );
    expect(lissNan).toHaveLength(3);
    for (const pt of lissNan) {
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
    }
    expect(Number.isFinite(sampleWaveformVoltageOffset([Number.NaN], Number.NaN, Number.NaN))).toBe(true);

    // 2. Bright integrated stages declare lightSurface: true and App.tsx consumes resolveStageModeMeta().lightSurface
    expect(resolveStageModeMeta('origami_prism_theatre').lightSurface).toBe(true);
    expect(resolveStageModeMeta('ukiyoe_gold_screen').lightSurface).toBe(true);
    expect(resolveStageModeMeta('risograph_zine').lightSurface).toBe(true);
    expect(resolveStageModeMeta('chroma_construct').lightSurface).toBe(true);
    expect(resolveStageModeMeta('ink_lotus_pond').lightSurface).toBeFalsy();
    expect(resolveStageModeMeta('oscilloscope_bloom_lab').lightSurface).toBeFalsy();

    const appSrc = readFileSync(resolve(process.cwd(), 'apps/renderer/src/App.tsx'), 'utf8');
    expect(appSrc).toContain('resolveStageModeMeta(startidePreset).lightSurface');

    // 3. Transparent export contrast & backward-seek safety guards in key modes
    const ukiyoeSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/UkiyoeGoldScreenMode.tsx'),
      'utf8'
    );
    expect(ukiyoeSrc).toContain("p.transparentBg ? '#fff4d6' : '#17120c'");

    const origamiSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/OrigamiPrismTheatreMode.tsx'),
      'utf8'
    );
    expect(origamiSrc).toContain('p.transparentBg || !foldLight.showBackAccent');
  });
});
