// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useMemo, useState } from 'react';
import type { VisualSettings } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';
import { DualVideoWallpaper } from './DualVideoWallpaper';
import { StageHostCanvas, mapLocalWeatherToStageSignal } from './StageHostCanvas';
import { AmbientSilkShader } from './AmbientSilkShader';

/**
 * SINGLE SOURCE OF TRUTH shared between StageBackdrop and LyricStage!
 * Guarantees WebGL 3D lyrics and DOM lyrics NEVER render simultaneously (eliminates duplicate lyrics bug).
 */
export function isWebGL3DLyricsActive(visual: VisualSettings): boolean {
  if (visual.stageArchitecture === 'layered_mix') return true;
  if (visual.scene === 'startide') return true;
  if (visual.scene === 'harbor') {
    const hasCustomMedia =
      visual.backdropType === 'builtin_video' ||
      Boolean(visual.backdropPath && visual.backdropPath.trim());
    // If user switched to custom media without choosing a file yet, OR explicitly overlays 3D particles on their photo/video:
    if (!hasCustomMedia) return true;
    return Boolean(visual.overlayParticlesOnCustom);
  }
  return false;
}

export const StageBackdrop: React.FC<{ chromeVisible?: boolean }> = ({ chromeVisible = true }) => {
  const page = usePlayerStore((s) => s.page);
  const visual = usePlayerStore((s) => s.settings.visual);
  const builtinAssets = usePlayerStore((s) => s.builtinAssets);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentBeatGrid = usePlayerStore((s) => s.currentBeatGrid);
  const queueItems = usePlayerStore((s) => s.queueItems);
  const currentQueueItemId = usePlayerStore((s) => s.currentQueueItemId);
  const adaptiveCoverHex = usePlayerStore((s) => s.adaptiveCoverHex);
  const currentMoodTheme = usePlayerStore((s) => s.currentMoodTheme);
  const localWeather = usePlayerStore((s) => s.localWeather);
  const isChorusActive = usePlayerStore((s) => s.isChorusActive);
  const windowMinimized = usePlayerStore((s) => s.windowMinimized);
  const wallpaperOccluded = usePlayerStore((s) => s.wallpaperOccluded);
  const stageGatewayStatus = usePlayerStore((s) => s.stageGatewayStatus);
  const autoEcoOnObs = usePlayerStore(
    (s) => s.settings.desktop.stageGateway?.autoEcoOnObsConnect !== false
  );
  const obsEcoActive = Boolean(
    autoEcoOnObs && stageGatewayStatus?.running && (stageGatewayStatus.obsClientCount ?? 0) > 0
  );
  const renderPaused = windowMinimized || wallpaperOccluded;
  const effectiveQualityTier = obsEcoActive ? 'eco' : visual.qualityTier;
  const scenePanelOpen = usePlayerStore((s) => s.scenePanelOpen);
  const mePanelOpen = usePlayerStore((s) => s.mePanelOpen);
  const queueOpen = usePlayerStore((s) => s.queueOpen);
  const commandBarOpen = usePlayerStore((s) => s.commandBarOpen);
  const aiDrawerOpen = usePlayerStore((s) => s.aiDrawerOpen);
  const stageWorkbenchOpen = usePlayerStore((s) => s.stageWorkbenchOpen);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const setBackdropLuminance = usePlayerStore((s) => s.setBackdropLuminance);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const weatherSignal = useMemo(
    () => mapLocalWeatherToStageSignal(localWeather, visual.weatherSyncEnabled !== false),
    [localWeather, visual.weatherSyncEnabled]
  );

  const effectiveAccent =
    visual.aiThemeEnabled && currentMoodTheme?.dark?.accent
      ? currentMoodTheme.dark.accent
      : visual.adaptiveCoverAccent && adaptiveCoverHex
        ? adaptiveCoverHex
        : visual.themeAccent || '#e6c37a';

  const activeTuningKey =
    visual.stageArchitecture === 'layered_mix'
      ? `layered:${visual.lyricLayerId || 'lyric_diorama_ribbon'}`
      : visual.startidePreset;
  const activeTuning = visual.modeTunings?.[activeTuningKey] ?? null;
  const chorusSignal = visual.chorusIgnitionEnabled !== false && isChorusActive;

  const [resolvedMediaUrl, setResolvedMediaUrl] = useState<string>('');
  const [nextCoverUrl, setNextCoverUrl] = useState<string>('');

  const nextTrack = useMemo(() => {
    if (!queueItems.length) return null;
    const curIdx = currentQueueItemId
      ? queueItems.findIndex((q) => q.queueItemId === currentQueueItemId)
      : currentTrack
        ? queueItems.findIndex((q) => q.track?.trackId === currentTrack.trackId)
        : -1;
    const nextIdx = curIdx >= 0 ? (curIdx + 1) % queueItems.length : -1;
    if (nextIdx < 0 || nextIdx === curIdx) return null;
    return queueItems[nextIdx]?.track ?? null;
  }, [queueItems, currentQueueItemId, currentTrack]);

  useEffect(() => {
    let cancelled = false;
    if (!nextTrack?.coverCacheKey) {
      setNextCoverUrl('');
      return;
    }
    void window.meloharbor.toLocalMediaUrl(nextTrack.coverCacheKey).then((u) => {
      if (!cancelled) setNextCoverUrl(u || '');
    });
    return () => {
      cancelled = true;
    };
  }, [nextTrack]);

  const isCustomMediaScene = visual.scene === 'harbor';
  const isSilkScene = visual.scene === 'silk';
  const isDarkroomScene = visual.scene === 'darkroom';
  const hasCustomMedia =
    isCustomMediaScene &&
    (visual.backdropType === 'builtin_video' ||
      Boolean(visual.backdropPath && visual.backdropPath.trim()));

  const webglActive = isWebGL3DLyricsActive(visual);
  const transparentParticleOverlay = hasCustomMedia && webglActive;

  useEffect(() => {
    if (!hasCustomMedia) {
      setResolvedMediaUrl('');
      return;
    }
    let cancelled = false;
    const resolve = async () => {
      if (visual.backdropType === 'builtin_video') {
        setResolvedMediaUrl(builtinAssets.harborVideo);
        return;
      }
      const url = await window.meloharbor.toLocalMediaUrl(visual.backdropPath);
      if (!cancelled) setResolvedMediaUrl(url);
    };
    void resolve();
    return () => {
      cancelled = true;
    };
  }, [hasCustomMedia, visual.backdropType, visual.backdropPath, builtinAssets]);

  useEffect(() => {
    if (!hasCustomMedia) {
      setBackdropLuminance(0.16);
    }
  }, [hasCustomMedia, setBackdropLuminance]);

  const isVideoBackdrop =
    hasCustomMedia &&
    (visual.backdropType === 'builtin_video' ||
      visual.backdropType === 'video' ||
      (visual.backdropType === 'wallpaper_engine' &&
        /\.(mp4|m4v|mov|webm)$/i.test(visual.backdropPath)));

  const dofActive =
    scenePanelOpen || mePanelOpen || queueOpen || commandBarOpen || aiDrawerOpen || stageWorkbenchOpen;

  return (
    <div
      className={`stage-backdrop-root ${dofActive ? 'dof-active' : ''}`}
      data-testid="stage-backdrop"
      data-scene={visual.scene}
      data-beat-fx-mode={visual.beatFxMode ?? 'analyzed_only'}
      data-wallpaper-occluded={wallpaperOccluded ? 'true' : 'false'}
      data-obs-eco={obsEcoActive ? 'true' : 'false'}
      data-dof={dofActive ? 'true' : 'false'}
    >
      {/* Layer 1: Custom User Photo / Muted Video / Wallpaper Engine (when chosen) */}
      {hasCustomMedia && resolvedMediaUrl && (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
          {isVideoBackdrop ? (
            <DualVideoWallpaper
              videoUrl={resolvedMediaUrl}
              active={!renderPaused && !obsEcoActive}
              focusX={visual.backdropFocusX}
              focusY={visual.backdropFocusY}
              portraitBlurFill={visual.portraitBlurFill}
              onFallbackImage={() => {
                pushToast('自定义视频读取失败，已切回 3D 粒子宇宙', 'warn');
                void updateVisualSettings({ scene: 'startide', backdropPath: '' });
              }}
            />
          ) : (
            <img
              src={resolvedMediaUrl}
              alt=""
              onError={() => {
                pushToast('自定义图片读取失败，已切回 3D 粒子宇宙', 'warn');
                void updateVisualSettings({ scene: 'startide', backdropPath: '' });
              }}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: `${Math.round(visual.backdropFocusX * 100)}% ${Math.round(visual.backdropFocusY * 100)}%`,
              }}
            />
          )}
        </div>
      )}

      {/* Layer 2: Cosmic Silk GPU Fluid Shader */}
      {isSilkScene && (
        <AmbientSilkShader
          active={!renderPaused && !obsEcoActive}
          coverUrl={currentCoverUrl || ''}
          motion={visual.motion}
          qualityTier={effectiveQualityTier}
        />
      )}

      {/* Layer 3: OLED Darkroom */}
      {isDarkroomScene && (
        <div
          data-testid="darkroom-stage"
          style={{ position: 'absolute', inset: 0, background: '#000000' }}
        />
      )}

      {/* Subtle Pure-Black Dim Veil behind 3D Particles & Lyrics */}
      {!isDarkroomScene && visual.dim > 0.06 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: '#000000',
            opacity: hasCustomMedia ? visual.dim : visual.dim * 0.35,
            pointerEvents: 'none',
            transition: 'opacity 220ms ease',
          }}
        />
      )}

      {/* Layer 4: Unified 19-Mode + v2.1.0 Dual-Layer 8x11 StageHostCanvas */}
      {webglActive && (
        <StageHostCanvas
          surface="main"
          modeId={visual.startidePreset}
          stageArchitecture={visual.stageArchitecture || 'preset'}
          backgroundLayerId={visual.backgroundLayerId || 'bg_porcelain_fold'}
          lyricLayerId={visual.lyricLayerId || 'lyric_diorama_ribbon'}
          active={!renderPaused && !stageWorkbenchOpen}
          showLyrics={page === 'stage'}
          particlesEnabled={visual.particlesEnabled !== false && !obsEcoActive}
          interactionMode={visual.interactionMode || 'split'}
          transparentBg={transparentParticleOverlay}
          motion={obsEcoActive ? visual.motion * 0.25 : visual.motion}
          qualityTier={effectiveQualityTier}
          coverImageUrl={currentCoverUrl || ''}
          nextCoverImageUrl={nextCoverUrl}
          themeAccent={effectiveAccent}
          chorusActive={chorusSignal}
          weatherSignal={weatherSignal}
          bpm={currentBeatGrid?.bpm || 112}
          camelotKey={currentBeatGrid?.camelotKey || null}
          lyricSizePx={visual.lyricSize || 62}
          tuning={activeTuning}
          chromeVisible={chromeVisible}
        />
      )}
    </div>
  );
};
