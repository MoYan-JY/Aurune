// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  nativeImage,
  powerMonitor,
  type MenuItemConstructorOptions,
} from 'electron';
import type { MacMenuBarLyricsMode, MasterFxPresetId } from '@meloharbor/shared';
import { formatMacMenuBarLyric } from './macos-security.js';

export { formatMacMenuBarLyric };

export interface MacNativeCallbacks {
  onShowMain: () => void;
  onPlaybackCommand: (cmd: 'toggle' | 'prev' | 'next') => void;
  onToggleMiniCapsule: () => void;
  onToggleDesktopLyrics: () => void;
  onToggleDesktopLyricsLock: () => void;
  onOpenSettings: () => void;
  onNavigate: (page: 'home' | 'library' | 'stage') => void;
  onSelectMasterFxPreset: (preset: MasterFxPresetId) => void;
  onSetMenuBarLyricsMode: (mode: MacMenuBarLyricsMode) => void;
  onCheckForUpdates: () => void;
  onOpenExternalUrl: (url: string) => void;
  onQuit: () => void;
  onSystemSuspend: () => void;
  onSystemResume: () => void;
  onSystemShutdown: () => void;
}

function loadMacTrayTemplateIcon(assetsDir?: string): Electron.NativeImage {
  const candidates: string[] = [];
  if (assetsDir) {
    candidates.push(path.join(assetsDir, 'brand', 'trayTemplate.png'));
  }
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'assets', 'brand', 'trayTemplate.png'));
  }
  candidates.push(path.resolve(__dirname, '../../../assets/brand/trayTemplate.png'));
  candidates.push(path.resolve(process.cwd(), 'assets/brand/trayTemplate.png'));

  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) {
        const img = nativeImage.createFromPath(p);
        if (!img.isEmpty()) {
          img.setTemplateImage(true);
          return img;
        }
      }
    } catch {
      // try next candidate
    }
  }

  // Crisp procedural 18x18 pure-alpha monochrome "A + vinyl ring" template silhouette fallback
  const size = 18;
  const buf = Buffer.alloc(size * size * 4, 0);
  const put = (x: number, y: number, a: number) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= size || yi >= size) return;
    const idx = (yi * size + xi) * 4;
    const alpha = Math.max(0, Math.min(255, Math.round(a)));
    if (alpha > buf[idx + 3]) {
      buf[idx] = 0;
      buf[idx + 1] = 0;
      buf[idx + 2] = 0;
      buf[idx + 3] = alpha;
    }
  };
  const drawSeg = (x0: number, y0: number, x1: number, y1: number, r: number) => {
    const steps = Math.max(16, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 3));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const d = Math.hypot(dx, dy);
          if (d <= r) put(px + dx, py + dy, (1 - Math.max(0, d - (r - 0.7))) * 255);
        }
      }
    }
  };
  // Stylized 'A' spire + crossbar
  drawSeg(9, 2.2, 3.8, 15.2, 1.15);
  drawSeg(9, 2.2, 14.2, 15.2, 1.15);
  drawSeg(5.4, 11.2, 12.6, 11.2, 0.95);
  const fallback = nativeImage.createFromBuffer(buf, { width: size, height: size, scaleFactor: 1 });
  fallback.setTemplateImage(true);
  return fallback;
}

function loadMacAppIcon(assetsDir?: string): Electron.NativeImage | null {
  const candidates: string[] = [];
  if (assetsDir) candidates.push(path.join(assetsDir, 'brand', 'aurune-icon-256.png'));
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'assets', 'brand', 'aurune-icon-256.png'));
  }
  candidates.push(path.resolve(__dirname, '../../../assets/brand/aurune-icon-256.png'));
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) {
        const img = nativeImage.createFromPath(p);
        if (!img.isEmpty()) return img;
      }
    } catch {
      // try next
    }
  }
  return null;
}

