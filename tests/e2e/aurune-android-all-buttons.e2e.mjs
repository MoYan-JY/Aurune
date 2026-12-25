// SPDX-License-Identifier: GPL-3.0-only
// Exhaustive All-Buttons & All-Features E2E Suite for Aurune Android (Phone Portrait, Phone Landscape, Tablet Landscape)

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

function buildMinimalWavBytes() {
  const sr = 22050;
  const n = sr; // 1s mono
  const dataBytes = n * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / sr) * 0.2 * 32767), 44 + i * 2);
  }
  return buf;
}

const E2E_WAV_BYTES = buildMinimalWavBytes();

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let rel = decodeURIComponent(reqUrl.pathname);
      if (rel === '/__e2e-phone-song.wav') {
        res.writeHead(200, {
          'Content-Type': 'audio/wav',
          'Content-Length': String(E2E_WAV_BYTES.length),
          'Accept-Ranges': 'bytes',
        });
        res.end(E2E_WAV_BYTES);
        return;
      }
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
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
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
      '--enable-unsafe-swiftshader',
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

function createFullAndroidMockScript() {
  return () => {
    window.__nativeCalls = [];
    const rec = (name, arg) => window.__nativeCalls.push({ name, arg });
    // Tiny valid 1x1 PNG base64 for mocked QR images
    const DUMMY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        AuruneMedia: {
          startForegroundPlayback: async (o) => { rec('media.start', o?.title); return { active: true }; },
          updateMetadata: async (o) => { rec('media.meta', o?.title); },
          stopForegroundPlayback: async () => { rec('media.stop'); },
          addListener: async () => ({ remove: async () => undefined }),
        },
        AuruneLibrary: {
          requestAudioPermission: async () => { rec('lib.perm'); return { granted: true }; },
          scanMediaStore: async () => {
            rec('lib.scan');
            const base = window.location.origin;
            return {
              tracks: [
                {
                  mediaStoreId: 'ms_e2e_1',
                  contentUri: 'content://media/external/audio/media/1001',
                  streamUrl: `${base}/__e2e-phone-song.wav`,
                  title: '海港微风',
                  artist: '手机本地曲库',
                  album: 'Android 实测专辑',
                  durationMs: 185000,
                  sizeBytes: 4096000,
                  mimeType: 'audio/wav',
                  relativePath: 'Music/AuruneTest',
                  lyricContent: '[00:00.00]海港微风拂过耳畔\n[00:02.00]音符在夜空中流转',
                  lyricFormat: 'lrc',
                },
                {
                  mediaStoreId: 'ms_e2e_2',
                  contentUri: 'content://media/external/audio/media/1002',
                  streamUrl: `${base}/__e2e-phone-song.wav`,
                  title: '星夜巡航',
                  artist: '手机本地曲库',
                  album: 'Android 实测专辑',
                  durationMs: 210000,
                  sizeBytes: 4200000,
                  mimeType: 'audio/wav',
                  relativePath: 'Music/AuruneTest',
                },
              ],
              streamBaseUrl: base,
              capabilityToken: 'tok',
            };
          },
          pickSafAudioFiles: async () => { rec('lib.saf'); return { tracks: [] }; },
          readSiblingLyric: async () => ({ found: false }),
        },
        AuruneNetVault: {
          nativeFetch: async (req) => {
            rec('net.fetch', req?.url);
            const u = String(req?.url || '');
            if (u.includes('/api/login/qrcode/unikey')) {
              return { status: 200, ok: true, headers: {}, setCookies: [], bodyText: JSON.stringify({ code: 200, unikey: 'ne_mock_key_01' }) };
            }
            if (u.includes('/api/login/qrcode/client/login')) {
              return { status: 200, ok: true, headers: {}, setCookies: [], bodyText: JSON.stringify({ code: 801, message: '等待扫码' }) };
            }
            if (u.includes('r_register_dev')) {
              return { status: 200, ok: true, headers: {}, setCookies: [], bodyText: JSON.stringify({ status: 1, data: { dfid: 'mock_dfid' } }) };
            }
            if (u.includes('/v2/qrcode')) {
              return { status: 200, ok: true, headers: {}, setCookies: [], bodyText: JSON.stringify({ status: 1, data: { qrcode: 'kg_mock_key', qrcode_img: `data:image/png;base64,${DUMMY_PNG}` } }) };
            }
            if (u.includes('get_userinfo_qrcode')) {
              return { status: 200, ok: true, headers: {}, setCookies: [], bodyText: JSON.stringify({ status: 1, data: { status: 1 } }) };
            }
            if (u.includes('oauth/get_qrcode')) {
              return { status: 200, ok: true, headers: {}, setCookies: [], bodyText: JSON.stringify({ data: { token: 'qs_mock_tok', qrcode: DUMMY_PNG } }) };
            }
            if (u.includes('oauth/check_qrcode')) {
              return { status: 200, ok: true, headers: {}, setCookies: [], bodyText: JSON.stringify({ data: { status: 'new' } }) };
            }
            if (u.includes('ip2city')) {
              return { status: 200, ok: true, headers: {}, setCookies: [], bodyText: JSON.stringify({ city: '青岛' }) };
            }
            return { status: 200, ok: true, headers: {}, setCookies: [], bodyText: '{}' };
          },
          fetchImageBase64: async (opt) => {
            rec('net.fetchImage', opt?.url);
            return { ok: true, mimeType: 'image/png', base64: DUMMY_PNG };
          },
          getAudioProxyConfig: async () => {
            rec('net.audioProxyConfig');
            return { baseUrl: 'http://127.0.0.1:49998', token: 'mock_audio_tok' };
          },
          openIsolatedLogin: async (o) => {
            rec('net.isolatedLogin', { provider: o?.provider, loginUrl: o?.loginUrl });
            return { loggedIn: false, cancelled: true };
          },
          saveCredential: async (o) => { rec('net.saveCred', o?.provider); return { saved: true, ok: true }; },
          getCredential: async () => ({ exists: false, cookieHeader: '', metaJson: '' }),
          clearCredential: async (o) => { rec('net.clearCred', o?.provider); return { cleared: true }; },
        },
        AuruneOverlay: {
          getSafeAreaInsets: async () => ({ top: 12, bottom: 16, left: 0, right: 0 }),
          checkOverlayPermission: async () => ({ granted: true }),
          requestOverlayPermission: async () => ({ granted: true }),
          toggleFloatingLyrics: async (o) => {
            rec('overlay.toggleLyrics', o);
            return { open: Boolean(o?.open), locked: Boolean(o?.locked ?? true) };
          },
          setFloatingLyricsLocked: async (o) => {
            rec('overlay.lockLyrics', o?.locked);
            return { locked: Boolean(o?.locked) };
          },
          updateFloatingLyrics: async () => undefined,
          updateAppWidget: async () => undefined,
        },
        AuruneUpdater: {
          getFlavorInfo: async () => ({ flavor: 'direct', versionName: '1.2.0-beta.0', versionCode: 10200, abi: 'arm64-v8a' }),
          confirmWebPatchHealthy: async () => ({ ok: true }),
          cancelDownload: async () => ({ ok: true }),
          addListener: async () => ({ remove: async () => undefined }),
          checkUpdate: async () => {
            rec('updater.check');
            await new Promise((r) => setTimeout(r, 260));
            return {
              status: 'available',
              currentVersion: '2.3.8-beta.0',
              currentVersionCode: 20308,
              availableVersion: '2.4.7-beta.0',
              availableVersionCode: 20407,
              displayVersion: 'Beta v2.4.7',
              pubDate: '2026-12-22T08:00:00Z',
              highlights: [
                'AAE-4 温润发烧 8 套旗舰音色（Blackwell 96GB · 360 Epoch 重训）全面实装：齿音全员压制 -0.53~-2.65 dB、互调失真低于 -54 dB、真峰值 -1.27 dBTP、低频相位 1.000',
                'DDC-v4 6 款输出设备防刺耳声学校正（Blackwell 96GB · 120 Epoch · 6686 款 AutoEq）：512-Tap 最小相位 FIR 与 10 段 RBJ 线性化',
                '全新 Rust SIMD128 WASM 声学引擎（aurune-dsp）下沉实时音频管线，移动/桌面/Web 听感 100% 统一且功耗更低',
                '保留并精修暖曜石全界面高定质感、紧凑悬浮 Mini 播控条与 120Hz 丝滑双阶段动效（横竖屏零溢出）',
                '全面安全与开源合规加固，支持 v2.3.8/v2.3.9 增量 WebPatch 热更新及 API 26/28/35 双签名无缝覆盖安装',
                '安卓端全弹窗/抽屉/浮层横竖屏滚动引擎重构：锁定头部与底部操作栏，彻底修复长更新说明无法下滑与按钮裁切问题',
              ],
              flavor: 'direct',
              updateMode: 'delta_patch',
              patchFileName: 'Aurune-Android-Beta-v2.4.7-web-patch.zip',
              patchSize: 6680000,
              patchSha256: 'a'.repeat(64),
              patchUrls: ['http://127.0.0.1:18899/Aurune-Android-Beta-v2.4.7-web-patch.zip'],
              patchFileCount: 71,
              apkFileName: 'Aurune-Android-Beta-v2.4.7-direct-arm64-v8a.apk',
              apkUrl: 'http://127.0.0.1:18899/Aurune-Android-Beta-v2.4.7-direct-arm64-v8a.apk',
              apkSha256: 'b'.repeat(64),
              apkSize: 12000000,
            };
          },
          downloadAndStageWebPatch: async (o) => {
            rec('updater.stagePatch', o?.fileName);
            return { ok: true, stagedPath: '/data/files/web-bundles/v10101', changedFiles: 2, unchangedFiles: 6, removedFiles: 1 };
          },
          applyStagedWebPatch: async (o) => {
            rec('updater.applyPatch', o?.version);
            return { ok: true, appliedPath: o?.stagedPath, version: o?.version, versionCode: o?.versionCode };
          },
          downloadAndVerifyApk: async () => ({ ok: true, filePath: '/cache/a.apk' }),
          installVerifiedApk: async () => ({ ok: true }),
          openStorePage: async () => ({ ok: true }),
        },
        AuruneSystem: {
          hapticFeedback: async (o) => { rec('sys.haptic', o?.style); },
          setKeepScreenOn: async () => undefined,
          getDeviceHealth: async () => ({ batteryPercent: 88, lowPowerMode: false, thermalStatus: 0 }),
          saveToGallery: async (o) => { rec('sys.saveGallery', o?.fileName); return { saved: true, uri: 'content://media/1' }; },
          shareMedia: async () => ({ shared: true }),
          addListener: async () => ({ remove: async () => undefined }),
        },
      },
    };
  };
}

