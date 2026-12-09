// SPDX-License-Identifier: GPL-3.0-only

import {
  resolveLyricFontCss,
  type LyricLayerId,
  type LyricWord,
  type ParsedLyrics,
  type QualityTier,
  type StageSurfaceKind,
  type StemEnergySnapshot,
} from '@meloharbor/shared';
import type { PlaybackClock } from '../../audio/playbackClock';
import type { EditorialPaletteBundle } from '../../utils/coverPalette';
import { getCustomFontRevision } from '../../utils/customFontLoader';
import { computeLineTimingRev, evaluateCanonicalLine, type EvaluatedCharState } from '../core/lyricTokenEngine';
import { resolveLyricTimeline } from '../modes/stageModeUtils';
import { usePlayerStore } from '../../stores/usePlayerStore';

export interface LyricLayerProps {
  layerId: LyricLayerId;
  active: boolean;
  showLyrics: boolean;
  transparentBg: boolean;
  lightSurface: boolean;
  motion: number;
  qualityTier: QualityTier;
  themeAccent: string;
  palette: EditorialPaletteBundle;
  coverImageUrl?: string;
  clock: PlaybackClock;
  chorusEnergy: number;
  bpm?: number;
  camelotKey?: string | null;
  fontScale?: number;
  glowScale?: number;
  blurScale?: number;
  densityScale?: number;
  surface: StageSurfaceKind;
  overrideLyrics?: ParsedLyrics | null;
  overrideTrack?: { title: string; artist: string; album?: string } | null;
  chromeVisible?: boolean;
  sampleStemEnergies: () => StemEnergySnapshot;
  onPinWordNote?: (excerpt: string, timestampSec: number) => void;
  onExportPoster?: (dataUrl: string) => void;
  onFoley?: (kind: 'fog_wipe' | 'pin_star' | 'cut_whoosh') => void;
}

export interface SampledLyricState {
  lines: Array<{ startMs: number; endMs: number; text: string; translation?: string; isChorus?: boolean; words?: LyricWord[] }>;
  activeIdx: number;
  effectiveMs: number;
  lineProgress: number;
  /** Continuous real-word / vocal-onset-aligned character position [0..chars.length] */
  activeCharFloat: number;
  /** Per-grapheme evaluated timing states from CanonicalCharTimeline */
  charStates: EvaluatedCharState[];
  /** Revision fingerprint of current line timings; MUST be part of any layer's tokenization cache key */
  timingRev: string;
  isChorus: boolean;
  activeText: string;
  prevText: string;
  nextText: string;
  translation: string;
  trackTitle: string;
  trackArtist: string;
  /** Resolved CSS font-family stack honoring Settings -> Lyric Font (builtin + custom fonts). */
  fontCss: string;
  /** Lightweight cache fingerprint for font changes (include in texture/layout cache keys). */
  fontKey: string;
}

/**
 * Returns the live user-selected lyric font CSS stack directly from the store (for Canvas2D/WebGL layers).
 */
export function resolveActiveLyricFont(): { fontCss: string; fontKey: string; fontId: string } {
  const st = usePlayerStore.getState();
  const fontId = st.settings.visual.lyricFontFamily || 'system_sans';
  const fontCss = resolveLyricFontCss(fontId, st.settings.visual.customFonts);
  const fontKey = `${fontId}:${getCustomFontRevision()}`;
  return { fontCss, fontKey, fontId };
}

