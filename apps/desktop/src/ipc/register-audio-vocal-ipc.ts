// SPDX-License-Identifier: GPL-3.0-only

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import nodeNet from 'node:net';
import { dialog, ipcMain, net } from 'electron';
import type { AppSettings } from '@meloharbor/shared';
import { allowLocalFile, buildLocalMediaUrl } from '../protocol-core.js';
import type { DesktopIpcContext } from './types.js';

const MAX_VOCAL_ALIGN_STREAM_BYTES = 65 * 1024 * 1024;

function isPrivateOrReservedIpHost(rawHost: string): boolean {
  const clean = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;
  if (
    clean === '::1' ||
    clean === '::' ||
    clean.startsWith('fc') ||
    clean.startsWith('fd') ||
    /^fe[89ab][0-9a-f]?:/i.test(clean)
  ) {
    return true;
  }
  const v4Dec = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(clean);
  const v4Hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(clean);
  let v4 = clean;
  if (v4Dec) {
    v4 = v4Dec[1];
  } else if (v4Hex) {
    const hi = parseInt(v4Hex[1], 16);
    const lo = parseInt(v4Hex[2], 16);
    v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  if (nodeNet.isIPv4(v4)) {
    const [a, b] = v4.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  return false;
}

function isSafePublicHttpsUrl(u: URL): boolean {
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  const host = u.hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }
  if (nodeNet.isIP(host) && isPrivateOrReservedIpHost(host)) return false;
  return true;
}

async function readBoundedResponseBytes(resp: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (!resp.body) {
    return null;
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) return null;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Registers Audio / Vocal Alignment / FFmpeg Pitch-Shift / Transcode / Hi-Fi mpv IPC handlers.
 */
export function registerAudioVocalIpcHandlers(ctx: DesktopIpcContext): void {
  const { callCore, proxy, protocolPolicy } = ctx;

  ipcMain.handle(
    'audio:fetchForVocalAlign',
    async (_ev, params: { trackId?: string; url?: string; provider?: string }) => {
      try {
        const rawUrl = String(params?.url || '').trim();
        const providerHint = String(params?.provider || '').trim().toLowerCase();
        const computeBytesSig = (buf: Uint8Array): string => {
          const h = crypto.createHash('sha256');
          h.update(String(buf.byteLength));
          const sliceLen = Math.min(buf.byteLength, 32 * 1024);
          h.update(buf.subarray(0, sliceLen));
          if (buf.byteLength > 64 * 1024) {
            const mid = Math.floor(buf.byteLength / 2);
            h.update(buf.subarray(mid, Math.min(buf.byteLength, mid + 16 * 1024)));
            h.update(buf.subarray(Math.max(0, buf.byteLength - 16 * 1024)));
          }
          return `b:${buf.byteLength}:${h.digest('hex').slice(0, 16)}`;
        };
        const streamDecodeWithExternalFfmpeg = async (
          ffmpegBin: string,
          inputSource: string,
          extraInputArgs: string[] = [],
          allowNetwork = false
        ): Promise<{ left: Float32Array; right: Float32Array } | null> => {
          return new Promise<{ left: Float32Array; right: Float32Array } | null>((resolve) => {
            const chunks: Buffer[] = [];
            let totalBytes = 0;
            // Cap at 12 minutes of 16kHz stereo float32 (~92 MB max)
            const MAX_PCM_BYTES = 12 * 60 * 16000 * 2 * 4;
            const whitelist = allowNetwork ? 'file,http,https,tcp,tls,crypto' : 'file';
            const child = spawn(
              ffmpegBin,
              [
                '-v',
                'error',
                '-protocol_whitelist',
                whitelist,
                ...extraInputArgs,
                '-i',
                inputSource,
                '-vn',
                '-ac',
                '2',
                '-ar',
                '16000',
                '-f',
                'f32le',
                'pipe:1',
              ],
              { windowsHide: true }
            );
            const timer = setTimeout(() => {
              try {
                child.kill();
              } catch {
                /* ignore */
              }
              resolve(null);
            }, 15_000);
            child.stdout.on('data', (chunk: Buffer) => {
              if (totalBytes + chunk.length <= MAX_PCM_BYTES) {
                chunks.push(chunk);
                totalBytes += chunk.length;
              } else {
                try {
                  child.kill();
                } catch {
                  /* ignore */
                }
              }
            });
            child.on('error', () => {
              clearTimeout(timer);
              resolve(null);
            });
            child.on('close', (code) => {
              clearTimeout(timer);
              if (code !== 0 && totalBytes < 16000 * 8) {
                resolve(null);
                return;
              }
              const merged = Buffer.concat(chunks, totalBytes);
              const frames = Math.floor(merged.byteLength / 8);
              if (frames < 1600) {
                resolve(null);
                return;
              }
              const view = new DataView(merged.buffer, merged.byteOffset, frames * 8);
              const left = new Float32Array(frames);
              const right = new Float32Array(frames);
              for (let i = 0; i < frames; i++) {
                left[i] = view.getFloat32(i * 8, true);
                right[i] = view.getFloat32(i * 8 + 4, true);
              }
              resolve({ left, right });
            });
          });
        };

        let localFilePath: string | null = null;
        if (params?.trackId) {
          const info = await callCore<{ filePath: string | null }>('track:getLocalFilePath', {
            trackId: String(params.trackId),
          }).catch(() => null);
          if (info?.filePath && fs.existsSync(info.filePath)) {
            localFilePath = info.filePath;
          }
        }
        // 1. Local file path: if user-installed FFmpeg is available, stream-downsample to anti-aliased 16kHz stereo PCM
        if (localFilePath) {
          const stat = fs.statSync(localFilePath);
          const localSig = `f:${stat.size}:${Math.round(stat.mtimeMs)}`;
          const analysisSt = await callCore<{ ffmpegPath?: string | null }>('analysis:getStatus').catch(() => null);
          const ffmpegBin = analysisSt?.ffmpegPath;
          if (ffmpegBin && fs.existsSync(ffmpegBin)) {
            const pcmResult = await streamDecodeWithExternalFfmpeg(ffmpegBin, localFilePath);
            if (pcmResult) {
              return {
                ok: true,
                pcmLeft: pcmResult.left,
                pcmRight: pcmResult.right,
                sampleRate: 16000,
                audioContentSig: localSig,
              };
            }
          }
          if (stat.size > 0 && stat.size <= 65 * 1024 * 1024) {
            const buf = fs.readFileSync(localFilePath);
            return {
              ok: true,
              encodedBytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
              audioContentSig: localSig,
            };
          }
          return { ok: false, error: '本地无损母带体积超过 65MB 且未安装外部 FFmpeg，跳过离线解码' };
        }

        // 2. Trusted local loopback proxy stream (STRICTLY http://127.0.0.1 or http://localhost — anti-SSRF!)
        let parsedUrl: URL | null = null;
        try {
          parsedUrl = new URL(rawUrl);
        } catch {
          parsedUrl = null;
        }
        const isTrustedLoopback =
          Boolean(parsedUrl) &&
          parsedUrl!.protocol === 'http:' &&
          (parsedUrl!.hostname === '127.0.0.1' || parsedUrl!.hostname === 'localhost');

        if (isTrustedLoopback && parsedUrl) {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 12_000);
          try {
            const resp = await fetch(parsedUrl.toString(), { signal: ctrl.signal });
            if (resp.url) {
              try {
                const finalU = new URL(resp.url);
                const safeFinal =
                  finalU.protocol === 'https:' ||
                  (finalU.protocol === 'http:' &&
                    (finalU.hostname === '127.0.0.1' || finalU.hostname === 'localhost'));
                if (!safeFinal) {
                  return { ok: false, error: '已拦截回环代理的跨主机非安全重定向' };
                }
              } catch {
                return { ok: false, error: '无效的代理重定向地址' };
              }
            }
            if (!resp.ok) return { ok: false, error: `Loopback HTTP ${resp.status}` };
            const cl = Number(resp.headers.get('content-length') || 0);
            if (cl > 65 * 1024 * 1024) {
              const analysisSt = await callCore<{ ffmpegPath?: string | null }>('analysis:getStatus').catch(() => null);
              if (analysisSt?.ffmpegPath && fs.existsSync(analysisSt.ffmpegPath)) {
                const pcmResult = await streamDecodeWithExternalFfmpeg(
                  analysisSt.ffmpegPath,
                  resp.url || parsedUrl.toString(),
                  [],
                  true
                );
                if (pcmResult) {
                  return {
                    ok: true,
                    pcmLeft: pcmResult.left,
                    pcmRight: pcmResult.right,
                    sampleRate: 16000,
                    audioContentSig: `lb:${cl}:${pcmResult.left.length}`,
                  };
                }
              }
              return { ok: false, error: '本地代理流体积超限' };
            }
            const bytes = await readBoundedResponseBytes(resp, MAX_VOCAL_ALIGN_STREAM_BYTES);
            if (!bytes) {
              return { ok: false, error: '本地代理流为空或超限' };
            }
            return { ok: true, encodedBytes: bytes, audioContentSig: computeBytesSig(bytes) };
          } finally {
            clearTimeout(timer);
          }
        }

        // 3. Online HTTPS stream: anti-SSRF public-host guard + CORS-free fetch via Electron net.fetch
        if (parsedUrl && isSafePublicHttpsUrl(parsedUrl)) {
          const hostLower = parsedUrl.hostname.toLowerCase();
          const inferSafeReferer = (): string => {
            if (providerHint === 'netease' || /(?:126\.net|163\.com)$/.test(hostLower)) {
              return 'https://music.163.com/';
            }
            if (providerHint === 'qq' || /(?:qq\.com|gtimg\.cn)$/.test(hostLower)) {
              return 'https://y.qq.com/';
            }
            if (providerHint === 'kugou' || /kugou\.com$/.test(hostLower)) {
              return 'https://www.kugou.com/';
            }
            if (providerHint === 'qishui' || /(?:douyin|bytedance|byteimg|bytecdn|snssdk|luna)/.test(hostLower)) {
              return 'https://music.douyin.com/';
            }
            return `${parsedUrl!.origin}/`;
          };
          const reqHeaders: Record<string, string> = {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Referer: inferSafeReferer(),
            Accept: 'audio/*,*/*;q=0.8',
          };
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 14_000);
          try {
            let resp = await net.fetch(rawUrl, { signal: ctrl.signal, headers: reqHeaders });
            if (resp.status === 403 || resp.status === 401) {
              resp = await net.fetch(rawUrl, {
                signal: ctrl.signal,
                headers: { 'User-Agent': reqHeaders['User-Agent'], Accept: reqHeaders.Accept },
              });
            }
            if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
            if (resp.url) {
              try {
                if (!isSafePublicHttpsUrl(new URL(resp.url))) {
                  return { ok: false, error: '已拒绝 HTTPS 降级重定向或内网地址' };
                }
              } catch {
                return { ok: false, error: '无效的重定向地址' };
              }
            }
            const cl = Number(resp.headers.get('content-length') || 0);
            if (cl > MAX_VOCAL_ALIGN_STREAM_BYTES) {
              const analysisSt = await callCore<{ ffmpegPath?: string | null }>('analysis:getStatus').catch(() => null);
              if (analysisSt?.ffmpegPath && fs.existsSync(analysisSt.ffmpegPath)) {
                const pcmResult = await streamDecodeWithExternalFfmpeg(
                  analysisSt.ffmpegPath,
                  resp.url || rawUrl,
                  [
                    '-user_agent',
                    reqHeaders['User-Agent'],
                    '-headers',
                    `Referer: ${reqHeaders.Referer}\r\n`,
                  ],
                  true
                );
                if (pcmResult) {
                  return {
                    ok: true,
                    pcmLeft: pcmResult.left,
                    pcmRight: pcmResult.right,
                    sampleRate: 16000,
                    audioContentSig: `https:${cl}:${pcmResult.left.length}`,
                  };
                }
              }
              return { ok: false, error: '在线流体积超限' };
            }
            const bytes = await readBoundedResponseBytes(resp, MAX_VOCAL_ALIGN_STREAM_BYTES);
            if (!bytes) {
              return { ok: false, error: '在线流为空或超限' };
            }
            return { ok: true, encodedBytes: bytes, audioContentSig: computeBytesSig(bytes) };
          } finally {
            clearTimeout(timer);
          }
        }
        return { ok: false, error: '不支持的音频对齐源地址' };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  // Beat/Key Analysis, Pitch Shift & Hi-Fi WASAPI
  proxy('analysis:getBeatGrid', 'analysis:getBeatGrid', (trackId) => ({ trackId }));
  proxy('analysis:requestTrack', 'analysis:requestTrack', (trackId, options) => ({
    trackId,
    ...((options as Record<string, unknown>) ?? {}),
  }));
  proxy('analysis:getStatus', 'analysis:getStatus');

  ipcMain.handle('analysis:setFfmpegPath', async (_ev, ffmpegPath?: string) => {
    if (typeof ffmpegPath === 'string' && ffmpegPath.trim()) {
      throw new Error('安全策略拦截：渲染进程不允许指定外部 FFmpeg 可执行文件路径');
    }
    return callCore('analysis:setFfmpegPath', { ffmpegPath: '' });
  });
  proxy('analysis:removeModel', 'analysis:removeModel', (modelId) => ({ modelId }));

  ipcMain.handle(
    'analysis:verifyOrInstallModel',
    async (_ev, modelId: 'beat_key_onnx' | 'demucs_stem_onnx', localModelPath?: string) => {
      let chosenPath = localModelPath;
      const mainWindow = ctx.getMainWindow();
      if (!chosenPath && mainWindow) {
        const res = await dialog.showOpenDialog(mainWindow, {
          title: '选择本地可选 ONNX 模型文件（SHA-256 校验安装）',
          properties: ['openFile'],
          filters: [{ name: 'ONNX 模型', extensions: ['onnx'] }],
        });
        if (!res.canceled && res.filePaths[0]) {
          chosenPath = res.filePaths[0];
        }
      }
      return callCore('analysis:verifyOrInstallModel', {
        modelId,
        localModelPath: chosenPath ?? '',
      });
    }
  );

  ipcMain.handle('analysis:renderPitchShift', async (_ev, trackId: string, semitones: number) => {
    const res = await callCore<{
      ok: boolean;
      outputPath?: string;
      method: 'ffmpeg_rubberband' | 'webaudio_fallback';
      message?: string;
    }>('analysis:renderPitchShift', { trackId, semitones });
    if (res.ok && res.outputPath) {
      allowLocalFile(protocolPolicy, res.outputPath);
      return {
        ok: true,
        shiftedUrl: buildLocalMediaUrl(res.outputPath, protocolPolicy.capabilityToken),
        method: res.method,
        message: res.message,
      };
    }
    return {
      ok: res.ok,
      method: res.method,
      message: res.message,
    };
  });

  ipcMain.handle('hifi:getStatus', () => ctx.getHifiCtrl().getStatus());
  ipcMain.handle('hifi:probeMpv', async (_ev, customPath?: string) => {
    // SECURITY: Renderer must never dictate arbitrary executables to launch.
    if (typeof customPath === 'string' && customPath.trim()) {
      throw new Error('安全策略拦截：渲染进程不允许指定外部 mpv 可执行文件路径');
    }
    return ctx.getHifiCtrl().probe(ctx.getApprovedExternalMpvPath());
  });

  let hifiLoadSeq = 0;
  ipcMain.handle('hifi:loadAndPlay', async (_ev, trackId: string, startSec?: number) => {
    const hifiCtrl = ctx.getHifiCtrl();
    const seq = ++hifiLoadSeq;
    const settings = await callCore<AppSettings>('settings:get');
    const resolved = await callCore<{ ok: boolean; sourcePathOrUrl?: string; error?: string }>(
      'hifi:resolveTrackSource',
      { trackId }
    );
    // Finding an online source takes time: a song chosen meanwhile must not be replaced by this older one
    if (seq !== hifiLoadSeq) return hifiCtrl.getStatus();
    if (!resolved.ok || !resolved.sourcePathOrUrl) {
      return {
        ...hifiCtrl.getStatus(),
        active: false,
        lastError: resolved.error || '无法解析 Hi-Fi 音源路径',
      };
    }
    return hifiCtrl.loadAndPlay({
      sourcePathOrUrl: resolved.sourcePathOrUrl,
      startSec,
      customMpvPath: ctx.getApprovedExternalMpvPath(),
      exclusiveMode: settings.audio.hifi?.exclusiveMode ?? true,
      audioDevice: settings.audio.hifi?.audioDevice || null,
    });
  });

  ipcMain.handle('hifi:command', (_ev, command: 'play' | 'pause' | 'seek' | 'stop' | 'fadeOut', value?: number) => {
    if (command === 'stop') hifiLoadSeq += 1;
    return ctx.getHifiCtrl().command(command, value);
  });

  ipcMain.handle('audio:transcodeFallback', async (_ev, trackId: string) => {
    const info = await callCore<{ filePath: string | null }>('track:getLocalFilePath', { trackId });
    if (!info?.filePath) {
      return { ok: false, error: '当前曲目非本地文件或路径已缺失，无法执行本地转码兜底' };
    }
    const res = await ctx
      .getTranscodeCache()
      .transcodeForPlayback(info.filePath, ctx.getApprovedExternalFfmpegPath());
    if (res.ok && res.outputPath) {
      allowLocalFile(protocolPolicy, res.outputPath);
      return {
        ...res,
        url: buildLocalMediaUrl(res.outputPath, protocolPolicy.capabilityToken),
      };
    }
    return res;
  });
}
