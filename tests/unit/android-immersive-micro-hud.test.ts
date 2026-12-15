// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MobileQualityGovernor } from '../../packages/android-bridge/src/mobile-governor.js';
import { createAndroidBridge } from '../../packages/android-bridge/src/index.js';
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
  resolveAndroidImmersiveStageState,
} from '../../apps/renderer/src/components/androidImmersiveMicroHudModel';

const ROOT_DIR = path.resolve(__dirname, '..', '..');

describe('Android Immersive Stage System Bar Hide & 12dp / 46% Pure-SVG Micro HUD', () => {
  it('computes exact 14.5dp ring strokeDashoffset, 100% font scale, opacity, and light/dark palettes across 0/12/82/100%', () => {
    expect(MICRO_HUD_RING_SIZE_PX).toBe(14.5);
    expect(MICRO_HUD_RING_RADIUS).toBe(5.1);
    expect(MICRO_HUD_RING_STROKE_WIDTH).toBe(1.0);
    expect(MICRO_HUD_RING_CIRCUMFERENCE).toBeCloseTo(2 * Math.PI * 5.1, 5);
    expect(MICRO_HUD_CLOCK_FONT_SIZE_PX).toBe(11.5);
    expect(MICRO_HUD_BOLT_WIDTH_PX).toBe(5.5);
    expect(MICRO_HUD_BOLT_HEIGHT_PX).toBe(8);
    expect(MICRO_HUD_DEFAULT_OPACITY).toBe(0.46);
    expect(MICRO_HUD_LOW_BATTERY_OPACITY).toBe(0.68);

    // 0% unplugged -> full circumference offset + low-battery coral alert @ 0.68
    const v0 = computeMicroHudBatteryVisuals({ batteryPercent: 0, isCharging: false, isLightStageSurface: false });
    expect(v0.dashOffset).toBeCloseTo(MICRO_HUD_RING_CIRCUMFERENCE, 4);
    expect(v0.numberFontSize).toBe(5.25);
    expect(v0.isLowBatteryAlert).toBe(true);
    expect(v0.batteryGroupOpacity).toBe(0.68);
    expect(v0.ringStroke).toBe('#ff7b72');
    expect(v0.textFill).toBe('#ff7b72');
    expect(v0.clockOpacity).toBe(0.46);

    // 12% unplugged -> coral red low-battery alert @ 0.68
    const v12 = computeMicroHudBatteryVisuals({ batteryPercent: 12, isCharging: false, isLightStageSurface: false });
    expect(v12.dashOffset).toBeCloseTo(MICRO_HUD_RING_CIRCUMFERENCE * 0.88, 4);
    expect(v12.isLowBatteryAlert).toBe(true);
    expect(v12.batteryGroupOpacity).toBe(0.68);
    expect(v12.ringStroke).toBe('#ff7b72');

    // 12% WHILE CHARGING -> NOT low-battery alert; stays calm 0.46 soft gold #ffd670
    const v12Charging = computeMicroHudBatteryVisuals({
      batteryPercent: 12,
      isCharging: true,
      isLightStageSurface: false,
    });
    expect(v12Charging.isLowBatteryAlert).toBe(false);
    expect(v12Charging.batteryGroupOpacity).toBe(0.46);
    expect(v12Charging.ringStroke).toBe('#ffd670');
    expect(v12Charging.boltFill).toBe('#ffd670');

    // 82% unplugged dark stage -> ambient 0.46 pale gold #f6e4bc, white-warm text #fffcf4
    const v82 = computeMicroHudBatteryVisuals({ batteryPercent: 82, isCharging: false, isLightStageSurface: false });
    expect(v82.dashOffset).toBeCloseTo(MICRO_HUD_RING_CIRCUMFERENCE * 0.18, 4);
    expect(v82.numberFontSize).toBe(5.25);
    expect(v82.batteryGroupOpacity).toBe(0.46);
    expect(v82.ringStroke).toBe('#f6e4bc');
    expect(v82.textFill).toBe('#fffcf4');
    expect(v82.trackStroke).toBe('rgba(255, 255, 255, 0.24)');

    // 100% full battery -> 0 dashOffset and 4.3 micro font scale so 3 digits never touch ring wall
    const v100 = computeMicroHudBatteryVisuals({ batteryPercent: 100, isCharging: true, isLightStageSurface: false });
    expect(v100.dashOffset).toBeCloseTo(0, 5);
    expect(v100.numberFontSize).toBe(4.3);
    expect(v100.ringStroke).toBe('#ffd670');

    // Light paper stage surface -> deep ink #1b1920, amber gold #9a6810 when charging, 0.20 track, 0.46 opacity
    const vLight = computeMicroHudBatteryVisuals({ batteryPercent: 74, isCharging: false, isLightStageSurface: true });
    expect(vLight.clockOpacity).toBe(0.46);
    expect(vLight.batteryGroupOpacity).toBe(0.46);
    expect(vLight.clockFill).toBe('#1b1920');
    expect(vLight.ringStroke).toBe('#1b1920');
    expect(vLight.textFill).toBe('#1b1920');
    expect(vLight.trackStroke).toBe('rgba(26, 24, 30, 0.20)');

    const vLightCharging = computeMicroHudBatteryVisuals({
      batteryPercent: 74,
      isCharging: true,
      isLightStageSurface: true,
    });
    expect(vLightCharging.ringStroke).toBe('#9a6810');
    expect(vLightCharging.boltFill).toBe('#9a6810');
  });

  it('formats strict 24-hour HH:mm wall clock strings', () => {
    expect(formatMicroHudClock(new Date(2026, 11, 16, 4, 7, 30))).toBe('04:07');
    expect(formatMicroHudClock(new Date(2026, 11, 16, 23, 59, 0))).toBe('23:59');
    expect(formatMicroHudClock(new Date(2026, 11, 16, 0, 0, 0))).toBe('00:00');
  });

  it('synchronizes Android system immersion, micro HUD visibility, and mobile bottom nav with zero ghosting', () => {
    // 1. Android Stage immersed -> hide OS bars, hide bottom nav, show micro HUD
    expect(
      resolveAndroidImmersiveStageState({
        isAndroid: true,
        page: 'stage',
        effectiveChromeVisible: false,
        hasBlockingOverlay: false,
      })
    ).toEqual({
      isAndroidImmersiveStage: true,
      wantSystemImmersive: true,
      showMicroHud: true,
      hideMobileBottomNav: true,
    });

    // 2. Wake chrome on Stage -> immediately restore OS bars, restore bottom nav, hide micro HUD (zero ghosting!)
    expect(
      resolveAndroidImmersiveStageState({
        isAndroid: true,
        page: 'stage',
        effectiveChromeVisible: true,
        hasBlockingOverlay: false,
      })
    ).toEqual({
      isAndroidImmersiveStage: false,
      wantSystemImmersive: false,
      showMicroHud: false,
      hideMobileBottomNav: false,
    });

    // 3. Any modal/drawer open on Stage -> restore OS bars & hide micro HUD immediately
    expect(
      resolveAndroidImmersiveStageState({
        isAndroid: true,
        page: 'stage',
        effectiveChromeVisible: false,
        hasBlockingOverlay: true,
      })
    ).toEqual({
      isAndroidImmersiveStage: false,
      wantSystemImmersive: false,
      showMicroHud: false,
      hideMobileBottomNav: true,
    });

    // 4. Navigate to Home or Library -> restore OS bars & keep bottom nav visible
    expect(
      resolveAndroidImmersiveStageState({
        isAndroid: true,
        page: 'home',
        effectiveChromeVisible: true,
        hasBlockingOverlay: false,
      })
    ).toEqual({
      isAndroidImmersiveStage: false,
      wantSystemImmersive: false,
      showMicroHud: false,
      hideMobileBottomNav: false,
    });

    // 5. Desktop/Web host -> NEVER triggers Android system immersion or micro HUD
    expect(
      resolveAndroidImmersiveStageState({
        isAndroid: false,
        page: 'stage',
        effectiveChromeVisible: false,
        hasBlockingOverlay: false,
      })
    ).toEqual({
      isAndroidImmersiveStage: false,
      wantSystemImmersive: false,
      showMicroHud: false,
      hideMobileBottomNav: true,
    });
  });

  it('tracks isCharging state across MobileQualityGovernor and AndroidBridge cold-start & broadcast events', async () => {
    const gov = new MobileQualityGovernor('balanced');
    expect(gov.getSnapshot().isCharging).toBe(false);

    const s1 = gov.updateDeviceHealth({ batteryPercent: 54, isCharging: true, lowPowerMode: false });
    expect(s1.batteryPercent).toBe(54);
    expect(s1.isCharging).toBe(true);

    const s2 = gov.updateDeviceHealth({ batteryPercent: 53, isCharging: false });
    expect(s2.batteryPercent).toBe(53);
    expect(s2.isCharging).toBe(false);

    // Bridge cold-start getDeviceHealth() seeds isCharging before any batteryChanged event fires
    const listeners = new Map<string, Array<(data: Record<string, unknown>) => void>>();
    const bridge = createAndroidBridge({
      flavor: 'direct',
      skipDemoSeed: true,
      dbName: 'test-micro-hud-seed',
      plugins: {
        AuruneSystem: {
          hapticFeedback: vi.fn(async () => undefined),
          setKeepScreenOn: vi.fn(async () => undefined),
          setImmersiveMode: vi.fn(async ({ enabled }) => ({ enabled })),
          getDeviceHealth: vi.fn(async () => ({
            batteryPercent: 63,
            isCharging: true,
            lowPowerMode: false,
            thermalStatus: 0,
          })),
          saveToGallery: vi.fn(async () => ({ saved: true })),
          shareMedia: vi.fn(async () => ({ shared: true })),
          addListener: vi.fn((ev: string, fn: (data: Record<string, unknown>) => void) => {
            const arr = listeners.get(ev) ?? [];
            arr.push(fn);
            listeners.set(ev, arr);
            return { remove: () => undefined };
          }),
        },
      },
    });

    const boot = await bridge.getBootstrap();
    expect(boot.gpuInfo?.mobileHealth?.batteryPercent).toBe(63);
    expect(boot.gpuInfo?.mobileHealth?.isCharging).toBe(true);

    let lastSnap: Record<string, unknown> | null = null;
    bridge.onEvent('android:health', (p) => {
      lastSnap = p as Record<string, unknown>;
    });
    for (const fn of listeners.get('batteryChanged') ?? []) {
      fn({ batteryPercent: 64, isCharging: false, lowPowerMode: false });
    }
    expect(lastSnap).toMatchObject({ batteryPercent: 64, isCharging: false });
  });

  it('verifies MainActivity cutout/insets, AuruneSystemPlugin zero-new-permission battery broadcasts, Pure-SVG HUD markup, and App/CSS anti-jump wiring', () => {
    const mainActivityKt = fs.readFileSync(
      path.join(ROOT_DIR, 'apps/android/android/app/src/main/java/com/meloharbor/aurune/MainActivity.kt'),
      'utf8'
    );
    expect(mainActivityKt).toContain('LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS');
    expect(mainActivityKt).toContain('LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES');
    expect(mainActivityKt).toContain('BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE');
    expect(mainActivityKt).toContain('WindowInsetsCompat.Type.systemBars()');
    expect(mainActivityKt).toContain('WindowInsetsCompat.Type.displayCutout()');
    expect(mainActivityKt).toContain('RoundedCorner.POSITION_TOP_LEFT');
    expect(mainActivityKt).toContain('displayCutoutCompat.boundingRects');
    expect(mainActivityKt).toContain('aurune:nativeImmersiveChanged');
    expect(mainActivityKt).toContain('--mh-cutout-top');
    expect(mainActivityKt).toContain('--mh-cutout-left');
    expect(mainActivityKt).toContain('--mh-cutout-right');
    expect(mainActivityKt).toContain('--mh-stable-safe-top');
    expect(mainActivityKt).toContain('auruneImmersive');

    const overlayPluginKt = fs.readFileSync(
      path.join(ROOT_DIR, 'apps/android/android/app/src/main/java/com/meloharbor/aurune/overlay/AuruneOverlayPlugin.kt'),
      'utf8'
    );
    expect(overlayPluginKt).toContain('if (liveBars != null)');
    expect(overlayPluginKt).toContain('.put("stableTop"');
    expect(overlayPluginKt).toContain('.put("cutoutTop"');

    const systemPluginKt = fs.readFileSync(
      path.join(ROOT_DIR, 'apps/android/android/app/src/main/java/com/meloharbor/aurune/system/AuruneSystemPlugin.kt'),
      'utf8'
    );
    expect(systemPluginKt).toContain('Intent.ACTION_BATTERY_CHANGED');
    expect(systemPluginKt).toContain('Intent.ACTION_POWER_CONNECTED');
    expect(systemPluginKt).toContain('Intent.ACTION_POWER_DISCONNECTED');
    expect(systemPluginKt).toContain('PowerManager.ACTION_POWER_SAVE_MODE_CHANGED');
    expect(systemPluginKt).toContain('lastReportedIsCharging');
    expect(systemPluginKt).toContain('.put("isCharging"');
    expect(systemPluginKt).toContain('BATTERY_STATUS_CHARGING');
    expect(systemPluginKt).toContain('BATTERY_STATUS_FULL');

    // Zero new Android permissions added to AndroidManifest.xml
    const manifestXml = fs.readFileSync(
      path.join(ROOT_DIR, 'apps/android/android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    expect(manifestXml).not.toContain('BATTERY_STATS');
    expect(manifestXml).not.toContain('DEVICE_POWER');

    // Pure-SVG Micro HUD component contract
    const microHudTsx = fs.readFileSync(
      path.join(ROOT_DIR, 'apps/renderer/src/components/AndroidImmersiveMicroHud.tsx'),
      'utf8'
    );
    expect(microHudTsx).toContain('data-testid="android-immersive-micro-hud"');
    expect(microHudTsx).toContain('data-testid="android-immersive-clock"');
    expect(microHudTsx).toContain('data-testid="android-immersive-battery"');
    expect(microHudTsx).toContain('data-testid="android-immersive-charging-icon"');
    expect(microHudTsx).toContain('viewBox="0 0 12 12"');
    expect(microHudTsx).toContain('viewBox="0 0 9 13"');
    expect(microHudTsx).toContain('dominantBaseline="central"');
    expect(microHudTsx).toContain('pointerEvents: \'none\'');
    expect(microHudTsx).toContain('zIndex: 65');
    expect(microHudTsx).toContain('getDeviceHealth');
    expect(microHudTsx).toContain('getBattery');
    expect(microHudTsx).toContain('visibilitychange');

    // App.tsx & mobile.css wiring
    const appTsx = fs.readFileSync(path.join(ROOT_DIR, 'apps/renderer/src/App.tsx'), 'utf8');
    expect(appTsx).toContain('AndroidImmersiveMicroHud');
    expect(appTsx).toContain('resolveAndroidImmersiveStageState');
    expect(appTsx).toContain('setImmersiveMode');
    expect(appTsx).toContain('mh-mobile-nav-hidden');
    expect(appTsx).toContain('ev.isPrimary === false');
    expect(appTsx).toContain('aurune:nativeImmersiveChanged');

    const storeTs = fs.readFileSync(path.join(ROOT_DIR, 'apps/renderer/src/stores/usePlayerStore.ts'), 'utf8');
    expect(storeTs).toContain('AuruneSystem?.getDeviceHealth');
    expect(storeTs).toContain('isCharging:');

    const mobileCss = fs.readFileSync(path.join(ROOT_DIR, 'apps/renderer/src/styles/mobile.css'), 'utf8');
    expect(mobileCss).toContain('--mh-cutout-top');
    expect(mobileCss).toContain('--mh-stable-safe-top');
    expect(mobileCss).toContain('.mh-mobile-bottom-nav.mh-mobile-nav-hidden');
  });
});
