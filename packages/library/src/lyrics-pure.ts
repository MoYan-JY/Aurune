// SPDX-License-Identifier: GPL-3.0-only

import { XMLParser } from 'fast-xml-parser';
import {
  decodeKugouKrcBytes,
  extractKrcEmbeddedLanguages,
  extractQrcLyricContentFromXml,
  type LyricLine,
  type LyricWord,
  type ParsedLyrics,
} from '@meloharbor/shared';

export function decodeLyricBytes(buf: Uint8Array): string {
  // Automatically decrypt local binary KuGou `.krc` files starting with magic `krc1`
  if (buf.length >= 10 && buf[0] === 0x6b && buf[1] === 0x72 && buf[2] === 0x63 && buf[3] === 0x31) {
    const krcText = decodeKugouKrcBytes(buf);
    if (krcText) return krcText;
  }
  const slice = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? buf.subarray(3) : buf;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(slice);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(slice);
    } catch {
      return new TextDecoder('utf-8').decode(slice);
    }
  }
}

/**
 * Checks whether a parsed lyric track contains authentic millisecond word-by-word timings
 * (YRC / KRC / QRC / TTML / Enhanced LRC) rather than line-only LRC timestamps.
 */
export function hasVerbatimWordLyrics(parsed: ParsedLyrics | null | undefined): boolean {
  if (!parsed || !Array.isArray(parsed.lines) || parsed.lines.length === 0) return false;
  let nonEmptyLines = 0;
  let verbatimLines = 0;
  for (const line of parsed.lines) {
    if (!line?.text?.trim()) continue;
    nonEmptyLines += 1;
    if (!Array.isArray(line.words) || line.words.length < 2) continue;
    let distinctStarts = 0;
    let prevStart = -1;
    for (const w of line.words) {
      if (Number.isFinite(w.startMs) && w.startMs !== prevStart) {
        distinctStarts += 1;
        prevStart = w.startMs;
      }
    }
    if (distinctStarts >= 2) verbatimLines += 1;
  }
  if (nonEmptyLines === 0) return false;
  return verbatimLines >= 2 || verbatimLines / nonEmptyLines >= 0.35;
}

const BARE_SPEAKER_LABEL_RE = /^[^:：\n，。！？,!?()（）[\]【】]{1,18}[:：]$/;

function isBareSpeakerLabel(text: string): boolean {
  const s = text.trim();
  if (!s || s.length > 19) return false;
  return BARE_SPEAKER_LABEL_RE.test(s);
}

function extractBareSpeakerName(text: string): string {
  return text.trim().replace(/[:：]$/, '').trim();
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

function assignDuetRoles(lines: LyricLine[]): void {
  const speakerOrder: string[] = [];
  for (const line of lines) {
    if (!line.speaker) continue;
    const key = line.speaker.toLowerCase();
    if (!speakerOrder.includes(key)) {
      speakerOrder.push(key);
    }
  }
  if (speakerOrder.length < 2) return;
  for (const line of lines) {
    if (!line.speaker || line.role === 'bg') continue;
    const idx = speakerOrder.indexOf(line.speaker.toLowerCase());
    line.role = idx % 2 === 0 ? 'duet_a' : 'duet_b';
  }
}

function stripLeadingBareSpeakerLines(lines: LyricLine[]): LyricLine[] {
  const out: LyricLine[] = [];
  let pendingSpeaker: string | undefined;
  let pendingUntilMs = 0;

  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    const next = lines[i + 1];
    if (
      isBareSpeakerLabel(cur.text) &&
      next &&
      !isBareSpeakerLabel(next.text) &&
      next.startMs - cur.startMs <= 3000
    ) {
      pendingSpeaker = extractBareSpeakerName(cur.text);
      pendingUntilMs = cur.startMs + 3200;
      continue;
    }
    if (pendingSpeaker && cur.startMs <= pendingUntilMs && !cur.speaker) {
      out.push({ ...cur, speaker: pendingSpeaker });
      pendingSpeaker = undefined;
    } else {
      out.push(cur);
    }
  }
  assignDuetRoles(out);
  return out;
}

// ---- Staff / Production Credit Detection & Folding (T1.3) ----

const STAFF_CREDIT_PREFIX_RE =
  /^(?:作词|填词|词|作曲|曲|词曲|词\s*[/／&]\s*曲|作词\s*[/／&]\s*作曲|编曲|混音|混音师|混音室|母带|母带工程|母带室|制作人?|执行制作人?|配唱制作人?|监制|录音|录音师|录音室|人声录音|人声编辑|和声|和声编写|吉他|木吉他|电吉他|贝斯|鼓|弦乐|弦乐编写|钢琴|键盘|合成器|统筹|企划|出品|出品人|发行|版权|宣发|封面设计|视觉设计|演唱|原唱|翻唱|演奏|乐器|OP|SP|Lyrics?\s*by|Composed\s*by|Arranged\s*by|Produced\s*by|Mixed\s*by|Mastered\s*by|Written\s*by|Vocals?\s*by|Music\s*by|Arrangement|Producer|Mix|Mastering|Recording|Vocal)\s*[:：\-—/]\s*.+$/i;

