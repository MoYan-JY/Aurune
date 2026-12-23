// SPDX-License-Identifier: GPL-3.0-only

import {
  stepDownQualityTier,
  type AndroidDeviceHealth,
  type GpuHardwareClass,
  type GpuInfo,
  type QualityTier,
  type StageSurfaceKind,
} from '@meloharbor/shared';

export type StageLayerRole = 'typography' | 'stage_2d' | 'stage_3d' | 'background' | 'post';

export interface FrameBudgetContext {
  playing: boolean;
  hidden?: boolean;
  onBattery?: boolean;
  gpuClass?: GpuHardwareClass;
  surface?: StageSurfaceKind;
  layerRole?: StageLayerRole;
  androidHealth?: AndroidDeviceHealth | null;
  /** Explicit runtime override (primarily for deterministic unit testing). */
  isAndroid?: boolean;
  /**
   * When true (all non-particle stages), returning Infinity on pause completely halts
   * unnecessary frame redraws so paused screens remain 100% still with ~0% GPU load.
   */
  freezeOnPause?: boolean;
}

export interface SmartDprOptions {
  viewportH?: number;
  layerRole?: StageLayerRole;
  androidHealth?: AndroidDeviceHealth | null;
  drsScale?: number;
  /** Explicit runtime override (primarily for deterministic unit testing). */
  isAndroid?: boolean;
}

export interface MobileFrameWatchdogAction {
  nextDrsScale?: number;
  nextTier?: QualityTier;
  recovered?: boolean;
}

export const MOBILE_DRS_LADDER = [1.0, 0.88, 0.78] as const;

export function isAndroidRuntimeHost(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement?.dataset?.auruneRuntime === 'android'
  );
}

/**
 * True ONLY when an Android phone/tablet is genuinely under system power saving,
 * critical battery (<= 15%), or moderate/severe thermal pressure (thermalStatus >= 2).
 * Running unplugged on normal battery is NEVER treated as an eco downgrade!
 */
export function isAndroidThermalOrLowPower(health?: AndroidDeviceHealth | null): boolean {
  if (!health) return false;
  return Boolean(health.lowPowerMode || health.batteryPercent <= 15 || health.thermalStatus >= 2);
}

/**
 * Single authoritative effective visual tier resolver across Desktop, Web, and Android.
 * Eliminates the legacy laptop `onBattery` false-positive on Android phones.
 */
export function resolveEffectiveVisualTier(opts: {
  qualityTier: QualityTier;
  autoQualityTier: boolean;
  isAndroid: boolean;
  gpuInfo?: Partial<GpuInfo> | null;
  androidHealth?: AndroidDeviceHealth | null;
  obsEcoActive?: boolean;
}): QualityTier {
  const { qualityTier, autoQualityTier, isAndroid, gpuInfo, androidHealth, obsEcoActive } = opts;
  if (gpuInfo?.isSoftwareRenderer && autoQualityTier) return 'still';
  if (obsEcoActive) return 'eco';

  if (isAndroid) {
    if (!autoQualityTier || !androidHealth) return qualityTier;
    if (androidHealth.thermalStatus >= 3) {
      return qualityTier === 'still' ? 'still' : 'eco';
    }
    if (isAndroidThermalOrLowPower(androidHealth)) {
      return qualityTier === 'still' ? 'still' : 'eco';
    }
    if (androidHealth.thermalStatus === 1 && qualityTier === 'ultra') {
      return 'balanced';
    }
    return qualityTier;
  }

  // Desktop / Web ultrabook laptop battery guard
  if (
    gpuInfo?.onBattery &&
    autoQualityTier &&
    (qualityTier === 'ultra' || qualityTier === 'balanced')
  ) {
    return 'eco';
  }
  return qualityTier;
}

/**
 * Computes the optimal minimum milliseconds between rendered stage frames
 * to protect ultrabooks (integrated GPU / battery), Android WebView audio threads, and GPU-less PCs.
 */
