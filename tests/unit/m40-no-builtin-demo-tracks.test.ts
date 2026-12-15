// SPDX-License-Identifier: GPL-3.0-only
// M40: Forward & Reverse Verification — Removal of Built-in Test Songs (灯塔来信 / 薄暮航线 / 山涧回声)
// Verifies:
// 1. Zero built-in demo audio/LRC files remain in assets/media while visual wallpapers stay intact
// 2. Fresh Desktop SQLite, WebBridge, and AndroidBridge start with 0 tracks and 0 queue items
// 3. Upgraded Desktop SQLite & Web/Android IndexedDB cleanly purge retired demo songs (active + trash + queue + playback)
//    with ZERO sync tombstones
// 4. Reverse anti-false-positive guard: real existing user files on disk (even named 灯塔来信.wav) are NEVER touched

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LibraryDatabase } from '@meloharbor/library';
import { createWebBridge, WebDatabase } from '@meloharbor/web-bridge';
import { createAndroidBridge } from '@meloharbor/android-bridge';
import { writeSyntheticWavFile } from '../helpers/synthetic-wav.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('M40: Built-in Test Songs Removed — Clean Boot, Legacy Purge & Anti-False-Positive Guards', () => {
  it('removes all 4 retired built-in song files from assets/media while keeping visual wallpapers intact', () => {
    const mediaDir = path.join(ROOT, 'assets', 'media');
    for (const retired of ['灯塔来信.wav', '灯塔来信.lrc', '薄暮航线.wav', '山涧回声.wav']) {
      expect(fs.existsSync(path.join(mediaDir, retired))).toBe(false);
    }
    // Visual background assets must remain intact
    expect(fs.existsSync(path.join(mediaDir, '港湾环游.mp4'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'assets', 'art', 'harbor.jpg'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'assets', 'art', 'tide.jpg'))).toBe(true);
  });

  it('Desktop SQLite purges retired built-in demo tracks (active + trash + queue + playback) with 0 tombstones and spares real user files with the same filename', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m40-desktop-'));
    try {
      const db = new LibraryDatabase(path.join(tmpDir, 'library.db'));
      const fakeBuiltinMedia = path.join(tmpDir, 'app-resources', 'assets', 'media');
      const userMusicDir = path.join(tmpDir, 'UserMusic');
      const realUserTrackA = writeSyntheticWavFile(path.join(userMusicDir, 'midnight-jazz.wav'), { durationSec: 0.5, baseFreqHz: 220 });
      // Adversarial reverse case: user owns their OWN real file on disk named 灯塔来信.wav!
      const realUserSameName = writeSyntheticWavFile(path.join(userMusicDir, '灯塔来信.wav'), { durationSec: 0.5, baseFreqHz: 260 });

      // Seed 3 retired built-in demo records (pointing to non-existent built-in paths after upgrade)
      db.upsertTrack({
        trackId: 'old_demo_1',
        source: 'local',
        nativeId: path.join(fakeBuiltinMedia, '灯塔来信.wav'),
        filePath: path.join(fakeBuiltinMedia, '灯塔来信.wav'),
        contentFingerprint: 'old-fp-1',
        title: '灯塔来信',
        artist: 'Aurune 原创器乐',
        album: '港湾来信 · 演示专辑',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 35_000,
        audioSpec: { codec: 'WAV', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: true,
      });
      db.upsertTrack({
        trackId: 'old_demo_2',
        source: 'local',
        nativeId: path.join(fakeBuiltinMedia, '薄暮航线.wav'),
        filePath: path.join(fakeBuiltinMedia, '薄暮航线.wav'),
        contentFingerprint: 'old-fp-2',
        title: '薄暮航线',
        artist: 'Aurune 原创器乐',
        album: '港湾来信 · 演示专辑',
        discNumber: 1,
        trackNumber: 2,
        durationMs: 25_000,
        audioSpec: { codec: 'WAV', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
      });
      // Soft-delete demo #2 into Trash to confirm Trash is ALSO purged!
      db.db.prepare('UPDATE tracks SET deleted_at = ? WHERE track_id = ?').run(new Date().toISOString(), 'old_demo_2');

      db.upsertTrack({
        trackId: 'old_demo_3',
        source: 'local',
        nativeId: 'C:\\OldPortable\\resources\\assets\\media\\山涧回声.wav',
        filePath: 'C:\\OldPortable\\resources\\assets\\media\\山涧回声.wav',
        contentFingerprint: 'old-fp-3',
        title: '山涧回声',
        artist: '未知歌手',
        album: '未知专辑',
        discNumber: 1,
        trackNumber: 3,
        durationMs: 31_000,
        audioSpec: { codec: 'WAV', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
      });

      // Seed 2 real user tracks
      db.upsertTrack({
        trackId: 'user_a',
        source: 'local',
        nativeId: realUserTrackA,
        filePath: realUserTrackA,
        contentFingerprint: 'user-fp-a',
        title: 'Midnight Jazz',
        artist: 'User Artist',
        album: 'User Album',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 180_000,
        audioSpec: { codec: 'WAV', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: true,
      });
      db.upsertTrack({
        trackId: 'user_same_name',
        source: 'local',
        nativeId: realUserSameName,
        filePath: realUserSameName,
        contentFingerprint: 'user-fp-same',
        title: '灯塔来信',
        artist: 'Aurune 原创器乐',
        album: '港湾来信 · 演示专辑',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 180_000,
        audioSpec: { codec: 'WAV', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: true,
      });

      db.setQueueTracks(['old_demo_1', 'user_a', 'old_demo_3'], 'old_demo_1', 'manual');
      db.updateSettings({
        playback: {
          ...db.getSettings().playback,
          currentTrackId: 'old_demo_1',
          positionSec: 12.5,
        },
      });
      db.recordPlayHistory('old_demo_1', 'startide', 12_000);
      db.setKv('syllable_sync_v3:old_demo_1', { schemaVersion: 3 });

      const purgedCount = db.purgeLegacyBuiltinDemoTracks(fakeBuiltinMedia);
      expect(purgedCount).toBe(3);

      // All 3 retired demos gone from both active library and Trash
      expect(db.getTrackById('old_demo_1')).toBeNull();
      expect(db.getTrackById('old_demo_2')).toBeNull();
      expect(db.getTrackById('old_demo_3')).toBeNull();
      expect(db.listDeletedTracks().length).toBe(0);

      // Real user tracks — INCLUDING the same-name existing file on disk — strictly spared!
      expect(db.getTrackById('user_a')).not.toBeNull();
      expect(db.getTrackById('user_same_name')).not.toBeNull();
      expect(db.listTracks().total).toBe(2);

      // Queue cleanly renumbered & playback pointer shifted off retired track
      const q = db.getQueueSnapshot();
      expect(q.items.map((i) => i.trackId)).toEqual(['user_a']);
      expect(q.items[0].position).toBe(0);
      const nextSettings = db.getSettings();
      expect(nextSettings.playback.currentTrackId).toBe('user_a');
      expect(nextSettings.playback.positionSec).toBe(0);

      // Zero sync tombstones polluted & cached KV purged
      const tombCount = Number(
        (db.db.prepare('SELECT COUNT(*) AS c FROM deleted_tombstones').get() as { c: number }).c
      );
      expect(tombCount).toBe(0);
      expect(db.getKv('syllable_sync_v3:old_demo_1')).toBeNull();

      // Idempotent second call
      expect(db.purgeLegacyBuiltinDemoTracks(fakeBuiltinMedia)).toBe(0);
      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('WebBridge & AndroidBridge start with 0 tracks and purge legacy IndexedDB demo tracks cleanly without tombstones', async () => {
    const webBridge = createWebBridge({ dbName: `aurune-m40-web-fresh-${Date.now()}` });
    await webBridge.getBootstrap();
    expect((await webBridge.libraryListTracks()).tracks.length).toBe(0);
    expect((await webBridge.queueGet()).items.length).toBe(0);

    const androidBridge = createAndroidBridge({
      dbName: `aurune-m40-android-fresh-${Date.now()}`,
      flavor: 'direct',
    });
    await androidBridge.getBootstrap();
    expect((await androidBridge.libraryListTracks()).tracks.length).toBe(0);
    expect((await androidBridge.queueGet()).items.length).toBe(0);

    // Upgraded IndexedDB simulation with all 3 legacy demo IDs + 1 user track
    const db = new WebDatabase(`aurune-m40-upgrade-${Date.now()}`);
    await db.init();
    const now = new Date().toISOString();
    for (const [id, name] of [
      ['demo_lighthouse_letter', '灯塔来信'],
      ['demo_dusk_route', '薄暮航线'],
      ['demo_valley_echo', '山涧回声'],
    ] as const) {
      await db.upsertTrack({
        trackId: id,
        source: 'local',
        nativeId: `demo:${name}`,
        filePath: `web-demo://${name}.wav`,
        contentFingerprint: `fp-${id}`,
        dedupeKey: `k-${id}`,
        title: name,
        artist: 'Aurune 原创器乐',
        album: 'Aurune Spatial',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 30_000,
        audioSpec: { codec: 'PCM', container: 'WAV', lossless: true },
        coverCacheKey: 'web-demo://harbor.jpg',
        lyricRef: null,
        playability: 'playable',
        isFavorite: id === 'demo_lighthouse_letter',
        addedAt: now,
      });
    }
    await db.upsertTrack({
      trackId: 'user_real_1',
      source: 'local',
      nativeId: 'user:real-1',
      filePath: 'web-blob://real-song.flac',
      contentFingerprint: 'fp-real-1',
      dedupeKey: 'k-real-1',
      title: '用户自导入无损曲',
      artist: '独立音乐人',
      album: '真实专辑',
      discNumber: 1,
      trackNumber: 1,
      durationMs: 210_000,
      audioSpec: { codec: 'FLAC', container: 'FLAC', lossless: true },
      coverCacheKey: null,
      lyricRef: null,
      playability: 'playable',
      isFavorite: true,
      addedAt: now,
    });
    await db.setQueueTracks(['demo_lighthouse_letter', 'user_real_1'], 'demo_lighthouse_letter', 'manual');
    await db.updateSettings({
      playback: {
        ...(await db.getSettings()).playback,
        currentTrackId: 'demo_lighthouse_letter',
        positionSec: 8.5,
      },
    });
    await db.recordPlayHistory('demo_lighthouse_letter', 'startide', 8_000);
    await db.setKv('syllable_sync_v3:demo_lighthouse_letter', { schemaVersion: 3 });

    const purged = await db.purgeLegacyBuiltinDemoTracks();
    expect(purged).toBe(3);
    expect(db.getAllTracksSync().map((t) => t.trackId)).toEqual(['user_real_1']);
    expect(db.getQueueSnapshotSync().items.map((q) => q.trackId)).toEqual(['user_real_1']);
    const afterSettings = await db.getSettings();
    expect(afterSettings.playback.currentTrackId).toBe('user_real_1');
    expect(afterSettings.playback.positionSec).toBe(0);
    expect(await db.getKv('syllable_sync_v3:demo_lighthouse_letter')).toBeNull();
    expect(await db.purgeLegacyBuiltinDemoTracks()).toBe(0);
  });

  it('enforces source invariants across core-service, asset sync, HomePage, and empty-library playback controls', () => {
    const coreSrc = fs.readFileSync(path.join(ROOT, 'apps/core-service/src/index.ts'), 'utf8');
    expect(coreSrc).toContain('db.purgeLegacyBuiltinDemoTracks(demoMediaDir)');
    expect(coreSrc).not.toContain('港湾来信 · 演示专辑');

    const syncSrc = fs.readFileSync(path.join(ROOT, 'apps/renderer/viteStaticAssetsSync.ts'), 'utf8');
    expect(syncSrc).toContain('fs.rmSync(demoOut, { recursive: true, force: true })');

    const homeSrc = fs.readFileSync(path.join(ROOT, 'apps/renderer/src/pages/HomePage.tsx'), 'utf8');
    expect(homeSrc).not.toContain("currentTrack.title === '灯塔来信'");
    // Home "进入 3D 空间舞台" CTA must open 3D Stage even on a clean empty library (never silently hijack to Library)
    const enterIdx = homeSrc.indexOf('const enterListening = async () =>');
    expect(enterIdx).toBeGreaterThan(0);
    const enterBlock = homeSrc.slice(enterIdx, enterIdx + 220);
    expect(enterBlock).toContain("navigate('stage')");
    expect(enterBlock).not.toContain("navigate('library')");

    const storeSrc = fs.readFileSync(path.join(ROOT, 'apps/renderer/src/stores/usePlayerStore.ts'), 'utf8');
    const seekIdx = storeSrc.indexOf('seekTo: (sec) => {');
    expect(seekIdx).toBeGreaterThan(0);
    expect(storeSrc.slice(seekIdx, seekIdx + 240)).toContain('if (!st.currentTrack) return;');
  });
});
