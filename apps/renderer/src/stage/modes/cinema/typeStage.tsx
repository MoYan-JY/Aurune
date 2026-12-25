// SPDX-License-Identifier: GPL-3.0-only

/**
 * What the 百变活字 stages share: the clock, the exchange of sentences, glyph pictures, fonts and preparation.
 * A style brings its own setting, motion, ground and exchange.
 */

import React, { useEffect, useRef } from 'react';
import type { StageModeTuning } from '@meloharbor/shared';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import { getCustomFontRevision } from '../../../utils/customFontLoader';
import { AudioEnvelopeFilter } from '../../core/audioEnvelopeFilter';
import { evaluateCanonicalLine } from '../../core/lyricTokenEngine';
import { parseHexRgb, type StageModeRendererProps } from '../stageModeUtils';
import { resolveCinemaFrameTime, sampleCinemaAudio, sampleStageModeLyrics, shouldSkipCinemaFrame, syncCanvasSize } from './cinemaStageShared';
import { clamp01, type TimedChar } from './movableType';
import type { Rgb } from './typeColor';

/** Room around a glyph in its picture, in em: a halo needs much, a bare letter little */
const padOf = (ink: Ink): number => (ink.soft ? 0.32 : ink.edge ? ink.edge + 0.14 : 0.16);
const CELL_SIZES = [96, 192, 384] as const;
const CELL_BYTES = 88e6;

export interface Ink {
  color: string;
  /** 0 sharp, 1 out of focus, 2 a halo */
  soft?: 0 | 1 | 2;
  /** Outline in em, painted under the glyph */
  edge?: number;
  edgeColor?: string;
  /** Lies under other letters: a smaller picture will do */
  under?: boolean;
}

/** Draws glyphs from pictures kept in the size that is needed, up to a fixed amount of memory. */
export class TypePen {
  ctx!: CanvasRenderingContext2D;
  w = 1;
  h = 1;
  /** Unit for lines and small things: 1 on a screen 1000 high or wide */
  u = 1;
  dpr = 1;
  font = 'sans-serif';
  weight = 800;
  private cells = new Map<string, HTMLCanvasElement>();
  private bytes = 0;
  private ruler = document.createElement('canvas').getContext('2d');
  private widths = new Map<string, number>();

  forget(): void {
    this.cells.clear();
    this.widths.clear();
    this.bytes = 0;
  }

  get kept(): number {
    return this.cells.size;
  }

  advance = (ch: string): number => {
    const key = `${this.weight}|${this.font}|${ch}`;
    let v = this.widths.get(key);
    if (v === undefined) {
      if (!this.ruler) return 0.55;
      this.ruler.font = `${this.weight} 100px ${this.font}`;
      v = this.ruler.measureText(ch).width / 100;
      if (this.widths.size > 4000) this.widths.clear();
      this.widths.set(key, v);
    }
    return v;
  };

  /** The picture of a glyph; `px` is the size it is shown at, in device pixels. */
  cell(ch: string, ink: Ink, px: number): HTMLCanvasElement {
    const soft = ink.soft ?? 0;
    const em = soft ? CELL_SIZES[1] : px <= CELL_SIZES[0] ? CELL_SIZES[0] : px <= CELL_SIZES[1] * 1.15 ? CELL_SIZES[1] : ink.under ? CELL_SIZES[1] : CELL_SIZES[2];
    const key = `${soft}|${em}|${ink.color}|${ink.edge ?? 0}|${ink.edgeColor ?? ''}|${ch}|${this.weight}|${this.font}|${getCustomFontRevision()}`;
    const known = this.cells.get(key);
    if (known) {
      this.cells.delete(key);
      this.cells.set(key, known);
      return known;
    }
    const side = Math.round(em * (1 + padOf(ink) * 2));
    let c = document.createElement('canvas');
    c.width = c.height = side;
    const x = c.getContext('2d');
    if (x) {
      x.font = `${this.weight} ${em}px ${this.font}`;
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      if (ink.edge) {
        x.strokeStyle = ink.edgeColor ?? '#fff';
        x.lineWidth = ink.edge * 2 * em;
        x.lineJoin = 'round';
        x.strokeText(ch, side / 2, side / 2 + em * 0.04);
      }
      if (ink.color !== 'none') {
        x.fillStyle = ink.color;
        x.fillText(ch, side / 2, side / 2 + em * 0.04);
      }
    }
    if (soft) {
      // Out of focus by going through a tiny copy: the same everywhere, no filter needed
      const small = Math.round(side / (soft === 1 ? 9 : 17));
      for (let at = side; at > small; ) {
        at = Math.max(small, Math.ceil(at / 2));
        const half = document.createElement('canvas');
        half.width = half.height = at;
        const g = half.getContext('2d');
        if (g) {
          g.imageSmoothingQuality = 'high';
          g.drawImage(c, 0, 0, at, at);
        }
        c = half;
      }
    }
    this.cells.set(key, c);
    this.bytes += c.width * c.height * 4;
    while (this.bytes > CELL_BYTES && this.cells.size > 1) {
      const [old, dropped] = this.cells.entries().next().value as [string, HTMLCanvasElement];
      this.cells.delete(old);
      this.bytes -= dropped.width * dropped.height * 4;
    }
    return c;
  }

