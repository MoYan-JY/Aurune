// SPDX-License-Identifier: GPL-3.0-only

import { measureNaturalWidth, prepare } from '@chenglou/pretext';
import {
  computeEffectiveLyricMs,
  type LyricLine,
  type ParsedLyrics,
  type QualityTier,
  type StageModeTuning,
  type StageSurfaceKind,
  type StageWeatherSignal,
  type StartidePreset,
} from '@meloharbor/shared';
import type { PlaybackClock } from '../../audio/playbackClock';
import { isInstrumentalLyrics } from '../../lyrics/instrumental';
import {
  computeLineTimingRev,
  evaluateCanonicalLine,
  type EvaluatedCharState,
} from '../core/lyricTokenEngine';

export interface StageModeRendererProps {
  modeId: StartidePreset;
  active: boolean;
  showLyrics: boolean;
  particlesEnabled?: boolean;
  transparentBg?: boolean;
  motion: number;
  qualityTier: QualityTier;
  coverImageUrl: string;
  themeAccent: string;
  surface: StageSurfaceKind;
  clock: PlaybackClock;
  chorusActive: boolean;
  weatherSignal: StageWeatherSignal | null;
  tuning: StageModeTuning;
  overrideLyrics?: ParsedLyrics | null;
  overrideTrack?: { title: string; artist: string; album?: string } | null;
}

export function parseHexRgb(hex: string): [number, number, number] {
  const clean = (hex || '#e6c37a').replace('#', '').trim();
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return [
    Number.isFinite(r) ? r : 230,
    Number.isFinite(g) ? g : 195,
    Number.isFinite(b) ? b : 122,
  ];
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

export function resolveLyricTimeline(params: {
  lyrics: ParsedLyrics | null;
  overrideLyrics?: ParsedLyrics | null;
  clock: PlaybackClock;
  globalOffsetMs: number;
  trackOffsetMs: number;
  simElapsedSec: number;
  surface?: StageSurfaceKind;
}): {
  lines: LyricLine[];
  activeIdx: number;
  effectiveMs: number;
  lineProgress: number;
  activeCharFloat: number;
  charStates: EvaluatedCharState[];
  timingRev: string;
  isChorus: boolean;
} {
  const activeLyrics = params.overrideLyrics ?? params.lyrics;
  const lines = isInstrumentalLyrics(activeLyrics) ? [] : (activeLyrics?.lines ?? []);
  if (lines.length === 0) {
    return {
      lines: [],
      activeIdx: -1,
      effectiveMs: 0,
      lineProgress: 0,
      activeCharFloat: 0,
      charStates: [],
      timingRev: 'empty',
      isChorus: false,
    };
  }

  let posSec: number;
  let userOffsetMs = 0;
  const useWorkbenchSim = Boolean(params.overrideLyrics) && params.surface !== 'video_export';
  if (useWorkbenchSim) {
    const loopSec = Math.max(5, ((lines[lines.length - 1]?.endMs ?? 12000) + 1200) / 1000);
    posSec = (params.simElapsedSec * 0.85) % loopSec;
  } else {
    // True-Sync Acoustic Ear-Time Clock:
    // Offline deterministic video export uses raw 0-latency media time;
    // all live playback surfaces read ear-audible time (minus DAC/OS/Bluetooth/DSP latency).
    posSec =
      params.surface === 'video_export'
        ? params.clock.getRawMediaTimeSec()
        : params.clock.getAudibleTimeSec();
    if (!params.overrideLyrics) {
      userOffsetMs = params.globalOffsetMs + params.trackOffsetMs;
    }
  }

  const effectiveMs = computeEffectiveLyricMs({
    audiblePosSec: posSec,
    lrcOffsetMs: activeLyrics?.offsetMs,
    audioClipStartMs: activeLyrics?.audioClipStartMs,
    masterShiftMs: activeLyrics?.masterShiftMs,
    userOffsetMs,
  });
  let activeIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startMs <= effectiveMs) activeIdx = i;
    else break;
  }
  if (useWorkbenchSim && activeIdx < 0) activeIdx = 0;

  const activeLine = activeIdx >= 0 ? lines[activeIdx] : null;
  const canonical = activeLine
    ? evaluateCanonicalLine(activeLine, effectiveMs, activeLine.text)
    : {
        chars: [] as EvaluatedCharState[],
        activeCharFloat: 0,
        lineProgress: 0,
        timingRev: computeLineTimingRev(null),
        hasVerbatimTiming: false,
      };

  return {
    lines,
    activeIdx,
    effectiveMs,
    lineProgress: canonical.lineProgress,
    activeCharFloat: canonical.activeCharFloat,
    charStates: canonical.chars,
    timingRev: canonical.timingRev,
    isChorus: activeIdx >= 0 ? Boolean(lines[activeIdx]?.isChorus) : false,
  };
}

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;

function measureWithPretextSafe(text: string, font: string, fontSizePx: number): number {
  if (!text) return 0;
  try {
    const prepared = prepare(text, font);
    const w = measureNaturalWidth(prepared);
    if (Number.isFinite(w) && w > 0) return w;
  } catch {
    // fallback below
  }
  let est = 0;
  for (const ch of text) {
    est += CJK_RE.test(ch) ? fontSizePx : fontSizePx * 0.56;
  }
  return est;
}

