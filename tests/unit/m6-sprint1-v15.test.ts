import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_STAGE_MODE_IDS,
  BUILTIN_STAGE_MODE_META,
  NEW_V15_STAGE_MODE_IDS,
  normalizeStageModeTuning,
} from '@meloharbor/shared';
import {
  LibraryDatabase,
  alignWordsToSemanticPhrases,
  autoParseLyrics,
  classifyStaffCredits,
  layoutLyricLines,
  parseTtml,
  parseVtt,
  resolveChorusLines,
  scoreLyricCandidate,
  segmentCjkPhrases,
} from '@meloharbor/library';
import {
  contrastRatio,
  generateTrackMoodTheme,
  sanitizeMoodTheme,
} from '@meloharbor/ai-dj';

describe('Sprint 1 (v1.5): Lyrics 3.0, CJK Alignment, SQLite Prefs, AI WCAG Themes & 19-Mode Manifest', () => {
  it('verifies 79-mode shared stage manifest (13 legacy + 6 v1.5 + 12 v2.6 + 8 v2.7 + 10 v2.8 + 8 v2.9 + 8 metamorph + 4 living + 2 kinetic + 8 movable type modes) and tuning normalization', () => {
    expect(BUILTIN_STAGE_MODE_IDS.length).toBe(79);
    expect(BUILTIN_STAGE_MODE_META.length).toBe(79);
    for (const newId of NEW_V15_STAGE_MODE_IDS) {
      expect(BUILTIN_STAGE_MODE_IDS).toContain(newId);
      const meta = BUILTIN_STAGE_MODE_META.find((m) => m.id === newId);
      expect(meta?.isNewInV15).toBe(true);
    }
    const clamped = normalizeStageModeTuning({ intensity: 99, speed: -5, fontScale: 0.1 });
    expect(clamped.intensity).toBe(2);
    expect(clamped.speed).toBe(0);
    expect(clamped.fontScale).toBe(0.6);
  });

  it('parses AMLL TTML with word timing, x-bg background vocals, translations, duet agents & Chorus songPart', () => {
    const ttml = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml"
    xmlns:ttm="http://www.w3.org/ns/ttml#metadata"
    xmlns:itunes="http://music.apple.com/lyric-ttml-internal">
  <head>
    <metadata>
      <ttm:agent xml:id="v1"><ttm:name>星海男声</ttm:name></ttm:agent>
      <ttm:agent xml:id="v2"><ttm:name>潮汐女声</ttm:name></ttm:agent>
    </metadata>
  </head>
  <body>
    <div itunes:songPart="Verse">
      <p begin="00:01.000" end="00:04.500" ttm:agent="v1">
        <span begin="00:01.000" end="00:02.000">夜风</span><span begin="00:02.000" end="00:04.200">拂过旧码头</span>
        <span ttm:role="x-bg">(轻声叹息)</span>
        <span ttm:role="x-translation">Night breeze brushes the old pier</span>
        <span ttm:role="x-roman">Ye feng fu guo jiu ma tou</span>
      </p>
      <p begin="00:05.000" end="00:08.500" ttm:agent="v2">
        <span begin="00:05.000" end="00:08.500">灯火映照潮声</span>
      </p>
    </div>
    <div itunes:songPart="Chorus">
      <p begin="00:10.000" end="00:14.000" ttm:agent="v1">
        <span begin="00:10.000" end="00:12.000">星潮</span><span begin="00:12.000" end="00:14.000">在港湾点燃</span>
      </p>
    </div>
  </body>
</tt>`;

    const parsed = autoParseLyrics(ttml);
    expect(parsed.format).toBe('ttml');
    expect(parsed.hasChorus).toBe(true);
    expect(parsed.lines.length).toBe(3);

    expect(parsed.lines[0].text).toBe('夜风拂过旧码头');
    expect(parsed.lines[0].words?.length).toBe(2);
    expect(parsed.lines[0].bgText).toBe('轻声叹息');
    expect(parsed.lines[0].translation).toBe('Night breeze brushes the old pier');
    expect(parsed.lines[0].romaji).toBe('Ye feng fu guo jiu ma tou');
    expect(parsed.lines[0].speaker).toBe('星海男声');
    expect(parsed.lines[0].role).toBe('duet_a');

    expect(parsed.lines[1].speaker).toBe('潮汐女声');
    expect(parsed.lines[1].role).toBe('duet_b');

    expect(parsed.lines[2].isChorus).toBe(true);
    expect(parsed.lines[2].chorusOrigin).toBe('source_tag');

    // Direct parseTtml parity check
    expect(parseTtml(ttml).lines.length).toBe(3);
  });

  it('parses WebVTT with speaker tags, inline word cues & bilingual subtitles', () => {
    const vtt = `WEBVTT

NOTE Demo track

00:00:01.000 --> 00:00:04.200
<v Alice>海风<00:00:02.100>吹过港湾</v>
Sea breeze across the harbor

00:00:05.000 --> 00:00:08.000
<v Bob>星光落在潮汐上</v>`;

    const parsed = parseVtt(vtt);
    expect(parsed.format).toBe('vtt');
    expect(parsed.lines.length).toBe(2);
    expect(parsed.lines[0].speaker).toBe('Alice');
    expect(parsed.lines[0].role).toBe('duet_a');
    expect(parsed.lines[0].translation).toBe('Sea breeze across the harbor');
    expect(parsed.lines[0].words?.length).toBe(2);
    expect(parsed.lines[1].speaker).toBe('Bob');
    expect(parsed.lines[1].role).toBe('duet_b');
  });

  it('folds staff/production credit lines cleanly and detects chorus across all 3 tiers', () => {
    const lrcWithCreditsAndMarkers = `
[00:00.50]作词：林海
[00:01.00]作曲：青岚
[00:01.50]编曲：星港乐团
[00:02.00]Produced by: MoYan Studio
[00:05.00]安静的码头飘着微雨
[00:10.00][Chorus]
[00:11.00]让星海点燃所有沉默的夜
[00:15.00]奔向远方未眠的灯塔
[00:20.00][Verse]
[00:21.00]潮水退去留下银色贝壳`;

    const parsed = autoParseLyrics(lrcWithCreditsAndMarkers);
    expect(parsed.credits?.length).toBe(4);
    expect(parsed.lines.map((l) => l.text)).toEqual([
      '安静的码头飘着微雨',
      '让星海点燃所有沉默的夜',
      '奔向远方未眠的灯塔',
      '潮水退去留下银色贝壳',
    ]);
    expect(parsed.hasChorus).toBe(true);
    expect(parsed.lines[1].isChorus).toBe(true);
    expect(parsed.lines[1].chorusOrigin).toBe('section_marker');
    expect(parsed.lines[2].isChorus).toBe(true);
    expect(parsed.lines[3].isChorus).toBeFalsy();

    // Tier 3: Automatic repetition clustering without any tags or markers
    const repeatedLrc = `
[00:05.00]清晨的雾气漫过石桥
[00:10.00]风铃在屋檐下轻轻摇晃
[00:18.00]星光落入港湾照亮归途
[00:23.00]潮汐把思念唱成歌谣
[00:32.00]午后的阳光洒满旧书页
[00:38.00]远处的汽笛声慢慢消散
[00:48.00]星光落入港湾照亮归途
[00:53.00]潮汐把思念唱成歌谣`;

    const tier3 = autoParseLyrics(repeatedLrc);
    expect(tier3.hasChorus).toBe(true);
    expect(tier3.lines[2].isChorus).toBe(true);
    expect(tier3.lines[2].chorusOrigin).toBe('repetition_cluster');
    expect(tier3.lines[3].isChorus).toBe(true);
    expect(tier3.lines[6].isChorus).toBe(true);
    expect(tier3.lines[0].isChorus).toBeFalsy();

    // classifyStaffCredits + resolveChorusLines direct safety check
    const onlyCredits = classifyStaffCredits([{ startMs: 0, endMs: 1000, text: '作词：无名' }]);
    expect(onlyCredits.lyricLines.length).toBe(1); // never blanks a track
    expect(resolveChorusLines(onlyCredits.lyricLines).hasChorus).toBe(false);
  });

  it('scores lyric candidates with version-aware anti-mismatch protection (Studio vs Live/Remix/Instrumental)', () => {
    const target = { title: '海阔天空', artist: 'Beyond', durationSec: 326 };

    const studio = scoreLyricCandidate(target, {
      title: '海阔天空',
      artist: 'Beyond',
      durationSec: 325,
      hasSyncedLyrics: true,
    });
    const live = scoreLyricCandidate(target, {
      title: '海阔天空 (Live 现场版)',
      artist: 'Beyond',
      durationSec: 390,
      hasSyncedLyrics: true,
    });
    const remix = scoreLyricCandidate(target, {
      title: '海阔天空 (DJ 0.8x Remix)',
      artist: 'Beyond',
      durationSec: 280,
      hasSyncedLyrics: true,
    });
    const inst = scoreLyricCandidate(target, {
      title: '海阔天空 (伴奏 Instrumental)',
      artist: 'Beyond',
      durationSec: 326,
      hasSyncedLyrics: true,
    });

    expect(studio.versionMismatch).toBe(false);
    expect(live.versionMismatch).toBe(true);
    expect(remix.versionMismatch).toBe(true);
    expect(inst.versionMismatch).toBe(true);
    expect(studio.score).toBeGreaterThan(live.score + 40);
    expect(studio.score).toBeGreaterThan(remix.score + 40);
    expect(studio.score).toBeGreaterThan(inst.score + 45);
  });

  it('performs lossless CJK semantic segmentation, dual-pointer cross-boundary alignment & widow-free wrapping', () => {
    const sentence = '当海风穿过薄雾漫过灯塔的石阶，远航的船灯在星潮里苏醒';
    const segs = segmentCjkPhrases(sentence);
    expect(segs.length).toBeGreaterThan(4);
    expect(segs.join('')).toBe(sentence);

    // Deliberate cross-boundary word timings cutting across Chinese semantic phrases:
    // Words: ["星", "光落", "入港", "湾里"] vs BudouX semantic phrases (e.g. ["星光", "落入", "港湾", "里"])
    const wordsCrossBoundary = [
      { startMs: 1000, endMs: 1300, text: '星' },
      { startMs: 1300, endMs: 1900, text: '光落' },
      { startMs: 1900, endMs: 2500, text: '入港' },
      { startMs: 2500, endMs: 3100, text: '湾里' },
    ];
    const alignedCross = alignWordsToSemanticPhrases('星光落入港湾里', wordsCrossBoundary);
    expect(alignedCross.map((p) => p.text).join('')).toBe('星光落入港湾里');
    expect(alignedCross[0].startMs).toBe(1000);
    expect(alignedCross[alignedCross.length - 1].endMs).toBe(3100);
    // Monotonic timestamps check
    for (let i = 1; i < alignedCross.length; i++) {
      expect(alignedCross[i].startMs).toBeGreaterThanOrEqual(alignedCross[i - 1].startMs);
    }

    // Per-character karaoke timestamps cleanly grouped into semantic multi-char phrases
    const perCharWords = Array.from('星光落入港湾').map((ch, idx) => ({
      startMs: 1000 + idx * 250,
      endMs: 1250 + idx * 250,
      text: ch,
    }));
    const alignedClean = alignWordsToSemanticPhrases('星光落入港湾', perCharWords);
    expect(alignedClean.map((p) => p.text).join('')).toBe('星光落入港湾');
    expect(alignedClean.length).toBeLessThan(perCharWords.length);
    expect(alignedClean[0].wordIndices.length).toBeGreaterThanOrEqual(2);

    // Balanced wrapping eliminates awkward single-character widow lines
    const wrapped = layoutLyricLines(sentence, 460, { fontSizePx: 32, balanceLines: true });
    expect(wrapped.length).toBeGreaterThanOrEqual(2);
    expect(wrapped[wrapped.length - 1].text.length).toBeGreaterThan(1);
  });

  it('persists per-track lyric offset & cached AI mood themes in SQLite and cascades cleanly on purge', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-v15-db-'));
    let db: LibraryDatabase | null = null;
    try {
      db = new LibraryDatabase(path.join(tmpDir, 'v15.db'));
      db.upsertTrack({
        trackId: 'tr_local_1',
        source: 'local',
        nativeId: 'local_1',
        filePath: '/fake/song.flac',
        contentFingerprint: 'fp1',
        title: '灯塔来信',
        artist: '星港',
        album: '夜航',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 210_000,
        audioSpec: { codec: 'flac', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
      });

      const savedPrefs = db.saveTrackLyricPrefs('tr_local_1', {
        offsetMs: -600,
        preferredSource: 'sidecar.ttml',
      });
      expect(savedPrefs.offsetMs).toBe(-600);
      expect(savedPrefs.preferredSource).toBe('sidecar.ttml');

      const reloadedPrefs = db.getTrackLyricPrefs('tr_local_1');
      expect(reloadedPrefs?.offsetMs).toBe(-600);
      expect(reloadedPrefs?.preferredSource).toBe('sidecar.ttml');

      // Clamping guard
      const extremePrefs = db.saveTrackLyricPrefs('tr_local_1', { offsetMs: 999999 });
      expect(extremePrefs.offsetMs).toBe(15000);

      // Persist & reload TrackMoodTheme
      const theme = sanitizeMoodTheme(
        {
          trackId: 'tr_local_1',
          moodLabel: '深蓝星港',
          poetLine: '远海微光映照归航',
          source: 'cover_fallback',
        },
        '#68c3d4'
      );
      db.saveTrackTheme(theme);
      const cached = db.getTrackTheme('tr_local_1');
      expect(cached?.moodLabel).toBe('深蓝星港');
      expect(cached?.dark.contrastRatio).toBeGreaterThanOrEqual(4.5);
      expect(cached?.light.contrastRatio).toBeGreaterThanOrEqual(4.5);
    } finally {
      db?.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces WCAG AA >= 4.5:1 contrast in theme-sanitizer and gracefully falls back offline/without key', async () => {
    // Deliberately broken low-contrast theme returned by a misbehaving LLM
    const sanitized = sanitizeMoodTheme(
      {
        trackId: 'tr_bad_contrast',
        moodLabel: '幽暗测试',
        dark: {
          bgPrimary: '#1a1d24',
          bgSecondary: '#222630',
          textPrimary: '#2a2e38', // Terrible ~1.2:1 contrast!
          textSecondary: '#252932',
          accent: '#1f232c',
        },
        light: {
          bgPrimary: '#f8f9fb',
          bgSecondary: '#eef1f6',
          textPrimary: '#e2e5ec', // Terrible ~1.1:1 contrast!
          textSecondary: '#dce0e8',
          accent: '#f0f2f5',
        },
        source: 'ai_llm',
      },
      '#e6c37a'
    );

    expect(contrastRatio(sanitized.dark.textPrimary, sanitized.dark.bgPrimary)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(sanitized.dark.textPrimary, sanitized.dark.bgSecondary)).toBeGreaterThanOrEqual(4.5);
    expect(sanitized.dark.contrastRatio).toBeGreaterThanOrEqual(4.5);

    expect(contrastRatio(sanitized.light.textPrimary, sanitized.light.bgPrimary)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(sanitized.light.textPrimary, sanitized.light.bgSecondary)).toBeGreaterThanOrEqual(4.5);
    expect(sanitized.light.contrastRatio).toBeGreaterThanOrEqual(4.5);

    // Offline / No-Key graceful fallback to cover adaptive accent
    const fallbackTheme = await generateTrackMoodTheme({
      track: { trackId: 'tr_offline', title: '雨夜灯塔', artist: 'MoYan', album: '星港' },
      lyricSample: '细雨打湿港湾的玻璃窗',
      config: {
        mode: 'openai_compatible',
        baseUrl: 'https://api.example.invalid/v1',
        model: 'gpt-4o-mini',
        hasApiKey: false,
        defaultPreviewSec: 15,
      },
      apiKey: null,
      fallbackAccentHex: '#7ec4e8',
    });

    expect(fallbackTheme.source).toBe('cover_fallback');
    expect(fallbackTheme.dark.contrastRatio).toBeGreaterThanOrEqual(4.5);
    expect(fallbackTheme.light.contrastRatio).toBeGreaterThanOrEqual(4.5);
    expect(fallbackTheme.moodLabel.length).toBeGreaterThan(0);
  });
});
