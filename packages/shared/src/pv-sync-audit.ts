// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

/**
 * Clean-Room Automated Audio-to-Lyric Sync Alignment & Self-Audit (MeloHarbor PV Export)
 *
 * Isolates center-panned lead vocals (Mid minus Side energy in the 300-3400Hz speech/vocal band),
 * computes a 100Hz (10ms hop) vocal prominence envelope, and cross-correlates vocal phrase onsets
 * against lyric line timestamps to detect and automatically correct LRC-vs-master timing offsets.
 */

export interface PvSyncAlignmentEstimate {
  /** Best detected (audioVocalTime - lyricTimestamp) offset in ms (negative = audio leads lyrics). */
  detectedDeltaMs: number;
  /** Offset actually recommended to apply (0 when already aligned or low confidence). */
  appliedDeltaMs: number;
  /** Peak multi-line vocal onset alignment score. */
  peakScore: number;
  /** Alignment score at 0ms (no shift). */
  zeroScore: number;
  /** Improvement over 0ms (peakScore - zeroScore). */
  confidenceGain: number;
  /** Fraction of evaluated lyric lines that individually improved at detectedDeltaMs vs 0ms. */
  improvedLineRatio: number;
  /** Number of lyric lines that fell inside the auditable audio window. */
  linesEvaluated: number;
  /** True only when shift is >= 120ms and passes strict confidence & multi-line consistency gates. */
  shouldApply: boolean;
}

/**
 * Computes a normalized 100Hz (10ms hop) center-vocal prominence envelope from interleaved
 * or planar PCM audio (recommended pre-filtered to 300Hz-3400Hz).
 */
export function computeVocalProminenceEnvelope(params: {
  left: Float32Array;
  right?: Float32Array | null;
  sampleRate: number;
}): Float32Array {
  const { left, right, sampleRate } = params;
  const sr = Math.max(4000, Math.round(sampleRate || 16000));
  const hop = Math.max(16, Math.round(sr / 100)); // 10ms hop -> 100Hz envelope
  const sampleCount = right ? Math.min(left.length, right.length) : left.length;
  const totalFrames = Math.floor(sampleCount / hop);
  if (totalFrames <= 0) return new Float32Array(0);

  const raw = new Float32Array(totalFrames);
  for (let f = 0; f < totalFrames; f++) {
    const base = f * hop;
    let midSq = 0;
    let sideSq = 0;
    if (right) {
      for (let i = 0; i < hop; i++) {
        const l = left[base + i];
        const r = right[base + i];
        const mid = 0.5 * (l + r);
        const side = 0.5 * (l - r);
        midSq += mid * mid;
        sideSq += side * side;
      }
      const midRms = Math.sqrt(midSq / hop);
      const sideRms = Math.sqrt(sideSq / hop);
      raw[f] = Math.max(0, midRms - 0.55 * sideRms);
    } else {
      for (let i = 0; i < hop; i++) {
        const v = left[base + i];
        midSq += v * v;
      }
      raw[f] = Math.sqrt(midSq / hop);
    }
  }

  // 50ms moving average smoothing to suppress single-transient percussion spikes
  const smooth = new Float32Array(totalFrames);
  let sum = 0;
  for (let f = 0; f < totalFrames; f++) {
    let acc = 0;
    let cnt = 0;
    for (let k = -2; k <= 2; k++) {
      const idx = f + k;
      if (idx >= 0 && idx < totalFrames) {
        acc += raw[idx];
        cnt++;
      }
    }
    const val = cnt > 0 ? acc / cnt : 0;
    smooth[f] = val;
    sum += val;
  }

  const mean = sum / Math.max(1, totalFrames);
  if (mean > 1e-7) {
    for (let f = 0; f < totalFrames; f++) {
      smooth[f] /= mean;
    }
  }
  return smooth;
}

/**
 * Convenience converter for interleaved stereo f32le PCM (e.g. FFmpeg `-ac 2 -f f32le pipe:1`).
 */
export function computeVocalEnvelopeFromInterleavedStereo(
  interleaved: Float32Array,
  sampleRate: number
): Float32Array {
  const n = Math.floor(interleaved.length / 2);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = interleaved[i * 2];
    right[i] = interleaved[i * 2 + 1];
  }
  return computeVocalProminenceEnvelope({ left, right, sampleRate });
}

/**
 * Scans candidate audio-vs-lyric offsets in [-maxSearchMs, +maxSearchMs] against a 100Hz vocal
 * prominence envelope and returns the optimal alignment shift plus confidence diagnostics.
 *
 * Sign convention:
 * - `delta = audioVocalTime - lyricTimestamp`
 * - If audio vocals enter 900ms EARLIER than the lyric timestamp, `detectedDeltaMs = -900`.
 * - To align audio with video starting at `startSec`, slice audio at `alignedStartSec = startSec + appliedDeltaMs / 1000`.
 */