const STAFF_CREDIT_COPYRIGHT_RE = /^(?:©|℗|\(c\)|\(p\)|未经许可|版权所有|本作品|仅供试听)/i;

export function isStaffCreditLine(text: string): boolean {
  const s = text.trim();
  if (!s) return false;
  if (STAFF_CREDIT_COPYRIGHT_RE.test(s)) return true;
  if (STAFF_CREDIT_PREFIX_RE.test(s)) return true;
  return false;
}

export function classifyStaffCredits(lines: LyricLine[]): {
  lyricLines: LyricLine[];
  credits: string[];
} {
  const lyricLines: LyricLine[] = [];
  const credits: string[] = [];

  for (const line of lines) {
    if (line.kind === 'credit' || isStaffCreditLine(line.text)) {
      credits.push(line.text.trim());
    } else {
      lyricLines.push({ ...line, kind: line.kind ?? 'lyric' });
    }
  }

  // Never empty out a track if every single line matched a credit heuristic
  if (lyricLines.length === 0 && lines.length > 0) {
    return {
      lyricLines: lines.map((l) => ({ ...l, kind: l.kind ?? 'lyric' })),
      credits: [],
    };
  }
  return { lyricLines, credits };
}

// ---- 3-Tier Chorus Auto-Detection (T1.3) ----

const CHORUS_MARKER_RE =
  /^[\s[\]【】()（）<>-]*?(?:pre-?chorus|chorus|refrain|hook|副歌|高潮|副歌\s*\d+|chorus\s*\d+)[\s[\]【】()（）<>:\-—]*$/i;
const SECTION_EXIT_MARKER_RE =
  /^[\s[\]【】()（）<>-]*?(?:verse|intro|outro|bridge|interlude|solo|coda|主歌|前奏|间奏|尾奏|桥段|过渡|verse\s*\d+)[\s[\]【】()（）<>:\-—]*$/i;

function normalizeForRepetition(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim();
}

export function resolveChorusLines(inputLines: LyricLine[]): {
  lines: LyricLine[];
  hasChorus: boolean;
} {
  const lines = inputLines.map((l) => ({ ...l }));

  // Tier 1: Source-embedded tags (e.g., AMLL TTML itunes:songPart="Chorus")
  if (lines.some((l) => l.isChorus)) {
    for (const l of lines) {
      if (l.isChorus && !l.chorusOrigin) {
        l.chorusOrigin = 'source_tag';
      }
    }
    return { lines, hasChorus: true };
  }

  // Tier 2: Explicit section markers ([Chorus], [副歌], [Verse], [主歌], etc.)
  let foundMarker = false;
  let inChorusSection = false;
  const filtered: LyricLine[] = [];
  for (const line of lines) {
    const trimmed = line.text.trim();
    if (CHORUS_MARKER_RE.test(trimmed)) {
      foundMarker = true;
      inChorusSection = true;
      continue;
    }
    if (SECTION_EXIT_MARKER_RE.test(trimmed)) {
      foundMarker = true;
      inChorusSection = false;
      continue;
    }
    if (inChorusSection) {
      line.isChorus = true;
      line.chorusOrigin = 'section_marker';
    }
    filtered.push(line);
  }
  if (foundMarker && filtered.some((l) => l.isChorus)) {
    return { lines: filtered, hasChorus: true };
  }

  // Tier 3: Automatic repetition clustering
  if (lines.length < 6) {
    return { lines, hasChorus: false };
  }

  const normMap = new Map<string, number[]>();
  lines.forEach((line, idx) => {
    if (line.kind === 'credit' || line.kind === 'interlude') return;
    const norm = normalizeForRepetition(line.text);
    if (norm.length < 4) return;
    const list = normMap.get(norm) ?? [];
    list.push(idx);
    normMap.set(norm, list);
  });

  const repeatedIndices = new Set<number>();
  for (const indices of normMap.values()) {
    if (indices.length < 2) continue;
    // Require occurrences separated in time (>= 12s) or by >= 3 lines so immediate stutters don't trigger false chorus
    const spanLines = indices[indices.length - 1] - indices[0];
    const spanMs = lines[indices[indices.length - 1]].startMs - lines[indices[0]].startMs;
    if (spanLines >= 3 || spanMs >= 12000) {
      for (const idx of indices) repeatedIndices.add(idx);
    }
  }

  if (repeatedIndices.size < 2) {
    return { lines, hasChorus: false };
  }

  // Form contiguous clusters (allowing a 1-line bridge between repeated lines)
  const clusterMask = new Array<boolean>(lines.length).fill(false);
  for (const idx of repeatedIndices) clusterMask[idx] = true;
  for (let i = 1; i < lines.length - 1; i++) {
    if (!clusterMask[i] && clusterMask[i - 1] && clusterMask[i + 1]) {
      clusterMask[i] = true;
    }
  }

  // Keep only clusters with length >= 2 (a true repeated refrain block)
  let markedCount = 0;
  let i = 0;
  while (i < lines.length) {
    if (!clusterMask[i]) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < lines.length && clusterMask[j]) j += 1;
    const clusterLen = j - i;
    if (clusterLen >= 2) {
      for (let k = i; k < j; k++) {
        lines[k].isChorus = true;
        lines[k].chorusOrigin = 'repetition_cluster';
        markedCount += 1;
      }
    }
    i = j;
  }

  // Sanity guard: if >78% of the song got flagged (e.g. minimalist mantra loop), unmark first 25% intro
  if (markedCount > lines.length * 0.78) {
    const cutoff = Math.floor(lines.length * 0.25);
    for (let k = 0; k < cutoff; k++) {
      lines[k].isChorus = false;
      lines[k].chorusOrigin = undefined;
    }
  }

  const hasChorus = lines.some((l) => Boolean(l.isChorus));
  return { lines, hasChorus };
}

