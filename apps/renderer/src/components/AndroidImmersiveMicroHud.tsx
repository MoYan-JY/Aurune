// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { usePlayerStore } from '../stores/usePlayerStore';
import {
  MICRO_HUD_BOLT_HEIGHT_PX,
  MICRO_HUD_BOLT_WIDTH_PX,
  MICRO_HUD_CLOCK_FONT_SIZE_PX,
  MICRO_HUD_DEFAULT_OPACITY,
  MICRO_HUD_LOW_BATTERY_OPACITY,
  MICRO_HUD_RING_CIRCUMFERENCE,
  MICRO_HUD_RING_RADIUS,
  MICRO_HUD_RING_SIZE_PX,
  MICRO_HUD_RING_STROKE_WIDTH,
  computeMicroHudBatteryVisuals,
  formatMicroHudClock,
  type MicroHudBatteryVisuals,
} from './androidImmersiveMicroHudModel';

export {
  MICRO_HUD_BOLT_HEIGHT_PX,
  MICRO_HUD_BOLT_WIDTH_PX,
  MICRO_HUD_CLOCK_FONT_SIZE_PX,
  MICRO_HUD_DEFAULT_OPACITY,
  MICRO_HUD_LOW_BATTERY_OPACITY,
  MICRO_HUD_RING_CIRCUMFERENCE,
  MICRO_HUD_RING_RADIUS,
  MICRO_HUD_RING_SIZE_PX,
  MICRO_HUD_RING_STROKE_WIDTH,
  computeMicroHudBatteryVisuals,
  formatMicroHudClock,
  type MicroHudBatteryVisuals,
};

interface NavigatorBatteryLike {
  level?: number;
  charging?: boolean;
  addEventListener?: (event: string, listener: () => void) => void;
  removeEventListener?: (event: string, listener: () => void) => void;
}

export interface AndroidImmersiveMicroHudProps {
  visible: boolean;
  isLightStageSurface: boolean;
  /** Optional explicit overrides for deterministic tests. */
  batteryPercentOverride?: number;
  isChargingOverride?: boolean;
  clockOverride?: string;
}

const SVG_FONT_FAMILY =
  '"SF Pro Display", "Roboto", "HarmonyOS Sans", "PingFang SC", "Noto Sans CJK SC", system-ui, -apple-system, sans-serif';

/**
 * AndroidImmersiveMicroHud:
 * Ultra-subtle 14.5dp / 46% pure-SVG top-corner time & ring battery + charging bolt overlay
 * shown ONLY while Android stage mode is immersed and the OS status bar is hidden.
 *
 * Pure SVG `<text>` + `<circle>` / `<path>` inside fixed physical dp `<svg width height viewBox>`
 * guarantees 100% immunity to Android WebView `minimumFontSize = 8` and system accessibility `fontScale`.
 */
