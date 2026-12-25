// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';

export type SceneCrossfadeMode =
  /** 新旧两个场景短暂同时在场，新的从中心晕开 */
  | 'iris'
  /** 只让新场景淡入：省电档位和手机不同时画两个场景 */
  | 'fade'
  /** 直接切换：视频导出、减少动态效果 */
  | 'cut';

const IRIS_MS = 760;
/** 新场景的代码迟迟没到也不再等，交给舞台自己的加载占位 */
const PRELOAD_LIMIT_MS = 1500;

interface Slot<T> {
  id: number;
  key: string;
  scene: T;
  /** 这个场景是怎么进来的；进场后不再改，免得动画重播 */
  enter: SceneCrossfadeMode;
}

export interface SceneCrossfadeProps<T> {
  /** 变化时才算换场景；同一个 key 下 `scene` 的变化实时生效 */
  sceneKey: string;
  scene: T;
  mode: SceneCrossfadeMode;
  /** 换场前先把新场景的代码取回来，旧场景留到那时 */
  preload?: (scene: T) => Promise<unknown>;
  children: (scene: T, leaving: boolean) => React.ReactNode;
}

/** 主舞台和混搭层按设备能力选过渡方式 */
export function resolveCrossfadeMode(options: { lowPower: boolean }): SceneCrossfadeMode {
  const reduced =
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  if (reduced) return 'cut';
  return options.lowPower ? 'fade' : 'iris';
}

export function SceneCrossfade<T>({
  sceneKey,
  scene,
  mode,
  preload,
  children,
}: SceneCrossfadeProps<T>): React.ReactElement {
  const [shown, setShown] = useState<Slot<T>>({ id: 0, key: sceneKey, scene, enter: 'cut' });
  const [leaving, setLeaving] = useState<Slot<T> | null>(null);
  const latest = useRef({ scene, mode, preload });
  latest.current = { scene, mode, preload };
  const shownRef = useRef(shown);

  // 离场的场景要保留它最后的样子，所以当前场景的数据随时记下来
  if (shownRef.current.key === sceneKey) shownRef.current = { ...shownRef.current, scene };

  useEffect(() => {
    if (shownRef.current.key === sceneKey) return;
    let cancelled = false;
    let limit = 0;
    const swap = () => {
      if (cancelled) return;
      cancelled = true;
      const old = shownRef.current;
      const next = { id: old.id + 1, key: sceneKey, scene: latest.current.scene, enter: latest.current.mode };
      shownRef.current = next;
      setLeaving(latest.current.mode === 'iris' ? old : null);
      setShown(next);
    };
    const load = latest.current.preload;
    if (load && latest.current.mode !== 'cut') {
      limit = window.setTimeout(swap, PRELOAD_LIMIT_MS);
      load(latest.current.scene).then(swap, swap);
    } else {
      swap();
    }
    return () => {
      cancelled = true;
      window.clearTimeout(limit);
    };
  }, [sceneKey]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(null), IRIS_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const slots = leaving ? [leaving, shown] : [shown];
  return (
    <>
      {slots.map((slot) => {
        const isLeaving = slot === leaving;
        // 晕开的遮罩只在过渡期间挂着；淡入动画放完自己就没了
        const entering = !isLeaving && (slot.enter === 'fade' || (slot.enter === 'iris' && leaving !== null));
        const live = !isLeaving && slot.key === sceneKey;
        return (
          <div
            key={slot.id}
            className={`mh-scene-slot${isLeaving ? ' is-leaving' : ''}${entering ? ` is-${slot.enter}` : ''}`}
            data-scene-key={slot.key}
          >
            {children(live ? scene : isLeaving ? slot.scene : shownRef.current.scene, isLeaving)}
          </div>
        );
      })}
    </>
  );
}
