// SPDX-License-Identifier: GPL-3.0-only
// Real Playwright Chromium Mobile E2E against apps/android/www (390x844 Portrait & 844x390 Landscape)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ANDROID_WWW_DIR = path.resolve('apps/android/www');
const SCREENSHOT_DIR = path.resolve('tests/e2e/screenshots-android');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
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
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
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
    try {
      return await chromium.launch({ ...launchOpts, channel: 'msedge' });
    } catch {
      return await chromium.launch({ ...launchOpts, channel: 'chrome' });
    }
  }
}

function createCapacitorAndroidMockScript() {
  return () => {
    window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        AuruneMedia: {
          startForegroundPlayback: async () => ({ ok: true }),
          updateMetadata: async () => ({ ok: true }),
          stopForegroundPlayback: async () => ({ ok: true }),
          addListener: async () => ({ remove: async () => undefined }),
        },
        AuruneLibrary: {
          requestAudioPermission: async () => ({ granted: true }),
          scanMediaStore: async () => ({ tracks: [] }),
          pickSafAudioFiles: async () => ({ tracks: [] }),
          getStreamServerInfo: async () => ({ baseUrl: 'http://127.0.0.1:49999', token: 'mock' }),
        },
        AuruneNetVault: {
          nativeFetch: async () => ({ status: 200, ok: true, headers: {}, bodyText: '{}' }),
          openIsolatedLogin: async () => ({ loggedIn: false }),
          saveCredential: async () => ({ saved: true }),
          getCredential: async () => ({ exists: false }),
          clearCredential: async () => ({ cleared: true }),
        },
        AuruneOverlay: {
          getSafeAreaInsets: async () => ({ top: 12, bottom: 16, left: 0, right: 0 }),
          checkOverlayPermission: async () => ({ granted: true }),
          requestOverlayPermission: async () => ({ granted: true }),
          toggleFloatingLyrics: async (o) => ({ open: Boolean(o?.open), locked: Boolean(o?.locked ?? true) }),
          setFloatingLyricsLocked: async (o) => ({ locked: Boolean(o?.locked) }),
          updateFloatingLyrics: async () => ({ ok: true }),
          updateAppWidget: async () => ({ ok: true }),
        },
        AuruneUpdater: {
          getFlavorInfo: async () => ({
            flavor: 'direct',
            versionName: '1.0.0-beta.0',
            versionCode: 10000,
            abi: 'arm64-v8a',
          }),
          checkUpdate: async () => ({
            status: 'up_to_date',
            currentVersion: '1.0.0-beta.0',
            flavor: 'direct',
          }),
          downloadAndVerifyApk: async () => ({ ok: true, filePath: '/cache/updates/a.apk' }),
          installVerifiedApk: async () => ({ ok: true }),
          openStorePage: async () => ({ ok: true }),
        },
        AuruneSystem: {
          hapticFeedback: async () => undefined,
          setKeepScreenOn: async (o) => ({ enabled: Boolean(o?.enabled) }),
          getDeviceHealth: async () => ({ batteryPercent: 92, lowPowerMode: false, thermalStatus: 0 }),
          saveToGallery: async () => ({ saved: true, uri: 'content://media/external/images/media/1' }),
          shareContent: async () => ({ shared: true }),
          addListener: async () => ({ remove: async () => undefined }),
        },
      },
    };
  };
}

