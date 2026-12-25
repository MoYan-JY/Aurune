// SPDX-License-Identifier: GPL-3.0-only

import { useEffect, useRef, useState } from 'react';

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

/**
 * Presence for overlays that are open while a value is set: hands back the last value during the exit
 * animation, so the content does not vanish before the overlay does.
 */
export function useRetainedPresence<T>(
  value: T | null | undefined,
  exitDurationMs = 175
): { value: T | null; isExiting: boolean } {
  const { shouldRender, isExiting } = useAnimatedPresence(value != null, exitDurationMs);
  const lastRef = useRef<T | null>(value ?? null);
  if (value != null) lastRef.current = value;
  return { value: value ?? (shouldRender ? lastRef.current : null), isExiting: value == null && isExiting };
}
