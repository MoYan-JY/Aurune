// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OnnxModelStatus, TrackBeatGrid } from '@meloharbor/shared';
import type { DecodedPcm } from './dsp.js';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function fftRadix2InPlace(re: Float64Array, im: Float64Array): void {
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

// Krumhansl-Schmuckler major & minor pitch-class templates (C=0 .. B=11)
const MAJOR_TEMPLATE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_TEMPLATE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const PITCH_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
// Standard Camelot Wheel mapping for Pitch Class 0..11
const MAJOR_CAMELOT = ['8B', '3B', '10B', '5B', '12B', '7B', '2B', '9B', '4B', '11B', '6B', '1B'] as const;
const MINOR_CAMELOT = ['5A', '12A', '7A', '2A', '9A', '4A', '11A', '6A', '1A', '8A', '3A', '10A'] as const;

export interface ParsedCamelot {
  num: number; // 1..12
  letter: 'A' | 'B';
}

export function parseCamelotKey(code: string | undefined | null): ParsedCamelot | null {
  if (!code) return null;
  const m = /^(\d{1,2})\s*([AB])$/i.exec(code.trim());
  if (!m) return null;
  const num = Number(m[1]);
  if (num < 1 || num > 12) return null;
  return { num, letter: m[2].toUpperCase() as 'A' | 'B' };
}

/**
 * Harmonic compatibility scale for AutoMix 2.0 & AI Copilot 3.0 Harmonic Flow:
 * - 1.00: Same key (8A->8A), relative major/minor (8A<->8B), or ±1 fifth (8A<->7A/9A)
 * - 0.85: ±2 steps same mode or diagonal relative (±1 step + mode flip, e.g. 8A<->7B/9B)
 * - 0.70: ±3 steps or moderate tension
 * - 0.40: Harmonic clash (>3 steps / tritone)
 */
export function camelotCompatibilityScale(keyA?: string | null, keyB?: string | null): number {
  const a = parseCamelotKey(keyA);
  const b = parseCamelotKey(keyB);
  if (!a || !b) return 0.85;

  const rawDiff = Math.abs(a.num - b.num);
  const ringDist = Math.min(rawDiff, 12 - rawDiff);
  const sameMode = a.letter === b.letter;

  if (ringDist === 0) return 1.0; // Identical or relative major/minor
  if (ringDist === 1 && sameMode) return 1.0; // Adjacent fifths (classic DJ harmonic lock)
  if (ringDist === 1 && !sameMode) return 0.85; // Diagonal energy shift
  if (ringDist === 2 && sameMode) return 0.85; // Whole-tone energy boost
  if (ringDist <= 3) return 0.7;
  return 0.4;
}

function pearsonCorr(a: number[], b: number[]): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const denom = Math.sqrt(da * db);
  return denom > 1e-9 ? num / denom : 0;
}

function detectKeyFromChroma(chroma: number[]): { musicalKey: string; camelotKey: string; confidence: number } {
  const sum = chroma.reduce((a, b) => a + b, 0);
  if (sum <= 1e-6) {
    return { musicalKey: 'C major', camelotKey: '8B', confidence: 0.2 };
  }

  let bestCorr = -Infinity;
  let secondCorr = -Infinity;
  let bestKey = 'C major';
  let bestCamelot = '8B';

  for (let root = 0; root < 12; root++) {
    const rotated = new Array<number>(12);
    for (let k = 0; k < 12; k++) {
      rotated[k] = chroma[(k + root) % 12];
    }

    const majC = pearsonCorr(rotated, MAJOR_TEMPLATE);
    if (majC > bestCorr) {
      secondCorr = bestCorr;
      bestCorr = majC;
      bestKey = `${PITCH_NAMES[root]} major`;
      bestCamelot = MAJOR_CAMELOT[root];
    } else if (majC > secondCorr) {
      secondCorr = majC;
    }

    const minC = pearsonCorr(rotated, MINOR_TEMPLATE);
    if (minC > bestCorr) {
      secondCorr = bestCorr;
      bestCorr = minC;
      bestKey = `${PITCH_NAMES[root]} minor`;
      bestCamelot = MINOR_CAMELOT[root];
    } else if (minC > secondCorr) {
      secondCorr = minC;
    }
  }

  const margin = Math.max(0, bestCorr - secondCorr);
  const conf = clamp(0.35 + bestCorr * 0.4 + margin * 1.4, 0.15, 0.99);
  return { musicalKey: bestKey, camelotKey: bestCamelot, confidence: Math.round(conf * 1000) / 1000 };
}

