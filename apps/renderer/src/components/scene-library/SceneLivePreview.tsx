// SPDX-License-Identifier: GPL-3.0-only

import React, { useLayoutEffect, useRef, useState } from 'react';
import { getLyricLayerMeta, type ParsedLyrics, type SceneEntry, type VisualSettings } from '@meloharbor/shared';
import { useLoopClock } from '../../audio/loopClock';
import { StageHostCanvas } from '../../stage/StageHostCanvas';
import { usePreviewTier } from '../../stage/usePreviewTier';

const timedLine = (startMs: number, stepMs: number, text: string) => {
  const glyphs = Array.from(text);
  return {
    startMs,
    endMs: startMs + glyphs.length * stepMs,
    text,
    words: glyphs.map((glyph, i) => ({
      startMs: startMs + i * stepMs,
      endMs: startMs + (i + 1) * stepMs,
      text: glyph,
    })),
  };
};

/** 试看用的三句短词：带逐字时间，走完一遍约 10 秒 */
export const DEMO_LYRICS: ParsedLyrics = {
  format: 'krc',
  offsetMs: 0,
  hasChorus: false,
  lines: [
    timedLine(300, 360, '星河落入沧海'),
    timedLine(3300, 400, '风把歌声吹远'),
    timedLine(6500, 420, '灯火慢慢亮起'),
  ],
};
export const DEMO_DURATION_SEC = 10;
export const DEMO_TRACK = { title: '星河入梦', artist: 'Aurune' };

/** 先按这个尺寸画，再整体缩进小图里，字号比例才和真实舞台一致 */
const RENDER_W = 640;
const RENDER_H = 360;

export const SceneLivePreview: React.FC<{ entry: SceneEntry; visual: VisualSettings; accent: string }> = ({
  entry,
  visual,
  accent,
}) => {
  const previewTier = usePreviewTier();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0);
  const clock = useLoopClock(DEMO_DURATION_SEC, true);

  useLayoutEffect(() => {
    setScale((boxRef.current?.clientWidth ?? 0) / RENDER_W);
  }, []);

  const layered = entry.kind !== 'mode';
  const lyricLayerId =
    entry.kind === 'lyric' ? getLyricLayerMeta(entry.id).id : getLyricLayerMeta(visual.lyricLayerId).id;
  const backgroundLayerId = (
    entry.kind === 'background' ? entry.id : getLyricLayerMeta(lyricLayerId).recommendedBgId
  ) as VisualSettings['backgroundLayerId'];

  return (
    <div ref={boxRef} className="mh-scene-live" data-testid="scene-live-preview" aria-hidden="true">
      {scale > 0 && (
        <div
          style={{
            width: RENDER_W,
            height: RENDER_H,
            transform: `scale(${scale})`,
            transformOrigin: '0 0',
            position: 'relative',
          }}
        >
          <StageHostCanvas
            surface="workbench"
            modeId={layered ? visual.startidePreset : (entry.id as VisualSettings['startidePreset'])}
            stageArchitecture={layered ? 'layered_mix' : 'preset'}
            lyricLayerId={lyricLayerId}
            backgroundLayerId={backgroundLayerId}
            active
            showLyrics={entry.kind !== 'background'}
            motion={1}
            qualityTier={previewTier}
            themeAccent={accent}
            lyricSizePx={54}
            clock={clock}
            tuning={visual.modeTunings?.[layered ? `layered:${lyricLayerId}` : entry.id] ?? null}
            overrideLyrics={DEMO_LYRICS}
            overrideTrack={DEMO_TRACK}
          />
        </div>
      )}
    </div>
  );
};
