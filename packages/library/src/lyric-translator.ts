// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import crypto from 'node:crypto';
import type { LyricLine, ParsedLyrics } from '@meloharbor/shared';
import { isStaffCreditLine, parseLrc, scoreLyricCandidate } from './lyrics.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

export type LyricTranslationSource =
  | 'existing'
  | 'chinese_native'
  | 'netease_tlyric'
  | 'auto_mt'
  | 'hybrid'
  | 'none';

export interface LyricTranslationResult {
  lyrics: ParsedLyrics;
  translatedCount: number;
  source: LyricTranslationSource;
  translationMap: Record<string, string>;
}

const HAN_RE = /[\u4e00-\u9fff]/g;
const KANA_RE = /[\u3040-\u30ff\u31f0-\u31ff]/g;
const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff]/g;
const CYRILLIC_RE = /[\u0400-\u04ff]/g;
const THAI_RE = /[\u0e00-\u0e7f]/g;
const FOREIGN_ALPHA_RE = /[A-Za-z\u00c0-\u024f\u0400-\u04ff\u0370-\u03ff\u0e00-\u0e7f]/g;
const FOREIGN_WORD_RE = /[A-Za-z\u00c0-\u024f\u0400-\u04ff\u0370-\u03ff\u0e00-\u0e7f]{2,}/g;

const FILLER_OR_ABBR_WORDS = new Set([
  'oh', 'ooh', 'oooh', 'ah', 'aah', 'eh', 'uh', 'um', 'hm', 'hmm', 'mm', 'mmm',
  'la', 'na', 'da', 'ha', 'hah', 'woah', 'whoa', 'woo', 'wooo', 'yeah', 'yea',
  'yay', 'hey', 'yo', 'shh', 'du', 'ba', 'pa', 'ta', 'ya', 'ay', 'ayy', 'ow',
  'dj', 'mc', 'mv', 'ok', 'vip', 'ktv', 'cd', 'tv', 'qq', 'app', 'ai', 'bpm',
  'rap', 'op', 'sp', 'feat', 'ft', 'ver', 'remix', 'live',
]);

function extractMeaningfulForeignWords(text: string): string[] {
  const raw = text.match(FOREIGN_WORD_RE) ?? [];
  return raw.filter((w) => !FILLER_OR_ABBR_WORDS.has(w.toLowerCase()));
}

function normalizeLineForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim();
}

/**
 * Returns true if a single lyric line contains meaningful non-Chinese content
 * (pure foreign OR mixed Chinese + English/Japanese/Korean/etc.) that benefits from Chinese translation.
 * Pure Chinese lines and meaningless vocal fillers ("Oh yeah", "La la la", "OK") return false.
 */
export function isForeignLyricLine(text: string): boolean {
  const s = text.trim();
  if (!s || s.length < 2) return false;
  if (isStaffCreditLine(s)) return false;

  const han = (s.match(HAN_RE) ?? []).length;
  const kana = (s.match(KANA_RE) ?? []).length;
  const hangul = (s.match(HANGUL_RE) ?? []).length;
  const foreignAlpha = (s.match(FOREIGN_ALPHA_RE) ?? []).length;

  // Japanese (Kana present, pure or mixed with Chinese) or Korean (Hangul present, pure or mixed)
  if (kana >= 1 || hangul >= 1) return true;

  const meaningfulWords = extractMeaningfulForeignWords(s);
  if (meaningfulWords.length === 0) return false;

  // Case A: Pure non-Chinese line (English / French / Spanish / Russian / Thai / etc.)
  if (han === 0) {
    return foreignAlpha >= 3;
  }

  // Case B: Mixed Chinese + foreign line (e.g., "Baby 你就是我的唯一", "I just wanna say 我爱你", "Never let you go 别放手")
  // Trigger when there are >= 2 meaningful foreign words OR a meaningful foreign word of >= 4 letters (e.g. "Baby", "Forever", "Sorry")
  const meaningfulCharLen = meaningfulWords.reduce((sum, w) => sum + w.length, 0);
  if (meaningfulWords.length >= 2 || meaningfulCharLen >= 4) {
    return true;
  }
  return false;
}

