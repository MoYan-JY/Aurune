// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getBackgroundLayerMeta,
  getLyricLayerMeta,
  resolveStageModeMeta,
  type ParsedLyrics,
} from '@meloharbor/shared';
import {
  alignLyricsToVocalEnvelope,
  extractVocalEnvelopeFromPcm,
  hasVerbatimWordTimings,
} from '../../apps/renderer/src/lyrics/vocalOnsetAligner';
import { computeLineCharFloat } from '../../apps/renderer/src/stage/core/lyricTokenEngine';
import { resolveStageDpr } from '../../apps/renderer/src/stage/modes/cinema/cinemaStageShared';

/** Generates synthetic 16kHz PCM with crisp vocal-band (900Hz + 1850Hz) bursts at exact ms onset times */
function synthesizeVocalBurstsPcm(durationSec: number, burstStartMsList: number[], sampleRate = 16000): Float32Array {
  const totalSamples = Math.round(durationSec * sampleRate);
  const pcm = new Float32Array(totalSamples);
  for (const startMs of burstStartMsList) {
    const startIdx = Math.round((startMs / 1000) * sampleRate);
    const burstLen = Math.round(0.18 * sampleRate);
    for (let i = 0; i < burstLen && startIdx + i < totalSamples; i++) {
      const t = i / sampleRate;
      const env = Math.min(1, t / 0.015) * Math.exp(-t * 8.5);
      // Mix vocal formant fundamentals + consonant articulation harmonics
      pcm[startIdx + i] += env * (0.55 * Math.sin(2 * Math.PI * 820 * t) + 0.35 * Math.sin(2 * Math.PI * 1920 * t));
    }
  }
  return pcm;
}

