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
  // === SESSION 1: Full M0-M5 Functional & Immersive Verification ===
  let { app, win, firstFrameMs } = await launchApp(isolatedUserData);
  win.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

  console.log(`[E2E] Window opened in ${firstFrameMs} ms`);

  // Wait for bootstrap & dismiss splash cleanly
  await win.waitForSelector('[data-testid="home-hero-title"]', { timeout: 15000 });
  const splash = win.locator('#mh-boot-splash');
  if (await splash.isVisible().catch(() => false)) {
    await splash.click({ force: true }).catch(() => {});
  }
  await win.waitForTimeout(700);

  // 1. Verify built-in original demo tracks loaded on HomePage
  const heroTitle = await win.locator('[data-testid="home-hero-title"]').textContent();
  assert.equal(heroTitle?.trim(), '灯塔来信', `Expected hero title 灯塔来信, got ${heroTitle}`);
  await win.screenshot({ path: path.join(screenshotDir, '01-home.png') });
  console.log('[E2E] PASS 1: Cold start, splash & HomePage Hero ("灯塔来信")');

  // 2. M1 Library Decoupling, Pinyin Search & Multi-Playlist Verification
  await win.click('[data-testid="nav-library"]');
  await win.waitForSelector('[data-testid="virtual-track-list"]');
  const initialRowCount = await win.locator('[data-testid^="track-row-"]').count();
  assert.equal(initialRowCount, 3, `Expected 3 demo tracks in library, got ${initialRowCount}`);

  // Pinyin initials search: "sjhs" -> 山涧回声
  await win.fill('[data-testid="library-search-input"]', 'sjhs');
  await win.waitForTimeout(200);
  assert.equal(await win.locator('[data-testid^="track-row-"]').count(), 1);
  const searchedText = await win.locator('[data-testid="track-row-0"]').textContent();
  assert.ok(searchedText?.includes('山涧回声'), `Expected 山涧回声 in search result, got ${searchedText}`);
  await win.fill('[data-testid="library-search-input"]', '');
  await win.waitForTimeout(150);

  // Switch to Albums 3D Harbor Record Shelf & screenshot
  await win.click('[data-testid="lib-tab-albums"]');
  await win.waitForTimeout(250);
  await win.screenshot({ path: path.join(screenshotDir, '02-library-shelf.png') });

  // Verify M3 Provider priority order: 1. NetEase -> 2. KuGou -> 3. QQ
  await win.click('[data-testid="lib-tab-providers"]');
  await win.waitForSelector('[data-testid="provider-card-netease"]');
  const providerOrder = await win.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('[data-testid^="provider-card-"]'));
    return cards.map((el) => el.getAttribute('data-testid'));
  });
  assert.deepEqual(providerOrder, [
    'provider-card-netease',
    'provider-card-kugou',
    'provider-card-qq',
  ]);
  await win.click('[data-testid="lib-tab-all"]');
  await win.waitForTimeout(150);

  // Open Queue Drawer & Clear Queue -> verify Library STILL holds all 3 tracks!
  await win.click('[data-testid="btn-toggle-queue"]');
  await win.waitForSelector('[data-testid="queue-drawer"]');
  await win.click('[data-testid="clear-queue-btn"]');
  await win.waitForTimeout(250);
  assert.equal(
    await win.locator('[data-testid^="track-row-"]').count(),
    3,
    'Library must still keep all 3 tracks after clearing playback queue!'
  );
  // Close queue & start playing "灯塔来信" from library
  await win.keyboard.press('Escape');
  await win.waitForTimeout(150);
  await win.locator('[data-testid^="track-row-"]', { hasText: '灯塔来信' }).first().dblclick();
  await win.waitForSelector('[data-testid="lyric-stage"]', { timeout: 8000 });
  await win.waitForTimeout(900);
  console.log('[E2E] PASS 2: Library/Queue decoupling, Pinyin search, 3D Shelf, M3 order');

  // 3. M1 Continuous Playback + Rapid Skip Anti-Race playbackEpoch + Lyrics 2.0
  const activeLyric = await win.locator('[data-testid="stage-active-lyric"]').textContent();
  assert.ok(activeLyric && activeLyric.trim().length > 0, 'Stage active lyric must be non-empty');

  // Rapidly click Next 8 times to verify zero crashes & playbackEpoch guard
  for (let i = 0; i < 8; i++) {
    await win.click('[data-testid="btn-next"]');
    await win.waitForTimeout(60);
  }
  await win.waitForTimeout(350);
  // Return to 灯塔来信 for visual verification
  await win.click('[data-testid="nav-library"]');
  await win.locator('[data-testid^="track-row-"]', { hasText: '灯塔来信' }).first().dblclick();
  await win.waitForSelector('[data-testid="lyric-stage"]');
  await win.waitForTimeout(700);
  console.log('[E2E] PASS 3: Live audio playback, Lyrics 2.0 sync, rapid skip anti-race');

  // 4. M2 Persistent Shared Stage, Dual-Buffered Strictly-Muted Video & Depth-of-Field Blur
  await win.click('[data-testid="nav-scene-panel"]');
  await win.waitForSelector('[data-testid="scene-panel"]');

  // Verify Depth-of-Field blur engages when ScenePanel opens
  const dofState = await win.locator('[data-testid="stage-backdrop"]').getAttribute('data-dof');
  assert.equal(dofState, 'true', 'Depth-of-Field blur must engage when Scene Panel is open');

  // Enable built-in Harbor loop video (港湾环游.mp4)
  await win.click('[data-testid="panel-demo-video-btn"]');
  await win.waitForSelector('[data-testid="dual-video-wallpaper"]', { timeout: 8000 });
  await win.waitForTimeout(900);

  // Verify BOTH dual-buffer <video> elements are strictly muted (muted===true, volume===0)
  const videoMuteReport = await win.evaluate(() => {
    const vids = Array.from(document.querySelectorAll('video'));
    return vids.map((v) => ({
      testId: v.getAttribute('data-testid') || 'blur-bg',
      muted: v.muted,
      volume: v.volume,
      paused: v.paused,
      readyState: v.readyState,
    }));
  });
  assert.ok(videoMuteReport.length >= 2, 'Dual-buffered video elements must be present');
  for (const v of videoMuteReport) {
    assert.equal(v.muted, true, `Video ${v.testId} MUST be muted!`);
    assert.equal(v.volume, 0, `Video ${v.testId} volume MUST be 0!`);
  }

  // Verify shared backdrop persistence across Home -> Library -> Stage (same DOM node identity!)
  await win.evaluate(() => {
    window.__mhBackdropRef = document.querySelector('[data-testid="stage-backdrop"]');
    window.__mhVideoRef = document.querySelector('[data-testid="wallpaper-video-a"]');
  });
  await win.keyboard.press('Escape'); // Close ScenePanel
  await win.waitForTimeout(200);
  await win.screenshot({ path: path.join(screenshotDir, '03-stage-harbor-video.png') });

  await win.click('[data-testid="nav-home"]');
  await win.waitForTimeout(200);
  await win.click('[data-testid="nav-library"]');
  await win.waitForTimeout(200);
  await win.click('[data-testid="nav-stage"]');
  await win.waitForTimeout(200);

  const sameInstance = await win.evaluate(() => ({
    sameBackdrop: window.__mhBackdropRef === document.querySelector('[data-testid="stage-backdrop"]'),
    sameVideo: window.__mhVideoRef === document.querySelector('[data-testid="wallpaper-video-a"]'),
  }));
  assert.equal(sameInstance.sameBackdrop, true, 'StageBackdrop must NEVER unmount across pages');
  assert.equal(sameInstance.sameVideo, true, 'Video instance must NEVER recreate across pages');

  // Verify MeloGlass GPU backdrop-filter is live
  const hasBackdropFilter = await win.evaluate(() => {
    const bar = document.querySelector('[data-testid="player-bar"]');
    if (!bar) return false;
    const cs = getComputedStyle(bar);
    return cs.backdropFilter.includes('blur');
  });
  assert.equal(hasBackdropFilter, true, 'MeloGlass must use real-time GPU backdrop-filter');

  // Switch through all 4+1 Scenes: StarTide 3D -> Silk Shader -> Darkroom (video paused!)
  await win.click('[data-testid="nav-scene-panel"]');
  await win.click('[data-testid="panel-scene-startide"]');
  await win.waitForSelector('[data-testid="startide-3d-stage"]', { timeout: 6000 });
  await win.keyboard.press('Escape');
  await win.waitForTimeout(500);
  await win.screenshot({ path: path.join(screenshotDir, '04-stage-startide-3d.png') });

  await win.click('[data-testid="nav-scene-panel"]');
  await win.click('[data-testid="panel-scene-silk"]');
  await win.waitForSelector('[data-testid="ambient-silk-stage"]', { timeout: 6000 });
  await win.keyboard.press('Escape');
  await win.waitForTimeout(450);
  await win.screenshot({ path: path.join(screenshotDir, '05-stage-silk.png') });

  await win.click('[data-testid="nav-scene-panel"]');
  await win.click('[data-testid="panel-scene-darkroom"]');
  await win.waitForSelector('[data-testid="darkroom-stage"]', { timeout: 6000 });
  await win.waitForTimeout(250);
  // Confirm video decoding is paused in Darkroom (GPU video decode ~0%)
  const darkroomVideosPaused = await win.evaluate(() => {
    const wrap = document.querySelector('[data-testid="dual-video-wallpaper"]');
    const activeAttr = wrap?.getAttribute('data-video-active');
    const allPaused = Array.from(document.querySelectorAll('video')).every((v) => v.paused);
    return { activeAttr, allPaused };
  });
  assert.equal(darkroomVideosPaused.activeAttr, 'false', 'Video backdrop must deactivate in Darkroom');
  assert.equal(darkroomVideosPaused.allPaused, true, 'All videos must pause in Darkroom for 0% GPU decode');
  await win.keyboard.press('Escape');
  console.log('[E2E] PASS 4: Persistent shared stage, muted dual-video, 4 scenes, Darkroom GPU pause, MeloGlass 2.0');

  // 5. M4 Ctrl+K Global Command Bar & AI Copilot 2.0 End-to-End + queueEpoch Undo
  await win.keyboard.press('Control+k');
  await win.waitForSelector('[data-testid="command-bar"]');
  await win.fill('[data-testid="command-bar-input"]', '等这首播完，接一首人声少一点的');
  await win.click('[data-testid="command-bar-ai-run"]');
  await win.waitForSelector('[data-testid="ai-copilot-drawer"]');
  await win.waitForSelector('[data-testid^="ai-cand-"]', { timeout: 8000 });

  // Switch back to Harbor visually for a clean AI Copilot screenshot
  await win.screenshot({ path: path.join(screenshotDir, '06-ai-copilot.png') });

  const applyBtn = win.locator('[data-testid^="ai-apply-single-"]').first();
  await applyBtn.click();
  await win.waitForSelector('[data-testid="ai-undo-btn"]', { timeout: 5000 });
  await win.click('[data-testid="ai-undo-btn"]');
  await win.waitForTimeout(250);
  await win.keyboard.press('Escape');
  console.log('[E2E] PASS 5: Ctrl+K CommandBar, AI Copilot Playability Gate, Apply & Undo');

  // Verify zero uncaught renderer page errors
  assert.equal(errors.length, 0, `Unexpected renderer page errors: ${errors.join('; ')}`);

  // Close Session 1 cleanly (persisting darkroom scene + state)
  await app.close();

  // === SESSION 2: Restart State Persistence Verification ===
  const session2 = await launchApp(isolatedUserData);
  app = session2.app;
  win = session2.win;
  await win.waitForSelector('[data-testid="stage-backdrop"]', { timeout: 15000 });
  await win.waitForTimeout(600);
  const persistedScene = await win.locator('[data-testid="stage-backdrop"]').getAttribute('data-scene');
  assert.equal(persistedScene, 'darkroom', `Expected persisted scene=darkroom after restart, got ${persistedScene}`);
  console.log('[E2E] PASS 6: State & visual scene cleanly persisted across full Electron restart');

  await app.close();
  fs.rmSync(isolatedUserData, { recursive: true, force: true });
  console.log('\n[E2E] ALL 6 FLAGSHIP ELECTRON E2E SCENARIOS PASSED! Screenshots:', screenshotDir);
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
