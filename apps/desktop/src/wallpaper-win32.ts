// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

export interface WinRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface WinPoint {
  x: number;
  y: number;
}

export type WorkerWArchitecture = 'win11_24h2_raised' | 'win10_classic' | 'unavailable';

export interface WorkerWProbeResult {
  hwnd: bigint;
  progmanHwnd: bigint;
  defViewHwnd: bigint;
  architecture: WorkerWArchitecture;
  spawnMessageSent: boolean;
  attempts: number;
}

/**
 * Abstract Win32 desktop shell port (backed by MIT `koffi` in production,
 * and injectable with deterministic fakes in Vitest unit tests!).
 */
export interface DesktopShellWin32Port {
  findWindow(className: string, windowName: string | null): bigint;
  findWindowEx(parent: bigint, childAfter: bigint, className: string | null, windowName: string | null): bigint;
  sendSpawnWorkerWMessage(progman: bigint): boolean;
  isWindow(hwnd: bigint): boolean;
  isWindowVisible(hwnd: bigint): boolean;
  getWindowRect(hwnd: bigint): WinRect | null;
  getForegroundWindow(): bigint;
  getClassName(hwnd: bigint): string;
  getCursorPos(): WinPoint | null;
  isLeftMouseDown(): boolean;
  windowFromPoint(pt: WinPoint): bigint;
  setParent(child: bigint, newParent: bigint): bigint;
  getWindowLongPtr(hwnd: bigint, index: number): bigint;
  setWindowLongPtr(hwnd: bigint, index: number, value: bigint): bigint;
  setWindowPos(
    hwnd: bigint,
    insertAfter: bigint,
    x: number,
    y: number,
    cx: number,
    cy: number,
    flags: number
  ): boolean;
  invalidateDesktop(hwnd: bigint): void;
}

// Standard Win32 constants
export const GWL_STYLE = -16;
export const GWL_EXSTYLE = -20;
export const WS_POPUP = 0x80000000n;
export const WS_CHILDWINDOW = 0x40000000n;
export const WS_VISIBLE = 0x10000000n;
export const WS_CAPTION = 0x00c00000n;
export const WS_THICKFRAME = 0x00040000n;
export const WS_EX_TOOLWINDOW = 0x00000080n;
export const WS_EX_APPWINDOW = 0x00040000n;
export const WS_EX_NOACTIVATE = 0x08000000n;
export const SWP_NOSIZE = 0x0001;
export const SWP_NOMOVE = 0x0002;
export const SWP_NOZORDER = 0x0004;
export const SWP_NOACTIVATE = 0x0010;
export const SWP_FRAMECHANGED = 0x0020;
export const SWP_SHOWWINDOW = 0x0040;
export const HWND_TOP = 0n;
export const HWND_BOTTOM = 1n;
export const WM_SPAWN_WORKER = 0x052c;

const SHELL_NON_OCCLUDING_CLASSES = new Set([
  'Progman',
  'WorkerW',
  'Shell_TrayWnd',
  'Shell_SecondaryTrayWnd',
  'NotifyIconOverflowWindow',
  'TaskListThumbnailWnd',
  'Windows.UI.Core.CoreWindow',
  'XamlExplorerHostIslandWindow',
]);

const BARE_DESKTOP_CLASSES = new Set([
  'SysListView32',
  'FolderView',
  'SHELLDLL_DefView',
  'WorkerW',
  'Progman',
]);

/**
 * Pure-logic dual-architecture WorkerW probe (Win10 Classic + Win11 24H2 Raised Desktop):
 * 1. First checks if a valid target WorkerW ALREADY exists (both Win11 24H2 child under Progman
 *    AND Win10 Classic sibling after the WorkerW owning SHELLDLL_DefView).
 * 2. Only if missing, sends ONE single `SendMessageTimeoutW(progman, 0x052C, 0xD, 0x1)` and
 *    polls asynchronously up to `maxRetries` (default 10 × 100ms), strictly avoiding 0x052C loops!
 */