function finalizeParsedLyrics(
  format: ParsedLyrics['format'],
  offsetMs: number,
  rawLines: LyricLine[],
  raw: string
): ParsedLyrics {
  const { lyricLines, credits } = classifyStaffCredits(rawLines);
  const { lines, hasChorus } = resolveChorusLines(lyricLines);
  let nonEmptyLines = 0;
  let nativeVerbatimLines = 0;
  for (const line of lines) {
    if (!line.text || !line.text.trim()) continue;
    nonEmptyLines += 1;
    if (Array.isArray(line.words) && line.words.length >= 2) {
      const first = line.words[0];
      const last = line.words[line.words.length - 1];
      if (last.endMs > first.startMs) nativeVerbatimLines += 1;
    }
  }
  const isNativeVerbatim = nonEmptyLines > 0 && nativeVerbatimLines / nonEmptyLines >= 0.4;

  return {
    format,
    offsetMs,
    lines,
    credits: credits.length > 0 ? credits : undefined,
    hasChorus,
    verbatimSource: isNativeVerbatim ? 'native_platform' : 'uniform_fallback',
    alignmentConfidence: isNativeVerbatim ? 1 : undefined,
    raw,
  };
}

function parseOffsetMs(raw: string): number {
  const m = /\[offset:\s*([+-]?\d+)\s*\]/i.exec(raw);
  return m ? Number(m[1]) || 0 : 0;
}

// ---- AMLL / Apple Music TTML Parser (T1.3) ----

function parseTtmlTimestampMs(val: string | undefined | null): number {
  if (!val) return 0;
  const s = String(val).trim();
  if (!s) return 0;

  // Offset-time syntax: "1234ms", "12.5s", "1.5m", "0.5h"
  const unitMatch = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/i.exec(s);
  if (unitMatch) {
    const num = Number(unitMatch[1]);
    const unit = unitMatch[2].toLowerCase();
    if (unit === 'ms') return Math.round(num);
    if (unit === 's') return Math.round(num * 1000);
    if (unit === 'm') return Math.round(num * 60000);
    if (unit === 'h') return Math.round(num * 3600000);
  }

  // Clock-time syntax: HH:MM:SS.mmm or MM:SS.mmm or SS.mmm
  const parts = s.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]) || 0;
    const m = Number(parts[1]) || 0;
    const sec = Number(parts[2]) || 0;
    return Math.round((h * 3600 + m * 60 + sec) * 1000);
  }
  if (parts.length === 2) {
    const m = Number(parts[0]) || 0;
    const sec = Number(parts[1]) || 0;
    return Math.round((m * 60 + sec) * 1000);
  }
  const plainSec = Number(s);
  return Number.isFinite(plainSec) ? Math.round(plainSec * 1000) : 0;
}

interface OrderedXmlNode {
  [key: string]: unknown;
  ':@'?: Record<string, string>;
}

function getOrderedTagName(node: OrderedXmlNode): string | null {
  for (const key of Object.keys(node)) {
    if (key !== ':@') return key;
  }
  return null;
}

function getXmlAttr(attrs: Record<string, string> | undefined, ...names: string[]): string | undefined {
  if (!attrs) return undefined;
  for (const name of names) {
    if (attrs[`@_${name}`] !== undefined) return String(attrs[`@_${name}`]);
  }
  // Fallback suffix match (handles namespace prefixes like ttm:role, itunes:songPart, xml:id)
  for (const [k, v] of Object.entries(attrs)) {
    const bare = k.replace(/^@_/, '');
    for (const name of names) {
      if (bare === name || bare.endsWith(`:${name}`)) {
        return String(v);
      }
    }
  }
  return undefined;
}

function extractPlainTextFromNodes(nodes: OrderedXmlNode[]): string {
  let out = '';
  for (const node of nodes) {
    const tag = getOrderedTagName(node);
    if (!tag) continue;
    if (tag === '#text') {
      out += String(node['#text'] ?? '');
      continue;
    }
    const children = Array.isArray(node[tag]) ? (node[tag] as OrderedXmlNode[]) : [];
    out += extractPlainTextFromNodes(children);
  }
  return out;
}

