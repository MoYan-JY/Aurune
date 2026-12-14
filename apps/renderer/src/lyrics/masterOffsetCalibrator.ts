// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune True-Sync v2.2 — Master Audio-to-Lyric Zero-Point Offset Calibrator (NCC)
 *
 * Solves cross-source master intro silence drift (+-180ms .. +-1500ms) and detects wrong-edition
 * cross-source lyrics (e.g. Live / Acoustic / Remix mismatch) in <60ms via:
 * 1. Expected vocal activity + syllable-onset impulse envelope synthesized from verbatim lyrics
 * 2. Coarse 10ms + fine 2ms Normalized Cross-Correlation (NCC) across [-2500ms, +2500ms]
 * 3. Front / Middle / Back 3-segment structural drift consistency verification
 * 4. Triple decision gate (`calibrated` / `zero_confirmed` / `low_confidence` / `version_mismatch`)
 */

import { lyricMsToAudioBufferMs, type ParsedLyrics } from '@meloharbor/shared';
import { syllabifyLine } from '@meloharbor/library/browser';

export interface CalibrationVocalEnvelope {
  hopMs: number;
  durationMs: number;
  activity: Float32Array;
  onset: Float32Array;
}

export type CalibrationEnvelopeInput = Float32Array | CalibrationVocalEnvelope;

export type MasterCalibrationStatus =
  | 'calibrated'
  | 'zero_confirmed'
  | 'low_confidence'
  | 'version_mismatch';

export interface MasterOffsetCalibrationResult {
  status: MasterCalibrationStatus;
  /**
   * Calibrated master shift in ms (+ = actual audio starts LATER than lyric timestamps).
   * Fits directly into `computeEffectiveLyricMs`: `effectiveMs = audioMs + ... - masterShiftMs + ...`.
   */
  masterShiftMs: number;
  /** Raw unrounded peak shift in ms before the <20ms deadband snap */
  rawShiftMs: number;
  peakNcc: number;
  secondPeakNcc: number;
  peakRatio: number;
  segmentShiftsMs: [number, number, number];
  segmentSpreadMs: number;
  activeSegmentCount: number;
}

/**
 * Synthesizes the expected vocal activity envelope + syllable onset impulse train from parsed lyrics.
 * Accounts for existing `lyrics.offsetMs` and `lyrics.audioClipStartMs` so the calibrator solves
 * cleanly for the residual unknown `masterShiftMs`.
 */