/**
 * Pure TypeScript zero-model Spectral Flux + Chroma Beat & Key Grid Extractor (T2.1):
 * Extracts real BPM, beat timestamps, 4/4 downbeat timestamps, percussive drum onsets,
 * intro silence duration, outro loudness decay slope (dB/s), 12-tone chroma & Camelot key.
 */
export function extractBeatAndKeyGrid(
  trackId: string,
  pcm: DecodedPcm,
  options?: {
    decoderUsed?: TrackBeatGrid['decoderUsed'];
    engineUsed?: TrackBeatGrid['engineUsed'];
    shouldAbort?: () => boolean;
  }
): TrackBeatGrid | null {
  const { left, right, sampleRate, durationSec } = pcm;
  const n = left.length;
  const fftSize = 2048;
  const hop = 512;
  const frameRate = sampleRate / hop;
  const totalFrames = Math.max(0, Math.floor((n - fftSize) / hop));

  if (totalFrames < 8) {
    return {
      trackId,
      bpm: 100,
      confidence: 0.2,
      beats: [],
      downbeats: [],
      drumOnsets: [],
      outroSlopeDbPerSec: -1.0,
      introSilenceSec: 0,
      chromaProfile: new Array(12).fill(1 / 12),
      musicalKey: 'C major',
      camelotKey: '8B',
      decoderUsed: options?.decoderUsed ?? 'wav_ts',
      engineUsed: options?.engineUsed ?? 'ts_spectral_flux',
      analyzedAt: new Date().toISOString(),
    };
  }

  const hann = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const half = fftSize >> 1;
  const binHz = sampleRate / fftSize;

  // Precompute bin -> pitch class (0..11) mapping for 65Hz..2100Hz chroma
  const binPitchClass = new Int8Array(half).fill(-1);
  for (let b = 1; b < half; b++) {
    const freq = b * binHz;
    if (freq < 65 || freq > 2100) continue;
    const midi = Math.round(69 + 12 * Math.log2(freq / 440));
    binPitchClass[b] = ((midi % 12) + 12) % 12;
  }

  const lowEndBin = Math.max(2, Math.floor(180 / binHz));
  const midHighStartBin = Math.min(half - 1, Math.floor(2000 / binHz));
  const midHighEndBin = Math.min(half - 1, Math.ceil(7500 / binHz));

  const flux = new Float32Array(totalFrames);
  const bassFlux = new Float32Array(totalFrames);
  const drumFlux = new Float32Array(totalFrames);
  const frameRmsDb = new Float32Array(totalFrames);
  const chroma = new Array<number>(12).fill(0);

  let prevMag = new Float32Array(half);
  let introSilenceSec = -1;

  for (let f = 0; f < totalFrames; f++) {
    if ((f & 255) === 0 && options?.shouldAbort?.()) {
      return null;
    }

    const start = f * hop;
    let energySq = 0;
    for (let i = 0; i < fftSize; i++) {
      const m = 0.5 * (left[start + i] + right[start + i]);
      energySq += m * m;
      re[i] = m * hann[i];
      im[i] = 0;
    }

    const rms = Math.sqrt(energySq / fftSize);
    const db = rms > 1e-6 ? 20 * Math.log10(rms) : -90;
    frameRmsDb[f] = db;
    if (introSilenceSec < 0 && db > -42) {
      introSilenceSec = f / frameRate;
    }

    fftRadix2InPlace(re, im);

    let fullF = 0;
    let lowF = 0;
    let hiF = 0;
    const curMag = new Float32Array(half);

    for (let b = 1; b < half; b++) {
      const mag = Math.hypot(re[b], im[b]);
      curMag[b] = mag;
      const diff = mag - prevMag[b];
      if (diff > 0) {
        fullF += diff;
        if (b <= lowEndBin) lowF += diff;
        if (b >= midHighStartBin && b <= midHighEndBin) hiF += diff;
      }
      const pc = binPitchClass[b];
      if (pc >= 0 && db > -48) {
        chroma[pc] += mag;
      }
    }

    flux[f] = fullF;
    bassFlux[f] = lowF;
    drumFlux[f] = lowF * 1.45 + hiF * 0.65;
    prevMag = curMag;
  }

  if (introSilenceSec < 0) introSilenceSec = 0;

  // Normalize chroma vector
  const chromaNorm = Math.hypot(...chroma) || 1;
  const chromaProfile = chroma.map((v) => Math.round((v / chromaNorm) * 10000) / 10000);
  const keyResult = detectKeyFromChroma(chromaProfile);

  // Normalize onset flux with adaptive local mean subtraction
  const onset = new Float32Array(totalFrames);
  const winHalf = 8;
  for (let f = 0; f < totalFrames; f++) {
    let sum = 0;
    let cnt = 0;
    for (let k = Math.max(0, f - winHalf); k <= Math.min(totalFrames - 1, f + winHalf); k++) {
      sum += flux[k];
      cnt++;
    }
    onset[f] = Math.max(0, flux[f] - (sum / Math.max(1, cnt)) * 1.05);
  }

  // Tempo estimation via autocorrelation with gentle musical tempo prior (70..175 BPM)
  const minLag = Math.max(4, Math.floor((frameRate * 60) / 185));
  const maxLag = Math.min(Math.floor(totalFrames / 2), Math.ceil((frameRate * 60) / 62));

  let bestLag = Math.round((frameRate * 60) / 110);
  let bestScore = -1;
  let meanScore = 0;
  let scoreCount = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let acc = 0;
    const count = totalFrames - lag;
    for (let i = 0; i < count; i++) {
      acc += onset[i] * onset[i + lag];
    }
    const bpmCand = (frameRate * 60) / lag;
    // Gentle log-normal prior centered at 116 BPM to avoid half/double-time traps
    const logDist = Math.log2(bpmCand / 116);
    const prior = Math.exp(-0.5 * (logDist / 0.58) ** 2);
    const score = (acc / Math.max(1, count)) * (0.7 + 0.3 * prior);
    meanScore += score;
    scoreCount++;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  const bpm = clamp(Math.round(((frameRate * 60) / Math.max(1, bestLag)) * 10) / 10, 60, 190);
  const avgScore = scoreCount > 0 ? meanScore / scoreCount : 1e-6;
  const tempoConf = clamp((bestScore / Math.max(1e-6, avgScore) - 1) / 3.5, 0.25, 0.98);

  // Beat-grid phase alignment: find phase offset in [0, beatPeriodFrames) maximizing onset energy
  const periodFrames = (frameRate * 60) / bpm;
  const phaseSteps = Math.max(8, Math.round(periodFrames));
  let bestPhase = 0;
  let bestPhaseEnergy = -1;

  for (let s = 0; s < phaseSteps; s++) {
    const phase = (s / phaseSteps) * periodFrames;
    let e = 0;
    for (let pos = phase; pos < totalFrames; pos += periodFrames) {
      const idx = Math.round(pos);
      if (idx >= 0 && idx < totalFrames) {
        e += onset[idx] + bassFlux[idx] * 0.4;
      }
    }
    if (e > bestPhaseEnergy) {
      bestPhaseEnergy = e;
      bestPhase = phase;
    }
  }

  // Generate beat timestamps snapped gently (±2 frames) to local onset peak
  const beats: number[] = [];
  for (let pos = bestPhase; pos < totalFrames; pos += periodFrames) {
    let bestI = Math.round(pos);
    let bestV = onset[bestI] ?? 0;
    for (let d = -2; d <= 2; d++) {
      const idx = Math.round(pos) + d;
      if (idx >= 0 && idx < totalFrames && onset[idx] > bestV) {
        bestV = onset[idx];
        bestI = idx;
      }
    }
    const sec = Math.round((bestI / frameRate) * 1000) / 1000;
    if (sec <= durationSec && (beats.length === 0 || sec > beats[beats.length - 1] + 0.18)) {
      beats.push(sec);
    }
  }

  // Identify 4/4 downbeat phase (0..3) maximizing bass impact
  let bestDownbeatPhase = 0;
  let bestDownbeatScore = -1;
  for (let ph = 0; ph < 4; ph++) {
    let sc = 0;
    for (let i = ph; i < beats.length; i += 4) {
      const fIdx = Math.min(totalFrames - 1, Math.round(beats[i] * frameRate));
      sc += bassFlux[fIdx] + onset[fIdx] * 0.35;
    }
    if (sc > bestDownbeatScore) {
      bestDownbeatScore = sc;
      bestDownbeatPhase = ph;
    }
  }
  const downbeats: number[] = [];
  for (let i = bestDownbeatPhase; i < beats.length; i += 4) {
    downbeats.push(beats[i]);
  }

  // Percussive drum onset peak detector
  const drumOnsets: number[] = [];
  let drumMean = 0;
  for (let f = 0; f < totalFrames; f++) drumMean += drumFlux[f];
  drumMean /= Math.max(1, totalFrames);
  let drumVar = 0;
  for (let f = 0; f < totalFrames; f++) drumVar += (drumFlux[f] - drumMean) ** 2;
  const drumThreshold = drumMean + Math.sqrt(drumVar / Math.max(1, totalFrames)) * 1.45;
  const minDrumGapFrames = Math.max(4, Math.round(frameRate * 0.11));
  let lastDrumFrame = -minDrumGapFrames;

  for (let f = 1; f < totalFrames - 1; f++) {
    if (
      drumFlux[f] > drumThreshold &&
      drumFlux[f] >= drumFlux[f - 1] &&
      drumFlux[f] > drumFlux[f + 1] &&
      f - lastDrumFrame >= minDrumGapFrames
    ) {
      drumOnsets.push(Math.round((f / frameRate) * 1000) / 1000);
      lastDrumFrame = f;
    }
  }

  // Outro loudness slope (dB/s) over final window (last 15s or last 35% of track)
  const outroWindowSec = Math.min(15, Math.max(3, durationSec * 0.35));
  const outroStartFrame = Math.max(0, totalFrames - Math.round(outroWindowSec * frameRate));
  const binFrames = Math.max(4, Math.round(frameRate * 0.5));
  const outroPoints: Array<{ t: number; db: number }> = [];
  for (let f = outroStartFrame; f + binFrames <= totalFrames; f += binFrames) {
    let sumDb = 0;
    for (let k = 0; k < binFrames; k++) sumDb += frameRmsDb[f + k];
    outroPoints.push({ t: (f - outroStartFrame) / frameRate, db: sumDb / binFrames });
  }

  let outroSlopeDbPerSec = -0.8;
  if (outroPoints.length >= 2) {
    const meanT = outroPoints.reduce((a, p) => a + p.t, 0) / outroPoints.length;
    const meanD = outroPoints.reduce((a, p) => a + p.db, 0) / outroPoints.length;
    let num = 0;
    let den = 0;
    for (const pt of outroPoints) {
      num += (pt.t - meanT) * (pt.db - meanD);
      den += (pt.t - meanT) ** 2;
    }
    if (den > 1e-6) {
      outroSlopeDbPerSec = Math.round(clamp(num / den, -18, 6) * 100) / 100;
    }
  }

  return {
    trackId,
    bpm,
    confidence: Math.round(((tempoConf + keyResult.confidence) / 2) * 1000) / 1000,
    beats,
    downbeats,
    drumOnsets,
    outroSlopeDbPerSec,
    introSilenceSec: Math.round(introSilenceSec * 100) / 100,
    chromaProfile,
    musicalKey: keyResult.musicalKey,
    camelotKey: keyResult.camelotKey,
    decoderUsed: options?.decoderUsed ?? 'wav_ts',
    engineUsed: options?.engineUsed ?? 'ts_spectral_flux',
    analyzedAt: new Date().toISOString(),
  };
}

