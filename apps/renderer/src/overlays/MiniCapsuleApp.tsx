// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Pause, Play, X } from 'lucide-react';
import type { MiniCapsuleState } from '@meloharbor/shared';

/**
 * Standalone Dockable Frosted-Glass Mini Floating Capsule Window (#mini-capsule):
 * Double-click anywhere to return instantly to the main MeloHarbor stage!
 */
export const MiniCapsuleApp: React.FC = () => {
  const [state, setState] = useState<MiniCapsuleState>({
    title: '音栈 MeloHarbor',
    artist: '等待播放',
    coverUrl: null,
    playing: false,
    positionSec: 0,
    durationSec: 0,
    currentLyric: '双击返回主舞台',
  });

  useEffect(() => {
    return window.meloharbor.onEvent('overlay:miniData', (p) => {
      setState(p as MiniCapsuleState);
    });
  }, []);

  const pct = state.durationSec > 0 ? Math.min(100, (state.positionSec / state.durationSec) * 100) : 0;

  return (
    <div
      className="app-drag"
      onDoubleClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('showMain')}
      style={{
        width: '100vw',
        height: '100vh',
        padding: 4,
        display: 'flex',
        alignItems: 'center',
      }}
    >
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          borderRadius: 999,
          background: 'linear-gradient(155deg, rgba(255, 255, 255, 0.07), rgba(10, 8, 6, 0.62))',
          backdropFilter: 'blur(14px) saturate(140%)',
          WebkitBackdropFilter: 'blur(14px) saturate(140%)',
          border: '1px solid rgba(230, 195, 122, 0.36)',
          boxShadow: '0 12px 32px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.22)',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '0 12px',
          overflow: 'hidden',
        }}
      >
        {/* Bottom micro progress glow */}
        <div
          style={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: 0,
            height: 2,
            background: 'rgba(255,255,255,0.1)',
          }}
        >
          <div style={{ width: `${pct}%`, height: '100%', background: '#ffffff' }} />
        </div>

        {/* Minimalist monochrome mini badge */}
        <div
          style={{
            width: 40,
            height: 40,
            borderRadius: '50%',
            background: 'radial-gradient(circle, rgba(255,255,255,0.12), rgba(14,14,16,0.92))',
            border: '1px solid rgba(255,255,255,0.22)',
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
            <svg width="20" height="14" viewBox="0 0 32 22" fill="none">
              <path d="M1,21 L10,3 L18,18 L23,9 L30,21" stroke="#ffffff" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
          )}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#ffffff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {state.title}
          </div>
          <div style={{ fontSize: 11, color: 'rgba(235, 235, 245, 0.62)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {state.currentLyric || state.artist}
          </div>
        </div>

        <div className="app-no-drag" style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button
            className="mh-btn mh-btn-ghost"
            style={{ padding: 4 }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('prev')}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            className="mh-btn mh-btn-gold"
            style={{ padding: 6, borderRadius: '50%' }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('toggle')}
          >
            {state.playing ? <Pause size={13} fill="#000000" /> : <Play size={13} fill="#000000" />}
          </button>
          <button
            className="mh-btn mh-btn-ghost"
            style={{ padding: 4 }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('next')}
          >
            <ChevronRight size={15} />
          </button>
          <button
            className="mh-btn mh-btn-ghost"
            style={{ padding: 4 }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('showMain')}
            title="返回主窗口"
          >
            <Maximize2 size={12} />
          </button>
          <button
            className="mh-btn mh-btn-ghost"
            style={{ padding: 4 }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('closeMini')}
            title="关闭胶囊窗"
          >
            <X size={12} />
          </button>
        </div>
      </div>
    </div>
  );
};
