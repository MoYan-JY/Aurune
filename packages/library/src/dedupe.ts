// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

export function buildDedupeKey(title: string, artist: string, durationMs: number): string {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[\s\-_.,'"()[\]{}（）【】·•/\\]+/g, '')
      .trim();
  const durBucket = Math.round((durationMs || 0) / 3000); // 3-second bucket tolerance
  return `${norm(title)}|${norm(artist)}|${durBucket}`;
}
