// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { computeAdaptiveMusicMotion, type VisualSettings } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';
import { DualVideoWallpaper } from './DualVideoWallpaper';
import { StageHostCanvas, mapLocalWeatherToStageSignal } from './StageHostCanvas';
import { AmbientSilkShader } from './AmbientSilkShader';
import { StageFrameWatchdog, formatQualityTierLabel } from './stagePerfGovernor';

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
  const currentAcoustic = usePlayerStore((s) => s.currentAcoustic);
  const currentBeatGrid = usePlayerStore((s) => s.currentBeatGrid);
  const currentRhythmVerdict = usePlayerStore((s) => s.currentRhythmVerdict);
  const playing = usePlayerStore((s) => s.playing);
  const queueItems = usePlayerStore((s) => s.queueItems);
  const currentQueueItemId = usePlayerStore((s) => s.currentQueueItemId);
  const adaptiveCoverHex = usePlayerStore((s) => s.adaptiveCoverHex);
  const currentMoodTheme = usePlayerStore((s) => s.currentMoodTheme);
  const localWeather = usePlayerStore((s) => s.localWeather);
  const isChorusActive = usePlayerStore((s) => s.isChorusActive);
  const windowMinimized = usePlayerStore((s) => s.windowMinimized);
  const wallpaperOccluded = usePlayerStore((s) => s.wallpaperOccluded);
  const stageGatewayStatus = usePlayerStore((s) => s.stageGatewayStatus);
  const gpuInfo = usePlayerStore((s) => s.gpuInfo);
  const autoEcoOnObs = usePlayerStore(
    (s) => s.settings.desktop.stageGateway?.autoEcoOnObsConnect !== false
  );
  const obsEcoActive = Boolean(
    autoEcoOnObs && stageGatewayStatus?.running && (stageGatewayStatus.obsClientCount ?? 0) > 0
  );
  const softwareZeroGpu = Boolean(gpuInfo?.isSoftwareRenderer && visual.autoQualityTier);
  const batteryEcoActive = Boolean(
    gpuInfo?.onBattery &&
      visual.autoQualityTier &&
      (visual.qualityTier === 'ultra' || visual.qualityTier === 'balanced')
  );
  const scenePanelOpen = usePlayerStore((s) => s.scenePanelOpen);
  const sceneLiveScrubbing = usePlayerStore((s) => s.sceneLiveScrubbing);
  const mePanelOpen = usePlayerStore((s) => s.mePanelOpen);
  const queueOpen = usePlayerStore((s) => s.queueOpen);
  const commandBarOpen = usePlayerStore((s) => s.commandBarOpen);
  const aiDrawerOpen = usePlayerStore((s) => s.aiDrawerOpen);
  const acousticLabOpen = usePlayerStore((s) => s.acousticLabOpen);
  const stageWorkbenchOpen = usePlayerStore((s) => s.stageWorkbenchOpen);
  const isAndroidRuntime = usePlayerStore((s) => Boolean(s.capabilities.isAndroid));
  const androidCoveredByUi =
    isAndroidRuntime &&
    (page === 'library' ||
      (scenePanelOpen && !sceneLiveScrubbing) ||
      mePanelOpen ||
      queueOpen ||
      acousticLabOpen ||
      aiDrawerOpen);
  const renderPaused = windowMinimized || wallpaperOccluded || androidCoveredByUi;
  const effectiveQualityTier = softwareZeroGpu
    ? 'still'
    : obsEcoActive || batteryEcoActive
      ? 'eco'
      : visual.qualityTier;
  const watchdogRef = useRef<StageFrameWatchdog | null>(null);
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
  const rhythmEmotionEnabled = visual.rhythmEmotionMotionEnabled !== false;
  const adaptiveMusicMotion = useMemo(
    () =>
      computeAdaptiveMusicMotion({
        bpm: currentRhythmVerdict?.bpmUsed ?? currentBeatGrid?.bpm ?? currentAcoustic?.bpm,
        energy: currentRhythmVerdict?.energyUsed ?? currentAcoustic?.energy,
        brightness: currentRhythmVerdict?.brightnessUsed ?? currentAcoustic?.brightness,
        vocalness: currentAcoustic?.vocalness,
        moodTags: currentAcoustic?.moodTags,
        moodLabel: currentRhythmVerdict?.emotionLabel ?? currentMoodTheme?.moodLabel,
        isChorus: chorusSignal,
        playing,
      }),
    [currentRhythmVerdict, currentBeatGrid?.bpm, currentAcoustic, currentMoodTheme?.moodLabel, chorusSignal, playing]
  );
  const effectiveStageMotion = Math.max(
    0.15,
    Math.min(
      2.2,
      (obsEcoActive ? visual.motion * 0.25 : visual.motion) *
        (rhythmEmotionEnabled ? adaptiveMusicMotion.motionScale : 1.0)
    )
  );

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

  // Ultrabook / Thermal Lag Auto-Downgrade Watchdog:
  // If frame rate drops below ~22 FPS continuously while playing on stage with autoQualityTier enabled,
  // gracefully step down 1 tier (ultra -> balanced -> eco -> still) to eliminate stutter & fan noise.
  useEffect(() => {
    if (
      page !== 'stage' ||
      !playing ||
      renderPaused ||
      !visual.autoQualityTier ||
      effectiveQualityTier === 'still'
    ) {
      watchdogRef.current?.reset();
      return;
    }
    if (!watchdogRef.current) {
      watchdogRef.current = new StageFrameWatchdog();
    }
    const wd = watchdogRef.current;
    wd.reset();
    let rafId = 0;
    let prevTs = 0;
    const sampleTick = (now: number) => {
      rafId = requestAnimationFrame(sampleTick);
      if (typeof document !== 'undefined' && document.hidden) {
        prevTs = 0;
        wd.reset();
        return;
      }
      if (prevTs > 0) {
        const dtMs = now - prevTs;
        const nextTier = wd.recordFrame(now, dtMs, effectiveQualityTier);
        if (nextTier) {
          void updateVisualSettings({ qualityTier: nextTier });
          pushToast(
            `检测到画面帧率吃紧，已自动降载至「${formatQualityTierLabel(nextTier)}」以保持轻薄本流畅低温`,
            'info'
          );
        }
      }
      prevTs = now;
    };
    rafId = requestAnimationFrame(sampleTick);
    return () => cancelAnimationFrame(rafId);
  }, [effectiveQualityTier, page, playing, pushToast, renderPaused, updateVisualSettings, visual.autoQualityTier]);

  const isVideoBackdrop =
    hasCustomMedia &&
    (visual.backdropType === 'builtin_video' ||
      visual.backdropType === 'video' ||
      (visual.backdropType === 'wallpaper_engine' &&
        /\.(mp4|m4v|mov|webm)$/i.test(visual.backdropPath)));

  const dofActive =
    !sceneLiveScrubbing &&
    (scenePanelOpen || mePanelOpen || queueOpen || commandBarOpen || aiDrawerOpen || stageWorkbenchOpen);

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
      {hasCustomMedia && resolvedMediaUrl && (() => {
        const bgBrightness = typeof visual.backdropBrightness === 'number' ? visual.backdropBrightness : 1;
        const bgContrast = typeof visual.backdropContrast === 'number' ? visual.backdropContrast : 1;
        const bgSaturation = typeof visual.backdropSaturation === 'number' ? visual.backdropSaturation : 1;
        const bgBlur = typeof visual.backdropBlur === 'number' ? visual.backdropBlur : 0;
        const bgScale = typeof visual.backdropScale === 'number' ? visual.backdropScale : 1;
        // Slightly overscale when blurred so soft gaussian edges never expose dark seams
        const effectiveScale = bgScale + (bgBlur > 0 ? Math.min(0.12, bgBlur * 0.0045) : 0);
        const filterStr = [
          bgBrightness !== 1 ? `brightness(${bgBrightness.toFixed(2)})` : '',
          bgContrast !== 1 ? `contrast(${bgContrast.toFixed(2)})` : '',
          bgSaturation !== 1 ? `saturate(${bgSaturation.toFixed(2)})` : '',
          bgBlur > 0 ? `blur(${bgBlur.toFixed(1)}px)` : '',
        ]
          .filter(Boolean)
          .join(' ');
        const focusOrigin = `${Math.round(visual.backdropFocusX * 100)}% ${Math.round(visual.backdropFocusY * 100)}%`;
        return (
        <div
          data-testid="custom-backdrop-layer"
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 0,
            pointerEvents: 'none',
            overflow: 'hidden',
            filter: filterStr || undefined,
            transform: effectiveScale > 1.001 ? `scale(${effectiveScale.toFixed(3)})` : undefined,
            transformOrigin: focusOrigin,
            transition: 'filter 140ms ease-out, transform 180ms ease-out',
          }}
        >
          {isVideoBackdrop ? (
            <DualVideoWallpaper
              videoUrl={resolvedMediaUrl}
              active={!renderPaused && !obsEcoActive && playing}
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
                objectPosition: focusOrigin,
              }}
            />
          )}
        </div>
        );
      })()}

      {/* Layer 2: Cosmic Silk GPU Fluid Shader (bypassed to pure zero-GPU CSS gradient in Still/No-GPU mode) */}
      {isSilkScene &&
        (effectiveQualityTier === 'still' || softwareZeroGpu ? (
          <div
            data-testid="silk-zero-gpu-backdrop"
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              background: `radial-gradient(ellipse 80% 70% at 50% 42%, ${effectiveAccent}2b 0%, #0d1018 58%, #05060a 100%)`,
            }}
          />
        ) : (
          <AmbientSilkShader
            active={!renderPaused && !obsEcoActive}
            coverUrl={currentCoverUrl || ''}
            themeAccent={effectiveAccent}
            useCoverPalette={Boolean(visual.adaptiveCoverAccent && !visual.aiThemeEnabled)}
            motion={effectiveStageMotion}
            qualityTier={effectiveQualityTier}
          />
        ))}

      {/* Layer 3: OLED Darkroom */}
      {isDarkroomScene && (
        <div
          data-testid="darkroom-stage"
          style={{ position: 'absolute', inset: 0, background: '#000000' }}
        />
      )}

      {/* Subtle Pure-Black Dim Veil behind 3D Particles & Lyrics */}
      {!isDarkroomScene && visual.dim > 0.005 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 2,
            background: '#000000',
            opacity: hasCustomMedia ? visual.dim : visual.dim * 0.35,
            pointerEvents: 'none',
            transition: 'opacity 220ms ease',
          }}
        />
      )}

      {/* Layer 4: Unified 61-Mode + Dual-Layer 29x8 StageHostCanvas (explicit positioned zIndex:4 ALWAYS above custom photo/video & dim veil!) */}
      {webglActive && (
        <div
          data-testid="stage-host-layer"
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 4,
            overflow: 'hidden',
          }}
        >
          <StageHostCanvas
            surface="main"
            modeId={visual.startidePreset}
            stageArchitecture={visual.stageArchitecture || 'preset'}
            backgroundLayerId={visual.backgroundLayerId || 'bg_porcelain_fold'}
            lyricLayerId={visual.lyricLayerId || 'lyric_diorama_ribbon'}
            active={!renderPaused && !stageWorkbenchOpen}
            showLyrics={page === 'stage' || sceneLiveScrubbing}
            particlesEnabled={visual.particlesEnabled !== false && !obsEcoActive}
            interactionMode={visual.interactionMode || 'split'}
            transparentBg={transparentParticleOverlay}
            motion={effectiveStageMotion}
            qualityTier={effectiveQualityTier}
            coverImageUrl={currentCoverUrl || ''}
            nextCoverImageUrl={nextCoverUrl}
            themeAccent={effectiveAccent}
            useCoverPalette={Boolean(visual.adaptiveCoverAccent && !visual.aiThemeEnabled)}
            chorusActive={chorusSignal}
            weatherSignal={weatherSignal}
            bpm={currentRhythmVerdict?.bpmUsed || currentBeatGrid?.bpm || 96}
            camelotKey={currentBeatGrid?.camelotKey || null}
            lyricSizePx={visual.lyricSize || 62}
            tuning={activeTuning}
            chromeVisible={chromeVisible}
            zeroGpuBypass={softwareZeroGpu}
          />
        </div>
      )}
    </div>
  );
};
