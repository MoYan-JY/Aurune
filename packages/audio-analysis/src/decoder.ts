// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { decodeWavFile, type DecodedPcm } from './dsp.js';

export const CANONICAL_SAMPLE_RATE = 44100;

export interface FfmpegProbeResult {
  available: boolean;
  ffmpegPath: string | null;
  version: string | null;
  hasRubberband: boolean;
}

export interface UnifiedDecodeResult extends DecodedPcm {
  decoderUsed: 'wav_ts' | 'ffmpeg_pipe';
}

const DEFAULT_FFMPEG_CANDIDATES =
  process.platform === 'darwin'
    ? ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg']
    : [
        'D:\\Tools\\ffmpeg\\bin\\ffmpeg.exe',
        'C:\\Tools\\ffmpeg\\bin\\ffmpeg.exe',
        'C:\\ffmpeg\\bin\\ffmpeg.exe',
        'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
        'ffmpeg',
      ];

const ALLOWED_TOOL_BASENAMES: Record<'ffmpeg' | 'mpv', Set<string>> = {
  ffmpeg: new Set(['ffmpeg.exe', 'ffmpeg']),
  mpv: new Set(['mpv.exe', 'mpv.com', 'mpv']),
};

/**
 * Validates that an external tool candidate is strictly a trusted local ffmpeg/mpv executable:
 * - Rejects UNC/network shares (`\\server\share`), device paths (`\\.\`, `\\?\`), NTFS ADS, traversal, scripts (.bat/.cmd/.ps1), and arbitrary binaries.
 * - Requires the resolved realpath basename to match the exact expected binary name.
 */
