// SPDX-License-Identifier: GPL-3.0-only

import type { LyricLine, LyricWord, ParsedLyrics } from '@meloharbor/shared';

/** Minimal line shape accepted by the Aurune kinetic lyric token engine. */
export interface TokenizableLyricLine {
  startMs: number;
  endMs: number;
  text: string;
  translation?: string;
  isChorus?: boolean;
  words?: LyricWord[];
}

/** Minimal sampled lyric state shape compatible with `SampledLyricState`. */
export interface TokenizableSampledState {
  lines: TokenizableLyricLine[];
  activeIdx: number;
  effectiveMs: number;
  lineProgress: number;
  isChorus: boolean;
  activeText: string;
}

export type LyricTokenTier = 'hero' | 'secondary' | 'bridge';
export type LyricTokenDirection = 'horizontal' | 'vertical';

export interface LyricTokenChar {
  char: string;
  startMs: number;
  endMs: number;
}

/** Per-frame evaluated playback state for a single visible Unicode grapheme. */
export interface EvaluatedCharState {
  char: string;
  startMs: number;
  endMs: number;
  /** Exact [0, 1] singing fill progress for this single character. */
  progress01: number;
  /** True while effectiveMs falls inside [startMs, endMs). */
  isActive: boolean;
  /** True once effectiveMs >= endMs. */
  isSung: boolean;
  /** Crisp 1 -> 0 onset transient pulse during the first ~115ms of this character. */
  onsetPulse01: number;
}

/**
 * Single Source of Truth character-level timeline evaluation shared across ALL
 * rendering engines (27 layered stages, 3D spatial stages, Cinema modes, 2D/Vinyl
 * scrolling lyrics, Desktop Lyrics overlay, Home Bento, OBS Stage, Video Export).
 */
export interface CanonicalCharTimeline {
  chars: EvaluatedCharState[];
  /** Exact continuous character index [0..chars.length] = sum(char.progress01). */
  activeCharFloat: number;
  /** Exact normalized line progress [0..1] = activeCharFloat / chars.length. */
  lineProgress: number;
  /** Fast revision fingerprint; changes immediately when background verbatim/alignment arrives. */
  timingRev: string;
  /** True when timestamps come from word-level verbatim/aligned timing rather than fallback. */
  hasVerbatimTiming: boolean;
}

/** Semantic & timing-weighted minimal kinetic typography unit. */
export interface LyricToken {
  id: string;
  text: string;
  charStartIdx: number;
  startMs: number;
  endMs: number;
  durationMs: number;
  /** Semantic visual weight in [0, 1]. */
  weight: number;
  tier: LyricTokenTier;
  preferredDir: LyricTokenDirection;
  chars: LyricTokenChar[];
}

/** Per-frame evaluated playback & anticipation state for a single LyricToken. */
export interface LyricTokenRuntimeState {
  token: LyricToken;
  /** True while effectiveMs falls inside [startMs, endMs). */
  isActive: boolean;
  /** True once effectiveMs >= endMs. */
  isSung: boolean;
  /** [0, 1] intra-token singing progress (piecewise-composed from per-char progress01). */
  progress: number;
  /** Per-character [0, 1] singing progress corresponding 1:1 with `token.chars`. */
  charProgresses?: number[];
  /**
   * [0, 1] pre-placement anticipation progress during [startMs - leadMs, startMs).
   * Equals 0 before the lead window and 1 once effectiveMs >= startMs.
   */
  anticipationProgress: number;
  /** Milliseconds elapsed since token.startMs; negative if not yet started. */
  sinceActivationMs: number;
}

/** Optional external / AI semantic segmentation override for a token. */
export interface ExternalTokenOverride {
  text: string;
  weight?: number;
  tier?: LyricTokenTier;
  preferredDir?: LyricTokenDirection;
}

export interface TokenizeLineOptions {
  lineIndex?: number;
  chorusEnergy?: number;
  /** Optional explicit override cache key (defaults to normalized line text). */
  overrideKey?: string;
  /** Optional custom override cache instance (defaults to shared engine cache). */
  overrideCache?: LyricTokenOverrideCache;
}

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;
const PUNCT_ONLY_RE = /^[\s，。！？、；：,.!?;:「」『』（）()《》【】\[\]—…·\-~'"“”‘’]+$/;
const ATTACH_PUNCT_RE = /^[，。！？、；：,.!?;:」』）》】\]”’…]+$/;

const ZH_STOPWORDS = new Set([
  '的', '了', '在', '是', '我', '你', '他', '她', '它', '这', '那', '已', '与', '和',
  '着', '过', '也', '都', '就', '还', '把', '被', '给', '让', '向', '往', '从', '对',
  '为', '之', '吗', '呢', '吧', '啊', '呀', '哦', '喔', '嗯', '而', '且', '但', '却',
  '并', '或', '以', '于', '到', '去', '来', '不', '没', '很', '更', '最', '只', '又',
  '再', '才', '要', '会', '能', '可', '像', '似', '如', '把', '将', '所', '若', '则',
]);

