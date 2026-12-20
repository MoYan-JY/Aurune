// SPDX-License-Identifier: GPL-3.0-only

import type { DesktopIpcContext } from './types.js';
import { registerAudioVocalIpcHandlers } from './register-audio-vocal-ipc.js';
import { registerMediaExportIpcHandlers } from './register-media-export-ipc.js';
import { registerModsUpdaterProfileIpcHandlers } from './register-mods-updater-profile-ipc.js';
import { registerSystemLibraryIpcHandlers } from './register-system-library-ipc.js';

export type { DesktopIpcContext, CoreCallFn, ProxyRegisterFn } from './types.js';

/**
 * Registers all modular Electron Main IPC domains using the shared `DesktopIpcContext` contract.
 */
export function registerModularDesktopIpcHandlers(ctx: DesktopIpcContext): void {
  registerSystemLibraryIpcHandlers(ctx);
  registerAudioVocalIpcHandlers(ctx);
  registerMediaExportIpcHandlers(ctx);
  registerModsUpdaterProfileIpcHandlers(ctx);
}
