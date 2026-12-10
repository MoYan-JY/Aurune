// SPDX-License-Identifier: GPL-3.0-only

import type { ParsedLyrics, Track } from '@meloharbor/shared';
import { SUPPORTED_AUDIO_EXTENSIONS } from '@meloharbor/shared';
import { autoParseLyrics, buildDedupeKey, decodeLyricBytes } from '@meloharbor/library/browser';
import type { WebDatabase } from './db.js';

interface FsPermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

interface FsHandleLike {
  kind: 'file' | 'directory';
  name: string;
  queryPermission?: (desc?: FsPermissionDescriptor) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc?: FsPermissionDescriptor) => Promise<'granted' | 'denied' | 'prompt'>;
}

interface FsFileHandleLike extends FsHandleLike {
  kind: 'file';
  getFile(): Promise<File>;
}

interface FsDirHandleLike extends FsHandleLike {
  kind: 'directory';
  entries(): AsyncIterable<[string, FsHandleLike]>;
}

declare global {
  interface Window {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FsDirHandleLike>;
    showOpenFilePicker?: (opts?: {
      multiple?: boolean;
      types?: Array<{ description?: string; accept: Record<string, string[]> }>;
    }) => Promise<FsFileHandleLike[]>;
  }
}

const LYRIC_EXTS = new Set(['.ttml', '.yrc', '.krc', '.qrc', '.vtt', '.lrc']);
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const MAX_OBJECT_URLS = 64;

function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

