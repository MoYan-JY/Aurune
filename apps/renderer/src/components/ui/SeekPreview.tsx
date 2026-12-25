// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { usePlayerStore } from '../../stores/usePlayerStore';

const clock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Time and lyric line under the pointer on the seek bar. Follows the pointer without React renders.
 * `barRef` is the element around the slider; the tip lives on the page, since the glass bar clips what sticks out.
 */
export const SeekPreview: React.FC<{ barRef: React.RefObject<HTMLElement | null> }> = ({ barRef }) => {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const tip = ref.current;
    const bar = barRef.current;
    if (!tip || !bar) return;
    const [time, line] = Array.from(tip.children) as HTMLElement[];
    const move = (e: PointerEvent) => {
      const { durationSec, lyrics } = usePlayerStore.getState();
      if (e.pointerType === 'touch' || durationSec <= 0) return;
      const box = bar.getBoundingClientRect();
      const at = Math.max(0, Math.min(1, (e.clientX - box.left) / Math.max(1, box.width)));
      const sec = at * durationSec;
      time.textContent = clock(sec);
      const words = lyrics?.lines.filter((l) => l.startMs <= sec * 1000).pop()?.text.trim() ?? '';
      line.textContent = words;
      line.hidden = !words;
      const half = tip.offsetWidth / 2;
      tip.style.left = `${box.left + Math.max(half, Math.min(box.width - half, at * box.width))}px`;
      tip.style.top = `${box.top - 14}px`;
      tip.classList.add('is-shown');
    };
    const leave = () => tip.classList.remove('is-shown');
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerleave', leave);
    return () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerleave', leave);
    };
  }, [barRef]);

  return createPortal(
    <div ref={ref} className="mh-seek-tip" aria-hidden="true">
      <b />
      <span />
    </div>,
    document.body
  );
};
