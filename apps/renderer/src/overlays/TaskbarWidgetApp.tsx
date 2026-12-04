// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Disc, Pause, Play } from 'lucide-react';
import type { MiniCapsuleState } from '@meloharbor/shared';

/**
 * Bottom Windows Taskbar Floating Widget (#taskbar-widget):
 * Anchored flush over the bottom Windows 10/11 taskbar (enabled by default, toggleable in Settings).
 * Displays live album thumbnail, current lyric / track title, compact prev/play-pause/next controls,
 * and micro progress glow; draggable along the taskbar and double-click to raise MeloHarbor main window.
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

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    document.body.classList.remove('mh-booting');
    const splash = document.getElementById('mh-boot-splash');
    if (splash) splash.remove();

    return window.meloharbor.onEvent('overlay:taskbarData', (p) => {
      setState(p as MiniCapsuleState);
    });
  }, []);

  const pct = state.durationSec > 0 ? Math.min(100, (state.positionSec / state.durationSec) * 100) : 0;

  return (
    <div
      data-testid="taskbar-widget-root"
      className="app-drag"
      onDoubleClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('showMain')}
      style={{
        width: '100vw',
        height: '100vh',
        padding: '2px 4px',
        display: 'flex',
        alignItems: 'center',
        userSelect: 'none',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          borderRadius: 12,
          background: 'linear-gradient(145deg, rgba(24, 22, 20, 0.88), rgba(10, 10, 12, 0.92))',
          backdropFilter: 'blur(18px) saturate(145%)',
          WebkitBackdropFilter: 'blur(18px) saturate(145%)',
          border: '1px solid rgba(230, 195, 122, 0.36)',
          boxShadow: '0 4px 16px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 8px 0 6px',
          overflow: 'hidden',
        }}
      >
        {/* Micro gold progress line along bottom edge */}
        <div
          style={{
            position: 'absolute',
            left: 8,
            right: 8,
            bottom: 0,
            height: 2,
            background: 'rgba(255, 255, 255, 0.08)',
            borderRadius: 99,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: '100%',
              background: 'linear-gradient(90deg, #e6c37a, #fff4d2)',
              transition: 'width 240ms linear',
            }}
          />
        </div>

        {/* Cover Thumbnail */}
        <div
          style={{
            width: 28,
            height: 28,
            borderRadius: 7,
            background: 'radial-gradient(circle, rgba(230,195,122,0.22), rgba(14,13,12,0.94))',
            border: '1px solid rgba(230, 195, 122, 0.35)',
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
            <Disc size={15} color="#e6c37a" />
          )}
        </div>

        {/* Live Lyric & Track Title */}
        <div style={{ flex: 1, minWidth: 0, lineHeight: 1.2 }}>
          <div
            style={{
              fontSize: 11.5,
              fontWeight: 600,
              color: '#fffdf8',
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
              color: 'rgba(235, 228, 214, 0.68)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {state.title} · {state.artist}
          </div>
        </div>

        {/* Compact Media Controls */}
        <div className="app-no-drag" style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            style={{ padding: 3, minWidth: 0 }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('prev')}
            title="上一首"
          >
            <ChevronLeft size={13} color="#f5ebd6" />
          </button>
          <button
            type="button"
            className="mh-btn mh-btn-gold"
            style={{ padding: 5, borderRadius: '50%', minWidth: 0 }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('toggle')}
            title={state.playing ? '暂停' : '播放'}
          >
            {state.playing ? <Pause size={11} fill="#000" /> : <Play size={11} fill="#000" />}
          </button>
          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            style={{ padding: 3, minWidth: 0 }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('next')}
            title="下一首"
          >
            <ChevronRight size={13} color="#f5ebd6" />
          </button>
        </div>
      </div>
    </div>
  );
};
