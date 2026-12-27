// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';
import { Check, Star } from 'lucide-react';
import type { SceneEntry, VisualSettings } from '@meloharbor/shared';
import { SceneLivePreview } from './SceneLivePreview';
import { getScenePoster } from './scenePosters';

/** 指针停稳这么久才开始试看，扫过去不会触发 */
const HOVER_DWELL_MS = 340;

export interface SceneTileProps {
  entry: SceneEntry;
  selected: boolean;
  testId: string;
  onSelect: () => void;
  favorite?: boolean;
  onToggleFavorite?: () => void;
  /** 圈选随机范围时：是否已圈上；不在圈选状态就不传 */
  checked?: boolean;
  /** 试看所需的设置；传 null 表示这台机器不做试看 */
  live: { visual: VisualSettings; accent: string } | null;
}

export const SceneTile: React.FC<SceneTileProps> = ({
  entry,
  selected,
  testId,
  onSelect,
  favorite = false,
  onToggleFavorite,
  checked,
  live,
}) => {
  const [playing, setPlaying] = useState(false);
  const dwell = useRef(0);
  const [posterFailed, setPosterFailed] = useState(false);
  const poster = posterFailed ? null : getScenePoster(entry.id);

  const stop = () => {
    window.clearTimeout(dwell.current);
    setPlaying(false);
  };
  useEffect(() => () => window.clearTimeout(dwell.current), []);

  const picking = checked !== undefined;
  return (
    <div
      className={`mh-scene-tile${selected ? ' is-selected' : ''}${checked ? ' is-checked' : ''}`}
      onPointerEnter={(e) => {
        if (!live || picking || e.pointerType === 'touch') return;
        window.clearTimeout(dwell.current);
        dwell.current = window.setTimeout(() => setPlaying(true), HOVER_DWELL_MS);
      }}
      onPointerLeave={stop}
    >
      <button
        type="button"
        className="mh-scene-tile-main"
        data-testid={testId}
        data-scene-id={entry.id}
        aria-pressed={picking ? checked : selected}
        title={`${entry.name} · ${entry.sub}`}
        onClick={onSelect}
      >
        <span className="mh-scene-poster">
          {poster ? (
            <img src={poster} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setPosterFailed(true)} />
          ) : (
            <span className="mh-scene-poster-empty">{entry.name.slice(0, 2)}</span>
          )}
          {playing && live && <SceneLivePreview entry={entry} visual={live.visual} accent={live.accent} />}
          {picking && <span className="mh-scene-check">{checked && <Check size={12} strokeWidth={3} />}</span>}
        </span>
        <span className="mh-scene-name">
          <span>{entry.name}</span>
          {entry.badge && <em>{entry.badge}</em>}
        </span>
      </button>
      {onToggleFavorite && !picking && (
        <button
          type="button"
          className={`mh-scene-star${favorite ? ' is-on' : ''}`}
          data-testid={`scene-favorite-${entry.id}`}
          aria-pressed={favorite}
          aria-label={favorite ? `取消收藏 ${entry.name}` : `收藏 ${entry.name}`}
          title={favorite ? '取消收藏' : '收藏'}
          onClick={onToggleFavorite}
        >
          <Star size={13} fill={favorite ? 'currentColor' : 'none'} />
        </button>
      )}
    </div>
  );
};