export function buildExpectedVocalEnvelopeFromLyrics(
  lyrics: ParsedLyrics,
  durationMs: number,
  hopMs = 10
): CalibrationVocalEnvelope {
  const safeHop = Math.max(2, Math.min(25, hopMs));
  let maxLyricEnd = 0;
  if (lyrics?.lines?.length) {
    for (const l of lyrics.lines) {
      const endAudio = lyricMsToAudioBufferMs(l.endMs, {
        offsetMs: lyrics.offsetMs,
        audioClipStartMs: lyrics.audioClipStartMs,
        masterShiftMs: 0,
      });
      if (endAudio > maxLyricEnd) maxLyricEnd = endAudio;
    }
  }
  const safeDurMs = Math.max(2000, Number.isFinite(durationMs) && durationMs > 0 ? durationMs : maxLyricEnd + 3000);
  const frameCount = Math.max(10, Math.ceil(safeDurMs / safeHop));
  const activity = new Float32Array(frameCount);
  const onset = new Float32Array(frameCount);

  if (!lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0) {
    return { hopMs: safeHop, durationMs: frameCount * safeHop, activity, onset };
  }

  const stampImpulse = (centerMs: number, weight: number) => {
    const cf = centerMs / safeHop;
    const radius = Math.max(1, Math.round(20 / safeHop));
    const lo = Math.max(0, Math.floor(cf - radius));
    const hi = Math.min(frameCount - 1, Math.ceil(cf + radius));
    for (let f = lo; f <= hi; f++) {
      const distMs = Math.abs(f * safeHop - centerMs);
      const val = weight * Math.exp(-(distMs * distMs) / (2 * 14 * 14));
      if (val > onset[f]) onset[f] = val;
    }
  };

  const stampActivitySpan = (startMs: number, endMs: number, amplitude: number) => {
    const safeEnd = Math.max(startMs + 30, endMs);
    const f0 = Math.max(0, Math.floor(startMs / safeHop));
    const f1 = Math.min(frameCount - 1, Math.ceil(safeEnd / safeHop));
    const rampMs = 22;
    for (let f = f0; f <= f1; f++) {
      const t = f * safeHop;
      let env = amplitude;
      if (t - startMs < rampMs) env *= Math.max(0.15, (t - startMs) / rampMs);
      else if (safeEnd - t < rampMs) env *= Math.max(0.15, (safeEnd - t) / rampMs);
      if (env > activity[f]) activity[f] = env;
    }
  };

  const baseMeta = {
    offsetMs: lyrics.offsetMs,
    audioClipStartMs: lyrics.audioClipStartMs,
    masterShiftMs: 0,
  };

  let prevLineEndAudio = -9999;
  for (const line of lyrics.lines) {
    if (!line || line.kind === 'credit' || line.kind === 'interlude') continue;
    const trimmed = (line.text || '').trim();
    if (!trimmed) continue;

    const lineStartAudio = lyricMsToAudioBufferMs(line.startMs, baseMeta);
    const lineEndAudio = lyricMsToAudioBufferMs(line.endMs, baseMeta);
    const afterPauseBoost = lineStartAudio - prevLineEndAudio > 450 ? 1.35 : 1.0;

    if (Array.isArray(line.words) && line.words.length > 0) {
      let firstSpokenInLine = true;
      for (const w of line.words) {
        if (!w || !w.text || !w.text.trim()) continue;
        if (Array.isArray(w.syllables) && w.syllables.length > 0) {
          for (const syl of w.syllables) {
            if (!syl.text || !syl.text.trim()) continue;
            const sAudio = lyricMsToAudioBufferMs(syl.startMs, baseMeta);
            const eAudio = lyricMsToAudioBufferMs(syl.endMs, baseMeta);
            stampActivitySpan(sAudio, eAudio, 1.0);
            stampImpulse(sAudio, firstSpokenInLine ? 1.25 * afterPauseBoost : 0.85);
            firstSpokenInLine = false;
          }
        } else {
          const spokenAtoms = syllabifyLine(w.text).filter((a) => !a.isNonSpoken);
          if (spokenAtoms.length === 0) continue;
          const wStart = lyricMsToAudioBufferMs(w.startMs, baseMeta);
          const wEnd = lyricMsToAudioBufferMs(w.endMs, baseMeta);
          stampActivitySpan(wStart, wEnd, 1.0);
          stampImpulse(wStart, firstSpokenInLine ? 1.25 * afterPauseBoost : 0.9);
          // For multi-syllable coarse words, add softer internal estimated impulse weights
          if (spokenAtoms.length >= 2 && wEnd - wStart > 260) {
            const step = (wEnd - wStart) / spokenAtoms.length;
            for (let k = 1; k < spokenAtoms.length; k++) {
              stampImpulse(wStart + step * k, 0.45);
            }
          }
          firstSpokenInLine = false;
        }
      }
    } else {
      const spoken = syllabifyLine(trimmed).filter((a) => !a.isNonSpoken);
      if (spoken.length > 0) {
        const span = Math.max(250, lineEndAudio - lineStartAudio);
        const activeSpan = Math.min(span, Math.max(400, spoken.length * 320));
        stampActivitySpan(lineStartAudio, lineStartAudio + activeSpan, 0.9);
        stampImpulse(lineStartAudio, 1.3 * afterPauseBoost);
      }
    }

    if (lineEndAudio > prevLineEndAudio) prevLineEndAudio = lineEndAudio;
  }

  return {
    hopMs: safeHop,
    durationMs: frameCount * safeHop,
    activity,
    onset,
  };
}

