import fs from 'node:fs';
import path from 'node:path';
import type { LyricLine, LyricWord, ParsedLyrics } from '@meloharbor/shared';

function decodeLyricBuffer(buf: Buffer): string {
  // Strip UTF-8 BOM if present
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buf);
    } catch {
      return buf.toString('utf8');
    }
  }
}

const BARE_SPEAKER_LABEL_RE = /^[^:：\n，。！？,!?()（）[\]【】]{1,18}[:：]$/;

function isBareSpeakerLabel(text: string): boolean {
  const s = text.trim();
  if (!s || s.length > 19) return false;
  return BARE_SPEAKER_LABEL_RE.test(s);
}

function isLikelyBilingualPair(a: string, b: string): boolean {
  if (isBareSpeakerLabel(a) || isBareSpeakerLabel(b)) return false;
  const aCjk = /[\u4e00-\u9fff]/.test(a);
  const bCjk = /[\u4e00-\u9fff]/.test(b);
  const aKana = /[\u3040-\u30ff]/.test(a);
  const bKana = /[\u3040-\u30ff]/.test(b);
  const aHangul = /[\uac00-\ud7af]/.test(a);
  const bHangul = /[\uac00-\ud7af]/.test(b);
  const aLatin = /[A-Za-z]{2,}/.test(a);
  const bLatin = /[A-Za-z]{2,}/.test(b);

  if (aKana !== bKana) return true;
  if (aHangul !== bHangul) return true;
  if (aCjk && !aKana && !aHangul && bLatin && !bCjk) return true;
  if (bCjk && !bKana && !bHangul && aLatin && !aCjk) return true;
  return false;
}

function stripLeadingBareSpeakerLines(lines: LyricLine[]): LyricLine[] {
  const out: LyricLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    const next = lines[i + 1];
    if (
      isBareSpeakerLabel(cur.text) &&
      next &&
      !isBareSpeakerLabel(next.text) &&
      next.startMs - cur.startMs <= 3000
    ) {
      continue;
    }
    out.push(cur);
  }
  return out;
}

function parseOffsetMs(raw: string): number {
  const m = /\[offset:\s*([+-]?\d+)\s*\]/i.exec(raw);
  return m ? Number(m[1]) || 0 : 0;
}

/**
 * Parses NetEase YRC word-by-word format:
 * [lineStartMs,lineDurMs](wordStartMs,wordDurMs,0)Word...
 */
export function parseYrc(raw: string): ParsedLyrics {
  const lines: LyricLine[] = [];
  const offsetMs = parseOffsetMs(raw);

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const header = /^\[(\d+),(\d+)\](.*)$/.exec(trimmed);
    if (!header) continue;
    const lineStart = Number(header[1]);
    const lineDur = Number(header[2]);
    const body = header[3];

    const words: LyricWord[] = [];
    const wordRegex = /\((\d+),(\d+),\d+\)([^(]*)/g;
    let wm: RegExpExecArray | null;
    while ((wm = wordRegex.exec(body)) !== null) {
      const startMs = Number(wm[1]);
      const durMs = Number(wm[2]);
      const text = wm[3];
      words.push({ startMs, endMs: startMs + durMs, text });
    }

    const text = words.length > 0 ? words.map((w) => w.text).join('').trim() : body.trim();
    if (!text) continue;
    lines.push({
      startMs: lineStart,
      endMs: lineStart + Math.max(100, lineDur),
      text,
      words: words.length > 0 ? words : undefined,
    });
  }

  lines.sort((a, b) => a.startMs - b.startMs);
  return { format: 'yrc', offsetMs, lines: stripLeadingBareSpeakerLines(lines), raw };
}

/**
 * Parses KuGou KRC plaintext word-by-word format:
 * [lineStartMs,lineDurMs]<relWordStart,wordDur,0>Word...
 */
