// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune True-Sync v2.2 — Tier-A Local Offline Neural CTC Phoneme Forced Aligner
 *
 * Components:
 * 1. Pure Deterministic Line-Corridor Constrained CTC Viterbi Forced Alignment Kernel:
 *    - Accepts any `[T, V]` 20ms-frame phoneme posterior matrix + bilingual ZH/EN/JA/KO G2P phoneme targets
 *    - Elastic line corridor `[lineStart - 1600ms, lineEnd + 1200ms]` cleanly absorbs 1.2s+ LRC shifts
 *    - Supports `<blank>` breath pauses, held notes, and seamless legato skip-blank transitions
 *    - Optional +-5ms acoustic onset knee micro-refinement
 * 2. On-Demand Apache-2.0 / MIT INT8 Quantized ONNX CTC Model Manager:
 *    - Stored strictly in `<userData>/models/true-sync-v2/` (NEVER bundled into the main installer!)
 *    - Strict HTTPS-only download + streaming SHA-256 verification (deletes `.part` immediately on error)
 *    - Optional `onnxruntime-node` / `onnxruntime-web` dynamic loading; transparent Tier-B fallback when absent
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  audioBufferMsToLyricMs,
  lyricMsToAudioBufferMs,
  TRUE_SYNC_ALIGNER_VERSION,
  type LyricLine,
  type LyricSyllable,
  type LyricWord,
  type ParsedLyrics,
  type TrueSyncModelStatus,
} from '@meloharbor/shared';
import { syllabifyLine, type SyllableAtom } from '@meloharbor/library';

const require = createRequire(import.meta.url);

// ---- Deterministic Bilingual G2P (ZH / EN / JA / KO -> CTC Phone Tokens) ----

const ZH_INITIALS = [
  'zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h',
  'j', 'q', 'x', 'r', 'z', 'c', 's', 'y', 'w',
];

const EN_DIGRAPH_PHONES: Array<[string, string]> = [
  ['tion', 'SH AH N'],
  ['sion', 'ZH AH N'],
  ['igh', 'AY'],
  ['tch', 'CH'],
  ['th', 'TH'],
  ['sh', 'SH'],
  ['ch', 'CH'],
  ['ph', 'F'],
  ['wh', 'W'],
  ['ng', 'NG'],
  ['qu', 'K W'],
  ['ck', 'K'],
  ['ee', 'IY'],
  ['ea', 'IY'],
  ['oo', 'UW'],
  ['ou', 'AW'],
  ['ow', 'OW'],
  ['ai', 'EY'],
  ['ay', 'EY'],
  ['oi', 'OY'],
  ['oy', 'OY'],
  ['au', 'AO'],
  ['aw', 'AO'],
  ['ar', 'AA R'],
  ['er', 'ER'],
  ['ir', 'ER'],
  ['ur', 'ER'],
  ['or', 'AO R'],
];

const EN_CHAR_PHONES: Record<string, string> = {
  a: 'AE', b: 'B', c: 'K', d: 'D', e: 'EH', f: 'F', g: 'G', h: 'HH',
  i: 'IH', j: 'JH', k: 'K', l: 'L', m: 'M', n: 'N', o: 'AA', p: 'P',
  q: 'K', r: 'R', s: 'S', t: 'T', u: 'AH', v: 'V', w: 'W', x: 'K S',
  y: 'Y', z: 'Z',
};

let cachedPinyinFn: ((s: string, opts?: Record<string, unknown>) => string[]) | null | undefined;
function tryGetPinyin(): ((s: string, opts?: Record<string, unknown>) => string[]) | null {
  if (cachedPinyinFn !== undefined) return cachedPinyinFn;
  try {
    const mod = require('pinyin-pro') as { pinyin?: (s: string, opts?: Record<string, unknown>) => string[] };
    cachedPinyinFn = typeof mod?.pinyin === 'function' ? mod.pinyin : null;
  } catch {
    cachedPinyinFn = null;
  }
  return cachedPinyinFn;
}

/**
 * Converts a single spoken syllable (`SyllableAtom`) into deterministic phoneme tokens
 * suitable for bilingual CTC forced alignment.
 */
export function syllableToPhonemes(atom: Pick<SyllableAtom, 'text' | 'lang'>): string[] {
  const raw = (atom.text || '').trim();
  if (!raw) return [];

  if (atom.lang === 'zh') {
    const pyFn = tryGetPinyin();
    let py = '';
    if (pyFn) {
      try {
        py = (pyFn(raw, { toneType: 'none', type: 'array' })[0] || '').toLowerCase().replace(/[^a-zv]/g, '');
      } catch {
        py = '';
      }
    }
    if (!py) return [raw];
    for (const init of ZH_INITIALS) {
      if (py.startsWith(init) && py.length > init.length) {
        return [init, py.slice(init.length)];
      }
    }
    return [py];
  }

  if (atom.lang === 'en') {
    const lower = raw.toLowerCase().replace(/[^a-z]/g, '');
    if (!lower) return [];
    const phones: string[] = [];
    let i = 0;
    while (i < lower.length) {
      let matched = false;
      for (const [pat, ph] of EN_DIGRAPH_PHONES) {
        if (lower.startsWith(pat, i)) {
          phones.push(...ph.split(' '));
          i += pat.length;
          matched = true;
          break;
        }
      }
      if (!matched) {
        const mapped = EN_CHAR_PHONES[lower[i]];
        if (mapped) phones.push(...mapped.split(' '));
        i++;
      }
    }
    return phones.length > 0 ? phones : [lower.toUpperCase()];
  }

  // Japanese / Korean / other -> normalized syllable token
  return [raw.normalize('NFKC')];
}