/**
 * Downsamples a finer vocal envelope (e.g. 5ms hop from `extractVocalEnvelopeFromPcm`)
 * into a 10ms `CalibrationVocalEnvelope` ready for NCC calibration.
 */
export function buildActualCalibrationEnvelope(
  env: {
    hopMs: number;
    rms: Float32Array;
    harmonicRms?: Float32Array;
    voicing?: Float32Array;
    onset: Float32Array;
    durationMs: number;
  },
  targetHopMs = 10
): CalibrationVocalEnvelope {
  const srcHop = Math.max(1, env.hopMs);
  const safeHop = Math.max(srcHop, targetHopMs);
  const ratio = safeHop / srcHop;
  const outFrames = Math.max(1, Math.floor(env.rms.length / ratio));
  const activity = new Float32Array(outFrames);
  const onset = new Float32Array(outFrames);

  const actSrc = env.harmonicRms && env.harmonicRms.length === env.rms.length ? env.harmonicRms : env.rms;
  const voiceSrc = env.voicing && env.voicing.length === env.rms.length ? env.voicing : null;

  let maxAct = 1e-6;
  let maxOns = 1e-6;
  for (let f = 0; f < outFrames; f++) {
    const s0 = Math.floor(f * ratio);
    const s1 = Math.min(env.rms.length, Math.max(s0 + 1, Math.ceil((f + 1) * ratio)));
    let aSum = 0;
    let oMax = 0;
    for (let k = s0; k < s1; k++) {
      const vGate = voiceSrc ? 0.35 + 0.65 * voiceSrc[k] : 1;
      aSum += actSrc[k] * vGate;
      if (env.onset[k] > oMax) oMax = env.onset[k];
    }
    const aVal = aSum / Math.max(1, s1 - s0);
    activity[f] = aVal;
    onset[f] = oMax;
    if (aVal > maxAct) maxAct = aVal;
    if (oMax > maxOns) maxOns = oMax;
  }

  for (let f = 0; f < outFrames; f++) {
    activity[f] /= maxAct;
    onset[f] /= maxOns;
  }

  return {
    hopMs: safeHop,
    durationMs: outFrames * safeHop,
    activity,
    onset,
  };
}

function normalizeEnvelopeInput(
  input: CalibrationEnvelopeInput,
  hopMs: number
): { activity: Float32Array; onset: Float32Array | null } {
  if (input instanceof Float32Array) {
    return { activity: input, onset: null };
  }
  return {
    activity: input.activity,
    onset: input.onset && input.onset.length === input.activity.length ? input.onset : null,
  };
}

/**
 * Computes zero-mean Normalized Cross-Correlation between `exp[i]` and `act[i + lag]`
 * over `i in [rangeStart, rangeEnd)` (clipped to valid bounds of both signals).
 * Supports fractional lag via linear interpolation on `act` for 2ms sub-hop refinement!
 */
function computeNccAtLag(
  exp: Float32Array,
  act: Float32Array,
  lagFrames: number,
  rangeStart: number,
  rangeEnd: number
): number {
  const intLag = Math.floor(lagFrames);
  const frac = lagFrames - intLag;
  const needNext = frac > 1e-4;

  const iStart = Math.max(rangeStart, -intLag);
  const iEnd = Math.min(rangeEnd, exp.length, act.length - intLag - (needNext ? 1 : 0));
  const count = iEnd - iStart;
  if (count < 25) return -1;

  let sumE = 0;
  let sumA = 0;
  for (let i = iStart; i < iEnd; i++) {
    const e = exp[i];
    const ai = i + intLag;
    const a = needNext ? act[ai] * (1 - frac) + act[ai + 1] * frac : act[ai];
    sumE += e;
    sumA += a;
  }
  const meanE = sumE / count;
  const meanA = sumA / count;

  let num = 0;
  let varE = 0;
  let varA = 0;
  for (let i = iStart; i < iEnd; i++) {
    const de = exp[i] - meanE;
    const ai = i + intLag;
    const a = needNext ? act[ai] * (1 - frac) + act[ai + 1] * frac : act[ai];
    const da = a - meanA;
    num += de * da;
    varE += de * de;
    varA += da * da;
  }
  const denom = Math.sqrt(varE * varA);
  if (denom < 1e-7) return 0;
  return num / denom;
}

