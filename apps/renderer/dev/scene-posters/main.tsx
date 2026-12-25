// SPDX-License-Identifier: GPL-3.0-only

/**
 * 仅开发用：把任意一套场景停在歌词的某一刻，供 `scripts/render-scene-posters.mjs` 截成场景库里的小图。
 * 不在任何打包入口里，不随安装包分发。
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import {
  BUILTIN_BACKGROUND_LAYERS,
  BUILTIN_LYRIC_LAYERS,
  STAGE_MODE_MANIFEST,
  getLyricLayerMeta,
  resolveStageModeMeta,
  type BackgroundLayerId,
  type LyricLayerId,
  type ParsedLyrics,
  type StartidePreset,
} from '@meloharbor/shared';
import '../../src/styles/global.css';
import { PlaybackClock } from '../../src/audio/playbackClock';
import { StageHostCanvas, preloadStageSurface } from '../../src/stage/StageHostCanvas';

const line = (startMs: number, stepMs: number, text: string) => {
  const glyphs = Array.from(text);
  return {
    startMs,
    endMs: startMs + glyphs.length * stepMs,
    text,
    words: glyphs.map((t, i) => ({ startMs: startMs + i * stepMs, endMs: startMs + (i + 1) * stepMs, text: t })),
  };
};

const LYRICS = {
  format: 'krc',
  offsetMs: 0,
  hasChorus: false,
  lines: [line(600, 380, '星河落入沧海'), line(3600, 420, '风把歌声吹远'), line(7000, 400, '灯火慢慢亮起')],
} as unknown as ParsedLyrics;

const clock = new PlaybackClock();
const host = document.getElementById('root')!;
const root = createRoot(host);

const api = {
  ids: {
    mode: STAGE_MODE_MANIFEST.map((m) => m.id as string),
    lyric: BUILTIN_LYRIC_LAYERS.map((l) => l.id as string),
    background: BUILTIN_BACKGROUND_LAYERS.map((b) => b.id as string),
  },
  async mount(kind: 'mode' | 'lyric' | 'background', id: string, w: number, h: number) {
    host.style.width = `${w}px`;
    host.style.height = `${h}px`;
    clock.update(0, 60, false, true);
    const layered = kind !== 'mode';
    const lyricId = (kind === 'lyric' ? id : BUILTIN_LYRIC_LAYERS[0].id) as LyricLayerId;
    const bgId = (kind === 'background' ? id : getLyricLayerMeta(lyricId).recommendedBgId) as BackgroundLayerId;
    const modeId = (layered ? 'minimal_still' : id) as StartidePreset;
    await preloadStageSurface(layered ? 'layered_mix' : 'preset', modeId);
    root.render(
      <StageHostCanvas
        key={`${kind}:${id}`}
        surface="video_export"
        modeId={modeId}
        stageArchitecture={layered ? 'layered_mix' : 'preset'}
        lyricLayerId={lyricId}
        backgroundLayerId={bgId}
        active
        showLyrics={kind !== 'background'}
        motion={1}
        qualityTier="ultra"
        lyricSizePx={kind === 'mode' ? 74 : 66}
        clock={clock}
        tuning={layered ? null : resolveStageModeMeta(modeId).defaultTuning}
        overrideLyrics={LYRICS}
        overrideTrack={{ title: '星河入梦', artist: 'Aurune' }}
      />
    );
    await new Promise((r) => setTimeout(r, 500));
    await document.fonts.ready;
  },
  seek(sec: number) {
    clock.update(sec, 60, false, true);
    window.dispatchEvent(new CustomEvent('meloharbor:exportRenderFrame', { detail: { clockMs: sec * 1000 } }));
  },
};

(window as unknown as { auruneScenePosters: typeof api }).auruneScenePosters = api;
