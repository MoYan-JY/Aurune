// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TRUE_SYNC_ALIGNER_VERSION,
  TRUE_SYNC_CACHE_PREFIX,
  computeEffectiveLyricMs,
  computeEffectiveLyricOffsetMs,
  lyricMsToAudioPosSec,
  type ParsedLyrics,
} from '@meloharbor/shared';
import {
  detectCoarseVerbatimWords,
  parseKrc,
  parseTtml,
  parseYrc,
  syllabifyEnglishWord,
  syllabifyLine,
} from '@meloharbor/library';
import { fetchAmllTtmlLyricsForTrack } from '@meloharbor/providers';
import { buildCharTimelineWithMeta, evaluateCanonicalLine } from '../../apps/renderer/src/stage/core/lyricTokenEngine';
import {
  buildActualCalibrationEnvelope,
  buildExpectedVocalEnvelopeFromLyrics,
  estimateMasterOffsetByNcc,
} from '../../apps/renderer/src/lyrics/masterOffsetCalibrator';
import {
  alignLyricsToVocalEnvelope,
  downsamplePcmAntiAliased,
  extractVocalEnvelopeFromPcm,
  refineCoarseVerbatimWords,
} from '../../apps/renderer/src/lyrics/vocalOnsetAligner';
import { runLineCorridorCtcViterbi, syllableToPhonemes } from '../../apps/core-service/src/ctc-aligner';
import { PlaybackClock } from '../../apps/renderer/src/audio/playbackClock';

const REPO_ROOT = path.resolve(__dirname, '../..');

/**
 * Deterministic biquad bandpass resonator for synthesizing authentic vocal vowel formants
 * (e.g. /a/ F1=730 F2=1090, /i/ F1=270 F2=2290, /u/ F1=300 F2=870, /e/ F1=530 F2=1840)
 * with ZERO RMS energy dip across legato vowel transitions!
 */
function applyFormantResonator(
  signal: Float32Array,
  sampleRate: number,
  fc: number,
  q: number
): Float32Array {
  const out = new Float32Array(signal.length);
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const cosW0 = Math.cos(w0);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const b1 = 0;
  const b2 = -alpha / a0;
  const a1 = (-2 * cosW0) / a0;
  const a2 = (1 - alpha) / a0;
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < signal.length; i++) {
    const x = signal[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    out[i] = y;
  }
  return out;
}

/**
 * Synthesizes a constant-amplitude harmonic vocal phrase with distinct vowel formants & pitch steps
 * (ZERO RMS dip between syllables!) plus loud off-beat broadband snare hits (1.8-6.8kHz).
 */
function synthesizeLegatoVocalWithSnares(params: {
  sampleRate: number;
  durationSec: number;
  syllables: Array<{ startMs: number; endMs: number; f0Hz: number; f1Hz: number; f2Hz: number }>;
  snareHitsMs: number[];
}): Float32Array {
  const { sampleRate, durationSec, syllables, snareHitsMs } = params;
  const totalSamples = Math.round(sampleRate * durationSec);
  const pcm = new Float32Array(totalSamples);

  // 1. Harmonic vocal source filtered through each syllable's vowel formants (F1 + F2) with constant RMS!
  for (const syl of syllables) {
    const s0 = Math.max(0, Math.round((syl.startMs / 1000) * sampleRate));
    const s1 = Math.min(totalSamples, Math.round((syl.endMs / 1000) * sampleRate));
    const len = s1 - s0;
    if (len < 16) continue;

    const rawHarm = new Float32Array(len);
    const maxHarm = Math.min(18, Math.floor((sampleRate * 0.42) / syl.f0Hz));
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      let val = 0;
      for (let h = 1; h <= maxHarm; h++) {
        val += Math.sin(2 * Math.PI * syl.f0Hz * h * t) / Math.pow(h, 0.72);
      }
      rawHarm[i] = val;
    }

    const r1 = applyFormantResonator(rawHarm, sampleRate, syl.f1Hz, 4.5);
    const r2 = applyFormantResonator(rawHarm, sampleRate, syl.f2Hz, 5.5);

    // Normalize every syllable segment to IDENTICAL RMS so legato transitions have ZERO energy valley!
    const mixed = new Float32Array(len);
    let sumSq = 0;
    for (let i = 0; i < len; i++) {
      const v = r1[i] * 0.65 + r2[i] * 0.55 + rawHarm[i] * 0.08;
      mixed[i] = v;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / len) || 1;
    const targetRms = 0.28;
    const xfade = Math.min(Math.round(sampleRate * 0.008), Math.floor(len / 4));
    for (let i = 0; i < len; i++) {
      let win = 1;
      if (i < xfade) win = i / xfade;
      else if (i >= len - xfade) win = (len - 1 - i) / xfade;
      pcm[s0 + i] += (mixed[i] / rms) * targetRms * win;
    }
  }

  // 2. Inject heavy broadband snare hits (1.8-6.8kHz transient bursts) OFF-BEAT between syllables
  let seed = 0x51a7c0de;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  const snareLen = Math.round(sampleRate * 0.035);
  for (const hitMs of snareHitsMs) {
    const start = Math.round((hitMs / 1000) * sampleRate);
    if (start < 0 || start >= totalSamples) continue;
    const len = Math.min(snareLen, totalSamples - start);
    const noise = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const env = Math.exp(-(i / sampleRate) / 0.009);
      noise[i] = rand() * env;
    }
    const snareBp = applyFormantResonator(noise, sampleRate, 3600, 1.1);
    for (let i = 0; i < len; i++) {
      pcm[start + i] += snareBp[i] * 0.72;
    }
  }

  return pcm;
}

/** Computes DFT band energy via Goertzel/DFT over `[fMinHz, fMaxHz]` for quantitative aliasing attenuation check. */
function measureBandPowerDft(signal: Float32Array, sampleRate: number, fMinHz: number, fMaxHz: number): number {
  // Use a clean 4096-sample Hann-windowed steady-state segment well past filter edges
  const N = Math.min(4096, signal.length);
  const offset = Math.max(0, Math.floor((signal.length - N) / 2));
  const kMin = Math.max(1, Math.floor((fMinHz * N) / sampleRate));
  const kMax = Math.min(Math.floor(N / 2) - 1, Math.ceil((fMaxHz * N) / sampleRate));

  const windowed = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
    windowed[n] = signal[offset + n] * w;
  }

  let powerSum = 0;
  for (let k = kMin; k <= kMax; k++) {
    let re = 0;
    let im = 0;
    const angleStep = (2 * Math.PI * k) / N;
    for (let n = 0; n < N; n++) {
      const ang = angleStep * n;
      re += windowed[n] * Math.cos(ang);
      im -= windowed[n] * Math.sin(ang);
    }
    powerSum += (re * re + im * im) / (N * N);
  }
  return powerSum;
}

