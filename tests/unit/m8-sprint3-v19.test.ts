import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import WebSocket from '../../apps/core-service/node_modules/ws/index.js';
import {
  computeVocalProminenceEnvelope,
  detectAudioLyricOffsetFromEnvelope,
  inspectMp4Duration,
  patchMp4Duration,
  type StageLiveStatePayload,
  type StageRemoteCommand,
} from '@meloharbor/shared';
import {
  createKoffiWin32Port,
  evaluateFullscreenOcclusion,
  isBareDesktopClassName,
  loadKoffiSafely,
  resolveWorkerWTarget,
  type DesktopShellWin32Port,
} from '../../apps/desktop/src/wallpaper-win32';
import {
  analyzePvAudioLyricAlignment,
  auditExportedPvSync,
  buildFfmpegVideoExportArgs,
  convertBgraToRgbaInPlace,
  extractSampleAccurateAudioWav,
  probeVideoExportCapabilities,
  resolveExportDimensions,
  runRawPipeFfmpegExport,
} from '../../apps/desktop/src/video-export';
import { PlaybackClock } from '../../apps/renderer/src/audio/playbackClock';
import { resolveLyricTimeline } from '../../apps/renderer/src/stage/modes/stageModeUtils';
import { StageGatewayServer } from '../../apps/core-service/src/stage-server';

function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function buildSyntheticFragmentedMp4(version: 0 | 1): Uint8Array {
  const ftypPayload = new Uint8Array(12);
  ftypPayload.set(Buffer.from('iso5'), 0);
  const ftyp = makeBox('ftyp', ftypPayload);

  // mvhd: version 0 -> timescale@12, duration@16; version 1 -> timescale@20, duration(64)@24
  const mvhdPayload = new Uint8Array(version === 0 ? 100 : 112);
  const mvhdView = new DataView(mvhdPayload.buffer);
  mvhdView.setUint8(0, version);
  if (version === 0) {
    mvhdView.setUint32(12, 1000, false); // timescale = 1000
    mvhdView.setUint32(16, 0, false); // broken 0 duration from MediaRecorder
  } else {
    mvhdView.setUint32(20, 1000, false);
    mvhdView.setUint32(24, 0, false);
    mvhdView.setUint32(28, 0, false);
  }
  const mvhd = makeBox('mvhd', mvhdPayload);

  // tkhd: v0 duration@20; v1 duration(64)@28
  const tkhdPayload = new Uint8Array(version === 0 ? 84 : 96);
  const tkhdView = new DataView(tkhdPayload.buffer);
  tkhdView.setUint8(0, version);
  if (version === 0) {
    tkhdView.setUint32(12, 1, false);
    tkhdView.setUint32(20, 0xffffffff, false); // sentinel unknown duration
  } else {
    tkhdView.setUint32(20, 1, false);
    tkhdView.setUint32(28, 0, false);
    tkhdView.setUint32(32, 0, false);
  }
  const tkhd = makeBox('tkhd', tkhdPayload);

  // mdhd: v0 timescale@12 duration@16; v1 timescale@20 duration(64)@24
  const mdhdPayload = new Uint8Array(version === 0 ? 24 : 36);
  const mdhdView = new DataView(mdhdPayload.buffer);
  mdhdView.setUint8(0, version);
  if (version === 0) {
    mdhdView.setUint32(12, 90000, false);
    mdhdView.setUint32(16, 0, false);
  } else {
    mdhdView.setUint32(20, 90000, false);
    mdhdView.setUint32(24, 0, false);
    mdhdView.setUint32(28, 0, false);
  }
  const mdhd = makeBox('mdhd', mdhdPayload);

  // mvex/mehd
  const mehdPayload = new Uint8Array(version === 0 ? 8 : 12);
  mehdPayload[0] = version;
  const mehd = makeBox('mehd', mehdPayload);
  const mvex = makeBox('mvex', mehd);

  const mdia = makeBox('mdia', mdhd);
  const trak = makeBox('trak', concatBytes(tkhd, mdia));
  const moov = makeBox('moov', concatBytes(mvhd, trak, mvex));
  return concatBytes(ftyp, moov);
}

