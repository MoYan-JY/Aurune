// SPDX-License-Identifier: GPL-3.0-only
// Deterministic synthetic stereo 16-bit PCM WAV fixture builder for unit & E2E tests.
// Keeps test audio strictly inside test tmp dirs so production builds ship zero demo songs.

import fs from 'node:fs';
import path from 'node:path';

export interface SyntheticWavOptions {
  durationSec?: number;
  sampleRate?: number;
  baseFreqHz?: number;
  /** Slight channel decorrelation so acoustic analyzer classifies as wide instrumental (low vocalness). */
  wideStereo?: boolean;
  amplitude?: number;
}

export function buildSyntheticWavBuffer(opts: SyntheticWavOptions = {}): Buffer {
  const sampleRate = opts.sampleRate ?? 44100;
  const durationSec = opts.durationSec ?? 2.0;
  const baseFreq = opts.baseFreqHz ?? 220;
  const amp = opts.amplitude ?? 0.28;
  const wideStereo = opts.wideStereo !== false;
  const channels = 2;
  const bitsPerSample = 16;
  const numSamples = Math.max(1024, Math.floor(sampleRate * durationSec));
  const dataBytes = numSamples * channels * (bitsPerSample / 8);
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28);
  buf.writeUInt16LE(channels * (bitsPerSample / 8), 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, t * 8) * Math.min(1, (durationSec - t) * 8);
    // Gentle 96 BPM pulse envelope + low/high wide stereo harmonic bed (avoids centered mid-vocal band)
    const beatPulse = 0.65 + 0.35 * Math.sin(2 * Math.PI * (96 / 60) * t);
    const lSample = Math.sin(2 * Math.PI * baseFreq * t) * 0.7 + Math.sin(2 * Math.PI * (baseFreq * 0.5) * t) * 0.3;
    const rPhase = wideStereo ? Math.PI * 0.65 : 0;
    const rFreq = wideStereo ? baseFreq * 1.25 : baseFreq;
    const rSample = Math.sin(2 * Math.PI * rFreq * t + rPhase) * 0.7 + Math.sin(2 * Math.PI * (baseFreq * 0.5) * t + rPhase) * 0.3;
    const li = Math.max(-32767, Math.min(32767, Math.round(lSample * amp * env * beatPulse * 32767)));
    const ri = Math.max(-32767, Math.min(32767, Math.round(rSample * amp * env * beatPulse * 32767)));
    buf.writeInt16LE(li, offset);
    buf.writeInt16LE(ri, offset + 2);
    offset += 4;
  }
  return buf;
}

export function writeSyntheticWavFile(filePath: string, opts: SyntheticWavOptions = {}): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buildSyntheticWavBuffer(opts));
  return filePath;
}