  /** The glyph around the origin of the current transform. */
  stamp(ch: string, size: number, ink: Ink, alpha = 1, zoom = 1): void {
    if (alpha <= 0.004) return;
    const s = size * (1 + padOf(ink) * 2);
    this.ctx.globalAlpha = Math.min(1, alpha);
    this.ctx.drawImage(this.cell(ch, ink, size * this.dpr * Math.max(1, Math.min(1.3, zoom))), -s / 2, -s / 2, s, s);
  }

  glyph(ch: string, x: number, y: number, size: number, ink: Ink, o: { alpha?: number; rot?: number; sx?: number; sy?: number } = {}): void {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    if (o.rot) c.rotate(o.rot);
    if (o.sx !== undefined || o.sy !== undefined) c.scale(o.sx ?? 1, o.sy ?? 1);
    this.stamp(ch, size, ink, o.alpha ?? 1, o.sx ?? 1);
    c.restore();
  }
}

export interface LineInput {
  chars: TimedChar[];
  idx: number;
  /** When the next sentence begins */
  endSec: number;
  w: number;
  h: number;
  scale: number;
  advance: (ch: string) => number;
  title: string;
  artist: string;
}

export interface LineView<S> {
  scene: S;
  idx: number;
  /** When it came on screen */
  from: number;
}

export interface TypeFrame<S> {
  pen: TypePen;
  t: number;
  cur: LineView<S>;
  /** The sentence before, while the two are being exchanged */
  prev: LineView<S> | null;
  /** 0..1 through the exchange; 1 = done */
  q: number;
  accent: Rgb;
  bass: number;
  chorus: number;
  tuning: StageModeTuning;
  transparent: boolean;
  low: boolean;
}

export interface TypeStyle<S> {
  /** Lettering when the listener has not chosen a face */
  face?: string;
  weight: number;
  /** The exchange starts this long before the sentence and takes `span` seconds */
  early: number;
  span: number;
  compose(input: LineInput): S;
  frame(f: TypeFrame<S>): void;
  /** Ground alone: no lyrics wanted, or none there */
  quiet(f: Omit<TypeFrame<S>, 'cur' | 'prev' | 'q'>): void;
  /** Glyph pictures the sentence is going to need */
  inks?(scene: S, accent: Rgb, transparent: boolean): Array<[ch: string, ink: Ink, size: number]>;
}