function isChorusSongPart(songPart: string | undefined): boolean {
  if (!songPart) return false;
  return /chorus|refrain|hook|副歌|高潮/i.test(songPart);
}

/**
 * Parses AMLL / Apple Music TTML word-by-word lyrics, including:
 * - <span begin="..." end="..."> word timing
 * - <span ttm:role="x-bg"> background harmony vocals
 * - <span ttm:role="x-translation"> bilingual translation & <span ttm:role="x-roman"> romaji
 * - itunes:songPart="Chorus" on <div> or <p>
 * - ttm:agent multi-singer duet attribution
 */
export function parseTtml(raw: string): ParsedLyrics {
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    trimValues: false,
    parseTagValue: false,
    parseAttributeValue: false,
  });

  const agentNames = new Map<string, string>();
  const lines: LyricLine[] = [];

  let parsedTree: OrderedXmlNode[] = [];
  try {
    parsedTree = parser.parse(raw) as OrderedXmlNode[];
  } catch {
    return { format: 'ttml', offsetMs: 0, lines: [], raw };
  }

  const collectAgents = (nodes: OrderedXmlNode[]): void => {
    for (const node of nodes) {
      const tag = getOrderedTagName(node);
      if (!tag || tag === '#text') continue;
      const children = Array.isArray(node[tag]) ? (node[tag] as OrderedXmlNode[]) : [];
      if (tag === 'ttm:agent' || tag === 'agent') {
        const id = getXmlAttr(node[':@'], 'xml:id', 'id');
        if (id) {
          const nameText = extractPlainTextFromNodes(children).trim();
          agentNames.set(id, nameText || id);
        }
      }
      collectAgents(children);
    }
  };

  const walkBody = (nodes: OrderedXmlNode[], inheritedSongPart?: string): void => {
    for (const node of nodes) {
      const tag = getOrderedTagName(node);
      if (!tag || tag === '#text') continue;
      const children = Array.isArray(node[tag]) ? (node[tag] as OrderedXmlNode[]) : [];
      const attrs = node[':@'];
      const ownPart = getXmlAttr(attrs, 'itunes:songPart', 'songPart');
      const activePart = ownPart ?? inheritedSongPart;

      if (tag === 'p' || tag.endsWith(':p')) {
        const beginAttr = getXmlAttr(attrs, 'begin');
        const endAttr = getXmlAttr(attrs, 'end');
        const agentId = getXmlAttr(attrs, 'ttm:agent', 'agent');
        const pRole = getXmlAttr(attrs, 'ttm:role', 'role');
        let startMs = parseTtmlTimestampMs(beginAttr);
        let endMs = parseTtmlTimestampMs(endAttr);

        const words: LyricWord[] = [];
        let leadTextParts: string[] = [];
        const bgParts: string[] = [];
        let translation: string | undefined;
        let romaji: string | undefined;
        let pendingWordSpace = false;

        for (const child of children) {
          const cTag = getOrderedTagName(child);
          if (!cTag) continue;
          if (cTag === '#text') {
            const txt = String(child['#text'] ?? '');
            if (txt) {
              leadTextParts.push(txt);
              if (/\s/.test(txt) && words.length > 0) {
                pendingWordSpace = true;
              }
            }
            continue;
          }
          const cAttrs = child[':@'];
          const cChildren = Array.isArray(child[cTag]) ? (child[cTag] as OrderedXmlNode[]) : [];
          const cRole = getXmlAttr(cAttrs, 'ttm:role', 'role');

          if (cRole === 'x-bg') {
            const bgRaw = extractPlainTextFromNodes(cChildren).replace(/\s+/g, ' ').trim();
            if (bgRaw) bgParts.push(bgRaw.replace(/^\((.*)\)$/, '$1').trim());
            continue;
          }
          if (cRole === 'x-translation') {
            const tr = extractPlainTextFromNodes(cChildren).replace(/\s+/g, ' ').trim();
            if (tr) translation = translation ? `${translation} ${tr}` : tr;
            continue;
          }
          if (cRole === 'x-roman') {
            const rm = extractPlainTextFromNodes(cChildren).replace(/\s+/g, ' ').trim();
            if (rm) romaji = romaji ? `${romaji} ${rm}` : rm;
            continue;
          }

          // Word-level timing span
          const wBegin = getXmlAttr(cAttrs, 'begin');
          const wEnd = getXmlAttr(cAttrs, 'end');
          const wText = extractPlainTextFromNodes(cChildren);
          if (wBegin !== undefined && wText) {
            const ws = parseTtmlTimestampMs(wBegin);
            const we = wEnd !== undefined ? parseTtmlTimestampMs(wEnd) : ws + 300;
            if (
              pendingWordSpace &&
              words.length > 0 &&
              !/^\s/.test(wText) &&
              !/\s$/.test(words[words.length - 1].text) &&
              /[A-Za-z0-9'’]$/.test(words[words.length - 1].text) &&
              /^[A-Za-z0-9'’]/.test(wText)
            ) {
              const prevEnd = words[words.length - 1].endMs;
              words.push({ startMs: prevEnd, endMs: Math.max(prevEnd, ws), text: ' ' });
            }
            pendingWordSpace = false;
            words.push({ startMs: ws, endMs: Math.max(ws + 40, we), text: wText });
            leadTextParts.push(wText);
          } else if (wText) {
            leadTextParts.push(wText);
          }
        }

        const leadText = leadTextParts.join('').replace(/\s+/g, ' ').trim();
        const bgText = bgParts.length > 0 ? bgParts.join(' · ') : undefined;
        const finalText = leadText || bgText || '';
        if (!finalText) continue;

        if (!beginAttr && words.length > 0) startMs = words[0].startMs;
        if ((!endAttr || endMs <= startMs) && words.length > 0) {
          endMs = words[words.length - 1].endMs;
        }
        if (endMs <= startMs) endMs = startMs + 3500;

        const speaker = agentId ? agentNames.get(agentId) ?? agentId : undefined;
        const isChorus = isChorusSongPart(activePart);
        lines.push({
          startMs,
          endMs,
          text: finalText,
          translation,
          romaji,
          words: words.length > 0 ? words : undefined,
          speaker,
          role: pRole === 'x-bg' || (!leadText && Boolean(bgText)) ? 'bg' : 'lead',
          bgText: leadText ? bgText : undefined,
          isChorus: isChorus || undefined,
          chorusOrigin: isChorus ? 'source_tag' : undefined,
        });
        continue;
      }

      walkBody(children, activePart);
    }
  };

  collectAgents(parsedTree);
  walkBody(parsedTree);

  lines.sort((a, b) => a.startMs - b.startMs);
  assignDuetRoles(lines);
  return finalizeParsedLyrics('ttml', 0, lines, raw);
}

// ---- WebVTT Parser (T1.3) ----

function parseVttTimestampMs(ts: string): number {
  const clean = ts.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]) || 0;
    const m = Number(parts[1]) || 0;
    const s = Number(parts[2]) || 0;
    return Math.round((h * 3600 + m * 60 + s) * 1000);
  }
  if (parts.length === 2) {
    const m = Number(parts[0]) || 0;
    const s = Number(parts[1]) || 0;
    return Math.round((m * 60 + s) * 1000);
  }
  return 0;
}

