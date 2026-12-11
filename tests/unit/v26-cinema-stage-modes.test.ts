// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  BUILTIN_STAGE_MODE_IDS,
  BUILTIN_STAGE_MODE_META,
  NEW_V26_STAGE_MODE_IDS,
  isBuiltinStageModeId,
  resolveStageModeMeta,
} from '@meloharbor/shared';
import {
  assertStageRegistryConsistency,
  getStageModeEntry,
  isValidStageComponent,
} from '../../apps/renderer/src/stage/registry';
import {
  buildPosterAtlasWall,
  computeFogPersistenceAlpha,
  computeFractalBoltPoints,
  computeGravityDripTracks,
  computeInterludeBouncingBalls,
  computeLedGlitchRowShifts,
  computeLineBoilOffset,
  computePerTokenChromaPx,
  computePoeticBaselineJitters,
  computeSilkWaveGlyphPoses,
  computeWeepingWillowBurst,
  evaluateBlindsLightFactor,
  evaluateMetaballField,
  generatePointCloudSolid,
  projectIsoPoint,
  projectObliqueCylinderGlyphs,
  sampleQuadBezier,
  selectConstructCurtain,
  selectHanabiTemplate,
  selectTyndallRig,
  splitClausePair,
} from '../../apps/renderer/src/stage/modes/cinema/cinemaModeKernels';

