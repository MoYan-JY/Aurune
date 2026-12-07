// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import { useEffect, useState } from 'react';

/**
 * Unified two-stage mount/unmount presence hook for drawers, modals, and popovers.
 * Ensures closing animations play smoothly (zero instant-pop disappearances) while respecting
 * `prefers-reduced-motion: reduce`.
 */
export function useAnimatedPresence(
  open: boolean,
  exitDurationMs = 190
): { shouldRender: boolean; isExiting: boolean } {
  const [shouldRender, setShouldRender] = useState(open);
  const [isExiting, setIsExiting] = useState(false);

  useEffect(() => {
    if (open) {
      setShouldRender(true);
      setIsExiting(false);
      return;
    }
    if (!shouldRender) return;

    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduced || exitDurationMs <= 0) {
      setIsExiting(false);
      setShouldRender(false);
      return;
    }

    setIsExiting(true);
    const timer = window.setTimeout(() => {
      setIsExiting(false);
      setShouldRender(false);
    }, exitDurationMs);
    return () => window.clearTimeout(timer);
  }, [open, shouldRender, exitDurationMs]);

  return { shouldRender, isExiting };
}
