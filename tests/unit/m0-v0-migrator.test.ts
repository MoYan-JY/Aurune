import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseV0SessionXml } from '@meloharbor/library';
import { writeSyntheticWavFile } from '../helpers/synthetic-wav.js';

describe('M0: Lossless read-only v0 session.xml migrator', () => {
  it('migrates all v0 settings, tracks, resume position, and leaves source XML untouched', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-v0-mig-'));
    try {
      const demoWav = writeSyntheticWavFile(path.join(tmpDir, '灯塔来信.wav'), { durationSec: 0.5, baseFreqHz: 220 });
      const demoWav2 = writeSyntheticWavFile(path.join(tmpDir, '薄暮航线.wav'), { durationSec: 0.5, baseFreqHz: 260 });
      const demoVideo = path.resolve('assets/media/港湾环游.mp4');
      const xmlPath = path.join(tmpDir, 'session.xml');

      const xmlContent = `<?xml version="1.0" encoding="utf-8"?>
<session motion="1.25" wallType="video" wall="${demoVideo}" size="62" dim="0.34" nextLine="false" spark="true" view="1" time="18.42" last="${demoWav2}" mode="2" volume="0.82">
  <track>${demoWav}</track>
  <track>${demoWav2}</track>
</session>`;
      fs.writeFileSync(xmlPath, xmlContent, 'utf8');
      const statBefore = fs.statSync(xmlPath);

      const res = parseV0SessionXml(xmlPath, { fallbackDemoDir: tmpDir });
      expect(res.found).toBe(true);
      expect(res.trackPaths).toEqual([demoWav, demoWav2]);
      expect(res.lastTrackPath).toBe(demoWav2);
      expect(res.resumePositionSec).toBeCloseTo(18.42, 2);
      expect(res.settingsPatch.audio.volume).toBeCloseTo(0.82, 2);
      expect(res.settingsPatch.audio.playMode).toBe('repeat_one');
      expect(res.settingsPatch.visual.scene).toBe('startide');
      expect(res.settingsPatch.visual.backdropType).toBe('video');
      expect(res.settingsPatch.visual.backdropPath).toBe(demoVideo);
      expect(res.settingsPatch.visual.motion).toBeCloseTo(1.25, 2);
      expect(res.settingsPatch.visual.lyricSize).toBe(62);
      expect(res.settingsPatch.visual.dim).toBeCloseTo(0.34, 2);
      expect(res.settingsPatch.visual.showNextLine).toBe(false);
      expect(res.settingsPatch.visual.spark).toBe(true);

      // Strictly read-only verification
      const statAfter = fs.statSync(xmlPath);
      expect(fs.readFileSync(xmlPath, 'utf8')).toBe(xmlContent);
      expect(statAfter.mtimeMs).toBe(statBefore.mtimeMs);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('gracefully falls back to builtin_harbor when custom v0 wallpaper was moved', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-v0-missing-'));
    try {
      const fallbackWav = writeSyntheticWavFile(path.join(tmpDir, '灯塔来信.wav'), { durationSec: 0.5, baseFreqHz: 220 });
      const xmlPath = path.join(tmpDir, 'session.xml');
      fs.writeFileSync(
        xmlPath,
        `<?xml version="1.0" encoding="utf-8"?>
<session wallType="image" wall="Z:\\Moved\\snow.jpg" view="2" mode="1" volume="0.5">
  <track>C:\\Legacy\\夜航播放器\\Media\\灯塔来信.wav</track>
</session>`,
        'utf8'
      );

      const res = parseV0SessionXml(xmlPath, { fallbackDemoDir: tmpDir });
      expect(res.found).toBe(true);
      expect(res.settingsPatch.visual.scene).toBe('darkroom');
      expect(res.settingsPatch.visual.backdropType).toBe('builtin_harbor');
      expect(res.settingsPatch.visual.backdropPath).toBe('');
      expect(res.settingsPatch.audio.playMode).toBe('repeat_all');
      expect(res.trackPaths[0]).toBe(path.resolve(fallbackWav));
      expect(res.warnings.length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