export interface CtcSyllableTarget {
  text: string;
  charStart: number;
  charEnd: number;
  lang?: SyllableAtom['lang'];
  phonemes: string[];
}

export interface CtcLineTargetSpec {
  lineIndex: number;
  line: LyricLine;
  /** Optional explicit syllable+phoneme specs (if omitted, generated automatically via syllabifyLine + G2P) */
  syllables?: CtcSyllableTarget[];
}

export interface CtcForcedAlignOptions {
  /** `[T, V]` flattened row-major Float32Array (frame t * vocabSize + v) OR array of T Float32Arrays */
  posteriors: Float32Array | Float32Array[];
  numFrames: number;
  vocabSize: number;
  /** Phoneme token -> vocabulary index map */
  vocab: Record<string, number> | Map<string, number>;
  /** Blank token ID (default 0) */
  blankId?: number;
  /** Frame step in ms (default 20ms for 50Hz CTC models) */
  frameMs?: number;
  /** True when `posteriors` already contain log-probabilities; false for linear probabilities [0..1] */
  isLogProb?: boolean;
  /** Elastic corridor lead padding before line.startMs (default 1600ms) */
  corridorLeadMs?: number;
  /** Elastic corridor trail padding after line.endMs (default 1200ms) */
  corridorTrailMs?: number;
  /** Optional 5ms acoustic onset curve for +-5ms onset knee micro-refinement */
  acousticOnset?: { hopMs: number; onset: Float32Array };
  /** Optional explicit per-line syllable/phoneme overrides keyed by line index */
  lineSyllableOverrides?: Map<number, CtcSyllableTarget[]>;
  /** Optional max audio ms to align (e.g. 30000 for first-30s priority fast pass) */
  maxAudioMs?: number;
}

export interface CtcAlignedLineResult {
  lineIndex: number;
  aligned: boolean;
  avgLogProb: number;
  words: LyricWord[];
}

export interface CtcForcedAlignResult {
  lyrics: ParsedLyrics;
  alignedLineCount: number;
  eligibleLineCount: number;
  confidence: number;
  lineResults: CtcAlignedLineResult[];
}

function resolveTokenId(
  vocab: Record<string, number> | Map<string, number>,
  token: string,
  vocabSize: number,
  blankId: number
): number | null {
  const get = (k: string): number | undefined =>
    vocab instanceof Map ? vocab.get(k) : vocab[k];
  const candidates = [token, token.toLowerCase(), token.toUpperCase()];
  for (const c of candidates) {
    const id = get(c);
    if (typeof id === 'number' && Number.isInteger(id) && id >= 0 && id < vocabSize && id !== blankId) {
      return id;
    }
  }
  const unk = get('<unk>') ?? get('[UNK]') ?? get('UNK');
  if (typeof unk === 'number' && Number.isInteger(unk) && unk >= 0 && unk < vocabSize && unk !== blankId) {
    return unk;
  }
  return null;
}

/**
 * Pure Deterministic Line-Corridor Constrained CTC Viterbi Forced Aligner.
 *
 * Aligns every syllable's phoneme sequence against a `[T, V]` 20ms-frame posterior matrix inside
 * elastic line corridors `[lineStart - 1600ms, lineEnd + 1200ms]`, accurately modeling:
 * - `<blank>` mid-line breath pauses and silence gaps
 * - Sustained / held vowels (self-loops on phoneme states)
 * - Seamless legato phone-to-phone transitions (CTC skip-blank edges)
 * - Optional +-5ms acoustic knee refinement
 */