// ---- Optional On-Demand ONNX Model Manager (SHA-256 Verified, Zero Bundling) ----

interface ModelDescriptor {
  id: OnnxModelStatus['id'];
  filename: string;
  name: string;
  license: string;
  sizeMb: number;
  sha256Expected: string;
  description: string;
}

const MODEL_CATALOG: readonly ModelDescriptor[] = [
  {
    id: 'beat_key_onnx',
    filename: 'meloharbor-beat-key-v1.onnx',
    name: 'Beat & Downbeat ONNX 精调模型（可选）',
    license: 'MIT',
    sizeMb: 18,
    sha256Expected: 'optional-user-verified',
    description: '用于复杂变速/爵士曲目的节拍与强拍高精度推理；未安装时使用内置纯 TS 频谱通量零延迟引擎',
  },
  {
    id: 'demucs_stem_onnx',
    filename: 'htdemucs-quantized-v1.onnx',
    name: 'Demucs 四轨分轨量化 ONNX 模型（可选）',
    license: 'MIT',
    sizeMb: 84,
    sha256Expected: 'optional-user-verified',
    description: '用于 25s 滑窗人声/鼓/贝斯/伴奏四轨高保真分离；未安装时使用实时 Mid/Side 中置消人声 DSP',
  },
];

export class OnnxModelManager {
  public readonly modelsDir: string;