export function parseKrc(raw: string): ParsedLyrics {
  const lines: LyricLine[] = [];
  const offsetMs = parseOffsetMs(raw);

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const header = /^\[(\d+),(\d+)\](.*)$/.exec(trimmed);
    if (!header) continue;
    const lineStart = Number(header[1]);
    const lineDur = Number(header[2]);
    const body = header[3];

    const words: LyricWord[] = [];
    const wordRegex = /<(\d+),(\d+),\d+>([^<]*)/g;
    let wm: RegExpExecArray | null;
    while ((wm = wordRegex.exec(body)) !== null) {
      const startMs = lineStart + Number(wm[1]);
      const durMs = Number(wm[2]);
      const text = wm[3];
      words.push({ startMs, endMs: startMs + durMs, text });
    }

    const text = words.length > 0 ? words.map((w) => w.text).join('').trim() : body.trim();
    if (!text) continue;
    lines.push({
      startMs: lineStart,
      endMs: lineStart + Math.max(100, lineDur),
      text,
      words: words.length > 0 ? words : undefined,
    });
  }

  lines.sort((a, b) => a.startMs - b.startMs);
  return { format: 'krc', offsetMs, lines: stripLeadingBareSpeakerLines(lines), raw };
}

/**
 * Parses QQ Music QRC word-by-word format:
 * [lineStartMs,lineDurMs]Word(wordStartMs,wordDurMs)...
 */
export function parseQrc(raw: string): ParsedLyrics {
  const lines: LyricLine[] = [];
  const offsetMs = parseOffsetMs(raw);

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const header = /^\[(\d+),(\d+)\](.*)$/.exec(trimmed);
    if (!header) continue;
    const lineStart = Number(header[1]);
    const lineDur = Number(header[2]);
    const body = header[3];

    const words: LyricWord[] = [];
    const wordRegex = /([^(]+)\((\d+),(\d+)\)/g;
    let wm: RegExpExecArray | null;
    while ((wm = wordRegex.exec(body)) !== null) {
      const text = wm[1];
      const startMs = Number(wm[2]);
      const durMs = Number(wm[3]);
      words.push({ startMs, endMs: startMs + durMs, text });
    }

    const text = words.length > 0 ? words.map((w) => w.text).join('').trim() : body.trim();
    if (!text) continue;
    lines.push({
      startMs: lineStart,
      endMs: lineStart + Math.max(100, lineDur),
      text,
      words: words.length > 0 ? words : undefined,
    });
  }

  lines.sort((a, b) => a.startMs - b.startMs);
  return { format: 'qrc', offsetMs, lines: stripLeadingBareSpeakerLines(lines), raw };
}

/**
 * Parses standard & enhanced LRC (supporting multi-timestamp lines,
 * inline karaoke <mm:ss.xx> tags, and duplicate-timestamp bilingual translations).
 */