export function runLineCorridorCtcViterbi(
  lyrics: ParsedLyrics,
  options: CtcForcedAlignOptions
): CtcForcedAlignResult {
  const { posteriors, numFrames, vocabSize, vocab } = options;
  const blankId = options.blankId ?? 0;
  const frameMs = Math.max(5, Math.min(50, options.frameMs ?? 20));
  const isLogProb = Boolean(options.isLogProb);
  const corridorLeadMs = Math.max(200, options.corridorLeadMs ?? 1600);
  const corridorTrailMs = Math.max(200, options.corridorTrailMs ?? 1200);
  const totalAudioMs = numFrames * frameMs;
  const maxAudioMs = options.maxAudioMs !== undefined ? Math.min(totalAudioMs, options.maxAudioMs) : totalAudioMs;

  if (!lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0 || numFrames < 2 || vocabSize < 2) {
    return {
      lyrics,
      alignedLineCount: 0,
      eligibleLineCount: 0,
      confidence: 0,
      lineResults: [],
    };
  }

  const getLogProb = (t: number, tokenId: number): number => {
    const rawVal = Array.isArray(posteriors)
      ? (posteriors[t]?.[tokenId] ?? (isLogProb ? -30 : 1e-12))
      : (posteriors[t * vocabSize + tokenId] ?? (isLogProb ? -30 : 1e-12));
    if (isLogProb) {
      return Number.isFinite(rawVal) ? Math.max(-40, Math.min(0, rawVal)) : -30;
    }
    const p = Number.isFinite(rawVal) ? Math.max(1e-12, Math.min(1, rawVal)) : 1e-12;
    return Math.log(p);
  };

  const refineOnsetWithAcousticKnee = (audioMs: number): number => {
    const ac = options.acousticOnset;
    if (!ac || !ac.onset || ac.onset.length < 4 || ac.hopMs <= 0) return audioMs;
    const centerF = Math.round(audioMs / ac.hopMs);
    const radiusF = Math.max(1, Math.round(5 / ac.hopMs));
    const fLo = Math.max(0, centerF - radiusF);
    const fHi = Math.min(ac.onset.length - 1, centerF + radiusF);
    let bestF = centerF;
    let bestVal = centerF >= 0 && centerF < ac.onset.length ? ac.onset[centerF] : 0;
    for (let f = fLo; f <= fHi; f++) {
      if (ac.onset[f] > bestVal * 1.08) {
        bestVal = ac.onset[f];
        bestF = f;
      }
    }
    const refined = bestF * ac.hopMs;
    return Math.abs(refined - audioMs) <= 5 ? refined : audioMs;
  };

  const NEG_INF = -1e12;
  let prevAlignedEndAudioMs = 0;
  let eligibleLineCount = 0;
  let alignedLineCount = 0;
  let scoreSum = 0;
  const lineResults: CtcAlignedLineResult[] = [];
  const nextLines: LyricLine[] = lyrics.lines.slice();

  for (let lineIdx = 0; lineIdx < lyrics.lines.length; lineIdx++) {
    const line = lyrics.lines[lineIdx];
    const trimmed = (line?.text || '').trim();
    if (!trimmed || line.kind === 'credit' || line.kind === 'interlude') {
      continue;
    }

    const lineStartAudioMs = Math.max(0, lyricMsToAudioBufferMs(line.startMs, lyrics));
    const lineEndAudioMs = Math.max(lineStartAudioMs + 200, lyricMsToAudioBufferMs(line.endMs, lyrics));
    if (lineStartAudioMs > maxAudioMs) {
      continue;
    }

    // Build syllable targets and map each phoneme to vocab ID
    const allAtoms = syllabifyLine(line.text);
    const overrideSyls = options.lineSyllableOverrides?.get(lineIdx);
    const spokenTargets: CtcSyllableTarget[] = overrideSyls
      ? overrideSyls
      : allAtoms
          .filter((a) => !a.isNonSpoken)
          .map((a) => ({
            text: a.text,
            charStart: a.charStart,
            charEnd: a.charEnd,
            lang: a.lang,
            phonemes: syllableToPhonemes(a),
          }));

    if (spokenTargets.length === 0) continue;
    eligibleLineCount++;

    const phoneTokenIds: number[] = [];
    const sylPhoneRanges: Array<{ pStart: number; pEnd: number }> = [];
    let unmappedCount = 0;

    for (const syl of spokenTargets) {
      const pStart = phoneTokenIds.length;
      for (const ph of syl.phonemes) {
        const tid = resolveTokenId(vocab, ph, vocabSize, blankId);
        if (tid !== null) {
          phoneTokenIds.push(tid);
        } else {
          unmappedCount++;
        }
      }
      if (phoneTokenIds.length === pStart) {
        // Fallback: try whole syllable string as a single vocab token
        const wholeId = resolveTokenId(vocab, syl.text, vocabSize, blankId);
        if (wholeId !== null) {
          phoneTokenIds.push(wholeId);
        } else {
          unmappedCount++;
        }
      }
      sylPhoneRanges.push({
        pStart,
        pEnd: phoneTokenIds.length > pStart ? phoneTokenIds.length - 1 : pStart - 1,
      });
    }

    const M = phoneTokenIds.length;
    if (M === 0 || unmappedCount > M) {
      lineResults.push({ lineIndex: lineIdx, aligned: false, avgLogProb: -30, words: line.words ?? [] });
      continue;
    }

    // Elastic line corridor: [lineStart - 1600ms, lineEnd + 1200ms] bounded by prevAlignedEnd & nextLine corridor
    const nextLineStartAudioMs =
      lineIdx + 1 < lyrics.lines.length
        ? lyricMsToAudioBufferMs(lyrics.lines[lineIdx + 1].startMs, lyrics)
        : totalAudioMs;
    const corridorStartMs = Math.max(prevAlignedEndAudioMs, lineStartAudioMs - corridorLeadMs);
    const corridorEndMs = Math.min(
      maxAudioMs,
      Math.max(
        corridorStartMs + M * frameMs + frameMs * 4,
        Math.min(lineEndAudioMs + corridorTrailMs, nextLineStartAudioMs + corridorTrailMs)
      )
    );

    const fStart = Math.max(0, Math.min(numFrames - 1, Math.floor(corridorStartMs / frameMs)));
    const fEnd = Math.max(fStart, Math.min(numFrames - 1, Math.ceil(corridorEndMs / frameMs) - 1));
    const F = fEnd - fStart + 1;
    if (F < M) {
      lineResults.push({ lineIndex: lineIdx, aligned: false, avgLogProb: -30, words: line.words ?? [] });
      continue;
    }

    // Build expanded CTC state sequence: [blank, p_0, blank, p_1, ..., p_{M-1}, blank]
    const S = 2 * M + 1;
    const states = new Int32Array(S);
    for (let s = 0; s < S; s++) {
      states[s] = s % 2 === 0 ? blankId : phoneTokenIds[(s - 1) >> 1];
    }

    let prevDp = new Float64Array(S).fill(NEG_INF);
    let currDp = new Float64Array(S).fill(NEG_INF);
    const backptr = new Int32Array(F * S).fill(-1);

    // Frame 0 initialization: can start in initial blank (0) or first phone (1)
    prevDp[0] = getLogProb(fStart, states[0]);
    if (S > 1) prevDp[1] = getLogProb(fStart, states[1]);

    // Forward Viterbi DP over corridor frames
    for (let t = 1; t < F; t++) {
      currDp.fill(NEG_INF);
      const absFrame = fStart + t;
      const bpRow = t * S;

      // Pruning window: states reachable by frame t and still able to finish by frame F-1
      const sMax = Math.min(S - 1, 2 * t + 1);
      const framesLeft = F - 1 - t;
      const sMin = Math.max(0, S - 2 - 2 * framesLeft);

      for (let s = sMin; s <= sMax; s++) {
        let bestVal = prevDp[s];
        let bestPrev = s;

        if (s >= 1 && prevDp[s - 1] > bestVal) {
          bestVal = prevDp[s - 1];
          bestPrev = s - 1;
        }
        // Standard CTC skip-blank transition for distinct consecutive phonemes (seamless legato!)
        if (s >= 2 && states[s] !== blankId && states[s] !== states[s - 2] && prevDp[s - 2] > bestVal) {
          bestVal = prevDp[s - 2];
          bestPrev = s - 2;
        }

        if (bestVal > NEG_INF * 0.5) {
          currDp[s] = bestVal + getLogProb(absFrame, states[s]);
          backptr[bpRow + s] = bestPrev;
        }
      }

      const tmp = prevDp;
      prevDp = currDp;
      currDp = tmp;
    }

    // Terminal state selection: final blank (S-1) or final phoneme (S-2)
    let endState = S - 1;
    let bestTerminal = prevDp[S - 1];
    if (S >= 2 && prevDp[S - 2] > bestTerminal) {
      bestTerminal = prevDp[S - 2];
      endState = S - 2;
    }

    if (bestTerminal <= NEG_INF * 0.5) {
      lineResults.push({ lineIndex: lineIdx, aligned: false, avgLogProb: -30, words: line.words ?? [] });
      continue;
    }

    // Backtrack state path
    const statePath = new Int32Array(F);
    let curS = endState;
    for (let t = F - 1; t >= 0; t--) {
      statePath[t] = curS;
      if (t > 0) {
        const bp = backptr[t * S + curS];
        curS = bp >= 0 ? bp : curS;
      }
    }

    // Extract first and last frame for every phoneme index p in [0..M-1]
    const phoneFirstFrame = new Int32Array(M).fill(-1);
    const phoneLastFrame = new Int32Array(M).fill(-1);
    for (let t = 0; t < F; t++) {
      const s = statePath[t];
      if (s % 2 === 1) {
        const pIdx = (s - 1) >> 1;
        const absF = fStart + t;
        if (phoneFirstFrame[pIdx] < 0) phoneFirstFrame[pIdx] = absF;
        phoneLastFrame[pIdx] = absF;
      }
    }

    // Convert phoneme spans into per-syllable millisecond timings + optional +-5ms acoustic knee refinement
    const spokenTimings: Array<{ startMs: number; endMs: number; phonemes: string[] }> = [];
    for (let sIdx = 0; sIdx < spokenTargets.length; sIdx++) {
      const range = sylPhoneRanges[sIdx];
      let firstF = -1;
      let lastF = -1;
      for (let p = range.pStart; p <= range.pEnd && p < M; p++) {
        if (phoneFirstFrame[p] >= 0) {
          if (firstF < 0 || phoneFirstFrame[p] < firstF) firstF = phoneFirstFrame[p];
          if (phoneLastFrame[p] > lastF) lastF = phoneLastFrame[p];
        }
      }
      if (firstF < 0) {
        const fallbackPrev = sIdx > 0 ? spokenTimings[sIdx - 1].endMs : Math.round(lineStartAudioMs);
        spokenTimings.push({
          startMs: fallbackPrev,
          endMs: fallbackPrev + frameMs,
          phonemes: spokenTargets[sIdx].phonemes,
        });
        continue;
      }

      const rawStartAudioMs = refineOnsetWithAcousticKnee(firstF * frameMs);
      const rawEndAudioMs = Math.max(rawStartAudioMs + frameMs, (lastF + 1) * frameMs);
      const prevEnd = sIdx > 0 ? spokenTimings[sIdx - 1].endMs : 0;
      const startAudioMs = Math.max(prevEnd, Math.round(rawStartAudioMs));
      const endAudioMs = Math.max(startAudioMs + frameMs, Math.round(rawEndAudioMs));
      spokenTimings.push({
        startMs: startAudioMs,
        endMs: endAudioMs,
        phonemes: spokenTargets[sIdx].phonemes,
      });
    }

    // Reconstruct LyricWord[] (grouping contiguous English syllables into LyricWord + word.syllables[])
    const words: LyricWord[] = [];
    const atomsForRebuild: SyllableAtom[] = overrideSyls
      ? overrideSyls.map((s) => ({
          text: s.text,
          charStart: s.charStart,
          charEnd: s.charEnd,
          isNonSpoken: false,
          lang: s.lang ?? 'other',
          weight: 1,
        }))
      : allAtoms;

    let spIdx = 0;
    let ai = 0;
    while (ai < atomsForRebuild.length) {
      const atom = atomsForRebuild[ai];
      if (atom.isNonSpoken) {
        if (words.length > 0) {
          words[words.length - 1] = {
            ...words[words.length - 1],
            text: words[words.length - 1].text + atom.text,
          };
        } else {
          const nextTm = spokenTimings[spIdx] ?? { startMs: lineStartAudioMs, endMs: lineStartAudioMs + 40, phonemes: [] };
          const leadStartMs = Math.max(0, Math.round(audioBufferMsToLyricMs(nextTm.startMs, lyrics)));
          words.push({
            text: atom.text,
            startMs: leadStartMs,
            endMs: leadStartMs + 20,
          });
        }
        ai++;
        continue;
      }

      if (atom.lang === 'en') {
        const grpAtoms: SyllableAtom[] = [];
        const grpTimings: Array<{ startMs: number; endMs: number; phonemes: string[] }> = [];
        while (ai < atomsForRebuild.length && !atomsForRebuild[ai].isNonSpoken && atomsForRebuild[ai].lang === 'en') {
          grpAtoms.push(atomsForRebuild[ai]);
          grpTimings.push(spokenTimings[spIdx++] ?? { startMs: 0, endMs: 40, phonemes: [] });
          ai++;
        }
        let cPos = 0;
        const syllables: LyricSyllable[] = grpAtoms.map((ga, gi) => {
          const len = Array.from(ga.text).length;
          const sMs = Math.max(0, Math.round(audioBufferMsToLyricMs(grpTimings[gi].startMs, lyrics)));
          const eMs = Math.max(sMs + 20, Math.round(audioBufferMsToLyricMs(grpTimings[gi].endMs, lyrics)));
          const syl: LyricSyllable = {
            text: ga.text,
            startMs: sMs,
            endMs: eMs,
            charStart: cPos,
            charEnd: cPos + len,
            phonemes: grpTimings[gi].phonemes,
          };
          cPos += len;
          return syl;
        });
        words.push({
          text: grpAtoms.map((g) => g.text).join(''),
          startMs: syllables[0].startMs,
          endMs: syllables[syllables.length - 1].endMs,
          syllables,
        });
        continue;
      }

      const tm = spokenTimings[spIdx++] ?? { startMs: 0, endMs: 40, phonemes: [] };
      const sMs = Math.max(0, Math.round(audioBufferMsToLyricMs(tm.startMs, lyrics)));
      const eMs = Math.max(sMs + 20, Math.round(audioBufferMsToLyricMs(tm.endMs, lyrics)));
      words.push({
        text: atom.text,
        startMs: sMs,
        endMs: eMs,
        syllables: [
          {
            text: atom.text,
            startMs: sMs,
            endMs: eMs,
            charStart: 0,
            charEnd: Array.from(atom.text).length,
            phonemes: tm.phonemes,
          },
        ],
      });
      ai++;
    }

    if (words.length > 0) {
      const lastAudioEnd = spokenTimings[spokenTimings.length - 1]?.endMs ?? lineEndAudioMs;
      prevAlignedEndAudioMs = Math.max(prevAlignedEndAudioMs, lastAudioEnd);
      const avgLogProb = bestTerminal / Math.max(1, F);
      const lineConf = Math.max(0, Math.min(1, Math.exp(avgLogProb / 2.2)));
      scoreSum += lineConf;
      alignedLineCount++;
      nextLines[lineIdx] = {
        ...line,
        startMs: Math.min(line.startMs, words[0].startMs),
        endMs: Math.max(line.endMs, words[words.length - 1].endMs),
        words,
      };
      lineResults.push({ lineIndex: lineIdx, aligned: true, avgLogProb, words });
    }
  }

  const confidence =
    alignedLineCount > 0
      ? Math.round(Math.min(1, Math.max(0, scoreSum / alignedLineCount)) * 100) / 100
      : 0;

  return {
    lyrics: {
      ...lyrics,
      lines: nextLines,
      verbatimSource: alignedLineCount > 0 ? 'acoustic_estimated' : lyrics.verbatimSource ?? 'uniform_fallback',
      syllableAlignedBy: alignedLineCount > 0 ? 'ctc_forced_align' : lyrics.syllableAlignedBy ?? 'uniform_fallback',
      alignerVersion: TRUE_SYNC_ALIGNER_VERSION,
      alignmentConfidence: confidence,
    },
    alignedLineCount,
    eligibleLineCount,
    confidence,
    lineResults,
  };
}

