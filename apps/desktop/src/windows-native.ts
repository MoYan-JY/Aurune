// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import fs from 'node:fs';
import path from 'node:path';
import {
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  nativeImage,
  powerMonitor,
} from 'electron';

function loadAuruneBrandIcon(assetsDir?: string, preferredSize: 32 | 256 = 256): Electron.NativeImage | null {
  const candidates: string[] = [];
  if (assetsDir) {
    candidates.push(path.join(assetsDir, 'brand', `aurune-icon-${preferredSize}.png`));
    candidates.push(path.join(assetsDir, 'brand', 'aurune-icon-256.png'));
  }
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'assets', 'brand', `aurune-icon-${preferredSize}.png`));
    candidates.push(path.join(process.resourcesPath, 'assets', 'brand', 'aurune-icon-256.png'));
  }
  candidates.push(path.resolve(__dirname, `../../../assets/brand/aurune-icon-${preferredSize}.png`));
  candidates.push(path.resolve(process.cwd(), `assets/brand/aurune-icon-${preferredSize}.png`));

  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) {
        const img = nativeImage.createFromPath(p);
        if (!img.isEmpty()) return img;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

function createMountainBeaconIcon(size = 32): Electron.NativeImage {
  // Draw crisp anti-aliased golden mountain-beacon icon in RGBA buffer (zero external deps!)
  const buf = Buffer.alloc(size * size * 4, 0);
  const setPx = (x: number, y: number, r: number, g: number, b: number, a: number) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= size || yi >= size) return;
    const idx = (yi * size + xi) * 4;
    const alpha = Math.max(0, Math.min(255, Math.round(a)));
    if (alpha > buf[idx + 3]) {
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = alpha;
    }
  };

  // Rounded dark harbor medallion background
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.46;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - cx + 0.5, y - cy + 0.5);
      if (d <= radius) {
        const edge = Math.min(1, radius - d + 0.5);
        setPx(x, y, 7, 13, 30, edge * 250);
      }
    }
  }

  // Mountain beacon path: M0,49 L24,2 44,42 56,19 72,49 mapped to [0..1]
  const pts: Array<[number, number]> = [
    [0.16, 0.72],
    [0.42, 0.24],
    [0.60, 0.65],
    [0.71, 0.42],
    [0.84, 0.72],
  ];
  const drawLine = (p0: [number, number], p1: [number, number], thickness: number) => {
    const x0 = p0[0] * size;
    const y0 = p0[1] * size;
    const x1 = p1[0] * size;
    const y1 = p1[1] * size;
    const steps = Math.max(12, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 3));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      for (let dy = -thickness; dy <= thickness; dy++) {
        for (let dx = -thickness; dx <= thickness; dx++) {
          const dist = Math.hypot(dx, dy);
          if (dist <= thickness) {
            const aa = Math.max(0, 1 - Math.max(0, dist - (thickness - 0.8)));
            setPx(px + dx, py + dy, 124, 232, 255, aa * 255); // Quantum Ice Cyan
          }
        }
      }
    }
  };

  const stroke = Math.max(1.2, size * 0.068);
  for (let i = 0; i < pts.length - 1; i++) {
    drawLine(pts[i], pts[i + 1], stroke);
  }

  return nativeImage.createFromBuffer(buf, { width: size, height: size });
}

function createGlyphIcon(kind: 'prev' | 'play' | 'pause' | 'next'): Electron.NativeImage {
  const size = 24;
  const buf = Buffer.alloc(size * size * 4, 0);
  const put = (x: number, y: number, r = 243, g = 235, b = 216, a = 255) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= size || yi >= size) return;
    const i = (yi * size + xi) * 4;
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = a;
  };

  if (kind === 'play') {
    for (let y = 4; y <= 19; y++) {
      const progress = 1 - Math.abs(y - 11.5) / 7.5;
      const maxX = Math.round(6 + progress * 12);
      for (let x = 6; x <= maxX; x++) put(x, y, 241, 201, 155, 255);
    }
  } else if (kind === 'pause') {
    for (let y = 5; y <= 18; y++) {
      for (let x = 6; x <= 9; x++) put(x, y, 241, 201, 155, 255);
      for (let x = 14; x <= 17; x++) put(x, y, 241, 201, 155, 255);
    }
  } else if (kind === 'prev') {
    for (let y = 5; y <= 18; y++) {
      for (let x = 5; x <= 7; x++) put(x, y);
      const progress = 1 - Math.abs(y - 11.5) / 6.5;
      const minX = Math.round(18 - progress * 9);
      for (let x = minX; x <= 18; x++) put(x, y);
    }
  } else if (kind === 'next') {
    for (let y = 5; y <= 18; y++) {
      for (let x = 16; x <= 18; x++) put(x, y);
      const progress = 1 - Math.abs(y - 11.5) / 6.5;
      const maxX = Math.round(5 + progress * 9);
      for (let x = 5; x <= maxX; x++) put(x, y);
    }
  }
  return nativeImage.createFromBuffer(buf, { width: size, height: size });
}

export interface NativeIntegrationCallbacks {
  onShowMain: () => void;
  onPlaybackCommand: (cmd: 'toggle' | 'prev' | 'next') => void;
  onToggleMiniCapsule: () => void;
  onToggleDesktopLyrics: () => void;
  onToggleDesktopLyricsLock: () => void;
  onToggleWallpaper: () => void;
  onQuit: () => void;
  onSystemResume: () => void;
  onSystemSuspend: () => void;
}