export function parseVtt(raw: string): ParsedLyrics {
  const blocks = raw.replace(/^\uFEFF/, '').split(/\r?\n\r?\n+/);
  const lines: LyricLine[] = [];
  const timingRe = /^((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{1,3})/;

  for (const block of blocks) {
    const rawBlockLines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (rawBlockLines.length === 0) continue;
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)\b/i.test(rawBlockLines[0])) continue;

    let timingIdx = rawBlockLines.findIndex((l) => timingRe.test(l));
    if (timingIdx < 0) continue;
    const tm = timingRe.exec(rawBlockLines[timingIdx]);
    if (!tm) continue;

    const startMs = parseVttTimestampMs(tm[1]);
    const endMs = Math.max(startMs + 150, parseVttTimestampMs(tm[2]));
    const payloadLines = rawBlockLines.slice(timingIdx + 1);
    if (payloadLines.length === 0) continue;

    let speaker: string | undefined;
    let mainRaw = payloadLines[0];
    let translation: string | undefined;

    if (payloadLines.length >= 2) {
      const candidateA = payloadLines[0].replace(/<[^>]+>/g, '').trim();
      const candidateB = payloadLines[1].replace(/<[^>]+>/g, '').trim();
      if (isLikelyBilingualPair(candidateA, candidateB)) {
        translation = candidateB;
      } else {
        mainRaw = payloadLines.join(' ');
      }
    }

    const voiceMatch = /^<v(?:\.[^>\s]+)?\s+([^>]+)>/i.exec(mainRaw);
    if (voiceMatch) {
      speaker = voiceMatch[1].trim();
      mainRaw = mainRaw.slice(voiceMatch[0].length).replace(/<\/v>\s*$/i, '');
    }

    // Inline VTT timestamp cues: word<00:01.200>next...
    const words: LyricWord[] = [];
    const inlineCueRe = /<((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{1,3})>/g;
    if (inlineCueRe.test(mainRaw)) {
      inlineCueRe.lastIndex = 0;
      const parts = mainRaw.split(inlineCueRe);
      // parts = [text0, ts1, text1, ts2, text2, ...]
      const timestamps: number[] = [startMs];
      const chunks: string[] = [];
      for (let i = 0; i < parts.length; i++) {
        if (i % 2 === 0) {
          chunks.push(parts[i].replace(/<[^>]+>/g, ''));
        } else {
          timestamps.push(parseVttTimestampMs(parts[i]));
        }
      }
      for (let i = 0; i < chunks.length; i++) {
        const t = chunks[i];
        if (!t) continue;
        const ws = timestamps[i] ?? startMs;
        const we = i + 1 < timestamps.length ? timestamps[i + 1] : endMs;
        words.push({ startMs: ws, endMs: Math.max(ws + 40, we), text: t });
      }
    }

    const cleanText = mainRaw.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!cleanText) continue;

    lines.push({
      startMs,
      endMs,
      text: cleanText,
      translation,
      speaker,
      words: words.length > 0 ? words : undefined,
    });
  }

  lines.sort((a, b) => a.startMs - b.startMs);
  assignDuetRoles(lines);
  return finalizeParsedLyrics('vtt', 0, lines, raw);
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
    // Non-greedy match up to next `(startMs,durMs,flag)` tag or end-of-line so literal parentheses
    // inside lyrics like `(Yeah)` or `(和声)` are NEVER truncated or shifted!
    const wordRegex = /\((\d+),(\d+),\d+\)([\s\S]*?)(?=\(\d+,\d+,\d+\)|$)/g;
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
  return finalizeParsedLyrics('yrc', offsetMs, stripLeadingBareSpeakerLines(lines), raw);
}

