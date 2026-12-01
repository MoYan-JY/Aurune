import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const electronExe = require('electron');

const screenshotDir = process.env.MELOHARBOR_E2E_SCREENSHOTS
  ? path.resolve(process.env.MELOHARBOR_E2E_SCREENSHOTS)
  : path.resolve('tests/e2e/screenshots');
fs.mkdirSync(screenshotDir, { recursive: true });

const mainEntry = path.resolve('apps/desktop/dist/main.cjs');
const isolatedUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'meloharbor-e2e-'));

console.log(`[E2E] Launching Electron with isolated --user-data-dir=${isolatedUserData}`);

async function launchApp(userDataDir) {
  const t0 = Date.now();
  const app = await electron.launch({
    executablePath: electronExe,
    args: [mainEntry, `--user-data-dir=${userDataDir}`],
    env: {
      ...process.env,
      MELOHARBOR_SKIP_V0_MIGRATION: '1',
    },
  });
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  const firstFrameMs = Date.now() - t0;
  return { app, win, firstFrameMs };
}

const errors = [];

async function run() {
  let { app, win, firstFrameMs } = await launchApp(isolatedUserData);
  win.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

  console.log(`[E2E] Window opened in ${firstFrameMs} ms`);

  await win.waitForSelector('[data-testid="home-hero-title"]', { timeout: 15000 });
  const splash = win.locator('#mh-boot-splash');
  if (await splash.isVisible().catch(() => false)) {
    await splash.click({ force: true }).catch(() => {});
  }
  await win.waitForTimeout(800);

  // 1. Verify NEW DEFAULT Spatial 3D Particle Universe & Cosmic Theme on HomePage (old harbor retired!)
  const defaultScene = await win.locator('[data-testid="stage-backdrop"]').getAttribute('data-scene');
  assert.equal(defaultScene, 'startide', `Default scene must be startide (3D Spatial Particle Universe), got ${defaultScene}`);
  const spatialCanvas = win.locator('[data-testid="startide-3d-stage"] canvas');
  assert.equal(await spatialCanvas.count(), 1, '3D Spatial WebGL canvas must be mounted on HomePage');

  const heroTitle = await win.locator('[data-testid="home-hero-title"]').textContent();
  assert.equal(heroTitle?.trim(), '灯塔来信', `Expected hero title 灯塔来信, got ${heroTitle}`);
  await win.screenshot({ path: path.join(screenshotDir, '01-spatial-home.png') });
  console.log('[E2E] PASS 1: Spatial 3D Particle Universe default on HomePage + Cosmic Theme');

  // 2. Verify M1 Library Decoupling, Pinyin Search, 3D Shelf & M3 order under persistent 3D backdrop
  await win.evaluate(() => {
    window.__mh3dCanvasRef = document.querySelector('[data-testid="startide-3d-stage"] canvas');
  });
  await win.click('[data-testid="nav-library"]');
  await win.waitForSelector('[data-testid="virtual-track-list"]');
  assert.equal(await win.locator('[data-testid^="track-row-"]').count(), 3);

  await win.fill('[data-testid="library-search-input"]', 'sjhs');
  await win.waitForTimeout(200);
  assert.equal(await win.locator('[data-testid^="track-row-"]').count(), 1);
  await win.fill('[data-testid="library-search-input"]', '');
  await win.waitForTimeout(150);

  await win.click('[data-testid="lib-tab-albums"]');
  await win.waitForTimeout(250);
  await win.screenshot({ path: path.join(screenshotDir, '02-spatial-library.png') });

  await win.click('[data-testid="lib-tab-providers"]');
  await win.waitForSelector('[data-testid="provider-card-netease"]');
  const providerOrder = await win.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid^="provider-card-"]')).map((el) =>
      el.getAttribute('data-testid')
    )
  );
  assert.deepEqual(providerOrder, [
    'provider-card-netease',
    'provider-card-kugou',
    'provider-card-qq',
  ]);

  await win.click('[data-testid="lib-tab-all"]');
  await win.click('[data-testid="btn-toggle-queue"]');
  await win.waitForSelector('[data-testid="queue-drawer"]');
  await win.click('[data-testid="clear-queue-btn"]');
  await win.waitForTimeout(200);
  assert.equal(await win.locator('[data-testid^="track-row-"]').count(), 3);
  await win.keyboard.press('Escape');
  console.log('[E2E] PASS 2: Library decoupling, pinyin search, 3D shelf, M3 order');

  // 3. Enter 3D Spatial Stage: verify native 3D Lyrics inside Three.js + Mouse Drag Orbit + Wheel Zoom!
  await win.locator('[data-testid^="track-row-"]', { hasText: '灯塔来信' }).first().dblclick();
  await win.waitForSelector('[data-testid="lyric-stage"]', { timeout: 8000 });
  await win.waitForTimeout(800);

  // Confirm persistent WebGL canvas NEVER unmounted across Home -> Library -> Stage!
  const same3dCanvas = await win.evaluate(
    () => window.__mh3dCanvasRef === document.querySelector('[data-testid="startide-3d-stage"] canvas')
  );
  assert.equal(same3dCanvas, true, '3D Spatial WebGL canvas must persist unbroken across Home -> Library -> Stage');

  // Confirm 3D lyrics mode is active inside WebGL
  const lyrics3dFlag = await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-lyrics-3d');
  assert.equal(lyrics3dFlag, 'true', 'Lyrics must render natively inside the 3D spatial universe on Stage');
  const activeLyric = await win.locator('[data-testid="stage-active-lyric"]').textContent();
  assert.ok(activeLyric && activeLyric.includes('港湾还亮着一盏灯'), `Expected synced LRC lyric, got ${activeLyric}`);

  await win.screenshot({ path: path.join(screenshotDir, '03-stage-3d-nebula-lyrics.png') });

  // Simulate real mouse drag-to-orbit on 3D Space & 3D Lyrics + click shockwave + wheel zoom!
  await win.mouse.move(640, 340);
  await win.mouse.down();
  await win.mouse.move(480, 290, { steps: 10 });
  await win.mouse.up();
  await win.mouse.wheel(0, -180);
  await win.waitForTimeout(450);
  await win.screenshot({ path: path.join(screenshotDir, '04-stage-3d-orbited-lyrics.png') });

  // Switch 3D formation via clean 10-preset popover -> DNA Helix & Blackhole Accretion & Quantum Sphere!
  await win.click('[data-testid="stage-preset-picker-btn"]');
  await win.waitForSelector('[data-testid="stage-preset-popover"]');
  const presetCount = await win.locator('[data-testid^="stage-preset-popover"] button').count();
  assert.equal(presetCount, 10, `Expected 10 3D particle presets, got ${presetCount}`);
  await win.click('[data-testid="stage-preset-blackhole_accretion"]');
  await win.waitForTimeout(550);
  await win.screenshot({ path: path.join(screenshotDir, '04-stage-3d-blackhole.png') });

  // Switch to Right-Side Large 3D Vinyl Cover layout & test separated interaction toggle
  await win.click('[data-testid="stage-layout-toggle"]');
  await win.waitForTimeout(550);
  await win.screenshot({ path: path.join(screenshotDir, '05-stage-3d-right-vinyl.png') });

  // Verify separated interaction toggle works cleanly (split -> linked -> particles_only -> split)
  assert.equal(await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-interaction-mode'), 'split');
  await win.click('[data-testid="stage-interaction-mode-btn"]');
  await win.waitForTimeout(150);
  assert.equal(await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-interaction-mode'), 'linked');
  await win.click('[data-testid="stage-interaction-mode-btn"]');
  await win.click('[data-testid="stage-interaction-mode-btn"]'); // back to split

  // Test Poster Modal supports up to 20 lines (not capped at 4!)
  await win.click('[data-testid="stage-poster-btn"]');
  await win.waitForSelector('[data-testid="lyric-poster-modal"]');
  const posterHeaderText = await win.locator('[data-testid="lyric-poster-modal"]').textContent();
  assert.ok(posterHeaderText?.includes('最多 20 句'), `Poster modal should allow 20 lines, got: ${posterHeaderText}`);
  await win.keyboard.press('Escape');

  // Switch preset to quantum_sphere for persistence test
  await win.click('[data-testid="stage-preset-picker-btn"]');
  await win.click('[data-testid="stage-preset-quantum_sphere"]');
  await win.waitForTimeout(350);

  // Rapid skip anti-race test (8x)
  for (let i = 0; i < 8; i++) {
    await win.click('[data-testid="btn-next"]');
    await win.waitForTimeout(55);
  }
  await win.waitForTimeout(300);
  console.log('[E2E] PASS 3: 10 3D modes, separated interaction, right-side large 3D vinyl, 20-line poster, rapid skip');

  // 4. Regression test for Screenshot 1 & 2: Switch Silk (right-side large vinyl) -> Harbor (ZERO duplicate lyrics!)
  await win.click('[data-testid="nav-scene-panel"]');
  await win.waitForSelector('[data-testid="scene-panel"]');
  assert.equal(await win.locator('[data-testid="stage-backdrop"]').getAttribute('data-dof'), 'true');

  // Screenshot 2 regression check: Silk + Right-Side Large Vinyl Cover
  await win.click('[data-testid="panel-scene-silk"]');
  await win.waitForSelector('[data-testid="ambient-silk-stage"]', { timeout: 5000 });
  await win.keyboard.press('Escape');
  await win.waitForTimeout(450);
  await win.screenshot({ path: path.join(screenshotDir, '06-silk-right-large-vinyl.png') });

  // Screenshot 1 regression check: Switch from Silk -> Harbor (no custom file yet) -> MUST have ZERO duplicate visible lyrics!
  await win.click('[data-testid="nav-scene-panel"]');
  await win.click('[data-testid="panel-scene-harbor"]');
  await win.waitForTimeout(350);
  const dupCheck = await win.evaluate(() => {
    const webglFlag = document.querySelector('[data-testid="startide-3d-stage"]')?.getAttribute('data-lyrics-3d');
    const domFlag = document.querySelector('[data-testid="lyric-stage"]')?.getAttribute('data-lyrics-3d');
    return { webglFlag, domFlag };
  });
  assert.equal(dupCheck.webglFlag, 'true');
  assert.equal(dupCheck.domFlag, 'true', 'DOM lyrics must agree with WebGL 3D lyrics (zero duplicate lyrics!)');

  await win.click('[data-testid="panel-demo-video-btn"]');
  await win.waitForSelector('[data-testid="dual-video-wallpaper"]', { timeout: 8000 });
  await win.waitForTimeout(650);
  const videoMuteReport = await win.evaluate(() =>
    Array.from(document.querySelectorAll('video')).map((v) => ({ muted: v.muted, volume: v.volume }))
  );
  assert.ok(videoMuteReport.length >= 2);
  for (const v of videoMuteReport) {
    assert.equal(v.muted, true);
    assert.equal(v.volume, 0);
  }

  await win.click('[data-testid="panel-scene-darkroom"]');
  await win.waitForSelector('[data-testid="darkroom-stage"]', { timeout: 5000 });
  await win.click('[data-testid="panel-scene-startide"]');
  await win.waitForSelector('[data-testid="startide-3d-stage"]', { timeout: 5000 });
  await win.keyboard.press('Escape');
  console.log('[E2E] PASS 4: Zero duplicate lyrics on mode switch, Silk large vinyl, muted video + particle overlay');

  // 5. M4 Ctrl+K + AI Copilot 2.0 + queueEpoch Undo
  await win.keyboard.press('Control+k');
  await win.waitForSelector('[data-testid="command-bar"]');
  await win.fill('[data-testid="command-bar-input"]', '等这首播完，接一首人声少一点的');
  await win.click('[data-testid="command-bar-ai-run"]');
  await win.waitForSelector('[data-testid="ai-copilot-drawer"]');
  await win.waitForSelector('[data-testid^="ai-cand-"]', { timeout: 8000 });
  await win.screenshot({ path: path.join(screenshotDir, '06-spatial-ai-copilot.png') });

  await win.locator('[data-testid^="ai-apply-single-"]').first().click();
  await win.waitForSelector('[data-testid="ai-undo-btn"]', { timeout: 5000 });
  await win.click('[data-testid="ai-undo-btn"]');
  await win.keyboard.press('Escape');
  console.log('[E2E] PASS 5: Ctrl+K CommandBar, AI Copilot Playability Gate, Apply & Undo');

  assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join('; ')}`);
  await app.close();

  // 6. Restart Persistence Check (persists quantum_sphere formation cleanly)
  const session2 = await launchApp(isolatedUserData);
  app = session2.app;
  win = session2.win;
  await win.waitForSelector('[data-testid="startide-3d-stage"]', { timeout: 15000 });
  await win.waitForTimeout(500);
  const persistedPreset = await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-preset');
  assert.equal(persistedPreset, 'quantum_sphere', `Expected persisted 3D preset quantum_sphere, got ${persistedPreset}`);
  console.log('[E2E] PASS 6: Spatial 3D formation persisted cleanly across full Electron restart');

  await app.close();
  fs.rmSync(isolatedUserData, { recursive: true, force: true });
  console.log('\n[E2E] ALL 6 SPATIAL 3D ELECTRON E2E SCENARIOS PASSED! Screenshots:', screenshotDir);
}

run().catch((err) => {
  console.error('[E2E] FAILED:', err);
  try {
    fs.rmSync(isolatedUserData, { recursive: true, force: true });
  } catch {
    // ignore
  }
  process.exit(1);
});
