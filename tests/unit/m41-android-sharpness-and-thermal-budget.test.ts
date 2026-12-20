// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';
// M41 — Android High-Clarity Low-Power Perceptual Split-DPR, Pixel Budget & Thermal DRS Verification
// Quantitative forward & reverse test matrix covering:
// 1. Unplugged Android phones NEVER falsely forced into laptop battery-eco (0.9x blurry canvas)
// 2. Portrait Phone (393x873 @ DPR=3.0) Perceptual Split-DPR: crisp typography (>=2.2x) + sharp stage_2d/3d + lean background (<=0.75M px)
// 3. Large Android Tablet (1280x800 @ DPR=2.0) Total Pixel Budget ceiling: prevents 4M-px GPU/VRAM meltdowns while keeping text crisp
// 4. Thermal throttling (thermalStatus=2) & Elastic DRS step-down + auto-recovery
// 5. Static source audit confirming all scattered DPR hardcodes are unified & every layer declares its explicit role

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AndroidDeviceHealth } from '@meloharbor/shared';
import {
  StageFrameWatchdog,
  computeAndroidResolutionSummary,
  isAndroidThermalOrLowPower,
  resolveEffectiveVisualTier,
  resolveSmartDpr,
  resolveTargetFrameIntervalMs,
} from '../../apps/renderer/src/stage/stagePerfGovernor';
import { resolveBloomPassCount } from '../../apps/renderer/src/stage/core/postComposer';
import { upgradeStageCoverUrl } from '../../apps/renderer/src/stage/backgrounds/bgLayerTypes';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

const HEALTHY_MOBILE: AndroidDeviceHealth = {
  visibility: 'foreground',
  gpuSuspended: false,
  batteryPercent: 78,
  lowPowerMode: false,
  thermalStatus: 0,
  effectiveTier: 'balanced',
  maxDpr: 2.25,
};

function totalPixels(w: number, h: number, dpr: number): number {
  return Math.round(w * dpr) * Math.round(h * dpr);
}

