// SPDX-License-Identifier: GPL-3.0-only
// Pure zero-dependency deterministic visual & state model for Android Immersive Stage Micro HUD.

export const MICRO_HUD_RING_SIZE_PX = 14.5;
export const MICRO_HUD_RING_RADIUS = 5.1;
export const MICRO_HUD_RING_STROKE_WIDTH = 1.0;
export const MICRO_HUD_RING_CIRCUMFERENCE = 2 * Math.PI * MICRO_HUD_RING_RADIUS; // ≈ 32.0442
export const MICRO_HUD_DEFAULT_OPACITY = 0.46;
export const MICRO_HUD_LOW_BATTERY_OPACITY = 0.68;
export const MICRO_HUD_CLOCK_FONT_SIZE_PX = 11.5;
export const MICRO_HUD_BOLT_WIDTH_PX = 5.5;
export const MICRO_HUD_BOLT_HEIGHT_PX = 8;

export interface MicroHudBatteryVisuals {
  batteryPercent: number;
  isCharging: boolean;
  isLowBatteryAlert: boolean;
  dashArray: number;
  dashOffset: number;
  numberFontSize: number;
  clockOpacity: number;
  batteryGroupOpacity: number;
  clockFill: string;
  trackStroke: string;
  ringStroke: string;
  textFill: string;
  boltFill: string;
}

/**
 * Pure deterministic visual model for the 12dp / 46% top-corner Android immersive micro HUD.
 * - Default opacity strictly 0.46 (soft ambient presence, never distracting while reading lyrics).
 * - Low battery (<= 15% and NOT charging) elevates battery group gently to 0.68 coral red (#ff7b72).
 * - Light paper stage surface switches to deep ink (#1b1920) & warm dark amber (#9a6810) while preserving 0.46 opacity.
 * - Ring integer font auto-scales from 5.1 (0..99) to 4.2 (100) so 3 digits never clip against the 12dp circle wall.
 */
export function computeMicroHudBatteryVisuals(input: {
  batteryPercent: number;
  isCharging: boolean;
  isLightStageSurface: boolean;
}): MicroHudBatteryVisuals {
  const pct = Math.max(
    0,
    Math.min(100, Math.round(Number.isFinite(input.batteryPercent) ? input.batteryPercent : 100))
  );
  const isCharging = Boolean(input.isCharging);
  const isLight = Boolean(input.isLightStageSurface);
  const isLowBatteryAlert = pct <= 15 && !isCharging;

  const dashArray = MICRO_HUD_RING_CIRCUMFERENCE;
  const dashOffset = MICRO_HUD_RING_CIRCUMFERENCE * (1 - pct / 100);
  const numberFontSize = pct >= 100 ? 4.3 : 5.25;

  const clockFill = isLight ? '#1b1920' : '#fffcf4';
  const trackStroke = isLight ? 'rgba(26, 24, 30, 0.20)' : 'rgba(255, 255, 255, 0.24)';

  let ringStroke: string;
  let textFill: string;
  let boltFill: string;
  if (isLowBatteryAlert) {
    ringStroke = '#ff7b72';
    textFill = '#ff7b72';
    boltFill = '#ff7b72';
  } else if (isLight) {
    ringStroke = isCharging ? '#9a6810' : '#1b1920';
    textFill = '#1b1920';
    boltFill = '#9a6810';
  } else {
    ringStroke = isCharging ? '#ffd670' : '#f6e4bc';
    textFill = '#fffcf4';
    boltFill = '#ffd670';
  }

  return {
    batteryPercent: pct,
    isCharging,
    isLowBatteryAlert,
    dashArray,
    dashOffset,
    numberFontSize,
    clockOpacity: MICRO_HUD_DEFAULT_OPACITY,
    batteryGroupOpacity: isLowBatteryAlert ? MICRO_HUD_LOW_BATTERY_OPACITY : MICRO_HUD_DEFAULT_OPACITY,
    clockFill,
    trackStroke,
    ringStroke,
    textFill,
    boltFill,
  };
}

/** Formats local wall-clock time as strict 24-hour `HH:mm`. */
export function formatMicroHudClock(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Computes the unified Android immersive stage state across all Android form factors
 * (portrait phone, landscape phone, foldable, tablet), guaranteeing zero ghosting with OS bars
 * and synchronized bottom navigation hiding.
 */
export function resolveAndroidImmersiveStageState(input: {
  isAndroid: boolean;
  page: 'home' | 'library' | 'stage';
  effectiveChromeVisible: boolean;
  hasBlockingOverlay: boolean;
  windowFullscreen?: boolean;
}): {
  isAndroidImmersiveStage: boolean;
  wantSystemImmersive: boolean;
  showMicroHud: boolean;
  hideMobileBottomNav: boolean;
} {
  const isAndroidImmersiveStage =
    Boolean(input.isAndroid) &&
    input.page === 'stage' &&
    !input.effectiveChromeVisible &&
    !input.hasBlockingOverlay;
  const wantSystemImmersive =
    Boolean(input.isAndroid) && (isAndroidImmersiveStage || Boolean(input.windowFullscreen));
  const hideMobileBottomNav = input.page === 'stage' && !input.effectiveChromeVisible;
  return {
    isAndroidImmersiveStage,
    wantSystemImmersive,
    showMicroHud: isAndroidImmersiveStage,
    hideMobileBottomNav,
  };
}
