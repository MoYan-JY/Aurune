// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  resolveLyricFontCss,
  type BackgroundLayerId,
  type CustomLyricFont,
  type LyricFontFamily,
  type LyricLayerId,
  type ParsedLyrics,
  type StageArchitecture,
  type StartidePreset,
  type VideoAspectRatio,
} from '@meloharbor/shared';
import { PlaybackClock } from '../audio/playbackClock';
import { StageHostCanvas, preloadStageSurface } from '../stage/StageHostCanvas';
import { usePlayerStore } from '../stores/usePlayerStore';
import { ensureCustomFontLoadedById } from '../utils/customFontLoader';

export interface VideoExportInitConfig {
  width: number;
  height: number;
  fps?: number;
  initialClockMs?: number;
  stageMode: StartidePreset;
  stageArchitecture?: StageArchitecture;
  backgroundLayerId?: BackgroundLayerId;
  lyricLayerId?: LyricLayerId;
  aspectRatio: VideoAspectRatio;
  transparentBg: boolean;
  showSafeGuides: boolean;
  themeAccent: string;
  lyricFontFamily?: LyricFontFamily;
  customFonts?: CustomLyricFont[];
  track: {
    title: string;
    artist: string;
    album: string;
    coverUrl: string | null;
    offsetMs?: number;
    lines: Array<{
      startMs: number;
      endMs?: number;
      text: string;
      translation?: string;
      isChorus?: boolean;
      words?: Array<{ startMs: number; endMs: number; text: string }>;
    }>;
  };
}

declare global {
  interface Window {
    __mhInitVideoExport?: (cfg: VideoExportInitConfig) => Promise<boolean> | void;
    __mhRenderExportFrame?: (clockMs: number, fps?: number) => Promise<boolean> | void;
  }
}

/**
 * Deterministic Frame-Driven PV Renderer (T3.2 Offscreen Window `#video-export`):
 * - Reuses Sprint 1's `StageHostCanvas` (all 19 stage modes) fed by a dedicated deterministic
 *   `PlaybackClock` (`playing = false`, driven purely by `exportClockMs`), detached from wall-clock RAF.
 * - Supports 16:9 / 9:16 (with Douyin & Xiaohongshu safe-area overlay) / 1:1 compositions.
 * - Supports true straight-alpha transparent background for ProRes 4444 MOV / VP9 Alpha WebM.
 */
