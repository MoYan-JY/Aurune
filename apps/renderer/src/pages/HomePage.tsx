import React, { useEffect, useState } from 'react';
import { Play, Sparkles, Waves, Orbit, Flame, Moon, Heart, Clock, Music, Command } from 'lucide-react';
import type { SceneId } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { usePlayerStore } from '../stores/usePlayerStore';

function formatHoursMinutes(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export const HomePage: React.FC = () => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const tracks = usePlayerStore((s) => s.tracks);
  const recentTracks = usePlayerStore((s) => s.recentTracks);
  const listeningSummary = usePlayerStore((s) => s.listeningSummary);
  const visual = usePlayerStore((s) => s.settings.visual);
  const playing = usePlayerStore((s) => s.playing);

  const navigate = usePlayerStore((s) => s.navigate);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const setCommandBarOpen = usePlayerStore((s) => s.setCommandBarOpen);
  const askAiCopilot = usePlayerStore((s) => s.askAiCopilot);

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const clockStr = now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const dateStr = now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });

  const enterListening = async () => {
    if (!currentTrack && tracks.length === 0) {
      navigate('library');
      return;
    }
    navigate('stage');
    if (!playing) await togglePlay();
  };

  const enterScene = async (scene: SceneId) => {
    await updateVisualSettings({ scene });
    await enterListening();
  };

  const homeList = (recentTracks.length > 0 ? recentTracks : tracks).slice(0, 4);
  const favCount = tracks.filter((t) => t.isFavorite).length;

  const sceneCards: Array<{ id: SceneId; name: string; sub: string; bg: string; icon: React.ReactNode }> = [
    {
      id: 'harbor',
      name: '海湾',
      sub: '实景 · 视频',
      bg: 'linear-gradient(145deg, rgba(64,124,146,0.44), rgba(28,58,74,0.48))',
      icon: <Waves size={20} color="#cfeff8" />,
    },
    {
      id: 'startide',
      name: '星潮 3D',
      sub: '星环 · 地形',
      bg: 'linear-gradient(145deg, rgba(96,74,132,0.48), rgba(44,34,68,0.52))',
      icon: <Orbit size={20} color="#e5d5ff" />,
    },
    {
      id: 'silk',
      name: '流光',
      sub: '封面流体',
      bg: 'linear-gradient(145deg, rgba(164,104,72,0.46), rgba(76,42,46,0.50))',
      icon: <Flame size={20} color="#ffd7b0" />,
    },
    {
      id: 'darkroom',
      name: '暗室',
      sub: 'OLED 零耗',
      bg: 'linear-gradient(145deg, rgba(36,44,52,0.68), rgba(12,16,22,0.78))',
      icon: <Moon size={20} color="#c2d1de" />,
    },
  ];

  return (
    <div
      data-testid="home-page"
      style={{
        height: '100%',
        maxWidth: 1240,
        margin: '0 auto',
        padding: '6px 8px 14px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
      }}
    >
      {/* Top Hero + Real-Time Harbor Clock */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', paddingTop: 22 }}>
        <div style={{ maxWidth: 680 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 28, height: 2, background: '#f3ca92', display: 'inline-block' }} />
            <span style={{ color: '#fff0cf', fontSize: 14, letterSpacing: 1.5 }}>继续聆听</span>
          </div>

          <h1
            data-testid="home-hero-title"
            style={{
              margin: '12px 0 6px',
              fontFamily: '"STZhongsong", "Songti SC", Georgia, serif',
              fontSize: 58,
              fontWeight: 500,
              lineHeight: 1.12,
              color: '#fff5e0',
              textShadow: '0 4px 24px rgba(5, 11, 18, 0.55)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {currentTrack?.title || '导入音乐开始聆听'}
          </h1>

          <div style={{ fontSize: 14, color: 'rgba(232, 238, 240, 0.85)', marginBottom: 22 }}>
            {currentTrack
              ? `${currentTrack.artist}  ·  ${currentTrack.album}${currentTrack.audioSpec?.lossless ? `  ·  ${currentTrack.audioSpec.codec} 无损` : ''}`
              : 'MeloHarbor v1.0 · 沉浸式无损听歌港湾'}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button
              data-testid="home-enter-stage-btn"
              className="mh-btn mh-btn-gold"
              style={{ padding: '11px 26px', fontSize: 14, borderRadius: 12 }}
              onClick={() => void enterListening()}
            >
              <Play size={15} fill="#16222b" /> 进入聆听
            </button>

            <button
              className="mh-btn"
              style={{ padding: '10px 16px', fontSize: 13 }}
              onClick={() => setCommandBarOpen(true)}
            >
              <Command size={14} color="#f1c99b" /> Ctrl+K 搜歌 / AI 排歌
            </button>

            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: '10px 14px', fontSize: 13, color: '#f3d4a6' }}
              onClick={() => void askAiCopilot('等这首播完，接一首人声少一点的')}
            >
              <Sparkles size={14} /> “接一首人声少一点的”
            </button>
          </div>
        </div>

        <div style={{ textAlign: 'right', paddingRight: 6 }}>
          <div
            style={{
              fontSize: 42,
              fontWeight: 300,
              letterSpacing: 1.5,
              color: '#f8f0df',
              textShadow: '0 2px 18px rgba(4, 10, 16, 0.6)',
            }}
          >
            {clockStr}
          </div>
          <div style={{ fontSize: 12, color: 'rgba(220, 232, 236, 0.8)', marginTop: 2 }}>{dateStr}</div>
          {listeningSummary && (
            <div
              style={{
                marginTop: 12,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '5px 12px',
                borderRadius: 999,
                background: 'rgba(12, 22, 30, 0.45)',
                border: '1px solid rgba(255, 243, 215, 0.14)',
                fontSize: 11,
                color: '#d4e2e0',
              }}
            >
              <Clock size={12} color="#f1c99b" />
              港湾陪伴 {formatHoursMinutes(listeningSummary.totalListenedMs)}
              {listeningSummary.lateNightPlays > 0 && ` · 深夜 ${listeningSummary.lateNightPlays} 曲`}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Dashboard Cards (MeloGlass 2.0) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1.15fr 1.15fr',
          gap: 16,
          minHeight: 186,
        }}
      >
        {/* Library & Recent Plays Card */}
        <MeloGlass style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 17, fontWeight: 600 }}>我的曲库</span>
              <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                <Music size={12} style={{ verticalAlign: -1, marginRight: 3 }} />
                {tracks.length} 首
              </span>
              {favCount > 0 && (
                <span style={{ fontSize: 12, color: '#f1c99b' }}>
                  <Heart size={11} style={{ verticalAlign: -1, marginRight: 3 }} />
                  {favCount}
                </span>
              )}
            </div>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: '3px 10px', fontSize: 12 }}
              onClick={() => navigate('library')}
            >
              查看全部 ›
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {homeList.map((t) => (
              <button
                key={t.trackId}
                onClick={() =>
                  void playTrackFromList(
                    tracks.map((x) => x.trackId),
                    t.trackId,
                    'manual',
                    true
                  )
                }
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '6px 10px',
                  borderRadius: 8,
                  border: 'none',
                  background:
                    currentTrack?.trackId === t.trackId
                      ? 'rgba(241, 201, 155, 0.16)'
                      : 'transparent',
                  color: '#ede8da',
                  cursor: 'pointer',
                  fontSize: 13,
                  textAlign: 'left',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t.title}
                </span>
                <span style={{ fontSize: 11, color: 'var(--mh-text-muted)', marginLeft: 12 }}>
                  {t.artist}
                </span>
              </button>
            ))}
          </div>
        </MeloGlass>

        {/* 4+1 Immersive Scenes Portal Card */}
        <MeloGlass style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontSize: 17, fontWeight: 600 }}>「4+1」舞台场景</span>
            <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
              当前：{visual.stageLayout === 'panoramic' ? '全景大字' : '黑胶滚动'}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, height: 112 }}>
            {sceneCards.map((sc) => {
              const isSelected = visual.scene === sc.id;
              return (
                <button
                  key={sc.id}
                  data-testid={`home-scene-${sc.id}`}
                  onClick={() => void enterScene(sc.id)}
                  style={{
                    background: sc.bg,
                    border: isSelected
                      ? '1.5px solid rgba(241, 201, 155, 0.72)'
                      : '1px solid rgba(255, 255, 255, 0.12)',
                    borderRadius: 14,
                    color: '#f5efe0',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    transition: 'transform 160ms ease, border-color 160ms ease',
                  }}
                >
                  {sc.icon}
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{sc.name}</span>
                  <span style={{ fontSize: 10, opacity: 0.72 }}>{sc.sub}</span>
                </button>
              );
            })}
          </div>
        </MeloGlass>
      </div>
    </div>
  );
};