// ---- On-Demand INT8 Quantized ONNX CTC Model Manager (Zero Installer Bundling!) ----

export interface TrueSyncModelDescriptor {
  modelId: string;
  license: 'Apache-2.0' | 'MIT';
  modelFileName: string;
  vocabFileName: string;
  modelUrl: string;
  vocabUrl: string;
  /** Expected SHA-256 hex digest (verified strictly on download when provided) */
  expectedModelSha256?: string;
  expectedVocabSha256?: string;
}

export const DEFAULT_TRUE_SYNC_CTC_MODEL: TrueSyncModelDescriptor = {
  modelId: 'aurune-ctc-bilingual-int8-v2',
  license: 'Apache-2.0',
  modelFileName: 'ctc-bilingual-int8.onnx',
  vocabFileName: 'vocab.json',
  // Official HTTPS release asset URL (user downloads on demand — NEVER bundled in main installer!)
  modelUrl:
    'https://github.com/MoYan-JY/Aurune/releases/download/true-sync-models-v2/ctc-bilingual-int8.onnx',
  vocabUrl:
    'https://github.com/MoYan-JY/Aurune/releases/download/true-sync-models-v2/vocab.json',
};

interface OrtSessionLike {
  inputNames: string[];
  outputNames: string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array; dims: number[] }>>;
}

