// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import { BookOpen, Copy, Disc3, Heart, ListPlus, Play, UserRound } from 'lucide-react';
import type { Track } from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { openContextMenu, type MenuItem } from './ContextMenu';

/** What can be done with a song anywhere in the app. Pages add their own items around these. */
export function trackMenuItems(track: Track, opts: { onPlay?: () => void } = {}): MenuItem[] {
  const st = usePlayerStore.getState();
  const nextId = st.playNextQueueIds[track.trackId];
  const isNext = Boolean(
    nextId && nextId !== st.currentQueueItemId && st.queueItems.some((q) => q.queueItemId === nextId)
  );
  const isFavorite = st.tracks.find((t) => t.trackId === track.trackId)?.isFavorite ?? track.isFavorite;
  const jump = (keyword: string) => {
    st.navigateToLibraryTab({ tab: 'all', searchKeyword: keyword });
    st.navigate('library');
  };
  const size = 14;
  return [
    ...(opts.onPlay ? [{ id: 'play', label: '播放', icon: <Play size={size} />, run: opts.onPlay }] : []),
    {
      id: 'play-next',
      label: isNext ? '取消下一首播放' : '下一首播放',
      icon: <ListPlus size={size} />,
      active: isNext,
      run: () => void st.enqueuePlayNext(track.trackId, track.title),
    },
    {
      id: 'favorite',
      label: isFavorite ? '取消喜欢' : '喜欢',
      icon: <Heart size={size} fill={isFavorite ? 'currentColor' : 'none'} />,
      active: isFavorite,
      run: () => void st.toggleFavorite(track.trackId, track),
    },
    ...(track.source !== 'mod'
      ? [{ id: 'notes', label: '写歌曲笔记', icon: <BookOpen size={size} />, run: () => st.openSongNotesModal(track) }]
      : []),
    ...(track.artist
      ? [
          {
            id: 'artist',
            label: '找这位歌手的歌',
            icon: <UserRound size={size} />,
            separated: true,
            run: () => jump(track.artist),
          },
        ]
      : []),
    ...(track.album
      ? [{ id: 'album', label: '找这张专辑的歌', icon: <Disc3 size={size} />, run: () => jump(track.album) }]
      : []),
    {
      id: 'copy',
      label: '复制歌名和歌手',
      icon: <Copy size={size} />,
      run: () => {
        void navigator.clipboard
          ?.writeText([track.title, track.artist].filter(Boolean).join(' - '))
          .then(() => st.pushToast('已复制歌名和歌手', 'success'))
          .catch(() => st.pushToast('没能写入剪贴板', 'warn'));
      },
    },
  ];
}

export function openTrackMenu(
  e: React.MouseEvent,
  track: Track,
  opts: { onPlay?: () => void; extra?: MenuItem[] } = {}
): void {
  e.preventDefault();
  openContextMenu(e, [...trackMenuItems(track, opts), ...(opts.extra ?? [])], {
    title: track.title,
    subtitle: track.artist,
  });
}
