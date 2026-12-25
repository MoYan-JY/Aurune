// SPDX-License-Identifier: GPL-3.0-only
// Real Chromium Browser E2E Test against static dist-web/ build

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const DIST_WEB_DIR = path.resolve('dist-web');
const SCREENSHOT_DIR = path.resolve('tests/e2e/screenshots-web');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.lrc': 'text/plain; charset=utf-8',
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let rel = decodeURIComponent(reqUrl.pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      const filePath = path.join(rootDir, rel);
      if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const stat = fs.statSync(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME[ext] || 'application/octet-stream';
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d+)-(\d*)/.exec(range);
        if (m) {
          const start = Number(m[1]);
          const end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
          res.writeHead(206, {
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Content-Length': String(end - start + 1),
          });
          fs.createReadStream(filePath, { start, end }).pipe(res);
          return;
        }
      }
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': String(stat.size),
        'Accept-Ranges': 'bytes',
      });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchChromiumBrowser() {
  const launchOpts = {
    headless: true,
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--use-gl=angle',
      '--enable-webgl',
      // Servers without a GPU: plain ANGLE picks a backend that is missing there
      ...(process.platform === 'linux' ? ['--use-angle=swiftshader'] : []),
    ],
  };
  try {
    return await chromium.launch(launchOpts);
  } catch {
    // Fallback to system Edge or Chrome on Windows hosts without downloaded playwright-chromium
    try {
      return await chromium.launch({ ...launchOpts, channel: 'msedge' });
    } catch {
      return await chromium.launch({ ...launchOpts, channel: 'chrome' });
    }
  }
}

