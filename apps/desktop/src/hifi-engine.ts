// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import type { HiFiRuntimeStatus } from '@meloharbor/shared';

const WINDOWS_MPV_CANDIDATES = [
  'D:\\Tools\\mpv\\mpv.exe',
  'C:\\Tools\\mpv\\mpv.exe',
  'C:\\Program Files\\mpv\\mpv.exe',
  'C:\\mpv\\mpv.exe',
  'mpv',
];

const MACOS_MPV_CANDIDATES = [
  '/opt/homebrew/bin/mpv',
  '/usr/local/bin/mpv',
  '/Applications/mpv.app/Contents/MacOS/mpv',
  'mpv',
];

export function getDefaultMpvCandidates(platform: NodeJS.Platform = process.platform): string[] {
  return platform === 'darwin' ? [...MACOS_MPV_CANDIDATES] : [...WINDOWS_MPV_CANDIDATES];
}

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
  if (process.platform === 'win32' && trimmed.indexOf(':', 2) !== -1) return false;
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

function sanitizeAudioDeviceRaw(raw: string | undefined | null, prefix: 'wasapi/' | 'coreaudio/'): string {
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
  if (cleaned.startsWith(prefix)) return cleaned;
  // Strip mismatched platform prefix if any
  const stripped = cleaned.replace(/^(wasapi|coreaudio)\//i, '');
  if (!stripped) return 'auto';
  return `${prefix}${stripped}`;
}

/**
 * Strictly sanitizes WASAPI device identifiers before passing to external mpv CLI
 * so command-line injection, flag smuggling (`--...`), or control characters are impossible.
 */
export function sanitizeWasapiDeviceName(raw: string | undefined | null): string {
  return sanitizeAudioDeviceRaw(raw, 'wasapi/');
}

/**
 * Strictly sanitizes macOS CoreAudio device identifiers (`coreaudio/...`) before passing to external mpv CLI.
 */
export function sanitizeCoreAudioDeviceName(raw: string | undefined | null): string {
  return sanitizeAudioDeviceRaw(raw, 'coreaudio/');
}

/**
 * Creates a secure, owner-only (`0o700`) IPC endpoint for external mpv:
 * - Windows: Named Pipe `\\.\pipe\meloharbor-hifi-...`
 * - macOS/POSIX: Unix Domain Socket inside a `0o700` `mkdtempSync` private directory
 *   (NEVER places a bare socket in shared `/tmp` — prevents local processes from connecting and running mpv `run` commands,
 *    and strictly guarantees `< 104` bytes for macOS `sun_path`!).
 */
export function createPrivateMpvIpcEndpoint(
  platform: NodeJS.Platform = process.platform
): { socketPath: string; cleanupDir: string | null } {
  const nonce = crypto.randomBytes(6).toString('hex');
  if (platform === 'win32') {
    return {
      socketPath: `\\\\.\\pipe\\meloharbor-hifi-${process.pid}-${nonce}`,
      cleanupDir: null,
    };
  }

  let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-hifi-'));
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // non-fatal on virtual FS
  }
  let socketPath = path.join(dir, 's.sock');
  // macOS sockaddr_un.sun_path hard limit is 104 bytes (including NUL terminator)
  if (Buffer.byteLength(socketPath, 'utf8') >= 103 && fs.existsSync('/tmp')) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    dir = fs.mkdtempSync('/tmp/ah-');
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // non-fatal
    }
    socketPath = path.join(dir, 's.sock');
  }
  return { socketPath, cleanupDir: dir };
}