interface OrtModuleLike {
  InferenceSession: { create(modelPath: string, options?: Record<string, unknown>): Promise<OrtSessionLike> };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
}

function isStrictHttps(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
}

async function downloadHttpsWithSha256(
  url: string,
  destPath: string,
  expectedSha256?: string,
  maxBytes = 120 * 1024 * 1024,
  onProgress?: (ratio: number) => void
): Promise<{ sizeBytes: number; sha256: string }> {
  if (!isStrictHttps(url)) {
    throw new Error('仅允许通过 HTTPS 下载 True-Sync 模型文件');
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true, mode: 0o700 });
  const partPath = `${destPath}.${process.pid}.${Date.now()}.part`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90_000);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    if (resp.url && !isStrictHttps(resp.url)) {
      throw new Error('已拒绝非 HTTPS 重定向下载');
    }
    if (!resp.ok || !resp.body) {
      throw new Error(`模型下载失败（HTTP ${resp.status}）`);
    }
    const contentLen = Number(resp.headers.get('content-length') || 0);
    if (contentLen > maxBytes) {
      throw new Error('模型体积超过安全上限');
    }
    const hash = crypto.createHash('sha256');
    const outStream = fs.createWriteStream(partPath, { mode: 0o600 });
    const reader = resp.body.getReader();
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error('模型下载流超过安全体积上限');
        }
        hash.update(value);
        outStream.write(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        if (onProgress && contentLen > 0) {
          onProgress(Math.min(0.99, total / contentLen));
        }
      }
      await new Promise<void>((res, rej) => {
        outStream.end(() => res());
        outStream.on('error', rej);
      });
    } catch (err) {
      outStream.destroy();
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore
      }
      throw err;
    }

    const digest = hash.digest('hex').toLowerCase();
    if (expectedSha256 && digest !== expectedSha256.trim().toLowerCase()) {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore
      }
      throw new Error(`SHA-256 完整性校验失败（期望 ${expectedSha256.slice(0, 12)}，实际 ${digest.slice(0, 12)}）`);
    }
    fs.renameSync(partPath, destPath);
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(destPath, 0o600);
      } catch {
        // non-fatal
      }
    }
    onProgress?.(1);
    return { sizeBytes: total, sha256: digest };
  } finally {
    clearTimeout(timer);
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // ignore
    }
  }
}

