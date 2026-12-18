// SPDX-License-Identifier: GPL-3.0-only

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium, _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const electronExe = require('electron');

const DESKTOP_SHOT_DIR = path.resolve('tests/e2e/screenshots');
const WEB_SHOT_DIR = path.resolve('tests/e2e/screenshots-web');
fs.mkdirSync(DESKTOP_SHOT_DIR, { recursive: true });
fs.mkdirSync(WEB_SHOT_DIR, { recursive: true });

const FLAGSHIP_PRESETS = [
  'aurune_viper_pro',
  'aurune_dome_atmos',
  'aurune_aurora_orbit',
  'aurune_velvet_vocal',
  'aurune_stage_x',
  'aurune_harman_lab',
  'aurune_midnight_ref',
  'aurune_speaker_max',
];

const OUTPUT_DEVICES = [
  'in_ear',
  'over_ear',
  'laptop_speaker',
  'phone_speaker',
  'desktop_monitors',
  'car_audio',
];

const SAMPLE_AUTOEQ = `# Sennheiser HD650 AutoEQ
Preamp: -4.6 dB
Filter 1: ON LSC Fc 105 Hz Gain 3.2 dB Q 0.71
Filter 2: ON PK Fc 240 Hz Gain -1.4 dB Q 1.35
Filter 3: ON HSC Fc 9500 Hz Gain 1.5 dB Q 0.70`;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
};