export function sampleLayerLyrics(
  clock: PlaybackClock,
  simElapsedSec: number,
  surface: StageSurfaceKind,
  overrideLyrics?: ParsedLyrics | null,
  overrideTrack?: { title: string; artist: string; album?: string } | null
): SampledLyricState {
  const state = usePlayerStore.getState();
  const track = overrideTrack ?? state.currentTrack;
  const trackOffsetMs = state.trackLyricOffsetMs ?? 0;
  const resolved = resolveLyricTimeline({
    lyrics: state.lyrics,
    overrideLyrics,
    clock,
    globalOffsetMs: state.settings.visual.lyricOffsetMs ?? 0,
    trackOffsetMs,
    simElapsedSec,
    surface,
  });

  const showTrans = state.settings.visual.showTranslation !== false;
  const normalizedLines = showTrans
    ? resolved.lines
    : resolved.lines.map((l) => (l.translation ? { ...l, translation: undefined } : l));

  const activeLine = resolved.activeIdx >= 0 ? normalizedLines[resolved.activeIdx] : null;
  const prevLine = resolved.activeIdx > 0 ? normalizedLines[resolved.activeIdx - 1] : null;
  const nextLine =
    resolved.activeIdx >= 0 && resolved.activeIdx + 1 < normalizedLines.length
      ? normalizedLines[resolved.activeIdx + 1]
      : normalizedLines[0] ?? null;

  const fallbackTitle = track?.title || 'Aurune';
  const fallbackArtist = track?.artist || 'Spatial Soundstage';
  const canonical = activeLine
    ? {
        chars: resolved.charStates,
        activeCharFloat: resolved.activeCharFloat,
        timingRev: resolved.timingRev,
      }
    : evaluateCanonicalLine(null, resolved.effectiveMs, fallbackTitle);

  const fontId = state.settings.visual.lyricFontFamily || 'system_sans';
  const fontCss = resolveLyricFontCss(fontId, state.settings.visual.customFonts);
  const fontKey = `${fontId}:${getCustomFontRevision()}`;

  return {
    lines: normalizedLines,
    activeIdx: resolved.activeIdx,
    effectiveMs: resolved.effectiveMs,
    lineProgress: resolved.lineProgress,
    activeCharFloat: canonical.activeCharFloat,
    charStates: canonical.chars,
    timingRev: canonical.timingRev,
    isChorus: resolved.isChorus,
    activeText: activeLine?.text || fallbackTitle,
    prevText: prevLine?.text || '',
    nextText: nextLine?.text || (activeLine ? '' : fallbackArtist),
    translation: showTrans ? activeLine?.translation || '' : '',
    trackTitle: fallbackTitle,
    trackArtist: fallbackArtist,
    fontCss,
    fontKey,
  };
}

export function getInkColors(lightSurface: boolean, palette: EditorialPaletteBundle, themeAccent: string) {
  if (lightSurface) {
    return {
      primary: palette.morandiPaper.primaryText,
      secondary: palette.morandiPaper.secondaryText,
      accent: palette.morandiPaper.accent,
      shadow: 'rgba(255, 255, 255, 0.42)',
    };
  }
  return {
    primary: '#f7f4ee',
    secondary: 'rgba(232, 227, 218, 0.64)',
    accent: themeAccent || palette.porcelainGlow.accent,
    shadow: 'rgba(0, 0, 0, 0.56)',
  };
}

/**
 * Draws a centered single-line lyric with exact per-character karaoke fill & onset glow
 * directly from `CanonicalCharTimeline` (`sampled.charStates`).
 */
export function drawVerbatimCenteredLine(
  ctx: CanvasRenderingContext2D,
  charStates: readonly EvaluatedCharState[],
  fallbackText: string,
  cx: number,
  cy: number,
  maxWidth: number,
  style: {
    sungColor: string;
    activeColor: string;
    unsungColor: string;
    glowColor: string;
    glowBlur: number;
  }
): void {
  if (!charStates || charStates.length === 0) {
    ctx.textAlign = 'center';
    ctx.fillStyle = style.sungColor;
    ctx.fillText(fallbackText, cx, cy, maxWidth);
    return;
  }
  const widths = charStates.map((c) => Math.max(4, ctx.measureText(c.char).width));
  const rawTotal = widths.reduce((a, b) => a + b, 0);
  const scale = rawTotal > maxWidth && rawTotal > 0 ? maxWidth / rawTotal : 1;
  let x = cx - (rawTotal * scale) * 0.5;
  ctx.textAlign = 'center';
  for (let i = 0; i < charStates.length; i++) {
    const cs = charStates[i];
    const cw = widths[i] * scale;
    const midX = x + cw * 0.5;
    ctx.save();
    ctx.translate(midX, cy - cs.onsetPulse01 * 3.5);
    if (scale < 1) ctx.scale(scale, scale);
    if (cs.isActive) {
      ctx.shadowColor = style.glowColor;
      ctx.shadowBlur = style.glowBlur * 1.25;
      ctx.fillStyle = style.activeColor;
    } else if (cs.isSung || cs.progress01 >= 0.98) {
      ctx.shadowColor = style.glowColor;
      ctx.shadowBlur = style.glowBlur * 0.65;
      ctx.fillStyle = style.sungColor;
    } else {
      ctx.shadowBlur = 0;
      ctx.fillStyle = style.unsungColor;
    }
    ctx.fillText(cs.char, 0, 0);
    ctx.restore();
    x += cw;
  }
}

