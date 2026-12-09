// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useMemo, useRef } from 'react';
import { playbackClock, type PlaybackClock } from '../audio/playbackClock';
import {
  computeLineTimingRev,
  evaluateCanonicalLine,
  splitGraphemes,
  type TokenizableLyricLine,
} from '../stage/core/lyricTokenEngine';

export interface KaraokeLineRendererProps {
  line: TokenizableLyricLine | null | undefined;
  fallbackText?: string;
  active?: boolean;
  playing?: boolean;
  clock?: PlaybackClock;
  /** Combined offset in ms (`lyrics.offsetMs + visual.lyricOffsetMs + trackLyricOffsetMs`). */
  offsetMs?: number;
  /**
   * Optional custom clock supplier returning effective line time in ms.
   * Used by standalone Desktop Lyrics overlay (`anchorAudibleMs + (Date.now() - anchorEpochMs) * rate`)
   * and deterministic Video Export.
   */
  getEffectiveMs?: () => number;
  accentColor?: string;
  unsungColor?: string;
  sungColor?: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * 120Hz rAF-driven DOM Verbatim Karaoke Renderer (Zero 60Hz React setState):
 * - Splits text into indivisible Unicode graphemes (CJK / English / Emoji safe)
 * - Drives each character's left-to-right golden ink sweep & micro-lift directly
 *   from `CanonicalCharTimeline` (`evaluateCanonicalLine`) at native display refresh rate.
 */
export const KaraokeLineRenderer: React.FC<KaraokeLineRendererProps> = ({
  line,
  fallbackText = '',
  active = true,
  playing = true,
  clock = playbackClock,
  offsetMs = 0,
  getEffectiveMs,
  accentColor = 'var(--mh-accent, #e6c37a)',
  unsungColor = 'rgba(244, 240, 232, 0.42)',
  sungColor = '#fffaf0',
  className,
  style,
}) => {
  const displayText = (line?.text || fallbackText || '').trim();
  const graphemes = useMemo(() => splitGraphemes(displayText), [displayText]);
  const timingRev = computeLineTimingRev(line);
  const spanRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const getEffectiveMsRef = useRef(getEffectiveMs);
  getEffectiveMsRef.current = getEffectiveMs;

  useEffect(() => {
    spanRefs.current.length = graphemes.length;
  }, [graphemes.length]);

  useEffect(() => {
    if (!active || graphemes.length === 0) return;

    let rafId = 0;

    const paint = () => {
      const effectiveMs = getEffectiveMsRef.current
        ? getEffectiveMsRef.current()
        : clock.getAudibleTimeSec() * 1000 - offsetMs;

      const canonical = evaluateCanonicalLine(line, effectiveMs, displayText);
      const states = canonical.chars;

      for (let i = 0; i < graphemes.length; i++) {
        const el = spanRefs.current[i];
        if (!el) continue;
        const cs = states[i];
        const p = cs ? cs.progress01 : 0;
        const onset = cs ? cs.onsetPulse01 : 0;

        if (p >= 0.995) {
          el.style.backgroundImage = 'none';
          el.style.webkitBackgroundClip = '';
          el.style.backgroundClip = '';
          el.style.color = sungColor;
          el.style.transform = onset > 0.02 ? `translateY(${(-onset * 2.2).toFixed(2)}px)` : '';
          el.style.filter = `drop-shadow(0 0 8px ${accentColor})`;
        } else if (p <= 0.005) {
          el.style.backgroundImage = 'none';
          el.style.webkitBackgroundClip = '';
          el.style.backgroundClip = '';
          el.style.color = unsungColor;
          el.style.transform = '';
          el.style.filter = '';
        } else {
          const pct = (p * 100).toFixed(1);
          el.style.backgroundImage = `linear-gradient(90deg, ${accentColor} 0%, ${sungColor} ${pct}%, ${unsungColor} ${pct}%, ${unsungColor} 100%)`;
          el.style.webkitBackgroundClip = 'text';
          el.style.backgroundClip = 'text';
          el.style.color = 'transparent';
          const lift = -(0.8 + onset * 2.6);
          el.style.transform = `translateY(${lift.toFixed(2)}px)`;
          el.style.filter = `drop-shadow(0 0 ${(6 + onset * 8).toFixed(1)}px ${accentColor})`;
        }
      }
    };

    paint();
    if (!playing) return;

    const loop = () => {
      paint();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [
    active,
    playing,
    line,
    displayText,
    timingRev,
    offsetMs,
    clock,
    accentColor,
    unsungColor,
    sungColor,
    graphemes.length,
  ]);

  if (!displayText) return null;

  if (!active) {
    return (
      <span className={className} style={style}>
        {displayText}
      </span>
    );
  }

  return (
    <span
      className={className}
      data-karaoke-rev={timingRev}
      style={{
        display: 'inline',
        ...style,
      }}
    >
      {graphemes.map((ch, idx) => (
        <span
          key={`${idx}_${ch}`}
          ref={(node) => {
            spanRefs.current[idx] = node;
          }}
          style={{
            display: ch === ' ' ? 'inline' : 'inline-block',
            whiteSpace: 'pre',
            willChange: 'transform',
            transition: 'none',
          }}
        >
          {ch}
        </span>
      ))}
    </span>
  );
};
