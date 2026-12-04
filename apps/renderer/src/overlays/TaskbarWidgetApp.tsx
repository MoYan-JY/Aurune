// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Disc, Pause, Play } from 'lucide-react';
import type { MiniCapsuleState } from '@meloharbor/shared';

function formatMiniTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Bottom Windows Taskbar Floating Lyrics Widget (#taskbar-widget):
 * Fully transparent background so it blends seamlessly into ANY Windows 10/11 taskbar color
 * (Light, Dark, Blue, Mica, Acrylic, or custom wallpaper themes).
 * Automatically adapts foreground ink & subtle halo to `prefers-color-scheme` for crisp legibility.
 */
export const TaskbarWidgetApp: React.FC = () => {
  const [state, setState] = useState<MiniCapsuleState>({
    title: '音栈 MeloHarbor',
    artist: '点击播放音乐',
    coverUrl: null,
    playing: false,
    positionSec: 0,
    durationSec: 0,
    currentLyric: '音栈 · 空间声场',
  });
  const [hovered, setHovered] = useState(false);
  const [seekHovered, setSeekHovered] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const seekBarRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const pointerInsideSeekRef = useRef(false);
  const [isLightTheme, setIsLightTheme] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: light)').matches
      : false
  );

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    document.body.classList.remove('mh-booting');
    const splash = document.getElementById('mh-boot-splash');
    if (splash) splash.remove();

    const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
    const onThemeChange = (e: MediaQueryListEvent) => setIsLightTheme(e.matches);
    mq?.addEventListener?.('change', onThemeChange);

    const offData = window.meloharbor.onEvent('overlay:taskbarData', (p) => {
      setState(p as MiniCapsuleState);
    });
    return () => {
      mq?.removeEventListener?.('change', onThemeChange);
      offData();
    };
  }, []);

  const liveRatio = state.durationSec > 0 ? Math.max(0, Math.min(1, state.positionSec / state.durationSec)) : 0;
  const activeRatio = dragRatio !== null ? dragRatio : liveRatio;
  const pct = activeRatio * 100;

  const ratioFromClientX = (clientX: number): number => {
    const el = seekBarRef.current;
    if (!el) return liveRatio;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  };

  const commitSeekRatio = (ratio: number) => {
    if (state.durationSec <= 0) return;
    const targetSec = Math.max(0, Math.min(state.durationSec, ratio * state.durationSec));
    window.meloharbor.sendPlaybackCommandFromOverlay('seek', targetSec);
  };

  // Dual-mode adaptive contrast: crisp on both light/silver AND dark/colored Windows taskbars
  const primaryColor = isLightTheme ? '#141418' : '#ffffff';
  const secondaryColor = isLightTheme ? 'rgba(24, 24, 28, 0.78)' : 'rgba(244, 239, 230, 0.82)';
  const primaryShadow = isLightTheme
    ? '0 0 6px rgba(255, 255, 255, 0.92), 0 1px 2px rgba(255, 255, 255, 0.85)'
    : '0 1px 3px rgba(0, 0, 0, 0.92), 0 0 8px rgba(0, 0, 0, 0.58)';
  const secondaryShadow = isLightTheme
    ? '0 0 5px rgba(255, 255, 255, 0.88)'
    : '0 1px 2px rgba(0, 0, 0, 0.88)';
  const iconColor = isLightTheme ? '#18181b' : '#f5ebd6';

  return (
    <div
      data-testid="taskbar-widget-root"
      data-transparent="true"
      className="app-drag"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onDoubleClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('showMain')}
      style={{
        width: '100vw',
        height: '100vh',
        padding: '2px 4px',
        background: 'transparent',
        display: 'flex',
        alignItems: 'center',
        userSelect: 'none',
        overflow: 'hidden',
      }}
    >
      <div
        data-testid="taskbar-widget-surface"
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          borderRadius: 10,
          // Pure transparent by default so any Windows taskbar color/theme shows straight through!
          background: hovered
            ? isLightTheme
              ? 'rgba(0, 0, 0, 0.07)'
              : 'rgba(255, 255, 255, 0.09)'
            : 'transparent',
          border: hovered
            ? isLightTheme
              ? '1px solid rgba(0, 0, 0, 0.12)'
              : '1px solid rgba(255, 255, 255, 0.16)'
            : '1px solid transparent',
          transition: 'background 180ms ease, border-color 180ms ease',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 8px 0 6px',
          overflow: 'hidden',
        }}
      >
        {/* Interactive Draggable Bottom Seek Progress Bar (expands smoothly on hover/drag!) */}
        <div
          ref={seekBarRef}
          data-testid="taskbar-widget-seek"
          className="app-no-drag"
          title={
            state.durationSec > 0
              ? `拖动或点击调节进度 (${formatMiniTime(activeRatio * state.durationSec)} / ${formatMiniTime(state.durationSec)})`
              : '播放歌曲后可拖动进度'
          }
          onMouseEnter={() => {
            pointerInsideSeekRef.current = true;
            setSeekHovered(true);
          }}
          onMouseLeave={() => {
            pointerInsideSeekRef.current = false;
            if (!draggingRef.current) setSeekHovered(false);
          }}
          onPointerDown={(e) => {
            if (state.durationSec <= 0) return;
            e.stopPropagation();
            draggingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            const r = ratioFromClientX(e.clientX);
            setDragRatio(r);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            e.stopPropagation();
            const r = ratioFromClientX(e.clientX);
            setDragRatio(r);
          }}
          onPointerUp={(e) => {
            if (!draggingRef.current) return;
            e.stopPropagation();
            draggingRef.current = false;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // ignore release errors
            }
            const r = ratioFromClientX(e.clientX);
            setDragRatio(null);
            setSeekHovered(pointerInsideSeekRef.current);
            commitSeekRatio(r);
          }}
          onPointerCancel={() => {
            draggingRef.current = false;
            setDragRatio(null);
            setSeekHovered(pointerInsideSeekRef.current);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            left: 8,
            right: 8,
            bottom: 0,
            height: 9,
            display: 'flex',
            alignItems: 'flex-end',
            paddingBottom: 1,
            cursor: state.durationSec > 0 ? 'pointer' : 'default',
            zIndex: 5,
          }}
        >
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: seekHovered || dragRatio !== null ? 3.5 : 1.8,
              background: isLightTheme ? 'rgba(0, 0, 0, 0.14)' : 'rgba(255, 255, 255, 0.16)',
              borderRadius: 99,
              transition: 'height 140ms ease',
            }}
          >
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                borderRadius: 99,
                background: isLightTheme
                  ? 'linear-gradient(90deg, #b8892d, #d4a64a)'
                  : 'linear-gradient(90deg, #e6c37a, #fff4d2)',
                transition: dragRatio !== null ? 'none' : 'width 200ms linear',
              }}
            />
            {(seekHovered || dragRatio !== null) && state.durationSec > 0 && (
              <div
                style={{
                  position: 'absolute',
                  top: '50%',
                  left: `${pct}%`,
                  transform: 'translate(-50%, -50%)',
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: isLightTheme ? '#b8892d' : '#fff4d2',
                  boxShadow: '0 0 6px rgba(230, 195, 122, 0.9)',
                  pointerEvents: 'none',
                }}
              />
            )}
          </div>
        </div>

        {/* Cover Thumbnail */}
        <div
          style={{
            width: 26,
            height: 26,
            borderRadius: 6,
            background: isLightTheme ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.1)',
            border: isLightTheme
              ? '1px solid rgba(0, 0, 0, 0.14)'
              : '1px solid rgba(230, 195, 122, 0.36)',
            boxShadow: '0 1px 4px rgba(0, 0, 0, 0.22)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            overflow: 'hidden',
          }}
        >
          {state.coverUrl ? (
            <img src={state.coverUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            <Disc size={14} color={isLightTheme ? '#9a6e1c' : '#e6c37a'} />
          )}
        </div>

        {/* Transparent Floating Live Lyric & Track Meta */}
        <div style={{ flex: 1, minWidth: 0, lineHeight: 1.22 }}>
          <div
            style={{
              fontSize: 12,
              fontWeight: 600,
              color: primaryColor,
              textShadow: primaryShadow,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {state.currentLyric || state.title}
          </div>
          <div
            style={{
              fontSize: 10,
              fontWeight: 500,
              color: secondaryColor,
              textShadow: secondaryShadow,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {state.title} · {state.artist}
          </div>
        </div>

        {/* Compact Transparent Media Controls */}
        <div className="app-no-drag" style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            style={{ padding: 3, minWidth: 0, background: 'transparent', border: 'none', boxShadow: 'none' }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('prev')}
            title="上一首"
          >
            <ChevronLeft size={13} color={iconColor} style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.45))' }} />
          </button>
          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            style={{
              padding: 4,
              borderRadius: '50%',
              minWidth: 0,
              background: hovered
                ? isLightTheme
                  ? 'rgba(0, 0, 0, 0.12)'
                  : 'rgba(255, 255, 255, 0.18)'
                : 'transparent',
              border: 'none',
              boxShadow: 'none',
            }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('toggle')}
            title={state.playing ? '暂停' : '播放'}
          >
            {state.playing ? (
              <Pause size={12} color={iconColor} fill={iconColor} style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.45))' }} />
            ) : (
              <Play size={12} color={iconColor} fill={iconColor} style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.45))' }} />
            )}
          </button>
          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            style={{ padding: 3, minWidth: 0, background: 'transparent', border: 'none', boxShadow: 'none' }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('next')}
            title="下一首"
          >
            <ChevronRight size={13} color={iconColor} style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.45))' }} />
          </button>
        </div>
      </div>
    </div>
  );
};