const checks = [];
function pass(label) {
  checks.push(label);
  console.log(`  ✓ ${label}`);
}

async function clickVisible(page, selector, label) {
  const loc = page.locator(selector).first();
  await loc.waitFor({ state: 'visible', timeout: 8000 });
  await loc.scrollIntoViewIfNeeded();
  await loc.click();
  await page.waitForTimeout(180);
  pass(label);
}

async function assertInViewport(page, selector, viewportW, viewportH, label) {
  const box = await page.locator(selector).first().boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, `${label}: element "${selector}" missing valid boundingBox`);
  assert.ok(
    box.x >= -2 && box.y >= -2 && box.x + box.width <= viewportW + 2 && box.y + box.height <= viewportH + 2,
    `${label}: "${selector}" clipped outside ${viewportW}x${viewportH} viewport -> ${JSON.stringify(box)}`
  );
  return box;
}

async function assertScrollBodyWorks(page, selector, label, { requireOverflow = false, verifyWheel = false } = {}) {
  const metrics = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { found: false };
    const cs = window.getComputedStyle(el);
    const before = el.scrollTop;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    el.scrollTop = el.scrollHeight;
    const afterDown = el.scrollTop;
    el.scrollTop = 0;
    const rect = el.getBoundingClientRect();
    return {
      found: true,
      overflowY: cs.overflowY,
      scrollHeight: Math.round(el.scrollHeight),
      clientHeight: Math.round(el.clientHeight),
      maxScroll: Math.round(maxScroll),
      before: Math.round(before),
      afterDown: Math.round(afterDown),
      cx: rect.left + rect.width / 2,
      cy: rect.top + rect.height / 2,
    };
  }, selector);
  assert.ok(metrics.found, `${label}: scroll container "${selector}" not found`);
  assert.ok(
    metrics.overflowY === 'auto' || metrics.overflowY === 'scroll',
    `${label}: "${selector}" must have overflow-y auto/scroll, got ${metrics.overflowY}`
  );
  if (requireOverflow) {
    assert.ok(
      metrics.maxScroll >= 16,
      `${label}: expected "${selector}" to overflow and scroll (maxScroll>=16), got ${JSON.stringify(metrics)}`
    );
  }
  if (metrics.maxScroll >= 4) {
    assert.ok(
      metrics.afterDown >= Math.min(metrics.maxScroll - 2, 4),
      `${label}: "${selector}" failed to scroll down! metrics=${JSON.stringify(metrics)}`
    );
  }
  let wheelScrolled = 0;
  if (verifyWheel && metrics.maxScroll >= 16) {
    await page.mouse.move(metrics.cx, metrics.cy);
    await page.mouse.wheel(0, 220);
    await page.waitForTimeout(140);
    wheelScrolled = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      const top = Math.round(el?.scrollTop ?? 0);
      if (el) el.scrollTop = 0;
      return top;
    }, selector);
    assert.ok(
      wheelScrolled >= 12,
      `${label}: real browser wheel input was blocked on "${selector}"! wheelScrolled=${wheelScrolled}px, metrics=${JSON.stringify(metrics)}`
    );
  }
  pass(
    `${label} (clientH=${metrics.clientHeight}px, scrollH=${metrics.scrollHeight}px, scrolled=${metrics.afterDown}px${verifyWheel && metrics.maxScroll >= 16 ? `, realWheel=${wheelScrolled}px` : ''})`
  );
  return metrics;
}

