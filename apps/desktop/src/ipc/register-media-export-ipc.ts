// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import {
  BrowserWindow,
  ClipboardItem as ElectronClipboardItem,
  app,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
} from 'electron';
import {
  MAX_MELOSCENE_BYTES,
  validateMeloScenePack,
  type AppSettings,
  type MeloScenePack,
  type StageGatewaySettings,
  type StageLiveStatePayload,
  type VideoExportRequest,
} from '@meloharbor/shared';
import { allowLocalFile, allowRootDirectory, buildLocalMediaUrl } from '../protocol-core.js';
import { isSafeMpvBinaryPath } from '../hifi-engine.js';
import { isSafeFfmpegBinaryPath, saveFastMp4WithDurationFix } from '../video-export.js';
import type { DesktopIpcContext } from './types.js';

/**
 * Registers Dialogs, Media/Scene Pack Export, Wallpaper Mode, Video Export, Stage Gateway & Notes Export IPCs.
 */
export function registerMediaExportIpcHandlers(ctx: DesktopIpcContext): void {
  const { callCore, proxy, protocolPolicy } = ctx;

  ipcMain.handle('dialog:pickExternalBinary', async (_ev, tool: 'ffmpeg' | 'mpv') => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const isMac = process.platform === 'darwin';
    const isWin = process.platform === 'win32';
    const defaultDir = isMac && fs.existsSync('/opt/homebrew/bin') ? '/opt/homebrew/bin' : undefined;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: tool === 'mpv' ? '选择外部 mpv 可执行文件' : '选择外部 FFmpeg 可执行文件',
      defaultPath: defaultDir,
      properties: isMac ? ['openFile', 'showHiddenFiles'] : ['openFile'],
      filters: isWin
        ? [{ name: `${tool.toUpperCase()} 可执行文件`, extensions: ['exe'] }]
        : undefined,
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const chosen = res.filePaths[0];
    if (tool === 'mpv') {
      if (!isSafeMpvBinaryPath(chosen)) {
        throw new Error('安全策略拦截：所选文件不是合法的本地 mpv 可执行文件');
      }
      ctx.setApprovedExternalMpvPath(chosen);
      ctx.getHifiCtrl().probe(chosen);
      return chosen;
    }
    if (!isSafeFfmpegBinaryPath(chosen)) {
      throw new Error('安全策略拦截：所选文件不是合法的本地 FFmpeg 可执行文件');
    }
    ctx.setApprovedExternalFfmpegPath(chosen);
    ctx.getVideoExportCtrl().getCapabilities(chosen, true);
    return chosen;
  });

  ipcMain.handle('dialog:pickFiles', async (_ev, kind: string): Promise<string[]> => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return [];
    if (kind === 'save_meloscene') {
      const r = await dialog.showSaveDialog(mainWindow, {
        title: '导出 Aurune 场景包 (.meloscene)',
        defaultPath: path.join(app.getPath('downloads'), '我的氛围场景.meloscene'),
        filters: [{ name: 'Aurune 场景包', extensions: ['meloscene'] }],
      });
      return r.canceled || !r.filePath ? [] : [r.filePath];
    }
    if (kind === 'save_png') {
      const r = await dialog.showSaveDialog(mainWindow, {
        title: '导出歌词海报卡 PNG',
        defaultPath: path.join(app.getPath('downloads'), 'Aurune-歌词海报.png'),
        filters: [{ name: 'PNG 图像', extensions: ['png'] }],
      });
      return r.canceled || !r.filePath ? [] : [r.filePath];
    }
    if (kind === 'folder') {
      const r = await dialog.showOpenDialog(mainWindow, {
        title: '选择本地音乐文件夹',
        properties: ['openDirectory'],
      });
      if (!r.canceled) {
        for (const dir of r.filePaths) allowRootDirectory(protocolPolicy, dir);
      }
      return r.canceled ? [] : r.filePaths;
    }

    const filtersMap: Record<string, Electron.FileFilter[]> = {
      audio: [
        { name: '音频文件', extensions: ['flac', 'wav', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'wma', 'ape', 'alac', 'aiff'] },
      ],
      image: [{ name: '背景图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }],
      cover: [{ name: '专辑封面图片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
      video: [{ name: '循环视频背景', extensions: ['mp4', 'm4v', 'mov', 'webm'] }],
      meloscene: [{ name: 'Aurune 场景包', extensions: ['meloscene', 'json'] }],
      melomod: [{ name: 'Aurune 开放扩展 Mod 插件', extensions: ['aurunemod', 'melomod', 'json'] }],
    };

    const r = await dialog.showOpenDialog(mainWindow, {
      title: '选择文件',
      properties: kind === 'audio' ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: filtersMap[kind] ?? [],
    });
    if (!r.canceled && (kind === 'audio' || kind === 'image' || kind === 'cover' || kind === 'video')) {
      for (const fp of r.filePaths) allowLocalFile(protocolPolicy, fp);
    }
    return r.canceled ? [] : r.filePaths;
  });

  const MAX_PNG_DATA_URL_BYTES = 32 * 1024 * 1024;
  const MAX_FAST_MP4_BYTES = 512 * 1024 * 1024;
  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  ipcMain.handle('media:saveDataUrlPng', async (_ev, dataUrl: string, defaultName: string) => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return { saved: false };
    const raw = typeof dataUrl === 'string' ? dataUrl.trim() : '';
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(raw);
    if (!match) return { saved: false };
    const b64 = match[1].replace(/\s+/g, '');
    if (b64.length === 0 || b64.length > Math.ceil((MAX_PNG_DATA_URL_BYTES * 4) / 3) + 4) {
      return { saved: false };
    }
    const decoded = Buffer.from(b64, 'base64');
    if (
      decoded.byteLength < 8 ||
      decoded.byteLength > MAX_PNG_DATA_URL_BYTES ||
      !decoded.subarray(0, 8).equals(PNG_MAGIC)
    ) {
      return { saved: false };
    }
    const safeFileName =
      path.basename(String(defaultName || 'Aurune-歌词海报.png')).replace(/[\\/:*?"<>|\0]/g, '_') ||
      'Aurune-歌词海报.png';
    const r = await dialog.showSaveDialog(mainWindow, {
      title: '保存 Aurune 歌词海报卡',
      defaultPath: path.join(app.getPath('downloads'), safeFileName),
      filters: [{ name: 'PNG 图像', extensions: ['png'] }],
    });
    if (r.canceled || !r.filePath) return { saved: false };
    try {
      fs.writeFileSync(r.filePath, decoded);
      return { saved: true, filePath: r.filePath };
    } catch {
      return { saved: false };
    }
  });

  ipcMain.handle('media:copyDataUrlClipboard', async (_ev, dataUrl: string) => {
    const img = nativeImage.createFromDataURL(dataUrl);
    if (img.isEmpty()) return false;
    const pngBuf = img.toPNG();
    await clipboard.write([
      new ElectronClipboardItem({
        'image/png': new Blob([new Uint8Array(pngBuf)], { type: 'image/png' }),
      }),
    ]);
    return true;
  });

  ipcMain.handle('scene:export', async (_ev, name: string, description?: string) => {
    const pack = await callCore<MeloScenePack>('scene:export', { name, description });
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow) return { saved: false, pack };
    const safeSceneFileName = `${name.replace(/[\\/:*?"<>|]/g, '_') || 'aurune-scene'}.meloscene`;
    const r = await dialog.showSaveDialog(mainWindow, {
      title: '导出 .meloscene 场景包',
      defaultPath: path.join(app.getPath('downloads'), safeSceneFileName),
      filters: [{ name: 'Aurune 场景包', extensions: ['meloscene'] }],
    });
    if (r.canceled || !r.filePath) return { saved: false, pack };
    fs.writeFileSync(r.filePath, JSON.stringify(pack, null, 2), 'utf8');
    return { saved: true, filePath: r.filePath, pack };
  });

  ipcMain.handle('scene:import', async () => {
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { imported: false, error: '主窗口不可用' };
    }
    const r = await dialog.showOpenDialog(mainWindow, {
      title: '导入 .meloscene 场景包',
      properties: ['openFile'],
      filters: [{ name: 'Aurune 场景包', extensions: ['meloscene', 'json'] }],
    });
    if (r.canceled || r.filePaths.length === 0) return { imported: false };
    const targetPath = r.filePaths[0];
    try {
      const rawText = await ctx.readBoundedUtf8File(targetPath, MAX_MELOSCENE_BYTES);
      const parsed = JSON.parse(rawText) as unknown;
      const checked = validateMeloScenePack(parsed);
      if (!checked.ok) {
        return { imported: false, error: checked.error };
      }
      const res = await callCore<{ settings: AppSettings; pack: MeloScenePack }>('scene:import', {
        pack: checked.data.pack,
      });
      return { imported: true, settings: res.settings, pack: res.pack };
    } catch (err) {
      return { imported: false, error: (err as Error).message };
    }
  });

  // Win10 Classic + Win11 24H2 Dynamic Lyrics Wallpaper Mode
  ipcMain.handle('wallpaper:getDisplays', () => ctx.getWallpaperCtrl().getDisplays());
  ipcMain.handle('wallpaper:getStatus', () => ctx.getWallpaperCtrl().getStatus());
  ipcMain.handle(
    'wallpaper:enable',
    async (_ev, options?: { displayId?: number | null; skipConfirm?: boolean }) => {
      const settings = await callCore<AppSettings>('settings:get');
      const wpCfg = settings.desktop.wallpaper;
      const st = await ctx.getWallpaperCtrl().enable(ctx.getMainWindow(), {
        displayId: options?.displayId ?? wpCfg?.displayId ?? null,
        skipConfirm: options?.skipConfirm ?? Boolean(wpCfg?.confirmedFirstWarning),
        interactiveMouse: wpCfg?.interactiveMouse ?? true,
        pauseOnFullscreen: wpCfg?.pauseOnFullscreen ?? true,
      });
      if (st.active && !wpCfg?.confirmedFirstWarning) {
        await callCore('settings:update', {
          patch: {
            desktop: {
              ...settings.desktop,
              wallpaper: {
                displayId: st.targetDisplayId,
                interactiveMouse: wpCfg?.interactiveMouse ?? true,
                pauseOnFullscreen: wpCfg?.pauseOnFullscreen ?? true,
                confirmedFirstWarning: true,
              },
            },
          },
        });
      }
      ctx.getNativeCtrl()?.setWallpaperActiveState(st.active);
      return st;
    }
  );
  ipcMain.handle('wallpaper:disable', () => {
    const st = ctx.getWallpaperCtrl().disable();
    ctx.getNativeCtrl()?.setWallpaperActiveState(st.active);
    return st;
  });

  // Dual-Channel Lyric PV Video Export
  ipcMain.handle('videoExport:getCapabilities', async () => {
    return ctx.getVideoExportCtrl().getCapabilities(ctx.getApprovedExternalFfmpegPath(), false);
  });

  ipcMain.handle('videoExport:cancel', (_ev, jobId?: string) => ctx.getVideoExportCtrl().cancel(jobId));

  ipcMain.handle(
    'videoExport:saveFastMp4',
    async (
      _ev,
      params: { bytes: Uint8Array; durationSec: number; defaultFileName: string; explicitPath?: string }
    ) => {
      const payloadBytes = params?.bytes instanceof Uint8Array ? params.bytes : new Uint8Array(params?.bytes ?? []);
      if (payloadBytes.byteLength === 0 || payloadBytes.byteLength > MAX_FAST_MP4_BYTES) {
        return { ok: false, jobId: 'fast_size_guard', error: '导出视频数据为空或超过 512MB 安全上限' };
      }
      // Security: NEVER honor renderer-supplied `explicitPath` directly — destination must ALWAYS come
      // from native `dialog.showSaveDialog` to prevent arbitrary file write from a compromised renderer.
      const mainWindow = ctx.getMainWindow();
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, jobId: 'fast_cancel', error: '主窗口不可用' };
      }
      const rawDefaultName = String(params?.defaultFileName || 'aurune-pv.mp4');
      const isWebm = rawDefaultName.toLowerCase().endsWith('.webm');
      const safeFastName =
        path.basename(rawDefaultName).replace(/[\\/:*?"<>|\0]/g, '_') || 'aurune-pv.mp4';
      const res = await dialog.showSaveDialog(mainWindow, {
        title: '保存动态歌词 PV（通道 A 免 FFmpeg 极速导出）',
        defaultPath: path.join(app.getPath('downloads'), safeFastName),
        filters: isWebm
          ? [{ name: 'WebM 视频', extensions: ['webm'] }]
          : [{ name: 'MP4 视频', extensions: ['mp4'] }],
      });
      if (res.canceled || !res.filePath) {
        return { ok: false, jobId: 'fast_cancel', error: '用户已取消保存' };
      }
      return saveFastMp4WithDurationFix({
        bytes: payloadBytes,
        durationSec: params.durationSec,
        outputPath: res.filePath,
      });
    }
  );

  ipcMain.handle('videoExport:start', async (_ev, request: VideoExportRequest) => {
    const meloModMgr = ctx.getMeloModMgr();
    if (!meloModMgr?.hasActiveCapability('lyric_pv_export')) {
      return {
        ok: false,
        jobId: 'exp_mod_required',
        error: '「动态歌词 PV 导出」已拆分为独立外置 Mod，请先在「空间调景 & 设置 → 开放 Mod 插件中心」导入并启用',
      };
    }
    const trackMeta = await callCore<{
      title: string;
      artist: string;
      album: string;
      filePath: string | null;
      coverPath: string | null;
      coverUrl: string | null;
      lyricOffsetMs?: number;
      lines: Array<{ startMs: number; endMs?: number; text: string; translation?: string; isChorus?: boolean }>;
    }>('videoExport:getTrackPayload', { trackId: request.trackId });

    // Security: NEVER honor renderer-supplied `request.outputPath` — always pick destination via native dialog.
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { ok: false, jobId: 'exp_cancel', error: '主窗口不可用' };
    }
    const ext =
      request.format === 'mov_alpha' ? 'mov' : request.format === 'webm_alpha' ? 'webm' : 'mp4';
    const safeTitle = (trackMeta.title || 'Aurune-PV').replace(/[\\/:*?"<>|\0]/g, '_');
    const r = await dialog.showSaveDialog(mainWindow, {
      title: '保存专业级动态歌词 PV（通道 B FFmpeg 管道导出）',
      defaultPath: path.join(app.getPath('downloads'), `${safeTitle}-${request.aspectRatio.replace(':', 'x')}.${ext}`),
      filters: [
        ext === 'mov'
          ? { name: 'ProRes 4444 透明 MOV', extensions: ['mov'] }
          : ext === 'webm'
            ? { name: 'VP9 透明 WebM', extensions: ['webm'] }
            : { name: 'MP4 视频', extensions: ['mp4'] },
      ],
    });
    if (r.canceled || !r.filePath) {
      return { ok: false, jobId: 'exp_cancel', error: '用户已取消保存' };
    }
    const targetPath = r.filePath;

    let resolvedCoverUrl = trackMeta.coverUrl;
    if (!resolvedCoverUrl && trackMeta.coverPath) {
      allowLocalFile(protocolPolicy, trackMeta.coverPath);
      resolvedCoverUrl = buildLocalMediaUrl(trackMeta.coverPath, protocolPolicy.capabilityToken);
    }

    let resolvedAudioPath: string | null = null;
    if (request.includeAudio === true) {
      resolvedAudioPath = trackMeta.filePath;
      if (!resolvedAudioPath && request.trackId) {
        try {
          const hasVipMod = Boolean(meloModMgr?.hasActiveCapability('vip_cross_source_fallback'));
          const stream = await callCore<{ url?: string | null }>('provider:resolveStream', {
            trackId: request.trackId,
            playbackEpoch: 0,
            options: { skipSilentFallback: !hasVipMod },
          });
          if (stream?.url?.startsWith('local-priority://')) {
            const localId = stream.url.replace('local-priority://', '');
            const localInfo = await callCore<{ filePath: string | null }>('track:getLocalFilePath', {
              trackId: localId,
            });
            resolvedAudioPath = localInfo?.filePath ?? null;
          } else if (stream?.url && /^https?:\/\//i.test(stream.url)) {
            resolvedAudioPath = stream.url;
          }
        } catch {
          resolvedAudioPath = null;
        }
      }
    }

    const selectedSet =
      Array.isArray(request.selectedLineIndices) && request.selectedLineIndices.length > 0
        ? new Set(request.selectedLineIndices)
        : null;
    const filteredLines = selectedSet
      ? trackMeta.lines.filter((_line, idx) => selectedSet.has(idx))
      : trackMeta.lines;
    const resolvedOffsetMs =
      typeof request.lyricOffsetMs === 'number' && Number.isFinite(request.lyricOffsetMs)
        ? request.lyricOffsetMs
        : trackMeta.lyricOffsetMs ?? 0;

    return ctx.getVideoExportCtrl().runOffscreenChannelBExport({
      request,
      outputPath: targetPath,
      audioFilePath: resolvedAudioPath,
      ffmpegPath: ctx.getApprovedExternalFfmpegPath(),
      trackPayload: {
        title: trackMeta.title,
        artist: trackMeta.artist,
        album: trackMeta.album,
        coverUrl: resolvedCoverUrl,
        offsetMs: resolvedOffsetMs,
        lines: filteredLines,
      },
      loadExportWindow: async (width, height, transparent) => {
        const offWin = new BrowserWindow({
          width,
          height,
          useContentSize: true,
          enableLargerThanScreen: true,
          show: false,
          frame: false,
          transparent,
          backgroundColor: transparent ? '#00000000' : '#020203',
          webPreferences: ctx.getHardenedWebPreferences({
            offscreen: true,
          }),
        });
        offWin.setContentSize(width, height);
        await offWin.loadURL(ctx.getOverlayUrl('video-export'));
        return offWin;
      },
    });
  });

  // Open Stage Gateway (OBS + LAN Mobile Remote)
  proxy('stageGateway:getStatus', 'stageGateway:getStatus');
  proxy('stageGateway:configure', 'stageGateway:configure', (patch) => ({
    patch: (patch as Partial<StageGatewaySettings>) ?? {},
  }));
  proxy('stageGateway:rotateCode', 'stageGateway:rotateCode');
  ipcMain.on('stageGateway:publishState', (_ev, state: StageLiveStatePayload) => {
    if (!ctx.getCoreProc()) return;
    void callCore('stageGateway:publishState', { state }).catch(() => {
      // ignore transient core restarts
    });
  });

  ipcMain.handle('notes:exportMarkdown', async (_ev, trackId?: string) => {
    const res = await callCore<{ markdown: string }>('notes:exportMarkdown', { trackId });
    const markdown = res?.markdown || '';
    const mainWindow = ctx.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { saved: false, markdown };
    }
    const pick = await dialog.showSaveDialog(mainWindow, {
      title: '导出 Aurune 听歌日记 (Markdown)',
      defaultPath: path.join(app.getPath('downloads'), `Aurune-听歌日记-${new Date().toISOString().slice(0, 10)}.md`),
      filters: [{ name: 'Markdown 日记', extensions: ['md'] }],
    });
    if (pick.canceled || !pick.filePath) {
      return { saved: false, markdown };
    }
    try {
      fs.writeFileSync(pick.filePath, markdown, 'utf8');
      return { saved: true, filePath: pick.filePath, markdown };
    } catch {
      return { saved: false, markdown };
    }
  });
}
