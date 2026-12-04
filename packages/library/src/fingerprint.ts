// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RelocateReport } from '@meloharbor/shared';
import { SUPPORTED_AUDIO_EXTENSIONS } from '@meloharbor/shared';
import type { LibraryDatabase } from './database.js';

const SLICE_BYTES = 64 * 1024; // 64KB head + 64KB tail

/**
 * Fast, deterministic audio content fingerprint:
 * SHA-256( fileSize + head64KB + tail64KB )
 * Survives file renames and directory moves cleanly while running in <1ms even on 1GB DSD/FLAC files.
 */
export function computeFileFingerprint(filePath: string): string {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const hash = crypto.createHash('sha256');
  hash.update(`size:${fileSize}:`);

  const fd = fs.openSync(filePath, 'r');
  try {
    const headLen = Math.min(SLICE_BYTES, fileSize);
    const headBuf = Buffer.allocUnsafe(headLen);
    if (headLen > 0) {
      const readHead = fs.readSync(fd, headBuf, 0, headLen, 0);
      hash.update(headBuf.subarray(0, readHead));
    }

    if (fileSize > SLICE_BYTES) {
      const tailOffset = Math.max(0, fileSize - SLICE_BYTES);
      const tailLen = fileSize - tailOffset;
      const tailBuf = Buffer.allocUnsafe(tailLen);
      const readTail = fs.readSync(fd, tailBuf, 0, tailLen, tailOffset);
      hash.update(tailBuf.subarray(0, readTail));
    }
  } finally {
    fs.closeSync(fd);
  }

  return hash.digest('hex');
}

function walkAudioFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkAudioFiles(full, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
        out.push(path.resolve(full));
      }
    }
  }
  return out;
}

/**
 * Batch-relocates missing local tracks by matching their contentFingerprint
 * against audio files in `searchFolder`. Preserves track_id, favorites, playlists,
 * acoustic profiles, and play history 100% intact.
 */
export function relocateMissingTracks(
  db: LibraryDatabase,
  searchFolder: string
): RelocateReport {
  db.refreshLocalMissingStatuses();
  const { tracks } = db.listTracks({ source: 'local' });
  const missing = tracks.filter(
    (t) => t.playability === 'missing_file' && Boolean(t.contentFingerprint)
  );

  if (missing.length === 0) {
    return { matched: 0, remainingMissing: 0, relocatedTrackIds: [] };
  }

  const missingByFp = new Map<string, typeof missing>();
  for (const t of missing) {
    const fp = t.contentFingerprint!;
    const list = missingByFp.get(fp) ?? [];
    list.push(t);
    missingByFp.set(fp, list);
  }

  const candidateFiles = walkAudioFiles(path.resolve(searchFolder));
  const relocatedTrackIds: string[] = [];

  for (const filePath of candidateFiles) {
    if (missingByFp.size === 0) break;
    let fp: string;
    try {
      fp = computeFileFingerprint(filePath);
    } catch {
      continue;
    }

    const targets = missingByFp.get(fp);
    if (!targets || targets.length === 0) continue;

    const target = targets.shift()!;
    db.markLocalTrackPlayability(target.trackId, 'playable', filePath);

    // Also re-link sibling .lrc if present next to relocated audio
    const siblingLrc = filePath.replace(/\.[^.]+$/, '.lrc');
    if (fs.existsSync(siblingLrc)) {
      db.updateTrackMetadata(target.trackId, { lyricRef: siblingLrc });
    }

    relocatedTrackIds.push(target.trackId);
    if (targets.length === 0) {
      missingByFp.delete(fp);
    }
  }

  const remainingMissing = Array.from(missingByFp.values()).reduce((sum, list) => sum + list.length, 0);
  return {
    matched: relocatedTrackIds.length,
    remainingMissing,
    relocatedTrackIds,
  };
}