export function buildMpvExclusiveArgs(params: {
  pipeName: string;
  exclusiveMode: boolean;
  audioDevice?: string | null;
  platform?: NodeJS.Platform;
}): string[] {
  const plat = params.platform ?? process.platform;
  const isMac = plat === 'darwin';
  const safeDevice = isMac
    ? sanitizeCoreAudioDeviceName(params.audioDevice)
    : sanitizeWasapiDeviceName(params.audioDevice);
  const args = [
    '--no-config',
    '--no-video',
    '--af=',
    '--replaygain=no',
    '--volume=100',
    '--idle=yes',
    '--keep-open=yes',
    isMac ? '--ao=coreaudio' : '--ao=wasapi',
    `--audio-exclusive=${params.exclusiveMode ? 'yes' : 'no'}`,
    ...(isMac && params.exclusiveMode ? ['--coreaudio-change-physical-format=yes'] : []),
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
  for (const c of getDefaultMpvCandidates()) {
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
  /** Estimated external mpv WASAPI/CoreAudio buffer + audio-delay + IPC pipeline latency in seconds */
  outputLatencySec?: number;
  /** True-Sync v2.2: Set true on seek / load / pause-resume so renderer PlaybackClock Hard-Snaps cleanly */
  forceSnap?: boolean;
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
  private socketCleanupDir: string | null = null;
  private activeExclusiveMode: boolean | null = null;
  private activeAudioDeviceKey: string | null = null;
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
  private mpvAudioDelaySec = 0;
  private isPaused = true;
  private reqId = 1;
  private pendingSeekTimer: ReturnType<typeof setTimeout> | null = null;
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  /** `--keep-open` holds a finished song at its end instead of sending `end-file`. */
  private eofReached = false;
  private starting: Promise<boolean> | null = null;
  private loadSeq = 0;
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
      lastError: p.available
        ? null
        : process.platform === 'darwin'
          ? '未在本机探测到 mpv（可在终端运行 brew install mpv 或在设置中指定路径；默认使用内置 WebAudio 引擎）'
          : '未在本机探测到 mpv.exe（可在设置中手动指定路径；默认使用内置 WebAudio 引擎）',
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
    // A second request while the player is still starting waits for it instead of starting another one
    while (this.starting) await this.starting.catch(() => false);
    const mine = this.startSession(options);
    this.starting = mine;
    try {
      return await mine;
    } finally {
      if (this.starting === mine) this.starting = null;
    }
  }

  private async startSession(options: {
    customPath?: string | null;
    exclusiveMode: boolean;
    audioDevice?: string | null;
  }): Promise<boolean> {
    const desiredDeviceKey =
      process.platform === 'darwin'
        ? sanitizeCoreAudioDeviceName(options.audioDevice)
        : sanitizeWasapiDeviceName(options.audioDevice);
    if (
      this.child &&
      !this.child.killed &&
      this.socket &&
      !this.socket.destroyed &&
      this.activeExclusiveMode === options.exclusiveMode &&
      this.activeAudioDeviceKey === desiredDeviceKey
    ) {
      return true;
    }

    const p = this.probe(options.customPath);
    if (!p.available || !p.mpvPath) {
      return false;
    }

    this.stop();

    const ipcEndpoint = createPrivateMpvIpcEndpoint();
    this.pipeName = ipcEndpoint.socketPath;
    this.socketCleanupDir = ipcEndpoint.cleanupDir;
    this.activeExclusiveMode = options.exclusiveMode;
    this.activeAudioDeviceKey = desiredDeviceKey;
    const args = buildMpvExclusiveArgs({
      pipeName: this.pipeName,
      exclusiveMode: options.exclusiveMode,
      audioDevice: options.audioDevice,
    });

    // Non-detached child with piped stdin so OS tears down mpv cleanly if parent crashes (no DAC deadlock!)
    const child = spawn(p.mpvPath, args, {
      detached: false,
      stdio: ['pipe', 'ignore', 'pipe'],
      windowsHide: true,
    });
    this.child = child;

    child.on('exit', () => {
      // A player stopped earlier may exit after its replacement has started; it must not tear that one down
      if (this.child !== child) return;
      this.child = null;
      this.socket?.destroy();
      this.socket = null;
      this.cleanupSocketDir();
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
        this.sendIpc(['observe_property', 5, 'audio-delay']);
        this.sendIpc(['observe_property', 6, 'eof-reached']);
        this.status = {
          ...this.status,
          active: true,
          exclusiveActive: options.exclusiveMode,
          deviceLabel:
            process.platform === 'darwin'
              ? sanitizeCoreAudioDeviceName(options.audioDevice)
              : sanitizeWasapiDeviceName(options.audioDevice),
          lastError: null,
        };
        this.onStatus({ ...this.status });
        return true;
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    this.stop();
    this.status = {
      ...this.status,
      lastError: process.platform === 'darwin' ? 'MPV Unix Socket IPC 连接超时' : 'MPV Named Pipe IPC 连接超时',
    };
    this.onStatus({ ...this.status });
    return false;
  }

  private attachSocketListeners(sock: net.Socket): void {
    let buffer = '';
    sock.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      if (buffer.length > 256 * 1024) {
        buffer = buffer.slice(-16 * 1024);
      }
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
              // At the end of a song mpv plays out its buffer and then pauses by itself
              const ended = msg.data && this.eofReached && !this.isPaused;
              this.isPaused = msg.data;
              this.emitClock(true);
              if (ended) this.onTrackEnded();
            } else if (msg.name === 'eof-reached') {
              this.eofReached = msg.data === true;
            } else if (msg.name === 'audio-delay' && typeof msg.data === 'number' && Number.isFinite(msg.data)) {
              this.mpvAudioDelaySec = Math.max(-0.5, Math.min(1.0, msg.data));
              this.emitClock(false);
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
          } else if (msg.event === 'playback-restart' || msg.event === 'seek') {
            this.emitClock(true);
          } else if (msg.event === 'end-file' && msg.reason === 'eof') {
            this.onTrackEnded();
          }
        } catch {
          // ignore malformed partial JSON
        }
      }
    });
  }

  private emitClock(forceSnap = false): void {
    // WASAPI/CoreAudio exclusive buffer (~32ms) or shared buffer (~55ms) + ~8ms IPC latency + observed mpv audio-delay
    const baseBufferSec = this.status.exclusiveActive ? 0.04 : 0.063;
    const estimatedLatencySec = Math.max(0, Math.min(1.5, baseBufferSec + this.mpvAudioDelaySec));
    this.onClock({
      positionSec: this.lastPosSec,
      durationSec: this.lastDurSec,
      playing: !this.isPaused,
      outputLatencySec: estimatedLatencySec,
      forceSnap,
      sampleRate: this.status.sampleRate,
      bitDepth: this.status.bitDepth,
      codec: this.status.codec,
    });
  }

  private clearPendingSeekTimer(): void {
    if (this.pendingSeekTimer !== null) {
      clearTimeout(this.pendingSeekTimer);
      this.pendingSeekTimer = null;
    }
  }

  public async loadAndPlay(params: {
    sourcePathOrUrl: string;
    startSec?: number;
    customMpvPath?: string | null;
    exclusiveMode: boolean;
    audioDevice?: string | null;
  }): Promise<HiFiRuntimeStatus> {
    this.clearPendingSeekTimer();
    const seq = ++this.loadSeq;
    const rawTarget = String(params.sourcePathOrUrl ?? '').trim();
    const isSafeHttp = /^https?:\/\//i.test(rawTarget);
    const isSafeLocalPath = path.isAbsolute(rawTarget) && !rawTarget.startsWith('-');
    if (!rawTarget || /[\0\r\n]/.test(rawTarget) || (!isSafeHttp && !isSafeLocalPath)) {
      this.status = { ...this.status, lastError: 'Hi-Fi 播放目标路径或协议不合法，已拒绝加载' };
      this.onStatus({ ...this.status });
      return this.getStatus();
    }

    const ok = await this.ensureStarted({
      customPath: params.customMpvPath,
      exclusiveMode: params.exclusiveMode,
      audioDevice: params.audioDevice,
    });
    // A newer song was requested while the player was starting
    if (!ok || seq !== this.loadSeq) return this.getStatus();

    this.eofReached = false;

    this.sendIpc(['loadfile', rawTarget, 'replace']);
    this.sendIpc(['set_property', 'pause', false]);
    if (params.startSec && Number.isFinite(params.startSec) && params.startSec > 0.2) {
      const targetSec = params.startSec;
      this.pendingSeekTimer = setTimeout(() => {
        this.pendingSeekTimer = null;
        this.lastPosSec = targetSec;
        this.sendIpc(['seek', targetSec, 'absolute']);
        this.emitClock(true);
      }, 180);
    } else {
      this.lastPosSec = 0;
      this.emitClock(true);
    }
    this.isPaused = false;
    return this.getStatus();
  }

  public command(cmd: 'play' | 'pause' | 'seek' | 'stop' | 'fadeOut', value?: number): HiFiRuntimeStatus {
    if (cmd === 'stop') {
      this.loadSeq += 1;
      this.stop();
      return this.getStatus();
    }
    if (!this.socket || this.socket.destroyed) return this.getStatus();
    if (cmd === 'fadeOut') {
      this.fadeOutAndPause(value);
      return this.getStatus();
    }
    if (cmd === 'play') {
      if (this.eofReached) {
        this.eofReached = false;
        this.lastPosSec = 0;
        this.sendIpc(['seek', 0, 'absolute']);
      }
      this.isPaused = false;
      this.sendIpc(['set_property', 'pause', false]);
    } else if (cmd === 'pause') {
      this.clearPendingSeekTimer();
      this.isPaused = true;
      this.sendIpc(['set_property', 'pause', true]);
    } else if (cmd === 'seek' && typeof value === 'number' && Number.isFinite(value)) {
      this.clearPendingSeekTimer();
      this.lastPosSec = Math.max(0, value);
      this.sendIpc(['seek', this.lastPosSec, 'absolute']);
    }
    this.emitClock(true);
    return this.getStatus();
  }

  /** Sleep timer: fades to silence, pauses, and leaves the volume as it was for the next play. */
  private fadeOutAndPause(seconds = 10): void {
    this.clearFadeTimer();
    const durationMs = Math.max(1, Math.min(60, Number.isFinite(seconds) ? seconds : 10)) * 1000;
    const startedAt = Date.now();
    this.fadeTimer = setInterval(() => {
      const left = 1 - (Date.now() - startedAt) / durationMs;
      if (left > 0) {
        this.sendIpc(['set_property', 'volume', Math.round(left * 1000) / 10]);
        return;
      }
      this.clearFadeTimer();
      this.command('pause');
      this.sendIpc(['set_property', 'volume', 100]);
    }, 100);
  }

  private clearFadeTimer(): void {
    if (this.fadeTimer === null) return;
    clearInterval(this.fadeTimer);
    this.fadeTimer = null;
  }

  private cleanupSocketDir(): void {
    const dir = this.socketCleanupDir;
    this.socketCleanupDir = null;
    if (dir && fs.existsSync(dir)) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // non-fatal
      }
    }
  }

  public stop(): void {
    this.clearPendingSeekTimer();
    this.clearFadeTimer();
    this.eofReached = false;
    if (this.socket && !this.socket.destroyed) {
      this.sendIpc(['quit']);
      this.socket.destroy();
    }
    this.socket = null;
    const proc = this.child;
    this.child = null;
    if (proc && !proc.killed) {
      try {
        proc.stdin?.end();
      } catch {
        // ignore
      }
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      // 800ms SIGKILL safety net so external mpv never orphans & holds CoreAudio/WASAPI Hog Mode!
      const killTimer = setTimeout(() => {
        if (!proc.killed && proc.exitCode === null) {
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
      }, 800);
      killTimer.unref?.();
    }
    this.cleanupSocketDir();
    this.activeExclusiveMode = null;
    this.activeAudioDeviceKey = null;
    this.mpvAudioDelaySec = 0;
    this.isPaused = true;
    this.status = {
      ...this.status,
      active: false,
      exclusiveActive: false,
    };
    this.onStatus({ ...this.status });
  }
}