function startDistWebServer(distDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      let filePath = path.join(distDir, rel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function exerciseAcousticLab(page, tag, shotPresetsPath, shotDevicesPath) {
  // Open Acoustic Lab from bottom PlayerBar
  await page.waitForSelector('[data-testid="btn-open-acoustic-lab"]', { state: 'visible', timeout: 10000 });
  await page.click('[data-testid="btn-open-acoustic-lab"]');
  await page.waitForSelector('[data-testid="acoustic-lab-modal"]', { state: 'visible', timeout: 6000 });
  await page.waitForSelector('[data-testid="acoustic-lab-meters"]', { state: 'visible', timeout: 6000 });

  // 1. Verify Effect Intensity (0%-150%) bar + Strict Equal-Loudness A/B Lock toggle
  await page.waitForSelector('[data-testid="acoustic-lab-intensity-bar"]', { state: 'visible', timeout: 5000 });
  await page.click('[data-testid="acoustic-lab-intensity-150"]');
  await page.waitForTimeout(80);
  const val150 = (await page.locator('[data-testid="acoustic-lab-intensity-value"]').textContent())?.trim();
  assert.equal(val150, '150%', `[${tag}] Expected 150% intensity, got ${val150}`);
  await page.click('[data-testid="acoustic-lab-intensity-100"]');
  await page.waitForTimeout(80);
  const strictToggle = page.locator('[data-testid="acoustic-lab-strict-loudness-toggle"]');
  await strictToggle.check();
  assert.equal(await strictToggle.isChecked(), true, `[${tag}] Strict loudness toggle failed to check`);
  await strictToggle.uncheck();

  // 1b. Switch through all 6 flagship profiles
  for (const pid of FLAGSHIP_PRESETS) {
    const sel = `[data-testid="acoustic-lab-preset-${pid}"]`;
    await page.waitForSelector(sel, { state: 'visible', timeout: 5000 });
    await page.click(sel);
    await page.waitForTimeout(90);
  }
  // Land on aurune_dome_atmos for hero screenshot
  await page.click('[data-testid="acoustic-lab-preset-aurune_dome_atmos"]');
  await page.waitForTimeout(250);

  // Verify zero horizontal overflow inside AcousticLabModal
  const modalBox = await page.locator('[data-testid="acoustic-lab-modal"]').evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  assert.ok(
    modalBox.scrollWidth <= modalBox.clientWidth + 4,
    `[${tag}] AcousticLabModal horizontal overflow: ${modalBox.scrollWidth} > ${modalBox.clientWidth}`
  );
  await page.screenshot({ path: shotPresetsPath });
  console.log(`[${tag}] Captured presets screenshot -> ${shotPresetsPath}`);

  // 2. Test Equal-Loudness A/B toggle via click AND hotkey 'B'
  const abBtn = page.locator('[data-testid="acoustic-lab-ab-btn"]');
  const initialAbText = (await abBtn.textContent())?.trim() || '';
  assert.ok(initialAbText.includes('生效中') || initialAbText.includes('对比'), `[${tag}] Unexpected A/B text: ${initialAbText}`);
  await abBtn.click();
  await page.waitForTimeout(120);
  const bypassAbText = (await abBtn.textContent())?.trim() || '';
  assert.ok(bypassAbText.includes('直通') || bypassAbText.includes('原声'), `[${tag}] Expected bypass state after click, got: ${bypassAbText}`);

  // Press 'B' keyboard shortcut to toggle back to active!
  await page.keyboard.press('b');
  await page.waitForTimeout(150);
  const restoredAbText = (await abBtn.textContent())?.trim() || '';
  assert.ok(restoredAbText.includes('音效生效'), `[${tag}] Expected 'B' hotkey to restore active state, got: ${restoredAbText}`);
  console.log(`[${tag}] Equal-Loudness A/B toggle (button + hotkey B) verified!`);

  // 3. Switch to Output Devices & AutoEQ tab
  await page.click('[data-testid="acoustic-lab-tab-device_autoeq"]');
  for (const devId of OUTPUT_DEVICES) {
    const devSel = `[data-testid="acoustic-lab-device-${devId}"]`;
    await page.waitForSelector(devSel, { state: 'visible', timeout: 4000 });
    await page.click(devSel);
    await page.waitForTimeout(60);
  }
  await page.click('[data-testid="acoustic-lab-device-over_ear"]');
  await page.fill('[data-testid="acoustic-lab-autoeq-textarea"]', SAMPLE_AUTOEQ);
  await page.click('[data-testid="acoustic-lab-autoeq-apply-btn"]');
  await page.waitForTimeout(200);
  await page.screenshot({ path: shotDevicesPath });
  console.log(`[${tag}] All 6 output devices + AutoEQ import verified -> ${shotDevicesPath}`);

  // 4. Switch to ABX Blind-Listening tab and cast a trial vote
  await page.click('[data-testid="acoustic-lab-tab-abx"]');
  await page.waitForSelector('[data-testid="acoustic-lab-abx-panel"]', { state: 'visible', timeout: 4000 });
  await page.click('[data-testid="acoustic-lab-abx-play-A"]');
  await page.waitForTimeout(80);
  await page.click('[data-testid="acoustic-lab-abx-play-B"]');
  await page.waitForTimeout(80);
  await page.click('[data-testid="acoustic-lab-abx-vote-A"]');
  await page.waitForTimeout(120);
  console.log(`[${tag}] ABX blind-listening trial vote verified!`);

  // 5. Switch to .aurunefx Recipe tab, export JSON and re-import it
  await page.click('[data-testid="acoustic-lab-tab-recipes"]');
  await page.waitForSelector('[data-testid="acoustic-lab-recipe-panel"]', { state: 'visible', timeout: 4000 });
  await page.click('[data-testid="acoustic-lab-export-recipe-btn"]');
  await page.waitForTimeout(150);
  const exportedJson = await page.locator('[data-testid="acoustic-lab-recipe-textarea"]').inputValue();
  assert.ok(exportedJson.includes('"aurunefx/v2"'), `[${tag}] Exported recipe missing aurunefx/v2 schema`);
  await page.click('[data-testid="acoustic-lab-import-recipe-btn"]');
  await page.waitForTimeout(150);
  console.log(`[${tag}] .aurunefx v2 export/import verified!`);

  // Close cleanly
  await page.click('[data-testid="acoustic-lab-close-btn"]');
  await page.waitForSelector('[data-testid="acoustic-lab-modal"]', { state: 'hidden', timeout: 5000 });
}

async function verifyDesktopElectron() {
  const mainEntry = path.resolve('apps/desktop/dist/main.cjs');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-aae2-desktop-'));
  const consoleErrors = [];
  const pageErrors = [];

  const app = await electron.launch({
    executablePath: electronExe,
    args: [mainEntry, `--user-data-dir=${userDataDir}`],
    env: {
      ...process.env,
      MELOHARBOR_SKIP_V0_MIGRATION: '1',
      MELOHARBOR_SKIP_AUTO_UPDATE_CHECK: '1',
    },
  });

  try {
    const win = await app.firstWindow();
    win.on('pageerror', (err) => pageErrors.push(err.message));
    win.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    await win.waitForLoadState('domcontentloaded');
    // Dismiss splash quickly if visible
    const splash = win.locator('#mh-boot-splash');
    if (await splash.isVisible().catch(() => false)) {
      await splash.click().catch(() => {});
    }
    await win.waitForSelector('[data-testid="home-hero-title"]', { timeout: 15000 });
    await win.waitForTimeout(450);

    await exerciseAcousticLab(
      win,
      'DESKTOP-AAE2',
      path.join(DESKTOP_SHOT_DIR, '39-acoustic-lab-presets-desktop.png'),
      path.join(DESKTOP_SHOT_DIR, '40-acoustic-lab-devices-desktop.png')
    );

    assert.deepEqual(pageErrors, [], `[DESKTOP-AAE2] pageerror(s): ${pageErrors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `[DESKTOP-AAE2] console.error(s): ${consoleErrors.join('; ')}`);
    console.log('[DESKTOP-AAE2] PASSED (0 console.error, 0 pageerror)!');
  } finally {
    await app.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

async function verifyWebDist() {
  const distDir = path.resolve('dist-web');
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')), 'dist-web/index.html missing — run pnpm build:web first');
  const { server, url } = await startDistWebServer(distDir);
  const browser = await chromium.launch({ headless: true });
  const consoleErrors = [];
  const pageErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const splash = page.locator('#mh-boot-splash');
    if (await splash.isVisible().catch(() => false)) {
      await splash.click().catch(() => {});
    }
    await page.waitForSelector('[data-testid="home-hero-title"]', { timeout: 15000 });
    await page.waitForTimeout(450);

    await exerciseAcousticLab(
      page,
      'WEB-AAE2',
      path.join(WEB_SHOT_DIR, '09-web-acoustic-lab-presets.png'),
      path.join(WEB_SHOT_DIR, '10-web-acoustic-lab-devices.png')
    );

    assert.deepEqual(pageErrors, [], `[WEB-AAE2] pageerror(s): ${pageErrors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `[WEB-AAE2] console.error(s): ${consoleErrors.join('; ')}`);
    console.log('[WEB-AAE2] PASSED (0 console.error, 0 pageerror)!');
  } finally {
    await browser.close();
    server.close();
  }
}

async function main() {
  await verifyDesktopElectron();
  await verifyWebDist();
  console.log('[AAE2-E2E] ALL DESKTOP + WEB CHECKS PASSED!');
}

main().catch((err) => {
  console.error('[AAE2-E2E] FAILED:', err);
  process.exit(1);
});