describe('v2.6 Cinema Stage Modes (12 bespoke integrated stage effects)', () => {
  it('registers all 12 v2.6 cinema stage modes in shared manifest and renderer registry', () => {
    expect(NEW_V26_STAGE_MODE_IDS.length).toBe(12);
    expect(BUILTIN_STAGE_MODE_IDS.length).toBe(61);
    expect(BUILTIN_STAGE_MODE_META.length).toBe(61);

    const consistency = assertStageRegistryConsistency();
    expect(consistency.ok).toBe(true);
    expect(consistency.count).toBe(61);
    expect(consistency.missing).toEqual([]);

    for (const id of NEW_V26_STAGE_MODE_IDS) {
      expect(isBuiltinStageModeId(id)).toBe(true);
      const meta = resolveStageModeMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.isNewInV26).toBe(true);
      expect(meta.supportsLyrics).toBe(true);
      const entry = getStageModeEntry(id);
      expect(entry.meta.id).toBe(id);
      expect(isValidStageComponent(entry.component)).toBe(true);
    }
  });

  it('computes decaying per-token RGB chromatic aberration, Constructivist curtains & interlude balls', () => {
    expect(computePerTokenChromaPx(-50, true, 1)).toBe(0);
    const peak = computePerTokenChromaPx(0, true, 0.8);
    const mid = computePerTokenChromaPx(120, true, 0.8);
    const tail = computePerTokenChromaPx(600, true, 0.8);
    expect(peak).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(tail);
    expect(tail).toBeLessThan(0.5);

    expect(selectConstructCurtain(0, true)).toBe('celestial_oculus');
    expect(selectConstructCurtain(0, false)).toBe('horizontal_slit');
    const balls = computeInterludeBouncingBalls(1.2, 120, 4);
    expect(balls).toHaveLength(4);
    for (const b of balls) {
      expect(b.bounceY).toBeGreaterThanOrEqual(0);
      expect(b.bounceY).toBeLessThanOrEqual(1);
    }
  });

  it('computes Tyndall light rigs, blinds projection & Bezier morph paths', () => {
    expect(selectTyndallRig(0, true)).toBe('aurora_astrolabe');
    expect(selectTyndallRig(5, false)).toBe('blinds_slats');
    const lit = evaluateBlindsLightFactor(0.5, 0.5, 1.0);
    expect(lit).toBeGreaterThanOrEqual(0.28);
    expect(lit).toBeLessThanOrEqual(1.0);

    const start = sampleQuadBezier(0, 0, 50, 100, 100, 0, 0);
    const end = sampleQuadBezier(0, 0, 50, 100, 100, 0, 1);
    expect(start).toEqual({ x: 0, y: 0 });
    expect(end).toEqual({ x: 100, y: 0 });
  });

  it('computes Hanabi templates, deterministic fractal bolts & weeping-willow firework gravity trails', () => {
    expect(selectHanabiTemplate(0)).toBe('retro_notepad');
    expect(selectHanabiTemplate(5)).toBe('jigsaw_chain');
    const boltA = computeFractalBoltPoints(0, 0, 0, 200, 10, 16, 42);
    const boltB = computeFractalBoltPoints(0, 0, 0, 200, 10, 16, 42);
    expect(boltA).toEqual(boltB);
    expect(boltA).toHaveLength(11);

    const sparks = computeWeepingWillowBurst(400, 200, 0.7, 99, 24, 1);
    expect(sparks).toHaveLength(24);
    expect(sparks[0].trail).toHaveLength(6);
    expect(computeWeepingWillowBurst(400, 200, 3.0, 99, 24, 1)).toEqual([]);
  });

  it('computes isometric Kowloon projection, LED glitch shifts & Mist Window drips/decay', () => {
    const p0 = projectIsoPoint(0, 0, 0, 500, 300, 40);
    expect(p0).toEqual({ x: 500, y: 300 });
    const pUp = projectIsoPoint(0, 0, 2, 500, 300, 40);
    expect(pUp.y).toBe(220);

    const glitchActive = computeLedGlitchRowShifts(25, 8, 123);
    const glitchDone = computeLedGlitchRowShifts(300, 8, 123);
    expect(glitchActive.some((v) => v !== 0)).toBe(true);
    expect(glitchDone.every((v) => v === 0)).toBe(true);

    expect(computeFogPersistenceAlpha(0)).toBe(1);
    expect(computeFogPersistenceAlpha(4)).toBeLessThan(0.4);
    const drips = computeGravityDripTracks([{ x: 100, y: 120, ageSec: 1.5 }], 77);
    expect(drips).toHaveLength(1);
    expect(drips[0].yEnd).toBeGreaterThan(drips[0].yStart);
  });

  it('computes Risograph metaball potential, 10fps boiling jitter & Silk Wave tangent poses', () => {
    const field = evaluateMetaballField(100, 100, [{ x: 100, y: 100, r: 50 }]);
    expect(field).toBeGreaterThan(1000);

    const b1 = computeLineBoilOffset(1.01, 55, 2.5, 10);
    const b2 = computeLineBoilOffset(1.09, 55, 2.5, 10);
    const b3 = computeLineBoilOffset(1.15, 55, 2.5, 10);
    expect(b1).toEqual(b2); // Same 10fps quantized frame
    expect(b3).not.toEqual(b1); // Next 10fps frame steps cleanly

    const poses = computeSilkWaveGlyphPoses(['我', '借', '你', '的', '孤', '单', '难', '还'], 640, 360, 56, 2.1, 24);
    expect(poses).toHaveLength(8);
    expect(poses[7].dropOffset).toBeGreaterThan(0);
  });

  it('computes Poster Atlas wall, Poetic clause splitting, 3D cylinder projections & tunnel point clouds', () => {
    const atlas = buildPosterAtlasWall(
      [{ text: '月下门童喟叹' }, { text: '昨夜太平长安' }, { text: '当天上星河转' }],
      ['曲：许嵩']
    );
    expect(atlas.some((n) => n.isPullQuote)).toBe(true);
    expect(atlas.some((n) => n.text === '曲：许嵩')).toBe(true);

    expect(splitClausePair('月下门童喟叹 昨夜太平长安')).toEqual(['月下门童喟叹', '昨夜太平长安']);
    const jitters = computePoeticBaselineJitters(['昨', '夜', '太', '平'], 12, 60);
    expect(jitters).toHaveLength(4);
    expect(jitters[0]).toBeLessThan(0);
    expect(jitters[1]).toBeGreaterThan(0);

    const cyl = projectObliqueCylinderGlyphs(Array.from('看灯笼血红染寻仇已太晚'), 5, 320, 800);
    expect(cyl.length).toBeGreaterThan(4);
    const peakGlyph = cyl.reduce((best, cur) => (cur.focusWeight > best.focusWeight ? cur : best), cyl[0]);
    expect(peakGlyph.char).toBe('染');
    expect(peakGlyph.focusWeight).toBeGreaterThan(0.95);

    expect(generatePointCloudSolid('cube', 5).length).toBeGreaterThan(50);
    expect(generatePointCloudSolid('cylinder', 5).length).toBeGreaterThan(50);
    expect(generatePointCloudSolid('pyramid', 5).length).toBeGreaterThan(40);
  });
});