export function parseLrc(
  raw: string,
  options?: { translationRaw?: string | null; romajiRaw?: string | null }
): ParsedLyrics {
  const offsetMs = parseOffsetMs(raw);
  const rawEntries: Array<{ startMs: number; text: string; words?: LyricWord[] }> = [];
  const stampRegex = /\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

  for (const line of raw.split(/\r?\n/)) {
    const matches = Array.from(line.matchAll(stampRegex));
    if (matches.length === 0) continue;

    const last = matches[matches.length - 1];
    const bodyRaw = line.slice((last.index ?? 0) + last[0].length).trim();

    // Check for inline enhanced LRC word tags: <mm:ss.xx>word
    const inlineWords: LyricWord[] = [];
    const enhancedRegex = /<(\d+):(\d{1,2})(?:[.:](\d{1,3}))?>([^<]*)/g;
    const enhancedMatches = Array.from(bodyRaw.matchAll(enhancedRegex));
    let cleanText = bodyRaw;
    if (enhancedMatches.length > 0) {
      for (let i = 0; i < enhancedMatches.length; i++) {
        const em = enhancedMatches[i];
        const ms = stampToMs(em[1], em[2], em[3]);
        const nextMs =
          i + 1 < enhancedMatches.length
            ? stampToMs(enhancedMatches[i + 1][1], enhancedMatches[i + 1][2], enhancedMatches[i + 1][3])
            : ms + 600;
        inlineWords.push({ startMs: ms, endMs: Math.max(ms + 50, nextMs), text: em[4] });
      }
      cleanText = inlineWords.map((w) => w.text).join('').trim();
    }

    for (const m of matches) {
      const startMs = stampToMs(m[1], m[2], m[3]);
      rawEntries.push({
        startMs,
        text: cleanText,
        words: inlineWords.length > 0 ? inlineWords : undefined,
      });
    }
  }

  rawEntries.sort((a, b) => a.startMs - b.startMs);

  // Filter out empty lines and bare speaker cues (e.g. "Garyu：", "Val:", "男：") that immediately precede an actual lyric line
  const cleanedEntries: Array<{ startMs: number; text: string; words?: LyricWord[] }> = [];
  for (let i = 0; i < rawEntries.length; i++) {
    const entry = rawEntries[i];
    const clean = entry.text.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    if (isBareSpeakerLabel(clean)) {
      let hasFollowingLyric = false;
      for (let j = i + 1; j < rawEntries.length; j++) {
        const nextText = rawEntries[j].text.trim();
        if (!nextText) continue;
        if (rawEntries[j].startMs - entry.startMs <= 3000 && !isBareSpeakerLabel(nextText)) {
          hasFollowingLyric = true;
        }
        break;
      }
      if (hasFollowingLyric) continue;
    }
    cleanedEntries.push({ ...entry, text: clean });
  }

  // Merge duplicate timestamps inside same file ONLY when they form a genuine bilingual pair (e.g. JP+CN, EN+CN, CN+EN).
  // Same-language Chinese pairs are never demoted to tiny subtitles!
  const merged: LyricLine[] = [];
  for (const entry of cleanedEntries) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev.startMs - entry.startMs) <= 40) {
      if (prev.text === entry.text) {
        continue;
      }
      if (!prev.translation && isLikelyBilingualPair(prev.text, entry.text)) {
        prev.translation = entry.text;
        continue;
      }
      if (!prev.words && !entry.words && prev.text.length + entry.text.length <= 22) {
        prev.text = `${prev.text}  ${entry.text}`;
        continue;
      }
      merged.push({
        startMs: prev.startMs + 20,
        endMs: prev.startMs + 4020,
        text: entry.text,
        words: entry.words,
      });
    } else {
      merged.push({
        startMs: entry.startMs,
        endMs: entry.startMs + 4000,
        text: entry.text,
        words: entry.words,
      });
    }
  }

  // Compute accurate endMs from next line's startMs
  for (let i = 0; i < merged.length; i++) {
    if (i + 1 < merged.length) {
      merged[i].endMs = Math.max(merged[i].startMs + 250, merged[i + 1].startMs);
    } else {
      merged[i].endMs = merged[i].startMs + 6000;
    }
  }

  // Merge external translation & romaji LRC tracks if provided
  if (options?.translationRaw) {
    const trans = parseLrc(options.translationRaw);
    attachSecondaryTrack(merged, trans.lines, 'translation');
  }
  if (options?.romajiRaw) {
    const roma = parseLrc(options.romajiRaw);
    attachSecondaryTrack(merged, roma.lines, 'romaji');
  }

  return { format: 'lrc', offsetMs, lines: merged, raw };
}

function attachSecondaryTrack(
  primary: LyricLine[],
  secondary: LyricLine[],
  field: 'translation' | 'romaji'
): void {
  for (const s of secondary) {
    let best: LyricLine | null = null;
    let bestDiff = 350; // 350ms alignment window
    for (const p of primary) {
      const diff = Math.abs(p.startMs - s.startMs);
      if (diff <= bestDiff) {
        bestDiff = diff;
        best = p;
      }
    }
    if (best && !best[field]) {
      best[field] = s.text;
    }
  }
}

function stampToMs(minStr: string, secStr: string, fracStr?: string): number {
  const min = Number(minStr) || 0;
  const sec = Number(secStr) || 0;
  let fracMs = 0;
  if (fracStr) {
    if (fracStr.length === 1) fracMs = Number(fracStr) * 100;
    else if (fracStr.length === 2) fracMs = Number(fracStr) * 10;
    else fracMs = Number(fracStr.slice(0, 3));
  }
  return Math.round((min * 60 + sec) * 1000 + fracMs);
}

