// SPDX-License-Identifier: GPL-3.0-only

import type { QualityTier } from './types.js';

export type GpuHardwareClass = 'discrete' | 'integrated' | 'software';

export interface AndroidDeviceHealth {
  visibility: 'foreground' | 'background';
  gpuSuspended: boolean;
  batteryPercent: number;
  isCharging?: boolean;
  lowPowerMode: boolean;
  thermalStatus: number; // 0=NONE, 1=LIGHT, 2=MODERATE, 3=SEVERE, 4=CRITICAL
  effectiveTier: QualityTier;
  maxDpr: number;
}

export interface GpuInfo {
  adapter: string;
  isDiscrete: boolean;
  recommendedTier: QualityTier;
  gpuClass?: GpuHardwareClass;
  isSoftwareRenderer?: boolean;
  onBattery?: boolean;
  hardwareAcceleration?: boolean;
  mobileHealth?: AndroidDeviceHealth;
}

export interface GpuClassifyInput {
  adapter: string;
  vendorIds?: number[];
  hardwareAcceleration?: boolean;
  onBattery?: boolean;
  cpuCores?: number;
  deviceMemoryGb?: number;
}

const SOFTWARE_RENDERER_RE =
  /swiftshader|microsoft basic|basic render|llvmpipe|softpipe|lavapipe|software|angle.*warp|\bwarp\b|gdi generic|virtualbox|vmware|parallels|remote display|rdpdd|citrix|\bqxl\b|virtio|bochs|dummy|svga3d|subzero/i;

const DISCRETE_GPU_RE =
  /nvidia|geforce|\brtx\b|\bgtx\b|quadro|\btitan\b|radeon\s+rx|radeon\s+pro|firepro|radeon\s+vii|\barc\s+[ab]\d{3}/i;

const LOW_POWER_IGPU_RE =
  /\buhd\b|hd\s+graphics|vega\s*[3678]\b|radeon\s+610m|intel\(r\)\s+graphics\b|celeron|pentium|mali-g5|adreno\s*[456]\d\d/i;

const APPLE_VENDOR_ID = 0x106b;
const APPLE_PRO_MAX_ULTRA_RE = /apple\s+m\d+\s+(?:pro|max|ultra)/i;
const APPLE_SILICON_RE = /apple\s+(?:m\d+|gpu)/i;

const INTEGRATED_GPU_RE =
  /intel|iris|uhd|hd\s+graphics|arc\s+graphics|radeon\(tm\)\s+graphics|radeon\s+graphics|vega|610m|660m|680m|740m|760m|780m|880m|890m|apple\s+m[1-9]|apple\s+gpu|adreno|mali|powervr/i;

/**
 * Classifies host GPU hardware into Discrete / Ultrabook Integrated / Software (No-GPU),
 * recommending the optimal initial quality tier to protect thin-and-light laptops & GPU-less PCs.
 */
export function classifyGpuHardware(input: GpuClassifyInput): GpuInfo {
  const rawAdapter = (input.adapter || '').trim();
  const hwAccelEnabled = input.hardwareAcceleration !== false;
  const onBattery = Boolean(input.onBattery);
  const vendorIds = input.vendorIds ?? [];
  const cpuCores = typeof input.cpuCores === 'number' && Number.isFinite(input.cpuCores) ? input.cpuCores : 8;
  const memGb =
    typeof input.deviceMemoryGb === 'number' && Number.isFinite(input.deviceMemoryGb) ? input.deviceMemoryGb : 16;

  // 1. Hardware acceleration disabled OR software/virtual renderer -> Zero-GPU Still Mode
  if (!hwAccelEnabled || SOFTWARE_RENDERER_RE.test(rawAdapter) || (!rawAdapter && vendorIds.length === 0)) {
    return {
      adapter: rawAdapter || (hwAccelEnabled ? 'CPU Software Renderer' : 'Hardware Acceleration Disabled (CPU)'),
      isDiscrete: false,
      recommendedTier: 'still',
      gpuClass: 'software',
      isSoftwareRenderer: true,
      onBattery,
      hardwareAcceleration: hwAccelEnabled,
    };
  }

  // 2. Discrete desktop/workstation GPU (NVIDIA / AMD RX / Intel Arc discrete)
  const hasNvidiaVendor = vendorIds.includes(0x10de);
  const hasAmdDiscrete =
    DISCRETE_GPU_RE.test(rawAdapter) ||
    (vendorIds.includes(0x1002) && !INTEGRATED_GPU_RE.test(rawAdapter));
  if (hasNvidiaVendor || hasAmdDiscrete) {
    return {
      adapter: rawAdapter || 'Discrete GPU',
      isDiscrete: true,
      recommendedTier: onBattery ? 'eco' : 'ultra',
      gpuClass: 'discrete',
      isSoftwareRenderer: false,
      onBattery,
      hardwareAcceleration: true,
    };
  }

  // 2.5 Apple Silicon Unified Memory GPUs (vendorId 0x106b or Apple M1-M4 / Apple GPU)
  const isAppleSilicon = vendorIds.includes(APPLE_VENDOR_ID) || APPLE_SILICON_RE.test(rawAdapter);
  if (isAppleSilicon) {
    const isHighPowerApple =
      APPLE_PRO_MAX_ULTRA_RE.test(rawAdapter) ||
      (vendorIds.includes(APPLE_VENDOR_ID) && cpuCores >= 10 && memGb >= 24);
    if (isHighPowerApple) {
      return {
        adapter: rawAdapter || 'Apple Silicon GPU',
        isDiscrete: true,
        recommendedTier: onBattery ? 'balanced' : 'ultra',
        gpuClass: 'discrete',
        isSoftwareRenderer: false,
        onBattery,
        hardwareAcceleration: true,
      };
    }
    return {
      adapter: rawAdapter || 'Apple Silicon GPU',
      isDiscrete: false,
      recommendedTier: onBattery ? 'eco' : 'balanced',
      gpuClass: 'integrated',
      isSoftwareRenderer: false,
      onBattery,
      hardwareAcceleration: true,
    };
  }

  // 3. Ultrabook / Laptop Integrated GPU (Intel UHD/Iris Xe, AMD Radeon iGPU)
  const isEntryUltrabook =
    LOW_POWER_IGPU_RE.test(rawAdapter) || cpuCores <= 4 || memGb <= 8;
  const recommendedTier: QualityTier = onBattery || isEntryUltrabook ? 'eco' : 'balanced';

  return {
    adapter: rawAdapter || 'Integrated Graphics',
    isDiscrete: false,
    recommendedTier,
    gpuClass: 'integrated',
    isSoftwareRenderer: false,
    onBattery,
    hardwareAcceleration: true,
  };
}

/** Gracefully steps down one quality tier when thermal throttling or sustained low FPS is detected. */
export function stepDownQualityTier(current: QualityTier): QualityTier {
  if (current === 'ultra') return 'balanced';
  if (current === 'balanced') return 'eco';
  return 'still';
}

export function formatGpuClassLabel(gpuClass?: GpuHardwareClass): string {
  if (gpuClass === 'discrete') return '独立显卡';
  if (gpuClass === 'software') return '无GPU / 软件渲染';
  return '轻薄本核显';
}
