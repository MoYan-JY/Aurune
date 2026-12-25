// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_STAGE_MODE_TUNING,
  getBackgroundLayerMeta,
  type BackgroundLayerId,
  type LyricLayerId,
  type ParsedLyrics,
  type QualityTier,
  type StageModeTuning,
  type StageSurfaceKind,
  type StageWeatherSignal,
  type StemEnergySnapshot,
} from '@meloharbor/shared';
import type { PlaybackClock } from '../audio/playbackClock';
import {
  buildEditorialPaletteFromHex,
  extractEditorialPalette,
  type EditorialPaletteBundle,
} from '../utils/coverPalette';
import { StageBackgroundLayerHost } from './backgrounds';
import { StageLyricLayerHost } from './lyrics-layers';
import { SceneCrossfade, resolveCrossfadeMode } from './SceneCrossfade';
import { usePlayerStore } from '../stores/usePlayerStore';
import { getAudioCraftEngine } from '../audio/AudioCraftEngine';

export interface LayeredStageHostProps {
  surface: StageSurfaceKind;
  backgroundLayerId: BackgroundLayerId;
  lyricLayerId: LyricLayerId;
  active: boolean;
  showLyrics: boolean;
  transparentBg: boolean;
  motion: number;
  qualityTier: QualityTier;
  coverImageUrl: string;
  nextCoverImageUrl?: string;
  themeAccent: string;
  useCoverPalette?: boolean;
  clock: PlaybackClock;
  chorusActive: boolean;
  weatherSignal: StageWeatherSignal | null;
  bpm?: number;
  camelotKey?: string | null;
  lyricSizePx?: number;
  tuning?: StageModeTuning;
  overrideLyrics?: ParsedLyrics | null;
  overrideTrack?: { title: string; artist: string; album?: string } | null;
  chromeVisible?: boolean;
}

/**
 * LayeredStageHost (v2.1.0 Dual-Layer Orthogonal Stage Engine)
 * Combines any of the 8 independent Background Material Layers with any of the 11 independent
 * Lyric Choreography Layers (8 × 11 = 88 combinations), unified across Main Stage / Workbench /
 * Win11 Dynamic Wallpaper / Offscreen NVENC & Transparent Alpha MOV Export / OBS Browser Source.
 * Zero 60Hz React setState — reads PlaybackClock, StemEnergy & Beat pulses directly in RAF/Canvas.
 */