export function autoParseLyrics(
  raw: string,
  options?: { translationRaw?: string | null; romajiRaw?: string | null; hintFormat?: ParsedLyrics['format'] }
): ParsedLyrics {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { format: 'plain', offsetMs: 0, lines: [], raw };
  }

  if (options?.hintFormat === 'yrc' || /^\[\d+,\d+\]\(\d+,\d+,\d+\)/m.test(trimmed)) {
    const res = parseYrc(trimmed);
    if (options?.translationRaw) attachSecondaryTrack(res.lines, parseLrc(options.translationRaw).lines, 'translation');
    if (options?.romajiRaw) attachSecondaryTrack(res.lines, parseLrc(options.romajiRaw).lines, 'romaji');
    return res;
  }
  if (options?.hintFormat === 'krc' || /^\[\d+,\d+\]<\d+,\d+,\d+>/m.test(trimmed)) {
    const res = parseKrc(trimmed);
    if (options?.translationRaw) attachSecondaryTrack(res.lines, parseLrc(options.translationRaw).lines, 'translation');
    if (options?.romajiRaw) attachSecondaryTrack(res.lines, parseLrc(options.romajiRaw).lines, 'romaji');
    return res;
  }
  if (options?.hintFormat === 'qrc' || /^\[\d+,\d+\][^(]+\(\d+,\d+\)/m.test(trimmed)) {
    const res = parseQrc(trimmed);
    if (options?.translationRaw) attachSecondaryTrack(res.lines, parseLrc(options.translationRaw).lines, 'translation');
    if (options?.romajiRaw) attachSecondaryTrack(res.lines, parseLrc(options.romajiRaw).lines, 'romaji');
    return res;
  }

  const lrc = parseLrc(trimmed, options);
  if (lrc.lines.length > 0) return lrc;

  // Fallback plain untimed lyrics
  const plainLines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((text, idx) => ({
      startMs: idx * 4000,
      endMs: (idx + 1) * 4000,
      text,
    }));
  return { format: 'plain', offsetMs: 0, lines: plainLines, raw };
}

export function loadLyricsFromFile(lyricPath: string): ParsedLyrics | null {
  if (!lyricPath || !fs.existsSync(lyricPath)) return null;
  try {
    const buf = fs.readFileSync(lyricPath);
    const raw = decodeLyricBuffer(buf);
    const ext = path.extname(lyricPath).toLowerCase();
    const hint =
      ext === '.yrc' ? 'yrc' : ext === '.krc' ? 'krc' : ext === '.qrc' ? 'qrc' : 'lrc';
    const parsed = autoParseLyrics(raw, { hintFormat: hint });
    parsed.sourceLabel = path.basename(lyricPath);
    return parsed;
  } catch {
    return null;
  }
}

export function findSidecarLyricFile(audioFilePath: string): string | null {
  const base = audioFilePath.replace(/\.[^.]+$/, '');
  for (const ext of ['.yrc', '.krc', '.qrc', '.lrc']) {
    const candidate = `${base}${ext}`;
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Queries public non-DRM lyric database (LRCLIB) to fill missing local LRC
 * when explicitly requested by the user, then persists as UTF-8 .lrc.
 */
export async function searchOnlineLyrics(
  title: string,
  artist: string,
  durationSec?: number
): Promise<{ rawLrc: string; sourceLabel: string } | null> {
  try {
    const params = new URLSearchParams();
    params.set('track_name', title);
    if (artist && artist !== '未知歌手') params.set('artist_name', artist);
    if (durationSec && durationSec > 0) params.set('duration', String(Math.round(durationSec)));

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(`https://lrclib.net/api/search?${params.toString()}`, {
        headers: { 'User-Agent': 'MeloHarbor/1.0 (https://meloharbor.local)' },
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      const list = (await res.json()) as Array<{
        syncedLyrics?: string;
        plainLyrics?: string;
        trackName?: string;
        artistName?: string;
      }>;
      if (!Array.isArray(list) || list.length === 0) return null;
      const best = list.find((item) => Boolean(item.syncedLyrics)) ?? list[0];
      const raw = best.syncedLyrics || best.plainLyrics;
      if (!raw) return null;
      return { rawLrc: raw, sourceLabel: `LRCLIB · ${best.trackName ?? title}` };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}