function baseNameNoExt(name: string): string {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
  const file = slash >= 0 ? name.slice(slash + 1) : name;
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

function isLosslessExt(ext: string): boolean {
  return ['.flac', '.wav', '.alac', '.ape', '.aiff', '.aif'].includes(ext);
}

function codecLabelFromExt(ext: string): string {
  const clean = ext.replace(/^\./, '').toUpperCase();
  if (clean === 'WAV') return 'PCM';
  return clean || 'AUDIO';
}

function parseFileNameMeta(fileName: string): { title: string; artist: string } {
  const stem = baseNameNoExt(fileName).trim();
  const sep = stem.indexOf(' - ');
  if (sep > 0) {
    return {
      artist: stem.slice(0, sep).trim() || '未知歌手',
      title: stem.slice(sep + 3).trim() || stem,
    };
  }
  return { title: stem || '未命名音频', artist: '本地曲库' };
}

/**
 * Browser Media Store:
 * - Seeds original Aurune built-in demo tracks (`./demo/...`) so first-time visitors play immediately.
 * - Imports local folders via File System Access API (zero-copy persisted handles) with automatic
 *   OPFS / IndexedDB Blob fallback for Safari / Firefox / Mobile.
 * - Extracts metadata & embedded album cover via `music-metadata` (`parseBlob`) and pairs sibling `.lrc/.ttml/.vtt`.
 * - Strictly manages ObjectURL lifecycle with LRU eviction + `URL.revokeObjectURL()` to prevent RAM leaks.
 */
export class WebMediaStore {
  private readonly db: WebDatabase;
  private readonly objectUrlCache = new Map<string, string>();
  private readonly pendingPickedFiles = new Map<string, File>();

  constructor(db: WebDatabase) {
    this.db = db;
  }

  public supportsFileSystemAccess(): boolean {
    return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
  }

  public async seedBuiltinDemoTracksIfEmpty(): Promise<void> {
    const existing = this.db.getAllTracksSync();
    if (existing.length > 0) return;

    const now = new Date().toISOString();
    const demos: Track[] = [
      {
        trackId: 'demo_lighthouse_letter',
        source: 'local',
        nativeId: 'demo:灯塔来信',
        filePath: 'web-demo://灯塔来信.wav',
        contentFingerprint: 'demo-fp-lighthouse',
        dedupeKey: buildDedupeKey('灯塔来信', 'Aurune 原创器乐', 35_000),
        title: '灯塔来信',
        artist: 'Aurune 原创器乐',
        album: 'Aurune Spatial',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 35_000,
        audioSpec: { codec: 'PCM', container: 'WAV', sampleRate: 44100, bitDepth: 16, channels: 2, lossless: true },
        coverCacheKey: 'web-demo://harbor.jpg',
        lyricRef: 'web-demo://灯塔来信.lrc',
        playability: 'playable',
        isFavorite: true,
        addedAt: now,
        folderPath: 'Aurune 演示曲库',
      },
      {
        trackId: 'demo_dusk_route',
        source: 'local',
        nativeId: 'demo:薄暮航线',
        filePath: 'web-demo://薄暮航线.wav',
        contentFingerprint: 'demo-fp-dusk',
        dedupeKey: buildDedupeKey('薄暮航线', 'Aurune 原创器乐', 25_000),
        title: '薄暮航线',
        artist: 'Aurune 原创器乐',
        album: 'Aurune Spatial',
        discNumber: 1,
        trackNumber: 2,
        durationMs: 25_000,
        audioSpec: { codec: 'PCM', container: 'WAV', sampleRate: 44100, bitDepth: 16, channels: 2, lossless: true },
        coverCacheKey: 'web-demo://tide.jpg',
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
        addedAt: now,
        folderPath: 'Aurune 演示曲库',
      },
      {
        trackId: 'demo_valley_echo',
        source: 'local',
        nativeId: 'demo:山涧回声',
        filePath: 'web-demo://山涧回声.wav',
        contentFingerprint: 'demo-fp-valley',
        dedupeKey: buildDedupeKey('山涧回声', 'Aurune 原创器乐', 31_000),
        title: '山涧回声',
        artist: 'Aurune 原创器乐',
        album: 'Aurune Spatial',
        discNumber: 1,
        trackNumber: 3,
        durationMs: 31_000,
        audioSpec: { codec: 'PCM', container: 'WAV', sampleRate: 44100, bitDepth: 16, channels: 2, lossless: true },
        coverCacheKey: 'web-demo://harbor.jpg',
        lyricRef: null,
        playability: 'playable',
        isFavorite: false,
        addedAt: now,
        folderPath: 'Aurune 演示曲库',
      },
    ];

    for (const t of demos) {
      await this.db.upsertTrack(t);
    }
    await this.db.setQueueTracks(
      demos.map((d) => d.trackId),
      demos[0].trackId,
      'manual'
    );
  }

  private registerObjectUrl(cacheKey: string, blob: Blob): string {
    const existing = this.objectUrlCache.get(cacheKey);
    if (existing) {
      // Touch LRU order
      this.objectUrlCache.delete(cacheKey);
      this.objectUrlCache.set(cacheKey, existing);
      return existing;
    }
    const url = URL.createObjectURL(blob);
    this.objectUrlCache.set(cacheKey, url);
    while (this.objectUrlCache.size > MAX_OBJECT_URLS) {
      const oldestKey = this.objectUrlCache.keys().next().value;
      if (!oldestKey) break;
      const oldestUrl = this.objectUrlCache.get(oldestKey);
      this.objectUrlCache.delete(oldestKey);
      if (oldestUrl) {
        try {
          URL.revokeObjectURL(oldestUrl);
        } catch {
          // ignore
        }
      }
    }
    return url;
  }

  public revokeKey(cacheKey: string): void {
    const url = this.objectUrlCache.get(cacheKey);
    if (url) {
      this.objectUrlCache.delete(cacheKey);
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  }

  public dispose(): void {
    for (const url of this.objectUrlCache.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
    this.objectUrlCache.clear();
    this.pendingPickedFiles.clear();
  }

  public async resolveMediaUrl(ref: string): Promise<string> {
    if (!ref) return '';
    if (ref.startsWith('https://') || ref.startsWith('http://') || ref.startsWith('data:') || ref.startsWith('blob:')) {
      return ref;
    }
    if (ref.startsWith('./') || ref.startsWith('/')) {
      return ref;
    }
    if (ref.startsWith('web-demo://')) {
      const name = ref.slice('web-demo://'.length);
      const rawUrl = `./demo/${encodeURIComponent(name)}`;
      const ext = extOf(name);
      // In real browsers, load demo audio/video into an in-memory Blob URL so download managers (e.g. IDM)
      // NEVER hijack <audio src="...wav"> playback!
      if (
        typeof window !== 'undefined' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function' &&
        (SUPPORTED_AUDIO_EXTENSIONS.has(ext) || ext === '.mp4')
      ) {
        const cached = this.objectUrlCache.get(ref);
        if (cached) return cached;
        try {
          const res = await fetch(rawUrl);
          if (res.ok) {
            const blob = await res.blob();
            return this.registerObjectUrl(ref, blob);
          }
        } catch {
          // fallback to rawUrl below
        }
      }
      return rawUrl;
    }
    if (ref.startsWith('web-blob://')) {
      const key = ref.slice('web-blob://'.length);
      const cached = this.objectUrlCache.get(ref);
      if (cached) return cached;
      const rec = await this.db.getBlob(key);
      if (!rec) return '';
      const blob =
        typeof Blob !== 'undefined' && rec.blob instanceof Blob
          ? rec.blob
          : new Blob([rec.blob as BlobPart], { type: rec.mimeType });
      return this.registerObjectUrl(ref, blob);
    }
    if (ref.startsWith('web-opfs://')) {
      const cached = this.objectUrlCache.get(ref);
      if (cached) return cached;
      const file = await this.readOpfsFile(ref.slice('web-opfs://'.length));
      if (!file) return '';
      return this.registerObjectUrl(ref, file);
    }
    if (ref.startsWith('web-fsa://')) {
      const cached = this.objectUrlCache.get(ref);
      if (cached) return cached;
      const file = await this.readFsaFile(ref.slice('web-fsa://'.length));
      if (!file) return '';
      return this.registerObjectUrl(ref, file);
    }
    return ref;
  }

  public async readMediaBlob(ref: string): Promise<Blob | null> {
    if (!ref) return null;
    if (ref.startsWith('web-demo://')) {
      const url = await this.resolveMediaUrl(ref);
      try {
        const res = await fetch(url);
        return res.ok ? await res.blob() : null;
      } catch {
        return null;
      }
    }
    if (ref.startsWith('web-blob://')) {
      const rec = await this.db.getBlob(ref.slice('web-blob://'.length));
      if (!rec) return null;
      return typeof Blob !== 'undefined' && rec.blob instanceof Blob
        ? rec.blob
        : new Blob([rec.blob as BlobPart], { type: rec.mimeType });
    }
    if (ref.startsWith('web-opfs://')) {
      return this.readOpfsFile(ref.slice('web-opfs://'.length));
    }
    if (ref.startsWith('web-fsa://')) {
      return this.readFsaFile(ref.slice('web-fsa://'.length));
    }
    if (ref.startsWith('http://') || ref.startsWith('https://') || ref.startsWith('./') || ref.startsWith('/')) {
      try {
        const res = await fetch(ref);
        return res.ok ? await res.blob() : null;
      } catch {
        return null;
      }
    }
    return null;
  }

  private async readFsaFile(handleKey: string): Promise<File | null> {
    const rec = await this.db.getHandle(handleKey);
    if (!rec || rec.kind !== 'file') return null;
    const h = rec.handle as FsFileHandleLike;
    try {
      const perm = await h.queryPermission?.({ mode: 'read' });
      if (perm === 'denied') return null;
      if (perm === 'prompt') {
        const req = await h.requestPermission?.({ mode: 'read' });
        if (req !== 'granted') return null;
      }
      return await h.getFile();
    } catch {
      return null;
    }
  }

  private async writeOpfsFile(fileName: string, blob: Blob): Promise<string | null> {
    try {
      const storage = navigator.storage as StorageManager & {
        getDirectory?: () => Promise<FileSystemDirectoryHandle>;
      };
      if (typeof storage?.getDirectory !== 'function') return null;
      const root = await storage.getDirectory();
      const dir = await root.getDirectoryHandle('aurune-audio', { create: true });
      const safeName = `${Date.now()}_${fileName.replace(/[\\/:*?"<>|]/g, '_')}`;
      const fh = await dir.getFileHandle(safeName, { create: true });
      const writable = await fh.createWritable();
      await writable.write(blob);
      await writable.close();
      return `web-opfs://${safeName}`;
    } catch {
      return null;
    }
  }

  private async readOpfsFile(name: string): Promise<File | null> {
    try {
      const storage = navigator.storage as StorageManager & {
        getDirectory?: () => Promise<FileSystemDirectoryHandle>;
      };
      if (typeof storage?.getDirectory !== 'function') return null;
      const root = await storage.getDirectory();
      const dir = await root.getDirectoryHandle('aurune-audio', { create: false });
      const fh = await dir.getFileHandle(name, { create: false });
      return await fh.getFile();
    } catch {
      return null;
    }
  }

  // ---- Interactive Pickers (FSA with graceful <input type="file"> fallback) ----

  public async pickFiles(
    kind: 'audio' | 'folder' | 'image' | 'video' | 'meloscene' | 'save_meloscene' | 'save_png' | 'cover' | 'melomod'
  ): Promise<string[]> {
    if (typeof window === 'undefined' || typeof document === 'undefined') return [];

    if (kind === 'folder') {
      if (this.supportsFileSystemAccess()) {
        try {
          const dirHandle = await window.showDirectoryPicker!({ mode: 'read' });
          const dirKey = `dir_${Date.now().toString(36)}_${dirHandle.name}`;
          await this.db.putHandle({
            key: dirKey,
            kind: 'directory',
            name: dirHandle.name,
            handle: dirHandle,
            addedAt: new Date().toISOString(),
          });
          return [`web-fsa-dir://${dirKey}`];
        } catch {
          return [];
        }
      }
      // Fallback for Firefox/Safari/Mobile: webkitdirectory or multi audio input
      const files = await this.openBrowserFileInput('audio/*,.flac,.wav,.mp3,.m4a,.ogg,.opus,.lrc,.ttml,.vtt', true, true);
      if (files.length === 0) return [];
      return this.stagePickedFiles(files);
    }

    if (kind === 'audio') {
      if (typeof window.showOpenFilePicker === 'function') {
        try {
          const handles = await window.showOpenFilePicker({
            multiple: true,
            types: [
              {
                description: '音频与歌词文件',
                accept: { 'audio/*': ['.flac', '.wav', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.wma', '.aiff'] },
              },
            ],
          });
          const refs: string[] = [];
          for (const h of handles) {
            const key = `file_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}_${h.name}`;
            await this.db.putHandle({
              key,
              kind: 'file',
              name: h.name,
              handle: h,
              addedAt: new Date().toISOString(),
            });
            refs.push(`web-fsa://${key}`);
          }
          return refs;
        } catch {
          return [];
        }
      }
      const files = await this.openBrowserFileInput('audio/*,.flac,.wav,.mp3,.m4a,.ogg,.opus,.lrc,.ttml,.vtt', true, false);
      return this.stagePickedFiles(files);
    }

    if (kind === 'image' || kind === 'cover') {
      const files = await this.openBrowserFileInput('image/jpeg,image/png,image/webp,image/bmp', false, false);
      if (!files[0]) return [];
      const blobKey = `${kind}_${Date.now().toString(36)}`;
      await this.db.putBlob(blobKey, files[0], files[0].type || 'image/png');
      return [`web-blob://${blobKey}`];
    }

    if (kind === 'video') {
      const files = await this.openBrowserFileInput('video/mp4,video/webm,video/quicktime', false, false);
      if (!files[0]) return [];
      const opfsRef = await this.writeOpfsFile(files[0].name, files[0]);
      if (opfsRef) return [opfsRef];
      const blobKey = `video_${Date.now().toString(36)}`;
      await this.db.putBlob(blobKey, files[0], files[0].type || 'video/mp4');
      return [`web-blob://${blobKey}`];
    }

    if (kind === 'meloscene' || kind === 'melomod') {
      const isAndroidWebView =
        typeof document !== 'undefined' &&
        (document.documentElement?.dataset?.auruneRuntime === 'android' ||
          /Android/i.test(typeof navigator !== 'undefined' ? navigator.userAgent : ''));
      // Android SAF maps custom extensions via MimeTypeMap; `.aurunemod` has no registered MIME so
      // passing it in `accept` greys out files! Use `*/*` on Android and validate extension in JS.
      const accept = isAndroidWebView
        ? '*/*'
        : kind === 'meloscene'
          ? '.meloscene,.json'
          : '.aurunemod,.json,.melomod';
      const files = await this.openBrowserFileInput(accept, false, false);
      if (!files[0]) return [];
      return this.stagePickedFiles(files);
    }

    return [];
  }

  private stagePickedFiles(files: File[]): string[] {
    // Evict oldest staged files if user repeatedly opens & cancels pickers
    if (this.pendingPickedFiles.size > 24) {
      const keys = Array.from(this.pendingPickedFiles.keys());
      for (let i = 0; i < keys.length - 16; i += 1) {
        this.pendingPickedFiles.delete(keys[i]);
      }
    }
    const refs: string[] = [];
    for (const f of files) {
      const token = `web-picked://${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}/${f.name}`;
      this.pendingPickedFiles.set(token, f);
      refs.push(token);
    }
    return refs;
  }

  public stageExternalFile(file: File): string {
    return this.stagePickedFiles([file])[0];
  }

  public peekPickedFile(ref: string): File | null {
    return this.pendingPickedFiles.get(ref) ?? null;
  }

  public consumePickedFile(ref: string): File | null {
    const f = this.pendingPickedFiles.get(ref) ?? null;
    if (f) this.pendingPickedFiles.delete(ref);
    return f;
  }

  private openBrowserFileInput(accept: string, multiple: boolean, directory: boolean): Promise<File[]> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.multiple = multiple;
      if (directory) {
        (input as HTMLInputElement & { webkitdirectory?: boolean }).webkitdirectory = true;
      }
      input.style.display = 'none';
      document.body.appendChild(input);

      let settled = false;
      let focusTimer: ReturnType<typeof setTimeout> | null = null;
      const done = (files: File[]) => {
        if (settled) return;
        settled = true;
        if (focusTimer) {
          clearTimeout(focusTimer);
          focusTimer = null;
        }
        input.remove();
        resolve(files);
      };

      input.addEventListener('change', () => {
        done(Array.from(input.files ?? []));
      });
      input.addEventListener('cancel', () => done([]));
      // Fallback in case browser does not emit cancel event (longer window on Android SAF URI handoff)
      const focusDelayMs =
        typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent) ? 2500 : 600;
      window.addEventListener(
        'focus',
        () => {
          focusTimer = setTimeout(() => {
            if (!settled && (!input.files || input.files.length === 0)) done([]);
          }, focusDelayMs);
        },
        { once: true }
      );
      input.click();
    });
  }

  // ---- Import Local Folders & Files (FSA zero-copy + OPFS fallback + music-metadata parseBlob) ----

  public async importRefs(
    refs: string[],
    onProgress?: (p: { scanned: number; total: number; added: number; currentFile?: string; done: boolean }) => void
  ): Promise<{ added: number; updated: number; tracks: Track[] }> {
    const importedTracks: Track[] = [];
    let added = 0;
    let updated = 0;

    // Collect candidate items
    const audioQueue: Array<{
      name: string;
      folderPath: string;
      filePathRef: string;
      file: File;
      siblingLyricText?: string | null;
      siblingLyricExt?: string | null;
      siblingCoverBlob?: Blob | null;
    }> = [];

    const pickedFiles: File[] = [];
    for (const ref of refs) {
      if (ref.startsWith('web-picked://')) {
        const f = this.consumePickedFile(ref);
        if (f) pickedFiles.push(f);
      } else if (ref.startsWith('web-fsa-dir://')) {
        const dirKey = ref.slice('web-fsa-dir://'.length);
        const rec = await this.db.getHandle(dirKey);
        if (rec && rec.kind === 'directory') {
          await this.collectFromDirectoryHandle(rec.handle as FsDirHandleLike, dirKey, rec.name, audioQueue);
        }
      } else if (ref.startsWith('web-fsa://')) {
        const key = ref.slice('web-fsa://'.length);
        const f = await this.readFsaFile(key);
        if (f && SUPPORTED_AUDIO_EXTENSIONS.has(extOf(f.name))) {
          audioQueue.push({
            name: f.name,
            folderPath: '本地单曲',
            filePathRef: ref,
            file: f,
          });
        }
      }
    }

    // Group pickedFiles (from <input type="file">) to pair audio with sibling lyrics & covers
    if (pickedFiles.length > 0) {
      const lyricByStem = new Map<string, File>();
      let folderCover: File | null = null;
      for (const f of pickedFiles) {
        const ext = extOf(f.name);
        if (LYRIC_EXTS.has(ext)) {
          lyricByStem.set(baseNameNoExt(f.name).toLowerCase(), f);
        } else if (IMAGE_EXTS.has(ext) && /cover|folder|front|album/i.test(f.name)) {
          folderCover = f;
        }
      }
      for (const f of pickedFiles) {
        const ext = extOf(f.name);
        if (!SUPPORTED_AUDIO_EXTENSIONS.has(ext)) continue;
        // Persist into OPFS (or IDB blob fallback) so playback survives page reload!
        let fileRef = await this.writeOpfsFile(f.name, f);
        if (!fileRef) {
          const blobKey = `audio_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
          await this.db.putBlob(blobKey, f, f.type || 'audio/mpeg');
          fileRef = `web-blob://${blobKey}`;
        }
        const siblingLrc = lyricByStem.get(baseNameNoExt(f.name).toLowerCase());
        const lrcText = siblingLrc ? decodeLyricBytes(new Uint8Array(await siblingLrc.arrayBuffer())) : null;
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || '';
        const folderPath = rel.includes('/') ? rel.split('/')[0] : '本地导入';
        audioQueue.push({
          name: f.name,
          folderPath,
          filePathRef: fileRef,
          file: f,
          siblingLyricText: lrcText,
          siblingLyricExt: siblingLrc ? extOf(siblingLrc.name) : null,
          siblingCoverBlob: folderCover,
        });
      }
    }

    // Lazily load music-metadata browser parser
    type BrowserParseBlob = (blob: Blob) => Promise<{
      common?: { title?: string; artist?: string; album?: string; track?: { no?: number | null }; disk?: { no?: number | null }; picture?: Array<{ data: Uint8Array; format: string }>; lyrics?: Array<string | { text?: string }> };
      format?: { duration?: number; codec?: string; container?: string; sampleRate?: number; bitsPerSample?: number; bitrate?: number; numberOfChannels?: number; lossless?: boolean };
    }>;
    let parseBlobFn: BrowserParseBlob | null = null;
    try {
      const mm = await import('music-metadata');
      parseBlobFn = mm.parseBlob as unknown as BrowserParseBlob;
    } catch {
      parseBlobFn = null;
    }

    const total = audioQueue.length;
    for (let i = 0; i < audioQueue.length; i++) {
      const item = audioQueue[i];
      onProgress?.({ scanned: i + 1, total, added, currentFile: item.name, done: false });

      const ext = extOf(item.name);
      const fallbackMeta = parseFileNameMeta(item.name);
      let title = fallbackMeta.title;
      let artist = fallbackMeta.artist;
      let album = item.folderPath || '本地曲库';
      let durationMs = 0;
      let discNumber = 1;
      let trackNumber = 1;
      let codec = codecLabelFromExt(ext);
      let container = ext.replace(/^\./, '').toUpperCase();
      let sampleRate: number | undefined;
      let bitDepth: number | undefined;
      let bitrate: number | undefined;
      let channels: number | undefined;
      let lossless = isLosslessExt(ext);
      let coverBlob: Blob | null = item.siblingCoverBlob ?? null;
      let embeddedLyricText: string | null = null;

      if (parseBlobFn) {
        try {
          const parsed = await parseBlobFn(item.file);
          if (parsed.common?.title) title = parsed.common.title.trim();
          if (parsed.common?.artist) artist = parsed.common.artist.trim();
          if (parsed.common?.album) album = parsed.common.album.trim();
          if (parsed.common?.disk?.no) discNumber = parsed.common.disk.no;
          if (parsed.common?.track?.no) trackNumber = parsed.common.track.no;
          if (parsed.format?.duration && Number.isFinite(parsed.format.duration)) {
            durationMs = Math.round(parsed.format.duration * 1000);
          }
          if (parsed.format?.codec) codec = parsed.format.codec;
          if (parsed.format?.container) container = parsed.format.container;
          sampleRate = parsed.format?.sampleRate;
          bitDepth = parsed.format?.bitsPerSample;
          bitrate = parsed.format?.bitrate;
          channels = parsed.format?.numberOfChannels;
          if (typeof parsed.format?.lossless === 'boolean') lossless = parsed.format.lossless;
          const pic = parsed.common?.picture?.[0];
          if (pic && pic.data?.length > 0) {
            const copy = new Uint8Array(pic.data.byteLength);
            copy.set(pic.data);
            coverBlob = new Blob([copy], { type: pic.format || 'image/jpeg' });
          }
          const lyr = parsed.common?.lyrics?.[0];
          if (typeof lyr === 'string' && lyr.trim()) embeddedLyricText = lyr;
          else if (lyr && typeof lyr === 'object' && lyr.text?.trim()) embeddedLyricText = lyr.text;
        } catch {
          // fallback to filename metadata
        }
      }

      const dedupeKey = buildDedupeKey(title, artist, durationMs);
      const existing = this.db.getAllTracksSync().find((t) => t.source === 'local' && (t.filePath === item.filePathRef || (t.dedupeKey === dedupeKey && t.title === title)));
      const trackId = existing?.trackId ?? `wtrk_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 6)}`;

      let coverCacheKey = existing?.coverCacheKey ?? null;
      if (coverBlob) {
        const covKey = `cover_${trackId}`;
        await this.db.putBlob(covKey, coverBlob, coverBlob.type || 'image/jpeg');
        coverCacheKey = `web-blob://${covKey}`;
      }

      const lyricSourceText = item.siblingLyricText || embeddedLyricText;
      let lyricRef = existing?.lyricRef ?? null;
      if (lyricSourceText) {
        const hintExt = (item.siblingLyricExt || '.lrc').replace(/^\./, '') as ParsedLyrics['format'];
        const parsedLyr = autoParseLyrics(lyricSourceText, { hintFormat: hintExt });
        parsedLyr.sourceLabel = item.siblingLyricText ? `${baseNameNoExt(item.name)}${item.siblingLyricExt}` : '内嵌歌词';
        await this.db.saveCachedLyrics(trackId, parsedLyr);
        lyricRef = `web-cached://${trackId}`;
      }

      const track: Track = {
        trackId,
        source: 'local',
        nativeId: item.filePathRef,
        filePath: item.filePathRef,
        contentFingerprint: `${item.file.size}:${item.file.lastModified}`,
        dedupeKey,
        title,
        artist,
        album,
        discNumber,
        trackNumber,
        durationMs,
        audioSpec: { codec, container, sampleRate, bitDepth, bitrate, channels, lossless },
        coverCacheKey,
        lyricRef,
        playability: 'playable',
        isFavorite: existing?.isFavorite ?? false,
        addedAt: existing?.addedAt ?? new Date().toISOString(),
        folderPath: item.folderPath,
      };
      await this.db.upsertTrack(track);
      importedTracks.push(track);
      if (existing) updated += 1;
      else added += 1;
    }

    onProgress?.({ scanned: total, total, added, done: true });
    return { added, updated, tracks: importedTracks };
  }

  private async collectFromDirectoryHandle(
    dirHandle: FsDirHandleLike,
    parentKey: string,
    folderPath: string,
    out: Array<{
      name: string;
      folderPath: string;
      filePathRef: string;
      file: File;
      siblingLyricText?: string | null;
      siblingLyricExt?: string | null;
      siblingCoverBlob?: Blob | null;
    }>
  ): Promise<void> {
    const audioHandles: Array<{ name: string; handle: FsFileHandleLike }> = [];
    const lyricHandles = new Map<string, { ext: string; handle: FsFileHandleLike }>();
    let folderCoverHandle: FsFileHandleLike | null = null;
    const subDirs: Array<{ name: string; handle: FsDirHandleLike }> = [];

    for await (const [name, handle] of dirHandle.entries()) {
      if (handle.kind === 'directory') {
        subDirs.push({ name, handle: handle as FsDirHandleLike });
      } else {
        const ext = extOf(name);
        if (SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
          audioHandles.push({ name, handle: handle as FsFileHandleLike });
        } else if (LYRIC_EXTS.has(ext)) {
          lyricHandles.set(baseNameNoExt(name).toLowerCase(), { ext, handle: handle as FsFileHandleLike });
        } else if (IMAGE_EXTS.has(ext) && /cover|folder|front|album/i.test(name)) {
          folderCoverHandle = handle as FsFileHandleLike;
        }
      }
    }

    let folderCoverBlob: Blob | null = null;
    if (folderCoverHandle) {
      try {
        folderCoverBlob = await folderCoverHandle.getFile();
      } catch {
        folderCoverBlob = null;
      }
    }

    for (const a of audioHandles) {
      try {
        const file = await a.handle.getFile();
        const fileKey = `fsa_${parentKey}_${folderPath}/${a.name}`;
        await this.db.putHandle({
          key: fileKey,
          kind: 'file',
          name: a.name,
          handle: a.handle,
          parentKey,
          relativePath: `${folderPath}/${a.name}`,
          addedAt: new Date().toISOString(),
        });
        const lyrEntry = lyricHandles.get(baseNameNoExt(a.name).toLowerCase());
        let lyrText: string | null = null;
        if (lyrEntry) {
          try {
            const lf = await lyrEntry.handle.getFile();
            lyrText = decodeLyricBytes(new Uint8Array(await lf.arrayBuffer()));
          } catch {
            lyrText = null;
          }
        }
        out.push({
          name: a.name,
          folderPath,
          filePathRef: `web-fsa://${fileKey}`,
          file,
          siblingLyricText: lyrText,
          siblingLyricExt: lyrEntry?.ext ?? null,
          siblingCoverBlob: folderCoverBlob,
        });
      } catch {
        // skip unreadable entry
      }
    }

    for (const sub of subDirs) {
      await this.collectFromDirectoryHandle(sub.handle, parentKey, `${folderPath}/${sub.name}`, out);
    }
  }

  public async getPendingFolderCount(): Promise<number> {
    if (!this.supportsFileSystemAccess()) return 0;
    const dirs = await this.db.listHandles('directory');
    let pending = 0;
    for (const d of dirs) {
      const h = d.handle as FsDirHandleLike;
      try {
        const perm = await h.queryPermission?.({ mode: 'read' });
        if (perm && perm !== 'granted') pending += 1;
      } catch {
        pending += 1;
      }
    }
    return pending;
  }

  public async restoreFolderPermissions(): Promise<{ restored: number; total: number; message: string }> {
    if (!this.supportsFileSystemAccess()) {
      return { restored: 0, total: 0, message: '当前浏览器不支持 File System Access 目录句柄授权' };
    }
    const dirs = await this.db.listHandles('directory');
    if (dirs.length === 0) {
      return { restored: 0, total: 0, message: '尚未关联任何本地音乐目录' };
    }
    let restored = 0;
    for (const d of dirs) {
      const h = d.handle as FsDirHandleLike;
      try {
        const cur = await h.queryPermission?.({ mode: 'read' });
        if (cur === 'granted') {
          restored += 1;
          continue;
        }
        const next = await h.requestPermission?.({ mode: 'read' });
        if (next === 'granted') restored += 1;
      } catch {
        // user cancelled
      }
    }
    return {
      restored,
      total: dirs.length,
      message: restored === dirs.length ? `已恢复全部 ${restored} 个本地音乐目录授权` : `已恢复 ${restored}/${dirs.length} 个本地目录授权`,
    };
  }
}