function collectFilesRecursive(dir: string, exts: string[], out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFilesRecursive(full, exts, out);
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

describe('M27 Aurune True-Sync v2.2 — Full Syllable-Level Synchronization Quantitative Suite', () => {
  it('1. computeEffectiveLyricMs honors exact international LRC [offset:+500], audioClipStartMs, masterShiftMs, and userOffsetMs semantics', () => {
    // International LRC standard: [offset:+500] means lyrics appear 500ms EARLIER -> effectiveMs increases by +500
    expect(
      computeEffectiveLyricMs({
        audiblePosSec: 10.0,
        lrcOffsetMs: 500,
        audioClipStartMs: 0,
        masterShiftMs: 0,
        userOffsetMs: 0,
      })
    ).toBe(10500);

    // Clip preview offset (+15000ms) adds to effectiveMs independently without touching LRC offsetMs
    expect(
      computeEffectiveLyricMs({
        audiblePosSec: 2.5,
        lrcOffsetMs: 0,
        audioClipStartMs: 15000,
        masterShiftMs: 0,
        userOffsetMs: 0,
      })
    ).toBe(17500);

    // Master NCC shift (+380ms = audio starts 380ms later than lyrics) subtracts 380ms from effectiveMs
    expect(
      computeEffectiveLyricMs({
        audiblePosSec: 10.38,
        lrcOffsetMs: 0,
        audioClipStartMs: 0,
        masterShiftMs: 380,
        userOffsetMs: 0,
      })
    ).toBeCloseTo(10000, 6);

    // Full combined formula: audiblePosSec * 1000 + audioClipStartMs + lrcOffsetMs - masterShiftMs + userOffsetMs
    const combined = computeEffectiveLyricMs({
      audiblePosSec: 12.25,
      lrcOffsetMs: 500,
      audioClipStartMs: 3000,
      masterShiftMs: 340,
      userOffsetMs: -75,
    });
    expect(combined).toBe(12250 + 3000 + 500 - 340 - 75);
    expect(combined).toBe(15335);

    // Exact inverse round-trip via lyricMsToAudioPosSec
    const meta = { offsetMs: 500, audioClipStartMs: 3000, masterShiftMs: 340 };
    expect(computeEffectiveLyricOffsetMs(meta, -75)).toBe(3000 + 500 - 340 - 75);
    expect(lyricMsToAudioPosSec(combined, meta, -75)).toBeCloseTo(12.25, 6);

    // Static check: qishui.ts writes audioClipStartMs and NEVER pollutes offsetMs with -clipStart
    const qishuiSrc = fs.readFileSync(path.join(REPO_ROOT, 'packages/providers/src/qishui.ts'), 'utf8');
    expect(qishuiSrc).toContain('audioClipStartMs: clipStart');
    expect(qishuiSrc).not.toContain('offsetMs: -clipStart');

    // Cache version upgraded to syllable_sync_v3: (zero active verbatim_lyrics_v2: code literals)
    expect(TRUE_SYNC_CACHE_PREFIX).toBe('syllable_sync_v3:');
    expect(TRUE_SYNC_ALIGNER_VERSION).toBe('true-sync-v2.2');
    const coreSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/core-service/src/index.ts'), 'utf8');
    const coreSrcNoComments = coreSrc.replace(/\/\/.*$/gm, '');
    expect(coreSrcNoComments).toContain('TRUE_SYNC_CACHE_PREFIX');
    expect(coreSrcNoComments).not.toContain('verbatim_lyrics_v2:');
  });

  it('2. parseYrc & parseKrc preserve English (Yeah) and Chinese (和声) parentheses with zero truncation or index shift', () => {
    const rawYrc = [
      '[1000,3200](1000,400,0)你(1400,500,0)好(1900,800,0)(和声)(2700,500,0)呀',
      '[5000,2800](5000,600,0)Sing (5600,700,0)(Yeah) (6300,800,0)now(7100,700,0)!',
    ].join('\n');

    const parsed = parseYrc(rawYrc);
    expect(parsed.lines).toHaveLength(2);

    expect(parsed.lines[0].text).toBe('你好(和声)呀');
    expect(parsed.lines[0].words).toHaveLength(4);
    expect(parsed.lines[0].words?.map((w) => w.text)).toEqual(['你', '好', '(和声)', '呀']);
    expect(parsed.lines[0].words?.[2]).toMatchObject({ text: '(和声)', startMs: 1900, endMs: 2700 });
    expect(parsed.lines[0].words?.[3]).toMatchObject({ text: '呀', startMs: 2700, endMs: 3200 });

    expect(parsed.lines[1].text).toBe('Sing (Yeah) now!');
    expect(parsed.lines[1].words).toHaveLength(4);
    expect(parsed.lines[1].words?.map((w) => w.text)).toEqual(['Sing ', '(Yeah) ', 'now', '!']);
    expect(parsed.lines[1].words?.[1]).toMatchObject({ text: '(Yeah) ', startMs: 5600, endMs: 6300 });
    expect(parsed.lines[1].words?.[2]).toMatchObject({ text: 'now', startMs: 6300, endMs: 7100 });

    // Verify parseKrc also handles parentheses/brackets cleanly
    const rawKrc = '[1000,2000]<0,500,0>爱<500,700,0>(和声)<1200,800,0>你';
    const parsedKrc = parseKrc(rawKrc);
    expect(parsedKrc.lines[0].text).toBe('爱(和声)你');
    expect(parsedKrc.lines[0].words?.map((w) => w.text)).toEqual(['爱', '(和声)', '你']);
  });

  it('3. syllabifier splits EN (Beautiful/through/unbelievable), JA Yoon, ZH chars, and marks punctuation non-spoken accurately', () => {
    expect(syllabifyEnglishWord('Beautiful')).toEqual(['Beau', 'ti', 'ful']);
    expect(syllabifyEnglishWord('through')).toEqual(['through']);
    expect(syllabifyEnglishWord('unbelievable')).toEqual(['un', 'be', 'liev', 'a', 'ble']);

    // Mixed English + punctuation + spaces
    const enAtoms = syllabifyLine('Beautiful, through!');
    const enSpoken = enAtoms.filter((a) => !a.isNonSpoken);
    const enNonSpoken = enAtoms.filter((a) => a.isNonSpoken);
    expect(enSpoken.map((a) => a.text)).toEqual(['Beau', 'ti', 'ful', 'through']);
    expect(enNonSpoken.map((a) => a.text)).toEqual([',', ' ', '!']);
    expect(enNonSpoken.every((a) => a.isNonSpoken)).toBe(true);

    // Japanese Yoon (きゃ / しゃ / ちゅ) + small tsu / prolonged mark
    const jaAtoms = syllabifyLine('きゃしゃちゅっきー');
    const jaSpoken = jaAtoms.filter((a) => !a.isNonSpoken).map((a) => a.text);
    expect(jaSpoken[0]).toBe('きゃ');
    expect(jaSpoken[1]).toBe('しゃ');
    expect(jaSpoken[2]).toBe('ちゅっ');
    expect(jaSpoken[3]).toBe('きー');

    // Chinese single-character syllables + punctuation zero spoken time
    const zhAtoms = syllabifyLine('天青色，等烟雨！');
    expect(zhAtoms.filter((a) => !a.isNonSpoken).map((a) => a.text)).toEqual(['天', '青', '色', '等', '烟', '雨']);
    expect(zhAtoms.filter((a) => a.isNonSpoken).map((a) => a.text)).toEqual(['，', '！']);

    // Coarse verbatim word detection (> 520ms with >= 2 syllables)
    const coarseLine = {
      startMs: 0,
      endMs: 2500,
      text: 'Beautiful through',
      words: [
        { text: 'Beautiful', startMs: 0, endMs: 1200 },
        { text: ' ', startMs: 1200, endMs: 1250 },
        { text: 'through', startMs: 1250, endMs: 2000 },
      ],
    };
    const coarseItems = detectCoarseVerbatimWords(coarseLine);
    expect(coarseItems.map((c) => c.wordIndex)).toEqual([0]); // Beautiful (3 syls, 1200ms) flagged; through (1 syl) NOT flagged
    expect(coarseItems[0].syllables.map((s) => s.text)).toEqual(['Beau', 'ti', 'ful']);

    // Lyric token engine consumes word.syllables & makes single-syllable English words atomic!
    const sylLine = {
      startMs: 0,
      endMs: 2000,
      text: 'Beautiful through',
      words: [
        {
          text: 'Beautiful',
          startMs: 0,
          endMs: 1200,
          syllables: [
            { text: 'Beau', startMs: 0, endMs: 700, charStart: 0, charEnd: 4 },
            { text: 'ti', startMs: 700, endMs: 900, charStart: 4, charEnd: 6 },
            { text: 'ful', startMs: 900, endMs: 1200, charStart: 6, charEnd: 9 },
          ],
        },
        { text: ' ', startMs: 1200, endMs: 1200 },
        {
          text: 'through',
          startMs: 1200,
          endMs: 1800,
          syllables: [{ text: 'through', startMs: 1200, endMs: 1800, charStart: 0, charEnd: 7 }],
        },
      ],
    };
    const { timeline } = buildCharTimelineWithMeta(sylLine);
    // 'Beau' (chars 0..3) finishes at 700ms; 'ti' (chars 4..5) spans [700, 900]
    expect(timeline[4].startMs).toBe(700);
    expect(timeline[5].endMs).toBe(900);
    // Single-syllable 'through' (chars 10..16): ALL 7 letters share the exact atomic [1200, 1800] interval!
    for (let i = 10; i <= 16; i++) {
      expect(timeline[i].startMs).toBe(1200);
      expect(timeline[i].endMs).toBe(1800);
    }
    const midThrough = evaluateCanonicalLine(sylLine, 1500);
    expect(midThrough.chars[10].progress01).toBeCloseTo(0.5, 4);
    expect(midThrough.chars[16].progress01).toBeCloseTo(0.5, 4);
  });

  it('4. MasterOffsetCalibrator calibrates +380ms, -640ms, +1150ms master shifts within <= 15ms and rejects wrong editions 100%', () => {
    // Build a realistic 48s multi-line song with varied musical phrase rhythms (non-periodic so NCC peak is unambiguous)
    const phraseSpec: Array<[number, number, string]> = [
      [3200, 5600, '清晨微光落肩头'],
      [6400, 8100, '风吹过'],
      [9800, 13400, '远方传来温柔的回声'],
      [14200, 16600, '云海翻涌'],
      [18900, 21700, '听见心跳在共振'],
      [22600, 25900, '每一秒都如此清晰'],
      [28400, 30500, '夜幕降临'],
      [31800, 35400, '星河倒映在你的眼眸'],
      [37200, 39800, '穿过长夜'],
      [40900, 44600, '直到黎明再次唤醒世界'],
    ];

    const makeLyrics = (specs: Array<[number, number, string]>): ParsedLyrics => ({
      format: 'krc',
      offsetMs: 0,
      lines: specs.map(([startMs, endMs, text]) => {
        const chars = Array.from(text);
        const step = (endMs - startMs) / chars.length;
        return {
          startMs,
          endMs,
          text,
          words: chars.map((ch, idx) => ({
            text: ch,
            startMs: Math.round(startMs + idx * step),
            endMs: Math.round(startMs + (idx + 1) * step),
          })),
        };
      }),
    });

    const durationMs = 50000;
    const hopMs = 10;
    const lyrics = makeLyrics(phraseSpec);
    const expectedEnv = buildExpectedVocalEnvelopeFromLyrics(lyrics, durationMs, hopMs);

    // Helper: shift expected envelope by `shiftMs` (+ = actual audio occurs later) + mild realistic background noise
    const makeShiftedActual = (shiftMs: number, driftMsEnd = 0) => {
      const n = expectedEnv.activity.length;
      const activity = new Float32Array(n);
      const onset = new Float32Array(n);
      let seed = 1337;
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0xffffffff;
      };
      for (let i = 0; i < n; i++) {
        const frac = i / Math.max(1, n - 1);
        const localShiftFrames = (shiftMs + driftMsEnd * frac) / hopMs;
        const srcF = i - localShiftFrames;
        const f0 = Math.floor(srcF);
        const t = srcF - f0;
        let aVal = 0;
        let oVal = 0;
        if (f0 >= 0 && f0 + 1 < n) {
          aVal = expectedEnv.activity[f0] * (1 - t) + expectedEnv.activity[f0 + 1] * t;
          oVal = expectedEnv.onset[f0] * (1 - t) + expectedEnv.onset[f0 + 1] * t;
        }
        // Add mild 6% accompaniment noise floor
        activity[i] = Math.min(1, aVal + rand() * 0.06);
        onset[i] = Math.min(1, oVal + rand() * 0.04);
      }
      return { hopMs, durationMs, activity, onset };
    };

    for (const trueShiftMs of [380, -640, 1150]) {
      const actual = makeShiftedActual(trueShiftMs);
      const res = estimateMasterOffsetByNcc(expectedEnv, actual, hopMs, 2500);
      console.log(
        `[M27 Gate 4 NCC] true=${trueShiftMs}ms pred=${res.masterShiftMs}ms err=${Math.abs(res.masterShiftMs - trueShiftMs).toFixed(1)}ms ncc=${res.peakNcc.toFixed(3)} ratio=${res.peakRatio.toFixed(2)} spread=${res.segmentSpreadMs.toFixed(1)}ms`
      );
      expect(res.status).toBe('calibrated');
      expect(Math.abs(res.masterShiftMs - trueShiftMs)).toBeLessThanOrEqual(15);
      expect(res.peakNcc).toBeGreaterThanOrEqual(0.36);
      expect(res.peakRatio).toBeGreaterThanOrEqual(1.28);
      expect(res.segmentSpreadMs).toBeLessThan(90);
    }

    // Zero shift -> deadband confirms 0ms
    const zeroRes = estimateMasterOffsetByNcc(expectedEnv, makeShiftedActual(8), hopMs, 2500);
    expect(zeroRes.status).toBe('zero_confirmed');
    expect(zeroRes.masterShiftMs).toBe(0);

    // Wrong edition Case A: completely unrelated vocal structure (different song/edition) -> version_mismatch
    const wrongLyrics = makeLyrics([
      [1000, 2200, '错版测试'],
      [7500, 9200, '完全对不上'],
      [15800, 18100, '不同的节奏'],
      [25500, 27800, '错位副歌'],
      [34900, 36700, '随机段落'],
      [45100, 47400, '结尾也错'],
    ]);
    const wrongEnv = buildExpectedVocalEnvelopeFromLyrics(wrongLyrics, durationMs, hopMs);
    const mismatchA = estimateMasterOffsetByNcc(wrongEnv, makeShiftedActual(0), hopMs, 2500);
    expect(mismatchA.status).toBe('version_mismatch');

    // Wrong edition Case B: linearly drifting live/sped-up track (+600ms drift from start to end -> 3-segment tear > 220ms)
    const driftingActual = makeShiftedActual(100, 720);
    const mismatchB = estimateMasterOffsetByNcc(expectedEnv, driftingActual, hopMs, 2500);
    expect(mismatchB.status).toBe('version_mismatch');
    expect(mismatchB.segmentSpreadMs).toBeGreaterThan(220);
  });

  it('5. Anti-aliasing resampler attenuates 14kHz->2kHz folded aliasing energy in 1-7kHz band by > 40dB (48kHz -> 16kHz)', () => {
    const srcRate = 48000;
    const dstRate = 16000;
    const durationSec = 0.6;
    const nSrc = Math.round(srcRate * durationSec);
    const highFreqSine = new Float32Array(nSrc);
    for (let i = 0; i < nSrc; i++) {
      highFreqSine[i] = 0.8 * Math.sin((2 * Math.PI * 14000 * i) / srcRate);
    }

    // Naive stride-3 decimation baseline (folds 14kHz right into 2kHz inside vocal band!)
    const naiveLen = Math.floor(nSrc / 3);
    const naiveDown = new Float32Array(naiveLen);
    for (let i = 0; i < naiveLen; i++) {
      naiveDown[i] = highFreqSine[i * 3];
    }

    // Anti-aliased zero-phase 4th-order Butterworth downsampler
    const { pcm: cleanDown, sampleRate: outRate } = downsamplePcmAntiAliased(highFreqSine, srcRate, dstRate);
    expect(outRate).toBe(dstRate);

    const naiveAliasPower = measureBandPowerDft(naiveDown, dstRate, 1000, 7000);
    const cleanAliasPower = measureBandPowerDft(cleanDown, dstRate, 1000, 7000);
    const attenuationDb = 10 * Math.log10(Math.max(1e-12, naiveAliasPower) / Math.max(1e-12, cleanAliasPower));
    console.log(`[M27 Gate 5 Anti-Alias] 48kHz->16kHz 14kHz alias attenuation = ${attenuationDb.toFixed(2)} dB`);

    expect(attenuationDb).toBeGreaterThan(40);
  });

  it('6. Tier-B Formant + YIN Pitch + HPSS aligner achieves median error <= 25ms under heavy snares + zero-dip legato vowels and respects coarse word boundaries', () => {
    const sr = 16000;
    // Ground-truth 4 legato Chinese syllables (ZERO energy dip between them!) + 3 legato English syllables ("Beautiful")
    const zhTruth = [
      { startMs: 1000, endMs: 1450, f0Hz: 220, f1Hz: 730, f2Hz: 1090 }, // /a/
      { startMs: 1450, endMs: 1920, f0Hz: 294, f1Hz: 270, f2Hz: 2290 }, // /i/
      { startMs: 1920, endMs: 2420, f0Hz: 247, f1Hz: 300, f2Hz: 870 },  // /u/
      { startMs: 2420, endMs: 2950, f0Hz: 330, f1Hz: 530, f2Hz: 1840 }, // /e/
    ];
    const enTruth = [
      { startMs: 4200, endMs: 4680, f0Hz: 262, f1Hz: 300, f2Hz: 870 },  // Beau
      { startMs: 4680, endMs: 5080, f0Hz: 330, f1Hz: 270, f2Hz: 2290 }, // ti
      { startMs: 5080, endMs: 5620, f0Hz: 294, f1Hz: 730, f2Hz: 1090 }, // ful
    ];

    // Heavy off-beat snare bursts placed right in the MIDDLE of syllables + in intro silence!
    const snareHitsMs = [650, 1220, 1680, 2170, 2680, 3600, 4440, 4880, 5350];

    const pcm = synthesizeLegatoVocalWithSnares({
      sampleRate: sr,
      durationSec: 6.5,
      syllables: [...zhTruth, ...enTruth],
      snareHitsMs,
    });

    const env = extractVocalEnvelopeFromPcm(pcm, sr, 5);
    expect(env.harmonicRms).toBeDefined();
    expect(env.formantFlux).toBeDefined();
    expect(env.f0Hz).toBeDefined();
    expect(env.voicing).toBeDefined();
    expect(env.pitchFlux).toBeDefined();

    // Feed rough line-level lyrics (with +350ms line shift on line 1 to verify unlocked +-1500ms calibration!)
    const roughLyrics: ParsedLyrics = {
      format: 'lrc',
      offsetMs: 0,
      lines: [
        { startMs: 1350, endMs: 3300, text: '春风吹来' },
        { startMs: 4100, endMs: 5750, text: 'Beautiful' },
      ],
    };

    const aligned = alignLyricsToVocalEnvelope(roughLyrics, env);
    expect(aligned.syllableAlignedBy).toBe('formant_hpss_dp');

    // Verify Chinese 4-syllable alignment errors despite heavy snares & zero RMS valleys
    const zhWords = aligned.lines[0].words ?? [];
    expect(zhWords).toHaveLength(4);
    const errorsMs: number[] = [];
    for (let i = 0; i < zhTruth.length; i++) {
      errorsMs.push(Math.abs(zhWords[i].startMs - zhTruth[i].startMs));
    }

    // Verify English multi-syllable word emits grouped LyricWord + 3 word.syllables
    const enWords = aligned.lines[1].words ?? [];
    expect(enWords).toHaveLength(1);
    expect(enWords[0].text).toBe('Beautiful');
    expect(enWords[0].syllables).toHaveLength(3);
    expect(enWords[0].syllables?.map((s) => s.text)).toEqual(['Beau', 'ti', 'ful']);
    for (let i = 0; i < enTruth.length; i++) {
      const syl = enWords[0].syllables![i];
      expect(syl.startMs).toBeGreaterThanOrEqual(enWords[0].startMs);
      expect(syl.endMs).toBeLessThanOrEqual(enWords[0].endMs);
      errorsMs.push(Math.abs(syl.startMs - enTruth[i].startMs));
    }

    // Compute median absolute syllable onset error across all 7 legato syllables
    const sortedErr = [...errorsMs].sort((a, b) => a - b);
    const medianErrMs = sortedErr[Math.floor(sortedErr.length / 2)];
    const maxErrMs = sortedErr[sortedErr.length - 1];
    console.log(
      `[M27 Gate 6 Tier-B Formant+YIN+HPSS] errors=[${errorsMs.join(', ')}]ms median=${medianErrMs}ms max=${maxErrMs}ms`
    );
    expect(medianErrMs).toBeLessThanOrEqual(25);

    // Verify coarse verbatim word refinement strictly respects [w.startMs, w.endMs] hard bounds
    const coarseLyrics: ParsedLyrics = {
      format: 'qrc',
      offsetMs: 0,
      lines: [
        {
          startMs: 4180,
          endMs: 5640,
          text: 'Beautiful',
          words: [{ text: 'Beautiful', startMs: 4180, endMs: 5640 }],
        },
      ],
    };
    const refined = refineCoarseVerbatimWords(coarseLyrics, env);
    const refWord = refined.lines[0].words![0];
    expect(refWord.startMs).toBe(4180);
    expect(refWord.endMs).toBe(5640);
    expect(refWord.syllables).toHaveLength(3);
    let prevEnd = 4180;
    for (const s of refWord.syllables!) {
      expect(s.startMs).toBeGreaterThanOrEqual(4180);
      expect(s.endMs).toBeLessThanOrEqual(5640);
      expect(s.endMs).toBeGreaterThan(s.startMs);
      expect(s.startMs).toBeGreaterThanOrEqual(prevEnd);
      prevEnd = s.endMs;
    }

    // Also verify buildActualCalibrationEnvelope downsamples cleanly to 10ms
    const calEnv = buildActualCalibrationEnvelope(env, 10);
    expect(calEnv.hopMs).toBe(10);
    expect(calEnv.activity.length).toBeGreaterThan(100);
  });

  it('7. Tier-A Line-Corridor CTC Viterbi forced alignment hits <= 20ms error on legato, breath pauses, and 1.2s shifted line', () => {
    const frameMs = 20;
    const totalMs = 8000;
    const numFrames = totalMs / frameMs; // 400 frames

    // Build vocabulary covering blank + phonemes for "Beautiful" (3 syls) and "夜空" (2 syls)
    const vocab: Record<string, number> = {
      '<blank>': 0,
      B: 1,
      Y: 2,
      UW: 3,
      T: 4,
      IH: 5,
      F: 6,
      AH: 7,
      L: 8,
      YE: 9,
      K: 10,
      ONG: 11,
    };
    const vocabSize = Object.keys(vocab).length;

    // Ground truth timeline in audio buffer ms:
    // Line 0 ("Beautiful"): LRC startMs is 3000ms, ACTUAL audio starts at 1800ms (-1200ms shift = 1.2s!)
    // Includes legato transition (Beau -> ti with ZERO blank), breath pause (ti -> ful with 260ms blank), and held 'ful'
    const truthSyllables = [
      // Beau: 1800..2260 (B: 1800..1920, UW: 1920..2260)
      { text: 'Beau', charStart: 0, charEnd: 4, phonemes: ['B', 'UW'], startMs: 1800, endMs: 2260, splits: [1800, 1920, 2260] },
      // ti (legato immediately after Beau, NO blank!): 2260..2600 (T: 2260..2360, IH: 2360..2600)
      { text: 'ti', charStart: 4, charEnd: 6, phonemes: ['T', 'IH'], startMs: 2260, endMs: 2600, splits: [2260, 2360, 2600] },
      // 260ms breath pause (<blank>) from 2600..2860
      // ful (sustained held note): 2860..3460 (F: 2860..3000, AH: 3000..3320, L: 3320..3460)
      { text: 'ful', charStart: 6, charEnd: 9, phonemes: ['F', 'AH', 'L'], startMs: 2860, endMs: 3460, splits: [2860, 3000, 3320, 3460] },
    ];

    // Line 1 ("夜空"): LRC startMs is 4400ms, ACTUAL audio starts at 5600ms (+1200ms shift = +1.2s!)
    const line1Truth = [
      { text: '夜', charStart: 0, charEnd: 1, phonemes: ['YE'], startMs: 5600, endMs: 6040, splits: [5600, 6040] },
      { text: '空', charStart: 1, charEnd: 2, phonemes: ['K', 'ONG'], startMs: 6200, endMs: 6840, splits: [6200, 6360, 6840] },
    ];

    // Fill `[T, V]` posteriors with realistic sharp posteriors (0.86 target, 0.14 spread over others)
    const posteriors = new Float32Array(numFrames * vocabSize);
    for (let t = 0; t < numFrames; t++) {
      for (let v = 0; v < vocabSize; v++) {
        posteriors[t * vocabSize + v] = v === 0 ? 0.88 : 0.12 / (vocabSize - 1);
      }
    }
    const paintSpans = (specs: typeof truthSyllables) => {
      for (const s of specs) {
        for (let p = 0; p < s.phonemes.length; p++) {
          const id = vocab[s.phonemes[p]];
          const f0 = Math.round(s.splits[p] / frameMs);
          const f1 = Math.round(s.splits[p + 1] / frameMs);
          for (let t = f0; t < f1 && t < numFrames; t++) {
            for (let v = 0; v < vocabSize; v++) {
              posteriors[t * vocabSize + v] = v === id ? 0.86 : 0.14 / (vocabSize - 1);
            }
          }
        }
      }
    };
    paintSpans(truthSyllables);
    paintSpans(line1Truth);

    const shiftedLyrics: ParsedLyrics = {
      format: 'lrc',
      offsetMs: 0,
      lines: [
        // Deliberately shifted by +1200ms (1.2s late LRC)
        { startMs: 3000, endMs: 4660, text: 'Beautiful' },
        // Deliberately shifted by -1200ms (1.2s early LRC)
        { startMs: 4400, endMs: 5640, text: '夜空' },
      ],
    };

    const overrides = new Map<number, Array<{ text: string; charStart: number; charEnd: number; lang: 'en' | 'zh'; phonemes: string[] }>>([
      [
        0,
        truthSyllables.map((s) => ({
          text: s.text,
          charStart: s.charStart,
          charEnd: s.charEnd,
          lang: 'en',
          phonemes: s.phonemes,
        })),
      ],
      [
        1,
        line1Truth.map((s) => ({
          text: s.text,
          charStart: s.charStart,
          charEnd: s.charEnd,
          lang: 'zh',
          phonemes: s.phonemes,
        })),
      ],
    ]);

    const res = runLineCorridorCtcViterbi(shiftedLyrics, {
      posteriors,
      numFrames,
      vocabSize,
      vocab,
      blankId: 0,
      frameMs,
      isLogProb: false,
      corridorLeadMs: 1600,
      corridorTrailMs: 1400,
      lineSyllableOverrides: overrides,
    });

    expect(res.alignedLineCount).toBe(2);
    expect(res.lyrics.syllableAlignedBy).toBe('ctc_forced_align');

    // Every single syllable start & end across BOTH 1.2s-shifted lines must be within <= 20ms!
    const enWord = res.lyrics.lines[0].words![0];
    expect(enWord.syllables).toHaveLength(3);
    const ctcErrors: number[] = [];
    for (let i = 0; i < truthSyllables.length; i++) {
      const got = enWord.syllables![i];
      const exp = truthSyllables[i];
      ctcErrors.push(Math.abs(got.startMs - exp.startMs), Math.abs(got.endMs - exp.endMs));
      expect(Math.abs(got.startMs - exp.startMs)).toBeLessThanOrEqual(20);
      expect(Math.abs(got.endMs - exp.endMs)).toBeLessThanOrEqual(20);
    }

    const zhWords = res.lyrics.lines[1].words!;
    expect(zhWords).toHaveLength(2);
    for (let i = 0; i < line1Truth.length; i++) {
      const got = zhWords[i];
      const exp = line1Truth[i];
      ctcErrors.push(Math.abs(got.startMs - exp.startMs), Math.abs(got.endMs - exp.endMs));
      expect(Math.abs(got.startMs - exp.startMs)).toBeLessThanOrEqual(20);
      expect(Math.abs(got.endMs - exp.endMs)).toBeLessThanOrEqual(20);
    }
    console.log(
      `[M27 Gate 7 Tier-A CTC Viterbi] maxBoundaryErr=${Math.max(...ctcErrors)}ms meanBoundaryErr=${(ctcErrors.reduce((a, b) => a + b, 0) / ctcErrors.length).toFixed(1)}ms`
    );

    // Verify G2P produces non-empty phoneme arrays for ZH and EN
    expect(syllableToPhonemes({ text: '风', lang: 'zh' }).length).toBeGreaterThanOrEqual(1);
    expect(syllableToPhonemes({ text: 'Beau', lang: 'en' }).length).toBeGreaterThanOrEqual(2);
  });

  it('8. PlaybackClock 2nd-order PLL stays strictly monotonic with < 5ms steady-state error under 120Hz +-25ms IPC staircase jitter', () => {
    const clock = new PlaybackClock();
    const dtMs = 1000 / 120; // 8.333ms (120Hz display rAF)
    const totalFrames = 720; // 6.0 seconds
    let perfMs = 1000;

    clock.update(10.0, 240.0, true, true, { playbackRate: 1.0, outputLatencySec: 0.05, perfNowMs: perfMs });

    let prevOut = clock.getRawMediaTimeSec(perfMs);
    let lastReported = 10.0;
    let steadyErrSumMs = 0;
    let steadyCount = 0;
    let maxSteadyErrMs = 0;

    // Deterministic balanced +-25ms IPC jitter sequence (updates every 3 frames = 25ms staircase)
    const jitterPatternMs = [24, -22, 18, -25, 15, -19, 22, -16, -24, 21, -14, 25];

    for (let f = 1; f <= totalFrames; f++) {
      perfMs += dtMs;
      const truePosSec = 10.0 + (f * dtMs) / 1000;
      if (f % 3 === 0) {
        const jMs = jitterPatternMs[(f / 3) % jitterPatternMs.length];
        lastReported = Math.max(0, truePosSec + jMs / 1000);
      }
      clock.update(lastReported, 240.0, true, false, {
        playbackRate: 1.0,
        outputLatencySec: 0.05,
        perfNowMs: perfMs,
      });
      const out = clock.getRawMediaTimeSec(perfMs);

      // Strict monotonicity: NEVER steps backward even a single microsecond!
      expect(out).toBeGreaterThanOrEqual(prevOut);
      // Single-frame step smoothness: never lurches forward by more than dt + 1.8ms
      expect(out - prevOut).toBeLessThanOrEqual(dtMs / 1000 + 0.0022);
      prevOut = out;

      if (f >= 180) {
        const absErrMs = Math.abs(out - truePosSec) * 1000;
        steadyErrSumMs += absErrMs;
        steadyCount++;
        if (absErrMs > maxSteadyErrMs) maxSteadyErrMs = absErrMs;
      }
    }

    const meanSteadyErrMs = steadyErrSumMs / Math.max(1, steadyCount);
    console.log(
      `[M27 Gate 8 PlaybackClock PLL] 120Hz +-25ms jitter meanSteadyErr=${meanSteadyErrMs.toFixed(2)}ms maxSteadyErr=${maxSteadyErrMs.toFixed(2)}ms`
    );
    expect(meanSteadyErrMs).toBeLessThan(5);
    expect(maxSteadyErrMs).toBeLessThan(12);

    // Seek discontinuity (> 120ms) immediately Hard-Snaps!
    perfMs += dtMs;
    clock.update(42.5, 240.0, true, false, { playbackRate: 1.0, outputLatencySec: 0.05, perfNowMs: perfMs });
    expect(clock.getRawMediaTimeSec(perfMs)).toBeCloseTo(42.5, 4);
  });

  it('9. Static source audit: ZERO distFromPlayhead <= 0.45 pre-lighting across all 61 stage modes and ZERO getTimeSec() lyric queries in usePlayerStore', () => {
    const stageModesDir = path.join(REPO_ROOT, 'apps/renderer/src/stage/modes');
    const stageLayersDir = path.join(REPO_ROOT, 'apps/renderer/src/stage/lyrics-layers');
    const files = [
      ...collectFilesRecursive(stageModesDir, ['.ts', '.tsx']),
      ...collectFilesRecursive(stageLayersDir, ['.ts', '.tsx']),
    ];
    expect(files.length).toBeGreaterThanOrEqual(61);

    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      expect(src, `${path.basename(file)} must not contain pre-lighting hardcode`).not.toMatch(
        /distFromPlayhead\s*<=\s*0\.45/
      );
      expect(src, `${path.basename(file)} must not use distFromPlayhead`).not.toContain('distFromPlayhead');
    }

    // Check TyndallCarvingMode, MistWindowInkMode, ObliqueRingScannerMode strictly consume charStates
    for (const rel of [
      'apps/renderer/src/stage/modes/cinema/TyndallCarvingMode.tsx',
      'apps/renderer/src/stage/modes/cinema/MistWindowInkMode.tsx',
      'apps/renderer/src/stage/modes/cinema/ObliqueRingScannerMode.tsx',
      'apps/renderer/src/stage/modes/cinema/PosterAtlasWallMode.tsx',
      'apps/renderer/src/stage/modes/cinema/CinemaFilmStripMode.tsx',
    ]) {
      const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      expect(src, `${rel} must consume charStates`).toContain('charStates');
    }

    // Check usePlayerStore has ZERO playbackClock.getTimeSec() calls anywhere
    const storeSrc = readModularSource(REPO_ROOT, 'apps/renderer/src/stores/usePlayerStore.ts');
    expect(storeSrc).not.toContain('playbackClock.getTimeSec(');
    expect(storeSrc).toContain('playbackClock.getAudibleTimeSec(');
    // Desktop lyrics silent 1.5s phase anchor heartbeat present
    expect(storeSrc).toContain('1500');
  });

  it('10. Deep audit hardening: AMLL TTML whitespace preservation, HTTPS redirect/SSRF guard, CTC leading-punct & OOV safety', async () => {
    // 10A. AMLL TTML preserves exact inter-word spaces in `words[]` so `words.join('') === line.text`
    const ttml = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata">
  <body>
    <div>
      <p begin="00:10.000" end="00:12.000">
        <span begin="00:10.000" end="00:10.400">Beau</span><span begin="00:10.400" end="00:10.700">ti</span><span begin="00:10.700" end="00:11.100">ful</span> <span begin="00:11.100" end="00:11.900">world</span>
      </p>
    </div>
  </body>
</tt>`;
    const parsedTtml = parseTtml(ttml);
    expect(parsedTtml.lines).toHaveLength(1);
    expect(parsedTtml.lines[0].text).toBe('Beautiful world');
    expect(parsedTtml.lines[0].words?.map((w) => w.text).join('')).toBe('Beautiful world');

    // 10B. AMLL fetcher rejects HTTP-only mirrors and HTTPS->HTTP downgrade redirects
    const resHttp = await fetchAmllTtmlLyricsForTrack({
      title: 'Test',
      neteaseId: '12345',
      baseUrls: ['http://evil.example.com'],
      fetchImpl: (async () => new Response(ttml, { status: 200 })) as unknown as typeof fetch,
    });
    expect(resHttp).toBeNull();

    const resDowngrade = await fetchAmllTtmlLyricsForTrack({
      title: 'Test',
      neteaseId: '12345',
      baseUrls: ['https://trusted.example.com'],
      fetchImpl: (async () => ({
        ok: true,
        url: 'http://downgraded.example.com/12345.ttml',
        text: async () => ttml,
      })) as unknown as typeof fetch,
    });
    expect(resDowngrade).toBeNull();

    // 10C. CTC Viterbi preserves leading punctuation `(Yeah)` and handles OOV syllable safely without stealing next phoneme
    const vocab = { '<blank>': 0, Y: 1, AE: 2, HH: 3 };
    const vocabSize = 4;
    const numFrames = 80; // 1600ms @ 20ms
    const post = new Float32Array(numFrames * vocabSize);
    for (let t = 0; t < numFrames; t++) {
      post[t * vocabSize + 0] = 0.85;
      post[t * vocabSize + 1] = 0.05;
      post[t * vocabSize + 2] = 0.05;
      post[t * vocabSize + 3] = 0.05;
    }
    for (let t = 20; t < 24; t++) {
      post[t * vocabSize + 1] = 0.9;
      post[t * vocabSize + 0] = 0.04;
    }
    for (let t = 24; t < 32; t++) {
      post[t * vocabSize + 2] = 0.9;
      post[t * vocabSize + 0] = 0.04;
    }
    for (let t = 32; t < 36; t++) {
      post[t * vocabSize + 3] = 0.9;
      post[t * vocabSize + 0] = 0.04;
    }
    const ctcRes = runLineCorridorCtcViterbi(
      { format: 'lrc', offsetMs: 0, lines: [{ startMs: 300, endMs: 1000, text: '(Yeah)' }] },
      { posteriors: post, numFrames, vocabSize, vocab, blankId: 0, frameMs: 20, isLogProb: false }
    );
    expect(ctcRes.alignedLineCount).toBe(1);
    expect(ctcRes.lyrics.lines[0].words?.map((w) => w.text).join('')).toBe('(Yeah)');

    // 10D. Desktop main.ts audio:fetchForVocalAlign enforces FFmpeg protocol_whitelist and redirect checks
    const mainSrc = readModularSource(REPO_ROOT, 'apps/desktop/src/main.ts');
    expect(mainSrc).toContain('-protocol_whitelist');
    expect(mainSrc).toContain('已拒绝 HTTPS 降级重定向');
    expect(mainSrc).toContain('已拦截回环代理的跨主机非安全重定向');
  });

  it('11. Round-2 audit hardening: silent PCM safety, AMLL parallel mirror race, calibrator async cancel & bridge cache consistency', async () => {
    // 11A. All-zero silent PCM produces zero NaNs and triggers `low_confidence` (never false `version_mismatch`)
    const silentPcm = new Float32Array(16000 * 6); // 6s of digital silence
    const silentEnv = extractVocalEnvelopeFromPcm(silentPcm, 16000, 5);
    expect(silentEnv.rms.every((v) => Number.isFinite(v))).toBe(true);
    expect(silentEnv.onset.every((v) => Number.isFinite(v))).toBe(true);
    expect(silentEnv.formantFlux!.every((v) => Number.isFinite(v))).toBe(true);

    const sampleLyrics: ParsedLyrics = {
      format: 'ttml',
      offsetMs: 0,
      lines: [
        { startMs: 1000, endMs: 2500, text: 'Hello world' },
        { startMs: 3000, endMs: 4500, text: 'Silent test' },
      ],
    };
    const expEnv = buildExpectedVocalEnvelopeFromLyrics(sampleLyrics, 6000, 10);
    const actEnv = buildActualCalibrationEnvelope(silentEnv, 10);
    const silentCal = estimateMasterOffsetByNcc(expEnv, actEnv, 10, 2500);
    expect(silentCal.status).toBe('low_confidence');
    expect(silentCal.masterShiftMs).toBe(0);

    // 11B. AMLL TTML parallel mirror racing wins on fast mirror while slow mirror hangs & gets aborted
    const ttml = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata">
  <body>
    <div>
      <p begin="00:10.000" end="00:12.000"><span begin="00:10.000" end="00:10.800">Hel</span><span begin="00:10.800" end="00:11.600">lo</span></p>
      <p begin="00:13.000" end="00:15.000"><span begin="00:13.000" end="00:13.900">Wo</span><span begin="00:13.900" end="00:14.800">rld</span></p>
      <p begin="00:16.000" end="00:18.000"><span begin="00:16.000" end="00:16.900">Te</span><span begin="00:16.900" end="00:17.800">st</span></p>
    </div>
  </body>
</tt>`;
    let slowAborted = false;
    const t0 = Date.now();
    const raceRes = await fetchAmllTtmlLyricsForTrack({
      title: 'Race Test',
      neteaseId: '99999',
      timeoutMs: 1200,
      baseUrls: ['https://slow-mirror.example.com', 'https://fast-mirror.example.com'],
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        const href = String(url);
        if (href.includes('slow-mirror')) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              slowAborted = true;
              reject(new Error('aborted'));
            });
          });
        }
        await new Promise((r) => setTimeout(r, 15));
        return {
          ok: true,
          url: href,
          text: async () => ttml,
        } as unknown as Response;
      }) as typeof fetch,
    });
    const elapsedMs = Date.now() - t0;
    expect(raceRes).not.toBeNull();
    expect(raceRes?.syllableAlignedBy).toBe('amll_ttml');
    expect(elapsedMs).toBeLessThan(600);
    expect(slowAborted).toBe(true);

    // 11C. Async cancellation guards & cross-platform bridge cache consistency checks
    const engineSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/audio/AudioCraftEngine.ts'), 'utf8');
    expect(engineSrc).toContain('calibratorSeq');
    const calUiSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/renderer/src/lyrics/AudioLatencyCalibrator.tsx'), 'utf8');
    expect(calUiSrc).toContain('mountedRef');
    expect(calUiSrc).toContain('startSeqRef');

    for (const rel of [
      'packages/web-bridge/src/web-bridge.ts',
      'packages/android-bridge/src/android-bridge.ts',
    ]) {
      const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      expect(src).toContain('TRUE_SYNC_CACHE_PREFIX');
      expect(src).toContain('TRUE_SYNC_ALIGNER_VERSION');
      expect(src).toContain('lyricsClearCalibratedCache(trackId)');
    }
  });
});
