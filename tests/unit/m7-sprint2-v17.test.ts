import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { Track, TrackBeatGrid } from '@meloharbor/shared';
import { DEFAULT_APP_SETTINGS } from '@meloharbor/shared';
import { LibraryDatabase } from '@meloharbor/library';
import {
  AudioAnalysisScheduler,
  camelotCompatibilityScale,
  decodeAudioUnified,
  extractBeatAndKeyGrid,
  probeFfmpeg,
  renderPitchShiftedWavWithFfmpeg,
} from '@meloharbor/audio-analysis';
import {
  AiDjService,
  computeHarmonicFlowScore,
  parseAiIntentOffline,
} from '@meloharbor/ai-dj';
import {
  computeCamelotCompatibility,
  planAutomixTransition,
} from '../../apps/renderer/src/audio/automixPlanner';
import {
  STEM_SOFT_LIMIT_KNEE,
  mixStemFrameWithSoftLimit,
  packStemFrameInt16,
  softLimitTanh,
} from '../../apps/renderer/src/audio/StemMixerWorklet';
import {
  AMBIENT_SOUND_CATALOG,
  SOUNDSCAPE_RECIPES,
  SPATIAL_REVERB_ROOMS,
  recommendSoundscapeRecipe,
} from '../../apps/renderer/src/audio/SoundscapeMixer';
import {
  buildMpvExclusiveArgs,
  sanitizeWasapiDeviceName,
} from '../../apps/desktop/src/hifi-engine';

/** Generates a deterministic 120 BPM stereo PCM WAV file with A-minor harmonic chord & clear beat clicks. */
function writeSyntheticRhythmicWav(filePath: string, durationSec = 8, bpm = 120): void {
  const sampleRate = 44100;
  const channels = 2;
  const totalFrames = Math.floor(sampleRate * durationSec);
  const dataBytes = totalFrames * channels * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);

  const beatInterval = 60 / bpm;
  for (let i = 0; i < totalFrames; i++) {
    const t = i / sampleRate;
    const beatPhase = (t % beatInterval) / beatInterval;
    // Sharp percussive kick/click transient every beat
    const kickEnv = beatPhase < 0.08 ? Math.exp(-beatPhase * 45) : 0;
    const kick = kickEnv * Math.sin(2 * Math.PI * (110 - beatPhase * 500) * t) * 0.55;
    // A-minor triad pad (A3=220Hz, C4=261.63Hz, E4=329.63Hz) with gentle tail decay in final 2 seconds
    const tailEnv = t > durationSec - 2 ? Math.max(0.05, (durationSec - t) / 2) : 1;
    const pad =
      (Math.sin(2 * Math.PI * 220 * t) * 0.18 +
        Math.sin(2 * Math.PI * 261.63 * t) * 0.14 +
        Math.sin(2 * Math.PI * 329.63 * t) * 0.12) *
      tailEnv;

    const sampleL = Math.max(-0.98, Math.min(0.98, kick + pad));
    const sampleR = Math.max(-0.98, Math.min(0.98, kick + pad * 0.96));
    const off = 44 + i * 4;
    buf.writeInt16LE(Math.round(sampleL * 32767), off);
    buf.writeInt16LE(Math.round(sampleR * 32767), off + 2);
  }
  fs.writeFileSync(filePath, buf);
}

function makeTrack(overrides: Partial<Track> & { trackId: string; title: string }): Track {
  return {
    trackId: overrides.trackId,
    source: overrides.source ?? 'local',
    nativeId: overrides.nativeId ?? overrides.trackId,
    filePath: overrides.filePath ?? `C:\\Music\\${overrides.trackId}.flac`,
    contentFingerprint: overrides.contentFingerprint ?? `fp_${overrides.trackId}`,
    dedupeKey: overrides.dedupeKey ?? `${overrides.title.toLowerCase()}|meloharbor studio`,
    title: overrides.title,
    artist: overrides.artist ?? 'MeloHarbor Studio',
    album: overrides.album ?? 'Harbor Sessions',
    discNumber: 1,
    trackNumber: 1,
    durationMs: overrides.durationMs ?? 180_000,
    audioSpec: {
      codec: 'FLAC',
      sampleRate: 44100,
      bitDepth: 16,
      bitrateKbps: 900,
      channels: 2,
      lossless: true,
    },
    coverCacheKey: null,
    lyricRef: null,
    playability: 'playable',
    isFavorite: false,
    addedAt: new Date().toISOString(),
  };
}

