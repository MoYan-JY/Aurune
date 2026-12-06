// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { LyricLine, ParsedLyrics } from '@meloharbor/shared';

const INSTRUMENTAL_NOTICE_RE =
  /纯音乐|没有填词|无歌词|请欣赏|请您欣赏|instrumental|pure\s*music|no\s*lyrics|此歌曲为没有填词|该歌曲为没有填词/i;

const CREDIT_ONLY_RE =
  /^(?:作词|作曲|编曲|词|曲|演唱|歌手|制作人|混音|母带|录音|和声|吉他|贝斯|鼓|弦乐|钢琴|监制|出品|发行|统筹|策划|企划|文案|封面|OP|SP|Lyricist|Composer|Arranger|Producer|Mixed|Mastered)\s*[:：]/i;

/**
 * Returns true when a track has no real vocal lyrics (empty lyrics or only standard
 * instrumental placeholders like "该歌曲为没有填词的纯音乐，请您欣赏" / "纯音乐，请欣赏").
 * In that case, 3D Stage & 2D lyric views should cleanly display:
 *   Line 1 (large): Track Title
 *   Line 2 (smaller): Track Artist
 */
export function isInstrumentalLyrics(lyrics: ParsedLyrics | null | undefined): boolean {
  const lines = lyrics?.lines ?? [];
  if (lines.length === 0) return true;

  const nonEmpty: LyricLine[] = [];
  for (const line of lines) {
    const txt = (line?.text || '').trim();
    if (txt.length > 0) nonEmpty.push(line);
  }
  if (nonEmpty.length === 0) return true;

  let hasNotice = false;
  let realVocalLines = 0;

  for (const line of nonEmpty) {
    const txt = (line.text || '').trim();
    if (INSTRUMENTAL_NOTICE_RE.test(txt)) {
      hasNotice = true;
      continue;
    }
    if (CREDIT_ONLY_RE.test(txt)) {
      continue;
    }
    // Single-line "Title - Artist" header in some LRC files with instrumental notice
    if (nonEmpty.length <= 3 && /^[^-—]{1,40}\s*[-—]\s*[^-—]{1,40}$/.test(txt)) {
      continue;
    }
    realVocalLines += 1;
  }

  return hasNotice && realVocalLines === 0;
}
