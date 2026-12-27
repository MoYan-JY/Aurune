// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import { getCustomFontRevision } from '../../../utils/customFontLoader';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { createSeededRng } from '../../core/layoutPacker';
import { evaluateCanonicalLine, splitGraphemes } from '../../core/lyricTokenEngine';
import { parseHexRgb, type StageModeRendererProps } from '../stageModeUtils';
import {
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  syncCanvasSize,
} from './cinemaStageShared';
import { glyphField, handwriteGlyph, traceGlyphStrokes } from './handwriting';
import { drawMistFallback } from './mistWindowFallback';
import { DROP_FLOATS, MistWindowRenderer, type MistFrame } from './mistWindowGl';
import {
  LIGHT_FLOATS,
  SEGMENT_FLOATS,
  lineClearness,
  makeRunner,
  mixTint,
  placeLine,
  runnerFall,
  runnerPassed,
  runnerX,
  smooth01,
  viewChanges,
  viewLights,
  viewOrder,
  viewsAt,
  writeLine,
  type PlacedChar,
  type Runner,
  type TimedChar,
  type WrittenGlyph,
  type WrittenLine,
} from './mistWindowScene';

/** The bundled pen hand first. The rest covers characters it does not have, traditional ones above all. */
const HANDWRITTEN_FONT_STACK =
  '"AuruneHandwriting", "AuruneCalligraphy", "STXingkai", "华文行楷", "STKaiti", "KaiTi", "楷体", "Segoe Script", "Bradley Hand", cursive';

const GRID = 200;
const GRID_EM = 150;
const isLatinWord = (ch: string) => /[A-Za-z\u00c0-\u024f]/.test(ch);

interface TracedChar {
  glyph: WrittenGlyph | null;
  /** Advance width in em */
  advance: number;
}

const traceCache = new Map<string, TracedChar>();
let traceCanvas: HTMLCanvasElement | null = null;

