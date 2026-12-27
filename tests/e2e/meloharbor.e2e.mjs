import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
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

// Deterministic minimal 16-bit stereo PCM WAV generator for isolated E2E test fixtures
function writeE2eSyntheticWav(filePath, durationSec = 75.0, baseFreqHz = 220) {
  const sampleRate = 16000;
  const channels = 2;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataBytes = numSamples * channels * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  let off = 44;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const sL = Math.round(Math.sin(2 * Math.PI * baseFreqHz * t) * 0.25 * 32767);
    const sR = Math.round(Math.sin(2 * Math.PI * (baseFreqHz * 1.25) * t + 1.2) * 0.25 * 32767);
    buf.writeInt16LE(sL, off);
    buf.writeInt16LE(sR, off + 2);
    off += 4;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buf);
  return filePath;
}

const mainEntry = path.resolve('apps/desktop/dist/main.cjs');
const isolatedUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'meloharbor-e2e-'));

// Ephemeral Ed25519 key pair for PASS 5f live MeloUpdater verification (never committed)
const e2eUpdateKeys = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

console.log(`[E2E] Launching Electron with isolated --user-data-dir=${isolatedUserData}`);

async function launchApp(userDataDir) {
  const t0 = Date.now();
  const app = await electron.launch({
    executablePath: electronExe,
    args: [mainEntry, `--user-data-dir=${userDataDir}`],
    env: {
      ...process.env,
      MELOHARBOR_SKIP_V0_MIGRATION: '1',
      MELOHARBOR_SKIP_AUTO_UPDATE_CHECK: '1',
      MELOHARBOR_UPDATE_PUBLIC_KEY_OVERRIDE: e2eUpdateKeys.publicKey,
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

  // 0. Verify 100% Opaque 3-Second Startup Splash (ZERO HomePage bleed-through!) & Copyright Attribution
  const splashState = await win.evaluate(() => {
    const sp = document.getElementById('mh-boot-splash');
    const root = document.getElementById('root');
    return {
      hasBootingClass: document.body.classList.contains('mh-booting'),
      rootVisibility: root ? getComputedStyle(root).visibility : '',
      splashBg: sp ? getComputedStyle(sp).backgroundColor : '',
      splashText: sp ? sp.textContent || '' : '',
    };
  });
  console.log('[E2E] Startup splash check:', splashState);
  assert.equal(splashState.hasBootingClass, true, 'Body must have mh-booting class hiding HomePage during splash');
  assert.equal(splashState.rootVisibility, 'hidden', '#root HomePage must be completely hidden during splash phase');
  assert.equal(splashState.splashBg, 'rgb(0, 0, 0)', 'Splash background must be 100% opaque black');
  assert.ok(splashState.splashText.includes(''), 'Splash must display studio copyright');
  assert.ok(splashState.splashText.includes('MoYan'), 'Splash must display author MoYan');
  await win.screenshot({ path: path.join(screenshotDir, '00-startup-splash.png') });

  // Wait for default 3.0s splash hold to auto-dismiss cleanly (verify it stays >1.5s then finishes by ~3.8s)
  await win.waitForTimeout(1200);
  const stillShowingAt1s = await win.evaluate(() => document.body.classList.contains('mh-booting'));
  assert.equal(stillShowingAt1s, true, 'Splash must still be displayed past 1.2s (3s default hold)');
  await win.waitForFunction(() => !document.body.classList.contains('mh-booting'), { timeout: 6000 });
  await win.waitForSelector('[data-testid="home-hero-title"]', { timeout: 15000 });
  await win.waitForTimeout(600);

  // 1. Verify NEW DEFAULT Black-Gold + Clear Transparent Glass + 3D Particle Universe on HomePage
  const defaultScene = await win.locator('[data-testid="stage-backdrop"]').getAttribute('data-scene');
  assert.equal(defaultScene, 'startide', `Default scene must be startide (3D Spatial Particle Universe), got ${defaultScene}`);
  const spatialCanvas = win.locator('[data-testid="startide-3d-stage"] canvas');
  assert.equal(await spatialCanvas.count(), 1, '3D Spatial WebGL canvas must be mounted on HomePage');

  const heroTitle = await win.locator('[data-testid="home-hero-title"]').textContent();
  assert.equal(heroTitle?.trim(), 'Aurune', `Expected hero title Aurune, got ${heroTitle}`);

  // Verify Local Time & Real-Time Weather Liquid Glass Widget on HomePage
  await win.waitForSelector('[data-testid="home-time-weather-widget"]', { timeout: 8000 });
  const clockText = (await win.locator('[data-testid="home-local-clock"]').textContent())?.trim() || '';
  assert.match(clockText, /^\d{2}:\d{2}:\d{2}$/, `Expected live HH:MM:SS clock, got "${clockText}"`);
  const dateText = (await win.locator('[data-testid="home-local-date"]').textContent())?.trim() || '';
  assert.ok(dateText.includes('年') && dateText.includes('月'), `Expected full local date, got "${dateText}"`);
  // Wait briefly for real-time local weather to populate from Main-process Open-Meteo + China-direct IP geo
  const weatherLoaded = await win
    .waitForSelector('[data-testid="home-weather-temp"]', { timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  if (weatherLoaded) {
    const weatherTemp = (await win.locator('[data-testid="home-weather-temp"]').textContent())?.trim() || '';
    const weatherCity = (await win.locator('[data-testid="home-weather-city-btn"]').textContent())?.trim() || '';
    assert.match(weatherTemp, /^-?\d+°$/, `Expected live temperature in °C, got "${weatherTemp}"`);
    assert.ok(weatherCity.length > 0, `Expected detected local city, got empty`);
    console.log(`[E2E] Live Local Time & Weather verified: ${clockText} | ${dateText} | ${weatherCity} ${weatherTemp}`);
  } else {
    console.log(`[E2E] Live Local Time verified: ${clockText} | ${dateText} (external weather API slow/offline in test env)`);
  }

  // Verify clean Home split row (最近播放 / 我的喜欢 + 今日推荐) & ZERO unwanted playback on tab toggle
  await win.waitForSelector('[data-testid="home-lower-row"]', { timeout: 5000 });
  const homeText = await win.locator('[data-testid="home-page"]').textContent();
  assert.ok(!homeText?.includes('保留自选背景'), 'Home header must not contain verbose parenthetical explanation');
  await win.click('[data-testid="home-gallery-tab-favorites"]');
  await win.waitForTimeout(250);
  assert.equal(await win.locator('[data-testid="home-page"]').count(), 1, 'Clicking Home favorites tab must keep user on Home page');
  const playBtnLabel = (await win.locator('[data-testid="btn-play-toggle"]').textContent())?.trim();
  assert.equal(playBtnLabel, '播放', `Switching Home gallery tabs must NOT auto-play, got button text: ${playBtnLabel}`);
  await win.click('[data-testid="home-gallery-tab-recent"]');
  await win.waitForTimeout(250);
  await win.screenshot({ path: path.join(screenshotDir, '01-spatial-home.png') });

  // Verify Top-Right "我的" Center (simplified profile/library/accounts) + Unified Settings Modal (Theme & Copyright)!
  await win.click('[data-testid="nav-me-center"]');
  await win.waitForSelector('[data-testid="me-panel"]');
  await win.waitForSelector('[data-testid="me-profile-card"]');
  await win.screenshot({ path: path.join(screenshotDir, '02-me-center-profile.png') });
  await win.keyboard.press('Escape');
  await win.waitForTimeout(200);

  await win.click('[data-testid="nav-scene-panel"]');
  await win.waitForSelector('[data-testid="scene-panel"]');
  await win.click('[data-testid="panel-tab-theme"]');
  await win.waitForTimeout(250);
  const accentVal = await win.locator('[data-testid="theme-color-picker"]').inputValue();
  assert.equal(accentVal.toLowerCase(), '#e6c37a', `Default theme accent must be Black-Gold #e6c37a, got ${accentVal}`);
  await win.screenshot({ path: path.join(screenshotDir, '02-me-center-theme.png') });
  await win.click('[data-testid="panel-tab-system"]');
  await win.waitForTimeout(200);
  const copyrightText = await win.locator('[data-testid="about-version-card"]').textContent();
  assert.ok(copyrightText?.includes(''), 'Settings About card must display studio copyright');
  assert.ok(copyrightText?.includes('MoYan'), 'Settings About card must display author MoYan');
  await win.keyboard.press('Escape');
  await win.waitForTimeout(250);
  console.log('[E2E] PASS 1: 3s opaque splash, Black-Gold glass, Home matrix no-autoplay, Me Center & Unified Settings Modal');

  // 2. Verify fresh install starts cleanly with ZERO built-in demo songs, then import synthetic user tracks!
  const initialLibCount = await win.evaluate(async () => (await window.meloharbor.libraryListTracks()).total);
  assert.equal(initialLibCount, 0, `Fresh install must contain 0 built-in demo songs, got ${initialLibCount}`);
  const initialBarTitle = (await win.locator('[data-testid="player-bar-title"]').textContent())?.trim();
  assert.equal(initialBarTitle, '未选择曲目', `Fresh install PlayerBar must show 未选择曲目, got ${initialBarTitle}`);

  const e2eMusicDir = path.join(isolatedUserData, 'e2e-user-music');
  writeE2eSyntheticWav(path.join(e2eMusicDir, '灯塔来信.wav'), 90.0, 220);
  fs.writeFileSync(
    path.join(e2eMusicDir, '灯塔来信.lrc'),
    '[00:00.00]港湾还亮着一盏灯\n[00:08.50]海风穿过潮汐的微光\n[00:18.50]夜航的声音温柔回响\n',
    'utf8'
  );
  writeE2eSyntheticWav(path.join(e2eMusicDir, '薄暮航线.wav'), 90.0, 277);
  writeE2eSyntheticWav(path.join(e2eMusicDir, '山涧回声.wav'), 90.0, 330);

  await win.evaluate(() => {
    window.__mh3dCanvasRef = document.querySelector('[data-testid="startide-3d-stage"] canvas');
  });
  await win.click('[data-testid="nav-library"]');
  await win.waitForSelector('[data-testid="library-page"]');
  // Import the 3 isolated user audio fixtures via core IPC (real user folder import path)
  const importRes = await win.evaluate((dir) => window.meloharbor.libraryImportPaths([dir]), e2eMusicDir);
  assert.equal(importRes.added, 3, `Expected 3 user test tracks imported, got ${JSON.stringify(importRes)}`);
  await win.waitForSelector('[data-testid="virtual-track-list"]');
  await win.waitForFunction(() => document.querySelectorAll('[data-testid^="track-row-"]').length === 3, { timeout: 6000 });
  assert.equal(await win.locator('[data-testid^="track-row-"]').count(), 3);
  assert.ok(
    (await win.locator('[data-testid="track-source-logos-0"] svg').count()) >= 1,
    'Song row must display crisp inline platform logo SVG right after song title'
  );
  await win.screenshot({ path: path.join(screenshotDir, '02-all-tracks-logos.png') });

  await win.fill('[data-testid="library-search-input"]', 'sjhs');
  await win.waitForTimeout(200);
  assert.equal(await win.locator('[data-testid^="track-row-"]').count(), 1);
  await win.fill('[data-testid="library-search-input"]', '');
  await win.waitForTimeout(150);

  // Attach covers to demo tracks first so Album Wall 3D Shelf vs Flat Grid clearly displays covers!
  const sampleCoverPath0 = path.resolve('assets/art/harbor.jpg');
  const sampleCoverPath1 = path.resolve('assets/art/tide.jpg');
  await win.evaluate(async ([c0, c1]) => {
    const lib = await window.meloharbor.libraryListTracks();
    for (let i = 0; i < lib.tracks.length; i++) {
      await window.meloharbor.libraryUpdateTrackMeta(lib.tracks[i].trackId, {
        album: i === 0 ? '港湾来信' : i === 1 ? '薄暮航线' : '山涧回声',
        coverFilePath: i % 2 === 0 ? c0 : c1,
      });
    }
  }, [sampleCoverPath0, sampleCoverPath1]);
  await win.waitForTimeout(300);

  await win.click('[data-testid="lib-tab-albums"]');
  await win.waitForSelector('[data-testid="album-wall-container"]');
  await win.waitForTimeout(350);
  // Verify distinct 3D Record Shelf mode vs Flat Grid mode!
  assert.equal(
    await win.locator('[data-testid="album-wall-container"]').getAttribute('data-view-mode'),
    '3d-shelf',
    'Album wall must default to genuine 3D Record Shelf mode'
  );
  await win.screenshot({ path: path.join(screenshotDir, '02-spatial-library-3d-shelf.png') });
  await win.click('[data-testid="album-mode-grid"]');
  await win.waitForTimeout(300);
  assert.equal(
    await win.locator('[data-testid="album-wall-container"]').getAttribute('data-view-mode'),
    'flat-grid',
    'Clicking 平面网格 must switch Album Wall to Flat Grid mode'
  );
  await win.screenshot({ path: path.join(screenshotDir, '02-spatial-library-flat-grid.png') });
  await win.click('[data-testid="album-mode-3d"]');
  await win.waitForTimeout(200);

  await win.click('[data-testid="lib-tab-providers"]');
  await win.waitForSelector('[data-testid="provider-card-netease"]');
  const providersText = await win.locator('[data-testid="library-page"]').textContent();
  assert.ok(
    !providersText?.includes('1. 网易云音乐 → 2. 酷狗音乐'),
    'Providers compliance banner must not contain internal sequence spec wording'
  );
  await win.screenshot({ path: path.join(screenshotDir, '02-providers-tab.png') });
  const providerOrder = await win.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid^="provider-card-"]')).map((el) =>
      el.getAttribute('data-testid')
    )
  );
  assert.deepEqual(providerOrder, [
    'provider-card-netease',
    'provider-card-kugou',
    'provider-card-qq',
    'provider-card-qishui',
  ]);

  // Verify Ctrl+K CommandBar shows platform logo badges beside every matching track!
  await win.keyboard.press('Control+k');
  await win.waitForSelector('[data-testid="command-bar-input"]', { timeout: 5000 });
  await win.fill('[data-testid="command-bar-input"]', '灯塔');
  await win.waitForTimeout(200);
  assert.ok(
    (await win.locator('[data-testid="command-bar-track-0"] svg').count()) >= 1,
    'CommandBar search result must display platform logo badge'
  );
  await win.screenshot({ path: path.join(screenshotDir, '02b-command-bar-logos.png') });
  await win.keyboard.press('Escape');
  await win.waitForTimeout(180);

  await win.click('[data-testid="lib-tab-all"]');
  await win.click('[data-testid="btn-toggle-queue"]');
  await win.waitForSelector('[data-testid="queue-drawer"]');
  await win.click('[data-testid="clear-queue-btn"]');
  await win.waitForTimeout(200);
  assert.equal(await win.locator('[data-testid^="track-row-"]').count(), 3);
  await win.keyboard.press('Escape');
  console.log('[E2E] PASS 2: Library decoupling, pinyin search, 3D shelf, M3 order');

  // 3. Play from Library (verifying click stays in Library per UX rule), then enter 3D Spatial Stage!
  await win.locator('[data-testid^="track-row-"]', { hasText: '灯塔来信' }).first().dblclick();
  await win.waitForTimeout(300);
  assert.equal(await win.locator('[data-testid="library-page"]').count(), 1, 'Double-clicking a song in Library must stay in Library');
  await win.click('[data-testid="nav-stage"]');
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

  // Simulate real mouse drag-to-pan on 3D Lyrics (Split Mode!) + drag-to-orbit on blank space + wheel zoom!
  await win.mouse.move(640, 380);
  await win.mouse.down();
  await win.mouse.move(480, 290, { steps: 10 });
  await win.mouse.up();
  await win.waitForTimeout(300);
  const panAfterDragX = Number(await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-lyric-pan-x'));
  const panAfterDragY = Number(await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-lyric-pan-y'));
  assert.ok(
    panAfterDragX < -0.8 && panAfterDragY > 0.4,
    `Holding & dragging 3D lyrics in split mode must pan lyrics in X/Y, got panX=${panAfterDragX}, panY=${panAfterDragY}`
  );
  // Dragging blank top-right space (clear of MicroGuideCard & panned lyrics) must orbit 3D particles without disturbing panned lyrics!
  await win.mouse.move(1080, 150);
  await win.mouse.down();
  await win.mouse.move(940, 210, { steps: 8 });
  await win.mouse.up();
  await win.mouse.wheel(0, -180);
  await win.waitForTimeout(450);
  const particleYawAfter = Number(await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-particle-yaw'));
  assert.ok(Math.abs(particleYawAfter) > 0.25, `Dragging blank space must rotate particles, got yaw=${particleYawAfter}`);
  await win.screenshot({ path: path.join(screenshotDir, '04-stage-3d-orbited-lyrics.png') });

  // Reset 3D view via double-click before verifying presets so Typography PV & Astrolabe frames capture cleanly centered!
  await win.mouse.dblclick(640, 340);
  await win.waitForTimeout(350);
  assert.equal(
    await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-lyric-pan-x'),
    '0.000',
    'Double-click must reset lyric X pan to 0'
  );
  assert.equal(
    await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-lyric-pan-y'),
    '0.000',
    'Double-click must reset lyric Y pan to 0'
  );

  /** The old scene stays for a moment while it fades into the new one. */
  const sceneSettled = async () => {
    await win.waitForTimeout(80);
    await win.waitForFunction(() => !document.querySelector('.mh-scene-slot.is-leaving'), null, { timeout: 8000 });
  };
  const selectStagePreset = async (modeId) => {
    await win.click('[data-testid="stage-preset-picker-btn"]');
    await win.waitForSelector('[data-testid="stage-preset-popover"]');
    if (await win.locator('[data-testid="stage-popover-tab-preset"]').isVisible()) {
      await win.click('[data-testid="stage-popover-tab-preset"]');
    }
    await win.click(`[data-testid="stage-preset-${modeId}"]`);
    await sceneSettled();
  };

  // Switch 3D formation via clean popover -> Iconic Interstellar Blackhole Accretion!
  await win.click('[data-testid="stage-preset-picker-btn"]');
  await win.waitForSelector('[data-testid="stage-preset-popover"]');
  if (await win.locator('[data-testid="stage-popover-tab-preset"]').isVisible()) {
    await win.click('[data-testid="stage-popover-tab-preset"]');
  }
  const presetCount = await win.locator('[data-testid^="stage-preset-popover"] button').count();
  assert.ok(presetCount >= 19, `Expected >= 19 stage & typography PV presets, got ${presetCount}`);
  await win.click('[data-testid="stage-preset-blackhole_accretion"]');
  await win.waitForTimeout(850);
  await win.screenshot({ path: path.join(screenshotDir, '04-stage-3d-blackhole.png') });

  // Verify NEW Three-Body Tri-Solar Orbit (三体三日), Dynamic Lyric Dissolve (词粒消散), Astrolabe Clock (时计星盘) & Kinetic Editorial PV (浮光辞境)!
  await selectStagePreset('star_waterfall');
  await win.waitForTimeout(850);
  await win.screenshot({ path: path.join(screenshotDir, '04c-stage-3d-three-body.png') });

  await selectStagePreset('lyric_dissolve');
  await win.waitForTimeout(750);
  await win.screenshot({ path: path.join(screenshotDir, '04d-stage-3d-lyric-dissolve.png') });

  // Verify Clean-Room Typography PV Stage Modes: 时计星盘 (astrolabe_clock) & 浮光辞境 (kinetic_editorial)!
  await selectStagePreset('astrolabe_clock');
  await win.waitForTimeout(850);
  await win.screenshot({ path: path.join(screenshotDir, '04e-stage-astrolabe-clock.png') });

  await selectStagePreset('kinetic_editorial');
  await win.waitForTimeout(850);
  await win.screenshot({ path: path.join(screenshotDir, '04f-stage-kinetic-editorial.png') });

  // Verify Sprint 1 (v1.5) 6 Brand-New Clean-Room Original Modes!
  const v15Modes = [
    ['rain_pane', '04g-stage-rain-pane.png'],
    ['tide_editorial', '04h-stage-tide-editorial.png'],
    ['echo_scroll', '04i-stage-echo-scroll.png'],
    ['duet_dialogue', '04j-stage-duet-dialogue.png'],
    ['orbit_ring', '04k-stage-orbit-ring.png'],
    ['minimal_still', '04l-stage-minimal-still.png'],
  ];
  for (const [modeId, fileName] of v15Modes) {
    await selectStagePreset(modeId);
    await win.waitForTimeout(550);
    const activePresetAttr = await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-preset');
    assert.equal(activePresetAttr, modeId, `Stage must switch cleanly to new v1.5 mode ${modeId}, got ${activePresetAttr}`);
    const dom3dAgree = await win.locator('[data-testid="lyric-stage"]').getAttribute('data-lyrics-3d');
    assert.equal(dom3dAgree, 'true', `Zero duplicate DOM lyrics invariant must hold for ${modeId}`);
    await win.screenshot({ path: path.join(screenshotDir, fileName) });
  }

  // Verify E3 Visual Tuning Workbench Modal + Live Simulation + Slider Tuning + T1.4 AI WCAG Theme Generation!
  await win.click('[data-testid="stage-workbench-btn"]');
  await win.waitForSelector('[data-testid="stage-workbench-modal"]', { timeout: 5000 });
  await win.click('[data-testid="workbench-mode-rain_pane"]');
  await win.click('[data-testid="workbench-sim-chorus"]');
  await win.click('[data-testid="workbench-tab-tune"]');
  await win.locator('[data-testid="workbench-slider-glow"]').fill('1.35');
  await win.click('[data-testid="workbench-save-snapshot-btn"]');
  await win.click('[data-testid="workbench-gen-aitheme-btn"]');
  await win.waitForTimeout(650);
  await win.screenshot({ path: path.join(screenshotDir, '04m-stage-workbench.png') });
  await win.click('[data-testid="workbench-toggle-aitheme"]'); // turn back off so Black-Gold baseline check stays clean
  await win.click('[data-testid="workbench-close-btn"]');
  await win.waitForSelector('[data-testid="stage-workbench-modal"]', { state: 'detached', timeout: 5000 });

  // Return to a 3D Three.js spatial preset before testing 3D particle toggle & right-side 3D vinyl!
  await selectStagePreset('nebula_vortex');
  await win.waitForTimeout(350);

  // Toggle 3D Particles OFF via Settings -> 3D 空间 -> 背景 3D 粒子特效 -> verify data-particles-enabled="false" -> toggle back ON!
  await win.click('[data-testid="nav-scene-panel"]');
  await win.waitForSelector('[data-testid="scene-panel"]', { timeout: 5000 });
  await win.click('[data-testid="panel-tab-visual"]');
  await win.waitForSelector('[data-testid="settings-particles-toggle"]', { timeout: 5000 });
  await win.click('[data-testid="settings-particles-toggle"]');
  await win.waitForTimeout(200);
  assert.equal(
    await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-particles-enabled'),
    'false',
    'Unchecking settings-particles-toggle must disable background 3D particles cleanly'
  );
  await win.click('[data-testid="settings-particles-toggle"]');
  await win.waitForTimeout(200);
  assert.equal(
    await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-particles-enabled'),
    'true',
    'Re-checking settings-particles-toggle must re-enable background 3D particles cleanly'
  );
  await win.keyboard.press('Escape');
  await win.waitForTimeout(250);

  // Verify upgraded 4D Tesseract Hypercube + Collapsible Right-Side Song Directory (scroll, hover shimmer, Play Next ADD + CANCEL)!
  await selectStagePreset('cyber_cube');
  await win.waitForTimeout(700);
  await win.click('[data-testid="stage-directory-toggle"]');
  await win.waitForSelector('[data-testid="stage-song-directory"]', { timeout: 5000 });
  // Allow StageSongDirectory's 380ms morph height transition + 230ms content stagger to settle
  await win.waitForTimeout(520);

  // Verify bounded flex scroll viewport inside Stage Song Directory
  const dirScrollMetrics = await win.evaluate(() => {
    const el = document.querySelector('[data-testid="stage-directory-scroll"]');
    if (!el) return null;
    const style = getComputedStyle(el);
    return {
      overflowY: style.overflowY,
      clientHeight: el.clientHeight,
      windowHeight: window.innerHeight,
    };
  });
  assert.ok(
    dirScrollMetrics &&
      dirScrollMetrics.overflowY === 'auto' &&
      dirScrollMetrics.clientHeight > 120 &&
      dirScrollMetrics.clientHeight < dirScrollMetrics.windowHeight,
    `Stage Song Directory scroll container must have bounded scrollable height, got ${JSON.stringify(dirScrollMetrics)}`
  );

  // Verify Play Next toggle: 1st click adds -> active=true; 2nd click cancels -> active=false & queue restored!
  const queueLenBeforeNext = await win.evaluate(async () => (await window.meloharbor.queueGet()).items.length);
  await win.click('[data-testid="stage-dir-next-0"]');
  await win.waitForTimeout(300);
  const queueLenAfterNext = await win.evaluate(async () => (await window.meloharbor.queueGet()).items.length);
  assert.equal(queueLenAfterNext, queueLenBeforeNext + 1, 'Play Next button in Stage Song Directory must insert track into queue');
  assert.equal(
    await win.locator('[data-testid="stage-dir-next-0"]').getAttribute('data-play-next-active'),
    'true',
    'Play Next button must highlight as active after queueing'
  );
  // Hover row 1 to verify streaming-gold border shimmer in visual capture
  await win.hover('[data-testid="stage-dir-row-1"]');
  await win.waitForTimeout(250);
  await win.screenshot({ path: path.join(screenshotDir, '04b-stage-3d-cyber-cube-directory.png') });
  // Click Play Next again to CANCEL!
  await win.click('[data-testid="stage-dir-next-0"]');
  await win.waitForTimeout(300);
  const queueLenAfterCancel = await win.evaluate(async () => (await window.meloharbor.queueGet()).items.length);
  assert.equal(queueLenAfterCancel, queueLenBeforeNext, 'Clicking Play Next a second time must cancel the queued next track');
  assert.equal(
    await win.locator('[data-testid="stage-dir-next-0"]').getAttribute('data-play-next-active'),
    'false',
    'Play Next button must reset active state after cancellation'
  );
  await win.click('[data-testid="stage-directory-collapse"]');
  await win.waitForTimeout(250);
  assert.equal(await win.locator('[data-testid="stage-song-directory"]').count(), 0, 'Stage Song Directory must collapse cleanly');

  // Verify Long-Press Vertical Drag Reorder in QueueDrawer!
  await win.click('[data-testid="btn-toggle-queue"]');
  await win.waitForSelector('[data-testid="queue-drawer"]', { timeout: 5000 });
  const orderBeforeDrag = await win.evaluate(async () =>
    (await window.meloharbor.queueGet()).items.map((x) => x.trackId)
  );
  if (orderBeforeDrag.length >= 2) {
    const box0 = await win.locator('[data-testid="queue-item-0"]').boundingBox();
    const box1 = await win.locator('[data-testid="queue-item-1"]').boundingBox();
    assert.ok(box0 && box1, 'Queue items 0 and 1 must have bounding boxes');
    await win.mouse.move(box0.x + box0.width * 0.4, box0.y + box0.height * 0.5);
    await win.mouse.down();
    await win.waitForTimeout(220); // long-press lift!
    await win.mouse.move(box1.x + box1.width * 0.4, box1.y + box1.height * 0.75, { steps: 10 });
    await win.waitForTimeout(80);
    await win.mouse.up();
    await win.waitForTimeout(300);
    const orderAfterDrag = await win.evaluate(async () =>
      (await window.meloharbor.queueGet()).items.map((x) => x.trackId)
    );
    assert.equal(
      orderAfterDrag[0],
      orderBeforeDrag[1],
      `Long-press drag reorder must swap track 0 and 1: before=${JSON.stringify(orderBeforeDrag)} after=${JSON.stringify(orderAfterDrag)}`
    );
    assert.equal(orderAfterDrag[1], orderBeforeDrag[0]);
  }
  await win.keyboard.press('Escape');
  await win.waitForTimeout(200);

  // Attach a real local cover image to the active track & verify CORS-clean loading in BOTH 3D Vinyl AND Cover Relief!
  const sampleCoverPath = path.resolve('assets/art/harbor.jpg');
  const coverCorsCheck = await win.evaluate(async (covPath) => {
    const lib = await window.meloharbor.libraryListTracks();
    const t = lib.tracks.find((x) => x.title === '灯塔来信') || lib.tracks[0];
    if (!t) return { ok: false, reason: 'no track' };
    const updated = await window.meloharbor.libraryUpdateTrackMeta(t.trackId, { coverFilePath: covPath });
    if (!updated?.coverCacheKey) return { ok: false, reason: 'coverCacheKey empty' };
    const url = await window.meloharbor.toLocalMediaUrl(updated.coverCacheKey);
    return await new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = 16;
          c.height = 16;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, 16, 16);
          const data = ctx.getImageData(0, 0, 16, 16).data;
          const sum = data.reduce((a, b) => a + b, 0);
          resolve({ ok: data.length === 16 * 16 * 4 && sum > 0, w: img.naturalWidth, h: img.naturalHeight, url });
        } catch (err) {
          resolve({ ok: false, reason: 'canvas tainted: ' + String(err), url });
        }
      };
      img.onerror = () => resolve({ ok: false, reason: 'img.onerror', url });
      img.src = url;
    });
  }, sampleCoverPath);
  console.log('[E2E] Real cover CORS & pixel read check:', coverCorsCheck);
  assert.equal(coverCorsCheck.ok, true, `Real local cover MUST load with crossOrigin=anonymous & readable pixels: ${JSON.stringify(coverCorsCheck)}`);

  // Re-trigger playback of 灯塔来信 so currentCoverUrl hydrates immediately, then verify Cover Adaptive Accent + Cover Particles + Astrolabe with real cover + Right-Side 3D Vinyl!
  await win.click('[data-testid="nav-library"]');
  await win.locator('[data-testid^="track-row-"]', { hasText: '灯塔来信' }).first().dblclick();
  await win.waitForTimeout(350);
  await win.click('[data-testid="nav-stage"]');
  await win.waitForSelector('[data-testid="lyric-stage"]', { timeout: 8000 });

  // Toggle Cover Adaptive Accent ON (inside stage-tools-popover) -> verify CSS --mh-accent shifts dynamically -> toggle back OFF!
  await win.click('[data-testid="stage-tools-menu-btn"]');
  await win.waitForSelector('[data-testid="stage-adaptive-accent-btn"]', { timeout: 5000 });
  await win.click('[data-testid="stage-adaptive-accent-btn"]');
  await win.keyboard.press('Escape'); // close tools popover backdrop
  await win.waitForSelector('[data-testid="stage-tools-popover"]', { state: 'detached', timeout: 5000 });
  await win.waitForTimeout(550);
  const adaptedAccent = await win.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--mh-accent').trim()
  );
  console.log('[E2E] Cover Adaptive Accent extracted hex:', adaptedAccent);
  assert.ok(
    /^(#[0-9a-f]{6}|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(?:\s*,\s*[\d.]+)?\s*\))$/i.test(adaptedAccent),
    `Expected valid hex/rgb accent from cover, got ${adaptedAccent}`
  );
  // Screenshot Astrolabe Clockwork WITH real cover artwork & adaptive cover accent!
  await selectStagePreset('astrolabe_clock');
  await win.waitForTimeout(750);
  await win.screenshot({ path: path.join(screenshotDir, '04e-stage-astrolabe-clock.png') });
  // Turn adaptive accent back off to verify clean restoration to Black-Gold
  await win.click('[data-testid="stage-tools-menu-btn"]');
  await win.waitForSelector('[data-testid="stage-adaptive-accent-btn"]', { timeout: 5000 });
  await win.click('[data-testid="stage-adaptive-accent-btn"]');
  await win.keyboard.press('Escape');
  await win.waitForSelector('[data-testid="stage-tools-popover"]', { state: 'detached', timeout: 5000 });
  await win.waitForTimeout(250);

  await selectStagePreset('cover_particles');
  await win.waitForTimeout(950);
  await win.screenshot({ path: path.join(screenshotDir, '05-stage-3d-cover-relief.png') });

  // Switch to Right-Side Large 3D Vinyl Cover WHILE cover_particles is active (Screenshot 2 & 4 regression check: ZERO diagonal slicing, ZERO corner cutout!)
  const layoutBtnTextBefore = (await win.locator('[data-testid="stage-layout-toggle"]').textContent())?.trim();
  assert.equal(layoutBtnTextBefore, '黑胶视图', `Expected crisp label 黑胶视图, got ${layoutBtnTextBefore}`);
  await win.click('[data-testid="stage-layout-toggle"]');
  await win.waitForTimeout(900);
  const layoutBtnTextAfter = (await win.locator('[data-testid="stage-layout-toggle"]').textContent())?.trim();
  assert.equal(layoutBtnTextAfter, '全景歌词', `Expected crisp label 全景歌词, got ${layoutBtnTextAfter}`);
  await win.screenshot({ path: path.join(screenshotDir, '05b-stage-vinyl-over-cover.png') });

  // Also capture Right-Side Large 3D Vinyl Cover over Interstellar Blackhole
  await selectStagePreset('blackhole_accretion');
  await win.waitForTimeout(850);
  await win.screenshot({ path: path.join(screenshotDir, '05-stage-3d-right-vinyl.png') });

  // Verify lyric drag-to-pan ALSO works cleanly on left-shifted lyrics in Vinyl view!
  await win.mouse.move(360, 400);
  await win.mouse.down();
  await win.mouse.move(260, 310, { steps: 10 });
  await win.mouse.up();
  await win.waitForTimeout(250);
  const vinylPanX = Number(await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-lyric-pan-x'));
  const vinylPanY = Number(await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-lyric-pan-y'));
  assert.ok(
    vinylPanX < -0.4 && vinylPanY > 0.4,
    `Holding & dragging left-side lyrics in Vinyl view must pan lyrics cleanly, got panX=${vinylPanX}, panY=${vinylPanY}`
  );
  await win.mouse.dblclick(360, 400);
  await win.waitForTimeout(250);
  assert.equal(
    await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-lyric-pan-x'),
    '0.000',
    'Double-click in Vinyl view must reset lyric pan'
  );

  // Verify separated interaction toggle works cleanly (split -> linked -> particles_only -> split)
  assert.equal(await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-interaction-mode'), 'split');
  await win.click('[data-testid="stage-interaction-mode-btn"]');
  await win.waitForTimeout(150);
  assert.equal(await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-interaction-mode'), 'linked');
  await win.click('[data-testid="stage-interaction-mode-btn"]');
  await win.click('[data-testid="stage-interaction-mode-btn"]'); // back to split

  // Test Poster Modal supports up to 20 lines (not capped at 4!) & ZERO text overlap across default & reopen!
  await win.click('[data-testid="stage-poster-btn"]');
  await win.waitForSelector('[data-testid="lyric-poster-modal"]');
  const posterHeaderText = await win.locator('[data-testid="lyric-poster-modal"]').textContent();
  assert.ok(posterHeaderText?.includes('最多 20 句'), `Poster modal should allow 20 lines, got: ${posterHeaderText}`);
  await win.waitForTimeout(450);
  await win.screenshot({ path: path.join(screenshotDir, '10-lyric-poster-clean.png') });
  await win.keyboard.press('Escape');

  // Switch preset to quantum_sphere for persistence test
  await selectStagePreset('quantum_sphere');
  await win.waitForTimeout(350);

  // Rapid skip anti-race test (8x)
  for (let i = 0; i < 8; i++) {
    await win.click('[data-testid="btn-next"]');
    await win.waitForTimeout(55);
  }
  await win.waitForTimeout(600);
  // Ensure we aren't parked on the final slot of the 3-track sequence queue so subsequent Up-Next checks deterministically have a next track
  const afterSkipIdx = await win.evaluate(async () => {
    const q = await window.meloharbor.queueGet();
    return { curIdx: q.items.findIndex((x) => x.queueItemId === q.currentQueueItemId), len: q.items.length };
  });
  if (afterSkipIdx.len >= 2 && afterSkipIdx.curIdx >= afterSkipIdx.len - 1) {
    await win.click('[data-testid="btn-prev"]');
    await win.waitForTimeout(350);
  }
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

  // Regression: With custom background video/photo active, switching 3D formation MUST preserve custom scene AND overlay blackhole softly!
  await win.keyboard.press('Escape');
  await selectStagePreset('blackhole_accretion');
  await win.waitForTimeout(650);
  await win.screenshot({ path: path.join(screenshotDir, '01b-blackhole-over-photo.png') });
  assert.equal(
    await win.locator('[data-testid="stage-backdrop"]').getAttribute('data-scene'),
    'harbor',
    'Custom background media + 3D particle overlay MUST preserve custom scene instead of resetting to default!'
  );
  assert.equal(
    await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-preset'),
    'blackhole_accretion'
  );
  await win.click('[data-testid="nav-scene-panel"]');

  await win.click('[data-testid="panel-scene-darkroom"]');
  await win.waitForSelector('[data-testid="darkroom-stage"]', { timeout: 5000 });
  await win.click('[data-testid="panel-scene-startide"]');
  await win.waitForSelector('[data-testid="startide-3d-stage"]', { timeout: 5000 });
  await win.keyboard.press('Escape');
  await selectStagePreset('quantum_sphere');
  await win.waitForTimeout(250);
  console.log('[E2E] PASS 4: Zero duplicate lyrics, custom bg preserved on Home matrix, muted video + particle overlay');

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

  // 5b. Sprint 2 (v1.7) E2E Verification: AI Copilot 3.0 Multi-Domain Choreography + Undo, StemMixer, Soundscape & BeatFX/Audio Craft!
  await win.fill(
    '[data-testid="ai-prompt-input"]',
    '外面在下雨，帮我切雨窗手笺、开细雨声和唱片室混响，再接 2 首舒缓'
  );
  await win.click('[data-testid="ai-submit-btn"]');
  await win.waitForSelector('[data-testid="ai-env-action-banner"]', { timeout: 8000 });
  await win.click('[data-testid="ai-apply-journey-btn"]');
  await win.waitForTimeout(450);
  await sceneSettled();
  const presetAfterAi = await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-preset');
  assert.equal(presetAfterAi, 'rain_pane', `AI Copilot 3.0 must switch stage to rain_pane, got ${presetAfterAi}`);
  await win.waitForSelector('[data-testid="ai-undo-btn"]', { timeout: 5000 });
  await win.click('[data-testid="ai-undo-btn"]');
  await win.waitForTimeout(400);
  await sceneSettled();
  const presetAfterUndo = await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-preset');
  assert.equal(
    presetAfterUndo,
    'quantum_sphere',
    `AI Copilot 3.0 Undo must restore stage to quantum_sphere, got ${presetAfterUndo}`
  );

  // v2.3.2 refinement: AI Copilot header "添加 API Key" shortcut jumps straight to Settings -> 桌面与 AI -> API Key input!
  await win.waitForSelector('[data-testid="ai-add-apikey-btn"]', { timeout: 5000 });
  await win.click('[data-testid="ai-add-apikey-btn"]');
  await win.waitForSelector('[data-testid="scene-panel"]', { timeout: 5000 });
  await win.waitForSelector('[data-testid="me-ai-apikey-input"]', { timeout: 5000 });
  await win.waitForTimeout(250);
  await win.screenshot({ path: path.join(screenshotDir, '06b-ai-apikey-jump.png') });
  // Restore default offline_rules mode cleanly
  await win.locator('[data-testid="me-ai-config-section"] select').selectOption('offline_rules');
  await win.waitForTimeout(150);
  await win.keyboard.press('Escape');
  await win.waitForTimeout(250);

  // T2.3 + E5: Open StemMixer & Practice Pitch Workshop Popover -> KTV preset + pitch shift!
  await win.click('[data-testid="btn-toggle-stem-mixer"]');
  await win.waitForSelector('[data-testid="stem-mixer-popover"]', { timeout: 5000 });
  await win.click('[data-testid="stem-preset-ktv"]');
  await win.waitForTimeout(350);
  await win.screenshot({ path: path.join(screenshotDir, '07-stem-mixer-popover.png') });
  await win.click('[data-testid="stem-preset-original"]');
  await win.keyboard.press('Escape');
  await win.waitForTimeout(200);

  // T2.4 + E6: Open Harbor Soundscape & Spatial IR Reverb Popover -> vinyl_studio + rainy_monologue!
  await win.click('[data-testid="btn-toggle-soundscape"]');
  await win.waitForSelector('[data-testid="soundscape-popover"]', { timeout: 5000 });
  await win.click('[data-testid="reverb-room-vinyl_studio"]');
  await win.click('[data-testid="soundscape-recipe-rainy_monologue"]');
  await win.waitForTimeout(400);
  await win.screenshot({ path: path.join(screenshotDir, '08-soundscape-popover.png') });
  await win.click('[data-testid="soundscape-reset-btn"]');
  await win.keyboard.press('Escape');
  await win.waitForTimeout(200);

  // T2.1 + T2.2 + T2.4: BeatFX 3-state switch + Audio Craft tab (AutoMix 2.0 + Local FFmpeg + Hi-Fi WASAPI card)!
  await win.click('[data-testid="nav-scene-panel"]');
  await win.waitForSelector('[data-testid="scene-panel"]', { timeout: 5000 });
  await win.click('[data-testid="panel-tab-visual"]');
  await win.click('[data-testid="beatfx-mode-auto_analyze"]');
  await win.waitForTimeout(250);
  assert.equal(
    await win.locator('[data-testid="stage-backdrop"]').getAttribute('data-beat-fx-mode'),
    'auto_analyze',
    'BeatFX 3-state switch must update data-beat-fx-mode cleanly'
  );
  await win.click('[data-testid="panel-tab-audio"]');
  await win.waitForSelector('[data-testid="analysis-runtime-card"]', { timeout: 5000 });
  await win.waitForSelector('[data-testid="hifi-wasapi-card"]', { timeout: 5000 });
  await win.waitForTimeout(400);
  await win.screenshot({ path: path.join(screenshotDir, '09-audio-craft-v17.png') });
  // Restore quantum_sphere for Step 6 restart persistence check
  await win.click('[data-testid="panel-tab-visual"]');
  await win.keyboard.press('Escape');
  await selectStagePreset('quantum_sphere');
  await win.waitForTimeout(250);
  console.log('[E2E] PASS 5: AI Copilot 3.0 Multi-Domain & Undo, StemMixer, Soundscape, BeatFX & Audio Craft v1.7');

  // 5c. Sprint 3 (v1.9.0) E2E Verification: Creative Studio Video Export Tab (Mod-gated default OFF -> unlocked via lyric_pv_export Mod), Wallpaper Mode Multi-Display & Stage Gateway QR!
  await win.click('[data-testid="stage-poster-btn"]');
  await win.waitForSelector('[data-testid="lyric-poster-modal"]', { timeout: 5000 });
  assert.equal(
    await win.locator('[data-testid="studio-tab-video"]').count(),
    0,
    'Dynamic PV Video Export tab must remain cleanly hidden by default until lyric_pv_export Mod is installed'
  );
  await win.keyboard.press('Escape');
  await win.waitForSelector('[data-testid="lyric-poster-modal"]', { state: 'detached', timeout: 5000 });

  // Install synthetic lyric_pv_export Mod into isolatedUserData & sync renderer store via ScenePanel
  const e2ePvModPath = path.join(isolatedUserData, 'e2e-pv-export.melomod.json');
  fs.writeFileSync(
    e2ePvModPath,
    JSON.stringify(
      {
        schemaVersion: 1,
        id: 'lyric-pv-video-export',
        name: '双通道动态歌词 PV 导出',
        version: '1.0.0',
        author: 'Aurune E2E',
        description: 'E2E 自动化验证：解锁双通道动态歌词 PV 视频导出标签页。',
        kind: 'feature_mod',
        capabilities: ['lyric_pv_export'],
        badgeText: 'PV导出',
      },
      null,
      2
    ),
    'utf8'
  );
  const modImportRes = await win.evaluate((p) => window.meloharbor.meloModImport(p), e2ePvModPath);
  assert.equal(modImportRes?.ok, true, `Expected lyric_pv_export Mod import to succeed, got ${JSON.stringify(modImportRes)}`);
  await win.click('[data-testid="nav-scene-panel"]');
  await win.waitForSelector('[data-testid="scene-panel"]', { timeout: 5000 });
  await win.waitForTimeout(300);
  await win.keyboard.press('Escape');
  await win.waitForSelector('[data-testid="scene-panel"]', { state: 'detached', timeout: 5000 });

  await win.click('[data-testid="stage-poster-btn"]');
  await win.waitForSelector('[data-testid="lyric-poster-modal"]', { timeout: 5000 });
  await win.click('[data-testid="studio-tab-video"]');
  await win.waitForSelector('[data-testid="video-export-panel"]', { timeout: 5000 });
  // Dynamic PV audio toggle MUST default to OFF (不添加对应音频) and toggle cleanly when checked!
  assert.equal(
    await win.locator('[data-testid="export-include-audio"]').isChecked(),
    false,
    'Dynamic PV includeAudio checkbox must default to unchecked (不添加对应音频)'
  );
  assert.equal(
    await win.locator('[data-testid="video-export-audio-badge"]').getAttribute('data-include-audio'),
    'false',
    'Dynamic PV badge must indicate silent video by default'
  );
  await win.click('[data-testid="export-include-audio"]');
  assert.equal(
    await win.locator('[data-testid="export-include-audio"]').isChecked(),
    true,
    'Clicking includeAudio checkbox must enable corresponding track audio'
  );
  assert.equal(
    await win.locator('[data-testid="video-export-audio-badge"]').getAttribute('data-include-audio'),
    'true',
    'Dynamic PV badge must update when corresponding track audio is enabled'
  );
  await win.click('[data-testid="export-include-audio"]'); // restore default unchecked for screenshot verification
  // Verify Dynamic PV Lyric Selection auto-syncs startSec/endSec and updates selected count!
  await win.waitForSelector('[data-testid="pv-lyric-selector"]', { timeout: 3000 });
  const pvRowCount = await win.locator('[data-testid^="pv-lyric-row-"]').count();
  if (pvRowCount >= 2) {
    await win.click('[data-testid="pv-lyric-row-0"]');
    await win.click('[data-testid="pv-lyric-row-1"]');
    assert.equal(
      await win.locator('[data-testid="video-export-audio-badge"]').getAttribute('data-selected-lyric-count'),
      '2',
      'Selecting 2 lyrics in Dynamic PV export must update selected lyric count badge to 2'
    );
    const syncedEndSec = Number(await win.locator('[data-testid="export-end-sec"]').inputValue());
    assert.ok(syncedEndSec > 0, `Selecting lyrics must sync endSec > 0, got ${syncedEndSec}`);
    await win.click('[data-testid="pv-lyrics-clear"]');
    assert.equal(
      await win.locator('[data-testid="video-export-audio-badge"]').getAttribute('data-selected-lyric-count'),
      '0',
      'Clearing PV lyric selection must reset selected count to 0'
    );
  }
  await win.click('[data-testid="export-aspect-9-16"]');
  await win.waitForTimeout(260);
  assert.equal(
    await win.locator('[data-testid="video-aspect-preview"]').getAttribute('data-aspect'),
    '9:16',
    'Switching to 9:16 vertical short-video framing must update preview ratio'
  );
  await win.waitForSelector('[data-testid="video-safe-guides"]', { timeout: 3000 });
  await win.screenshot({ path: path.join(screenshotDir, '11-creative-studio-video.png') });
  await win.click('[data-testid="export-aspect-16-9"]');
  await win.waitForTimeout(180);
  assert.equal(
    await win.locator('[data-testid="video-aspect-preview"]').getAttribute('data-aspect'),
    '16:9',
    'Switching back to 16:9 horizontal framing must update preview ratio'
  );
  await win.keyboard.press('Escape');
  await win.waitForSelector('[data-testid="lyric-poster-modal"]', { state: 'detached', timeout: 5000 });

  // Open ScenePanel -> 桌面与 AI tab: verify Wallpaper Mode multi-display card & Stage Gateway QR/OBS!
  await win.click('[data-testid="nav-scene-panel"]');
  await win.waitForSelector('[data-testid="scene-panel"]', { timeout: 5000 });
  await win.click('[data-testid="panel-tab-system"]');
  await win.waitForSelector('[data-testid="wallpaper-mode-card"]', { timeout: 5000 });
  await win.waitForSelector('[data-testid="wallpaper-display-topology"]', { timeout: 5000 });
  await win.waitForSelector('[data-testid="stage-gateway-card"]', { timeout: 5000 });

  const wpStatus = await win.evaluate(() => window.meloharbor.wallpaperGetStatus());
  assert.equal(wpStatus.koffiLoaded, true, `koffi must be loaded cleanly on Windows, got ${JSON.stringify(wpStatus)}`);

  await win.click('[data-testid="toggle-stage-gateway"]');
  await win.waitForSelector('[data-testid="stage-gateway-qr"]', { timeout: 6000 });
  await win.click('[data-testid="toggle-stage-lan"]');
  await win.waitForTimeout(450);
  const qrSrc = await win.locator('[data-testid="stage-gateway-qr"]').getAttribute('src');
  assert.ok(qrSrc && qrSrc.startsWith('data:image/png;base64,'), 'Stage Gateway QR code must render a valid PNG DataURL');
  const pairCode = (await win.locator('[data-testid="stage-gateway-code"]').textContent())?.trim() || '';
  assert.match(pairCode, /^\d{6}$/, `Expected 6-digit pairing code, got "${pairCode}"`);

  // Verify live OBS HTTP/HTTPS endpoint returns 200 directly from running Electron core-service!
  const gwStatus = await win.evaluate(() => window.meloharbor.stageGatewayGetStatus());
  const obsStatus = await new Promise((resolve, reject) => {
    const mod = gwStatus.obsTransparentUrl.startsWith('https://') ? https : http;
    const req = mod.get(
      gwStatus.obsTransparentUrl,
      gwStatus.obsTransparentUrl.startsWith('https://') ? { rejectUnauthorized: false } : {},
      (res) => {
        res.resume();
        resolve(res.statusCode || 0);
      }
    );
    req.on('error', reject);
  });
  assert.equal(obsStatus, 200, `Live OBS route ${gwStatus.obsTransparentUrl} must return 200`);

  // Scroll Wallpaper card & Stage Gateway QR card cleanly into view for visual inspection
  await win.locator('[data-testid="wallpaper-mode-card"]').scrollIntoViewIfNeeded();
  await win.waitForTimeout(250);
  await win.screenshot({ path: path.join(screenshotDir, '12-wallpaper-and-gateway.png') });
  await win.locator('[data-testid="stage-gateway-qr"]').scrollIntoViewIfNeeded();
  await win.waitForTimeout(250);
  await win.screenshot({ path: path.join(screenshotDir, '13-stage-gateway-qr.png') });

  // Cleanly turn Stage Gateway off after verification
  await win.click('[data-testid="toggle-stage-gateway"]');
  await win.waitForTimeout(250);

  // Verify max lyric size (140px) renders genuinely large without vertical clipping or line overlap
  await win.click('[data-testid="panel-tab-visual"]');
  await win.waitForSelector('[data-testid="lyric-size-slider"]', { timeout: 5000 });
  await win.locator('[data-testid="lyric-size-slider"]').fill('140');
  await win.keyboard.press('Escape');
  await win.waitForTimeout(450);
  await win.screenshot({ path: path.join(screenshotDir, '14-max-lyric-size-140.png') });
  // Restore default 62px before Sprint 4 checks
  await win.evaluate(() => window.meloharbor.updateSettings({ visual: { lyricSize: 62 } }));
  await win.waitForTimeout(200);
  console.log('[E2E] PASS 5c: Sprint 3 Creative Studio Video Tab (9:16/16:9), Wallpaper Multi-Display (koffi), Stage Gateway QR/OBS & 140px Max Lyric Size');

  // 5d. Sprint 4 (v2.0.0) E2E Verification: Song Notes, Lattice Poster Wall, Batch Enrich, Navidrome + Diagnostics, Harbor Wrapped, Cloud Sync & MeloMod!
  // (a) Stage Song Notes modal: add a timestamped lyric note
  await win.click('[data-testid="stage-notes-btn"]');
  await win.waitForSelector('[data-testid="song-notes-modal"]', { timeout: 5000 });
  await win.fill('[data-testid="song-note-input"]', 'v2.0 终极星港实测：深夜黑金声场与弦乐尾音格外动人');
  await win.click('[data-testid="song-note-submit-btn"]');
  await win.waitForSelector('[data-testid="song-note-item"]', { timeout: 5000 });
  await win.waitForTimeout(300);
  await win.screenshot({ path: path.join(screenshotDir, '15-song-notes-v20.png') });
  await win.keyboard.press('Escape');
  await win.waitForSelector('[data-testid="song-notes-modal"]', { state: 'detached', timeout: 5000 });

  // (b) Library -> Lattice Queue Poster Wall + Auto-Focus toggle + Locate button
  await win.click('[data-testid="nav-library"]');
  await win.waitForSelector('[data-testid="library-page"]', { timeout: 5000 });
  await win.click('[data-testid="lib-tab-lattice"]');
  await win.waitForSelector('[data-testid="lattice-poster-wall"]', { timeout: 5000 });
  const latticeTileCount = await win.locator('[data-testid^="lattice-tile-"]').count();
  assert.ok(latticeTileCount >= 1, `Lattice poster wall must render track tiles, got ${latticeTileCount}`);
  await win.click('[data-testid="lattice-locate-btn"]');
  await win.click('[data-testid="lattice-autofocus-toggle"]');
  await win.waitForTimeout(200);
  await win.click('[data-testid="lattice-autofocus-toggle"]'); // toggle back ON
  await win.waitForTimeout(300);
  await win.screenshot({ path: path.join(screenshotDir, '16-lattice-poster-wall.png') });

  // (c) Batch Enrich modal preview
  await win.click('[data-testid="library-batch-enrich-btn"]');
  await win.waitForSelector('[data-testid="batch-enrich-modal"]', { timeout: 5000 });
  await win.waitForTimeout(350);
  await win.screenshot({ path: path.join(screenshotDir, '17-batch-enrich-v20.png') });
  await win.keyboard.press('Escape');
  await win.waitForSelector('[data-testid="batch-enrich-modal"]', { state: 'detached', timeout: 5000 });

  // (d) Providers tab -> Navidrome NAS card + Desensitized Diagnostics self-check
  await win.click('[data-testid="lib-tab-providers"]');
  await win.waitForSelector('[data-testid="navidrome-card"]', { timeout: 5000 });
  await win.click('[data-testid="provider-diagnostics-btn"]');
  await win.waitForSelector('[data-testid="provider-diagnostics-report"]', { timeout: 15000 });
  const diagText = (await win.locator('[data-testid="provider-diagnostics-report"]').textContent()) || '';
  assert.ok(diagText.includes('已强制抹除'), `Diagnostics report must include redaction guarantee, got: ${diagText.slice(0, 120)}`);
  await win.locator('[data-testid="navidrome-card"]').scrollIntoViewIfNeeded();
  await win.waitForTimeout(300);
  await win.screenshot({ path: path.join(screenshotDir, '18-navidrome-diagnostics-v20.png') });

  // (e) Home -> Harbor Wrapped visual modal
  await win.click('[data-testid="nav-home"]');
  await win.waitForSelector('[data-testid="open-wrapped-btn"]', { timeout: 5000 });
  await win.click('[data-testid="open-wrapped-btn"]');
  await win.waitForSelector('[data-testid="harbor-wrapped-modal"]', { timeout: 5000 });
  await win.click('[data-testid="wrapped-period-all"]');
  await win.waitForTimeout(450);
  const wrappedText = (await win.locator('[data-testid="harbor-wrapped-modal"]').textContent()) || '';
  assert.ok(wrappedText.includes('深夜黑金声场'), 'Harbor Wrapped must showcase featured song note excerpt');
  await win.screenshot({ path: path.join(screenshotDir, '19-harbor-wrapped-v20.png') });
  await win.keyboard.press('Escape');
  await win.waitForSelector('[data-testid="harbor-wrapped-modal"]', { state: 'detached', timeout: 5000 });

  // (f) ScenePanel -> 桌面与 AI tab: 256-Bucket Cloud Sync + MeloMod Sandbox + Safe Mode toggle
  await win.click('[data-testid="nav-scene-panel"]');
  await win.waitForSelector('[data-testid="scene-panel"]', { timeout: 5000 });
  await win.click('[data-testid="panel-tab-system"]');
  await win.waitForSelector('[data-testid="sync-settings-card"]', { timeout: 5000 });
  await win.waitForSelector('[data-testid="melomod-card"]', { timeout: 5000 });
  await win.locator('[data-testid="melomod-card"]').scrollIntoViewIfNeeded();
  await win.waitForTimeout(300);
  await win.screenshot({ path: path.join(screenshotDir, '20-sync-and-melomod-v20.png') });
  await win.keyboard.press('Escape');
  await win.waitForTimeout(200);
  console.log('[E2E] PASS 5d: Sprint 4 v2.0.0 Song Notes, Lattice Poster Wall, Batch Enrich, Navidrome/Diagnostics, Harbor Wrapped, Cloud Sync & MeloMod');

  // 5e. v2.1.0 Dual-Layer Orthogonal Stage (8x11=88), 5 Visual Originals, 4 Immersive Audio Engines,
  //     Bento Numbered Inline-Lyric Poster Wall, Right Cinema Dock (F Collapse), Minimal Pill & Up Next!
  // (1) Bento Numbered Inline-Lyric Poster Wall
  await win.click('[data-testid="nav-library"]');
  await win.waitForSelector('[data-testid="library-page"]', { timeout: 5000 });
  await win.click('[data-testid="lib-tab-lattice"]');
  await win.waitForSelector('[data-testid="lattice-poster-wall"]', { timeout: 5000 });
  await win.click('[data-testid="lattice-layout-bento"]');
  await win.waitForTimeout(350);
  const bentoLayout = await win.locator('[data-testid="lattice-poster-wall"]').getAttribute('data-layout-mode');
  assert.equal(bentoLayout, 'bento', 'Lattice poster wall must enter Bento numbered collage mode');
  const seqBadgeCount = await win.locator('[data-testid="lattice-seq-badge"]').count();
  assert.ok(seqBadgeCount >= 1, `Bento wall must display top-left sequence badges, got ${seqBadgeCount}`);
  await win.waitForSelector('[data-testid="lattice-hero-inline-lyric"]', { timeout: 5000 });
  // Regression check: verify Bento grid tiles are genuine non-overlapping square cards (no collapsed rows!)
  const tileBoxCheck = await win.evaluate(() => {
    const tiles = Array.from(document.querySelectorAll('[data-testid^="lattice-tile-"]'));
    return tiles.map((el) => {
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top) };
    });
  });
  assert.ok(tileBoxCheck.length >= 1, 'Expected at least 1 lattice tile');
  for (const box of tileBoxCheck) {
    assert.ok(box.h >= 86 && Math.abs(box.w - box.h) <= 6, `Lattice tile must be square and non-collapsed, got ${JSON.stringify(box)}`);
  }
  await win.screenshot({ path: path.join(screenshotDir, '21-bento-inline-lyrics-v21.png') });

  // (2) 4 Pure WebAudio Immersive Audio Popover (3D Radar Pad, 5 Physical Chambers, Chorus Expander, Ritual)
  await win.click('[data-testid="nav-stage"]');
  await win.waitForSelector('[data-testid="lyric-stage"]', { timeout: 5000 });
  await win.click('[data-testid="btn-toggle-immersive-audio"]');
  await win.waitForSelector('[data-testid="immersive-audio-popover"]', { timeout: 5000 });
  await win.waitForSelector('[data-testid="binaural-radar-pad"]', { timeout: 5000 });
  await win.click('[data-testid="binaural-preset-orbit_360"]');
  await win.click('[data-testid="chamber-underwater"]');
  await win.waitForSelector('[data-testid="btn-underwater-surface"]', { timeout: 3000 });
  await win.click('[data-testid="chamber-warm_tape"]');
  await win.click('[data-testid="ritual-vinyl_needle"]');
  await win.waitForTimeout(350);
  await win.screenshot({ path: path.join(screenshotDir, '22-immersive-audio-v21.png') });
  // Turn chamber back off and close popover
  await win.click('[data-testid="chamber-off"]');
  await win.click('[data-testid="btn-toggle-binaural"]');
  await win.click('[data-testid="btn-toggle-immersive-audio"]');
  await win.waitForSelector('[data-testid="immersive-audio-popover"]', { state: 'detached', timeout: 5000 });

  // (3) Enter v2.1 Dual-Layer Orthogonal Stage + Right-Side Cinema Dock via unified Stage Mode Picker
  await win.click('[data-testid="stage-preset-picker-btn"]');
  await win.waitForSelector('[data-testid="stage-preset-popover"]', { timeout: 5000 });
  if (await win.locator('[data-testid="stage-popover-tab-layered"]').isVisible()) {
    await win.click('[data-testid="stage-popover-tab-layered"]');
  }
  await win.click('[data-testid="stage-layered-lyric-lyric_diorama_ribbon"]');
  await win.waitForSelector('[data-testid="stage-cinema-dock"]', { timeout: 5000 });
  await win.waitForSelector('[data-testid="layered-stage-host"]', { timeout: 5000 });
  // v2.3.0 UX checks: Cinema Dock has draggable seek bar + enlarged「返回经典模式」&「收起」buttons
  await win.waitForSelector('[data-testid="cinema-dock-seek"]', { timeout: 4000 });
  assert.equal(
    (await win.locator('[data-testid="dock-switch-classic-btn"]').textContent())?.trim(),
    '返回经典模式',
    'Cinema Dock classic button must read 返回经典模式'
  );
  assert.ok(
    (await win.locator('[data-testid="dock-collapse-btn"]').textContent())?.includes('收起'),
    'Cinema Dock collapse button must include 收起 text'
  );

  // Verify dual-row independent switching via Cinema Dock arrows
  const lyricLabelBefore = (await win.locator('[data-testid="dock-lyric-name"]').textContent())?.trim();
  await win.click('[data-testid="dock-lyric-next"]');
  await win.waitForTimeout(200);
  const lyricLabelAfter = (await win.locator('[data-testid="dock-lyric-name"]').textContent())?.trim();
  assert.notEqual(lyricLabelAfter, lyricLabelBefore, 'Row 1 Lyric < > switcher must cycle lyric choreography layer');

  const bgLabelBefore = (await win.locator('[data-testid="dock-bg-name"]').textContent())?.trim();
  await win.click('[data-testid="dock-bg-next"]');
  await win.waitForTimeout(200);
  const bgLabelAfter = (await win.locator('[data-testid="dock-bg-name"]').textContent())?.trim();
  assert.notEqual(bgLabelAfter, bgLabelBefore, 'Row 2 Background < > switcher must cycle background layer independently');

  // Open the Cinema Dock expandable mix picker drawer so we can click any of the 8×11=88 combos directly
  await win.click('[data-testid="dock-lyric-name"]');
  await win.waitForSelector('[data-testid="pick-lyric-lyric_clockwork_astrolabe"]', { timeout: 4000 });

  // Helper to select exact orthogonal combination via live StageControlDock UI chips
  const selectLayeredCombo = async (lyricId, bgId, testIdToWait, shotName) => {
    await win.click(`[data-testid="pick-lyric-${lyricId}"]`);
    await win.click(`[data-testid="pick-bg-${bgId}"]`);
    await win.waitForSelector(`[data-testid="${testIdToWait}"]`, { timeout: 6000 });
    await win.waitForTimeout(500);
    await win.screenshot({ path: path.join(screenshotDir, shotName) });
  };

  // Key Video-Inspired Combinations
  await selectLayeredCombo('lyric_clockwork_astrolabe', 'bg_halftone_paper', 'lyric-layer-clockwork-astrolabe', '23-mix-clockwork-halftone-v21.png');
  assert.equal(
    await win.locator('[data-testid="app-header-bar"]').getAttribute('data-light-backdrop'),
    'true',
    'Top header bar must activate dark frosted scrim on light halftone background'
  );
  await selectLayeredCombo('lyric_diorama_ribbon', 'bg_porcelain_fold', 'lyric-layer-diorama-ribbon', '24-mix-diorama-porcelain-v21.png');
  assert.equal(
    await win.locator('[data-testid="app-header-bar"]').getAttribute('data-light-backdrop'),
    'false',
    'Top header bar returns to transparent on dark porcelain fold background'
  );
  await selectLayeredCombo('lyric_prism_editorial', 'bg_prism_planes', 'lyric-layer-prism-editorial', '25-mix-prism-editorial-v21.png');
  await selectLayeredCombo('lyric_kinetic_hud', 'bg_starfield_void', 'lyric-layer-kinetic-hud', '26-mix-kinetic-hud-starfield-v21.png');
  await selectLayeredCombo('lyric_shadow_condense', 'bg_monet_canvas', 'lyric-layer-shadow-condense', '27-mix-shadow-monet-v21.png');

  // All 5 Visual Originals
  await selectLayeredCombo('lyric_stem_terrarium', 'bg_ink_smoke', 'lyric-layer-stem-terrarium', '28-orig1-stem-terrarium-v21.png');
  await selectLayeredCombo('lyric_poetic_drift', 'bg_midnight_train', 'bg-layer-midnight-train', '29-orig2-midnight-train-v21.png');
  // Perform pointer fog-wipe sweep on Midnight Train window
  await win.mouse.move(420, 320);
  await win.mouse.down();
  await win.mouse.move(740, 360, { steps: 10 });
  await win.mouse.up();
  await win.waitForTimeout(200);
  await selectLayeredCombo('lyric_acoustic_lathe', 'bg_starfield_void', 'btn-save-lathe-poster', '30-orig3-acoustic-lathe-v21.png');
  await selectLayeredCombo('lyric_physics_sandbox', 'bg_monet_canvas', 'lyric-layer-physics-sandbox', '31-orig4-physics-sandbox-v21.png');
  await selectLayeredCombo('lyric_movable_sundial', 'bg_halftone_paper', 'lyric-layer-movable-sundial', '32-orig5-movable-sundial-v21.png');

  // Close mix drawer before testing F collapse
  await win.click('[data-testid="dock-lyric-name"]');

  // (4) Press F to collapse Cinema Dock -> animated morph to micro-pill -> restore -> switch to Minimal Pill + Up Next Toast
  await win.keyboard.press('f');
  await win.waitForSelector('[data-testid="dock-collapsed-pill"]', { timeout: 5000 });
  await win.waitForTimeout(420);
  await win.keyboard.press('f');
  await win.waitForSelector('[data-testid="stage-cinema-dock"]', { timeout: 5000 });
  await win.waitForTimeout(420);

  await win.click('[data-testid="dock-switch-minimal-btn"]');
  await win.waitForSelector('[data-testid="stage-minimal-pill"]', { timeout: 5000 });
  await win.evaluate(() => {
    window.dispatchEvent(new CustomEvent('meloharbor:previewUpNext', { detail: { show: true } }));
  });
  await win.waitForSelector('[data-testid="up-next-toast"]', { timeout: 5000 });
  await win.waitForTimeout(350);
  await win.screenshot({ path: path.join(screenshotDir, '33-minimal-pill-upnext-v21.png') });

  // Cleanly restore Classic 3D Stage with quantum_sphere via real UI clicks before PASS 6 restart persistence check
  await win.evaluate(() => {
    window.dispatchEvent(new CustomEvent('meloharbor:previewUpNext', { detail: { show: false } }));
  });
  await win.click('[data-testid="minimal-pill-restore-btn"]');
  await win.waitForSelector('[data-testid="stage-cinema-dock"]', { timeout: 5000 });
  await win.click('[data-testid="dock-switch-classic-btn"]');
  await win.waitForSelector('[data-testid="startide-3d-stage"]', { timeout: 6000 });
  await win.waitForTimeout(250);

  // (5) Verify Stage Workbench supports Dual-Layer 8x11 tuning tab & Settings bottom shows Taskbar Widget (default ON) + Open-Source Licenses!
  await win.click('[data-testid="stage-workbench-btn"]');
  await win.waitForSelector('[data-testid="stage-workbench-modal"]', { timeout: 5000 });
  // It remembers the page used last, which was the tuning one
  await win.click('[data-testid="workbench-tab-pick"]');
  await win.click('[data-testid="workbench-arch-layered"]');
  await win.waitForSelector('[data-testid="workbench-lyric-lyric_movable_sundial"]', { timeout: 5000 });
  await win.click('[data-testid="workbench-lyric-lyric_movable_sundial"]');
  await win.click('[data-testid="workbench-bg-bg_halftone_paper"]');
  await win.waitForTimeout(350);
  await win.screenshot({ path: path.join(screenshotDir, '34-workbench-dual-layer-v21.png') });
  // Switch back to classic preset in workbench before closing so PASS 6 persistence check stays on quantum_sphere
  await win.click('[data-testid="workbench-arch-preset"]');
  await win.click('[data-testid="workbench-mode-quantum_sphere"]');
  await win.keyboard.press('Escape');
  await win.waitForSelector('[data-testid="stage-workbench-modal"]', { state: 'detached', timeout: 5000 });

  // Open ScenePanel -> Desktop tab: verify Taskbar Widget defaults OFF + Open-Source License Notices at bottom!
  await win.click('[data-testid="nav-scene-panel"]');
  await win.waitForSelector('[data-testid="scene-panel"]', { timeout: 5000 });
  await win.click('[data-testid="panel-tab-system"]');
  const tbChecked = await win.locator('[data-testid="toggle-taskbar-widget"]').isChecked();
  assert.equal(tbChecked, false, 'Bottom Taskbar Widget must default to OFF');
  await win.locator('[data-testid="open-source-notices-card"]').scrollIntoViewIfNeeded();
  await win.click('[data-testid="toggle-oss-notices-btn"]');
  await win.waitForSelector('[data-testid="open-source-notices-list"]', { timeout: 4000 });
  await win.waitForTimeout(250);
  await win.screenshot({ path: path.join(screenshotDir, '35-settings-taskbar-and-oss-v21.png') });
  await win.keyboard.press('Escape');
  await win.waitForTimeout(200);
  console.log('[E2E] PASS 5e: v2.1.0 Dual-Layer 8x11 Stage, 5 Visual Originals, 4 Immersive Audio Engines, Bento Hero Lyrics, Cinema Dock (F), Minimal Pill & Up Next');

  // 5f. v2.2.0 Custom User Profile (Nickname + Signature + 1:1 Circular Avatar Cropper) & MeloUpdater Live Signed Check
  await win.click('[data-testid="nav-me-center"]');
  await win.waitForSelector('[data-testid="me-panel"]', { timeout: 6000 });
  await win.waitForSelector('[data-testid="me-profile-card"]', { timeout: 6000 });
  if (await win.locator('[data-testid="me-profile-edit-btn"]').isVisible()) {
    await win.click('[data-testid="me-profile-edit-btn"]');
  }
  await win.fill('[data-testid="me-profile-nickname-input"]', 'MoYan星港');
  await win.fill('[data-testid="me-profile-signature-input"]', '夜航听海，声动星辰');
  await win.click('[data-testid="me-profile-save-btn"]');
  await win.waitForTimeout(350);

  // Create a valid PNG temp file & feed it to AvatarCropModal via real file input -> confirm 256x256 crop
  const tempAvatarPng = path.join(isolatedUserData, 'source-avatar.png');
  fs.writeFileSync(
    tempAvatarPng,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    )
  );
  await win.setInputFiles('[data-testid="me-profile-avatar-file-input"]', tempAvatarPng);
  await win.waitForSelector('[data-testid="avatar-crop-modal"]', { timeout: 5000 });
  await win.click('[data-testid="avatar-crop-confirm-btn"]');
  await win.waitForSelector('[data-testid="avatar-crop-modal"]', { state: 'detached', timeout: 5000 });
  await win.waitForSelector('[data-testid="me-profile-avatar-img"]', { timeout: 5000 });
  await win.waitForSelector('[data-testid="nav-me-avatar"]', { timeout: 5000 });

  // Delete source file to prove managed copy in userDataDir/profile/ never breaks!
  fs.unlinkSync(tempAvatarPng);

  const navNickText = (await win.locator('[data-testid="nav-me-nickname"]').textContent())?.trim() || '';
  assert.equal(navNickText, 'MoYan星港', `Top-right Me button must reflect custom nickname, got "${navNickText}"`);

  // Verify HomePage greeting linkage
  await win.click('[data-testid="nav-home"]');
  await win.waitForSelector('[data-testid="home-profile-greeting"]', { timeout: 5000 });
  const greetingText = (await win.locator('[data-testid="home-profile-greeting"]').textContent()) || '';
  assert.ok(greetingText.includes('MoYan星港'), `Home greeting must contain custom nickname, got "${greetingText}"`);
  await win.waitForTimeout(300);
  await win.screenshot({ path: path.join(screenshotDir, '36-profile-home-and-header-v22.png') });

  // Verify MeCenter -> System tab 「版本与在线更新」 card + signed local HTTP mock update check -> UpdateModal
  const mockArtifactBytes = Buffer.from('MELOHARBOR-MOCK-INSTALLER-PAYLOAD-V230');
  const mockArtifactSha = crypto.createHash('sha256').update(mockArtifactBytes).digest('hex').toUpperCase();
  let mockManifestBytes = Buffer.alloc(0);
  let mockManifestSig = '';
  const mockUpdateServer = http.createServer((req, res) => {
    if (req.url === '/update-manifest.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(mockManifestBytes);
      return;
    }
    if (req.url === '/update-manifest.sig') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(mockManifestSig);
      return;
    }
    if (req.url === '/Aurune-Beta-v9.9.0-Portable.exe') {
      res.writeHead(200, { 'Content-Length': String(mockArtifactBytes.length), 'Accept-Ranges': 'bytes' });
      res.end(mockArtifactBytes);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => mockUpdateServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockUpdateServer.address().port;
  const mockBaseUrl = `http://127.0.0.1:${mockPort}`;
  const mockManifestObj = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    channels: {
      stable: {
        version: '9.9.0',
        displayVersion: 'v9.9.0',
        pubDate: new Date().toISOString(),
        highlights: [
          'Aurune Ed25519 数字签名 + SHA-256 校验验证成功',
          '「我的」自定义昵称与本地托管头像全链路联动',
        ],
        changelogMarkdown: '## v9.9.0\n- E2E 自动更新演练版本',
        artifacts: {
          portable_exe: {
            fileName: 'Aurune-Beta-v9.9.0-Portable.exe',
            size: mockArtifactBytes.length,
            sha256: mockArtifactSha,
            urls: [`${mockBaseUrl}/Aurune-Beta-v9.9.0-Portable.exe`],
          },
        },
      },
    },
  };
  mockManifestBytes = Buffer.from(JSON.stringify(mockManifestObj, null, 2), 'utf8');
  mockManifestSig = crypto.sign(null, mockManifestBytes, e2eUpdateKeys.privateKey).toString('base64');

  try {
    await win.click('[data-testid="nav-scene-panel"]');
    await win.waitForSelector('[data-testid="scene-panel"]', { timeout: 5000 });
    await win.click('[data-testid="panel-tab-system"]');
    await win.waitForSelector('[data-testid="me-updater-card"]', { timeout: 5000 });
    await win.locator('[data-testid="me-updater-card"]').scrollIntoViewIfNeeded();
    // Configure custom feed URL to local signed mock server & click 检查更新!
    await win.evaluate(async (feedUrl) => {
      await window.meloharbor.updaterUpdateSettings({ channel: 'stable', customFeedUrls: [feedUrl] });
    }, mockBaseUrl);
    await win.click('[data-testid="updater-check-btn"]');
    await win.waitForSelector('[data-testid="update-modal"]', { timeout: 8000 });
    const modalText = (await win.locator('[data-testid="update-modal"]').textContent()) || '';
    assert.ok(modalText.includes('v9.9.0'), `UpdateModal must show discovered version, got "${modalText}"`);
    await win.waitForSelector('[data-testid="update-modal-download-btn"]', { timeout: 5000 });
    await win.waitForTimeout(300);
    await win.screenshot({ path: path.join(screenshotDir, '37-updater-card-and-modal-v22.png') });
    await win.click('[data-testid="update-modal-close-btn"]');
    await win.waitForSelector('[data-testid="update-modal"]', { state: 'detached', timeout: 5000 });
    await win.waitForSelector('[data-testid="updater-toast-banner"]', { timeout: 5000 });
    await win.waitForSelector('[data-testid="updater-nav-dot"]', { timeout: 5000 });
  } finally {
    await new Promise((resolve) => mockUpdateServer.close(resolve));
  }

  // Close Settings modal FIRST, then navigate to 3D Stage for PASS 5g & PASS 6 restart persistence check
  await win.keyboard.press('Escape');
  await win.waitForTimeout(250);
  await win.click('[data-testid="nav-stage"]');
  await win.waitForTimeout(350);
  console.log('[E2E] PASS 5f: v2.2.0 Custom Nickname/Avatar (Cropper + Header + Home) & MeloUpdater Signed Check + UpdateModal');

  // 5g. v2.3.2 Stage & PlayerBar UX Check: Favorite Heart Button + Clean Stage Chrome + GPU Accel Toggle
  await win.mouse.move(700, 420);
  await win.waitForSelector('[data-testid="btn-toggle-favorite"]', { timeout: 5000 });
  const customBgBtnText = ((await win.locator('[data-testid="stage-import-image-btn"]').textContent()) || '').trim();
  assert.ok(
    customBgBtnText.includes('自定义背景'),
    `Custom background button must read "自定义背景", got "${customBgBtnText}"`
  );
  await win.screenshot({ path: path.join(screenshotDir, '38-v23-stage-ux-and-top-left-particles.png') });
  console.log('[E2E] PASS 5g: v2.3.2 Favorite Heart Button + Clean 3D Stage Chrome + "自定义背景" verified');

  assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join('; ')}`);
  await app.close();

  // 6. Restart Persistence Check (persists quantum_sphere formation + custom profile nickname & managed avatar cleanly!)
  const session2 = await launchApp(isolatedUserData);
  app = session2.app;
  win = session2.win;
  await win.waitForSelector('[data-testid="startide-3d-stage"]', { timeout: 15000 });
  await win.waitForTimeout(600);
  const persistedPreset = await win.locator('[data-testid="startide-3d-stage"]').getAttribute('data-preset');
  assert.equal(persistedPreset, 'quantum_sphere', `Expected persisted 3D preset quantum_sphere, got ${persistedPreset}`);
  const persistedNick = (await win.locator('[data-testid="nav-me-nickname"]').textContent())?.trim() || '';
  assert.equal(persistedNick, 'MoYan星港', `Custom nickname must persist across cold restart, got "${persistedNick}"`);
  await win.waitForSelector('[data-testid="nav-me-avatar"]', { timeout: 5000 });
  const avatarLoaded = await win.evaluate(() => {
    const img = document.querySelector('[data-testid="nav-me-avatar"]');
    return Boolean(img && img.complete && img.naturalWidth > 0);
  });
  assert.equal(avatarLoaded, true, 'Managed local avatar must render with zero broken image after cold restart');
  console.log('[E2E] PASS 6: Spatial 3D formation + custom nickname & managed avatar persisted cleanly across full Electron restart');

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