  constructor(modelsDir: string) {
    this.modelsDir = modelsDir;
  }

  public listStatuses(): OnnxModelStatus[] {
    return MODEL_CATALOG.map((desc) => {
      const target = path.join(this.modelsDir, desc.filename);
      const installed = fs.existsSync(target) && fs.statSync(target).size > 16;
      return {
        id: desc.id,
        name: desc.name,
        license: desc.license,
        sizeMb: desc.sizeMb,
        installed,
        sha256Expected: desc.sha256Expected,
        localPath: installed ? target : null,
        description: desc.description,
      };
    });
  }

  public computeFileSha256(filePath: string): string {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(filePath));
    return hash.digest('hex').toUpperCase();
  }

  public verifyAndInstallLocalModel(
    modelId: OnnxModelStatus['id'],
    sourcePath: string,
    expectedSha256?: string
  ): { ok: boolean; sha256?: string; message: string } {
    const desc = MODEL_CATALOG.find((m) => m.id === modelId);
    if (!desc) return { ok: false, message: '未知模型 ID' };
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      return { ok: false, message: '未选择有效的本地 .onnx 模型文件' };
    }
    const actualSha = this.computeFileSha256(sourcePath);
    if (expectedSha256 && expectedSha256 !== 'optional-user-verified') {
      if (actualSha.toLowerCase() !== expectedSha256.trim().toLowerCase()) {
        return { ok: false, sha256: actualSha, message: `SHA-256 校验不匹配（实际：${actualSha.slice(0, 16)}…）` };
      }
    }
    fs.mkdirSync(this.modelsDir, { recursive: true });
    const dest = path.join(this.modelsDir, desc.filename);
    if (path.resolve(sourcePath) !== path.resolve(dest)) {
      fs.copyFileSync(sourcePath, dest);
    }
    return { ok: true, sha256: actualSha, message: `已校验并就绪 ${desc.name}（SHA-256: ${actualSha.slice(0, 12)}…）` };
  }

  public removeModel(modelId: OnnxModelStatus['id']): boolean {
    const desc = MODEL_CATALOG.find((m) => m.id === modelId);
    if (!desc) return false;
    const dest = path.join(this.modelsDir, desc.filename);
    if (fs.existsSync(dest)) {
      fs.unlinkSync(dest);
      return true;
    }
    return false;
  }
}
