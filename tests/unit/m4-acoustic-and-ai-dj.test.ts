import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LibraryDatabase } from '@meloharbor/library';
import { analyzePcmChannels, decodeWavFile } from '@meloharbor/audio-analysis';
import { AiDjService, parseAiIntentOffline } from '@meloharbor/ai-dj';
import { DEFAULT_APP_SETTINGS } from '@meloharbor/shared';
import { writeSyntheticWavFile } from '../helpers/synthetic-wav.js';

function synthTone(
  sampleRate: number,
  seconds: number,
  amp: number,
  mode: 'ambient_instrumental' | 'centered_vocal'
): { left: Float32Array; right: Float32Array } {
  const n = Math.floor(sampleRate * seconds);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    if (mode === 'ambient_instrumental') {
      // Wide stereo low/high ambient pad with minimal center vocal band modulation
      left[i] = amp * (0.65 * Math.sin(2 * Math.PI * 110 * t) + 0.35 * Math.sin(2 * Math.PI * 5200 * t));
      right[i] =
        amp * (0.65 * Math.cos(2 * Math.PI * 110.3 * t) - 0.35 * Math.sin(2 * Math.PI * 5200 * t));
    } else {
      // Strong stereo-centered 700Hz+1400Hz formant harmonics with 5Hz syllabic amplitude modulation
      const syllabic = 0.5 + 0.5 * Math.sin(2 * Math.PI * 5.0 * t);
      const voice =
        amp *
        syllabic *
        (0.6 * Math.sin(2 * Math.PI * 720 * t) + 0.4 * Math.sin(2 * Math.PI * 1440 * t));
      left[i] = voice;
      right[i] = voice;
    }
  }
  return { left, right };
}