export const VideoExportApp: React.FC = () => {
  const [cfg, setCfg] = useState<VideoExportInitConfig | null>(null);
  const [exportClockMs, setExportClockMs] = useState(0);
  const exportClockRef = useRef<PlaybackClock>(new PlaybackClock());

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    document.body.classList.remove('mh-booting');
    const splash = document.getElementById('mh-boot-splash');
    if (splash) splash.remove();

    window.__mhInitVideoExport = async (nextCfg) => {
      const initMs = Number.isFinite(nextCfg.initialClockMs) && (nextCfg.initialClockMs ?? 0) >= 0
        ? Number(nextCfg.initialClockMs)
        : 0;
      exportClockRef.current.setOutputLatencySec(0);
      exportClockRef.current.update(initMs / 1000, 600, false, true, { outputLatencySec: 0, playbackRate: 1 });
      if (nextCfg.lyricFontFamily) {
        await ensureCustomFontLoadedById(nextCfg.lyricFontFamily);
        usePlayerStore.setState((s) => ({
          settings: {
            ...s.settings,
            visual: {
              ...s.settings.visual,
              lyricFontFamily: nextCfg.lyricFontFamily!,
              ...(nextCfg.customFonts ? { customFonts: nextCfg.customFonts } : {}),
            },
          },
        }));
        const cssFont = resolveLyricFontCss(
          nextCfg.lyricFontFamily,
          nextCfg.customFonts ?? usePlayerStore.getState().settings.visual.customFonts
        );
        document.documentElement.style.setProperty('--mh-lyric-font', cssFont);
      }
      // Preload lazy stage chunk(s) BEFORE mounting StageHostCanvas so Frame 0 never renders empty Suspense fallback
      await preloadStageSurface(nextCfg.stageArchitecture, nextCfg.stageMode).catch(() => undefined);
      setCfg(nextCfg);
      setExportClockMs(initMs);
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      window.dispatchEvent(
        new CustomEvent('meloharbor:exportRenderFrame', {
          detail: { clockMs: initMs, fps: nextCfg.fps || 60 },
        })
      );
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return true;
    };

    window.__mhRenderExportFrame = async (clockMs, exportFps = 60) => {
      const safeMs = Number.isFinite(clockMs) && clockMs >= 0 ? clockMs : 0;
      exportClockRef.current.update(safeMs / 1000, 600, false, true, { outputLatencySec: 0, playbackRate: 1 });
      setExportClockMs(safeMs);
      window.dispatchEvent(
        new CustomEvent('meloharbor:exportRenderFrame', {
          detail: { clockMs: safeMs, fps: exportFps },
        })
      );
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return true;
    };

    return () => {
      delete window.__mhInitVideoExport;
      delete window.__mhRenderExportFrame;
    };
  }, []);

  const parsedLyrics: ParsedLyrics | null = useMemo(() => {
    if (!cfg) return null;
    return {
      format: cfg.track.lines.some((l) => l.words && l.words.length > 0) ? 'krc' : 'lrc',
      offsetMs: cfg.track.offsetMs ?? 0,
      lines: cfg.track.lines.map((line) => ({
        startMs: line.startMs,
        endMs: line.endMs ?? line.startMs + 4000,
        text: line.text,
        translation: line.translation,
        isChorus: line.isChorus,
        words: line.words,
      })),
    };
  }, [cfg]);

  const activeLine = useMemo(() => {
    if (!cfg) return null;
    const effectiveMs = exportClockMs - (cfg.track.offsetMs ?? 0);
    let found: VideoExportInitConfig['track']['lines'][number] | null = null;
    for (const line of cfg.track.lines) {
      if (line.startMs <= effectiveMs) found = line;
      else break;
    }
    return found;
  }, [cfg, exportClockMs]);

  if (!cfg) {
    return (
      <div
        data-testid="video-export-surface"
        style={{ width: '100vw', height: '100vh', background: 'transparent' }}
      />
    );
  }

  return (
    <div
      data-testid="video-export-surface"
      data-clock-ms={exportClockMs}
      style={{
        position: 'relative',
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        background: cfg.transparentBg
          ? 'transparent'
          : 'radial-gradient(circle at 50% 42%, #18140d 0%, #080705 58%, #020203 100%)',
      }}
    >
      <StageHostCanvas
        surface="video_export"
        modeId={cfg.stageMode}
        stageArchitecture={
          cfg.stageArchitecture ||
          (cfg.lyricLayerId || cfg.backgroundLayerId ? 'layered_mix' : 'preset')
        }
        backgroundLayerId={cfg.backgroundLayerId || 'bg_porcelain_fold'}
        lyricLayerId={cfg.lyricLayerId || 'lyric_diorama_ribbon'}
        active={true}
        showLyrics={true}
        particlesEnabled={!cfg.transparentBg}
        transparentBg={cfg.transparentBg}
        motion={0.85}
        qualityTier="ultra"
        coverImageUrl={cfg.track.coverUrl ?? ''}
        themeAccent={cfg.themeAccent || '#e6c37a'}
        clock={exportClockRef.current}
        chorusActive={Boolean(activeLine?.isChorus)}
        overrideLyrics={parsedLyrics}
        overrideTrack={{
          title: cfg.track.title,
          artist: cfg.track.artist,
          album: cfg.track.album,
        }}
      />

      {/* Subtle Track Header & Brand Watermark respecting 9:16 Safe Area */}
      <div
        style={{
          position: 'absolute',
          top: cfg.aspectRatio === '9:16' ? '11%' : '6%',
          left: '50%',
          transform: 'translateX(-50%)',
          fontSize: cfg.aspectRatio === '9:16' ? 22 : 18,
          fontWeight: 500,
          letterSpacing: '0.06em',
          color: cfg.themeAccent || '#e6c37a',
          opacity: 0.78,
          textShadow: '0 2px 14px rgba(0,0,0,0.65)',
          whiteSpace: 'nowrap',
          pointerEvents: 'none',
        }}
      >
        {cfg.track.title} · {cfg.track.artist}
      </div>

      <div
        style={{
          position: 'absolute',
          bottom: cfg.aspectRatio === '9:16' ? '16%' : '5%',
          left: '50%',
          transform: 'translateX(-50%)',
          fontSize: 15,
          letterSpacing: '0.2em',
          color: 'rgba(245, 240, 230, 0.56)',
          pointerEvents: 'none',
        }}
      >
        AURUNE · 3D 空间声场
      </div>

      {/* E7 9:16 Douyin / Xiaohongshu Safe-Area Overlay Guides */}
      {cfg.showSafeGuides && cfg.aspectRatio === '9:16' && (
        <div
          style={{
            position: 'absolute',
            left: '6%',
            top: '11%',
            width: '76%',
            height: '67%',
            border: '2px dashed rgba(230, 195, 122, 0.36)',
            borderRadius: 14,
            pointerEvents: 'none',
          }}
        />
      )}
    </div>
  );
};
