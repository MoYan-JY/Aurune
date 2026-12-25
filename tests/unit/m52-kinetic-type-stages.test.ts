// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  KINETIC_TYPE_STAGE_MODE_IDS,
  listAllAutoStageCandidates,
  resolveStageModeMeta,
  validateMeloScenePack,
} from '../../packages/shared/src/index';
import type { EvaluatedCharState } from '../../apps/renderer/src/stage/core/lyricTokenEngine';
import {
  beatMoves,
  evalShove,
  headlineGroup,
  land,
  planBeats,
  posterRows,
  splitWordGroups,
  trackKeys,
  whip,
  type TrackKey,
} from '../../apps/renderer/src/stage/modes/cinema/kineticTypeKernels';
import { arriveGlide, composeLine, glide, wake } from '../../apps/renderer/src/stage/modes/cinema/kineticTypeSet';
import type { LinePlan, SetChar } from '../../apps/renderer/src/stage/modes/cinema/kineticTypeStage';
import type { MetaFrame } from '../../apps/renderer/src/stage/modes/cinema/MetamorphStage';

const em = (c: string) => (/[\x20-\x7e]/.test(c) ? 0.55 : 1);
const split = (text: string, target = 3, max = 5) => {
  const chars = Array.from(text);
  const groups = splitWordGroups(chars, chars.map(em), target, max);
  return { groups, words: groups.map((g) => chars.slice(g.from, g.to).join('')) };
};
const sing = (text: string, step: number, start = 1000) =>
  Array.from(text).map((char, i) => ({ char, startMs: start + i * step, endMs: start + (i + 1) * step, progress01: 0, isActive: false, isSung: false }) as unknown as EvaluatedCharState);