export async function resolveWorkerWTarget(
  port: Pick<DesktopShellWin32Port, 'findWindow' | 'findWindowEx' | 'sendSpawnWorkerWMessage'>,
  options?: { maxRetries?: number; retryDelayMs?: number }
): Promise<WorkerWProbeResult> {
  const maxRetries = options?.maxRetries ?? 10;
  const retryDelayMs = options?.retryDelayMs ?? 100;

  const progman = port.findWindow('Progman', null);
  if (progman === 0n) {
    return {
      hwnd: 0n,
      progmanHwnd: 0n,
      defViewHwnd: 0n,
      architecture: 'unavailable',
      spawnMessageSent: false,
      attempts: 0,
    };
  }

  const probeOnce = (): { hwnd: bigint; defView: bigint; arch: WorkerWArchitecture } | null => {
    // Path 1: Windows 11 24H2 Raised Desktop — SHELLDLL_DefView & target WorkerW are BOTH children of Progman!
    const raisedDefView = port.findWindowEx(progman, 0n, 'SHELLDLL_DefView', null);
    if (raisedDefView !== 0n) {
      const raisedWorkerAfter = port.findWindowEx(progman, raisedDefView, 'WorkerW', null);
      if (raisedWorkerAfter !== 0n) {
        return { hwnd: raisedWorkerAfter, defView: raisedDefView, arch: 'win11_24h2_raised' };
      }
      const raisedWorkerAny = port.findWindowEx(progman, 0n, 'WorkerW', null);
      if (raisedWorkerAny !== 0n) {
        return { hwnd: raisedWorkerAny, defView: raisedDefView, arch: 'win11_24h2_raised' };
      }
    }

    // Path 2: Windows 10 Classic — top-level WorkerW holds SHELLDLL_DefView; NEXT sibling WorkerW is wallpaper layer!
    let cursor = 0n;
    for (let guard = 0; guard < 128; guard++) {
      const worker = port.findWindowEx(0n, cursor, 'WorkerW', null);
      if (worker === 0n) break;
      const classicDefView = port.findWindowEx(worker, 0n, 'SHELLDLL_DefView', null);
      if (classicDefView !== 0n) {
        const siblingTarget = port.findWindowEx(0n, worker, 'WorkerW', null);
        if (siblingTarget !== 0n) {
          return { hwnd: siblingTarget, defView: classicDefView, arch: 'win10_classic' };
        }
      }
      cursor = worker;
    }

    return null;
  };

  // Immediate check: reuse existing WorkerW without sending 0x052C!
  const existing = probeOnce();
  if (existing) {
    return {
      hwnd: existing.hwnd,
      progmanHwnd: progman,
      defViewHwnd: existing.defView,
      architecture: existing.arch,
      spawnMessageSent: false,
      attempts: 0,
    };
  }

  // Missing WorkerW -> send 0x052C EXACTLY ONCE, then poll up to 10 × 100ms
  const sent = port.sendSpawnWorkerWMessage(progman);
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    if (retryDelayMs > 0) {
      await new Promise((r) => setTimeout(r, retryDelayMs));
    }
    const found = probeOnce();
    if (found) {
      return {
        hwnd: found.hwnd,
        progmanHwnd: progman,
        defViewHwnd: found.defView,
        architecture: found.arch,
        spawnMessageSent: sent,
        attempts: attempt,
      };
    }
  }

  return {
    hwnd: 0n,
    progmanHwnd: progman,
    defViewHwnd: 0n,
    architecture: 'unavailable',
    spawnMessageSent: sent,
    attempts: maxRetries,
  };
}

/**
 * Pure-logic fullscreen occlusion detector:
 * Returns true when a real foreground application (game, fullscreen video, borderless window)
 * covers >= 96% of the target display bounds so WebGL & video decoding can pause (~0% GPU).
 */
export function evaluateFullscreenOcclusion(params: {
  targetRect: WinRect;
  fgHwnd: bigint;
  fgRect: WinRect | null;
  fgClassName: string;
  fgVisible: boolean;
  selfHwnd: bigint;
  workerWHwnd: bigint;
  progmanHwnd: bigint;
}): boolean {
  const { targetRect, fgHwnd, fgRect, fgClassName, fgVisible, selfHwnd, workerWHwnd, progmanHwnd } = params;
  if (!fgVisible || fgHwnd === 0n || !fgRect) return false;
  if (fgHwnd === selfHwnd || fgHwnd === workerWHwnd || fgHwnd === progmanHwnd) return false;
  if (SHELL_NON_OCCLUDING_CLASSES.has(fgClassName)) return false;

  const targetW = Math.max(1, targetRect.right - targetRect.left);
  const targetH = Math.max(1, targetRect.bottom - targetRect.top);

  const overlapLeft = Math.max(targetRect.left, fgRect.left);
  const overlapTop = Math.max(targetRect.top, fgRect.top);
  const overlapRight = Math.min(targetRect.right, fgRect.right);
  const overlapBottom = Math.min(targetRect.bottom, fgRect.bottom);
  const overlapW = Math.max(0, overlapRight - overlapLeft);
  const overlapH = Math.max(0, overlapBottom - overlapTop);

  const coverageX = overlapW / targetW;
  const coverageY = overlapH / targetH;
  return coverageX >= 0.96 && coverageY >= 0.96;
}

