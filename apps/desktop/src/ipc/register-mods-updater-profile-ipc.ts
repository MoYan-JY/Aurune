// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, ipcMain, net } from 'electron';
import {
  executeSafeModNetFetch,
  type AppSettings,
  type ModImportOptions,
  type ModNetFetchRequest,
  type ProviderAccountStatus,
  type ProviderId,
  type UpdateChannel,
  type UpdateSettings,
  type UserProfileSettings,
} from '@meloharbor/shared';
import { allowLocalFile, allowRootDirectory, buildLocalMediaUrl } from '../protocol-core.js';
import {
  buildMacPendingRecoveryScript,
  buildPendingRecoveryScript,
  launchDetachedPosixShellScript,
  launchDetachedPowerShellScriptVerified,
  resolveMacAppBundlePath,
} from '../updater-install.js';
import {
  MAX_AVATAR_BYTES,
  clearManagedAvatars,
  detectImageBufferFormat,
  getManagedProfileDir,
  sanitizeNickname,
  sanitizeSignature,
  saveManagedAvatarBuffer,
  saveManagedAvatarDataUrl,
} from '../profile-storage.js';
import type { DesktopIpcContext } from './types.js';

/**
 * Registers MeloMod Framework, Ed25519 Updater & Recovery, User Profile & Renderer Diagnostics IPC handlers.
 */
