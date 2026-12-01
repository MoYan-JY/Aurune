import React, { useMemo, useState } from 'react';
import {
  AlignCenter,
  Disc3,
  Image as ImageIcon,
  Orbit,
  Repeat,
  Search,
  Sparkles,
} from 'lucide-react';
import type { LyricLine, StartidePreset } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';

function renderWordHighlightedLine(line: LyricLine, currentMs: number): React.ReactNode {
  if (!line.words || line.words.length === 0) {
    return line.text;
  }
  return line.words.map((w, idx) => {
    const dur = Math.max(1, w.endMs - w.startMs);
    const pct =
      currentMs <= w.startMs
        ? 0
        : currentMs >= w.endMs
          ? 100
          : Math.round(((currentMs - w.startMs) / dur) * 100);
    return (
      <span
        key={idx}
        className={`mh-lyric-word ${pct > 0 ? 'filled' : ''}`}
        style={{ ['--word-fill' as string]: `${pct}%` }}
      >
        {w.text}
      </span>
    );
  });
}

const PRESET_CHIPS: Array<{ id: StartidePreset; label: string }> = [
  { id: 'nebula_vortex', label: '星云漩涡' },
  { id: 'quantum_sphere', label: '量子球体' },
  { id: 'tidal_ring', label: '星环轨道' },
  { id: 'sound_contour', label: '声波地形' },
];

