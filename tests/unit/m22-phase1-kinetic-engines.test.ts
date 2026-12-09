// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  BUILTIN_LYRIC_LAYERS,
  STAGE_LAYER_COMBINATION_COUNT,
  getLyricLayerMeta,
  isBackgroundLayerId,
  isLyricLayerId,
} from '@meloharbor/shared';
import {
  ORIGAMI_SHEET_HEIGHT,
  ORIGAMI_SHEET_WIDTH,
  ORIGAMI_TOPOLOGIES,
  SPLIT_FLAP_COLS,
  SPLIT_FLAP_ROWS,
  SplitFlapBoardState,
  buildMobiusRibbonBuffers,
  computeAnalyticalCreaseAo,
  computeFlapShade,
  computePrismRefractionOffsets,
  computeReadingGateWeight,
  computeZineCardStyle,
  easeOrigamiUnfold,
  evaluateFlapFlipMotion,
  evaluateMobiusPoint,
  evaluateOrigamiPanels,
  findNearestVoronoiCell,
  generateTornPaperContour,
  generateVoronoiSites,
  quantizeStopMotionTime,
  selectOrigamiTopology,
} from '../../apps/renderer/src/stage/lyrics-layers/phase1Kernels';

describe('M22 Phase 1 — 5 Flagship Kinetic Lyric Engines (Registry & Pure Kernels)', () => {
  it('registers all 5 Phase 1 kinetic lyric layers cleanly alongside existing 11 layers (8×16=128)', () => {
    const phase1Ids = [
      'lyric_prism_fracture',
      'lyric_mobius_ribbon',
      'lyric_origami_fold',
      'lyric_split_flap',
      'lyric_zine_collage',
    ] as const;

    expect(BUILTIN_LYRIC_LAYERS.length).toBeGreaterThanOrEqual(16);
    expect(STAGE_LAYER_COMBINATION_COUNT).toBe(8 * BUILTIN_LYRIC_LAYERS.length);

    for (const id of phase1Ids) {
      expect(isLyricLayerId(id)).toBe(true);
      const meta = getLyricLayerMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.isOriginal).toBe(true);
      expect(isBackgroundLayerId(meta.recommendedBgId)).toBe(true);
    }
  });

  describe('1. Prism Fracture (Voronoi Facet Lookup & RGB 3-Channel Dispersion)', () => {
    it('generates deterministic stratified Voronoi sites for ultra/balanced/eco and resolves nearest cell', () => {
      const ultraSites = generateVoronoiSites(26, 42);
      const ultraSitesRepeat = generateVoronoiSites(26, 42);
      const balancedSites = generateVoronoiSites(16, 42);
      const ecoSites = generateVoronoiSites(8, 42);

      expect(ultraSites).toHaveLength(26);
      expect(balancedSites).toHaveLength(16);
      expect(ecoSites).toHaveLength(8);
      expect(ultraSites).toEqual(ultraSitesRepeat);

      // Querying exact site coordinates must return that exact cell index with distance ~0
      const target = ultraSites[11];
      const hit = findNearestVoronoiCell(target.x, target.y, ultraSites);
      expect(hit.cellIndex).toBe(11);
      expect(hit.distance).toBeLessThan(1e-6);
      expect(hit.edgeDistance).toBeGreaterThan(0);
    });

    it('computes differential R(1.05x)/G(1.00x)/B(0.95x) refraction offsets and eco single-channel fallback', () => {
      const site = generateVoronoiSites(16, 99)[4];
      const active = computePrismRefractionOffsets({
        site,
        isActiveCell: true,
        fractureOffsetUv: 0.02,
        subBass: 0.6,
        beatImpulse: 0.9,
      });
      const inactive = computePrismRefractionOffsets({
        site,
        isActiveCell: false,
        fractureOffsetUv: 0.02,
        subBass: 0.6,
        beatImpulse: 0.9,
      });
      const eco = computePrismRefractionOffsets({
        site,
        isActiveCell: true,
        fractureOffsetUv: 0.02,
        subBass: 0.6,
        beatImpulse: 0.9,
        ecoSingleChannel: true,
      });

      expect(active.dispersionWidth).toBeGreaterThan(inactive.dispersionWidth);
      expect(active.rOffset).not.toEqual(active.bOffset);
      expect(eco.dispersionWidth).toBe(0);
      expect(eco.rOffset).toEqual(eco.gOffset);
      expect(eco.gOffset).toEqual(eco.bOffset);
    });
  });

  describe('2. Möbius Ribbon (Parametric 180° Twist Continuity & Reading Gate)', () => {
    it('evaluates non-orientable Möbius strip continuity, 180° half-twist, and unit normals', () => {
      const centerStart = evaluateMobiusPoint(0, 0, 3.2, 0.72);
      const centerEnd = evaluateMobiusPoint(Math.PI * 2, 0, 3.2, 0.72);
      // Centerline (v = 0) forms a seamless closed loop
      expect(centerStart.position[0]).toBeCloseTo(centerEnd.position[0], 5);
      expect(centerStart.position[1]).toBeCloseTo(centerEnd.position[1], 5);
      expect(centerStart.position[2]).toBeCloseTo(centerEnd.position[2], 5);

      // Edge (v = +w at u = 0) maps to opposite edge (v = -w at u = 2π) due to 180° twist
      const edgeTop0 = evaluateMobiusPoint(0, 0.72, 3.2, 0.72);
      const edgeBot2Pi = evaluateMobiusPoint(Math.PI * 2, -0.72, 3.2, 0.72);
      expect(edgeTop0.position[0]).toBeCloseTo(edgeBot2Pi.position[0], 5);
      expect(edgeTop0.position[1]).toBeCloseTo(edgeBot2Pi.position[1], 5);
      expect(edgeTop0.position[2]).toBeCloseTo(edgeBot2Pi.position[2], 5);

      // Unit normal length == 1
      const nLen = Math.hypot(...edgeTop0.normal);
      expect(nLen).toBeCloseTo(1, 5);
    });

    it('builds valid BufferGeometry buffers across 200/120/64 LOD tiers and wrap-around Gaussian gate', () => {
      const ultra = buildMobiusRibbonBuffers(200, 10);
      const balanced = buildMobiusRibbonBuffers(120, 10);
      const eco = buildMobiusRibbonBuffers(64, 10);

      expect(ultra.triangleCount).toBe(200 * 10 * 2);
      expect(balanced.triangleCount).toBe(120 * 10 * 2);
      expect(eco.triangleCount).toBe(64 * 10 * 2);
      expect(eco.positions.length).toBe(eco.vertexCount * 3);
      expect(eco.uvs.length).toBe(eco.vertexCount * 2);
      for (let i = 0; i < eco.positions.length; i++) {
        expect(Number.isFinite(eco.positions[i])).toBe(true);
      }

      // Wrap-around circular Gaussian reading gate across the 0/1 seam
      expect(computeReadingGateWeight(0.5, 0.5)).toBeCloseTo(1, 5);
      expect(computeReadingGateWeight(0.99, 0.01)).toBeGreaterThan(0.9);
      expect(computeReadingGateWeight(0.0, 0.5)).toBeLessThan(0.01);
    });
  });

  describe('3. Origami Fold (5 Topologies, < 50 Triangles & Analytical Crease AO)', () => {
    it('evaluates all 5 topologies under 50 triangles with bounded analytical crease AO [0.32..1.0]', () => {
      expect(ORIGAMI_TOPOLOGIES).toHaveLength(5);
      expect(selectOrigamiTopology(0)).toBe('diagonal');
      expect(selectOrigamiTopology(5)).toBe('diagonal');

      expect(computeAnalyticalCreaseAo(0)).toBeCloseTo(1.0, 4);
      expect(computeAnalyticalCreaseAo(Math.PI)).toBeCloseTo(0.32, 4);
      expect(easeOrigamiUnfold(0)).toBe(0);
      expect(easeOrigamiUnfold(1)).toBe(1);

      for (const topo of ORIGAMI_TOPOLOGIES) {
        const folded = evaluateOrigamiPanels(topo, 0, 0, 0);
        const flat = evaluateOrigamiPanels(topo, 1, 0, 0);
        const beatTick = evaluateOrigamiPanels(topo, 1, 1.0, 0.8);

        expect(folded.totalTriangles).toBeLessThan(50);
        expect(flat.panels.length).toBe(folded.panels.length);

        // Total panel surface area must match exact 6.4 × 2.6 sheet area (zero seam gaps / overlaps)
        const totalArea = flat.panels.reduce((acc, p) => acc + p.width * p.height, 0);
        expect(totalArea).toBeCloseTo(ORIGAMI_SHEET_WIDTH * ORIGAMI_SHEET_HEIGHT, 2);

        for (let i = 0; i < flat.panels.length; i++) {
          expect(folded.panels[i].creaseAo).toBeGreaterThanOrEqual(0.32);
          expect(folded.panels[i].creaseAo).toBeLessThanOrEqual(1.0);
          expect(flat.panels[i].creaseAo).toBeGreaterThanOrEqual(folded.panels[i].creaseAo);
        }
        // Beat impulse introduces subtle micro-angle vibration
        const maxFoldDelta = Math.max(
          ...beatTick.panels.map((p, idx) => Math.abs(p.foldAngleRad - flat.panels[idx].foldAngleRad))
        );
        expect(maxFoldDelta).toBeGreaterThan(0.005);
      }
    });
  });

  describe('4. Split-Flap Terminal (12×4 Cascade State Machine, Gravity Flip & Cosine Shading)', () => {
    it('computes exact cosine shading (0.4 + 0.6*cos θ) and 2-stage gravity flip with 12% bounce', () => {
      expect(computeFlapShade(0)).toBeCloseTo(1.0, 4);
      expect(computeFlapShade(Math.PI * 0.5)).toBeCloseTo(0.4, 4);

      const topStage = evaluateFlapFlipMotion(0.25);
      expect(topStage.phase).toBe('top_falling');
      expect(topStage.bounceScale).toBe(0);

      const bottomDrop = evaluateFlapFlipMotion(0.65);
      expect(bottomDrop.phase).toBe('bottom_landing');

      const bouncePeak = evaluateFlapFlipMotion(0.96);
      expect(bouncePeak.phase).toBe('bottom_landing');
      expect(bouncePeak.bounceScale).toBeGreaterThan(0.05);
      expect(bouncePeak.bounceScale).toBeLessThanOrEqual(0.12);
    });

    it('runs 24ms cascade flips, settles to zero-CPU idle (dirty=false), and drives LED & blank waves', () => {
      const board = new SplitFlapBoardState(SPLIT_FLAP_COLS, SPLIT_FLAP_ROWS);
      expect(board.cells).toHaveLength(48);

      const scheduled = board.setLyricText('星海共振', 1000, {
        heroCharIndices: new Set([2, 3]),
        accentHex: '#e6c37a',
      });
      expect(scheduled).toBe(true);

      // Early cascade check: mid-flip cells are active
      const mid = board.step(1260);
      expect(mid.activeFlips).toBeGreaterThan(0);

      // Advance well past cascade completion -> all cells settled cleanly
      board.step(4000);
      const idle = board.step(4100);
      expect(idle.activeFlips).toBe(0);
      expect(idle.dirty).toBe(false);

      // Verify exact target characters settled on the board
      const settledText = board.cells.map((c) => c.currentChar).join('').replace(/\s+/g, '');
      expect(settledText).toBe('星海共振');

      // LED spotlight updates cleanly and blank cells accept beat accent wave
      expect(board.updateLedSpotlight(1, 0.9)).toBe(true);
      expect(board.cells.some((c) => c.ledGlow > 0.8)).toBe(true);
      board.triggerBlankAccentWave(4200, 0.9);
      expect(board.cells.some((c) => c.targetChar === ' ' && c.isFlipping)).toBe(true);
    });
  });

  describe('5. Dadaist Zine Collage (10fps Stop-Motion Quantization & Torn Paper Determinism)', () => {
    it('quantizes global clock to 10fps and generates deterministic torn-paper contours & ±7° card styles', () => {
      expect(quantizeStopMotionTime(1.234, 10)).toBeCloseTo(1.2, 6);
      expect(quantizeStopMotionTime(1.299, 10)).toBeCloseTo(1.2, 6);
      expect(quantizeStopMotionTime(1.301, 10)).toBeCloseTo(1.3, 6);

      const c1 = generateTornPaperContour(180, 72, 777123, 4.2, 10);
      const c2 = generateTornPaperContour(180, 72, 777123, 4.2, 10);
      const c3 = generateTornPaperContour(180, 72, 777124, 4.2, 10);

      expect(c1).toHaveLength(40);
      expect(c1).toEqual(c2);
      expect(c1).not.toEqual(c3);

      const maxTiltRad = (7.01 * Math.PI) / 180;
      for (let i = 0; i < 8; i++) {
        const style = computeZineCardStyle(i, i === 1 ? 'hero' : 'secondary', 12345, i % 2 === 0);
        expect(Math.abs(style.tiltRad)).toBeLessThanOrEqual(maxTiltRad);
        expect(style.paperBg).toMatch(/^#/);
        expect(style.inkColor).toMatch(/^#/);
      }
    });
  });
});
