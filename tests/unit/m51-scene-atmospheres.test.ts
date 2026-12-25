// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_STAGE_MODE_META } from '@meloharbor/shared';
import {
  ATMOSPHERE_KINDS,
  SceneAtmosphere,
  VoiceTracker,
  evalVoiceForce,
  fieldAt,
  fieldAt2,
  voiceShare,
  type AtmosphereInput,
  type Voice,
} from '../../apps/renderer/src/stage/modes/cinema/sceneAtmosphere';
import {
  SKY_VOICES,
  SPATIAL_WORLDS,
  packVoices,
  resolveSpatialWorld,
} from '../../apps/renderer/src/stage/spatial/worldSky';
import { fitPoeticFontPx, wrapPoeticLines } from '../../apps/renderer/src/stage/modes/stageModeUtils';

const MODES = resolve(process.cwd(), 'apps/renderer/src/stage/modes');
const CINEMA = resolve(MODES, 'cinema');

/** Records every drawing call with its numbers, and complains about anything that is not finite. */
function recorder() {
  const log: string[] = [];
  const bad: string[] = [];
  let depth = 0;
  const note = (name: string, args: unknown[]) => {
    for (const a of args) {
      if (typeof a === 'number' && !Number.isFinite(a)) bad.push(`${name}(${args.join(',')})`);
      if (typeof a === 'string' && /NaN|undefined|Infinity/.test(a)) bad.push(`${name}(${a})`);
    }
    log.push(`${name}:${args.map((a) => (typeof a === 'number' ? a.toFixed(2) : typeof a === 'string' ? a : '')).join(',')}`);
  };
  const gradient = (kind: string) => (...args: unknown[]) => {
    note(kind, args);
    return { addColorStop: (o: number, c: string) => note('stop', [o, c]) };
  };
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_t, key: string) => {
      if (key === 'getTransform') return undefined;
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return gradient(key);
      if (key === 'measureText') return (t: string) => ({ width: t.length * 20 });
      return (...args: unknown[]) => {
        if (key === 'save') depth++;
        if (key === 'restore') depth--;
        note(key, args);
      };
    },
    set: (_t, key: string, value) => {
      if (typeof value === 'number' || typeof value === 'string') note(`=${key}`, [value]);
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log, bad, depth: () => depth };
}

const line = (nowMs: number, stepMs = 300, count = 8) =>
  Array.from({ length: count }, (_, i) => {
    const startMs = 1000 + i * stepMs;
    return { startMs, isActive: nowMs >= startMs && nowMs < startMs + stepMs, isSung: nowMs >= startMs + stepMs };
  });

const frame = (nowMs: number, extra: Partial<AtmosphereInput> = {}): AtmosphereInput => ({
  w: 1280,
  h: 800,
  timeSec: nowMs / 1000,
  effectiveMs: nowMs,
  accentHex: '#e6c37a',
  lineIndex: 0,
  states: line(nowMs),
  ...extra,
});

const voice = (x: number, y: number, force: number): Voice => ({ x, y, size: 60, age: 0.6, index: 0, force });

describe('scene atmospheres', () => {
  it('every kind paints finite numbers in landscape, portrait and at the edges of time', () => {
    expect(ATMOSPHERE_KINDS.length).toBeGreaterThanOrEqual(23);
    for (const kind of ATMOSPHERE_KINDS) {
      for (const [w, h] of [[1280, 800], [390, 844]]) {
        for (const ms of [0, 1010, 2600, 9000]) {
          const r = recorder();
          new SceneAtmosphere(kind).paint(r.ctx, frame(ms, { w, h }));
          expect(r.bad, `${kind} ${w}x${h} @${ms}`).toEqual([]);
          expect(r.log.length, kind).toBeGreaterThan(10);
          expect(r.depth(), `${kind} save/restore`).toBe(0);
        }
      }
    }
  });

  it('every kind answers the sung letter, and draws the same frame twice', () => {
    for (const kind of ATMOSPHERE_KINDS) {
      const draw = (extra: Partial<AtmosphereInput>) => {
        const r = recorder();
        new SceneAtmosphere(kind).paint(r.ctx, frame(2200, extra));
        return r.log.join('|');
      };
      const sung = draw({});
      expect(sung, `${kind} hears the lyric`).not.toBe(draw({ states: [] }));
      expect(sung, `${kind} is deterministic`).toBe(draw({}));
    }
  });

  it('leaves the picture empty for transparent exports but still tracks the letters', () => {
    for (const kind of ATMOSPHERE_KINDS) {
      const r = recorder();
      new SceneAtmosphere(kind).paint(r.ctx, frame(2200, { transparentBg: true }));
      expect(r.log.every((l) => l.startsWith('clearRect')), kind).toBe(true);
    }
  });

  it('no two stages share an atmosphere', () => {
    const used: string[] = [];
    for (const file of readdirSync(CINEMA)) {
      const src = readFileSync(resolve(CINEMA, file), 'utf8');
      for (const m of src.matchAll(/new SceneAtmosphere\('(\w+)'\)/g)) used.push(m[1]);
    }
    expect(new Set(used).size).toBe(used.length);
    expect([...used].sort()).toEqual([...ATMOSPHERE_KINDS].sort());
  });
});

