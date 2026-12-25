// SPDX-License-Identifier: GPL-3.0-only

import { useLayoutEffect, useRef, type MutableRefObject } from 'react';

const MAX_ROWS = 400;

/**
 * When a list changes its order or loses a row, the rows glide to their new places instead of jumping.
 * `rows` is indexed like `keys`. Set the returned ref to true to let one change through without motion.
 */
export function useFlipRows(
  rows: MutableRefObject<Array<HTMLElement | null>>,
  keys: string[],
  shown: boolean
): MutableRefObject<boolean> {
  const skip = useRef(false);
  const tops = useRef(new Map<string, number>());

  useLayoutEffect(() => {
    const before = tops.current;
    const now = new Map<string, number>();
    if (keys.length <= MAX_ROWS) {
      keys.forEach((key, i) => {
        const el = rows.current[i];
        if (el) now.set(key, el.offsetTop);
      });
    }
    tops.current = now;
    if (skip.current || before.size === 0) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    keys.forEach((key, i) => {
      const was = before.get(key);
      const is = now.get(key);
      const el = rows.current[i];
      if (is === undefined || !el || typeof el.animate !== 'function') return;
      const ease = 'cubic-bezier(0.22, 1, 0.36, 1)';
      if (was === undefined) {
        el.animate([{ opacity: 0, translate: '18px 0' }, { opacity: 1, translate: '0 0' }], { duration: 280, easing: ease });
      } else if (Math.abs(was - is) > 1) {
        el.animate([{ translate: `0 ${was - is}px` }, { translate: '0 0' }], { duration: 300, easing: ease });
      }
    });
  }, [keys, rows, shown]);

  return skip;
}
