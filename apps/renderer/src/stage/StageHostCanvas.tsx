import React from 'react';
import {
  normalizeStageModeTuning,
  type LocalWeatherInfo,
  type ParsedLyrics,
  type QualityTier,
  type SpatialInteractionMode,
  type StageModeTuning,
  type StageSurfaceKind,
  type StageWeatherSignal,
  type StartidePreset,
} from '@meloharbor/shared';
import { playbackClock, type PlaybackClock } from '../audio/playbackClock';
import { SpatialParticleUniverse } from './SpatialParticleUniverse';
import { getStageModeEntry } from './registry';

export interface StageHostCanvasProps {
  surface?: StageSurfaceKind;
  modeId: StartidePreset;
  active: boolean;
  showLyrics: boolean;
  particlesEnabled?: boolean;
  interactionMode?: SpatialInteractionMode;
  transparentBg?: boolean;
  motion?: number;
  qualityTier?: QualityTier;
  coverImageUrl?: string;
  themeAccent?: string;
  clock?: PlaybackClock;
  chorusActive?: boolean;
  weatherSignal?: StageWeatherSignal | null;
  tuning?: Partial<StageModeTuning> | null;
  overrideLyrics?: ParsedLyrics | null;
  overrideTrack?: { title: string; artist: string; album?: string } | null;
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
  active,
  showLyrics,
  particlesEnabled = true,
  interactionMode = 'split',
  transparentBg = false,
  motion = 1,
  qualityTier = 'ultra',
  coverImageUrl = '',
  themeAccent = '#e6c37a',
  clock = playbackClock,
  chorusActive = false,
  weatherSignal = null,
  tuning = null,
  overrideLyrics = null,
  overrideTrack = null,
}) => {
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