/**
 * Parses KuGou KRC plaintext word-by-word format:
 * [lineStartMs,lineDurMs]<relWordStart,wordDur,0>Word...
 * Automatically decodes embedded `[language:<base64>]` translation (type=1) & romaji (type=0).
 */
export function parseKrc(raw: string): ParsedLyrics {
  const lines: LyricLine[] = [];
  const offsetMs = parseOffsetMs(raw);
  const { translationLines, romajiLines } = extractKrcEmbeddedLanguages(raw);
  let timedRowIdx = 0;

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const header = /^\[(\d+),(\d+)\](.*)$/.exec(trimmed);
    if (!header) continue;
    const lineStart = Number(header[1]);
    const lineDur = Number(header[2]);
    const body = header[3];
    const rowTrans = translationLines?.[timedRowIdx]?.trim() || undefined;
    const rowRoma = romajiLines?.[timedRowIdx]?.trim() || undefined;
    timedRowIdx += 1;

    const words: LyricWord[] = [];
    const wordRegex = /<(\d+),(\d+),\d+>([\s\S]*?)(?=<\d+,\d+,\d+>|$)/g;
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
      ...(rowTrans ? { translation: rowTrans } : {}),
      ...(rowRoma ? { romaji: rowRoma } : {}),
      words: words.length > 0 ? words : undefined,
    });
  }

  lines.sort((a, b) => a.startMs - b.startMs);
  return finalizeParsedLyrics('krc', offsetMs, stripLeadingBareSpeakerLines(lines), raw);
}

/**
 * Parses QQ Music QRC word-by-word format (both raw QRC lines and `<Lyric_1 LyricContent="..."/>` XML):
 * [lineStartMs,lineDurMs]Word(wordStartMs,wordDurMs)...
 * Supports parentheses inside word text such as `(Yeah)(1200,300)` via non-greedy token matching.
 */
