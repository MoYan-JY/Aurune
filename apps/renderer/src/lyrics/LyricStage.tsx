import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Disc3, AlignCenter, Image as ImageIcon, Repeat, Sparkles, Search } from 'lucide-react';
import type { LyricLine } from '@meloharbor/shared';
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

export const LyricStage: React.FC<{ chromeVisible: boolean }> = ({ chromeVisible }) => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const builtinAssets = usePlayerStore((s) => s.builtinAssets);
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
  const activeLineRef = useRef<HTMLButtonElement | null>(null);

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

  useEffect(() => {
    if (visual.stageLayout === 'vinyl' && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIdx, visual.stageLayout]);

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
  const nextLine = activeIdx + 1 >= 0 && lyrics && activeIdx + 1 < lyrics.lines.length
    ? lyrics.lines[activeIdx + 1]
    : null;

  return (
    <div
      data-testid="lyric-stage"
      data-layout={visual.stageLayout}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 44px',
      }}
    >
      {/* Layout 1: Panoramic Centered Grand Typography */}
      {visual.stageLayout === 'panoramic' && (
        <div
          style={{
            maxWidth: 1120,
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
          }}
        >
          {activeLine && visual.showRomaji && activeLine.romaji && (
            <div className="mh-lyric-sub" style={{ fontSize: 15, letterSpacing: 0.6, opacity: 0.8 }}>
              {activeLine.romaji}
            </div>
          )}

          <div
            data-testid="stage-active-lyric"
            className="mh-lyric-core"
            style={{
              fontSize: visual.lyricSize,
              lineHeight: 1.32,
              fontWeight: 500,
              letterSpacing: 1.2,
              wordBreak: 'break-word',
            }}
          >
            {activeLine
              ? renderWordHighlightedLine(activeLine, effectiveMs)
              : currentTrack?.title || '选择一首歌，进入音栈舞台'}
          </div>

          {activeLine && visual.showTranslation && activeLine.translation && (
            <div className="mh-lyric-sub" style={{ fontSize: Math.max(15, visual.lyricSize * 0.36) }}>
              {activeLine.translation}
            </div>
          )}

          {visual.showNextLine && (
            <div
              data-testid="stage-next-lyric"
              className="mh-lyric-sub"
              style={{
                fontSize: Math.max(15, Math.min(22, visual.lyricSize * 0.33)),
                opacity: 0.72,
                marginTop: 6,
                minHeight: 26,
              }}
            >
              {nextLine
                ? nextLine.text
                : !lyrics?.lines.length && currentTrack
                  ? `${currentTrack.artist}  ·  ${currentTrack.album}`
                  : ''}
            </div>
          )}
        </div>
      )}

      {/* Layout 2: Floating Matte Vinyl + Interactive Scrolling Lyrics */}
      {visual.stageLayout === 'vinyl' && (
        <div
          style={{
            width: '100%',
            maxWidth: 1120,
            height: '76%',
            display: 'grid',
            gridTemplateColumns: 'minmax(260px, 360px) 1fr',
            gap: 48,
            alignItems: 'center',
          }}
        >
          {/* Floating Vinyl Disc + Track Spec */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 22 }}>
            <div
              className={`mh-vinyl-disc ${playing ? '' : 'paused'}`}
              style={{
                width: 280,
                height: 280,
                borderRadius: '50%',
                padding: 26,
                background:
                  'radial-gradient(circle at 50% 50%, #1c242b 0%, #0c1116 48%, #1a2128 52%, #090d11 72%, #1d252c 100%)',
                boxShadow:
                  '0 24px 60px rgba(0,0,0,0.62), inset 0 0 0 2px rgba(241,201,155,0.22)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <div
                style={{
                  width: 176,
                  height: 176,
                  borderRadius: '50%',
                  overflow: 'hidden',
                  border: '3px solid rgba(241, 201, 155, 0.35)',
                  position: 'relative',
                }}
              >
                <img
                  src={currentCoverUrl || builtinAssets.harborImage}
                  alt=""
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
                <div
                  style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    width: 22,
                    height: 22,
                    transform: 'translate(-50%, -50%)',
                    borderRadius: '50%',
                    background: '#0d151c',
                    border: '2px solid rgba(241, 201, 155, 0.5)',
                  }}
                />
              </div>
            </div>

            <div style={{ textAlign: 'center' }}>
              <div className="mh-lyric-core" style={{ fontSize: 26 }}>
                {currentTrack?.title || '暂无播放曲目'}
              </div>
              <div className="mh-lyric-sub" style={{ fontSize: 13, marginTop: 6, opacity: 0.82 }}>
                {currentTrack
                  ? `${currentTrack.artist} · ${currentTrack.album}`
                  : 'MeloHarbor'}
              </div>
              {currentTrack?.audioSpec?.codec && (
                <div
                  style={{
                    display: 'inline-block',
                    marginTop: 10,
                    padding: '3px 10px',
                    borderRadius: 999,
                    fontSize: 11,
                    background: currentTrack.audioSpec.lossless
                      ? 'rgba(241, 201, 155, 0.18)'
                      : 'rgba(255,255,255,0.08)',
                    border: '1px solid rgba(241, 201, 155, 0.35)',
                    color: '#f5d9b2',
                  }}
                >
                  {currentTrack.audioSpec.codec}
                  {currentTrack.audioSpec.bitDepth ? ` ${currentTrack.audioSpec.bitDepth}bit` : ''}
                  {currentTrack.audioSpec.sampleRate
                    ? ` / ${(currentTrack.audioSpec.sampleRate / 1000).toFixed(1)}kHz`
                    : ''}
                </div>
              )}
            </div>
          </div>

          {/* Interactive Scrolling Lyrics Column */}
          <div
            style={{
              height: '100%',
              overflowY: 'auto',
              padding: '32% 16px',
              maskImage: 'linear-gradient(transparent 0%, #000 18%, #000 82%, transparent 100%)',
              WebkitMaskImage: 'linear-gradient(transparent 0%, #000 18%, #000 82%, transparent 100%)',
            }}
          >
            {lyrics && lyrics.lines.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {lyrics.lines.map((line, i) => {
                  const isActive = i === activeIdx;
                  return (
                    <button
                      key={`${line.startMs}_${i}`}
                      ref={isActive ? activeLineRef : null}
                      onClick={() => seekTo(Math.max(0, (line.startMs + offsetTotalMs) / 1000))}
                      style={{
                        textAlign: 'left',
                        background: 'transparent',
                        border: 'none',
                        cursor: 'pointer',
                        padding: '4px 0',
                        opacity: isActive ? 1 : 0.48,
                        transform: isActive ? 'scale(1.03)' : 'scale(1)',
                        transformOrigin: 'left center',
                        transition: 'all 260ms cubic-bezier(0.22, 1, 0.36, 1)',
                      }}
                    >
                      {visual.showRomaji && line.romaji && (
                        <div className="mh-lyric-sub" style={{ fontSize: 12, marginBottom: 2 }}>
                          {line.romaji}
                        </div>
                      )}
                      <div
                        className="mh-lyric-core"
                        style={{
                          fontSize: isActive ? Math.min(34, visual.lyricSize * 0.62) : 20,
                        }}
                      >
                        {isActive ? renderWordHighlightedLine(line, effectiveMs) : line.text}
                      </div>
                      {visual.showTranslation && line.translation && (
                        <div className="mh-lyric-sub" style={{ fontSize: 14, marginTop: 4 }}>
                          {line.translation}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div style={{ textAlign: 'left', paddingTop: 40 }}>
                <div className="mh-lyric-sub" style={{ fontSize: 17 }}>
                  纯器乐或暂未找到同步歌词
                </div>
                {currentTrack && (
                  <button
                    className="mh-btn"
                    style={{ marginTop: 14 }}
                    disabled={searchingLrc}
                    onClick={() => void handleFetchOnlineLyrics()}
                  >
                    <Search size={14} />
                    {searchingLrc ? '正在联网检索 .lrc…' : '在线补全并保存 .lrc'}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Subtle Stage Micro-Toolbar (fades cleanly after 3s idle!) */}
      <div
        className={`mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
        style={{
          position: 'absolute',
          bottom: 18,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 12px',
          borderRadius: 999,
          background: 'rgba(12, 22, 30, 0.56)',
          backdropFilter: 'blur(16px)',
          border: '1px solid rgba(255, 243, 215, 0.16)',
        }}
      >
        <button
          className={`mh-btn mh-btn-ghost ${visual.stageLayout === 'panoramic' ? 'mh-btn-active' : ''}`}
          style={{ padding: '4px 10px', fontSize: 12 }}
          onClick={() =>
            void updateVisualSettings({
              stageLayout: visual.stageLayout === 'panoramic' ? 'vinyl' : 'panoramic',
            })
          }
          title="切换全景大字 / 黑胶滚动版式"
        >
          {visual.stageLayout === 'panoramic' ? <Disc3 size={14} /> : <AlignCenter size={14} />}
          {visual.stageLayout === 'panoramic' ? '黑胶版式' : '全景大字'}
        </button>

        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 8px', fontSize: 12 }}
          onClick={() => void updateVisualSettings({ lyricOffsetMs: visual.lyricOffsetMs - 200 })}
          title="歌词提前 0.2 秒"
        >
          -0.2s
        </button>
        <span style={{ fontSize: 11, color: 'var(--mh-mist)', minWidth: 44, textAlign: 'center' }}>
          {visual.lyricOffsetMs === 0
            ? '同步'
            : `${visual.lyricOffsetMs > 0 ? '+' : ''}${(visual.lyricOffsetMs / 1000).toFixed(1)}s`}
        </span>
        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 8px', fontSize: 12 }}
          onClick={() => void updateVisualSettings({ lyricOffsetMs: visual.lyricOffsetMs + 200 })}
          title="歌词延后 0.2 秒"
        >
          +0.2s
        </button>

        <button
          className={`mh-btn mh-btn-ghost ${loopA !== null ? 'mh-btn-active' : ''}`}
          style={{ padding: '4px 10px', fontSize: 12 }}
          onClick={toggleAbLoopPoint}
          title="设定 A-B 段落复读"
        >
          <Repeat size={13} />
          {loopA === null ? 'A-B 复读' : loopB === null ? '定 B 点' : '取消 A-B'}
        </button>

        {!lyrics?.lines.length && currentTrack && (
          <button
            className="mh-btn mh-btn-ghost"
            style={{ padding: '4px 10px', fontSize: 12 }}
            disabled={searchingLrc}
            onClick={() => void handleFetchOnlineLyrics()}
          >
            <Search size={13} />
            {searchingLrc ? '检索中…' : '补全歌词'}
          </button>
        )}

        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 10px', fontSize: 12 }}
          onClick={() => setLyricPosterOpen(true)}
          title="生成融合当前海湾画面的歌词海报卡"
        >
          <ImageIcon size={13} />
          海报卡
        </button>

        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 10px', fontSize: 12, color: '#f1c99b' }}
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