/**
 * Determines whether a parsed lyric track has untranslated foreign or mixed Chinese-foreign lines
 * that should be translated to Simplified Chinese.
 * - Supports pure foreign tracks (EN / JP / KR / EU)
 * - Supports mixed Chinese+English / Chinese+Japanese / Chinese+Korean tracks (even if only a chorus/rap/hook is foreign!)
 * - Supports partial backfill when an LRC already translated some lines but missed others
 * - Skips pure Chinese tracks cleanly (0 wasted network calls)
 */
export function needsChineseTranslation(lines: LyricLine[]): boolean {
  const lyricLines = lines.filter((l) => l.kind !== 'credit' && l.text.trim().length > 0);
  if (lyricLines.length === 0) return false;

  const untranslatedForeign = lyricLines.filter(
    (l) => !l.translation?.trim() && isForeignLyricLine(l.text)
  );
  if (untranslatedForeign.length === 0) return false;

  // Any track with >= 2 untranslated foreign / mixed-foreign lines definitely needs translation
  if (untranslatedForeign.length >= 2) return true;

  // Single untranslated foreign / mixed line: translate if it contains substantial foreign content
  const only = untranslatedForeign[0].text;
  const kana = (only.match(KANA_RE) ?? []).length;
  const hangul = (only.match(HANGUL_RE) ?? []).length;
  const words = extractMeaningfulForeignWords(only);
  return kana >= 2 || hangul >= 2 || words.length >= 2;
}

/**
 * Stable 16-hex fingerprint of lyric texts for SQLite app_kv persistent caching.
 */
export function computeLyricsFingerprint(lines: LyricLine[]): string {
  const joined = lines.map((l) => l.text.trim()).join('\n');
  return crypto.createHash('sha256').update(joined, 'utf8').digest('hex').slice(0, 16);
}

/**
 * Applies a cached `{ [lineIndex]: translation }` map cleanly onto ParsedLyrics (non-mutating).
 */
export function applyTranslationMap(
  lyrics: ParsedLyrics,
  translationMap: Record<string, string>
): ParsedLyrics {
  const lines = lyrics.lines.map((line, idx) => {
    const existing = line.translation?.trim();
    if (existing) return line;
    const mapped = translationMap[String(idx)]?.trim();
    if (!mapped) return line;
    return { ...line, translation: mapped };
  });
  return { ...lyrics, lines };
}

function bigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const sa = new Set<string>();
  const sb = new Set<string>();
  for (let i = 0; i < a.length - 1; i++) sa.add(a.slice(i, i + 2));
  for (let i = 0; i < b.length - 1; i++) sb.add(b.slice(i, i + 2));
  let inter = 0;
  for (const g of sa) {
    if (sb.has(g)) inter += 1;
  }
  const union = sa.size + sb.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Aligns an external bilingual lyric pair (sourceOriginalLines + sourceTransLines)
 * onto our targetLines using:
 * 1. Exact normalized text matching (immune to timestamp offset drift & differing line breaks)
 * 2. High-confidence fuzzy text matching (>= 0.72 bigram similarity)
 * 3. Offset-compensated timestamp matching ONLY when verified against sourceOriginalLines (or when sourceOriginalLines is unavailable)
 */
