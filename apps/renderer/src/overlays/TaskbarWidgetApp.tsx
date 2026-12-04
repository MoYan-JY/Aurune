// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Disc, Pause, Play } from 'lucide-react';
import type { MiniCapsuleState } from '@meloharbor/shared';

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

  const pct = state.durationSec > 0 ? Math.min(100, (state.positionSec / state.durationSec) * 100) : 0;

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
        {/* Ultra-thin hairline gold progress indicator along bottom edge */}
        <div
          style={{
            position: 'absolute',
            left: 8,
            right: 8,
            bottom: 0,
            height: 1.5,
            background: isLightTheme ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.12)',
            borderRadius: 99,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: '100%',
              background: isLightTheme
                ? 'linear-gradient(90deg, #b8892d, #d4a64a)'
                : 'linear-gradient(90deg, #e6c37a, #fff4d2)',
              transition: 'width 240ms linear',
            }}
          />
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