describe('M4: Acoustic DSP (LUFS / Vocalness), Offline Intent, Playability Gate & queueEpoch Lock', () => {
  it('accurately measures EBU R128 loudness delta (~12 LU) and discriminates instrumental vs vocal waveforms', () => {
    const sr = 44100;
    const quiet = synthTone(sr, 3, 0.1, 'ambient_instrumental');
    const loud = synthTone(sr, 3, 0.4, 'ambient_instrumental'); // +12.04 dB amplitude
    const vocal = synthTone(sr, 3, 0.3, 'centered_vocal');

    const pQuiet = analyzePcmChannels('t_quiet', quiet.left, quiet.right, sr);
    const pLoud = analyzePcmChannels('t_loud', loud.left, loud.right, sr);
    const pVocal = analyzePcmChannels('t_vocal', vocal.left, vocal.right, sr);

    // 4x linear amplitude == +12.04 dB -> LUFS delta must be ~12 LU
    expect(pLoud.integratedLufs - pQuiet.integratedLufs).toBeGreaterThan(11.0);
    expect(pLoud.integratedLufs - pQuiet.integratedLufs).toBeLessThan(13.0);

    // Centered syllabic mid-band signal must score significantly higher Vocalness than wide ambient instrumental
    expect(pVocal.vocalness).toBeGreaterThan(pQuiet.vocalness + 0.25);

    // Also decode and analyze a real 16-bit stereo PCM WAV file written on disk
    const wavTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-m4-wav-'));
    try {
      const realWavPath = writeSyntheticWavFile(path.join(wavTmp, 'wide-instrumental.wav'), {
        durationSec: 4.0,
        baseFreqHz: 185,
        wideStereo: true,
      });
      const realPcm = decodeWavFile(realWavPath);
      expect(realPcm).not.toBeNull();
      const realProfile = analyzePcmChannels('test_instrumental', realPcm!.left, realPcm!.right, realPcm!.sampleRate, {
        title: '港湾夜曲',
        artist: 'Aurune 测试器乐',
      });
      expect(realProfile.vocalness).toBeLessThan(0.35);
      expect(realProfile.bpm).toBeGreaterThanOrEqual(60);
      expect(realProfile.bpm).toBeLessThanOrEqual(180);
    } finally {
      fs.rmSync(wavTmp, { recursive: true, force: true });
    }
  });

  it('parses Chinese offline intents for single-next and multi-track journey curves', () => {
    const single = parseAiIntentOffline('等这首播完，接一首人声少一点的', {
      trackId: 'cur',
      integratedLufs: -13,
      truePeakDb: -1,
      bpm: 105,
      energy: 0.65,
      vocalness: 0.78,
      brightness: 0.55,
      moodTags: [],
      analyzedAt: '',
    });
    expect(single.kind).toBe('single_next');
    expect(single.targetVocalness).toBeLessThan(0.5);

    const journey = parseAiIntentOffline('接下来半小时逐步过渡到纯音乐，排 6 首');
    expect(journey.kind).toBe('journey');
    expect(journey.count).toBe(6);
    expect(journey.durationMinutes).toBe(30);
    expect(journey.curve).toBe('instrumental_fade');
    expect(journey.targetVocalness).toBeLessThan(0.2);
    expect(journey.searchQuery).toBeUndefined();

    // Explicit song request parses searchQuery cleanly while pure mood prompts stay acoustic
    const songReq = parseAiIntentOffline('给我放一首春娇与志明');
    expect(songReq.kind).toBe('single_next');
    expect(songReq.searchQuery).toBe('春娇与志明');

    const moodPrompt = parseAiIntentOffline('来一首深夜安静治愈的本地无损');
    expect(moodPrompt.searchQuery).toBeUndefined();
    expect(moodPrompt.preferLossless).toBe(true);
  });

  it('enforces mandatory Playability Gate (zero hallucinations/trials) and queueEpoch transactional undo lock', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-m4-ai-'));
    try {
      const db = new LibraryDatabase(path.join(tmpDir, 'ai.db'));
      const demoWav = writeSyntheticWavFile(path.join(tmpDir, 'vocal-track.wav'), { durationSec: 0.5, baseFreqHz: 220 });
      const demoWav2 = writeSyntheticWavFile(path.join(tmpDir, 'inst-1.wav'), { durationSec: 0.5, baseFreqHz: 260 });
      const demoWav3 = writeSyntheticWavFile(path.join(tmpDir, 'inst-2.wav'), { durationSec: 0.5, baseFreqHz: 310 });

      // Seed library with: current vocal song, 2 real playable low-vocal local tracks, 1 trial_only online track, 1 vip_required track, 1 missing local track
      db.upsertTrack({
        trackId: 'cur_vocal',
        source: 'local',
        nativeId: demoWav,
        filePath: demoWav,
        contentFingerprint: 'fp0',
        title: '热歌人声主唱',
        artist: '流行歌手',
        album: '流行专辑',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 200_000,
        audioSpec: { codec: 'WAV', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
      });
      db.upsertAcousticProfile({
        trackId: 'cur_vocal',
        integratedLufs: -11,
        truePeakDb: -0.5,
        bpm: 118,
        energy: 0.75,
        vocalness: 0.85,
        brightness: 0.65,
        moodTags: ['人声突出'],
        analyzedAt: new Date().toISOString(),
      });

      db.upsertTrack({
        trackId: 'cand_inst_1',
        source: 'local',
        nativeId: demoWav2,
        filePath: demoWav2,
        contentFingerprint: 'fp1',
        title: '薄暮航线',
        artist: 'MeloHarbor 原创器乐',
        album: '港湾集',
        discNumber: 1,
        trackNumber: 2,
        durationMs: 180_000,
        audioSpec: { codec: 'WAV', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: true,
      });
      db.upsertAcousticProfile({
        trackId: 'cand_inst_1',
        integratedLufs: -16,
        truePeakDb: -1.5,
        bpm: 76,
        energy: 0.28,
        vocalness: 0.12,
        brightness: 0.42,
        moodTags: ['纯器乐', '静谧治愈'],
        analyzedAt: new Date().toISOString(),
      });

      db.upsertTrack({
        trackId: 'cand_inst_2',
        source: 'local',
        nativeId: demoWav3,
        filePath: demoWav3,
        contentFingerprint: 'fp2',
        title: '山涧回声',
        artist: 'MeloHarbor 原创器乐',
        album: '港湾集',
        discNumber: 1,
        trackNumber: 3,
        durationMs: 195_000,
        audioSpec: { codec: 'WAV', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
      });
      db.upsertAcousticProfile({
        trackId: 'cand_inst_2',
        integratedLufs: -15.5,
        truePeakDb: -1.2,
        bpm: 82,
        energy: 0.34,
        vocalness: 0.18,
        brightness: 0.48,
        moodTags: ['纯器乐'],
        analyzedAt: new Date().toISOString(),
      });

      // Blocked tracks that Playability Gate MUST reject even if acoustic score looks perfect!
      db.upsertTrack({
        trackId: 'blocked_trial',
        source: 'netease',
        nativeId: '99901',
        filePath: null,
        contentFingerprint: null,
        title: '完美纯音乐但仅试听30秒',
        artist: '在线歌手',
        album: 'VIP专辑',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 210_000,
        audioSpec: { codec: 'MP3', lossless: false },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'trial_only',
        isFavorite: false,
      });
      db.upsertAcousticProfile({
        trackId: 'blocked_trial',
        integratedLufs: -16,
        truePeakDb: -1,
        bpm: 75,
        energy: 0.25,
        vocalness: 0.05,
        brightness: 0.4,
        moodTags: ['纯器乐'],
        analyzedAt: new Date().toISOString(),
      });

      db.upsertTrack({
        trackId: 'blocked_missing',
        source: 'local',
        nativeId: 'Z:\\Missing\\gone.flac',
        filePath: 'Z:\\Missing\\gone.flac',
        contentFingerprint: 'fp_gone',
        title: '缺失本地文件',
        artist: '本地',
        album: '本地',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 180_000,
        audioSpec: { codec: 'FLAC', lossless: true },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable', // Even if DB flag stale, disk check rejects!
        isFavorite: false,
      });

      const queue0 = db.setQueueTracks(['cur_vocal'], 'cur_vocal', 'manual');

      const ai = new AiDjService({
        listAllTracks: () => db.listTracks().tracks,
        getTrackById: (id) => db.getTrackById(id),
        getAcousticProfile: (id) => db.getAcousticProfile(id),
        listAllAcousticProfiles: () => db.listAllAcousticProfiles(),
        getQueueSnapshot: () => db.getQueueSnapshot(),
        enqueueTracks: (ids, mode, origin, propId, opts) =>
          db.enqueueTracks(ids, mode, origin, propId, opts),
        removeQueueItemsByProposal: (propId) => db.removeQueueItemsByProposal(propId),
      });

      const proposal = await ai.createProposal({
        prompt: '等这首播完，接一首人声少一点的',
        currentTrackId: 'cur_vocal',
        expectedQueueEpoch: queue0.queueEpoch,
        config: DEFAULT_APP_SETTINGS.ai,
        apiKey: null,
      });

      // Verify Playability Gate rejected blocked_trial, blocked_missing, and current track
      const ids = proposal.candidates.map((c) => c.track.trackId);
      expect(ids).toContain('cand_inst_1');
      expect(ids).toContain('cand_inst_2');
      expect(ids).not.toContain('blocked_trial');
      expect(ids).not.toContain('blocked_missing');
      expect(ids).not.toContain('cur_vocal');
      expect(proposal.candidates[0].playabilityVerified).toBe(true);
      expect(proposal.candidates[0].reason.length).toBeGreaterThan(5);

      // Test queueEpoch lock: simulate manual user queue change BEFORE applying proposal
      const manualQueue = db.setQueueTracks(['cand_inst_2'], 'cand_inst_2', 'manual');
      expect(manualQueue.queueEpoch).toBeGreaterThan(proposal.queueEpoch);

      const staleAttempt = ai.applyProposal(
        proposal.proposalId,
        ['cand_inst_1'],
        proposal.queueEpoch
      );
      expect(staleAttempt.applied).toBe(false);
      expect(db.getQueueSnapshot().items.map((i) => i.trackId)).toEqual(['cand_inst_2']);

      // Fresh proposal at current queueEpoch applies cleanly AND Undo removes it cleanly
      const freshProp = await ai.createProposal({
        prompt: '接一首纯音乐',
        currentTrackId: 'cand_inst_2',
        expectedQueueEpoch: manualQueue.queueEpoch,
        config: DEFAULT_APP_SETTINGS.ai,
        apiKey: null,
      });
      const applied = ai.applyProposal(
        freshProp.proposalId,
        ['cand_inst_1'],
        manualQueue.queueEpoch
      );
      expect(applied.applied).toBe(true);
      expect(applied.queue.items.map((i) => i.trackId)).toEqual(['cand_inst_2', 'cand_inst_1']);

      const undone = ai.undoProposal(freshProp.proposalId);
      expect(undone.undone).toBe(true);
      expect(undone.queue.items.map((i) => i.trackId)).toEqual(['cand_inst_2']);

      // Explicit online song request ("给我放一首春娇与志明") searches synced/online platforms & admits authorized VIP tracks while rejecting trial_only!
      const onlineSearchCalls: string[] = [];
      const aiOnline = new AiDjService({
        listAllTracks: () => db.listTracks().tracks,
        getTrackById: (id) => db.getTrackById(id),
        getAcousticProfile: (id) => db.getAcousticProfile(id),
        listAllAcousticProfiles: () => db.listAllAcousticProfiles(),
        getQueueSnapshot: () => db.getQueueSnapshot(),
        enqueueTracks: (ids, mode, origin, propId, opts) =>
          db.enqueueTracks(ids, mode, origin, propId, opts),
        removeQueueItemsByProposal: (propId) => db.removeQueueItemsByProposal(propId),
        getAuthorizedProviders: async () => ['kugou', 'netease'],
        searchOnlineTracks: async (q) => {
          onlineSearchCalls.push(q);
          return [
            {
              trackId: 'kugou:cjyzm',
              source: 'kugou',
              nativeId: 'cjyzm',
              filePath: null,
              contentFingerprint: null,
              dedupeKey: '春娇与志明|街道办gdc|70',
              title: '春娇与志明',
              artist: '街道办GDC / 欧阳耀莹',
              album: '春娇与志明',
              discNumber: 1,
              trackNumber: 1,
              durationMs: 211_000,
              audioSpec: { codec: 'FLAC', lossless: true },
              coverCacheKey: null,
              lyricRef: null,
              playability: 'vip_required',
              isFavorite: false,
              addedAt: new Date().toISOString(),
            },
            {
              trackId: 'netease:cjyzm_trial',
              source: 'netease',
              nativeId: 'cjyzm_trial',
              filePath: null,
              contentFingerprint: null,
              dedupeKey: '春娇与志明试听|未知|10',
              title: '春娇与志明 (试听版)',
              artist: '试听歌手',
              album: '试听',
              discNumber: 1,
              trackNumber: 1,
              durationMs: 30_000,
              audioSpec: { codec: 'MP3', lossless: false },
              coverCacheKey: null,
              lyricRef: null,
              playability: 'trial_only',
              isFavorite: false,
              addedAt: new Date().toISOString(),
            },
          ];
        },
      });

      const songProp = await aiOnline.createProposal({
        prompt: '给我放一首春娇与志明',
        currentTrackId: 'cand_inst_2',
        expectedQueueEpoch: manualQueue.queueEpoch,
        config: DEFAULT_APP_SETTINGS.ai,
        apiKey: null,
      });
      expect(onlineSearchCalls).toEqual(['春娇与志明']);
      expect(songProp.candidates[0].track.trackId).toBe('kugou:cjyzm');
      expect(songProp.candidates[0].sourceBadge).toBe('酷狗音乐');
      expect(songProp.candidates[0].reason).toContain('精准匹配「春娇与志明」');
      expect(songProp.candidates.map((c) => c.track.trackId)).not.toContain('netease:cjyzm_trial');

      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