export function isSafeExternalToolPath(
  rawPath: string | null | undefined,
  tool: 'ffmpeg' | 'mpv'
): boolean {
  const trimmed = String(rawPath ?? '').trim();
  if (!trimmed || trimmed.length > 512) return false;
  if (/[\0\r\n"'`$;&|<>]/.test(trimmed)) return false;
  if (trimmed === tool) return true;
  if (/^(\\\\|\/\/)/.test(trimmed)) return false;
  if (process.platform === 'win32' && trimmed.indexOf(':', 2) !== -1) return false;
  if (/(^|[\\/])\.\.([\\/]|$)/.test(trimmed)) return false;
  if (!path.isAbsolute(trimmed)) return false;
  const baseLower = path.basename(trimmed).toLowerCase();
  if (!ALLOWED_TOOL_BASENAMES[tool].has(baseLower)) return false;
  try {
    const resolved = fs.realpathSync(trimmed);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return false;
    const realBase = path.basename(resolved).toLowerCase();
    return ALLOWED_TOOL_BASENAMES[tool].has(realBase);
  } catch {
    return false;
  }
}

let cachedProbeKey = '';
let cachedProbeResult: FfmpegProbeResult | null = null;

/**
 * Runtime-only external FFmpeg probe (never bundled, never statically linked).
 * Detects version and optional `librubberband` filter availability.
 */
export function probeFfmpeg(customPath?: string | null, force = false): FfmpegProbeResult {
  const cleanCustom = (customPath ?? '').trim();
  const key = `${cleanCustom}|${process.env.MELOHARBOR_FFMPEG_PATH ?? ''}`;
  if (!force && cachedProbeResult && cachedProbeKey === key) {
    return cachedProbeResult;
  }

  const candidates: string[] = [];
  if (cleanCustom && isSafeExternalToolPath(cleanCustom, 'ffmpeg')) candidates.push(cleanCustom);
  if (process.env.MELOHARBOR_FFMPEG_PATH && isSafeExternalToolPath(process.env.MELOHARBOR_FFMPEG_PATH, 'ffmpeg')) {
    candidates.push(process.env.MELOHARBOR_FFMPEG_PATH.trim());
  }
  for (const c of DEFAULT_FFMPEG_CANDIDATES) {
    if (!candidates.includes(c)) candidates.push(c);
  }

  for (const candidate of candidates) {
    try {
      if (!isSafeExternalToolPath(candidate, 'ffmpeg')) continue;
      if (candidate !== 'ffmpeg' && !fs.existsSync(candidate)) continue;
      const res = spawnSync(candidate, ['-version'], {
        encoding: 'utf8',
        timeout: 3500,
        windowsHide: true,
      });
      if (res.status === 0 && res.stdout) {
        const firstLine = res.stdout.split(/\r?\n/)[0]?.trim() ?? '';
        const verMatch = /^ffmpeg version\s+([^\s]+)/i.exec(firstLine);
        if (!verMatch) continue;
        const hasRubberband = /--enable-librubberband/i.test(res.stdout);
        const result: FfmpegProbeResult = {
          available: true,
          ffmpegPath: candidate,
          version: verMatch[1],
          hasRubberband,
        };
        cachedProbeKey = key;
        cachedProbeResult = result;
        return result;
      }
    } catch {
      // try next candidate
    }
  }

  const missing: FfmpegProbeResult = {
    available: false,
    ffmpegPath: null,
    version: null,
    hasRubberband: false,
  };
  cachedProbeKey = key;
  cachedProbeResult = missing;
  return missing;
}

function resampleLinear(src: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || src.length === 0) return src;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(src.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = src[idx] ?? 0;
    const b = src[Math.min(src.length - 1, idx + 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/**
 * Decodes ANY audio format (MP3/FLAC/M4A/OGG/OPUS/WMA/WAV) into canonical 44.1kHz Stereo Float32
 * via an external FFmpeg PCM stdout pipe (zero temp files on disk, strict memory cap & AbortSignal).
 */
export async function decodeViaFfmpegPipe(
  filePath: string,
  options?: {
    ffmpegPath?: string | null;
    maxSeconds?: number;
    signal?: AbortSignal;
  }
): Promise<UnifiedDecodeResult | null> {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const probe = probeFfmpeg(options?.ffmpegPath);
  if (!probe.available || !probe.ffmpegPath) return null;

  const maxSec = Math.max(5, Math.min(480, options?.maxSeconds ?? 180));
  const maxFrames = CANONICAL_SAMPLE_RATE * maxSec;
  // 2 channels * 4 bytes/sample = 8 bytes per stereo frame
  const maxBytes = maxFrames * 8;

  return await new Promise<UnifiedDecodeResult | null>((resolve) => {
    const args = [
      '-v',
      'error',
      '-nostdin',
      '-i',
      filePath,
      '-t',
      String(maxSec),
      '-vn',
      '-sn',
      '-dn',
      '-ac',
      '2',
      '-ar',
      String(CANONICAL_SAMPLE_RATE),
      '-f',
      'f32le',
      'pipe:1',
    ];

    const child = spawn(probe.ffmpegPath!, args, {
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const hardTimer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(null);
    }, 45_000);

    const finish = (val: UnifiedDecodeResult | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      options?.signal?.removeEventListener('abort', onAbort);
      resolve(val);
    };

    const onAbort = () => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(null);
    };

    if (options?.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (chunk: Buffer) => {
      if (totalBytes >= maxBytes) return;
      const remain = maxBytes - totalBytes;
      const slice = chunk.length > remain ? chunk.subarray(0, remain) : chunk;
      chunks.push(slice);
      totalBytes += slice.length;
    });

    child.on('error', () => finish(null));

    child.on('close', (code) => {
      if (options?.signal?.aborted) {
        finish(null);
        return;
      }
      if (code !== 0 && totalBytes < 4096) {
        finish(null);
        return;
      }
      const frameCount = Math.floor(totalBytes / 8);
      if (frameCount <= 0) {
        finish(null);
        return;
      }
      const joined = Buffer.concat(chunks, totalBytes);
      const left = new Float32Array(frameCount);
      const right = new Float32Array(frameCount);
      for (let i = 0; i < frameCount; i++) {
        const off = i * 8;
        left[i] = joined.readFloatLE(off);
        right[i] = joined.readFloatLE(off + 4);
      }
      finish({
        sampleRate: CANONICAL_SAMPLE_RATE,
        channels: 2,
        left,
        right,
        durationSec: frameCount / CANONICAL_SAMPLE_RATE,
        decoderUsed: 'ffmpeg_pipe',
      });
    });
  });
}

/**
 * Unified single-decode entry point:
 * - `.wav` uses zero-overhead pure TS decoder (normalized to 44.1kHz stereo Float32)
 * - Compressed/lossless formats (`.mp3`, `.flac`, `.m4a`, `.ogg`, `.opus`, etc.) use external FFmpeg PCM pipe
 */
export async function decodeAudioUnified(
  filePath: string,
  options?: {
    ffmpegPath?: string | null;
    maxSeconds?: number;
    signal?: AbortSignal;
    preferFfmpeg?: boolean;
  }
): Promise<UnifiedDecodeResult | null> {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const ext = path.extname(filePath).toLowerCase();
  const maxSec = options?.maxSeconds ?? 180;

  if (ext === '.wav' && !options?.preferFfmpeg) {
    const wav = decodeWavFile(filePath, maxSec);
    if (wav && wav.left.length > 0) {
      const left =
        wav.sampleRate === CANONICAL_SAMPLE_RATE
          ? wav.left
          : resampleLinear(wav.left, wav.sampleRate, CANONICAL_SAMPLE_RATE);
      const right =
        wav.sampleRate === CANONICAL_SAMPLE_RATE
          ? wav.right
          : resampleLinear(wav.right, wav.sampleRate, CANONICAL_SAMPLE_RATE);
      return {
        sampleRate: CANONICAL_SAMPLE_RATE,
        channels: 2,
        left,
        right,
        durationSec: wav.durationSec,
        decoderUsed: 'wav_ts',
      };
    }
  }

  return await decodeViaFfmpegPipe(filePath, options);
}

/**
 * E5 Practice Workshop: studio-grade ±6 semitone pitch shifting using external FFmpeg `librubberband`
 * (cached per track+semitones inside `cacheDir`, preserving tempo 1:1).
 */
export async function renderPitchShiftedWavWithFfmpeg(params: {
  inputPath: string;
  semitones: number;
  cacheDir: string;
  ffmpegPath?: string | null;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; outputPath?: string; message?: string }> {
  const clamped = Math.max(-6, Math.min(6, Math.round(params.semitones * 2) / 2));
  if (Math.abs(clamped) < 0.05) {
    return { ok: true, outputPath: params.inputPath };
  }
  const probe = probeFfmpeg(params.ffmpegPath);
  if (!probe.available || !probe.ffmpegPath) {
    return { ok: false, message: '未探测到本机 FFmpeg，将回退轻量前端变调' };
  }
  if (!probe.hasRubberband) {
    return { ok: false, message: '当前 FFmpeg 未启用 librubberband，将回退前端变调' };
  }
  if (!fs.existsSync(params.inputPath)) {
    return { ok: false, message: '源文件不存在' };
  }

  fs.mkdirSync(params.cacheDir, { recursive: true });
  const stat = fs.statSync(params.inputPath);
  const key = crypto
    .createHash('sha256')
    .update(`${params.inputPath}|${stat.size}|${stat.mtimeMs}|${clamped}`)
    .digest('hex')
    .slice(0, 20);
  const outputPath = path.join(params.cacheDir, `pitch_${key}_${clamped >= 0 ? 'p' : 'm'}${Math.abs(clamped)}.wav`);
  if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 1024) {
    return { ok: true, outputPath };
  }

  const pitchRatio = Math.pow(2, clamped / 12);
  const filterArg = `rubberband=pitch=${pitchRatio.toFixed(6)}:tempo=1.0:formant=preserved`;
  const tmpOut = `${outputPath}.${process.pid}.${Date.now()}.tmp.wav`;

  return await new Promise((resolve) => {
    let settled = false;
    const child = spawn(
      probe.ffmpegPath!,
      ['-v', 'error', '-y', '-nostdin', '-i', params.inputPath, '-vn', '-af', filterArg, '-c:a', 'pcm_s16le', tmpOut],
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }
    );
    let errText = '';
    child.stderr.on('data', (d: Buffer) => {
      if (errText.length < 4096) errText += d.toString('utf8').slice(0, 4096 - errText.length);
    });
    const cleanupTmp = () => {
      try {
        if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
      } catch {
        // ignore
      }
    };
    const finish = (res: { ok: boolean; outputPath?: string; message?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      params.signal?.removeEventListener('abort', onAbort);
      resolve(res);
    };
    const hardTimer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      cleanupTmp();
      finish({ ok: false, message: 'FFmpeg 变调渲染超时' });
    }, 90_000);
    const onAbort = () => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      cleanupTmp();
      finish({ ok: false, message: '变调渲染已取消' });
    };
    if (params.signal?.aborted) {
      onAbort();
      return;
    }
    params.signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (err) => {
      cleanupTmp();
      finish({ ok: false, message: err.message });
    });
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 44) {
        try {
          fs.renameSync(tmpOut, outputPath);
          finish({ ok: true, outputPath });
          return;
        } catch (err) {
          cleanupTmp();
          finish({ ok: false, message: err instanceof Error ? err.message : String(err) });
          return;
        }
      }
      cleanupTmp();
      finish({ ok: false, message: errText.trim() || `FFmpeg exited with code ${code}` });
    });
  });
}