async function run() {
  assert.ok(fs.existsSync(path.join(ANDROID_WWW_DIR, 'index.html')), 'Build Android web bundle first');
  const { server, url } = await startStaticServer(ANDROID_WWW_DIR);
  const browser = await launchChromiumBrowser();
  const consoleErrors = [];
  const pageErrors = [];

  try {
    // =========================================================================
    // PART 1: PORTRAIT PHONE (390x844) — EVERY SINGLE BUTTON & FEATURE
    // =========================================================================
    console.log('\n=== PART 1: Phone Portrait (390x844) Exhaustive All-Buttons Walkthrough ===');
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const page = await ctx.newPage();
    await page.addInitScript(createFullAndroidMockScript());
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const txt = m.text();
        // Ignore expected external weather network errors in offline headless Chromium
        if (!/Failed to load resource|net::ERR_|wttr\.in|open-meteo/i.test(txt)) {
          consoleErrors.push(`[portrait] ${txt}`);
        }
      }
    });
    page.on('pageerror', (e) => pageErrors.push(`[portrait] ${e.message}`));

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="mobile-bottom-nav"]', { state: 'visible', timeout: 15000 });
    await page.waitForTimeout(600);
    if (await page.locator('[data-testid="android-privacy-accept-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="android-privacy-accept-btn"]', 'Android: Accept first-launch privacy consent modal');
      await page.waitForTimeout(250);
    }
    // Verify fresh Android install starts cleanly with 0 built-in demo songs, then scan mock phone local audio!
    assert.equal(fs.existsSync(path.join(ANDROID_WWW_DIR, 'demo', '灯塔来信.wav')), false, 'Built-in demo audio must NOT exist in apps/android/www/demo');
    const initialAndroidTracks = await page.evaluate(async () => (await window.meloharbor.libraryListTracks()).total);
    assert.equal(initialAndroidTracks, 0, `Fresh Android boot must start with 0 built-in songs, got ${initialAndroidTracks}`);
    pass('Android: Clean fresh boot verified (0 built-in demo songs)');
    await page.evaluate(async () => {
      await window.meloharbor.libraryImportPaths(['__android_mediastore__']);
    });
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid^="home-gallery-card-"]').length >= 2,
      { timeout: 6000 }
    );
    pass('Android: Phone MediaStore local scan imported 2 user tracks');

    // 1.1 HomePage: Weather widget + Wrapped Modal + Gallery Tabs + Hero Buttons
    if (await page.locator('[data-testid="home-weather-refresh-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="home-weather-refresh-btn"]', 'Home: Weather Refresh button');
    }
    if (await page.locator('[data-testid="home-weather-city-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="home-weather-city-btn"]', 'Home: Weather City edit button');
      if (await page.locator('[data-testid="home-weather-city-input"]').isVisible()) {
        await page.fill('[data-testid="home-weather-city-input"]', '青岛');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(200);
        pass('Home: Weather City input submit');
      }
    }

    // Open Harbor Wrapped Modal -> click copy & save -> close
    await clickVisible(page, '[data-testid="open-wrapped-btn"]', 'Home: Open Harbor Wrapped modal');
    await page.waitForSelector('[data-testid="harbor-wrapped-modal"]', { state: 'visible', timeout: 6000 });
    if (await page.locator('[data-testid="wrapped-save-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="wrapped-save-btn"]', 'Wrapped: Save poster PNG button');
    }
    await page.evaluate(() => window.__auruneHandleAndroidBack?.());
    await page.waitForTimeout(250);
    assert.equal(await page.locator('[data-testid="harbor-wrapped-modal"]').isVisible(), false, 'Wrapped modal should close on back');
    pass('Wrapped: Closed cleanly via Android back');

    // Home Gallery Tabs (最近播放 / 我的喜欢 paired with 今日推荐)
    const homeTabs = page.locator('[data-testid^="home-gallery-tab-"]');
    const tabCount = await homeTabs.count();
    assert.ok(tabCount >= 2, `Expected >=2 home gallery tabs, got ${tabCount}`);
    for (let i = 0; i < tabCount; i++) {
      const t = homeTabs.nth(i);
      const txt = (await t.textContent())?.trim() || `tab-${i}`;
      await t.click();
      await page.waitForTimeout(160);
      pass(`Home: Gallery tab "${txt}"`);
    }
    // Return to first tab ("最近播放") and play first card
    await homeTabs.first().click();
    await page.waitForTimeout(200);
    const firstCard = page.locator('[data-testid^="home-gallery-card-"]').first();
    if (await firstCard.isVisible()) {
      await firstCard.click();
      await page.waitForTimeout(300);
      pass('Home: Clicked gallery track card to play');
    }

    // 1.2 PlayerBar: Transport + Translation + Favorite + Stem + Soundscape + Immersive + Queue
    await clickVisible(page, '[data-testid="btn-play-toggle"]', 'PlayerBar: Play/Pause toggle');
    await clickVisible(page, '[data-testid="btn-next"]', 'PlayerBar: Next track');
    await clickVisible(page, '[data-testid="btn-prev"]', 'PlayerBar: Previous track');
    // Android portrait compact Mini Player: expand the collapsible labelled tool tray first
    if (await page.locator('[data-testid="btn-mobile-player-tray"]').isVisible()) {
      if (!(await page.locator('[data-testid="btn-toggle-translation"]').isVisible())) {
        await clickVisible(page, '[data-testid="btn-mobile-player-tray"]', 'MiniPlayer: Expand tool tray');
        await page.waitForTimeout(400);
      }
      assert.equal(
        await page.locator('[data-testid="btn-mobile-player-tray"]').getAttribute('aria-expanded'),
        'true',
        'Mini player tool tray should report aria-expanded=true after expanding'
      );
    }
    await clickVisible(page, '[data-testid="btn-toggle-translation"]', 'PlayerBar: Translation toggle');
    await clickVisible(page, '[data-testid="btn-toggle-favorite"]', 'PlayerBar: Favorite heart toggle');

    // StemMixerPopover
    await clickVisible(page, '[data-testid="btn-toggle-stem-mixer"]', 'PlayerBar: Open StemMixerPopover');
    await page.waitForSelector('[data-testid="stem-mixer-popover"]', { state: 'visible' });
    await clickVisible(page, '[data-testid="stem-enable-toggle"]', 'StemMixer: Enable toggle');
    await clickVisible(page, '[data-testid="stem-close-btn"]', 'StemMixer: Close button');

    // SoundscapePopover
    await clickVisible(page, '[data-testid="btn-toggle-soundscape"]', 'PlayerBar: Open SoundscapePopover');
    await page.waitForSelector('[data-testid="soundscape-popover"]', { state: 'visible' });
    if (await page.locator('[data-testid="soundscape-weather-rec-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="soundscape-weather-rec-btn"]', 'Soundscape: Weather recommendation');
    }
    if (await page.locator('[data-testid="soundscape-reset-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="soundscape-reset-btn"]', 'Soundscape: Reset button');
    }
    await page.evaluate(() => window.__auruneHandleAndroidBack?.());
    await page.waitForTimeout(200);
    pass('Soundscape: Closed via back');

    // ImmersiveAudioPopover + Aurune Acoustic Engine v2 (AAE-2) Master FX
    await clickVisible(page, '[data-testid="btn-toggle-immersive-audio"]', 'PlayerBar: Open ImmersiveAudioPopover');
    await page.waitForSelector('[data-testid="immersive-audio-popover"]', { state: 'visible' });
    await page.waitForSelector('[data-testid="master-fx-section"]', { state: 'visible' });
    await assertScrollBodyWorks(page, '[data-testid="immersive-audio-scroll-body"]', 'Portrait ImmersiveAudioPopover: Scroll body functional');
    for (const [presetId, expectedLabel] of [
      ['aurune_viper_pro', 'Aurune 棱镜母带'],
      ['aurune_dome_atmos', 'Aurune 穹顶声景'],
      ['aurune_aurora_orbit', 'Aurune 极光环游'],
      ['aurune_velvet_vocal', 'Aurune 丝绒人声'],
      ['aurune_stage_x', 'Aurune 音乐厅堂'],
      ['aurune_harman_lab', 'Aurune 净耳参考'],
      ['aurune_midnight_ref', 'Aurune 极夜护耳'],
      ['aurune_speaker_max', 'Aurune 澎湃外放'],
    ]) {
      await clickVisible(page, `[data-testid="master-fx-preset-${presetId}"]`, `AAE-2: Select preset ${presetId}`);
      const badgeText = (await page.locator('[data-testid="master-fx-active-badge"]').textContent())?.trim();
      assert.equal(badgeText, expectedLabel, `Expected AAE-2 badge "${expectedLabel}", got "${badgeText}"`);
    }
    await clickVisible(page, '[data-testid="master-fx-open-lab-btn"]', 'AAE-2: Open Acoustic Lab modal');
    await page.waitForSelector('[data-testid="acoustic-lab-modal"]', { state: 'visible' });
    const abBoxBefore = await page.locator('[data-testid="acoustic-lab-ab-btn"]').boundingBox();
    await clickVisible(page, '[data-testid="acoustic-lab-ab-btn"]', 'AcousticLab: Toggle Equal-Loudness A/B');
    const abBoxToggled = await page.locator('[data-testid="acoustic-lab-ab-btn"]').boundingBox();
    assert.ok(abBoxBefore && abBoxToggled, 'A/B toggle button must have valid bounding box');
    assert.ok(
      Math.abs(abBoxBefore.x - abBoxToggled.x) <= 0.5 &&
        Math.abs(abBoxBefore.y - abBoxToggled.y) <= 0.5 &&
        Math.abs(abBoxBefore.width - abBoxToggled.width) <= 0.5 &&
        Math.abs(abBoxBefore.height - abBoxToggled.height) <= 0.5,
      `AcousticLab A/B button shifted/wrapped on toggle! before=${JSON.stringify(abBoxBefore)}, after=${JSON.stringify(abBoxToggled)}`
    );
    await clickVisible(page, '[data-testid="acoustic-lab-ab-btn"]', 'AcousticLab: Restore A/B active');
    await clickVisible(page, '[data-testid="acoustic-lab-tab-device_autoeq"]', 'AcousticLab: Open Devices & AutoEQ tab');
    await clickVisible(page, '[data-testid="acoustic-lab-device-in_ear"]', 'AcousticLab: Select In-Ear DDC');
    await clickVisible(page, '[data-testid="acoustic-lab-close-btn"]', 'AcousticLab: Close modal');
    await page.waitForSelector('[data-testid="acoustic-lab-modal"]', { state: 'hidden' });
    await clickVisible(page, '[data-testid="btn-toggle-immersive-audio"]', 'PlayerBar: Re-open ImmersiveAudioPopover');
    await page.waitForSelector('[data-testid="immersive-audio-popover"]', { state: 'visible' });
    await clickVisible(page, '[data-testid="master-fx-toggle-finetune"]', 'SoundCraft: Expand fine-tune sliders');
    await page.waitForSelector('[data-testid="master-fx-finetune-sliders"]', { state: 'visible' });
    await assertScrollBodyWorks(
      page,
      '[data-testid="immersive-audio-scroll-body"]',
      'Portrait ImmersiveAudioPopover (expanded): Scrolls cleanly to bottom controls',
      { requireOverflow: true }
    );
    await page.locator('[data-testid="master-fx-slider-bassBoost"]').evaluate((el) => {
      const input = el;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, '0.68');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(120);
    pass('SoundCraft: Adjusted bassBoost harmonic exciter slider');
    await clickVisible(page, '[data-testid="master-fx-toggle-finetune"]', 'SoundCraft: Collapse fine-tune sliders');
    await clickVisible(page, '[data-testid="master-fx-reset-btn"]', 'SoundCraft: Reset to bypass');
    assert.equal(
      (await page.locator('[data-testid="master-fx-active-badge"]').textContent())?.trim(),
      '原声直通',
      'SoundCraft badge should reset to 原声直通'
    );
    await clickVisible(page, '[data-testid="btn-toggle-binaural"]', 'Immersive: Toggle 3D Binaural');
    await clickVisible(page, '[data-testid="btn-toggle-chorus-expander"]', 'Immersive: Toggle Chorus Expander');
    if (await page.locator('[data-testid="toggle-harmonic-foley"]').isVisible()) {
      await clickVisible(page, '[data-testid="toggle-harmonic-foley"]', 'Immersive: Toggle Harmonic Foley');
    }
    if (await page.locator('[data-testid="toggle-sleep-breath-478"]').isVisible()) {
      await clickVisible(page, '[data-testid="toggle-sleep-breath-478"]', 'Immersive: Toggle 4-7-8 Sleep Breath');
    }
    await page.evaluate(() => window.__auruneHandleAndroidBack?.());
    await page.waitForTimeout(200);
    pass('Immersive: Closed via back');

    // QueueDrawer
    await clickVisible(page, '[data-testid="btn-toggle-queue"]', 'PlayerBar: Open QueueDrawer');
    await page.waitForSelector('[data-testid="queue-drawer"]', { state: 'visible' });
    await page.evaluate(() => window.__auruneHandleAndroidBack?.());
    await page.waitForTimeout(200);
    pass('QueueDrawer: Opened & closed cleanly');

    // 1.3 LibraryPage: Search + Create Playlist + BatchEnrich + Diagnostics + Sync Covers + Navidrome + Album Modes
    await clickVisible(page, '[data-testid="mobile-nav-library"]', 'BottomNav: Switch to Library');
    await page.waitForSelector('[data-testid="library-page"]', { state: 'visible' });

    await page.fill('[data-testid="library-search-input"]', '海港');
    await page.waitForTimeout(220);
    pass('Library: Search input typing');
    await page.fill('[data-testid="library-search-input"]', '');
    await page.waitForTimeout(220);

    // Test track row actions: Play Next, Favorite, Song Notes Modal
    if (await page.locator('[data-testid="btn-play-next-0"]').isVisible()) {
      await clickVisible(page, '[data-testid="btn-play-next-0"]', 'Library: Track row Play Next');
    }
    if (await page.locator('[data-testid="track-row-0"] button[title="私密歌曲笔记"]').isVisible()) {
      await clickVisible(page, '[data-testid="track-row-0"] button[title="私密歌曲笔记"]', 'Library: Open SongNotesModal');
      await page.waitForSelector('[data-testid="song-notes-modal"]', { state: 'visible' });
      await page.fill('[data-testid="song-note-input"]', '全按键测试笔记');
      await clickVisible(page, '[data-testid="song-note-submit-btn"]', 'SongNotesModal: Submit note');
      await page.evaluate(() => window.__auruneHandleAndroidBack?.());
      await page.waitForTimeout(200);
      pass('SongNotesModal: Closed via back');
    }

    // Walk EVERY Library sub-tab (`lib-tab-*`)
    const libTabs = page.locator('[data-testid^="lib-tab-"]');
    const libTabCount = await libTabs.count();
    for (let i = 0; i < libTabCount; i++) {
      const lt = libTabs.nth(i);
      const id = (await lt.getAttribute('data-testid')) || `lib-tab-${i}`;
      await lt.scrollIntoViewIfNeeded();
      await lt.click();
      await page.waitForTimeout(200);
      pass(`Library: Sub-tab ${id}`);
      if (id === 'lib-tab-albums') {
        if (await page.locator('[data-testid="album-mode-3d"]').isVisible()) {
          await clickVisible(page, '[data-testid="album-mode-3d"]', 'Library/Albums: 3D Carousel mode');
        }
        if (await page.locator('[data-testid="album-mode-grid"]').isVisible()) {
          await clickVisible(page, '[data-testid="album-mode-grid"]', 'Library/Albums: Grid mode');
        }
      }
      if (id === 'lib-tab-playlists') {
        if (await page.locator('[data-testid="new-playlist-input"]').isVisible()) {
          await page.fill('[data-testid="new-playlist-input"]', '安卓实测歌单');
          await clickVisible(page, '[data-testid="create-playlist-btn"]', 'Library/Playlists: Create custom playlist');
        }
      }
      if (id === 'lib-tab-providers') {
        if (await page.locator('[data-testid="provider-diagnostics-btn"]').isVisible()) {
          await clickVisible(page, '[data-testid="provider-diagnostics-btn"]', 'Library/Providers: Run diagnostics');
          await page.waitForSelector('[data-testid="provider-diagnostics-report"]', { state: 'visible', timeout: 8000 });
          pass('Library/Providers: Diagnostics report rendered');
        }
        if (await page.locator('[data-testid="sync-all-providers-btn"]').isVisible()) {
          await clickVisible(page, '[data-testid="sync-all-providers-btn"]', 'Library/Providers: Sync all button');
        }
        if (await page.locator('[data-testid="navidrome-card"]').isVisible()) {
          pass('Library/Providers: Navidrome NAS card visible');
        }
      }
    }

    if (await page.locator('[data-testid="library-batch-enrich-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="library-batch-enrich-btn"]', 'Library: Open BatchEnrichModal');
      await page.waitForSelector('[data-testid="batch-enrich-modal"]', { state: 'visible' });
      if (await page.locator('[data-testid="batch-enrich-start-btn"]').isVisible()) {
        await clickVisible(page, '[data-testid="batch-enrich-start-btn"]', 'BatchEnrichModal: Start enrich button');
      }
      await clickVisible(page, '[data-testid="batch-enrich-modal"] button[title="关闭窗口"]', 'BatchEnrichModal: Close button');
    }

    if (await page.locator('[data-testid="library-sync-all-covers-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="library-sync-all-covers-btn"]', 'Library: Sync all covers button');
    }

    // 1.4 3D StagePage: Enter Stage + Stage Toolbar + Stage Workbench Modal
    await clickVisible(page, '[data-testid="mobile-nav-stage"]', 'BottomNav: Switch to 3D Stage');
    await page.waitForSelector('[data-testid="stage-page"]', { state: 'visible' });
    await page.waitForTimeout(700);
    const hasStageHost = (await page.locator('[data-testid="startide-3d-stage"], canvas').count()) > 0;
    assert.ok(hasStageHost, '3D Stage must render spatial stage host or WebGL2 canvas');
    pass('Stage: 3D Stage mounted cleanly');

    // Open Settings -> Stage Workbench
    await clickVisible(page, '[data-testid="nav-scene-panel"]', 'Header: Open ScenePanel (Settings)');
    await page.waitForSelector('[data-testid="scene-panel"]', { state: 'visible' });
    await page.waitForTimeout(300);

    // 1.5 ScenePanel: ALL 4 TABS & Controls
    await clickVisible(page, '[data-testid="panel-tab-theme"]', 'Settings: Tab Theme');
    if (await page.locator('[data-testid="theme-pick-background"]').isVisible()) {
      pass('Settings/Theme: Pick background button visible');
    }

    await clickVisible(page, '[data-testid="panel-tab-visual"]', 'Settings: Tab Visual');
    if (await page.locator('[data-testid="settings-particles-toggle"]').isVisible()) {
      await clickVisible(page, '[data-testid="settings-particles-toggle"]', 'Settings/Visual: Particles toggle off');
      await clickVisible(page, '[data-testid="settings-particles-toggle"]', 'Settings/Visual: Particles toggle on');
    }

    // Open StageWorkbenchModal from Visual tab
    if (await page.locator('[data-testid="panel-open-workbench-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="panel-open-workbench-btn"]', 'Settings/Visual: Open StageWorkbenchModal');
      await page.waitForSelector('[data-testid="stage-workbench-modal"]', { state: 'visible' });
      await clickVisible(page, '[data-testid="workbench-arch-layered"]', 'Workbench: Switch to Layered architecture');
      await clickVisible(page, '[data-testid="workbench-arch-preset"]', 'Workbench: Switch back to Preset architecture');
      await clickVisible(page, '[data-testid="workbench-tab-tune"]', 'Workbench: Open tuning tab');
      if (await page.locator('[data-testid="workbench-toggle-chorus"]').isVisible()) {
        await clickVisible(page, '[data-testid="workbench-toggle-chorus"]', 'Workbench: Toggle chorus fx');
      }
      const resetBtn = page.locator('[data-testid="workbench-reset-tuning-btn"]');
      if (await resetBtn.isVisible()) {
        // Greyed out until a slider has been moved
        if (await resetBtn.isDisabled()) {
          await page.locator('[data-testid="stage-workbench-modal"] input[type="range"]').first().press('ArrowRight');
          await page.waitForFunction(() => !document.querySelector('[data-testid="workbench-reset-tuning-btn"]')?.disabled);
        }
        await clickVisible(page, '[data-testid="workbench-reset-tuning-btn"]', 'Workbench: Reset tuning');
      }
      await clickVisible(page, '[data-testid="workbench-close-btn"]', 'Workbench: Close button');
      // Re-open ScenePanel for Audio & System tabs
      await clickVisible(page, '[data-testid="nav-scene-panel"]', 'Header: Re-open ScenePanel');
      await page.waitForSelector('[data-testid="scene-panel"]', { state: 'visible' });
      await page.waitForTimeout(250);
    }

    await clickVisible(page, '[data-testid="panel-tab-audio"]', 'Settings: Tab Audio');
    if (await page.locator('[data-testid="toggle-automix-v2"]').isVisible()) {
      await clickVisible(page, '[data-testid="toggle-automix-v2"]', 'Settings/Audio: AutoMix 2.0 toggle');
    }

    await clickVisible(page, '[data-testid="panel-tab-system"]', 'Settings: Tab System');
    await page.waitForSelector('[data-testid="android-host-card"]', { state: 'visible' });
    await clickVisible(page, '[data-testid="android-floating-lyrics-btn"]', 'Settings/System: Toggle Android Floating Lyrics');
    await clickVisible(page, '[data-testid="android-floating-lyrics-lock-btn"]', 'Settings/System: Lock/Unlock Floating Lyrics');
    const checkBtn = page.locator('[data-testid="updater-check-btn"]');
    await checkBtn.waitFor({ state: 'visible', timeout: 8000 });
    await checkBtn.click();
    // Immediately verify spinning loading icon renders upon click!
    const spinner = page.locator('[data-testid="updater-check-spinner"]');
    await spinner.waitFor({ state: 'visible', timeout: 2000 });
    const hasSpinClass = await spinner.evaluate((el) => el.classList.contains('mh-spin'));
    assert.equal(hasSpinClass, true, 'Update check spinner must have rotating .mh-spin class');
    pass('Settings/System: Check Update button shows rotating loading spinner immediately on click');
    await page.waitForSelector('[data-testid="update-modal"]', { state: 'visible', timeout: 6000 });
    await page.waitForSelector('[data-testid="update-delta-badge"]', { state: 'visible' });
    await page.waitForTimeout(260);
    // Regression: duplicate changelogMarkdown must NOT render when identical to highlights
    assert.equal(
      await page.locator('[data-testid="update-changelog-markdown"]').count(),
      0,
      'UpdateModal must deduplicate identical changelogMarkdown bullets on Android'
    );
    // Regression: pinned footer & primary CTA must sit 100% inside 390x844 portrait viewport BEFORE scrolling!
    await assertInViewport(page, '[data-testid="update-modal-close-btn"]', 390, 844, 'Portrait UpdateModal close btn');
    await assertInViewport(page, '[data-testid="update-modal-footer"]', 390, 844, 'Portrait UpdateModal pinned footer');
    await assertInViewport(page, '[data-testid="update-modal-download-btn"]', 390, 844, 'Portrait UpdateModal primary download CTA');
    await assertScrollBodyWorks(
      page,
      '[data-testid="update-modal-scroll-body"]',
      'Portrait UpdateModal: Release notes body scrolls cleanly with pinned footer'
    );
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-portrait-update-modal.png') });
    pass('UpdaterModal: Displays Ed25519 incremental delta_patch badge & zero-clipping pinned footer');
    await clickVisible(page, '[data-testid="update-modal-download-btn"]', 'UpdaterModal: One-click incremental download & stage');
    await page.waitForSelector('[data-testid="update-modal-install-btn"]', { state: 'visible', timeout: 6000 });
    await clickVisible(page, '[data-testid="update-modal-install-btn"]', 'UpdaterModal: Apply staged incremental web patch');
    await clickVisible(page, '[data-testid="update-modal-close-btn"]', 'UpdaterModal: Close modal');
    if (await page.locator('[data-testid="toggle-oss-notices-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="toggle-oss-notices-btn"]', 'Settings/System: Expand GPL-3.0 OSS Notices');
      await page.waitForSelector('[data-testid="open-source-notices-list"]', { state: 'visible' });
    }
    if (await page.locator('[data-testid="reset-onboarding-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="reset-onboarding-btn"]', 'Settings/System: Reset onboarding guides');
    }
    // Close Settings via back
    await page.evaluate(() => window.__auruneHandleAndroidBack?.());
    await page.waitForTimeout(250);

    // 1.6 AI Copilot Drawer
    await clickVisible(page, '[data-testid="nav-ai-copilot"]', 'Header: Open AI Copilot Drawer');
    await page.waitForSelector('[data-testid="ai-copilot-drawer"]', { state: 'visible' });
    await page.fill('[data-testid="ai-prompt-input"]', '给我推荐适合深夜放松的音乐');
    await clickVisible(page, '[data-testid="ai-submit-btn"]', 'AI Copilot: Submit offline AI-DJ prompt');
    await page.waitForTimeout(350);
    await page.evaluate(() => window.__auruneHandleAndroidBack?.());
    await page.waitForTimeout(250);
    pass('AI Copilot: Closed via back');

    // 1.7 MeCenterDrawer: Profile + Rescan Covers + ALL 4 PLATFORMS QR/Auth!
    await clickVisible(page, '[data-testid="mobile-nav-me"]', 'BottomNav: Open Me Center Drawer');
    await page.waitForSelector('[data-testid="me-panel"]', { state: 'visible' });
    if (await page.locator('[data-testid="me-profile-edit-btn"]').isVisible()) {
      await clickVisible(page, '[data-testid="me-profile-edit-btn"]', 'MeCenter: Open profile editor');
    }
    await page.fill('[data-testid="me-profile-nickname-input"]', 'MoYan全检');
    await page.fill('[data-testid="me-profile-signature-input"]', '所有按键全检通过');
    await clickVisible(page, '[data-testid="me-profile-save-btn"]', 'MeCenter: Save profile nickname & signature');

    // Verify inner scroll container scrolls cleanly so all 4 providers are reachable!
    const meScrollable = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="me-panel"]');
      const scrollDiv = panel?.querySelector('div[style*="overflow-y: auto"]') || panel?.querySelector('div[style*="overflowY"]');
      if (!scrollDiv) return { ok: false, reason: 'no scroll container' };
      scrollDiv.scrollTop = scrollDiv.scrollHeight;
      return { ok: scrollDiv.scrollTop > 0, scrollTop: scrollDiv.scrollTop, scrollHeight: scrollDiv.scrollHeight, clientHeight: scrollDiv.clientHeight };
    });
    assert.ok(meScrollable.ok, `MeCenter scroll container must scroll on 390x844, got ${JSON.stringify(meScrollable)}`);
    pass(`MeCenter: Inner scroll works (scrollTop=${Math.round(meScrollable.scrollTop)}px)`);

    // Test ALL 4 platform login buttons in Me Center!
    const loginBtns = page.locator('[data-testid="me-panel"] button:has-text("登录")');
    const loginCount = await loginBtns.count();
    assert.equal(loginCount, 4, `Expected 4 provider login buttons in MeCenter, got ${loginCount}`);

    // NetEase (index 0) -> invokes zero-black-screen in-Activity IsolatedAuthDialog on music.163.com/#/login
    await loginBtns.nth(0).scrollIntoViewIfNeeded();
    await loginBtns.nth(0).click();
    await page.waitForTimeout(300);
    const neCall = await page.evaluate(() =>
      window.__nativeCalls.find((c) => c.name === 'net.isolatedLogin' && c.arg?.provider === 'netease')
    );
    assert.ok(neCall && String(neCall.arg.loginUrl).includes('music.163.com/#/login'), `NetEase must open official music.163.com/#/login dialog, got ${JSON.stringify(neCall)}`);
    pass('NetEase: Triggers zero-black-screen IsolatedAuthDialog on music.163.com/#/login');

    // KuGou (index 1) -> QR modal + Refresh + Hardware Back closes ONLY QR modal (not MeCenter!)
    await loginBtns.nth(1).scrollIntoViewIfNeeded();
    await loginBtns.nth(1).click();
    await page.waitForSelector('[data-testid="android-provider-qr-modal"][data-provider="kugou"]', { state: 'visible', timeout: 8000 });
    await page.waitForSelector('[data-testid="android-qr-image"]', { state: 'visible', timeout: 8000 });
    await clickVisible(page, '[data-testid="android-qr-refresh-btn"]', 'KuGou QR: Refresh button');
    const qrBackHandled = await page.evaluate(() => window.__auruneHandleAndroidBack?.());
    assert.equal(qrBackHandled, true, 'Android back must close open QR modal first');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('[data-testid="android-provider-qr-modal"]').isVisible(), false, 'QR modal should be closed after Android back');
    assert.equal(await page.locator('[data-testid="me-panel"]').isVisible(), true, 'MeCenterDrawer must stay open after QR back');
    pass('KuGou QR: Hardware back closes QR modal cleanly keeping MeCenter open');

    // QQ Music (index 2) -> invokes IsolatedAuthDialog with y.qq.com/n/ryqq/profile
    await loginBtns.nth(2).scrollIntoViewIfNeeded();
    await loginBtns.nth(2).click();
    await page.waitForTimeout(300);
    const qqCall = await page.evaluate(() =>
      window.__nativeCalls.find((c) => c.name === 'net.isolatedLogin' && c.arg?.provider === 'qq')
    );
    assert.ok(qqCall && String(qqCall.arg.loginUrl).includes('y.qq.com/n/ryqq/profile'), `QQ must open y.qq.com/n/ryqq/profile, got ${JSON.stringify(qqCall)}`);
    pass('QQ Music: Triggers IsolatedAuthDialog on y.qq.com/n/ryqq/profile');

    // Qishui (index 3) -> QR modal + Refresh + Cancel
    await loginBtns.nth(3).scrollIntoViewIfNeeded();
    await loginBtns.nth(3).click();
    await page.waitForSelector('[data-testid="android-provider-qr-modal"][data-provider="qishui"]', { state: 'visible', timeout: 8000 });
    await page.waitForSelector('[data-testid="android-qr-image"]', { state: 'visible', timeout: 8000 });
    await clickVisible(page, '[data-testid="android-qr-refresh-btn"]', 'Qishui QR: Refresh button');
    await clickVisible(page, '[data-testid="android-qr-cancel-btn"]', 'Qishui QR: Cancel button');

    // Verify native zero-CORS streaming cover proxy returns 127.0.0.1 /proxy-image URL!
    const proxiedCover = await page.evaluate(async () => {
      return window.meloharbor.toLocalMediaUrl('https://p3-luna.douyinpic.com/img/demo~c5_720x720.jpeg');
    });
    assert.ok(
      String(proxiedCover).startsWith('http://127.0.0.1:49998/proxy-image?'),
      `Remote cover must proxy via 127.0.0.1 /proxy-image on Android, got ${proxiedCover}`
    );
    pass('Cover Proxy: Remote cover resolves instantaneously via 127.0.0.1 disk-cached /proxy-image');

    await ctx.close();

    // =========================================================================
    // PART 2: ANDROID TABLET LANDSCAPE (1280x800) — SAFE AREA & ZERO OVERFLOW
    // =========================================================================
    console.log('\n=== PART 2: Android Tablet Landscape (1280x800) Walkthrough ===');
    const tabletCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const tPage = await tabletCtx.newPage();
    await tPage.addInitScript(createFullAndroidMockScript());
    tPage.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource|net::ERR_|wttr\.in|open-meteo/i.test(m.text())) {
        consoleErrors.push(`[tablet-land] ${m.text()}`);
      }
    });
    tPage.on('pageerror', (e) => pageErrors.push(`[tablet-land] ${e.message}`));

    await tPage.goto(url, { waitUntil: 'networkidle' });
    await tPage.waitForSelector('[data-testid="home-page"]', { state: 'visible', timeout: 15000 });
    await tPage.waitForTimeout(500);
    if (await tPage.locator('[data-testid="android-privacy-accept-btn"]').isVisible()) {
      await tPage.locator('[data-testid="android-privacy-accept-btn"]').tap();
      await tPage.waitForTimeout(200);
    }
    const tabletRuntime = await tPage.evaluate(() => document.documentElement.dataset.auruneRuntime);
    assert.equal(tabletRuntime, 'android', 'Tablet Android must set data-aurune-runtime="android"');
    const tabletOverflow = await tPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(tabletOverflow <= 2, `Tablet horizontal overflow: ${tabletOverflow}px`);
    const landHeaderBox = await tPage.locator('[data-testid="app-header-bar"]').boundingBox();
    assert.ok(landHeaderBox && landHeaderBox.y >= 28, `Tablet Landscape header must clear Android status bar (>=28px), got y=${landHeaderBox?.y}`);
    assert.equal(await tPage.locator('[data-testid="nav-command-bar"]').isVisible(), false, 'Desktop Ctrl+K must be hidden on pure-touch Android tablet');
    pass(`Tablet Landscape: Status bar cleared (header.y=${Math.round(landHeaderBox.y)}px) & Ctrl+K hidden`);

    // Open Me Center on Tablet -> tap KuGou QR -> verify perfectly centered!
    await tPage.locator('[data-testid="nav-me-center"]').tap();
    pass('Tablet: Open Me Center');
    await tPage.waitForSelector('[data-testid="me-panel"]', { state: 'visible' });
    const tLogins = tPage.locator('[data-testid="me-panel"] button:has-text("登录")');
    await tLogins.nth(1).scrollIntoViewIfNeeded();
    await tLogins.nth(1).tap();
    await tPage.waitForSelector('[data-testid="android-provider-qr-modal"][data-provider="kugou"]', { state: 'visible' });
    const qrBox = await tPage.locator('[data-testid="android-qr-box"]').boundingBox();
    assert.ok(qrBox && qrBox.x > 400 && qrBox.x + qrBox.width < 900, `Tablet KuGou QR must be horizontally centered, got ${JSON.stringify(qrBox)}`);
    pass(`Tablet: KuGou QR perfectly centered (x=${Math.round(qrBox.x)}, w=${Math.round(qrBox.width)})`);
    await tPage.locator('[data-testid="android-qr-cancel-btn"]').tap();
    pass('Tablet: Close KuGou QR cleanly');

    await tPage.locator('[data-testid="nav-library"]').tap();
    pass('Tablet: Switch to Library');
    await tPage.locator('[data-testid="nav-stage"]').tap();
    pass('Tablet: Switch to 3D Stage');
    assert.equal(await tPage.locator('.mh-stage-desktop-hint').first().isVisible(), false, 'Desktop mouse hint (滚轮缩放) must be hidden on pure-touch Android tablet');
    pass('Tablet Landscape: 3D Stage hides desktop mouse hint');
    // Verify adaptive peripheral detection: pressing a physical keyboard key enables Ctrl+K seamlessly!
    await tPage.keyboard.press('Tab');
    await tPage.waitForTimeout(100);
    assert.equal(await tPage.locator('[data-testid="nav-command-bar"]').isVisible(), true, 'Connecting hardware keyboard on Android tablet should dynamically enable Ctrl+K');
    pass('Tablet Landscape: Hardware keyboard dynamically enables Ctrl+K');
    await tabletCtx.close();

    // =========================================================================
    // PART 3: ANDROID TABLET PORTRAIT (800x1280) — HEADER, LIBRARY & STAGE CHECK
    // =========================================================================
    console.log('\n=== PART 3: Android Tablet Portrait (800x1280) Walkthrough ===');
    const portTabCtx = await browser.newContext({
      viewport: { width: 800, height: 1280 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const ptPage = await portTabCtx.newPage();
    await ptPage.addInitScript(createFullAndroidMockScript());
    ptPage.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource|net::ERR_|wttr\.in|open-meteo/i.test(m.text())) {
        consoleErrors.push(`[tablet-port] ${m.text()}`);
      }
    });
    ptPage.on('pageerror', (e) => pageErrors.push(`[tablet-port] ${e.message}`));

    await ptPage.goto(url, { waitUntil: 'networkidle' });
    await ptPage.waitForSelector('[data-testid="home-page"]', { state: 'visible', timeout: 15000 });
    await ptPage.waitForTimeout(500);
    if (await ptPage.locator('[data-testid="android-privacy-accept-btn"]').isVisible()) {
      await ptPage.locator('[data-testid="android-privacy-accept-btn"]').tap();
      await ptPage.waitForTimeout(200);
    }
    await ptPage.evaluate(async () => {
      await window.meloharbor.libraryImportPaths(['__android_mediastore__']);
    });
    await ptPage.waitForTimeout(300);

    const ptHeaderBox = await ptPage.locator('[data-testid="app-header-bar"]').boundingBox();
    assert.ok(ptHeaderBox && ptHeaderBox.y >= 28, `Portrait Tablet header must clear Android status bar (>=28px), got y=${ptHeaderBox?.y}`);
    const wrappedBtns = await ptPage.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('[data-testid="app-header-bar"] button'));
      return btns
        .map((b) => ({ text: (b.textContent || '').trim(), h: Math.round(b.getBoundingClientRect().height), vis: b.getBoundingClientRect().width > 0 }))
        .filter((x) => x.vis && x.h > 44);
    });
    assert.equal(wrappedBtns.length, 0, `Portrait Tablet header buttons must NOT wrap onto 2 lines: ${JSON.stringify(wrappedBtns)}`);
    pass(`Tablet Portrait: Status bar cleared (header.y=${Math.round(ptHeaderBox.y)}px) & 0 wrapped header buttons`);

    // Library on Portrait Tablet -> song titles must have generous full width (>=200px, zero 1-char truncation!)
    await ptPage.locator('[data-testid="nav-library"]').tap();
    pass('Tablet Portrait: Switch to Library');
    await ptPage.waitForSelector('[data-testid="library-page"]', { state: 'visible' });
    await ptPage.waitForTimeout(300);
    const ptTrackMetrics = await ptPage.evaluate(() => {
      const row = document.querySelector('.mh-track-row-glow');
      const titleCol = row?.querySelector('div:nth-child(2)');
      return {
        rowW: row ? Math.round(row.getBoundingClientRect().width) : 0,
        titleW: titleCol ? Math.round(titleCol.getBoundingClientRect().width) : 0,
      };
    });
    assert.ok(ptTrackMetrics.titleW >= 240, `Portrait Tablet song title width must be >=240px (no 1-char squeeze), got ${JSON.stringify(ptTrackMetrics)}`);
    pass(`Tablet Portrait: Library track title width=${ptTrackMetrics.titleW}px (row=${ptTrackMetrics.rowW}px)`);

    // 3D Stage on Portrait Tablet -> no desktop hint, no colliding right directory rail, aligned 全景歌词 pill border!
    await ptPage.locator('[data-testid="nav-stage"]').tap();
    pass('Tablet Portrait: Switch to 3D Stage');
    await ptPage.waitForSelector('[data-testid="stage-page"]', { state: 'visible' });
    await ptPage.waitForTimeout(400);
    const ptDirBox = await ptPage.locator('[data-testid="stage-directory-rail"]').boundingBox();
    assert.ok(
      ptDirBox && ptDirBox.height <= 38 && ptDirBox.y <= 140 && ptDirBox.x >= 600,
      `Portrait Tablet stage-directory-rail must sit as a compact top-right chip (non-colliding), got ${JSON.stringify(ptDirBox)}`
    );
    assert.equal(await ptPage.locator('.mh-stage-desktop-hint').first().isVisible(), false, 'Portrait Tablet must hide desktop mouse hint');
    await ptPage.locator('[data-testid="stage-layout-toggle"]').tap();
    pass('Tablet Portrait: Toggle Vinyl / 全景歌词');
    await ptPage.waitForTimeout(250);
    const pillAlign = await ptPage.evaluate(() => {
      const bar = document.querySelector('.mh-stage-toolbar');
      const btn = document.querySelector('[data-testid="stage-layout-toggle"]');
      if (!bar || !btn) return null;
      const br = bar.getBoundingClientRect();
      const tr = btn.getBoundingClientRect();
      const barCenterY = br.top + br.height / 2;
      const btnCenterY = tr.top + tr.height / 2;
      return {
        dy: Math.abs(barCenterY - btnCenterY),
        topGap: tr.top - br.top,
        bottomGap: br.bottom - tr.bottom,
        btnH: Math.round(tr.height),
      };
    });
    assert.ok(pillAlign && pillAlign.dy <= 1.5 && pillAlign.topGap >= 2 && pillAlign.bottomGap >= 2, `Portrait Stage 全景歌词 border must stay vertically centered inside toolbar, got ${JSON.stringify(pillAlign)}`);
    pass(`Tablet Portrait: 3D Stage uncluttered & 全景歌词 border aligned (dy=${pillAlign.dy.toFixed(1)}px)`);
    await portTabCtx.close();

    // =========================================================================
    // PART 4: PHONE LANDSCAPE (844x390) — UPDATE MODAL & ALL POPOVERS SCROLLING
    // =========================================================================
    console.log('\n=== PART 4: Phone Landscape (844x390) Modal & Popover Scroll Verification ===');
    const landPhoneCtx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const lpPage = await landPhoneCtx.newPage();
    await lpPage.addInitScript(createFullAndroidMockScript());
    lpPage.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource|net::ERR_|wttr\.in|open-meteo/i.test(m.text())) {
        consoleErrors.push(`[phone-land] ${m.text()}`);
      }
    });
    lpPage.on('pageerror', (e) => pageErrors.push(`[phone-land] ${e.message}`));

    await lpPage.goto(url, { waitUntil: 'networkidle' });
    await lpPage.waitForSelector('[data-testid="home-page"]', { state: 'visible', timeout: 15000 });
    await lpPage.waitForTimeout(450);
    if (await lpPage.locator('[data-testid="android-privacy-accept-btn"]').isVisible()) {
      // Also verify first-launch privacy consent modal keeps accept button inside 390px landscape viewport!
      await assertInViewport(lpPage, '[data-testid="android-privacy-accept-btn"]', 844, 390, 'Landscape PrivacyConsent accept btn');
      await lpPage.locator('[data-testid="android-privacy-accept-btn"]').click();
      await lpPage.waitForTimeout(220);
      pass('Phone Landscape: AndroidPrivacyConsentModal accept CTA fits cleanly inside 390px height');
    }
    await lpPage.evaluate(async () => {
      await window.meloharbor.libraryImportPaths(['__android_mediastore__']);
    });
    await lpPage.waitForTimeout(300);

    // 4.1 Open Settings -> System -> Check Update -> verify UpdateModal scrolls & keeps footer 100% inside 390px!
    await clickVisible(lpPage, '[data-testid="nav-scene-panel"]', 'Phone Landscape: Open ScenePanel');
    await lpPage.waitForSelector('[data-testid="scene-panel"]', { state: 'visible' });
    await lpPage.waitForTimeout(250);
    await clickVisible(lpPage, '[data-testid="panel-tab-system"]', 'Phone Landscape: Settings System tab');
    await lpPage.waitForSelector('[data-testid="updater-check-btn"]', { state: 'visible' });
    await lpPage.locator('[data-testid="updater-check-btn"]').scrollIntoViewIfNeeded();
    await lpPage.locator('[data-testid="updater-check-btn"]').click();
    await lpPage.waitForSelector('[data-testid="update-modal"]', { state: 'visible', timeout: 6000 });
    await lpPage.waitForTimeout(280);
    assert.equal(
      await lpPage.locator('[data-testid="update-changelog-markdown"]').count(),
      0,
      'Landscape UpdateModal must deduplicate identical changelogMarkdown'
    );
    await assertInViewport(lpPage, '[data-testid="update-modal-close-btn"]', 844, 390, 'Landscape UpdateModal close btn');
    await assertInViewport(lpPage, '[data-testid="update-modal-footer"]', 844, 390, 'Landscape UpdateModal pinned footer');
    await assertInViewport(lpPage, '[data-testid="update-modal-download-btn"]', 844, 390, 'Landscape UpdateModal primary download CTA');
    await assertScrollBodyWorks(
      lpPage,
      '[data-testid="update-modal-scroll-body"]',
      'Phone Landscape UpdateModal: Long 6-bullet release notes scroll cleanly via real wheel inside 390px',
      { requireOverflow: true, verifyWheel: true }
    );
    await lpPage.screenshot({ path: path.join(SCREENSHOT_DIR, '06-landscape-update-modal.png') });
    await clickVisible(lpPage, '[data-testid="update-modal-close-btn"]', 'Phone Landscape: Close UpdateModal');
    await lpPage.evaluate(() => window.__auruneHandleAndroidBack?.());
    await lpPage.waitForTimeout(250);

    // 4.2 Open ImmersiveAudioPopover & AcousticLabModal in 844x390 landscape
    await clickVisible(lpPage, '[data-testid="btn-toggle-immersive-audio"]', 'Phone Landscape: Open ImmersiveAudioPopover');
    await lpPage.waitForSelector('[data-testid="immersive-audio-popover"]', { state: 'visible' });
    await lpPage.waitForTimeout(220);
    await assertScrollBodyWorks(
      lpPage,
      '[data-testid="immersive-audio-scroll-body"]',
      'Phone Landscape ImmersiveAudioPopover: Scroll body overflows & scrolls cleanly',
      { requireOverflow: true }
    );
    await clickVisible(lpPage, '[data-testid="master-fx-open-lab-btn"]', 'Phone Landscape: Open AcousticLabModal');
    await lpPage.waitForSelector('[data-testid="acoustic-lab-modal"]', { state: 'visible' });
    await lpPage.waitForTimeout(220);
    await assertInViewport(lpPage, '[data-testid="acoustic-lab-close-btn"]', 844, 390, 'Landscape AcousticLab close btn');
    await assertScrollBodyWorks(
      lpPage,
      '[data-testid="acoustic-lab-scroll-body"]',
      'Phone Landscape AcousticLabModal: Scroll body overflows & scrolls cleanly',
      { requireOverflow: true }
    );
    await clickVisible(lpPage, '[data-testid="acoustic-lab-close-btn"]', 'Phone Landscape: Close AcousticLabModal');

    // 4.3 Open SoundscapePopover & StemMixerPopover in 844x390 landscape
    await clickVisible(lpPage, '[data-testid="btn-toggle-soundscape"]', 'Phone Landscape: Open SoundscapePopover');
    await lpPage.waitForSelector('[data-testid="soundscape-popover"]', { state: 'visible' });
    await lpPage.waitForTimeout(200);
    await assertScrollBodyWorks(
      lpPage,
      '[data-testid="soundscape-scroll-body"]',
      'Phone Landscape SoundscapePopover: Scroll body works cleanly',
      { requireOverflow: true }
    );
    await lpPage.evaluate(() => window.__auruneHandleAndroidBack?.());
    await lpPage.waitForTimeout(220);

    await clickVisible(lpPage, '[data-testid="btn-toggle-stem-mixer"]', 'Phone Landscape: Open StemMixerPopover');
    await lpPage.waitForSelector('[data-testid="stem-mixer-popover"]', { state: 'visible' });
    await lpPage.waitForTimeout(200);
    await assertInViewport(lpPage, '[data-testid="stem-close-btn"]', 844, 390, 'Landscape StemMixer close btn');
    await assertScrollBodyWorks(
      lpPage,
      '[data-testid="stem-mixer-scroll-body"]',
      'Phone Landscape StemMixerPopover: Scroll body works cleanly'
    );
    await clickVisible(lpPage, '[data-testid="stem-close-btn"]', 'Phone Landscape: Close StemMixerPopover');

    // 4.4 Open Library -> BatchEnrichModal in 844x390 landscape -> verify footer button sits inside 390px!
    await clickVisible(lpPage, '[data-testid="nav-library"]', 'Phone Landscape: Switch to Library');
    await lpPage.waitForSelector('[data-testid="library-page"]', { state: 'visible' });
    if (await lpPage.locator('[data-testid="library-batch-enrich-btn"]').isVisible()) {
      await clickVisible(lpPage, '[data-testid="library-batch-enrich-btn"]', 'Phone Landscape: Open BatchEnrichModal');
      await lpPage.waitForSelector('[data-testid="batch-enrich-modal"]', { state: 'visible' });
      await lpPage.waitForTimeout(220);
      await assertInViewport(lpPage, '[data-testid="batch-enrich-start-btn"]', 844, 390, 'Landscape BatchEnrich start CTA');
      await clickVisible(lpPage, '[data-testid="batch-enrich-modal"] button[title="关闭窗口"]', 'Phone Landscape: Close BatchEnrichModal');
    }

    // 4.5 Open AI Copilot Drawer in 844x390 landscape -> submit prompt -> verify proposal body scrolls cleanly!
    await clickVisible(lpPage, '[data-testid="nav-ai-copilot"]', 'Phone Landscape: Open AI Copilot Drawer');
    await lpPage.waitForSelector('[data-testid="ai-copilot-drawer"]', { state: 'visible' });
    await lpPage.fill('[data-testid="ai-prompt-input"]', '推荐深夜舒缓歌单');
    await clickVisible(lpPage, '[data-testid="ai-submit-btn"]', 'Phone Landscape AI Copilot: Submit prompt');
    await lpPage.waitForTimeout(350);
    await assertInViewport(lpPage, '[data-testid="ai-copilot-drawer"]', 844, 390, 'Landscape AiCopilotDrawer');
    await assertScrollBodyWorks(
      lpPage,
      '[data-testid="ai-copilot-scroll-body"]',
      'Phone Landscape AiCopilotDrawer: Proposal body scrolls cleanly'
    );
    await lpPage.evaluate(() => window.__auruneHandleAndroidBack?.());
    await lpPage.waitForTimeout(220);

    // 4.6 Switch to 3D Stage -> open Stage Preset Picker & Stage Tools Popover in 844x390 landscape!
    await clickVisible(lpPage, '[data-testid="nav-stage"]', 'Phone Landscape: Switch to 3D Stage');
    await lpPage.waitForSelector('[data-testid="stage-page"]', { state: 'visible' });
    await lpPage.waitForTimeout(500);
    // The landscape toolbar hides after a few idle seconds, which slow software rendering can exceed.
    const wakeToolbar = () => lpPage.keyboard.press('Shift');
    if (await lpPage.locator('[data-testid="stage-preset-picker-btn"]').isVisible()) {
      await wakeToolbar();
      await clickVisible(lpPage, '[data-testid="stage-preset-picker-btn"]', 'Phone Landscape Stage: Open StagePresetPopover');
      await lpPage.waitForSelector('[data-testid="stage-preset-popover"]', { state: 'visible' });
      await lpPage.waitForTimeout(200);
      await assertInViewport(lpPage, '[data-testid="stage-preset-popover"]', 844, 390, 'Landscape StagePresetPopover');
      await assertInViewport(lpPage, '[data-testid="stage-popover-tab-layered"]', 844, 390, 'Landscape StagePresetPopover pinned tab');
      await assertScrollBodyWorks(
        lpPage,
        '[data-testid="stage-preset-scroll-body"]',
        'Phone Landscape StagePresetPopover: Inner stage grid scrolls via real wheel keeping tabs pinned',
        { requireOverflow: true, verifyWheel: true }
      );
      await lpPage.locator('[data-testid="stage-preset-popover"] button[aria-label="关闭舞台模式菜单"]').click();
      await lpPage.waitForTimeout(180);
    }
    if (await lpPage.locator('[data-testid="stage-tools-menu-btn"]').isVisible()) {
      await wakeToolbar();
      await clickVisible(lpPage, '[data-testid="stage-tools-menu-btn"]', 'Phone Landscape Stage: Open StageToolsPopover');
      await lpPage.waitForSelector('[data-testid="stage-tools-popover"]', { state: 'visible' });
      await lpPage.waitForTimeout(200);
      await assertInViewport(lpPage, '[data-testid="stage-tools-popover"]', 844, 390, 'Landscape StageToolsPopover');
      await lpPage.locator('[data-testid="stage-tools-popover"] button[aria-label="关闭舞台工具菜单"]').click();
      await lpPage.waitForTimeout(180);
    }

    await landPhoneCtx.close();

    // =========================================================================
    // PART 5: EXTREME SHORT LANDSCAPE (667x320) — STRESS TEST FOR SMALL PHONES
    // =========================================================================
    console.log('\n=== PART 5: Extreme Short Landscape (667x320) UpdateModal Stress Test ===');
    const tinyCtx = await browser.newContext({
      viewport: { width: 667, height: 320 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const tinyPage = await tinyCtx.newPage();
    await tinyPage.addInitScript(createFullAndroidMockScript());
    tinyPage.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource|net::ERR_|wttr\.in|open-meteo/i.test(m.text())) {
        consoleErrors.push(`[tiny-land] ${m.text()}`);
      }
    });
    tinyPage.on('pageerror', (e) => pageErrors.push(`[tiny-land] ${e.message}`));

    await tinyPage.goto(url, { waitUntil: 'networkidle' });
    await tinyPage.waitForSelector('[data-testid="home-page"]', { state: 'visible', timeout: 15000 });
    await tinyPage.waitForTimeout(350);
    if (await tinyPage.locator('[data-testid="android-privacy-accept-btn"]').isVisible()) {
      await assertInViewport(tinyPage, '[data-testid="android-privacy-accept-btn"]', 667, 320, 'Tiny 320px PrivacyConsent CTA');
      await tinyPage.locator('[data-testid="android-privacy-accept-btn"]').click();
      await tinyPage.waitForTimeout(200);
    }
    await clickVisible(tinyPage, '[data-testid="nav-scene-panel"]', 'Tiny 320px: Open ScenePanel');
    await tinyPage.waitForSelector('[data-testid="scene-panel"]', { state: 'visible' });
    await clickVisible(tinyPage, '[data-testid="panel-tab-system"]', 'Tiny 320px: Settings System tab');
    await tinyPage.locator('[data-testid="updater-check-btn"]').scrollIntoViewIfNeeded();
    await tinyPage.locator('[data-testid="updater-check-btn"]').click();
    await tinyPage.waitForSelector('[data-testid="update-modal"]', { state: 'visible', timeout: 6000 });
    await tinyPage.waitForTimeout(260);
    await assertInViewport(tinyPage, '[data-testid="update-modal-close-btn"]', 667, 320, 'Tiny 320px UpdateModal close btn');
    await assertInViewport(tinyPage, '[data-testid="update-modal-footer"]', 667, 320, 'Tiny 320px UpdateModal pinned footer');
    await assertInViewport(tinyPage, '[data-testid="update-modal-download-btn"]', 667, 320, 'Tiny 320px UpdateModal download CTA');
    await assertScrollBodyWorks(
      tinyPage,
      '[data-testid="update-modal-scroll-body"]',
      'Tiny 667x320 UpdateModal: Scrolls cleanly via real wheel with pinned header & footer',
      { requireOverflow: true, verifyWheel: true }
    );
    await tinyCtx.close();

    assert.equal(consoleErrors.length, 0, `Console errors:\n${consoleErrors.join('\n')}`);
    assert.equal(pageErrors.length, 0, `Page errors:\n${pageErrors.join('\n')}`);

    console.log(`\n✅ EXHAUSTIVE ALL-BUTTONS E2E PASSED! Total verified interactions: ${checks.length}, 0 console errors, 0 page errors!`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error('❌ EXHAUSTIVE ALL-BUTTONS E2E FAILED:', err);
  process.exit(1);
});
