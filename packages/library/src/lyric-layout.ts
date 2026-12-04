// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import {
  loadDefaultJapaneseParser,
  loadDefaultSimplifiedChineseParser,
  type Parser as BudouXParser,
} from 'budoux';
import { measureNaturalWidth, prepare } from '@chenglou/pretext';
import type { LyricWord } from '@meloharbor/shared';

export interface AlignedLyricPhrase {
  text: string;
  startMs: number;
  endMs: number;
  wordIndices: number[];
  isCjk: boolean;
}

export interface LyricWrappedLine {
  text: string;
  width: number;
  phrases: AlignedLyricPhrase[];
}

export interface LyricLayoutOptions {
  font?: string;
  fontSizePx?: number;
  words?: LyricWord[];
  maxLines?: number;
  balanceLines?: boolean;
}

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;
const KANA_RE = /[\u3040-\u30ff]/;
const ONLY_CJK_RUN_RE = /^[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]+$/;

let zhParserSingleton: BudouXParser | null = null;
let jaParserSingleton: BudouXParser | null = null;

function getZhParser(): BudouXParser {
  if (!zhParserSingleton) {
    zhParserSingleton = loadDefaultSimplifiedChineseParser();
  }
  return zhParserSingleton;
}

function getJaParser(): BudouXParser {
  if (!jaParserSingleton) {
    jaParserSingleton = loadDefaultJapaneseParser();
  }
  return jaParserSingleton;
}

function segmentWithIntl(text: string, locale: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter(locale, { granularity: 'word' });
    const out: string[] = [];
    for (const part of seg.segment(text)) {
      if (part.segment) out.push(part.segment);
    }
    if (out.length > 0) return out;
  }
  return [text];
}

/**
 * Lossless CJK + Latin semantic phrase segmentation using Google BudouX (Apache-2.0)
 * combined with Intl.Segmenter refinement so neither Chinese idioms nor English words
 * are torn mid-word.
 *
 * Invariant: `segmentCjkPhrases(text).join('') === text`.
 */
export function segmentCjkPhrases(text: string): string[] {
  if (!text) return [];
  const useJa = KANA_RE.test(text);
  const hasCjk = CJK_RE.test(text);

  if (!hasCjk) {
    // Pure Latin/punctuation: preserve trailing spaces with preceding word so wrap points stay natural
    const rawTokens = text.match(/\S+\s*|\s+/g) ?? [text];
    return rawTokens;
  }

  // Split into alternating CJK runs and non-CJK runs so Latin words & spaces remain intact
  const runs = text.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]+|[^\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]+/g) ?? [text];
  const phrases: string[] = [];
  const parser = useJa ? getJaParser() : getZhParser();
  const locale = useJa ? 'ja-JP' : 'zh-CN';

  for (const run of runs) {
    if (ONLY_CJK_RUN_RE.test(run)) {
      const budouChunks = parser.parse(run);
      for (const chunk of budouChunks) {
        if (!chunk) continue;
        // If BudouX emits an unusually long run (> 6 CJK chars), refine via Intl.Segmenter
        if (chunk.length > 6) {
          const refined = segmentWithIntl(chunk, locale);
          for (const r of refined) {
            if (r) phrases.push(r);
          }
        } else {
          phrases.push(chunk);
        }
      }
    } else {
      // Non-CJK run (English words, numbers, punctuation, spaces)
      const subTokens = run.match(/\S+\s*|\s+/g) ?? [run];
      for (const st of subTokens) {
        if (!st) continue;
        // Attach lone closing punctuation to previous CJK phrase to prevent orphan punctuation at line start
        if (phrases.length > 0 && /^[，。！？、；：,.!?;:」』）》】\]\s]+$/.test(st)) {
          phrases[phrases.length - 1] += st;
        } else {
          phrases.push(st);
        }
      }
    }
  }

  return phrases.length > 0 ? phrases : [text];
}

interface CharSpan {
  start: number;
  end: number;
}

/**
 * Dual-Pointer Word-to-Semantic-Phrase Boundary Alignment Algorithm (T1.3):
 *
 * Aligns word-level karaoke timestamps (`LyricWord[]`) onto BudouX semantic phrases (`string[]`).
 * - When multiple single-character words fall inside one semantic phrase (e.g. ["星","光"] -> "星光"),
 *   they merge cleanly into one phrase carrying `[first.startMs, last.endMs]`.
 * - When a word timestamp crosses a semantic phrase boundary (e.g. phrase "星光"+"落入" vs word "光落"),
 *   the dual pointers locally expand and merge adjacent overlapping phrases/words until both pointers
 *   re-converge on an identical character boundary — guaranteeing:
 *     1. ZERO mid-word or mid-character splitting,
 *     2. 100% lossless text reconstruction (`result.map(p => p.text).join('') === canonicalText`),
 *     3. Strictly non-decreasing monotonic timestamps.
 */