export const LayeredStageHost: React.FC<LayeredStageHostProps> = ({
  surface,
  backgroundLayerId,
  lyricLayerId,
  active,
  showLyrics,
  transparentBg,
  motion,
  qualityTier,
  coverImageUrl,
  nextCoverImageUrl = '',
  themeAccent,
  useCoverPalette = false,
  clock,
  chorusActive,
  weatherSignal,
  bpm = 112,
  camelotKey = null,
  lyricSizePx = 62,
  tuning = DEFAULT_STAGE_MODE_TUNING,
  overrideLyrics = null,
  overrideTrack = null,
  chromeVisible = true,
}) => {
  const [palette, setPalette] = useState<EditorialPaletteBundle>(() =>
    buildEditorialPaletteFromHex(themeAccent)
  );
  const [nextPalette, setNextPalette] = useState<EditorialPaletteBundle | null>(null);

  useEffect(() => {
    if (!useCoverPalette) {
      // Manual theme preset / custom color / AI mood accent: apply instantaneously (0ms)
      setPalette(buildEditorialPaletteFromHex(themeAccent));
      return;
    }
    let cancelled = false;
    void extractEditorialPalette(coverImageUrl, themeAccent).then((bundle) => {
      if (!cancelled) setPalette(bundle);
    });
    return () => {
      cancelled = true;
    };
  }, [coverImageUrl, themeAccent, useCoverPalette]);

  useEffect(() => {
    if (!nextCoverImageUrl || !useCoverPalette) {
      setNextPalette(null);
      return;
    }
    let cancelled = false;
    void extractEditorialPalette(nextCoverImageUrl, themeAccent).then((bundle) => {
      if (!cancelled) setNextPalette(bundle);
    });
    return () => {
      cancelled = true;
    };
  }, [nextCoverImageUrl, themeAccent, useCoverPalette]);

  const bgMeta = getBackgroundLayerMeta(backgroundLayerId);
  const lightSurface = !transparentBg && Boolean(bgMeta.lightSurface);
  const chorusEnergy = Math.min(1, (chorusActive ? 0.85 : 0.22) * Math.max(0.35, tuning.intensity));
  const effectiveFontScale = Math.max(
    0.65,
    Math.min(2.4, (Math.max(28, lyricSizePx || 62) / 62) * (tuning.fontScale || 1))
  );

  const remainingSec = Math.max(0, (clock.getDurationSec() || 0) - (clock.getTimeSec() || 0));

  const sampleStemEnergies = useCallback((): StemEnergySnapshot => {
    try {
      const engine = getAudioCraftEngine() as { sampleStemEnergies?: () => StemEnergySnapshot };
      if (typeof engine?.sampleStemEnergies === 'function') {
        return engine.sampleStemEnergies();
      }
    } catch {
      // fallback below
    }
    return { vocals: 0.42, drums: 0.36, bass: 0.34, other: 0.38 };
  }, []);

  const handleFoley = useCallback((kind: 'fog_wipe' | 'pin_star' | 'cut_whoosh') => {
    try {
      const engine = getAudioCraftEngine() as { playHarmonicFoley?: (k: 'fog_wipe' | 'pin_star' | 'cut_whoosh') => void };
      engine?.playHarmonicFoley?.(kind);
    } catch {
      // ignore if audio context not unlocked yet
    }
  }, []);

  const handlePinWordNote = useCallback((excerpt: string, timestampSec: number) => {
    const store = usePlayerStore.getState();
    const track = store.currentTrack;
    if (!track) return;
    void window.meloharbor
      .notesAdd({
        trackId: track.trackId,
        timestampSec,
        lyricExcerpt: excerpt,
        content: `物理沙盒钉星词句：「${excerpt}」`,
        moodTag: '星标词句',
      })
      .then(() => {
        store.pushToast(`已将「${excerpt}」钉星并写入歌曲笔记`, 'info');
      })
      .catch(() => {
        store.pushToast(`已钉星「${excerpt}」`, 'info');
      });
  }, []);

  const handleExportPoster = useCallback((dataUrl: string) => {
    const store = usePlayerStore.getState();
    const a = document.createElement('a');
    a.href = dataUrl;
    const title = (store.currentTrack?.title || 'Aurune').replace(/[\\/:*?"<>|]/g, '_');
    a.download = `${title}-声纹年轮海报.png`;
    a.click();
    store.pushToast('声纹年轮海报 PNG 已保存', 'info');
  }, []);

  // Android Single-WebGL Optimization:
  // Always mount StageBackgroundLayerHost so ALL 8 background materials render faithfully on Android,
  // and only ask WebGL2 background shaders to fall back to their Canvas2D renderer when paired with
  // a Three.js 3D lyric layer (guaranteeing at most ONE active WebGL2 context on Adreno GPUs).
  const isAndroidRuntime =
    typeof document !== 'undefined' && document.documentElement?.dataset?.auruneRuntime === 'android';
  const isThreeJsLyricLayer =
    lyricLayerId === 'lyric_diorama_ribbon' ||
    lyricLayerId === 'lyric_mobius_ribbon' ||
    lyricLayerId === 'lyric_origami_fold' ||
    lyricLayerId === 'lyric_celestial_armillary' ||
    lyricLayerId === 'lyric_ferrofluid_pulse' ||
    lyricLayerId === 'lyric_retro_vhs_arcade' ||
    lyricLayerId === 'lyric_ukiyoe_screen';
  const useEcoCssBackdrop = qualityTier === 'eco' && surface !== 'video_export' && !isAndroidRuntime;
  const preferCanvas2dBg = isAndroidRuntime && isThreeJsLyricLayer;
  // 换背景时歌词不动，换歌词层时背景不动；导出视频逐帧渲染，不能有过渡
  const layerSwap =
    surface === 'video_export' ? 'cut' : resolveCrossfadeMode({ lowPower: isAndroidRuntime || qualityTier === 'eco' });

  return (
    <div
      data-testid="layered-stage-host"
      data-bg-layer={backgroundLayerId}
      data-lyric-layer={lyricLayerId}
      data-light-surface={lightSurface ? 'true' : 'false'}
      data-eco-css-bg={useEcoCssBackdrop ? 'true' : 'false'}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        pointerEvents: 'none',
      }}
    >
      {useEcoCssBackdrop ? (
        !transparentBg && (
          <div
            data-testid="eco-css-stage-backdrop"
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              background: lightSurface
                ? `radial-gradient(ellipse 80% 70% at 50% 42%, #f4efe6 0%, #e4dccf 58%, #d2c7b6 100%)`
                : `radial-gradient(ellipse 80% 70% at 50% 44%, ${palette.dominantHex || themeAccent}26 0%, ${palette.movableInk?.bg || '#0b0e14'} 68%, #050609 100%)`,
            }}
          />
        )
      ) : (
        <SceneCrossfade sceneKey={backgroundLayerId} scene={backgroundLayerId} mode={layerSwap}>
          {(shownBackgroundId) => (
        <StageBackgroundLayerHost
          layerId={shownBackgroundId}
          active={active}
          transparentBg={transparentBg}
          motion={motion}
          qualityTier={qualityTier}
          coverImageUrl={coverImageUrl}
          nextCoverImageUrl={nextCoverImageUrl}
          remainingSec={remainingSec}
          themeAccent={themeAccent}
          palette={palette}
          nextPalette={nextPalette}
          clock={clock}
          chorusEnergy={chorusEnergy}
          weatherSignal={weatherSignal}
          bpm={bpm}
          surface={surface}
          sampleStemEnergies={sampleStemEnergies}
          onFoley={handleFoley}
          preferCanvas2d={preferCanvas2dBg}
        />
          )}
        </SceneCrossfade>
      )}

      <SceneCrossfade sceneKey={lyricLayerId} scene={lyricLayerId} mode={layerSwap}>
        {(shownLyricId) => (
      <StageLyricLayerHost
        layerId={shownLyricId}
        active={active}
        showLyrics={showLyrics}
        transparentBg={transparentBg}
        lightSurface={lightSurface}
        motion={motion}
        qualityTier={qualityTier}
        themeAccent={themeAccent}
        palette={palette}
        coverImageUrl={coverImageUrl}
        clock={clock}
        chorusEnergy={chorusEnergy}
        bpm={bpm}
        camelotKey={camelotKey}
        fontScale={effectiveFontScale}
        glowScale={tuning.glow}
        blurScale={tuning.blur}
        densityScale={tuning.density}
        surface={surface}
        overrideLyrics={overrideLyrics}
        overrideTrack={overrideTrack}
        chromeVisible={chromeVisible}
        sampleStemEnergies={sampleStemEnergies}
        onPinWordNote={handlePinWordNote}
        onExportPoster={handleExportPoster}
        onFoley={handleFoley}
      />
        )}
      </SceneCrossfade>
    </div>
  );
};