function compositeNccAtLag(
  expA: Float32Array,
  expO: Float32Array | null,
  actA: Float32Array,
  actO: Float32Array | null,
  lagFrames: number,
  rangeStart: number,
  rangeEnd: number
): number {
  const nccA = computeNccAtLag(expA, actA, lagFrames, rangeStart, rangeEnd);
  if (expO && actO) {
    const nccO = computeNccAtLag(expO, actO, lagFrames, rangeStart, rangeEnd);
    return nccA * 0.62 + nccO * 0.38;
  }
  return nccA;
}

/**
 * Estimates master audio-to-lyric zero-point offset (`masterShiftMs`) via coarse 10ms + fine 2ms
 * Normalized Cross-Correlation (NCC) and 3-segment Front/Middle/Back consistency verification.
 *
 * Triple Decision Gate:
 * - High confidence & consistent (`peakNcc >= 0.36`, `peakRatio >= 1.28`, `segmentSpreadMs < 90`):
 *   returns `calibrated` (or `zero_confirmed` when `|delta| < 20ms`).
 * - Mismatch (`peakNcc < 0.16` OR 3-segment drift `> 220ms`):
 *   returns `version_mismatch` so wrong-edition cross-source lyrics are rejected & never cached.
 * - Otherwise returns `low_confidence` (`masterShiftMs = 0`).
 */
