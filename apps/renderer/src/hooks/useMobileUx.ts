// SPDX-License-Identifier: GPL-3.0-only

import { useEffect, useState } from 'react';
import { usePlayerStore } from '../stores/usePlayerStore';

/**
 * Aurune Android UI Polish helpers (portrait phone interaction layer).
 *
 * - `useMediaQuery` / `useIsAndroidPhonePortrait`: reactive layout switches (zero impact on Desktop / Web).
 * - `tapHaptic`: throttled light haptic tick through the native AuruneSystem Capacitor plugin.
 * - `useAndroidSheetSwipeDismiss`: drag a bottom sheet down by its grab-handle zone to dismiss it.
 */

export const PHONE_PORTRAIT_QUERY = '(max-width: 768px) and (orientation: portrait)';

export function isAndroidDomRuntime(): boolean {
  if (typeof document === 'undefined') return false;
  const ds = document.documentElement?.dataset;
  return ds?.auruneRuntime === 'android' || ds?.runtime === 'android';
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [query]);
  return matches;
}

/** True only for the Android app running on a portrait phone-sized viewport. */
export function useIsAndroidPhonePortrait(): boolean {
  return useAndroidCompactPhoneMode() === 'portrait';
}

export const PHONE_LANDSCAPE_QUERY = '(max-height: 540px) and (orientation: landscape)';
export const WEB_PHONE_LANDSCAPE_QUERY = '(max-height: 540px) and (orientation: landscape) and (pointer: coarse)';

/**
 * Android phone compact layout mode: 'portrait' (≤768px wide), 'landscape' (≤540px tall),
 * or null for tablets / desktop / web.
 */
export function useAndroidCompactPhoneMode(): 'portrait' | 'landscape' | null {
  const portraitPhone = useMediaQuery(PHONE_PORTRAIT_QUERY);
  const landscapePhone = useMediaQuery(PHONE_LANDSCAPE_QUERY);
  const [isAndroid, setIsAndroid] = useState<boolean>(() => isAndroidDomRuntime());
  useEffect(() => {
    if (isAndroid) return;
    // data-runtime is stamped synchronously by initBridge, data-aurune-runtime slightly later by App.
    const id = window.setTimeout(() => setIsAndroid(isAndroidDomRuntime()), 0);
    return () => window.clearTimeout(id);
  }, [isAndroid]);
  if (!isAndroid) return null;
  if (portraitPhone) return 'portrait';
  if (landscapePhone) return 'landscape';
  return null;
}

/**
 * Unified compact phone mode across Android phones AND Mobile Web portrait/touch-landscape phones.
 * Always returns null on Windows/macOS Desktop, Web Desktop, and Tablets.
 */
export function useCompactPhoneMode(): 'portrait' | 'landscape' | null {
  const androidMode = useAndroidCompactPhoneMode();
  const portraitPhone = useMediaQuery(PHONE_PORTRAIT_QUERY);
  const webLandscapePhone = useMediaQuery(WEB_PHONE_LANDSCAPE_QUERY);
  if (androidMode !== null) return androidMode;
  if (portraitPhone) return 'portrait';
  if (webLandscapePhone) return 'landscape';
  return null;
}

type HapticStyle = 'light' | 'medium' | 'heavy' | 'tick';
let lastHapticAt = 0;

/** Fire a subtle native haptic tick (Android only, throttled to avoid buzzing on rapid taps). */
export function tapHaptic(style: HapticStyle = 'light'): void {
  if (!isAndroidDomRuntime()) return;
  const now = Date.now();
  if (now - lastHapticAt < 45) return;
  lastHapticAt = now;
  try {
    const cap = (window as unknown as {
      Capacitor?: { Plugins?: { AuruneSystem?: { hapticFeedback?: (o: { style: HapticStyle }) => Promise<void> } } };
    }).Capacitor;
    void cap?.Plugins?.AuruneSystem?.hapticFeedback?.({ style })?.catch?.(() => undefined);
  } catch {
    /* haptics are best-effort */
  }
}

const SHEET_CLOSERS: Array<[string, () => void]> = [
  ['[data-testid="scene-panel"]', () => usePlayerStore.getState().setScenePanelOpen(false)],
  ['[data-testid="me-panel"]', () => usePlayerStore.getState().setMePanelOpen(false)],
  ['[data-testid="queue-drawer"]', () => usePlayerStore.getState().setQueueOpen(false)],
  ['[data-testid="ai-copilot-drawer"]', () => usePlayerStore.getState().setAiDrawerOpen(false)],
  ['[data-testid="stem-mixer-popover"]', () => usePlayerStore.getState().setStemPopoverOpen(false)],
  ['[data-testid="soundscape-popover"]', () => usePlayerStore.getState().setSoundscapePopoverOpen(false)],
  ['[data-testid="immersive-audio-popover"]', () => usePlayerStore.getState().setImmersivePopoverOpen(false)],
];
const SHEET_SELECTOR = SHEET_CLOSERS.map(([sel]) => sel).join(', ');
const HANDLE_ZONE_PX = 64;
const DISMISS_DISTANCE_PX = 110;
const DISMISS_VELOCITY = 0.65; // px per ms

