import React, { useEffect, useRef, useState } from 'react';
import { usePlayerStore } from '../stores/usePlayerStore';
import { DualVideoWallpaper } from './DualVideoWallpaper';
import { StarTide3D } from './StarTide3D';
import { AmbientSilkShader } from './AmbientSilkShader';

/**
 * Persistent Shared Stage Backdrop (T2.1):
 * Mounted ONCE at app root — NEVER unmounted when switching between Home / Library / Stage
 * or when switching tracks! Zero black flash, zero video restart, zero audio interruption.
 * Applies Depth-of-Field Breathing Blur when drawers or Command Bar open.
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
  const sampleAudioMetrics = usePlayerStore((s) => s.sampleAudioMetrics);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [resolvedMediaUrl, setResolvedMediaUrl] = useState<string>('');
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const sparkCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Resolve local backdrop path via capability-token protocol
  useEffect(() => {
    let cancelled = false;
    const resolve = async () => {
      if (visual.backdropType === 'builtin_video') {
        setResolvedMediaUrl(builtinAssets.harborVideo);
        return;
      }
      if (visual.backdropType === 'builtin_harbor' || !visual.backdropPath) {
        setResolvedMediaUrl(builtinAssets.harborImage);
        return;
      }
      const url = await window.meloharbor.toLocalMediaUrl(visual.backdropPath);
      if (!cancelled) setResolvedMediaUrl(url);
    };
    void resolve();
    return () => {
      cancelled = true;
    };
  }, [visual.backdropType, visual.backdropPath, builtinAssets]);

  // Determine whether Harbor backdrop is visible (always visible on Home/Library, or on Stage when scene==='harbor')
  const showHarbor = page !== 'stage' || visual.scene === 'harbor';
  const showStartide = page === 'stage' && visual.scene === 'startide';
  const showSilk = page === 'stage' && visual.scene === 'silk';
  const showDarkroom = page === 'stage' && visual.scene === 'darkroom';

  const isVideoBackdrop =
    visual.backdropType === 'builtin_video' ||
    visual.backdropType === 'video' ||
    (visual.backdropType === 'wallpaper_engine' &&
      /\.(mp4|m4v|mov|webm)$/i.test(visual.backdropPath));

  // Sample static image luminance for MeloGlass adaptive smoke guard
  useEffect(() => {
    if (isVideoBackdrop || !resolvedMediaUrl) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 16;
        c.height = 9;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 16, 9);
        const d = ctx.getImageData(0, 0, 16, 9).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) {
          sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        }
        setBackdropLuminance(sum / (16 * 9 * 255));
      } catch {
        // ignore
      }
    };
    img.src = resolvedMediaUrl;
  }, [isVideoBackdrop, resolvedMediaUrl, setBackdropLuminance]);

  // Subtle mouse parallax for Harbor photo scene
  useEffect(() => {
    if (visual.motion <= 0 || visual.qualityTier === 'still') {
      setParallax({ x: 0, y: 0 });
      return;
    }
    const onMove = (e: MouseEvent) => {
      const nx = e.clientX / Math.max(1, window.innerWidth) - 0.5;
      const ny = e.clientY / Math.max(1, window.innerHeight) - 0.5;
      setParallax({ x: -nx * 16 * visual.motion, y: -ny * 10 * visual.motion });
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMove);
  }, [visual.motion, visual.qualityTier]);

  // Warm golden harbor micro-sparks (pauses completely when minimized or in darkroom!)
  useEffect(() => {
    const canvas = sparkCanvasRef.current;
    if (!canvas || !visual.spark || showDarkroom || windowMinimized || visual.qualityTier === 'still' || visual.motion <= 0) {
      if (canvas) {
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);

    const count = visual.qualityTier === 'ultra' ? 42 : visual.qualityTier === 'balanced' ? 26 : 14;
    const sparks = Array.from({ length: count }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: 0.9 + Math.random() * 2.1,
      vx: (Math.random() - 0.5) * 0.25,
      vy: -0.18 - Math.random() * 0.32,
      phase: Math.random() * Math.PI * 2,
    }));

    let rafId = 0;
    let last = 0;
    const interval = visual.qualityTier === 'eco' ? 33 : 16;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (now - last < interval) return;
      last = now;

      const audio = sampleAudioMetrics();
      const boost = 1 + audio.energy * 1.6;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      for (const s of sparks) {
        s.x += s.vx * visual.motion * boost;
        s.y += s.vy * visual.motion * boost;
        s.phase += 0.02;
        if (s.y < -12) {
          s.y = canvas.height + 12;
          s.x = Math.random() * canvas.width;
        }
        if (s.x < -12) s.x = canvas.width + 12;
        if (s.x > canvas.width + 12) s.x = -12;

        const alpha = (0.16 + 0.28 * (0.5 + 0.5 * Math.sin(s.phase))) * (0.7 + audio.energy * 0.6);
        const rad = s.r * (1 + audio.bass * 0.55);
        const grad = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, rad * 3.2);
        grad.addColorStop(0, `rgba(255, 224, 174, ${alpha.toFixed(3)})`);
        grad.addColorStop(1, 'rgba(255, 224, 174, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(s.x, s.y, rad * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [visual.spark, visual.motion, visual.qualityTier, showDarkroom, windowMinimized, sampleAudioMetrics]);

  const dofActive = scenePanelOpen || queueOpen || commandBarOpen || aiDrawerOpen;

  return (
    <div
      className={`stage-backdrop-root ${dofActive ? 'dof-active' : ''}`}
      data-testid="stage-backdrop"
      data-scene={visual.scene}
      data-dof={dofActive ? 'true' : 'false'}
    >
      {/* 1. Harbor Backdrop (Photo or Dual-Buffered Muted Video) — stays alive across Home/Library/Stage */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          opacity: showHarbor ? 1 : 0,
          transition: 'opacity 420ms ease',
          pointerEvents: 'none',
        }}
      >
        {isVideoBackdrop ? (
          <DualVideoWallpaper
            videoUrl={resolvedMediaUrl}
            active={showHarbor && !windowMinimized}
            focusX={visual.backdropFocusX}
            focusY={visual.backdropFocusY}
            portraitBlurFill={visual.portraitBlurFill}
            onFallbackImage={() => {
              pushToast('背景视频读取失败或已移动，已温和回退至内置港湾背景', 'warn');
              void updateVisualSettings({ backdropType: 'builtin_harbor', backdropPath: '' });
            }}
          />
        ) : (
          <img
            src={resolvedMediaUrl || builtinAssets.harborImage}
            alt=""
            onError={() => {
              if (visual.backdropType !== 'builtin_harbor') {
                pushToast('自定义图片已移动或无法读取，已回退至内置港湾图', 'warn');
                void updateVisualSettings({ backdropType: 'builtin_harbor', backdropPath: '' });
              }
            }}
            style={{
              position: 'absolute',
              inset: '-3%',
              width: '106%',
              height: '106%',
              objectFit: 'cover',
              objectPosition: `${Math.round(visual.backdropFocusX * 100)}% ${Math.round(visual.backdropFocusY * 100)}%`,
              transform: `translate3d(${parallax.x.toFixed(1)}px, ${parallax.y.toFixed(1)}px, 0) scale(1.03)`,
              transition: 'transform 220ms ease-out',
            }}
          />
        )}
      </div>

      {/* 2. StarTide 3D (Three.js WebGL2, 3 original presets) */}
      {showStartide && (
        <StarTide3D
          preset={visual.startidePreset}
          active={!windowMinimized}
          motion={visual.motion}
          qualityTier={visual.qualityTier}
          coverImageUrl={currentCoverUrl || builtinAssets.harborImage}
        />
      )}

      {/* 3. Ambient Silk (Cover-Color GPU Fluid Shader) */}
      {showSilk && (
        <AmbientSilkShader
          active={!windowMinimized}
          coverUrl={currentCoverUrl || builtinAssets.harborImage}
          motion={visual.motion}
          qualityTier={visual.qualityTier}
        />
      )}

      {/* 4. Darkroom (True OLED #000000 zero-GPU-cost darkroom) */}
      {showDarkroom && (
        <div
          data-testid="darkroom-stage"
          style={{
            position: 'absolute',
            inset: 0,
            background: '#000000',
          }}
        />
      )}

      {/* Audio-reactive floating lantern micro-sparks */}
      <canvas
        ref={sparkCanvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          opacity: showHarbor ? 1 : 0,
          transition: 'opacity 320ms ease',
        }}
      />

      {/* User dim veil + cinematic harbor bottom vignette */}
      {!showDarkroom && (
        <>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: '#081722',
              opacity: visual.dim,
              pointerEvents: 'none',
              transition: 'opacity 200ms ease',
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background:
                'linear-gradient(15deg, rgba(10,20,28,0.68) 0%, rgba(12,22,30,0.20) 58%, rgba(8,18,26,0.12) 100%)',
              pointerEvents: 'none',
            }}
          />
        </>
      )}
    </div>
  );
};
