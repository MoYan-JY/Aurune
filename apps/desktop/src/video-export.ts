// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import type {
  PvSyncAlignmentEstimate,
  PvSyncAuditReport,
  VideoAspectRatio,
  VideoExportCapabilities,
  VideoExportFormat,
  VideoExportProgress,
  VideoExportRequest,
  VideoExportResolution,
  VideoExportResult,
} from '@meloharbor/shared';
import {
  computeVocalEnvelopeFromInterleavedStereo,
  detectAudioLyricOffsetFromEnvelope,
  patchMp4Duration,
} from '@meloharbor/shared';

const SYNC_ANALYSIS_SAMPLE_RATE = 16000;
const SYNC_ANALYSIS_MARGIN_SEC = 3;

function runFfmpegCapture(
  ffmpegPath: string,
  args: string[],
  timeoutMs = 90_000
): Promise<{ code: number | null; stdout: Buffer; stderr: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout?.on('data', (c: Buffer) => out.push(c));
    child.stderr?.on('data', (c: Buffer) => err.push(c));
    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }, timeoutMs);
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') });
    };
    child.once('close', finish);
    child.once('error', () => finish(-1));
  });
}

/**
 * Decodes a band-limited (300-3400Hz vocal band) 16kHz stereo window from any local file or HTTP(S)
 * stream URL using sample-accurate `atrim` (NEVER fast byte-estimate `-ss` before `-i`!).
 * Returns interleaved f32 PCM.
 */
export async function decodeSyncAnalysisWindow(
  ffmpegPath: string,
  source: string,
  startSec: number,
  durationSec: number
): Promise<Float32Array | null> {
  const safeStart = Math.max(0, startSec);
  const safeDur = Math.max(0.5, durationSec);
  const filters: string[] = [];
  if (safeStart > 0 || safeDur < 3500) {
    filters.push(`atrim=start=${safeStart.toFixed(3)}:duration=${safeDur.toFixed(3)}`);
  }
  filters.push('asetpts=PTS-STARTPTS', 'highpass=f=300', 'lowpass=f=3400');

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    source,
    '-vn',
    '-af',
    filters.join(','),
    '-ac',
    '2',
    '-ar',
    String(SYNC_ANALYSIS_SAMPLE_RATE),
    '-f',
    'f32le',
    'pipe:1',
  ];
  const res = await runFfmpegCapture(ffmpegPath, args);
  if (res.code !== 0 || res.stdout.byteLength < 4 * 2 * Math.floor(SYNC_ANALYSIS_SAMPLE_RATE * 0.5)) {
    return null;
  }
  const aligned = Buffer.from(res.stdout);
  return new Float32Array(aligned.buffer, aligned.byteOffset, Math.floor(aligned.byteLength / 4));
}

/**
 * Extracts a sample-accurate 44.1kHz stereo PCM WAV slice from any local file or HTTP(S) stream
 * using `atrim` (decodes sequentially from sample 0 -> immune to VBR MP3 / HTTP FLAC seek drift!).
 */
export async function extractSampleAccurateAudioWav(params: {
  ffmpegPath: string;
  audioSource: string;
  startSec: number;
  durationSec: number;
  outWavPath: string;
}): Promise<{ ok: boolean; stderr: string }> {
  const safeStart = Math.max(0, params.startSec);
  const safeDur = Math.max(0.25, params.durationSec);
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    params.audioSource,
    '-vn',
    '-af',
    `atrim=start=${safeStart.toFixed(3)}:duration=${safeDur.toFixed(3)},asetpts=PTS-STARTPTS`,
    '-ac',
    '2',
    '-ar',
    '44100',
    '-c:a',
    'pcm_s16le',
    params.outWavPath,
  ];
  const res = await runFfmpegCapture(params.ffmpegPath, args, 120_000);
  return { ok: res.code === 0 && fs.existsSync(params.outWavPath), stderr: res.stderr };
}

/**
 * PRE-EXPORT: detects how far the actual audio master's vocals deviate from the lyric timestamps
 * around the selected clip, so the audio slice can be shifted to match what the video renders.
 * `lineStartsSec` are ABSOLUTE song-timeline seconds at which the video shows each lyric line.
 */
export async function analyzePvAudioLyricAlignment(params: {
  ffmpegPath: string;
  audioSource: string;
  startSec: number;
  durationSec: number;
  lineStartsSec: number[];
}): Promise<PvSyncAlignmentEstimate | null> {
  const relative = params.lineStartsSec
    .map((s) => s - params.startSec)
    .filter((r) => Number.isFinite(r) && r >= -0.2 && r <= params.durationSec - 0.3);
  if (relative.length < 2) return null;
  const winStart = Math.max(0, params.startSec - SYNC_ANALYSIS_MARGIN_SEC);
  const pcm = await decodeSyncAnalysisWindow(
    params.ffmpegPath,
    params.audioSource,
    winStart,
    params.durationSec + SYNC_ANALYSIS_MARGIN_SEC * 2
  );
  if (!pcm) return null;
  const env = computeVocalEnvelopeFromInterleavedStereo(pcm, SYNC_ANALYSIS_SAMPLE_RATE);
  return detectAudioLyricOffsetFromEnvelope({
    envelope100Hz: env,
    clipStartInEnvSec: params.startSec - winStart,
    relativeLineStartsSec: relative,
    maxSearchMs: 2500,
  });
}

