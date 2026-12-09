// SPDX-License-Identifier: GPL-3.0-only

import { BrowserWindow, dialog, screen } from 'electron';
import type { DisplayTopologyInfo, WallpaperRuntimeStatus } from '@meloharbor/shared';
import {
  GWL_EXSTYLE,
  GWL_STYLE,
  HWND_BOTTOM,
  HWND_TOP,
  SWP_FRAMECHANGED,
  SWP_NOACTIVATE,
  SWP_NOMOVE,
  SWP_NOSIZE,
  SWP_SHOWWINDOW,
  WS_CAPTION,
  WS_CHILDWINDOW,
  WS_EX_APPWINDOW,
  WS_EX_NOACTIVATE,
  WS_EX_TOOLWINDOW,
  WS_POPUP,
  WS_THICKFRAME,
  WS_VISIBLE,
  createKoffiWin32Port,
  evaluateFullscreenOcclusion,
  extractNativeHwnd,
  isBareDesktopClassName,
  resolveWorkerWTarget,
  type DesktopShellWin32Port,
  type WinRect,
} from './wallpaper-win32.js';

export interface WallpaperMouseBridgeEvent {
  type: 'move' | 'click';
  normX: number; // 0..1 relative to mounted display
  normY: number; // 0..1 relative to mounted display
}

/**
 * Sprint 3 (T3.1) Windows 10 Classic + Windows 11 24H2 Dynamic Lyrics Wallpaper Controller:
 * - Zero-restart in-place SetParent attach & millisecond Detach restoration
 * - Per-Monitor DPI physical coordinate alignment & multi-display selector
 * - Bare-desktop mouse starlight ripple bridge (never blocks desktop icons or right-click menu)
 * - Explorer.exe restart watchdog (re-attaches within <= 3s)
 * - Fullscreen game/video occlusion guard (emits `wallpaper:occluded=true` -> 0% GPU)
 */
export class WallpaperModeController {
  private readonly port: DesktopShellWin32Port | null;
  private status: WallpaperRuntimeStatus;

  private mainWindow: BrowserWindow | null = null;
  private savedBounds: Electron.Rectangle | null = null;
  private savedStyle: bigint | null = null;
  private savedExStyle: bigint | null = null;
  private selfHwnd = 0n;
  private workerWHwnd = 0n;
  private progmanHwnd = 0n;
  private targetPhysicalRect: WinRect | null = null;

  private guardTimer: ReturnType<typeof setInterval> | null = null;
  private mouseTimer: ReturnType<typeof setInterval> | null = null;
  private reattaching = false;
  private prevMouseDown = false;
  private prevCursorX = -9999;
  private prevCursorY = -9999;

  private readonly onStatusChange: (status: WallpaperRuntimeStatus) => void;
  private readonly onOccludedChange: (occluded: boolean) => void;
  private readonly onDesktopMouse: (ev: WallpaperMouseBridgeEvent) => void;

  constructor(callbacks: {
    onStatusChange: (status: WallpaperRuntimeStatus) => void;
    onOccludedChange: (occluded: boolean) => void;
    onDesktopMouse: (ev: WallpaperMouseBridgeEvent) => void;
  }) {
    this.onStatusChange = callbacks.onStatusChange;
    this.onOccludedChange = callbacks.onOccludedChange;
    this.onDesktopMouse = callbacks.onDesktopMouse;

    const { port, loadInfo } = createKoffiWin32Port();
    this.port = port;
    this.status = {
      supported: process.platform === 'win32' && Boolean(port),
      koffiLoaded: loadInfo.loaded,
      koffiVersion: loadInfo.version,
      active: false,
      occluded: false,
      architecture: 'unavailable',
      targetDisplayId: null,
      workerWHwnd: null,
      explorerReattachCount: 0,
      lastError: loadInfo.error,
    };
  }

  public getStatus(): WallpaperRuntimeStatus {
    return { ...this.status };
  }

