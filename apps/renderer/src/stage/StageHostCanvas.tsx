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
import { getStageModeEntry, resolveStageModeComponent } from './registry';

const loadSpatialParticleUniverse = () =>
  import('./SpatialParticleUniverse').then((m) => ({ default: m.SpatialParticleUniverse }));
const loadLayeredStageHost = () =>
  import('./LayeredStageHost').then((m) => ({ default: m.LayeredStageHost }));

const SpatialParticleUniverse = React.lazy(loadSpatialParticleUniverse);
const LayeredStageHost = React.lazy(loadLayeredStageHost);

/**
 * Preloads the lazy chunk(s) required for a given stage configuration before rendering.
 * Used by deterministic frame-driven video export (`VideoExportApp`) so Frame 0 never hits Suspense fallback.
 */
export async function preloadStageSurface(
  stageArchitecture: StageArchitecture | undefined,
  modeId: StartidePreset
): Promise<void> {
  if (stageArchitecture === 'layered_mix') {
    await loadLayeredStageHost();
    return;
  }
  const entry = getStageModeEntry(modeId);
  if (entry.component) {
    await resolveStageModeComponent(entry.meta.id);
    return;
  }
  await loadSpatialParticleUniverse();
}

class StageLazyBoundary extends React.Component<
  { fallback: React.ReactNode; resetKey: string; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: React.ReactNode; resetKey: string; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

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
    const MinimalStillMode = getStageModeEntry('minimal_still').component;
    if (!MinimalStillMode) return null;
    return (
      <React.Suspense fallback={null}>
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
      </React.Suspense>
    );
  }

  const renderStillFallback = (fallbackAccent: string, fallbackTuning: StageModeTuning) => {
    const MinimalStillMode = getStageModeEntry('minimal_still').component;
    if (!MinimalStillMode) return null;
    return (
      <React.Suspense fallback={null}>
        <MinimalStillMode
          modeId="minimal_still"
          active={active}
          showLyrics={showLyrics}
          particlesEnabled={false}
          transparentBg={transparentBg}
          motion={0}
          qualityTier="still"
          coverImageUrl={coverImageUrl}
          themeAccent={fallbackAccent}
          surface={surface}
          clock={clock}
          chorusActive={chorusActive}
          weatherSignal={weatherSignal}
          tuning={fallbackTuning}
          overrideLyrics={overrideLyrics}
          overrideTrack={overrideTrack}
        />
      </React.Suspense>
    );
  };

  if (stageArchitecture === 'layered_mix') {
    const layeredTuning = normalizeStageModeTuning(tuning ?? {});
    return (
      <StageLazyBoundary
        resetKey={`${backgroundLayerId}:${lyricLayerId}`}
        fallback={renderStillFallback(themeAccent, layeredTuning)}
      >
        <React.Suspense fallback={null}>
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
        </React.Suspense>
      </StageLazyBoundary>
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
      <StageLazyBoundary
        resetKey={effectivePresetId}
        fallback={renderStillFallback(effectiveAccent, resolvedTuning)}
      >
        <React.Suspense fallback={null}>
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
        </React.Suspense>
      </StageLazyBoundary>
    );
  }

  return (
    <StageLazyBoundary
      resetKey={effectivePresetId}
      fallback={renderStillFallback(effectiveAccent, resolvedTuning)}
    >
      <React.Suspense fallback={null}>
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
      </React.Suspense>
    </StageLazyBoundary>
  );
};