describe('v3.1 Real-Audio Vocal-Onset Aligner & 18-Item Stage Polish Regression Suite', () => {
  it('extracts vocal-band envelopes and snaps line-timed LRC chars onto real vocal bursts while trimming leading/trailing silence', () => {
    // 4 syllables uttered at 650ms, 1300ms, 2100ms, 2700ms inside a 0..4200ms LRC line (with 650ms leading breath + 1300ms tail silence!)
    const bursts = [650, 1300, 2100, 2700];
    const pcm = synthesizeVocalBurstsPcm(4.5, bursts, 16000);
    const env = extractVocalEnvelopeFromPcm(pcm, 16000, 10);
    expect(env.rms.length).toBeGreaterThan(400);
    expect(env.onset.length).toBe(env.rms.length);

    const rawLyrics: ParsedLyrics = {
      format: 'lrc',
      offsetMs: 0,
      lines: [
        {
          startMs: 0,
          endMs: 4200,
          text: '天龙宿敌',
        },
      ],
    };

    const aligned = alignLyricsToVocalEnvelope(rawLyrics, env);
    const words = aligned.lines[0].words;
    expect(words).toBeDefined();
    expect(words!.length).toBe(4);
    expect(hasVerbatimWordTimings(aligned.lines[0])).toBe(true);

    // Leading silence trimmed: first character should start well after 400ms (near 650ms) rather than 0ms!
    expect(words![0].startMs).toBeGreaterThan(450);
    expect(words![0].startMs).toBeLessThan(850);

    // Strictly monotonic progression across all characters
    for (let i = 1; i < words!.length; i++) {
      expect(words![i].startMs).toBeGreaterThan(words![i - 1].startMs);
      expect(words![i].endMs).toBeGreaterThan(words![i].startMs);
    }

    // Trailing silence trimmed: last syllable ends well before 4200ms instrumental tail
    expect(words![3].startMs).toBeGreaterThan(2200);
    expect(words![3].endMs).toBeLessThan(3800);
  });

  it('preserves authentic verbatim YRC/QRC/TTML multi-word timings untouched', () => {
    const pcm = synthesizeVocalBurstsPcm(3.0, [500, 1000, 1500], 16000);
    const env = extractVocalEnvelopeFromPcm(pcm, 16000, 10);
    const verbatim: ParsedLyrics = {
      format: 'yrc',
      offsetMs: 0,
      lines: [
        {
          startMs: 0,
          endMs: 2500,
          text: '风起云涌',
          words: [
            { text: '风', startMs: 120, endMs: 520 },
            { text: '起', startMs: 520, endMs: 1120 },
            { text: '云', startMs: 1120, endMs: 1820 },
            { text: '涌', startMs: 1820, endMs: 2400 },
          ],
        },
      ],
    };
    const aligned = alignLyricsToVocalEnvelope(verbatim, env);
    expect(aligned.lines[0].words).toEqual(verbatim.lines[0].words);
  });

  it('computeLineCharFloat tracks exact word boundaries instead of linear line interpolation', () => {
    const line = {
      startMs: 0,
      endMs: 4000,
      text: '今生难还',
      words: [
        { text: '今', startMs: 800, endMs: 1200 },
        { text: '生', startMs: 1200, endMs: 2600 },
        { text: '难', startMs: 2600, endMs: 3000 },
        { text: '还', startMs: 3000, endMs: 3500 },
      ],
    };
    // Before first vocal syllable at 400ms -> still 0 (not 0.4 linearly!)
    expect(computeLineCharFloat(line, 400)).toBe(0);
    // Mid-way through first syllable at 1000ms -> 0.5
    expect(computeLineCharFloat(line, 1000)).toBeCloseTo(0.5, 2);
    // Mid-way through held second syllable at 1900ms -> 1.5
    expect(computeLineCharFloat(line, 1900)).toBeCloseTo(1.5, 2);
    // Right at start of 4th syllable at 3000ms -> 3.0
    expect(computeLineCharFloat(line, 3000)).toBeCloseTo(3.0, 2);
  });

  it('verifies UI light-surface contrast flags, wider StageControlDock, active quality badge, Victoria Harbour, Mist Window cursive strokes, Risograph bug fix & GPU DPR caps', () => {
    // 1. Light-surface metadata on bg_ink_smoke & lyric_ukiyoe_screen
    expect(getBackgroundLayerMeta('bg_ink_smoke').lightSurface).toBe(true);
    expect(getLyricLayerMeta('lyric_ukiyoe_screen').lightSurface).toBe(true);
    expect(resolveStageModeMeta('kowloon_diorama').name).toBe('维港夜影');

    // 2. Wider StageControlDock & high-contrast quality card pill
    const dockSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/components/StageControlDock.tsx'),
      'utf8'
    );
    expect(dockSrc).toContain('width: 344');
    expect(dockSrc).toContain('isLightDockSurface');

    const sceneSrc = readModularSource(process.cwd(), 'apps/renderer/src/components/ScenePanel.tsx');
    expect(sceneSrc).toContain('✓ 当前');

    // 3. Victoria Harbour replaces Kowloon Walled City
    const harbourSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/KowloonDioramaMode.tsx'),
      'utf8'
    );
    expect(harbourSrc).toContain('VICTORIA HARBOUR');
    expect(harbourSrc).not.toContain('九龍城寨');

    // 4. MistWindowInk uses handwritten cursive script & stroke-by-stroke fog clearing
    const mistSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/MistWindowInkMode.tsx'),
      'utf8'
    );
    expect(mistSrc).toContain('HANDWRITTEN_FONT_STACK');
    expect(mistSrc).toContain('getCalligraphicGlyphStrokes');
    expect(mistSrc).toContain('destination-out');

    // 5. RisographZine no longer jumps back to heroToken (first word) at end of line
    const risoSrc = readFileSync(
      resolve(process.cwd(), 'apps/renderer/src/stage/modes/cinema/RisographZineMode.tsx'),
      'utf8'
    );
    expect(risoSrc).not.toContain('isHardCutCloseup');
    expect(risoSrc).toContain('lyricState.charStates');

    // 6. GPU DPR bounds stay strictly <= 1.5
    expect(resolveStageDpr('eco', 'live')).toBeLessThanOrEqual(1);
    expect(resolveStageDpr('balanced', 'live')).toBeLessThanOrEqual(1.25);
    expect(resolveStageDpr('ultra', 'live')).toBeLessThanOrEqual(1.5);
  });
});
