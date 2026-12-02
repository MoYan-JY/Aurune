import React, { useEffect, useState } from 'react';
import type { VisualSettings } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';
import { DualVideoWallpaper } from './DualVideoWallpaper';
import { SpatialParticleUniverse } from './SpatialParticleUniverse';
import { AmbientSilkShader } from './AmbientSilkShader';

/**
 * SINGLE SOURCE OF TRUTH shared between StageBackdrop and LyricStage!
 * Guarantees WebGL 3D lyrics and DOM lyrics NEVER render simultaneously (eliminates duplicate lyrics bug).
 */
export function isWebGL3DLyricsActive(visual: VisualSettings): boolean {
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

export const StageBackdrop: React.FC = () => {
  const page = usePlayerStore((s) => s.page);
  const visual = usePlayerStore((s) => s.settings.visual);
  const builtinAssets = usePlayerStore((s) => s.builtinAssets);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const adaptiveCoverHex = usePlayerStore((s) => s.adaptiveCoverHex);
  const windowMinimized = usePlayerStore((s) => s.windowMinimized);
  const scenePanelOpen = usePlayerStore((s) => s.scenePanelOpen);
  const mePanelOpen = usePlayerStore((s) => s.mePanelOpen);
  const queueOpen = usePlayerStore((s) => s.queueOpen);
  const commandBarOpen = usePlayerStore((s) => s.commandBarOpen);
  const aiDrawerOpen = usePlayerStore((s) => s.aiDrawerOpen);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const setBackdropLuminance = usePlayerStore((s) => s.setBackdropLuminance);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [resolvedMediaUrl, setResolvedMediaUrl] = useState<string>('');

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

  const dofActive = scenePanelOpen || mePanelOpen || queueOpen || commandBarOpen || aiDrawerOpen;

  return (
    <div
      className={`stage-backdrop-root ${dofActive ? 'dof-active' : ''}`}
      data-testid="stage-backdrop"
      data-scene={visual.scene}
      data-dof={dofActive ? 'true' : 'false'}
    >
      {/* Layer 1: Custom User Photo / Muted Video / Wallpaper Engine (when chosen) */}
      {hasCustomMedia && resolvedMediaUrl && (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
          {isVideoBackdrop ? (
            <DualVideoWallpaper
              videoUrl={resolvedMediaUrl}
              active={!windowMinimized}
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
          active={!windowMinimized}
          coverUrl={currentCoverUrl || ''}
          motion={visual.motion}
          qualityTier={visual.qualityTier}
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

      {/* Layer 4: Persistent Interactive 3D Spatial Particle Universe + Native 3D Lyrics
          (Rendered either full-screen opaque in 'startide' OR transparent overlay over user's photo/video!) */}
      {webglActive && (
        <SpatialParticleUniverse
          preset={visual.startidePreset}
          active={!windowMinimized}
          showLyricsIn3D={page === 'stage'}
          particlesEnabled={visual.particlesEnabled !== false}
          interactionMode={visual.interactionMode || 'split'}
          transparentBg={transparentParticleOverlay}
          motion={visual.motion}
          qualityTier={visual.qualityTier}
          coverImageUrl={currentCoverUrl || ''}
          themeAccent={
            visual.adaptiveCoverAccent && adaptiveCoverHex
              ? adaptiveCoverHex
              : visual.themeAccent || '#e6c37a'
          }
        />
      )}
    </div>
  );
};