function traceChar(ch: string, fontStack: string): TracedChar {
  const key = `${fontStack}:${getCustomFontRevision()}:${ch}`;
  const known = traceCache.get(key);
  if (known) return known;
  if (!traceCanvas) {
    traceCanvas = document.createElement('canvas');
    traceCanvas.width = GRID;
    traceCanvas.height = GRID;
  }
  const c = traceCanvas.getContext('2d', { willReadFrequently: true });
  if (!c) return { glyph: null, advance: 1 };
  c.clearRect(0, 0, GRID, GRID);
  c.fillStyle = '#fff';
  c.font = `400 ${GRID_EM}px ${fontStack}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(ch, GRID / 2, GRID / 2);
  const px = c.getImageData(0, 0, GRID, GRID).data;
  const ink = new Uint8Array(GRID * GRID);
  let any = false;
  for (let i = 0; i < ink.length; i++) {
    if (px[i * 4 + 3] <= 110) continue;
    ink[i] = 1;
    any = true;
  }
  const strokes = any ? handwriteGlyph(traceGlyphStrokes(ink, GRID, GRID_EM, isLatinWord(ch))) : [];
  const out: TracedChar = {
    glyph: any ? { strokes, field: glyphField(ink, GRID, GRID_EM, strokes) } : null,
    advance: c.measureText(ch).width / GRID_EM,
  };
  if (traceCache.size > 400) traceCache.delete(traceCache.keys().next().value as string);
  traceCache.set(key, out);
  return out;
}

/** Returns true when there was work to do. */
function prepareChar(ch: string, fontStack: string): boolean {
  if (traceCache.has(`${fontStack}:${getCustomFontRevision()}:${ch}`)) return false;
  traceChar(ch, fontStack);
  return true;
}

interface GlassLine extends WrittenLine {
  key: string;
  placed: PlacedChar[];
  drips: Runner[];
}

/** Small rain that has settled on the outer face: a dusting of specks and a few hundred droplets. */
function restingDrops(w: number, h: number, density: number): { data: Float32Array; count: number } {
  const rand = createSeededRng(90210);
  const area = (w * h) / (1280 * 720);
  const count = Math.round(Math.min(2200, 1050 * Math.max(0.35, area)) * Math.max(0.25, density));
  const data = new Float32Array(count * DROP_FLOATS);
  const unit = Math.max(0.9, Math.min(1.5, Math.min(w, h) / 720));
  for (let i = 0; i < count; i++) {
    const big = rand();
    const r = (big > 0.985 ? 3.8 + rand() * 1.8 : big > 0.8 ? 2 + rand() * 1.6 : 1 + rand() * 0.8) * unit;
    data.set([rand() * w, rand() * h, r, rand() * 0.25, rand(), 0.55 + rand() * 0.45], i * DROP_FLOATS);
  }
  return { data, count };
}

export const MistWindowInkMode: React.FC<StageModeRendererProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    if (!props.active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let renderer = MistWindowRenderer.create();
    const audioFilter = new AudioEnvelopeFilter();
    const lastNowRef = { current: 0 };
    const simElapsedRef = { current: 0 };
    const lastPaintedRef = { current: 0 };
    let lastTrackId = '';
    let rafId = 0;
    let fontRev = 0;
    let gone = false;

    const lines = new Map<string, GlassLine>();
    const runners = new Map<string, Runner>();
    const askedFonts = new Set<string>();
    const lights = [new Float32Array(160 * LIGHT_FLOATS), new Float32Array(160 * LIGHT_FLOATS)];
    let changes: number[] = [0];
    let order = viewOrder(1);
    let outsideKey = '';
    let trails = new Float32Array(2400 * SEGMENT_FLOATS);
    let drops = new Float32Array(1600 * DROP_FLOATS);
    let trailCount = 0;
    let dropCount = 0;

    const addTrail = (ax: number, ay: number, bx: number, by: number, r: number, strength: number, face: 1 | 2) => {
      if ((trailCount + 1) * SEGMENT_FLOATS > trails.length) {
        const more = new Float32Array(trails.length * 2);
        more.set(trails);
        trails = more;
      }
      trails.set([ax, ay, bx, by, r, r, 0, 0.5, strength, face], trailCount * SEGMENT_FLOATS);
      trailCount++;
    };
    const addDrop = (x: number, y: number, r: number, stretch: number, seed: number, alpha: number) => {
      if (r < 0.4 || alpha < 0.02) return;
      if ((dropCount + 1) * DROP_FLOATS > drops.length) {
        const more = new Float32Array(drops.length * 2);
        more.set(drops);
        drops = more;
      }
      drops.set([x, y, r, stretch, seed, alpha], dropCount * DROP_FLOATS);
      dropCount++;
    };

    /** The track of a drop. Rain on the outer face also shows the drop and the beads it leaves; on the inner one only the wet line is seen. */
    const drawRunner = (run: Runner, nowSec: number, dryTime: number, face: 1 | 2) => {
      const age = nowSec - run.bornSec;
      if (age <= 0) return;
      const fall = runnerFall(run, nowSec);
      const step = Math.max(5, run.r * 1.7);
      let px = runnerX(run, 0);
      let pd = 0;
      for (let d = step; d <= fall + step; d += step) {
        const to = Math.min(d, fall);
        if (to - pd < 0.3) break;
        const x = runnerX(run, to);
        const left = 1 - (nowSec - runnerPassed(run, to)) / dryTime;
        if (left > 0.05) addTrail(px, run.y0 + pd, x, run.y0 + to, run.r * (0.62 + 0.2 * Math.sin(to / (run.r * 2.7) + run.phase)), Math.min(1, left * 1.35), face);
        px = x;
        pd = to;
      }
      if (face === 1) return;
      for (const b of run.beads) {
        if (b.d > fall - run.r) break;
        const since = nowSec - runnerPassed(run, b.d);
        const left = 1 - since / (dryTime * 1.7);
        if (left <= 0) continue;
        const pull = smooth01(since / 0.5);
        addDrop(runnerX(run, b.d) + b.dx, run.y0 + b.d, Math.max(0.9, b.r) * (0.6 + 0.4 * pull) * Math.sqrt(left), 0.1, b.d % 1, 1);
      }
      const speed = (fall - runnerFall(run, nowSec - 0.12)) / 0.12;
      const grown = smooth01(age / 0.7);
      addDrop(runnerX(run, fall), run.y0 + fall, run.r * (0.35 + 0.65 * grown), Math.min(1, 0.22 + speed / (run.r * 34)), 0.31, 1);
    };

    const runnerFor = (key: string, make: () => Runner) => {
      let r = runners.get(key);
      if (!r) {
        r = make();
        if (runners.size > 160) runners.delete(runners.keys().next().value as string);
        runners.set(key, r);
      }
      return r;
    };

    const fallRain = (nowSec: number, w: number, h: number, density: number) => {
      const unit = Math.max(0.9, Math.min(1.5, Math.min(w, h) / 720));
      const slots = Math.round(Math.min(34, Math.max(7, (w / 1280) * 18 + 4)) * density);
      for (let i = 0; i < slots; i++) {
        const own = createSeededRng(i * 5741 + 11);
        const period = 17 + own() * 13;
        const shift = own() * period;
        const turn = Math.floor((nowSec + shift) / period);
        const born = turn * period - shift;
        const run = runnerFor(`rain|${i}|${turn}|${Math.round(w)}x${Math.round(h)}`, () => {
          const rand = createSeededRng(i * 7919 + turn * 104729 + 5);
          const size = rand();
          const r = (size > 0.8 ? 5.2 + rand() * 1.8 : 3 + rand() * 1.8) * unit;
          const x = ((i + 0.1 + rand() * 0.8) / slots) * w;
          const y = rand() < 0.45 ? -r * 2 : rand() * h * 0.5;
          return makeRunner(i * 31 + turn * 977 + 3, x, y, r, born, h - y + r * 5, period);
        });
        drawRunner(run, nowSec, 5.5, 2);
      }
      // New rain lands, sits for a while and is gone
      const landing = Math.round(70 * density * Math.max(0.5, (w * h) / (1280 * 720)));
      for (let i = 0; i < landing; i++) {
        const own = createSeededRng(i * 3571 + 29);
        const period = 7 + own() * 12;
        const at = nowSec / period + own();
        const turn = Math.floor(at);
        const age = (at - turn) * period;
        const rand = createSeededRng(i * 1613 + turn * 7307);
        const x = rand() * w;
        const y = rand() * h;
        const r = (2 + rand() * rand() * 4.2) * unit;
        const pop = age < 0.09 ? 0.5 + age * 8 : 1 + 0.2 * Math.exp(-(age - 0.09) * 12);
        addDrop(x, y, r * pop * (1 - smooth01((age - period + 2.5) / 2.5)), 0.12, rand(), 1);
      }
    };

    const glassLine = (
      lineIdx: number,
      chars: TimedChar[],
      timingRev: string,
      font: string,
      w: number,
      h: number,
      scale: number
    ): GlassLine => {
      const key = `${lineIdx}|${timingRev}|${chars.map((c) => c.char).join('')}|${font}|${getCustomFontRevision()}|${fontRev}|${w}x${h}|${scale}`;
      const known = lines.get(key);
      if (known) return known;
      const text = chars.map((c) => c.char).join('');
      const ask = `${font}|${text}`;
      if (!askedFonts.has(ask) && typeof document !== 'undefined' && document.fonts) {
        askedFonts.add(ask);
        const spec = `400 ${GRID_EM}px ${font}`;
        if (!document.fonts.check(spec, text)) {
          document.fonts
            .load(spec, text)
            .then(() => {
              if (gone) return;
              for (const c of chars) traceCache.delete(`${font}:${getCustomFontRevision()}:${c.char}`);
              fontRev++;
              lastPaintedRef.current = 0;
            })
            .catch(() => undefined);
        }
      }
      const placed = placeLine(chars, lineIdx, w, h, scale, (ch) => traceChar(ch, font).advance);
      const written = writeLine(placed, lineIdx, (ch) => traceChar(ch, font).glyph);
      // A little water gathers under two or three strokes and runs off later
      const rand = createSeededRng(lineIdx * 4099 + 7);
      const drips = written.ends
        .filter(() => rand() < 0.42)
        .slice(0, 2)
        .map((e, i) => {
          const r = Math.max(1.6, e.width * (0.15 + rand() * 0.06));
          return makeRunner(lineIdx * 131 + i, e.x, e.y + e.width * 0.3, r, e.atSec + 0.5 + rand() * 1.6, h * (0.08 + rand() * 0.2), 9);
        });
      const out: GlassLine = { ...written, key, placed, drips };
      if (lines.size > 10) lines.delete(lines.keys().next().value as string);
      lines.set(key, out);
      return out;
    };

    const renderFrame = (nowMs: number, overrideTimeSec?: number) => {
      const p = propsRef.current;
      if (!p.active) return;
      const again = () => {
        if (p.surface !== 'video_export' && overrideTimeSec === undefined) rafId = requestAnimationFrame((ts) => renderFrame(ts));
      };
      if (overrideTimeSec === undefined && shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
        again();
        return;
      }

      const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
      const frame = resolveCinemaFrameTime(p.surface, p.clock, nowMs, lastNowRef, simElapsedRef, p.tuning.speed);
      const timeSec = overrideTimeSec ?? frame.timeSec;
      const audio = sampleCinemaAudio(audioFilter, timeSec, frame.dtSec, p.chorusActive, p.tuning.intensity, p.surface);
      const lyricState = sampleStageModeLyrics(p, timeSec);
      if (lyricState.trackId !== lastTrackId) {
        lastTrackId = lyricState.trackId;
        lines.clear();
      }

      trailCount = 0;
      dropCount = 0;
      const lowPower = p.qualityTier === 'still' || p.qualityTier === 'eco';
      const density = Math.max(0, p.tuning.density) * (lowPower ? 0.7 : 1);
      fallRain(timeSec, w, h, density);

      // ---- lines on the glass: the one being sung, and the one that is closing over
      const written: MistFrame['lines'] = [];
      let breath: MistFrame['breath'] = [0, 0, 1, 0];
      if (p.showLyrics) {
        const chosenFontId = usePlayerStore.getState().settings.visual.lyricFontFamily || 'system_sans';
        const font = chosenFontId === 'system_sans' ? HANDWRITTEN_FONT_STACK : lyricState.fontCss;
        const { activeIdx, lines: all, effectiveMs } = lyricState;
        const scale = p.tuning.fontScale;
        const now = effectiveMs / 1000;
        const timed = (idx: number): { chars: TimedChar[]; rev: string } => {
          const c = idx === activeIdx ? { chars: lyricState.charStates, timingRev: lyricState.timingRev } : evaluateCanonicalLine(all[idx], effectiveMs, all[idx].text);
          return {
            chars: c.chars.map((s) => ({ char: s.char, startSec: s.startMs / 1000, endSec: s.endMs / 1000 })),
            rev: c.timingRev,
          };
        };
        const put = (line: GlassLine, at: number, clear: number) => {
          written.push({ marks: line.marks, segments: line.segments, count: line.count, nowSec: at, clear });
          if (clear > 0.4) for (const d of line.drips) drawRunner(d, at, 4, 1);
        };
        if (activeIdx < 0) {
          // Before the first line the title is written on the glass
          const at = all.length > 0 ? now : timeSec === 0 ? 1e6 : timeSec;
          const chars = lyricState.charStates.map((s, i) => ({ char: s.char, startSec: 0.5 + i * 0.36, endSec: 0.5 + (i + 1) * 0.36 }));
          put(glassLine(-1, chars, 'title', font, w, h, scale), at, 1);
        } else {
          for (const idx of [activeIdx - 1, activeIdx]) {
            if (idx < 0) continue;
            const next = all[idx + 1] ? all[idx + 1].startMs / 1000 : null;
            const later = all[idx + 2] ? all[idx + 2].startMs / 1000 : null;
            const clear = idx === activeIdx ? 1 : lineClearness(now, next, later);
            if (clear <= 0.01) continue;
            const { chars, rev } = timed(idx);
            const line = glassLine(idx, chars, rev, font, w, h, scale);
            put(line, now, clear);
            if (idx === activeIdx && line.placed.length > 0) {
              const first = line.placed[0];
              const last = line.placed[line.placed.length - 1];
              const since = now - first.startSec;
              const amount = smooth01((since + 0.2) / 0.5) * Math.exp(-Math.max(0, since) * 0.7);
              breath = [(first.x + last.x) / 2, (first.y + last.y) / 2, Math.max(w * 0.2, first.size * 3), amount];
            }
          }
        }
      }

      // Read one character of the coming line per frame, so that its start does not cost a visible hitch
      if (p.showLyrics && p.surface !== 'video_export') {
        const coming = lyricState.nextLine?.text;
        if (coming) {
          const chosen = usePlayerStore.getState().settings.visual.lyricFontFamily || 'system_sans';
          const font = chosen === 'system_sans' ? HANDWRITTEN_FONT_STACK : lyricState.fontCss;
          for (const ch of splitGraphemes(coming)) if (ch.trim() && prepareChar(ch, font)) break;
        }
      }

      const [ar, ag, ab] = parseHexRgb(p.themeAccent);
      const accent = [ar / 255, ag / 255, ab / 255] as const;
      // Another place to look out on every half minute or so, always together with a new line
      const songKey = `${lyricState.trackId}|${lyricState.trackTitle}|${lyricState.lines.length}`;
      if (songKey !== outsideKey) {
        outsideKey = songKey;
        changes = viewChanges(lyricState.lines.map((l) => l.startMs / 1000));
        order = viewOrder(Array.from(lyricState.trackTitle).reduce((s, c) => (s * 31 + (c.codePointAt(0) ?? 0)) % 1000003, 7));
      }
      const viewSec = lyricState.lines.length > 0 ? lyricState.effectiveMs / 1000 : timeSec;
      const shown = viewsAt(Math.max(0, viewSec), changes, order);
      const mistFrame: MistFrame = {
        w,
        h,
        accent,
        timeSec,
        views: shown.map((v, i) => ({
          kind: v.kind,
          gain: v.gain,
          lights: lights[i],
          lightCount: viewLights(v.kind, timeSec, v.sinceSec, accent, lights[i], lowPower, w / h),
        })),
        tint: mixTint(shown).map((c, i) => c * 0.88 + accent[i] * 0.12) as [number, number, number],
        lines: written,
        trails,
        trailCount,
        drops,
        dropCount,
        breath,
        fog: 0.86 + Math.min(2, p.tuning.blur) * 0.13,
        lamp: (0.82 + 0.2 * p.tuning.glow) * (1 + (audio.bass * 0.1 + audio.chorusEnergy * 0.08) * p.tuning.intensity),
        transparent: Boolean(p.transparentBg),
      };

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (renderer?.lost) {
        renderer.dispose();
        renderer = null;
      }
      if (renderer) {
        const cut = p.surface === 'video_export' ? 1 : lowPower ? 0.62 : p.qualityTier === 'balanced' ? 0.8 : 1;
        const pw = Math.max(2, Math.round(canvas.width * cut));
        const ph = Math.max(2, Math.round(canvas.height * cut));
        renderer.render(mistFrame, pw, ph, `${w}x${h}|${density}`, () => restingDrops(w, h, density));
        ctx.drawImage(renderer.canvas, 0, 0, canvas.width, canvas.height);
      } else {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawMistFallback(ctx, mistFrame);
      }
      again();
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
      if (detail && typeof detail.clockMs === 'number') renderFrame(detail.clockMs, detail.clockMs / 1000);
    };
    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);

    rafId = requestAnimationFrame((ts) => renderFrame(ts));
    return () => {
      gone = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      renderer?.dispose();
    };
  }, [props.active, props.surface, props.clock]);

  return <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} />;
};
