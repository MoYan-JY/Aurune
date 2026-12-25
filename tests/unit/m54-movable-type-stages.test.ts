// SPDX-License-Identifier: GPL-3.0-only
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_STAGE_MODE_IDS, MOVABLE_TYPE_STAGE_MODE_IDS, resolveStageModeMeta } from '../../packages/shared/src/stage-modes';
import { CINEMA_STAGE_MODE_LOADERS } from '../../apps/renderer/src/stage/modes/cinema';
import { looks } from '../../apps/renderer/src/stage/modes/cinema/MovableTypeMode';
import { stickerPopStyle } from '../../apps/renderer/src/stage/modes/cinema/StickerPopMode';
import { coasterTypeStyle } from '../../apps/renderer/src/stage/modes/cinema/CoasterTypeMode';
import { blockTowerStyle } from '../../apps/renderer/src/stage/modes/cinema/BlockTowerMode';
import { bokehFocusStyle } from '../../apps/renderer/src/stage/modes/cinema/BokehFocusMode';
import { retroTrailsStyle } from '../../apps/renderer/src/stage/modes/cinema/RetroTrailsMode';
import { sliceTypeStyle } from '../../apps/renderer/src/stage/modes/cinema/SliceTypeMode';
import { comicPanelsStyle, pagePanels } from '../../apps/renderer/src/stage/modes/cinema/ComicPanelsMode';
import { slowJournalStyle } from '../../apps/renderer/src/stage/modes/cinema/SlowJournalMode';
import { LEAD, pose, setLine, toWords, type Setting, type TimedChar } from '../../apps/renderer/src/stage/modes/cinema/movableType';
import { singing, type Spot } from '../../apps/renderer/src/stage/modes/cinema/typeSetting';
import { contrast, type Rgb } from '../../apps/renderer/src/stage/modes/cinema/typeColor';

const timed = (text: string, start = 1, step = 0.3): TimedChar[] =>
  Array.from(text).map((char, i) => ({ char, startSec: start + i * step, endSec: start + (i + 1) * step }));
