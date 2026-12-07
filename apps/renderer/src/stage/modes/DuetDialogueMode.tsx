// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import type { LyricLine } from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { hexToRgba, type StageModeRendererProps } from './stageModeUtils';

/**
 * Clean-Room Original Mode: `duet_dialogue` (双声对白)
 * Zero 60Hz re-renders — subscribes ONLY to discrete `activeLyricIndex` & `isChorusActive`!
 * Splits duet speakers (`duet_a` / `duet_b`) into left/right luminous liquid-glass dialogue
 * bubbles and floats `x-bg` background vocal harmonies cleanly beneath the lead phrase.
 */
export const DuetDialogueMode: React.FC<StageModeRendererProps> = ({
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

  // Workbench simulation step timer (discrete 2.2s ticks; disabled during deterministic video_export!)
  const [simIdx, setSimIdx] = useState(0);
  useEffect(() => {
    if (surface === 'video_export' || !overrideLyrics || overrideLyrics.lines.length === 0) return;
    setSimIdx(0);
    const id = setInterval(() => {
      setSimIdx((prev) => (prev + 1) % overrideLyrics.lines.length);
    }, 2200);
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
  const title = overrideTrack?.title || storeTrack?.title || '双声对白';
  const artist = overrideTrack?.artist || storeTrack?.artist || 'Aurune';

  const hasExplicitSpeakers = lines.some((l) => l.role === 'duet_a' || l.role === 'duet_b' || Boolean(l.speaker));

  const getAlignment = (line: LyricLine, idx: number): 'left' | 'right' | 'center' => {
    if (line.role === 'bg') return 'center';
    if (line.role === 'duet_b') return 'right';
    if (line.role === 'duet_a') return 'left';
    if (!hasExplicitSpeakers) {
      // For solo tracks without tagged speakers, alternate softly by stanza parity for conversational rhythm
      return Math.floor(idx / 2) % 2 === 0 ? 'left' : 'right';
    }
    return 'left';
  };

  const windowStart = Math.max(0, (activeIdx >= 0 ? activeIdx : 0) - 2);
  const visibleSlice = lines.slice(windowStart, windowStart + 5);
  // Smooth catch-up: each line change re-mounts the window with a short hold,
  // then the whole dialogue column eases into place instead of snapping.
  const followMotion = surface !== 'video_export' && visual.qualityTier !== 'still';
  const baseFontPx = Math.round(Math.max(18, Math.min(78, (visual.lyricSize || 62) * 0.72 * (tuning.fontScale ?? 1))));

  return (
    <div
      data-testid={surface === 'main' ? 'startide-3d-stage' : `stage-surface-${surface}`}
      data-surface={surface}
      data-preset="duet_dialogue"
      data-chorus={chorusActive ? 'true' : 'false'}
      style={{
        position: 'absolute',
        inset: 0,
        background: transparentBg
          ? 'transparent'
          : `radial-gradient(circle at 22% 30%, ${hexToRgba(themeAccent, chorusActive ? 0.22 : 0.12)}, transparent 52%), radial-gradient(circle at 78% 70%, rgba(126, 196, 232, ${chorusActive ? 0.2 : 0.1}), transparent 50%), linear-gradient(180deg, #07090e 0%, #0d111a 100%)`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: surface === 'workbench' ? '20px 24px' : '90px 64px 128px',
        pointerEvents: 'none',
        transition: 'background 450ms ease',
      }}
    >
      {showLyrics && (
        <div
          style={{
            width: '100%',
            maxWidth: surface === 'workbench' ? 680 : 960,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
            pointerEvents: surface === 'main' ? 'auto' : 'none',
          }}
        >
          {visibleSlice.length > 0 ? (
            <div
              key={`${windowStart}_${activeIdx}`}
              className={followMotion ? 'mh-duet-follow' : undefined}
              style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%' }}
            >
              {visibleSlice.map((line, relIdx) => {
              const idx = windowStart + relIdx;
              const isActive = idx === activeIdx;
              const align = getAlignment(line, idx);
              const isRight = align === 'right';
              const isCenter = align === 'center';
              const isChorusLine = Boolean(line.isChorus) || (isActive && chorusActive);
              const speakerLabel =
                line.speaker || (line.role === 'bg' ? '和声 · BG' : isRight ? '声部 B' : '声部 A');

              return (
                <div
                  key={`${line.startMs}_${idx}`}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: isCenter ? 'center' : isRight ? 'flex-end' : 'flex-start',
                    opacity: isActive ? 1 : 0.42,
                    transform: isActive ? 'scale(1.02)' : 'scale(0.96)',
                    transition: 'all 320ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                >
                  <div
                    style={{
                      maxWidth: '78%',
                      textAlign: isCenter ? 'center' : isRight ? 'right' : 'left',
                      padding: isActive ? '14px 22px' : '10px 18px',
                      borderRadius: isRight ? '22px 22px 6px 22px' : isCenter ? '999px' : '22px 22px 22px 6px',
                      background: isActive
                        ? isRight
                          ? 'linear-gradient(145deg, rgba(126, 196, 232, 0.22), rgba(16, 24, 38, 0.62))'
                          : `linear-gradient(145deg, ${hexToRgba(themeAccent, 0.24)}, rgba(20, 18, 14, 0.62))`
                        : 'rgba(255, 255, 255, 0.045)',
                      backdropFilter: `blur(${Math.round(14 * (tuning.blur ?? 1))}px) saturate(140%)`,
                      WebkitBackdropFilter: `blur(${Math.round(14 * (tuning.blur ?? 1))}px) saturate(140%)`,
                      border: `1px solid ${
                        isActive
                          ? isRight
                            ? 'rgba(138, 208, 242, 0.55)'
                            : hexToRgba(themeAccent, isChorusLine ? 0.78 : 0.52)
                          : 'rgba(255, 255, 255, 0.12)'
                      }`,
                      boxShadow: isActive
                        ? `0 16px 38px rgba(0,0,0,0.45), 0 0 ${Math.round(24 * (tuning.glow ?? 1))}px ${
                            isRight ? 'rgba(126, 196, 232, 0.22)' : hexToRgba(themeAccent, isChorusLine ? 0.34 : 0.18)
                          }`
                        : 'none',
                      cursor: 'default',
                      color: '#faf7f2',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: isRight ? 'flex-end' : isCenter ? 'center' : 'flex-start',
                        gap: 8,
                        marginBottom: 4,
                        fontSize: 11,
                        letterSpacing: 0.6,
                        color: isRight ? '#a7dcf6' : themeAccent,
                      }}
                    >
                      <span>{speakerLabel}</span>
                      {isChorusLine && (
                        <span
                          style={{
                            fontSize: 10,
                            padding: '1px 7px',
                            borderRadius: 999,
                            background: hexToRgba(themeAccent, 0.22),
                            border: `1px solid ${hexToRgba(themeAccent, 0.45)}`,
                          }}
                        >
                          副歌 CHORUS
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        fontFamily: 'var(--mh-lyric-font, inherit)',
                        fontSize: isActive ? baseFontPx : Math.max(15, Math.round(baseFontPx * 0.78)),
                        fontWeight: isActive ? 700 : 500,
                        lineHeight: 1.38,
                        textShadow: '0 2px 10px rgba(0, 0, 0, 0.88)',
                      }}
                    >
                      {line.text}
                    </div>

                    {visual.showTranslation && line.translation && (
                      <div
                        style={{
                          fontFamily: 'var(--mh-lyric-font, inherit)',
                          marginTop: 5,
                          fontSize: Math.max(12, Math.round(baseFontPx * 0.54)),
                          color: 'rgba(236, 240, 248, 0.88)',
                          textShadow: '0 1px 8px rgba(0, 0, 0, 0.88)',
                        }}
                      >
                        {line.translation}
                      </div>
                    )}

                    {line.bgText && (
                      <div
                        style={{
                          marginTop: 6,
                          fontSize: Math.max(12, Math.round(baseFontPx * 0.52)),
                          fontStyle: 'italic',
                          color: hexToRgba(themeAccent, 0.84),
                        }}
                      >
                        ♪ ({line.bgText})
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            </div>
          ) : (
            <div style={{ textAlign: 'center', color: '#f5f2ea' }}>
              <div style={{ fontSize: 32, fontWeight: 700 }}>{title}</div>
              <div style={{ fontSize: 15, opacity: 0.78, marginTop: 8 }}>{artist}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