export class WindowsNativeController {
  private tray: Tray | null = null;
  private readonly callbacks: NativeIntegrationCallbacks;
  private isPlaying = false;
  private desktopLyricsLocked = true;
  private wallpaperActive = false;
  private readonly appIcon: Electron.NativeImage;
  private readonly trayIcon: Electron.NativeImage;
  private readonly iconPrev: Electron.NativeImage;
  private readonly iconPlay: Electron.NativeImage;
  private readonly iconPause: Electron.NativeImage;
  private readonly iconNext: Electron.NativeImage;

  constructor(callbacks: NativeIntegrationCallbacks, assetsDir?: string) {
    this.callbacks = callbacks;
    this.appIcon = loadAuruneBrandIcon(assetsDir, 256) ?? createMountainBeaconIcon(32);
    this.trayIcon = loadAuruneBrandIcon(assetsDir, 32) ?? this.appIcon;
    this.iconPrev = createGlyphIcon('prev');
    this.iconPlay = createGlyphIcon('play');
    this.iconPause = createGlyphIcon('pause');
    this.iconNext = createGlyphIcon('next');
  }

  public getAppIcon(): Electron.NativeImage {
    return this.appIcon;
  }

  public setupTray(): void {
    if (this.tray && !this.tray.isDestroyed()) return;
    try {
      this.tray = new Tray(this.trayIcon);
      this.tray.setToolTip('Aurune · 沉浸式音乐播放器');
      this.tray.on('click', () => this.callbacks.onShowMain());
      this.tray.on('double-click', () => this.callbacks.onShowMain());
      this.refreshTrayMenu();
    } catch {
      // Ignore in headless environments without tray
    }
  }

  public refreshTrayMenu(): void {
    if (!this.tray) return;
    const menu = Menu.buildFromTemplate([
      { label: '显示 Aurune 主窗口', click: () => this.callbacks.onShowMain() },
      { type: 'separator' },
      {
        label: this.isPlaying ? '暂停播放' : '继续播放',
        click: () => this.callbacks.onPlaybackCommand('toggle'),
      },
      { label: '上一首', click: () => this.callbacks.onPlaybackCommand('prev') },
      { label: '下一首', click: () => this.callbacks.onPlaybackCommand('next') },
      { type: 'separator' },
      { label: '迷你悬浮胶囊窗', click: () => this.callbacks.onToggleMiniCapsule() },
      { label: '开关桌面悬浮歌词', click: () => this.callbacks.onToggleDesktopLyrics() },
      {
        label: this.desktopLyricsLocked ? '解锁桌面歌词（允许拖动）' : '锁定桌面歌词（鼠标穿透）',
        click: () => this.callbacks.onToggleDesktopLyricsLock(),
      },
      {
        label: this.wallpaperActive ? '退出动态歌词壁纸模式 (Ctrl+Alt+W)' : '开启动态歌词壁纸模式 (Ctrl+Alt+W)',
        click: () => this.callbacks.onToggleWallpaper(),
      },
      { type: 'separator' },
      { label: '退出 Aurune', click: () => this.callbacks.onQuit() },
    ]);
    this.tray.setContextMenu(menu);
  }

  public updateTaskbarThumbar(mainWindow: BrowserWindow | null, playing: boolean): void {
    this.isPlaying = playing;
    this.refreshTrayMenu();
    if (!mainWindow || mainWindow.isDestroyed() || process.platform !== 'win32') return;
    try {
      mainWindow.setThumbarButtons([
        {
          tooltip: '上一首',
          icon: this.iconPrev,
          click: () => this.callbacks.onPlaybackCommand('prev'),
        },
        {
          tooltip: playing ? '暂停' : '播放',
          icon: playing ? this.iconPause : this.iconPlay,
          click: () => this.callbacks.onPlaybackCommand('toggle'),
        },
        {
          tooltip: '下一首',
          icon: this.iconNext,
          click: () => this.callbacks.onPlaybackCommand('next'),
        },
      ]);
    } catch {
      // Non-fatal if taskbar shell not ready
    }
  }

  public setDesktopLyricsLockState(locked: boolean): void {
    this.desktopLyricsLocked = locked;
    this.refreshTrayMenu();
  }

  public setWallpaperActiveState(active: boolean): void {
    this.wallpaperActive = active;
    this.refreshTrayMenu();
  }

  public registerGlobalHotkeys(enabled: boolean): void {
    globalShortcut.unregisterAll();
    if (!enabled) return;
    const safeReg = (accel: string, fn: () => void) => {
      try {
        globalShortcut.register(accel, fn);
      } catch {
        // Hotkey may already be claimed by another app
      }
    };
    safeReg('MediaPlayPause', () => this.callbacks.onPlaybackCommand('toggle'));
    safeReg('MediaNextTrack', () => this.callbacks.onPlaybackCommand('next'));
    safeReg('MediaPreviousTrack', () => this.callbacks.onPlaybackCommand('prev'));
    safeReg('CommandOrControl+Alt+L', () => this.callbacks.onToggleDesktopLyricsLock());
    safeReg('CommandOrControl+Alt+W', () => this.callbacks.onToggleWallpaper());
  }

  public attachPowerMonitor(): void {
    powerMonitor.on('suspend', () => this.callbacks.onSystemSuspend());
    powerMonitor.on('lock-screen', () => this.callbacks.onSystemSuspend());
    powerMonitor.on('resume', () => this.callbacks.onSystemResume());
    powerMonitor.on('unlock-screen', () => this.callbacks.onSystemResume());
  }

  public dispose(): void {
    globalShortcut.unregisterAll();
    this.tray?.destroy();
    this.tray = null;
  }
}
