// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import fs from 'node:fs';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import type { AppSettings, BackdropType, PlayMode, SceneId } from '@meloharbor/shared';
import { DEFAULT_APP_SETTINGS } from '@meloharbor/shared';

export interface V0MigrationResult {
  found: boolean;
  sourcePath: string;
  trackPaths: string[];
  lastTrackPath: string | null;
  resumePositionSec: number;
  settingsPatch: {
    visual: Partial<AppSettings['visual']>;
    audio: Partial<AppSettings['audio']>;
  };
  warnings: string[];
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function mapV0View(viewVal: unknown): SceneId {
  const n = Number(viewVal);
  if (n === 1) return 'startide';
  if (n === 2) return 'darkroom';
  return 'harbor';
}

function mapV0Mode(modeVal: unknown): PlayMode {
  const n = Number(modeVal);
  if (n === 1) return 'repeat_all';
  if (n === 2) return 'repeat_one';
  return 'sequence';
}

function normalizeLegacyPath(rawPath: string | undefined | null, fallbackDemoDir?: string): string | null {
  if (!rawPath || typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  if (fs.existsSync(trimmed)) return path.resolve(trimmed);

  // Legacy path remap from v0 Player.cs
  if (
    fallbackDemoDir &&
    trimmed.toLowerCase().endsWith('\\夜航播放器\\media\\灯塔来信.wav')
  ) {
    const mapped = path.join(fallbackDemoDir, '灯塔来信.wav');
    if (fs.existsSync(mapped)) return path.resolve(mapped);
  }
  return path.resolve(trimmed);
}

/**
 * Lossless, strictly READ-ONLY migrator for legacy v0.x
 * %LOCALAPPDATA%\NightListeningDesk\session.xml.
 * Never modifies or deletes the original XML file.
 */
export function parseV0SessionXml(
  xmlFilePath: string,
  options?: { fallbackDemoDir?: string }
): V0MigrationResult {
  const warnings: string[] = [];
  if (!fs.existsSync(xmlFilePath)) {
    return {
      found: false,
      sourcePath: xmlFilePath,
      trackPaths: [],
      lastTrackPath: null,
      resumePositionSec: 0,
      settingsPatch: { visual: {}, audio: {} },
      warnings,
    };
  }

  let rawXml: string;
  try {
    rawXml = fs.readFileSync(xmlFilePath, 'utf8');
  } catch (err) {
    warnings.push(`Failed to read v0 session.xml: ${(err as Error).message}`);
    return {
      found: false,
      sourcePath: xmlFilePath,
      trackPaths: [],
      lastTrackPath: null,
      resumePositionSec: 0,
      settingsPatch: { visual: {}, audio: {} },
      warnings,
    };
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    isArray: (name) => name === 'track',
    parseAttributeValue: false,
    trimValues: true,
  });

  let parsed: Record<string, unknown>;
  try {
    parsed = parser.parse(rawXml) as Record<string, unknown>;
  } catch (err) {
    warnings.push(`Malformed v0 session.xml: ${(err as Error).message}`);
    return {
      found: true,
      sourcePath: xmlFilePath,
      trackPaths: [],
      lastTrackPath: null,
      resumePositionSec: 0,
      settingsPatch: { visual: {}, audio: {} },
      warnings,
    };
  }

  const session = parsed.session as Record<string, unknown> | undefined;
  if (!session || typeof session !== 'object') {
    warnings.push('v0 session.xml missing <session> root element');
    return {
      found: true,
      sourcePath: xmlFilePath,
      trackPaths: [],
      lastTrackPath: null,
      resumePositionSec: 0,
      settingsPatch: { visual: {}, audio: {} },
      warnings,
    };
  }

  const rawTracks = Array.isArray(session.track) ? session.track : [];
  const seen = new Set<string>();
  const trackPaths: string[] = [];

  for (const entry of rawTracks) {
    const val = typeof entry === 'string' ? entry : typeof entry === 'object' && entry && '#text' in entry ? String((entry as Record<string, unknown>)['#text']) : '';
    const resolved = normalizeLegacyPath(val, options?.fallbackDemoDir);
    if (resolved) {
      const key = resolved.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        trackPaths.push(resolved);
      }
    }
  }

  const lastTrackPath = normalizeLegacyPath(
    typeof session['@_last'] === 'string' ? session['@_last'] : null,
    options?.fallbackDemoDir
  );

  const resumePositionSec = Math.max(0, Number(session['@_time'] ?? 0) || 0);
  const volume = clamp(
    session['@_volume'] !== undefined ? Number(session['@_volume']) : DEFAULT_APP_SETTINGS.audio.volume,
    0,
    1
  );
  const playMode = mapV0Mode(session['@_mode']);
  const scene = mapV0View(session['@_view']);
  const motion = clamp(
    session['@_motion'] !== undefined ? Number(session['@_motion']) : DEFAULT_APP_SETTINGS.visual.motion,
    0,
    1.5
  );
  const lyricSize = clamp(
    session['@_size'] !== undefined ? Number(session['@_size']) : DEFAULT_APP_SETTINGS.visual.lyricSize,
    28,
    86
  );
  const dim = clamp(
    session['@_dim'] !== undefined ? Number(session['@_dim']) : DEFAULT_APP_SETTINGS.visual.dim,
    0.05,
    0.85
  );
  const showNextLine =
    session['@_nextLine'] !== undefined
      ? String(session['@_nextLine']).toLowerCase() === 'true'
      : DEFAULT_APP_SETTINGS.visual.showNextLine;
  const spark =
    session['@_spark'] !== undefined
      ? String(session['@_spark']).toLowerCase() === 'true'
      : DEFAULT_APP_SETTINGS.visual.spark;

  const wallRaw = typeof session['@_wall'] === 'string' ? session['@_wall'].trim() : '';
  const wallTypeRaw = typeof session['@_wallType'] === 'string' ? session['@_wallType'].trim().toLowerCase() : 'image';

  let backdropType: BackdropType = 'builtin_harbor';
  let backdropPath = '';

  if (wallRaw) {
    if (fs.existsSync(wallRaw)) {
      backdropPath = path.resolve(wallRaw);
      backdropType = wallTypeRaw === 'video' ? 'video' : 'image';
    } else {
      warnings.push(`v0 wallpaper file moved or missing, gracefully falling back to built-in harbor: ${wallRaw}`);
      backdropType = 'builtin_harbor';
      backdropPath = '';
    }
  }

  return {
    found: true,
    sourcePath: xmlFilePath,
    trackPaths,
    lastTrackPath,
    resumePositionSec,
    settingsPatch: {
      visual: {
        scene,
        backdropType,
        backdropPath,
        motion,
        dim,
        lyricSize,
        showNextLine,
        spark,
      },
      audio: {
        volume,
        playMode,
      },
    },
    warnings,
  };
}

export function getDefaultV0SessionPath(): string {
  const localAppData = process.env.LOCALAPPDATA || '';
  return path.join(localAppData, 'NightListeningDesk', 'session.xml');
}