const EN_STOPWORDS = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'for', 'and', 'or', 'but',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'i', 'you', 'he', 'she',
  'it', 'we', 'they', 'my', 'your', 'his', 'her', 'its', 'our', 'their',
  'this', 'that', 'with', 'from', 'by', 'as', 'so', 'if', 'into', 'out',
]);

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampRange(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

/** Deterministic LRU cache for optional external / AI semantic segmentation overrides. */
export class LyricTokenOverrideCache {
  private readonly maxEntries: number;
  private readonly store = new Map<string, ExternalTokenOverride[]>();

  constructor(maxEntries = 256) {
    this.maxEntries = Math.max(8, Math.floor(maxEntries));
  }

  public set(key: string, overrides: ExternalTokenOverride[]): void {
    const k = key.trim();
    if (!k) return;
    if (this.store.has(k)) {
      this.store.delete(k);
    }
    this.store.set(
      k,
      overrides
        .filter((o) => o && typeof o.text === 'string' && o.text.trim().length > 0)
        .map((o) => ({ ...o, text: o.text.trim() }))
    );
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }

  public get(key: string): ExternalTokenOverride[] | undefined {
    const k = key.trim();
    if (!k) return undefined;
    const hit = this.store.get(k);
    if (!hit) return undefined;
    // Refresh LRU order
    this.store.delete(k);
    this.store.set(k, hit);
    return hit;
  }

  public delete(key: string): boolean {
    return this.store.delete(key.trim());
  }

  public clear(): void {
    this.store.clear();
  }

  public get size(): number {
    return this.store.size;
  }
}

const defaultOverrideCache = new LyricTokenOverrideCache(256);

export function setExternalTokenOverrides(key: string, overrides: ExternalTokenOverride[]): void {
  defaultOverrideCache.set(key, overrides);
}

export function getExternalTokenOverrides(key: string): ExternalTokenOverride[] | undefined {
  return defaultOverrideCache.get(key);
}

export function clearExternalTokenOverrides(): void {
  defaultOverrideCache.clear();
}

let cachedZhSegmenter: Intl.Segmenter | null | undefined;
let cachedGraphemeSegmenter: Intl.Segmenter | null | undefined;

function getZhWordSegmenter(): Intl.Segmenter | null {
  if (cachedZhSegmenter !== undefined) return cachedZhSegmenter;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      cachedZhSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
      return cachedZhSegmenter;
    }
  } catch {
    // Fallback below when Intl.Segmenter is unavailable
  }
  cachedZhSegmenter = null;
  return null;
}

function getGraphemeSegmenter(): Intl.Segmenter | null {
  if (cachedGraphemeSegmenter !== undefined) return cachedGraphemeSegmenter;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      cachedGraphemeSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
      return cachedGraphemeSegmenter;
    }
  } catch {
    // Fallback below
  }
  cachedGraphemeSegmenter = null;
  return null;
}

/**
 * Splits a string into visible Unicode grapheme clusters (preserving ZWJ emoji,
 * combining accents, and surrogate pairs as single indivisible characters).
 */
export function splitGraphemes(text: string): string[] {
  if (!text) return [];
  const seg = getGraphemeSegmenter();
  if (seg) {
    const out: string[] = [];
    for (const part of seg.segment(text)) {
      if (part.segment) out.push(part.segment);
    }
    return out;
  }
  return Array.from(text);
}

/**
 * Computes a fast, collision-resistant revision fingerprint for a lyric line's timing data.
 * Any stage layer caching tokenized layouts MUST include `timingRev` in its `lineKey`
 * so background verbatim upgrades or acoustic forced alignment refresh within < 8ms.
 */
export function computeLineTimingRev(line: TokenizableLyricLine | null | undefined): string {
  if (!line) return 'empty';
  const start = Math.round(Number.isFinite(line.startMs) ? line.startMs : 0);
  const end = Math.round(Number.isFinite(line.endMs) ? line.endMs : start);
  const words = line.words;
  if (!Array.isArray(words) || words.length === 0) {
    return `l:${start}:${end}:0`;
  }
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const ws = Math.round(Number.isFinite(w.startMs) ? w.startMs : start);
    const we = Math.round(Number.isFinite(w.endMs) ? w.endMs : ws);
    hash ^= ws & 0xffff;
    hash = Math.imul(hash, 16777619) >>> 0;
    hash ^= we & 0xffff;
    hash = Math.imul(hash, 16777619) >>> 0;
    if (Array.isArray(w.syllables) && w.syllables.length > 0) {
      hash ^= w.syllables.length & 0xff;
      hash = Math.imul(hash, 16777619) >>> 0;
      for (let s = 0; s < w.syllables.length; s++) {
        const syl = w.syllables[s];
        hash ^= Math.round(syl.startMs) & 0xffff;
        hash = Math.imul(hash, 16777619) >>> 0;
        hash ^= Math.round(syl.endMs) & 0xffff;
        hash = Math.imul(hash, 16777619) >>> 0;
      }
    }
  }
  return `w:${words.length}:${start}:${end}:${hash.toString(36)}`;
}

interface RawSegment {
  text: string;
  charStartIdx: number;
}

function segmentTextIntoRawTokens(text: string): RawSegment[] {
  const seg = getZhWordSegmenter();
  const raw: RawSegment[] = [];

  if (seg) {
    let charCursor = 0;
    for (const part of seg.segment(text)) {
      const s = part.segment;
      const charLen = splitGraphemes(s).length;
      if (s.trim().length > 0) {
        if (raw.length > 0 && ATTACH_PUNCT_RE.test(s.trim())) {
          raw[raw.length - 1].text += s.trim();
        } else if (!PUNCT_ONLY_RE.test(s)) {
          raw.push({ text: s.trim(), charStartIdx: charCursor });
        }
      }
      charCursor += charLen;
    }
  } else {
    // Fallback heuristic: split on whitespace, then group CJK runs into 2-char clusters
    let charCursor = 0;
    const parts = text.split(/(\s+)/);
    for (const part of parts) {
      const chars = splitGraphemes(part);
      if (part.trim().length > 0 && !PUNCT_ONLY_RE.test(part)) {
        if (CJK_CHAR_RE.test(part) && chars.length > 4) {
          for (let i = 0; i < chars.length; i += 2) {
            const slice = chars.slice(i, i + 2).join('');
            raw.push({ text: slice, charStartIdx: charCursor + i });
          }
        } else {
          raw.push({ text: part.trim(), charStartIdx: charCursor });
        }
      }
      charCursor += chars.length;
    }
  }

  // Merge consecutive isolated single-CJK non-stopword fragments if line got overly fragmented (>7 single chars)
  if (raw.length >= 6) {
    const singleCount = raw.filter((r) => Array.from(r.text).length === 1 && CJK_CHAR_RE.test(r.text)).length;
    if (singleCount / raw.length > 0.65) {
      const merged: RawSegment[] = [];
      for (let i = 0; i < raw.length; i++) {
        const cur = raw[i];
        const next = raw[i + 1];
        const curCore = stripEdgePunct(cur.text);
        const nextCore = next ? stripEdgePunct(next.text) : '';
        if (
          next &&
          Array.from(cur.text).length === 1 &&
          Array.from(next.text).length === 1 &&
          CJK_CHAR_RE.test(cur.text) &&
          CJK_CHAR_RE.test(next.text) &&
          !ZH_STOPWORDS.has(curCore) &&
          !ZH_STOPWORDS.has(nextCore)
        ) {
          merged.push({ text: cur.text + next.text, charStartIdx: cur.charStartIdx });
          i++;
        } else {
          merged.push(cur);
        }
      }
      return merged;
    }
  }

  return raw;
}

