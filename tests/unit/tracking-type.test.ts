// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest';
import { getLyricLayerMeta, getLyricLayersByCategory } from '@meloharbor/shared';
import { PlaybackClock } from '../../apps/renderer/src/audio/playbackClock';
import { buildCharTimeline } from '../../apps/renderer/src/stage/core/lyricTokenEngine';
import { planTrackingShots, trackingCamera, trackingPhase, trackingTransition } from '../../apps/renderer/src/stage/lyrics-layers/spatial3d/trackingType';
import { resolveSmartDpr, shouldSkipThrottledFrame } from '../../apps/renderer/src/stage/stagePerfGovernor';

const measure = (s: string) => /^[a-z ]$/i.test(s) ? 0.6 : 1;
const line = { text: '穿过夜雨', startMs: 1000, endMs: 5000 };
const plan = (text: string, portrait = false) =>
  planTrackingShots({ ...line, text }, 0, portrait, measure);

describe('Tracking Type', () => {
  it('appears once in 3D with the recommended train backdrop', () => {
    const meta = getLyricLayerMeta('lyric_tracking_type');
    expect(meta.recommendedBgId).toBe('bg_midnight_train');
    expect(getLyricLayersByCategory('spatial3d').filter(l => l.id === 'lyric_tracking_type')).toEqual([meta]);
  });

  it('retains all graphemes, independent of word segmentation and orientation', () => {
    const text = '拾起雨声，下一站 Moonlight! 🌙 e\u0301 和你一直向前走';
    for (const portrait of [true, false]) {
      const shots = plan(text, portrait);
      expect(shots.length).toBeGreaterThan(1);
      const actual = shots.flatMap(s => s.glyphs.map(({ char, startMs, endMs }) => ({ char, startMs, endMs })));
      expect(actual).toEqual(buildCharTimeline({ ...line, text }));
      expect(shots.every(s => s.width > 0 && s.height > 0 && s.glyphs.some(g => g.hero))).toBe(true);
    }
    expect(plan('  ')).toEqual([]);
  });

  it('honors revised word onsets without reusing old timings', () => {
    const withOnset = (ms: number) => planTrackingShots({
      ...line, words: [
        { text: '穿过', startMs: 1000, endMs: 1900 },
        { text: '夜雨', startMs: ms, endMs: 5000 },
      ],
    }, 0, false, measure).flatMap(s => s.glyphs);
    expect(withOnset(2100)[2].startMs).toBe(2100);
    expect(withOnset(2640)[2].startMs).toBe(2640);
  });

  it('stacks CJK pairs, preserves Latin reading direction and adapts a narrow layout', () => {
    const pair = plan('夜雨')[0].glyphs;
    expect(pair[0].x).toBeCloseTo(pair[1].x);
    expect(pair[1].y).toBeGreaterThan(pair[0].y);
    const latin = plan('hello')[0].glyphs;
    expect(latin.every(g => g.y === latin[0].y)).toBe(true);
    expect(plan('穿过夜雨', true)[0].height).toBeGreaterThan(plan('穿过夜雨')[0].height);
  });

  it('seeks reproducibly, including a reduced-motion static camera', () => {
    const shot = plan(line.text)[0];
    const before = trackingCamera(shot, 1500, 1);
    expect(trackingCamera(shot, 3700, 1)).not.toEqual(before);
    expect(trackingCamera(shot, 1500, 1)).toEqual(before);
    for (const ms of [1000, 2300, 4900]) {
      const pose = trackingCamera(shot, ms, 0);
      expect(Math.abs(pose.x) + Math.abs(pose.y) + Math.abs(pose.roll)).toBe(0);
      expect(pose.zoom).toBe(1);
    }
  });

  it('covers all octants even for a repeated chorus, on either screen orientation', () => {
    for (const portrait of [false, true]) {
      const octants = new Set<number>();
      const phase = trackingPhase('引子');
      for (let i = 0; i < 24; i++) {
        const shot = planTrackingShots(line, i, portrait, measure, phase)[0];
        const { x, y } = trackingTransition(shot, shot.startMs, 1).incoming;
        octants.add(Math.floor(Math.atan2(y, x) * 4 / Math.PI));
      }
      expect(octants.size).toBe(8);
    }
  });

  it('keeps adjacent pages distinct, including when a long line ends', () => {
    const long = { ...line, text: '穿过夜雨走过长街'.repeat(7), endMs: 26000 };
    const shots = planTrackingShots(long, 4, true, measure);
    expect(shots.length).toBeGreaterThan(4);
    shots.push(planTrackingShots(line, 5, true, measure)[0]);
    for (let i = 1; i < shots.length; i++) {
      const a = shots[i - 1].path, b = shots[i].path;
      expect(a.x * b.x + a.y * b.y).toBeLessThan(0.7);
    }
  });

  it('moves in an arc, hands off in opposite positions and settles exactly after seeking', () => {
    const shot = plan(line.text)[0];
    const at = (elapsed: number) => trackingTransition(shot, shot.startMs + elapsed, 1);
    const start = at(0), middle = at(175), end = at(1000);
    expect(start.previousAlpha).toBe(1);
    const a = start.incoming, b = middle.incoming, c = middle.outgoing;
    expect(Math.abs(a.x * b.y - a.y * b.x)).toBeGreaterThan(0.0001);
    expect(a.x * c.x + a.y * c.y).toBeLessThan(0);
    expect(Math.hypot(end.incoming.x, end.incoming.y)).toBe(0);
    expect(end.previousAlpha).toBe(0);
    expect(end.incoming.zoom).toBe(1);
    expect(at(175)).toEqual(middle);
  });

  it('turns at the emphasis and avoids entering through the previous stacked glyph', () => {
    const shot = plan(line.text)[0];
    const [first, second] = shot.glyphs.filter(g => g.hero);
    const head = shot.glyphs[0];
    expect(second.fromY).toBeGreaterThanOrEqual(0);
    expect(first.fromX * head.fromX + first.fromY * head.fromY).toBeLessThan(0.99);
  });

  it('removes translation, camera drift, spin and depth travel at reduced motion', () => {
    const shot = plan(line.text)[0];
    const { incoming, outgoing } = trackingTransition(shot, shot.startMs + 150, 0.2);
    for (const p of [incoming, outgoing]) {
      expect(Math.hypot(p.x, p.y, p.roll)).toBe(0);
      expect(p.zoom).toBe(1);
    }
    const pose = trackingCamera(shot, 1200, 0.2);
    expect(Math.hypot(pose.driftX, pose.driftY)).toBe(0);
  });

  it('keeps PlaybackClock strictly monotonic under Android 250ms quantized currentTime ticks', () => {
    const clock = new PlaybackClock();
    clock.update(30, 240, true, true, { playbackRate: 1, outputLatencySec: 0.08, perfNowMs: 0 });
    let prevRaw = clock.getRawMediaTimeSec(0);
    let prevAudible = clock.getAudibleTimeSec(0);
    for (let f = 1; f <= 300; f++) {
      const nowMs = (f * 1000) / 60;
      const quantizedPos = 30 + Math.floor(nowMs / 250) * 0.25;
      clock.update(quantizedPos, 240, true, false, { playbackRate: 1, outputLatencySec: 0.08, perfNowMs: nowMs });
      const raw = clock.getRawMediaTimeSec(nowMs);
      const audible = clock.getAudibleTimeSec(nowMs);
      expect(raw).toBeGreaterThanOrEqual(prevRaw - 1e-9);
      expect(audible).toBeGreaterThanOrEqual(prevAudible - 1e-9);
      expect(Math.abs(raw - (30 + nowMs / 1000))).toBeLessThan(0.025);
      prevRaw = raw;
      prevAudible = audible;
    }
  });

  it('bounds Android 3K tablet typography backing pixels while preserving 1280x800 sharpness and VSync-safe pacing', () => {
    const tablet1280 = resolveSmartDpr('balanced', 1280, 2.0, 'main', 'mobile', {
      isAndroid: true,
      viewportH: 800,
      layerRole: 'typography',
    });
    expect(tablet1280).toBe(2);

    const tablet3k = resolveSmartDpr('balanced', 1524, 2.0, 'main', 'mobile', {
      isAndroid: true,
      viewportH: 1016,
      layerRole: 'typography',
    });
    expect(tablet3k).toBeLessThan(2);
    expect(1524 * 1016 * tablet3k * tablet3k).toBeLessThanOrEqual(4_250_000);

    expect(shouldSkipThrottledFrame(1016.2, 1000, 16.7)).toBe(false);
    expect(shouldSkipThrottledFrame(1016.7, 1000, 33.3)).toBe(true);
    expect(shouldSkipThrottledFrame(1032.4, 1000, 33.3)).toBe(false);
  });
});