export function parseQrc(raw: string): ParsedLyrics {
  const unwrapped = extractQrcLyricContentFromXml(raw);
  const lines: LyricLine[] = [];
  const offsetMs = parseOffsetMs(unwrapped);

  for (const rawLine of unwrapped.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const header = /^\[(\d+),(\d+)\](.*)$/.exec(trimmed);
    if (!header) continue;
    const lineStart = Number(header[1]);
    const lineDur = Number(header[2]);
    const body = header[3];

    const words: LyricWord[] = [];
    // Non-greedy match up to `(startMs,durMs)` preserves literal parentheses inside word text like `(Yeah)(1200,300)`
    const wordRegex = /([\s\S]*?)\((\d+),(\d+)\)/g;
    let wm: RegExpExecArray | null;
    while ((wm = wordRegex.exec(body)) !== null) {
      const text = wm[1];
      const startMs = Number(wm[2]);
      const durMs = Number(wm[3]);
      if (!text && durMs === 0) continue;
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
  return finalizeParsedLyrics('qrc', offsetMs, stripLeadingBareSpeakerLines(lines), raw);
}

/**
 * Parses standard & enhanced LRC (supporting multi-timestamp lines,
 * inline karaoke <mm:ss.xx> tags, duet speaker attribution, and duplicate-timestamp bilingual translations).
 */
export function parseLrc(
  raw: string,
  options?: { translationRaw?: string | null; romajiRaw?: string | null }
): ParsedLyrics {
  const offsetMs = parseOffsetMs(raw);
  const rawEntries: Array<{ startMs: number; text: string; words?: LyricWord[]; speaker?: string }> = [];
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

  // Filter out empty lines and bare speaker cues (e.g. "Garyu：", "Val:", "男："),
  // attaching their speaker name onto the following lyric line for Duet Dialogue mode!
  const cleanedEntries: Array<{ startMs: number; text: string; words?: LyricWord[]; speaker?: string }> = [];
  let pendingSpeaker: string | undefined;
  let pendingSpeakerUntilMs = 0;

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
      if (hasFollowingLyric) {
        pendingSpeaker = extractBareSpeakerName(clean);
        pendingSpeakerUntilMs = entry.startMs + 3200;
        continue;
      }
    }
    const speaker =
      pendingSpeaker && entry.startMs <= pendingSpeakerUntilMs ? pendingSpeaker : entry.speaker;
    if (speaker) pendingSpeaker = undefined;
    cleanedEntries.push({ ...entry, text: clean, speaker });
  }

  // Merge duplicate timestamps inside same file ONLY when they form a genuine bilingual pair (e.g. JP+CN, EN+CN, CN+EN).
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
        speaker: entry.speaker,
      });
    } else {
      merged.push({
        startMs: entry.startMs,
        endMs: entry.startMs + 4000,
        text: entry.text,
        words: entry.words,
        speaker: entry.speaker,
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

  assignDuetRoles(merged);

  // Merge external translation & romaji LRC tracks if provided
  if (options?.translationRaw) {
    const trans = parseLrc(options.translationRaw);
    attachSecondaryTrack(merged, trans.lines, 'translation');
  }
  if (options?.romajiRaw) {
    const roma = parseLrc(options.romajiRaw);
    attachSecondaryTrack(merged, roma.lines, 'romaji');
  }

  return finalizeParsedLyrics('lrc', offsetMs, merged, raw);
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

  if (options?.hintFormat === 'ttml' || /^<\?xml[\s\S]*?<tt\b|^<tt\b/i.test(trimmed)) {
    const res = parseTtml(trimmed);
    if (options?.translationRaw) attachSecondaryTrack(res.lines, parseLrc(options.translationRaw).lines, 'translation');
    if (options?.romajiRaw) attachSecondaryTrack(res.lines, parseLrc(options.romajiRaw).lines, 'romaji');
    return res;
  }
  if (options?.hintFormat === 'vtt' || /^WEBVTT\b/i.test(trimmed)) {
    const res = parseVtt(trimmed);
    if (options?.translationRaw) attachSecondaryTrack(res.lines, parseLrc(options.translationRaw).lines, 'translation');
    if (options?.romajiRaw) attachSecondaryTrack(res.lines, parseLrc(options.romajiRaw).lines, 'romaji');
    return res;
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
  if (
    options?.hintFormat === 'qrc' ||
    /<Lyric_1\b|LyricContent\s*=/i.test(trimmed) ||
    /^\[\d+,\d+\].*?\(\d+,\d+\)/m.test(trimmed)
  ) {
    const res = parseQrc(trimmed);
    if (res.lines.length > 0) {
      if (options?.translationRaw) attachSecondaryTrack(res.lines, parseLrc(options.translationRaw).lines, 'translation');
      if (options?.romajiRaw) attachSecondaryTrack(res.lines, parseLrc(options.romajiRaw).lines, 'romaji');
      return res;
    }
  }

  const lrc = parseLrc(trimmed, options);
  if (lrc.lines.length > 0) return lrc;

  // Fallback plain untimed lyrics
  const plainLines: LyricLine[] = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((text, idx) => ({
      startMs: idx * 4000,
      endMs: (idx + 1) * 4000,
      text,
    }));
  return finalizeParsedLyrics('plain', 0, plainLines, raw);
}

// ---- Version-Aware Multi-Source Lyric Scoring (Anti-Mismatch Gate, T1.3) ----

export interface LyricMatchTarget {
  title: string;
  artist?: string;
  album?: string;
  durationSec?: number;
}

export interface LyricCandidateInput {
  title: string;
  artist?: string;
  album?: string;
  durationSec?: number;
  hasSyncedLyrics?: boolean;
  hasWordTiming?: boolean;
  hasTranslation?: boolean;
}

export interface LyricCandidateScore {
  score: number;
  versionMismatch: boolean;
  reasons: string[];
}

type VersionFlavor = 'live' | 'remix' | 'acoustic' | 'instrumental' | 'cover';

const VERSION_FLAVOR_PATTERNS: Record<VersionFlavor, RegExp> = {
  live: /\b(?:live|concert|unplugged|tour)\b|现场版?|演唱会|音乐会/i,
  remix: /\b(?:remix|dj|club\s*mix|mashup|sped\s*up|slowed|nightcore|0\.\d+x|1\.\d+x)\b|电音版?|加速版?|降调版?|慢速版?/i,
  acoustic: /\b(?:acoustic|stripped)\b|木吉他|不插电|纯享版?/i,
  instrumental: /\b(?:instrumental|karaoke|off\s*vocal|inst\.?)\b|纯音乐|伴奏版?|无人声/i,
  cover: /\b(?:cover)\b|翻唱版?/i,
};

function detectVersionFlavors(text: string): Set<VersionFlavor> {
  const set = new Set<VersionFlavor>();
  for (const [flavor, re] of Object.entries(VERSION_FLAVOR_PATTERNS) as Array<[VersionFlavor, RegExp]>) {
    if (re.test(text)) set.add(flavor);
  }
  return set;
}

function normalizeTitleCore(text: string): string {
  return text
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]|（[^）]*）|【[^】]*】/g, ' ')
    .replace(/[\s\-_.,'"·•/\\]+/g, '')
    .trim();
}

function charBigramJaccard(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const toSet = (s: string) => {
    const out = new Set<string>();
    if (s.length < 2) {
      out.add(s);
      return out;
    }
    for (let i = 0; i < s.length - 1; i++) {
      out.add(s.slice(i, i + 2));
    }
    return out;
  };
  const sa = toSet(a);
  const sb = toSet(b);
  let inter = 0;
  for (const g of sa) {
    if (sb.has(g)) inter += 1;
  }
  const union = sa.size + sb.size - inter;
  return union > 0 ? inter / union : 0;
}

export function scoreLyricCandidate(
  target: LyricMatchTarget,
  candidate: LyricCandidateInput
): LyricCandidateScore {
  let score = 0;
  let versionMismatch = false;
  const reasons: string[] = [];

  const targetFull = `${target.title} ${target.album ?? ''}`;
  const candFull = `${candidate.title} ${candidate.album ?? ''}`;
  const targetFlavors = detectVersionFlavors(targetFull);
  const candFlavors = detectVersionFlavors(candFull);

  const penalties: Record<VersionFlavor, number> = {
    instrumental: 60,
    remix: 50,
    live: 45,
    acoustic: 30,
    cover: 28,
  };

  for (const flavor of Object.keys(penalties) as VersionFlavor[]) {
    const tHas = targetFlavors.has(flavor);
    const cHas = candFlavors.has(flavor);
    if (tHas !== cHas) {
      score -= penalties[flavor];
      versionMismatch = true;
      reasons.push(`version_mismatch:${flavor}`);
    } else if (tHas && cHas) {
      score += 12;
      reasons.push(`version_match:${flavor}`);
    }
  }

  // Title core similarity
  const tCore = normalizeTitleCore(target.title);
  const cCore = normalizeTitleCore(candidate.title);
  if (tCore && cCore) {
    if (tCore === cCore) {
      score += 40;
      reasons.push('title_exact');
    } else if (tCore.includes(cCore) || cCore.includes(tCore)) {
      score += 24;
      reasons.push('title_contains');
    } else {
      const sim = charBigramJaccard(tCore, cCore);
      score += Math.round(sim * 30);
      if (sim < 0.35) score -= 18;
    }
  }

  // Artist similarity
  if (target.artist && target.artist !== '未知歌手' && candidate.artist) {
    const ta = normalizeTitleCore(target.artist);
    const ca = normalizeTitleCore(candidate.artist);
    if (ta && ca) {
      if (ta === ca) {
        score += 24;
        reasons.push('artist_exact');
      } else if (ta.includes(ca) || ca.includes(ta)) {
        score += 15;
        reasons.push('artist_partial');
      } else {
        const sim = charBigramJaccard(ta, ca);
        score += Math.round(sim * 18);
        if (sim < 0.2) score -= 14;
      }
    }
  }

  // Duration proximity
  if (target.durationSec && target.durationSec > 0 && candidate.durationSec && candidate.durationSec > 0) {
    const delta = Math.abs(target.durationSec - candidate.durationSec);
    if (delta <= 2) {
      score += 20;
      reasons.push('duration_exact');
    } else if (delta <= 5) {
      score += 12;
    } else if (delta <= 12) {
      score += 4;
    } else if (delta > 60) {
      score -= 48;
      reasons.push('duration_far');
    } else if (delta > 25) {
      score -= 24;
      reasons.push('duration_drift');
    }
  }

  // Richness bonuses
  if (candidate.hasWordTiming) score += 14;
  else if (candidate.hasSyncedLyrics) score += 10;
  if (candidate.hasTranslation) score += 6;

  return { score, versionMismatch, reasons };
}

/**
 * Queries public non-DRM lyric database (LRCLIB) with version-aware scoring
 * to fill missing local LRC when explicitly requested by the user.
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
        headers: { 'User-Agent': 'Aurune/2.4 (https://github.com/MoYan-JY/Aurune)' },
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      const list = (await res.json()) as Array<{
        syncedLyrics?: string;
        plainLyrics?: string;
        trackName?: string;
        artistName?: string;
        albumName?: string;
        duration?: number;
      }>;
      if (!Array.isArray(list) || list.length === 0) return null;

      const ranked = list
        .filter((item) => Boolean(item.syncedLyrics || item.plainLyrics))
        .map((item) => ({
          item,
          eval: scoreLyricCandidate(
            { title, artist, durationSec },
            {
              title: item.trackName ?? '',
              artist: item.artistName ?? '',
              album: item.albumName ?? '',
              durationSec: item.duration,
              hasSyncedLyrics: Boolean(item.syncedLyrics),
            }
          ),
        }))
        .sort((a, b) => b.eval.score - a.eval.score);

      const best = ranked[0];
      if (!best || best.eval.score < -15) return null;
      const raw = best.item.syncedLyrics || best.item.plainLyrics;
      if (!raw) return null;
      return { rawLrc: raw, sourceLabel: `LRCLIB · ${best.item.trackName ?? title}` };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}
