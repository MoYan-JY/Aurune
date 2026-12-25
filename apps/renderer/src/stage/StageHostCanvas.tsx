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
import { usePlayerStore } from '../stores/usePlayerStore';
import { retryLazyImport } from './lazyImportSafe';
import { getLoadedStageModeComponent, getStageModeEntry, resolveStageModeComponent } from './registry';

const loadSpatialParticleUniverse = () =>
  retryLazyImport(() => import('./SpatialParticleUniverse')).then((m) => ({
    default: m.SpatialParticleUniverse,
  }));
const loadLayeredStageHost = () =>
  retryLazyImport(() => import('./LayeredStageHost')).then((m) => ({
    default: m.LayeredStageHost,
  }));

const SpatialParticleUniverse = React.lazy(loadSpatialParticleUniverse);
const LayeredStageHost = React.lazy(loadLayeredStageHost);

/** `preloadStageSurface` 取回来的两种公共舞台 */
const loadedShared: {
  spatial?: Awaited<ReturnType<typeof loadSpatialParticleUniverse>>['default'];
  layered?: Awaited<ReturnType<typeof loadLayeredStageHost>>['default'];
} = {};

/**
 * 挂载时如果代码已经在手，就直接用它，换场景时不闪加载占位。
 * 挂载之后不再改选，否则组件类型一变整个舞台会重来。
 */
function useLoadedOrLazy<L, C>(lazy: L, loaded: C | undefined): L | C {
  const pinned = React.useRef<{ lazy: L; use: L | C } | null>(null);
  // 3D 粒子舞台没有独立组件，lazy 可能就是 undefined，所以要先单独判空
  if (pinned.current === null || pinned.current.lazy !== lazy) pinned.current = { lazy, use: loaded ?? lazy };
  return pinned.current.use;
}

/**
 * 100% synchronous, zero-lazy, zero-WebGL cinematic stage fallback.
 * Never suspends and never triggers secondary dynamic `import()` chains, guaranteeing that a
 * stage chunk/WebGL failure can NEVER bubble out of `StageLazyBoundary` and unmount `#root`.
 */
