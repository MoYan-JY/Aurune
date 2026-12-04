// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef, useState } from 'react';
import { usePlayerStore } from '../stores/usePlayerStore';

interface DualVideoWallpaperProps {
  videoUrl: string;
  active: boolean; // false when minimized or in darkroom/startide/silk -> pauses decode to ~0% GPU!
  focusX: number;
  focusY: number;
  portraitBlurFill: boolean;
  onFallbackImage: () => void;
}

/**
 * Dual-Buffered Strictly-Muted Looping Video Wallpaper Engine (T2.2):
 * 1. Double-locked muted = true, defaultMuted = true, volume = 0 (NEVER attached to WebAudio -> ZERO audio leak!)
 * 2. Two alternating <video> instances eliminate end-of-clip keyframe seek stutter across loop boundaries.
 * 3. backdropToken anti-race guard reveals new video ONLY after first frame decoded (zero black flash).
 * 4. Auto-detects portrait videos (naturalHeight > naturalWidth) and engages dual-layer frosted blur pillarboxing.
 * 5. Pauses decode completely when `active === false` (minimized / darkroom / startide / silk).
 */
export const DualVideoWallpaper: React.FC<DualVideoWallpaperProps> = ({
  videoUrl,
  active,
  focusX,
  focusY,
  portraitBlurFill,
  onFallbackImage,
}) => {
  const videoARef = useRef<HTMLVideoElement | null>(null);
  const videoBRef = useRef<HTMLVideoElement | null>(null);
  const blurBgRef = useRef<HTMLVideoElement | null>(null);

  const [activeSlot, setActiveSlot] = useState<0 | 1>(0);
  const [readyUrl, setReadyUrl] = useState<string>('');
  const [isPortrait, setIsPortrait] = useState(false);

  const tokenRef = useRef(0);
  const handoffLockRef = useRef(false);
  const activeSlotRef = useRef<0 | 1>(0);
  activeSlotRef.current = activeSlot;

  const setBackdropLuminance = usePlayerStore((s) => s.setBackdropLuminance);
  const setActiveVideoElementRef = usePlayerStore((s) => s.setActiveVideoElementRef);

  const enforceMute = (v: HTMLVideoElement | null) => {
    if (!v) return;
    v.muted = true;
    v.defaultMuted = true;
    v.volume = 0;
  };

  // Load new video URL safely under backdropToken guard
  useEffect(() => {
    if (!videoUrl) return;
    const myToken = ++tokenRef.current;
    handoffLockRef.current = false;

    const vA = videoARef.current;
    const vB = videoBRef.current;
    if (!vA || !vB) return;

    enforceMute(vA);
    enforceMute(vB);

    const onLoadedFirst = () => {
      if (tokenRef.current !== myToken) return;
      enforceMute(vA);
      enforceMute(vB);
      const portrait = vA.videoHeight > vA.videoWidth && vA.videoWidth > 0;
      setIsPortrait(portrait);
      setReadyUrl(videoUrl);
      setActiveSlot(0);
      setActiveVideoElementRef(vA);
      if (active) {
        void vA.play().catch(() => {});
      }
      // Arm standby buffer at t=0
      vB.currentTime = 0;
      vB.pause();
    };

    const onErr = () => {
      if (tokenRef.current !== myToken) return;
      onFallbackImage();
    };

    vA.addEventListener('loadeddata', onLoadedFirst, { once: true });
    vA.addEventListener('error', onErr, { once: true });

    vA.src = videoUrl;
    vB.src = videoUrl;
    vA.load();
    vB.load();

    return () => {
      vA.removeEventListener('loadeddata', onLoadedFirst);
      vA.removeEventListener('error', onErr);
    };
  }, [videoUrl]);

  // Sync portrait blur backdrop video
  useEffect(() => {
    const bg = blurBgRef.current;
    if (!bg) return;
    enforceMute(bg);
    if (isPortrait && portraitBlurFill && readyUrl) {
      bg.src = readyUrl;
      bg.load();
      if (active) void bg.play().catch(() => {});
    } else {
      bg.pause();
      bg.removeAttribute('src');
    }
  }, [isPortrait, portraitBlurFill, readyUrl, active]);

  // Pause / resume GPU decode immediately when `active` changes (minimized / darkroom / other scene)
  useEffect(() => {
    const vA = videoARef.current;
    const vB = videoBRef.current;
    const bg = blurBgRef.current;
    enforceMute(vA);
    enforceMute(vB);
    enforceMute(bg);

    if (!active) {
      vA?.pause();
      vB?.pause();
      bg?.pause();
      return;
    }

    if (readyUrl) {
      const current = activeSlotRef.current === 0 ? vA : vB;
      if (current) {
        setActiveVideoElementRef(current);
        void current.play().catch(() => {});
      }
      if (isPortrait && portraitBlurFill && bg) {
        void bg.play().catch(() => {});
      }
    }
  }, [active, readyUrl, isPortrait, portraitBlurFill]);

  // Dual-buffer seamless end-of-clip handoff monitor + periodic luminance sampler for MeloGlass 2.0
  useEffect(() => {
    if (!active || !readyUrl) return;

    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 16;
    sampleCanvas.height = 9;
    const sCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    let lastLumTs = 0;
    let rafId = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const slot = activeSlotRef.current;
      const cur = slot === 0 ? videoARef.current : videoBRef.current;
      const nxt = slot === 0 ? videoBRef.current : videoARef.current;
      if (!cur || !nxt) return;

      // Double-insurance mute enforcement on every loop check
      if (!cur.muted || cur.volume > 0) enforceMute(cur);
      if (!nxt.muted || nxt.volume > 0) enforceMute(nxt);

      const dur = cur.duration;
      const t = cur.currentTime;
      if (
        Number.isFinite(dur) &&
        dur > 0.8 &&
        dur - t <= 0.24 &&
        !handoffLockRef.current &&
        nxt.readyState >= 2
      ) {
        handoffLockRef.current = true;
        nxt.currentTime = 0;
        enforceMute(nxt);
        void nxt.play().catch(() => {});
        const nextSlot: 0 | 1 = slot === 0 ? 1 : 0;
        setActiveSlot(nextSlot);
        setActiveVideoElementRef(nxt);

        setTimeout(() => {
          cur.pause();
          cur.currentTime = 0;
          handoffLockRef.current = false;
        }, 280);
      }

      // Sample average video frame brightness every 900ms for MeloGlass adaptive smoke guard
      if (sCtx && now - lastLumTs > 900 && cur.readyState >= 2) {
        lastLumTs = now;
        try {
          sCtx.drawImage(cur, 0, 0, 16, 9);
          const data = sCtx.getImageData(0, 0, 16, 9).data;
          let sum = 0;
          for (let i = 0; i < data.length; i += 4) {
            sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
          }
          const avgLum = sum / (16 * 9 * 255);
          setBackdropLuminance(avgLum);
        } catch {
          // ignore
        }
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [active, readyUrl, setBackdropLuminance, setActiveVideoElementRef]);

  const objectPosition = `${Math.round(focusX * 100)}% ${Math.round(focusY * 100)}%`;
  const fgFit: React.CSSProperties['objectFit'] =
    isPortrait && portraitBlurFill ? 'contain' : 'cover';

  const baseVideoStyle = (visible: boolean): React.CSSProperties => ({
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: fgFit,
    objectPosition,
    opacity: visible && readyUrl ? 1 : 0,
    transition: 'opacity 180ms linear',
    pointerEvents: 'none',
  });

  return (
    <div
      data-testid="dual-video-wallpaper"
      data-video-active={active ? 'true' : 'false'}
      data-portrait-blur={isPortrait && portraitBlurFill ? 'true' : 'false'}
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}
    >
      {/* Smart Dual-Layer Frosted Blur Pillarboxing for Portrait Videos */}
      <video
        ref={blurBgRef}
        muted
        playsInline
        loop
        preload="auto"
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: '-6%',
          width: '112%',
          height: '112%',
          objectFit: 'cover',
          filter: 'blur(34px) saturate(1.25) brightness(0.72)',
          opacity: isPortrait && portraitBlurFill && readyUrl ? 1 : 0,
          transition: 'opacity 320ms ease',
          pointerEvents: 'none',
        }}
      />

      {/* Buffer Deck A */}
      <video
        ref={videoARef}
        data-testid="wallpaper-video-a"
        muted
        playsInline
        preload="auto"
        style={baseVideoStyle(activeSlot === 0)}
      />

      {/* Buffer Deck B */}
      <video
        ref={videoBRef}
        data-testid="wallpaper-video-b"
        muted
        playsInline
        preload="auto"
        style={baseVideoStyle(activeSlot === 1)}
      />
    </div>
  );
};