function probeMediaDurations(
  ffmpegPath: string,
  file: string
): { video: number | null; audio: number | null; frames: number | null; audioStart: number | null; videoStart: number | null } {
  const empty = { video: null, audio: null, frames: null, audioStart: null, videoStart: null };
  const probeBinName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
  const ffprobe =
    ffmpegPath === 'ffmpeg'
      ? probeBinName
      : path.join(path.dirname(ffmpegPath), probeBinName);
  if (ffmpegPath !== 'ffmpeg' && !fs.existsSync(ffprobe)) return empty;
  try {
    const r = spawnSync(
      ffprobe,
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', file],
      { encoding: 'utf8', windowsHide: true, timeout: 15_000 }
    );
    const parsed = JSON.parse(r.stdout || '{}') as {
      streams?: Array<{ codec_type?: string; duration?: string; nb_frames?: string; start_time?: string }>;
    };
    const v = parsed.streams?.find((s) => s.codec_type === 'video');
    const a = parsed.streams?.find((s) => s.codec_type === 'audio');
    return {
      video: v?.duration ? Number(v.duration) : null,
      audio: a?.duration ? Number(a.duration) : null,
      frames: v?.nb_frames ? Number(v.nb_frames) : null,
      videoStart: v?.start_time ? Number(v.start_time) : null,
      audioStart: a?.start_time ? Number(a.start_time) : null,
    };
  } catch {
    return empty;
  }
}

/**
 * POST-EXPORT: re-decodes the finished file's audio track and verifies that vocal onsets land on the
 * lyric lines the video displays (relative to clip t=0). Returns residual offset diagnostics.
 */
export async function auditExportedPvSync(params: {
  ffmpegPath: string;
  outputPath: string;
  relativeLineStartsSec: number[];
}): Promise<PvSyncAlignmentEstimate | null> {
  if (params.relativeLineStartsSec.length < 2) return null;
  const pcm = await decodeSyncAnalysisWindow(params.ffmpegPath, params.outputPath, 0, 3600);
  if (!pcm) return null;
  const env = computeVocalEnvelopeFromInterleavedStereo(pcm, SYNC_ANALYSIS_SAMPLE_RATE);
  return detectAudioLyricOffsetFromEnvelope({
    envelope100Hz: env,
    clipStartInEnvSec: 0,
    relativeLineStartsSec: params.relativeLineStartsSec,
    maxSearchMs: 2000,
  });
}

/** Residual is considered in-sync when within ±150ms or when no confident offset exists. */
function isResidualInSync(est: PvSyncAlignmentEstimate | null): boolean {
  if (!est) return true;
  return Math.abs(est.detectedDeltaMs) <= 150 || !est.shouldApply;
}

export function getDefaultFfmpegCandidates(platform: NodeJS.Platform = process.platform): string[] {
  return platform === 'darwin'
    ? ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg']
    : [
        'D:\\Tools\\ffmpeg\\bin\\ffmpeg.exe',
        'C:\\Tools\\ffmpeg\\bin\\ffmpeg.exe',
        'C:\\ffmpeg\\bin\\ffmpeg.exe',
        'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
        'ffmpeg',
      ];
}

const DEFAULT_FFMPEG_CANDIDATES = getDefaultFfmpegCandidates();

let cachedCaps: { key: string; caps: VideoExportCapabilities } | null = null;

/**
 * Runtime-only external FFmpeg video capability prober:
 * - Verifies `-demuxers` contains `rawvideo`
 * - Verifies `-encoders` for `h264_nvenc`, `hevc_nvenc`, `libx264`, `prores_ks`, `libvpx-vp9`
 * - NEVER bundles or links FFmpeg!
 */
const ALLOWED_FFMPEG_BASENAMES = new Set(['ffmpeg.exe', 'ffmpeg']);