export const SafeInlineStageFallback: React.FC<{
  showLyrics: boolean;
  transparentBg: boolean;
  themeAccent: string;
  overrideLyrics?: ParsedLyrics | null;
  overrideTrack?: { title: string; artist: string; album?: string } | null;
}> = ({ showLyrics, transparentBg, themeAccent, overrideLyrics, overrideTrack }) => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const activeLyricIndex = usePlayerStore((s) => s.activeLyricIndex);
  const activeLyrics = overrideLyrics ?? lyrics;
  const activeLines = Array.isArray(activeLyrics?.lines) ? activeLyrics.lines : null;
  const activeLine =
    activeLines && activeLyricIndex >= 0 && activeLyricIndex < activeLines.length
      ? activeLines[activeLyricIndex]
      : null;
  const title = overrideTrack?.title || currentTrack?.title || 'Aurune';
  const artist = overrideTrack?.artist || currentTrack?.artist || '';
  const accent = themeAccent || '#e6c37a';

  return (
    <div
      data-testid="stage-safe-inline-fallback"
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 36px',
        pointerEvents: 'none',
        background: transparentBg
          ? 'transparent'
          : `radial-gradient(ellipse 75% 65% at 50% 42%, ${accent}24 0%, #0b0d14 58%, #040508 100%)`,
      }}
    >
      {showLyrics && (
        <div
          style={{
            textAlign: 'center',
            maxWidth: 'min(900px, 86vw)',
            fontFamily: 'var(--mh-lyric-font, inherit)',
          }}
        >
          <div
            style={{
              fontSize: 'clamp(24px, 3.4vw, 52px)',
              fontWeight: 600,
              color: '#fffdf8',
              lineHeight: 1.35,
              textShadow: '0 4px 24px rgba(0, 0, 0, 0.55)',
            }}
          >
            {activeLine?.text || title}
          </div>
          {(activeLine?.translation || artist) && (
            <div
              style={{
                marginTop: 10,
                fontSize: 'clamp(13px, 1.3vw, 18px)',
                color: 'rgba(235, 228, 214, 0.72)',
              }}
            >
              {activeLine?.translation || artist}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * Preloads the lazy chunk(s) required for a given stage configuration before rendering.
 * Used by deterministic frame-driven video export (`VideoExportApp`) so Frame 0 never hits Suspense fallback.
 */
export async function preloadStageSurface(
  stageArchitecture: StageArchitecture | undefined,
  modeId: StartidePreset
): Promise<void> {
  if (stageArchitecture === 'layered_mix') {
    loadedShared.layered = (await loadLayeredStageHost()).default;
    return;
  }
  const entry = getStageModeEntry(modeId);
  if (entry.component) {
    await resolveStageModeComponent(entry.meta.id);
    return;
  }
  loadedShared.spatial = (await loadSpatialParticleUniverse()).default;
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

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    try {
      window.meloharbor?.diagnosticsReportRendererError?.({
        source: `StageLazyBoundary:${this.props.resetKey}`,
        message: error?.message || String(error),
        stack: error?.stack,
        componentStack: info?.componentStack ?? undefined,
      });
    } catch {
      // Non-fatal
    }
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
  const Layered = useLoadedOrLazy(LayeredStageHost, loadedShared.layered);
  const Spatial = useLoadedOrLazy(SpatialParticleUniverse, loadedShared.spatial);
  const entry = getStageModeEntry(modeId);
  const DedicatedMode = useLoadedOrLazy(
    entry.component,
    entry.component && getLoadedStageModeComponent(entry.meta.id)
  );

  const renderSafeInlineFallback = (fallbackAccent: string) => (
    <SafeInlineStageFallback
      showLyrics={showLyrics}
      transparentBg={transparentBg}
      themeAccent={fallbackAccent}
      overrideLyrics={overrideLyrics}
      overrideTrack={overrideTrack}
    />
  );

  // Zero-GPU / Still-Mode Bypass: never create WebGL/Three.js contexts or 60fps canvas loops on GPU-less machines!
  if ((qualityTier === 'still' || zeroGpuBypass) && surface !== 'video_export') {
    const stillTuning = normalizeStageModeTuning(tuning ?? {});
    const MinimalStillMode = getStageModeEntry('minimal_still').component;
    if (!MinimalStillMode) return renderSafeInlineFallback(themeAccent);
    return (
      <StageLazyBoundary resetKey="minimal_still" fallback={renderSafeInlineFallback(themeAccent)}>
        <React.Suspense fallback={renderSafeInlineFallback(themeAccent)}>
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
      </StageLazyBoundary>
    );
  }

  if (stageArchitecture === 'layered_mix') {
    const layeredTuning = normalizeStageModeTuning(tuning ?? {});
    return (
      <StageLazyBoundary
        resetKey={`${backgroundLayerId}:${lyricLayerId}`}
        fallback={renderSafeInlineFallback(themeAccent)}
      >
        <React.Suspense fallback={renderSafeInlineFallback(themeAccent)}>
          <Layered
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

  const resolvedTuning = normalizeStageModeTuning({
    ...(entry.meta.defaultTuning ?? {}),
    ...(tuning ?? {}),
  });
  const effectiveAccent = entry.accentOverride || themeAccent;
  const effectivePresetId = entry.basePresetId || entry.meta.id;

  if (DedicatedMode) {
    return (
      <StageLazyBoundary
        resetKey={effectivePresetId}
        fallback={renderSafeInlineFallback(effectiveAccent)}
      >
        <React.Suspense fallback={renderSafeInlineFallback(effectiveAccent)}>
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
      fallback={renderSafeInlineFallback(effectiveAccent)}
    >
      <React.Suspense fallback={renderSafeInlineFallback(effectiveAccent)}>
        <Spatial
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
