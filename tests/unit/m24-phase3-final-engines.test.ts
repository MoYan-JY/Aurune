// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_BACKGROUND_LAYERS,
  BUILTIN_LYRIC_LAYERS,
  BUILTIN_LYRIC_LAYER_IDS,
  BUILTIN_STAGE_MODE_META,
  LYRIC_LAYER_CATEGORIES,
  STAGE_LAYER_COMBINATION_COUNT,
  getLyricLayerCategory,
  getLyricLayerMeta,
  getLyricLayersByCategory,
  isBackgroundLayerId,
  isLyricLayerId,
} from '@meloharbor/shared';
import { tokenizeLyricLine } from '../../apps/renderer/src/stage/core/lyricTokenEngine';
import {
  buildCrtWallLayout,
  buildUkiyoeScreenPanels,
  computeArmillaryRingTargets,
  computeGoldLeafSheen,
  computeMagneticKerningEm,
  computeMoireDutyCycle,
  evaluateAaStripe,
  evaluateBuoyantDrift,
  evaluateCadRollupValue,
  evaluateFerrofluidSurface,
  evaluateHurterDriffieldCurve,
  evaluateMoireGrating,
  evaluateProceduralCaustics,
  evaluateSolarizationFlash,
  evaluateVermilionSealStamp,
  evaluateVhsTrackingNoise,
  eulerToQuat,
  formatFilmEdgeCode,
  slerpQuaternion,
  solveCadDimensionAnnotations,
} from '../../apps/renderer/src/stage/lyrics-layers/phase3Kernels';