describe('voices of the letters', () => {
  it('rises over half a second and lets go slowly, without a jump between frames', () => {
    expect(evalVoiceForce(0)).toBe(0);
    expect(evalVoiceForce(Number.NaN)).toBe(0);
    expect(evalVoiceForce(4)).toBe(0);
    expect(evalVoiceForce(0.6)).toBeGreaterThan(0.95);
    let prev = 0;
    for (let t = 0; t < 4; t += 1 / 60) {
      const now = evalVoiceForce(t);
      expect(Math.abs(now - prev)).toBeLessThan(0.06);
      prev = now;
    }
  });

  it('never adds up beyond full strength, however many letters sound at once', () => {
    const many = Array.from({ length: 30 }, (_, i) => voice(600 + i, 400, 1));
    expect(fieldAt(many, 600, 80)).toBeLessThanOrEqual(1);
    expect(fieldAt2(many, 600, 400, 80)).toBeLessThanOrEqual(1);
    expect(fieldAt([voice(600, 400, 1)], 1200, 80)).toBe(0);
    expect(voiceShare([voice(0, 0, 1)])).toBe(1);
    expect(voiceShare(many)).toBeLessThan(0.1);
  });

  it('answers from where the letter was drawn, lets the old line fade, and forgets it after a seek', () => {
    const tracker = new VoiceTracker();
    const input = (ms: number, lineIndex: number, states = line(ms)) => ({ w: 1280, h: 800, effectiveMs: ms, lineIndex, states });
    tracker.listen(null, input(1300, 0));
    tracker.mark(null, 0, 200, 300, 50);
    expect(tracker.listen(null, input(1316, 0))[0]).toMatchObject({ x: 200, y: 300, size: 50, index: 0 });

    const next = line(1400).map((s) => ({ ...s, startMs: s.startMs + 9000, isActive: false, isSung: false }));
    const lingering = tracker.listen(null, input(1400, 1, next));
    expect(lingering.map((v) => v.x)).toContain(200);
    expect(tracker.listen(null, input(60000, 2, [])).length).toBe(0);
  });

  it('follows the camera of the scene through the canvas transform', () => {
    const at = (a: number, e: number, f: number) =>
      ({ getTransform: () => ({ a, b: 0, c: 0, d: a, e, f }) }) as unknown as CanvasRenderingContext2D;
    const tracker = new VoiceTracker();
    const input = { w: 640, h: 400, effectiveMs: 1300, lineIndex: 0, states: line(1300) };
    tracker.listen(at(2, 0, 0), input);
    tracker.mark(at(4, 200, 100), 0, 10, 20, 30);
    expect(tracker.listen(at(2, 0, 0), input)[0]).toMatchObject({ x: 120, y: 90, size: 60 });
  });
});

describe('worlds of the 3D stages', () => {
  it('gives every 3D stage a sky of its own', () => {
    const spatial = BUILTIN_STAGE_MODE_META.filter((m) => m.engine === 'three_spatial').map((m) => m.id);
    expect(spatial.length).toBeGreaterThanOrEqual(14);
    for (const id of spatial) expect(Object.keys(SPATIAL_WORLDS), id).toContain(id);
    const worlds = Object.values(SPATIAL_WORLDS);
    expect(new Set(worlds.map((w) => w.kind)).size).toBe(worlds.length);
    expect(new Set(worlds.map((w) => `${w.top}${w.mid}${w.low}`)).size).toBe(worlds.length);
    expect(resolveSpatialWorld('not_a_stage')).toBe(SPATIAL_WORLDS.nebula_vortex);
  });

  it('hands the shaders the loudest letters and silence for the rest', () => {
    const out = Array.from({ length: SKY_VOICES }, () => ({
      x: 0, y: 0, z: 0,
      set(x: number, y: number, z: number) { Object.assign(this, { x, y, z }); },
    })) as unknown as Parameters<typeof packVoices>[1];
    packVoices([...Array.from({ length: 12 }, () => voice(0.2, 0.2, 0.1)), voice(0.8, 0.6, 1)], out);
    expect(out[0].x).toBeCloseTo(0.8);
    packVoices([voice(Number.NaN, 0.5, 1)], out);
    expect(out.every((v) => v.z === 0 && Number.isFinite(v.x))).toBe(true);
  });
});

describe('long verses on narrow screens', () => {
  it('shrinks a verse until every row fits instead of running off the edge', () => {
    const font = (px: number) => `700 ${px}px sans-serif`;
    const verse = '把所有来不及说的话都写进这场下了一整夜的雨里面';
    const px = fitPoeticFontPx(verse, 280, font, 67, 3);
    expect(px).toBeLessThan(67);
    const rows = wrapPoeticLines(verse, 280, font(px), px, 3);
    expect(rows.length).toBeLessThanOrEqual(3);
    for (const row of rows) expect(Array.from(row).length * px).toBeLessThanOrEqual(281);
    expect(fitPoeticFontPx('风起时', 900, font, 67, 3)).toBe(67);
  });
});

describe('video export', () => {
  it('every canvas stage repaints on the exporter clock instead of keeping its first frame', () => {
    const files = [
      ...readdirSync(CINEMA).filter((f) => f.endsWith('Mode.tsx')).map((f) => resolve(CINEMA, f)),
      ...['RainPaneMode', 'TideEditorialMode', 'EchoScrollMode'].map((f) => resolve(MODES, `${f}.tsx`)),
    ];
    for (const file of files) {
      const src = readFileSync(file, 'utf8');
      // The metamorph and living stages share one frame loop
      if (src.includes('createMetamorphStage') || src.includes("from './MetamorphStage'") || src.includes('createTypeStage(')) continue;
      expect(src, file).toContain("addEventListener('meloharbor:exportRenderFrame'");
      expect(src, file).toContain("removeEventListener('meloharbor:exportRenderFrame'");
    }
    for (const shared of ['MetamorphStage.tsx', 'typeStage.tsx']) {
      expect(readFileSync(resolve(CINEMA, shared), 'utf8')).toContain("addEventListener('meloharbor:exportRenderFrame'");
      expect(readFileSync(resolve(CINEMA, shared), 'utf8')).toContain("removeEventListener('meloharbor:exportRenderFrame'");
    }
  });
});
