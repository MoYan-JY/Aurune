// SPDX-License-Identifier: GPL-3.0-only

import { useEffect, useState } from 'react';
import { PlaybackClock } from './playbackClock';

/** 试看用的独立时钟：自己循环走一段固定时长，与正在播放的歌无关 */
export function useLoopClock(durationSec: number, running: boolean): PlaybackClock {
  const [clock] = useState(() => new PlaybackClock());

  useEffect(() => {
    if (!running) {
      clock.update(clock.getTimeSec(), durationSec, false, true);
      return;
    }
    let raf = 0;
    let position = Math.min(clock.getTimeSec(), durationSec);
    let last = performance.now();
    clock.update(position, durationSec, true, true);
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      // 标签页切走再回来时只走一小步，不跳段
      position += Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const wrapped = position >= durationSec;
      if (wrapped) position = 0;
      clock.update(position, durationSec, true, wrapped);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [clock, durationSec, running]);

  return clock;
}