export function alignWordsToSemanticPhrases(
  text: string,
  words?: LyricWord[],
  lineTiming?: { startMs: number; endMs: number }
): AlignedLyricPhrase[] {
  const lineStart = lineTiming?.startMs ?? 0;
  const lineEnd = lineTiming?.endMs ?? lineStart;

  if (!words || words.length === 0) {
    const segs = segmentCjkPhrases(text);
    const totalChars = Math.max(1, text.length);
    const spanMs = Math.max(0, lineEnd - lineStart);
    let cursor = 0;
    return segs.map((seg) => {
      const startRatio = cursor / totalChars;
      cursor += seg.length;
      const endRatio = cursor / totalChars;
      return {
        text: seg,
        startMs: Math.round(lineStart + spanMs * startRatio),
        endMs: Math.round(lineStart + spanMs * endRatio),
        wordIndices: [],
        isCjk: CJK_RE.test(seg),
      };
    });
  }

  // Canonical string built from exact word texts guarantees 1:1 character coordinates with word timings
  const wordJoined = words.map((w) => w.text).join('');
  const canonical = wordJoined.length > 0 ? wordJoined : text;
  const rawPhrases = segmentCjkPhrases(canonical);

  const pSpans: CharSpan[] = [];
  let pPos = 0;
  for (const seg of rawPhrases) {
    const end = pPos + seg.length;
    pSpans.push({ start: pPos, end });
    pPos = end;
  }

  const wSpans: Array<CharSpan & { idx: number; word: LyricWord }> = [];
  let wPos = 0;
  words.forEach((word, idx) => {
    const end = wPos + word.text.length;
    wSpans.push({ start: wPos, end, idx, word });
    wPos = end;
  });

  const aligned: AlignedLyricPhrase[] = [];
  let pi = 0;
  let wi = 0;
  let prevStartMs = 0;

  while (pi < pSpans.length && wi < wSpans.length) {
    // Skip zero-length words cleanly
    if (wSpans[wi].start === wSpans[wi].end) {
      wi += 1;
      continue;
    }

    const groupStart = Math.min(pSpans[pi].start, wSpans[wi].start);
    let groupEnd = Math.max(pSpans[pi].end, wSpans[wi].end);
    const absorbedWordIndices: number[] = [wSpans[wi].idx];
    let minStartMs = wSpans[wi].word.startMs;
    let maxEndMs = Math.max(wSpans[wi].word.startMs, wSpans[wi].word.endMs);

    pi += 1;
    wi += 1;

    // Local convergence loop: absorb any phrase or word whose start lies strictly before groupEnd
    let expanded = true;
    while (expanded) {
      expanded = false;
      while (pi < pSpans.length && pSpans[pi].start < groupEnd) {
        if (pSpans[pi].end > groupEnd) {
          groupEnd = pSpans[pi].end;
          expanded = true;
        }
        pi += 1;
      }
      while (wi < wSpans.length && wSpans[wi].start < groupEnd) {
        absorbedWordIndices.push(wSpans[wi].idx);
        minStartMs = Math.min(minStartMs, wSpans[wi].word.startMs);
        maxEndMs = Math.max(maxEndMs, wSpans[wi].word.endMs);
        if (wSpans[wi].end > groupEnd) {
          groupEnd = wSpans[wi].end;
          expanded = true;
        }
        wi += 1;
      }
    }

    const sliceText = canonical.slice(groupStart, groupEnd);
    if (!sliceText) continue;

    const monoStart = aligned.length > 0 ? Math.max(prevStartMs, minStartMs) : minStartMs;
    const monoEnd = Math.max(monoStart, maxEndMs);
    prevStartMs = monoStart;

    aligned.push({
      text: sliceText,
      startMs: monoStart,
      endMs: monoEnd,
      wordIndices: absorbedWordIndices,
      isCjk: CJK_RE.test(sliceText),
    });
  }

  // Drain any trailing text if lengths differed unexpectedly
  const consumedLen = aligned.reduce((acc, item) => acc + item.text.length, 0);
  if (consumedLen < canonical.length) {
    const tail = canonical.slice(consumedLen);
    const lastMs = aligned[aligned.length - 1]?.endMs ?? lineEnd;
    aligned.push({
      text: tail,
      startMs: lastMs,
      endMs: Math.max(lastMs, lineEnd),
      wordIndices: [],
      isCjk: CJK_RE.test(tail),
    });
  }

  return aligned;
}

function estimateFallbackTextWidth(text: string, fontSizePx: number): number {
  let width = 0;
  for (const ch of text) {
    if (CJK_RE.test(ch) || /[\u3000-\u303f\uff00-\uffef]/.test(ch)) {
      width += fontSizePx * 1.0;
    } else if (/\s/.test(ch)) {
      width += fontSizePx * 0.32;
    } else if (/[ilI1.,;:'"|!]/.test(ch)) {
      width += fontSizePx * 0.34;
    } else if (/[mwMW@%]/.test(ch)) {
      width += fontSizePx * 0.82;
    } else {
      width += fontSizePx * 0.56;
    }
  }
  return width;
}

function hasCanvasMeasurementSupport(): boolean {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.OffscreenCanvas === 'function') return true;
  const doc = g.document as { createElement?: unknown } | undefined;
  if (doc && typeof doc.createElement === 'function') {
    return true;
  }
  return false;
}

