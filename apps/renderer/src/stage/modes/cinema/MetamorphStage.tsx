// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import { evaluateCanonicalLine, type EvaluatedCharState, type TokenizableLyricLine } from '../../core/lyricTokenEngine';
import { AudioEnvelopeFilter, type StageAudioFrame } from '../../core/audioEnvelopeFilter';
import { hexToRgba, type StageModeRendererProps } from '../stageModeUtils';
import { clamp01 } from './cinemaModeKernels';
import {
  resolveCinemaFrameTime,
  sampleCinemaAudio,
  sampleStageModeLyrics,
  shouldSkipCinemaFrame,
  splitGraphemes,
  syncCanvasSize,
} from './cinemaStageShared';
import { computeSafeStageRect } from './glyphFxKernels';
import { createCanvas, drawSprite, MetaGlyphBank } from './metamorphEngine';
import {
  buildLyricUnits,
  currentUnitIndex,
  evalLineFade,
  groupLyricUnits,
  synthesizeTitleChars,
  wrapPhrases,
  LINE_FADE_SEC,
  type LyricPhrase,
  type LyricUnit,
  type MetaGlyphBox,
  type MetaRect,
} from './metamorphKernels';

/** Everything a「字形幻变」scene may read for one frame. */
export interface MetaFrame {
  ctx: CanvasRenderingContext2D;
  bank: MetaGlyphBank;
  w: number;
  h: number;
  dpr: number;
  /** Lyric area, already clear of the app chrome and the caption line */
  area: MetaRect & { cx: number; cy: number; right: number; bottom: number };
  /** Height kept free under the lyric area for the translation and caption; 0 without them */
  footer: number;
  portrait: boolean;
  timeSec: number;
  dtSec: number;
  /** Monotonic phase that runs a little faster on the beat; never jumps backwards */
  groove: number;
  audio: StageAudioFrame;
  bands: [number, number, number, number, number];
  beat: number;
  high: number;
  chars: readonly EvaluatedCharState[];
  units: readonly LyricUnit[];
  unitIdx: number;
  /** Neighbouring syllables joined until each group holds for about a second */
  phrases: readonly LyricPhrase[];
  phraseIdx: number;
  effectiveMs: number;
  lineIdx: number;
  /** Seconds since this line began */
  lineAge: number;
  /** Seconds until the next line begins; 99 when there is none */
  lineLeft: number;
  /** When the last syllable of this line ends */
  lineEndMs: number;
  prevText: string;
  nextText: string;
  /** The whole lyric; empty while the title is playing or lyrics are hidden */
  lines: readonly TokenizableLyricLine[];
  /** Real per-grapheme timing of any line, for scenes whose camera travels across lines */
  charsOf(lineIdx: number): readonly EvaluatedCharState[];
  /** Identifies the current track and font state, for layouts cached across frames */
  trackKey: string;
  fontCss: string;
  accent: string;
  transparentBg: boolean;
  /** 0..2 user tunings */
  intensity: number;
  density: number;
  glow: number;
  fontScale: number;
  /** 0 = motion reduced by the user */
  motion: number;
  eco: boolean;
  /** Stage quality multiplier for particle-like counts */
  detail: number;
}

export interface MetaScene {
  /** Paints the whole frame, background included (skip the background when `transparentBg`). */
  draw(frame: MetaFrame): void;
  /** Prepares one glyph of the next line while the current one plays, under the build budget. */
  warm?(frame: MetaFrame, char: string, index: number): void;
  dispose?(): void;
}

export interface MetamorphModeSpec {
  id: string;
  /**
   * How one line hands over to the next: `dissolve` cross-fades, `own` leaves it to the scene, and
   * `take` is one continuous shot that only cross-fades when the listener jumps elsewhere.
   */
  transition: 'dissolve' | 'own' | 'take';
  /** Shows the complete line small underneath, for scenes that stage one syllable at a time. */
  caption?: boolean;
  /** Sets the caption on a dark label, for scenes whose backdrop changes colour */
  captionChip?: boolean;
  /** Prints the caption in dark ink, for scenes on bright paper, sand or plaster */
  captionDark?: boolean;
  /** Uses more of the screen, for stages whose letters are the whole picture */
  roomy?: boolean;
  /** Minimum hold of one phrase; longer for scenes that spend part of it morphing */
  phraseHoldMs?: number;
  createScene: () => MetaScene;
}