export function createTypeStage<S>(style: TypeStyle<S>, name: string): React.FC<StageModeRendererProps> {
  const Stage: React.FC<StageModeRendererProps> = (props) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const propsRef = useRef(props);
    propsRef.current = props;

    useEffect(() => {
      if (!props.active) return;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      const pen = new TypePen();
      const audioFilter = new AudioEnvelopeFilter();
      const lastNowRef = { current: 0 };
      const simElapsedRef = { current: 0 };
      const lastPaintedRef = { current: 0 };
      const scenes = new Map<string, S>();
      const askedFonts = new Set<string>();
      let lastTrackId = '';
      let rafId = 0;
      let gone = false;

      /** A face may still be on its way: set everything again once it is there. */
      const askFont = (text: string) => {
        const key = `${pen.font}|${text}`;
        if (askedFonts.has(key) || !document.fonts) return;
        askedFonts.add(key);
        const spec = `${pen.weight} 60px ${pen.font}`;
        if (document.fonts.check(spec, text)) return;
        document.fonts
          .load(spec, text)
          .then(() => {
            if (gone) return;
            pen.forget();
            scenes.clear();
            lastPaintedRef.current = 0;
          })
          .catch(() => undefined);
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
        const state = sampleStageModeLyrics(p, timeSec);
        const chosen = usePlayerStore.getState().settings.visual.lyricFontFamily || 'system_sans';
        pen.ctx = ctx;
        pen.w = w;
        pen.h = h;
        pen.u = Math.min(w, h * 1.5) / 1000;
        pen.dpr = dpr;
        pen.font = chosen === 'system_sans' && style.face ? style.face : state.fontCss;
        pen.weight = style.weight;
        if (state.trackId !== lastTrackId) {
          lastTrackId = state.trackId;
          scenes.clear();
        }
        const all = state.lines;
        const t = all.length ? state.effectiveMs / 1000 : timeSec;
        const base = {
          pen,
          t,
          accent: parseHexRgb(p.themeAccent) as unknown as Rgb,
          bass: audio.bass * p.tuning.intensity,
          chorus: audio.chorusEnergy * p.tuning.intensity,
          tuning: p.tuning,
          transparent: Boolean(p.transparentBg),
          low: p.qualityTier === 'still' || p.qualityTier === 'eco',
        };
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (!p.showLyrics || (all.length === 0 && !state.trackTitle)) {
          style.quiet(base);
          again();
          return;
        }

        const sceneOf = (idx: number): S => {
          let chars: TimedChar[];
          let rev = 'title';
          if (idx < 0) chars = Array.from(state.trackTitle).map((char, i) => ({ char, startSec: 0.5 + i * 0.2, endSec: 0.7 + i * 0.2 }));
          else {
            const c =
              idx === state.activeIdx
                ? { chars: state.charStates, timingRev: state.timingRev }
                : evaluateCanonicalLine(all[idx], state.effectiveMs, all[idx].text);
            chars = c.chars.map((s) => ({ char: s.char, startSec: s.startMs / 1000, endSec: s.endMs / 1000 }));
            rev = c.timingRev;
          }
          const text = chars.map((c) => c.char).join('');
          const key = `${idx}|${rev}|${text}|${pen.font}|${getCustomFontRevision()}|${w}x${h}|${p.tuning.fontScale}`;
          const known = scenes.get(key);
          if (known) return known;
          askFont(text);
          const scene = style.compose({
            chars,
            idx,
            endSec: idx + 1 < all.length ? all[idx + 1].startMs / 1000 : 1e6,
            w,
            h,
            scale: p.tuning.fontScale,
            advance: pen.advance,
            title: state.trackTitle,
            artist: state.trackArtist,
          });
          if (scenes.size > 6) scenes.delete(scenes.keys().next().value as string);
          scenes.set(key, scene);
          return scene;
        };

        // The title is shown first if there is time to read it
        const titled = all.length === 0 || all[0].startMs >= 2500;
        const enterAt = (i: number) => (i < 0 || (i === 0 && !titled) ? 0 : all[i].startMs / 1000 - style.early);
        let cur = Math.max(titled ? -1 : 0, state.activeIdx);
        if (cur + 1 < all.length && t >= enterAt(cur + 1)) cur++;
        const from = enterAt(cur);
        const hasPrev = cur > (titled ? -1 : 0);
        // A sentence that follows quickly must not begin half exchanged
        const q = hasPrev ? clamp01((t - from) / style.span) : 1;
        style.frame({
          ...base,
          cur: { scene: sceneOf(cur), idx: cur, from },
          prev: q < 1 ? { scene: sceneOf(cur - 1), idx: cur - 1, from: enterAt(cur - 1) } : null,
          q,
        });

        // Set and paint the next sentence beforehand, a few glyphs per frame
        if (p.surface !== 'video_export' && style.inks && cur + 1 < all.length && enterAt(cur + 1) - t < 1.4) {
          let left = 4;
          for (const [ch, ink, size] of style.inks(sceneOf(cur + 1), base.accent, base.transparent)) {
            const before = pen.kept;
            pen.cell(ch, ink, size * dpr);
            if (pen.kept > before && --left <= 0) break;
          }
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
        pen.forget();
        scenes.clear();
      };
    }, [props.active, props.surface, props.clock]);

    return (
      <canvas
        ref={canvasRef}
        data-testid={`stage-mode-${props.modeId.replace(/_/g, '-')}`}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
      />
    );
  };
  Stage.displayName = name;
  return Stage;
}
