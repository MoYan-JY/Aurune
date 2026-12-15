// SPDX-License-Identifier: GPL-3.0-only

import type { QualityTier } from '@meloharbor/shared';

export interface MobileHealthSnapshot {
  visibility: 'foreground' | 'background';
  gpuSuspended: boolean;
  batteryPercent: number;
  isCharging: boolean;
  lowPowerMode: boolean;
  thermalStatus: number; // 0=NONE, 1=LIGHT, 2=MODERATE, 3=SEVERE, 4=CRITICAL
  effectiveTier: QualityTier;
  maxDpr: number;
}

/**
 * MobileQualityGovernor:
 * - On Android background / screen-off: IMMEDIATELY suspends WebGL2 & Canvas2D rendering (gpuSuspended=true -> 0% GPU!)
 *   while native ForegroundService + WebAudio keep audio streaming cleanly.
 * - On foreground resume: restores previous visual tier in 1 frame.
 * - On thermal throttling (thermalStatus >= 2) or low battery (<= 15% / lowPowerMode):
 *   smoothly downgrades qualityTier (ultra -> balanced -> eco) and caps DPR <= 1.75.
 */
export class MobileQualityGovernor {
  private visibility: 'foreground' | 'background' = 'foreground';
  private userPreferredTier: QualityTier = 'balanced';
  private batteryPercent = 100;
  private isCharging = false;
  private lowPowerMode = false;
  private thermalStatus = 0;
  private readonly listeners = new Set<(snap: MobileHealthSnapshot) => void>();

  constructor(initialTier: QualityTier = 'balanced') {
    this.userPreferredTier = initialTier;
  }

  public setUserPreferredTier(tier: QualityTier): MobileHealthSnapshot {
    this.userPreferredTier = tier;
    return this.notify();
  }

  public setVisibility(state: 'foreground' | 'background'): MobileHealthSnapshot {
    if (this.visibility === state) return this.getSnapshot();
    this.visibility = state;
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try {
        window.dispatchEvent(
          new CustomEvent('aurune:gpuSuspend', {
            detail: { suspended: state === 'background' },
          })
        );
      } catch {
        // ignore non-DOM environments
      }
    }
    return this.notify();
  }

  public updateDeviceHealth(patch: {
    batteryPercent?: number;
    isCharging?: boolean;
    lowPowerMode?: boolean;
    thermalStatus?: number;
  }): MobileHealthSnapshot {
    if (typeof patch.batteryPercent === 'number' && Number.isFinite(patch.batteryPercent)) {
      this.batteryPercent = Math.max(0, Math.min(100, Math.round(patch.batteryPercent)));
    }
    if (typeof patch.isCharging === 'boolean') {
      this.isCharging = patch.isCharging;
    }
    if (typeof patch.lowPowerMode === 'boolean') {
      this.lowPowerMode = patch.lowPowerMode;
    }
    if (typeof patch.thermalStatus === 'number' && Number.isFinite(patch.thermalStatus)) {
      this.thermalStatus = Math.max(0, Math.min(4, Math.round(patch.thermalStatus)));
    }
    return this.notify();
  }

  public computeEffectiveTier(): QualityTier {
    if (this.visibility === 'background') return 'still';
    if (this.thermalStatus >= 3) return 'eco';
    if (this.thermalStatus >= 2 || this.lowPowerMode || this.batteryPercent <= 15) {
      return this.userPreferredTier === 'still' ? 'still' : 'eco';
    }
    if (this.thermalStatus === 1 || this.batteryPercent <= 30) {
      return this.userPreferredTier === 'ultra' ? 'balanced' : this.userPreferredTier;
    }
    return this.userPreferredTier;
  }

  public computeMaxDpr(): number {
    if (this.visibility === 'background') return 1;
    if (this.thermalStatus >= 2 || this.lowPowerMode || this.batteryPercent <= 20) return 1.5;
    return 2.25;
  }

  public getSnapshot(): MobileHealthSnapshot {
    return {
      visibility: this.visibility,
      gpuSuspended: this.visibility === 'background',
      batteryPercent: this.batteryPercent,
      isCharging: this.isCharging,
      lowPowerMode: this.lowPowerMode,
      thermalStatus: this.thermalStatus,
      effectiveTier: this.computeEffectiveTier(),
      maxDpr: this.computeMaxDpr(),
    };
  }

  public subscribe(listener: (snap: MobileHealthSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): MobileHealthSnapshot {
    const snap = this.getSnapshot();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        // isolate subscriber errors
      }
    }
    return snap;
  }
}