async function run() {
  assert.ok(fs.existsSync(path.join(ANDROID_WWW_DIR, 'index.html')), 'apps/android/www/index.html missing — run pnpm build:android:web first');
  assert.equal(fs.existsSync(path.join(ANDROID_WWW_DIR, 'demo', '灯塔来信.wav')), false, 'Built-in demo audio must NOT exist in apps/android/www/demo');
  assert.equal(fs.existsSync(path.join(ANDROID_WWW_DIR, 'demo', '薄暮航线.wav')), false, 'Built-in demo audio must NOT exist in apps/android/www/demo');
  assert.equal(fs.existsSync(path.join(ANDROID_WWW_DIR, 'demo', '山涧回声.wav')), false, 'Built-in demo audio must NOT exist in apps/android/www/demo');
  const { server, url } = await startStaticServer(ANDROID_WWW_DIR);
  const browser = await launchChromiumBrowser();
  const consoleErrors = [];
  const pageErrors = [];

  try {
    // =========================================================================
    // TEST 1: Phone Portrait (390x844) — Capacitor Android Native Shell Mode
    // =========================================================================
    const portraitCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const page = await portraitCtx.newPage();
    await page.addInitScript(createCapacitorAndroidMockScript());
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[portrait] ${msg.text()}`);
    });
    page.on('pageerror', (err) => pageErrors.push(`[portrait] ${err.message}`));

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="mobile-bottom-nav"]', { state: 'visible', timeout: 15000 });
    await page.waitForTimeout(800);
    if (await page.locator('[data-testid="android-privacy-accept-btn"]').isVisible()) {
      await page.click('[data-testid="android-privacy-accept-btn"]');
      await page.waitForTimeout(250);
    }

    // Verify 0ms Capacitor Android runtime auto-detection & ZERO web-only or Windows-only buttons
    const runtimeDataset = await page.evaluate(() => document.documentElement.dataset.runtime);
    assert.equal(runtimeDataset, 'android', 'Expected data-runtime="android" when Capacitor Android is present');
    const webDownloadBtnCount = await page.locator('[data-testid="web-download-desktop-btn"]').count();
    assert.equal(webDownloadBtnCount, 0, 'Android native app must NOT show web-only "下载桌面版" button');
    const winMinimizeCount = await page.locator('button[title="最小化"]').count();
    const winCloseCount = await page.locator('button[title="关闭"]').count();
    assert.equal(winMinimizeCount + winCloseCount, 0, 'Android native app must NOT show Windows - / □ / × window controls');

    // Verify Home 4-tab bar stays strictly single-line on 390px portrait (zero 2-line wrapping)
    const homeTabHeights = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid^="home-gallery-tab-"]')).map((el) => ({
        text: el.textContent?.trim() || '',
        height: Math.round(el.getBoundingClientRect().height),
      }))
    );
    for (const ht of homeTabHeights) {
      assert.ok(ht.height <= 30, `Home gallery tab wrapped onto 2 lines on 390px: "${ht.text}" (${ht.height}px)`);
    }

    // Verify zero horizontal overflow on 390px portrait
    const portraitOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(portraitOverflow <= 2, `Portrait horizontal overflow detected: ${portraitOverflow}px`);

    // Verify bottom 4-tab nav & >=44dp touch targets
    const navRects = await page.evaluate(() => {
      const ids = ['mobile-nav-home', 'mobile-nav-library', 'mobile-nav-stage', 'mobile-nav-me'];
      return ids.map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        const r = el?.getBoundingClientRect();
        return { id, width: r?.width ?? 0, height: r?.height ?? 0 };
      });
    });
    for (const item of navRects) {
      assert.ok(item.width >= 44 && item.height >= 44, `Touch target too small for ${item.id}: ${item.width}x${item.height}`);
    }

    const transportRects = await page.evaluate(() => {
      const ids = ['btn-prev', 'btn-play-toggle', 'btn-next'];
      return ids.map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        const r = el?.getBoundingClientRect();
        return { id, width: r?.width ?? 0, height: r?.height ?? 0 };
      });
    });
    for (const item of transportRects) {
      assert.ok(item.width >= 44 && item.height >= 44, `Transport touch target too small for ${item.id}: ${item.width}x${item.height}`);
    }

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-portrait-home.png') });

    // Open Me Center Bottom Sheet -> type & save nickname + signature (regression for Android IME/z-index bug!)
    await page.click('[data-testid="mobile-nav-me"]');
    await page.waitForSelector('[data-testid="me-panel"]', { state: 'visible', timeout: 8000 });
    if (await page.locator('[data-testid="me-profile-edit-btn"]').isVisible()) {
      await page.click('[data-testid="me-profile-edit-btn"]');
    }
    await page.fill('[data-testid="me-profile-nickname-input"]', 'MoYan星港');
    await page.fill('[data-testid="me-profile-signature-input"]', '安卓端 Beta v1.0.0 听歌中');
    await page.click('[data-testid="me-profile-save-btn"]');
    await page.waitForTimeout(300);
    if (await page.locator('[data-testid="me-profile-edit-btn"]').isVisible()) {
      await page.click('[data-testid="me-profile-edit-btn"]');
    }
    const savedNick = await page.inputValue('[data-testid="me-profile-nickname-input"]');
    const savedSig = await page.inputValue('[data-testid="me-profile-signature-input"]');
    assert.equal(savedNick, 'MoYan星港', 'Nickname must be editable and persist after saving');
    assert.equal(savedSig, '安卓端 Beta v1.0.0 听歌中', 'Signature must be editable and persist after saving');

    // Switch to 3D Stage via bottom tab -> verify song directory pill sits cleanly as compact top-right chip (never overlaps center lyrics!)
    await page.click('[data-testid="mobile-nav-stage"]');
    await page.waitForTimeout(900);
    const railBox = await page.locator('[data-testid="stage-directory-rail"]').boundingBox();
    assert.ok(!railBox || (railBox.height <= 38 && railBox.y <= 140), `Portrait song directory chip must stay compact near top edge without overlapping center lyrics, got ${JSON.stringify(railBox)}`);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-portrait-stage.png') });

    // Open Settings Bottom Sheet -> wait for 190ms open transition -> verify flush full-width & ALL 4 tabs visible
    await page.click('[data-testid="nav-scene-panel"]');
    await page.waitForSelector('[data-testid="scene-panel"]', { state: 'visible', timeout: 8000 });
    await page.waitForTimeout(320);
    const panelRect = await page.evaluate(() => {
      const r = document.querySelector('[data-testid="scene-panel"]')?.getBoundingClientRect();
      return { left: Math.round(r?.left ?? -1), width: Math.round(r?.width ?? 0) };
    });
    assert.ok(panelRect.width >= 386 && panelRect.left <= 2, `Bottom sheet must sit flush full-width, got ${JSON.stringify(panelRect)}`);
    const tabRects = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.mh-scene-nav button')).map((el) => {
        const r = el.getBoundingClientRect();
        return { text: el.textContent?.trim() || '', left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height) };
      })
    );
    for (const t of tabRects) {
      assert.ok(t.height <= 42, `ScenePanel tab wrapped vertically on 390px: ${t.text} (${t.height}px)`);
      assert.ok(t.left >= 0 && t.right <= 390, `ScenePanel tab clipped off-screen: ${JSON.stringify(t)}`);
    }
    await page.click('[data-testid="panel-tab-system"]');
    await page.waitForSelector('[data-testid="android-host-card"]', { state: 'visible', timeout: 8000 });
    const hasWebWindowCopy = await page.locator('text=网页端窗口与小窗体验').count();
    assert.equal(hasWebWindowCopy, 0, 'Android settings must NOT show "网页端窗口与小窗体验"');
    const hasAndroidWindowCopy = await page.locator('text=安卓端窗口与悬浮体验').count();
    assert.ok(hasAndroidWindowCopy > 0, 'Android settings should show "安卓端窗口与悬浮体验"');
    const flavorText = await page.textContent('[data-testid="android-flavor-badge"]');
    assert.ok(flavorText && flavorText.includes('direct'), `Expected direct flavor badge, got: ${flavorText}`);
    const androidVerText = await page.textContent('[data-testid="android-host-card"]');
    assert.ok(androidVerText && /Aurune\s+(Beta\s+)?v\d+\.\d+\.\d+/.test(androidVerText), `Expected Android Aurune version string, got: ${androidVerText}`);
    assert.ok(androidVerText && androidVerText.includes('自定义更新源 URL'), `Expected foldable custom feed URL option in Android updater card, got: ${androidVerText}`);
    const hasBetaSwitch = await page.locator('text=Beta 测试通道').count();
    assert.equal(hasBetaSwitch, 0, 'Must NOT expose Beta channel switch per AGENTS.md');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-portrait-bottom-sheet-android.png') });

    // Pull-to-dismiss: dragging the bottom sheet grab-handle zone downward must close the sheet
    await page.evaluate(async () => {
      const el = document.querySelector('[data-testid="scene-panel"]');
      if (!el) return;
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y0 = r.top + 14;
      const mk = (yy) => new Touch({ identifier: 1, target: el, clientX: x, clientY: yy });
      el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [mk(y0)], changedTouches: [mk(y0)] }));
      for (let i = 1; i <= 10; i++) {
        const t = mk(y0 + i * 22);
        el.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [t], changedTouches: [t] }));
        await new Promise((res) => setTimeout(res, 16));
      }
      const end = mk(y0 + 220);
      el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], changedTouches: [end] }));
    });
    // Without a GPU the stage behind the sheet blocks the page for about 5 s when it resumes
    await page.waitForSelector('[data-testid="scene-panel"]', { state: 'hidden', timeout: 12000 });
    // Re-open the settings sheet for the hardware Back hierarchy checks below
    await page.click('[data-testid="nav-scene-panel"]');
    await page.waitForSelector('[data-testid="scene-panel"]', { state: 'visible', timeout: 8000 });
    await page.waitForTimeout(320);

    // Compact Mini Player: tool tray toggle expands/collapses with aria-expanded state
    const trayToggle = page.locator('[data-testid="btn-mobile-player-tray"]');
    if (await trayToggle.count()) {
      const trayBox = await trayToggle.boundingBox();
      assert.ok(trayBox && trayBox.height >= 40, `Mini player tray toggle touch target too small: ${JSON.stringify(trayBox)}`);
    }

    // Verify Android hardware Back gesture hierarchy: closes ScenePanel -> returns from Stage to Home -> returns false on Home
    const back1 = await page.evaluate(() => window.__auruneHandleAndroidBack?.());
    assert.equal(back1, true, 'First back swipe must close open ScenePanel Bottom Sheet');
    await page.waitForTimeout(250);
    const back2 = await page.evaluate(() => window.__auruneHandleAndroidBack?.());
    assert.equal(back2, true, 'Second back swipe must navigate from Stage back to Home');
    await page.waitForTimeout(250);
    const back3 = await page.evaluate(() => window.__auruneHandleAndroidBack?.());
    assert.equal(back3, true, 'First back swipe on clean Home must show double-back toast safeguard');
    await page.waitForTimeout(200);
    const back4 = await page.evaluate(() => window.__auruneHandleAndroidBack?.());
    assert.equal(back4, false, 'Second back swipe within 2s on clean Home must return false (trigger moveTaskToBack)');
    await portraitCtx.close();

    // =========================================================================
    // TEST 2: Phone Landscape (844x390) — 16:9 Pure Cinema Desk-Stand Mode
    // =========================================================================
    const landscapeCtx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const lPage = await landscapeCtx.newPage();
    await lPage.addInitScript(createCapacitorAndroidMockScript());
    lPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[landscape] ${msg.text()}`);
    });
    lPage.on('pageerror', (err) => pageErrors.push(`[landscape] ${err.message}`));

    await lPage.goto(url, { waitUntil: 'networkidle' });
    await lPage.waitForSelector('[data-testid="nav-stage"]', { state: 'visible', timeout: 15000 });
    if (await lPage.locator('[data-testid="android-privacy-accept-btn"]').isVisible()) {
      await lPage.click('[data-testid="android-privacy-accept-btn"]');
      await lPage.waitForTimeout(200);
    }
    await lPage.click('[data-testid="nav-stage"]');
    await lPage.waitForTimeout(900);

    // Bottom 4-tab nav MUST auto-hide in Landscape Cinema mode & header buttons must remain single-line
    const bottomNavVisibleLandscape = await lPage.isVisible('[data-testid="mobile-bottom-nav"]');
    assert.equal(bottomNavVisibleLandscape, false, 'Bottom nav must auto-hide in 844x390 landscape cinema mode');
    const landscapeWebDownloadBtn = await lPage.locator('[data-testid="web-download-desktop-btn"]').count();
    assert.equal(landscapeWebDownloadBtn, 0, 'Android landscape must NOT show web-only "下载桌面版" button');
    const landscapeHeaderHeights = await lPage.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid="app-header-bar"] .mh-btn'))
        .filter((el) => el.getBoundingClientRect().width > 0)
        .map((el) => ({ text: el.textContent?.trim() || '', height: Math.round(el.getBoundingClientRect().height) }))
    );
    for (const b of landscapeHeaderHeights) {
      assert.ok(b.height <= 36, `Landscape header button wrapped onto 2 lines: "${b.text}" (${b.height}px)`);
    }

    const landscapeOverflow = await lPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(landscapeOverflow <= 2, `Landscape horizontal overflow detected: ${landscapeOverflow}px`);

    await lPage.screenshot({ path: path.join(SCREENSHOT_DIR, '04-landscape-cinema-stage.png') });
    await landscapeCtx.close();

    assert.equal(consoleErrors.length, 0, `Console errors encountered:\n${consoleErrors.join('\n')}`);
    assert.equal(pageErrors.length, 0, `Page errors encountered:\n${pageErrors.join('\n')}`);

    console.log('✅ Android Mobile E2E PASSED (Portrait 390x844 + Landscape 844x390, 0 console/page errors)');
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error('❌ Android Mobile E2E FAILED:', err);
  process.exit(1);
});