function drawCaption(f: MetaFrame, translation: string, showLine: boolean, bottom: number, chip: boolean, dark: boolean): void {
  const { ctx } = f;
  const px = Math.max(13, Math.min(22, Math.round(Math.min(f.w, f.h * 1.4) * 0.021)));
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const ink = dark ? '38, 34, 30' : '238, 241, 248';
  ctx.strokeStyle = dark ? 'rgba(255, 253, 247, 0.34)' : 'rgba(6, 7, 11, 0.62)';
  let y = bottom - px * 0.7;
  const maxW = f.area.width;
  const label = (cy: number, width: number, size: number) => {
    if (!chip) return;
    ctx.fillStyle = 'rgba(10, 11, 16, 0.9)';
    ctx.fillRect((f.w - width) / 2 - size * 0.7, cy - size * 0.82, width + size * 1.4, size * 1.64);
  };
  if (translation) {
    ctx.textAlign = 'center';
    ctx.font = `500 ${px}px ${f.fontCss}`;
    const w = ctx.measureText(translation).width;
    if (w > maxW) ctx.font = `500 ${Math.max(10, (px * maxW) / w)}px ${f.fontCss}`;
    label(y, Math.min(w, maxW), px);
    ctx.lineWidth = 3;
    ctx.strokeText(translation, f.w / 2, y);
    ctx.fillStyle = `rgba(${ink}, 0.74)`;
    ctx.fillText(translation, f.w / 2, y);
    y -= px * 1.6;
  }
  if (showLine && f.chars.length > 0) {
    let size = px * 1.12;
    ctx.textAlign = 'left';
    ctx.font = `600 ${size}px ${f.fontCss}`;
    const full = f.chars.map((c) => c.char).join('');
    const w = ctx.measureText(full).width;
    if (w > maxW) {
      size = Math.max(9, (size * maxW) / w);
      ctx.font = `600 ${size}px ${f.fontCss}`;
    }
    // Prefix widths keep kerning and ligatures exact while colouring grapheme by grapheme
    const total = ctx.measureText(full).width;
    const x0 = (f.w - total) / 2;
    label(y, total, size);
    ctx.lineWidth = 3;
    ctx.strokeText(full, x0, y);
    ctx.fillStyle = `rgba(${ink}, 0.44)`;
    ctx.fillText(full, x0, y);
    let done = '';
    let part = 0;
    for (const c of f.chars) {
      if (c.isSung) done += c.char;
      else {
        if (c.isActive) part = ctx.measureText(done + c.char).width - ctx.measureText(done).width;
        part *= c.isActive ? c.progress01 : 0;
        break;
      }
    }
    const sungW = ctx.measureText(done).width + part;
    if (sungW > 0.5) {
      ctx.beginPath();
      ctx.rect(x0 - 2, y - size, sungW + 2, size * 2);
      ctx.clip();
      ctx.fillStyle = dark ? '#26221e' : '#ffffff';
      ctx.fillText(full, x0, y);
    }
  }
  ctx.restore();
}