  public getDisplays(): DisplayTopologyInfo[] {
    const primaryId = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d, idx) => {
      const sf = d.scaleFactor || 1;
      let phys = {
        x: Math.round(d.bounds.x * sf),
        y: Math.round(d.bounds.y * sf),
        width: Math.round(d.bounds.width * sf),
        height: Math.round(d.bounds.height * sf),
      };
      // Prefer Electron's native Win32 DIP-to-screen mapping for exact physical pixel bounds (e.g. 2560x1600 at 150% DPI)
      try {
        if (typeof screen.dipToScreenRect === 'function') {
          const exact = screen.dipToScreenRect(null, d.bounds);
          if (exact.width > 0 && exact.height > 0) {
            phys = { x: exact.x, y: exact.y, width: exact.width, height: exact.height };
          }
        }
      } catch {
        // fallback to scaleFactor rounding
      }
      if (phys.width % 2 === 1) phys.width -= 1;
      if (phys.height % 2 === 1) phys.height -= 1;
      return {
        id: d.id,
        label: d.label || (d.id === primaryId ? `主显示器 ${idx + 1}` : `扩展显示器 ${idx + 1}`),
        isPrimary: d.id === primaryId,
        scaleFactor: sf,
        bounds: { ...d.bounds },
        physicalBounds: phys,
      };
    });
  }

  private emitStatus(): void {
    this.onStatusChange({ ...this.status });
  }

  private resolveTargetDisplay(displayId?: number | null): DisplayTopologyInfo {
    const all = this.getDisplays();
    if (typeof displayId === 'number') {
      const matched = all.find((d) => d.id === displayId);
      if (matched) return matched;
    }
    return all.find((d) => d.isPrimary) ?? all[0];
  }

  public async enable(
    win: BrowserWindow | null,
    options?: {
      displayId?: number | null;
      skipConfirm?: boolean;
      interactiveMouse?: boolean;
      pauseOnFullscreen?: boolean;
    }
  ): Promise<WallpaperRuntimeStatus> {
    if (!win || win.isDestroyed()) {
      this.status = { ...this.status, lastError: '主窗口不可用' };
      return this.getStatus();
    }
    if (!this.port) {
      this.status = {
        ...this.status,
        active: false,
        lastError: this.status.lastError || 'Win32 原生 koffi 不可用，已安全降级为普通窗口模式',
      };
      this.emitStatus();
      return this.getStatus();
    }

    if (!options?.skipConfirm) {
      const choice = await dialog.showMessageBox(win, {
        type: 'info',
        title: '开启 Aurune 动态歌词壁纸模式',
        message: '即将把 Aurune 3D 歌词舞台原位挂载至 Windows 桌面壁纸层（桌面图标下方）',
        detail:
          '随时可通过以下任一方式一键退出壁纸模式并恢复普通窗口：\n' +
          '1. 右键点击右下角系统托盘「Aurune」图标 → 退出动态壁纸模式\n' +
          '2. 按全局快捷键 Ctrl + Alt + W\n\n' +
          '全屏游戏或全屏视频覆盖该屏幕时，Aurune 会自动静音停帧（GPU 占用归零）。',
        buttons: ['立即开启壁纸模式', '取消'],
        defaultId: 0,
        cancelId: 1,
      });
      if (choice.response !== 0) {
        return this.getStatus();
      }
    }

    const display = this.resolveTargetDisplay(options?.displayId);
    const probe = await resolveWorkerWTarget(this.port, { maxRetries: 10, retryDelayMs: 100 });
    if (probe.hwnd === 0n) {
      this.status = {
        ...this.status,
        active: false,
        architecture: 'unavailable',
        lastError: '未能定位 Windows 桌面 WorkerW 图层（请确认系统未处于安全桌面或精简壳环境）',
      };
      this.emitStatus();
      return this.getStatus();
    }

    this.mainWindow = win;
    const hwnd = extractNativeHwnd(win.getNativeWindowHandle());
    if (hwnd === 0n) {
      this.status = { ...this.status, active: false, lastError: '无法读取 Electron 原生窗口句柄' };
      this.emitStatus();
      return this.getStatus();
    }

    if (!this.status.active) {
      this.savedBounds = win.getBounds();
      this.savedStyle = this.port.getWindowLongPtr(hwnd, GWL_STYLE);
      this.savedExStyle = this.port.getWindowLongPtr(hwnd, GWL_EXSTYLE);
    }

    this.selfHwnd = hwnd;
    this.workerWHwnd = probe.hwnd;
    this.progmanHwnd = probe.progmanHwnd;

    this.applyAttachGeometry(win, hwnd, probe.hwnd, display);

    this.status = {
      ...this.status,
      active: true,
      occluded: false,
      architecture: probe.architecture,
      targetDisplayId: display.id,
      workerWHwnd: `0x${probe.hwnd.toString(16)}`,
      lastError: null,
    };
    this.emitStatus();
    this.onOccludedChange(false);

    this.startWatchdogs({
      display,
      interactiveMouse: options?.interactiveMouse !== false,
      pauseOnFullscreen: options?.pauseOnFullscreen !== false,
    });

    return this.getStatus();
  }

  private applyAttachGeometry(
    win: BrowserWindow,
    hwnd: bigint,
    workerW: bigint,
    display: DisplayTopologyInfo
  ): void {
    if (!this.port) return;
    if (win.isMaximized()) win.unmaximize();
    if (win.isFullScreen()) win.setFullScreen(false);
    win.setSkipTaskbar(true);

    const curStyle = this.savedStyle ?? this.port.getWindowLongPtr(hwnd, GWL_STYLE);
    const nextStyle =
      (curStyle & ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME)) | WS_CHILDWINDOW | WS_VISIBLE;
    this.port.setWindowLongPtr(hwnd, GWL_STYLE, nextStyle);

    const curExStyle = this.savedExStyle ?? this.port.getWindowLongPtr(hwnd, GWL_EXSTYLE);
    const nextExStyle =
      (curExStyle & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
    this.port.setWindowLongPtr(hwnd, GWL_EXSTYLE, nextExStyle);

    this.port.setParent(hwnd, workerW);

    const workerRect = this.port.getWindowRect(workerW) ?? { left: 0, top: 0, right: 0, bottom: 0 };
    const phys = display.physicalBounds;
    this.targetPhysicalRect = {
      left: phys.x,
      top: phys.y,
      right: phys.x + phys.width,
      bottom: phys.y + phys.height,
    };

    const relX = phys.x - workerRect.left;
    const relY = phys.y - workerRect.top;
    this.port.setWindowPos(
      hwnd,
      HWND_BOTTOM,
      relX,
      relY,
      phys.width,
      phys.height,
      SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_SHOWWINDOW
    );
  }

  private startWatchdogs(cfg: {
    display: DisplayTopologyInfo;
    interactiveMouse: boolean;
    pauseOnFullscreen: boolean;
  }): void {
    this.stopWatchdogs();

    // Watchdog 1: Explorer.exe restart recovery (<= 3s) + Fullscreen game/video occlusion guard (0% GPU)
    this.guardTimer = setInterval(() => {
      if (!this.status.active || !this.port || !this.mainWindow || this.mainWindow.isDestroyed()) {
        return;
      }

      // Check Explorer.exe restart: WorkerW vanished OR Progman handle changed
      const curProgman = this.port.findWindow('Progman', null);
      const workerAlive = this.port.isWindow(this.workerWHwnd);
      if ((!workerAlive || (curProgman !== 0n && curProgman !== this.progmanHwnd)) && !this.reattaching) {
        this.reattaching = true;
        void resolveWorkerWTarget(this.port, { maxRetries: 10, retryDelayMs: 120 })
          .then((probe) => {
            if (
              probe.hwnd !== 0n &&
              this.status.active &&
              this.mainWindow &&
              !this.mainWindow.isDestroyed()
            ) {
              this.workerWHwnd = probe.hwnd;
              this.progmanHwnd = probe.progmanHwnd;
              const freshDisplay = this.resolveTargetDisplay(this.status.targetDisplayId);
              this.applyAttachGeometry(this.mainWindow, this.selfHwnd, probe.hwnd, freshDisplay);
              this.status = {
                ...this.status,
                architecture: probe.architecture,
                workerWHwnd: `0x${probe.hwnd.toString(16)}`,
                explorerReattachCount: this.status.explorerReattachCount + 1,
                lastError: null,
              };
              this.emitStatus();
            }
          })
          .finally(() => {
            this.reattaching = false;
          });
        return;
      }

      // Fullscreen occlusion detection
      if (cfg.pauseOnFullscreen && this.targetPhysicalRect) {
        const fg = this.port.getForegroundWindow();
        const occluded = evaluateFullscreenOcclusion({
          targetRect: this.targetPhysicalRect,
          fgHwnd: fg,
          fgRect: fg !== 0n ? this.port.getWindowRect(fg) : null,
          fgClassName: fg !== 0n ? this.port.getClassName(fg) : '',
          fgVisible: fg !== 0n ? this.port.isWindowVisible(fg) : false,
          selfHwnd: this.selfHwnd,
          workerWHwnd: this.workerWHwnd,
          progmanHwnd: this.progmanHwnd,
        });
        if (occluded !== this.status.occluded) {
          this.status = { ...this.status, occluded };
          this.emitStatus();
          this.onOccludedChange(occluded);
        }
      }
    }, 650);

    // Watchdog 2: Bare-desktop low-frequency (30Hz) mouse starlight ripple bridge
    if (cfg.interactiveMouse) {
      this.mouseTimer = setInterval(() => {
        if (!this.status.active || this.status.occluded || !this.port || !this.targetPhysicalRect) {
          return;
        }
        const pt = this.port.getCursorPos();
        if (!pt) return;
        const r = this.targetPhysicalRect;
        if (pt.x < r.left || pt.x > r.right || pt.y < r.top || pt.y > r.bottom) {
          this.prevMouseDown = false;
          return;
        }
        const hitHwnd = this.port.windowFromPoint(pt);
        const hitClass = hitHwnd !== 0n ? this.port.getClassName(hitHwnd) : '';
        if (!isBareDesktopClassName(hitClass) && hitHwnd !== this.selfHwnd) {
          this.prevMouseDown = false;
          return;
        }

        const normX = (pt.x - r.left) / Math.max(1, r.right - r.left);
        const normY = (pt.y - r.top) / Math.max(1, r.bottom - r.top);
        const down = this.port.isLeftMouseDown();

        if (Math.abs(pt.x - this.prevCursorX) >= 3 || Math.abs(pt.y - this.prevCursorY) >= 3) {
          this.prevCursorX = pt.x;
          this.prevCursorY = pt.y;
          this.onDesktopMouse({ type: 'move', normX, normY });
        }
        if (down && !this.prevMouseDown) {
          this.onDesktopMouse({ type: 'click', normX, normY });
        }
        this.prevMouseDown = down;
      }, 33);
    }
  }

  private stopWatchdogs(): void {
    if (this.guardTimer) {
      clearInterval(this.guardTimer);
      this.guardTimer = null;
    }
    if (this.mouseTimer) {
      clearInterval(this.mouseTimer);
      this.mouseTimer = null;
    }
    this.prevMouseDown = false;
  }

  public disable(win?: BrowserWindow | null): WallpaperRuntimeStatus {
    this.stopWatchdogs();
    const targetWin = win ?? this.mainWindow;
    const oldWorker = this.workerWHwnd;

    if (this.port && this.selfHwnd !== 0n && this.status.active) {
      try {
        this.port.setParent(this.selfHwnd, 0n);
        if (this.savedStyle !== null) {
          this.port.setWindowLongPtr(this.selfHwnd, GWL_STYLE, this.savedStyle);
        }
        if (this.savedExStyle !== null) {
          this.port.setWindowLongPtr(this.selfHwnd, GWL_EXSTYLE, this.savedExStyle);
        }
        // Commit restored top-level style & remove WS_CHILDWINDOW/WS_EX_NOACTIVATE before Electron shows the window
        this.port.setWindowPos(
          this.selfHwnd,
          HWND_TOP,
          0,
          0,
          0,
          0,
          SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW
        );
        if (oldWorker !== 0n) {
          this.port.invalidateDesktop(oldWorker);
        }
        if (this.progmanHwnd !== 0n) {
          this.port.invalidateDesktop(this.progmanHwnd);
        }
      } catch {
        // non-fatal during shutdown
      }
    }

    if (targetWin && !targetWin.isDestroyed()) {
      if (targetWin.isMinimized()) targetWin.restore();
      targetWin.setSkipTaskbar(false);
      if (this.savedBounds) {
        targetWin.setBounds(this.savedBounds);
      }
      targetWin.show();
      targetWin.moveTop();
      if (process.platform === 'win32') {
        targetWin.setAlwaysOnTop(true);
        targetWin.setAlwaysOnTop(false);
      }
      targetWin.focus();
    }

    this.workerWHwnd = 0n;
    this.targetPhysicalRect = null;
    this.status = {
      ...this.status,
      active: false,
      occluded: false,
      workerWHwnd: null,
      lastError: null,
    };
    this.emitStatus();
    this.onOccludedChange(false);
    return this.getStatus();
  }

  public dispose(): void {
    if (this.status.active) {
      this.disable(this.mainWindow);
    } else {
      this.stopWatchdogs();
    }
  }
}
