// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import fs from 'node:fs';
import type { AcousticProfile, Track } from '@meloharbor/shared';
import {
  analyzePcmChannels,
  buildHeuristicAcousticProfile,
  type AcousticHints,
  type DecodedPcm,
} from './dsp-pure.js';

export * from './dsp-pure.js';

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
  return buildHeuristicAcousticProfile(track, hints);
}
