// SPDX-License-Identifier: GPL-3.0-only

import type { ParsedLyrics } from './types.js';

export const TRUE_SYNC_CACHE_PREFIX = 'syllable_sync_v3:';
export const TRUE_SYNC_ALIGNER_VERSION = 'true-sync-v2.2';

export interface EffectiveLyricMsInput {
  /** Acoustic ear-time playback position in seconds (already compensated for output/BT/DSP latency) */
  audiblePosSec: number;
  /** LRC `[offset:+N]` tag in ms (International LRC spec: positive = lyrics appear EARLIER) */
  lrcOffsetMs?: number;
  /** Trial preview clip start position in ms (e.g. Qishui preview clip starting at 45000ms) */
  audioClipStartMs?: number;
  /** Master zero-point offset in ms estimated via NCC (+ = audio starts later than lyric stamps) */
  masterShiftMs?: number;
  /** Combined user manual offset (global + per-track) in ms (+ = lyrics earlier, - = lyrics later) */
  userOffsetMs?: number;
}

/**
 * Single authoritative time conversion function for Aurune True-Sync v2.2.
 *
 * Strictly obeys the International LRC `[offset:+N]` specification (positive = lyrics earlier):
 *   effectiveMs = audiblePosSec * 1000 + audioClipStartMs + lrcOffsetMs - masterShiftMs + userOffsetMs
 */
export function computeEffectiveLyricMs(input: EffectiveLyricMsInput): number {
  const posMs = Number.isFinite(input.audiblePosSec) ? input.audiblePosSec * 1000 : 0;
  const clipMs = Number.isFinite(input.audioClipStartMs) ? Number(input.audioClipStartMs) : 0;
  const lrcMs = Number.isFinite(input.lrcOffsetMs) ? Number(input.lrcOffsetMs) : 0;
  const masterMs = Number.isFinite(input.masterShiftMs) ? Number(input.masterShiftMs) : 0;
  const userMs = Number.isFinite(input.userOffsetMs) ? Number(input.userOffsetMs) : 0;
  return posMs + clipMs + lrcMs - masterMs + userMs;
}

/**
 * Computes the combined additive offset (ms) such that:
 *   effectiveMs = audiblePosSec * 1000 + computeEffectiveLyricOffsetMs(lyrics, userOffsetMs)
 */
export function computeEffectiveLyricOffsetMs(
  lyrics: Pick<ParsedLyrics, 'offsetMs' | 'audioClipStartMs' | 'masterShiftMs'> | null | undefined,
  userOffsetMs = 0
): number {
  const clipMs = Number.isFinite(lyrics?.audioClipStartMs) ? Number(lyrics?.audioClipStartMs) : 0;
  const lrcMs = Number.isFinite(lyrics?.offsetMs) ? Number(lyrics?.offsetMs) : 0;
  const masterMs = Number.isFinite(lyrics?.masterShiftMs) ? Number(lyrics?.masterShiftMs) : 0;
  const userMs = Number.isFinite(userOffsetMs) ? Number(userOffsetMs) : 0;
  return clipMs + lrcMs - masterMs + userMs;
}

/**
 * Inverse mapping: converts a lyric-timeline timestamp (ms) into the audio playback position (sec)
 * where that lyric occurs, respecting LRC offset, preview clip start, NCC master shift, and user trim.
 */
export function lyricMsToAudioPosSec(
  lyricMs: number,
  lyrics: Pick<ParsedLyrics, 'offsetMs' | 'audioClipStartMs' | 'masterShiftMs'> | null | undefined,
  userOffsetMs = 0
): number {
  const safeLyricMs = Number.isFinite(lyricMs) ? lyricMs : 0;
  const combined = computeEffectiveLyricOffsetMs(lyrics, userOffsetMs);
  return Math.max(0, (safeLyricMs - combined) / 1000);
}

/**
 * Converts a lyric-timeline timestamp (ms) into audio-buffer time (ms) for acoustic/CTC alignment.
 * Since `effectiveLyricMs = audioMs + audioClipStartMs + lrcOffsetMs - masterShiftMs`,
 * `audioMs = lyricMs - audioClipStartMs - lrcOffsetMs + masterShiftMs`.
 */
export function lyricMsToAudioBufferMs(
  lyricMs: number,
  lyrics: Pick<ParsedLyrics, 'offsetMs' | 'audioClipStartMs' | 'masterShiftMs'> | null | undefined
): number {
  const clipMs = Number.isFinite(lyrics?.audioClipStartMs) ? Number(lyrics?.audioClipStartMs) : 0;
  const lrcMs = Number.isFinite(lyrics?.offsetMs) ? Number(lyrics?.offsetMs) : 0;
  const masterMs = Number.isFinite(lyrics?.masterShiftMs) ? Number(lyrics?.masterShiftMs) : 0;
  return lyricMs - clipMs - lrcMs + masterMs;
}

/**
 * Converts an audio-buffer timestamp (ms) back into lyric-timeline coordinates (ms).
 */
export function audioBufferMsToLyricMs(
  audioMs: number,
  lyrics: Pick<ParsedLyrics, 'offsetMs' | 'audioClipStartMs' | 'masterShiftMs'> | null | undefined
): number {
  const clipMs = Number.isFinite(lyrics?.audioClipStartMs) ? Number(lyrics?.audioClipStartMs) : 0;
  const lrcMs = Number.isFinite(lyrics?.offsetMs) ? Number(lyrics?.offsetMs) : 0;
  const masterMs = Number.isFinite(lyrics?.masterShiftMs) ? Number(lyrics?.masterShiftMs) : 0;
  return audioMs + clipMs + lrcMs - masterMs;
}

/**
 * Deterministic structural hash of lyric lines + format + LRC offset for `syllable_sync_v3:` cache keys.
 */
export function computeLyricsStructureHash(
  lyrics: Pick<ParsedLyrics, 'format' | 'offsetMs' | 'audioClipStartMs' | 'lines'> | null | undefined
): string {
  if (!lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0) return 'empty';
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul((h2 + c) ^ (h2 >>> 7), 0x85ebca6b) >>> 0;
    }
  };
  feed(`${lyrics.format}|${lyrics.offsetMs || 0}|${lyrics.audioClipStartMs || 0}|${lyrics.lines.length}`);
  for (let i = 0; i < lyrics.lines.length; i++) {
    const l = lyrics.lines[i];
    feed(`|${Math.round(l.startMs)}:${Math.round(l.endMs)}:${l.text || ''}`);
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
