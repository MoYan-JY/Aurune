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

function collectAudioFiles(inputPaths: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const walk = (target: string) => {
    const resolved = path.resolve(target);
    if (!fs.existsSync(resolved)) return;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
    } catch {
      return;
    }

    if (stat.isDirectory()) {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(resolved, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        walk(path.join(resolved, e.name));
      }
    } else if (stat.isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      if (SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
        const key = resolved.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          result.push(resolved);
        }
      }
    }
  };

  for (const p of inputPaths) {
    walk(p);
  }
  return result;
}

function stableLocalTrackId(fingerprint: string, filePath: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${fingerprint}:${filePath.toLowerCase()}`)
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
    fs.mkdirSync(this.coverCacheDir, { recursive: true });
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

  public async ensureTrackCover(trackId: string): Promise<Track | null> {
    const track = this.db.getTrackById(trackId);
    if (!track) return null;
    if (track.coverCacheKey && fs.existsSync(track.coverCacheKey)) {
      return track;
    }
    if (track.source !== 'local' || !track.filePath || !fs.existsSync(track.filePath)) {
      return track;
    }
    const extracted = await this.extractCoverForAudioFile(track.filePath);
    if (!extracted) return track;
    return this.db.updateTrackMetadata(trackId, { coverCacheKey: extracted }) ?? track;
  }

  public async rescanMissingCovers(): Promise<{ checked: number; extracted: number; coverPaths: string[] }> {
    const all = this.db.listTracks({ source: 'local' }).tracks;
    let checked = 0;
    let extracted = 0;
    const coverPaths: string[] = [];
    for (const t of all) {
      if (t.coverCacheKey && fs.existsSync(t.coverCacheKey)) continue;
      if (!t.filePath || !fs.existsSync(t.filePath)) continue;
      checked += 1;
      const saved = await this.extractCoverForAudioFile(t.filePath);
      if (saved) {
        this.db.updateTrackMetadata(t.trackId, { coverCacheKey: saved });
        coverPaths.push(saved);
        extracted += 1;
      }
    }
    return { checked, extracted, coverPaths };
  }

  public async scanSingleFile(filePath: string): Promise<{ track: Track; isNew: boolean } | null> {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) return null;
    const ext = path.extname(resolved).toLowerCase();
    if (!SUPPORTED_AUDIO_EXTENSIONS.has(ext)) return null;

    const existingByPath = this.db.getTrackByFilePath(resolved);
    const fingerprint = computeFileFingerprint(resolved);
    const existingByFp = existingByPath ?? this.db.findTrackByFingerprint(fingerprint);

    let title = path.basename(resolved, ext);
    let artist = '未知歌手';
    let album = path.basename(path.dirname(resolved)) || '本地曲库';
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

    // Also look for same-name artwork (<song>.jpg/.png/.webp) or folder.jpg / cover.jpg if no embedded picture
    if (!coverCacheKey) {
      const dir = path.dirname(resolved);
      const baseName = path.basename(resolved, ext);
      const candidates = [
        `${baseName}.jpg`,
        `${baseName}.jpeg`,
        `${baseName}.png`,
        `${baseName}.webp`,
        'cover.jpg',
        'cover.png',
        'cover.webp',
        'folder.jpg',
        'folder.png',
        'front.jpg',
      ];
      for (const coverName of candidates) {
        const candidate = path.join(dir, coverName);
        if (fs.existsSync(candidate)) {
          coverCacheKey = this.saveCustomCoverFromFile(candidate);
          break;
        }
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
    const key = resolved.toLowerCase();
    if (this.watchers.has(key) || !fs.existsSync(resolved)) return;

    const watcher = chokidar.watch(resolved, {
      ignoreInitial: true,
      depth: 8,
      awaitWriteFinish: { stabilityThreshold: 800, pollInterval: 200 },
    });

    watcher.on('add', async (filePath) => {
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
    const key = path.resolve(folder).toLowerCase();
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