describe('「巨字行镜」: stages where big words are the set', () => {
  it('registers in the pickers, scene packs and the auto director', () => {
    const auto = new Set(listAllAutoStageCandidates().map((c) => c.key));
    expect(KINETIC_TYPE_STAGE_MODE_IDS).toHaveLength(2);
    for (const id of KINETIC_TYPE_STAGE_MODE_IDS) {
      expect(resolveStageModeMeta(id).id).toBe(id);
      expect(resolveStageModeMeta(id).isKineticType).toBe(true);
      expect(auto.has(`preset:${id}`), id).toBe(true);
      expect(
        validateMeloScenePack({ format: 'meloharbor.scene', version: '1.0', name: id, visual: { scene: 'startide', startidePreset: id } }).ok
      ).toBe(true);
    }
  });

  it('splits a line into whole words, keeps every letter and drops only pauses', () => {
    for (const text of ['星河落入沧海间', '一念焚尽万里长夜，不肯回头', 'We run through the neon midnight', '把所有来不及说的话都写进这场雨里面', '啊', "Don't stop 音乐"]) {
      const { words } = split(text);
      expect(words.length).toBeLessThanOrEqual(5);
      expect(words.join('').replace(/\s/g, '')).toBe(text.replace(/[\s，]/g, ''));
      for (const w of words) expect(w).toBe(w.trim());
    }
    expect(split('We run through the neon midnight').words.join('|')).not.toMatch(/thr\||nigh\|/);
    expect(split('一念焚尽万里长夜，不肯回头').words.some((w) => w.includes('，'))).toBe(false);
    expect(split('，。！').words).toEqual([]);
    expect(split('').words).toEqual([]);
  });

  it('never starts a group with a particle and never sets a function word large', () => {
    const { groups, words } = split('把灯留给晚归的人', 2.4, 7);
    expect(words.some((w) => w.startsWith('的'))).toBe(false);
    expect(split('把所有来不及说的话都写进这场雨里面').words.some((w) => /(?:这|这场)$/.test(w))).toBe(false);
    for (let line = 0; line < 8; line++) expect(groups[headlineGroup(groups, line)].light).not.toBe(true);
    const en = split('We run through the neon midnight', 2, 8);
    for (let line = 0; line < 8; line++) expect(en.words[headlineGroup(en.groups, line)]).not.toBe('the');
  });

  it('never asks the camera to chase single fast syllables, and keeps every letter', () => {
    for (const [text, step] of [['把所有来不及说的话都写进这场雨里面', 90], ['We run through the neon midnight', 60], ['一念焚尽万里长夜，不肯回头', 300], ['啊', 200]] as const) {
      const chars = sing(text, step);
      const beats = planBeats(chars, chars.map((c) => em(c.char)), 1, 2.5, 5.2, 700);
      expect(beats.filter((b) => b.hero)).toHaveLength(1);
      let at = 0;
      beats.forEach((b, i) => {
        expect(chars.slice(at, b.from).every((c) => /[\s，]/.test(c.char))).toBe(true);
        at = b.to;
        expect(b.width).toBeLessThanOrEqual(5.6);
        const next = beats[i + 1];
        // Two neighbours are only left apart when they are slow enough or too wide to join
        if (next) expect(next.startMs - b.startMs >= 700 || b.width + next.width + 0.3 > 5.2).toBe(true);
      });
      expect(at).toBe(chars.length);
    }
    expect(planBeats([], [], 0, 2.5, 5)).toEqual([]);
  });

  it('throws the camera without a jump and rests exactly on the last key', () => {
    expect([whip(-1), whip(0), whip(1), whip(2)]).toEqual([0, 0, 1, 1]);
    expect(land(1)).toBeCloseTo(1, 10);
    const beats = [0, 260, 1500, 1700].map((startMs, i) => ({ from: i, to: i + 1, startMs, endMs: startMs + 200, width: 1, hero: false }));
    const moves = beatMoves(beats, 900);
    for (const m of moves) expect(m.dur).toBeGreaterThanOrEqual(340);
    const keys: TrackKey[] = moves.map((m, i) => ({ ...m, v: [i % 2 ? 100 : 0, i * 50] }));
    let prev = trackKeys(keys, -2000);
    for (let ms = -1990; ms < 5000; ms += 10) {
      const v = trackKeys(keys, ms);
      expect(Math.hypot(v[0] - prev[0], v[1] - prev[1])).toBeLessThan(9);
      prev = v;
    }
    expect(prev[0]).toBeCloseTo(100, 8);
    expect(prev[1]).toBeCloseTo(150, 8);
    expect(trackKeys([], 0)).toEqual([]);
  });

  it('hands over inside the rest when there is one and never outlasts a short line', () => {
    for (const rest of [0, 200, 800, 5000]) {
      for (const line of [500, 1500, 9000]) {
        let last = 0;
        let start = 0;
        let end = 0;
        for (let ms = -3000; ms <= 3000; ms += 5) {
          const u = evalShove(ms, 0, rest, 1000, line);
          expect(u).toBeGreaterThanOrEqual(last);
          if (last === 0 && u > 0) start = ms;
          if (last < 1 && u === 1) end = ms;
          last = u;
        }
        expect(start).toBeGreaterThanOrEqual(-rest);
        expect(end - start).toBeLessThanOrEqual(Math.max(250, Math.min(1010, line * 0.45 + 10)));
        expect(end).toBeLessThan(line);
      }
    }
  });

  it('sets posters inside their frame, in reading order', () => {
    for (const widths of [[2], [2, 2, 3], [4, 4, 4], [2.9, 3.4, 3.7, 4.2], [3, 3, 3, 3, 5], [0.4, 9]]) {
      for (const [w, h] of [[1100, 560], [340, 580], [1900, 300]]) {
        const rows = posterRows(widths, w, h);
        expect(rows[0].from).toBe(0);
        expect(rows[rows.length - 1].to).toBe(widths.length);
        rows.forEach((r, i) => {
          expect(r.left).toBeGreaterThanOrEqual(-0.01);
          expect(r.left + r.width).toBeLessThanOrEqual(w + 0.01);
          expect(r.y - r.px / 2).toBeGreaterThanOrEqual(-0.01);
          expect(r.y + r.px / 2).toBeLessThanOrEqual(h + 0.01);
          if (i) expect(r.from).toBe(rows[i - 1].to);
        });
      }
    }
    expect(posterRows([], 100, 100)).toEqual([]);
  });

  it('composes a whole line inside the safe area, without overlap and in reading order', () => {
    let upright = 0;
    for (const [w, h] of [[1280, 720], [1720, 720], [640, 360], [390, 844]]) {
      const area = { cx: w / 2, cy: h * 0.46, width: w * 0.86, height: h * 0.72, top: h * 0.1 };
      const f = { w, h, area, portrait: h > w, fontScale: 1 } as unknown as MetaFrame;
      for (const text of ['星河落入沧海间', '一念焚尽万里长夜，不肯回头', 'We run through the neon midnight', '把所有来不及说的话都写进这场雨里面', '风起时', '啊']) {
        for (let lineIdx = 0; lineIdx < 6; lineIdx++) {
          const chars = sing(text, 260);
          const adv = chars.map((c) => em(c.char));
          const beats = planBeats(chars, adv, lineIdx, 2.5, 5.2, 700);
          const plan = { lineIdx, startMs: 1000, chars, adv, beats } as unknown as LinePlan;
          for (const columns of [false, true]) {
            const { chars: set, bands } = composeLine(f, plan, { columns });
            expect(set.map((c) => c.char).join('')).toBe(text.replace(/[\s，]/g, ''));
            expect(set.map((c) => c.index)).toEqual([...set.map((c) => c.index)].sort((x, y) => x - y));
            const boxes = set.map((c) => ({ l: c.x - (adv[c.index] * c.px) / 2, r: c.x + (adv[c.index] * c.px) / 2, t: c.y - c.px / 2, b: c.y + c.px / 2 }));
            boxes.forEach((a, i) => {
              expect(a.l, text).toBeGreaterThanOrEqual(0);
              expect(a.r, text).toBeLessThanOrEqual(w);
              expect(a.t, text).toBeGreaterThanOrEqual(0);
              expect(a.b, text).toBeLessThanOrEqual(h);
              for (const b of boxes.slice(i + 1)) expect(Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5, text).toBe(false);
            });
            if (bands.length) {
              expect(bands[0].top).toBe(0);
              expect(bands[bands.length - 1].bottom).toBe(h);
              bands.forEach((b, i) => i && expect(b.top).toBeCloseTo(bands[i - 1].bottom, 6));
            } else upright++;
          }
        }
      }
    }
    expect(upright).toBeGreaterThan(0);
  });

  it('lets letters and cameras move without a jump and never backwards', () => {
    const c = { startMs: 1000, landMs: 200 } as SetChar;
    expect(wake(c, 0)).toBe(0);
    expect(wake(c, 3000)).toBe(1);
    // A letter is never snapped on: it takes at least half a second
    expect(wake(c, 1000 + 300)).toBeLessThan(0.99);
    for (const ease of [glide, arriveGlide, (t: number) => wake(c, 900 + t * 1200)]) {
      let last = ease(0);
      for (let i = 1; i <= 400; i++) {
        const v = ease(i / 400);
        expect(v).toBeGreaterThanOrEqual(last);
        expect(v - last).toBeLessThan(0.02);
        last = v;
      }
      expect(last).toBeCloseTo(1, 8);
    }
  });
});
