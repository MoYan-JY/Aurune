// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import fs from 'node:fs';
import type { AcousticProfile, Track } from '@meloharbor/shared';

export interface DecodedPcm {
  sampleRate: number;
  channels: number;
  left: Float32Array;
  right: Float32Array;
  durationSec: number;
}

export interface AcousticHints {
  title?: string;
  artist?: string;
  album?: string;
  hasSyncedLyrics?: boolean;
  lyricLineCount?: number;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

/**
 * Pure TypeScript WAV RIFF PCM / IEEE-Float decoder (8/16/24/32-bit).
 * Decodes up to maxSeconds (default 90s from the body of the track) for fast, low-CPU analysis.
 */
export function decodeWavFile(filePath: string, maxSeconds = 90): DecodedPcm | null {
  if (!fs.existsSync(filePath)) return null;
  const buf = fs.readFileSync(filePath);
  if (buf.length < 44) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 2;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && bodyStart + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(bodyStart);
      numChannels = buf.readUInt16LE(bodyStart + 2);
      sampleRate = buf.readUInt32LE(bodyStart + 4);
      bitsPerSample = buf.readUInt16LE(bodyStart + 14);
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, buf.length - bodyStart);
      break;
    }

    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || numChannels <= 0 || sampleRate <= 0 || bitsPerSample <= 0) {
    return null;
  }
  // Support PCM (1), IEEE Float (3), and WAVE_FORMAT_EXTENSIBLE (65534)
  if (audioFormat !== 1 && audioFormat !== 3 && audioFormat !== 65534) {
    return null;
  }

  const bytesPerSample = Math.ceil(bitsPerSample / 8);
  const frameSize = bytesPerSample * numChannels;
  if (frameSize <= 0) return null;

  const totalFrames = Math.floor(dataSize / frameSize);
  const maxFrames = Math.min(totalFrames, Math.floor(sampleRate * maxSeconds));
  const left = new Float32Array(maxFrames);
  const right = new Float32Array(maxFrames);

  const readSample = (pos: number): number => {
    if (audioFormat === 3 && bitsPerSample === 32) {
      return clamp(buf.readFloatLE(pos), -1, 1);
    }
    if (bitsPerSample === 8) {
      return (buf.readUInt8(pos) - 128) / 128;
    }
    if (bitsPerSample === 16) {
      return buf.readInt16LE(pos) / 32768;
    }
    if (bitsPerSample === 24) {
      const b0 = buf[pos];
      const b1 = buf[pos + 1];
      const b2 = buf[pos + 2];
      let val = b0 | (b1 << 8) | (b2 << 16);
      if (val & 0x800000) val |= ~0xffffff;
      return val / 8388608;
    }
    if (bitsPerSample === 32) {
      return buf.readInt32LE(pos) / 2147483648;
    }
    return 0;
  };

  for (let i = 0; i < maxFrames; i++) {
    const base = dataOffset + i * frameSize;
    const l = readSample(base);
    const r = numChannels > 1 ? readSample(base + bytesPerSample) : l;
    left[i] = l;
    right[i] = r;
  }

  return {
    sampleRate,
    channels: numChannels,
    left,
    right,
    durationSec: totalFrames / sampleRate,
  };
}

/**
 * In-place iterative Radix-2 Cooley-Tukey FFT.
 */
function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextRe;
      }
    }
  }
}