export function isBareDesktopClassName(className: string): boolean {
  return BARE_DESKTOP_CLASSES.has(className);
}

/**
 * Safely loads MIT `koffi` native Win64 runtime from packaged `process.resourcesPath`
 * (zero-node_modules stage-app packaging) OR dev workspace `node_modules`.
 * Gracefully degrades to `loaded: false` without throwing in non-Win32 or restricted environments.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type KoffiModuleLike = any;

export interface KoffiLoadResult {
  loaded: boolean;
  version: string | null;
  koffi: KoffiModuleLike | null;
  resolvedFrom: string | null;
  error: string | null;
}

let cachedKoffiLoad: KoffiLoadResult | null = null;

export function loadKoffiSafely(forceReload = false): KoffiLoadResult {
  if (cachedKoffiLoad && !forceReload) return cachedKoffiLoad;
  if (process.platform !== 'win32') {
    cachedKoffiLoad = {
      loaded: false,
      version: null,
      koffi: null,
      resolvedFrom: null,
      error: '动态壁纸模式仅支持 Windows 10 / Windows 11',
    };
    return cachedKoffiLoad;
  }

  const localReq = createRequire(
    typeof __filename === 'string' && __filename ? __filename : path.join(process.cwd(), 'index.js')
  );

  const resPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || '';
  const directCandidates = [
    resPath ? path.join(resPath, 'koffi', 'win32_x64', 'koffi.node') : '',
    resPath ? path.join(resPath, 'koffi', 'index.cjs') : '',
  ].filter(Boolean);

  for (const candidate of directCandidates) {
    if (fs.existsSync(candidate)) {
      try {
        const mod = localReq(candidate);
        if (mod && typeof mod.load === 'function') {
          cachedKoffiLoad = {
            loaded: true,
            version: String(mod.version || '3.x'),
            koffi: mod,
            resolvedFrom: candidate,
            error: null,
          };
          return cachedKoffiLoad;
        }
      } catch {
        // try next candidate
      }
    }
  }

  // Dev / Vitest / Playwright Electron workspace fallback
  try {
    const mod = localReq('koffi');
    if (mod && typeof mod.load === 'function') {
      cachedKoffiLoad = {
        loaded: true,
        version: String(mod.version || '3.x'),
        koffi: mod,
        resolvedFrom: 'koffi',
        error: null,
      };
      return cachedKoffiLoad;
    }
  } catch (err) {
    cachedKoffiLoad = {
      loaded: false,
      version: null,
      koffi: null,
      resolvedFrom: null,
      error: err instanceof Error ? err.message : String(err),
    };
    return cachedKoffiLoad;
  }

  cachedKoffiLoad = {
    loaded: false,
    version: null,
    koffi: null,
    resolvedFrom: null,
    error: '未找到 Win64 原生 koffi 模块',
  };
  return cachedKoffiLoad;
}

function toBigHwnd(val: unknown): bigint {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number' && Number.isFinite(val)) return BigInt(Math.trunc(val));
  return 0n;
}

export function extractNativeHwnd(nativeBuffer: Buffer): bigint {
  if (!nativeBuffer || nativeBuffer.length < 4) return 0n;
  if (nativeBuffer.length >= 8) {
    return nativeBuffer.readBigUInt64LE(0);
  }
  return BigInt(nativeBuffer.readUInt32LE(0));
}

/**
 * Production Win32 implementation powered by precompiled MIT `koffi` (`user32.dll`).
 */