export interface TrueSyncCtcManagerOptions {
  platform?: NodeJS.Platform;
  requireFn?: (id: string) => unknown;
}

export class TrueSyncCtcModelManager {
  private readonly modelDir: string;
  private readonly descriptor: TrueSyncModelDescriptor;
  private readonly platform: NodeJS.Platform;
  private readonly requireFn: (id: string) => unknown;
  private cachedOrt: { kind: 'onnxruntime-node' | 'onnxruntime-web' | 'none'; mod: OrtModuleLike | null } | null = null;
  private cachedSession: OrtSessionLike | null = null;
  private cachedVocab: Record<string, number> | null = null;
  private downloading = false;
  private downloadProgress = 0;
  private lastError: string | null = null;

  constructor(
    baseCacheDir: string,
    descriptor: TrueSyncModelDescriptor = DEFAULT_TRUE_SYNC_CTC_MODEL,
    options?: TrueSyncCtcManagerOptions
  ) {
    this.modelDir = path.join(baseCacheDir, 'models', 'true-sync-v2');
    this.descriptor = descriptor;
    this.platform = options?.platform ?? process.platform;
    this.requireFn = options?.requireFn ?? require;
  }

  private probeOrt(): { kind: 'onnxruntime-node' | 'onnxruntime-web' | 'none'; mod: OrtModuleLike | null } {
    if (this.cachedOrt) return this.cachedOrt;
    // macOS Hardened Runtime enforces Apple Library Validation (no `disable-library-validation`):
    // NEVER probe unsigned third-party native `.node` addons (`onnxruntime-node`) on darwin!
    // Probe pure-JS/WASM `onnxruntime-web` only, falling back gracefully to Tier-B DSP if unavailable.
    const candidates: ReadonlyArray<'onnxruntime-node' | 'onnxruntime-web'> =
      this.platform === 'darwin'
        ? ['onnxruntime-web']
        : ['onnxruntime-node', 'onnxruntime-web'];
    for (const pkg of candidates) {
      try {
        const mod = this.requireFn(pkg) as OrtModuleLike;
        if (mod && mod.InferenceSession && mod.Tensor) {
          this.cachedOrt = { kind: pkg, mod };
          return this.cachedOrt;
        }
      } catch {
        // Optional runtime not installed
      }
    }
    this.cachedOrt = { kind: 'none', mod: null };
    return this.cachedOrt;
  }

