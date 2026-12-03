import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import type {
  VideoAspectRatio,
  VideoExportCapabilities,
  VideoExportFormat,
  VideoExportProgress,
  VideoExportRequest,
  VideoExportResolution,
  VideoExportResult,
} from '@meloharbor/shared';
import { patchMp4Duration } from '@meloharbor/shared';

const DEFAULT_FFMPEG_CANDIDATES = [
  'D:\\Tools\\ffmpeg\\bin\\ffmpeg.exe',
  'C:\\Tools\\ffmpeg\\bin\\ffmpeg.exe',
  'C:\\ffmpeg\\bin\\ffmpeg.exe',
  'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
  'ffmpeg',
];

let cachedCaps: { key: string; caps: VideoExportCapabilities } | null = null;

/**
 * Runtime-only external FFmpeg video capability prober:
 * - Verifies `-demuxers` contains `rawvideo`
 * - Verifies `-encoders` for `h264_nvenc`, `hevc_nvenc`, `libx264`, `prores_ks`, `libvpx-vp9`
 * - NEVER bundles or links FFmpeg!
 */
export function probeVideoExportCapabilities(
  customFfmpegPath?: string | null,
  forceRefresh = false
): VideoExportCapabilities {
  const key = (customFfmpegPath ?? '').trim();
  if (cachedCaps && cachedCaps.key === key && !forceRefresh) {
    return { ...cachedCaps.caps };
  }

  const candidates: string[] = [];
  if (key) candidates.push(key);
  if (process.env.MELOHARBOR_FFMPEG_PATH) candidates.push(process.env.MELOHARBOR_FFMPEG_PATH);
  for (const c of DEFAULT_FFMPEG_CANDIDATES) {
    if (!candidates.includes(c)) candidates.push(c);
  }

  for (const candidate of candidates) {
    try {
      if (candidate !== 'ffmpeg' && !fs.existsSync(candidate)) continue;
      const ver = spawnSync(candidate, ['-version'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
      });
      if (ver.status !== 0 || !ver.stdout) continue;
      const firstLine = ver.stdout.split(/\r?\n/)[0]?.trim() ?? '';
      const vm = /ffmpeg version\s+([^\s]+)/i.exec(firstLine);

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
    if (params.audioStartSec && params.audioStartSec > 0) {
      args.push('-ss', params.audioStartSec.toFixed(3));
    }
    if (params.durationSec && params.durationSec > 0) {
      args.push('-t', params.durationSec.toFixed(3));
    }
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
    // mp4_nvenc: prefer RTX hardware h264_nvenc, fallback cleanly to libx264
    if (caps.hasH264Nvenc && !params.forceCpuH264) {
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
    args.push('-map', '0:v:0', '-map', '1:a:0', '-af', 'asetpts=PTS-STARTPTS');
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

    const { args, encoderUsed, hasAlpha } = buildFfmpegVideoExportArgs({
      width,
      height,
      fps,
      format: fmt,
      outputPath,
      caps,
      audioFilePath: request.includeAudio === true ? audioFilePath : null,
      audioStartSec: request.startSec,
      durationSec,
    });

    this.cancel();
    const abortCtrl = new AbortController();
    this.activeJobId = jobId;
    this.activeAbort = abortCtrl;

    this.onProgress({
      jobId,
      phase: 'preparing',
      currentFrame: 0,
      totalFrames,
      percent: 0,
      etaSec: Math.round(totalFrames / 30),
      encoderUsed,
      message: `正在初始化 ${width}×${height} ${fps}fps 离屏渲染管线 (${encoderUsed})…`,
    });

    let offWin: Electron.BrowserWindow | null = null;
    const startedAt = Date.now();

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
        track: trackPayload,
      });
      await offWin.webContents.executeJavaScript(
        `window.__mhInitVideoExport ? window.__mhInitVideoExport(${initPayload}) : true;`
      );

      const expectedBytes = width * height * 4;
      const runRes = await runRawPipeFfmpegExport({
        ffmpegPath: caps.ffmpegPath,
        args,
        totalFrames,
        signal: abortCtrl.signal,
        produceFrameRgba: async (frameIdx) => {
          const clockMs = Math.round((request.startSec + frameIdx / fps) * 1000);
          await offWin!.webContents.executeJavaScript(
            `window.__mhRenderExportFrame ? window.__mhRenderExportFrame(${clockMs}, ${fps}) : true;`
          );
          const img = await offWin!.webContents.capturePage();
          let bitmap = img.toBitmap();
          if (bitmap.length !== expectedBytes) {
            const resized = img.resize({ width, height, quality: 'good' });
            bitmap = resized.toBitmap();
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
              percent: Math.min(99, Math.round((cur / total) * 100)),
              etaSec,
              encoderUsed,
              message: `逐帧渲染并直喂 ${encoderUsed}：${cur} / ${total} 帧`,
            });
          }
        },
      });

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

      this.onProgress({
        jobId,
        phase: 'done',
        currentFrame: totalFrames,
        totalFrames,
        percent: 100,
        etaSec: 0,
        encoderUsed,
        message: `导出完成 (${width}×${height} ${fps}fps · ${encoderUsed})`,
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
