// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import fs from 'node:fs';
import path from 'node:path';
import type { WallpaperEngineItem } from '@meloharbor/shared';
import { SUPPORTED_IMAGE_EXTENSIONS, SUPPORTED_VIDEO_EXTENSIONS } from '@meloharbor/shared';

const CANDIDATE_STEAM_ROOTS = [
  'C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960',
  'C:\\Program Files\\Steam\\steamapps\\workshop\\content\\431960',
  'D:\\Steam\\steamapps\\workshop\\content\\431960',
  'D:\\SteamLibrary\\steamapps\\workshop\\content\\431960',
  'E:\\Steam\\steamapps\\workshop\\content\\431960',
  'E:\\SteamLibrary\\steamapps\\workshop\\content\\431960',
  'F:\\SteamLibrary\\steamapps\\workshop\\content\\431960',
];

export function detectWallpaperEngineRoot(customRoot?: string): string | null {
  if (customRoot && fs.existsSync(customRoot)) {
    return path.resolve(customRoot);
  }
  // Steam Wallpaper Engine is Windows-only; never probe C:\ paths on macOS/Linux
  if (process.platform !== 'win32') {
    return null;
  }
  for (const candidate of CANDIDATE_STEAM_ROOTS) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Safely scans local Steam Wallpaper Engine workshop projects.
 * Strictly read-only: ONLY indexes standard video (MP4/MOV/WebM) and image (JPG/PNG/WebP/BMP)
 * projects. Never loads scene/web/application executables or injects hooks.
 */
export function scanWallpaperEngineProjects(customRoot?: string): {
  rootPath: string | null;
  items: WallpaperEngineItem[];
} {
  const rootPath = detectWallpaperEngineRoot(customRoot);
  if (!rootPath) {
    return { rootPath: null, items: [] };
  }

  const items: WallpaperEngineItem[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootPath, { withFileTypes: true });
  } catch {
    return { rootPath, items: [] };
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const projectDir = path.join(rootPath, entry.name);
    const projectJsonPath = path.join(projectDir, 'project.json');
    if (!fs.existsSync(projectJsonPath)) continue;

    try {
      const raw = fs.readFileSync(projectJsonPath, 'utf8');
      const meta = JSON.parse(raw) as {
        title?: string;
        type?: string;
        file?: string;
        preview?: string;
        tags?: string[];
      };

      const projectType = String(meta.type ?? '').toLowerCase();
      if (projectType !== 'video' && projectType !== 'image') {
        // Strictly ignore 'scene', 'web', 'application' projects for zero crash/injection risk
        continue;
      }

      if (!meta.file || typeof meta.file !== 'string') continue;
      const assetPath = path.resolve(projectDir, meta.file);
      // Prevent escaping projectDir
      if (!assetPath.toLowerCase().startsWith(projectDir.toLowerCase())) continue;
      if (!fs.existsSync(assetPath)) continue;

      const ext = path.extname(assetPath).toLowerCase();
      const isValidVideo = projectType === 'video' && SUPPORTED_VIDEO_EXTENSIONS.has(ext);
      const isValidImage = projectType === 'image' && SUPPORTED_IMAGE_EXTENSIONS.has(ext);
      if (!isValidVideo && !isValidImage) continue;

      let previewPath: string | null = null;
      if (meta.preview && typeof meta.preview === 'string') {
        const p = path.resolve(projectDir, meta.preview);
        if (p.toLowerCase().startsWith(projectDir.toLowerCase()) && fs.existsSync(p)) {
          previewPath = p;
        }
      }

      items.push({
        id: `we_${entry.name}`,
        title: (meta.title ?? entry.name).trim(),
        type: isValidVideo ? 'video' : 'image',
        filePath: assetPath,
        previewPath,
        projectDir,
        tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
      });
    } catch {
      // Skip malformed project.json safely
    }
  }

  items.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  return { rootPath, items };
}