describe('M24 Phase 3 — Final 8 Kinetic Lyric Engines, 6-Group Catalog (8×29=232) & Full Export/OBS Audit', () => {
  it('registers all 29 lyric layers across 6 valid categories with 8×29=232 orthogonal combinations', () => {
    const phase3Ids = [
      'lyric_moire_kinetic',
      'lyric_blueprint_cad',
      'lyric_underwater_caustics',
      'lyric_ferrofluid_pulse',
      'lyric_darkroom_silver',
      'lyric_celestial_armillary',
      'lyric_retro_vhs_arcade',
      'lyric_ukiyoe_screen',
    ] as const;

    expect(BUILTIN_BACKGROUND_LAYERS).toHaveLength(8);
    expect(BUILTIN_LYRIC_LAYERS).toHaveLength(29);
    expect(BUILTIN_LYRIC_LAYER_IDS).toHaveLength(29);
    expect(STAGE_LAYER_COMBINATION_COUNT).toBe(232);
    expect(LYRIC_LAYER_CATEGORIES).toHaveLength(6);

    for (const id of phase3Ids) {
      expect(isLyricLayerId(id)).toBe(true);
      const meta = getLyricLayerMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.isOriginal).toBe(true);
      expect(isBackgroundLayerId(meta.recommendedBgId)).toBe(true);
    }

    // Every single one of the 29 layers has a valid category and recommendedBgId
    const validCategories = new Set(LYRIC_LAYER_CATEGORIES.map((c) => c.id));
    let categoryTotal = 0;
    for (const cat of LYRIC_LAYER_CATEGORIES) {
      const items = getLyricLayersByCategory(cat.id);
      expect(items.length).toBeGreaterThan(0);
      categoryTotal += items.length;
    }
    expect(categoryTotal).toBe(29);
    expect(getLyricLayersByCategory('all')).toHaveLength(29);

    for (const layer of BUILTIN_LYRIC_LAYERS) {
      expect(validCategories.has(getLyricLayerCategory(layer))).toBe(true);
      expect(isBackgroundLayerId(layer.recommendedBgId)).toBe(true);
    }
  });

  describe('1. Scheme 03 — Moiré Kinetic (AA Stripe, Duty Closure & Comfort Throttling)', () => {
    it('keeps analytic AA stripe bounded [0,1], closes word duty 35%->100%->0%, and throttles eco/reducedMotion', () => {
      for (let i = 0; i < 20; i++) {
        const s = evaluateAaStripe(i * 0.13, 0.48, 0.04);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
      }

      expect(computeMoireDutyCycle(0, false, false, 0)).toBeCloseTo(0.35, 3);
      expect(computeMoireDutyCycle(0.5, true, false, 0)).toBeGreaterThan(0.8);
      expect(computeMoireDutyCycle(1, false, true, 0)).toBe(1);
      expect(computeMoireDutyCycle(1, false, true, 1)).toBe(0);

      const ultra = evaluateMoireGrating({
        subBass: 0.8,
        beatPhase: 0.4,
        snareImpulse: 0.9,
        qualityTier: 'ultra',
        reducedMotion: false,
      });
      const eco = evaluateMoireGrating({
        subBass: 0.8,
        beatPhase: 0.4,
        snareImpulse: 0.9,
        qualityTier: 'eco',
        reducedMotion: false,
      });
      const reduced = evaluateMoireGrating({
        subBass: 0.8,
        beatPhase: 0.4,
        snareImpulse: 0.9,
        qualityTier: 'ultra',
        reducedMotion: true,
      });

      expect(ultra.frequencyScale).toBe(1);
      expect(ultra.snareInvertFlash).toBeGreaterThan(0.5);
      expect(eco.frequencyScale).toBe(0.5);
      expect(eco.snareInvertFlash).toBe(0);
      expect(reduced.frequencyScale).toBe(0.5);
      expect(reduced.snareInvertFlash).toBe(0);
    });
  });

  describe('2. Scheme 04 — Blueprint CAD (Collision-Free Dimension Annotations & Numeric Rollup)', () => {
    it('pushes CAD callout boxes clear of obstacle boxes and converges rollup values cleanly', () => {
      const union = { x: 100, y: 100, width: 342, height: 148 };
      const obstacles = [
        union,
        { x: 220, y: 55, width: 100, height: 28 }, // intentionally placed over default top label
      ];
      const callouts = solveCadDimensionAnnotations(union, obstacles, 18.5);
      expect(callouts).toHaveLength(3);

      const topCallout = callouts.find((c) => c.kind === 'width')!;
      expect(topCallout.targetValue).toBe(342);
      // Must be pushed upward above obstacle y=55
      expect(topCallout.labelBox.y + topCallout.labelBox.height).toBeLessThanOrEqual(55);

      expect(evaluateCadRollupValue(342, 0, 0.24)).toBe(0);
      expect(evaluateCadRollupValue(342, 0.12, 0.24)).toBeGreaterThan(200);
      expect(evaluateCadRollupValue(342, 0.24, 0.24)).toBe(342);
    });
  });

  describe('3. Scheme 07 — Underwater Caustics (Bounded Iterative Field & Buoyancy)', () => {
    it('evaluates bounded procedural caustics across 1/3/5 octaves and ±2.5° buoyant tilt', () => {
      for (const oct of [1, 3, 5]) {
        for (let i = 0; i < 12; i++) {
          const val = evaluateProceduralCaustics(i * 0.08, (i * 0.11) % 1, 2.4, oct);
          expect(Number.isFinite(val)).toBe(true);
          expect(val).toBeGreaterThanOrEqual(0);
          expect(val).toBeLessThanOrEqual(1);
        }
      }

      const drift = evaluateBuoyantDrift(1.7, 3, false);
      expect(Math.abs(drift.tiltRad)).toBeLessThanOrEqual((2.5 * Math.PI) / 180 + 1e-6);
      const calm = evaluateBuoyantDrift(1.7, 3, true);
      expect(Math.abs(calm.tiltRad)).toBeLessThan(Math.abs(drift.tiltRad) + 1e-6);
    });
  });

  describe('4. Scheme 08 — Ferrofluid Pulse (Normalized Spike Normals & Magnetic Kerning)', () => {
    it('extrudes spikes with exact unit-length perturbed normals and bounded magnetic kerning', () => {
      const dirs: Array<[number, number, number]> = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
        [1, 1, 1],
        [-0.6, 0.5, -0.6],
      ];
      for (const [dx, dy, dz] of dirs) {
        const sample = evaluateFerrofluidSurface(dx, dy, dz, 1.8, 0.45);
        expect(sample.radius).toBeGreaterThanOrEqual(1.0);
        const nLen = Math.hypot(...sample.normal);
        expect(nLen).toBeCloseTo(1.0, 5);
      }

      expect(computeMagneticKerningEm(1, false)).toBeCloseTo(0.18, 4);
      expect(computeMagneticKerningEm(1, true)).toBe(0);
    });
  });

  describe('5. Scheme 09 — Darkroom Silver (Monotonic Hurter-Driffield Curve & Solarization)', () => {
    it('evaluates strictly monotonic silver-halide S-curve and reducedMotion-safe solarization flash', () => {
      let prev = -1;
      for (let i = 0; i <= 20; i++) {
        const d = evaluateHurterDriffieldCurve(i / 20);
        expect(d).toBeGreaterThanOrEqual(prev);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(1);
        prev = d;
      }
      expect(evaluateHurterDriffieldCurve(0)).toBeCloseTo(0, 4);
      expect(evaluateHurterDriffieldCurve(1)).toBeCloseTo(1, 4);

      expect(evaluateSolarizationFlash(0.06, 0.85, false)).toBeGreaterThan(0.3);
      expect(evaluateSolarizationFlash(0.06, 0.85, true)).toBe(0);
      expect(evaluateSolarizationFlash(0.2, 0.85, false)).toBe(0);
      expect(formatFilmEdgeCode(23, 198)).toBe('AURUNE HP5 · 24A · 03:18');
    });
  });

  describe('6. Scheme 11 — Celestial Armillary (Shortest-Arc Unit Quaternion Slerp)', () => {
    it('maintains unit quaternion norm throughout slerp and builds active/chorus armillary rings', () => {
      const qa = eulerToQuat(0.2, 0.4, -0.3);
      const qb = eulerToQuat(-0.7, 1.2, 0.5);
      for (let i = 0; i <= 10; i++) {
        const q = slerpQuaternion(qa, qb, i / 10);
        expect(Math.hypot(...q)).toBeCloseTo(1.0, 5);
      }

      const rings = computeArmillaryRingTargets(4, 2, 0.85, 3.2, false);
      expect(rings).toHaveLength(4);
      expect(rings.filter((r) => r.isActive)).toHaveLength(1);
      expect(rings[2].isActive).toBe(true);
      for (const r of rings) {
        expect(Math.hypot(...r.quaternion)).toBeCloseTo(1.0, 5);
      }
    });
  });

  describe('7. Scheme 15 — Retro VHS Arcade (CRT Wall Sub-UV Tiling & Tracking Tear)', () => {
    it('generates 16 ultra / 9 balanced monitors with seamless [0,1]x[0,1] main-wall sub-UV area coverage', () => {
      const ultra = buildCrtWallLayout('ultra');
      const balanced = buildCrtWallLayout('balanced');
      expect(ultra).toHaveLength(16);
      expect(balanced).toHaveLength(9);

      for (const wall of [ultra, balanced]) {
        const mains = wall.filter((m) => m.role === 'wall_main');
        const totalUvArea = mains.reduce((acc, m) => {
          const [u0, v0, u1, v1] = m.uvRect;
          expect(u1).toBeGreaterThan(u0);
          expect(v1).toBeGreaterThan(v0);
          expect(u0).toBeGreaterThanOrEqual(0);
          expect(u1).toBeLessThanOrEqual(1);
          expect(v0).toBeGreaterThanOrEqual(0);
          expect(v1).toBeLessThanOrEqual(1);
          return acc + (u1 - u0) * (v1 - v0);
        }, 0);
        expect(totalUvArea).toBeCloseTo(1.0, 5);
      }

      expect(evaluateVhsTrackingNoise(0.02, 0.8, false)).toBeGreaterThan(0.6);
      expect(evaluateVhsTrackingNoise(0.02, 0.8, true)).toBeLessThan(0.25);
    });
  });

  describe('8. Scheme 16 — Ukiyo-e Folding Screen (6-Panel Seamless Zig-Zag & Seal Stamp)', () => {
    it('connects all 6 folding panels seamlessly at hinges, flattens in eco, and stamps vermilion seal', () => {
      const ultraPanels = buildUkiyoeScreenPanels('ultra', 0.28, 1.28, 3.1);
      const ecoPanels = buildUkiyoeScreenPanels('eco', 0.28, 1.28, 3.1);
      expect(ultraPanels).toHaveLength(6);
      expect(ecoPanels).toHaveLength(6);

      // Verify exact edge-to-edge continuity between adjacent panels (zero seam gap!)
      for (let i = 0; i < 5; i++) {
        const a = ultraPanels[i];
        const b = ultraPanels[i + 1];
        const aRightX = a.centerX + Math.cos(a.yawRad) * (a.width * 0.5);
        const aRightZ = a.centerZ - Math.sin(a.yawRad) * (a.width * 0.5);
        const bLeftX = b.centerX - Math.cos(b.yawRad) * (b.width * 0.5);
        const bLeftZ = b.centerZ + Math.sin(b.yawRad) * (b.width * 0.5);
        expect(aRightX).toBeCloseTo(bLeftX, 5);
        expect(aRightZ).toBeCloseTo(bLeftZ, 5);
      }

      // Eco tier flattens all panels into a planar 2D scroll
      for (const p of ecoPanels) {
        expect(p.yawRad).toBe(0);
        expect(p.centerZ).toBeCloseTo(0, 5);
      }

      const sheen = computeGoldLeafSheen(ultraPanels[0].normal, 0.28);
      expect(sheen).toBeGreaterThan(0.9);
      expect(sheen).toBeLessThanOrEqual(1.0);

      const startStamp = evaluateVermilionSealStamp(0);
      const endStamp = evaluateVermilionSealStamp(0.14);
      expect(startStamp.scale).toBeCloseTo(1.35, 3);
      expect(endStamp.scale).toBeCloseTo(1.0, 3);
      expect(endStamp.alpha).toBe(1);
    });
  });

  describe('9. Full Phase 1–3 (All 18 New Engines) Export Determinism, Alpha & Redline Audit', () => {
    it('enforces SPDX, deterministic video_export hooks, zero setState/shadowBlur, and cached WebGL uniforms across all 18 engines', () => {
      const all18Engines = [
        // Phase 1 (5)
        'apps/renderer/src/stage/lyrics-layers/editorial/PrismFractureLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/spatial3d/MobiusRibbonLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/spatial3d/OrigamiFoldLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/spatial3d/SplitFlapLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/experimental/ZineCollageLayer.tsx',
        // Phase 2 (5)
        'apps/renderer/src/stage/lyrics-layers/editorial/LetterpressMatrixLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/optical/RaindropInkPondLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/optical/FrostEtchLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/diorama/MidnightCommuterLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/experimental/OscilloscopeVectorLayer.tsx',
        // Phase 3 (8)
        'apps/renderer/src/stage/lyrics-layers/editorial/MoireKineticLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/editorial/BlueprintCadLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/optical/UnderwaterCausticsLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/optical/FerrofluidPulseLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/optical/DarkroomSilverLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/spatial3d/CelestialArmillaryLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/diorama/RetroVhsArcadeLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/diorama/UkiyoeScreenLayer.tsx',
      ];

      expect(all18Engines).toHaveLength(18);

      for (const rel of all18Engines) {
        const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
        expect(src.startsWith('// SPDX-License-Identifier: GPL-3.0-only'), `SPDX in ${rel}`).toBe(true);
        expect(src, `no Date.now() wall-clock drift in ${rel}`).not.toContain('Date.now(');
        expect(src, `exportRenderFrame listener in ${rel}`).toContain('meloharbor:exportRenderFrame');
        expect(src, `video_export RAF guard in ${rel}`).toContain("surface !== 'video_export'");
        expect(src, `deterministicSynthetic export audio in ${rel}`).toContain('deterministicSynthetic');
        expect(src, `no useState/setState in ${rel}`).not.toMatch(/\buseState\s*[<(]|\bsetState\s*\(/);
        expect(src, `no Canvas2D shadowBlur in ${rel}`).not.toMatch(/\.shadowBlur\s*=/);
        expect(src, `cancelAnimationFrame cleanup in ${rel}`).toContain('cancelAnimationFrame');

        const renderIdx = src.indexOf('const renderFrame');
        if (renderIdx !== -1) {
          expect(src.slice(renderIdx), `no per-frame getUniformLocation in ${rel}`).not.toContain(
            'getUniformLocation('
          );
        }
      }

      // Verify specific Phase 3 visual/geometric audit invariants
      const armillarySrc = readFileSync(
        resolve(process.cwd(), 'apps/renderer/src/stage/lyrics-layers/spatial3d/CelestialArmillaryLayer.tsx'),
        'utf8'
      );
      expect(armillarySrc).toContain('geo.rotateY(-Math.PI * 0.5)');

      const darkroomSrc = readFileSync(
        resolve(process.cwd(), 'apps/renderer/src/stage/lyrics-layers/optical/DarkroomSilverLayer.tsx'),
        'utf8'
      );
      expect(darkroomSrc).toContain('tex.b * tex.a * step(0.5, 1.0 - tex.g)');
    });

    it('enforces Beta v3.1.0 visual, timing, taskbar, and unique Aurune naming regressions', () => {
      // 1. Unique Aurune mode names: zero Folia / MineRadio overlapping display labels
      const bannedNames = [
        '隐现', '漫游', '莫奈', '商籁', '凝彩', '雾笺', '隐喻', '花火', '町景',
        '时计', '镜台', '阶梯宋体', '凝影', '浮影',
      ];
      const allLabels = [
        ...BUILTIN_BACKGROUND_LAYERS.flatMap((b) => [b.name, b.shortName]),
        ...BUILTIN_LYRIC_LAYERS.flatMap((l) => [l.name, l.shortName]),
        ...BUILTIN_STAGE_MODE_META.map((m) => m.name),
      ];
      expect(allLabels.length).toBeGreaterThan(60);
      for (const label of allLabels) {
        expect(typeof label).toBe('string');
        for (const banned of bannedNames) {
          expect(label, `Mode label "${label}" must not overlap "${banned}"`).not.toContain(banned);
        }
      }

      // 2. Vocal-cadence fallback timing does not stretch 5 CJK chars across an 11s instrumental gap
      const tokens = tokenizeLyricLine({ startMs: 1000, endMs: 12000, text: '沧海一声笑' });
      const allChars = tokens.flatMap((t) => t.chars);
      expect(allChars.length).toBe(5);
      const lastChar = allChars[allChars.length - 1];
      expect(lastChar.endMs - 1000).toBeLessThan(3500);

      // 3. Retro VHS Arcade uses a single uncut central widescreen hero monitor (uvRect [0,0,1,1])
      const vhsLayout = buildCrtWallLayout('ultra');
      const heroScreens = vhsLayout.filter((s) => s.role === 'wall_main');
      expect(heroScreens).toHaveLength(1);
      expect(heroScreens[0].uvRect).toEqual([0, 0, 1, 1]);

      // 4. Möbius upright front UV, Oscilloscope stroke-by-stroke beam, Ferrofluid SDF raymarch,
      //    Armillary aspect compensation, and taskbar widget fullscreen occlusion + drag
      const mobiusSrc = readFileSync(
        resolve(process.cwd(), 'apps/renderer/src/stage/lyrics-layers/spatial3d/MobiusRibbonLayer.tsx'),
        'utf8'
      );
      expect(mobiusSrc).toContain('fract(0.25 - vUv.x + u_playheadU), 1.0 - vUv.y');

      const oscSrc = readFileSync(
        resolve(process.cwd(), 'apps/renderer/src/stage/lyrics-layers/experimental/OscilloscopeVectorLayer.tsx'),
        'utf8'
      );
      expect(oscSrc).toContain('getGlyphStrokePolylines');

      const ferroSrc = readFileSync(
        resolve(process.cwd(), 'apps/renderer/src/stage/lyrics-layers/optical/FerrofluidPulseLayer.tsx'),
        'utf8'
      );
      expect(ferroSrc).toContain('InstancedMesh');
      expect(ferroSrc).not.toContain('IcosahedronGeometry');

      const armillarySrc = readFileSync(
        resolve(process.cwd(), 'apps/renderer/src/stage/lyrics-layers/spatial3d/CelestialArmillaryLayer.tsx'),
        'utf8'
      );
      expect(armillarySrc).toContain('aspectCompX');
      expect(armillarySrc).toContain('STAR_CORE_FRAG');

      const mainSrc = readFileSync(resolve(process.cwd(), 'apps/desktop/src/main.ts'), 'utf8');
      expect(mainSrc).toContain('isAnyFullscreenOccludingTaskbar');
      expect(mainSrc).toContain('taskbarWidgetCustomX');
    });
  });
});