const FLAGSHIP_AAE_PRESETS: Array<{ id: MasterFxPresetId; label: string }> = [
  { id: 'off', label: '原声直通 (Direct)' },
  { id: 'aurune_viper_pro', label: 'Aurune 棱镜母带 (Prism Master)' },
  { id: 'aurune_dome_atmos', label: 'Aurune 穹顶声景 (Celestial Dome)' },
  { id: 'aurune_aurora_orbit', label: 'Aurune 极光环游 (Aurora Orbit)' },
  { id: 'aurune_velvet_vocal', label: 'Aurune 丝绒人声 (Velvet Vocal)' },
  { id: 'aurune_stage_x', label: 'Aurune 音乐厅堂 (Grand Hall)' },
  { id: 'aurune_harman_lab', label: 'Aurune 净耳参考 (Pure Reference)' },
  { id: 'aurune_midnight_ref', label: 'Aurune 极夜护耳 (Midnight Care)' },
  { id: 'aurune_speaker_max', label: 'Aurune 澎湃外放 (Speaker Boost)' },
];

/**
 * macOS Native Desktop Integration Controller:
 * - Monochrome `trayTemplate.png` / `trayTemplate@2x.png` status bar icon
 * - Left-click directly opens playback, AAE-2.1 preset & notch-safe menu bar lyrics menu
 * - Dock right-click quick controls (`app.dock.setMenu`)
 * - Complete native macOS Application Menu (`editMenu` so ⌘C/V/X/A/Z work everywhere!)
 * - Editable text field context menu
 * - Apple SMAppService login items (`app.setLoginItemSettings`) — zero LaunchAgents pollution
 * - `powerMonitor` including `shutdown` so macOS logout/shutdown is never blocked
 */
export class MacNativeController {
  private tray: Tray | null = null;
  private readonly callbacks: MacNativeCallbacks;
  private readonly appIcon: Electron.NativeImage | null;
  private readonly trayIcon: Electron.NativeImage;
  private isPlaying = false;
  private desktopLyricsLocked = true;
  private menuBarLyricsMode: MacMenuBarLyricsMode = 'off';
  private activePreset: MasterFxPresetId = 'off';
  private lastLyricText = '';
  private currentTrackLabel = '';

  constructor(callbacks: MacNativeCallbacks, assetsDir?: string) {
    this.callbacks = callbacks;
    this.appIcon = loadMacAppIcon(assetsDir);
    this.trayIcon = loadMacTrayTemplateIcon(assetsDir);
  }

  public getAppIcon(): Electron.NativeImage | undefined {
    return this.appIcon ?? undefined;
  }

