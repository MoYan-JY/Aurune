// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseFile } from 'music-metadata';
import chokidar, { type FSWatcher } from 'chokidar';
import type { AudioSpec, ScanProgressEvent, Track } from '@meloharbor/shared';
import { SUPPORTED_AUDIO_EXTENSIONS } from '@meloharbor/shared';
import type { LibraryDatabase } from './database.js';
import { buildDedupeKey } from './database.js';
import { computeFileFingerprint } from './fingerprint.js';
import { findSidecarLyricFile } from './lyrics.js';

const MAX_COVER_BYTES = 24_000_000; // 24MB safety ceiling so hi-res FLAC covers never get skipped!
const LOSSLESS_CODECS = new Set(['flac', 'pcm', 'wav', 'alac', 'aiff', 'ape', 'wavpack', 'dsd']);

const MACOS_NOISE_DIR_NAMES = new Set([
  '__macosx',
  '.trashes',
  '.spotlight-v100',
  '.fseventsd',
  '.documentrevisions-v100',
  '.temporaryitems',
]);

/**
 * Returns true if a file or directory path is macOS Finder / APFS / exFAT metadata noise
 * (e.g. AppleDouble `._Song.flac` 4KB resource forks, `.DS_Store`, `__MACOSX`, `.Trashes`, `.Spotlight-V100`).
 */
export function isMacOsMetadataNoisePath(targetPath: string): boolean {
  const normalized = String(targetPath || '').replace(/\\/g, '/');
  if (!normalized) return false;
  const segments = normalized.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const lower = seg.toLowerCase();
    if (lower === '.ds_store' || MACOS_NOISE_DIR_NAMES.has(lower)) {
      return true;
    }
    // AppleDouble resource fork sidecar file (`._Track.flac`, `._cover.jpg`)
    if (i === segments.length - 1 && seg.startsWith('._')) {
      return true;
    }
  }
  return false;
}

function collectAudioFiles(inputPaths: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const visitedDirs = new Set<string>();

  const walk = (target: string, depth = 0) => {
    if (depth > 32) return;
    const resolved = path.resolve(target);
    if (isMacOsMetadataNoisePath(resolved)) return;
    if (!fs.existsSync(resolved)) return;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
    } catch {
      return;
    }

    if (stat.isDirectory()) {
      let realDir = resolved;
      try {
        realDir = fs.realpathSync(resolved);
      } catch {
        // fallback to resolved
      }
      const dirKey = (process.platform === 'win32' ? realDir.toLowerCase() : realDir).normalize('NFC');
      if (visitedDirs.has(dirKey)) return;
      visitedDirs.add(dirKey);

      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(resolved, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const lower = e.name.toLowerCase();
        if (lower === '.ds_store' || e.name.startsWith('._') || MACOS_NOISE_DIR_NAMES.has(lower)) {
          continue;
        }
        walk(path.join(resolved, e.name), depth + 1);
      }
    } else if (stat.isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      if (SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
        const key = (process.platform === 'win32' ? resolved.toLowerCase() : resolved).normalize('NFC');
        if (!seen.has(key)) {
          seen.add(key);
          result.push(resolved);
        }
      }
    }
  };

  for (const p of inputPaths) {
    walk(p, 0);
  }
  return result;
}

function stableLocalTrackId(fingerprint: string, filePath: string): string {
  const norm = filePath.normalize('NFC');
  const hash = crypto
    .createHash('sha1')
    .update(`${fingerprint}:${norm.toLowerCase()}`)
    .digest('hex')
    .slice(0, 16);
  return `loc_${hash}`;
}

export class LibraryScanner {
  private readonly db: LibraryDatabase;
  private readonly coverCacheDir: string;
  private watchers = new Map<string, FSWatcher>();

  constructor(db: LibraryDatabase, coverCacheDir: string) {
    this.db = db;
    this.coverCacheDir = coverCacheDir;
    fs.mkdirSync(this.coverCacheDir, { recursive: true, mode: 0o700 });
  }

  public getCoverCacheDir(): string {
    return this.coverCacheDir;
  }