  public getStatus(): TrueSyncModelStatus {
    const modelPath = path.join(this.modelDir, this.descriptor.modelFileName);
    const vocabPath = path.join(this.modelDir, this.descriptor.vocabFileName);
    const installed = fs.existsSync(modelPath) && fs.existsSync(vocabPath);
    const ort = this.probeOrt();
    let sizeBytes: number | undefined;
    if (installed) {
      try {
        sizeBytes = fs.statSync(modelPath).size;
      } catch {
        sizeBytes = undefined;
      }
    }
    return {
      installed,
      ready: installed && ort.mod !== null,
      runtimeAvailable: ort.mod !== null,
      runtimeKind: ort.kind,
      modelId: this.descriptor.modelId,
      modelDir: this.modelDir,
      modelPath,
      sizeBytes,
      downloading: this.downloading,
      downloadProgress: this.downloadProgress,
      lastError: this.lastError,
    };
  }

  public async downloadModel(): Promise<TrueSyncModelStatus> {
    if (this.downloading) return this.getStatus();
    this.downloading = true;
    this.downloadProgress = 0;
    this.lastError = null;
    try {
      const modelPath = path.join(this.modelDir, this.descriptor.modelFileName);
      const vocabPath = path.join(this.modelDir, this.descriptor.vocabFileName);
      await downloadHttpsWithSha256(
        this.descriptor.vocabUrl,
        vocabPath,
        this.descriptor.expectedVocabSha256,
        2 * 1024 * 1024
      );
      await downloadHttpsWithSha256(
        this.descriptor.modelUrl,
        modelPath,
        this.descriptor.expectedModelSha256,
        120 * 1024 * 1024,
        (r) => {
          this.downloadProgress = Math.round(r * 100);
        }
      );
      this.cachedSession = null;
      this.cachedVocab = null;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      this.downloading = false;
    }
    return this.getStatus();
  }

  public removeModel(): TrueSyncModelStatus {
    this.cachedSession = null;
    this.cachedVocab = null;
    this.lastError = null;
    try {
      if (fs.existsSync(this.modelDir)) {
        fs.rmSync(this.modelDir, { recursive: true, force: true });
      }
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
    }
    return this.getStatus();
  }