  public setupApplicationMenu(): void {
    if (process.platform !== 'darwin') return;
    const template: MenuItemConstructorOptions[] = [
      {
        label: 'Aurune',
        submenu: [
          { role: 'about', label: '关于 Aurune' },
          { type: 'separator' },
          { label: '检查更新…', click: () => this.callbacks.onCheckForUpdates() },
          {
            label: '设置…',
            accelerator: 'Command+,',
            click: () => {
              this.callbacks.onShowMain();
              this.callbacks.onOpenSettings();
            },
          },
          { type: 'separator' },
          { role: 'services', label: '服务' },
          { type: 'separator' },
          { role: 'hide', label: '隐藏 Aurune' },
          { role: 'hideOthers', label: '隐藏其他' },
          { role: 'unhide', label: '显示全部' },
          { type: 'separator' },
          { label: '退出 Aurune', accelerator: 'Command+Q', click: () => this.callbacks.onQuit() },
        ],
      },
      {
        label: '编辑',
        role: 'editMenu',
      },
      {
        label: '播放',
        submenu: [
          {
            label: this.isPlaying ? '暂停' : '播放',
            click: () => this.callbacks.onPlaybackCommand('toggle'),
          },
          {
            label: '上一首',
            click: () => this.callbacks.onPlaybackCommand('prev'),
          },
          {
            label: '下一首',
            click: () => this.callbacks.onPlaybackCommand('next'),
          },
          { type: 'separator' },
          { label: '开关桌面悬浮歌词', click: () => this.callbacks.onToggleDesktopLyrics() },
          {
            label: this.desktopLyricsLocked ? '解锁桌面歌词' : '锁定桌面歌词（鼠标穿透）',
            click: () => this.callbacks.onToggleDesktopLyricsLock(),
          },
          { label: '开关迷你悬浮胶囊', click: () => this.callbacks.onToggleMiniCapsule() },
        ],
      },
      {
        label: '显示',
        submenu: [
          {
            label: '主页',
            accelerator: 'Command+1',
            click: () => {
              this.callbacks.onShowMain();
              this.callbacks.onNavigate('home');
            },
          },
          {
            label: '曲库',
            accelerator: 'Command+2',
            click: () => {
              this.callbacks.onShowMain();
              this.callbacks.onNavigate('library');
            },
          },
          {
            label: '3D 舞台',
            accelerator: 'Command+3',
            click: () => {
              this.callbacks.onShowMain();
              this.callbacks.onNavigate('stage');
            },
          },
          { type: 'separator' },
          { role: 'togglefullscreen', label: '进入/退出全屏' },
        ],
      },
      {
        label: '窗口',
        submenu: [
          { role: 'close', label: '关闭窗口' },
          { role: 'minimize', label: '最小化' },
          { role: 'zoom', label: '缩放' },
          { type: 'separator' },
          { role: 'front', label: '前置全部窗口' },
        ],
      },
      {
        label: '帮助',
        role: 'help',
        submenu: [
          {
            label: 'Aurune GitHub 官方仓库',
            click: () => this.callbacks.onOpenExternalUrl('https://github.com/MoYan-JY/Aurune'),
          },
          {
            label: '反馈问题与功能建议',
            click: () => this.callbacks.onOpenExternalUrl('https://github.com/MoYan-JY/Aurune/issues'),
          },
        ],
      },
    ];
    try {
      Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    } catch {
      // Ignore in headless tests
    }
  }

  public attachEditableContextMenu(win: BrowserWindow): void {
    win.webContents.on('context-menu', (_ev, params) => {
      if (!params.isEditable && !params.selectionText) return;
      const items: MenuItemConstructorOptions[] = [];
      if (params.isEditable) {
        items.push(
          { role: 'cut', label: '剪切', enabled: params.editFlags.canCut },
          { role: 'copy', label: '复制', enabled: params.editFlags.canCopy },
          { role: 'paste', label: '粘贴', enabled: params.editFlags.canPaste },
          { type: 'separator' },
          { role: 'selectAll', label: '全选', enabled: params.editFlags.canSelectAll }
        );
      } else if (params.selectionText) {
        items.push({ role: 'copy', label: '复制' });
      }
      if (items.length > 0) {
        Menu.buildFromTemplate(items).popup({ window: win });
      }
    });
  }

  public setupDockMenu(): void {
    if (process.platform !== 'darwin' || !app.dock) return;
    try {
      const dockMenu = Menu.buildFromTemplate([
        {
          label: this.isPlaying ? '暂停播放' : '继续播放',
          click: () => this.callbacks.onPlaybackCommand('toggle'),
        },
        { label: '上一首', click: () => this.callbacks.onPlaybackCommand('prev') },
        { label: '下一首', click: () => this.callbacks.onPlaybackCommand('next') },
        { type: 'separator' },
        { label: '显示 Aurune 主窗口', click: () => this.callbacks.onShowMain() },
        {
          label: '打开 3D 舞台',
          click: () => {
            this.callbacks.onShowMain();
            this.callbacks.onNavigate('stage');
          },
        },
        {
          label: '偏好设置…',
          click: () => {
            this.callbacks.onShowMain();
            this.callbacks.onOpenSettings();
          },
        },
      ]);
      app.dock.setMenu(dockMenu);
    } catch {
      // Non-fatal
    }
  }

