// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import type { HiFiRuntimeStatus } from '@meloharbor/shared';

const DEFAULT_MPV_CANDIDATES = [
  'D:\\Tools\\mpv\\mpv.exe',
  'C:\\Tools\\mpv\\mpv.exe',
  'C:\\Program Files\\mpv\\mpv.exe',
  'C:\\mpv\\mpv.exe',
  'mpv',
];

const ALLOWED_MPV_BASENAMES = new Set(['mpv.exe', 'mpv.com', 'mpv']);

/**
 * Strictly validates that an mpv candidate is a local regular `mpv.exe` / `mpv` executable.
 * Blocks UNC/SMB paths, ADS, scripts (.bat/.cmd/.ps1), symlinks to non-mpv binaries, and arbitrary executables.
 */
export function isSafeMpvBinaryPath(rawPath: string | null | undefined): boolean {
  const trimmed = String(rawPath ?? '').trim();
  if (!trimmed || trimmed.length > 512) return false;
  if (/[\0\r\n"'`$;&|<>]/.test(trimmed)) return false;
  if (trimmed === 'mpv') return true;
  if (/^(\\\\|\/\/)/.test(trimmed)) return false;
  if (trimmed.indexOf(':', 2) !== -1) return false;
  if (/(^|[\\/])\.\.([\\/]|$)/.test(trimmed)) return false;
  if (!path.isAbsolute(trimmed)) return false;
  if (!ALLOWED_MPV_BASENAMES.has(path.basename(trimmed).toLowerCase())) return false;
  try {
    const resolved = fs.realpathSync(trimmed);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return false;
    return ALLOWED_MPV_BASENAMES.has(path.basename(resolved).toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Strictly sanitizes WASAPI device identifiers before passing to external mpv CLI
 * so command-line injection, flag smuggling (`--...`), or control characters are impossible.
 */
export function sanitizeWasapiDeviceName(raw: string | undefined | null): string {
  const input = String(raw ?? '').trim();
  if (!input || input.toLowerCase() === 'auto' || input.toLowerCase() === 'default') {
    return 'auto';
  }
  // Reject leading CLI flag smuggling (`--...`) outright
  if (input.startsWith('-')) {
    return 'auto';
  }
  // Strip control chars, newlines, quotes, shell metacharacters, and `=`
  const cleaned = input
    .replace(/[\r\n\t\0"'`$;&|<>\\*?[\]=]+/g, '')
    .replace(/^[-]+/, '')
    .trim()
    .slice(0, 120);
  if (!cleaned) return 'auto';
  if (cleaned.startsWith('wasapi/')) return cleaned;
  return `wasapi/${cleaned}`;
}

export function buildMpvExclusiveArgs(params: {
  pipeName: string;
  exclusiveMode: boolean;
  audioDevice?: string | null;
}): string[] {
  const safeDevice = sanitizeWasapiDeviceName(params.audioDevice);
  const args = [
    '--no-config',
    '--no-video',
    '--af=',
    '--replaygain=no',
    '--volume=100',
    '--idle=yes',
    '--keep-open=yes',
    '--ao=wasapi',
    `--audio-exclusive=${params.exclusiveMode ? 'yes' : 'no'}`,
    `--input-ipc-server=${params.pipeName}`,
  ];
  if (safeDevice !== 'auto') {
    args.push(`--audio-device=${safeDevice}`);
  }
  return args;
}

export function probeMpvBinary(customPath?: string | null): {
  available: boolean;
  mpvPath: string | null;
  mpvVersion: string | null;
} {
  const candidates: string[] = [];
  if (customPath && isSafeMpvBinaryPath(customPath)) candidates.push(customPath.trim());
  if (process.env.MELOHARBOR_MPV_PATH && isSafeMpvBinaryPath(process.env.MELOHARBOR_MPV_PATH)) {
    candidates.push(process.env.MELOHARBOR_MPV_PATH.trim());
  }
  for (const c of DEFAULT_MPV_CANDIDATES) {
    if (!candidates.includes(c)) candidates.push(c);
  }

  for (const candidate of candidates) {
    try {
      if (!isSafeMpvBinaryPath(candidate)) continue;
      if (candidate !== 'mpv' && !fs.existsSync(candidate)) continue;
      const res = spawnSync(candidate, ['--version'], {
        encoding: 'utf8',
        timeout: 3000,
        windowsHide: true,
      });
      if (res.status === 0 && res.stdout) {
        const firstLine = res.stdout.split(/\r?\n/)[0]?.trim() ?? '';
        const verMatch = /^mpv\s+([^\s]+)/i.exec(firstLine);
        if (!verMatch) continue;
        return {
          available: true,
          mpvPath: candidate,
          mpvVersion: verMatch[1],
        };
      }
    } catch {
      // try next candidate
    }
  }

  return { available: false, mpvPath: null, mpvVersion: null };
}

export interface HiFiClockEvent {
  positionSec: number;
  durationSec: number;
  playing: boolean;
  sampleRate?: number;
  bitDepth?: number;
  codec?: string;
}

/**
 * Optional External MPV WASAPI Exclusive Bit-Perfect Controller (T2.4):
 * - Runtime-only probe; NEVER bundles or links mpv!
 * - Named Pipe JSON IPC (`\\.\pipe\meloharbor-hifi-...`)
 * - Streams real-time position & audio-params back to renderer's playbackClock
 */
export class HiFiMpvController {
  private child: ChildProcess | null = null;
  private socket: net.Socket | null = null;
  private pipeName = '';
  private status: HiFiRuntimeStatus = {
    available: false,
    active: false,
    mpvPath: null,
    mpvVersion: null,
    exclusiveActive: false,
    lastError: null,
  };
  private lastPosSec = 0;
  private lastDurSec = 0;
  private isPaused = true;
  private reqId = 1;
  private readonly onClock: (ev: HiFiClockEvent) => void;
  private readonly onStatus: (st: HiFiRuntimeStatus) => void;
  private readonly onTrackEnded: () => void;

  constructor(callbacks: {
    onClock: (ev: HiFiClockEvent) => void;
    onStatus: (st: HiFiRuntimeStatus) => void;
    onTrackEnded: () => void;
  }) {
    this.onClock = callbacks.onClock;
    this.onStatus = callbacks.onStatus;
    this.onTrackEnded = callbacks.onTrackEnded;
  }

  public probe(customPath?: string | null): HiFiRuntimeStatus {
    const p = probeMpvBinary(customPath);
    this.status = {
      ...this.status,
      available: p.available,
      mpvPath: p.mpvPath,
      mpvVersion: p.mpvVersion,
      lastError: p.available ? null : '未在本机探测到 mpv.exe（可在设置中手动指定路径；默认使用内置 WebAudio 引擎）',
    };
    return { ...this.status };
  }

  public getStatus(): HiFiRuntimeStatus {
    return { ...this.status };
  }

  private sendIpc(command: unknown[]): void {
    if (!this.socket || this.socket.destroyed) return;
    const payload = JSON.stringify({ command, request_id: this.reqId++ }) + '\n';
    try {
      this.socket.write(payload);
    } catch {
      // ignore transient write error
    }
  }

  private async ensureStarted(options: {
    customPath?: string | null;
    exclusiveMode: boolean;
    audioDevice?: string | null;
  }): Promise<boolean> {
    if (this.child && !this.child.killed && this.socket && !this.socket.destroyed) {
      return true;
    }

    const p = this.probe(options.customPath);
    if (!p.available || !p.mpvPath) {
      return false;
    }

    this.stop();

    const nonce = crypto.randomBytes(6).toString('hex');
    this.pipeName = `\\\\.\\pipe\\meloharbor-hifi-${process.pid}-${nonce}`;
    const args = buildMpvExclusiveArgs({
      pipeName: this.pipeName,
      exclusiveMode: options.exclusiveMode,
      audioDevice: options.audioDevice,
    });

    const child = spawn(p.mpvPath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    this.child = child;

    child.on('exit', () => {
      this.child = null;
      this.socket?.destroy();
      this.socket = null;
      this.status = { ...this.status, active: false, exclusiveActive: false };
      this.onStatus({ ...this.status });
    });

    // Wait up to 2.5s for Named Pipe IPC server to become ready
    for (let attempt = 0; attempt < 25; attempt++) {
      if (!this.child || this.child.killed) return false;
      const connected = await new Promise<net.Socket | null>((resolve) => {
        const sock = net.createConnection(this.pipeName);
        sock.once('connect', () => resolve(sock));
        sock.once('error', () => {
          sock.destroy();
          resolve(null);
        });
      });
      if (connected) {
        this.socket = connected;
        this.attachSocketListeners(connected);
        this.sendIpc(['observe_property', 1, 'time-pos']);
        this.sendIpc(['observe_property', 2, 'duration']);
        this.sendIpc(['observe_property', 3, 'pause']);
        this.sendIpc(['observe_property', 4, 'audio-params']);
        this.status = {
          ...this.status,
          active: true,
          exclusiveActive: options.exclusiveMode,
          deviceLabel: sanitizeWasapiDeviceName(options.audioDevice),
          lastError: null,
        };
        this.onStatus({ ...this.status });
        return true;
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    this.stop();
    this.status = { ...this.status, lastError: 'MPV Named Pipe IPC 连接超时' };
    this.onStatus({ ...this.status });
    return false;
  }

  private attachSocketListeners(sock: net.Socket): void {
    let buffer = '';
    sock.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let nl = buffer.indexOf('\n');
      while (nl >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf('\n');
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as {
            event?: string;
            name?: string;
            data?: unknown;
            reason?: string;
          };
          if (msg.event === 'property-change') {
            if (msg.name === 'time-pos' && typeof msg.data === 'number') {
              this.lastPosSec = msg.data;
              this.emitClock();
            } else if (msg.name === 'duration' && typeof msg.data === 'number') {
              this.lastDurSec = msg.data;
              this.emitClock();
            } else if (msg.name === 'pause' && typeof msg.data === 'boolean') {
              this.isPaused = msg.data;
              this.emitClock();
            } else if (msg.name === 'audio-params' && msg.data && typeof msg.data === 'object') {
              const ap = msg.data as { samplerate?: number; format?: string };
              const bitDepth =
                ap.format && /32|float/.test(ap.format)
                  ? 32
                  : ap.format && /24/.test(ap.format)
                    ? 24
                    : 16;
              this.status = {
                ...this.status,
                sampleRate: ap.samplerate,
                bitDepth,
                codec: ap.format,
              };
              this.onStatus({ ...this.status });
            }
          } else if (msg.event === 'end-file' && msg.reason === 'eof') {
            this.onTrackEnded();
          }
        } catch {
          // ignore malformed partial JSON
        }
      }
    });
  }

  private emitClock(): void {
    this.onClock({
      positionSec: this.lastPosSec,
      durationSec: this.lastDurSec,
      playing: !this.isPaused,
      sampleRate: this.status.sampleRate,
      bitDepth: this.status.bitDepth,
      codec: this.status.codec,
    });
  }

  public async loadAndPlay(params: {
    sourcePathOrUrl: string;
    startSec?: number;
    customMpvPath?: string | null;
    exclusiveMode: boolean;
    audioDevice?: string | null;
  }): Promise<HiFiRuntimeStatus> {
    const ok = await this.ensureStarted({
      customPath: params.customMpvPath,
      exclusiveMode: params.exclusiveMode,
      audioDevice: params.audioDevice,
    });
    if (!ok) return this.getStatus();

    this.sendIpc(['loadfile', params.sourcePathOrUrl, 'replace']);
    this.sendIpc(['set_property', 'pause', false]);
    if (params.startSec && params.startSec > 0.2) {
      setTimeout(() => {
        this.sendIpc(['seek', params.startSec, 'absolute']);
      }, 180);
    }
    this.isPaused = false;
    return this.getStatus();
  }

  public command(cmd: 'play' | 'pause' | 'seek' | 'stop', value?: number): HiFiRuntimeStatus {
    if (cmd === 'stop') {
      this.stop();
      return this.getStatus();
    }
    if (!this.socket || this.socket.destroyed) return this.getStatus();
    if (cmd === 'play') {
      this.isPaused = false;
      this.sendIpc(['set_property', 'pause', false]);
    } else if (cmd === 'pause') {
      this.isPaused = true;
      this.sendIpc(['set_property', 'pause', true]);
    } else if (cmd === 'seek' && typeof value === 'number') {
      this.lastPosSec = Math.max(0, value);
      this.sendIpc(['seek', this.lastPosSec, 'absolute']);
    }
    this.emitClock();
    return this.getStatus();
  }

  public stop(): void {
    if (this.socket && !this.socket.destroyed) {
      this.sendIpc(['quit']);
      this.socket.destroy();
    }
    this.socket = null;
    if (this.child && !this.child.killed) {
      try {
        this.child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    this.child = null;
    this.isPaused = true;
    this.status = {
      ...this.status,
      active: false,
      exclusiveActive: false,
    };
    this.onStatus({ ...this.status });
  }
}
