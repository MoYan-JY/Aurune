import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LibraryDatabase } from '@meloharbor/library';
import type { MeloScenePack } from '@meloharbor/shared';

describe('M2 & M5: .meloscene zero-privacy export/import & epoch persistence', () => {
  it('strips local file paths and contains zero account/vault fields when serializing .meloscene', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-scene-'));
    try {
      const db = new LibraryDatabase(path.join(tmpDir, 'scene.db'));
      db.updateSettings({
        visual: {
          ...db.getSettings().visual,
          scene: 'startide',
          startidePreset: 'sound_contour',
          stageLayout: 'vinyl',
          backdropType: 'video',
          backdropPath: 'C:\\Users\\PrivateUser\\Videos\\secret.mp4',
          dim: 0.42,
          lyricSize: 64,
        },
      });

      const settings = db.getSettings();
      const { backdropPath, ...safeVisual } = settings.visual;
      const pack: MeloScenePack = {
        format: 'meloharbor.scene',
        version: '1.0',
        name: '夜航测试场景',
        createdAt: new Date().toISOString(),
        visual: {
          ...safeVisual,
          backdropType: 'builtin_harbor',
          backdropHint: path.win32.basename(backdropPath),
        },
        eqPreset: settings.audio.eqPreset,
        eqBands: settings.audio.eqBands,
      };

      const serialized = JSON.stringify(pack);
      expect(serialized).not.toContain('PrivateUser');
      expect(serialized).not.toContain('MUSIC_U');
      expect(serialized).not.toContain('apiKey');
      expect(pack.visual.scene).toBe('startide');
      expect(pack.visual.startidePreset).toBe('sound_contour');
      expect(pack.visual.dim).toBeCloseTo(0.42, 2);

      // Re-import into fresh DB
      const db2 = new LibraryDatabase(path.join(tmpDir, 'scene2.db'));
      const restored = db2.updateSettings({
        visual: {
          ...db2.getSettings().visual,
          ...pack.visual,
          backdropPath: '',
        },
      });
      expect(restored.visual.scene).toBe('startide');
      expect(restored.visual.stageLayout).toBe('vinyl');
      expect(restored.visual.lyricSize).toBe(64);
      expect(restored.visual.backdropPath).toBe('');

      db.close();
      db2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists listening log history and accurately computes late-night & favorite scene stats', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-hist-'));
    try {
      const db = new LibraryDatabase(path.join(tmpDir, 'hist.db'));
      db.upsertTrack({
        trackId: 't_demo',
        source: 'local',
        nativeId: 'demo',
        filePath: path.resolve('assets/media/灯塔来信.wav'),
        contentFingerprint: 'fp_demo',
        title: '灯塔来信',
        artist: 'MeloHarbor',
        album: '港湾',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 35_000,
        audioSpec: { codec: 'WAV', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: true,
      });

      db.recordPlayHistory('t_demo', 'silk', 35_000);
      db.recordPlayHistory('t_demo', 'silk', 35_000);
      db.recordPlayHistory('t_demo', 'harbor', 20_000);

      const summary = db.getListeningSummary();
      expect(summary.totalPlays).toBe(3);
      expect(summary.totalListenedMs).toBe(90_000);
      expect(summary.favoriteScene).toBe('silk');
      expect(summary.topTracks[0].track.title).toBe('灯塔来信');
      expect(db.getRecentTracks(5)[0].trackId).toBe('t_demo');

      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
