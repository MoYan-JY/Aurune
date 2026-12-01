import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command, Flame, Moon, Music, Orbit, Search, Sparkles, Waves, Monitor, Activity } from 'lucide-react';
import { pinyin } from 'pinyin-pro';
import { MeloGlass } from '../glass/MeloGlass';
import { usePlayerStore } from '../stores/usePlayerStore';

export const CommandBar: React.FC = () => {
  const open = usePlayerStore((s) => s.commandBarOpen);
  const setOpen = usePlayerStore((s) => s.setCommandBarOpen);
  const tracks = usePlayerStore((s) => s.tracks);

  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const navigate = usePlayerStore((s) => s.navigate);
  const askAiCopilot = usePlayerStore((s) => s.askAiCopilot);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const toggleDesktopLyrics = usePlayerStore((s) => s.toggleDesktopLyrics);
  const toggleMiniCapsule = usePlayerStore((s) => s.toggleMiniCapsule);
  const setPerfHudOpen = usePlayerStore((s) => s.setPerfHudOpen);
  const perfHudOpen = usePlayerStore((s) => s.perfHudOpen);

  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const matchingTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tracks.slice(0, 5);
    return tracks
      .filter((t) => {
        const hay = `${t.title} ${t.artist} ${t.album}`.toLowerCase();
        if (hay.includes(q)) return true;
        if (/[\u4e00-\u9fff]/.test(hay)) {
          try {
            return (
              pinyin(hay, { pattern: 'first', toneType: 'none', type: 'array' })
                .join('')
                .toLowerCase()
                .includes(q) ||
              pinyin(hay, { toneType: 'none', type: 'array' }).join('').toLowerCase().includes(q)
            );
          } catch {
            return false;
          }
        }
        return false;
      })
      .slice(0, 6);
  }, [query, tracks]);

  const quickActions = useMemo(
    () => [
      {
        id: 'scene-harbor',
        label: '切换到「自选媒体」实景/视频舞台',
        icon: <Waves size={14} color="#e5e5ea" />,
        run: async () => {
          await updateVisualSettings({ scene: 'harbor' });
          navigate('stage');
        },
      },
      {
        id: 'scene-startide',
        label: '切换到「3D 粒子」静谧星域舞台',
        icon: <Orbit size={14} color="#ffffff" />,
        run: async () => {
          await updateVisualSettings({ scene: 'startide' });
          navigate('stage');
        },
      },
      {
        id: 'scene-silk',
        label: '切换到「流光」封面流体舞台',
        icon: <Flame size={14} color="#e5e5ea" />,
        run: async () => {
          await updateVisualSettings({ scene: 'silk' });
          navigate('stage');
        },
      },
      {
        id: 'scene-darkroom',
        label: '切换到「暗室」OLED 极简零耗舞台',
        icon: <Moon size={14} color="#d1d1d6" />,
        run: async () => {
          await updateVisualSettings({ scene: 'darkroom' });
          navigate('stage');
        },
      },
      {
        id: 'sleep-30',
        label: '开启睡眠定时：30 分钟后 10 秒渐弱暂停',
        icon: <Moon size={14} color="#e5e5ea" />,
        run: () => setSleepTimer('minutes', 30),
      },
      {
        id: 'overlay-lyrics',
        label: '开关独立桌面悬浮歌词窗',
        icon: <Monitor size={14} color="#e5e5ea" />,
        run: () => toggleDesktopLyrics(),
      },
      {
        id: 'overlay-mini',
        label: '开关迷你悬浮胶囊窗',
        icon: <Monitor size={14} color="#e5e5ea" />,
        run: () => toggleMiniCapsule(),
      },
      {
        id: 'perf-hud',
        label: '开关实时性能诊断浮层 (Ctrl+Shift+P)',
        icon: <Activity size={14} color="#e5e5ea" />,
        run: () => setPerfHudOpen(!perfHudOpen),
      },
    ],
    [updateVisualSettings, navigate, setSleepTimer, toggleDesktopLyrics, toggleMiniCapsule, setPerfHudOpen, perfHudOpen]
  );

  const filteredActions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return quickActions.slice(0, 5);
    return quickActions.filter((a) => a.label.toLowerCase().includes(q));
  }, [query, quickActions]);

  if (!open) return null;

  const looksLikeAiRequest =
    query.trim().length >= 3 &&
    /接|排|下一首|人声|纯音乐|器乐|安静|过渡|半小时|推荐|来一首|助眠|提神|calm|vocal|instrumental/.test(
      query.toLowerCase()
    );

  return (
    <div
      data-testid="command-bar-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 95,
        background: 'rgba(0, 0, 0, 0.52)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: '11vh',
      }}
      onClick={() => setOpen(false)}
    >
      <MeloGlass
        dense
        data-testid="command-bar"
        style={{ width: 620, maxWidth: '92vw', padding: 16 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottom: '1px solid rgba(255,255,255,0.12)' }}>
          <Command size={16} color="#ffffff" />
          <input
            ref={inputRef}
            data-testid="command-bar-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (looksLikeAiRequest || matchingTracks.length === 0) {
                  if (query.trim()) void askAiCopilot(query.trim());
                } else if (matchingTracks[0]) {
                  void playTrackFromList(
                    tracks.map((t) => t.trackId),
                    matchingTracks[0].trackId,
                    'manual',
                    true
                  );
                  setOpen(false);
                }
              }
            }}
            placeholder="搜歌 / 切场景 / 睡眠定时 / 或直接对 AI 说：等这首播完，接一首人声少一点的…"
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              color: '#ffffff',
              fontSize: 15,
              outline: 'none',
            }}
          />
          <span style={{ fontSize: 11, color: 'var(--mh-mist)', opacity: 0.7 }}>ESC 关闭</span>
        </div>

        <div style={{ maxHeight: 420, overflowY: 'auto', marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {/* Direct AI Copilot Action */}
          {query.trim().length > 0 && (
            <button
              data-testid="command-bar-ai-run"
              className="mh-btn mh-btn-active"
              style={{ justifyContent: 'flex-start', padding: '10px 12px', textAlign: 'left' }}
              onClick={() => void askAiCopilot(query.trim())}
            >
              <Sparkles size={15} color="#ffffff" />
              <span>交给 AI 听歌副驾 2.0：「{query.trim()}」</span>
            </button>
          )}

          {/* Matching Tracks */}
          {matchingTracks.length > 0 && (
            <div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)', padding: '4px 6px' }}>
                <Search size={11} style={{ verticalAlign: -1, marginRight: 4 }} />
                曲库直达
              </div>
              {matchingTracks.map((t) => (
                <button
                  key={t.trackId}
                  className="mh-btn mh-btn-ghost"
                  style={{ width: '100%', justifyContent: 'space-between', padding: '8px 10px' }}
                  onClick={() => {
                    void playTrackFromList(
                      tracks.map((x) => x.trackId),
                      t.trackId,
                      'manual',
                      true
                    );
                    setOpen(false);
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Music size={13} color="#e5e5ea" />
                    <span>{t.title}</span>
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--mh-text-muted)' }}>
                    {t.artist} · {t.audioSpec.codec}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Quick Controls */}
          {filteredActions.length > 0 && (
            <div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)', padding: '4px 6px' }}>快捷控场</div>
              {filteredActions.map((act) => (
                <button
                  key={act.id}
                  className="mh-btn mh-btn-ghost"
                  style={{ width: '100%', justifyContent: 'flex-start', padding: '8px 10px' }}
                  onClick={() => {
                    void act.run();
                    setOpen(false);
                  }}
                >
                  {act.icon}
                  <span>{act.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </MeloGlass>
    </div>
  );
};
