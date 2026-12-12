// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeKugouKrcBytes,
  decodeQqQrcPayload,
  encodeKugouKrcBytes,
  encodeQqQrcHex,
} from '../../packages/shared/src/verbatim-codec';
import {
  hasVerbatimWordLyrics,
  parseKrc,
  parseQrc,
  parseTtml,
  parseYrc,
} from '../../packages/library/src/lyrics-pure';
import { extractQishuiLyricsBundle } from '../../packages/providers/src/qishui';
import {
  alignLyricsToVocalEnvelope,
  extractVocalEnvelopeFromPcm,
} from '../../apps/renderer/src/lyrics/vocalOnsetAligner';
import {
  PlaybackClock,
  computeAcousticOutputLatencySec,
} from '../../apps/renderer/src/audio/playbackClock';
import {
  computeLineTimingRev,
  evaluateCanonicalLine,
  evaluateTokenStates,
  findClauseCharOffset,
  splitGraphemes,
  tokenizeLyricLine,
} from '../../apps/renderer/src/stage/core/lyricTokenEngine';
import type { ParsedLyrics } from '@meloharbor/shared';

function listTsxRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listTsxRecursive(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('M20 True-Sync Engine v1.0 — Full-Mode Verbatim Lyric Synchronization Gates', () => {
  it('Gate 1: Full-platform verbatim codecs (KuGou KRC / QQ QRC / NetEase YRC / Qishui / Apple TTML) decode with 0ms error', () => {
    // 1A. KuGou KRC binary (magic + 16-byte XOR + zlib) + embedded [language:<b64>] translation & romaji
    const langMeta = {
      content: [
        { type: 1, lyricContent: [['Winter sleep in snow']] },
        { type: 0, lyricContent: [['dong ', 'mian ', 'xue']] },
      ],
    };
    const langB64 = Buffer.from(JSON.stringify(langMeta), 'utf8').toString('base64');
    const rawKrc = [
      `[language:${langB64}]`,
      '[1200,2400]<0,600,0>冬<600,800,0>眠<1400,1000,0>雪',
    ].join('\n');
    const krcBytes = encodeKugouKrcBytes(rawKrc);
    const decodedKrcText = decodeKugouKrcBytes(krcBytes);
    expect(decodedKrcText).toBeTruthy();
    const krcParsed = parseKrc(decodedKrcText!);
    expect(hasVerbatimWordLyrics(krcParsed)).toBe(true);
    expect(krcParsed.lines).toHaveLength(1);
    expect(krcParsed.lines[0].text).toBe('冬眠雪');
    expect(krcParsed.lines[0].translation).toBe('Winter sleep in snow');
    expect(krcParsed.lines[0].romaji).toBe('dong mian xue');
    expect(krcParsed.lines[0].words).toEqual([
      { text: '冬', startMs: 1200, endMs: 1800 },
      { text: '眠', startMs: 1800, endMs: 2600 },
      { text: '雪', startMs: 2600, endMs: 3600 },
    ]);

    // 1B. QQ Music QRC (3DES-ECB + zlib + XML LyricContent) including parentheses inside token text
    const rawQrcXml =
      '<?xml version="1.0" encoding="utf-8"?><QrcInfos><LyricInfo><Lyric_1 LyricType="1" LyricContent="[1000,2500]光(1000,400)年(1400,600)(Yeah)(2000,500)"/></LyricInfo></QrcInfos>';
    const qrcHex = encodeQqQrcHex(rawQrcXml);
    const decodedQrc = decodeQqQrcPayload(qrcHex);
    expect(decodedQrc).toContain('[1000,2500]');
    const qrcParsed = parseQrc(decodedQrc!);
    expect(hasVerbatimWordLyrics(qrcParsed)).toBe(true);
    expect(qrcParsed.lines).toHaveLength(1);
    expect(qrcParsed.lines[0].text).toBe('光年(Yeah)');
    expect(qrcParsed.lines[0].words).toEqual([
      { text: '光', startMs: 1000, endMs: 1400 },
      { text: '年', startMs: 1400, endMs: 2000 },
      { text: '(Yeah)', startMs: 2000, endMs: 2500 },
    ]);

    // 1C. NetEase YRC
    const yrcParsed = parseYrc('[5000,3200](5000,1200,0)星(6200,400,0)辰(6600,1600,0)海');
    expect(hasVerbatimWordLyrics(yrcParsed)).toBe(true);
    expect(yrcParsed.lines[0].words).toEqual([
      { text: '星', startMs: 5000, endMs: 6200 },
      { text: '辰', startMs: 6200, endMs: 6600 },
      { text: '海', startMs: 6600, endMs: 8200 },
    ]);

    // 1D. Qishui priority (krc > sentences[].words[] > lrc) & exact tail word endMs preservation
    const qishuiStructured = extractQishuiLyricsBundle({
      lyric: {
        lrc: '[00:01.00]孤勇者',
        sentences: [
          {
            startMs: 1000,
            endMs: 3600,
            words: [
              { text: '孤', startMs: 1000, endMs: 1400 },
              { text: '勇', startMs: 1400, endMs: 2100 },
              { text: '者', startMs: 2100, endMs: 3550 },
            ],
          },
        ],
      },
    });
    expect(qishuiStructured?.primary).toContain('(2100,1450,0)者');
    expect(qishuiStructured?.hintFormat).toBe('yrc');
    const qishuiParsed = parseYrc(qishuiStructured!.primary);
    expect(qishuiParsed.lines[0].words?.[2]).toEqual({ text: '者', startMs: 2100, endMs: 3550 });

    const qishuiKrcPriority = extractQishuiLyricsBundle({
      lyric: {
        krc: '[1200,2400]<0,600,0>冬<600,800,0>眠',
        lrc: '[00:01.20]冬眠',
      },
    });
    expect(qishuiKrcPriority?.primary).toContain('<0,600,0>冬');
    expect(qishuiKrcPriority?.hintFormat).toBe('krc');

    // 1E. Apple TTML
    const ttml = `
      <tt><body><div>
        <p begin="00:02.000" end="00:04.500">
          <span begin="00:02.000" end="00:02.800">夜</span>
          <span begin="00:02.800" end="00:04.500">空</span>
        </p>
      </div></body></tt>
    `;
    const ttmlParsed = parseTtml(ttml);
    expect(hasVerbatimWordLyrics(ttmlParsed)).toBe(true);
    expect(ttmlParsed.lines[0].words).toEqual([
      { text: '夜', startMs: 2000, endMs: 2800 },
      { text: '空', startMs: 2800, endMs: 4500 },
    ]);
  });

  it('Gate 2: CanonicalCharTimeline Unicode Grapheme two-pointer alignment has 0 shift on mixed CJK/English, punctuation, prefixes, and Emoji', () => {
    // 2A. Mixed CJK/English + asymmetric spaces + parentheses omitted from words[]
    const mixedLine = {
      startMs: 1000,
      endMs: 5200,
      text: 'Baby 我 爱 你 (Forever!)',
      words: [
        { text: 'Baby', startMs: 1000, endMs: 1600 },
        { text: '我', startMs: 1800, endMs: 2400 },
        { text: '爱', startMs: 2400, endMs: 3200 },
        { text: '你', startMs: 3200, endMs: 3700 },
        { text: 'Forever', startMs: 3800, endMs: 5000 },
      ],
    };
    const evalMixed = evaluateCanonicalLine(mixedLine, 2800);
    expect(evalMixed.hasVerbatimTiming).toBe(true);
    const wo = evalMixed.chars.find((c) => c.char === '我')!;
    const ai = evalMixed.chars.find((c) => c.char === '爱')!;
    const ni = evalMixed.chars.find((c) => c.char === '你')!;
    const fChar = evalMixed.chars.find((c) => c.char === 'F')!;
    expect(wo.startMs).toBe(1800);
    expect(wo.endMs).toBe(2400);
    expect(ai.startMs).toBe(2400);
    expect(ai.endMs).toBe(3200);
    expect(ai.progress01).toBeCloseTo(0.5, 4);
    expect(ni.startMs).toBe(3200);
    expect(ni.progress01).toBe(0);
    expect(fChar.startMs).toBe(3800);

    // 2B. Speaker prefix `男：` present in display text but absent in words[]
    const prefixLine = {
      startMs: 1000,
      endMs: 4000,
      text: '男：你是我',
      words: [
        { text: '你', startMs: 1200, endMs: 1900 },
        { text: '是', startMs: 1900, endMs: 2500 },
        { text: '我', startMs: 2500, endMs: 3800 },
      ],
    };
    const evalPrefix = evaluateCanonicalLine(prefixLine, 2200);
    expect(evalPrefix.hasVerbatimTiming).toBe(true);
    expect(evalPrefix.chars.find((c) => c.char === '你')?.startMs).toBe(1200);
    expect(evalPrefix.chars.find((c) => c.char === '是')?.startMs).toBe(1900);
    expect(evalPrefix.chars.find((c) => c.char === '我')?.startMs).toBe(2500);

    // 2C. Multi-codepoint ZWJ Emoji grapheme integrity
    const emojiText = '星👨‍👩‍👧‍👦海';
    expect(splitGraphemes(emojiText)).toEqual(['星', '👨‍👩‍👧‍👦', '海']);
    const emojiLine = {
      startMs: 500,
      endMs: 2500,
      text: emojiText,
      words: [
        { text: '星', startMs: 500, endMs: 1100 },
        { text: '👨‍👩‍👧‍👦', startMs: 1100, endMs: 1700 },
        { text: '海', startMs: 1700, endMs: 2400 },
      ],
    };
    const evalEmoji = evaluateCanonicalLine(emojiLine, 2050);
    expect(evalEmoji.chars).toHaveLength(3);
    expect(evalEmoji.chars[2].char).toBe('海');
    expect(evalEmoji.chars[2].startMs).toBe(1700);
    expect(evalEmoji.chars[2].progress01).toBeCloseTo(0.5, 4);

    // 2D. timingRev changes immediately when line.words arrives
    const revBefore = computeLineTimingRev({ startMs: 1000, endMs: 4000, text: '你是我' });
    const revAfter = computeLineTimingRev(prefixLine);
    expect(revAfter).not.toBe(revBefore);
  });

  it('Gate 3: 5ms Acoustic Forced Aligner v2 locates non-uniform vocal onsets within <= ±25ms under heavy 90Hz kick interference', () => {
    const sampleRate = 16000;
    const totalSec = 9.0;
    const totalSamples = Math.floor(sampleRate * totalSec);
    const left = new Float32Array(totalSamples);
    const right = new Float32Array(totalSamples);

    // 1. Add loud 90Hz kick drums every 500ms (including during pauses & instrumental tail!)
    for (let kickSec = 0.5; kickSec < 8.5; kickSec += 0.5) {
      const startSample = Math.floor(kickSec * sampleRate);
      const kickLen = Math.floor(0.14 * sampleRate);
      for (let k = 0; k < kickLen && startSample + k < totalSamples; k++) {
        const dt = k / sampleRate;
        const env = Math.exp(-dt * 28);
        const kick = Math.sin(2 * Math.PI * 90 * dt) * env * 0.68;
        left[startSample + k] += kick;
        right[startSample + k] += kick;
      }
    }

    // 2. Add wide-panned accompaniment pad (anti-phase L/R) to verify Mid/Side center vocal isolation
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const sidePad = Math.sin(2 * Math.PI * 520 * t) * 0.16;
      left[i] += sidePad;
      right[i] -= sidePad;
    }

    // 3. Synthesize extreme non-uniform center-panned vocal syllables (formants + consonant burst)
    const groundTruth = [
      { char: '冬', startMs: 1120, endMs: 2720 }, // long 1600ms sustain!
      // 450ms breath silence (2720..3170ms)
      { char: '眠', startMs: 3170, endMs: 3360 },
      { char: '在', startMs: 3360, endMs: 3580 },
      { char: '雪', startMs: 3580, endMs: 3810 },
      { char: '夜', startMs: 3810, endMs: 4180 },
    ];

    for (let sIdx = 0; sIdx < groundTruth.length; sIdx++) {
      const syl = groundTruth[sIdx];
      const s0 = Math.floor((syl.startMs / 1000) * sampleRate);
      const s1 = Math.floor((syl.endMs / 1000) * sampleRate);
      const dur = Math.max(1, s1 - s0);
      for (let n = 0; n < dur && s0 + n < totalSamples; n++) {
        const dt = n / sampleRate;
        const remain = (dur - n) / sampleRate;
        const attack = Math.min(1, dt / 0.008);
        const release = Math.min(1, remain / 0.015);
        // Consonant high-frequency burst in first 22ms + rich vocal formants (680Hz, 1420Hz, 2450Hz)
        const consonant = dt < 0.022 ? Math.sin(2 * Math.PI * 3400 * dt) * (1 - dt / 0.022) * 0.36 : 0;
        const vowel =
          (Math.sin(2 * Math.PI * 680 * dt) * 0.44 +
            Math.sin(2 * Math.PI * 1420 * dt) * 0.30 +
            Math.sin(2 * Math.PI * 2450 * dt) * 0.18) *
          attack *
          release;
        const sample = vowel + consonant;
        left[s0 + n] += sample;
        right[s0 + n] += sample;
      }
    }

    const env = extractVocalEnvelopeFromPcm({ left, right }, sampleRate);
    expect(env.hopMs).toBe(5);

    const lineOnlyLrc: ParsedLyrics = {
      format: 'lrc',
      offsetMs: 0,
      lines: [
        {
          startMs: 1000,
          endMs: 8000,
          text: '冬眠在雪夜',
        },
      ],
    };

    const aligned = alignLyricsToVocalEnvelope(lineOnlyLrc, env);
    const words = aligned.lines[0].words ?? [];
    expect(words).toHaveLength(groundTruth.length);

    const errorsMs = words.map((w, idx) => Math.abs(w.startMs - groundTruth[idx].startMs));
    const maxErrMs = Math.max(...errorsMs);
    const meanErrMs = errorsMs.reduce((a, b) => a + b, 0) / errorsMs.length;
    console.info(
      `[True-Sync Gate 3] per-char startMs errors: ${words
        .map((w, idx) => `${w.text}(truth=${groundTruth[idx].startMs}ms,pred=${w.startMs}ms,Δ=${w.startMs - groundTruth[idx].startMs}ms)`)
        .join(' | ')} | mean=${meanErrMs.toFixed(1)}ms max=${maxErrMs}ms tailEnd=${words[words.length - 1].endMs}ms`
    );
    for (let i = 0; i < groundTruth.length; i++) {
      expect(errorsMs[i], `char[${i}] '${groundTruth[i].char}' startMs=${words[i].startMs} vs truth=${groundTruth[i].startMs}`).toBeLessThanOrEqual(25);
    }

    // Verify vocal-close knee truncation prevents dragging into the 4180..8000ms instrumental tail!
    const lastEnd = words[words.length - 1].endMs;
    expect(lastEnd).toBeLessThan(4800);
  });

  it('Gate 4: Acoustic Ear-Time Clock deducts hardware/DSP/device latency and extrapolates 0.75x / 1.25x with zero steady-state lag', () => {
    const totalLatency = computeAcousticOutputLatencySec({
      baseLatencySec: 0.015,
      outputLatencySec: 0.095,
      dspChainLatencySec: 0.005,
      deviceUserTrimMs: 0,
      displayLeadSec: 0,
    });
    expect(totalLatency).toBeCloseTo(0.115, 5);

    const clock = new PlaybackClock();
    clock.update(10.0, 180.0, false, true, { playbackRate: 1.0, outputLatencySec: totalLatency });
    expect(clock.getRawMediaTimeSec()).toBeCloseTo(10.0, 4);
    expect(clock.getAudibleTimeSec()).toBeCloseTo(10.0 - 0.115, 4);
    expect(clock.getRawMediaTimeSec() - clock.getAudibleTimeSec()).toBeCloseTo(0.115, 4);

    // Rate-aware zero-steady-state-error extrapolation at 0.75x and 1.25x
    const origNow = performance.now.bind(performance);
    let fakeNow = 1000;
    performance.now = () => fakeNow;
    try {
      clock.update(20.0, 180.0, true, true, { playbackRate: 0.75, outputLatencySec: 0.08 });
      fakeNow += 200; // +0.2s real time -> +0.15s media time at 0.75x (within 280ms stall guard)
      expect(clock.getRawMediaTimeSec()).toBeCloseTo(20.15, 4);
      expect(clock.getAudibleTimeSec()).toBeCloseTo(20.15 - 0.08, 4);

      // Update with slightly drifted media anchor (+40ms) -> zero steady-state lag (snaps cleanly, no 0.35 damping lag)
      clock.update(20.19, 180.0, true, false, { playbackRate: 1.25, outputLatencySec: 0.08 });
      expect(clock.getRawMediaTimeSec()).toBeCloseTo(20.19, 4);
      fakeNow += 200; // +0.2s real time -> +0.25s media time at 1.25x
      expect(clock.getRawMediaTimeSec()).toBeCloseTo(20.44, 4);
      expect(clock.getAudibleTimeSec()).toBeCloseTo(20.44 - 0.08, 4);
    } finally {
      performance.now = origNow;
    }
  });

  it('Gate 5: Zero-speedup piecewise consistency across CanonicalCharTimeline, evaluateTokenStates, and ALL stage modes/layers', () => {
    // 5A. Non-uniform verbatim line where char 0 occupies 70% of line (0..2800ms)
    const nonUniformLine = {
      startMs: 0,
      endMs: 4000,
      text: '我爱着你',
      words: [
        { text: '我', startMs: 0, endMs: 2800 },
        { text: '爱', startMs: 2800, endMs: 3200 },
        { text: '着', startMs: 3200, endMs: 3600 },
        { text: '你', startMs: 3600, endMs: 4000 },
      ],
    };

    // At t = 1400ms (midpoint of char 0), char 0 is 50%, chars 1..3 are strictly 0%
    const evalMid = evaluateCanonicalLine(nonUniformLine, 1400);
    expect(evalMid.chars[0].progress01).toBeCloseTo(0.5, 4);
    expect(evalMid.chars[1].progress01).toBe(0);
    expect(evalMid.chars[2].progress01).toBe(0);
    expect(evalMid.chars[3].progress01).toBe(0);
    expect(evalMid.activeCharFloat).toBeCloseTo(0.5, 4);
    expect(evalMid.activeCharFloat).toBeLessThan(1.0);

    // Multi-char token evaluation must compose piecewise from inner chars (NOT 1400/4000 = 0.35!)
    const tokens = tokenizeLyricLine(nonUniformLine, {
      overrideKey: 'non-uniform-gate5',
      overrideCache: undefined,
    });
    expect(tokens.length).toBeGreaterThan(0);
    const singleWholeToken = [
      {
        ...tokens[0],
        text: '我爱着你',
        startMs: 0,
        endMs: 4000,
        durationMs: 4000,
        chars: nonUniformLine.words.map((w) => ({ char: w.text, startMs: w.startMs, endMs: w.endMs })),
      },
    ];
    const tokenStates = evaluateTokenStates(singleWholeToken, 1400);
    expect(tokenStates[0].progress).toBeCloseTo(0.125, 4); // (0.5 + 0 + 0 + 0) / 4 = 0.125
    expect(tokenStates[0].charProgresses).toEqual([0.5, 0, 0, 0]);

    // 5B. Static codebase gate across ALL layered lyric layers & ALL standalone Cinema/2D modes
    const root = path.resolve(__dirname, '..', '..');
    const layerFiles = listTsxRecursive(path.join(root, 'apps', 'renderer', 'src', 'stage', 'lyrics-layers'));
    const modeFiles = listTsxRecursive(path.join(root, 'apps', 'renderer', 'src', 'stage', 'modes'));

    const forbiddenPatterns: Array<{ name: string; re: RegExp }> = [
      { name: 'lineProgress * 1.45', re: /lineProgress\s*\*\s*1\.45/ },
      { name: 'lineProgress * 2.4', re: /lineProgress\s*\*\s*2\.4/ },
      { name: 'lineProgress * 2.35', re: /lineProgress\s*\*\s*2\.35/ },
      { name: 'decodeElapsed / 0.55', re: /decodeElapsed\s*\/\s*0\.55/ },
      { name: 'lineProgress + 0.06', re: /lineProgress\s*\+\s*0\.06/ },
      { name: 'prog + 0.08', re: /prog\s*\+\s*0\.08/ },
    ];

    for (const file of [...layerFiles, ...modeFiles]) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(root, file);
      for (const pat of forbiddenPatterns) {
        expect(pat.re.test(content), `Forbidden speedup hack "${pat.name}" found in ${rel}`).toBe(false);
      }
      if (content.includes('tokenizeSampledLyricState(') && content.includes('const lineKey')) {
        expect(
          content.includes('timingRev'),
          `Token-cached stage layer ${rel} MUST include timingRev in lineKey`
        ).toBe(true);
      }
    }
  });

  it('Gate 6: Forward & Reverse Edition/Artist Anti-Mismatch & Android Cache Self-Healing', async () => {
    const { AndroidBridge } = await import('../../packages/android-bridge/src/android-bridge');
    const bridge = new AndroidBridge({}) as unknown as {
      isCachedLyricEditionMismatched: (
        track: { title?: string; artist?: string; album?: string; durationMs: number },
        lyrics: ParsedLyrics
      ) => boolean;
    };

    const studioTrack = { title: '妈妈的话', artist: 'Zyboy忠宇', album: '妈妈的话', durationMs: 170_371 };

    // 6A. Forward rejection: stale cached DJ remix for studio track MUST be invalidated
    expect(
      bridge.isCachedLyricEditionMismatched(studioTrack, {
        format: 'krc',
        offsetMs: 0,
        sourceLabel: '真逐字 · 酷狗音乐逐字歌词 (KRC)',
        lines: [
          { startMs: 0, endMs: 472, text: '妈妈的话(DJ 版)-Zyboy 忠宇' },
          { startMs: 970, endMs: 1169, text: '编曲：DJ 阿卓' },
        ],
      })
    ).toBe(true);

    // 6B. Forward rejection: oversized 230s studio lyric cached for 172s acoustic track MUST be invalidated
    expect(
      bridge.isCachedLyricEditionMismatched(
        { title: '离别开出花（弹唱版）', artist: '就是南方凯', album: '离别开出花（弹唱版）', durationMs: 172_722 },
        {
          format: 'yrc',
          offsetMs: 0,
          sourceLabel: '真逐字 · 网易云音乐歌词',
          lines: [
            { startMs: 20_830, endMs: 25_000, text: '坐上那朵离家的云霞' },
            { startMs: 220_000, endMs: 229_500, text: '尾声' },
          ],
        }
      )
    ).toBe(true);

    // 6C. Reverse zero-false-positive: studio lyric containing legal notice "未经著作权人许可，不得翻唱、翻录或使用" MUST NOT be rejected!
    expect(
      bridge.isCachedLyricEditionMismatched(studioTrack, {
        format: 'lrc',
        offsetMs: 0,
        sourceLabel: 'QQ 音乐歌词',
        lines: [
          { startMs: 0, endMs: 3600, text: '妈妈的话 - Zyboy忠宇' },
          { startMs: 8350, endMs: 9750, text: '制作公司：音炬文化' },
          { startMs: 13_000, endMs: 15_000, text: '（未经著作权人许可，不得翻唱、翻录或使用）' },
          { startMs: 18_500, endMs: 22_000, text: '从小的时候就经常听我妈妈讲' },
        ],
      })
    ).toBe(false);

    // 6D. Reverse zero-false-positive: artist name containing "DJ" (e.g. DJ Snake) MUST NOT be rejected as a DJ Remix!
    expect(
      bridge.isCachedLyricEditionMismatched(
        { title: 'Let Me Love You', artist: 'DJ Snake', album: 'Encore', durationMs: 205_946 },
        {
          format: 'krc',
          offsetMs: 0,
          sourceLabel: '真逐字 · 酷狗音乐逐字歌词 (KRC)',
          lines: [
            { startMs: 0, endMs: 4000, text: 'DJ Snake、Justin Bieber - Let Me Love You' },
            { startMs: 9277, endMs: 11_600, text: 'I used to believe' },
          ],
        }
      )
    ).toBe(false);

    // 6E. Reverse zero-false-positive: user-edited / local sibling lyrics are NEVER discarded automatically
    expect(
      bridge.isCachedLyricEditionMismatched(studioTrack, {
        format: 'lrc',
        offsetMs: 0,
        sourceLabel: '手机本地歌词',
        lines: [{ startMs: 0, endMs: 2000, text: '妈妈的话(DJ 版)' }],
      })
    ).toBe(false);
  });

  it('Gate 7: Zero breath-gap pre-lighting across all Cinema/Layered stages, zero baseLatency double-counting, and provider offsetMs preservation', () => {
    // 7A. During a mid-line breath pause (36523..37384ms), upcoming char '想' MUST stay inactive (never pre-lit!)
    const breathLine = {
      startMs: 33347,
      endMs: 41282,
      text: '你要飞去哪 想家的孩子啊',
      words: [
        { startMs: 33347, endMs: 33903, text: '你' },
        { startMs: 33903, endMs: 34708, text: '要' },
        { startMs: 34708, endMs: 35612, text: '飞' },
        { startMs: 35612, endMs: 35965, text: '去' },
        { startMs: 35965, endMs: 36523, text: '哪 ' },
        { startMs: 37384, endMs: 37840, text: '想' },
        { startMs: 37840, endMs: 38200, text: '家' },
        { startMs: 38200, endMs: 38500, text: '的' },
        { startMs: 38500, endMs: 39100, text: '孩' },
        { startMs: 39100, endMs: 39800, text: '子' },
        { startMs: 39800, endMs: 41282, text: '啊' },
      ],
    };
    const gapEval = evaluateCanonicalLine(breathLine, 36900, breathLine.text);
    const xiangState = gapEval.chars.find((c) => c.char === '想');
    expect(xiangState).toBeDefined();
    expect(xiangState!.isActive).toBe(false);
    expect(xiangState!.isSung).toBe(false);
    expect(xiangState!.progress01).toBe(0);

    // 7B. All 13 upgraded Cinema & Layered stages must consume exact charStates/charProgresses (no floor(activeFloat) pre-lighting)
    const upgradedModes = [
      'apps/renderer/src/stage/modes/cinema/CinemaFilmStripMode.tsx',
      'apps/renderer/src/stage/modes/cinema/VinylChronicleMode.tsx',
      'apps/renderer/src/stage/modes/cinema/PointcloudTunnelMode.tsx',
      'apps/renderer/src/stage/modes/cinema/PosterAtlasWallMode.tsx',
      'apps/renderer/src/stage/modes/cinema/RisographZineMode.tsx',
      'apps/renderer/src/stage/modes/cinema/KowloonDioramaMode.tsx',
      'apps/renderer/src/stage/modes/cinema/HanabiPopPvMode.tsx',
      'apps/renderer/src/stage/modes/cinema/OrigamiPrismTheatreMode.tsx',
      'apps/renderer/src/stage/modes/cinema/OscilloscopeBloomLabMode.tsx',
      'apps/renderer/src/stage/modes/cinema/PoeticObliqueDuetMode.tsx',
      'apps/renderer/src/stage/lyrics-layers/diorama/UkiyoeScreenLayer.tsx',
      'apps/renderer/src/stage/lyrics-layers/optical/FerrofluidPulseLayer.tsx',
      'apps/renderer/src/stage/lyrics-layers/spatial3d/MobiusRibbonLayer.tsx',
    ];
    for (const relPath of upgradedModes) {
      const src = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      expect(src, `${relPath} must not pre-light via Math.floor(activeFloat)`).not.toMatch(
        /Math\.floor\(\s*(?:sampled\.|lyricState\.)?active(?:Char)?Float\s*\)/
      );
      expect(src, `${relPath} must not drift via activeFloat - idx`).not.toMatch(
        /active(?:Char)?Float\s*-\s*(?:c|globalIdx|cIdx|charOffset|c1Len)\b/
      );
      expect(src, `${relPath} must not use fuzzy abs(i - activeFloat)`).not.toMatch(
        /Math\.abs\([^)]*active(?:Char)?Float[^)]*\)/
      );
    }

    // 7C. AudioCraftEngine must subtract baseLat from getOutputTimestamp() delta, EMA-smooth it, and reset on devicechange
    const engineSrc = fs.readFileSync(path.resolve(process.cwd(), 'apps/renderer/src/audio/AudioCraftEngine.ts'), 'utf8');
    expect(engineSrc).toContain('smoothedTimestampLatencySec');
    expect(engineSrc).toContain('this.smoothedTimestampLatencySec - baseLat');
    const recoverSlice = engineSrc.slice(
      engineSrc.indexOf('private async recoverAudioDevice'),
      engineSrc.indexOf('private syncImmersiveEngines')
    );
    expect(recoverSlice).toContain('this.smoothedTimestampLatencySec = -1');
    expect(recoverSlice).toContain('playbackClock.setOutputLatencySec');

    // 7D. Desktop core-service & Android bridge must preserve provider-level offsetMs in BOTH loadForTrack and upgradeVerbatim
    const coreSrc = fs.readFileSync(path.resolve(process.cwd(), 'apps/core-service/src/index.ts'), 'utf8');
    expect(coreSrc).toContain('(parsed.offsetMs || 0) + provLrc.offsetMs');
    expect(coreSrc).toContain('(parsed.offsetMs || 0) + crossRaw.offsetMs');
    const androidSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'packages/android-bridge/src/android-bridge.ts'),
      'utf8'
    );
    expect(androidSrc).toContain('(parsed.offsetMs || 0) + crossRaw.offsetMs');

    // 7E. Grapheme-exact clause lookup maps multi-codepoint ZWJ emoji without UTF-16 offset drift
    const zwjLine = evaluateCanonicalLine(
      {
        startMs: 0,
        endMs: 3000,
        text: '星👨‍👩‍👧‍👦海 梦里',
      },
      1500
    );
    const clause1 = splitGraphemes('星👨‍👩‍👧‍👦海');
    const clause2 = splitGraphemes('梦里');
    expect(findClauseCharOffset(zwjLine.chars, clause1, 0)).toBe(0);
    expect(findClauseCharOffset(zwjLine.chars, clause2, clause1.length)).toBe(4);
  });
});
