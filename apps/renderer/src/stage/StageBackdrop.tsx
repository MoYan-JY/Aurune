import React, { useEffect, useState } from 'react';
import { usePlayerStore } from '../stores/usePlayerStore';
import { DualVideoWallpaper } from './DualVideoWallpaper';
import { SpatialParticleUniverse } from './SpatialParticleUniverse';
import { AmbientSilkShader } from './AmbientSilkShader';

/**
 * Persistent Shared 3D Spatial Stage Backdrop:
 * Mounted ONCE at app root — NEVER unmounts when navigating Home / Library / Stage
 * or switching tracks!
 * Default & Primary Background: Interactive 3D Spatial Particle Universe (with native 3D Lyrics on Stage).
 * Custom local video / Wallpaper Engine / Silk / OLED Darkroom remain available on demand.
 */
export const StageBackdrop: React.FC = () => {
  const page = usePlayerStore((s) => s.page);
  const visual = usePlayerStore((s) => s.settings.visual);
  const builtinAssets = usePlayerStore((s) => s.builtinAssets);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const windowMinimized = usePlayerStore((s) => s.windowMinimized);
  const scenePanelOpen = usePlayerStore((s) => s.scenePanelOpen);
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
  const isSpatial3DScene = visual.scene === 'startide';

  // Resolve optional custom video/image/WE media only when user explicitly selects custom media mode
  useEffect(() => {
    if (!isCustomMediaScene) return;
    let cancelled = false;
    const resolve = async () => {
      if (visual.backdropType === 'builtin_video') {
        setResolvedMediaUrl(builtinAssets.harborVideo);
        return;
      }
      if (!visual.backdropPath) {
        setResolvedMediaUrl('');
        return;
      }
      const url = await window.meloharbor.toLocalMediaUrl(visual.backdropPath);
      if (!cancelled) setResolvedMediaUrl(url);
    };
    void resolve();
    return () => {
      cancelled = true;
    };
  }, [isCustomMediaScene, visual.backdropType, visual.backdropPath, builtinAssets]);

  // Keep adaptive smoke balanced for deep cosmic 3D universe
  useEffect(() => {
    if (isSpatial3DScene || isDarkroomScene) {
      setBackdropLuminance(0.16);
    }
  }, [isSpatial3DScene, isDarkroomScene, setBackdropLuminance]);

  const isVideoBackdrop =
    isCustomMediaScene &&
    (visual.backdropType === 'builtin_video' ||
      visual.backdropType === 'video' ||
      (visual.backdropType === 'wallpaper_engine' &&
        /\.(mp4|m4v|mov|webm)$/i.test(visual.backdropPath)));

  const dofActive = scenePanelOpen || queueOpen || commandBarOpen || aiDrawerOpen;

  return (
    <div
      className={`stage-backdrop-root ${dofActive ? 'dof-active' : ''}`}
      data-testid="stage-backdrop"
      data-scene={visual.scene}
      data-dof={dofActive ? 'true' : 'false'}
    >
      {/* 1. Primary Default: Interactive 3D Spatial Particle Universe + Native 3D Spatial Lyrics */}
      {isSpatial3DScene && (
        <SpatialParticleUniverse
          preset={visual.startidePreset}
          active={!windowMinimized}
          showLyricsIn3D={page === 'stage'}
          motion={visual.motion}
          qualityTier={visual.qualityTier}
          coverImageUrl={currentCoverUrl || ''}
        />
      )}

      {/* 2. Optional Custom Muted Video / Wallpaper Engine / Image Background */}
      {isCustomMediaScene && (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
          {isVideoBackdrop && resolvedMediaUrl ? (
            <DualVideoWallpaper
              videoUrl={resolvedMediaUrl}
              active={isCustomMediaScene && !windowMinimized}
              focusX={visual.backdropFocusX}
              focusY={visual.backdropFocusY}
              portraitBlurFill={visual.portraitBlurFill}
              onFallbackImage={() => {
                pushToast('自定义视频读取失败，已切换回 3D 粒子空间', 'warn');
                void updateVisualSettings({ scene: 'startide', backdropPath: '' });
              }}
            />
          ) : resolvedMediaUrl ? (
            <img
              src={resolvedMediaUrl}
              alt=""
              onError={() => {
                pushToast('自定义背景图片无法读取，已切换回 3D 粒子空间', 'warn');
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
          ) : (
            <SpatialParticleUniverse
              preset={visual.startidePreset}
              active={!windowMinimized}
              showLyricsIn3D={page === 'stage'}
              motion={visual.motion}
              qualityTier={visual.qualityTier}
              coverImageUrl={currentCoverUrl || ''}
            />
          )}
        </div>
      )}

      {/* 3. Ambient Silk (Cosmic Cover-Color GPU Fluid Shader) */}
      {isSilkScene && (
        <AmbientSilkShader
          active={!windowMinimized}
          coverUrl={currentCoverUrl || ''}
          motion={visual.motion}
          qualityTier={visual.qualityTier}
        />
      )}

      {/* 4. Darkroom (True OLED #000000 zero-GPU-cost darkroom) */}
      {isDarkroomScene && (
        <div
          data-testid="darkroom-stage"
          style={{
            position: 'absolute',
            inset: 0,
            background: '#000000',
          }}
        />
      )}

      {/* Subtle user dim overlay (never blocks 3D pointer interaction) */}
      {!isDarkroomScene && visual.dim > 0.06 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: '#030612',
            opacity: isSpatial3DScene ? visual.dim * 0.45 : visual.dim,
            pointerEvents: 'none',
            transition: 'opacity 220ms ease',
          }}
        />
      )}
    </div>
  );
};