  public setupTray(): void {
    if (this.tray && !this.tray.isDestroyed()) return;
    try {
      this.tray = new Tray(this.trayIcon);
      this.tray.setToolTip('Aurune · 沉浸式无损音乐播放器');
      this.refreshTrayMenu();
      this.setupDockMenu();
      this.setupApplicationMenu();
    } catch {
      // Ignore in headless environments
    }
  }

  public refreshTrayMenu(): void {
    if (!this.tray || this.tray.isDestroyed()) return;
    const headerItems: MenuItemConstructorOptions[] = this.currentTrackLabel
      ? [{ label: this.currentTrackLabel, enabled: false }, { type: 'separator' }]
      : [];

    const menu = Menu.buildFromTemplate([
      ...headerItems,
      {
        label: this.isPlaying ? '暂停播放' : '继续播放',
        click: () => this.callbacks.onPlaybackCommand('toggle'),
      },
      { label: '上一首', click: () => this.callbacks.onPlaybackCommand('prev') },
      { label: '下一首', click: () => this.callbacks.onPlaybackCommand('next') },
      { type: 'separator' },
      {
        label: 'AAE-2.1 声学音效速切',
        submenu: FLAGSHIP_AAE_PRESETS.map((p) => ({
          label: p.label,
          type: 'radio',
          checked: this.activePreset === p.id,
          click: () => {
            this.activePreset = p.id;
            this.callbacks.onSelectMasterFxPreset(p.id);
            this.refreshTrayMenu();
          },
        })),
      },
      {
        label: '顶部菜单栏歌词（刘海屏安全）',
        submenu: [
          {
            label: '关闭菜单栏歌词',
            type: 'radio',
            checked: this.menuBarLyricsMode === 'off',
            click: () => this.setMenuBarLyricsMode('off', true),
          },
          {
            label: '紧凑模式（8 字 · 刘海屏推荐）',
            type: 'radio',
            checked: this.menuBarLyricsMode === 'compact',
            click: () => this.setMenuBarLyricsMode('compact', true),
          },
          {
            label: '标准模式（14 字）',
            type: 'radio',
            checked: this.menuBarLyricsMode === 'standard',
            click: () => this.setMenuBarLyricsMode('standard', true),
          },
          {
            label: '外接宽屏模式（24 字）',
            type: 'radio',
            checked: this.menuBarLyricsMode === 'wide',
            click: () => this.setMenuBarLyricsMode('wide', true),
          },
        ],
      },
      { type: 'separator' },
      { label: '显示 Aurune 主窗口', click: () => this.callbacks.onShowMain() },
      { label: '开关迷你悬浮胶囊', click: () => this.callbacks.onToggleMiniCapsule() },
      { label: '开关桌面悬浮歌词', click: () => this.callbacks.onToggleDesktopLyrics() },
      {
        label: this.desktopLyricsLocked ? '解锁桌面歌词（允许拖动）' : '锁定桌面歌词（鼠标穿透）',
        click: () => this.callbacks.onToggleDesktopLyricsLock(),
      },
      { type: 'separator' },
      { label: '检查更新…', click: () => this.callbacks.onCheckForUpdates() },
      { label: '退出 Aurune', click: () => this.callbacks.onQuit() },
    ]);

    // On macOS, setContextMenu makes BOTH left-click and right-click open the playback control menu immediately!
    this.tray.setContextMenu(menu);
  }

  public setMenuBarLyricsMode(mode: MacMenuBarLyricsMode, notifyRenderer = false): void {
    this.menuBarLyricsMode = mode;
    this.applyTrayTitle();
    this.refreshTrayMenu();
    if (notifyRenderer) {
      this.callbacks.onSetMenuBarLyricsMode(mode);
    }
  }