describe('M41: Android Perceptual Split-DPR, Pixel Budget & Thermal DRS', () => {
  it('1. Unplugged Android phone NEVER triggers laptop battery-eco false downgrade (only true thermal/lowPower/<=15% triggers eco)', () => {
    // Forward Android: unplugged phone with stale/injected onBattery=true stays at user tier when healthy
    expect(
      resolveEffectiveVisualTier({
        qualityTier: 'balanced',
        autoQualityTier: true,
        isAndroid: true,
        gpuInfo: { onBattery: true, isSoftwareRenderer: false },
        androidHealth: HEALTHY_MOBILE,
      })
    ).toBe('balanced');

    expect(
      resolveEffectiveVisualTier({
        qualityTier: 'ultra',
        autoQualityTier: true,
        isAndroid: true,
        gpuInfo: { onBattery: true, isSoftwareRenderer: false },
        androidHealth: HEALTHY_MOBILE,
      })
    ).toBe('ultra');

    // Reverse Android: real lowPowerMode, <=15% battery, or thermalStatus >= 2 DOES protect device by stepping to eco
    expect(isAndroidThermalOrLowPower(HEALTHY_MOBILE)).toBe(false);
    expect(isAndroidThermalOrLowPower({ ...HEALTHY_MOBILE, lowPowerMode: true })).toBe(true);
    expect(isAndroidThermalOrLowPower({ ...HEALTHY_MOBILE, batteryPercent: 14 })).toBe(true);
    expect(isAndroidThermalOrLowPower({ ...HEALTHY_MOBILE, thermalStatus: 2 })).toBe(true);

    expect(
      resolveEffectiveVisualTier({
        qualityTier: 'balanced',
        autoQualityTier: true,
        isAndroid: true,
        androidHealth: { ...HEALTHY_MOBILE, lowPowerMode: true },
      })
    ).toBe('eco');

    expect(
      resolveEffectiveVisualTier({
        qualityTier: 'ultra',
        autoQualityTier: true,
        isAndroid: true,
        androidHealth: { ...HEALTHY_MOBILE, batteryPercent: 15 },
      })
    ).toBe('eco');

    expect(
      resolveEffectiveVisualTier({
        qualityTier: 'ultra',
        autoQualityTier: true,
        isAndroid: true,
        androidHealth: { ...HEALTHY_MOBILE, thermalStatus: 2 },
      })
    ).toBe('eco');

    // Manual override (autoQualityTier: false) respects explicit user tier on Android
    expect(
      resolveEffectiveVisualTier({
        qualityTier: 'ultra',
        autoQualityTier: false,
        isAndroid: true,
        androidHealth: { ...HEALTHY_MOBILE, thermalStatus: 2 },
      })
    ).toBe('ultra');

    // Non-Android laptop regression guard: unplugged laptop with autoQualityTier STILL enters eco
    expect(
      resolveEffectiveVisualTier({
        qualityTier: 'balanced',
        autoQualityTier: true,
        isAndroid: false,
        gpuInfo: { onBattery: true, isSoftwareRenderer: false },
      })
    ).toBe('eco');

    // Source verification: navigator.getBattery() in usePlayerStore is strictly guarded by `!isAndroidHost`
    const storeSrc = readModularSource(ROOT, 'apps/renderer/src/stores/usePlayerStore.ts');
    const batIdx = storeSrc.indexOf('getBattery');
    expect(batIdx).toBeGreaterThan(0);
    const batContext = storeSrc.slice(Math.max(0, batIdx - 320), batIdx + 120);
    expect(batContext).toContain('!isAndroidHost');
    // android:health listener persists full thermalStatus / batteryPercent / lowPowerMode
    const healthIdx = storeSrc.indexOf("onEvent('android:health'");
    expect(healthIdx).toBeGreaterThan(0);
    const healthBlock = storeSrc.slice(healthIdx, healthIdx + 1800);
    expect(healthBlock).toContain('thermalStatus');
    expect(healthBlock).toContain('batteryPercent');
    expect(healthBlock).toContain('lowPowerMode');
    expect(healthBlock).toContain('androidHealth: mergedHealth');
  });

  it('2. Portrait Android phone (393x873 @ DPR=3.0) achieves retina-crisp lyrics & stages while capping background fill-rate', () => {
    const w = 393;
    const h = 873;
    const rawDpr = 3.0;
    const baseOpts = { viewportH: h, androidHealth: HEALTHY_MOBILE, drsScale: 1.0, isAndroid: true };

    // Typography layer: crisp razor-sharp lyrics at minimal fill cost
    const typoUltra = resolveSmartDpr('ultra', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'typography' });
    const typoBal = resolveSmartDpr('balanced', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'typography' });
    const typoEco = resolveSmartDpr('eco', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'typography' });
    expect(typoUltra).toBeGreaterThanOrEqual(2.5);
    expect(typoBal).toBeGreaterThanOrEqual(2.2);
    expect(typoEco).toBeGreaterThanOrEqual(1.75);

    // 2D integrated stages: >= 2.0x balanced (physical width >= 786px — 4x sharper than legacy 0.9x 354px!)
    const s2dUltra = resolveSmartDpr('ultra', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_2d' });
    const s2dBal = resolveSmartDpr('balanced', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_2d' });
    const s2dEco = resolveSmartDpr('eco', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_2d' });
    expect(s2dUltra).toBeGreaterThanOrEqual(2.4);
    expect(s2dBal).toBeGreaterThanOrEqual(2.0);
    expect(Math.round(w * s2dBal)).toBeGreaterThanOrEqual(786);
    expect(s2dEco).toBeGreaterThanOrEqual(1.55);

    // 3D WebGL stages: >= 1.65x balanced (physical width >= 650px vs legacy 1.0x 393px!)
    const s3dUltra = resolveSmartDpr('ultra', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_3d' });
    const s3dBal = resolveSmartDpr('balanced', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_3d' });
    const s3dEco = resolveSmartDpr('eco', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_3d' });
    expect(s3dUltra).toBeGreaterThanOrEqual(1.9);
    expect(s3dBal).toBeGreaterThanOrEqual(1.65);
    expect(Math.round(w * s3dBal)).toBeGreaterThanOrEqual(650);
    expect(s3dEco).toBeGreaterThanOrEqual(1.25);

    // Background layer: strictly bounded <= 1.15x & <= 0.75M total pixels for 65%+ shader energy savings
    const bgBal = resolveSmartDpr('balanced', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'background' });
    const bgEco = resolveSmartDpr('eco', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'background' });
    expect(bgBal).toBeLessThanOrEqual(1.15);
    expect(totalPixels(w, h, bgBal)).toBeLessThanOrEqual(750_000);
    expect(bgEco).toBeLessThanOrEqual(0.9);

    // Frame cadence: background stays calm 30fps, balanced stage runs 40fps (25ms), eco runs 30fps (33.3ms)
    expect(
      resolveTargetFrameIntervalMs('balanced', {
        playing: true,
        layerRole: 'background',
        androidHealth: HEALTHY_MOBILE,
        isAndroid: true,
      })
    ).toBeCloseTo(33.3, 1);
    expect(
      resolveTargetFrameIntervalMs('balanced', {
        playing: true,
        layerRole: 'stage_2d',
        androidHealth: HEALTHY_MOBILE,
        isAndroid: true,
      })
    ).toBe(25);
    expect(
      resolveTargetFrameIntervalMs('ultra', {
        playing: true,
        layerRole: 'stage_2d',
        androidHealth: HEALTHY_MOBILE,
        isAndroid: true,
      })
    ).toBeCloseTo(16.7, 1);
  });

  it('3. Large Android tablet (1280x800 @ DPR=2.0) enforces Total Pixel Budget ceiling so GPU/VRAM never explodes', () => {
    const w = 1280;
    const h = 800;
    const rawDpr = 2.0;
    const baseOpts = { viewportH: h, androidHealth: HEALTHY_MOBILE, drsScale: 1.0, isAndroid: true };

    // 2D stages bounded strictly within budget * 1.05 (never 2560x1600 = 4.09M pixels!)
    const s2dUltra = resolveSmartDpr('ultra', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_2d' });
    const s2dBal = resolveSmartDpr('balanced', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_2d' });
    const s2dEco = resolveSmartDpr('eco', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_2d' });
    expect(totalPixels(w, h, s2dUltra)).toBeLessThanOrEqual(2_400_000 * 1.05);
    expect(totalPixels(w, h, s2dBal)).toBeLessThanOrEqual(1_650_000 * 1.05);
    expect(totalPixels(w, h, s2dEco)).toBeLessThanOrEqual(1_050_000 * 1.05);

    // 3D stages bounded strictly within 3D pixel budget * 1.05
    const s3dUltra = resolveSmartDpr('ultra', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_3d' });
    const s3dBal = resolveSmartDpr('balanced', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_3d' });
    const s3dEco = resolveSmartDpr('eco', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'stage_3d' });
    expect(totalPixels(w, h, s3dUltra)).toBeLessThanOrEqual(1_800_000 * 1.05);
    expect(totalPixels(w, h, s3dBal)).toBeLessThanOrEqual(1_250_000 * 1.05);
    expect(totalPixels(w, h, s3dEco)).toBeLessThanOrEqual(780_000 * 1.05);

    // Background strictly <= 750K pixels even on 1280x800 tablet
    const bgBal = resolveSmartDpr('balanced', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'background' });
    expect(totalPixels(w, h, bgBal)).toBeLessThanOrEqual(750_000 * 1.05);

    // Typography STILL hits full crisp 2.0x native DPR on tablet!
    const typoBal = resolveSmartDpr('balanced', w, rawDpr, 'main', 'integrated', { ...baseOpts, layerRole: 'typography' });
    expect(typoBal).toBe(2.0);
  });

  it('4. Thermal pressure trims background/3D while keeping typography crisp (>=1.75x) and DRS elastically recovers after smooth frames', () => {
    const w = 393;
    const h = 873;
    const rawDpr = 3.0;
    const warmHealth: AndroidDeviceHealth = { ...HEALTHY_MOBILE, thermalStatus: 2 };

    const coolSummary = computeAndroidResolutionSummary({
      qualityTier: 'balanced',
      viewportW: w,
      viewportH: h,
      rawDpr,
      androidHealth: HEALTHY_MOBILE,
      drsScale: 1.0,
    });
    const warmSummary = computeAndroidResolutionSummary({
      qualityTier: 'balanced',
      viewportW: w,
      viewportH: h,
      rawDpr,
      androidHealth: warmHealth,
      drsScale: 1.0,
    });

    // ThermalStatus=2 shrinks 3D & background DPR, locks 30fps, yet keeps typography >= 1.75x!
    expect(warmSummary.stage3dDpr).toBeLessThan(coolSummary.stage3dDpr);
    expect(warmSummary.backgroundDpr).toBeLessThan(coolSummary.backgroundDpr);
    expect(warmSummary.targetFps).toBeLessThanOrEqual(30);
    expect(warmSummary.typographyDpr).toBeGreaterThanOrEqual(1.75);
    expect(warmSummary.thermalLabel).toBe('机身偏热限流');

    // Android Bloom passes trimmed to 1 (balanced) / 2 (ultra) while Desktop preserves 2 / 3
    expect(resolveBloomPassCount('balanced', 0.6, true)).toBe(1);
    expect(resolveBloomPassCount('ultra', 0.6, true)).toBe(2);
    expect(resolveBloomPassCount('balanced', 0.6, false)).toBe(2);
    expect(resolveBloomPassCount('ultra', 0.6, false)).toBe(3);

    // Elastic DRS Watchdog: slow frames step DRS down 1.0 -> 0.88 -> 0.78 BEFORE downgrading qualityTier,
    // and sustained smooth frames elastically recover 0.78 -> 0.88 -> 1.0!
    const wd = new StageFrameWatchdog({
      slowThresholdMs: 44,
      requiredSlowFrames: 5,
      windowDurationMs: 2000,
      cooldownMs: 500,
      recoveryDurationMs: 1000,
      smoothThresholdMs: 32,
    });

    let now = 1000;
    let drs = 1.0;
    let tier: 'ultra' | 'balanced' | 'eco' | 'still' = 'balanced';

    // 5 slow frames -> steps DRS down to 0.88 (tier untouched!)
    let action = null;
    for (let i = 0; i < 5; i++) {
      now += 50;
      action = wd.recordMobileFrame(now, 50, tier, drs);
    }
    expect(action?.nextDrsScale).toBe(0.88);
    expect(action?.nextTier).toBeUndefined();
    drs = action!.nextDrsScale!;

    // Advance past cooldown + 5 more slow frames -> steps DRS down to 0.78 (tier still untouched!)
    now += 600;
    action = null;
    for (let i = 0; i < 5; i++) {
      now += 50;
      action = wd.recordMobileFrame(now, 50, tier, drs);
    }
    expect(action?.nextDrsScale).toBe(0.78);
    expect(action?.nextTier).toBeUndefined();
    drs = action!.nextDrsScale!;

    // Now feed continuous smooth 20ms frames for > 1000ms (60 frames) -> elastically recovers 0.78 -> 0.88!
    now += 1100;
    let recoveredAction = null;
    for (let i = 0; i < 60; i++) {
      now += 20;
      const res = wd.recordMobileFrame(now, 20, tier, drs);
      if (res?.recovered) {
        recoveredAction = res;
        break;
      }
    }
    expect(recoveredAction?.recovered).toBe(true);
    expect(recoveredAction?.nextDrsScale).toBe(0.88);
    drs = recoveredAction!.nextDrsScale!;

    // Another smooth window -> recovers all the way back to 1.0!
    let fullRecovery = null;
    for (let i = 0; i < 60; i++) {
      now += 20;
      const res = wd.recordMobileFrame(now, 20, tier, drs);
      if (res?.recovered) {
        fullRecovery = res;
        break;
      }
    }
    expect(fullRecovery?.recovered).toBe(true);
    expect(fullRecovery?.nextDrsScale).toBe(1.0);

    // Reverse check: if lagging WHILE already at DRS floor 0.78, steps down qualityTier and resets DRS to 1.0
    now += 2000;
    action = null;
    for (let i = 0; i < 5; i++) {
      now += 50;
      action = wd.recordMobileFrame(now, 50, 'balanced', 0.78);
    }
    expect(action?.nextTier).toBe('eco');
    expect(action?.nextDrsScale).toBe(1.0);
  });

  it('5. Static audit: all scattered DPR hardcodes unified, every background/lyric layer declares explicit role, and cover HD upgrade works', () => {
    const unifiedFiles = [
      'apps/renderer/src/stage/SpatialParticleUniverse.tsx',
      'apps/renderer/src/stage/core/postComposer.ts',
      'apps/renderer/src/stage/modes/EchoScrollMode.tsx',
      'apps/renderer/src/stage/modes/RainPaneMode.tsx',
      'apps/renderer/src/stage/modes/TideEditorialMode.tsx',
      'apps/renderer/src/stage/lyrics-layers/diorama/RetroVhsArcadeLayer.tsx',
      'apps/renderer/src/stage/lyrics-layers/diorama/UkiyoeScreenLayer.tsx',
      'apps/renderer/src/stage/lyrics-layers/spatial3d/CelestialArmillaryLayer.tsx',
      'apps/renderer/src/stage/lyrics-layers/optical/FerrofluidPulseLayer.tsx',
      'apps/renderer/src/stage/lyrics-layers/spatial3d/MobiusRibbonLayer.tsx',
    ];
    for (const rel of unifiedFiles) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(src, `${rel} must delegate to resolveSmartDpr / resolveStageDpr`).toMatch(/resolveSmartDpr|resolveStageDpr|resizeCanvasToParent/);
      expect(src, `${rel} must NOT hardcode legacy Math.min(window.devicePixelRatio || 1, ...)`).not.toMatch(
        /Math\.min\(\s*window\.devicePixelRatio\s*\|\|\s*1\s*,/
      );
      expect(src, `${rel} must NOT hardcode legacy Android 1.25/1 cap`).not.toContain(
        "qualityTier === 'ultra' ? Math.min(raw, 1.25) : 1"
      );
      expect(src, `${rel} must NOT hardcode Mobius Math.min(dpr, 1.35)`).not.toContain('Math.min(dpr, 1.35)');
    }

    // All background layers calling resizeCanvasToParent explicitly pass 'background'
    const bgDir = path.join(ROOT, 'apps/renderer/src/stage/backgrounds');
    for (const file of fs.readdirSync(bgDir)) {
      if (!file.endsWith('Bg.tsx')) continue;
      const src = fs.readFileSync(path.join(bgDir, file), 'utf8');
      if (src.includes('resizeCanvasToParent(')) {
        expect(src, `${file} must explicitly pass 'background' role`).toMatch(
          /resizeCanvasToParent\([^)]+,\s*'background'\s*\)/
        );
      }
    }

    // All lyric layers calling resizeCanvasToParent explicitly pass 'typography', 'stage_3d', or gl-ternary
    const walkTsx = (dir: string): string[] => {
      const out: string[] = [];
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) out.push(...walkTsx(full));
        else if (ent.name.endsWith('.tsx')) out.push(full);
      }
      return out;
    };
    const lyricLayerFiles = walkTsx(path.join(ROOT, 'apps/renderer/src/stage/lyrics-layers'));
    let checkedLyricLayers = 0;
    for (const full of lyricLayerFiles) {
      const src = fs.readFileSync(full, 'utf8');
      if (!src.includes('resizeCanvasToParent(')) continue;
      checkedLyricLayers += 1;
      const rel = path.relative(ROOT, full);
      expect(src, `${rel} must explicitly specify typography or stage_3d role`).toMatch(
        /resizeCanvasToParent\([^)]+,\s*(?:'typography'|'stage_3d'|gl\s*\?\s*'stage_3d'\s*:\s*'typography')\s*\)/
      );
    }
    expect(checkedLyricLayers).toBeGreaterThanOrEqual(24);

    // Stage cover HD upgrade helper
    expect(upgradeStageCoverUrl('https://y.gtimg.cn/music/photo_new/T002R500x500M000abc.jpg')).toBe(
      'https://y.gtimg.cn/music/photo_new/T002R800x800M000abc.jpg'
    );
    expect(upgradeStageCoverUrl('https://imge.kugou.com/stdmusic/150/20260101.jpg')).toBe(
      'https://imge.kugou.com/stdmusic/400/20260101.jpg'
    );

    // Android ScenePanel exposes mobile-native copy & live Split-DPR telemetry
    const sceneSrc = readModularSource(ROOT, 'apps/renderer/src/components/ScenePanel.tsx');
    expect(sceneSrc).toContain('android-split-dpr-telemetry');
    expect(sceneSrc).toContain('高清省电');
    expect(sceneSrc).toContain('极致原画');
    const backdropSrc = fs.readFileSync(path.join(ROOT, 'apps/renderer/src/stage/StageBackdrop.tsx'), 'utf8');
    expect(backdropSrc).toContain('recordMobileFrame');
    expect(backdropSrc).toContain('检测到移动端持续掉帧');
  });
});