function writeSyntheticStereoWav(outPath: string, durationSec: number, sampleRate = 44100): void {
  const numSamples = Math.round(durationSec * sampleRate);
  const numChannels = 2;
  const dataBytes = numSamples * numChannels * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * 2, 28);
  buf.writeUInt16LE(numChannels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < numSamples; i++) {
    const s = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000);
    buf.writeInt16LE(s, 44 + i * 4);
    buf.writeInt16LE(s, 44 + i * 4 + 2);
  }
  fs.writeFileSync(outPath, buf);
}

const tempDirs: string[] = [];
function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup lock
    }
  }
});

describe('M8 Sprint 3 (v1.9.0) — T3.1 Wallpaper, T3.2 Dual-Channel Video Export & T3.3 Stage Gateway', () => {
  it('patches ISO BMFF MP4 v0 & v1 duration boxes (mvhd/tkhd/mdhd/mehd) accurately', () => {
    for (const ver of [0, 1] as const) {
      const broken = buildSyntheticFragmentedMp4(ver);
      const before = inspectMp4Duration(broken);
      expect(before.hasMoov).toBe(true);
      expect(before.mvhdDurationTicks).toBe(0);
      expect(before.trackCount).toBe(1);

      const patched = patchMp4Duration(broken, 12.5);
      expect(patched.changed).toBe(true);
      expect(patched.patchedBoxes).toEqual(expect.arrayContaining(['mvhd', 'tkhd', 'mdhd', 'mehd']));
      expect(patched.mvhdDurationSec).toBeCloseTo(12.5, 3);

      const after = inspectMp4Duration(patched.bytes);
      expect(after.mvhdDurationTicks).toBe(12500);
      expect(after.tkhdDurations[0]).toBe(12500);
      expect(after.mdhdDurations[0]).toBe(Math.round(12.5 * 90000));
    }

    // BGRA -> RGBA in-place converter sanity check
    const px = Buffer.from([10, 20, 30, 128, 255, 0, 64, 255]);
    convertBgraToRgbaInPlace(px);
    expect(Array.from(px)).toEqual([30, 20, 10, 128, 64, 0, 255, 255]);

    expect(resolveExportDimensions('16:9', '1080p')).toEqual({ width: 1920, height: 1080 });
    expect(resolveExportDimensions('9:16', '1080p')).toEqual({ width: 1080, height: 1920 });
    expect(resolveExportDimensions('1:1', '1080p')).toEqual({ width: 1080, height: 1080 });
    expect(resolveExportDimensions('16:9', '4k')).toEqual({ width: 3840, height: 2160 });
  });

  it('resolves Win11 24H2 Raised Desktop & Win10 Classic WorkerW without 0x052C loops + occlusion guard', async () => {
    // (a) Win11 24H2 Raised Desktop: child WorkerW already exists inside Progman -> 0 spawn messages!
    let spawnCountA = 0;
    const win11Port: Pick<
      DesktopShellWin32Port,
      'findWindow' | 'findWindowEx' | 'sendSpawnWorkerWMessage'
    > = {
      findWindow: (cls) => (cls === 'Progman' ? 100n : 0n),
      findWindowEx: (parent, after, cls) => {
        if (parent === 100n && cls === 'SHELLDLL_DefView' && after === 0n) return 101n;
        if (parent === 100n && cls === 'WorkerW' && after === 101n) return 102n;
        return 0n;
      },
      sendSpawnWorkerWMessage: () => {
        spawnCountA += 1;
        return true;
      },
    };
    const res11 = await resolveWorkerWTarget(win11Port, { maxRetries: 10, retryDelayMs: 1 });
    expect(res11.architecture).toBe('win11_24h2_raised');
    expect(res11.hwnd).toBe(102n);
    expect(res11.spawnMessageSent).toBe(false);
    expect(spawnCountA).toBe(0);

    // (b) Win10 Classic: WorkerW missing initially -> sends 0x052C EXACTLY ONCE, recovers on poll #3!
    let spawnCountB = 0;
    let pollCounter = 0;
    const win10Port: Pick<
      DesktopShellWin32Port,
      'findWindow' | 'findWindowEx' | 'sendSpawnWorkerWMessage'
    > = {
      findWindow: (cls) => (cls === 'Progman' ? 200n : 0n),
      findWindowEx: (parent, after, cls) => {
        if (parent === 200n && cls === 'SHELLDLL_DefView') return 0n;
        if (parent === 0n && cls === 'WorkerW') {
          if (after === 0n) {
            pollCounter += 1;
            return spawnCountB === 1 && pollCounter >= 3 ? 301n : 0n;
          }
          if (after === 301n) return 302n;
        }
        if (parent === 301n && cls === 'SHELLDLL_DefView') return 305n;
        return 0n;
      },
      sendSpawnWorkerWMessage: () => {
        spawnCountB += 1;
        return true;
      },
    };
    const res10 = await resolveWorkerWTarget(win10Port, { maxRetries: 10, retryDelayMs: 5 });
    expect(res10.architecture).toBe('win10_classic');
    expect(res10.hwnd).toBe(302n);
    expect(res10.spawnMessageSent).toBe(true);
    expect(spawnCountB).toBe(1);

    // (c) Fullscreen occlusion state machine & bare-desktop filter
    const targetRect = { left: 0, top: 0, right: 1920, bottom: 1080 };
    expect(
      evaluateFullscreenOcclusion({
        targetRect,
        fgHwnd: 999n,
        fgRect: { left: 0, top: 0, right: 1920, bottom: 1080 },
        fgClassName: 'UnrealWindow',
        fgVisible: true,
        selfHwnd: 500n,
        workerWHwnd: 302n,
        progmanHwnd: 200n,
      })
    ).toBe(true);
    expect(
      evaluateFullscreenOcclusion({
        targetRect,
        fgHwnd: 998n,
        fgRect: { left: 0, top: 0, right: 1920, bottom: 1080 },
        fgClassName: 'Shell_TrayWnd',
        fgVisible: true,
        selfHwnd: 500n,
        workerWHwnd: 302n,
        progmanHwnd: 200n,
      })
    ).toBe(false);
    expect(
      evaluateFullscreenOcclusion({
        targetRect,
        fgHwnd: 997n,
        fgRect: { left: 100, top: 100, right: 1200, bottom: 800 },
        fgClassName: 'Chrome_WidgetWin_1',
        fgVisible: true,
        selfHwnd: 500n,
        workerWHwnd: 302n,
        progmanHwnd: 200n,
      })
    ).toBe(false);
    expect(isBareDesktopClassName('SysListView32')).toBe(true);
    expect(isBareDesktopClassName('Chrome_WidgetWin_1')).toBe(false);

    // (d) Live Win64 MIT koffi prebuilt loader + real user32.dll FFI port check
    if (process.platform === 'win32') {
      const loaded = loadKoffiSafely();
      expect(loaded.loaded).toBe(true);
      expect(loaded.version).toBeTruthy();

      const { port, loadInfo } = createKoffiWin32Port();
      expect(loadInfo.loaded, `createKoffiWin32Port failed: ${loadInfo.error}`).toBe(true);
      expect(port).not.toBeNull();
      const progman = port!.findWindow('Progman', null);
      if (progman !== 0n) {
        expect(port!.getClassName(progman)).toBe('Progman');
        expect(port!.isWindow(progman)).toBe(true);
      }
      const cursor = port!.getCursorPos();
      expect(cursor === null || (typeof cursor.x === 'number' && typeof cursor.y === 'number')).toBe(true);
    }
  });

  it('probes local FFmpeg 9.0.2 & exports real 1080p MP4 (with audio) + transparent Alpha MOV & WebM verified by ffprobe', async () => {
    const caps = probeVideoExportCapabilities(
      process.platform === 'win32' ? 'D:\\Tools\\ffmpeg\\bin\\ffmpeg.exe' : 'ffmpeg',
      true
    );
    if (process.platform !== 'win32' && !caps.ffmpegAvailable) {
      return;
    }
    expect(caps.ffmpegAvailable).toBe(true);
    expect(caps.hasRawvideo).toBe(true);
    expect(caps.hasH264Nvenc).toBe(true);
    expect(caps.hasHevcNvenc).toBe(true);
    expect(caps.hasProresAlpha).toBe(true);
    expect(caps.hasVp9Alpha).toBe(true);

    const ffprobePath = path.join(path.dirname(caps.ffmpegPath!), 'ffprobe.exe');
    expect(fs.existsSync(ffprobePath)).toBe(true);

    const tmp = makeTmpDir('mh-v19-exp-');
    const wavPath = path.join(tmp, 'tone.wav');
    writeSyntheticStereoWav(wavPath, 0.5);

    // 1) Real 1920x1080 30fps MP4 with audio (try h264_nvenc first; gracefully verify libx264 if headless NVENC unavailable)
    const mp4Path = path.join(tmp, 'test-1080p.mp4');
    const frame1080 = Buffer.alloc(1920 * 1080 * 4);
    for (let i = 0; i < frame1080.length; i += 4) {
      frame1080[i] = 28;
      frame1080[i + 1] = 24;
      frame1080[i + 2] = 18;
      frame1080[i + 3] = 255;
    }

    const nvencSpec = buildFfmpegVideoExportArgs({
      width: 1920,
      height: 1080,
      fps: 30,
      format: 'mp4_nvenc',
      outputPath: mp4Path,
      caps,
      audioFilePath: wavPath,
      durationSec: 0.5,
    });
    expect(nvencSpec.encoderUsed).toBe('h264_nvenc');
    expect(nvencSpec.args.some((a) => a.includes('asetpts=PTS-STARTPTS'))).toBe(true);

    // Automated Audio-to-Lyric Alignment & Closed-Loop Self-Audit verification (pure-TS + real FFmpeg atrim!)
    const synthSr = 16000;
    const synthDur = 24;
    const buildShiftedVocalStereo = (shiftSec: number) => {
      const left = new Float32Array(synthSr * synthDur);
      const right = new Float32Array(synthSr * synthDur);
      const lyricSec = [4.0, 8.2, 12.0, 15.6, 19.4];
      for (const ls of lyricSec) {
        const onset = ls + shiftSec;
        const s0 = Math.max(0, Math.round(onset * synthSr));
        const s1 = Math.min(left.length, Math.round((onset + 1.8) * synthSr));
        for (let i = s0; i < s1; i++) {
          const v = Math.sin((2 * Math.PI * 680 * i) / synthSr) * 0.65;
          left[i] += v;
          right[i] += v; // center-panned vocal
        }
      }
      // Add wide stereo accompaniment bed (L = -R)
      for (let i = 0; i < left.length; i++) {
        const bed = Math.sin((2 * Math.PI * 190 * i) / synthSr) * 0.15;
        left[i] += bed;
        right[i] -= bed;
      }
      return { left, right, lyricSec };
    };

    // Case A: Audio leads lyrics by -900ms -> must detect ~ -900ms and recommend correction
    const leadCase = buildShiftedVocalStereo(-0.9);
    const leadEst = detectAudioLyricOffsetFromEnvelope({
      envelope100Hz: computeVocalProminenceEnvelope({ left: leadCase.left, right: leadCase.right, sampleRate: synthSr }),
      clipStartInEnvSec: 0,
      relativeLineStartsSec: leadCase.lyricSec,
    });
    expect(leadEst.shouldApply).toBe(true);
    expect(Math.abs(leadEst.appliedDeltaMs - -900)).toBeLessThanOrEqual(40);

    // Case B: Audio already aligned at 0ms -> must NOT alter timing
    const alignedCase = buildShiftedVocalStereo(0);
    const alignedEst = detectAudioLyricOffsetFromEnvelope({
      envelope100Hz: computeVocalProminenceEnvelope({ left: alignedCase.left, right: alignedCase.right, sampleRate: synthSr }),
      clipStartInEnvSec: 0,
      relativeLineStartsSec: alignedCase.lyricSec,
    });
    expect(alignedEst.shouldApply).toBe(false);
    expect(alignedEst.appliedDeltaMs).toBe(0);

    // Case C: Real FFmpeg sample-accurate atrim + pre-export analyze + post-export audit
    const vocalWav = path.join(tmp, 'shifted-vocal.wav');
    {
      const numSamples = leadCase.left.length;
      const buf = Buffer.alloc(44 + numSamples * 4);
      buf.write('RIFF', 0);
      buf.writeUInt32LE(36 + numSamples * 4, 4);
      buf.write('WAVE', 8);
      buf.write('fmt ', 12);
      buf.writeUInt32LE(16, 16);
      buf.writeUInt16LE(1, 20);
      buf.writeUInt16LE(2, 22);
      buf.writeUInt32LE(synthSr, 24);
      buf.writeUInt32LE(synthSr * 4, 28);
      buf.writeUInt16LE(4, 32);
      buf.writeUInt16LE(16, 34);
      buf.write('data', 36);
      buf.writeUInt32LE(numSamples * 4, 40);
      for (let i = 0; i < numSamples; i++) {
        buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(leadCase.left[i] * 30000))), 44 + i * 4);
        buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(leadCase.right[i] * 30000))), 44 + i * 4 + 2);
      }
      fs.writeFileSync(vocalWav, buf);
    }
    const preAudit = await analyzePvAudioLyricAlignment({
      ffmpegPath: caps.ffmpegPath!,
      audioSource: vocalWav,
      startSec: 3.5,
      durationSec: 18,
      lineStartsSec: leadCase.lyricSec,
    });
    expect(preAudit?.shouldApply).toBe(true);
    expect(Math.abs((preAudit?.appliedDeltaMs ?? 0) - -900)).toBeLessThanOrEqual(40);

    const correctedWav = path.join(tmp, 'corrected-slice.wav');
    const sliceRes = await extractSampleAccurateAudioWav({
      ffmpegPath: caps.ffmpegPath!,
      audioSource: vocalWav,
      startSec: 3.5 + (preAudit?.appliedDeltaMs ?? 0) / 1000,
      durationSec: 18,
      outWavPath: correctedWav,
    });
    expect(sliceRes.ok).toBe(true);
    const postAudit = await auditExportedPvSync({
      ffmpegPath: caps.ffmpegPath!,
      outputPath: correctedWav,
      relativeLineStartsSec: leadCase.lyricSec.map((s) => s - 3.5),
    });
    expect(postAudit?.shouldApply).toBe(false);
    expect(Math.abs(postAudit?.detectedDeltaMs ?? 999)).toBeLessThanOrEqual(60);

    // Deterministic A/V sync regression check: video_export MUST follow PlaybackClock + offsetMs, NEVER wall-clock simElapsedSec!
    const deterministicClock = new PlaybackClock();
    const overrideLyrics = {
      format: 'lrc' as const,
      offsetMs: 500,
      lines: [
        { startMs: 10000, endMs: 14000, text: '第一句' },
        { startMs: 14000, endMs: 18000, text: '第二句' },
      ],
    };
    deterministicClock.update(10.6, 60, false); // effectiveMs = 10600 - 500 = 10100 -> line 0
    const tl0 = resolveLyricTimeline({
      lyrics: null,
      overrideLyrics,
      clock: deterministicClock,
      globalOffsetMs: 0,
      trackOffsetMs: 0,
      simElapsedSec: 0.1, // intentionally huge mismatch vs clock!
      surface: 'video_export',
    });
    expect(tl0.activeIdx).toBe(0);
    deterministicClock.update(14.7, 60, false); // effectiveMs = 14700 - 500 = 14200 -> line 1
    const tl1 = resolveLyricTimeline({
      lyrics: null,
      overrideLyrics,
      clock: deterministicClock,
      globalOffsetMs: 0,
      trackOffsetMs: 0,
      simElapsedSec: 0.1,
      surface: 'video_export',
    });
    expect(tl1.activeIdx).toBe(1);

    let mp4Run = await runRawPipeFfmpegExport({
      ffmpegPath: caps.ffmpegPath!,
      args: nvencSpec.args,
      totalFrames: 15,
      produceFrameRgba: async () => frame1080,
    });
    let usedEncoder = nvencSpec.encoderUsed;
    if (!mp4Run.ok) {
      const cpuSpec = buildFfmpegVideoExportArgs({
        width: 1920,
        height: 1080,
        fps: 30,
        format: 'mp4_nvenc',
        outputPath: mp4Path,
        caps,
        audioFilePath: wavPath,
        durationSec: 0.5,
        forceCpuH264: true,
      });
      usedEncoder = cpuSpec.encoderUsed;
      mp4Run = await runRawPipeFfmpegExport({
        ffmpegPath: caps.ffmpegPath!,
        args: cpuSpec.args,
        totalFrames: 15,
        produceFrameRgba: async () => frame1080,
      });
    }
    expect(mp4Run.ok, `MP4 export failed (${usedEncoder}): ${mp4Run.stderr}`).toBe(true);
    expect(fs.statSync(mp4Path).size).toBeGreaterThan(2048);

    const probeMp4 = JSON.parse(
      spawnSync(
        ffprobePath,
        ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-show_format', mp4Path],
        { encoding: 'utf8', windowsHide: true }
      ).stdout
    ) as {
      streams: Array<{ codec_type: string; width?: number; height?: number; r_frame_rate?: string; pix_fmt?: string }>;
      format: { duration?: string };
    };
    const vStream = probeMp4.streams.find((s) => s.codec_type === 'video');
    const aStream = probeMp4.streams.find((s) => s.codec_type === 'audio');
    expect(vStream?.width).toBe(1920);
    expect(vStream?.height).toBe(1080);
    expect(vStream?.r_frame_rate).toBe('30/1');
    expect(aStream).toBeTruthy();
    expect(Number(probeMp4.format.duration)).toBeGreaterThanOrEqual(0.45);
    console.log(
      `[T3.2 VERIFIED] 1080p MP4 encoder=${usedEncoder} size=${fs.statSync(mp4Path).size}B dur=${probeMp4.format.duration}s fps=${vStream?.r_frame_rate} audio=yes`
    );

    // 1b) Default silent MP4 (includeAudio=false -> -an, zero audio streams!)
    const silentMp4Path = path.join(tmp, 'test-silent.mp4');
    const silentSpec = buildFfmpegVideoExportArgs({
      width: 320,
      height: 180,
      fps: 30,
      format: 'mp4_nvenc',
      outputPath: silentMp4Path,
      caps,
      audioFilePath: null,
      durationSec: 0.33,
      forceCpuH264: true,
    });
    expect(silentSpec.args).toContain('-an');
    const silentFrame = Buffer.alloc(320 * 180 * 4, 40);
    const silentRun = await runRawPipeFfmpegExport({
      ffmpegPath: caps.ffmpegPath!,
      args: silentSpec.args,
      totalFrames: 10,
      produceFrameRgba: async () => silentFrame,
    });
    expect(silentRun.ok, `Silent MP4 export failed: ${silentRun.stderr}`).toBe(true);
    const probeSilent = JSON.parse(
      spawnSync(ffprobePath, ['-v', 'quiet', '-print_format', 'json', '-show_streams', silentMp4Path], {
        encoding: 'utf8',
        windowsHide: true,
      }).stdout
    ) as { streams: Array<{ codec_type: string }> };
    expect(probeSilent.streams.some((s) => s.codec_type === 'video')).toBe(true);
    expect(probeSilent.streams.some((s) => s.codec_type === 'audio')).toBe(false);

    // 2) Real Transparent Alpha MOV (ProRes 4444 yuva444p10le)
    const movPath = path.join(tmp, 'test-alpha.mov');
    const alphaFrame = Buffer.alloc(320 * 180 * 4, 0);
    // Semi-transparent golden center rectangle (alpha = 180), fully transparent border (alpha = 0)
    for (let y = 40; y < 140; y++) {
      for (let x = 60; x < 260; x++) {
        const idx = (y * 320 + x) * 4;
        alphaFrame[idx] = 230;
        alphaFrame[idx + 1] = 195;
        alphaFrame[idx + 2] = 122;
        alphaFrame[idx + 3] = 180;
      }
    }
    const movSpec = buildFfmpegVideoExportArgs({
      width: 320,
      height: 180,
      fps: 30,
      format: 'mov_alpha',
      outputPath: movPath,
      caps,
    });
    const movRun = await runRawPipeFfmpegExport({
      ffmpegPath: caps.ffmpegPath!,
      args: movSpec.args,
      totalFrames: 10,
      produceFrameRgba: async () => alphaFrame,
    });
    expect(movRun.ok, `Alpha MOV failed: ${movRun.stderr}`).toBe(true);
    const probeMov = JSON.parse(
      spawnSync(ffprobePath, ['-v', 'quiet', '-print_format', 'json', '-show_streams', movPath], {
        encoding: 'utf8',
        windowsHide: true,
      }).stdout
    ) as { streams: Array<{ codec_name?: string; pix_fmt?: string; width?: number; height?: number }> };
    expect(probeMov.streams[0]?.codec_name).toBe('prores');
    expect(probeMov.streams[0]?.pix_fmt).toMatch(/^yuva444p/i);
    console.log(
      `[T3.2 VERIFIED] Alpha MOV codec=${probeMov.streams[0]?.codec_name} pix_fmt=${probeMov.streams[0]?.pix_fmt} size=${fs.statSync(movPath).size}B`
    );

    // 3) Real Transparent Alpha WebM (VP9 yuva420p)
    const webmPath = path.join(tmp, 'test-alpha.webm');
    const webmSpec = buildFfmpegVideoExportArgs({
      width: 320,
      height: 180,
      fps: 30,
      format: 'webm_alpha',
      outputPath: webmPath,
      caps,
    });
    const webmRun = await runRawPipeFfmpegExport({
      ffmpegPath: caps.ffmpegPath!,
      args: webmSpec.args,
      totalFrames: 10,
      produceFrameRgba: async () => alphaFrame,
    });
    expect(webmRun.ok, `Alpha WebM failed: ${webmRun.stderr}`).toBe(true);
    const probeWebm = JSON.parse(
      spawnSync(ffprobePath, ['-v', 'quiet', '-print_format', 'json', '-show_streams', webmPath], {
        encoding: 'utf8',
        windowsHide: true,
      }).stdout
    ) as {
      streams: Array<{
        codec_name?: string;
        pix_fmt?: string;
        tags?: Record<string, string>;
      }>;
    };
    expect(probeWebm.streams[0]?.codec_name).toBe('vp9');
    const hasAlphaWebm =
      /yuva420p/i.test(probeWebm.streams[0]?.pix_fmt || '') ||
      probeWebm.streams[0]?.tags?.alpha_mode === '1';
    expect(hasAlphaWebm).toBe(true);
    console.log(
      `[T3.2 VERIFIED] Alpha WebM codec=${probeWebm.streams[0]?.codec_name} pix_fmt=${probeWebm.streams[0]?.pix_fmt} alpha_mode=${probeWebm.streams[0]?.tags?.alpha_mode} size=${fs.statSync(webmPath).size}B`
    );
  }, 60_000);

  it('enforces StageGatewayServer pairing code auth, 16KB body cap, rate limit, QR generation & WS loopback', async () => {
    const received: StageRemoteCommand[] = [];
    const srv = new StageGatewayServer({
      onCommand: (cmd) => received.push(cmd),
      rateLimitMax: 12,
      rateWindowMs: 10_000,
    });

    try {
      const st = await srv.configure({
        enabled: true,
        port: 0,
        allowLanRemote: false,
        autoEcoOnObsConnect: true,
      });
      expect(st.running).toBe(true);
      expect(st.bindHost).toBe('127.0.0.1');
      expect(st.pairingCode).toMatch(/^\d{6}$/);
      expect(st.qrDataUrl).toMatch(/^data:image\/png;base64,/);

      const base = `http://127.0.0.1:${st.port}`;

      // Unauthenticated OBS request MUST be rejected with 401 EVEN on loopback!
      const unauthObsRes = await fetch(`${base}/obs?transparent=1&card=1`);
      expect(unauthObsRes.status).toBe(401);

      // Authenticated OBS (with obsToken embedded in obsTransparentUrl) & Remote routes return 200 HTML
      expect(st.obsToken && st.obsToken.length >= 32).toBe(true);
      expect(st.obsTransparentUrl).toContain(`token=${st.obsToken}`);
      const obsRes = await fetch(st.obsTransparentUrl);
      expect(obsRes.status).toBe(200);
      expect(await obsRes.text()).toContain('OBS 透明舞台源');

      const remRes = await fetch(`${base}/remote`);
      expect(remRes.status).toBe(200);

      // Unauthenticated command -> 401
      const unauth = await fetch(`${base}/api/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'playback:toggle' }),
      });
      expect(unauth.status).toBe(401);

      // Invalid pairing code -> 401
      const badPair = await fetch(`${base}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: '000000' === st.pairingCode ? '111111' : '000000' }),
      });
      expect(badPair.status).toBe(401);

      // Valid pairing code -> issues Bearer token
      const pairRes = await fetch(`${base}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: st.pairingCode }),
      });
      expect(pairRes.status).toBe(200);
      const { token } = (await pairRes.json()) as { token: string };
      expect(token.length).toBeGreaterThanOrEqual(32);

      // Oversized payload (> 16KB) -> 413
      const bigBody = JSON.stringify({ type: 'ai:prompt', prompt: 'x'.repeat(20 * 1024) });
      const bigRes = await fetch(`${base}/api/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: bigBody,
      });
      expect(bigRes.status).toBe(413);

      // Authenticated HTTP command loopback (AI Copilot 3.0 prompt!)
      const okCmd = await fetch(`${base}/api/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ type: 'ai:prompt', prompt: '切雨窗模式来两首夜色爵士' }),
      });
      expect(okCmd.status).toBe(200);
      expect(received[0]).toEqual({ type: 'ai:prompt', prompt: '切雨窗模式来两首夜色爵士' });

      // Unauthorized OBS & remote WebSockets close with 4401 (no loopback bypass!)
      const rejectedObsCode = await new Promise<number>((resolve) => {
        const badObsWs = new WebSocket(`ws://127.0.0.1:${st.port}/ws?role=obs&token=wrong`);
        badObsWs.on('close', (code) => resolve(code));
      });
      expect(rejectedObsCode).toBe(4401);

      const rejectedCode = await new Promise<number>((resolve) => {
        const badWs = new WebSocket(`ws://127.0.0.1:${st.port}/ws?role=remote&token=wrong`);
        badWs.on('close', (code) => resolve(code));
      });
      expect(rejectedCode).toBe(4401);

      // Authorized OBS & Remote WebSocket receive live state broadcasts + remote sends command
      const obsWs = new WebSocket(
        `ws://127.0.0.1:${st.port}/ws?role=obs&token=${encodeURIComponent(st.obsToken!)}`
      );
      const remoteWs = new WebSocket(
        `ws://127.0.0.1:${st.port}/ws?role=remote&token=${encodeURIComponent(token)}`
      );
      await Promise.all([
        new Promise<void>((r) =>
          obsWs.on('message', (d) => {
            if (d.toString('utf8').includes('"auth_ok"')) r();
          })
        ),
        new Promise<void>((r) =>
          remoteWs.on('message', (d) => {
            if (d.toString('utf8').includes('"auth_ok"')) r();
          })
        ),
      ]);
      expect(srv.getStatus().obsClientCount).toBe(1);
      expect(srv.getStatus().remoteClientCount).toBe(1);

      const livePayload: StageLiveStatePayload = {
        trackId: 't_1',
        title: '灯塔来信',
        artist: '音栈',
        album: '星港',
        coverUrl: null,
        playing: true,
        positionSec: 12.5,
        durationSec: 210,
        volume: 0.78,
        stageMode: 'rain_pane',
        scene: 'startide',
        themeAccent: '#e6c37a',
        lyricText: '海风吹过雨窗手笺',
        nextLyricText: '远方灯塔亮起微光',
        translationText: '',
        isChorusActive: true,
        ktvActive: false,
        reverbRoom: 'vinyl_studio',
        wallpaperActive: false,
        activeRecipe: 'rainy_monologue',
      };

      const obsMsgPromise = new Promise<string>((r) => {
        obsWs.on('message', (d) => {
          const text = d.toString('utf8');
          if (text.includes('"state"')) r(text);
        });
      });
      srv.publishState(livePayload);
      const parsedObs = JSON.parse(await obsMsgPromise) as { type: string; payload: StageLiveStatePayload };
      expect(parsedObs.type).toBe('state');
      expect(parsedObs.payload.lyricText).toBe('海风吹过雨窗手笺');

      const ackPromise = new Promise<string>((r) => {
        remoteWs.on('message', (d) => {
          const text = d.toString('utf8');
          if (text.includes('"ack"')) r(text);
        });
      });
      remoteWs.send(JSON.stringify({ type: 'stage:setMode', stageMode: 'orbit_ring' }));
      expect(JSON.parse(await ackPromise)).toEqual({ type: 'ack', accepted: 'stage:setMode' });
      expect(received[1]).toEqual({ type: 'stage:setMode', stageMode: 'orbit_ring' });

      obsWs.close();
      remoteWs.close();

      // Rotate code invalidates old Bearer token
      const rotated = await srv.rotateCode();
      expect(rotated.authToken).not.toBe(token);
      const stale = await fetch(`${base}/api/state`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(stale.status).toBe(401);

      // Rate limiting -> burst triggers 429
      let got429 = false;
      for (let i = 0; i < 16; i++) {
        const r = await fetch(`${base}/api/state`, {
          headers: { Authorization: `Bearer ${rotated.authToken}` },
        });
        if (r.status === 429) {
          got429 = true;
          break;
        }
      }
      expect(got429).toBe(true);
    } finally {
      await srv.stop();
    }
  });
});