  public updatePlaybackMeta(payload: {
    text?: string;
    title?: string;
    artist?: string;
    playing?: boolean;
    preset?: MasterFxPresetId;
  }): void {
    let menuDirty = false;
    if (typeof payload.playing === 'boolean' && payload.playing !== this.isPlaying) {
      this.isPlaying = payload.playing;
      menuDirty = true;
    }
    if (payload.preset && payload.preset !== this.activePreset) {
      this.activePreset = payload.preset;
      menuDirty = true;
    }
    if (payload.title) {
      const nextLabel = payload.artist ? `${payload.title} — ${payload.artist}` : payload.title;
      if (nextLabel !== this.currentTrackLabel) {
        this.currentTrackLabel = nextLabel.slice(0, 48);
        menuDirty = true;
      }
    }
    if (typeof payload.text === 'string') {
      this.lastLyricText = payload.text;
      this.applyTrayTitle();
    }
    if (menuDirty) {
      this.refreshTrayMenu();
      this.setupDockMenu();
      this.setupApplicationMenu();
    }
  }

  private applyTrayTitle(): void {
    if (!this.tray || this.tray.isDestroyed() || process.platform !== 'darwin') return;
    const formatted = formatMacMenuBarLyric(this.lastLyricText, this.menuBarLyricsMode);
    try {
      this.tray.setTitle(formatted ? ` ${formatted}` : '', { fontType: 'monospacedDigit' });
    } catch {
      try {
        this.tray.setTitle(formatted ? ` ${formatted}` : '');
      } catch {
        // non-fatal
      }
    }
  }

  public updateTaskbarThumbar(_mainWindow: BrowserWindow | null, playing: boolean): void {
    this.updatePlaybackMeta({ playing });
  }

  public setDesktopLyricsLockState(locked: boolean): void {
    this.desktopLyricsLocked = locked;
    this.refreshTrayMenu();
    this.setupApplicationMenu();
  }

  public setWallpaperActiveState(_active: boolean): void {
    // Dynamic Win32 wallpaper mode is Windows-only; no-op on macOS
  }

  public registerGlobalHotkeys(enabled: boolean): void {
    globalShortcut.unregisterAll();
    if (!enabled) return;
    const safeReg = (accel: string, fn: () => void) => {
      try {
        globalShortcut.register(accel, fn);
      } catch {
        // Hotkey may already be claimed
      }
    };
    safeReg('MediaPlayPause', () => this.callbacks.onPlaybackCommand('toggle'));
    safeReg('MediaNextTrack', () => this.callbacks.onPlaybackCommand('next'));
    safeReg('MediaPreviousTrack', () => this.callbacks.onPlaybackCommand('prev'));
    safeReg('CommandOrControl+Alt+L', () => this.callbacks.onToggleDesktopLyricsLock());
  }

  public attachPowerMonitor(): void {
    powerMonitor.on('suspend', () => this.callbacks.onSystemSuspend());
    powerMonitor.on('lock-screen', () => this.callbacks.onSystemSuspend());
    powerMonitor.on('resume', () => this.callbacks.onSystemResume());
    powerMonitor.on('unlock-screen', () => this.callbacks.onSystemResume());
    // macOS critical: cleanly flush SQLite & exit on OS shutdown/restart so we never block shutdown!
    powerMonitor.on('shutdown', () => this.callbacks.onSystemShutdown());
  }

  /**
   * Apple SMAppService login item integration (zero ~/Library/LaunchAgents plist files).
   */
  public setLoginItemEnabled(enabled: boolean): boolean {
    if (process.platform !== 'darwin') return false;
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(enabled),
      });
      return Boolean(app.getLoginItemSettings().openAtLogin);
    } catch {
      return false;
    }
  }

  public dispose(): void {
    globalShortcut.unregisterAll();
    this.tray?.destroy();
    this.tray = null;
  }
}