/**
 * Measures natural single-line width using `@chenglou/pretext` (MIT, zero-DOM reflow)
 * in browser/Electron renderer environments, with a deterministic typographic metric
 * fallback when running in headless Node.js.
 */
export function measureLyricWidth(text: string, font: string, fontSizePx: number): number {
  if (!text) return 0;
  if (hasCanvasMeasurementSupport()) {
    try {
      const prepared = prepare(text, font);
      const w = measureNaturalWidth(prepared);
      if (Number.isFinite(w) && w > 0) return w;
    } catch {
      // Fall back safely if canvas context is unavailable
    }
  }
  return estimateFallbackTextWidth(text, fontSizePx);
}

/**
 * Breaks a lyric line into balanced visual lines respecting:
 * 1. Semantic phrase boundaries (`budoux` + `Intl.Segmenter`),
 * 2. Word-level karaoke boundary alignment (dual-pointer),
 * 3. `@chenglou/pretext` width measurement,
 * 4. Optional balanced 2-line split to avoid awkward single-character widow lines ("孤字换行").
 */
export function layoutLyricLines(
  text: string,
  maxWidthPx: number,
  options?: LyricLayoutOptions
): LyricWrappedLine[] {
  const cleanText = text ?? '';
  if (!cleanText) return [];

  const fontSizePx = Math.max(12, options?.fontSizePx ?? 36);
  const font = options?.font ?? `700 ${fontSizePx}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  const limitW = Math.max(fontSizePx * 2, maxWidthPx);
  const balanceLines = options?.balanceLines ?? true;

  const phrases = alignWordsToSemanticPhrases(cleanText, options?.words);
  const phraseWidths = phrases.map((p) => measureLyricWidth(p.text, font, fontSizePx));
  const totalWidth = phraseWidths.reduce((a, b) => a + b, 0);

  if (totalWidth <= limitW || phrases.length <= 1) {
    return [
      {
        text: phrases.map((p) => p.text).join(''),
        width: totalWidth,
        phrases,
      },
    ];
  }

  // If line fits cleanly into 2 balanced rows, choose the split point minimizing |w1 - w2|
  if (balanceLines && totalWidth <= limitW * 1.92 && phrases.length >= 2) {
    let bestSplit = -1;
    let bestDiff = Number.POSITIVE_INFINITY;
    let prefixW = 0;
    for (let i = 0; i < phrases.length - 1; i++) {
      prefixW += phraseWidths[i];
      const suffixW = totalWidth - prefixW;
      if (prefixW <= limitW && suffixW <= limitW) {
        // Penalize orphan 1-char tail if another split exists
        const tailLen = phrases
          .slice(i + 1)
          .map((p) => p.text.trim())
          .join('').length;
        const penalty = tailLen <= 1 ? fontSizePx * 2.2 : 0;
        const diff = Math.abs(prefixW - suffixW) + penalty;
        if (diff < bestDiff) {
          bestDiff = diff;
          bestSplit = i + 1;
        }
      }
    }
    if (bestSplit > 0) {
      const left = phrases.slice(0, bestSplit);
      const right = phrases.slice(bestSplit);
      const leftW = phraseWidths.slice(0, bestSplit).reduce((a, b) => a + b, 0);
      const rightW = totalWidth - leftW;
      return [
        { text: left.map((p) => p.text).join('').trimEnd(), width: leftW, phrases: left },
        { text: right.map((p) => p.text).join('').trimStart(), width: rightW, phrases: right },
      ];
    }
  }

  // General greedy semantic phrase packing
  const lines: LyricWrappedLine[] = [];
  let curPhrases: AlignedLyricPhrase[] = [];
  let curWidth = 0;

  for (let i = 0; i < phrases.length; i++) {
    const p = phrases[i];
    const pw = phraseWidths[i];
    if (curPhrases.length > 0 && curWidth + pw > limitW) {
      lines.push({
        text: curPhrases.map((x) => x.text).join('').trim(),
        width: curWidth,
        phrases: curPhrases,
      });
      curPhrases = [p];
      curWidth = pw;
    } else {
      curPhrases.push(p);
      curWidth += pw;
    }
  }
  if (curPhrases.length > 0) {
    lines.push({
      text: curPhrases.map((x) => x.text).join('').trim(),
      width: curWidth,
      phrases: curPhrases,
    });
  }

  if (options?.maxLines && lines.length > options.maxLines) {
    const kept = lines.slice(0, options.maxLines - 1);
    const tail = lines.slice(options.maxLines - 1);
    const mergedPhrases = tail.flatMap((l) => l.phrases);
    kept.push({
      text: mergedPhrases.map((p) => p.text).join('').trim(),
      width: tail.reduce((acc, l) => acc + l.width, 0),
      phrases: mergedPhrases,
    });
    return kept;
  }

  return lines;
}