export const AndroidImmersiveMicroHud: React.FC<AndroidImmersiveMicroHudProps> = ({
  visible,
  isLightStageSurface,
  batteryPercentOverride,
  isChargingOverride,
  clockOverride,
}) => {
  const androidHealth = usePlayerStore((s) => s.androidHealth);
  const [clockText, setClockText] = useState<string>(() => clockOverride ?? formatMicroHudClock());
  const [seededBattery, setSeededBattery] = useState<{
    batteryPercent?: number;
    isCharging?: boolean;
  } | null>(null);
  const [isLandscape, setIsLandscape] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : false
  );

  // Track orientation for portrait vs landscape cutout corner clearance
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const updateOrientation = () => {
      setIsLandscape(window.innerWidth > window.innerHeight);
    };
    updateOrientation();
    window.addEventListener('resize', updateOrientation, { passive: true });
    window.addEventListener('orientationchange', updateOrientation, { passive: true });
    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
    };
  }, []);

  // Minute-boundary aligned clock timer (zero per-second React re-renders during playback!)
  // Also immediately resyncs on visibilitychange / focus so waking from Android Doze NEVER shows a stale minute.
  useEffect(() => {
    if (clockOverride !== undefined) {
      setClockText(clockOverride);
      return;
    }
    let timerId: number | null = null;
    const syncAndSchedule = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      const now = new Date();
      setClockText(formatMicroHudClock(now));
      const msUntilNextMinute = 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 25;
      timerId = window.setTimeout(syncAndSchedule, Math.max(250, msUntilNextMinute));
    };
    const onWake = () => {
      if (typeof document === 'undefined' || !document.hidden) {
        syncAndSchedule();
      }
    };
    syncAndSchedule();
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [clockOverride, visible]);

  // Cold-start battery & charging seed:
  // 1) Actively query Capacitor AuruneSystem.getDeviceHealth() on mount to eliminate cold-start race before first 1% broadcast.
  // 2) Fallback to Web Battery API (navigator.getBattery) in desktop-browser mobile emulation / E2E environments.
  useEffect(() => {
    if (batteryPercentOverride !== undefined && isChargingOverride !== undefined) return;
    let cancelled = false;
    let webBatteryRef: NavigatorBatteryLike | null = null;
    let onWebBatteryChange: (() => void) | null = null;

    const cap = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            AuruneSystem?: {
              getDeviceHealth?: () => Promise<{
                batteryPercent?: number;
                isCharging?: boolean;
                lowPowerMode?: boolean;
                thermalStatus?: number;
              }>;
            };
          };
        };
      }
    ).Capacitor;

    const applySeed = (pct?: number, charging?: boolean, lowPowerMode?: boolean, thermalStatus?: number) => {
      if (cancelled) return;
      const validPct =
        typeof pct === 'number' && Number.isFinite(pct) ? Math.max(0, Math.min(100, Math.round(pct))) : undefined;
      const validCharging = typeof charging === 'boolean' ? charging : undefined;
      if (validPct === undefined && validCharging === undefined) return;
      setSeededBattery((prev) => ({
        batteryPercent: validPct ?? prev?.batteryPercent,
        isCharging: validCharging ?? prev?.isCharging,
      }));
      const store = usePlayerStore.getState();
      const baseHealth = store.androidHealth ?? {
        visibility: 'foreground' as const,
        gpuSuspended: false,
        batteryPercent: 100,
        isCharging: false,
        lowPowerMode: false,
        thermalStatus: 0,
        effectiveTier: store.settings.visual.qualityTier ?? 'balanced',
        maxDpr: 2.25,
      };
      usePlayerStore.setState({
        androidHealth: {
          ...baseHealth,
          batteryPercent: validPct ?? baseHealth.batteryPercent,
          isCharging: validCharging ?? baseHealth.isCharging ?? false,
          lowPowerMode:
            typeof lowPowerMode === 'boolean' ? lowPowerMode : baseHealth.lowPowerMode,
          thermalStatus:
            typeof thermalStatus === 'number' && Number.isFinite(thermalStatus)
              ? Math.max(0, Math.min(4, Math.round(thermalStatus)))
              : baseHealth.thermalStatus,
        },
      });
    };

    if (cap?.Plugins?.AuruneSystem?.getDeviceHealth) {
      void cap.Plugins.AuruneSystem.getDeviceHealth()
        .then((health) => {
          if (health) {
            applySeed(health.batteryPercent, health.isCharging, health.lowPowerMode, health.thermalStatus);
          }
        })
        .catch(() => undefined);
    } else if (typeof navigator !== 'undefined' && typeof (navigator as unknown as { getBattery?: () => Promise<NavigatorBatteryLike> }).getBattery === 'function') {
      void (navigator as unknown as { getBattery: () => Promise<NavigatorBatteryLike> })
        .getBattery()
        .then((bat) => {
          if (cancelled || !bat) return;
          webBatteryRef = bat;
          const syncWebBat = () => {
            const pct = typeof bat.level === 'number' && Number.isFinite(bat.level) ? Math.round(bat.level * 100) : undefined;
            applySeed(pct, Boolean(bat.charging));
          };
          onWebBatteryChange = syncWebBat;
          syncWebBat();
          bat.addEventListener?.('levelchange', syncWebBat);
          bat.addEventListener?.('chargingchange', syncWebBat);
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
      if (webBatteryRef && onWebBatteryChange) {
        webBatteryRef.removeEventListener?.('levelchange', onWebBatteryChange);
        webBatteryRef.removeEventListener?.('chargingchange', onWebBatteryChange);
      }
    };
  }, [batteryPercentOverride, isChargingOverride]);

  // Lightweight 1ms refresh ONLY when entering immersion (`visible === true`) so real battery % & charging state
  // are guaranteed fresh even after extended background Doze without churning Web Battery listeners.
  useEffect(() => {
    if (!visible) return;
    if (batteryPercentOverride !== undefined && isChargingOverride !== undefined) return;
    let cancelled = false;
    const cap = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            AuruneSystem?: {
              getDeviceHealth?: () => Promise<{
                batteryPercent?: number;
                isCharging?: boolean;
                lowPowerMode?: boolean;
                thermalStatus?: number;
              }>;
            };
          };
        };
      }
    ).Capacitor;
    if (!cap?.Plugins?.AuruneSystem?.getDeviceHealth) return;
    void cap.Plugins.AuruneSystem.getDeviceHealth()
      .then((health) => {
        if (cancelled || !health) return;
        const pct =
          typeof health.batteryPercent === 'number' && Number.isFinite(health.batteryPercent)
            ? Math.max(0, Math.min(100, Math.round(health.batteryPercent)))
            : undefined;
        const chg = typeof health.isCharging === 'boolean' ? health.isCharging : undefined;
        if (pct === undefined && chg === undefined) return;
        setSeededBattery((prev) => ({
          batteryPercent: pct ?? prev?.batteryPercent,
          isCharging: chg ?? prev?.isCharging,
        }));
        const store = usePlayerStore.getState();
        if (store.androidHealth) {
          usePlayerStore.setState({
            androidHealth: {
              ...store.androidHealth,
              batteryPercent: pct ?? store.androidHealth.batteryPercent,
              isCharging: chg ?? store.androidHealth.isCharging ?? false,
            },
          });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [visible, batteryPercentOverride, isChargingOverride]);

  const effectivePercent =
    batteryPercentOverride ?? androidHealth?.batteryPercent ?? seededBattery?.batteryPercent ?? 100;
  const effectiveCharging =
    isChargingOverride ?? androidHealth?.isCharging ?? seededBattery?.isCharging ?? false;

  const visuals = computeMicroHudBatteryVisuals({
    batteryPercent: effectivePercent,
    isCharging: effectiveCharging,
    isLightStageSurface,
  });

  const fadeTransition = visible
    ? 'opacity 260ms cubic-bezier(0.22, 1, 0.36, 1)'
    : 'opacity 140ms ease-out';

  const containerStyle: React.CSSProperties = {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 65,
    pointerEvents: 'none',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    boxSizing: 'border-box',
    paddingTop: isLandscape
      ? 'max(7px, calc(var(--mh-cutout-top, 0px) + 4px))'
      : 'max(7px, calc(var(--mh-cutout-top, 0px) * 0.25))',
    paddingLeft: isLandscape
      ? 'max(20px, calc(var(--mh-cutout-left, 0px) + 10px))'
      : 'max(16px, calc(var(--mh-cutout-left, 0px) + 6px))',
    paddingRight: isLandscape
      ? 'max(20px, calc(var(--mh-cutout-right, 0px) + 10px))'
      : 'max(16px, calc(var(--mh-cutout-right, 0px) + 6px))',
    background: 'transparent',
  };

  return (
    <div
      data-testid="android-immersive-micro-hud"
      data-visible={visible ? 'true' : 'false'}
      data-light-surface={isLightStageSurface ? 'true' : 'false'}
      data-low-battery={visuals.isLowBatteryAlert ? 'true' : 'false'}
      aria-hidden={!visible}
      style={containerStyle}
    >
      {/* Top-Left 11.5dp Pure-SVG 24h Wall Clock (immune to WebView minimumFontSize & OS fontScale) */}
      <div
        data-testid="android-immersive-clock"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          opacity: visible ? visuals.clockOpacity : 0,
          transition: fadeTransition,
          lineHeight: 0,
        }}
      >
        <svg
          width="35"
          height="14.5"
          viewBox="0 0 35 14.5"
          overflow="visible"
          aria-label={clockText}
          style={{ display: 'block', flexShrink: 0 }}
        >
          <text
            x="0"
            y="7.6"
            textAnchor="start"
            dominantBaseline="central"
            fill={visuals.clockFill}
            fontSize={MICRO_HUD_CLOCK_FONT_SIZE_PX}
            fontWeight="400"
            fontFamily={SVG_FONT_FAMILY}
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {clockText}
          </text>
        </svg>
      </div>

      {/* Top-Right 14.5dp Pure-SVG Circular Battery Ring + Optional 5.5x8 Right-Side Charging Bolt */}
      <div
        data-testid="android-immersive-battery"
        data-battery-percent={String(visuals.batteryPercent)}
        data-charging={visuals.isCharging ? 'true' : 'false'}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '2px',
          opacity: visible ? visuals.batteryGroupOpacity : 0,
          transition: fadeTransition,
          lineHeight: 0,
        }}
      >
        <svg
          width={MICRO_HUD_RING_SIZE_PX}
          height={MICRO_HUD_RING_SIZE_PX}
          viewBox="0 0 12 12"
          aria-label={`电量 ${visuals.batteryPercent}%${visuals.isCharging ? ' 充电中' : ''}`}
          style={{ display: 'block', flexShrink: 0 }}
        >
          <circle
            cx="6"
            cy="6"
            r={MICRO_HUD_RING_RADIUS}
            fill="none"
            stroke={visuals.trackStroke}
            strokeWidth={MICRO_HUD_RING_STROKE_WIDTH}
          />
          <circle
            data-testid="android-immersive-battery-arc"
            cx="6"
            cy="6"
            r={MICRO_HUD_RING_RADIUS}
            fill="none"
            stroke={visuals.ringStroke}
            strokeWidth={MICRO_HUD_RING_STROKE_WIDTH}
            strokeLinecap="round"
            strokeDasharray={visuals.dashArray.toFixed(3)}
            strokeDashoffset={visuals.dashOffset.toFixed(3)}
            transform="rotate(-90 6 6)"
          />
          <text
            data-testid="android-immersive-battery-text"
            x="6"
            y="6.25"
            textAnchor="middle"
            dominantBaseline="central"
            fill={visuals.textFill}
            fontSize={visuals.numberFontSize}
            fontWeight="600"
            fontFamily={SVG_FONT_FAMILY}
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {visuals.batteryPercent}
          </text>
        </svg>
        {visuals.isCharging && (
          <svg
            data-testid="android-immersive-charging-icon"
            width={MICRO_HUD_BOLT_WIDTH_PX}
            height={MICRO_HUD_BOLT_HEIGHT_PX}
            viewBox="0 0 9 13"
            aria-hidden="true"
            style={{ display: 'block', flexShrink: 0 }}
          >
            <path
              d="M5.4 0.3L0.4 7.3H4.1L3.3 12.7L8.6 5.6H4.8L5.4 0.3Z"
              fill={visuals.boltFill}
            />
          </svg>
        )}
      </div>
    </div>
  );
};