function segmentPoeticTokens(text: string): string[] {
  if (!text) return [];
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter('zh-CN', { granularity: 'word' });
    const raw: string[] = [];
    for (const part of seg.segment(text)) {
      if (part.segment) raw.push(part.segment);
    }
    const merged: string[] = [];
    for (const tok of raw) {
      if (merged.length > 0 && /^[，。！？、；：,.!?;:」』）》】\s]+$/.test(tok)) {
        merged[merged.length - 1] += tok;
      } else {
        merged.push(tok);
      }
    }
    if (merged.length > 0) return merged;
  }
  return Array.from(text);
}

/**
 * Balanced poetic line breaker using `@chenglou/pretext` measurement + Intl.Segmenter,
 * preventing awkward single-character widow lines on long CJK/bilingual verses.
 */
export function wrapPoeticLines(
  text: string,
  maxWidthPx: number,
  font: string,
  fontSizePx: number,
  maxLines = 3
): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  const totalW = measureWithPretextSafe(clean, font, fontSizePx);
  if (totalW <= maxWidthPx) return [clean];

  const tokens = segmentPoeticTokens(clean);
  if (tokens.length <= 1) return [clean];

  const widths = tokens.map((tok) => measureWithPretextSafe(tok, font, fontSizePx));

  // Try balanced 2-line split first for graceful poetry symmetry
  if (totalW <= maxWidthPx * 1.92) {
    let bestIdx = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    let leftW = 0;
    for (let i = 0; i < tokens.length - 1; i++) {
      leftW += widths[i];
      const rightW = totalW - leftW;
      if (leftW <= maxWidthPx && rightW <= maxWidthPx) {
        const rightLen = tokens
          .slice(i + 1)
          .join('')
          .trim().length;
        const widowPenalty = rightLen <= 1 ? fontSizePx * 2.4 : 0;
        const score = Math.abs(leftW - rightW) + widowPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i + 1;
        }
      }
    }
    if (bestIdx > 0) {
      return [
        tokens.slice(0, bestIdx).join('').trim(),
        tokens.slice(bestIdx).join('').trim(),
      ].filter(Boolean);
    }
  }

  const out: string[] = [];
  let cur = '';
  let curW = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const tw = widths[i];
    if (cur && curW + tw > maxWidthPx && out.length + 1 < maxLines) {
      out.push(cur.trim());
      cur = tok;
      curW = tw;
    } else {
      cur += tok;
      curW += tw;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const fittedSizes = new Map<string, number>();

/**
 * Largest size up to `fontSizePx` at which the verse really fits its rows. `wrapPoeticLines` lets the
 * last row run on when the rows are used up, which cut long verses off on portrait screens.
 */
export function fitPoeticFontPx(
  text: string,
  maxWidthPx: number,
  fontFor: (px: number) => string,
  fontSizePx: number,
  maxLines = 3
): number {
  const key = `${fontFor(fontSizePx)}|${Math.round(maxWidthPx)}|${maxLines}|${text}`;
  const known = fittedSizes.get(key);
  if (known) return known;
  let px = fontSizePx;
  while (px > 14) {
    const font = fontFor(px);
    const rows = wrapPoeticLines(text, maxWidthPx, font, px, maxLines);
    if (rows.every((row) => measureWithPretextSafe(row, font, px) <= maxWidthPx)) break;
    px = Math.max(14, Math.floor(px * 0.93));
  }
  if (fittedSizes.size > 240) fittedSizes.clear();
  fittedSizes.set(key, px);
  return px;
}

/**
 * Resolves crisp Left <-> Right conversational bubble alignment for DuetDialogueMode.
 * - Background vocal harmonies (`role === 'bg'`) stay centered.
 * - Strictly guarantees alternating Left <-> Right dialogue cadence across consecutive
 *   non-`bg` lines (even in solo songs, sparse-speaker LRCs like 《冬眠》, or long multi-line
 *   verses by one duet singer) so no 5-line viewport ever collapses onto a single side.
 */
export function computeDuetLineAlignments(lines: ReadonlyArray<LyricLine>): Array<'left' | 'right' | 'center'> {
  const result: Array<'left' | 'right' | 'center'> = [];
  let lastSide: 'left' | 'right' | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.role === 'bg') {
      result.push('center');
      continue;
    }
    let nextSide: 'left' | 'right';
    if (lastSide === null) {
      nextSide = line.role === 'duet_b' ? 'right' : 'left';
    } else {
      // Honor explicit duet_a/duet_b when it switches sides; otherwise enforce Left <-> Right alternation
      const preferred: 'left' | 'right' | null =
        line.role === 'duet_a' ? 'left' : line.role === 'duet_b' ? 'right' : null;
      nextSide = preferred && preferred !== lastSide ? preferred : lastSide === 'left' ? 'right' : 'left';
    }
    lastSide = nextSide;
    result.push(nextSide);
  }
  return result;
}