/** Builds a stage mode around a scene: clock, audio, lyrics, pause freeze, export, transitions. */
export function createMetamorphMode(spec: MetamorphModeSpec): React.FC<StageModeRendererProps> {
  const Mode: React.FC<StageModeRendererProps> = (props) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const propsRef = useRef(props);
    propsRef.current = props;

    useEffect(() => {
      if (!props.active) return;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;

      const scene = spec.createScene();
      const bank = new MetaGlyphBank();
      const audioFilter = new AudioEnvelopeFilter();
      const lastNowRef = { current: 0 };
      const simElapsedRef = { current: 0 };
      const lastPaintedRef = { current: 0 };
      let outgoing: HTMLCanvasElement | null = null;
      let outgoingLine = Number.NaN;
      let lastLineKey = '';
      let lastActiveIdx = -1;
      let measuredLines: unknown = null;
      let anyTranslation = false;
      const timings = new WeakMap<TokenizableLyricLine, readonly EvaluatedCharState[]>();
      let groove = 0;
      let beat = 0;
      let high = 0;
      let warmed = 0;
      let frames = 0;
      let rafId = 0;

      const renderFrame = (nowMs: number, overrideTimeSec?: number) => {
        const p = propsRef.current;
        if (!p.active) return;
        const live = overrideTimeSec === undefined;
        if (live && shouldSkipCinemaFrame(p.surface, p.qualityTier, nowMs, lastPaintedRef, true)) {
          rafId = requestAnimationFrame(renderFrame);
          return;
        }

        const { w, h, dpr } = syncCanvasSize(canvas, p.qualityTier, p.surface);
        const time = resolveCinemaFrameTime(p.surface, p.clock, nowMs, lastNowRef, simElapsedRef, p.tuning.speed);
        const timeSec = overrideTimeSec ?? time.timeSec;
        const dtSec = time.dtSec;
        const audio = sampleCinemaAudio(audioFilter, timeSec, dtSec, p.chorusActive, p.tuning.intensity, p.surface);
        const rawBeat = Math.max(audio.beatImpulse, (audio.bassFlux ?? 0) * 0.72);
        const rawHigh = Math.max(audio.snareImpulse, audio.high * 0.65);
        if (!live) {
          beat = rawBeat;
          high = rawHigh;
          groove = timeSec;
        } else if (dtSec > 0) {
          beat += (rawBeat - beat) * (1 - Math.exp(-dtSec / (rawBeat > beat ? 0.045 : 0.22)));
          high += (rawHigh - high) * (1 - Math.exp(-dtSec / (rawHigh > high ? 0.05 : 0.2)));
          groove += dtSec * (1 + beat * 0.35 + audio.bass * 0.15);
        }

        const lyric = sampleStageModeLyrics(p, timeSec);
        const activeLine = lyric.activeLine;
        let chars: readonly EvaluatedCharState[] = lyric.charStates;
        let effectiveMs = lyric.effectiveMs;
        if (!activeLine) {
          const title = synthesizeTitleChars(splitGraphemes(lyric.trackTitle).slice(0, 24), timeSec);
          chars = title.chars;
          effectiveMs = title.effectiveMs;
        }
        if (!p.showLyrics) chars = [];
        const units = buildLyricUnits(chars, effectiveMs);
        const lineAge = activeLine ? Math.max(0, (effectiveMs - activeLine.startMs) / 1000) : 99;
        const lineIdx = Math.max(0, lyric.activeIdx);

        const base = computeSafeStageRect(w, h);
        // A film has no player controls to stay clear of
        const film = p.surface === 'video_export';
        const roomyTop = Math.min(base.top, h * (base.isPortrait ? 0.1 : 0.07));
        const roomyBottom = Math.max(base.bottom, h * (base.isPortrait ? (film ? 0.88 : 0.79) : film ? 0.94 : 0.86));
        const safe = spec.roomy ? { ...base, top: roomyTop, bottom: roomyBottom, height: roomyBottom - roomyTop, cy: (roomyTop + roomyBottom) / 2 } : base;
        const translates = p.showLyrics && usePlayerStore.getState().settings.visual.showTranslation !== false;
        const translation = translates ? (activeLine?.translation ?? '').trim() : '';
        // One continuous shot keeps the same room for every line, so nothing resizes when only some are translated
        if (spec.transition === 'take' && lyric.lines !== measuredLines) {
          measuredLines = lyric.lines;
          anyTranslation = lyric.lines.some((l) => Boolean(l.translation?.trim()));
        }
        const reserve = translation !== '' || (translates && spec.transition === 'take' && Boolean(activeLine) && anyTranslation);
        const captionPx = Math.max(13, Math.min(22, Math.round(Math.min(w, h * 1.4) * 0.021)));
        const footer = (reserve ? captionPx * 1.9 : 0) + (spec.caption && p.showLyrics ? captionPx * 1.9 : 0);
        const areaH = Math.max(100, safe.height - footer);
        const eco = p.qualityTier === 'eco';
        const lines: readonly TokenizableLyricLine[] = activeLine && p.showLyrics ? lyric.lines : [];
        const charsOf = (idx: number): readonly EvaluatedCharState[] => {
          const line = lines[idx];
          if (!line) return [];
          let timing = timings.get(line);
          if (!timing) {
            timing = evaluateCanonicalLine(line, 0).chars;
            timings.set(line, timing);
          }
          return timing;
        };

        const frame: MetaFrame = {
          ctx,
          bank,
          w,
          h,
          dpr,
          area: {
            left: safe.left,
            top: safe.top,
            width: safe.width,
            height: areaH,
            right: safe.right,
            bottom: safe.top + areaH,
            cx: safe.cx,
            cy: safe.top + areaH / 2,
          },
          footer,
          portrait: safe.isPortrait,
          timeSec,
          dtSec,
          groove,
          audio,
          bands: [audio.subBass, audio.bass, audio.mid, audio.vocal, audio.high],
          beat,
          high,
          chars,
          units,
          unitIdx: currentUnitIndex(units),
          phrases: [],
          phraseIdx: 0,
          effectiveMs,
          lineIdx,
          lineAge,
          lineLeft: activeLine && lyric.nextLine ? Math.max(0, (lyric.nextLine.startMs - effectiveMs) / 1000) : 99,
          lineEndMs: units.length > 0 ? units[units.length - 1].endMs : effectiveMs,
          prevText: activeLine && p.showLyrics ? lyric.prevText.trim() : '',
          nextText: activeLine && p.showLyrics ? lyric.nextText.trim() : '',
          lines,
          charsOf,
          trackKey: `${lyric.trackId}|${lines.length}|${lyric.fontCss}|${bank.revision}`,
          fontCss: lyric.fontCss,
          accent: p.themeAccent || '#d4a654',
          transparentBg: Boolean(p.transparentBg),
          intensity: Math.max(0, p.tuning.intensity),
          density: Math.max(0.3, p.tuning.density),
          glow: Math.max(0, p.tuning.glow),
          fontScale: p.tuning.fontScale,
          motion: p.motion <= 0.2 ? 0 : Math.min(1, p.motion),
          eco,
          detail: (eco ? 0.55 : p.qualityTier === 'balanced' ? 0.8 : 1) * Math.max(0.4, Math.min(1.5, p.tuning.density)),
        };
        // While paused or exporting a frame must be complete at once; live playback spreads the work
        bank.beginFrame(!live || dtSec === 0 ? Infinity : 1);

        frame.phrases = wrapPhrases(
          groupLyricUnits(units, spec.phraseHoldMs),
          units,
          (text) => bank.ink(text, lyric.fontCss).advance,
          safe.isPortrait ? 3.3 : 7.2
        );
        frame.phraseIdx = currentUnitIndex(frame.phrases);

        // Keep the last picture of the previous line for the dissolve
        const lineKey = `${lyric.trackId}|${lyric.activeIdx}`;
        if (lineKey !== lastLineKey) {
          const wasLine = lastLineKey !== '';
          lastLineKey = lineKey;
          warmed = 0;
          outgoingLine = Number.NaN;
          const jumped = lastActiveIdx < 0 || lyric.activeIdx !== lastActiveIdx + 1;
          const cut = spec.transition === 'dissolve' || (spec.transition === 'take' && jumped);
          lastActiveIdx = lyric.activeIdx;
          if (wasLine && cut && frame.motion > 0 && lineAge < LINE_FADE_SEC * 0.6 && canvas.width > 1) {
            if (!outgoing || outgoing.width !== canvas.width || outgoing.height !== canvas.height) {
              outgoing = createCanvas(canvas.width, canvas.height);
            }
            const oc = outgoing?.getContext('2d');
            if (oc) {
              oc.setTransform(1, 0, 0, 1, 0, 0);
              oc.clearRect(0, 0, canvas.width, canvas.height);
              oc.drawImage(canvas, 0, 0);
              outgoingLine = lyric.activeIdx;
            }
          }
        }

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        ctx.save();
        scene.draw(frame);
        if (p.showLyrics && (translation || spec.caption)) {
          drawCaption(frame, translation, Boolean(spec.caption), safe.bottom, Boolean(spec.captionChip), Boolean(spec.captionDark));
        }
        ctx.restore();
        const fade = outgoing && outgoingLine === lyric.activeIdx ? evalLineFade(lineAge) : 0;
        if (outgoing && fade > 0.004) {
          ctx.globalAlpha = fade;
          ctx.drawImage(outgoing, 0, 0, w, h);
          ctx.globalAlpha = 1;
        }
        ctx.restore();

        // Spend a quiet frame on the next line, one glyph at a time, so its entrance costs nothing
        frames++;
        if (live && dtSec > 0 && frames % 3 === 0 && scene.warm && p.showLyrics && lineAge > 0.5 && bank.budget > 0 && lyric.nextLine) {
          const upcoming = splitGraphemes(lyric.nextLine.text.trim());
          while (warmed < upcoming.length && bank.budget > 0) {
            const char = upcoming[warmed];
            if (char.trim()) scene.warm(frame, char, warmed);
            warmed++;
          }
        }

        if (live && p.surface !== 'video_export') rafId = requestAnimationFrame(renderFrame);
      };

      const onExportFrame = (ev: Event) => {
        const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
        renderFrame(performance.now(), (detail?.clockMs ?? 0) / 1000);
      };
      window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
      if (props.surface !== 'video_export') rafId = requestAnimationFrame(renderFrame);

      return () => {
        cancelAnimationFrame(rafId);
        window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
        scene.dispose?.();
        bank.clear();
        outgoing = null;
      };
    }, [props.active]);

    return (
      <canvas
        ref={canvasRef}
        data-testid={`stage-mode-${spec.id.replace(/_/g, '-')}`}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
      />
    );
  };
  Mode.displayName = `MetamorphMode(${spec.id})`;
  return Mode;
}