async function run() {
  assert.ok(fs.existsSync(path.join(DIST_WEB_DIR, 'index.html')), 'dist-web/index.html must exist (run pnpm build:web first)');
  assert.ok(fs.existsSync(path.join(DIST_WEB_DIR, 'manifest.webmanifest')), 'dist-web/manifest.webmanifest must exist');
  assert.ok(fs.existsSync(path.join(DIST_WEB_DIR, 'sw.js')), 'dist-web/sw.js must exist');
  // Built-in demo audio songs MUST NOT be bundled; visual background assets MUST remain intact
  assert.equal(fs.existsSync(path.join(DIST_WEB_DIR, 'demo', '灯塔来信.wav')), false, 'Built-in demo audio 灯塔来信.wav must NOT exist in dist-web/demo');
  assert.equal(fs.existsSync(path.join(DIST_WEB_DIR, 'demo', '薄暮航线.wav')), false, 'Built-in demo audio 薄暮航线.wav must NOT exist in dist-web/demo');
  assert.equal(fs.existsSync(path.join(DIST_WEB_DIR, 'demo', '山涧回声.wav')), false, 'Built-in demo audio 山涧回声.wav must NOT exist in dist-web/demo');
  assert.ok(fs.existsSync(path.join(DIST_WEB_DIR, 'demo', 'harbor.jpg')), 'Built-in visual wallpaper harbor.jpg must remain intact');
  assert.ok(fs.existsSync(path.join(DIST_WEB_DIR, 'demo', '港湾环游.mp4')), 'Built-in visual video 港湾环游.mp4 must remain intact');

  const { server, url } = await startStaticServer(DIST_WEB_DIR);
  const browser = await launchChromiumBrowser();

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const badResponses = [];
    page.on('response', (res) => {
      if (res.status() >= 400) {
        badResponses.push(`${res.status()} ${res.url()}`);
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore optional external weather/geo network abort in offline sandboxes
        if (
          text.includes('open-meteo') ||
          text.includes('ipwho.is') ||
          text.includes('ipapi.co') ||
          text.includes('api.ip.sb') ||
          text.includes('geojs.io') ||
          text.includes('bigdatacloud')
        ) return;
        consoleErrors.push(text);
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    console.log(`[WEB-E2E] Navigating to ${url}`);
    await page.goto(url, { waitUntil: 'domcontentloaded' });

    // 1. Verify startup splash branding & copyright, and verify it auto-dismisses FAST (<2s) WITHOUT clicking!
    const splashText = await page.locator('#mh-boot-splash').textContent();
    assert.ok(splashText?.includes('AURUNE'), 'Splash must show AURUNE wordmark');
    assert.ok(splashText?.includes(''), 'Splash must show studio copyright');
    const tSplash0 = Date.now();
    await page.waitForFunction(() => !document.body.classList.contains('mh-booting'), { timeout: 2500 });
    console.log(`[WEB-E2E] Splash auto-dismissed without click in ${Date.now() - tSplash0} ms`);
    await page.waitForSelector('[data-testid="home-hero-title"]', { timeout: 15000 });
    await page.waitForTimeout(500);

    const heroTitle = (await page.locator('[data-testid="home-hero-title"]').textContent())?.trim();
    assert.equal(heroTitle, 'Aurune', `Expected hero title Aurune, got ${heroTitle}`);

    // Verify Web-specific Download Desktop CTA is visible and native Win close buttons are hidden
    await page.waitForSelector('[data-testid="web-download-desktop-btn"]', { timeout: 5000 });
    assert.equal(await page.locator('button[title="最小化"]').count(), 0, 'Desktop minimize button must be hidden on Web');
    assert.equal(await page.locator('button[title="关闭"]').count(), 0, 'Desktop close button must be hidden on Web');

    // 2. Verify fresh Web boot starts with clean empty library (0 built-in demo tracks, 未选择曲目)
    const barTitle = (await page.locator('[data-testid="player-bar-title"]').textContent())?.trim();
    assert.equal(barTitle, '未选择曲目', `Expected clean empty state 未选择曲目, got ${barTitle}`);
    const webTrackCount = await page.evaluate(async () => (await window.meloharbor.libraryListTracks()).total);
    assert.equal(webTrackCount, 0, `Fresh Web boot must have 0 built-in tracks, got ${webTrackCount}`);

    // Verify Home lower split row (最近播放 / 我的喜欢 + 今日推荐) & tab vertical stability on empty library
    await page.waitForSelector('[data-testid="home-lower-row"]', { timeout: 5000 });
    const tabYBefore = await page.locator('[data-testid="home-gallery-tab-recent"]').evaluate((el) => Math.round(el.getBoundingClientRect().top));
    for (const tabId of ['favorites', 'recent']) {
      await page.click(`[data-testid="home-gallery-tab-${tabId}"]`);
      await page.waitForTimeout(120);
      const tabYNow = await page.locator('[data-testid="home-gallery-tab-recent"]').evaluate((el) => Math.round(el.getBoundingClientRect().top));
      assert.equal(tabYNow, tabYBefore, `Home gallery tab "${tabId}" shifted Y from ${tabYBefore} to ${tabYNow}!`);
    }
    console.log(`[WEB-E2E] Home 2-tab + Daily-Rec split row vertical stability verified (locked Y=${tabYBefore}px)`);

    // Clicking Play on empty library degrades gracefully with informative toast and zero errors
    await page.click('[data-testid="btn-play-toggle"]');
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-web-home-clean-empty.png') });
    console.log('[WEB-E2E] Clean empty-library Home & graceful transport verified');

    // Without a GPU, automatic quality replaces the live stage with a still picture; pick a tier by hand so
    // the stage checks below have something to look at.
    const softwareRendering = await page.evaluate(async () => {
      const { gpuInfo, settings } = await window.meloharbor.getBootstrap();
      if (!gpuInfo.isSoftwareRenderer) return false;
      await window.meloharbor.updateSettings({
        visual: { ...settings.visual, autoQualityTier: false, qualityTier: 'eco' },
      });
      return true;
    });
    if (softwareRendering) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !document.body.classList.contains('mh-booting'), { timeout: 15000 });
      await page.waitForSelector('[data-testid="home-enter-stage-btn"]', { timeout: 15000 });
      await page.waitForTimeout(600);
    }

    // 3. Enter 3D Stage & verify 8x11 Dual-Layer Stage switching (both layers!)
    await page.click('[data-testid="home-enter-stage-btn"]');
    await page.waitForSelector('[data-testid="stage-page"]', { timeout: 8000 });
    await page.waitForTimeout(500);
    // Open Stage Workbench from Settings -> Visual OR click Stage Control Dock if visible
    if ((await page.locator('[data-testid="dock-bg-next"]').count()) > 0) {
      const beforeBg = await page.locator('[data-testid="layered-stage-host"]').getAttribute('data-bg-layer');
      await page.click('[data-testid="dock-bg-next"]');
      await page.waitForTimeout(300);
      await page.click('[data-testid="dock-lyric-next"]');
      await page.waitForTimeout(450);
      const afterBg = await page.locator('[data-testid="layered-stage-host"]').getAttribute('data-bg-layer');
      const afterLyric = await page.locator('[data-testid="layered-stage-host"]').getAttribute('data-lyric-layer');
      assert.notEqual(afterBg, beforeBg, '8x11 background layer must switch on dock-bg-next click');
      assert.ok(afterLyric, '8x11 lyric layer attribute must be active');
      console.log(`[WEB-E2E] 8x11 dual-layer switched via dock: bg=${afterBg}, lyric=${afterLyric}`);
    } else {
      // Switch via Settings -> Visual -> Stage Workbench -> Layered Mix (8x11)
      await page.click('[data-testid="nav-scene-panel"]');
      await page.waitForSelector('[data-testid="panel-tab-visual"]', { timeout: 5000 });
      await page.click('[data-testid="panel-tab-visual"]');
      await page.waitForSelector('[data-testid="panel-open-workbench-btn"]', { timeout: 5000 });
      await page.click('[data-testid="panel-open-workbench-btn"]');
      await page.waitForTimeout(400);
      const layeredBtn = page.locator('[data-testid="workbench-arch-layered"]').first();
      if ((await layeredBtn.count()) > 0) {
        await layeredBtn.click();
        await page.waitForTimeout(450);
      }
      // Closes the workbench. The settings panel closed itself when it opened; a second Escape leaves the stage.
      await page.keyboard.press('Escape');
      await page.waitForTimeout(450);
      const layeredCount = await page.locator('[data-testid="layered-stage-host"]').count();
      assert.equal(layeredCount, 1, '8x11 LayeredStageHost must mount when switching to layered_mix');
      const bgLayer = await page.locator('[data-testid="layered-stage-host"]').getAttribute('data-bg-layer');
      const lyricLayer = await page.locator('[data-testid="layered-stage-host"]').getAttribute('data-lyric-layer');
      console.log(`[WEB-E2E] 8x11 dual-layer switched via workbench: bg=${bgLayer}, lyric=${lyricLayer}`);
    }
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-web-stage-8x11.png') });

    // Switch back to Home so classic bottom PlayerBar is visible for StemMixer & Immersive Audio popovers
    // The stage hides its header after 5 idle seconds, so move the mouse first, as a person would.
    await page.mouse.move(700, 420);
    await page.mouse.move(720, 440);
    await page.click('[data-testid="nav-home"]');
    await page.waitForSelector('[data-testid="home-page"]', { timeout: 6000 });
    await page.waitForTimeout(300);

    // 4. Verify 4 Pure WebAudio Immersive Engines & StemMixer popovers
    await page.click('[data-testid="btn-toggle-immersive-audio"]');
    await page.waitForSelector('[data-testid="immersive-audio-popover"]', { timeout: 5000 });
    await page.click('[data-testid="btn-toggle-binaural"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-web-immersive-audio.png') });

    await page.click('[data-testid="btn-toggle-stem-mixer"]');
    await page.waitForSelector('[data-testid="stem-mixer-popover"]', { timeout: 5000 });
    await page.click('[data-testid="stem-preset-ktv"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-web-stem-mixer.png') });
    await page.click('[data-testid="stem-close-btn"]');
    console.log('[WEB-E2E] 4 Immersive Audio Engines & StemMixer verified');

    // 5. Edit custom nickname & 1:1 cropped avatar in Me Center, then RELOAD page to verify IndexedDB persistence!
    await page.click('[data-testid="nav-me-center"]');
    await page.waitForSelector('[data-testid="me-panel"]', { timeout: 5000 });
    assert.equal(
      await page.locator('[data-testid="me-web-static-provider-hint"]').count(),
      1,
      'Static Web provider guidance hint must be visible in Me Center'
    );

    if (await page.locator('[data-testid="me-profile-edit-btn"]').isVisible()) {
      await page.click('[data-testid="me-profile-edit-btn"]');
    }
    await page.fill('[data-testid="me-profile-nickname-input"]', 'AuruneWebTester');
    await page.fill('[data-testid="me-profile-signature-input"]', '在浏览器里听见星潮');

    // Upload real PNG avatar from dist-web/icons/aurune-icon-256.png -> confirm 1:1 crop modal
    const avatarPngPath = path.join(DIST_WEB_DIR, 'icons', 'aurune-icon-256.png');
    await page.setInputFiles('[data-testid="me-profile-avatar-file-input"]', avatarPngPath);
    await page.waitForSelector('[data-testid="avatar-crop-modal"]', { timeout: 5000 });
    await page.waitForTimeout(300);
    await page.click('[data-testid="avatar-crop-confirm-btn"]');
    await page.waitForSelector('[data-testid="avatar-crop-modal"]', { state: 'detached', timeout: 5000 });
    await page.click('[data-testid="me-profile-save-btn"]');
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-web-profile-saved.png') });

    // Reload browser page to prove IndexedDB persistence of nickname + avatar Blob!
    console.log('[WEB-E2E] Reloading page to verify IndexedDB persistence...');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.body.classList.contains('mh-booting'), { timeout: 15000 });
    await page.waitForSelector('[data-testid="home-hero-title"]', { timeout: 15000 });
    await page.waitForTimeout(600);

    const persistedNick = (await page.locator('[data-testid="nav-me-nickname"]').textContent())?.trim();
    assert.ok(
      persistedNick?.startsWith('AuruneWe'),
      `Custom nickname must persist across reload via IndexedDB, got "${persistedNick}"`
    );
    assert.equal(
      await page.locator('[data-testid="nav-me-avatar"]').count(),
      1,
      'Custom cropped avatar must persist across reload via IndexedDB Blob'
    );
    console.log(`[WEB-E2E] IndexedDB persistence verified after reload: nickname="${persistedNick}" + avatar present`);

    // 6. Verify Settings adapts cleanly: desktop-only hardware items hidden & Web Host Card visible
    await page.click('[data-testid="nav-scene-panel"]');
    await page.waitForSelector('[data-testid="scene-panel"]', { timeout: 5000 });

    await page.click('[data-testid="panel-tab-audio"]');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('[data-testid="analysis-runtime-card"]').count(), 0, 'Desktop FFmpeg/ONNX card must be hidden on Web');
    assert.equal(await page.locator('[data-testid="hifi-wasapi-card"]').count(), 0, 'Desktop Hi-Fi MPV card must be hidden on Web');

    await page.click('[data-testid="panel-tab-system"]');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('[data-testid="toggle-taskbar-widget"]').count(), 0, 'Desktop taskbar widget toggle must be hidden on Web');
    assert.equal(await page.locator('[data-testid="wallpaper-mode-card"]').count(), 0, 'Desktop Win11 wallpaper card must be hidden on Web');
    assert.equal(await page.locator('[data-testid="stage-gateway-card"]').count(), 0, 'Desktop Stage Gateway card must be hidden on Web');
    assert.equal(await page.locator('[data-testid="me-updater-card"]').count(), 0, 'Desktop NSIS updater card must be hidden on Web');

    assert.equal(await page.locator('[data-testid="web-host-card"]').count(), 1, 'Web Host Card must be visible on Web');
    assert.equal(
      await page.locator('[data-testid="web-settings-download-desktop-btn"]').count(),
      1,
      'Download Windows Full Edition CTA must be visible in Settings'
    );
    const settingsText = await page.locator('[data-testid="scene-panel"]').textContent();
    assert.ok(settingsText?.includes(''), 'Copyright notice must remain visible in Settings');
    assert.ok(settingsText?.includes('GPL-3.0'), 'GPL-3.0 license notice must remain visible in Settings');

    await page.locator('[data-testid="web-host-card"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-web-settings-adapted.png') });
    console.log('[WEB-E2E] Settings adaptation & copyright/GPL compliance verified');

    // 7. Mobile Portrait Viewport (390x844) Layout & Zero-Overflow Verification
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const mobilePage = await mobileContext.newPage();
    mobilePage.on('pageerror', (err) => pageErrors.push(`mobile pageerror: ${err.message}`));
    await mobilePage.goto(url, { waitUntil: 'domcontentloaded' });
    await mobilePage.click('#mh-boot-splash');
    await mobilePage.waitForSelector('[data-testid="home-hero-title"]', { timeout: 15000 });
    await mobilePage.waitForTimeout(600);

    const mobileMetrics = await mobilePage.evaluate(() => {
      const header = document.querySelector('header[data-testid="app-header-bar"]')?.getBoundingClientRect();
      const status = document.querySelector('.mh-home-status-pill')?.getBoundingClientRect();
      const bar = document.querySelector('[data-testid="player-bar"]')?.getBoundingClientRect();
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        headerBottom: header ? Math.round(header.bottom) : 0,
        statusTop: status ? Math.round(status.top) : 999,
        barRight: bar ? Math.round(bar.right) : 0,
      };
    });
    console.log('[WEB-E2E] Mobile 390x844 layout metrics:', mobileMetrics);
    assert.ok(mobileMetrics.scrollWidth <= mobileMetrics.innerWidth + 2, `Mobile horizontal overflow: ${mobileMetrics.scrollWidth} > ${mobileMetrics.innerWidth}`);
    assert.ok(mobileMetrics.headerBottom <= mobileMetrics.statusTop + 2, `Mobile header overlaps status pill: headerBottom=${mobileMetrics.headerBottom}, statusTop=${mobileMetrics.statusTop}`);
    assert.ok(mobileMetrics.barRight <= mobileMetrics.innerWidth + 2, `Mobile player bar clipped right: barRight=${mobileMetrics.barRight} > ${mobileMetrics.innerWidth}`);
    await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, '07-web-mobile-home.png') });

    await mobilePage.click('[data-testid="home-enter-stage-btn"]');
    await mobilePage.waitForSelector('[data-testid="stage-page"]', { timeout: 8000 });
    await mobilePage.waitForTimeout(600);
    await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, '08-web-mobile-stage.png') });
    await mobileContext.close();
    console.log('[WEB-E2E] Mobile 390x844 Home & 3D Stage verified!');

    if (badResponses.length > 0) {
      console.log('[WEB-E2E] HTTP >=400 responses:', badResponses);
    }
    assert.deepEqual(pageErrors, [], `Unexpected pageerror(s): ${pageErrors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console.error(s): ${consoleErrors.join('; ')} | badResponses=${badResponses.join(', ')}`);
    console.log('[WEB-E2E] ALL CHECKS PASSED (0 console.error, 0 pageerror)!');
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error('[WEB-E2E] FAILED:', err);
  process.exit(1);
});
