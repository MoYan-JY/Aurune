// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { computeAdaptiveMusicMotion, type VisualSettings } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';
import { DualVideoWallpaper } from './DualVideoWallpaper';
import { SceneCrossfade, resolveCrossfadeMode } from './SceneCrossfade';
import { StageHostCanvas, mapLocalWeatherToStageSignal, preloadStageSurface } from './StageHostCanvas';
import { AmbientSilkShader } from './AmbientSilkShader';
import { StageFrameWatchdog, formatQualityTierLabel, resolveEffectiveVisualTier } from './stagePerfGovernor';

/**
 * Mean brightness of a picture, 0..1. A second copy is loaded for it, because the shown one may come
 * from a place that does not allow its pixels to be read; then nothing is reported.
 */
function measureImage(src: string, report: (luminance: number) => void): void {
  const probe = new Image();
  probe.crossOrigin = 'anonymous';
  probe.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 16;
      canvas.height = 9;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(probe, 0, 0, 16, 9);
      const { data } = ctx.getImageData(0, 0, 16, 9);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      report(sum / (16 * 9 * 255));
    } catch {
      // unreadable: the surfaces keep the shade they always have
    }
  };
  probe.src = src;
}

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
  const plannedNextTarget = usePlayerStore((s) => s.plannedNextTarget);
  const backdropToken = usePlayerStore((s) => s.backdropToken);
  const adaptiveCoverHex = usePlayerStore((s) => s.adaptiveCoverHex);
  const currentMoodTheme = usePlayerStore((s) => s.currentMoodTheme);
  const localWeather = usePlayerStore((s) => s.localWeather);
  const isChorusActive = usePlayerStore((s) => s.isChorusActive);
  const windowMinimized = usePlayerStore((s) => s.windowMinimized);
  const wallpaperOccluded = usePlayerStore((s) => s.wallpaperOccluded);
  const stageGatewayStatus = usePlayerStore((s) => s.stageGatewayStatus);
  const gpuInfo = usePlayerStore((s) => s.gpuInfo);
  const androidHealth = usePlayerStore((s) => s.androidHealth);
  const setStageDrsScale = usePlayerStore((s) => s.setStageDrsScale);
  const autoEcoOnObs = usePlayerStore(
    (s) => s.settings.desktop.stageGateway?.autoEcoOnObsConnect !== false
  );
  const obsEcoActive = Boolean(
    autoEcoOnObs && stageGatewayStatus?.running && (stageGatewayStatus.obsClientCount ?? 0) > 0
  );
  const softwareZeroGpu = Boolean(gpuInfo?.isSoftwareRenderer && visual.autoQualityTier);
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
  const effectiveQualityTier = resolveEffectiveVisualTier({
    qualityTier: visual.qualityTier,
    autoQualityTier: Boolean(visual.autoQualityTier),
    isAndroid: isAndroidRuntime,
    gpuInfo,
    androidHealth,
    obsEcoActive,
  });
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

  const stageArchitecture = visual.stageArchitecture || 'preset';
  const sceneSwap = resolveCrossfadeMode({
    lowPower:
      isAndroidRuntime ||
      softwareZeroGpu ||
      obsEcoActive ||
      renderPaused ||
      stageWorkbenchOpen ||
      effectiveQualityTier === 'eco' ||
      effectiveQualityTier === 'still',
  });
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

  const nextTrack = plannedNextTarget?.track ?? null;

  useEffect(() => {
    let cancelled = false;
    if (!nextTrack?.coverCacheKey) {
      setNextCoverUrl('');
      return;
    }
    void window.meloharbor
      .toLocalMediaUrl(nextTrack.coverCacheKey)
      .then((u) => {
        if (!cancelled) setNextCoverUrl(u || '');
      })
      .catch(() => {
        if (!cancelled) {
          setNextCoverUrl(/^https?:\/\//i.test(nextTrack.coverCacheKey || '') ? nextTrack.coverCacheKey || '' : '');
        }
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

  // A bright picture of the listener's own needs the dark controls as much as a bright scene does
  useEffect(() => {
    if (visual.backdropType !== 'image' || !resolvedMediaUrl) return;
    let current = true;
    measureImage(resolvedMediaUrl, (luminance) => {
      if (current) setBackdropLuminance(luminance);
    });
    return () => {
      current = false;
    };
  }, [visual.backdropType, resolvedMediaUrl, setBackdropLuminance]);

  // Ultrabook / Thermal Lag Auto-Downgrade Watchdog:
  // Reset elastic DRS scale whenever user manually changes quality tier
  useEffect(() => {
    setStageDrsScale(1.0);
  }, [setStageDrsScale, visual.qualityTier]);

  // If frame rate drops continuously while playing on stage with autoQualityTier enabled:
  // - Android: elastically adjusts DRS scale (1.0 -> 0.88 -> 0.78) on background/3D first while keeping lyrics sharp,
  //   automatically recovers after 10s of smooth frames, and only steps down qualityTier if DRS floor still lags.
  // - Desktop/Web: steps down 1 tier (ultra -> balanced -> eco -> still) to keep ultrabooks smooth and cool.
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
      watchdogRef.current = new StageFrameWatchdog(
        isAndroidRuntime ? { slowThresholdMs: 44, requiredSlowFrames: 55, recoveryDurationMs: 10000 } : undefined
      );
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
        if (isAndroidRuntime) {
          const action = wd.recordMobileFrame(
            now,
            dtMs,
            effectiveQualityTier,
            usePlayerStore.getState().stageDrsScale
          );
          if (action) {
            if (typeof action.nextDrsScale === 'number') {
              setStageDrsScale(action.nextDrsScale);
            }
            if (action.nextTier) {
              void updateVisualSettings({ qualityTier: action.nextTier });
              pushToast(
                `检测到移动端持续掉帧，已自动切换至「${formatQualityTierLabel(action.nextTier, true)}」以保持流畅控温`,
                'info'
              );
            }
          }
        } else {
          const nextTier = wd.recordFrame(now, dtMs, effectiveQualityTier);
          if (nextTier) {
            void updateVisualSettings({ qualityTier: nextTier });
            pushToast(
              `检测到画面帧率吃紧，已自动降载至「${formatQualityTierLabel(nextTier, false)}」以保持轻薄本流畅低温`,
              'info'
            );
          }
        }
      }
      prevTs = now;
    };
    rafId = requestAnimationFrame(sampleTick);
    return () => cancelAnimationFrame(rafId);
  }, [effectiveQualityTier, isAndroidRuntime, page, playing, pushToast, renderPaused, setStageDrsScale, updateVisualSettings, visual.autoQualityTier]);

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
            key={`silk-${backdropToken}`}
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

      {/* Layer 4: Unified 80-Mode + Dual-Layer 29x8 StageHostCanvas (explicit positioned zIndex:4 ALWAYS above custom photo/video & dim veil!) */}
      {webglActive && (
        <div
          data-testid="stage-host-layer"
          className={transparentParticleOverlay ? 'mh-stage-transparent' : undefined}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 4,
            overflow: 'hidden',
          }}
        >
          <SceneCrossfade
            key={`stage-host-${backdropToken}`}
            sceneKey={stageArchitecture === 'layered_mix' ? 'layered_mix' : visual.startidePreset}
            scene={{ architecture: stageArchitecture, modeId: visual.startidePreset, tuning: activeTuning }}
            mode={sceneSwap}
            preload={(scene) => preloadStageSurface(scene.architecture, scene.modeId)}
          >
            {(scene) => (
              <StageHostCanvas
                surface="main"
                modeId={scene.modeId}
                stageArchitecture={scene.architecture}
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
                tuning={scene.tuning}
                chromeVisible={chromeVisible}
                zeroGpuBypass={softwareZeroGpu}
              />
            )}
          </SceneCrossfade>
        </div>
      )}
    </div>
  );
};