export function resolveTargetFrameIntervalMs(
  qualityTier: QualityTier,
  ctx: FrameBudgetContext
): number {
  if (ctx.surface === 'video_export') return 0;
  if (ctx.hidden) return Number.POSITIVE_INFINITY;
  if (qualityTier === 'still' || ctx.gpuClass === 'software') return Number.POSITIVE_INFINITY;
  if (!ctx.playing) {
    // Freeze completely on pause by default (0 FPS / ~0% GPU, zero 4 FPS choppy crawl).
    // Only fall back to 250ms idle cadence when a caller explicitly opts out via `freezeOnPause: false`.
    return ctx.freezeOnPause === false ? 250 : Number.POSITIVE_INFINITY;
  }

  const android = ctx.isAndroid ?? isAndroidRuntimeHost();
  if (android) {
    // Ambient dynamic backgrounds stay at a calm 30fps on mobile -> huge GPU shader savings!
    if (ctx.layerRole === 'background') return 33.3;
    const thermal = ctx.androidHealth?.thermalStatus ?? 0;
    const lowPower = Boolean(ctx.androidHealth?.lowPowerMode) || (ctx.androidHealth?.batteryPercent ?? 100) <= 15;
    if (qualityTier === 'eco' || thermal >= 2 || lowPower) return 33.3; // 30 fps
    if (qualityTier === 'balanced') return 25; // 40 fps crisp & cool sweet spot
    // ultra tier on mobile
    return thermal === 1 ? 22 : 16.7; // 50-60 fps (steps gently to 45fps at light warmth)
  }

  // 30 FPS crisp cap on Eco tier or unplugged laptop battery (Desktop/Web)
  if (qualityTier === 'eco' || ctx.onBattery) return 33.3;
  // 45 FPS cool thermal sweet spot on integrated-GPU ultrabooks in Balanced tier
  if (qualityTier === 'balanced' && ctx.gpuClass === 'integrated') return 22;
  return 0;
}

/**
 * VSync phase-jitter tolerance (ms) for frame-interval throttlers:
 * Prevents 60Hz (16.67ms) vs 16.7ms, 120Hz (25.0ms) vs 25ms, and 30fps (33.33ms) vs 33.3ms
 * knife-edge aliasing where tiny +-1.5ms rAF jitter causes alternating frame drops & judder!
 */
export const VSYNC_FRAME_TOLERANCE_MS = 2.0;

export function shouldSkipThrottledFrame(
  nowMs: number,
  lastPaintedMs: number,
  minIntervalMs: number
): boolean {
  if (!(minIntervalMs > 0) || !(lastPaintedMs > 0)) return false;
  if (!Number.isFinite(minIntervalMs)) return true;
  const effectiveThreshold = Math.max(0, minIntervalMs - VSYNC_FRAME_TOLERANCE_MS);
  return nowMs - lastPaintedMs < effectiveThreshold;
}

