// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { hexToRgba, type StageModeRendererProps } from './stageModeUtils';

/**
 * Clean-Room Original Mode: `minimal_still` (静谧极简)
 * Ultra-low-power, zero-RAF static poetic typography stage — consumes only discrete
 * `activeLyricIndex` & `isChorusActive` for museum-grade stillness and minimum battery draw.
 */
export const MinimalStillMode: React.FC<StageModeRendererProps> = ({
  showLyrics,
  transparentBg = false,
  themeAccent,
  surface,
  clock,
  chorusActive,
  tuning,
  overrideLyrics,
  overrideTrack,
}) => {
  const storeLyrics = usePlayerStore((s) => s.lyrics);
  const storeActiveIdx = usePlayerStore((s) => s.activeLyricIndex);
  const storeTrack = usePlayerStore((s) => s.currentTrack);
  const visual = usePlayerStore((s) => s.settings.visual);

  const [simIdx, setSimIdx] = useState(0);
  useEffect(() => {
    if (surface === 'video_export' || !overrideLyrics || overrideLyrics.lines.length === 0) return;
    setSimIdx(0);
    const id = setInterval(() => {
      setSimIdx((prev) => (prev + 1) % overrideLyrics.lines.length);
    }, 2400);
    return () => clearInterval(id);
  }, [overrideLyrics, surface]);

  const lyrics = overrideLyrics ?? storeLyrics;
  const lines = lyrics?.lines ?? [];
  let activeIdx = overrideLyrics ? simIdx : storeActiveIdx;
  if (surface === 'video_export') {
    const effectiveMs = clock.getTimeSec() * 1000 - (lyrics?.offsetMs ?? 0);
    activeIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startMs <= effectiveMs) activeIdx = i;
      else break;
    }
  }
  const activeLine = activeIdx >= 0 && lines[activeIdx] ? lines[activeIdx] : null;
  const nextLine = activeIdx + 1 >= 0 && activeIdx + 1 < lines.length ? lines[activeIdx + 1] : null;

  const title = overrideTrack?.title || storeTrack?.title || '静谧极简';
  const artist = overrideTrack?.artist || storeTrack?.artist || 'Aurune';
  const mainPx = Math.round(Math.max(26, Math.min(136, (visual.lyricSize || 62) * 1.12 * (tuning.fontScale ?? 1))));

  return (
    <div
      data-testid={surface === 'main' ? 'startide-3d-stage' : `stage-surface-${surface}`}
      data-surface={surface}
      data-preset="minimal_still"
      data-chorus={chorusActive ? 'true' : 'false'}
      style={{
        position: 'absolute',
        inset: 0,
        background: transparentBg
          ? 'transparent'
          : `radial-gradient(circle at 50% 44%, ${hexToRgba(themeAccent, chorusActive ? 0.14 : 0.06)}, #06070a 68%)`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: surface === 'workbench' ? '24px 32px' : '0 72px',
        pointerEvents: 'none',
        transition: 'background 600ms ease',
      }}
    >
      {showLyrics && (
        <div
          style={{
            maxWidth: 960,
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 16,
          }}
        >
          <div
            style={{
              width: chorusActive ? 68 : 36,
              height: 1.5,
              background: hexToRgba(themeAccent, chorusActive ? 0.85 : 0.45),
              transition: 'width 450ms ease, background 450ms ease',
            }}
          />

          {visual.showRomaji && activeLine?.romaji && (
            <div style={{ fontSize: 13, letterSpacing: 1.1, color: hexToRgba(themeAccent, 0.72) }}>
              {activeLine.romaji}
            </div>
          )}

          <div
            style={{
              fontFamily: 'var(--mh-lyric-font, inherit)',
              fontSize: mainPx,
              fontWeight: 600,
              lineHeight: 1.38,
              letterSpacing: 1.8,
              color: '#faf8f4',
              textShadow: chorusActive
                ? `0 2px 10px rgba(0, 0, 0, 0.90), 0 0 ${Math.round(28 * (tuning.glow ?? 1))}px ${hexToRgba(themeAccent, 0.45)}`
                : '0 2px 10px rgba(0, 0, 0, 0.90), 0 4px 20px rgba(0, 0, 0, 0.65)',
            }}
          >
            {activeLine?.text || title}
          </div>

          {visual.showTranslation && activeLine?.translation && (
            <div
              style={{
                fontFamily: 'var(--mh-lyric-font, inherit)',
                fontSize: Math.max(15, Math.round(mainPx * 0.36)),
                color: 'rgba(240, 242, 248, 0.88)',
                textShadow: '0 2px 10px rgba(0, 0, 0, 0.90)',
              }}
            >
              {activeLine.translation}
            </div>
          )}

          {visual.showNextLine && nextLine && (
            <div style={{ fontSize: 15, color: 'rgba(205, 212, 224, 0.44)', marginTop: 8 }}>
              {nextLine.text}
            </div>
          )}

          <div
            style={{
              fontSize: activeLine ? 11 : Math.max(15, Math.round(mainPx * 0.36)),
              letterSpacing: activeLine ? 2.2 : 1.2,
              color: activeLine ? 'rgba(210, 214, 224, 0.38)' : 'rgba(232, 226, 214, 0.78)',
              marginTop: activeLine ? 18 : 6,
            }}
          >
            {activeLine ? `${title} · ${artist}` : artist}
          </div>
        </div>
      )}
    </div>
  );
};