export const LyricStage: React.FC<{ chromeVisible: boolean }> = ({ chromeVisible }) => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const positionSec = usePlayerStore((s) => s.positionSec);
  const playing = usePlayerStore((s) => s.playing);
  const visual = usePlayerStore((s) => s.settings.visual);
  const loopA = usePlayerStore((s) => s.loopA);
  const loopB = usePlayerStore((s) => s.loopB);

  const seekTo = usePlayerStore((s) => s.seekTo);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const toggleAbLoopPoint = usePlayerStore((s) => s.toggleAbLoopPoint);
  const setLyricPosterOpen = usePlayerStore((s) => s.setLyricPosterOpen);
  const setAiDrawerOpen = usePlayerStore((s) => s.setAiDrawerOpen);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [searchingLrc, setSearchingLrc] = useState(false);

  const offsetTotalMs = (lyrics?.offsetMs ?? 0) + visual.lyricOffsetMs;
  const effectiveMs = positionSec * 1000 - offsetTotalMs;

  const activeIdx = useMemo(() => {
    if (!lyrics || lyrics.lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (lyrics.lines[i].startMs <= effectiveMs) idx = i;
      else break;
    }
    return idx;
  }, [lyrics, effectiveMs]);

  const handleFetchOnlineLyrics = async () => {
    if (!currentTrack || searchingLrc) return;
    setSearchingLrc(true);
    try {
      const res = await window.meloharbor.lyricsSearchOnlineAndSave(currentTrack.trackId);
      if (res.saved && res.lyrics) {
        usePlayerStore.setState({ lyrics: res.lyrics });
        pushToast(res.message, 'success');
      } else {
        pushToast(res.message, 'warn');
      }
    } finally {
      setSearchingLrc(false);
    }
  };

  const activeLine = activeIdx >= 0 && lyrics ? lyrics.lines[activeIdx] : null;
  const nextLine =
    activeIdx + 1 >= 0 && lyrics && activeIdx + 1 < lyrics.lines.length
      ? lyrics.lines[activeIdx + 1]
      : null;

  // When in Spatial 3D Particle Universe ('startide'), lyrics live NATIVELY inside the Three.js 3D Scene!
  const lyricsRenderedInWebGL3D = visual.scene === 'startide';

  return (
    <div
      data-testid="lyric-stage"
      data-layout={visual.stageLayout}
      data-lyrics-3d={lyricsRenderedInWebGL3D ? 'true' : 'false'}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 44px',
        pointerEvents: 'none', // Let mouse drags/wheel/clicks pass directly to the 3D Space canvas!
      }}
    >
      {/* In Spatial 3D mode, keep screen-reader & test mirror synced while visible lyrics float in WebGL 3D space */}
      {lyricsRenderedInWebGL3D ? (
        <>
          <div className="mh-sr-only" data-testid="stage-active-lyric">
            {activeLine?.text || currentTrack?.title || '音栈 MeloHarbor · 3D 空间声场'}
          </div>
          <div className="mh-sr-only" data-testid="stage-next-lyric">
            {nextLine?.text || ''}
          </div>

          {/* Subtle floating 3D interaction hint (auto-fades on 3s idle) */}
          <div
            className={`mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
            style={{
              position: 'absolute',
              top: 10,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '5px 14px',
              borderRadius: 999,
              background: 'rgba(8, 14, 30, 0.48)',
              backdropFilter: 'blur(14px)',
              border: '1px solid rgba(124, 232, 255, 0.2)',
              fontSize: 11,
              color: 'rgba(182, 214, 250, 0.85)',
              letterSpacing: 0.4,
            }}
          >
            <Orbit size={12} color="#7ce8ff" />
            <span>3D 空间歌词 · 拖动旋转星海 · 滚轮缩放景深 · 点击歌词跳转 · 双击回正</span>
          </div>
        </>
      ) : (
        /* Spatial CSS 3D Perspective Lyrics when using Silk / Darkroom / Custom Video */
        <div
          style={{
            maxWidth: 1080,
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
            perspective: '1000px',
            pointerEvents: 'auto',
          }}
        >
          {visual.stageLayout === 'vinyl' && (
            <div
              className={`mh-vinyl-disc ${playing ? '' : 'paused'}`}
              style={{
                width: 168,
                height: 168,
                borderRadius: '50%',
                padding: 18,
                marginBottom: 8,
                background:
                  'radial-gradient(circle, #141f3a 0%, #070b18 55%, #121c36 100%)',
                boxShadow:
                  '0 18px 46px rgba(0,0,0,0.65), 0 0 28px rgba(124, 232, 255, 0.24)',
                border: '1.5px solid rgba(124, 232, 255, 0.42)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {currentCoverUrl ? (
                <img
                  src={currentCoverUrl}
                  alt=""
                  style={{ width: 104, height: 104, borderRadius: '50%', objectFit: 'cover' }}
                />
              ) : (
                <Disc3 size={52} color="#7ce8ff" />
              )}
            </div>
          )}

          {activeLine && visual.showRomaji && activeLine.romaji && (
            <div className="mh-lyric-sub" style={{ fontSize: 14 }}>
              {activeLine.romaji}
            </div>
          )}

          <div
            data-testid="stage-active-lyric"
            className="mh-lyric-core"
            style={{
              fontSize: visual.lyricSize,
              lineHeight: 1.32,
              fontWeight: 600,
              letterSpacing: 1.2,
              transform: 'translateZ(24px)',
            }}
          >
            {activeLine
              ? renderWordHighlightedLine(activeLine, effectiveMs)
              : currentTrack?.title || '选择一首歌，进入 3D 空间声场'}
          </div>

          {activeLine && visual.showTranslation && activeLine.translation && (
            <div className="mh-lyric-sub" style={{ fontSize: Math.max(15, visual.lyricSize * 0.34) }}>
              {activeLine.translation}
            </div>
          )}

          {visual.showNextLine && (
            <button
              data-testid="stage-next-lyric"
              className="mh-lyric-sub"
              onClick={() => nextLine && seekTo(Math.max(0, (nextLine.startMs + offsetTotalMs) / 1000))}
              style={{
                background: 'transparent',
                border: 'none',
                cursor: nextLine ? 'pointer' : 'default',
                fontSize: Math.max(15, Math.min(21, visual.lyricSize * 0.32)),
                opacity: 0.7,
                marginTop: 6,
                minHeight: 26,
              }}
            >
              {nextLine
                ? nextLine.text
                : !lyrics?.lines.length && currentTrack
                  ? `${currentTrack.artist}  ·  ${currentTrack.album}`
                  : ''}
            </button>
          )}
        </div>
      )}

      {/* Floating Spatial Stage Micro-Toolbar (pointerEvents: auto, fades after 3s idle) */}
      <div
        className={`mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
        style={{
          position: 'absolute',
          bottom: 16,
          pointerEvents: 'auto',
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: 6,
          padding: '6px 12px',
          borderRadius: 999,
          background: 'rgba(7, 12, 26, 0.62)',
          backdropFilter: 'blur(18px)',
          border: '1px solid rgba(124, 232, 255, 0.22)',
          boxShadow: '0 10px 32px rgba(2, 5, 16, 0.5)',
        }}
      >
        {/* Quick 3D Formation Switcher right on Stage */}
        {lyricsRenderedInWebGL3D && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, paddingRight: 6, borderRight: '1px solid rgba(145,198,255,0.16)' }}>
            {PRESET_CHIPS.map((p) => (
              <button
                key={p.id}
                data-testid={`stage-preset-${p.id}`}
                className={`mh-btn mh-btn-ghost ${visual.startidePreset === p.id ? 'mh-btn-active' : ''}`}
                style={{ padding: '4px 9px', fontSize: 11 }}
                onClick={() => void updateVisualSettings({ startidePreset: p.id })}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        <button
          className={`mh-btn mh-btn-ghost ${visual.stageLayout === 'vinyl' ? 'mh-btn-active' : ''}`}
          style={{ padding: '4px 10px', fontSize: 12 }}
          onClick={() =>
            void updateVisualSettings({
              stageLayout: visual.stageLayout === 'panoramic' ? 'vinyl' : 'panoramic',
            })
          }
          title="切换 3D 全景星廊 / 3D 全息黑胶版式"
        >
          {visual.stageLayout === 'panoramic' ? <Disc3 size={13} /> : <AlignCenter size={13} />}
          {visual.stageLayout === 'panoramic' ? '3D 黑胶' : '全景星廊'}
        </button>

        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 7px', fontSize: 11 }}
          onClick={() => void updateVisualSettings({ lyricOffsetMs: visual.lyricOffsetMs - 200 })}
          title="歌词提前 0.2 秒"
        >
          -0.2s
        </button>
        <span style={{ fontSize: 11, color: 'var(--mh-mist)', minWidth: 36, textAlign: 'center' }}>
          {visual.lyricOffsetMs === 0
            ? '同步'
            : `${visual.lyricOffsetMs > 0 ? '+' : ''}${(visual.lyricOffsetMs / 1000).toFixed(1)}s`}
        </span>
        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 7px', fontSize: 11 }}
          onClick={() => void updateVisualSettings({ lyricOffsetMs: visual.lyricOffsetMs + 200 })}
          title="歌词延后 0.2 秒"
        >
          +0.2s
        </button>

        <button
          className={`mh-btn mh-btn-ghost ${loopA !== null ? 'mh-btn-active' : ''}`}
          style={{ padding: '4px 9px', fontSize: 12 }}
          onClick={toggleAbLoopPoint}
          title="设定 A-B 段落复读"
        >
          <Repeat size={13} />
          {loopA === null ? 'A-B' : loopB === null ? '定 B 点' : '取消 A-B'}
        </button>

        {!lyrics?.lines.length && currentTrack && (
          <button
            className="mh-btn mh-btn-ghost"
            style={{ padding: '4px 9px', fontSize: 12 }}
            disabled={searchingLrc}
            onClick={() => void handleFetchOnlineLyrics()}
          >
            <Search size={13} />
            {searchingLrc ? '检索中…' : '补全歌词'}
          </button>
        )}

        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 9px', fontSize: 12 }}
          onClick={() => setLyricPosterOpen(true)}
          title="生成空间歌词海报卡"
        >
          <ImageIcon size={13} />
          海报卡
        </button>

        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 10px', fontSize: 12, color: '#7ce8ff' }}
          onClick={() => setAiDrawerOpen(true)}
          title="召唤 AI 听歌副驾安排下一首"
        >
          <Sparkles size={13} />
          AI 接歌
        </button>
      </div>
    </div>
  );
};
