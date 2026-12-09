// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_BACKGROUND_LAYERS,
  BUILTIN_BACKGROUND_LAYER_IDS,
  BUILTIN_LYRIC_LAYERS,
  BUILTIN_LYRIC_LAYER_IDS,
  STAGE_LAYER_COMBINATION_COUNT,
  getLyricLayerMeta,
  isBackgroundLayerId,
  isLyricLayerId,
} from '@meloharbor/shared';
import { tokenizeLyricLine } from '../../apps/renderer/src/stage/core';
import {
  buildFrostNoisePixels,
  computeFrostMeniscusOptical,
  computePhosphorDecayFactor,
  computeRailBounceY,
  createCheckedFbo,
  estimateFboMemoryBytes,
  evaluateAnalyticPondField,
  evaluateCommuterNarrative,
  evaluateLetterpressStampSpring,
  formatTraditionalRollCode,
  packLetterpressGuillotineGrid,
  probeFloatFboSupport,
  sampleLissajousCurve,
  stepFrostRefreezeMask,
  stepStraphangerPendulum,
} from '../../apps/renderer/src/stage/lyrics-layers/phase2Kernels';

describe('M23 Phase 2 — 5 Flagship Optical, Physical & Diorama Kinetic Engines', () => {
  it('registers all 5 Phase 2 lyric layers cleanly (8×29=232 orthogonal combinations)', () => {
    const phase2Ids = [
      'lyric_letterpress_matrix',
      'lyric_raindrop_ink_pond',
      'lyric_frost_etch',
      'lyric_midnight_commuter',
      'lyric_oscilloscope_vector',
    ] as const;

    expect(BUILTIN_LYRIC_LAYERS).toHaveLength(29);
    expect(STAGE_LAYER_COMBINATION_COUNT).toBe(232);

    for (const id of phase2Ids) {
      expect(isLyricLayerId(id)).toBe(true);
      const meta = getLyricLayerMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.isOriginal).toBe(true);
      expect(isBackgroundLayerId(meta.recommendedBgId)).toBe(true);
    }
  });

  describe('0. WebGL2 FBO Float Capability Probe, Fallback Downgrade & <32MB VRAM Cap', () => {
    it('probes float support safely, falls back rgba16f -> rgba8 on incomplete FBO, and stays under 32MB', () => {
      expect(probeFloatFboSupport(null)).toBe('rgba8');

      // Mock WebGL2 where EXT_color_buffer_float exists, but RGBA16F returns incomplete -> must auto-downgrade to RGBA8
      let checkCall = 0;
      const mockGl = {
        TEXTURE_2D: 0x0de1,
        TEXTURE_MIN_FILTER: 0x2801,
        TEXTURE_MAG_FILTER: 0x2800,
        TEXTURE_WRAP_S: 0x2802,
        TEXTURE_WRAP_T: 0x2803,
        LINEAR: 0x2601,
        CLAMP_TO_EDGE: 0x812f,
        RGBA: 0x1908,
        RGBA16F: 0x881a,
        RGBA8: 0x8058,
        HALF_FLOAT: 0x140b,
        UNSIGNED_BYTE: 0x1401,
        FRAMEBUFFER: 0x8d40,
        COLOR_ATTACHMENT0: 0x8ce0,
        FRAMEBUFFER_COMPLETE: 0x8cd5,
        FRAMEBUFFER_INCOMPLETE_ATTACHMENT: 0x8cd6,
        getExtension: (name: string) => (name === 'EXT_color_buffer_float' ? {} : null),
        createTexture: () => ({ id: Math.random() }),
        createFramebuffer: () => ({ id: Math.random() }),
        bindTexture: () => {},
        texParameteri: () => {},
        texImage2D: () => {},
        bindFramebuffer: () => {},
        framebufferTexture2D: () => {},
        checkFramebufferStatus: () => {
          checkCall += 1;
          // Reject first attempt (RGBA16F), accept second attempt (RGBA8)
          return checkCall === 1 ? 0x8cd6 : 0x8cd5;
        },
        deleteFramebuffer: () => {},
        deleteTexture: () => {},
      } as unknown as WebGL2RenderingContext;

      const target = createCheckedFbo(mockGl, 256, 144, true);
      expect(target).not.toBeNull();
      expect(target!.format).toBe('rgba8');
      expect(checkCall).toBe(2);

      // Verify VRAM budget for all Phase 2 FBO allocations stays well below 32MB
      const pondVram =
        estimateFboMemoryBytes(256, 144, 2, 'rgba16f') + estimateFboMemoryBytes(960, 540, 2, 'rgba8');
      const frostVram = estimateFboMemoryBytes(640, 360, 2, 'rgba8');
      const scopeVram = estimateFboMemoryBytes(960, 540, 2, 'rgba8');
      expect(pondVram).toBeLessThan(32 * 1024 * 1024);
      expect(frostVram).toBeLessThan(32 * 1024 * 1024);
      expect(scopeVram).toBeLessThan(32 * 1024 * 1024);
    });
  });

  describe('1. Letterpress Matrix (Guillotine Grid Packer & Underdamped Press Spring)', () => {
    it('packs tokens deterministically with zero grid cell overlap and hero 2x2/3x2 spans', () => {
      const text = '山川湖海化作滚烫诗行';
      const tokens = tokenizeLyricLine({ startMs: 0, endMs: 4000, text, isChorus: true }, { lineIndex: 2 });
      const g1 = packLetterpressGuillotineGrid(tokens, 2, text, 6, 4);
      const g2 = packLetterpressGuillotineGrid(tokens, 2, text, 6, 4);

      expect(g1).toEqual(g2);
      expect(g1.blocks.length).toBeGreaterThanOrEqual(1);

      // Strict cell occupancy uniqueness check
      const seenCells = new Set<string>();
      for (const blk of g1.blocks) {
        expect(blk.col).toBeGreaterThanOrEqual(0);
        expect(blk.row).toBeGreaterThanOrEqual(0);
        expect(blk.col + blk.colSpan).toBeLessThanOrEqual(g1.cols);
        expect(blk.row + blk.rowSpan).toBeLessThanOrEqual(g1.rows);
        for (let r = blk.row; r < blk.row + blk.rowSpan; r++) {
          for (let c = blk.col; c < blk.col + blk.colSpan; c++) {
            const key = `${c},${r}`;
            expect(seenCells.has(key)).toBe(false);
            seenCells.add(key);
          }
        }
      }

      const heroBlock = g1.blocks.find((b) => b.token.tier === 'hero');
      expect(heroBlock).toBeDefined();
      expect(heroBlock!.colSpan * heroBlock!.rowSpan).toBeGreaterThanOrEqual(2);

      // Press spring starts at 1.16, undershoots < 1.0, and settles to ~1.0
      const start = evaluateLetterpressStampSpring(0, 0.7);
      const dip = evaluateLetterpressStampSpring(0.18, 0.7);
      const settled = evaluateLetterpressStampSpring(0.9, 0.7);
      expect(start.scale).toBeCloseTo(1.16, 2);
      expect(dip.scale).toBeLessThan(1.0);
      expect(settled.scale).toBeCloseTo(1.0, 2);
      expect(settled.inkSweep).toBe(1);
      expect(settled.inkBleedPx).toBeGreaterThan(1.0);
      expect(settled.inkBleedPx).toBeLessThanOrEqual(2.2);

      expect(formatTraditionalRollCode(2, 134)).toBe('卷○三 · 02:14');
    });
  });

  describe('2. Raindrop Ink Pond (Analytic Water Ripples, Decay & Bounded Unit Normals)', () => {
    it('evaluates concentric wave attenuation and produces unit normals with nz > 0 & bounded Fresnel', () => {
      const ripples = [
        { x: 0.5, y: 0.5, startSec: 1.0, amp: 0.85, wavelength: 0.065 },
        { x: 0.25, y: 0.65, startSec: 1.2, amp: 0.55, wavelength: 0.08 },
      ];

      const early = evaluateAnalyticPondField(0.56, 0.52, 1.25, ripples);
      const late = evaluateAnalyticPondField(0.56, 0.52, 4.8, ripples);

      const nLen = Math.hypot(...early.normal);
      expect(nLen).toBeCloseTo(1, 5);
      expect(early.normal[2]).toBeGreaterThan(0);
      expect(early.fresnel).toBeGreaterThanOrEqual(0);
      expect(early.fresnel).toBeLessThanOrEqual(1);
      expect(Math.abs(late.height)).toBeLessThan(Math.abs(early.height) + 0.05);
    });
  });

  describe('3. Frost Etch (Dendritic Noise, Monotonic Refreeze & Dual Meniscus Optics)', () => {
    it('generates deterministic frost noise, decays refreeze monotonically, and splits dark/specular rims', () => {
      const p1 = buildFrostNoisePixels(32, 60612);
      const p2 = buildFrostNoisePixels(32, 60612);
      expect(p1.length).toBe(32 * 32 * 4);
      expect(Array.from(p1)).toEqual(Array.from(p2));

      // Monotonic refreeze decay across sequential frames
      let mask = 1.0;
      for (let i = 0; i < 60; i++) {
        const next = stepFrostRefreezeMask(mask, 1 / 60, 0.994);
        expect(next).toBeLessThan(mask);
        expect(next).toBeGreaterThanOrEqual(0);
        mask = next;
      }
      expect(mask).toBeCloseTo(Math.pow(0.994, 60), 3);

      // Opposite gradient directions produce asymmetric Beer-Lambert dark rim vs bright specular meniscus
      const litSide = computeFrostMeniscusOptical(0.45, 0.65, -0.76, 0.65, -0.76);
      const shadowSide = computeFrostMeniscusOptical(0.45, -0.65, 0.76, 0.65, -0.76);
      expect(litSide.specularRim).toBeGreaterThan(0.7);
      expect(shadowSide.darkRim).toBeGreaterThan(0.7);
      expect(shadowSide.specularRim).toBe(0);
    });
  });

  describe('4. Midnight Commuter (Pendulum Stability, Rail Jolt & 3-Habitat Relay)', () => {
    it('keeps straphanger pendulum bounded and stable under strong impulses and switches 3 habitats cleanly', () => {
      let state = { angleRad: 0, angularVel: 0 };
      for (let i = 0; i < 180; i++) {
        state = stepStraphangerPendulum(state, 1 / 60, i < 30 ? 8.0 : 0);
        expect(Number.isFinite(state.angleRad)).toBe(true);
        expect(Math.abs(state.angleRad)).toBeLessThanOrEqual(0.68);
      }
      // After impulse stops, damping settles pendulum angle close to vertical
      expect(Math.abs(state.angleRad)).toBeLessThan(0.25);

      const bounce = computeRailBounceY(0.05, 120);
      expect(bounce).toBeGreaterThanOrEqual(0);
      expect(bounce).toBeLessThanOrEqual(4.5);

      // 3-habitat state transitions + 180ms tunnel flash disabled under reducedMotion
      const verse = evaluateCommuterNarrative({ chorusEnergy: 0.2, lineIndex: 1, tunnelElapsedSec: 2 });
      const station = evaluateCommuterNarrative({ chorusEnergy: 0.48, lineIndex: 2, tunnelElapsedSec: 2 });
      const chorusFlash = evaluateCommuterNarrative({ chorusEnergy: 0.82, lineIndex: 3, tunnelElapsedSec: 0.09 });
      const chorusReduced = evaluateCommuterNarrative({
        chorusEnergy: 0.82,
        lineIndex: 3,
        tunnelElapsedSec: 0.09,
        reducedMotion: true,
      });

      expect(verse.zone).toBe('window_reflection');
      expect(station.zone).toBe('station_lightbox');
      expect(chorusFlash.zone).toBe('bridge_panorama');
      expect(chorusFlash.tunnelFlash).toBeGreaterThan(0.8);
      expect(chorusReduced.tunnelFlash).toBe(0);
      expect(chorusReduced.speedBlur).toBe(0);
    });
  });

  describe('5. Oscilloscope Vector (Lissajous Sampling & Exponential Phosphor Persistence)', () => {
    it('samples bounded XY Lissajous curves across LOD sizes and follows exp(-dt * 3.8) phosphor decay', () => {
      const left = new Float32Array(1024);
      const right = new Float32Array(1024);
      for (let i = 0; i < 1024; i++) {
        const u = (i / 1024) * Math.PI * 2;
        left[i] = Math.sin(u * 3) * 1.4; // intentionally > 1 to test safe clamp
        right[i] = Math.cos(u * 2);
      }

      const pts512 = sampleLissajousCurve(left, right, 512);
      const pts256 = sampleLissajousCurve(left, right, 256);
      expect(pts512).toHaveLength(512);
      expect(pts256).toHaveLength(256);
      for (const pt of pts256) {
        expect(pt.x).toBeGreaterThanOrEqual(-1);
        expect(pt.x).toBeLessThanOrEqual(1);
        expect(pt.y).toBeGreaterThanOrEqual(-1);
        expect(pt.y).toBeLessThanOrEqual(1);
      }

      const fade60 = computePhosphorDecayFactor(1 / 60, 3.8);
      const fade30 = computePhosphorDecayFactor(1 / 30, 3.8);
      expect(fade60).toBeCloseTo(Math.exp(-3.8 / 60), 4);
      expect(fade30).toBeLessThan(fade60);
      expect(fade30).toBeCloseTo(fade60 * fade60, 3);
    });
  });

  describe('6. Forward & Reverse Stage Bijection and Static Safety Invariants (Phase 0/1/2)', () => {
    it('enforces exact 1:1 bijection between shared layer registries and host routers', () => {
      const lyricHostSrc = readFileSync(
        resolve(process.cwd(), 'apps/renderer/src/stage/lyrics-layers/index.tsx'),
        'utf8'
      );
      const bgHostSrc = readFileSync(
        resolve(process.cwd(), 'apps/renderer/src/stage/backgrounds/index.tsx'),
        'utf8'
      );

      const lyricCases = [...lyricHostSrc.matchAll(/case\s+'(lyric_[^']+)'\s*:/g)].map((m) => m[1]);
      const bgCases = [...bgHostSrc.matchAll(/case\s+'(bg_[^']+)'\s*:/g)].map((m) => m[1]);

      // No duplicate cases
      expect(new Set(lyricCases).size).toBe(lyricCases.length);
      expect(new Set(bgCases).size).toBe(bgCases.length);

      // Exact forward & reverse set equality
      expect([...lyricCases].sort()).toEqual([...BUILTIN_LYRIC_LAYER_IDS].sort());
      expect(BUILTIN_LYRIC_LAYERS.map((l) => l.id).sort()).toEqual([...BUILTIN_LYRIC_LAYER_IDS].sort());

      expect([...bgCases].sort()).toEqual([...BUILTIN_BACKGROUND_LAYER_IDS].sort());
      expect(BUILTIN_BACKGROUND_LAYERS.map((b) => b.id).sort()).toEqual([...BUILTIN_BACKGROUND_LAYER_IDS].sort());
    });

    it('enforces zero React setState, zero shadowBlur, valid SPDX headers, and cached WebGL uniforms across all Phase 0/1/2 stage modules', () => {
      const stageFiles = [
        'apps/renderer/src/stage/core/index.ts',
        'apps/renderer/src/stage/core/lyricTokenEngine.ts',
        'apps/renderer/src/stage/core/layoutPacker.ts',
        'apps/renderer/src/stage/core/springCameraRig.ts',
        'apps/renderer/src/stage/core/audioEnvelopeFilter.ts',
        'apps/renderer/src/stage/core/glyphAtlasPool.ts',
        'apps/renderer/src/stage/core/postComposer.ts',
        'apps/renderer/src/stage/backgrounds/PorcelainFoldBg.tsx',
        'apps/renderer/src/stage/backgrounds/HalftonePaperBg.tsx',
        'apps/renderer/src/stage/lyrics-layers/KineticHudLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/phase1Kernels.ts',
        'apps/renderer/src/stage/lyrics-layers/editorial/PrismFractureLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/spatial3d/MobiusRibbonLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/spatial3d/OrigamiFoldLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/spatial3d/SplitFlapLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/experimental/ZineCollageLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/phase2Kernels.ts',
        'apps/renderer/src/stage/lyrics-layers/editorial/LetterpressMatrixLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/optical/RaindropInkPondLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/optical/FrostEtchLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/diorama/MidnightCommuterLayer.tsx',
        'apps/renderer/src/stage/lyrics-layers/experimental/OscilloscopeVectorLayer.tsx',
      ];

      for (const rel of stageFiles) {
        const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
        expect(src.startsWith('// SPDX-License-Identifier: GPL-3.0-only'), `SPDX header in ${rel}`).toBe(true);
        expect(src, `no useState/setState calls in ${rel}`).not.toMatch(/\buseState\s*[<(]|\bsetState\s*\(/);
        expect(src, `no Canvas2D shadowBlur in ${rel}`).not.toMatch(/\.shadowBlur\s*=/);

        // Guard against per-frame gl.getUniformLocation calls inside RAF loops
        const renderLoopIdx = src.indexOf('const renderFrame');
        if (renderLoopIdx !== -1) {
          const loopSlice = src.slice(renderLoopIdx);
          expect(loopSlice, `no per-frame getUniformLocation in ${rel}`).not.toContain('getUniformLocation(');
        }
      }
    });
  });
});
