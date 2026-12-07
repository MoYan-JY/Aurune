// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import fs from 'node:fs';
import path from 'node:path';
import type { ParsedLyrics } from '@meloharbor/shared';
import { autoParseLyrics, decodeLyricBytes } from './lyrics-pure.js';

export * from './lyrics-pure.js';

export function loadLyricsFromFile(lyricPath: string): ParsedLyrics | null {
  if (!lyricPath || !fs.existsSync(lyricPath)) return null;
  try {
    const buf = fs.readFileSync(lyricPath);
    const raw = decodeLyricBytes(buf);
    const ext = path.extname(lyricPath).toLowerCase();
    const hint: ParsedLyrics['format'] =
      ext === '.ttml'
        ? 'ttml'
        : ext === '.vtt'
          ? 'vtt'
          : ext === '.yrc'
            ? 'yrc'
            : ext === '.krc'
              ? 'krc'
              : ext === '.qrc'
                ? 'qrc'
                : 'lrc';
    const parsed = autoParseLyrics(raw, { hintFormat: hint });
    parsed.sourceLabel = path.basename(lyricPath);
    return parsed;
  } catch {
    return null;
  }
}

export function findSidecarLyricFile(audioFilePath: string): string | null {
  const base = audioFilePath.replace(/\.[^.]+$/, '');
  const exts = ['.ttml', '.yrc', '.krc', '.qrc', '.vtt', '.lrc'];
  // 1. Direct lookup (exact & NFC/NFD normalized variants for macOS APFS compatibility)
  for (const ext of exts) {
    const candidate = `${base}${ext}`;
    if (fs.existsSync(candidate)) return candidate;
    const nfcCandidate = candidate.normalize('NFC');
    if (nfcCandidate !== candidate && fs.existsSync(nfcCandidate)) return nfcCandidate;
    const nfdCandidate = candidate.normalize('NFD');
    if (nfdCandidate !== candidate && fs.existsSync(nfdCandidate)) return nfdCandidate;
  }
  // 2. Directory NFC scan fallback (handles macOS Finder NFD vs NFC Chinese/Japanese/Korean filenames)
  try {
    const dir = path.dirname(audioFilePath);
    const targetStemNfc = path.basename(base).normalize('NFC').toLowerCase();
    const entries = fs.readdirSync(dir);
    for (const ext of exts) {
      const targetName = `${targetStemNfc}${ext}`;
      const hit = entries.find((name) => name.normalize('NFC').toLowerCase() === targetName);
      if (hit) {
        return path.join(dir, hit);
      }
    }
  } catch {
    // Non-fatal if directory is unreadable
  }
  return null;
}
