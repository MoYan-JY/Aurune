import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LibraryDatabase,
  LibraryScanner,
  LibrarySearchIndex,
  autoParseLyrics,
  relocateMissingTracks,
  scanWallpaperEngineProjects,
} from '@meloharbor/library';
import { writeSyntheticWavFile } from '../helpers/synthetic-wav.js';

function seedSyntheticTestWavs(dir: string): void {
  writeSyntheticWavFile(path.join(dir, '灯塔来信.wav'), { durationSec: 1.0, baseFreqHz: 220 });
  writeSyntheticWavFile(path.join(dir, '薄暮航线.wav'), { durationSec: 1.2, baseFreqHz: 277 });
  writeSyntheticWavFile(path.join(dir, '山涧回声.wav'), { durationSec: 1.4, baseFreqHz: 330 });
}

describe('M1: SQLite WAL Library Decoupling, Multi-Playlist, Fingerprint Relocation & Lyrics 2.0', () => {
  it('verifies SQLite WAL mode, 3-track library/queue decoupling, and multi-playlist playback', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-m1-lib-'));
    try {
      const demoDir = path.join(tmpDir, 'music');
      seedSyntheticTestWavs(demoDir);

      const db = new LibraryDatabase(path.join(tmpDir, 'library.db'));
      expect(db.getJournalMode()).toBe('wal');

      const scanner = new LibraryScanner(db, path.join(tmpDir, 'covers'));
      const imported = await scanner.importPaths([demoDir]);
      expect(imported.added).toBe(3);
      expect(db.listTracks().total).toBe(3);

      const [t1, t2, t3] = db.listTracks().tracks;
      // Add same track to 2 distinct custom playlists
      const plA = db.createPlaylist({ name: '深夜港湾' });
      const plB = db.createPlaylist({ name: '晨曦航线' });
      db.addTracksToPlaylist(plA.playlistId, [t1.trackId, t2.trackId]);
      db.addTracksToPlaylist(plB.playlistId, [t1.trackId, t3.trackId]);

      // Populate playback queue and then CLEAR it
      db.setQueueTracks([t1.trackId, t2.trackId, t3.trackId], t1.trackId, 'manual');
      expect(db.getQueueSnapshot().items.length).toBe(3);

      const cleared = db.clearQueue();
      expect(cleared.items.length).toBe(0);

      // Hard M1 gate: all 3 tracks STILL exist in library AND both playlists still hold playable track 1
      expect(db.listTracks().total).toBe(3);
      const tracksA = db.getPlaylistTracks(plA.playlistId);
      const tracksB = db.getPlaylistTracks(plB.playlistId);
      expect(tracksA.map((x) => x.trackId)).toContain(t1.trackId);
      expect(tracksB.map((x) => x.trackId)).toContain(t1.trackId);
      expect(tracksA.find((x) => x.trackId === t1.trackId)?.playability).toBe('playable');
      expect(tracksB.find((x) => x.trackId === t1.trackId)?.playability).toBe('playable');

      // Pinyin & initials search
      const idx = new LibrarySearchIndex();
      const all = db.listTracks().tracks;
      idx.indexTracks(all);
      const hitsInitial = idx.filter(all, 'sjhs');
      expect(hitsInitial.map((t) => t.title)).toEqual(['山涧回声']);
      const hitsFull = idx.filter(all, 'dengtalaixin');
      expect(hitsFull.map((t) => t.title)).toEqual(['灯塔来信']);

      // Re-scanning same folder creates ZERO duplicates
      const rescan = await scanner.importPaths([demoDir]);
      expect(rescan.added).toBe(0);
      expect(db.listTracks().total).toBe(3);

      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('relocates 3 moved files via contentFingerprint with 100% playlist & favorite retention', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-m1-move-'));
    const dirA = path.join(tmpDir, 'folder-A');
    const dirB = path.join(tmpDir, 'folder-B');
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });

    try {
      seedSyntheticTestWavs(dirA);

      const db = new LibraryDatabase(path.join(tmpDir, 'reloc.db'));
      const scanner = new LibraryScanner(db, path.join(tmpDir, 'covers'));
      await scanner.importPaths([dirA]);
      const tracks = db.listTracks().tracks;
      expect(tracks.length).toBe(3);

      db.toggleFavorite(tracks[0].trackId);
      const pl1 = db.createPlaylist({ name: '歌单甲' });
      const pl2 = db.createPlaylist({ name: '歌单乙' });
      db.addTracksToPlaylist(pl1.playlistId, tracks.map((t) => t.trackId));
      db.addTracksToPlaylist(pl2.playlistId, [tracks[0].trackId, tracks[2].trackId]);

      // Move all 3 files (and even rename one!) from folder-A -> folder-B
      fs.renameSync(path.join(dirA, '灯塔来信.wav'), path.join(dirB, '01-灯塔来信-moved.wav'));
      fs.renameSync(path.join(dirA, '薄暮航线.wav'), path.join(dirB, '薄暮航线.wav'));
      fs.renameSync(path.join(dirA, '山涧回声.wav'), path.join(dirB, '山涧回声.wav'));

      const statusCheck = db.refreshLocalMissingStatuses();
      expect(statusCheck.missingCount).toBe(3);
      expect(db.getTrackById(tracks[0].trackId)?.playability).toBe('missing_file');
      expect(db.getTrackById(tracks[0].trackId)?.isFavorite).toBe(true);

      // Batch relocate using folder-B
      const report = relocateMissingTracks(db, dirB);
      expect(report.matched).toBe(3);
      expect(report.remainingMissing).toBe(0);

      // Verify 100% restoration with preserved IDs, favorites, and both playlists
      const relocated0 = db.getTrackById(tracks[0].trackId)!;
      expect(relocated0.playability).toBe('playable');
      expect(relocated0.isFavorite).toBe(true);
      expect(relocated0.filePath?.toLowerCase()).toContain('folder-b');
      expect(db.getPlaylistTracks(pl1.playlistId).length).toBe(3);
      expect(db.getPlaylistTracks(pl2.playlistId).length).toBe(2);

      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('parses LRC bilingual/romaji + YRC/KRC/QRC word-by-word lyrics and safely filters Wallpaper Engine projects', () => {
    const lrc = autoParseLyrics(
      `[offset:200]\n[00:01.00]海风吹过港湾\n[00:01.00]Sea breeze over the harbor\n[00:05.50]灯塔仍亮着`,
      { romajiRaw: '[00:01.00]Hai feng chui guo gang wan' }
    );
    expect(lrc.offsetMs).toBe(200);
    expect(lrc.lines.length).toBe(2);
    expect(lrc.lines[0].translation).toBe('Sea breeze over the harbor');
    expect(lrc.lines[0].romaji).toBe('Hai feng chui guo gang wan');

    // Bare speaker cues (e.g. "Garyu：", "Val:") must NOT swallow the actual Chinese lyric into a tiny translation!
    const duetLrc = autoParseLyrics(
      `[02:37.00]这花开吗\n[02:39.00]Garyu：\n[02:39.00]破碎婚姻里出身逼出佢嘅硬净\n[02:43.00]Val:\n[02:44.00]志明嘅世界永远好动带着可爱\n[02:48.00]成长会进化吗\n[02:48.00]也信念自由`
    );
    expect(duetLrc.lines.map((l) => l.text)).toEqual([
      '这花开吗',
      '破碎婚姻里出身逼出佢嘅硬净',
      '志明嘅世界永远好动带着可爱',
      '成长会进化吗  也信念自由',
    ]);
    expect(duetLrc.lines.every((l) => !l.translation)).toBe(true);

    const yrc = autoParseLyrics('[1000,3000](1000,1000,0)港湾(2000,2000,0)灯塔');
    expect(yrc.format).toBe('yrc');
    expect(yrc.lines[0].words?.length).toBe(2);
    expect(yrc.lines[0].text).toBe('港湾灯塔');

    const krc = autoParseLyrics('[2000,2500]<0,500,0>夜航<500,800,0>星潮');
    expect(krc.format).toBe('krc');
    expect(krc.lines[0].words?.[1].startMs).toBe(2500);

    const qrc = autoParseLyrics('[3000,2000]微风(3000,1000)拂面(4000,1000)');
    expect(qrc.format).toBe('qrc');
    expect(qrc.lines[0].words?.length).toBe(2);

    // Safe Wallpaper Engine directory filter
    const tmpWe = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-we-'));
    try {
      fs.mkdirSync(path.join(tmpWe, '101'));
      fs.writeFileSync(path.join(tmpWe, '101', 'loop.mp4'), Buffer.from('fake-mp4'));
      fs.writeFileSync(
        path.join(tmpWe, '101', 'project.json'),
        JSON.stringify({ title: 'Snow Harbor 4K', type: 'video', file: 'loop.mp4', tags: ['Nature'] })
      );

      fs.mkdirSync(path.join(tmpWe, '102'));
      fs.writeFileSync(path.join(tmpWe, '102', 'index.html'), '<html></html>');
      fs.writeFileSync(
        path.join(tmpWe, '102', 'project.json'),
        JSON.stringify({ title: 'Unsafe Web Hook', type: 'web', file: 'index.html' })
      );

      const scan = scanWallpaperEngineProjects(tmpWe);
      expect(scan.items.length).toBe(1);
      expect(scan.items[0].title).toBe('Snow Harbor 4K');
      expect(scan.items[0].type).toBe('video');
    } finally {
      fs.rmSync(tmpWe, { recursive: true, force: true });
    }
  });
});
