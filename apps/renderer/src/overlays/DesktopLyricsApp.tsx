// SPDX-License-Identifier: GPL-3.0-only

﻿import React, { useEffect, useState } from 'react';
import { Lock, Unlock } from 'lucide-react';
import { resolveLyricFontCss, type DesktopLyricBroadcast } from '@meloharbor/shared';

/**
 * Standalone Transparent Click-Through Desktop Floating Lyrics Window (#desktop-lyrics):
 * - Neutral outer-feather shadow readable on BOTH bright white and deep black desktop wallpapers
 * - 100% mouse click-through when locked (via Main BrowserWindow.setIgnoreMouseEvents)
 * - Draggable bar when unlocked via system tray or Ctrl+Alt+L
 */
export const DesktopLyricsApp: React.FC = () => {
  const [data, setData] = useState<DesktopLyricBroadcast>({
    text: 'Aurune · 等待播放',
    nextText: '',
    title: 'Aurune',
    artist: '',
    playing: false,
    locked: true,
    fontSize: 30,
  });

  useEffect(() => {
    const off1 = window.meloharbor.onEvent('overlay:lyricsData', (p) => {
      setData(p as DesktopLyricBroadcast);
    });
    const off2 = window.meloharbor.onEvent('overlay:lyricsLockChanged', (p) => {
      const locked = Boolean((p as { locked?: boolean })?.locked);
      setData((prev) => ({ ...prev, locked }));
    });
    return () => {
      off1();
      off2();
    };
  }, []);

  return (
    <div
      className={data.locked ? '' : 'app-drag'}
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: data.locked ? 'transparent' : 'rgba(24, 24, 26, 0.42)',
        backdropFilter: data.locked ? 'none' : 'blur(28px) saturate(180%)',
        borderRadius: data.locked ? 0 : 18,
        border: data.locked ? 'none' : '1px solid rgba(255, 255, 255, 0.2)',
        padding: '8px 20px',
        textAlign: 'center',
        position: 'relative',
      }}
    >
      {!data.locked && (
        <div
          className="app-no-drag"
          style={{
            position: 'absolute',
            top: 6,
            right: 10,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11,
            color: '#e5e5ea',
          }}
        >
          <span>拖动定位 · Ctrl+Alt+L 锁定穿透</span>
          <button
            className="mh-btn"
            style={{ padding: '2px 8px', fontSize: 11 }}
            onClick={() => window.meloharbor.sendPlaybackCommandFromOverlay('toggleLyricsLock')}
          >
            {data.locked ? <Unlock size={11} /> : <Lock size={11} />} 锁定
          </button>
        </div>
      )}

      <div
        className="mh-lyric-core"
        style={{
          fontFamily: resolveLyricFontCss(data.fontFamily),
          fontSize: data.fontSize || 30,
          lineHeight: 1.28,
          fontWeight: 600,
          textShadow:
            '0 2px 12px rgba(0,0,0,0.92), 0 0 22px rgba(0,0,0,0.72), 0 0 3px rgba(0,0,0,0.95)',
        }}
      >
        {data.text}
      </div>
      {(data.translation || data.nextText) && (
        <div
          className="mh-lyric-sub"
          style={{
            fontFamily: resolveLyricFontCss(data.fontFamily),
            fontSize: Math.max(14, Math.round((data.fontSize || 30) * 0.46)),
            marginTop: 4,
            opacity: 0.88,
            textShadow: '0 1px 8px rgba(0,0,0,0.95), 0 0 2px rgba(0,0,0,0.95)',
          }}
        >
          {data.translation || data.nextText}
        </div>
      )}
    </div>
  );
};
