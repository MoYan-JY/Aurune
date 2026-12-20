// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyGpuHardware,
  formatGpuClassLabel,
  stepDownQualityTier,
} from '@meloharbor/shared';
import {
  StageFrameWatchdog,
  resolveSmartDpr,
  resolveTargetFrameIntervalMs,
} from '../../apps/renderer/src/stage/stagePerfGovernor';

describe('v3.1 Ultrabook & GPU-less / Software-Rendering Optimization Suite', () => {
  it('classifies discrete GPUs, ultrabook integrated GPUs, battery power, and GPU-less software renderers accurately', () => {
    // 1. Desktop RTX discrete GPU on AC -> ultra
    const rtxAc = classifyGpuHardware({
      adapter: 'NVIDIA GeForce RTX 4070',
      vendorIds: [0x10de],
      hardwareAcceleration: true,
      onBattery: false,
      cpuCores: 16,
      deviceMemoryGb: 32,
    });
    expect(rtxAc.gpuClass).toBe('discrete');
    expect(rtxAc.isDiscrete).toBe(true);
    expect(rtxAc.isSoftwareRenderer).toBe(false);
    expect(rtxAc.recommendedTier).toBe('ultra');

    // 2. Gaming laptop discrete GPU unplugged on battery -> eco
    const rtxBat = classifyGpuHardware({
      adapter: 'NVIDIA GeForce RTX 4060 Laptop GPU',
      vendorIds: [0x10de],
      hardwareAcceleration: true,
      onBattery: true,
    });
    expect(rtxBat.gpuClass).toBe('discrete');
    expect(rtxBat.recommendedTier).toBe('eco');

    // 3. Entry Intel UHD ultrabook on AC -> eco (low-power iGPU!)
    const uhd = classifyGpuHardware({
      adapter: 'Intel(R) UHD Graphics 620',
      vendorIds: [0x8086],
      hardwareAcceleration: true,
      onBattery: false,
      cpuCores: 8,
      deviceMemoryGb: 16,
    });
    expect(uhd.gpuClass).toBe('integrated');
    expect(uhd.isDiscrete).toBe(false);
    expect(uhd.recommendedTier).toBe('eco');

    // 4. Strong Intel Iris Xe / AMD 780M ultrabook on AC -> balanced; on battery -> eco
    const irisAc = classifyGpuHardware({
      adapter: 'Intel(R) Iris(R) Xe Graphics',
      vendorIds: [0x8086],
      hardwareAcceleration: true,
      onBattery: false,
      cpuCores: 12,
      deviceMemoryGb: 16,
    });
    expect(irisAc.gpuClass).toBe('integrated');
    expect(irisAc.recommendedTier).toBe('balanced');

    const irisBat = classifyGpuHardware({
      adapter: 'Intel(R) Iris(R) Xe Graphics',
      vendorIds: [0x8086],
      hardwareAcceleration: true,
      onBattery: true,
      cpuCores: 12,
      deviceMemoryGb: 16,
    });
    expect(irisBat.recommendedTier).toBe('eco');

    // 5. GPU-less / SwiftShader / Microsoft Basic Render Driver / Disabled HW Acceleration -> software + still
    for (const bad of [
      { adapter: 'Google SwiftShader', hardwareAcceleration: true },
      { adapter: 'Microsoft Basic Render Driver', hardwareAcceleration: true },
      { adapter: 'llvmpipe (LLVM 15.0.7)', hardwareAcceleration: true },
      { adapter: 'NVIDIA GeForce RTX 4070', hardwareAcceleration: false },
      { adapter: '', vendorIds: [], hardwareAcceleration: true },
    ]) {
      const res = classifyGpuHardware(bad);
      expect(res.gpuClass).toBe('software');
      expect(res.isSoftwareRenderer).toBe(true);
      expect(res.recommendedTier).toBe('still');
    }

    expect(formatGpuClassLabel('discrete')).toBe('独立显卡');
    expect(formatGpuClassLabel('integrated')).toBe('轻薄本核显');
    expect(formatGpuClassLabel('software')).toBe('无GPU / 软件渲染');
    expect(stepDownQualityTier('ultra')).toBe('balanced');
    expect(stepDownQualityTier('balanced')).toBe('eco');
    expect(stepDownQualityTier('eco')).toBe('still');
    expect(stepDownQualityTier('still')).toBe('still');
  });

  it('enforces pause-idle 4fps, eco/battery 30fps, hidden suspend, and 2.8K ultrabook smart DPR scaling', () => {
    // Hidden tab/window -> complete suspend (Infinity)
    expect(resolveTargetFrameIntervalMs('ultra', { playing: true, hidden: true })).toBe(Number.POSITIVE_INFINITY);
    // Still / software -> event-driven only
    expect(resolveTargetFrameIntervalMs('still', { playing: true })).toBe(Number.POSITIVE_INFINITY);
    expect(resolveTargetFrameIntervalMs('balanced', { playing: true, gpuClass: 'software' })).toBe(Number.POSITIVE_INFINITY);
    // Paused -> complete 0-FPS freeze by default (explicit freezeOnPause: false yields 250ms)
    expect(resolveTargetFrameIntervalMs('ultra', { playing: false })).toBe(Number.POSITIVE_INFINITY);
    expect(resolveTargetFrameIntervalMs('ultra', { playing: false, freezeOnPause: false })).toBe(250);
    // Eco or laptop battery -> 30 FPS (33.3ms)
    expect(resolveTargetFrameIntervalMs('eco', { playing: true })).toBeCloseTo(33.3, 1);
    expect(resolveTargetFrameIntervalMs('ultra', { playing: true, onBattery: true })).toBeCloseTo(33.3, 1);
    // Video export -> never throttled
    expect(resolveTargetFrameIntervalMs('eco', { playing: false, hidden: true, surface: 'video_export' })).toBe(0);

    // 2.8K OLED ultrabook (viewportW 1920, rawDpr 2.0) in eco -> 0.8x backing scale
    expect(resolveSmartDpr('eco', 1920, 2.0, 'main', 'integrated')).toBe(0.8);
    expect(resolveSmartDpr('eco', 1280, 2.0, 'main', 'integrated')).toBe(1.0);
    expect(resolveSmartDpr('balanced', 1920, 2.0, 'main', 'integrated')).toBe(1.0);
    expect(resolveSmartDpr('still', 2560, 2.0, 'main', 'software')).toBe(1.0);
  });

  it('StageFrameWatchdog steps down on sustained <22fps lag while ignoring isolated tab-switch spikes', () => {
    const wd = new StageFrameWatchdog({
      slowThresholdMs: 46,
      requiredSlowFrames: 40,
      windowDurationMs: 5000,
      cooldownMs: 10000,
    });

    // Isolated 2-second tab-switch spike must NOT trigger downgrade
    expect(wd.recordFrame(2000, 2000, 'ultra')).toBeNull();
    // Normal 60fps frames must NOT trigger downgrade
    for (let i = 0; i < 60; i++) {
      expect(wd.recordFrame(2100 + i * 16.6, 16.6, 'ultra')).toBeNull();
    }

    // Sustained 18fps lag (55ms per frame) triggers 1-step downgrade ultra -> balanced
    let downgraded: string | null = null;
    for (let i = 0; i < 45; i++) {
      const res = wd.recordFrame(4000 + i * 55, 55, 'ultra');
      if (res) {
        downgraded = res;
        break;
      }
    }
    expect(downgraded).toBe('balanced');

    // Immediate slow frames within cooldown must NOT double-downgrade
    for (let i = 0; i < 45; i++) {
      expect(wd.recordFrame(7000 + i * 55, 55, 'balanced')).toBeNull();
    }

    // After cooldown expires, sustained lag steps balanced -> eco
    let secondDowngrade: string | null = null;
    for (let i = 0; i < 45; i++) {
      const res = wd.recordFrame(18000 + i * 55, 55, 'balanced');
      if (res) {
        secondDowngrade = res;
        break;
      }
    }
    expect(secondDowngrade).toBe('eco');
  });

  it('verifies Zero-GPU bypass, single-layer eco backdrop, CSS backdrop-filter disable, MeloGlass RAF guard, battery IPC & UI presets', () => {
    const hostSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/StageHostCanvas.tsx'),
      'utf8'
    );
    expect(hostSrc).toContain('qualityTier === \'still\' || zeroGpuBypass');
    expect(hostSrc).toContain('<MinimalStillMode');

    const layeredSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/LayeredStageHost.tsx'),
      'utf8'
    );
    expect(layeredSrc).toContain('useEcoCssBackdrop');
    expect(layeredSrc).toContain('eco-css-stage-backdrop');

    const cssSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/styles/global.css'),
      'utf8'
    );
    expect(cssSrc).toContain("html[data-perf-tier='eco']");
    expect(cssSrc).toContain("html[data-perf-tier='still']");
    expect(cssSrc).toContain('backdrop-filter: none !important;');

    const glassSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/glass/MeloGlass.tsx'),
      'utf8'
    );
    expect(glassSrc).toContain("const isLowPowerTier = qualityTier === 'eco' || qualityTier === 'still'");

    const mainSrc = readModularSource(process.cwd(), 'apps/desktop/src/main.ts');
    expect(mainSrc).toContain('classifyGpuHardware');
    expect(mainSrc).toContain("powerMonitor.on('on-battery'");
    expect(mainSrc).toContain("system:powerState");

    const sceneSrc = readModularSource(process.cwd(), 'apps/renderer/src/components/ScenePanel.tsx');
    expect(sceneSrc).toContain('preset-ultrabook-eco');
    expect(sceneSrc).toContain('preset-zero-gpu-still');
    expect(sceneSrc).toContain('toggle-auto-quality-tier');
  });
});
