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
          background: 'linear-gradient(135deg, rgba(10, 16, 36, 0.92), rgba(4, 7, 18, 0.96))',
          border: '1px solid rgba(124, 232, 255, 0.42)',
          boxShadow: '0 10px 28px rgba(0, 0, 0, 0.62), 0 0 20px rgba(124, 232, 255, 0.16)',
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
            background: 'rgba(255,255,255,0.08)',
          }}
        >
          <div style={{ width: `${pct}%`, height: '100%', background: 'linear-gradient(90deg, #7ce8ff, #a78bfa)' }} />
        </div>

        {/* Spatial crest mini badge */}
        <div
          style={{
            width: 40,
            height: 40,
            borderRadius: '50%',
            background: 'radial-gradient(circle, rgba(124,232,255,0.24), rgba(6,10,24,0.94))',
            border: '1px solid rgba(124,232,255,0.48)',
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
              <path d="M1,21 L10,3 L18,18 L23,9 L30,21" stroke="#7ce8ff" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
          )}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#eef6ff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {state.title}
          </div>
          <div style={{ fontSize: 11, color: '#9ab9e2', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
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
            {state.playing ? <Pause size={13} fill="#16222b" /> : <Play size={13} fill="#16222b" />}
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