export function estimateMasterOffsetByNcc(
  expectedEnv: CalibrationEnvelopeInput,
  actualEnv: CalibrationEnvelopeInput,
  hopMs = 10,
  maxShiftMs = 2500
): MasterOffsetCalibrationResult {
  const safeHop = Math.max(2, Math.min(25, hopMs));
  const safeMaxShift = Math.max(200, Math.min(6000, maxShiftMs));
  const exp = normalizeEnvelopeInput(expectedEnv, safeHop);
  const act = normalizeEnvelopeInput(actualEnv, safeHop);

  const emptyResult: MasterOffsetCalibrationResult = {
    status: 'low_confidence',
    masterShiftMs: 0,
    rawShiftMs: 0,
    peakNcc: 0,
    secondPeakNcc: 0,
    peakRatio: 1,
    segmentShiftsMs: [0, 0, 0],
    segmentSpreadMs: 0,
    activeSegmentCount: 0,
  };

  if (exp.activity.length < 40 || act.activity.length < 40) {
    return emptyResult;
  }

  // Locate active vocal span in expected envelope (trim long leading/trailing silence)
  let firstActive = 0;
  let lastActive = exp.activity.length - 1;
  while (firstActive < exp.activity.length && exp.activity[firstActive] < 0.05) firstActive++;
  while (lastActive > firstActive && exp.activity[lastActive] < 0.05) lastActive--;
  if (lastActive - firstActive < 30) return emptyResult;

  // Guard: all-zero / silent actual audio buffer must return `low_confidence` rather than falsely
  // flagging valid verbatim lyrics as `version_mismatch`.
  let actPeak = 0;
  for (let i = 0; i < act.activity.length; i++) {
    if (act.activity[i] > actPeak) actPeak = act.activity[i];
  }
  if (actPeak < 1e-4) return emptyResult;

  const padFrames = Math.round(500 / safeHop);
  const rangeStart = Math.max(0, firstActive - padFrames);
  const rangeEnd = Math.min(exp.activity.length, lastActive + padFrames);

  // 1. Coarse search at `safeHop` (default 10ms) resolution across [-maxShiftMs, +maxShiftMs]
  const maxLagFrames = Math.round(safeMaxShift / safeHop);
  const totalLags = maxLagFrames * 2 + 1;
  const coarseScores = new Float32Array(totalLags);

  let bestIdx = maxLagFrames;
  let bestCoarseNcc = -2;
  for (let idx = 0; idx < totalLags; idx++) {
    const lag = idx - maxLagFrames;
    const score = compositeNccAtLag(exp.activity, exp.onset, act.activity, act.onset, lag, rangeStart, rangeEnd);
    coarseScores[idx] = score;
    if (score > bestCoarseNcc) {
      bestCoarseNcc = score;
      bestIdx = idx;
    }
  }

  const bestCoarseLag = bestIdx - maxLagFrames;

  // Find strongest secondary peak at least +-120ms away from primary peak to measure sharpness (`peakRatio`)
  const excludeHalfWidth = Math.max(3, Math.round(120 / safeHop));
  let secondPeakNcc = 0;
  for (let idx = 1; idx < totalLags - 1; idx++) {
    if (Math.abs(idx - bestIdx) <= excludeHalfWidth) continue;
    const v = coarseScores[idx];
    if (v > secondPeakNcc && v >= coarseScores[idx - 1] && v >= coarseScores[idx + 1]) {
      secondPeakNcc = v;
    }
  }

  // 2. Fine 2ms refinement around [bestCoarseMs - 20ms, bestCoarseMs + 20ms] + parabolic sub-step peak
  const fineStepMs = 2;
  const fineCenterMs = bestCoarseLag * safeHop;
  const fineRadiusMs = Math.max(20, safeHop * 2);
  let bestFineMs = fineCenterMs;
  let bestFineNcc = bestCoarseNcc;
  const fineGrid: Array<{ ms: number; score: number }> = [];

  for (let ms = fineCenterMs - fineRadiusMs; ms <= fineCenterMs + fineRadiusMs; ms += fineStepMs) {
    if (Math.abs(ms) > safeMaxShift) continue;
    const lagFrames = ms / safeHop;
    const score = compositeNccAtLag(exp.activity, exp.onset, act.activity, act.onset, lagFrames, rangeStart, rangeEnd);
    fineGrid.push({ ms, score });
    if (score > bestFineNcc) {
      bestFineNcc = score;
      bestFineMs = ms;
    }
  }

  // Parabolic interpolation around fine peak for <1ms residual precision
  let refinedShiftMs = bestFineMs;
  const bestFineIdx = fineGrid.findIndex((p) => p.ms === bestFineMs);
  if (bestFineIdx > 0 && bestFineIdx < fineGrid.length - 1) {
    const yL = fineGrid[bestFineIdx - 1].score;
    const yC = fineGrid[bestFineIdx].score;
    const yR = fineGrid[bestFineIdx + 1].score;
    const denom = 2 * (yL - 2 * yC + yR);
    if (Math.abs(denom) > 1e-7 && yC >= yL && yC >= yR) {
      const deltaStep = Math.max(-0.5, Math.min(0.5, (yL - yR) / denom));
      refinedShiftMs = bestFineMs + deltaStep * fineStepMs;
    }
  }

  const peakNcc = Math.max(0, bestFineNcc);
  const peakRatio = peakNcc / Math.max(0.05, secondPeakNcc);

  // 3. Front / Middle / Back 3-Segment Consistency Verification (detects live/remix tempo or structure tearing!)
  const activeLen = lastActive - firstActive;
  const segSize = Math.floor(activeLen / 3);
  const segShifts: [number, number, number] = [refinedShiftMs, refinedShiftMs, refinedShiftMs];
  const validSegShifts: number[] = [];

  if (segSize >= Math.max(30, Math.round(1500 / safeHop))) {
    const segSearchHalfFrames = Math.round(Math.min(safeMaxShift, 1200) / safeHop);
    const centerLag = Math.round(refinedShiftMs / safeHop);

    for (let s = 0; s < 3; s++) {
      const segStart = firstActive + s * segSize;
      const segEnd = s === 2 ? lastActive + 1 : firstActive + (s + 1) * segSize;

      // Ensure segment actually contains meaningful vocal energy
      let activeFramesInSeg = 0;
      for (let i = segStart; i < segEnd; i++) {
        if (exp.activity[i] > 0.15) activeFramesInSeg++;
      }
      if (activeFramesInSeg < 12) continue;

      let segBestLag = centerLag;
      let segBestScore = -2;
      const lagLo = Math.max(-maxLagFrames, centerLag - segSearchHalfFrames);
      const lagHi = Math.min(maxLagFrames, centerLag + segSearchHalfFrames);
      for (let lag = lagLo; lag <= lagHi; lag++) {
        const sc = compositeNccAtLag(exp.activity, exp.onset, act.activity, act.onset, lag, segStart, segEnd);
        if (sc > segBestScore) {
          segBestScore = sc;
          segBestLag = lag;
        }
      }
      // Fine 2ms check on segment peak
      let segFineMs = segBestLag * safeHop;
      let segFineScore = segBestScore;
      for (let ms = segFineMs - safeHop; ms <= segFineMs + safeHop; ms += 2) {
        const sc = compositeNccAtLag(exp.activity, exp.onset, act.activity, act.onset, ms / safeHop, segStart, segEnd);
        if (sc > segFineScore) {
          segFineScore = sc;
          segFineMs = ms;
        }
      }
      segShifts[s] = Math.round(segFineMs);
      if (segFineScore >= 0.14) {
        validSegShifts.push(segFineMs);
      }
    }
  }

  const segmentSpreadMs =
    validSegShifts.length >= 2 ? Math.round(Math.max(...validSegShifts) - Math.min(...validSegShifts)) : 0;

  // 4. Triple Decision Gate
  if (peakNcc < 0.16 || (validSegShifts.length >= 2 && segmentSpreadMs > 220)) {
    return {
      status: 'version_mismatch',
      masterShiftMs: 0,
      rawShiftMs: Math.round(refinedShiftMs),
      peakNcc: Math.round(peakNcc * 1000) / 1000,
      secondPeakNcc: Math.round(secondPeakNcc * 1000) / 1000,
      peakRatio: Math.round(peakRatio * 100) / 100,
      segmentShiftsMs: segShifts,
      segmentSpreadMs,
      activeSegmentCount: validSegShifts.length,
    };
  }

  if (peakNcc >= 0.36 && peakRatio >= 1.28 && segmentSpreadMs < 90) {
    const snapped = Math.abs(refinedShiftMs) < 20 ? 0 : Math.round(refinedShiftMs);
    return {
      status: snapped === 0 ? 'zero_confirmed' : 'calibrated',
      masterShiftMs: snapped,
      rawShiftMs: Math.round(refinedShiftMs),
      peakNcc: Math.round(peakNcc * 1000) / 1000,
      secondPeakNcc: Math.round(secondPeakNcc * 1000) / 1000,
      peakRatio: Math.round(peakRatio * 100) / 100,
      segmentShiftsMs: segShifts,
      segmentSpreadMs,
      activeSegmentCount: validSegShifts.length,
    };
  }

  return {
    status: 'low_confidence',
    masterShiftMs: 0,
    rawShiftMs: Math.round(refinedShiftMs),
    peakNcc: Math.round(peakNcc * 1000) / 1000,
    secondPeakNcc: Math.round(secondPeakNcc * 1000) / 1000,
    peakRatio: Math.round(peakRatio * 100) / 100,
    segmentShiftsMs: segShifts,
    segmentSpreadMs,
    activeSegmentCount: validSegShifts.length,
  };
}