export function registerModsUpdaterProfileIpcHandlers(ctx: DesktopIpcContext): void {
  const { callCore, protocolPolicy } = ctx;

  // MeloMod Framework v2.1
  ipcMain.handle('melomod:list', () => ctx.getMeloModMgr().list());
  ipcMain.handle('melomod:inspect', async (_ev, filePath?: string) => {
    let targetPath = typeof filePath === 'string' && filePath.trim() ? filePath.trim() : '';
    if (!targetPath) {
      const mainWindow = ctx.getMainWindow();
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, error: '主窗口不可用' };
      }
      const r = await dialog.showOpenDialog(mainWindow, {
        title: '选择 Aurune 扩展 Mod 插件 (.aurunemod / .melomod.json)',
        properties: ['openFile'],
        filters: [{ name: 'Aurune 扩展 Mod', extensions: ['aurunemod', 'json', 'melomod'] }],
      });
      if (r.canceled || r.filePaths.length === 0) {
        return { ok: false, error: '已取消导入' };
      }
      targetPath = r.filePaths[0];
    }
    const res = await ctx.getMeloModMgr().inspectFile(targetPath);
    const { scriptCode: _omit, companionFiles: _omitBridge, ...safeInspect } = res;
    return safeInspect;
  });

  ipcMain.handle('melomod:import', async (_ev, filePath?: string, options?: ModImportOptions) => {
    const meloModMgr = ctx.getMeloModMgr();
    const modBridgeSupervisor = ctx.getModBridgeSupervisor();
    const safeOptions: ModImportOptions | undefined =
      options && typeof options === 'object'
        ? {
            approvalTicket:
              typeof options.approvalTicket === 'string' && options.approvalTicket.trim()
                ? options.approvalTicket.trim()
                : undefined,
            approveNativeCompanion: options.approveNativeCompanion === true,
          }
        : undefined;
    // Security gate (A01/A07): renderer IPC may NEVER grant native companion execution without a valid inspect ticket!
    if (safeOptions?.approveNativeCompanion && !safeOptions.approvalTicket) {
      return {
        ok: false,
        error: '安全拦截：授予本机原生伴生进程权限必须携带经权限审查签发的一次性 approvalTicket',
      };
    }

    let targetPath = typeof filePath === 'string' && filePath.trim() ? filePath.trim() : '';
    if (!targetPath) {
      const mainWindow = ctx.getMainWindow();
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, error: '主窗口不可用' };
      }
      const r = await dialog.showOpenDialog(mainWindow, {
        title: '导入 Aurune 扩展 Mod 插件 (.aurunemod / .melomod.json)',
        properties: ['openFile'],
        filters: [{ name: 'Aurune 扩展 Mod', extensions: ['aurunemod', 'json', 'melomod'] }],
      });
      if (r.canceled || r.filePaths.length === 0) {
        return { ok: false, error: '已取消导入' };
      }
      targetPath = r.filePaths[0];
    }
    let stoppedModId: string | null = null;
    try {
      let targetModId: string | null = safeOptions?.approvalTicket
        ? meloModMgr.peekTicketModId(safeOptions.approvalTicket)
        : null;
      if (!targetModId) {
        const preInspect = await meloModMgr.inspectFile(targetPath);
        if (preInspect.ok && preInspect.manifest?.id) {
          targetModId = preInspect.manifest.id;
        }
      }
      if (targetModId) {
        stoppedModId = targetModId;
        await modBridgeSupervisor?.stopModBridgeAndWait(targetModId, { silent: true });
      }
      return await meloModMgr.importFromFileAsync(targetPath, safeOptions);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      if (stoppedModId || modBridgeSupervisor) {
        void modBridgeSupervisor?.syncAll();
      }
    }
  });

  ipcMain.handle('melomod:getBundle', (_ev, modId: string) => ctx.getMeloModMgr().getBundle(modId));
  ipcMain.handle(
    'melomod:updateConfig',
    (_ev, modId: string, patch: Record<string, string | number | boolean>) => {
      const res = ctx.getMeloModMgr().updateConfig(modId, patch);
      if (res.ok) {
        void ctx.getModBridgeSupervisor()?.syncAll();
      }
      return res;
    }
  );
  ipcMain.handle('melomod:netFetch', async (_ev, modId: string, req: ModNetFetchRequest) => {
    return executeSafeModNetFetch({
      req,
      validateUrl: (url) => ctx.getMeloModMgr().validateNetFetch(modId, url),
      httpsFetch: (input, init) => net.fetch(input, init),
      loopbackFetch: (input, init) => fetch(input, init),
    });
  });
  ipcMain.handle('melomod:storageGet', (_ev, modId: string, key: string) =>
    ctx.getMeloModMgr().storageGet(modId, key)
  );
  ipcMain.handle('melomod:storageSet', (_ev, modId: string, key: string, value: unknown) =>
    ctx.getMeloModMgr().storageSet(modId, key, value)
  );
  ipcMain.handle('melomod:storageRemove', (_ev, modId: string, key: string) =>
    ctx.getMeloModMgr().storageRemove(modId, key)
  );
  ipcMain.handle('melomod:storageKeys', (_ev, modId: string) =>
    ctx.getMeloModMgr().storageKeys(modId)
  );
  ipcMain.handle('melomod:setEnabled', (_ev, modId: string, enabled: boolean) => {
    const res = ctx.getMeloModMgr().setEnabled(modId, enabled);
    void ctx.getModBridgeSupervisor()?.syncAll();
    return res;
  });
  ipcMain.handle('melomod:setNativeApproval', (_ev, modId: string, approved: boolean) => {
    const res = ctx.getMeloModMgr().setNativeCompanionApproval(modId, approved);
    void ctx.getModBridgeSupervisor()?.syncAll();
    return res;
  });
  ipcMain.handle('melomod:remove', async (_ev, modId: string) => {
    await ctx.getModBridgeSupervisor()?.stopModBridgeAndWait(modId);
    return ctx.getMeloModMgr().remove(modId);
  });
  ipcMain.handle('melomod:getBridgeStatuses', () => ctx.getModBridgeSupervisor()?.getStatuses() ?? []);
  ipcMain.handle('melomod:restartBridge', (_ev, modId: string) => {
    const sup = ctx.getModBridgeSupervisor();
    return sup ? sup.restartModBridge(modId) : { ok: false, error: '后台伴生管理器未就绪' };
  });
  ipcMain.handle('melomod:getBridgeLogs', (_ev, modId: string) =>
    ctx.getModBridgeSupervisor()?.getBridgeLogs(modId) ?? []
  );

  // Portable runtimes for Mod companion services
  const getRequiredPythonRange = (modId?: string): string | undefined =>
    ctx.getMeloModMgr().list().mods.find((m) => m.id === modId)?.manifest.companionBridge?.pythonVersionRange;

  ipcMain.handle('melomod:getManagedRuntimes', () => ctx.getModRuntimeMgr()?.listManagedRuntimes() ?? []);
  ipcMain.handle(
    'melomod:installRuntime',
    async (_ev, req?: { runtime?: string; versionRange?: string; modId?: string }) => {
      const mgr = ctx.getModRuntimeMgr();
      if (!mgr || req?.runtime !== 'python') return { ok: false, error: '不支持的运行环境' };
      const modId = typeof req.modId === 'string' ? req.modId : undefined;
      // What an installed Mod needs is read from its manifest, not from the page.
      const versionRange = modId
        ? getRequiredPythonRange(modId)
        : typeof req.versionRange === 'string'
          ? req.versionRange
          : undefined;
      return mgr.installRuntime({ runtime: 'python', versionRange, modId });
    }
  );
  ipcMain.handle('melomod:cancelRuntimeInstall', () => ({
    ok: ctx.getModRuntimeMgr()?.cancelInstall() ?? false,
  }));
  ipcMain.handle(
    'melomod:selectCustomRuntimePath',
    async (_ev, req?: { runtime?: string; modId?: string; clear?: boolean }) => {
      const mgr = ctx.getModRuntimeMgr();
      if (!mgr || req?.runtime !== 'python') return { ok: false, error: '不支持的运行环境' };
      const modId = typeof req.modId === 'string' ? req.modId : undefined;
      if (req.clear === true) {
        mgr.clearCustomExecutablePath('python');
        if (modId) void ctx.getModBridgeSupervisor()?.restartModBridge(modId);
        return { ok: true, path: null };
      }
      const mainWindow = ctx.getMainWindow();
      if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, error: '主窗口不可用' };
      const picked = await dialog.showOpenDialog(mainWindow, {
        title: '选择本机 Python 解释器',
        properties: ['openFile', 'dontAddToRecent'],
        filters: process.platform === 'win32' ? [{ name: 'Python 解释器', extensions: ['exe'] }] : undefined,
      });
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: false, cancelled: true, error: '已取消选择' };
      }
      const res = await mgr.setCustomExecutablePath('python', picked.filePaths[0], getRequiredPythonRange(modId));
      if (res.ok) void ctx.getModBridgeSupervisor()?.restartBridgesAwaitingRuntime(modId);
      return res;
    }
  );
  ipcMain.handle('melomod:removeManagedRuntime', async (_ev, req?: { runtime?: string; version?: string }) => {
    const mgr = ctx.getModRuntimeMgr();
    if (!mgr || req?.runtime !== 'python') return { ok: false, error: '不支持的运行环境' };
    const sup = ctx.getModBridgeSupervisor();
    const stopped = (await sup?.stopBridgesUsingManagedRuntime()) ?? [];
    const res = await mgr.removeManagedRuntime(
      'python',
      typeof req.version === 'string' ? req.version : undefined
    );
    // They report the missing interpreter, or continue on a Python installed in the meantime.
    for (const modId of stopped) void sup?.restartModBridge(modId);
    return res;
  });

  ipcMain.handle('melomod:setSafeMode', async (_ev, safeMode: boolean) => {
    const res = ctx.getMeloModMgr().setSafeMode(safeMode);
    void ctx.getModBridgeSupervisor()?.syncAll();
    try {
      const cur = await callCore<AppSettings>('settings:get');
      await callCore('settings:update', {
        patch: { desktop: { ...cur.desktop, meloModSafeMode: res.safeMode } },
      });
    } catch {
      // non-fatal
    }
    return res;
  });

  // MeloUpdater: Unified Online Check, Delta Update & Power-Loss Recovery
  ipcMain.handle('updater:getState', () => ctx.getUpdaterCtrl().getState());
  ipcMain.handle(
    'updater:check',
    (_ev, options?: { manual?: boolean; channel?: UpdateChannel; feedUrls?: string[] }) =>
      ctx.getUpdaterCtrl().checkForUpdates(options)
  );
  ipcMain.handle('updater:download', () => ctx.getUpdaterCtrl().downloadUpdate());
  ipcMain.handle('updater:cancelDownload', () => ctx.getUpdaterCtrl().cancelDownload());
  ipcMain.handle('updater:installAndRestart', () => ctx.getUpdaterCtrl().installAndRestart());
  ipcMain.handle('updater:skipVersion', (_ev, version: string | null) =>
    ctx.getUpdaterCtrl().skipVersion(version)
  );
  ipcMain.handle('updater:updateSettings', (_ev, patch: Partial<UpdateSettings>) =>
    ctx.getUpdaterCtrl().updateSettings(patch)
  );
  ipcMain.handle('updater:recoverPending', async (_ev, txId?: string) => {
    const updaterCtrl = ctx.getUpdaterCtrl();
    const snap = updaterCtrl.refreshPendingRecovery({ excludePids: [process.pid] });
    const pending = snap.pendingRecovery;
    if (!pending || (txId && pending.txId !== txId)) {
      return updaterCtrl.recoverPendingTransaction(txId, { excludePids: [process.pid] });
    }
    if (pending.processStillRunning) {
      return {
        ok: false,
        blockedByRunningProcess: true,
        restoredCount: 0,
        deletedCount: 0,
        verifiedCount: 0,
        message: '检测到目标目录中仍有其他 Aurune 进程正在运行，已禁止强制覆盖。请先完全退出后再重试恢复。',
        state: snap,
      };
    }
    const ownInstallDir = path.resolve(path.dirname(process.execPath)).toLowerCase();
    const pendingTargetDir = path.resolve(pending.targetDir).toLowerCase();
    if (process.platform === 'win32' && app.isPackaged && ownInstallDir === pendingTargetDir) {
      const script = buildPendingRecoveryScript({
        oldPid: process.pid,
        txDir: pending.txDir,
        targetDir: pending.targetDir,
        backupDir: path.join(pending.txDir, 'backup'),
        exePath: process.execPath,
      });
      await launchDetachedPowerShellScriptVerified(script, 'meloharbor-tx-recover');
      ctx.setIsQuitting(true);
      ctx.setQuitShutdownDone(true);
      ctx.closeAllAuxiliaryWindows();
      ctx.getVideoExportCtrl()?.cancel();
      ctx.getWallpaperCtrl()?.dispose();
      ctx.getHifiCtrl()?.stop();
      ctx.getNativeCtrl()?.dispose();
      ctx.getModRuntimeMgr()?.cancelAll();
      ctx.getModBridgeSupervisor()?.stopAll(true);
      if (ctx.getCoreProc()) {
        await Promise.race([
          callCore('shutdown').catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      }
      app.exit(0);
      return {
        ok: true,
        restoredCount: 0,
        deletedCount: 0,
        verifiedCount: 0,
        message: '已启动离线恢复程序，正在退出并还原上一版本文件后重新启动…',
        state: snap,
      };
    }
    const ownMacApp = process.platform === 'darwin' ? resolveMacAppBundlePath(process.execPath) : null;
    if (
      process.platform === 'darwin' &&
      app.isPackaged &&
      ownMacApp &&
      path.resolve(ownMacApp).toLowerCase() === pendingTargetDir
    ) {
      const recoveryRoot = path.join(app.getPath('userData'), 'update-recovery');
      const script = buildMacPendingRecoveryScript({
        oldPid: process.pid,
        txDir: pending.txDir,
        targetAppPath: ownMacApp,
        backupDir: path.join(pending.txDir, 'backup'),
        bakAppPath: pending.mode === 'full_zip' ? `${ownMacApp}.bak` : '',
      });
      launchDetachedPosixShellScript(script, recoveryRoot, 'aurune-mac-recover');
      ctx.setIsQuitting(true);
      ctx.setQuitShutdownDone(true);
      ctx.closeAllAuxiliaryWindows();
      ctx.getVideoExportCtrl()?.cancel();
      ctx.getHifiCtrl()?.stop();
      ctx.getNativeCtrl()?.dispose();
      ctx.getModRuntimeMgr()?.cancelAll();
      ctx.getModBridgeSupervisor()?.stopAll(true);
      if (ctx.getCoreProc()) {
        await Promise.race([
          callCore('shutdown').catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      }
      app.exit(0);
      return {
        ok: true,
        restoredCount: 0,
        deletedCount: 0,
        verifiedCount: 0,
        message: '已启动 macOS 离线恢复程序，正在退出并还原上一版本应用包后重新启动…',
        state: snap,
      };
    }
    return updaterCtrl.recoverPendingTransaction(txId, { excludePids: [process.pid] });
  });

  ipcMain.handle('updater:dismissPendingRecovery', (_ev, txId?: string) =>
    ctx.getUpdaterCtrl().dismissPendingRecovery(txId)
  );

  ipcMain.handle(
    'app:confirmInteractiveReady',
    async (ev, proof?: { mountedRoot?: boolean; page?: string }) => {
      const mainWindow = ctx.getMainWindow();
      if (!mainWindow || mainWindow.isDestroyed() || ev.sender.id !== mainWindow.webContents.id) {
        return { ok: false, readyMarkerWritten: false, reason: 'invalid_sender' };
      }
      if (!proof?.mountedRoot || ctx.getIsQuitting() || mainWindow.webContents.isCrashed()) {
        return { ok: false, readyMarkerWritten: false, reason: 'ui_not_interactive' };
      }
      let dbHealth: {
        ok: boolean;
        quickCheck: string;
        trackCount: number;
        playlistCount: number;
      } | null = null;
      try {
        dbHealth = await callCore('db:healthCheck');
      } catch {
        dbHealth = null;
      }
      if (!dbHealth?.ok || dbHealth.quickCheck !== 'ok') {
        return { ok: false, readyMarkerWritten: false, reason: 'core_or_db_unhealthy' };
      }
      const targetMarker = ctx.getPendingSwapReadyMarkerPath();
      if (!targetMarker) {
        return { ok: true, readyMarkerWritten: false };
      }
      try {
        const payload = JSON.stringify({
          ready: true,
          coreReady: true,
          dbReadable: true,
          uiInteractive: true,
          page: typeof proof.page === 'string' ? proof.page : 'home',
          trackCount: dbHealth.trackCount,
          playlistCount: dbHealth.playlistCount,
          confirmedAt: new Date().toISOString(),
        });
        fs.writeFileSync(targetMarker, payload, { encoding: 'utf8', flag: 'wx' });
        ctx.clearPendingSwapReadyMarkerPath();
        const deferredCleanup = ctx.consumePendingPostUpdateCleanup();
        if (deferredCleanup) {
          setTimeout(() => {
            if (!ctx.getIsQuitting()) deferredCleanup();
          }, 3000);
        }
        return { ok: true, readyMarkerWritten: true };
      } catch {
        return { ok: false, readyMarkerWritten: false, reason: 'marker_write_failed' };
      }
    }
  );

  // User Profile: Custom Nickname, Signature & Managed Local Avatar
  ipcMain.handle(
    'profile:update',
    async (_ev, patch: { nickname?: string; signature?: string }): Promise<UserProfileSettings> => {
      const cur = await callCore<AppSettings>('settings:get');
      const nextProfile: UserProfileSettings = {
        ...cur.profile,
        nickname:
          patch.nickname !== undefined ? sanitizeNickname(patch.nickname) : cur.profile.nickname,
        signature:
          patch.signature !== undefined ? sanitizeSignature(patch.signature) : cur.profile.signature,
        updatedAt: new Date().toISOString(),
      };
      const updated = await callCore<AppSettings>('settings:update', {
        patch: { profile: nextProfile },
      });
      return updated.profile;
    }
  );

  ipcMain.handle('profile:saveAvatarDataUrl', async (_ev, dataUrl: string) => {
    const userDataDir = app.getPath('userData');
    const saved = saveManagedAvatarDataUrl(userDataDir, dataUrl);
    if (!saved.ok) {
      const cur = await callCore<AppSettings>('settings:get');
      return { ok: false, profile: cur.profile, avatarUrl: null, error: saved.error };
    }
    allowRootDirectory(protocolPolicy, getManagedProfileDir(userDataDir));
    allowLocalFile(protocolPolicy, saved.filePath);
    const cur = await callCore<AppSettings>('settings:get');
    const nextProfile: UserProfileSettings = {
      ...cur.profile,
      avatarPath: saved.filePath,
      updatedAt: new Date().toISOString(),
    };
    const updated = await callCore<AppSettings>('settings:update', {
      patch: { profile: nextProfile },
    });
    const avatarUrl = buildLocalMediaUrl(saved.filePath, protocolPolicy.capabilityToken);
    return { ok: true, profile: updated.profile, avatarUrl };
  });

  ipcMain.handle('profile:clearAvatar', async () => {
    const userDataDir = app.getPath('userData');
    clearManagedAvatars(userDataDir);
    const cur = await callCore<AppSettings>('settings:get');
    const nextProfile: UserProfileSettings = {
      ...cur.profile,
      avatarPath: null,
      updatedAt: new Date().toISOString(),
    };
    const updated = await callCore<AppSettings>('settings:update', {
      patch: { profile: nextProfile },
    });
    return { ok: true, profile: updated.profile };
  });

  ipcMain.handle('profile:importFromProvider', async (_ev, requestedProvider?: ProviderId) => {
    const accounts = await callCore<ProviderAccountStatus[]>('provider:getAccounts');
    const loggedIn = accounts.filter((a) => a.loggedIn);
    const chosen = requestedProvider
      ? loggedIn.find((a) => a.provider === requestedProvider) ?? loggedIn[0]
      : loggedIn[0];

    const cur = await callCore<AppSettings>('settings:get');
    if (!chosen) {
      return {
        ok: false,
        profile: cur.profile,
        avatarUrl: cur.profile.avatarPath
          ? buildLocalMediaUrl(cur.profile.avatarPath, protocolPolicy.capabilityToken)
          : null,
        message: '尚未登录任何音乐平台账号，请先在下方授权登录网易云/酷狗/QQ/汽水音乐',
      };
    }

    let nextAvatarPath = cur.profile.avatarPath;
    let importedAvatar = false;
    if (chosen.avatarUrl && /^https?:\/\//i.test(chosen.avatarUrl)) {
      try {
        const res = await net.fetch(chosen.avatarUrl, { method: 'GET' });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          const fmt = buf.length > 0 && buf.length <= MAX_AVATAR_BYTES ? detectImageBufferFormat(buf) : null;
          if (fmt) {
            const userDataDir = app.getPath('userData');
            const savedPath = saveManagedAvatarBuffer(userDataDir, buf, fmt.ext);
            allowRootDirectory(protocolPolicy, getManagedProfileDir(userDataDir));
            allowLocalFile(protocolPolicy, savedPath);
            nextAvatarPath = savedPath;
            importedAvatar = true;
          }
        }
      } catch {
        // Non-fatal
      }
    }

    const importedNick = chosen.nickname ? sanitizeNickname(chosen.nickname) : cur.profile.nickname;
    const nextProfile: UserProfileSettings = {
      ...cur.profile,
      nickname: importedNick || cur.profile.nickname,
      avatarPath: nextAvatarPath,
      updatedAt: new Date().toISOString(),
    };
    const updated = await callCore<AppSettings>('settings:update', {
      patch: { profile: nextProfile },
    });
    const avatarUrl = updated.profile.avatarPath
      ? buildLocalMediaUrl(updated.profile.avatarPath, protocolPolicy.capabilityToken)
      : null;

    return {
      ok: true,
      profile: updated.profile,
      avatarUrl,
      sourceProvider: chosen.provider,
      message: importedAvatar
        ? `已导入平台昵称与高清头像并安全托管至本地`
        : `已导入平台昵称「${updated.profile.nickname || '默认'}」`,
    };
  });

  ipcMain.on(
    'diagnostics:reportRendererError',
    (
      ev,
      payload?: {
        source?: string;
        message?: string;
        stack?: string;
        componentStack?: string;
        route?: string;
      }
    ) => {
      const senderPath = String(ev.sender?.session?.getStoragePath?.() ?? '');
      if (senderPath.includes('meloharbor-provider-')) return;
      if (!payload || typeof payload !== 'object') return;
      const source = ctx.sanitizeSingleLineToken(payload.source || 'renderer', 120) || 'renderer';
      const message = String(payload.message || 'Unknown renderer error').slice(0, 1200);
      const safeRoute = payload.route ? ctx.sanitizeSingleLineToken(payload.route, 120) : '';
      const route = safeRoute ? ` route=${safeRoute}` : '';
      const stack = payload.stack ? `\n  stack: ${String(payload.stack).slice(0, 1600)}` : '';
      const comp = payload.componentStack
        ? `\n  componentStack: ${String(payload.componentStack).slice(0, 1000)}`
        : '';
      ctx.appendRendererDiagnosticLog('renderer-error', `source=${source}${route} message=${message}${stack}${comp}`);
    }
  );
}
