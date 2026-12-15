// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import type { TranscodeFallbackResult } from '@meloharbor/shared';

const execFileAsync = promisify(execFile);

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

const ALLOWED_FFMPEG_BASENAMES = new Set(['ffmpeg.exe', 'ffmpeg']);

function isSafeFfmpegBinaryPath(rawPath: string | null | undefined): boolean {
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

function probeLocalFfmpegBinary(customFfmpegPath?: string | null): {
  available: boolean;
  ffmpegPath: string | null;
} {
  const candidates: string[] = [];
  if (customFfmpegPath && isSafeFfmpegBinaryPath(customFfmpegPath)) candidates.push(customFfmpegPath.trim());
  if (process.env.MELOHARBOR_FFMPEG_PATH && isSafeFfmpegBinaryPath(process.env.MELOHARBOR_FFMPEG_PATH)) {
    candidates.push(process.env.MELOHARBOR_FFMPEG_PATH.trim());
  }
  for (const c of DEFAULT_FFMPEG_CANDIDATES) {
    if (!candidates.includes(c)) candidates.push(c);
  }
  for (const cand of candidates) {
    try {
      if (!isSafeFfmpegBinaryPath(cand)) continue;
      if (cand !== 'ffmpeg' && !fs.existsSync(cand)) continue;
      const ver = spawnSync(cand, ['-version'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
      });
      if (ver.status === 0 && ver.stdout) {
        const firstLine = ver.stdout.split(/\r?\n/)[0]?.trim() ?? '';
        if (!/^ffmpeg version\s+\S+/i.test(firstLine)) continue;
        return { available: true, ffmpegPath: cand };
      }
    } catch {
      // try next candidate
    }
  }
  return { available: false, ffmpegPath: null };
}

export interface TranscodeCacheOptions {
  cacheDir: string;
  maxCacheBytes?: number; // Default 512 MB LRU ceiling
  customFfmpegPath?: string | null;
}

/**
 * T4.1 On-Demand Local FFmpeg Decode-Failure Transcode Cache (100% Runtime External Probe).
 *
 * When Chromium <audio> raises MEDIA_ERR_DECODE (3) or MEDIA_ERR_SRC_NOT_SUPPORTED (4)
 * (for example APE, WMA, exotic ALAC containers, or unusual sample formats), this controller
 * probes the user's local FFmpeg binary at runtime (never bundled!) and transparently transcodes
 * to a cached standard 44.1kHz 16-bit Stereo WAV with LRU disk-size eviction.
 */
export class AudioTranscodeCache {
  private readonly cacheDir: string;
  private readonly maxCacheBytes: number;
  private readonly inflight = new Map<string, Promise<TranscodeFallbackResult>>();

  constructor(options: TranscodeCacheOptions) {
    this.cacheDir = options.cacheDir;
    this.maxCacheBytes = Math.max(256 * 1024, options.maxCacheBytes ?? 512 * 1024 * 1024);
  }

  public getCacheDir(): string {
    return this.cacheDir;
  }

  public async transcodeForPlayback(
    sourcePath: string,
    customFfmpegPath?: string | null
  ): Promise<TranscodeFallbackResult> {
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      return { ok: false, error: '源音频文件不存在，无法触发转码兜底' };
    }

    const stat = fs.statSync(sourcePath);
    const ext = path.extname(sourcePath).replace(/^\./, '').toUpperCase() || 'AUDIO';
    const normSrcPath =
      process.platform === 'win32'
        ? path.resolve(sourcePath).toLowerCase()
        : path.resolve(sourcePath).normalize('NFC');
    const key = crypto
      .createHash('sha256')
      .update(`${normSrcPath}|${stat.size}|${Math.round(stat.mtimeMs)}`)
      .digest('hex')
      .slice(0, 24);

    fs.mkdirSync(this.cacheDir, { recursive: true, mode: 0o700 });
    const outPath = path.join(this.cacheDir, `tc_${key}.wav`);

    // Cache hit -> touch mtime for LRU freshness
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 44) {
      try {
        const now = new Date();
        fs.utimesSync(outPath, now, now);
      } catch {
        // non-fatal
      }
      return {
        ok: true,
        outputPath: outPath,
        codecFrom: ext,
        codecTo: 'WAV (PCM 44.1kHz)',
        cached: true,
      };
    }

    const existingJob = this.inflight.get(key);
    if (existingJob) return existingJob;

    const job = this.runFfmpegTranscode(sourcePath, outPath, ext, customFfmpegPath).finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, job);
    return job;
  }

  private async runFfmpegTranscode(
    sourcePath: string,
    outPath: string,
    codecFrom: string,
    customFfmpegPath?: string | null
  ): Promise<TranscodeFallbackResult> {
    const probe = probeLocalFfmpegBinary(customFfmpegPath);
    if (!probe.available || !probe.ffmpegPath) {
      return {
        ok: false,
        codecFrom,
        error: '本机未检测到外部 FFmpeg，无法自动转码该格式（可在设置中指定 FFmpeg 路径）',
      };
    }

    const tmpOut = `${outPath}.${process.pid}.${Date.now()}.tmp.wav`;
    try {
      await execFileAsync(
        probe.ffmpegPath,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-i',
          sourcePath,
          '-vn',
          '-c:a',
          'pcm_s16le',
          '-ar',
          '44100',
          '-ac',
          '2',
          tmpOut,
        ],
        { timeout: 120_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
      );

      if (!fs.existsSync(tmpOut) || fs.statSync(tmpOut).size <= 44) {
        throw new Error('FFmpeg 转码输出为空');
      }

      fs.renameSync(tmpOut, outPath);
      this.pruneLruCache(outPath);

      return {
        ok: true,
        outputPath: outPath,
        codecFrom,
        codecTo: 'WAV (PCM 44.1kHz)',
        cached: false,
      };
    } catch (err) {
      try {
        if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
      } catch {
        // ignore cleanup failure
      }
      return {
        ok: false,
        codecFrom,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Enforces the disk cache ceiling by evicting least-recently-used transcoded files
   * while protecting the freshly written file.
   */
  public pruneLruCache(protectedFilePath?: string): { evictedFiles: number; remainingBytes: number } {
    if (!fs.existsSync(this.cacheDir)) {
      return { evictedFiles: 0, remainingBytes: 0 };
    }
    const entries = fs
      .readdirSync(this.cacheDir)
      .filter((name) => name.startsWith('tc_') && name.endsWith('.wav'))
      .map((name) => {
        const fullPath = path.join(this.cacheDir, name);
        try {
          const st = fs.statSync(fullPath);
          return { fullPath, size: st.size, mtimeMs: st.mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { fullPath: string; size: number; mtimeMs: number } => x !== null)
      .sort((a, b) => a.mtimeMs - b.mtimeMs); // Oldest first!

    let totalBytes = entries.reduce((sum, e) => sum + e.size, 0);
    let evictedFiles = 0;
    const normKey = (p: string) =>
      process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p).normalize('NFC');
    const normProtected = protectedFilePath ? normKey(protectedFilePath) : '';

    for (const item of entries) {
      if (totalBytes <= this.maxCacheBytes) break;
      if (normProtected && normKey(item.fullPath) === normProtected) continue;
      try {
        fs.unlinkSync(item.fullPath);
        totalBytes -= item.size;
        evictedFiles += 1;
      } catch {
        // Ignore locked file
      }
    }

    return { evictedFiles, remainingBytes: Math.max(0, totalBytes) };
  }
}
