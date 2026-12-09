// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest';
import type { ParsedLyrics } from '@meloharbor/shared';
import {
  AudioEnvelopeFilter,
  GlyphAtlasPool,
  KAWASE_DOWN_FRAG_SRC,
  KAWASE_UP_FRAG_SRC,
  POST_COMPOSITE_FRAG_SRC,
  POST_VERT_SRC,
  SpringCameraRig,
  StagePostComposer,
  LyricTokenOverrideCache,
  evaluateTokenStates,
  fitCameraToBBox,
  hashLayoutSeed,
  packLyricTokens,
  rectsOverlap,
  resolveBloomPassCount,
  resolvePostDpr,
  resolveStagePaletteUniforms,
  synthesizeDeterministicAudioBands,
  tokenizeLyricLine,
  tokenizeParsedLyrics,
  tokenizeSampledLyricState,
  type AtlasCanvasLike,
  type AtlasContext2DLike,
} from '../../apps/renderer/src/stage/core';
import { buildEditorialPaletteFromHex } from '../../apps/renderer/src/utils/coverPalette';

function createMockCanvasFactory() {
  const created: Array<{ width: number; height: number; drawCalls: number }> = [];
  const createCanvas = (): AtlasCanvasLike => {
    const tracker = { width: 0, height: 0, drawCalls: 0 };
    created.push(tracker);
    const ctx: AtlasContext2DLike = {
      font: '',
      fillStyle: '#fff',
      strokeStyle: '#000',
      lineWidth: 1,
      lineJoin: 'round',
      textAlign: 'center',
      textBaseline: 'middle',
      clearRect: () => {},
      save: () => {},
      restore: () => {},
      scale: () => {},
      measureText: (text: string) => ({ width: Math.max(10, Array.from(text).length * 24) }),
      fillText: () => {
        tracker.drawCalls += 1;
      },
      strokeText: () => {
        tracker.drawCalls += 1;
      },
    };
    const canvas: AtlasCanvasLike = {
      get width() {
        return tracker.width;
      },
      set width(v: number) {
        tracker.width = v;
      },
      get height() {
        return tracker.height;
      },
      set height(v: number) {
        tracker.height = v;
      },
      getContext: () => ctx,
    };
    return canvas;
  };
  return { created, createCanvas };
}