/**
 * Native-feeling "pull down to dismiss" for every portrait bottom sheet on Android.
 * Only gestures that start inside the top grab-handle/header zone are captured, so inner
 * scroll areas, sliders and buttons keep working exactly as before. Uses the individual CSS
 * `translate` property so it never fights the `transform: none !important` mobile sheet rules.
 */
export function useAndroidSheetSwipeDismiss(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return;
    const portraitMq = window.matchMedia(PHONE_PORTRAIT_QUERY);
    const landscapeMq = window.matchMedia(PHONE_LANDSCAPE_QUERY);

    let sheet: HTMLElement | null = null;
    let close: (() => void) | null = null;
    // 'y' = portrait bottom sheet (drag down), 'x' = landscape side sheet (drag right)
    let axis: 'x' | 'y' = 'y';
    let startY = 0;
    let startX = 0;
    let lastPos = 0;
    let lastT = 0;
    let velocity = 0;
    let dragging = false;

    const reset = (el: HTMLElement) => {
      el.style.removeProperty('translate');
      el.style.removeProperty('transition');
      el.removeAttribute('data-sheet-dragging');
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const portrait = portraitMq.matches;
      const landscape = !portrait && landscapeMq.matches;
      if (!portrait && !landscape) return;
      const target = e.target as HTMLElement | null;
      if (!target || target.closest('input, textarea, select, [contenteditable="true"], [role="slider"]')) return;
      const found = target.closest<HTMLElement>(SHEET_SELECTOR);
      if (!found) return;
      // Landscape Settings is a centred dialog, not a side sheet
      if (landscape && found.matches('[data-testid="scene-panel"]')) return;
      const rect = found.getBoundingClientRect();
      const t = e.touches[0];
      if (t.clientY - rect.top > HANDLE_ZONE_PX) return;
      // Never hijack downward pull when an inner scrollable region has scrolled down (user is scrolling back up!)
      let cursor: HTMLElement | null = target;
      while (cursor && cursor !== found) {
        if (cursor.scrollTop > 2) return;
        cursor = cursor.parentElement;
      }
      const entry = SHEET_CLOSERS.find(([sel]) => found.matches(sel));
      if (!entry) return;
      sheet = found;
      close = entry[1];
      axis = landscape ? 'x' : 'y';
      startY = t.clientY;
      startX = t.clientX;
      lastPos = axis === 'y' ? t.clientY : t.clientX;
      lastT = performance.now();
      velocity = 0;
      dragging = false;
    };

    const onMove = (e: TouchEvent) => {
      if (!sheet) return;
      const t = e.touches[0];
      if (!t) return;
      const dy = t.clientY - startY;
      const dx = t.clientX - startX;
      const main = axis === 'y' ? dy : dx;
      const cross = axis === 'y' ? dx : dy;
      if (!dragging) {
        if (Math.abs(main) < 8 && Math.abs(cross) < 8) return;
        if (main <= 0 || Math.abs(cross) > Math.abs(main)) {
          sheet = null;
          return;
        }
        dragging = true;
        sheet.setAttribute('data-sheet-dragging', 'true');
        sheet.style.setProperty('transition', 'none');
      }
      const pos = axis === 'y' ? t.clientY : t.clientX;
      const now = performance.now();
      const dt = Math.max(1, now - lastT);
      velocity = (pos - lastPos) / dt;
      lastPos = pos;
      lastT = now;
      const offset = Math.round(Math.max(0, main));
      sheet.style.setProperty('translate', axis === 'y' ? `0 ${offset}px` : `${offset}px 0`);
      if (e.cancelable) e.preventDefault();
    };

    const onEnd = () => {
      const el = sheet;
      const closeFn = close;
      sheet = null;
      close = null;
      if (!el) return;
      if (!dragging) return;
      dragging = false;
      const moved = lastPos - (axis === 'y' ? startY : startX);
      if (moved > DISMISS_DISTANCE_PX || (velocity > DISMISS_VELOCITY && moved > 24)) {
        tapHaptic('light');
        el.style.setProperty('transition', 'translate 200ms cubic-bezier(0.32, 0.72, 0, 1), opacity 200ms ease');
        el.style.setProperty('translate', axis === 'y' ? '0 100%' : '110% 0');
        window.setTimeout(() => {
          closeFn?.();
          window.setTimeout(() => reset(el), 260);
        }, 170);
      } else {
        el.style.setProperty('transition', 'translate 260ms cubic-bezier(0.22, 1.2, 0.36, 1)');
        el.style.setProperty('translate', '0 0');
        window.setTimeout(() => reset(el), 280);
      }
    };

    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd, { passive: true });
    document.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onEnd);
    };
  }, [enabled]);
}

/** Smoothly scroll every scrolled container inside the active page back to the top. */
export function scrollActivePageToTop(): boolean {
  if (typeof document === 'undefined') return false;
  const main = document.querySelector('.mh-app-shell main');
  if (!main) return false;
  let scrolled = false;
  const nodes = [main, ...Array.from(main.querySelectorAll<HTMLElement>('*'))];
  for (const el of nodes) {
    if (el.scrollTop > 4 && el.scrollHeight > el.clientHeight) {
      el.scrollTo({ top: 0, behavior: 'smooth' });
      scrolled = true;
    }
  }
  return scrolled;
}