export function detectAudioLyricOffsetFromEnvelope(params: {
  envelope100Hz: Float32Array;
  /** Where clip t=0 sits inside `envelope100Hz`, in seconds (e.g. pre-padding margin like 3.0s). */
  clipStartInEnvSec: number;
  /** Lyric line start times relative to clip t=0, in seconds. */
  relativeLineStartsSec: number[];
  maxSearchMs?: number;
  stepMs?: number;
}): PvSyncAlignmentEstimate {
  const { envelope100Hz, clipStartInEnvSec, relativeLineStartsSec } = params;
  const maxSearchMs = Math.max(400, Math.min(4000, params.maxSearchMs ?? 2500));
  const stepMs = Math.max(10, Math.min(50, params.stepMs ?? 20));
  const totalFrames = envelope100Hz.length;
  const envDurSec = totalFrames / 100;

  const empty: PvSyncAlignmentEstimate = {
    detectedDeltaMs: 0,
    appliedDeltaMs: 0,
    peakScore: 0,
    zeroScore: 0,
    confidenceGain: 0,
    improvedLineRatio: 0,
    linesEvaluated: 0,
    shouldApply: false,
  };

  if (totalFrames < 80 || relativeLineStartsSec.length < 2) {
    return empty;
  }

  // Deduplicate very close line starts (< 0.4s apart) to avoid double-counting stacked speaker tags
  const cleanStarts: number[] = [];
  const sorted = [...relativeLineStartsSec].filter(Number.isFinite).sort((a, b) => a - b);
  for (const s of sorted) {
    if (cleanStarts.length === 0 || s - cleanStarts[cleanStarts.length - 1] >= 0.4) {
      cleanStarts.push(s);
    }
  }
  if (cleanStarts.length < 2) return empty;

  const onsetScoreAt = (envSec: number): number | null => {
    const f = Math.round(envSec * 100);
    if (f < 24 || f + 38 >= totalFrames) return null;
    let pre = 0;
    for (let k = -22; k <= -4; k++) pre += envelope100Hz[f + k];
    pre /= 19;
    let post = 0;
    for (let k = 2; k <= 35; k++) post += envelope100Hz[f + k];
    post /= 34;
    return post - pre * 1.15;
  };

  const evaluateShift = (dMs: number): { avg: number; count: number; perLine: Array<number | null> } => {
    const dSec = dMs / 1000;
    let sum = 0;
    let count = 0;
    const perLine: Array<number | null> = [];
    for (const relSec of cleanStarts) {
      const envSec = clipStartInEnvSec + relSec + dSec;
      const sc = envSec >= 0.25 && envSec <= envDurSec - 0.4 ? onsetScoreAt(envSec) : null;
      perLine.push(sc);
      if (sc !== null) {
        sum += sc;
        count++;
      }
    }
    return { avg: count > 0 ? sum / count : -999, count, perLine };
  };

  const zeroEval = evaluateShift(0);
  let bestDeltaMs = 0;
  let bestEval = zeroEval;

  for (let dMs = -maxSearchMs; dMs <= maxSearchMs; dMs += stepMs) {
    const ev = evaluateShift(dMs);
    if (ev.count < 2) continue;
    if (ev.avg > bestEval.avg) {
      bestEval = ev;
      bestDeltaMs = dMs;
    }
  }

  // Fine 10ms refinement around peak
  for (let dMs = bestDeltaMs - stepMs; dMs <= bestDeltaMs + stepMs; dMs += 10) {
    if (dMs < -maxSearchMs || dMs > maxSearchMs) continue;
    const ev = evaluateShift(dMs);
    if (ev.count < 2) continue;
    if (ev.avg > bestEval.avg) {
      bestEval = ev;
      bestDeltaMs = dMs;
    }
  }

  // Multi-line consistency check: how many lines individually improved vs 0ms?
  let comparable = 0;
  let improved = 0;
  for (let i = 0; i < cleanStarts.length; i++) {
    const a = bestEval.perLine[i];
    const z = zeroEval.perLine[i];
    if (a !== null && z !== null) {
      comparable++;
      if (a > z + 0.03) improved++;
    }
  }
  const improvedLineRatio = comparable > 0 ? improved / comparable : bestEval.count >= 2 ? 1 : 0;
  const zeroScore = zeroEval.count > 0 ? zeroEval.avg : 0;
  const peakScore = bestEval.count > 0 ? bestEval.avg : 0;
  const confidenceGain = peakScore - zeroScore;

  const shouldApply =
    bestEval.count >= 2 &&
    Math.abs(bestDeltaMs) >= 120 &&
    peakScore >= 0.18 &&
    confidenceGain >= 0.2 &&
    improvedLineRatio >= 0.6;

  return {
    detectedDeltaMs: bestDeltaMs,
    appliedDeltaMs: shouldApply ? bestDeltaMs : 0,
    peakScore: Number(peakScore.toFixed(4)),
    zeroScore: Number(zeroScore.toFixed(4)),
    confidenceGain: Number(confidenceGain.toFixed(4)),
    improvedLineRatio: Number(improvedLineRatio.toFixed(3)),
    linesEvaluated: bestEval.count,
    shouldApply,
  };
}
