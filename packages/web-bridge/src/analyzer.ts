// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { AcousticProfile, Track, TrackBeatGrid } from '@meloharbor/shared';
import {
  analyzePcmChannels,
  buildHeuristicAcousticProfile,
  extractBeatAndKeyGrid,
  type DecodedPcm,
} from '@meloharbor/audio-analysis/browser';
import type { WebDatabase } from './db.js';
import type { WebMediaStore } from './media-store.js';

/**
 * Browser-native cross-format audio analyzer:
 * Decodes FLAC / WAV / MP3 / M4A / OGG via `OfflineAudioContext.decodeAudioData()` into real Float32 PCM
 * and runs `@meloharbor/audio-analysis/browser` (EBU R128 LUFS, BPM, beats, downbeats, Camelot key, outro slope).
 */
export class WebAudioAnalyzer {
  private readonly db: WebDatabase;
  private readonly media: WebMediaStore;
  private readonly inFlight = new Map<string, Promise<TrackBeatGrid | null>>();

  constructor(db: WebDatabase, media: WebMediaStore) {
    this.db = db;
    this.media = media;
  }

  private async decodeBlobToPcm(blob: Blob, maxSeconds = 90): Promise<DecodedPcm | null> {
    if (typeof OfflineAudioContext === 'undefined' && typeof AudioContext === 'undefined') {
      return null;
    }
    try {
      const arrBuf = await blob.arrayBuffer();
      const Ctx = typeof OfflineAudioContext !== 'undefined' ? OfflineAudioContext : null;
      const ctx = Ctx ? new Ctx(2, 44100, 44100) : new AudioContext();
      const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
      const sr = decoded.sampleRate;
      const maxFrames = Math.min(decoded.length, Math.floor(sr * maxSeconds));
      const left = decoded.getChannelData(0).slice(0, maxFrames);
      const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1).slice(0, maxFrames) : left.slice();
      if ('close' in ctx && typeof ctx.close === 'function') {
        void ctx.close().catch(() => undefined);
      }
      return {
        sampleRate: sr,
        channels: decoded.numberOfChannels,
        left,
        right,
        durationSec: decoded.duration,
      };
    } catch {
      return null;
    }
  }

  public async analyzeTrack(track: Track, force = false): Promise<{ profile: AcousticProfile; beatGrid: TrackBeatGrid | null }> {
    const cachedProfile = this.db.getAcousticProfileSync(track.trackId);
    const cachedGrid = this.db.getBeatGridSync(track.trackId);
    if (!force && cachedProfile && cachedGrid) {
      return { profile: cachedProfile, beatGrid: cachedGrid };
    }

    let pcm: DecodedPcm | null = null;
    if (track.filePath) {
      const blob = await this.media.readMediaBlob(track.filePath);
      if (blob) {
        pcm = await this.decodeBlobToPcm(blob, 90);
      }
    }

    if (pcm) {
      const profile = analyzePcmChannels(track.trackId, pcm.left, pcm.right, pcm.sampleRate, {
        title: track.title,
        artist: track.artist,
        album: track.album,
      });
      const beatGrid = extractBeatAndKeyGrid(track.trackId, pcm, {
        decoderUsed: 'renderer_offline',
        engineUsed: 'ts_spectral_flux',
      });
      await this.db.saveAcousticProfile(profile);
      if (beatGrid) {
        await this.db.saveBeatGrid(beatGrid);
      }
      return { profile, beatGrid };
    }

    const fallbackProfile = cachedProfile ?? buildHeuristicAcousticProfile(track);
    await this.db.saveAcousticProfile(fallbackProfile);
    return { profile: fallbackProfile, beatGrid: cachedGrid ?? null };
  }

  public async requestBeatGrid(track: Track, force = false): Promise<TrackBeatGrid | null> {
    if (!force) {
      const cached = this.db.getBeatGridSync(track.trackId);
      if (cached) return cached;
    }
    const existing = this.inFlight.get(track.trackId);
    if (existing) return existing;
    const task = this.analyzeTrack(track, force)
      .then((r) => r.beatGrid)
      .finally(() => this.inFlight.delete(track.trackId));
    this.inFlight.set(track.trackId, task);
    return task;
  }
}
