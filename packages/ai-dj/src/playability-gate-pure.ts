// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { Track } from '@meloharbor/shared';

export interface PlayabilityGateResult {
  admitted: Track[];
  rejected: Array<{ track: Track; reason: string }>;
}

export interface PlayabilityGateOptions {
  excludeTrackIds?: Set<string>;
  verifyLocalDisk?: boolean;
  authorizedProviders?: Set<string>;
  fileExists?: (filePath: string) => boolean;
}

/**
 * Pure browser-safe Mandatory Playability Gate (M4 Hard Invariant).
 * When `fileExists` is provided and `verifyLocalDisk !== false`, verifies local tracks exist on disk.
 */
export function runPlayabilityGatePure(
  pool: Track[],
  options?: PlayabilityGateOptions
): PlayabilityGateResult {
  const admitted: Track[] = [];
  const rejected: Array<{ track: Track; reason: string }> = [];
  const seenIds = new Set<string>();
  const seenDedupe = new Set<string>();
  const verifyDisk = options?.verifyLocalDisk !== false;
  const fileExists = options?.fileExists;

  const sortedPool = [...pool].sort((a, b) => {
    const aScore = (a.source === 'local' ? 2 : 0) + (a.audioSpec.lossless ? 1 : 0);
    const bScore = (b.source === 'local' ? 2 : 0) + (b.audioSpec.lossless ? 1 : 0);
    return bScore - aScore;
  });

  for (const track of sortedPool) {
    if (options?.excludeTrackIds?.has(track.trackId)) {
      rejected.push({ track, reason: '当前正在播放或已在排除列表中' });
      continue;
    }
    if (seenIds.has(track.trackId)) {
      rejected.push({ track, reason: '重复曲目 ID' });
      continue;
    }
    if (track.dedupeKey && seenDedupe.has(track.dedupeKey)) {
      rejected.push({ track, reason: '已存在同曲更高优先级版本' });
      continue;
    }

    const isAuthorizedVip =
      track.playability === 'vip_required' &&
      track.source !== 'local' &&
      Boolean(options?.authorizedProviders?.has(track.source));

    if (track.playability !== 'playable' && !isAuthorizedVip) {
      const mapReason: Record<string, string> = {
        trial_only: '仅支持试听片段，已被可播性门控过滤',
        vip_required: '缺少会员整曲权益，已被可播性门控过滤',
        missing_file: '本地文件缺失，已被可播性门控过滤',
        unavailable: '暂无在线版权，已被可播性门控过滤',
      };
      rejected.push({ track, reason: mapReason[track.playability] ?? '不可完整播放' });
      continue;
    }

    if (track.source === 'local') {
      if (!track.filePath || (verifyDisk && fileExists && !fileExists(track.filePath))) {
        rejected.push({ track, reason: '本地音频文件不存在于磁盘' });
        continue;
      }
    }

    seenIds.add(track.trackId);
    if (track.dedupeKey) seenDedupe.add(track.dedupeKey);
    admitted.push(track);
  }

  return { admitted, rejected };
}
