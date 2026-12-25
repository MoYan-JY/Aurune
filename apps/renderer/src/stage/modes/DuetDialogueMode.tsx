// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { computeEffectiveLyricMs, computeEffectiveLyricOffsetMs } from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { KaraokeLineRenderer } from '../../lyrics/KaraokeLineRenderer';
import { computeDuetLineAlignments, hexToRgba, type StageModeRendererProps } from './stageModeUtils';

/**
 * Clean-Room Original Mode: `duet_dialogue` (双声对白)
 * Zero 60Hz re-renders — subscribes ONLY to discrete `activeLyricIndex` & `isChorusActive`!
 * Alternates lyrics into warm-left / cool-right luminous liquid-glass dialogue bubbles
 * without cluttered speaker name headers, floating `x-bg` harmonies cleanly at center.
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
  const playing = usePlayerStore((s) => s.playing);
  const trackLyricOffsetMs = usePlayerStore((s) => s.trackLyricOffsetMs);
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
    const effectiveMs = computeEffectiveLyricMs({
      audiblePosSec: clock.getRawMediaTimeSec(),
      lrcOffsetMs: lyrics?.offsetMs,
      audioClipStartMs: lyrics?.audioClipStartMs,
      masterShiftMs: lyrics?.masterShiftMs,
    });
    activeIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startMs <= effectiveMs) activeIdx = i;
      else break;
    }
  }
  const title = overrideTrack?.title || storeTrack?.title || '双声对白';
  const artist = overrideTrack?.artist || storeTrack?.artist || 'Aurune';

  const alignments = computeDuetLineAlignments(lines);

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
          : `radial-gradient(circle at 20% 30%, ${hexToRgba(themeAccent, chorusActive ? 0.24 : 0.13)}, transparent 50%), radial-gradient(circle at 80% 70%, rgba(126, 196, 232, ${chorusActive ? 0.22 : 0.11}), transparent 50%), linear-gradient(180deg, #07090e 0%, #0d111a 100%)`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: surface === 'workbench' ? '20px 24px' : 'clamp(48px, 9vh, 86px) clamp(18px, 6vw, 72px) clamp(72px, 13vh, 128px)',
        pointerEvents: 'none',
        transition: 'background 450ms ease',
      }}
    >
      {showLyrics && (
        <div
          style={{
            width: '100%',
            maxWidth: surface === 'workbench' ? 720 : 1080,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            pointerEvents: surface === 'main' ? 'auto' : 'none',
          }}
        >
          {visibleSlice.length > 0 ? (
            <div
              key={`${windowStart}_${activeIdx}`}
              className={followMotion ? 'mh-duet-follow' : undefined}
              style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%' }}
            >
              {visibleSlice.map((line, relIdx) => {
                const idx = windowStart + relIdx;
                const isActive = idx === activeIdx;
                const align = alignments[idx] ?? (idx % 2 === 0 ? 'left' : 'right');
                const isRight = align === 'right';
                const isCenter = align === 'center';
                const isChorusLine = Boolean(line.isChorus) || (isActive && chorusActive);

                return (
                  <div
                    key={`${line.startMs}_${idx}`}
                    data-align={align}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: isCenter ? 'center' : isRight ? 'flex-end' : 'flex-start',
                      opacity: isActive ? 1 : 0.54,
                      transform: isActive ? 'scale(1.02)' : 'scale(0.96)',
                      transition: 'all 320ms cubic-bezier(0.22, 1, 0.36, 1)',
                    }}
                  >
                    <div
                      className="mh-duet-bubble"
                      style={{
                        // A phone held upright gets wider bubbles, or verses break after two letters
                        maxWidth: `max(${isCenter ? '74%' : '64%'}, min(300px, 94%))`,
                        textAlign: isCenter ? 'center' : isRight ? 'right' : 'left',
                        padding: isActive ? '16px 26px' : '11px 20px',
                        borderRadius: isRight ? '22px 22px 5px 22px' : isCenter ? '999px' : '22px 22px 22px 5px',
                        background: isActive
                          ? isRight
                            ? 'linear-gradient(145deg, rgba(126, 196, 232, 0.24), rgba(14, 24, 38, 0.68))'
                            : `linear-gradient(145deg, ${hexToRgba(themeAccent, 0.26)}, rgba(22, 18, 13, 0.68))`
                          : isRight
                            ? 'linear-gradient(145deg, rgba(126, 196, 232, 0.085), rgba(16, 24, 36, 0.36))'
                            : `linear-gradient(145deg, ${hexToRgba(themeAccent, 0.085)}, rgba(24, 20, 16, 0.36))`,
                        backdropFilter: `blur(${Math.round(14 * (tuning.blur ?? 1))}px) saturate(140%)`,
                        WebkitBackdropFilter: `blur(${Math.round(14 * (tuning.blur ?? 1))}px) saturate(140%)`,
                        border: `1px solid ${
                          isActive
                            ? isRight
                              ? 'rgba(138, 208, 242, 0.6)'
                              : hexToRgba(themeAccent, isChorusLine ? 0.82 : 0.58)
                            : isRight
                              ? 'rgba(138, 208, 242, 0.2)'
                              : hexToRgba(themeAccent, 0.2)
                        }`,
                        boxShadow: isActive
                          ? `0 16px 38px rgba(0,0,0,0.45), 0 0 ${Math.round(24 * (tuning.glow ?? 1))}px ${
                              isRight ? 'rgba(126, 196, 232, 0.26)' : hexToRgba(themeAccent, isChorusLine ? 0.36 : 0.2)
                            }`
                          : 'none',
                        cursor: 'default',
                        color: '#faf7f2',
                      }}
                    >
                      <div
                        style={{
                          fontFamily: 'var(--mh-lyric-font, inherit)',
                          fontSize: isActive ? `min(${baseFontPx}px, 7.4vw)` : `min(${Math.max(15, Math.round(baseFontPx * 0.78))}px, 5.8vw)`,
                          fontWeight: isActive ? 700 : 500,
                          lineHeight: 1.38,
                          textShadow: '0 2px 10px rgba(0, 0, 0, 0.88)',
                        }}
                      >
                        {isActive && !overrideLyrics ? (
                          <KaraokeLineRenderer
                            line={line}
                            active={true}
                            playing={playing}
                            clock={clock}
                            offsetMs={computeEffectiveLyricOffsetMs(
                              storeLyrics,
                              (visual.lyricOffsetMs ?? 0) + trackLyricOffsetMs
                            )}
                            getEffectiveMs={
                              surface === 'video_export'
                                ? () =>
                                    computeEffectiveLyricMs({
                                      audiblePosSec: clock.getRawMediaTimeSec(),
                                      lrcOffsetMs: storeLyrics?.offsetMs,
                                      audioClipStartMs: storeLyrics?.audioClipStartMs,
                                      masterShiftMs: storeLyrics?.masterShiftMs,
                                    })
                                : undefined
                            }
                            accentColor={isRight ? '#8ad0f2' : themeAccent}
                          />
                        ) : (
                          line.text
                        )}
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
                            fontFamily: 'var(--mh-lyric-font, inherit)',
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
            <div style={{ textAlign: 'center', color: '#f5f2ea', fontFamily: 'var(--mh-lyric-font, inherit)' }}>
              <div style={{ fontSize: 32, fontWeight: 700 }}>{title}</div>
              <div style={{ fontSize: 15, opacity: 0.78, marginTop: 8 }}>{artist}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