export function createKoffiWin32Port(): { port: DesktopShellWin32Port | null; loadInfo: KoffiLoadResult } {
  const loadInfo = loadKoffiSafely();
  if (!loadInfo.loaded || !loadInfo.koffi) {
    return { port: null, loadInfo };
  }

  try {
    const koffi = loadInfo.koffi;
    const user32 = koffi.load('user32.dll');

    // Register structs uniquely using try/catch in case module reloads
    let RECT_T: unknown;
    let POINT_T: unknown;
    try {
      RECT_T = koffi.struct('MH_WIN_RECT', {
        left: 'int32',
        top: 'int32',
        right: 'int32',
        bottom: 'int32',
      });
    } catch {
      RECT_T = 'MH_WIN_RECT';
    }
    try {
      POINT_T = koffi.struct('MH_WIN_POINT', {
        x: 'int32',
        y: 'int32',
      });
    } catch {
      POINT_T = 'MH_WIN_POINT';
    }

    const FindWindowW = user32.func('FindWindowW', 'uint64', ['str16', 'str16']);
    const FindWindowExW = user32.func('FindWindowExW', 'uint64', ['uint64', 'uint64', 'str16', 'str16']);
    const SendMessageTimeoutW = user32.func('SendMessageTimeoutW', 'uint64', [
      'uint64',
      'uint32',
      'uint64',
      'uint64',
      'uint32',
      'uint32',
      koffi.out(koffi.pointer('uint64')),
    ]);
    const IsWindow = user32.func('IsWindow', 'int32', ['uint64']);
    const IsWindowVisible = user32.func('IsWindowVisible', 'int32', ['uint64']);
    const GetWindowRect = user32.func('GetWindowRect', 'int32', ['uint64', koffi.out(koffi.pointer(RECT_T))]);
    const GetForegroundWindow = user32.func('GetForegroundWindow', 'uint64', []);
    const GetClassNameW = user32.func('GetClassNameW', 'int32', ['uint64', koffi.out(koffi.pointer('uint16')), 'int32']);
    const GetCursorPos = user32.func('GetCursorPos', 'int32', [koffi.out(koffi.pointer(POINT_T))]);
    const GetAsyncKeyState = user32.func('GetAsyncKeyState', 'int16', ['int32']);
    const WindowFromPoint = user32.func('WindowFromPoint', 'uint64', [POINT_T]);
    const SetParent = user32.func('SetParent', 'uint64', ['uint64', 'uint64']);
    const GetWindowLongPtrW = user32.func('GetWindowLongPtrW', 'int64', ['uint64', 'int32']);
    const SetWindowLongPtrW = user32.func('SetWindowLongPtrW', 'int64', ['uint64', 'int32', 'int64']);
    const SetWindowPos = user32.func('SetWindowPos', 'int32', [
      'uint64',
      'uint64',
      'int32',
      'int32',
      'int32',
      'int32',
      'uint32',
    ]);
    const InvalidateRect = user32.func('InvalidateRect', 'int32', ['uint64', 'void *', 'int32']);

    const port: DesktopShellWin32Port = {
      findWindow: (cls, name) => toBigHwnd(FindWindowW(cls, name)),
      findWindowEx: (parent, after, cls, name) => toBigHwnd(FindWindowExW(parent, after, cls, name)),
      sendSpawnWorkerWMessage: (progman) => {
        const resOut = [0n];
        const ok = SendMessageTimeoutW(progman, WM_SPAWN_WORKER, 0x0dn, 0x01n, 0x0000, 1000, resOut);
        return Boolean(ok);
      },
      isWindow: (hwnd) => Boolean(hwnd !== 0n && IsWindow(hwnd)),
      isWindowVisible: (hwnd) => Boolean(hwnd !== 0n && IsWindowVisible(hwnd)),
      getWindowRect: (hwnd) => {
        if (hwnd === 0n) return null;
        const rect: WinRect = { left: 0, top: 0, right: 0, bottom: 0 };
        const ok = GetWindowRect(hwnd, rect);
        return ok ? rect : null;
      },
      getForegroundWindow: () => toBigHwnd(GetForegroundWindow()),
      getClassName: (hwnd) => {
        if (hwnd === 0n) return '';
        const buf = new Uint16Array(256);
        const len = GetClassNameW(hwnd, buf, 256);
        if (!len || len <= 0) return '';
        return Buffer.from(buf.buffer, 0, len * 2).toString('utf16le');
      },
      getCursorPos: () => {
        const pt: WinPoint = { x: 0, y: 0 };
        return GetCursorPos(pt) ? pt : null;
      },
      isLeftMouseDown: () => (GetAsyncKeyState(0x01) & 0x8000) !== 0,
      windowFromPoint: (pt) => toBigHwnd(WindowFromPoint(pt)),
      setParent: (child, newParent) => toBigHwnd(SetParent(child, newParent)),
      getWindowLongPtr: (hwnd, index) => BigInt(GetWindowLongPtrW(hwnd, index)),
      setWindowLongPtr: (hwnd, index, value) => BigInt(SetWindowLongPtrW(hwnd, index, value)),
      setWindowPos: (hwnd, insertAfter, x, y, cx, cy, flags) =>
        Boolean(SetWindowPos(hwnd, insertAfter, x, y, cx, cy, flags)),
      invalidateDesktop: (hwnd) => {
        try {
          InvalidateRect(hwnd, null, 1);
        } catch {
          // non-fatal
        }
      },
    };

    return { port, loadInfo };
  } catch (err) {
    return {
      port: null,
      loadInfo: {
        ...loadInfo,
        loaded: false,
        error: err instanceof Error ? err.message : String(err),
      },
    };
  }
}
