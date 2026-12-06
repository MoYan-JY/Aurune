// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ANDROID_APP_SEMVER, ANDROID_APP_VERSION, ANDROID_VERSION_CODE } from '@meloharbor/shared';
import { createAndroidBridge } from '../../packages/android-bridge/src/index.js';
import {
  buildAndSignAndroidManifest,
  createAndroidWebPatchZip,
} from '../../scripts/build-android-manifest.mjs';

describe('M16 Android Beta v1.2.1 One-Click & Incremental WebPatch Updater', () => {
  it('exposes bumped independent Android Beta v1.2.1 constants', () => {
    expect(ANDROID_APP_VERSION).toBe('Beta v1.2.1');
    expect(ANDROID_APP_SEMVER).toBe('1.2.1-beta.0');
    expect(ANDROID_VERSION_CODE).toBe(10201);
  });

  it('builds reproducible web-patch ZIP (excluding *.map) and Ed25519-signs manifest with both full APK and webPatch', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m16-'));
    try {
      const webDir = path.join(tmpDir, 'www');
      fs.mkdirSync(path.join(webDir, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><html><body>v1.1.0</body></html>');
      fs.writeFileSync(path.join(webDir, 'assets', 'app.js'), 'console.log("aurune 1.1.0");');
      fs.writeFileSync(path.join(webDir, 'assets', 'app.js.map'), '{"version":3}'); // MUST be stripped!

      const fakeApk = path.join(tmpDir, 'Aurune-Android-Beta-v1.1.0-direct-arm64-v8a.apk');
      fs.writeFileSync(fakeApk, Buffer.from('PK\x03\x04dummy-apk-payload-110'));

      const patchZip = createAndroidWebPatchZip({
        webDir,
        outZipPath: path.join(tmpDir, 'Aurune-Android-Beta-v1.1.0-web-patch.zip'),
        version: '1.1.0-beta.0',
        versionCode: 10100,
      });
      expect(patchZip.fileCount).toBe(2); // index.html + assets/app.js (app.js.map stripped!)
      expect(patchZip.sha256).toMatch(/^[0-9a-f]{64}$/);

      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

      const outDir = path.join(tmpDir, 'out');
      const signed = buildAndSignAndroidManifest({
        apkPath: fakeApk,
        webPatchPath: patchZip.zipPath,
        webPatchFileCount: patchZip.fileCount,
        nativeMinVersionCode: 10100,
        version: '1.1.0-beta.0',
        versionCode: 10100,
        displayVersion: 'Beta v1.1.0',
        baseUrls: ['http://127.0.0.1:18899'],
        highlights: ['Beta v1.1.0 一键更新与增量热更验证'],
        privateKeyPem: privPem,
        outDir,
      });

      const manifestBytes = fs.readFileSync(signed.manifestPath);
      const sigBytes = Buffer.from(fs.readFileSync(signed.sigPath, 'utf8').trim(), 'base64');
      expect(crypto.verify(null, manifestBytes, publicKey, sigBytes)).toBe(true);

      // Flipping 1 byte of manifest MUST fail Ed25519 verification
      const tampered = Buffer.from(manifestBytes);
      tampered[10] ^= 0x01;
      expect(crypto.verify(null, tampered, publicKey, sigBytes)).toBe(false);

      expect(signed.manifest.channels.stable.versionCode).toBe(10100);
      expect(signed.manifest.channels.stable.webPatch?.fileName).toBe('Aurune-Android-Beta-v1.1.0-web-patch.zip');
      expect(signed.manifest.channels.stable.webPatch?.nativeMinVersionCode).toBe(10100);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('executes Android direct one-click incremental update (delta_patch) end-to-end with progress & hot-reload', async () => {
    let progressCb: ((d: Record<string, unknown>) => void) | null = null;
    const applyStagedSpy = vi.fn().mockResolvedValue({ ok: true, appliedPath: '/data/files/web-bundles/v10101' });
    const stagePatchSpy = vi.fn().mockImplementation(async () => {
      progressCb?.({ phase: 'downloading', receivedBytes: 51200, totalBytes: 102400, percent: 50, bytesPerSec: 204800, etaSeconds: 1, activeMirrorHost: '127.0.0.1' });
      progressCb?.({ phase: 'verifying', receivedBytes: 102400, totalBytes: 102400, percent: 100, bytesPerSec: 0, etaSeconds: 0, activeMirrorHost: '127.0.0.1' });
      return { ok: true, stagedPath: '/data/files/web-bundles/v10101', changedFiles: 2, unchangedFiles: 8, removedFiles: 1 };
    });

    const bridge = createAndroidBridge({
      flavor: 'direct',
      plugins: {
        AuruneUpdater: {
          getFlavorInfo: async () => ({ flavor: 'direct', versionName: '1.1.0-beta.0', versionCode: 10100, abi: 'arm64-v8a' }),
          confirmWebPatchHealthy: async () => ({ ok: true }),
          addListener: async (_ev, cb) => {
            progressCb = cb as (d: Record<string, unknown>) => void;
            return { remove: async () => {} };
          },
          checkUpdate: async () => ({
            status: 'available',
            flavor: 'direct',
            currentVersion: '1.1.0-beta.0',
            currentVersionCode: 10100,
            availableVersion: '1.1.1-beta.0',
            availableVersionCode: 10101,
            displayVersion: 'Beta v1.1.1',
            highlights: ['增量热更测试'],
            updateMode: 'delta_patch',
            patchFileName: 'Aurune-Android-Beta-v1.1.1-web-patch.zip',
            patchSize: 102400,
            patchSha256: 'a'.repeat(64),
            patchUrls: ['http://127.0.0.1:18899/Aurune-Android-Beta-v1.1.1-web-patch.zip'],
            patchFileCount: 10,
            apkFileName: 'Aurune-Android-Beta-v1.1.1-direct-arm64-v8a.apk',
            apkUrl: 'http://127.0.0.1:18899/Aurune-Android-Beta-v1.1.1-direct-arm64-v8a.apk',
            apkSha256: 'b'.repeat(64),
            apkSize: 12000000,
          }),
          downloadAndStageWebPatch: stagePatchSpy,
          applyStagedWebPatch: applyStagedSpy,
          downloadAndVerifyApk: vi.fn(),
          installVerifiedApk: vi.fn(),
          openStorePage: vi.fn(),
        },
      },
    });

    const events: string[] = [];
    bridge.onEvent('updater:state', (p: unknown) => {
      events.push((p as { status: string }).status);
    });

    const checked = await bridge.updaterCheck({ manual: true, feedUrls: ['http://127.0.0.1:18899/manifest-android.json'] });
    expect(checked.status).toBe('available');
    expect(checked.updateMode).toBe('delta_patch');
    expect(checked.selectedArtifact?.fileName).toBe('Aurune-Android-Beta-v1.1.1-web-patch.zip');

    const downloaded = await bridge.updaterDownload();
    expect(downloaded.status).toBe('ready_to_install');
    expect(downloaded.updateMode).toBe('delta_patch');
    expect(downloaded.deltaSummary?.changedFiles).toBe(2);
    expect(downloaded.deltaSummary?.unchangedFiles).toBe(8);
    expect(events).toContain('downloading');
    expect(events).toContain('verifying');

    const applied = await bridge.updaterInstallAndRestart();
    expect(applied.started).toBe(true);
    expect(applyStagedSpy).toHaveBeenCalledTimes(1);
  });

  it('automatically falls back to full APK installer when incremental patch fails, and blocks downloads on store flavor', async () => {
    const dlApkSpy = vi.fn().mockResolvedValue({ ok: true, filePath: '/cache/updates/Aurune-1.2.0.apk' });
    const instApkSpy = vi.fn().mockResolvedValue({ ok: true });

    const directBridge = createAndroidBridge({
      flavor: 'direct',
      plugins: {
        AuruneUpdater: {
          getFlavorInfo: async () => ({ flavor: 'direct', versionName: '1.1.0-beta.0', versionCode: 10100, abi: 'arm64-v8a' }),
          checkUpdate: async () => ({
            status: 'available',
            flavor: 'direct',
            currentVersion: '1.1.0-beta.0',
            availableVersion: '1.2.0-beta.0',
            availableVersionCode: 10200,
            displayVersion: 'Beta v1.2.0',
            updateMode: 'delta_patch',
            patchFileName: 'bad-patch.zip',
            patchSize: 50000,
            patchSha256: 'c'.repeat(64),
            patchUrls: ['http://127.0.0.1:18899/bad-patch.zip'],
            apkFileName: 'Aurune-1.2.0.apk',
            apkUrl: 'http://127.0.0.1:18899/Aurune-1.2.0.apk',
            apkSha256: 'd'.repeat(64),
            apkSize: 12000000,
          }),
          downloadAndStageWebPatch: async () => ({ ok: false, error: '增量补丁校验失败' }),
          downloadAndVerifyApk: dlApkSpy,
          installVerifiedApk: instApkSpy,
          openStorePage: vi.fn(),
        },
      },
    });

    await directBridge.updaterCheck({ manual: true });
    const dl = await directBridge.updaterDownload();
    expect(dl.status).toBe('ready_to_install');
    expect(dl.updateMode).toBe('full_package');
    expect(dlApkSpy).toHaveBeenCalledTimes(1);

    const inst = await directBridge.updaterInstallAndRestart();
    expect(inst.started).toBe(true);
    expect(instApkSpy).toHaveBeenCalledWith({ filePath: '/cache/updates/Aurune-1.2.0.apk' });

    // Store flavor must strictly redirect and NEVER download APK/patch
    const openStoreSpy = vi.fn().mockResolvedValue({ ok: true });
    const storeDlSpy = vi.fn();
    const storeBridge = createAndroidBridge({
      flavor: 'store',
      plugins: {
        AuruneUpdater: {
          getFlavorInfo: async () => ({ flavor: 'store', versionName: '1.1.0-beta.0', versionCode: 10100, abi: 'arm64-v8a' }),
          checkUpdate: async () => ({
            status: 'available',
            flavor: 'store',
            currentVersion: '1.1.0-beta.0',
            availableVersion: '1.2.0-beta.0',
            availableVersionCode: 10200,
            displayVersion: 'Beta v1.2.0',
            storeUrl: 'https://github.com/MoYan-JY/MeloHarbor/releases/latest',
          }),
          downloadAndVerifyApk: storeDlSpy,
          installVerifiedApk: vi.fn(),
          openStorePage: openStoreSpy,
        },
      },
    });

    await storeBridge.updaterCheck({ manual: true });
    await storeBridge.updaterDownload();
    expect(storeDlSpy).not.toHaveBeenCalled();
    expect(openStoreSpy).toHaveBeenCalledTimes(1);
  });
});
