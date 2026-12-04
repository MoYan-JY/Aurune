// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type {
  LyricLayerId,
  ParsedLyrics,
  QualityTier,
  StageSurfaceKind,
  StemEnergySnapshot,
} from '@meloharbor/shared';
import type { PlaybackClock } from '../../audio/playbackClock';
import type { EditorialPaletteBundle } from '../../utils/coverPalette';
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
  lines: Array<{ startMs: number; endMs: number; text: string; translation?: string; isChorus?: boolean }>;
  activeIdx: number;
  effectiveMs: number;
  lineProgress: number;
  isChorus: boolean;
  activeText: string;
  prevText: string;
  nextText: string;
  translation: string;
  trackTitle: string;
  trackArtist: string;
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

  const fallbackTitle = track?.title || '音栈 · MeloHarbor';
  const fallbackArtist = track?.artist || 'Spatial Soundstage';

  return {
    lines: normalizedLines,
    activeIdx: resolved.activeIdx,
    effectiveMs: resolved.effectiveMs,
    lineProgress: resolved.lineProgress,
    isChorus: resolved.isChorus,
    activeText: activeLine?.text || fallbackTitle,
    prevText: prevLine?.text || '',
    nextText: nextLine?.text || (activeLine ? '' : fallbackArtist),
    translation: showTrans ? activeLine?.translation || '' : '',
    trackTitle: fallbackTitle,
    trackArtist: fallbackArtist,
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
