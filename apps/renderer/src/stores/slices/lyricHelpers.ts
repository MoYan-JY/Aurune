// SPDX-License-Identifier: GPL-3.0-only

import type { ParsedLyrics, Track } from '@meloharbor/shared';
import { computeEffectiveLyricMs, resolveLyricFontCss } from '@meloharbor/shared';
import { isInstrumentalLyrics } from '../../lyrics/instrumental';
import { playbackClock } from '../../audio/playbackClock';
import { computeLineTimingRev } from '../../stage/core/lyricTokenEngine';
import type { PlayerStoreState } from './types';
import { playerRuntime as rt } from './runtime';

export function computeDiscreteLyricState(
  lyrics: ParsedLyrics | null,
  timeSec: number,
  totalOffsetMs: number
): { activeLyricIndex: number; isChorusActive: boolean } {
  if (!lyrics || lyrics.lines.length === 0) {
    return { activeLyricIndex: -1, isChorusActive: false };
  }
  const tMs = computeEffectiveLyricMs({
    audiblePosSec: timeSec,
    lrcOffsetMs: lyrics.offsetMs,
    audioClipStartMs: lyrics.audioClipStartMs,
    masterShiftMs: lyrics.masterShiftMs,
    userOffsetMs: totalOffsetMs,
  });
  let idx = -1;
  for (let i = 0; i < lyrics.lines.length; i++) {
    if (lyrics.lines[i].startMs <= tMs) idx = i;
    else break;
  }
  const activeLine = idx >= 0 ? lyrics.lines[idx] : null;
  return {
    activeLyricIndex: idx,
    isChorusActive: Boolean(activeLine?.isChorus),
  };
}

export function hasStudioVerbatimLyrics(lyrics: ParsedLyrics | null | undefined): boolean {
  if (!lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0) return false;
  // A21: Heuristic acoustic / live-bypass estimates must NEVER masquerade as authentic studio verbatim timings
  if (
    lyrics.verbatimSource === 'acoustic_estimated' ||
    lyrics.verbatimSource === 'uniform_fallback'
  ) {
    return false;
  }
  let nonEmpty = 0;
  let verbatimLines = 0;
  for (const line of lyrics.lines) {
    if (!line.text || !line.text.trim()) continue;
    nonEmpty++;
    if (Array.isArray(line.words) && line.words.length >= 2) {
      const first = line.words[0];
      const last = line.words[line.words.length - 1];
      if (last.endMs > first.startMs) verbatimLines++;
    }
  }
  return nonEmpty > 0 && verbatimLines / nonEmpty >= 0.4;
}

export function mergeVerbatimUpgrade(current: ParsedLyrics | null, upgraded: ParsedLyrics): ParsedLyrics {
  const withProvenance: ParsedLyrics = {
    ...upgraded,
    verbatimSource: upgraded.verbatimSource ?? 'cross_source_verbatim',
    alignmentConfidence: upgraded.alignmentConfidence ?? 1,
  };
  if (!current || current.lines.length === 0) return withProvenance;
  // Preserve existing translations if upgraded lines lack them
  const mergedLines = withProvenance.lines.map((uLine) => {
    if (uLine.translation) return uLine;
    const matched = current.lines.find(
      (c) => Math.abs(c.startMs - uLine.startMs) <= 1800 && c.translation
    );
    return matched?.translation ? { ...uLine, translation: matched.translation } : uLine;
  });
  return {
    ...withProvenance,
    lines: mergedLines,
  };
}

export function getLyricLineAt(lyrics: ParsedLyrics | null, timeSec: number, offsetMs: number): {
  current: string;
  next: string;
  translation: string;
  activeLine: ParsedLyrics['lines'][number] | null;
} {
  if (!lyrics || lyrics.lines.length === 0) {
    return { current: '', next: '', translation: '', activeLine: null };
  }
  const { activeLyricIndex: idx } = computeDiscreteLyricState(lyrics, timeSec, offsetMs);
  if (idx < 0) {
    return { current: '', next: lyrics.lines[0]?.text ?? '', translation: '', activeLine: null };
  }
  const activeLine = lyrics.lines[idx];
  return {
    current: activeLine.text,
    next: lyrics.lines[idx + 1]?.text ?? '',
    translation: activeLine.translation ?? '',
    activeLine,
  };
}

export function preserveConcurrentTranslations(
  existing: ParsedLyrics | null | undefined,
  incoming: ParsedLyrics
): ParsedLyrics {
  if (!existing || !existing.lines.length || !incoming.lines.length) return incoming;
  let changed = false;
  const mergedLines = incoming.lines.map((line, idx) => {
    const prev = existing.lines[idx];
    if (!prev || prev.text !== line.text) return line;
    const tr = line.translation || prev.translation;
    const rm = line.romaji || prev.romaji;
    if (tr !== line.translation || rm !== line.romaji) {
      changed = true;
      return { ...line, translation: tr, romaji: rm };
    }
    return line;
  });
  return changed ? { ...incoming, lines: mergedLines } : incoming;
}