/** Deep two-stop backdrop with one soft light; painted by most scenes under their own detail. */
export function paintBackdrop(f: MetaFrame, inner: string, outer: string, glowHex: string, glowAlpha: number): void {
  if (f.transparentBg) return;
  const { ctx, w, h } = f;
  const r = Math.max(w, h) * 0.78;
  const g = ctx.createRadialGradient(f.area.cx, f.area.cy, r * 0.05, f.area.cx, f.area.cy, r);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const a = clamp01(glowAlpha);
  if (a > 0.005) {
    const x = f.area.cx + Math.sin(f.groove * 0.22) * w * 0.12;
    const y = f.area.cy + Math.cos(f.groove * 0.17) * h * 0.1;
    const gr = Math.max(w, h) * 0.5;
    const s = ctx.createRadialGradient(x, y, 4, x, y, gr);
    s.addColorStop(0, hexToRgba(glowHex, a));
    s.addColorStop(1, hexToRgba(glowHex, 0));
    ctx.fillStyle = s;
    ctx.fillRect(0, 0, w, h);
  }
}

/** One sprite glyph of a laid-out line at a given opacity. */
export function paintGlyph(f: MetaFrame, box: MetaGlyphBox, color: string, alpha: number, dx = 0, dy = 0): void {
  if (alpha <= 0.004 || !box.char.trim()) return;
  f.ctx.globalAlpha = Math.min(1, alpha);
  drawSprite(f.ctx, f.bank.sprite(box.char, f.fontCss, box.fontPx * f.dpr, color), box.x + dx, box.y + dy, box.fontPx);
  f.ctx.globalAlpha = 1;
}

/** Bounding box of one phrase inside a laid-out line. */
export function phraseBounds(boxes: readonly MetaGlyphBox[], phrase: LyricPhrase): MetaRect | null {
  const own = boxes.filter((b) => b.index >= phrase.from && b.index < phrase.to);
  if (own.length === 0) return null;
  const left = Math.min(...own.map((b) => b.x - b.fontPx / 2));
  const top = Math.min(...own.map((b) => b.y - b.fontPx / 2));
  return {
    left,
    top,
    width: Math.max(...own.map((b) => b.x + b.fontPx / 2)) - left,
    height: Math.max(...own.map((b) => b.y + b.fontPx / 2)) - top,
  };
}

/** Measured per-grapheme advances for the line layouter. */
export function lineAdvances(f: MetaFrame): number[] {
  return f.chars.map((c) => (c.char.trim() ? f.bank.ink(c.char, f.fontCss).advance : 0.32));
}
