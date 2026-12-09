// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import {
  normalizeStageModeTuning,
  type BackgroundLayerId,
  type LocalWeatherInfo,
  type LyricLayerId,
  type ParsedLyrics,
  type QualityTier,
  type SpatialInteractionMode,
  type StageArchitecture,
  type StageModeTuning,
  type StageSurfaceKind,
  type StageWeatherSignal,
  type StartidePreset,
} from '@meloharbor/shared';
import { playbackClock, type PlaybackClock } from '../audio/playbackClock';
import { SpatialParticleUniverse } from './SpatialParticleUniverse';
import { LayeredStageHost } from './LayeredStageHost';
import { MinimalStillMode } from './modes/MinimalStillMode';
import { getStageModeEntry } from './registry';

export interface StageHostCanvasProps {
  surface?: StageSurfaceKind;
  modeId: StartidePreset;
  stageArchitecture?: StageArchitecture;
  backgroundLayerId?: BackgroundLayerId;
  lyricLayerId?: LyricLayerId;
  active: boolean;
  showLyrics: boolean;
  particlesEnabled?: boolean;
  interactionMode?: SpatialInteractionMode;
  transparentBg?: boolean;
  motion?: number;
  qualityTier?: QualityTier;
  coverImageUrl?: string;
  nextCoverImageUrl?: string;
  themeAccent?: string;
  useCoverPalette?: boolean;
  clock?: PlaybackClock;
  chorusActive?: boolean;
  weatherSignal?: StageWeatherSignal | null;
  bpm?: number;
  camelotKey?: string | null;
  lyricSizePx?: number;
  tuning?: Partial<StageModeTuning> | null;
  overrideLyrics?: ParsedLyrics | null;
  overrideTrack?: { title: string; artist: string; album?: string } | null;
  chromeVisible?: boolean;
  /** True on GPU-less / software-rendering PCs to bypass WebGL/Three.js completely */
  zeroGpuBypass?: boolean;
}

export function mapLocalWeatherToStageSignal(
  weather: LocalWeatherInfo | null,
  enabled: boolean
): StageWeatherSignal | null {
  if (!enabled || !weather) return null;
  const intensity =
    weather.icon === 'storm'
      ? 1.0
      : weather.icon === 'rain' || weather.icon === 'snow'
        ? 0.8
        : weather.icon === 'drizzle' || weather.icon === 'fog'
          ? 0.52
          : 0.28;
  return {
    weatherKind: weather.icon,
    isDay: weather.isDay,
    intensity,
    temperatureC: weather.temperatureC,
  };
}

/**
 * Unified Multi-Surface Stage Host (T1.2):
 * Powers the main stage, E3 Visual Tuning Workbench preview, and future OBS / Video Export / Wallpaper surfaces.
 */
export const StageHostCanvas: React.FC<StageHostCanvasProps> = ({
  surface = 'main',
  modeId,
  stageArchitecture = 'preset',
  backgroundLayerId = 'bg_porcelain_fold',
  lyricLayerId = 'lyric_diorama_ribbon',
  active,
  showLyrics,
  particlesEnabled = true,
  interactionMode = 'split',
  transparentBg = false,
  motion = 1,
  qualityTier = 'ultra',
  coverImageUrl = '',
  nextCoverImageUrl = '',
  themeAccent = '#e6c37a',
  useCoverPalette = false,
  clock = playbackClock,
  chorusActive = false,
  weatherSignal = null,
  bpm = 112,
  camelotKey = null,
  lyricSizePx = 62,
  tuning = null,
  overrideLyrics = null,
  overrideTrack = null,
  chromeVisible = true,
  zeroGpuBypass = false,
}) => {
  // Zero-GPU / Still-Mode Bypass: never create WebGL/Three.js contexts or 60fps canvas loops on GPU-less machines!
  if ((qualityTier === 'still' || zeroGpuBypass) && surface !== 'video_export') {
    const stillTuning = normalizeStageModeTuning(tuning ?? {});
    return (
      <MinimalStillMode
        modeId="minimal_still"
        active={active}
        showLyrics={showLyrics}
        particlesEnabled={false}
        transparentBg={transparentBg}
        motion={0}
        qualityTier="still"
        coverImageUrl={coverImageUrl}
        themeAccent={themeAccent}
        surface={surface}
        clock={clock}
        chorusActive={chorusActive}
        weatherSignal={weatherSignal}
        tuning={stillTuning}
        overrideLyrics={overrideLyrics}
        overrideTrack={overrideTrack}
      />
    );
  }

  if (stageArchitecture === 'layered_mix') {
    const layeredTuning = normalizeStageModeTuning(tuning ?? {});
    return (
      <LayeredStageHost
        surface={surface}
        backgroundLayerId={backgroundLayerId}
        lyricLayerId={lyricLayerId}
        active={active}
        showLyrics={showLyrics}
        transparentBg={transparentBg}
        motion={motion * layeredTuning.speed}
        qualityTier={qualityTier}
        coverImageUrl={coverImageUrl}
        nextCoverImageUrl={nextCoverImageUrl}
        themeAccent={themeAccent}
        useCoverPalette={useCoverPalette}
        clock={clock}
        chorusActive={chorusActive}
        weatherSignal={weatherSignal}
        bpm={bpm}
        camelotKey={camelotKey}
        lyricSizePx={lyricSizePx}
        tuning={layeredTuning}
        overrideLyrics={overrideLyrics}
        overrideTrack={overrideTrack}
        chromeVisible={chromeVisible}
      />
    );
  }

  const entry = getStageModeEntry(modeId);
  const resolvedTuning = normalizeStageModeTuning({
    ...(entry.meta.defaultTuning ?? {}),
    ...(tuning ?? {}),
  });
  const effectiveAccent = entry.accentOverride || themeAccent;
  const effectivePresetId = entry.basePresetId || entry.meta.id;

  if (entry.component) {
    const DedicatedMode = entry.component;
    return (
      <DedicatedMode
        modeId={effectivePresetId}
        active={active}
        showLyrics={showLyrics}
        particlesEnabled={particlesEnabled}
        transparentBg={transparentBg}
        motion={motion}
        qualityTier={qualityTier}
        coverImageUrl={coverImageUrl}
        themeAccent={effectiveAccent}
        surface={surface}
        clock={clock}
        chorusActive={chorusActive}
        weatherSignal={weatherSignal}
        tuning={resolvedTuning}
        overrideLyrics={overrideLyrics}
        overrideTrack={overrideTrack}
      />
    );
  }

  return (
    <SpatialParticleUniverse
      preset={effectivePresetId}
      active={active}
      showLyricsIn3D={showLyrics}
      particlesEnabled={particlesEnabled}
      interactionMode={interactionMode}
      transparentBg={transparentBg}
      motion={motion}
      qualityTier={qualityTier}
      coverImageUrl={coverImageUrl}
      themeAccent={effectiveAccent}
      surface={surface}
      clock={clock}
      chorusActive={chorusActive}
      weatherSignal={weatherSignal}
      tuning={resolvedTuning}
      overrideLyrics={overrideLyrics}
      overrideTrack={overrideTrack}
    />
  );
};