export function pushDesktopLyricAnchor(state: PlayerStoreState, audibleSec: number): void {
  if (!state.desktopLyricsOpen || !state.currentTrack) return;
  const totalOffset = state.settings.visual.lyricOffsetMs + state.trackLyricOffsetMs;
  const instrumentalNow = isInstrumentalLyrics(state.lyrics);
  const lrcLine = instrumentalNow
    ? { current: '', next: '', translation: '', activeLine: null }
    : getLyricLineAt(state.lyrics, audibleSec, totalOffset);
  const effectiveAudibleMs = Math.max(
    0,
    computeEffectiveLyricMs({
      audiblePosSec: audibleSec,
      lrcOffsetMs: state.lyrics?.offsetMs,
      audioClipStartMs: state.lyrics?.audioClipStartMs,
      masterShiftMs: state.lyrics?.masterShiftMs,
      userOffsetMs: totalOffset,
    })
  );
  window.meloharbor.broadcastDesktopLyrics({
    text: lrcLine.current || state.currentTrack.title,
    nextText: instrumentalNow ? state.currentTrack.artist : lrcLine.next,
    translation: instrumentalNow ? '' : (state.settings.visual.showTranslation ? lrcLine.translation : ''),
    title: state.currentTrack.title,
    artist: state.currentTrack.artist,
    playing: state.playing,
    locked: state.desktopLyricsLocked,
    fontSize: state.settings.desktop.desktopLyricsFontSize,
    fontFamily: state.settings.visual.lyricFontFamily || 'system_sans',
    fontCss: resolveLyricFontCss(
      state.settings.visual.lyricFontFamily || 'system_sans',
      state.settings.visual.customFonts
    ),
    lineStartMs: lrcLine.activeLine?.startMs,
    lineEndMs: lrcLine.activeLine?.endMs,
    words: lrcLine.activeLine?.words,
    anchorAudibleMs: effectiveAudibleMs,
    anchorEpochMs: Date.now(),
    playbackRate: playbackClock.getPlaybackRate(),
    timingRev: computeLineTimingRev(lrcLine.activeLine),
  });
}

export function cancelPendingVocalAlignment(): void {
  if (rt.activeVocalAlignTimer !== null) {
    clearTimeout(rt.activeVocalAlignTimer);
    rt.activeVocalAlignTimer = null;
  }
  if (rt.activeVocalAlignAbort) {
    try {
      rt.activeVocalAlignAbort.abort();
    } catch {
      // ignore
    }
    rt.activeVocalAlignAbort = null;
  }
  if (rt.activeLiveBypassAligner) {
    rt.activeLiveBypassAligner.dispose();
    rt.activeLiveBypassAligner = null;
  }
}

export const PROVIDER_DISPLAY_LABEL: Record<string, string> = {
  netease: '网易云音乐',
  kugou: '酷狗音乐',
  qq: 'QQ 音乐',
  qishui: '汽水音乐',
  navidrome: 'Navidrome NAS',
  local: '本地曲库',
};

export async function resolvePlayableUrl(
  track: Track,
  playbackEpoch: number,
  options?: { skipSilentFallback?: boolean }
): Promise<{
  url: string | null;
  reason?: string;
  isTrial?: boolean;
  playability?: Track['playability'];
  localRedirectTrack?: Track;
}> {
  if (track.source === 'local') {
    if (!track.filePath || track.playability === 'missing_file') {
      return { url: null, reason: '本地音频文件已移动或缺失，请在曲库使用“定位缺失文件”一键找回' };
    }
    const url = await window.meloharbor.toLocalMediaUrl(track.filePath);
    return { url, playability: 'playable' };
  }

  const res = await window.meloharbor.providerResolveStream(track.trackId, playbackEpoch, options);
  if (res.url?.startsWith('local-priority://')) {
    const localId = res.url.replace('local-priority://', '');
    const all = await window.meloharbor.libraryListTracks({ source: 'local' });
    const match = all.tracks.find((t) => t.trackId === localId);
    if (match?.filePath) {
      const localUrl = await window.meloharbor.toLocalMediaUrl(match.filePath);
      return { url: localUrl, reason: res.reason, playability: 'playable', localRedirectTrack: match };
    }
  }
  return {
    url: res.url,
    reason: res.reason,
    isTrial: res.isTrial,
    playability: res.playability,
  };
}