  /**
   * Runs local offline ONNX CTC inference on 16kHz PCM (optionally capped to `maxAudioMs`
   * for <300ms first-30s priority alignment) and aligns via `runLineCorridorCtcViterbi`.
   * Gracefully returns `{ ok: false, engine: 'unavailable' }` when model/runtime is absent.
   */
  public async alignWithOnnxCtc(params: {
    lyrics: ParsedLyrics;
    pcmLeft: Float32Array;
    pcmRight?: Float32Array | null;
    sampleRate: number;
    maxAudioMs?: number;
  }): Promise<{
    ok: boolean;
    lyrics?: ParsedLyrics;
    engine: 'ctc_forced_align' | 'unavailable';
    reason?: string;
  }> {
    const status = this.getStatus();
    if (!status.ready) {
      return {
        ok: false,
        engine: 'unavailable',
        reason: !status.installed ? 'ctc_model_not_downloaded' : 'onnx_runtime_unavailable',
      };
    }
    const ort = this.probeOrt();
    if (!ort.mod) {
      return { ok: false, engine: 'unavailable', reason: 'onnx_runtime_unavailable' };
    }

    try {
      if (!this.cachedSession) {
        this.cachedSession = await ort.mod.InferenceSession.create(status.modelPath, {
          executionProviders: ['cpu'],
          graphOptimizationLevel: 'all',
        });
      }
      if (!this.cachedVocab) {
        const vocabPath = path.join(this.modelDir, this.descriptor.vocabFileName);
        this.cachedVocab = JSON.parse(fs.readFileSync(vocabPath, 'utf8')) as Record<string, number>;
      }

      const sr = Math.max(8000, params.sampleRate || 16000);
      const maxSamples =
        params.maxAudioMs && params.maxAudioMs > 0
          ? Math.min(params.pcmLeft.length, Math.ceil((params.maxAudioMs / 1000) * sr))
          : params.pcmLeft.length;
      const mono = new Float32Array(maxSamples);
      const right = params.pcmRight;
      for (let i = 0; i < maxSamples; i++) {
        mono[i] = right && i < right.length ? 0.5 * (params.pcmLeft[i] + right[i]) : params.pcmLeft[i];
      }

      // Zero-mean unit-variance normalization expected by Wav2Vec2 / Conformer CTC encoders
      let sum = 0;
      for (let i = 0; i < mono.length; i++) sum += mono[i];
      const mean = sum / Math.max(1, mono.length);
      let varSum = 0;
      for (let i = 0; i < mono.length; i++) {
        const d = mono[i] - mean;
        varSum += d * d;
      }
      const std = Math.sqrt(varSum / Math.max(1, mono.length)) + 1e-6;
      for (let i = 0; i < mono.length; i++) {
        mono[i] = (mono[i] - mean) / std;
      }

      const inputName = this.cachedSession.inputNames[0] || 'input_values';
      const tensor = new ort.mod.Tensor('float32', mono, [1, mono.length]);
      const outputs = await this.cachedSession.run({ [inputName]: tensor });
      const outName = this.cachedSession.outputNames[0] || Object.keys(outputs)[0];
      const logitsTensor = outputs[outName];
      if (!logitsTensor || !logitsTensor.data || !Array.isArray(logitsTensor.dims) || logitsTensor.dims.length < 2) {
        return { ok: false, engine: 'unavailable', reason: 'invalid_ctc_output_tensor' };
      }

      const dims = logitsTensor.dims;
      const numFrames = dims.length === 3 ? dims[1] : dims[0];
      const vocabSize = dims[dims.length - 1];
      const logits = logitsTensor.data;

      // Convert raw logits per frame into log-softmax probabilities
      const logProbs = new Float32Array(numFrames * vocabSize);
      for (let t = 0; t < numFrames; t++) {
        const row = t * vocabSize;
        let maxL = -Infinity;
        for (let v = 0; v < vocabSize; v++) {
          if (logits[row + v] > maxL) maxL = logits[row + v];
        }
        let sumExp = 0;
        for (let v = 0; v < vocabSize; v++) {
          sumExp += Math.exp(logits[row + v] - maxL);
        }
        const logZ = maxL + Math.log(Math.max(1e-12, sumExp));
        for (let v = 0; v < vocabSize; v++) {
          logProbs[row + v] = logits[row + v] - logZ;
        }
      }

      const frameMs = Math.max(10, Math.round(((mono.length / sr) * 1000) / Math.max(1, numFrames)));
      const aligned = runLineCorridorCtcViterbi(params.lyrics, {
        posteriors: logProbs,
        numFrames,
        vocabSize,
        vocab: this.cachedVocab,
        blankId: this.cachedVocab['<blank>'] ?? this.cachedVocab['<pad>'] ?? 0,
        frameMs,
        isLogProb: true,
        maxAudioMs: params.maxAudioMs,
      });

      if (aligned.alignedLineCount === 0) {
        return { ok: false, engine: 'unavailable', reason: 'ctc_zero_aligned_lines' };
      }
      return {
        ok: true,
        lyrics: aligned.lyrics,
        engine: 'ctc_forced_align',
      };
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      return { ok: false, engine: 'unavailable', reason: this.lastError };
    }
  }
}