function stripEdgePunct(s: string): string {
  return s.replace(/^[\s，。！？、；：,.!?;:「」『』（）()《》【】"'“”‘’]+|[\s，。！？、；：,.!?;:「」『』（）()《》【】"'“”‘’]+$/g, '');
}

function isStopwordToken(tokenText: string): boolean {
  const core = stripEdgePunct(tokenText);
  if (!core) return true;
  if (ZH_STOPWORDS.has(core)) return true;
  const lower = core.toLowerCase();
  if (EN_STOPWORDS.has(lower)) return true;
  return false;
}

function normalizeGraphemeForAlign(g: string): string {
  if (!g) return '';
  let s = g.trim().toLowerCase();
  if (!s) return ' ';
  // Map fullwidth ASCII (！..～) to halfwidth
  if (s.length === 1) {
    const code = s.charCodeAt(0);
    if (code >= 0xff01 && code <= 0xff5e) {
      s = String.fromCharCode(code - 0xfee0);
    } else if (code === 0x3000) {
      return ' ';
    }
  }
  if (s === '‘' || s === '’') return "'";
  if (s === '“' || s === '”') return '"';
  return s;
}

function isSpacerOrPunctGrapheme(g: string): boolean {
  if (!g) return true;
  if (/^\s+$/.test(g)) return true;
  return PUNCT_ONLY_RE.test(g);
}

/** Detects leading speaker prefix like `男：`, `女:`, `合：`, `A：` and returns grapheme count. */
function detectLeadingSpeakerPrefixLength(graphemes: string[]): number {
  const maxPrefix = Math.min(10, graphemes.length - 1);
  for (let i = 1; i < maxPrefix; i++) {
    const g = graphemes[i];
    if (g === '：' || g === ':') {
      // Prefix must contain at least one non-punct character and no sentence punctuation before colon
      const head = graphemes.slice(0, i).join('').trim();
      if (head.length >= 1 && head.length <= 8 && !/[，。！？,.!?\s]/.test(head)) {
        let len = i + 1;
        while (len < graphemes.length && /^\s+$/.test(graphemes[len])) {
          len++;
        }
        return len;
      }
      return 0;
    }
  }
  return 0;
}

interface WordAtom {
  char: string;
  norm: string;
  isPunct: boolean;
  startMs: number;
  endMs: number;
}

const charTimelineCache = new Map<string, { timeline: LyricTokenChar[]; hasVerbatimTiming: boolean }>();
const CHAR_TIMELINE_CACHE_MAX = 128;

/**
 * Builds the canonical grapheme-level timing table for `line.text`, anchoring
 * `line.words` via a fault-tolerant Unicode Grapheme Two-Pointer Aligner.
 *
 * Guarantees:
 * - Zero character-index shift on mixed CJK/English, asymmetric spaces, punctuation,
 *   speaker prefixes (`男：`), or multi-codepoint Emoji.
 * - Punctuation/spaces trapped between timed words never steal duration from real words.
 * - Never degrades to uniform fallback merely because `words` omits spaces or punctuation.
 */
export function buildCharTimeline(line: TokenizableLyricLine): LyricTokenChar[] {
  return buildCharTimelineWithMeta(line).timeline;
}

export function buildCharTimelineWithMeta(
  line: TokenizableLyricLine
): { timeline: LyricTokenChar[]; hasVerbatimTiming: boolean } {
  const cleanText = line.text || '';
  const allChars = splitGraphemes(cleanText);
  if (allChars.length === 0) {
    return { timeline: [], hasVerbatimTiming: false };
  }

  const lineStart = Number.isFinite(line.startMs) ? line.startMs : 0;
  const lineEnd = Math.max(lineStart + 200, Number.isFinite(line.endMs) ? line.endMs : lineStart + 2400);
  const timingRev = computeLineTimingRev(line);
  const cacheKey = `${cleanText}\u0000${timingRev}`;
  const cached = charTimelineCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const lineSpan = Math.max(200, lineEnd - lineStart);

  if (Array.isArray(line.words) && line.words.length > 0) {
    // 1. Expand line.words into grapheme-level timed atoms (True-Sync v2.2: prefer `word.syllables`
    //    when present so multi-syllable words follow true syllable boundaries instead of uniform letter splits,
    //    and keep English single-syllable words atomically synchronized to the syllable interval!)
    const atoms: WordAtom[] = [];
    const emitSpanAtoms = (segChars: string[], segStart: number, segEnd: number, atomicSingleSyllable: boolean) => {
      if (segChars.length === 0) return;
      const safeStart = Number.isFinite(segStart) ? segStart : lineStart;
      const safeEnd = Math.max(safeStart + 25, Number.isFinite(segEnd) ? segEnd : safeStart + 220);
      if (atomicSingleSyllable && segChars.length > 1) {
        // Atomic single-syllable Latin word (e.g. `through`, `love`): every spoken letter shares
        // the exact syllable onset & release so monosyllables ignite cleanly as a single acoustic unit.
        for (let i = 0; i < segChars.length; i++) {
          const isP = isSpacerOrPunctGrapheme(segChars[i]);
          atoms.push({
            char: segChars[i],
            norm: normalizeGraphemeForAlign(segChars[i]),
            isPunct: isP,
            startMs: isP ? safeEnd : safeStart,
            endMs: isP ? safeEnd + 15 : safeEnd,
          });
        }
        return;
      }
      const segSpan = safeEnd - safeStart;
      const atomWeights = segChars.map((ch) => (isSpacerOrPunctGrapheme(ch) ? 0.12 : 1.0));
      const totalW = Math.max(0.12, atomWeights.reduce((a, b) => a + b, 0));
      let acc = 0;
      for (let i = 0; i < segChars.length; i++) {
        const sMs = Math.round(safeStart + (acc / totalW) * segSpan);
        acc += atomWeights[i];
        const eMs = Math.max(sMs + 15, Math.round(safeStart + (acc / totalW) * segSpan));
        atoms.push({
          char: segChars[i],
          norm: normalizeGraphemeForAlign(segChars[i]),
          isPunct: isSpacerOrPunctGrapheme(segChars[i]),
          startMs: sMs,
          endMs: eMs,
        });
      }
    };

    for (const w of line.words) {
      const wChars = splitGraphemes(w.text || '');
      if (wChars.length === 0) continue;
      const wStart = Number.isFinite(w.startMs) ? w.startMs : lineStart;
      const wEnd = Math.max(wStart + 25, Number.isFinite(w.endMs) ? w.endMs : wStart + 220);

      if (Array.isArray(w.syllables) && w.syllables.length > 0) {
        // Consume explicit True-Sync v2.2 syllable breakdown directly!
        const isSingleLatinSyllable =
          w.syllables.length === 1 && /^[A-Za-z'’]+$/.test(w.syllables[0].text.trim());
        let cursor = 0;
        for (const syl of w.syllables) {
          const sylStart = Number.isFinite(syl.startMs) ? syl.startMs : wStart;
          const sylEnd = Math.max(sylStart + 20, Number.isFinite(syl.endMs) ? syl.endMs : wEnd);
          const hasExplicitSlice =
            Number.isFinite(syl.charStart) &&
            Number.isFinite(syl.charEnd) &&
            syl.charStart >= 0 &&
            syl.charEnd > syl.charStart &&
            syl.charEnd <= wChars.length;
          if (hasExplicitSlice && syl.charStart > cursor) {
            // Preserve any leading/inter-syllable non-spoken punctuation/space without stealing time
            emitSpanAtoms(wChars.slice(cursor, syl.charStart), sylStart, sylStart + 15, false);
          }
          const sylChars = hasExplicitSlice
            ? wChars.slice(syl.charStart, syl.charEnd)
            : splitGraphemes(syl.text || '');
          const atomicSyl = isSingleLatinSyllable || /^[A-Za-z'’]+$/.test((syl.text || '').trim());
          emitSpanAtoms(sylChars, sylStart, sylEnd, atomicSyl);
          cursor = hasExplicitSlice ? syl.charEnd : cursor + sylChars.length;
        }
        if (cursor < wChars.length) {
          emitSpanAtoms(wChars.slice(cursor), wEnd, wEnd + 15, false);
        }
      } else {
        // Single-syllable English word without explicit `syllables` array stays atomic when pure short Latin
        const trimmedWord = (w.text || '').trim();
        const isPureShortLatin =
          /^[A-Za-z'’]+$/.test(trimmedWord) &&
          trimmedWord.length <= 7 &&
          (trimmedWord.toLowerCase().match(/[aeiouy]+/g)?.length ?? 0) <= 1;
        emitSpanAtoms(wChars, wStart, wEnd, isPureShortLatin);
      }
    }

    if (atoms.length > 0) {
      const targetNorm = allChars.map(normalizeGraphemeForAlign);
      const targetPunct = allChars.map(isSpacerOrPunctGrapheme);
      const matched: Array<LyricTokenChar | null> = new Array(allChars.length).fill(null);

      // 2. Align leading speaker prefixes (e.g. `男：` present in display text but absent in words, or vice versa)
      let ti = 0;
      let ai = 0;
      const targetPrefixLen = detectLeadingSpeakerPrefixLength(allChars);
      const atomPrefixLen = detectLeadingSpeakerPrefixLength(atoms.map((a) => a.char));
      if (targetPrefixLen > 0 && atomPrefixLen === 0) {
        ti = targetPrefixLen;
      } else if (atomPrefixLen > 0 && targetPrefixLen === 0) {
        ai = atomPrefixLen;
      }

      // 3. Fault-tolerant two-pointer alignment over graphemes
      let matchedRealCount = 0;
      const LOOKAHEAD = 6;
      while (ti < allChars.length && ai < atoms.length) {
        if (targetNorm[ti] === atoms[ai].norm) {
          matched[ti] = {
            char: allChars[ti],
            startMs: atoms[ai].startMs,
            endMs: atoms[ai].endMs,
          };
          if (!targetPunct[ti]) matchedRealCount++;
          ti++;
          ai++;
          continue;
        }
        if (targetPunct[ti]) {
          ti++;
          continue;
        }
        if (atoms[ai].isPunct) {
          ai++;
          continue;
        }

        // Look ahead in atoms for current target grapheme
        let bestAtomSkip = -1;
        for (let k = 1; k <= LOOKAHEAD && ai + k < atoms.length; k++) {
          if (!atoms[ai + k].isPunct && atoms[ai + k].norm === targetNorm[ti]) {
            bestAtomSkip = k;
            break;
          }
        }
        // Look ahead in target for current atom grapheme
        let bestTargetSkip = -1;
        for (let k = 1; k <= LOOKAHEAD && ti + k < allChars.length; k++) {
          if (!targetPunct[ti + k] && targetNorm[ti + k] === atoms[ai].norm) {
            bestTargetSkip = k;
            break;
          }
        }

        if (bestAtomSkip > 0 && (bestTargetSkip < 0 || bestAtomSkip <= bestTargetSkip)) {
          ai += bestAtomSkip;
        } else if (bestTargetSkip > 0) {
          ti += bestTargetSkip;
        } else {
          // Local 1:1 substitution (e.g. Traditional/Simplified variant `愛`/`爱`) — keep anchored!
          matched[ti] = {
            char: allChars[ti],
            startMs: atoms[ai].startMs,
            endMs: atoms[ai].endMs,
          };
          matchedRealCount++;
          ti++;
          ai++;
        }
      }

      if (matchedRealCount > 0) {
        // 4. Fill unmatched slots (spaces, punctuation, speaker prefix, minor gaps) with zero-stealing spans
        const filled: LyricTokenChar[] = new Array(allChars.length);
        let idx = 0;
        while (idx < allChars.length) {
          const hit = matched[idx];
          if (hit) {
            filled[idx] = hit;
            idx++;
            continue;
          }
          // Gather contiguous unmatched run [runStart..runEnd)
          const runStart = idx;
          while (idx < allChars.length && !matched[idx]) {
            idx++;
          }
          const runEnd = idx;
          const runLen = runEnd - runStart;
          const prevHit = runStart > 0 ? filled[runStart - 1] : null;
          const nextHit = runEnd < allChars.length ? matched[runEnd] : null;
          const runAllPunct = allChars.slice(runStart, runEnd).every(isSpacerOrPunctGrapheme);

          if (prevHit && nextHit) {
            const gapStart = prevHit.endMs;
            const gapEnd = nextHit.startMs;
            if (runAllPunct) {
              // Zero-stealing boundary span: stay strictly between prev.endMs and next.startMs
              const spanStart = gapStart;
              const spanEnd = gapEnd > gapStart + 10 ? Math.min(gapEnd, gapStart + 35 * runLen) : gapStart + 15;
              const step = Math.max(1, (spanEnd - spanStart) / runLen);
              for (let r = 0; r < runLen; r++) {
                const sMs = Math.round(spanStart + step * r);
                filled[runStart + r] = {
                  char: allChars[runStart + r],
                  startMs: sMs,
                  endMs: Math.max(sMs + 10, Math.round(spanStart + step * (r + 1))),
                };
              }
            } else {
              const spanStart = gapStart;
              const spanEnd = Math.max(spanStart + 30 * runLen, gapEnd);
              const step = (spanEnd - spanStart) / runLen;
              for (let r = 0; r < runLen; r++) {
                const sMs = Math.round(spanStart + step * r);
                filled[runStart + r] = {
                  char: allChars[runStart + r],
                  startMs: sMs,
                  endMs: Math.max(sMs + 15, Math.round(spanStart + step * (r + 1))),
                };
              }
            }
          } else if (nextHit) {
            // Leading prefix or punctuation before first real sung word
            const leadEnd = nextHit.startMs;
            const leadSpan = runAllPunct ? Math.min(25, Math.max(10, leadEnd - lineStart)) : Math.min(180, Math.max(30 * runLen, leadEnd - lineStart));
            const leadStart = Math.max(0, leadEnd - leadSpan);
            const step = Math.max(1, (leadEnd - leadStart) / runLen);
            for (let r = 0; r < runLen; r++) {
              const sMs = Math.round(leadStart + step * r);
              filled[runStart + r] = {
                char: allChars[runStart + r],
                startMs: sMs,
                endMs: Math.max(sMs + 10, Math.round(leadStart + step * (r + 1))),
              };
            }
          } else if (prevHit) {
            // Trailing punctuation or unmatched suffix after last sung word
            const tailStart = prevHit.endMs;
            const tailSpan = runAllPunct ? 20 : Math.max(40 * runLen, Math.min(360, Math.max(0, lineEnd - tailStart)));
            const step = Math.max(1, tailSpan / runLen);
            for (let r = 0; r < runLen; r++) {
              const sMs = Math.round(tailStart + step * r);
              filled[runStart + r] = {
                char: allChars[runStart + r],
                startMs: sMs,
                endMs: Math.max(sMs + 10, Math.round(tailStart + step * (r + 1))),
              };
            }
          }
        }

        const result = { timeline: filled, hasVerbatimTiming: true };
        if (charTimelineCache.size >= CHAR_TIMELINE_CACHE_MAX) {
          const oldest = charTimelineCache.keys().next().value;
          if (oldest !== undefined) charTimelineCache.delete(oldest);
        }
        charTimelineCache.set(cacheKey, result);
        return result;
      }
    }
  }

  // Vocal-cadence weighted fallback for pure line-timed LRC lyrics:
  // Prevents words from dragging slowly across long multi-second instrumental gaps before nextLine.startMs.
  const weights = allChars.map((ch) => {
    if (isSpacerOrPunctGrapheme(ch)) return /^\s+$/.test(ch) ? 0.35 : 0.55;
    if (CJK_CHAR_RE.test(ch)) return 1.0;
    return 0.42; // Latin letters sing faster per character than CJK syllables
  });
  const totalWeight = Math.max(0.5, weights.reduce((a, b) => a + b, 0));
  const estimatedVocalMs = Math.max(950, totalWeight * 320);
  const activeSpan = Math.min(lineSpan, Math.max(Math.min(lineSpan, 950), Math.min(lineSpan * 0.92, estimatedVocalMs)));

  let accWeight = 0;
  const fallbackTimeline = allChars.map((ch, idx) => {
    const w = weights[idx];
    const startMs = Math.round(lineStart + (accWeight / totalWeight) * activeSpan);
    accWeight += w;
    const endMs = Math.max(startMs + 40, Math.round(lineStart + (accWeight / totalWeight) * activeSpan));
    return {
      char: ch,
      startMs,
      endMs,
    };
  });

  const result = { timeline: fallbackTimeline, hasVerbatimTiming: false };
  if (charTimelineCache.size >= CHAR_TIMELINE_CACHE_MAX) {
    const oldest = charTimelineCache.keys().next().value;
    if (oldest !== undefined) charTimelineCache.delete(oldest);
  }
  charTimelineCache.set(cacheKey, result);
  return result;
}

/**
 * Evaluates the universal `CanonicalCharTimeline` for a single line at `effectiveMs`.
 * Every character's `progress01` is strictly locked to its real `[startMs, endMs]`
 * without any speedup multiplier or secondary uniform division.
 */
export function evaluateCanonicalLine(
  line: TokenizableLyricLine | null | undefined,
  effectiveMs: number,
  fallbackText = ''
): CanonicalCharTimeline {
  const targetText = (line?.text || fallbackText || '').trim();
  const graphemes = splitGraphemes(targetText);
  if (graphemes.length === 0) {
    return {
      chars: [],
      activeCharFloat: 0,
      lineProgress: 0,
      timingRev: 'empty',
      hasVerbatimTiming: false,
    };
  }
  if (!line) {
    const chars: EvaluatedCharState[] = graphemes.map((char) => ({
      char,
      startMs: 0,
      endMs: 1,
      progress01: 1,
      isActive: false,
      isSung: true,
      onsetPulse01: 0,
    }));
    return {
      chars,
      activeCharFloat: chars.length,
      lineProgress: 1,
      timingRev: 'static',
      hasVerbatimTiming: false,
    };
  }

  const normalizedLine: TokenizableLyricLine =
    line.text === targetText ? line : { ...line, text: targetText };
  const { timeline, hasVerbatimTiming } = buildCharTimelineWithMeta(normalizedLine);
  const timingRev = computeLineTimingRev(normalizedLine);
  if (timeline.length === 0) {
    return {
      chars: [],
      activeCharFloat: 0,
      lineProgress: 0,
      timingRev,
      hasVerbatimTiming,
    };
  }

  const chars: EvaluatedCharState[] = new Array(timeline.length);
  let activeCharFloat = 0;
  for (let i = 0; i < timeline.length; i++) {
    const c = timeline[i];
    const span = Math.max(15, c.endMs - c.startMs);
    let progress01 = 0;
    if (effectiveMs >= c.endMs) {
      progress01 = 1;
    } else if (effectiveMs > c.startMs) {
      progress01 = clamp01((effectiveMs - c.startMs) / span);
    }
    const isActive = effectiveMs >= c.startMs && effectiveMs < c.endMs;
    const isSung = effectiveMs >= c.endMs;
    const sinceOnset = effectiveMs - c.startMs;
    const onsetPulse01 =
      sinceOnset >= 0 && sinceOnset < 115 ? clamp01(1 - sinceOnset / 115) : 0;

    chars[i] = {
      char: c.char,
      startMs: c.startMs,
      endMs: c.endMs,
      progress01,
      isActive,
      isSung,
      onsetPulse01,
    };
    activeCharFloat += progress01;
  }

  activeCharFloat = Math.max(0, Math.min(chars.length, activeCharFloat));
  return {
    chars,
    activeCharFloat,
    lineProgress: chars.length > 0 ? clamp01(activeCharFloat / chars.length) : 0,
    timingRev,
    hasVerbatimTiming,
  };
}

function sliceCharsForToken(
  tokenText: string,
  charStartIdx: number,
  charTimeline: LyricTokenChar[],
  fallbackStartMs: number,
  fallbackEndMs: number
): LyricTokenChar[] {
  const tokenChars = splitGraphemes(tokenText);
  if (tokenChars.length === 0) return [];

  // Map onto charTimeline by index when aligned; otherwise distribute within fallback range
  if (charStartIdx >= 0 && charStartIdx + tokenChars.length <= charTimeline.length) {
    const matched = charTimeline.slice(charStartIdx, charStartIdx + tokenChars.length);
    if (matched.length === tokenChars.length) {
      return tokenChars.map((ch, i) => ({
        char: ch,
        startMs: matched[i].startMs,
        endMs: Math.max(matched[i].startMs + 15, matched[i].endMs),
      }));
    }
  }

  const span = Math.max(80, fallbackEndMs - fallbackStartMs);
  const step = span / tokenChars.length;
  return tokenChars.map((ch, i) => ({
    char: ch,
    startMs: Math.round(fallbackStartMs + step * i),
    endMs: Math.round(fallbackStartMs + step * (i + 1)),
  }));
}

/**
 * Computes exact continuous character-level vocal progress `activeFloat ∈ [0, chars.length]`
 * driven directly by `evaluateCanonicalLine` (Unicode Grapheme Two-Pointer Aligner over
 * `line.words` from KRC/QRC/YRC/TTML or Aurune's 5ms vocal-onset DP aligner).
 */
export function computeLineCharFloat(
  line: TokenizableLyricLine | null | undefined,
  effectiveMs: number,
  fallbackText = ''
): number {
  return evaluateCanonicalLine(line, effectiveMs, fallbackText).activeCharFloat;
}

/**
 * Tokenizes a single lyric line into semantically weighted kinetic `LyricToken`s.
 * - Uses native `Intl.Segmenter('zh-CN', { granularity: 'word' })` (zero external deps).
 * - Compatible with both word-timed (`LyricWord[]`) and line-only lyrics.
 * - Guarantees 1 <= heroCount <= 2 for every non-empty line.
 * - Honors optional external / AI segmentation overrides when registered.
 */
export function tokenizeLyricLine(
  line: TokenizableLyricLine | null | undefined,
  options: TokenizeLineOptions = {}
): LyricToken[] {
  if (!line || typeof line.text !== 'string') return [];
  const trimmed = line.text.trim();
  if (!trimmed || PUNCT_ONLY_RE.test(trimmed)) return [];

  const lineIndex = options.lineIndex ?? 0;
  const chorusEnergy = clamp01(options.chorusEnergy ?? (line.isChorus ? 0.85 : 0.25));
  const cache = options.overrideCache ?? defaultOverrideCache;
  const overrideKey = options.overrideKey ?? trimmed;
  const overrides = cache.get(overrideKey);

  const lineStart = Number.isFinite(line.startMs) ? line.startMs : 0;
  const lineEnd = Math.max(lineStart + 200, Number.isFinite(line.endMs) ? line.endMs : lineStart + 2400);
  const charTimeline = buildCharTimeline({ ...line, text: trimmed, startMs: lineStart, endMs: lineEnd });

  const rawSegments: Array<RawSegment & { override?: ExternalTokenOverride }> = [];
  if (overrides && overrides.length > 0) {
    let cursor = 0;
    const totalChars = Array.from(trimmed).length;
    for (const ov of overrides) {
      const ovChars = Array.from(ov.text);
      const idx = trimmed.indexOf(ov.text, cursor);
      const startIdx = idx >= 0 ? Array.from(trimmed.slice(0, idx)).length : Math.min(cursor, Math.max(0, totalChars - ovChars.length));
      rawSegments.push({ text: ov.text, charStartIdx: startIdx, override: ov });
      cursor = startIdx + ovChars.length;
    }
  } else {
    for (const seg of segmentTextIntoRawTokens(trimmed)) {
      rawSegments.push(seg);
    }
  }

  if (rawSegments.length === 0) {
    rawSegments.push({ text: trimmed, charStartIdx: 0 });
  }

  // Build per-token timings
  const count = rawSegments.length;
  const uniformTokenSpan = (lineEnd - lineStart) / count;
  const staged = rawSegments.map((seg, idx) => {
    const fallbackStart = Math.round(lineStart + uniformTokenSpan * idx);
    const fallbackEnd = Math.round(lineStart + uniformTokenSpan * (idx + 1));
    const chars = sliceCharsForToken(seg.text, seg.charStartIdx, charTimeline, fallbackStart, fallbackEnd);
    const startMs = chars.length > 0 ? chars[0].startMs : fallbackStart;
    const endMs = chars.length > 0 ? Math.max(startMs + 40, chars[chars.length - 1].endMs) : Math.max(fallbackStart + 40, fallbackEnd);
    return {
      seg,
      chars,
      startMs,
      endMs,
      durationMs: Math.max(40, endMs - startMs),
    };
  });

  const avgDur = staged.reduce((acc, s) => acc + s.durationMs, 0) / Math.max(1, staged.length);

  // Compute semantic weight per blueprint formula:
  // W_i = clamp(0.35 * durRatio + 0.30 * isContentWord + 0.20 * isClauseTail + 0.15 * chorusEnergy - stopwordPenalty, 0, 1)
  const weights: number[] = staged.map((item, idx) => {
    if (item.seg.override?.weight !== undefined) {
      return clamp01(item.seg.override.weight);
    }
    const stopword = isStopwordToken(item.seg.text);
    const isContentWord = stopword ? 0 : 1;
    const isClauseTail = idx === staged.length - 1 ? 1 : 0;
    const durRatio = clampRange(item.durationMs / Math.max(40, avgDur), 0.25, 1.8) / 1.8;
    const charLen = Array.from(stripEdgePunct(item.seg.text)).length;
    const multiCharBonus = !stopword && charLen >= 2 ? 0.08 : 0;
    const stopPenalty = stopword ? 0.35 : 0;

    const rawW =
      0.35 * durRatio +
      0.30 * isContentWord +
      0.20 * isClauseTail +
      0.15 * chorusEnergy +
      multiCharBonus -
      stopPenalty;
    return Number(clamp01(rawW).toFixed(4));
  });

  // Assign tiers strictly guaranteeing 1 <= heroCount <= 2
  const tiers: LyricTokenTier[] = staged.map((item, idx) => {
    if (item.seg.override?.tier) return item.seg.override.tier;
    const w = weights[idx];
    if (isStopwordToken(item.seg.text) || w < 0.34) return 'bridge';
    return 'secondary';
  });

  // Determine hero candidates sorted by weight descending (preferring content words & later tail on ties)
  const rankedIndices = staged
    .map((item, idx) => ({
      idx,
      weight: weights[idx],
      isStop: isStopwordToken(item.seg.text),
      explicitHero: item.seg.override?.tier === 'hero',
    }))
    .sort((a, b) => {
      if (a.explicitHero !== b.explicitHero) return a.explicitHero ? -1 : 1;
      if (a.isStop !== b.isStop) return a.isStop ? 1 : -1;
      if (Math.abs(b.weight - a.weight) > 0.001) return b.weight - a.weight;
      return b.idx - a.idx;
    });

  // Cap explicit heroes to at most 2, and guarantee at least 1 hero
  let heroCount = 0;
  for (let i = 0; i < tiers.length; i++) {
    if (tiers[i] === 'hero') tiers[i] = 'secondary';
  }
  for (const cand of rankedIndices) {
    if (heroCount === 0) {
      tiers[cand.idx] = 'hero';
      weights[cand.idx] = Math.max(weights[cand.idx], 0.72);
      heroCount = 1;
    } else if (
      heroCount === 1 &&
      staged.length >= 3 &&
      !cand.isStop &&
      (cand.explicitHero || cand.weight >= 0.64)
    ) {
      tiers[cand.idx] = 'hero';
      weights[cand.idx] = Math.max(weights[cand.idx], 0.68);
      heroCount = 2;
      break;
    }
  }

  return staged.map((item, idx) => {
    const tier = tiers[idx];
    const hasCjk = CJK_CHAR_RE.test(item.seg.text);
    const charLen = Array.from(stripEdgePunct(item.seg.text)).length;
    const defaultDir: LyricTokenDirection =
      tier === 'hero' && hasCjk && charLen >= 2 && charLen <= 4 && (idx + lineIndex) % 2 === 1
        ? 'vertical'
        : 'horizontal';
    return {
      id: `L${lineIndex}:T${idx}`,
      text: item.seg.text,
      charStartIdx: item.seg.charStartIdx,
      startMs: item.startMs,
      endMs: item.endMs,
      durationMs: item.durationMs,
      weight: weights[idx],
      tier,
      preferredDir: item.seg.override?.preferredDir ?? defaultDir,
      chars: item.chars,
    };
  });
}

/** Tokenizes an entire `ParsedLyrics` document line by line. */
export function tokenizeParsedLyrics(
  parsed: ParsedLyrics | null | undefined,
  options: Omit<TokenizeLineOptions, 'lineIndex'> = {}
): LyricToken[][] {
  if (!parsed || !Array.isArray(parsed.lines)) return [];
  return parsed.lines.map((line: LyricLine, idx: number) =>
    tokenizeLyricLine(line, {
      ...options,
      lineIndex: idx,
      chorusEnergy: options.chorusEnergy ?? (line.isChorus ? 0.85 : 0.25),
    })
  );
}

/** Tokenizes the currently active line from `SampledLyricState` (with fallback to `activeText`). */
export function tokenizeSampledLyricState(
  sampled: TokenizableSampledState,
  options: Omit<TokenizeLineOptions, 'lineIndex'> = {}
): LyricToken[] {
  const activeLine =
    sampled.activeIdx >= 0 && sampled.activeIdx < sampled.lines.length
      ? sampled.lines[sampled.activeIdx]
      : null;

  if (activeLine) {
    return tokenizeLyricLine(activeLine, {
      ...options,
      lineIndex: sampled.activeIdx,
      chorusEnergy: options.chorusEnergy ?? (sampled.isChorus ? 0.85 : 0.25),
    });
  }

  const fallbackText = (sampled.activeText || '').trim();
  if (!fallbackText) return [];

  const syntheticStart = Math.max(0, sampled.effectiveMs - 100);
  return tokenizeLyricLine(
    {
      startMs: syntheticStart,
      endMs: syntheticStart + 3200,
      text: fallbackText,
      isChorus: sampled.isChorus,
    },
    {
      ...options,
      lineIndex: Math.max(0, sampled.activeIdx),
      chorusEnergy: options.chorusEnergy ?? (sampled.isChorus ? 0.85 : 0.25),
    }
  );
}

/**
 * Evaluates per-token playback progress and `180–350ms` anticipation pre-placement state.
 * Multi-character tokens strictly compose their progress piecewise from their inner
 * characters' true `[startMs, endMs]` spans (NEVER re-averaging across `token.durationMs`).
 */
export function evaluateTokenStates(
  tokens: readonly LyricToken[],
  effectiveMs: number,
  anticipationLeadMs = 260
): LyricTokenRuntimeState[] {
  const leadMs = clampRange(anticipationLeadMs, 180, 350);
  return tokens.map((token) => {
    const sinceActivationMs = effectiveMs - token.startMs;
    const isActive = effectiveMs >= token.startMs && effectiveMs < token.endMs;
    const isSung = effectiveMs >= token.endMs;

    const charProgresses: number[] = [];
    let progress: number;
    if (token.chars.length > 0) {
      let sum = 0;
      for (let i = 0; i < token.chars.length; i++) {
        const ch = token.chars[i];
        let cp = 0;
        if (effectiveMs >= ch.endMs) {
          cp = 1;
        } else if (effectiveMs > ch.startMs) {
          cp = clamp01((effectiveMs - ch.startMs) / Math.max(15, ch.endMs - ch.startMs));
        }
        charProgresses.push(cp);
        sum += cp;
      }
      progress = clamp01(sum / token.chars.length);
    } else {
      progress = clamp01(sinceActivationMs / Math.max(40, token.durationMs));
    }

    let anticipationProgress = 0;
    if (effectiveMs >= token.startMs) {
      anticipationProgress = 1;
    } else if (effectiveMs >= token.startMs - leadMs) {
      anticipationProgress = clamp01((effectiveMs - (token.startMs - leadMs)) / leadMs);
    }
    return {
      token,
      isActive,
      isSung,
      progress,
      charProgresses,
      anticipationProgress,
      sinceActivationMs,
    };
  });
}

/**
 * Grapheme-exact lookup of a split clause's starting index inside `charStates[]`.
 * Avoids UTF-16 `String.prototype.indexOf()` drift on multi-codepoint ZWJ emoji,
 * surrogate pairs, and combining diacritics.
 */
export function findClauseCharOffset(
  charStates: ReadonlyArray<{ char: string }>,
  clauseGraphemes: readonly string[],
  searchFrom = 0
): number {
  const n = clauseGraphemes.length;
  const start = Math.max(0, Math.min(searchFrom, charStates.length));
  if (n === 0 || charStates.length === 0) return start;
  const maxStart = charStates.length - n;
  for (let i = start; i <= maxStart; i++) {
    let match = true;
    for (let j = 0; j < n; j++) {
      if (charStates[i + j]?.char !== clauseGraphemes[j]) {
        match = false;
        break;
      }
    }
    if (match) return i;
  }
  return start;
}