  public saveCoverBuffer(data: Uint8Array, mimeFormat?: string): string | null {
    if (!data || data.byteLength === 0) return null;
    if (data.byteLength > MAX_COVER_BYTES * 4) return null; // Refuse absurd corrupted tags

    const hash = crypto.createHash('sha256').update(data).digest('hex').slice(0, 20);
    const fmt = (mimeFormat ?? 'image/jpeg').toLowerCase();
    const ext = fmt.includes('png') ? '.png' : fmt.includes('webp') ? '.webp' : '.jpg';
    const outPath = path.join(this.coverCacheDir, `${hash}${ext}`);
    if (!fs.existsSync(outPath)) {
      fs.writeFileSync(outPath, data);
    }
    return outPath;
  }

  public saveCustomCoverFromFile(sourceImagePath: string): string | null {
    if (!fs.existsSync(sourceImagePath)) return null;
    const buf = fs.readFileSync(sourceImagePath);
    const ext = path.extname(sourceImagePath).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return this.saveCoverBuffer(buf, mime);
  }

  public findSidecarCoverPath(audioFilePath: string): string | null {
    const dir = path.dirname(audioFilePath);
    const ext = path.extname(audioFilePath);
    const baseName = path.basename(audioFilePath, ext);
    const candidates = [
      `${baseName}.jpg`,
      `${baseName}.jpeg`,
      `${baseName}.png`,
      `${baseName}.webp`,
      'cover.jpg',
      'cover.jpeg',
      'cover.png',
      'cover.webp',
      'folder.jpg',
      'folder.png',
      'front.jpg',
      'front.png',
      'album.jpg',
    ];
    for (const coverName of candidates) {
      const candidate = path.join(dir, coverName);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
      const nfcCand = candidate.normalize('NFC');
      if (nfcCand !== candidate && fs.existsSync(nfcCand)) {
        return nfcCand;
      }
    }
    try {
      const targetSet = new Set(candidates.map((c) => c.normalize('NFC').toLowerCase()));
      for (const name of fs.readdirSync(dir)) {
        if (targetSet.has(name.normalize('NFC').toLowerCase())) {
          return path.join(dir, name);
        }
      }
    } catch {
      // non-fatal
    }
    return null;
  }

