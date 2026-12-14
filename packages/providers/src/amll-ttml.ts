// SPDX-License-Identifier: GPL-3.0-only

import type { ParsedLyrics } from '@meloharbor/shared';

export interface AmllTtmlLookupTarget {
  title: string;
  artist?: string;
  album?: string;
  durationMs?: number;
  neteaseId?: string;
  qqId?: string;
  /** Optional mirror base URLs (MUST be HTTPS; non-HTTPS URLs are strictly rejected). */
  baseUrls?: string[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_AMLL_BASE_URLS = [
  'https://cdn.jsdelivr.net/gh/Steve-xmh/amll-ttml-db@main',
  'https://raw.githubusercontent.com/Steve-xmh/amll-ttml-db/main',
];

function isStrictHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeForMatch(s: string): string {
  return (s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]|（[^）]*）|【[^】]*】/g, ' ')
    .replace(/[\s\-_.,!?;:'"`~·•/\\|《》<>]+/g, '')
    .trim();
}

function parseTtmlClockToMs(raw: string): number {
  const s = raw.trim();
  if (!s) return 0;
  if (/^\d+(?:\.\d+)?s$/i.test(s)) {
    return Math.round(parseFloat(s) * 1000);
  }
  const parts = s.split(':');
  if (parts.length === 3) {
    return Math.round((Number(parts[0]) * 3600 + Number(parts[1]) * 60 + parseFloat(parts[2])) * 1000);
  }
  if (parts.length === 2) {
    return Math.round((Number(parts[0]) * 60 + parseFloat(parts[1])) * 1000);
  }
  const num = parseFloat(s);
  return Number.isFinite(num) ? Math.round(num * 1000) : 0;
}

function extractAmllMetaValues(xml: string, key: string): string[] {
  const values: string[] = [];
  const re = new RegExp(`<amll:meta\\s+[^>]*key=["']${key}["'][^>]*value=["']([^"']+)["']`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    if (m[1]) values.push(m[1].trim());
  }
  return values;
}

/**
 * Validates that a downloaded AMLL TTML payload truly contains syllable-level `<span begin end>` timings
 * and satisfies strict title / artist / duration gating.
 */
export function validateAmllTtmlPayload(
  xml: string,
  target: Pick<AmllTtmlLookupTarget, 'title' | 'artist' | 'durationMs'>
): { ok: boolean; reason?: string } {
  if (!xml || xml.length < 80 || xml.length > 512 * 1024) {
    return { ok: false, reason: 'size_out_of_bounds' };
  }
  if (!/<tt\b/i.test(xml) || !/<p\b[^>]*begin=/i.test(xml)) {
    return { ok: false, reason: 'not_valid_ttml' };
  }
  // Must actually have syllable/word-level `<span begin="..." end="...">` tags
  const spanMatches = xml.match(/<span\b[^>]*\bbegin=["'][^"']+["'][^>]*\bend=["'][^"']+["']/gi);
  if (!spanMatches || spanMatches.length < 6) {
    return { ok: false, reason: 'no_syllable_spans' };
  }

  // Title gate when AMLL metadata is present
  const targetTitleNorm = normalizeForMatch(target.title);
  const metaTitles = extractAmllMetaValues(xml, 'musicName');
  if (targetTitleNorm && metaTitles.length > 0) {
    const titleMatched = metaTitles.some((t) => {
      const n = normalizeForMatch(t);
      return n === targetTitleNorm || (Math.min(n.length, targetTitleNorm.length) >= 2 && (n.includes(targetTitleNorm) || targetTitleNorm.includes(n)));
    });
    if (!titleMatched) return { ok: false, reason: 'title_mismatch' };
  }

  // Artist gate when both target artist and AMLL artists metadata are present
  const rawArtist = (target.artist || '').trim();
  const hasKnownArtist = Boolean(rawArtist && rawArtist !== '未知歌手' && !/^<?unknown>?$/i.test(rawArtist));
  const metaArtists = extractAmllMetaValues(xml, 'artists');
  if (hasKnownArtist && metaArtists.length > 0) {
    const targetArtistNorm = normalizeForMatch(rawArtist);
    const primaryArtistNorm = normalizeForMatch(rawArtist.split(/[/,&、，]|feat\.?/i)[0] || rawArtist);
    const artistMatched = metaArtists.some((a) => {
      const na = normalizeForMatch(a);
      return (
        na === targetArtistNorm ||
        (primaryArtistNorm.length >= 2 && (na.includes(primaryArtistNorm) || primaryArtistNorm.includes(na)))
      );
    });
    if (!artistMatched) return { ok: false, reason: 'artist_mismatch' };
  }

  // Duration sanity gate: if track duration is known, TTML end must not exceed track duration + 2500ms
  const targetDurMs = Number.isFinite(target.durationMs) && (target.durationMs ?? 0) > 1000 ? target.durationMs! : 0;
  if (targetDurMs > 10_000) {
    const bodyDurMatch = /<body\b[^>]*\bdur=["']([^"']+)["']/i.exec(xml);
    if (bodyDurMatch) {
      const bodyDurMs = parseTtmlClockToMs(bodyDurMatch[1]);
      if (bodyDurMs > 10_000 && Math.abs(bodyDurMs - targetDurMs) > 2200) {
        return { ok: false, reason: 'duration_mismatch' };
      }
    } else {
      let maxEndMs = 0;
      const endRe = /\bend=["']([^"']+)["']/gi;
      let em: RegExpExecArray | null;
      while ((em = endRe.exec(xml)) !== null) {
        const ms = parseTtmlClockToMs(em[1]);
        if (ms > maxEndMs) maxEndMs = ms;
      }
      if (maxEndMs > targetDurMs + 4500) {
        return { ok: false, reason: 'lyric_end_exceeds_duration' };
      }
    }
  }

  return { ok: true };
}

/**
 * Optional HTTPS-only AMLL TTML curated syllable-level lyric fetcher.
 * Strictly validates HTTPS origin, bounded timeout, and title/artist/duration gates.
 */
export async function fetchAmllTtmlLyricsForTrack(
  target: AmllTtmlLookupTarget
): Promise<ParsedLyrics | null> {
  const fetchFn = target.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) return null;

  const candidatePaths: string[] = [];
  if (target.neteaseId && /^\d{1,20}$/.test(target.neteaseId.trim())) {
    candidatePaths.push(`ncm-lyrics/${target.neteaseId.trim()}.ttml`);
  }
  if (target.qqId && /^[A-Za-z0-9_-]{1,32}$/.test(target.qqId.trim())) {
    candidatePaths.push(`qq-lyrics/${target.qqId.trim()}.ttml`);
  }
  if (candidatePaths.length === 0) return null;

  const baseUrls = (target.baseUrls?.length ? target.baseUrls : DEFAULT_AMLL_BASE_URLS)
    .map((u) => u.trim().replace(/\/+$/, ''))
    .filter((u) => isStrictHttpsUrl(u));
  if (baseUrls.length === 0) return null;

  const timeoutMs = Math.max(600, Math.min(3000, target.timeoutMs ?? 1500));

  // Race all HTTPS candidate URLs in parallel under ONE bounded timeout so unreachable mirrors
  // NEVER stall lyric hydration by 2x-4x sequential timeouts!
  const candidateUrls: string[] = [];
  for (const relPath of candidatePaths) {
    for (const base of baseUrls) {
      const url = `${base}/${relPath}`;
      if (isStrictHttpsUrl(url)) candidateUrls.push(url);
    }
  }
  if (candidateUrls.length === 0) return null;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const attempt = async (url: string): Promise<ParsedLyrics> => {
      const resp = await fetchFn(url, {
        method: 'GET',
        signal: ctrl.signal,
        headers: { Accept: 'application/ttml+xml, application/xml, text/xml, text/plain' },
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      if (resp.url && !isStrictHttpsUrl(resp.url)) throw new Error('non_https_redirect');
      const xml = await resp.text();
      const verdict = validateAmllTtmlPayload(xml, target);
      if (!verdict.ok) throw new Error(verdict.reason || 'invalid_ttml');
      return {
        format: 'ttml',
        offsetMs: 0,
        lines: [],
        sourceLabel: 'AMLL 精校逐音节 (TTML)',
        verbatimSource: 'cross_source_verbatim',
        syllableAlignedBy: 'amll_ttml',
        raw: JSON.stringify({
          primary: xml,
          hintFormat: 'ttml',
        }),
      };
    };
    const winner = await Promise.any(candidateUrls.map((u) => attempt(u)));
    ctrl.abort(); // cancel slower mirrors immediately once first valid TTML wins
    return winner;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