interface BiquadState {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

/**
 * ITU-R BS.1770-4 / EBU R128 K-weighting filter + gated integrated LUFS.
 */
function computeEbuR128Lufs(left: Float32Array, right: Float32Array, sampleRate: number): {
  integratedLufs: number;
  truePeakDb: number;
} {
  const n = left.length;
  if (n === 0) return { integratedLufs: -23, truePeakDb: -12 };

  // Compute K-weighting coefficients adapted to sampleRate
  // Stage 1: High-shelf +4dB at ~1681.97 Hz
  const f0 = 1681.974450955533;
  const gDb = 3.999843853973347;
  const qShelf = 0.7071752369554196;
  const k1 = Math.tan((Math.PI * f0) / sampleRate);
  const vh = Math.pow(10, gDb / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0s = 1 + k1 / qShelf + k1 * k1;
  const b0s = (vh + (vb * k1) / qShelf + k1 * k1) / a0s;
  const b1s = (2 * (k1 * k1 - vh)) / a0s;
  const b2s = (vh - (vb * k1) / qShelf + k1 * k1) / a0s;
  const a1s = (2 * (k1 * k1 - 1)) / a0s;
  const a2s = (1 - k1 / qShelf + k1 * k1) / a0s;

  // Stage 2: High-pass RLB at 38.135 Hz
  const fHp = 38.13547087602444;
  const qHp = 0.5003270373238773;
  const k2 = Math.tan((Math.PI * fHp) / sampleRate);
  const a0h = 1 + k2 / qHp + k2 * k2;
  const b0h = 1 / a0h;
  const b1h = -2 / a0h;
  const b2h = 1 / a0h;
  const a1h = (2 * (k2 * k2 - 1)) / a0h;
  const a2h = (1 - k2 / qHp + k2 * k2) / a0h;

  const filterChannel = (input: Float32Array): Float32Array => {
    const out = new Float32Array(input.length);
    const s1: BiquadState = { x1: 0, x2: 0, y1: 0, y2: 0 };
    const s2: BiquadState = { x1: 0, x2: 0, y1: 0, y2: 0 };
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      const y1 = b0s * x + b1s * s1.x1 + b2s * s1.x2 - a1s * s1.y1 - a2s * s1.y2;
      s1.x2 = s1.x1;
      s1.x1 = x;
      s1.y2 = s1.y1;
      s1.y1 = y1;

      const y2 = b0h * y1 + b1h * s2.x1 + b2h * s2.x2 - a1h * s2.y1 - a2h * s2.y2;
      s2.x2 = s2.x1;
      s2.x1 = y1;
      s2.y2 = s2.y1;
      s2.y1 = y2;

      out[i] = y2;
    }
    return out;
  };

  let peak = 0;
  for (let i = 0; i < n; i++) {
    const al = Math.abs(left[i]);
    const ar = Math.abs(right[i]);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  const truePeakDb = peak > 1e-7 ? 20 * Math.log10(peak) : -90;

  const kL = filterChannel(left);
  const kR = filterChannel(right);

  // 400ms blocks with 75% overlap (100ms hop) per ITU-R BS.1770-4
  const blockLen = Math.max(256, Math.round(sampleRate * 0.4));
  const hopLen = Math.max(64, Math.round(sampleRate * 0.1));
  const blockPowers: number[] = [];

  for (let start = 0; start + blockLen <= n; start += hopLen) {
    let sumL = 0;
    let sumR = 0;
    for (let j = 0; j < blockLen; j++) {
      const l = kL[start + j];
      const r = kR[start + j];
      sumL += l * l;
      sumR += r * r;
    }
    const power = sumL / blockLen + sumR / blockLen;
    if (power > 0) {
      const lufs = -0.691 + 10 * Math.log10(power);
      if (lufs > -70) {
        blockPowers.push(power);
      }
    }
  }

  if (blockPowers.length === 0) {
    // Fallback for very short clips (<400ms)
    let sum = 0;
    for (let i = 0; i < n; i++) sum += kL[i] * kL[i] + kR[i] * kR[i];
    const p = Math.max(1e-10, sum / n);
    return {
      integratedLufs: clamp(-0.691 + 10 * Math.log10(p), -60, 0),
      truePeakDb: clamp(truePeakDb, -90, 6),
    };
  }

  // Relative gate (-10 LU below ungated mean)
  const ungatedMean = blockPowers.reduce((a, b) => a + b, 0) / blockPowers.length;
  const relGatePower = ungatedMean * Math.pow(10, -10 / 10);
  const gated = blockPowers.filter((p) => p >= relGatePower);
  const finalMean =
    gated.length > 0
      ? gated.reduce((a, b) => a + b, 0) / gated.length
      : ungatedMean;

  const integratedLufs = clamp(-0.691 + 10 * Math.log10(Math.max(1e-10, finalMean)), -60, 0);
  return {
    integratedLufs: Math.round(integratedLufs * 100) / 100,
    truePeakDb: Math.round(clamp(truePeakDb, -90, 6) * 100) / 100,
  };
}

/**
 * Full acoustic feature extraction from PCM buffers:
 * - EBU R128 LUFS & True Peak
 * - BPM via onset-strength autocorrelation
 * - Energy (0..1)
 * - Brightness (spectral centroid 0..1)
 * - Vocalness (0..1 combining 300-3400Hz energy ratio, stereo center dominance,
 *   syllabic 3-7Hz mid-band modulation, spectral flatness, and optional metadata hints)
 */
export function analyzePcmChannels(
  trackId: string,
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  hints?: AcousticHints
): AcousticProfile {
  const { integratedLufs, truePeakDb } = computeEbuR128Lufs(left, right, sampleRate);

  const fftSize = 1024;
  const hop = 512;
  const n = left.length;
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const hann = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const binHz = sampleRate / fftSize;
  const vocalLowBin = Math.max(1, Math.floor(300 / binHz));
  const vocalHighBin = Math.min(fftSize / 2 - 1, Math.ceil(3400 / binHz));

  let frameCount = 0;
  let centroidSum = 0;
  let flatnessSum = 0;
  let midRatioSum = 0;
  let centerRatioSum = 0;
  let rmsSum = 0;

  const midEnvelope: number[] = [];
  const onsetEnvelope: number[] = [];
  let prevMag: Float64Array | null = null;

  // Step through up to ~1800 frames (~20s-60s evenly sampled if very long)
  const totalPossibleFrames = Math.max(0, Math.floor((n - fftSize) / hop));
  const frameStride = Math.max(1, Math.floor(totalPossibleFrames / 1200));

  for (let f = 0; f < totalPossibleFrames; f += frameStride) {
    const start = f * hop;
    let frameEnergy = 0;
    let midSq = 0;
    let sideSq = 0;

    for (let i = 0; i < fftSize; i++) {
      const l = left[start + i];
      const r = right[start + i];
      const m = 0.5 * (l + r);
      const s = 0.5 * (l - r);
      midSq += m * m;
      sideSq += s * s;
      frameEnergy += m * m;
      re[i] = m * hann[i];
      im[i] = 0;
    }

    const rms = Math.sqrt(frameEnergy / fftSize);
    rmsSum += rms;
    // Skip near-silent frames for spectral/vocal stats
    if (rms < 0.004) continue;

    fftRadix2(re, im);

    const half = fftSize / 2;
    const curMag = new Float64Array(half);
    let totalMag = 0;
    let weightedFreq = 0;
    let vocalBandEnergy = 0;
    let totalBandEnergy = 0;
    let logMagSum = 0;
    let flux = 0;

    for (let b = 1; b < half; b++) {
      const mag = Math.hypot(re[b], im[b]);
      curMag[b] = mag;
      const pwr = mag * mag;
      totalMag += mag;
      weightedFreq += mag * (b * binHz);
      totalBandEnergy += pwr;
      if (b >= vocalLowBin && b <= vocalHighBin) {
        vocalBandEnergy += pwr;
      }
      logMagSum += Math.log(mag + 1e-10);
      if (prevMag) {
        const diff = mag - prevMag[b];
        if (diff > 0) flux += diff;
      }
    }

    prevMag = curMag;
    onsetEnvelope.push(flux);

    const centroidHz = totalMag > 1e-9 ? weightedFreq / totalMag : 1000;
    centroidSum += clamp((centroidHz - 250) / 4800, 0, 1);

    const geoMean = Math.exp(logMagSum / (half - 1));
    const arithMean = totalMag / (half - 1) + 1e-10;
    flatnessSum += clamp(geoMean / arithMean, 0, 1);

    const midRatio = totalBandEnergy > 1e-12 ? vocalBandEnergy / totalBandEnergy : 0;
    midRatioSum += midRatio;
    midEnvelope.push(Math.sqrt(vocalBandEnergy / (vocalHighBin - vocalLowBin + 1)));

    const centerRatio = midSq + sideSq > 1e-12 ? midSq / (midSq + sideSq) : 0.5;
    centerRatioSum += centerRatio;
    frameCount += 1;
  }

  // Energy normalized from LUFS (-34..-6 LUFS -> 0..1) and RMS
  const lufsEnergy = clamp((integratedLufs + 32) / 24, 0, 1);
  const avgRms = totalPossibleFrames > 0 ? rmsSum / Math.ceil(totalPossibleFrames / frameStride) : 0.05;
  const energy = clamp(0.65 * lufsEnergy + 0.35 * clamp(avgRms * 3.2, 0, 1), 0.02, 0.99);

  const brightness = frameCount > 0 ? clamp(centroidSum / frameCount, 0.02, 0.98) : 0.45;
  const avgMidRatio = frameCount > 0 ? midRatioSum / frameCount : 0.4;
  const avgFlatness = frameCount > 0 ? flatnessSum / frameCount : 0.3;
  const avgCenter = frameCount > 0 ? centerRatioSum / frameCount : 0.5;

  // Compute syllabic modulation depth in mid-band (human speech/singing has strong 2-8Hz amplitude modulation)
  let modStrength = 0;
  if (midEnvelope.length > 16) {
    const meanMid = midEnvelope.reduce((a, b) => a + b, 0) / midEnvelope.length;
    let varMid = 0;
    let deltaSum = 0;
    for (let i = 0; i < midEnvelope.length; i++) {
      varMid += (midEnvelope[i] - meanMid) ** 2;
      if (i > 0) deltaSum += Math.abs(midEnvelope[i] - midEnvelope[i - 1]);
    }
    const cv = meanMid > 1e-7 ? Math.sqrt(varMid / midEnvelope.length) / meanMid : 0;
    const fluxRatio = meanMid > 1e-7 ? deltaSum / midEnvelope.length / meanMid : 0;
    modStrength = clamp(0.55 * cv + 0.45 * fluxRatio * 1.6, 0, 1);
  }

  // Combine acoustic cues for Vocalness:
  // Vocals concentrate energy in 300-3400Hz, sit strongly in stereo center (centerRatio > 0.72),
  // have low-to-medium spectral flatness (harmonic formants), and strong syllabic modulation.
  const midScore = clamp((avgMidRatio - 0.18) / 0.55, 0, 1);
  const centerScore = clamp((avgCenter - 0.58) / 0.36, 0, 1);
  const harmonicScore = clamp(1 - avgFlatness * 2.2, 0, 1);
  let vocalness =
    0.40 * midScore +
    0.22 * modStrength +
    0.20 * centerScore +
    0.18 * harmonicScore;

  // Apply gentle metadata/lyric fusion hints (improves real-world instrumental/OST classification)
  const hintText = `${hints?.title ?? ''} ${hints?.album ?? ''} ${hints?.artist ?? ''}`.toLowerCase();
  if (
    /纯音乐|器乐|伴奏|钢琴|大提琴|小提琴|轻音乐|instrumental|piano|ambient|ost|soundtrack|lo-fi|lofi|雨声|海浪|白噪音/.test(
      hintText
    )
  ) {
    vocalness *= 0.42;
  } else if (hints?.hasSyncedLyrics && (hints.lyricLineCount ?? 0) >= 12) {
    vocalness = Math.max(vocalness, 0.52);
  }
  vocalness = clamp(vocalness, 0.02, 0.98);

  // Estimate BPM from onsetEnvelope autocorrelation
  const bpm = estimateBpm(onsetEnvelope, sampleRate / (hop * frameStride));
  const moodTags = deriveMoodTags({ bpm, energy, vocalness, brightness });

  return {
    trackId,
    integratedLufs,
    truePeakDb,
    bpm: Math.round(bpm * 10) / 10,
    energy: Math.round(energy * 1000) / 1000,
    vocalness: Math.round(vocalness * 1000) / 1000,
    brightness: Math.round(brightness * 1000) / 1000,
    moodTags,
    analyzedAt: new Date().toISOString(),
  };
}

function estimateBpm(onsets: number[], frameRateHz: number): number {
  if (onsets.length < 32 || frameRateHz <= 1) return 96;
  const mean = onsets.reduce((a, b) => a + b, 0) / onsets.length;
  const centered = onsets.map((v) => v - mean);

  const minLag = Math.max(2, Math.floor((frameRateHz * 60) / 180));
  const maxLag = Math.min(Math.floor(onsets.length / 2), Math.ceil((frameRateHz * 60) / 60));
  if (maxLag <= minLag) return 96;

  let bestLag = minLag;
  let bestCorr = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    const count = centered.length - lag;
    for (let i = 0; i < count; i++) {
      corr += centered[i] * centered[i + lag];
    }
    corr /= count;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  const bpm = (frameRateHz * 60) / bestLag;
  return clamp(bpm, 60, 180);
}

export function deriveMoodTags(metrics: {
  bpm: number;
  energy: number;
  vocalness: number;
  brightness: number;
}): string[] {
  const tags: string[] = [];
  if (metrics.vocalness < 0.25) tags.push('纯器乐');
  else if (metrics.vocalness < 0.48) tags.push('轻人声');
  else tags.push('人声突出');

  if (metrics.energy < 0.35) tags.push('静谧治愈');
  else if (metrics.energy < 0.65) tags.push('舒缓流动');
  else tags.push('高能律动');

  if (metrics.brightness < 0.38) tags.push('温暖低沉');
  else if (metrics.brightness > 0.65) tags.push('清澈明亮');

  if (metrics.bpm < 85) tags.push('慢板深夜');
  else if (metrics.bpm > 122) tags.push('轻快节拍');

  return tags;
}

/**
 * Analyzes an audio track on disk (full DSP for WAV, plus deterministic metadata/heuristic
 * bootstrap for compressed codecs until optional renderer WebAudio decode completes).
 */
export function analyzeTrackFile(
  track: Track,
  hints?: AcousticHints
): AcousticProfile {
  if (track.filePath && fs.existsSync(track.filePath)) {
    const pcm = decodeWavFile(track.filePath);
    if (pcm) {
      return analyzePcmChannels(track.trackId, pcm.left, pcm.right, pcm.sampleRate, {
        title: track.title,
        artist: track.artist,
        album: track.album,
        ...hints,
      });
    }
  }

  // Deterministic metadata + keyword heuristic profile for online / compressed tracks
  const text = `${track.title} ${track.artist} ${track.album}`.toLowerCase();
  let vocalness = 0.58;
  let energy = 0.48;
  let brightness = 0.5;
  let bpm = 98;
  let integratedLufs = -14.0;

  if (/纯音乐|器乐|钢琴|大提琴|小提琴|轻音乐|伴奏|instrumental|piano|ambient|ost|soundtrack|灯塔|薄暮|山涧|雨|夜|海|风/.test(text)) {
    vocalness = 0.14;
    energy = 0.32;
    brightness = 0.44;
    bpm = 78;
    integratedLufs = -16.5;
  } else if (/民谣|原声|acoustic|unplugged|jazz|爵士|bossa|治愈|晚安|轻/.test(text)) {
    vocalness = 0.42;
    energy = 0.38;
    brightness = 0.48;
    bpm = 88;
    integratedLufs = -14.8;
  } else if (/摇滚|rock|edm|电音|舞曲|hiphop|rap|说唱|live|现场|燃/.test(text)) {
    vocalness = 0.68;
    energy = 0.80;
    brightness = 0.68;
    bpm = 128;
    integratedLufs = -10.5;
  } else if (hints?.hasSyncedLyrics && (hints.lyricLineCount ?? 0) >= 12) {
    vocalness = 0.72;
  }

  // Slight deterministic variance based on trackId so candidates rank smoothly
  let hash = 0;
  for (let i = 0; i < track.trackId.length; i++) {
    hash = (hash * 31 + track.trackId.charCodeAt(i)) >>> 0;
  }
  const jitter = ((hash % 100) / 100 - 0.5) * 0.08;
  vocalness = clamp(vocalness + jitter, 0.05, 0.95);
  energy = clamp(energy + jitter * 0.8, 0.08, 0.95);

  const moodTags = deriveMoodTags({ bpm, energy, vocalness, brightness });
  return {
    trackId: track.trackId,
    integratedLufs,
    truePeakDb: -1.0,
    bpm,
    energy: Math.round(energy * 1000) / 1000,
    vocalness: Math.round(vocalness * 1000) / 1000,
    brightness: Math.round(brightness * 1000) / 1000,
    moodTags,
    analyzedAt: new Date().toISOString(),
  };
}
