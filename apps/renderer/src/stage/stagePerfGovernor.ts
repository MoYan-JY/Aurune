// SPDX-License-Identifier: GPL-3.0-only

import {
  stepDownQualityTier,
  type GpuHardwareClass,
  type QualityTier,
  type StageSurfaceKind,
} from '@meloharbor/shared';

export interface FrameBudgetContext {
  playing: boolean;
  hidden?: boolean;
  onBattery?: boolean;
  gpuClass?: GpuHardwareClass;
  surface?: StageSurfaceKind;
  /**
   * When true (all non-particle stages), returning Infinity on pause completely halts
   * unnecessary frame redraws so paused screens remain 100% still with ~0% GPU load.
   */
  freezeOnPause?: boolean;
}

function isAndroidRuntimeHost(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement?.dataset?.auruneRuntime === 'android'
  );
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
  // 30 FPS crisp cap on Eco tier or unplugged laptop battery
  if (qualityTier === 'eco' || ctx.onBattery) return 33.3;
  // Android mobile WebView: pace live canvas/WebGL frames so WebAudio render thread never starves!
  if (isAndroidRuntimeHost()) {
    return qualityTier === 'ultra' ? 20 : 28;
  }
  // 45 FPS cool thermal sweet spot on integrated-GPU ultrabooks in Balanced tier
  if (qualityTier === 'balanced' && ctx.gpuClass === 'integrated') return 22;
  return 0;
}

/**
 * Computes GPU-smart backing DPR considering viewport width (2.5K/2.8K OLED ultrabooks) & hardware class.
 */
export function resolveSmartDpr(
  qualityTier: QualityTier,
  viewportW: number,
  rawDpr: number,
  surface: StageSurfaceKind,
  gpuClass?: GpuHardwareClass
): number {
  const safeRaw = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1;
  if (surface === 'video_export') return Math.min(1.5, safeRaw);
  if (qualityTier === 'still' || gpuClass === 'software') return 1.0;
  if (isAndroidRuntimeHost()) {
    const cap = qualityTier === 'eco' ? 0.9 : qualityTier === 'balanced' ? 1.15 : 1.25;
    return Math.min(cap, safeRaw);
  }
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
 * Runtime thermal / frame-drop auto-downgrade watchdog.
 * Ignores isolated tab-switch spikes; triggers a graceful 1-step quality downgrade only when
 * sustained low FPS (<22fps, dt > 46ms) persists over a continuous rolling window.
 */
export class StageFrameWatchdog {
  private slowCount = 0;
  private windowStartMs = 0;
  private lastDowngradeMs = -1e9;
  private readonly slowThresholdMs: number;
  private readonly requiredSlowFrames: number;
  private readonly windowDurationMs: number;
  private readonly cooldownMs: number;

  constructor(options?: {
    slowThresholdMs?: number;
    requiredSlowFrames?: number;
    windowDurationMs?: number;
    cooldownMs?: number;
  }) {
    this.slowThresholdMs = options?.slowThresholdMs ?? 46;
    this.requiredSlowFrames = options?.requiredSlowFrames ?? 65;
    this.windowDurationMs = options?.windowDurationMs ?? 5500;
    this.cooldownMs = options?.cooldownMs ?? 20000;
  }

  public reset(): void {
    this.slowCount = 0;
    this.windowStartMs = 0;
  }

  /**
   * Feeds a measured frame delta (`dtMs`) at monotonic timestamp `nowMs`.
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
}

export function formatQualityTierLabel(tier: QualityTier): string {
  if (tier === 'ultra') return '极致 60';
  if (tier === 'balanced') return '平衡 60';
  if (tier === 'eco') return '轻薄省电 30';
  return '无GPU零动效';
}