describe('M21 Phase 0 — Aurune Kinetic Stage Core Engines', () => {
  describe('1. lyricTokenEngine (Chinese Semantic Segmentation, Hero Weighting & Anticipation)', () => {
    it('segments Chinese lyrics, demotes stopwords, and guarantees 1..2 hero tokens per line', () => {
      const tokens = tokenizeLyricLine(
        { startMs: 1000, endMs: 4600, text: '在漫长黑夜的尽头等待星光坠落', isChorus: true },
        { lineIndex: 3, chorusEnergy: 0.85 }
      );
      expect(tokens.length).toBeGreaterThanOrEqual(3);

      const heroes = tokens.filter((t) => t.tier === 'hero');
      expect(heroes.length).toBeGreaterThanOrEqual(1);
      expect(heroes.length).toBeLessThanOrEqual(2);

      // Every token weight is bounded in [0, 1] and timings stay monotonic within line bounds
      for (const tok of tokens) {
        expect(tok.weight).toBeGreaterThanOrEqual(0);
        expect(tok.weight).toBeLessThanOrEqual(1);
        expect(tok.endMs).toBeGreaterThan(tok.startMs);
        expect(tok.chars.length).toBe(Array.from(tok.text).length);
      }

      // Stopwords like '的' / '在' should receive lower weights than hero tokens
      const stopTok = tokens.find((t) => t.text === '的' || t.text === '在');
      if (stopTok) {
        expect(stopTok.weight).toBeLessThan(heroes[0].weight);
        expect(stopTok.tier).toBe('bridge');
      }
    });

    it('preserves word-timed timestamps and falls back to uniform char timing on line-only lyrics', () => {
      const wordTimed = tokenizeLyricLine({
        startMs: 2000,
        endMs: 5000,
        text: '星海共振',
        words: [
          { startMs: 2000, endMs: 2600, text: '星海' },
          { startMs: 2600, endMs: 5000, text: '共振' },
        ],
      });
      expect(wordTimed.length).toBeGreaterThanOrEqual(1);
      expect(wordTimed[0].startMs).toBe(2000);
      expect(wordTimed[wordTimed.length - 1].endMs).toBe(5000);

      const lineOnly = tokenizeLyricLine({
        startMs: 10000,
        endMs: 14000,
        text: '潮汐落进心底',
      });
      expect(lineOnly.length).toBeGreaterThanOrEqual(1);
      expect(lineOnly[0].startMs).toBeGreaterThanOrEqual(10000);
      expect(lineOnly[lineOnly.length - 1].endMs).toBeLessThanOrEqual(14040);
    });

    it('supports external/AI override cache and computes 180-350ms anticipationProgress accurately', () => {
      const cache = new LyricTokenOverrideCache(16);
      cache.set('自定义切词句', [
        { text: '自定义', tier: 'secondary', weight: 0.48 },
        { text: '切词句', tier: 'hero', weight: 0.96, preferredDir: 'vertical' },
      ]);

      const tokens = tokenizeLyricLine(
        { startMs: 5000, endMs: 7000, text: '自定义切词句' },
        { overrideCache: cache }
      );
      expect(tokens).toHaveLength(2);
      expect(tokens[1].text).toBe('切词句');
      expect(tokens[1].tier).toBe('hero');
      expect(tokens[1].preferredDir).toBe('vertical');

      const secondStart = tokens[1].startMs;
      // Well before lead window (250ms)
      const before = evaluateTokenStates(tokens, secondStart - 400, 250)[1];
      expect(before.anticipationProgress).toBe(0);
      expect(before.isActive).toBe(false);

      // Halfway through 250ms anticipation lead window
      const midLead = evaluateTokenStates(tokens, secondStart - 125, 250)[1];
      expect(midLead.anticipationProgress).toBeCloseTo(0.5, 2);
      expect(midLead.isActive).toBe(false);

      // Active inside token
      const active = evaluateTokenStates(tokens, secondStart + 100, 250)[1];
      expect(active.anticipationProgress).toBe(1);
      expect(active.isActive).toBe(true);
      expect(active.sinceActivationMs).toBe(100);
    });

    it('handles ParsedLyrics, SampledLyricState, and empty/whitespace lines safely', () => {
      expect(tokenizeLyricLine({ startMs: 0, endMs: 1000, text: '   ' })).toEqual([]);
      expect(tokenizeLyricLine({ startMs: 0, endMs: 1000, text: '，。！？' })).toEqual([]);

      const parsed: ParsedLyrics = {
        format: 'lrc',
        offsetMs: 0,
        lines: [
          { startMs: 0, endMs: 2500, text: '光年之外的风' },
          { startMs: 2500, endMs: 5000, text: '' },
        ],
      };
      const allLines = tokenizeParsedLyrics(parsed);
      expect(allLines).toHaveLength(2);
      expect(allLines[0].length).toBeGreaterThanOrEqual(1);
      expect(allLines[1]).toEqual([]);

      const sampledTokens = tokenizeSampledLyricState({
        lines: parsed.lines,
        activeIdx: 0,
        effectiveMs: 600,
        lineProgress: 0.24,
        isChorus: false,
        activeText: '光年之外的风',
      });
      expect(sampledTokens.length).toBe(allLines[0].length);
    });
  });

  describe('2. layoutPacker (Deterministic 90° H/V Interlocking & Zero AABB Overlap)', () => {
    it('produces 100% deterministic layouts for identical (lineIndex, text) seeds', () => {
      const text = '穿过霓虹雨夜我们在星海中央相遇';
      const tokens = tokenizeLyricLine({ startMs: 0, endMs: 4200, text, isChorus: true }, { lineIndex: 7 });

      const layoutA = packLyricTokens(tokens, { lineIndex: 7, lineText: text, baseHeroFontPx: 120 });
      const layoutB = packLyricTokens(tokens, { lineIndex: 7, lineText: text, baseHeroFontPx: 120 });

      expect(layoutA.seed).toBe(hashLayoutSeed(7, text));
      expect(layoutA).toEqual(layoutB);
      expect(hashLayoutSeed(7, text)).not.toBe(hashLayoutSeed(8, text));
    });

    it('guarantees zero AABB overlaps and supports mixed horizontal/vertical interlocking', () => {
      const samples = [
        '穿过霓虹雨夜我们在星海中央相遇',
        '黑胶旋转着时间与失重的银河回声',
        'Midnight skyline echoes through the neon rain',
        '星火一瞬照亮整座沉睡的港湾和远方灯塔',
      ];

      let sawMixedOrientation = false;
      for (let lineIdx = 0; lineIdx < samples.length; lineIdx++) {
        const text = samples[lineIdx];
        const tokens = tokenizeLyricLine({ startMs: 0, endMs: 4000, text, isChorus: true }, { lineIndex: lineIdx });
        const layout = packLyricTokens(tokens, {
          lineIndex: lineIdx,
          lineText: text,
          baseHeroFontPx: 112,
          allowVertical: true,
        });

        expect(layout.boxes.length).toBe(tokens.length);
        expect(layout.echoAnchor).not.toBeNull();
        expect(layout.hudAnchors.length).toBeGreaterThanOrEqual(6);

        const dirs = new Set(layout.boxes.map((b) => b.direction));
        if (dirs.has('horizontal') && dirs.has('vertical')) {
          sawMixedOrientation = true;
        }

        // Strict pairwise zero-overlap check
        for (let i = 0; i < layout.boxes.length; i++) {
          const a = layout.boxes[i];
          expect(a.x).toBeGreaterThanOrEqual(layout.unionBBox.minX - 0.1);
          expect(a.y).toBeGreaterThanOrEqual(layout.unionBBox.minY - 0.1);
          expect(a.x + a.width).toBeLessThanOrEqual(layout.unionBBox.maxX + 0.1);
          expect(a.y + a.height).toBeLessThanOrEqual(layout.unionBBox.maxY + 0.1);
          for (let j = i + 1; j < layout.boxes.length; j++) {
            const b = layout.boxes[j];
            expect(rectsOverlap(a, b, 0)).toBe(false);
          }
        }
      }
      expect(sawMixedOrientation).toBe(true);
    });

    it('handles empty token list safely without NaN', () => {
      const empty = packLyricTokens([], { lineIndex: 0, lineText: '' });
      expect(empty.boxes).toEqual([]);
      expect(empty.echoAnchor).toBeNull();
      expect(empty.hudAnchors).toEqual([]);
      expect(empty.unionBBox.width).toBe(0);
      expect(empty.unionBBox.height).toBe(0);
    });
  });

  describe('3. springCameraRig (30/60/144Hz Parity, 3 Modes & Reduced-Motion Clamping)', () => {
    it('maintains high timestep parity across 30Hz, 60Hz, and 144Hz refresh rates', () => {
      const simulate = (hz: number) => {
        const rig = new SpringCameraRig('bouncy');
        rig.setTarget({ pos: [140, -65, 20], zoom: 1.32, rollRad: 0.12, mode: 'bouncy' });
        const dt = 1 / hz;
        // 0.5s has exact integer frame counts at 30Hz (15), 60Hz (30), and 144Hz (72)
        const steps = Math.round(0.5 * hz);
        for (let i = 0; i < steps; i++) {
          rig.step(dt);
        }
        return { pos: [...rig.state.pos], zoom: rig.state.zoom, rollRad: rig.state.rollRad };
      };

      const r30 = simulate(30);
      const r60 = simulate(60);
      const r144 = simulate(144);

      expect(Math.abs(r30.pos[0] - r60.pos[0])).toBeLessThan(0.1);
      expect(Math.abs(r60.pos[0] - r144.pos[0])).toBeLessThan(0.25);
      expect(Math.abs(r30.zoom - r144.zoom)).toBeLessThan(0.005);
      expect(Math.abs(r30.rollRad - r144.rollRad)).toBeLessThan(0.002);
    });

    it('exhibits smooth critically damped, bouncy underdamped overshoot, and cut instant snap', () => {
      // Smooth: zero overshoot
      const smoothRig = new SpringCameraRig('smooth');
      smoothRig.setTarget({ pos: [100, 0, 0], mode: 'smooth' });
      let maxSmoothX = 0;
      for (let i = 0; i < 120; i++) {
        smoothRig.step(1 / 60);
        maxSmoothX = Math.max(maxSmoothX, smoothRig.state.pos[0]);
      }
      expect(maxSmoothX).toBeLessThanOrEqual(100.25);
      expect(smoothRig.state.pos[0]).toBeCloseTo(100, 1);

      // Bouncy: underdamped overshoot > 105 then settles near 100
      const bouncyRig = new SpringCameraRig('bouncy');
      bouncyRig.setTarget({ pos: [100, 0, 0], mode: 'bouncy' });
      let maxBouncyX = 0;
      for (let i = 0; i < 120; i++) {
        bouncyRig.step(1 / 60);
        maxBouncyX = Math.max(maxBouncyX, bouncyRig.state.pos[0]);
      }
      expect(maxBouncyX).toBeGreaterThan(108);
      expect(bouncyRig.state.pos[0]).toBeCloseTo(100, 0);

      // Cut: instant single-step snap with zero velocity
      const cutRig = new SpringCameraRig('cut');
      cutRig.setTarget({ pos: [-220, 90, 0], zoom: 1.45, mode: 'cut' });
      cutRig.step(1 / 60);
      expect(cutRig.state.pos).toEqual([-220, 90, 0]);
      expect(cutRig.state.zoom).toBe(1.45);
      expect(cutRig.state.vel).toEqual([0, 0, 0]);
    });

    it('enforces anti-motion-sickness clamping under reducedMotion and low motion', () => {
      const rig = new SpringCameraRig('bouncy');
      rig.setTarget(
        { pos: [200, -100, 40], zoom: 1.8, rollRad: 0.4, mode: 'bouncy' },
        { reducedMotion: true, motion: 1.0 }
      );
      expect(rig.state.mode).toBe('smooth');
      expect(rig.state.targetRollRad).toBe(0);

      rig.applyImpulse({ zoomVel: 5, rollVel: 3 }, { reducedMotion: true });
      expect(rig.state.zoomVel).toBe(0);
      expect(rig.state.rollVel).toBe(0);

      rig.step(1 / 60, { reducedMotion: true });
      expect(rig.state.rollRad).toBe(0);

      // Verify setTarget idempotency under reducedMotion (repeated calls must not drift targetPos)
      const beforeTarget = [...rig.state.targetPos];
      rig.setTarget({ pos: [200, -100, 40], zoom: 1.8, rollRad: 0.4, mode: 'bouncy' }, { reducedMotion: true });
      expect(rig.state.targetPos).toEqual(beforeTarget);

      // fitCameraToBBox sanity
      const fit = fitCameraToBBox(
        { minX: -200, minY: -80, maxX: 200, maxY: 80, width: 400, height: 160, centerX: 0, centerY: 0 },
        1280,
        720
      );
      expect(fit.targetZoom).toBeGreaterThan(0.5);
      expect(fit.targetZoom).toBeLessThanOrEqual(1.85);
    });
  });

  describe('4. audioEnvelopeFilter (5-Band Fast-Attack/Slow-Decay & Deterministic Fallback)', () => {
    it('tracks 5 bands with fast attack and slower decay, and fires kick/snare impulses', () => {
      const filter = new AudioEnvelopeFilter();
      // Quiet baseline frames
      for (let i = 0; i < 10; i++) {
        filter.update({
          timeSec: i * 0.02,
          dtSec: 0.02,
          stems: { vocals: 0.1, drums: 0.1, bass: 0.1, other: 0.1 },
        });
      }
      // Sudden strong kick + vocal hit
      const hit = filter.update({
        timeSec: 0.25,
        dtSec: 0.016,
        stems: { vocals: 0.95, drums: 0.95, bass: 0.95, other: 0.85 },
      });
      expect(hit.subBass).toBeGreaterThan(0.45);
      expect(hit.vocal).toBeGreaterThan(0.45);
      expect(hit.beatImpulse).toBeGreaterThan(0.6);

      // Immediate silence: slow decay retains energy longer than attack took to climb
      const afterSilence = filter.update({
        timeSec: 0.266,
        dtSec: 0.016,
        stems: { vocals: 0.02, drums: 0.02, bass: 0.02, other: 0.02 },
      });
      expect(afterSilence.subBass).toBeGreaterThan(0.3);
      expect(afterSilence.subBass).toBeLessThan(hit.subBass);
      expect(afterSilence.beatImpulse).toBeLessThan(hit.beatImpulse);
    });

    it('synthesizes deterministic BPM-locked frames and stereo waveforms when offline', () => {
      const f1 = new AudioEnvelopeFilter();
      const f2 = new AudioEnvelopeFilter();
      const a = f1.update({
        timeSec: 1.5,
        dtSec: 1 / 60,
        bpm: 120,
        chorusEnergy: 0.8,
        deterministicSynthetic: true,
        includeWaveform: true,
        waveformSize: 128,
      });
      const b = f2.update({
        timeSec: 1.5,
        dtSec: 1 / 60,
        bpm: 120,
        chorusEnergy: 0.8,
        deterministicSynthetic: true,
        includeWaveform: true,
        waveformSize: 128,
      });

      expect(a.subBass).toBe(b.subBass);
      expect(a.beatPhase).toBe(b.beatPhase);
      expect(a.waveLeft?.length).toBe(128);
      expect(a.waveRight?.length).toBe(128);
      expect(Array.from(a.waveLeft!)).toEqual(Array.from(b.waveLeft!));

      const bands = synthesizeDeterministicAudioBands(0.5, 120, 0.5);
      expect(bands.beatPhase).toBeCloseTo(0, 4);
      expect(bands.kickPulse).toBeGreaterThan(0.7);
    });
  });

  describe('5. glyphAtlasPool (High-DPI CJK Cache Hits, LRU Eviction & Disposal)', () => {
    it('reuses cached entries, evicts least-recently-used entries cleanly, and releases canvases', () => {
      const { createCanvas } = createMockCanvasFactory();
      const evictedTexts: string[] = [];
      const pool = new GlyphAtlasPool({
        maxEntries: 4,
        createCanvas,
        onEvict: (entry) => evictedTexts.push(entry.text),
      });

      const e1 = pool.acquire({ text: '星海', fontSizePx: 64, color: '#fff', dpr: 2 });
      const e1Hit = pool.acquire({ text: '星海', fontSizePx: 64, color: '#fff', dpr: 2 });
      expect(e1Hit).toBe(e1);
      expect(pool.getStats().hits).toBe(1);
      expect(pool.getStats().misses).toBe(1);

      const e2 = pool.acquire({ text: '微风', fontSizePx: 64, color: '#fff', direction: 'vertical', dpr: 2 });
      pool.acquire({ text: '潮汐', fontSizePx: 64, color: '#fff', dpr: 2 });
      pool.acquire({ text: '共振', fontSizePx: 64, color: '#fff', dpr: 2 });

      // Touch e1 so e2 becomes the oldest LRU entry
      pool.acquire({ text: '星海', fontSizePx: 64, color: '#fff', dpr: 2 });

      // Inserting 5th unique token must evict e2 ('微风') and release its backing canvas
      pool.acquire({ text: '灯塔', fontSizePx: 64, color: '#fff', dpr: 2 });
      expect(pool.getStats().size).toBe(4);
      expect(pool.getStats().evictions).toBe(1);
      expect(evictedTexts).toEqual(['微风']);
      expect(e2.disposed).toBe(true);
      expect(e2.canvas.width).toBe(0);
      expect(e2.canvas.height).toBe(0);
      expect(e1.disposed).toBe(false);

      // Full dispose releases all remaining entries
      pool.dispose();
      expect(pool.getStats().size).toBe(0);
      expect(pool.getStats().totalBytes).toBe(0);
      expect(e1.disposed).toBe(true);
    });
  });

  describe('6. postComposer & StagePaletteUniforms (Quality Scaling, Shader Contracts & Headless Fallback)', () => {
    it('maps EditorialPaletteBundle cleanly and scales Bloom/DPR by QualityTier', () => {
      const palette = buildEditorialPaletteFromHex('#e6c37a');
      const darkUniforms = resolveStagePaletteUniforms(palette, '#e6c37a', false);
      const lightUniforms = resolveStagePaletteUniforms(palette, '#e6c37a', true);

      expect(darkUniforms.isLightSurface).toBe(false);
      expect(lightUniforms.isLightSurface).toBe(true);
      for (const ch of [...darkUniforms.bgDeep, ...darkUniforms.bgHighlight, ...lightUniforms.inkPrimary]) {
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(1);
      }

      expect(resolveBloomPassCount('ultra', 0.6)).toBe(3);
      expect(resolveBloomPassCount('balanced', 0.6)).toBe(2);
      expect(resolveBloomPassCount('eco', 0.6)).toBe(1);
      expect(resolveBloomPassCount('ultra', 0)).toBe(0);
      expect(resolvePostDpr('eco')).toBeLessThanOrEqual(1.0);
      expect(resolvePostDpr('ultra', 1.75)).toBe(1.75);
    });

    it('falls back gracefully when WebGL2 is unavailable and exposes valid GLSL300 shaders', () => {
      const listeners = new Map<string, EventListener>();
      const fakeCanvas = {
        width: 0,
        height: 0,
        getContext: () => null,
        addEventListener: (name: string, fn: EventListener) => listeners.set(name, fn),
        removeEventListener: (name: string) => listeners.delete(name),
      } as unknown as HTMLCanvasElement;

      const composer = new StagePostComposer(fakeCanvas);
      expect(composer.isReady()).toBe(false);
      expect(
        composer.renderFromSource(fakeCanvas, 1280, 720, {
          timeSec: 1.0,
          qualityTier: 'balanced',
          transparentOutput: true,
        })
      ).toBe(false);
      expect(listeners.has('webglcontextlost')).toBe(true);
      composer.dispose();
      expect(listeners.size).toBe(0);

      // Verify key shader constructs per blueprint
      expect(POST_VERT_SRC).toContain('layout(location = 0) in vec2 a_pos;');
      expect(KAWASE_DOWN_FRAG_SRC).toContain('#version 300 es');
      expect(KAWASE_UP_FRAG_SRC).toContain('u_halfPixel');
      expect(POST_COMPOSITE_FRAG_SRC).toContain('fwidth(dotField)');
      expect(POST_COMPOSITE_FRAG_SRC).toContain('floor(u_time * max(1.0, u_boilFps))');
      expect(POST_COMPOSITE_FRAG_SRC).toContain('u_transparentOutput');
    });
  });
});