function roundDpr(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Computes GPU-smart backing DPR considering viewport geometry, hardware class,
 * Perceptual Split-DPR layer role, Total Pixel Budget, and Android Thermal/DRS state.
 */
export function resolveSmartDpr(
  qualityTier: QualityTier,
  viewportW: number,
  rawDpr: number,
  surface: StageSurfaceKind,
  gpuClass?: GpuHardwareClass,
  options?: SmartDprOptions
): number {
  const safeRaw = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1;
  if (surface === 'video_export') return Math.min(1.5, safeRaw);

  const android = options?.isAndroid ?? isAndroidRuntimeHost();
  if (android) {
    const role: StageLayerRole = options?.layerRole ?? 'stage_2d';
    if (qualityTier === 'still' || gpuClass === 'software') {
      // Still mode paints 1 static frame per lyric line -> crisp typography at ~0% GPU!
      return role === 'background' ? 1.0 : roundDpr(Math.min(safeRaw, 1.85));
    }

    const w = Math.max(240, Number.isFinite(viewportW) && viewportW > 0 ? viewportW : 393);
    const fallbackH =
      typeof window !== 'undefined' && window.innerHeight > 0
        ? window.innerHeight
        : Math.round(w * 2.1);
    const h = Math.max(240, Number.isFinite(options?.viewportH) && (options?.viewportH ?? 0) > 0 ? options!.viewportH! : fallbackH);
    const area = Math.max(1, w * h);
    const health = options?.androidHealth ?? null;
    const thermal = health?.thermalStatus ?? 0;
    const lowPower = Boolean(health?.lowPowerMode) || (health?.batteryPercent ?? 100) <= 15;
    const drs = Math.max(0.75, Math.min(1.0, Number.isFinite(options?.drsScale) ? options!.drsScale! : 1.0));

    // 1. Typography / 2D Lyric overlay layers: #1 driver of perceived sharpness, with a 3K-tablet pixel ceiling (~4.1M px)
    // so 393x873 phones keep 2.4-2.75x retina clarity and 1280x800 tablets keep 2.0x, while 3048x2032 3K tablets never exceed 24MB/frame!
    if (role === 'typography') {
      let cap = qualityTier === 'ultra' ? 2.75 : qualityTier === 'balanced' ? 2.4 : 1.85;
      if (thermal >= 3) {
        cap = Math.min(cap, 1.5);
      } else if (thermal >= 2 || lowPower) {
        cap = Math.min(cap, 1.85);
      }
      const maxTypoPixels = qualityTier === 'eco' ? 2_400_000 : 4_200_000;
      const budgetDpr = Math.sqrt(maxTypoPixels / area);
      return roundDpr(Math.max(Math.min(1.0, safeRaw), Math.min(safeRaw, cap, budgetDpr)));
    }

    // 2. Full-screen ambient background shaders: soft low-frequency visuals, biggest GPU power sink -> cap strictly!
    if (role === 'background') {
      const baseCap = qualityTier === 'ultra' ? 1.25 : qualityTier === 'balanced' ? 1.05 : 0.85;
      const maxPixels = qualityTier === 'ultra' ? 750_000 : qualityTier === 'balanced' ? 620_000 : 450_000;
      const thermalBudget = thermal >= 3 ? 0.65 : thermal === 2 || lowPower ? 0.75 : thermal === 1 ? 0.9 : 1.0;
      const thermalCapMul = thermal >= 2 || lowPower ? 0.85 : thermal === 1 ? 0.92 : 1.0;
      const budgetDpr = Math.sqrt((maxPixels * thermalBudget * drs * drs) / area);
      const target = Math.min(safeRaw, baseCap * thermalCapMul * drs, budgetDpr);
      return roundDpr(Math.max(0.65, Math.min(1.25, target)));
    }

    // 3. 3D WebGL2 / Three.js stages & 3D lyric layers: Total Pixel Budget + Thermal & DRS scaling
    if (role === 'stage_3d') {
      const budget = qualityTier === 'ultra' ? 1_800_000 : qualityTier === 'balanced' ? 1_250_000 : 780_000;
      const baseCap = qualityTier === 'ultra' ? 2.0 : qualityTier === 'balanced' ? 1.75 : 1.35;
      const thermalBudget = thermal >= 3 ? 0.65 : thermal === 2 || lowPower ? 0.75 : thermal === 1 ? 0.9 : 1.0;
      const thermalCapMul = thermal >= 3 ? 0.78 : thermal === 2 || lowPower ? 0.86 : thermal === 1 ? 0.94 : 1.0;
      const budgetDpr = Math.sqrt((budget * thermalBudget * drs * drs) / area);
      const target = Math.min(safeRaw, baseCap * thermalCapMul * drs, budgetDpr);
      return roundDpr(Math.max(0.85, target));
    }

    // 4. Integrated 2D Cinema / Glyph-FX / Unleashed stages & PostComposer output ('stage_2d' | 'post'):
    // Total Pixel Budget guarantees phones (~393x873) hit ~2.2x-2.5x retina clarity while
    // large Android tablets (1280x800) stay smoothly bounded inside GPU memory/fill budget!
    const budget = qualityTier === 'ultra' ? 2_400_000 : qualityTier === 'balanced' ? 1_650_000 : 1_050_000;
    const baseCap = qualityTier === 'ultra' ? 2.5 : qualityTier === 'balanced' ? 2.2 : 1.75;
    const minFloor = qualityTier === 'ultra' ? 1.5 : qualityTier === 'balanced' ? 1.35 : 1.15;
    const thermalBudget = thermal >= 3 ? 0.72 : thermal === 2 || lowPower ? 0.8 : thermal === 1 ? 0.92 : 1.0;
    // Apply DRS gently to 2D stages (half slope) so embedded lyrics stay readable under brief frame dips
    const stage2dDrs = 1 - (1 - drs) * 0.55;
    const budgetDpr = Math.sqrt((budget * thermalBudget * stage2dDrs * stage2dDrs) / area);
    const effectiveFloor = Math.min(minFloor, budgetDpr);
    const target = Math.max(effectiveFloor, Math.min(baseCap * stage2dDrs, budgetDpr));
    return roundDpr(Math.max(Math.min(1.0, safeRaw), Math.min(safeRaw, target)));
  }

  // ---- Desktop & Web Ultrabook / Discrete GPU Policy (preserved 100%) ----
  if (qualityTier === 'still' || gpuClass === 'software') return 1.0;
  if (qualityTier === 'eco') {
    // High-DPI 2K/2.8K/4K ultrabook screens: 0.8x backing scale cuts pixel shading by ~84% vs 2x DPR
    return viewportW >= 1600 ? 0.8 : 1.0;
  }
  if (qualityTier === 'balanced') {
    if (gpuClass === 'integrated' && viewportW >= 1600) return 1.0;
    return Math.min(1.25, safeRaw);
  }
  // ultra tier
  const ultraCap = viewportW >= 1920 ? 1.35 : 1.5;
  return Math.min(ultraCap, safeRaw);
}

/**
 * Runtime thermal / frame-drop auto-downgrade & mobile elastic DRS watchdog.
 * Ignores isolated tab-switch spikes; triggers graceful step-downs only when
 * sustained low FPS persists over a continuous rolling window, and elastically recovers
 * mobile DRS back to 1.0 once smooth frame pacing returns.
 */
export class StageFrameWatchdog {
  private slowCount = 0;
  private windowStartMs = 0;
  private lastDowngradeMs = -1e9;
  private smoothWindowStartMs = 0;
  private smoothFrames = 0;
  private readonly slowThresholdMs: number;
  private readonly requiredSlowFrames: number;
  private readonly windowDurationMs: number;
  private readonly cooldownMs: number;
  private readonly recoveryDurationMs: number;
  private readonly smoothThresholdMs: number;

  constructor(options?: {
    slowThresholdMs?: number;
    requiredSlowFrames?: number;
    windowDurationMs?: number;
    cooldownMs?: number;
    recoveryDurationMs?: number;
    smoothThresholdMs?: number;
  }) {
    this.slowThresholdMs = options?.slowThresholdMs ?? 46;
    this.requiredSlowFrames = options?.requiredSlowFrames ?? 65;
    this.windowDurationMs = options?.windowDurationMs ?? 5500;
    this.cooldownMs = options?.cooldownMs ?? 20000;
    this.recoveryDurationMs = options?.recoveryDurationMs ?? 10000;
    this.smoothThresholdMs = options?.smoothThresholdMs ?? 32;
  }

  public reset(): void {
    this.slowCount = 0;
    this.windowStartMs = 0;
    this.smoothWindowStartMs = 0;
    this.smoothFrames = 0;
  }

  /**
   * Desktop/classic API: Feeds a measured frame delta (`dtMs`) at monotonic timestamp `nowMs`.
   * Returns a lower `QualityTier` when sustained lag is confirmed, else `null`.
   */
  public recordFrame(
    nowMs: number,
    dtMs: number,
    currentTier: QualityTier
  ): QualityTier | null {
    if (currentTier === 'still') return null;
    if (!Number.isFinite(dtMs) || dtMs <= 0) return null;
    // Ignore huge pause/sleep/tab-switch gaps (>600ms) so waking from minimize never false-triggers
    if (dtMs > 600) {
      this.reset();
      return null;
    }
    if (nowMs - this.lastDowngradeMs < this.cooldownMs) {
      return null;
    }
    if (this.windowStartMs === 0 || nowMs - this.windowStartMs > this.windowDurationMs) {
      this.windowStartMs = nowMs;
      this.slowCount = 0;
    }
    if (dtMs >= this.slowThresholdMs) {
      this.slowCount += 1;
      if (this.slowCount >= this.requiredSlowFrames) {
        this.lastDowngradeMs = nowMs;
        this.reset();
        const nextTier = stepDownQualityTier(currentTier);
        return nextTier !== currentTier ? nextTier : null;
      }
    } else if (this.slowCount > 0) {
      // Smooth recovery when frame rate rebounds
      this.slowCount = Math.max(0, this.slowCount - 1);
    }
    return null;
  }

  /**
   * Mobile Elastic DRS + Tier Watchdog:
   * 1. On sustained frame drops (dtMs >= slowThresholdMs), steps DOWN `drsScale`
   *    (1.0 -> 0.88 -> 0.78) FIRST — trimming background & 3D fill-rate while preserving razor-sharp lyrics!
   * 2. Only if `drsScale` is already at floor (0.78) and lag persists does it step down `qualityTier`
   *    (resetting `drsScale` to 1.0 for the lower tier).
   * 3. Once smooth frame pacing (dtMs <= smoothThresholdMs) holds continuously for `recoveryDurationMs`
   *    (default 10s), automatically steps `drsScale` back UP (0.78 -> 0.88 -> 1.0) so brief spikes never
   *    permanently lock the phone into soft visuals.
   */
  public recordMobileFrame(
    nowMs: number,
    dtMs: number,
    currentTier: QualityTier,
    currentDrsScale: number
  ): MobileFrameWatchdogAction | null {
    if (currentTier === 'still') return null;
    if (!Number.isFinite(dtMs) || dtMs <= 0) return null;
    if (dtMs > 600) {
      this.reset();
      return null;
    }

    const safeDrs = Math.max(0.75, Math.min(1.0, Number.isFinite(currentDrsScale) ? currentDrsScale : 1.0));

    // Track elastic recovery when DRS is below 1.0 and frames are smooth
    if (safeDrs < 0.995) {
      if (dtMs <= this.smoothThresholdMs) {
        if (this.smoothWindowStartMs === 0) {
          this.smoothWindowStartMs = nowMs;
          this.smoothFrames = 1;
        } else {
          this.smoothFrames += 1;
        }
        if (
          nowMs - this.smoothWindowStartMs >= this.recoveryDurationMs &&
          this.smoothFrames >= 30 &&
          nowMs - this.lastDowngradeMs >= this.recoveryDurationMs
        ) {
          this.smoothWindowStartMs = nowMs;
          this.smoothFrames = 0;
          const nextUp =
            safeDrs < 0.83 ? MOBILE_DRS_LADDER[1] : MOBILE_DRS_LADDER[0];
          return { nextDrsScale: nextUp, recovered: true };
        }
      } else if (dtMs >= this.slowThresholdMs) {
        this.smoothWindowStartMs = 0;
        this.smoothFrames = 0;
      }
    } else {
      this.smoothWindowStartMs = 0;
      this.smoothFrames = 0;
    }

    if (nowMs - this.lastDowngradeMs < this.cooldownMs) {
      return null;
    }

    if (this.windowStartMs === 0 || nowMs - this.windowStartMs > this.windowDurationMs) {
      this.windowStartMs = nowMs;
      this.slowCount = 0;
    }

    if (dtMs >= this.slowThresholdMs) {
      this.slowCount += 1;
      if (this.slowCount >= this.requiredSlowFrames) {
        this.lastDowngradeMs = nowMs;
        this.reset();
        // Step down DRS first before stepping down quality tier!
        if (safeDrs > 0.93) {
          return { nextDrsScale: MOBILE_DRS_LADDER[1] };
        }
        if (safeDrs > 0.82) {
          return { nextDrsScale: MOBILE_DRS_LADDER[2] };
        }
        const nextTier = stepDownQualityTier(currentTier);
        if (nextTier !== currentTier) {
          return { nextTier, nextDrsScale: 1.0 };
        }
        return null;
      }
    } else if (this.slowCount > 0) {
      this.slowCount = Math.max(0, this.slowCount - 1);
    }
    return null;
  }
}

export interface AndroidResolutionSummary {
  typographyDpr: number;
  stage2dDpr: number;
  stage3dDpr: number;
  backgroundDpr: number;
  targetFps: number;
  thermalLabel: string;
}

export function formatAndroidThermalLabel(health?: AndroidDeviceHealth | null): string {
  const status = health?.thermalStatus ?? 0;
  if (status >= 3) return '重度温控保护';
  if (status === 2) return '机身偏热限流';
  if (status === 1) return '轻度微温';
  if (health?.lowPowerMode) return '系统省电模式';
  if (typeof health?.batteryPercent === 'number' && health.batteryPercent <= 15) return '低电量保护';
  return '温控正常';
}

export function computeAndroidResolutionSummary(opts: {
  qualityTier: QualityTier;
  viewportW: number;
  viewportH: number;
  rawDpr: number;
  androidHealth?: AndroidDeviceHealth | null;
  drsScale?: number;
}): AndroidResolutionSummary {
  const common = {
    viewportH: opts.viewportH,
    androidHealth: opts.androidHealth,
    drsScale: opts.drsScale,
    isAndroid: true,
  };
  const typographyDpr = resolveSmartDpr(opts.qualityTier, opts.viewportW, opts.rawDpr, 'main', 'integrated', {
    ...common,
    layerRole: 'typography',
  });
  const stage2dDpr = resolveSmartDpr(opts.qualityTier, opts.viewportW, opts.rawDpr, 'main', 'integrated', {
    ...common,
    layerRole: 'stage_2d',
  });
  const stage3dDpr = resolveSmartDpr(opts.qualityTier, opts.viewportW, opts.rawDpr, 'main', 'integrated', {
    ...common,
    layerRole: 'stage_3d',
  });
  const backgroundDpr = resolveSmartDpr(opts.qualityTier, opts.viewportW, opts.rawDpr, 'main', 'integrated', {
    ...common,
    layerRole: 'background',
  });
  const intervalMs = resolveTargetFrameIntervalMs(opts.qualityTier, {
    playing: true,
    gpuClass: 'integrated',
    surface: 'main',
    layerRole: 'stage_2d',
    androidHealth: opts.androidHealth,
    isAndroid: true,
  });
  const targetFps = !Number.isFinite(intervalMs) ? 0 : intervalMs <= 18 ? 60 : Math.round(1000 / intervalMs);
  return {
    typographyDpr,
    stage2dDpr,
    stage3dDpr,
    backgroundDpr,
    targetFps,
    thermalLabel: formatAndroidThermalLabel(opts.androidHealth),
  };
}

export function formatQualityTierLabel(tier: QualityTier, isAndroid = false): string {
  if (isAndroid) {
    if (tier === 'ultra') return '极致原画';
    if (tier === 'balanced') return '高清省电';
    if (tier === 'eco') return '超长续航';
    return '零动效省电';
  }
  if (tier === 'ultra') return '极致 60';
  if (tier === 'balanced') return '平衡 60';
  if (tier === 'eco') return '轻薄省电 30';
  return '无GPU零动效';
}