export function alignBilingualTranslations(
  targetLines: LyricLine[],
  sourceOriginalLines: LyricLine[],
  sourceTransLines: LyricLine[]
): Map<number, string> {
  const result = new Map<number, string>();
  if (targetLines.length === 0 || sourceTransLines.length === 0) return result;

  // Step 1: Build normalized-original -> translation lookup from the external provider's own lrc + tlyric pair
  const textToTrans = new Map<string, string>();
  const origPairs: Array<{ norm: string; startMs: number; trans: string }> = [];
  if (sourceOriginalLines.length > 0) {
    for (const orig of sourceOriginalLines) {
      const norm = normalizeLineForMatch(orig.text);
      if (norm.length < 3) continue;
      let bestTrans: LyricLine | null = null;
      let bestDiff = 550;
      for (const tr of sourceTransLines) {
        const diff = Math.abs(orig.startMs - tr.startMs);
        if (diff <= bestDiff) {
          bestDiff = diff;
          bestTrans = tr;
        }
      }
      if (bestTrans && bestTrans.text.trim() && !isStaffCreditLine(bestTrans.text)) {
        const cleanTrans = bestTrans.text.trim();
        if (!textToTrans.has(norm)) {
          textToTrans.set(norm, cleanTrans);
        }
        origPairs.push({ norm, startMs: orig.startMs, trans: cleanTrans });
      }
    }
  }

  // Step 2: Estimate median timestamp offset between matched targetLines and sourceOriginalLines
  const offsets: number[] = [];
  if (sourceOriginalLines.length > 0) {
    const normToSourceMs = new Map<string, number>();
    for (const orig of sourceOriginalLines) {
      const norm = normalizeLineForMatch(orig.text);
      if (norm.length >= 6 && !normToSourceMs.has(norm)) {
        normToSourceMs.set(norm, orig.startMs);
      }
    }
    for (const tLine of targetLines) {
      const norm = normalizeLineForMatch(tLine.text);
      const srcMs = normToSourceMs.get(norm);
      if (srcMs !== undefined) {
        offsets.push(srcMs - tLine.startMs);
      }
    }
  }
  offsets.sort((a, b) => a - b);
  const medianOffsetMs = offsets.length >= 2 ? offsets[Math.floor(offsets.length / 2)] : 0;

  // Step 3: Match each target line with strict semantic verification so split/re-timed verses never grab wrong lines
  for (let i = 0; i < targetLines.length; i++) {
    const tLine = targetLines[i];
    if (tLine.translation?.trim() || !isForeignLyricLine(tLine.text)) continue;

    const norm = normalizeLineForMatch(tLine.text);
    // 3a. Exact normalized text match
    const byText = norm.length >= 3 ? textToTrans.get(norm) : undefined;
    if (byText && normalizeLineForMatch(byText) !== norm) {
      result.set(i, byText);
      continue;
    }

    // 3b. High-confidence fuzzy text match against paired sourceOriginalLines
    if (origPairs.length > 0 && norm.length >= 6) {
      let bestPair: { trans: string; sim: number } | null = null;
      for (const pair of origPairs) {
        const sim = bigramSimilarity(norm, pair.norm);
        if (sim >= 0.72 && (!bestPair || sim > bestPair.sim)) {
          bestPair = { trans: pair.trans, sim };
        }
      }
      if (bestPair && normalizeLineForMatch(bestPair.trans) !== norm) {
        result.set(i, bestPair.trans);
        continue;
      }
    }

    // 3c. Offset-compensated timestamp fallback — guarded by semantic check when sourceOriginalLines exist
    const adjustedMs = tLine.startMs + medianOffsetMs;
    if (origPairs.length > 0) {
      let bestPair: { trans: string; diff: number } | null = null;
      for (const pair of origPairs) {
        const diff = Math.abs(adjustedMs - pair.startMs);
        if (diff <= 900 && bigramSimilarity(norm, pair.norm) >= 0.45) {
          if (!bestPair || diff < bestPair.diff) {
            bestPair = { trans: pair.trans, diff };
          }
        }
      }
      if (bestPair && normalizeLineForMatch(bestPair.trans) !== norm) {
        result.set(i, bestPair.trans);
      }
    } else {
      let bestTr: LyricLine | null = null;
      let bestDiff = 900;
      for (const tr of sourceTransLines) {
        if (!tr.text.trim() || isStaffCreditLine(tr.text)) continue;
        const diff = Math.abs(adjustedMs - tr.startMs);
        if (diff <= bestDiff) {
          bestDiff = diff;
          bestTr = tr;
        }
      }
      if (bestTr) {
        const cand = bestTr.text.trim();
        if (normalizeLineForMatch(cand) !== norm) {
          result.set(i, cand);
        }
      }
    }
  }

  return result;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  options: { headers?: Record<string, string>; timeoutMs: number; fetchImpl: typeof fetch }
): Promise<T | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), options.timeoutMs);
  try {
    const res = await options.fetchImpl(url, {
      headers: options.headers,
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tier 1: Fetch curated official human-translated Chinese `tlyric` via NetEase public API
 * (fast & direct in Mainland China, ~300ms).
 * Evaluates coverage relative to `foreignLineCount` so mixed CN+EN tracks with a short English chorus still match!
 */
async function fetchNeteaseOfficialTranslation(
  targetLines: LyricLine[],
  foreignLineCount: number,
  meta: { title?: string; artist?: string; durationSec?: number },
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<Map<number, string>> {
  const title = (meta.title || '').trim();
  const artist = meta.artist && meta.artist !== '未知歌手' ? meta.artist.trim() : '';
  if (!title) return new Map();

  const query = artist ? `${title} ${artist}` : title;
  const searchUrl = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(query)}&type=1&limit=6`;
  const headers = {
    'User-Agent': USER_AGENT,
    Referer: 'https://music.163.com/',
  };

  const searchRes = await fetchJsonWithTimeout<{
    code?: number;
    result?: {
      songs?: Array<{
        id: number;
        name: string;
        duration?: number;
        artists?: Array<{ name?: string }>;
        album?: { name?: string };
      }>;
    };
  }>(searchUrl, { headers, timeoutMs, fetchImpl });

  const songs = searchRes?.result?.songs;
  if (!Array.isArray(songs) || songs.length === 0) return new Map();

  const ranked = songs
    .map((s) => ({
      song: s,
      eval: scoreLyricCandidate(
        { title, artist, durationSec: meta.durationSec },
        {
          title: s.name || '',
          artist: (s.artists ?? []).map((a) => a.name || '').join(' '),
          album: s.album?.name || '',
          durationSec: s.duration ? s.duration / 1000 : undefined,
        }
      ),
    }))
    .filter((r) => r.eval.score >= 8)
    .sort((a, b) => b.eval.score - a.eval.score)
    .slice(0, 2);

  const minMatches = Math.max(1, Math.floor(Math.max(1, foreignLineCount) * 0.25));
  for (const cand of ranked) {
    const lrcUrl = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(String(cand.song.id))}&lv=1&tv=-1`;
    const lrcRes = await fetchJsonWithTimeout<{
      lrc?: { lyric?: string };
      tlyric?: { lyric?: string };
    }>(lrcUrl, { headers, timeoutMs, fetchImpl });

    const transRaw = lrcRes?.tlyric?.lyric?.trim();
    if (!transRaw) continue;

    const origParsed = lrcRes?.lrc?.lyric ? parseLrc(lrcRes.lrc.lyric).lines : [];
    const transParsed = parseLrc(transRaw).lines;
    const aligned = alignBilingualTranslations(targetLines, origParsed, transParsed);
    if (aligned.size >= minMatches) {
      return aligned;
    }
  }

  return new Map();
}

type GtxSourceLang = 'auto' | 'en' | 'ja' | 'ko' | 'ru' | 'th';

/**
 * Picks the optimal Google GTX `sl` parameter per line:
 * - IMPORTANT: Never pass mixed Chinese+English lines into `sl=auto`, because GTX detects
 *   any batch containing Chinese characters as `zh-CN` and returns EVERY line unchanged!
 * - Pure non-Chinese Latin lines use `auto` (handles EN/FR/ES/DE/IT accurately).
 * - Mixed Chinese+Latin lines use `en` (GTX preserves Chinese verbatim and translates English cleanly).
 * - Japanese uses `ja`, Korean uses `ko`, Cyrillic uses `ru`, Thai uses `th`.
 */
export function detectGtxSourceLang(text: string): GtxSourceLang {
  const han = (text.match(HAN_RE) ?? []).length;
  const kana = (text.match(KANA_RE) ?? []).length;
  const hangul = (text.match(HANGUL_RE) ?? []).length;
  const cyrillic = (text.match(CYRILLIC_RE) ?? []).length;
  const thai = (text.match(THAI_RE) ?? []).length;

  if (hangul >= 1) return 'ko';
  if (kana >= 1) return 'ja';
  if (cyrillic >= 2) return 'ru';
  if (thai >= 2) return 'th';
  if (han >= 1) return 'en';
  return 'auto';
}

/**
 * For mixed Chinese + Korean (e.g. "사랑해 我会一直陪着你") or space-separated Chinese + Japanese
 * (e.g. "今夜星光灿烂 愛してるよ"), translating the entire line under `sl=ko`/`sl=ja` can distort
 * the Chinese half. Instead, detect foreign clauses and splice only their translations back!
 */
function needsClauseSplicing(text: string, sl: GtxSourceLang): boolean {
  const han = (text.match(HAN_RE) ?? []).length;
  if (han < 2) return false;
  if (sl === 'ko') return true;
  if (sl === 'ja' && /\s/.test(text.trim())) {
    const parts = text.trim().split(/\s+/);
    const hasPureHanClause = parts.some((p) => HAN_RE.test(p) && !KANA_RE.test(p));
    const hasKanaClause = parts.some((p) => KANA_RE.test(p));
    return hasPureHanClause && hasKanaClause;
  }
  return false;
}

/**
 * Translates unique lines via Google Translate GTX grouped by source language so mixed Chinese-foreign
 * songs NEVER get poisoned by `sl=auto` detecting the batch as `zh-CN`.
 */
async function translateBatchViaGtx(
  uniqueLines: string[],
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (uniqueLines.length === 0) return out;

  const translateChunk = async (chunk: string[], sl: GtxSourceLang): Promise<string[] | null> => {
    const joined = chunk.join('\n');
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=zh-CN&dt=t&q=${encodeURIComponent(joined)}`;
    const data = await fetchJsonWithTimeout<unknown>(url, {
      headers: { 'User-Agent': USER_AGENT },
      timeoutMs,
      fetchImpl,
    });
    if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
    const combined = (data[0] as unknown[])
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('');
    const split = combined.split(/\r?\n/).map((s) => s.trim());
    if (split.length === chunk.length) {
      return split;
    }
    return null;
  };

  // Separate clause-spliced mixed CN+KR / CN+JP lines from standard language-bucketed lines
  const buckets = new Map<GtxSourceLang, string[]>();
  const splicedLines: Array<{ line: string; sl: GtxSourceLang }> = [];

  for (const line of uniqueLines) {
    const sl = detectGtxSourceLang(line);
    if (needsClauseSplicing(line, sl)) {
      splicedLines.push({ line, sl });
    } else {
      const list = buckets.get(sl) ?? [];
      list.push(line);
      buckets.set(sl, list);
    }
  }

  // 1. Process standard language-bucketed batches (strictly same `sl` per batch!)
  for (const [sl, linesInBucket] of buckets.entries()) {
    const batches: string[][] = [];
    let cur: string[] = [];
    let curLen = 0;
    for (const line of linesInBucket) {
      if (cur.length >= 18 || (cur.length > 0 && curLen + line.length > 1100)) {
        batches.push(cur);
        cur = [];
        curLen = 0;
      }
      cur.push(line);
      curLen += line.length + 1;
    }
    if (cur.length > 0) batches.push(cur);

    for (let b = 0; b < batches.length; b += 2) {
      const pair = batches.slice(b, b + 2);
      await Promise.all(
        pair.map(async (batch) => {
          const res = await translateChunk(batch, sl);
          if (res) {
            batch.forEach((src, i) => {
              const tr = res[i]?.trim();
              if (tr && normalizeLineForMatch(tr) !== normalizeLineForMatch(src)) {
                out.set(src, tr);
              }
            });
            return;
          }
          // Fallback: smaller sub-chunks of 4 lines if a line break was merged/split
          for (let i = 0; i < batch.length; i += 4) {
            const sub = batch.slice(i, i + 4);
            const subRes = await translateChunk(sub, sl);
            if (subRes) {
              sub.forEach((src, j) => {
                const tr = subRes[j]?.trim();
                if (tr && normalizeLineForMatch(tr) !== normalizeLineForMatch(src)) {
                  out.set(src, tr);
                }
              });
            } else {
              for (const single of sub) {
                const sRes = await translateChunk([single], sl);
                const tr = sRes?.[0]?.trim();
                if (tr && normalizeLineForMatch(tr) !== normalizeLineForMatch(single)) {
                  out.set(single, tr);
                }
              }
            }
          }
        })
      );
    }
  }

  // 2. Process mixed CN+KR / space-split CN+JP lines by translating only the foreign segments and preserving Chinese verbatim
  for (const { line, sl } of splicedLines) {
    const segRe =
      sl === 'ko'
        ? /[\uac00-\ud7af\u1100-\u11ff]+(?:\s+[\uac00-\ud7af\u1100-\u11ff]+)*/g
        : /[^\s]*[\u3040-\u30ff\u31f0-\u31ff][^\s]*/g;
    const matches = Array.from(line.matchAll(segRe));
    if (matches.length === 0) continue;
    const foreignParts = matches.map((m) => m[0]);
    const translatedParts = await translateChunk(foreignParts, sl);
    if (!translatedParts) continue;
    let rebuilt = '';
    let cursor = 0;
    matches.forEach((m, idx) => {
      const start = m.index ?? cursor;
      rebuilt += line.slice(cursor, start) + (translatedParts[idx] || m[0]);
      cursor = start + m[0].length;
    });
    rebuilt += line.slice(cursor);
    const clean = rebuilt.replace(/\s{2,}/g, ' ').trim();
    if (clean && normalizeLineForMatch(clean) !== normalizeLineForMatch(line)) {
      out.set(line, clean);
    }
  }

  return out;
}

/**
 * Multi-tier automatic Chinese lyric translator:
 * - Tier 0: Skip only when NO untranslated foreign / mixed Chinese-foreign lines remain
 * - Tier 1: NetEase official curated `tlyric` (fast, direct in China, poetic human translation)
 * - Tier 2: Language-bucketed Google Translate GTX for any remaining untranslated foreign / mixed lines
 */
export async function translateLyricsToChinese(
  lyrics: ParsedLyrics,
  meta: { title?: string; artist?: string; durationSec?: number },
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number; force?: boolean }
): Promise<LyricTranslationResult> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 5000;

  if (!lyrics.lines.length) {
    return { lyrics, translatedCount: 0, source: 'none', translationMap: {} };
  }

  if (!options?.force && !needsChineseTranslation(lyrics.lines)) {
    const existingCount = lyrics.lines.filter((l) => Boolean(l.translation?.trim())).length;
    return {
      lyrics,
      translatedCount: existingCount,
      source: existingCount > 0 ? 'existing' : 'chinese_native',
      translationMap: {},
    };
  }

  const translationMap: Record<string, string> = {};
  let tier1Count = 0;
  let tier2Count = 0;

  // Identify ALL foreign / mixed Chinese-foreign lines needing translation
  const foreignIndices: number[] = [];
  lyrics.lines.forEach((l, idx) => {
    if ((!l.translation?.trim() || options?.force) && isForeignLyricLine(l.text)) {
      foreignIndices.push(idx);
    }
  });

  if (foreignIndices.length === 0) {
    return { lyrics, translatedCount: 0, source: 'chinese_native', translationMap: {} };
  }

  // Tier 1: Official NetEase bilingual tlyric
  const targetForAlign = options?.force
    ? lyrics.lines.map((l) => ({ ...l, translation: undefined }))
    : lyrics.lines;
  const neteaseAligned = await fetchNeteaseOfficialTranslation(
    targetForAlign,
    foreignIndices.length,
    meta,
    fetchImpl,
    timeoutMs
  );
  for (const [idx, tr] of neteaseAligned.entries()) {
    translationMap[String(idx)] = tr;
    tier1Count += 1;
  }

  // Tier 2: Fill remaining untranslated foreign / mixed lines via language-bucketed MT
  const remainingUnique: string[] = [];
  const seen = new Set<string>();
  for (const idx of foreignIndices) {
    if (translationMap[String(idx)]) continue;
    const text = lyrics.lines[idx].text.trim();
    if (!seen.has(text)) {
      seen.add(text);
      remainingUnique.push(text);
    }
  }

  if (remainingUnique.length > 0) {
    const mtMap = await translateBatchViaGtx(remainingUnique, fetchImpl, timeoutMs + 1000);
    for (const idx of foreignIndices) {
      if (translationMap[String(idx)]) continue;
      const tr = mtMap.get(lyrics.lines[idx].text.trim());
      if (tr) {
        translationMap[String(idx)] = tr;
        tier2Count += 1;
      }
    }
  }

  const totalTranslated = tier1Count + tier2Count;
  if (totalTranslated === 0) {
    return { lyrics, translatedCount: 0, source: 'none', translationMap: {} };
  }

  const nextLyrics = applyTranslationMap(
    options?.force
      ? { ...lyrics, lines: lyrics.lines.map((l) => ({ ...l, translation: undefined })) }
      : lyrics,
    translationMap
  );
  const source: LyricTranslationSource =
    tier1Count > 0 && tier2Count > 0
      ? 'hybrid'
      : tier1Count > 0
        ? 'netease_tlyric'
        : 'auto_mt';

  return {
    lyrics: nextLyrics,
    translatedCount: totalTranslated,
    source,
    translationMap,
  };
}