/**
 * Portrait-Safe Three.js PerspectiveCamera Viewport Adapter:
 * Standard PerspectiveCamera locks vertical FOV, causing portrait phones (aspect ~0.46)
 * to crop 70% of horizontal 3D scenes. Applying uniform `camera.zoom` preserves zero
 * perspective distortion while fitting the full 3D stage cleanly inside phone borders.
 */
export function applyPortraitSafeThreeCamera(
  camera: { aspect: number; zoom: number; updateProjectionMatrix: () => void },
  width: number,
  height: number,
  refAspect = 1.22
): void {
  const aspect = Math.max(0.35, width / Math.max(1, height));
  camera.aspect = aspect;
  camera.zoom = aspect < refAspect ? Math.max(0.36, aspect / refAspect) : 1;
  camera.updateProjectionMatrix();
}

export interface PausedLayerGateState {
  painted: boolean;
  sig: string;
}

/**
 * Unified 0-FPS pause-freeze gate for all 27 layered lyric choreography renderers.
 * - Never blocks `video_export` or live workbench simulations (`surface === 'workbench' && overrideLyrics`).
 * - When music is paused (`!clock.isPlaying() || !store.playing`), freezes completely at 0 FPS / ~0% GPU
 *   while still repainting 1 frame instantaneously on seek, track/theme/font/scale/resize changes.
 */
export function shouldSkipPausedLyricLayerFrame(
  canvas: HTMLCanvasElement | null,
  p: Pick<
    LyricLayerProps,
    | 'surface'
    | 'clock'
    | 'overrideLyrics'
    | 'themeAccent'
    | 'fontScale'
    | 'glowScale'
    | 'blurScale'
    | 'densityScale'
    | 'lightSurface'
    | 'showLyrics'
    | 'transparentBg'
  >,
  gate: PausedLayerGateState
): boolean {
  if (p.surface === 'video_export') return false;
  if (typeof document !== 'undefined' && document.hidden) return true;
  if (p.surface === 'workbench' && p.overrideLyrics) {
    gate.painted = false;
    gate.sig = '';
    return false;
  }
  const st = usePlayerStore.getState();
  const isLivePlaying = p.clock.isPlaying() && st.playing;
  if (isLivePlaying) {
    gate.painted = false;
    gate.sig = '';
    return false;
  }
  const activeTimingRev = computeLineTimingRev(
    st.activeLyricIndex >= 0 ? st.lyrics?.lines[st.activeLyricIndex] : null
  );
  const w = canvas?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0);
  const h = canvas?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 0);
  const posBucket = Math.round((p.clock.getTimeSec() || st.positionSec || 0) * 20);
  const sig = `${posBucket}|${st.currentTrack?.trackId ?? ''}|${st.activeLyricIndex}|${st.lyrics?.lines.length ?? 0}|${activeTimingRev}|${p.themeAccent}|${p.fontScale ?? 1}|${p.glowScale ?? 1}|${p.blurScale ?? 1}|${p.densityScale ?? 1}|${p.lightSurface ? 1 : 0}|${p.showLyrics ? 1 : 0}|${p.transparentBg ? 1 : 0}|${st.settings.visual.showTranslation ? 1 : 0}|${st.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}|${w}x${h}`;
  if (gate.painted && gate.sig === sig) {
    return true;
  }
  gate.painted = true;
  gate.sig = sig;
  return false;
}
