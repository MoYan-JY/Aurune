// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { computeEffectiveLyricMs } from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { computeLineCharFloat } from '../core/lyricTokenEngine';
import { hexToRgba, type StageModeRendererProps } from './stageModeUtils';

/**
 * Clean-Room Original Mode: `minimal_still` (静谧极简 · 画廊唱片台 + 逐字跃动)
 * Zero-WebGL gallery editorial stage designed for BOTH aesthetic delight & zero-GPU efficiency:
 * - Prominent large rounded-sleeve album artwork (clamp 156–220px) with a peeking vinyl disc that
 *   rotates slowly ONLY while playing and freezes cleanly the instant music pauses
 * - True character-by-character spring pop ("一个字一个字地往外蹦") driven strictly by real vocal-onset
 *   `computeLineCharFloat`, never revealing whole multi-char chunks at once!
 */
export const MinimalStillMode: React.FC<StageModeRendererProps> = ({
  showLyrics,
  transparentBg = false,
  themeAccent,
  coverImageUrl,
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
  const storeCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const playing = usePlayerStore((s) => s.playing);
  const visual = usePlayerStore((s) => s.settings.visual);
  const trackLyricOffsetMs = usePlayerStore((s) => s.trackLyricOffsetMs);

  const [simIdx, setSimIdx] = useState(0);
  const [litChars, setLitChars] = useState<number>(0);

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
  const activeLine = activeIdx >= 0 && lines[activeIdx] ? lines[activeIdx] : null;
  const prevLine = activeIdx > 0 && lines[activeIdx - 1] ? lines[activeIdx - 1] : null;
  const nextLine = activeIdx + 1 >= 0 && activeIdx + 1 < lines.length ? lines[activeIdx + 1] : null;

  // Crisp single-character vocal pop cadence driven by Acoustic Ear-Time Clock (rAF while playing, 0Hz frozen when paused)
  useEffect(() => {
    if (!activeLine || surface === 'video_export' || overrideLyrics) {
      setLitChars(999);
      return;
    }
    let rafId = 0;
    const updateCharCount = () => {
      const effectiveMs = computeEffectiveLyricMs({
        audiblePosSec: clock.getAudibleTimeSec(),
        lrcOffsetMs: lyrics?.offsetMs,
        audioClipStartMs: lyrics?.audioClipStartMs,
        masterShiftMs: lyrics?.masterShiftMs,
        userOffsetMs: (visual.lyricOffsetMs ?? 0) + (trackLyricOffsetMs ?? 0),
      });
      const charFloat = computeLineCharFloat(activeLine, effectiveMs);
      const total = Array.from(activeLine.text).length;
      const count = Math.max(0, Math.min(total, Math.ceil(charFloat)));
      setLitChars((prev) => (prev === count ? prev : count));
    };
    updateCharCount();
    if (!playing) return;
    const tick = () => {
      updateCharCount();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    activeLine,
    clock,
    lyrics?.audioClipStartMs,
    lyrics?.masterShiftMs,
    lyrics?.offsetMs,
    overrideLyrics,
    playing,
    surface,
    trackLyricOffsetMs,
    visual.lyricOffsetMs,
  ]);

  const title = overrideTrack?.title || storeTrack?.title || '静谧极简';
  const artist = overrideTrack?.artist || storeTrack?.artist || 'Aurune';
  const resolvedCover = coverImageUrl || storeCoverUrl || '';
  const mainPx = Math.round(Math.max(28, Math.min(126, (visual.lyricSize || 62) * 1.06 * (tuning.fontScale ?? 1))));
  const activeText = activeLine?.text || title;
  const activeChars = Array.from(activeText);
  const lineKey = `${activeIdx}|${activeText}`;
  const isCompactWorkbench = surface === 'workbench';

  return (
    <div
      data-testid={surface === 'main' ? 'startide-3d-stage' : `stage-surface-${surface}`}
      data-surface={surface}
      data-preset="minimal_still"
      data-zero-gpu="true"
      data-chorus={chorusActive ? 'true' : 'false'}
      style={{
        position: 'absolute',
        inset: 0,
        background: transparentBg
          ? 'transparent'
          : `radial-gradient(ellipse 78% 66% at 50% 42%, ${hexToRgba(themeAccent, chorusActive ? 0.24 : 0.13)}, #0a0b10 62%, #050609 100%)`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: isCompactWorkbench ? '24px 32px' : '0 64px 56px',
        pointerEvents: 'none',
      }}
    >
      {showLyrics && (
        <div
          style={{
            width: '100%',
            maxWidth: 1060,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: isCompactWorkbench ? 14 : 24,
          }}
        >
          {/* Innovative Gallery Vinyl-Sleeve Showcase Card (enlarged cover + peeking vinyl disc!) */}
          {!isCompactWorkbench && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 28,
                padding: '14px 26px 14px 16px',
                borderRadius: 24,
                background: `linear-gradient(135deg, rgba(255,255,255,0.06), rgba(14,16,22,0.55))`,
                border: `1px solid ${hexToRgba(themeAccent, 0.26)}`,
                boxShadow: `0 18px 48px rgba(0, 0, 0, 0.45), 0 0 42px ${hexToRgba(themeAccent, chorusActive ? 0.18 : 0.08)}`,
              }}
            >
              {/* Cover Art + Peeking Spinning Vinyl Record (freezes cleanly on pause!) */}
              <div
                style={{
                  position: 'relative',
                  width: 'clamp(144px, 21vh, 204px)',
                  height: 'clamp(144px, 21vh, 204px)',
                  marginRight: 36,
                  flexShrink: 0,
                }}
              >
                <div
                  className={playing ? 'mh-minimal-vinyl-spin' : 'mh-minimal-vinyl-spin is-paused'}
                  style={{
                    position: 'absolute',
                    top: '4%',
                    right: '-24%',
                    width: '92%',
                    height: '92%',
                    borderRadius: '50%',
                    background: `repeating-radial-gradient(circle at center, #111318 0px, #111318 4px, #1d2028 5px, #111318 7px)`,
                    border: `1px solid ${hexToRgba(themeAccent, 0.32)}`,
                    boxShadow: '0 8px 24px rgba(0,0,0,0.55)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <div
                    style={{
                      width: '34%',
                      height: '34%',
                      borderRadius: '50%',
                      background: hexToRgba(themeAccent, 0.85),
                      border: '3px solid #121318',
                    }}
                  />
                </div>

                {resolvedCover ? (
                  <img
                    src={resolvedCover}
                    alt=""
                    style={{
                      position: 'relative',
                      zIndex: 2,
                      width: '100%',
                      height: '100%',
                      borderRadius: 16,
                      objectFit: 'cover',
                      border: `1px solid ${hexToRgba(themeAccent, 0.42)}`,
                      boxShadow: '0 14px 32px rgba(0, 0, 0, 0.56)',
                    }}
                  />
                ) : (
                  <div
                    style={{
                      position: 'relative',
                      zIndex: 2,
                      width: '100%',
                      height: '100%',
                      borderRadius: 16,
                      background: `linear-gradient(135deg, ${hexToRgba(themeAccent, 0.35)}, #151822)`,
                      border: `1px solid ${hexToRgba(themeAccent, 0.38)}`,
                    }}
                  />
                )}
              </div>

              {/* Editorial Track Plaque + Live Mini Spectrum Indicator */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, textAlign: 'left', maxWidth: 320 }}>
                <div
                  style={{
                    fontSize: 10.5,
                    letterSpacing: 2.2,
                    textTransform: 'uppercase',
                    color: hexToRgba(themeAccent, 0.85),
                    fontWeight: 600,
                  }}
                >
                  AURUNE EDITION · {playing ? 'NOW PLAYING' : 'PAUSED'}
                </div>
                <div
                  style={{
                    fontSize: 22,
                    fontWeight: 700,
                    color: '#fffcf5',
                    lineHeight: 1.25,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {title}
                </div>
                <div
                  style={{
                    fontSize: 13.5,
                    color: 'rgba(226, 230, 240, 0.68)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {artist}
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 14, marginTop: 4 }}>
                  {[0.55, 0.92, 0.68, 1.0, 0.48].map((hRatio, idx) => (
                    <span
                      key={idx}
                      className={playing ? 'mh-minimal-eq-bar' : 'mh-minimal-eq-bar is-paused'}
                      style={{
                        width: 3,
                        height: `${Math.round(hRatio * 14)}px`,
                        borderRadius: 999,
                        background: themeAccent,
                        animationDelay: `${idx * 120}ms`,
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Lyric Stage: Previous -> True Per-Character Popping Active Line -> Translation / Next */}
          <div
            style={{
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 12,
              width: '100%',
            }}
          >
            {prevLine && (
              <div
                style={{
                  fontFamily: 'var(--mh-lyric-font, inherit)',
                  fontSize: Math.max(15, Math.round(mainPx * 0.29)),
                  color: 'rgba(216, 222, 234, 0.34)',
                }}
              >
                {prevLine.text}
              </div>
            )}

            {visual.showRomaji && activeLine?.romaji && (
              <div
                style={{
                  fontFamily: 'var(--mh-lyric-font, inherit)',
                  fontSize: 13,
                  letterSpacing: 1.1,
                  color: hexToRgba(themeAccent, 0.8),
                }}
              >
                {activeLine.romaji}
              </div>
            )}

            <div
              key={lineKey}
              style={{
                fontFamily: 'var(--mh-lyric-font, inherit)',
                fontSize: mainPx,
                fontWeight: 700,
                lineHeight: 1.38,
                letterSpacing: 1.5,
                color: '#faf8f4',
                textShadow: '0 3px 16px rgba(0, 0, 0, 0.82)',
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'center',
              }}
            >
              {activeLine && !overrideLyrics && surface !== 'video_export'
                ? activeChars.map((ch, idx) => {
                    const isRevealed = idx < litChars;
                    const isPoppingNow = idx === litChars - 1;
                    return (
                      <span
                        key={`${lineKey}-${idx}`}
                        className={isRevealed ? 'mh-char-pop-in' : undefined}
                        style={{
                          display: 'inline-block',
                          whiteSpace: 'pre',
                          color: isPoppingNow
                            ? '#ffffff'
                            : isRevealed
                              ? '#fff8e8'
                              : 'rgba(220, 226, 238, 0.24)',
                          textShadow: isPoppingNow
                            ? `0 0 18px ${hexToRgba(themeAccent, 0.85)}, 0 3px 14px rgba(0,0,0,0.88)`
                            : '0 3px 14px rgba(0,0,0,0.82)',
                          transform: isRevealed ? undefined : 'translateY(6px) scale(0.92)',
                          opacity: isRevealed ? 1 : 0.34,
                        }}
                      >
                        {ch}
                      </span>
                    );
                  })
                : activeText}
            </div>

            {visual.showTranslation && activeLine?.translation && (
              <div
                style={{
                  fontFamily: 'var(--mh-lyric-font, inherit)',
                  fontSize: Math.max(16, Math.round(mainPx * 0.36)),
                  color: 'rgba(240, 242, 248, 0.88)',
                  textShadow: '0 2px 10px rgba(0, 0, 0, 0.85)',
                }}
              >
                {activeLine.translation}
              </div>
            )}

            {visual.showNextLine && nextLine && (
              <div
                style={{
                  fontFamily: 'var(--mh-lyric-font, inherit)',
                  fontSize: Math.max(15, Math.round(mainPx * 0.29)),
                  color: 'rgba(210, 218, 232, 0.48)',
                  marginTop: 4,
                }}
              >
                {nextLine.text}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