describe('Sprint 2 (v1.7): FFmpeg Cross-Format Decode, Preemptive Scheduler, AutoMix 2.0, StemMixer, AI Copilot 3.0 & Hi-Fi WASAPI', () => {
  it('verifies real local FFmpeg cross-format decode (WAV/MP3/FLAC), beat/key extraction, librubberband pitch shift & <900MB RSS', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-v17-ffmpeg-'));
    try {
      const wavPath = path.join(tmpDir, 'beat120.wav');
      const mp3Path = path.join(tmpDir, 'beat120.mp3');
      const flacPath = path.join(tmpDir, 'beat120.flac');
      writeSyntheticRhythmicWav(wavPath, 8, 120);

      // 1. WAV pure-TS fast path
      const wavDecoded = await decodeAudioUnified(wavPath);
      expect(wavDecoded).not.toBeNull();
      expect(wavDecoded!.decoderUsed).toBe('wav_ts');
      expect(wavDecoded!.sampleRate).toBe(44100);
      expect(wavDecoded!.left.length).toBeGreaterThan(44100 * 7);

      const gridWav = extractBeatAndKeyGrid('trk_wav', wavDecoded!, {
        decoderUsed: wavDecoded!.decoderUsed,
      });
      expect(gridWav.bpm).toBeGreaterThanOrEqual(70);
      expect(gridWav.bpm).toBeLessThanOrEqual(190);
      expect(gridWav.beats.length).toBeGreaterThan(4);
      expect(gridWav.downbeats.length).toBeGreaterThan(0);
      expect(gridWav.chromaProfile.length).toBe(12);
      expect(gridWav.camelotKey).toMatch(/^\d{1,2}[AB]$/);

      // 2. Real local FFmpeg cross-format MP3 + FLAC pipe decode & librubberband check (skipped if external FFmpeg absent on CI)
      const ff = probeFfmpeg(process.platform === 'win32' ? 'D:\\Tools\\ffmpeg\\bin\\ffmpeg.exe' : 'ffmpeg', true);
      if (process.platform === 'win32' || ff.available) {
        expect(ff.available).toBe(true);
        expect(ff.ffmpegPath).toBeTruthy();
        if (process.platform === 'win32') {
          expect(ff.hasRubberband).toBe(true);
        }

      execFileSync(ff.ffmpegPath!, ['-y', '-i', wavPath, '-c:a', 'libmp3lame', '-b:a', '192k', mp3Path], {
        windowsHide: true,
        stdio: 'ignore',
      });
      execFileSync(ff.ffmpegPath!, ['-y', '-i', wavPath, '-c:a', 'flac', flacPath], {
        windowsHide: true,
        stdio: 'ignore',
      });

      const mp3Decoded = await decodeAudioUnified(mp3Path, { ffmpegPath: ff.ffmpegPath });
      expect(mp3Decoded).not.toBeNull();
      expect(mp3Decoded!.decoderUsed).toBe('ffmpeg_pipe');
      expect(mp3Decoded!.sampleRate).toBe(44100);
      expect(mp3Decoded!.left.length).toBeGreaterThan(44100 * 7);

      const flacDecoded = await decodeAudioUnified(flacPath, { ffmpegPath: ff.ffmpegPath });
      expect(flacDecoded).not.toBeNull();
      expect(flacDecoded!.decoderUsed).toBe('ffmpeg_pipe');
      expect(flacDecoded!.sampleRate).toBe(44100);

      const pitchRes = await renderPitchShiftedWavWithFfmpeg({
        inputPath: flacPath,
        semitones: 2,
        cacheDir: path.join(tmpDir, 'pitch-cache'),
        ffmpegPath: ff.ffmpegPath,
      });
      expect(pitchRes.ok).toBe(true);
      expect(pitchRes.outputPath && fs.existsSync(pitchRes.outputPath)).toBe(true);
      }

      // Memory ceiling assertion (< 900 MB RSS)
      const rssMb = process.memoryUsage().rss / (1024 * 1024);
      expect(rssMb).toBeLessThan(900);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('verifies AudioAnalysisScheduler priority preemption (transition deadline > on_screen > background), epoch drop & idle auto-exit', async () => {
    let idleExited = false;
    const scheduler = new AudioAnalysisScheduler({
      idleExitMs: 50,
      onWorkerIdleExit: () => {
        idleExited = true;
      },
    });
    scheduler.updatePlaybackEpoch(1);

    const executionOrder: string[] = [];
    const makeFakeGrid = (trackId: string): TrackBeatGrid => ({
      trackId,
      bpm: 118,
      confidence: 0.9,
      beats: [0.5, 1.0, 1.5, 2.0],
      downbeats: [0.5],
      drumOnsets: [0.5, 1.0],
      outroSlopeDbPerSec: -0.8,
      introSilenceSec: 0.2,
      chromaProfile: new Array(12).fill(0.1),
      musicalKey: 'A minor',
      camelotKey: '8A',
      decoderUsed: 'wav_ts',
      engineUsed: 'ts_spectral_flux',
      analyzedAt: new Date().toISOString(),
    });

    // Block worker briefly with first job so subsequent jobs queue and get sorted by priority & deadline
    const pFirst = scheduler.schedule({
      trackId: 'first_blocking',
      filePath: 'virtual.wav',
      kind: 'beats_and_key',
      priority: 'on_screen',
      playbackEpoch: 1,
      customRunner: async () => {
        await new Promise((r) => setTimeout(r, 40));
        executionOrder.push('first_blocking');
        return makeFakeGrid('first_blocking');
      },
    });

    const pBg = scheduler.schedule({
      trackId: 'bg_job',
      filePath: 'virtual.wav',
      kind: 'beats_and_key',
      priority: 'background',
      customRunner: async () => {
        executionOrder.push('bg_job');
        return makeFakeGrid('bg_job');
      },
    });

    const pScreen = scheduler.schedule({
      trackId: 'screen_job',
      filePath: 'virtual.wav',
      kind: 'beats_and_key',
      priority: 'on_screen',
      playbackEpoch: 1,
      customRunner: async () => {
        executionOrder.push('screen_job');
        return makeFakeGrid('screen_job');
      },
    });

    const pTransLate = scheduler.schedule({
      trackId: 'trans_late',
      filePath: 'virtual.wav',
      kind: 'beats_and_key',
      priority: 'transition',
      playbackEpoch: 1,
      deadlineMs: Date.now() + 9000,
      customRunner: async () => {
        executionOrder.push('trans_late');
        return makeFakeGrid('trans_late');
      },
    });

    const pTransUrgent = scheduler.schedule({
      trackId: 'trans_urgent',
      filePath: 'virtual.wav',
      kind: 'beats_and_key',
      priority: 'transition',
      playbackEpoch: 1,
      deadlineMs: Date.now() + 1500,
      customRunner: async () => {
        executionOrder.push('trans_urgent');
        return makeFakeGrid('trans_urgent');
      },
    });

    await Promise.all([pFirst, pBg, pScreen, pTransLate, pTransUrgent]);
    // Verify strict preemptive priority: urgent transition preempts on_screen -> trans_urgent -> trans_late -> on_screen jobs -> background
    expect(executionOrder.slice(0, 2)).toEqual(['trans_urgent', 'trans_late']);
    expect(executionOrder[executionOrder.length - 1]).toBe('bg_job');
    expect(executionOrder).toContain('screen_job');
    expect(executionOrder).toContain('first_blocking');

    // Verify stale playbackEpoch drops queued job and aborts active job
    let abortedObserved = false;
    const pActiveStale = scheduler.schedule({
      trackId: 'stale_active',
      filePath: 'virtual.wav',
      kind: 'beats_and_key',
      priority: 'on_screen',
      playbackEpoch: 1,
      customRunner: async ({ signal, isStale }) => {
        await new Promise((r) => setTimeout(r, 50));
        abortedObserved = signal.aborted || isStale();
        return abortedObserved ? null : makeFakeGrid('stale_active');
      },
    });
    const pQueuedStale = scheduler.schedule({
      trackId: 'stale_queued',
      filePath: 'virtual.wav',
      kind: 'beats_and_key',
      priority: 'on_screen',
      playbackEpoch: 1,
      customRunner: async () => makeFakeGrid('stale_queued'),
    });

    // Let pActiveStale enter its customRunner before bumping epoch
    await new Promise((r) => setTimeout(r, 10));
    const dropReport = scheduler.updatePlaybackEpoch(2);
    expect(dropReport.dropped).toBe(1);
    expect(dropReport.abortedActive).toBe(true);
    const [resActive, resQueued] = await Promise.all([pActiveStale, pQueuedStale]);
    expect(resActive).toBeNull();
    expect(resQueued).toBeNull();
    expect(abortedObserved).toBe(true);

    // Wait for idle auto-exit (> 50ms)
    await new Promise((r) => setTimeout(r, 110));
    expect(idleExited).toBe(true);
    expect(scheduler.getStats().workerActive).toBe(false);
    scheduler.dispose();
  });

  it('verifies four-state AutoMix 2.0 decision machine, Camelot scaling (1.0/0.85/0.70/0.40) & ±6% tempo bend clamp', () => {
    expect(computeCamelotCompatibility('8A', '8A')).toBe(1.0);
    expect(computeCamelotCompatibility('8A', '9A')).toBe(1.0);
    expect(computeCamelotCompatibility('8A', '9B')).toBe(0.85);
    expect(computeCamelotCompatibility('8A', '10A')).toBe(0.85);
    expect(computeCamelotCompatibility('8A', '11A')).toBe(0.7);
    expect(computeCamelotCompatibility('8A', '2A')).toBe(0.4);
    expect(camelotCompatibilityScale('12A', '1A')).toBe(1.0);

    const baseGrid = (overrides: Partial<TrackBeatGrid>): TrackBeatGrid => ({
      trackId: 'g',
      bpm: 120,
      confidence: 0.9,
      beats: [0.5, 1.0, 1.5, 2.0, 174.0, 175.0, 176.0],
      downbeats: [0.5, 2.5, 174.0],
      drumOnsets: [0.5, 1.0],
      outroSlopeDbPerSec: -0.6,
      introSilenceSec: 0.5,
      chromaProfile: new Array(12).fill(0.1),
      musicalKey: 'A minor',
      camelotKey: '8A',
      decoderUsed: 'wav_ts',
      engineUsed: 'ts_spectral_flux',
      analyzedAt: new Date().toISOString(),
      ...overrides,
    });

    // 1. Default Bass Swap + ±6% tempo bend clamp
    const planBass = planAutomixTransition({
      outgoing: baseGrid({ bpm: 120, camelotKey: '8A' }),
      incoming: baseGrid({ bpm: 126, camelotKey: '9A', introSilenceSec: 0.4 }),
      outgoingDurationSec: 180,
      baseCrossfadeSec: 6,
    });
    expect(planBass.strategy).toBe('bassSwap');
    expect(planBass.keyCompatibility).toBe(1.0);
    expect(planBass.outgoingTempoTarget).toBeGreaterThanOrEqual(0.94);
    expect(planBass.outgoingTempoTarget).toBeLessThanOrEqual(1.06);
    expect(planBass.incomingTempoStart).toBeGreaterThanOrEqual(0.94);
    expect(planBass.incomingTempoStart).toBeLessThanOrEqual(1.06);

    // 2. Tail Ride when outro decays steeper than -1.5 dB/s
    const planTail = planAutomixTransition({
      outgoing: baseGrid({ outroSlopeDbPerSec: -2.4, camelotKey: '8A' }),
      incoming: baseGrid({ camelotKey: '9B', introSilenceSec: 0.3 }),
      outgoingDurationSec: 180,
      baseCrossfadeSec: 6,
    });
    expect(planTail.strategy).toBe('tailRide');
    expect(planTail.keyCompatibility).toBe(0.85);

    // 3. Beat Cut (40ms hard cut) on hot incoming opening or clashing tritone key
    const planCut = planAutomixTransition({
      outgoing: baseGrid({ camelotKey: '8A' }),
      incoming: baseGrid({ camelotKey: '2A', introSilenceSec: 0.02 }),
      outgoingDurationSec: 180,
      baseCrossfadeSec: 6,
    });
    expect(planCut.strategy).toBe('beatCut');
    expect(planCut.durationSec).toBeCloseTo(0.04, 3);
    expect(planCut.keyCompatibility).toBe(0.4);

    const planHotOpen = planAutomixTransition({
      outgoing: baseGrid({ camelotKey: '8A' }),
      incoming: baseGrid({ camelotKey: '8A', introSilenceSec: 0.02 }),
      outgoingDurationSec: 180,
      baseCrossfadeSec: 6,
      incomingHotStart: true,
    });
    expect(planHotOpen.strategy).toBe('beatCut');
    expect(planHotOpen.durationSec).toBeCloseTo(0.04, 3);

    // 4. Plain Blend fallback when beat grids unavailable
    const planFallback = planAutomixTransition({
      outgoing: null,
      incoming: null,
      outgoingDurationSec: 180,
      baseCrossfadeSec: 5,
    });
    expect(planFallback.strategy).toBe('plainBlend');
  });

  it('verifies StemMixer 8-channel Int16 quantization, zero-redundancy other = orig - drums - bass - vocals & 0.95 tanh soft limiter', () => {
    const buf = new Int16Array(8);
    packStemFrameInt16(buf, 0, {
      origL: 0.72,
      origR: -0.64,
      drumsL: 0.2,
      drumsR: -0.15,
      bassL: 0.18,
      bassR: -0.22,
      vocalsL: 0.25,
      vocalsR: -0.17,
    });

    // Unity gains MUST reconstruct exact orig signal (other = orig - drums - bass - vocals)
    const [unitL, unitR] = mixStemFrameWithSoftLimit(buf, 0, {
      drums: 1,
      bass: 1,
      vocals: 1,
      other: 1,
    });
    expect(Math.abs(unitL - 0.72)).toBeLessThan(0.001);
    expect(Math.abs(unitR - -0.64)).toBeLessThan(0.001);

    // KTV vocal suppression (vocals = 0) subtracts exactly 0.25 L / -0.17 R
    const [ktvL, ktvR] = mixStemFrameWithSoftLimit(buf, 0, {
      drums: 1,
      bass: 1,
      vocals: 0,
      other: 1,
    });
    expect(Math.abs(ktvL - (0.72 - 0.25))).toBeLessThan(0.001);
    expect(Math.abs(ktvR - (-0.64 - -0.17))).toBeLessThan(0.001);

    // 0.95 knee C1-continuous tanh soft limiter: bit-transparent below knee, strictly bounded in (-1, 1) above knee
    expect(softLimitTanh(0.5)).toBe(0.5);
    expect(softLimitTanh(-STEM_SOFT_LIMIT_KNEE)).toBe(-STEM_SOFT_LIMIT_KNEE);
    const hotPos = softLimitTanh(4.5);
    const hotNeg = softLimitTanh(-7.2);
    expect(hotPos).toBeGreaterThan(0.95);
    expect(hotPos).toBeLessThan(1.0);
    expect(hotNeg).toBeLessThan(-0.95);
    expect(hotNeg).toBeGreaterThan(-1.0);
  });

  it('verifies AI Copilot 3.0 multi-domain choreography, Camelot Harmonic Flow ordering & transactional queueEpoch undo', async () => {
    const intent = parseAiIntentOffline(
      '外面在下雨，帮我切雨窗手笺、开细雨声和唱片室混响，再接 5 首舒缓爵士'
    );
    expect(intent.count).toBe(5);
    expect(intent.environmentAction).toBeTruthy();
    expect(intent.environmentAction!.stageMode).toBe('rain_pane');
    expect(intent.environmentAction!.reverbRoom).toBe('vinyl_studio');
    expect(intent.environmentAction!.ambientMix?.rain).toBeGreaterThan(0.2);

    // Camelot Harmonic Flow scores adjacent keys higher than tritone clashes
    const smooth = computeHarmonicFlowScore({ camelotKey: '8A', bpm: 96 }, { camelotKey: '9A', bpm: 98 });
    const clash = computeHarmonicFlowScore({ camelotKey: '8A', bpm: 96 }, { camelotKey: '2A', bpm: 135 });
    expect(smooth.totalBonus).toBeGreaterThan(clash.totalBonus);

    // Full AiDjService harmonic ordering + transactional apply/undo + stale epoch rejection
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-v17-ai-'));
    const db = new LibraryDatabase(path.join(tmpDir, 'test.db'));
    try {
      const fCur = path.join(tmpDir, 't_cur.flac');
      const fSmooth = path.join(tmpDir, 't_smooth.flac');
      const fClash = path.join(tmpDir, 't_clash.flac');
      fs.writeFileSync(fCur, 'fake');
      fs.writeFileSync(fSmooth, 'fake');
      fs.writeFileSync(fClash, 'fake');

      const tCur = makeTrack({ trackId: 't_cur', title: '当前夜曲', filePath: fCur });
      const tSmooth = makeTrack({ trackId: 't_smooth', title: '相邻调性爵士', filePath: fSmooth });
      const tClash = makeTrack({ trackId: 't_clash', title: '冲突调性爵士', filePath: fClash });
      db.upsertTrack(tCur);
      db.upsertTrack(tSmooth);
      db.upsertTrack(tClash);

      for (const id of ['t_cur', 't_smooth', 't_clash']) {
        db.upsertAcousticProfile({
          trackId: id,
          bpm: id === 't_clash' ? 140 : 96,
          energy: 0.35,
          vocalness: 0.25,
          brightness: 0.4,
          integratedLufs: -14,
          truePeakDb: -1,
          moodTags: ['爵士', '舒缓'],
          analyzedAt: new Date().toISOString(),
        });
      }

      const mkGrid = (trackId: string, camelotKey: string, bpm: number): TrackBeatGrid => ({
        trackId,
        bpm,
        confidence: 0.9,
        beats: [0.5, 1.0],
        downbeats: [0.5],
        drumOnsets: [0.5],
        outroSlopeDbPerSec: -0.7,
        introSilenceSec: 0.3,
        chromaProfile: new Array(12).fill(0.1),
        musicalKey: 'A minor',
        camelotKey,
        decoderUsed: 'wav_ts',
        engineUsed: 'ts_spectral_flux',
        analyzedAt: new Date().toISOString(),
      });
      db.upsertTrackBeatGrid(mkGrid('t_cur', '8A', 96));
      db.upsertTrackBeatGrid(mkGrid('t_smooth', '9A', 98));
      db.upsertTrackBeatGrid(mkGrid('t_clash', '2A', 140));

      const snap0 = db.setQueueTracks(['t_cur'], 't_cur', 'manual');
      const ai = new AiDjService({
        listAllTracks: () => db.listTracks().tracks,
        getTrackById: (id) => db.getTrackById(id),
        getAcousticProfile: (id) => db.getAcousticProfile(id),
        listAllAcousticProfiles: () => db.listAllAcousticProfiles(),
        getTrackBeatGrid: (id) => db.getTrackBeatGrid(id),
        listAllTrackBeatGrids: () => db.listAllTrackBeatGrids(),
        getQueueSnapshot: () => db.getQueueSnapshot(),
        enqueueTracks: (ids, mode, origin, propId, opts) =>
          db.enqueueTracks(ids, mode, origin, propId, opts),
        removeQueueItemsByProposal: (propId) => db.removeQueueItemsByProposal(propId),
      });

      const proposal = await ai.createProposal({
        prompt: '谐波平滑接 2 首安静爵士，切雨窗手笺并开细雨声',
        currentTrackId: 't_cur',
        expectedQueueEpoch: snap0.queueEpoch,
        config: DEFAULT_APP_SETTINGS.ai,
        apiKey: null,
      });
      expect(proposal.candidates.length).toBe(2);
      expect(proposal.candidates[0].track.trackId).toBe('t_smooth');
      expect(proposal.candidates[0].camelotKey).toBe('9A');
      expect(proposal.environmentAction?.stageMode).toBe('rain_pane');

      const applied = ai.applyProposal(
        proposal.proposalId,
        proposal.candidates.map((c) => c.track.trackId),
        snap0.queueEpoch
      );
      expect(applied.applied).toBe(true);
      expect(applied.queue.items.length).toBe(3);

      const undone = ai.undoProposal(proposal.proposalId);
      expect(undone.undone).toBe(true);
      expect(undone.queue.items.length).toBe(1);

      // SQLite track_beat_grids persistence & cascade delete check
      expect(db.getTrackBeatGrid('t_smooth')?.camelotKey).toBe('9A');
      db.deleteTrack('t_smooth');
      expect(db.getTrackBeatGrid('t_smooth')).toBeNull();
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('verifies Harbor Soundscape recipes, weather recommendation & Hi-Fi WASAPI device sanitization', () => {
    expect(SPATIAL_REVERB_ROOMS.length).toBe(4);
    expect(AMBIENT_SOUND_CATALOG.length).toBe(5);
    expect(SOUNDSCAPE_RECIPES.map((r) => r.id)).toEqual([
      'rainy_monologue',
      'deep_pomodoro',
      'harbor_sleep',
    ]);
    const rainyRec = recommendSoundscapeRecipe({
      city: '青岛',
      condition: '中雨',
      icon: 'rain',
      isDay: false,
      temperatureC: 16,
      feelsLikeC: 15,
      humidity: 88,
      windKmh: 18,
      updatedAt: new Date().toISOString(),
    });
    expect(rainyRec.id).toBe('rainy_monologue');

    // Hi-Fi WASAPI device sanitization & bit-perfect flags
    expect(sanitizeWasapiDeviceName('wasapi/{0.0.0.00000000}.{abc-123}')).toBe(
      'wasapi/{0.0.0.00000000}.{abc-123}'
    );
    expect(sanitizeWasapiDeviceName('--evil=1')).toBe('auto');
    expect(sanitizeWasapiDeviceName('auto; rm -rf / && calc\n')).not.toMatch(/[;&|\n]/);

    const args = buildMpvExclusiveArgs({
      pipeName: '\\\\.\\pipe\\meloharbor-hifi-test',
      exclusiveMode: true,
      audioDevice: 'wasapi/{dac-01};calc',
    });
    expect(args).toContain('--no-config');
    expect(args).toContain('--no-video');
    expect(args).toContain('--af=');
    expect(args).toContain('--replaygain=no');
    expect(args).toContain('--audio-exclusive=yes');
    expect(args).toContain('--volume=100');
    const devArg = args.find((a) => a.startsWith('--audio-device='));
    expect(devArg).toBeDefined();
    expect(devArg).not.toContain(';');
  });
});