  public async extractCoverForAudioFile(filePath: string): Promise<string | null> {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) return null;
    try {
      const meta = await parseFile(resolved, { duration: false, skipCovers: false });
      const pics = meta.common.picture;
      if (pics && pics.length > 0) {
        const front =
          pics.find((p) => /front/i.test(p.type || '')) ??
          pics.slice().sort((a, b) => (b.data?.byteLength ?? 0) - (a.data?.byteLength ?? 0))[0];
        if (front?.data && front.data.byteLength > 0 && front.data.byteLength <= MAX_COVER_BYTES) {
          const saved = this.saveCoverBuffer(front.data, front.format);
          if (saved) return saved;
        }
      }
    } catch {
      // Fall back to sidecar check
    }
    const sidecar = this.findSidecarCoverPath(resolved);
    if (sidecar) {
      return this.saveCustomCoverFromFile(sidecar);
    }
    return null;
  }

  public async cacheRemoteCoverUrl(remoteUrl: string, cacheKeyOverride?: string): Promise<string | null> {
    if (!remoteUrl || !/^https?:\/\//i.test(remoteUrl)) return null;
    // Preserve HTTP for private/loopback NAS hosts; prefer HTTPS upgrade for public CDNs.
    const isLocalOrLan = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(
      remoteUrl
    );
    const normalizedUrl = isLocalOrLan ? remoteUrl : remoteUrl.replace(/^http:\/\//i, 'https://');
    const urlHash = crypto
      .createHash('sha256')
      .update(cacheKeyOverride || normalizedUrl)
      .digest('hex')
      .slice(0, 20);
    for (const ext of ['.jpg', '.png', '.webp']) {
      const existing = path.join(this.coverCacheDir, `remote_${urlHash}${ext}`);
      if (fs.existsSync(existing)) return existing;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const headers: Record<string, string> = {
        'User-Agent':
          process.platform === 'darwin'
            ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36'
            : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      };
      if (/126\.net|163\.com/i.test(normalizedUrl)) {
        headers.Referer = 'https://music.163.com/';
      } else if (/kugou\.com/i.test(normalizedUrl)) {
        headers.Referer = 'https://www.kugou.com/';
      } else if (/gtimg\.cn|qq\.com/i.test(normalizedUrl)) {
        headers.Referer = 'https://y.qq.com/';
      }

      let res = await fetch(normalizedUrl, { headers, signal: ctrl.signal });
      if (!res.ok && normalizedUrl !== remoteUrl) {
        res = await fetch(remoteUrl, { headers, signal: ctrl.signal });
      }
      if (!res.ok) return null;

      const contentType = (res.headers.get('content-type') || 'image/jpeg').toLowerCase();
      if (!contentType.includes('image') && !contentType.includes('octet-stream')) return null;

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength < 64 || buf.byteLength > MAX_COVER_BYTES) return null;

      const ext = contentType.includes('png')
        ? '.png'
        : contentType.includes('webp')
          ? '.webp'
          : '.jpg';
      const outPath = path.join(this.coverCacheDir, `remote_${urlHash}${ext}`);
      if (!fs.existsSync(outPath)) {
        fs.writeFileSync(outPath, buf);
      }
      return outPath;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  public async ensureTrackCover(
    trackId: string,
    options?: { resolveNavidromeCoverUrl?: (coverArtId: string) => Promise<string | null> }
  ): Promise<Track | null> {
    const track = this.db.getTrackById(trackId);
    if (!track) return null;

    // 1. Remote cover URL (NetEase / KuGou / QQ) -> download & cache locally so meloharbor-local:// serves it CORS-free for 3D Vinyl & Cover Relief!
    if (track.coverCacheKey && /^https?:\/\//i.test(track.coverCacheKey)) {
      const cached = await this.cacheRemoteCoverUrl(track.coverCacheKey);
      if (cached) {
        return this.db.updateTrackMetadata(trackId, { coverCacheKey: cached }) ?? track;
      }
      return track;
    }

    // 2. Already cached local file
    if (track.coverCacheKey && fs.existsSync(track.coverCacheKey)) {
      return track;
    }

    // 2b. Navidrome track with opaque coverArtId -> fetch via ephemeral in-memory auth URL and cache as local image ONLY
    if (
      track.source === 'navidrome' &&
      typeof track.providerMeta?.coverArtId === 'string' &&
      track.providerMeta.coverArtId.trim() &&
      options?.resolveNavidromeCoverUrl
    ) {
      const coverArtId = track.providerMeta.coverArtId.trim();
      const ephemeralUrl = await options.resolveNavidromeCoverUrl(coverArtId);
      if (ephemeralUrl) {
        const cached = await this.cacheRemoteCoverUrl(ephemeralUrl, `navidrome:${coverArtId}`);
        if (cached) {
          return this.db.updateTrackMetadata(trackId, { coverCacheKey: cached }) ?? track;
        }
      }
    }

    // 3. Local track missing cover -> extract embedded ID3/FLAC artwork or sidecar cover.jpg
    if (track.source === 'local' && track.filePath && fs.existsSync(track.filePath)) {
      const extracted = await this.extractCoverForAudioFile(track.filePath);
      if (extracted) {
        return this.db.updateTrackMetadata(trackId, { coverCacheKey: extracted }) ?? track;
      }
    }

    // 4. Fallback: if providerMeta kept a remoteCoverUrl, try caching it
    const metaUrl =
      typeof track.providerMeta?.remoteCoverUrl === 'string'
        ? track.providerMeta.remoteCoverUrl
        : null;
    if (metaUrl && /^https?:\/\//i.test(metaUrl)) {
      const cached = await this.cacheRemoteCoverUrl(metaUrl);
      if (cached) {
        return this.db.updateTrackMetadata(trackId, { coverCacheKey: cached }) ?? track;
      }
    }

    return track;
  }

  public async cacheRemoteTrackCovers(
    maxUniqueUrls = 2000,
    options?: { resolveNavidromeCoverUrl?: (coverArtId: string) => Promise<string | null> }
  ): Promise<{ checked: number; cached: number; coverPaths: string[]; bySource: Record<string, number> }> {
    const all = this.db.listTracks().tracks;
    const byUrl = new Map<string, Track[]>();
    const byNavidromeCoverId = new Map<string, Track[]>();
    for (const t of all) {
      const hasLocalFile = Boolean(t.coverCacheKey && !/^https?:\/\//i.test(t.coverCacheKey) && fs.existsSync(t.coverCacheKey));
      if (hasLocalFile) continue;
      if (t.source === 'navidrome' && typeof t.providerMeta?.coverArtId === 'string' && t.providerMeta.coverArtId.trim()) {
        const cid = t.providerMeta.coverArtId.trim();
        const list = byNavidromeCoverId.get(cid) ?? [];
        list.push(t);
        byNavidromeCoverId.set(cid, list);
        continue;
      }
      const remoteUrl =
        (t.coverCacheKey && /^https?:\/\//i.test(t.coverCacheKey) ? t.coverCacheKey : null) ||
        (typeof t.providerMeta?.remoteCoverUrl === 'string' && /^https?:\/\//i.test(t.providerMeta.remoteCoverUrl)
          ? t.providerMeta.remoteCoverUrl
          : null);
      if (remoteUrl) {
        const norm = remoteUrl.replace(/^http:\/\//i, 'https://');
        const list = byUrl.get(norm) ?? [];
        list.push(t);
        byUrl.set(norm, list);
      }
    }

    const entries = Array.from(byUrl.entries()).slice(0, maxUniqueUrls);
    let idx = 0;
    let cached = 0;
    const coverPaths: string[] = [];
    const bySource: Record<string, number> = {};

    const worker = async () => {
      while (idx < entries.length) {
        const [url, group] = entries[idx++];
        const localPath = await this.cacheRemoteCoverUrl(url);
        if (localPath) {
          coverPaths.push(localPath);
          for (const tr of group) {
            this.db.updateTrackMetadata(tr.trackId, { coverCacheKey: localPath });
            cached += 1;
            bySource[tr.source] = (bySource[tr.source] ?? 0) + 1;
          }
        }
      }
    };

    const workers = Array.from({ length: Math.min(6, Math.max(1, entries.length)) }, () => worker());
    await Promise.all(workers);

    // Ephemeral authenticated Navidrome cover caching (credentials NEVER persisted to SQLite!)
    const navEntries = options?.resolveNavidromeCoverUrl
      ? Array.from(byNavidromeCoverId.entries()).slice(0, maxUniqueUrls)
      : [];
    let navIdx = 0;
    const navWorker = async () => {
      while (navIdx < navEntries.length) {
        const [coverArtId, group] = navEntries[navIdx++];
        const ephemeralUrl = await options!.resolveNavidromeCoverUrl!(coverArtId);
        if (!ephemeralUrl) continue;
        const localPath = await this.cacheRemoteCoverUrl(ephemeralUrl, `navidrome:${coverArtId}`);
        if (localPath) {
          coverPaths.push(localPath);
          for (const tr of group) {
            this.db.updateTrackMetadata(tr.trackId, { coverCacheKey: localPath });
            cached += 1;
            bySource[tr.source] = (bySource[tr.source] ?? 0) + 1;
          }
        }
      }
    };
    if (navEntries.length > 0) {
      const navWorkers = Array.from({ length: Math.min(4, navEntries.length) }, () => navWorker());
      await Promise.all(navWorkers);
    }

    return { checked: entries.length + navEntries.length, cached, coverPaths, bySource };
  }

  public async rescanMissingCovers(
    options?: { resolveNavidromeCoverUrl?: (coverArtId: string) => Promise<string | null> }
  ): Promise<{
    checked: number;
    extracted: number;
    coverPaths: string[];
    bySource: Record<string, number>;
  }> {
    const all = this.db.listTracks({ source: 'local' }).tracks;
    let checked = 0;
    let extracted = 0;
    const coverPaths: string[] = [];
    const bySource: Record<string, number> = {};
    for (const t of all) {
      if (t.coverCacheKey && !/^https?:\/\//i.test(t.coverCacheKey) && fs.existsSync(t.coverCacheKey)) continue;
      if (!t.filePath || !fs.existsSync(t.filePath)) continue;
      checked += 1;
      const saved = await this.extractCoverForAudioFile(t.filePath);
      if (saved) {
        this.db.updateTrackMetadata(t.trackId, { coverCacheKey: saved });
        coverPaths.push(saved);
        extracted += 1;
        bySource.local = (bySource.local ?? 0) + 1;
      }
    }

    // Also cache remote http(s) covers locally across NetEase / KuGou / QQ / Qishui / Navidrome NAS!
    const remoteRep = await this.cacheRemoteTrackCovers(2000, options);
    checked += remoteRep.checked;
    extracted += remoteRep.cached;
    coverPaths.push(...remoteRep.coverPaths);
    for (const [src, cnt] of Object.entries(remoteRep.bySource)) {
      bySource[src] = (bySource[src] ?? 0) + cnt;
    }

    return { checked, extracted, coverPaths, bySource };
  }

  public async scanSingleFile(filePath: string): Promise<{ track: Track; isNew: boolean } | null> {
    const resolved = path.resolve(filePath);
    if (isMacOsMetadataNoisePath(resolved)) return null;
    if (!fs.existsSync(resolved)) return null;
    const ext = path.extname(resolved).toLowerCase();
    if (!SUPPORTED_AUDIO_EXTENSIONS.has(ext)) return null;

    const existingByPath = this.db.getTrackByFilePath(resolved);
    const fingerprint = computeFileFingerprint(resolved);
    const existingByFp = existingByPath ?? this.db.findTrackByFingerprint(fingerprint);

    let title = path.basename(resolved, ext).normalize('NFC');
    let artist = '未知歌手';
    let album = (path.basename(path.dirname(resolved)) || '本地曲库').normalize('NFC');
    let discNumber = 1;
    let trackNumber = 0;
    let durationMs = 0;
    let coverCacheKey: string | null = existingByFp?.coverCacheKey ?? null;
    const audioSpec: AudioSpec = {
      codec: ext.replace('.', '').toUpperCase(),
      lossless: ext === '.flac' || ext === '.wav' || ext === '.alac' || ext === '.aiff' || ext === '.aif',
    };

    try {
      const meta = await parseFile(resolved, { duration: true, skipCovers: false });
      const { common, format } = meta;
      if (common.title?.trim()) title = common.title.trim();
      if (common.artist?.trim()) artist = common.artist.trim();
      else if (common.artists && common.artists.length > 0) artist = common.artists.join(' / ');
      if (common.album?.trim()) album = common.album.trim();
      if (common.disk?.no) discNumber = common.disk.no;
      if (common.track?.no) trackNumber = common.track.no;
      if (format.duration && Number.isFinite(format.duration)) {
        durationMs = Math.round(format.duration * 1000);
      }

      const codecName = (format.codec || format.container || ext.replace('.', '')).toString();
      audioSpec.codec = codecName;
      audioSpec.container = format.container;
      audioSpec.bitDepth = format.bitsPerSample;
      audioSpec.sampleRate = format.sampleRate;
      audioSpec.bitrate = format.bitrate ? Math.round(format.bitrate) : undefined;
      audioSpec.channels = format.numberOfChannels;
      audioSpec.lossless = Boolean(
        format.lossless ||
          LOSSLESS_CODECS.has(codecName.toLowerCase()) ||
          ext === '.flac' ||
          ext === '.wav' ||
          ext === '.alac'
      );

      if (!coverCacheKey && common.picture && common.picture.length > 0) {
        const pic = common.picture[0];
        if (pic.data && pic.data.byteLength <= MAX_COVER_BYTES) {
          coverCacheKey = this.saveCoverBuffer(pic.data, pic.format);
        }
      }
    } catch {
      // Fall back cleanly to filename & basic container info if metadata tag is corrupted
    }

    // Also look for same-name artwork (<song>.jpg/.png/.webp) or folder.jpg / cover.jpg (macOS APFS NFD/NFC safe!)
    if (!coverCacheKey) {
      const sidecar = this.findSidecarCoverPath(resolved);
      if (sidecar) {
        coverCacheKey = this.saveCustomCoverFromFile(sidecar);
      }
    }

    const lyricRef = findSidecarLyricFile(resolved) ?? existingByFp?.lyricRef ?? null;

    // Preserve trackId if relocated or re-scanned (prevents duplicates!)
    const trackId = existingByFp?.trackId ?? stableLocalTrackId(fingerprint, resolved);
    const isNew = !existingByFp;

    const saved = this.db.upsertTrack({
      trackId,
      source: 'local',
      nativeId: resolved,
      filePath: resolved,
      contentFingerprint: fingerprint,
      dedupeKey: buildDedupeKey(title, artist, durationMs),
      title: existingByFp ? existingByFp.title : title,
      artist: existingByFp ? existingByFp.artist : artist,
      album: existingByFp ? existingByFp.album : album,
      discNumber,
      trackNumber,
      durationMs,
      audioSpec,
      coverCacheKey,
      lyricRef,
      playability: 'playable',
      playabilityReason: null,
      externalUrl: null,
      isFavorite: existingByFp?.isFavorite ?? false,
      folderPath: path.dirname(resolved),
      providerMeta: null,
    });

    return { track: saved, isNew };
  }

  public async importPaths(
    inputPaths: string[],
    options?: {
      concurrency?: number;
      onProgress?: (ev: ScanProgressEvent) => void;
    }
  ): Promise<{ added: number; updated: number; tracks: Track[] }> {
    const files = collectAudioFiles(inputPaths);
    const jobId = `scan_${crypto.randomUUID().slice(0, 8)}`;
    const concurrency = Math.max(1, Math.min(8, options?.concurrency ?? 4));
    let index = 0;
    let scanned = 0;
    let added = 0;
    let updated = 0;
    let skipped = 0;
    const tracks: Track[] = [];

    const worker = async () => {
      while (index < files.length) {
        const myIdx = index++;
        const file = files[myIdx];
        try {
          const res = await this.scanSingleFile(file);
          if (res) {
            tracks.push(res.track);
            if (res.isNew) added += 1;
            else updated += 1;
          } else {
            skipped += 1;
          }
        } catch {
          skipped += 1;
        }
        scanned += 1;
        if (options?.onProgress && (scanned % 5 === 0 || scanned === files.length)) {
          options.onProgress({
            jobId,
            scanned,
            total: files.length,
            added,
            updated,
            skipped,
            done: scanned === files.length,
            currentFile: path.basename(file),
          });
        }
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, files.length)) }, () =>
      worker()
    );
    await Promise.all(workers);

    if (files.length === 0 && options?.onProgress) {
      options.onProgress({
        jobId,
        scanned: 0,
        total: 0,
        added: 0,
        updated: 0,
        skipped: 0,
        done: true,
      });
    }

    return { added, updated, tracks };
  }

  public watchFolder(folder: string, onChange?: () => void): void {
    const resolved = path.resolve(folder);
    const key = (process.platform === 'win32' ? resolved.toLowerCase() : resolved).normalize('NFC');
    if (this.watchers.has(key) || !fs.existsSync(resolved)) return;

    const watcher = chokidar.watch(resolved, {
      ignoreInitial: true,
      depth: 8,
      ignored: (p: string) => isMacOsMetadataNoisePath(p),
      awaitWriteFinish: { stabilityThreshold: 800, pollInterval: 200 },
    });

    watcher.on('add', async (filePath) => {
      if (isMacOsMetadataNoisePath(filePath)) return;
      const ext = path.extname(filePath).toLowerCase();
      if (!SUPPORTED_AUDIO_EXTENSIONS.has(ext)) return;
      await this.scanSingleFile(filePath);
      onChange?.();
    });

    watcher.on('unlink', (filePath) => {
      const existing = this.db.getTrackByFilePath(filePath);
      if (existing) {
        this.db.markLocalTrackPlayability(existing.trackId, 'missing_file');
        onChange?.();
      }
    });

    this.watchers.set(key, watcher);
  }

  public async unwatchFolder(folder: string): Promise<void> {
    const resolved = path.resolve(folder);
    const key = (process.platform === 'win32' ? resolved.toLowerCase() : resolved).normalize('NFC');
    const watcher = this.watchers.get(key);
    if (watcher) {
      await watcher.close();
      this.watchers.delete(key);
    }
  }

  public async closeAllWatchers(): Promise<void> {
    for (const watcher of this.watchers.values()) {
      await watcher.close();
    }
    this.watchers.clear();
  }
}