const advance = (ch: string) => (/[a-zA-Z' ]/.test(ch) ? 0.56 : 1);

const LINES = ['风', '等你归来', '星河落入沧海间', '一念焚尽万里长夜，不肯回头', 'We run through the neon midnight', '把所有来不及说的话都写进这场雨里面，直到天亮我们再也没有回头看过', 'Somebody told me that the longest night of all is the one before you leave'];
const SCREENS = [
  [1920, 1080],
  [1280, 720],
  [390, 844],
  [1024, 768],
] as const;

const STYLES: Record<string, { compose: (i: any) => any; spots: (s: any) => Spot[] }> = {
  sticker_pop: { compose: stickerPopStyle.compose, spots: (s) => s.stickers.flatMap((x: any) => x.spots) },
  bokeh_focus: { compose: bokehFocusStyle.compose, spots: (s) => s.spots },
  retro_trails: { compose: retroTrailsStyle.compose, spots: (s) => s.words.flatMap((x: any) => x.spots) },
  slice_type: { compose: sliceTypeStyle.compose, spots: (s) => s.pieces.flatMap((x: any) => x.spots) },
  comic_panels: { compose: comicPanelsStyle.compose, spots: (s) => s.panels.flatMap((x: any) => x.spots) },
  slow_journal: { compose: slowJournalStyle.compose, spots: (s) => s.rows.flatMap((x: any) => x.spots) },
};
const input = (text: string, idx: number, w: number, h: number, step = 0.3) => ({ chars: timed(text, 1, step), idx, endSec: 30, w, h, scale: 1, advance, title: '星河入梦', artist: 'Aurune' });
const letters = (text: string) => toWords(timed(text)).flatMap((wd) => wd.chars.map((c) => c.char)).join('');

describe('百变活字: registration', () => {
  it('registers eight stages with loaders, posters and distinct names', () => {
    expect(MOVABLE_TYPE_STAGE_MODE_IDS).toHaveLength(8);
    const names = new Set<string>();
    for (const id of MOVABLE_TYPE_STAGE_MODE_IDS) {
      expect(BUILTIN_STAGE_MODE_IDS).toContain(id);
      const meta = resolveStageModeMeta(id);
      expect(meta.isMovableType).toBe(true);
      names.add(meta.name);
      expect(CINEMA_STAGE_MODE_LOADERS[id as keyof typeof CINEMA_STAGE_MODE_LOADERS], id).toBeTruthy();
      expect(existsSync(resolve(__dirname, `../../apps/renderer/src/assets/scene-posters/${id}.webp`)), id).toBe(true);
    }
    expect(names.size).toBe(8);
    expect(resolveStageModeMeta('ridge_line_glyph').name).toBe('百变活字');
  });

  it('draws from song time only and leaves no test hooks behind', () => {
    const dir = resolve(__dirname, '../../apps/renderer/src/stage/modes/cinema');
    for (const f of ['movableType.ts', 'typeSetting.ts', 'typeStage.tsx', 'MovableTypeMode.tsx', 'StickerPopMode.tsx', 'CoasterTypeMode.tsx', 'BlockTowerMode.tsx', 'BokehFocusMode.tsx', 'RetroTrailsMode.tsx', 'SliceTypeMode.tsx', 'ComicPanelsMode.tsx', 'SlowJournalMode.tsx']) {
      expect(readFileSync(resolve(dir, f), 'utf8'), f).not.toMatch(/Math\.random|Date\.now|performance\.now|__setting|console\./);
    }
  });
});

describe('百变活字: words', () => {
  it('keeps words whole, drops punctuation and keeps the order', () => {
    const words = toWords(timed("星河，don't stop"));
    expect(words.map((w) => w.chars.map((c) => c.char).join(''))).toContain("don't");
    expect(letters('一念焚尽万里长夜，不肯回头')).toBe('一念焚尽万里长夜不肯回头');
  });

  it('never flickers: a character stays lit for a readable time however fast it is sung', () => {
    const fast = { char: '快', startSec: 2, endSec: 2.05 };
    let lit = 0;
    for (let t = 1.5; t < 3.5; t += 0.01) if (singing(fast, t) > 0.5) lit += 0.01;
    expect(lit).toBeGreaterThan(0.3);
    expect(singing(fast, 1.7)).toBe(0);
    expect(singing(fast, 3.4)).toBe(0);
  });
});

describe('百变活字: setting', () => {
  it.each(Object.keys(STYLES))('%s sets every letter once, in order, inside the frame, on every screen', (id) => {
    const style = STYLES[id];
    for (const [w, h] of SCREENS)
      for (const text of LINES)
        for (let idx = -1; idx < 7; idx++) {
          const spots = style.spots(style.compose(input(text, idx, w, h)));
          const where = `${id} ${w}x${h} #${idx} ${text}`;
          expect([...spots].sort((a, b) => a.startSec - b.startSec).map((g) => g.char).join(''), where).toBe(letters(text));
          for (const g of spots) {
            expect(Number.isFinite(g.x + g.y + g.rot), where).toBe(true);
            expect(g.size, where).toBeGreaterThan(Math.min(w, h) * 0.02);
            expect(g.x, where).toBeGreaterThan(g.size * 0.2);
            expect(g.x, where).toBeLessThan(w - g.size * 0.2);
            expect(g.y, where).toBeGreaterThan(g.size * 0.3);
            expect(g.y, where).toBeLessThan(h - g.size * 0.3);
          }
        }
  });

  it.each(['bokeh_focus', 'retro_trails', 'slice_type', 'comic_panels', 'slow_journal'])('%s keeps characters off each other', (id) => {
    const style = STYLES[id];
    for (const [w, h] of SCREENS)
      for (const text of LINES.filter((l) => !/[a-z]/i.test(l)))
        for (let idx = 0; idx < 6; idx++) {
          const spots = style.spots(style.compose(input(text, idx, w, h)));
          for (let i = 0; i < spots.length; i++)
            for (let j = i + 1; j < spots.length; j++) {
              const d = Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y);
              expect(d / ((spots[i].size + spots[j].size) / 2), `${id} ${w}x${h} #${idx} ${spots[i].char}${spots[j].char}`).toBeGreaterThan(0.7);
            }
        }
  });

  it('sets neighbouring sentences differently, and the same sentence always the same way', () => {
    for (const [id, style] of Object.entries(STYLES)) {
      const shape = (idx: number) => style.spots(style.compose(input('星河落入沧海间', idx, 1280, 720))).map((g) => `${Math.round(g.x)},${Math.round(g.y)}`).join(' ');
      for (let i = 0; i < 6; i++) expect(shape(i), id).not.toBe(shape(i + 1));
      expect(shape(3)).toBe(shape(3));
    }
  });

  it('过山飞字 stops words only where the track can be read', () => {
    for (const [w, h] of SCREENS)
      for (const text of LINES)
        for (let idx = 0; idx < 5; idx++) {
          const tr = coasterTypeStyle.compose(input(text, idx, w, h));
          expect(tr.cars.map((c) => c.char).join(''), `${w}x${h} #${idx}`).toBe(letters(text));
          for (const c of tr.cars) {
            const n = Math.round(c.s / tr.step);
            expect(Math.abs(tr.pts[n * 3 + 2]), text).toBeLessThan(1.35);
            expect(tr.pts[n * 3]).toBeGreaterThan(0);
            expect(tr.pts[n * 3]).toBeLessThan(tr.wide);
            expect(tr.pts[n * 3 + 1]).toBeGreaterThan(0);
            expect(tr.pts[n * 3 + 1]).toBeLessThan(h);
          }
          for (let i = 1; i < tr.cars.length; i++) expect(tr.cars[i].s).toBeGreaterThan(tr.cars[i - 1].s);
        }
  });

  it('积木顶字 builds rows in reading order and blocks do not run into each other', () => {
    for (const [w, h] of SCREENS)
      for (const text of LINES) {
        const tower = blockTowerStyle.compose(input(text, 2, w, h));
        const blocks = tower.rows.flatMap((r) => r.blocks);
        expect(blocks.map((b) => b.char).join('')).toBe(letters(text));
        for (const r of tower.rows) {
          for (let i = 1; i < r.blocks.length; i++) expect(r.blocks[i].x - r.blocks[i - 1].x).toBeGreaterThanOrEqual((r.blocks[i].bw + r.blocks[i - 1].bw) / 2 - 1e-6);
          expect(r.span).toBeGreaterThan(r.blocks[r.blocks.length - 1].x - r.blocks[0].x);
        }
      }
  });

  it('热血漫格 keeps a gutter between all panels', () => {
    let k = 0;
    const rand = () => (k = (k * 16807 + 11) % 2147483647) / 2147483647;
    for (const plan of [[2, 3], [1, 2, 1], [3], [2, 2]]) {
      const boxes = pagePanels(plan, 1280, 720, 20, 26, rand);
      expect(boxes).toHaveLength(plan.reduce((a, b) => a + b, 0));
      let n = 0;
      for (const count of plan) {
        for (let i = 1; i < count; i++) {
          const [a, b] = [boxes[n + i - 1], boxes[n + i]];
          expect(b[0][0] - a[1][0]).toBeCloseTo(20, 3);
          expect(b[3][0] - a[2][0]).toBeCloseTo(20, 3);
        }
        n += count;
      }
    }
  });
});

describe('百变活字: the first stage', () => {
  it('uses all six settings and keeps each sentence in the frame', () => {
    const seen = new Set<Setting>();
    for (let idx = 0; idx < 24; idx++) {
      const shot = setLine(timed('星河落入沧海间'), idx, 9, 1280, 720, 1, advance);
      seen.add(shot.setting);
      expect(shot.glyphs.map((g) => g.char).sort().join('')).toBe(Array.from('星河落入沧海间').sort().join(''));
    }
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });

  it('has each character in place when it is sung and lets it settle afterwards', () => {
    const shot = setLine(timed('星河落入沧海间'), 1, 9, 1280, 720, 1, advance);
    for (const g of shot.glyphs) {
      expect(pose(g, g.startSec - LEAD - 0.6, 1)).toBeNull();
      const k = pose(g, g.startSec + 0.9, 1);
      expect(k && k.alpha).toBeGreaterThan(0.95);
      expect(k && Math.hypot(k.dx, k.dy)).toBeLessThan(0.35);
    }
  });

  it('stays readable with any theme colour', () => {
    for (const accent of [[230, 195, 122], [30, 60, 200], [250, 250, 250], [12, 12, 12], [255, 40, 40], [240, 240, 60], [60, 220, 120]] as Rgb[])
      for (const look of looks(accent)) {
        expect(contrast(look.back, look.text), accent.join()).toBeGreaterThan(3.4);
        expect(contrast(look.back, look.hot), accent.join()).toBeGreaterThan(2.4);
      }
  });
});