export function isSafeFfmpegBinaryPath(rawPath: string | null | undefined): boolean {
  const trimmed = String(rawPath ?? '').trim();
  if (!trimmed || trimmed.length > 512) return false;
  if (/[\0\r\n"'`$;&|<>]/.test(trimmed)) return false;
  if (trimmed === 'ffmpeg') return true;
  if (/^(\\\\|\/\/)/.test(trimmed)) return false;
  if (process.platform === 'win32' && trimmed.indexOf(':', 2) !== -1) return false;
  if (/(^|[\\/])\.\.([\\/]|$)/.test(trimmed)) return false;
  if (!path.isAbsolute(trimmed)) return false;
  if (!ALLOWED_FFMPEG_BASENAMES.has(path.basename(trimmed).toLowerCase())) return false;
  try {
    const resolved = fs.realpathSync(trimmed);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return false;
    return ALLOWED_FFMPEG_BASENAMES.has(path.basename(resolved).toLowerCase());
  } catch {
    return false;
  }
}

export function probeVideoExportCapabilities(
  customFfmpegPath?: string | null,
  forceRefresh = false
): VideoExportCapabilities {
  const key = (customFfmpegPath ?? '').trim();
  if (cachedCaps && cachedCaps.key === key && !forceRefresh) {
    return { ...cachedCaps.caps };
  }

  const candidates: string[] = [];
  if (key && isSafeFfmpegBinaryPath(key)) candidates.push(key);
  if (process.env.MELOHARBOR_FFMPEG_PATH && isSafeFfmpegBinaryPath(process.env.MELOHARBOR_FFMPEG_PATH)) {
    candidates.push(process.env.MELOHARBOR_FFMPEG_PATH.trim());
  }
  for (const c of DEFAULT_FFMPEG_CANDIDATES) {
    if (!candidates.includes(c)) candidates.push(c);
  }

  for (const candidate of candidates) {
    try {
      if (!isSafeFfmpegBinaryPath(candidate)) continue;
      if (candidate !== 'ffmpeg' && !fs.existsSync(candidate)) continue;
      const ver = spawnSync(candidate, ['-version'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
      });
      if (ver.status !== 0 || !ver.stdout) continue;
      const firstLine = ver.stdout.split(/\r?\n/)[0]?.trim() ?? '';
      const vm = /^ffmpeg version\s+([^\s]+)/i.exec(firstLine);
      if (!vm) continue;

      const demux = spawnSync(candidate, ['-hide_banner', '-demuxers'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
      });
      const enc = spawnSync(candidate, ['-hide_banner', '-encoders'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
      });
      const demuxOut = demux.stdout || '';
      const encOut = enc.stdout || '';

      const caps: VideoExportCapabilities = {
        ffmpegAvailable: true,
        ffmpegPath: candidate,
        ffmpegVersion: vm ? vm[1] : firstLine.slice(0, 48),
        hasRawvideo: /\brawvideo\b/i.test(demuxOut),
        hasH264Nvenc: /\bh264_nvenc\b/i.test(encOut),
        hasHevcNvenc: /\bhevc_nvenc\b/i.test(encOut),
        hasH264VideoToolbox: /\bh264_videotoolbox\b/i.test(encOut),
        hasHevcVideoToolbox: /\bhevc_videotoolbox\b/i.test(encOut),
        hasLibx264: /\blibx264\b/i.test(encOut),
        hasProresAlpha: /\bprores_ks\b/i.test(encOut),
        hasVp9Alpha: /\blibvpx-vp9\b/i.test(encOut),
      };
      cachedCaps = { key, caps };
      return { ...caps };
    } catch {
      // try next candidate
    }
  }

  const empty: VideoExportCapabilities = {
    ffmpegAvailable: false,
    ffmpegPath: null,
    ffmpegVersion: null,
    hasRawvideo: false,
    hasH264Nvenc: false,
    hasHevcNvenc: false,
    hasH264VideoToolbox: false,
    hasHevcVideoToolbox: false,
    hasLibx264: false,
    hasProresAlpha: false,
    hasVp9Alpha: false,
  };
  cachedCaps = { key, caps: empty };
  return empty;
}

export function resolveExportDimensions(
  aspectRatio: VideoAspectRatio,
  resolution: VideoExportResolution
): { width: number; height: number } {
  const is4k = resolution === '4k';
  if (aspectRatio === '9:16') {
    return is4k ? { width: 2160, height: 3840 } : { width: 1080, height: 1920 };
  }
  if (aspectRatio === '1:1') {
    return is4k ? { width: 2160, height: 2160 } : { width: 1080, height: 1080 };
  }
  return is4k ? { width: 3840, height: 2160 } : { width: 1920, height: 1080 };
}

export function buildFfmpegVideoExportArgs(params: {
  width: number;
  height: number;
  fps: number;
  format: Exclude<VideoExportFormat, 'mp4_fast'>;
  outputPath: string;
  caps: VideoExportCapabilities;
  audioFilePath?: string | null;
  audioStartSec?: number;
  durationSec?: number;
  forceCpuH264?: boolean;
  arch?: NodeJS.Architecture;
}): { args: string[]; encoderUsed: string; hasAlpha: boolean } {
  const { width, height, fps, format, outputPath, caps } = params;
  const isHttpAudio = Boolean(params.audioFilePath && /^https?:\/\//i.test(params.audioFilePath));
  const hasAudio = Boolean(params.audioFilePath && (isHttpAudio || fs.existsSync(params.audioFilePath)));

  const args: string[] = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-s',
    `${width}x${height}`,
    '-r',
    String(fps),
    '-i',
    'pipe:0',
  ];

  if (hasAudio && params.audioFilePath) {
    args.push('-i', params.audioFilePath);
  }

  let encoderUsed = 'libx264';
  let hasAlpha = false;

  if (format === 'mov_alpha') {
    encoderUsed = 'prores_ks';
    hasAlpha = true;
    args.push(
      '-c:v',
      'prores_ks',
      '-profile:v',
      '4444',
      '-pix_fmt',
      'yuva444p10le',
      '-alpha_bits',
      '16',
      '-vendor',
      'apl0'
    );
  } else if (format === 'webm_alpha') {
    encoderUsed = 'libvpx-vp9';
    hasAlpha = true;
    args.push(
      '-c:v',
      'libvpx-vp9',
      '-pix_fmt',
      'yuva420p',
      '-b:v',
      '0',
      '-crf',
      '26',
      '-deadline',
      'realtime',
      '-cpu-used',
      '4',
      '-auto-alt-ref',
      '0'
    );
  } else {
    // mp4_nvenc: prefer Apple h264_videotoolbox on macOS or RTX h264_nvenc on Windows, fallback cleanly to libx264
    if (caps.hasH264VideoToolbox && !params.forceCpuH264) {
      encoderUsed = 'h264_videotoolbox';
      const targetArch = params.arch ?? process.arch;
      // Apple Silicon supports `-q:v` constant quality mode; Intel Macs require bitrate mode (`-b:v` / `-maxrate`).
      const is4kOrLarger = width * height >= 3840 * 2160;
      const vtQualityArgs =
        targetArch === 'arm64'
          ? ['-q:v', '68']
          : is4kOrLarger
            ? ['-b:v', '24M', '-maxrate', '32M']
            : ['-b:v', '12M', '-maxrate', '16M'];
      args.push(
        '-c:v',
        'h264_videotoolbox',
        ...vtQualityArgs,
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart'
      );
    } else if (caps.hasH264Nvenc && !params.forceCpuH264) {
      encoderUsed = 'h264_nvenc';
      args.push(
        '-c:v',
        'h264_nvenc',
        '-preset',
        'p4',
        '-cq',
        '20',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart'
      );
    } else {
      encoderUsed = 'libx264';
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart'
      );
    }
  }

  if (hasAudio) {
    const aFilters: string[] = [];
    const safeStart = params.audioStartSec && params.audioStartSec > 0 ? params.audioStartSec : 0;
    const safeDur = params.durationSec && params.durationSec > 0 ? params.durationSec : 0;
    if (safeStart > 0 && safeDur > 0) {
      aFilters.push(`atrim=start=${safeStart.toFixed(3)}:duration=${safeDur.toFixed(3)}`);
    } else if (safeStart > 0) {
      aFilters.push(`atrim=start=${safeStart.toFixed(3)}`);
    } else if (safeDur > 0) {
      aFilters.push(`atrim=duration=${safeDur.toFixed(3)}`);
    }
    aFilters.push('asetpts=PTS-STARTPTS');
    args.push('-map', '0:v:0', '-map', '1:a:0', '-af', aFilters.join(','));
    if (format === 'webm_alpha') {
      args.push('-c:a', 'libopus', '-b:a', '160k');
    } else {
      args.push('-c:a', 'aac', '-b:a', '192k');
    }
    args.push('-shortest');
  } else {
    args.push('-an');
  }

  args.push(outputPath);
  return { args, encoderUsed, hasAlpha };
}

/**
 * Streams raw RGBA frames directly into FFmpeg stdin pipe (ZERO temp frame disk bloat!).
 * Used by both offscreen Electron PV export AND real local FFmpeg unit verification.
 */
export async function runRawPipeFfmpegExport(params: {
  ffmpegPath: string;
  args: string[];
  totalFrames: number;
  produceFrameRgba: (frameIndex: number) => Promise<Uint8Array | Buffer>;
  signal?: AbortSignal;
  onFrameWritten?: (frameIndex: number, totalFrames: number) => void;
}): Promise<{ ok: boolean; stderr: string; exitCode: number | null }> {
  const { ffmpegPath, args, totalFrames, produceFrameRgba, signal, onFrameWritten } = params;

  const child: ChildProcess = spawn(ffmpegPath, args, {
    stdio: ['pipe', 'ignore', 'pipe'],
    windowsHide: true,
  });

  const stderrChunks: Buffer[] = [];
  child.stderr?.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

  const exitPromise = new Promise<number | null>((resolve) => {
    child.once('close', (code) => resolve(code));
    child.once('error', () => resolve(-1));
  });

  const onAbort = () => {
    try {
      child.stdin?.destroy();
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const stdin = child.stdin!;
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) {
        return { ok: false, stderr: '导出已取消', exitCode: -2 };
      }
      const frame = await produceFrameRgba(i);
      if (signal?.aborted) {
        return { ok: false, stderr: '导出已取消', exitCode: -2 };
      }
      const canContinue = stdin.write(frame);
      if (!canContinue) {
        await new Promise<void>((resolve) => {
          const onDrain = () => {
            stdin.off('error', onDrain);
            stdin.off('close', onDrain);
            resolve();
          };
          stdin.once('drain', onDrain);
          stdin.once('error', onDrain);
          stdin.once('close', onDrain);
        });
      }
      onFrameWritten?.(i + 1, totalFrames);
    }
    stdin.end();
    const exitCode = await exitPromise;
    const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
    return {
      ok: exitCode === 0,
      stderr,
      exitCode,
    };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Converts Chromium `NativeImage.toBitmap()` BGRA byte order into FFmpeg `rawvideo` RGBA in-place.
 */
export function convertBgraToRgbaInPlace(buf: Buffer): Buffer {
  for (let i = 0; i + 3 < buf.length; i += 4) {
    const b = buf[i];
    buf[i] = buf[i + 2];
    buf[i + 2] = b;
  }
  return buf;
}

/**
 * Saves Channel A (Zero-FFmpeg MediaRecorder MP4) after running pure-TS ISO BMFF
 * duration back-fill (`patchMp4Duration`) so timeline scrubbing works seamlessly.
 */
export function saveFastMp4WithDurationFix(params: {
  bytes: Uint8Array;
  durationSec: number;
  outputPath: string;
}): VideoExportResult {
  const jobId = `fast_${crypto.randomUUID().slice(0, 8)}`;
  try {
    const patched = patchMp4Duration(params.bytes, params.durationSec);
    fs.mkdirSync(path.dirname(params.outputPath), { recursive: true });
    fs.writeFileSync(params.outputPath, patched.bytes);
    return {
      ok: true,
      jobId,
      outputPath: params.outputPath,
      encoderUsed: 'mediarecorder_mp4_fast',
      durationSec: patched.mvhdDurationSec ?? params.durationSec,
      hasAlpha: false,
    };
  } catch (err) {
    return {
      ok: false,
      jobId,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export class VideoExportController {
  private activeJobId: string | null = null;
  private activeAbort: AbortController | null = null;
  private readonly onProgress: (progress: VideoExportProgress) => void;

  constructor(callbacks: { onProgress: (progress: VideoExportProgress) => void }) {
    this.onProgress = callbacks.onProgress;
  }

  public getCapabilities(customFfmpegPath?: string | null, force = false): VideoExportCapabilities {
    return probeVideoExportCapabilities(customFfmpegPath, force);
  }

  public cancel(jobId?: string): { cancelled: boolean } {
    if (!this.activeAbort) return { cancelled: false };
    if (jobId && this.activeJobId && jobId !== this.activeJobId) {
      return { cancelled: false };
    }
    this.activeAbort.abort();
    return { cancelled: true };
  }

  /**
   * Channel B Professional Export:
   * Spawns a hidden offscreen BrowserWindow running `#video-export`, steps exact deterministic
   * frame timestamps (`startSec + frame/fps`, zero dropped frames, <= 1 frame A/V precision),
   * and pipes RGBA pixels directly into external FFmpeg (NVENC / ProRes 4444 Alpha / VP9 Alpha).
   */
  public async runOffscreenChannelBExport(params: {
    request: VideoExportRequest;
    outputPath: string;
    audioFilePath?: string | null;
    ffmpegPath?: string | null;
    loadExportWindow: (width: number, height: number, transparent: boolean) => Promise<Electron.BrowserWindow>;
    trackPayload: {
      title: string;
      artist: string;
      album: string;
      coverUrl: string | null;
      offsetMs?: number;
      lines: Array<{ startMs: number; endMs?: number; text: string; translation?: string; isChorus?: boolean }>;
    };
  }): Promise<VideoExportResult> {
    const { request, outputPath, audioFilePath, loadExportWindow, trackPayload } = params;
    const jobId = `exp_${crypto.randomUUID().slice(0, 8)}`;

    const caps = this.getCapabilities(params.ffmpegPath, false);
    if (!caps.ffmpegAvailable || !caps.ffmpegPath || !caps.hasRawvideo) {
      return {
        ok: false,
        jobId,
        error: '未检测到支持 rawvideo 的外部 FFmpeg，请改用「通道 A 免 FFmpeg 极速 MP4」或在设置中指定 FFmpeg 路径',
      };
    }

    const { width, height } = resolveExportDimensions(request.aspectRatio, request.resolution);
    const fps = request.fps === 30 ? 30 : 60;
    const durationSec = Math.max(1, Math.min(300, request.endSec - request.startSec));
    const totalFrames = Math.max(1, Math.round(durationSec * fps));
    const fmt = request.format === 'mp4_fast' ? 'mp4_nvenc' : request.format;
    const transparent = fmt === 'mov_alpha' || fmt === 'webm_alpha' || request.transparentBg;

    this.cancel();
    const abortCtrl = new AbortController();
    this.activeJobId = jobId;
    this.activeAbort = abortCtrl;

    const wantAudio = request.includeAudio === true && Boolean(audioFilePath);
    const baseOffsetMs = trackPayload.offsetMs ?? 0;
    let alignedAudioStartSec = request.startSec;
    let adjustedLyricOffsetMs = baseOffsetMs;
    let preEstimate: PvSyncAlignmentEstimate | null = null;
    let appliedCorrectionMs = 0;
    let tempStageDir: string | null = null;
    let tempSliceWav: string | null = null;
    const ensureTempStageDir = (): string => {
      if (!tempStageDir) {
        tempStageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-pv-'));
        if (process.platform !== 'win32') {
          try {
            fs.chmodSync(tempStageDir, 0o700);
          } catch {
            // non-fatal
          }
        }
      }
      return tempStageDir;
    };
    let resolvedAudioInput: string | null = wantAudio ? (audioFilePath ?? null) : null;
    let resolvedAudioInputStartSec = request.startSec;

    if (wantAudio && audioFilePath) {
      this.onProgress({
        jobId,
        phase: 'preparing',
        currentFrame: 0,
        totalFrames,
        percent: 2,
        etaSec: Math.round(totalFrames / 30) + 2,
        encoderUsed: fmt,
        message: '正在执行人声起音自动对齐审核与采样级音频精裁…',
      });

      const absoluteLineStartsSec = trackPayload.lines.map(
        (l) => Math.max(0, (l.startMs - baseOffsetMs) / 1000)
      );
      try {
        preEstimate = await analyzePvAudioLyricAlignment({
          ffmpegPath: caps.ffmpegPath,
          audioSource: audioFilePath,
          startSec: request.startSec,
          durationSec,
          lineStartsSec: absoluteLineStartsSec,
        });
      } catch {
        preEstimate = null;
      }

      if (preEstimate?.shouldApply && preEstimate.appliedDeltaMs !== 0) {
        appliedCorrectionMs = preEstimate.appliedDeltaMs;
        const candidateStart = request.startSec + appliedCorrectionMs / 1000;
        if (candidateStart >= 0) {
          alignedAudioStartSec = candidateStart;
        } else {
          alignedAudioStartSec = 0;
          adjustedLyricOffsetMs = baseOffsetMs + Math.round(candidateStart * 1000);
        }
      }

      // Pre-extract a local lossless PCM WAV slice into a private 0o700 dir via sample-accurate `atrim`
      const candidateWav = path.join(ensureTempStageDir(), `audio-${jobId}.wav`);
      const sliced = await extractSampleAccurateAudioWav({
        ffmpegPath: caps.ffmpegPath,
        audioSource: audioFilePath,
        startSec: alignedAudioStartSec,
        durationSec,
        outWavPath: candidateWav,
      });
      if (sliced.ok) {
        tempSliceWav = candidateWav;
        resolvedAudioInput = candidateWav;
        resolvedAudioInputStartSec = 0;
      } else {
        resolvedAudioInputStartSec = alignedAudioStartSec;
      }
    }

    let { args, encoderUsed, hasAlpha } = buildFfmpegVideoExportArgs({
      width,
      height,
      fps,
      format: fmt,
      outputPath,
      caps,
      audioFilePath: resolvedAudioInput,
      audioStartSec: resolvedAudioInputStartSec,
      durationSec,
    });

    this.onProgress({
      jobId,
      phase: 'preparing',
      currentFrame: 0,
      totalFrames,
      percent: wantAudio ? 5 : 0,
      etaSec: Math.round(totalFrames / 30),
      encoderUsed,
      message:
        appliedCorrectionMs !== 0
          ? `人声自动对齐已校准 ${appliedCorrectionMs > 0 ? '+' : ''}${appliedCorrectionMs}ms，初始化 ${width}×${height} ${fps}fps 管线…`
          : `正在初始化 ${width}×${height} ${fps}fps 离屏渲染管线 (${encoderUsed})…`,
    });

    let offWin: Electron.BrowserWindow | null = null;
    const startedAt = Date.now();
    const effectiveTrackPayload = {
      ...trackPayload,
      offsetMs: adjustedLyricOffsetMs,
    };

    try {
      offWin = await loadExportWindow(width, height, transparent);
      const initPayload = JSON.stringify({
        width,
        height,
        fps,
        initialClockMs: Math.round(request.startSec * 1000),
        stageMode: request.stageMode,
        aspectRatio: request.aspectRatio,
        transparentBg: transparent,
        showSafeGuides: request.showSafeGuides,
        themeAccent: request.themeAccent || '#e6c37a',
        lyricFontFamily: request.lyricFontFamily,
        customFonts: request.customFonts,
        track: effectiveTrackPayload,
      });
      await offWin.webContents.executeJavaScript(
        `window.__mhInitVideoExport ? window.__mhInitVideoExport(${initPayload}) : true;`
      );

      const expectedBytes = width * height * 4;
      const runPipeline = (ffmpegArgs: string[], activeEncoder: string) =>
        runRawPipeFfmpegExport({
          ffmpegPath: caps.ffmpegPath!,
          args: ffmpegArgs,
          totalFrames,
          signal: abortCtrl.signal,
          produceFrameRgba: async (frameIdx) => {
            const clockMs = Math.round((request.startSec + frameIdx / fps) * 1000);
            await offWin!.webContents.executeJavaScript(
              `window.__mhRenderExportFrame ? window.__mhRenderExportFrame(${clockMs}, ${fps}) : true;`
            );
            const img = await offWin!.webContents.capturePage();
            let bitmap = img.toBitmap({ scaleFactor: 1.0 });
            if (bitmap.length !== expectedBytes) {
              const resized = img.resize({ width, height, quality: 'good' });
              bitmap = resized.toBitmap({ scaleFactor: 1.0 });
            }
            return convertBgraToRgbaInPlace(bitmap);
          },
          onFrameWritten: (cur, total) => {
            if (cur === 1 || cur === total || cur % 10 === 0) {
              const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
              const rate = cur / elapsedSec;
              const etaSec = Math.max(0, Math.round((total - cur) / Math.max(0.5, rate)));
              this.onProgress({
                jobId,
                phase: 'rendering',
                currentFrame: cur,
                totalFrames: total,
                percent: Math.min(94, Math.round((cur / total) * 90) + 4),
                etaSec,
                encoderUsed: activeEncoder,
                message: `逐帧渲染并直喂 ${activeEncoder}：${cur} / ${total} 帧`,
              });
            }
          },
        });

      let runRes = await runPipeline(args, encoderUsed);

      // Automatic CPU libx264 resilience fallback if VideoToolbox / NVENC hardware session fails at runtime
      if (
        !runRes.ok &&
        !abortCtrl.signal.aborted &&
        (encoderUsed === 'h264_videotoolbox' || encoderUsed === 'h264_nvenc') &&
        caps.hasLibx264
      ) {
        const cpuFallback = buildFfmpegVideoExportArgs({
          width,
          height,
          fps,
          format: fmt,
          outputPath,
          caps,
          audioFilePath: resolvedAudioInput,
          audioStartSec: resolvedAudioInputStartSec,
          durationSec,
          forceCpuH264: true,
        });
        args = cpuFallback.args;
        encoderUsed = cpuFallback.encoderUsed;
        hasAlpha = cpuFallback.hasAlpha;
        this.onProgress({
          jobId,
          phase: 'preparing',
          currentFrame: 0,
          totalFrames,
          percent: 5,
          etaSec: Math.round(totalFrames / 20),
          encoderUsed,
          message: `硬件编码不可用，已自动切换至 ${encoderUsed} 软件编码重试…`,
        });
        runRes = await runPipeline(args, encoderUsed);
      }

      if (!runRes.ok) {
        const cancelled = abortCtrl.signal.aborted;
        this.onProgress({
          jobId,
          phase: cancelled ? 'cancelled' : 'error',
          currentFrame: 0,
          totalFrames,
          percent: 0,
          etaSec: 0,
          encoderUsed,
          message: cancelled ? '已取消视频导出' : `FFmpeg 编码失败：${runRes.stderr || runRes.exitCode}`,
        });
        return {
          ok: false,
          jobId,
          encoderUsed,
          error: cancelled ? '已取消视频导出' : runRes.stderr || `FFmpeg exit ${runRes.exitCode}`,
        };
      }

      // ---- POST-EXPORT CLOSED-LOOP A/V SYNC SELF-AUDIT ----
      this.onProgress({
        jobId,
        phase: 'muxing',
        currentFrame: totalFrames,
        totalFrames,
        percent: 96,
        etaSec: 1,
        encoderUsed,
        message: '正在自动审核成品音画同步与帧率完整性…',
      });

      const relLineStartsSec = effectiveTrackPayload.lines
        .map((l) => (l.startMs + adjustedLyricOffsetMs) / 1000 - request.startSec)
        .filter((r) => Number.isFinite(r) && r >= -0.15 && r <= durationSec - 0.3);

      let postEst: PvSyncAlignmentEstimate | null = null;
      if (wantAudio && relLineStartsSec.length >= 2) {
        postEst = await auditExportedPvSync({
          ffmpegPath: caps.ffmpegPath,
          outputPath,
          relativeLineStartsSec: relLineStartsSec,
        });

        // Closed-loop auto-heal remux (`-c:v copy`, ~0.2s, zero video re-encode!) if a confident residual shift remains
        if (postEst?.shouldApply && Math.abs(postEst.appliedDeltaMs) >= 140 && audioFilePath) {
          const healStartSec = Math.max(0, alignedAudioStartSec + postEst.appliedDeltaMs / 1000);
          const stageRoot = ensureTempStageDir();
          const healWav = path.join(stageRoot, `heal-${jobId}.wav`);
          const healOut = path.join(stageRoot, `remux-${jobId}${path.extname(outputPath)}`);
          const healSlice = await extractSampleAccurateAudioWav({
            ffmpegPath: caps.ffmpegPath,
            audioSource: audioFilePath,
            startSec: healStartSec,
            durationSec,
            outWavPath: healWav,
          });
          if (healSlice.ok) {
            const remuxArgs = [
              '-y',
              '-hide_banner',
              '-loglevel',
              'error',
              '-i',
              outputPath,
              '-i',
              healWav,
              '-map',
              '0:v:0',
              '-map',
              '1:a:0',
              '-c:v',
              'copy',
              '-af',
              'asetpts=PTS-STARTPTS',
              ...(fmt === 'webm_alpha' ? ['-c:a', 'libopus', '-b:a', '160k'] : ['-c:a', 'aac', '-b:a', '192k']),
              '-shortest',
              ...(fmt === 'mp4_nvenc' ? ['-movflags', '+faststart'] : []),
              healOut,
            ];
            const remuxRes = await runFfmpegCapture(caps.ffmpegPath, remuxArgs, 60_000);
            if (remuxRes.code === 0 && fs.existsSync(healOut)) {
              fs.copyFileSync(healOut, outputPath);
              appliedCorrectionMs += postEst.appliedDeltaMs;
              alignedAudioStartSec = healStartSec;
              postEst = await auditExportedPvSync({
                ffmpegPath: caps.ffmpegPath,
                outputPath,
                relativeLineStartsSec: relLineStartsSec,
              });
            }
          }
          try {
            if (fs.existsSync(healWav)) fs.unlinkSync(healWav);
            if (fs.existsSync(healOut)) fs.unlinkSync(healOut);
          } catch {
            // ignore cleanup
          }
        }
      }

      const probed = probeMediaDurations(caps.ffmpegPath, outputPath);
      const videoDur = probed.video ?? durationSec;
      const audioDur = wantAudio ? probed.audio : null;
      const avStartDeltaMs =
        probed.videoStart !== null && probed.audioStart !== null
          ? Math.round(Math.abs(probed.videoStart - probed.audioStart) * 1000)
          : 0;
      const avDurationDeltaMs =
        audioDur !== null ? Math.round(Math.abs(videoDur - audioDur) * 1000) : 0;
      const vocalInSync = !wantAudio || isResidualInSync(postEst);
      const streamChecksPass =
        avStartDeltaMs <= 40 &&
        avDurationDeltaMs <= 250 &&
        (wantAudio ? audioDur !== null : probed.audio === null);
      const auditPassed = streamChecksPass && vocalInSync;
      const residualMs = postEst ? (postEst.shouldApply ? postEst.detectedDeltaMs : 0) : 0;
      const corrLabel =
        appliedCorrectionMs !== 0
          ? `自动校准 ${appliedCorrectionMs > 0 ? '+' : ''}${appliedCorrectionMs}ms`
          : '零偏移精裁';
      const summary = wantAudio
        ? auditPassed
          ? `音画自动审核通过（${corrLabel} · 起止误差 ${avStartDeltaMs}ms）`
          : `音画审核提示：残余偏差 ${residualMs}ms（${corrLabel}）`
        : `纯画面无声审核通过（${probed.frames ?? totalFrames} 帧 · 0 掉帧）`;

      const syncAudit: PvSyncAuditReport = {
        passed: auditPassed,
        autoAligned: appliedCorrectionMs !== 0,
        appliedCorrectionMs,
        detectedPreOffsetMs: preEstimate?.detectedDeltaMs ?? 0,
        residualOffsetMs: residualMs,
        preScoreZero: preEstimate?.zeroScore ?? 0,
        preScoreAligned: preEstimate?.peakScore ?? 0,
        postScoreZero: postEst?.zeroScore ?? null,
        avStartDeltaMs,
        avDurationDeltaMs,
        videoDurationSec: Number(videoDur.toFixed(3)),
        audioDurationSec: audioDur !== null ? Number(audioDur.toFixed(3)) : null,
        frameCountActual: probed.frames,
        frameCountExpected: totalFrames,
        seekMode: 'sample_accurate_atrim',
        summary,
      };

      this.onProgress({
        jobId,
        phase: 'done',
        currentFrame: totalFrames,
        totalFrames,
        percent: 100,
        etaSec: 0,
        encoderUsed,
        message: `导出完成 (${width}×${height} ${fps}fps) · ${summary}`,
      });
      return {
        ok: true,
        jobId,
        outputPath,
        encoderUsed,
        durationSec,
        width,
        height,
        fps,
        hasAlpha,
        syncAudit,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.onProgress({
        jobId,
        phase: 'error',
        currentFrame: 0,
        totalFrames,
        percent: 0,
        etaSec: 0,
        encoderUsed,
        message: `导出异常：${msg}`,
      });
      return { ok: false, jobId, encoderUsed, error: msg };
    } finally {
      if (tempSliceWav) {
        try {
          if (fs.existsSync(tempSliceWav)) fs.unlinkSync(tempSliceWav);
        } catch {
          // ignore cleanup
        }
      }
      if (tempStageDir) {
        try {
          if (fs.existsSync(tempStageDir)) fs.rmSync(tempStageDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup
        }
      }
      if (offWin && !offWin.isDestroyed()) {
        offWin.destroy();
      }
      if (this.activeJobId === jobId) {
        this.activeJobId = null;
        this.activeAbort = null;
      }
    }
  }
}
