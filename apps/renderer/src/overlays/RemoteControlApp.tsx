// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useMemo, useState } from 'react';
import {
  MicOff,
  Monitor,
  Pause,
  Play,
  Send,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
} from 'lucide-react';
import {
  STAGE_MODE_MANIFEST,
  type SoundscapeRecipeId,
  type StageLiveStatePayload,
  type StageRemoteCommand,
} from '@meloharbor/shared';

const RECIPES: Array<{ id: SoundscapeRecipeId; label: string }> = [
  { id: 'rainy_monologue', label: '雨夜独白' },
  { id: 'deep_pomodoro', label: '深度专注番茄' },
  { id: 'harbor_sleep', label: '海港助眠' },
];

/**
 * T3.3 Responsive Mobile Liquid-Glass Remote Control (`#remote`):
 * Pairs with Stage Gateway via 6-digit code -> Bearer token, displays live track/lyrics,
 * controls playback/seek/volume/19 stage modes/soundscape/KTV/wallpaper toggle, and sends
 * natural-language commands straight to AI Copilot 3.0.
 */
export const RemoteControlApp: React.FC = () => {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const port = Number(params.get('port')) || 19735;
  const host = window.location.hostname || '127.0.0.1';
  const baseHttp = `http://${host}:${port}`;

  const [codeInput, setCodeInput] = useState(params.get('code') || '');
  const [token, setToken] = useState(
    () => params.get('token') || window.localStorage.getItem('mh_stage_token') || ''
  );
  const [connected, setConnected] = useState(false);
  const [pairError, setPairError] = useState('');
  const [state, setState] = useState<StageLiveStatePayload | null>(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    document.body.classList.remove('mh-booting');
    const splash = document.getElementById('mh-boot-splash');
    if (splash) splash.remove();
  }, []);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? '' : prev)), 2200);
  };

  const pairWithCode = async (code: string) => {
    setPairError('');
    try {
      const res = await fetch(`${baseHttp}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim() }),
      });
      const json = (await res.json()) as { ok?: boolean; token?: string; error?: string };
      if (res.ok && json.token) {
        setToken(json.token);
        window.localStorage.setItem('mh_stage_token', json.token);
      } else {
        setPairError(json.error || '配对码错误，请核对桌面端 6 位动态码');
      }
    } catch {
      setPairError('无法连接桌面端 Stage 网关');
    }
  };

  useEffect(() => {
    if (!token && params.get('code')) {
      void pairWithCode(params.get('code')!);
    }
  }, []);

  useEffect(() => {
    if (!token) {
      setConnected(false);
      return;
    }
    let disposed = false;
    let ws: WebSocket | null = null;
    let timer: number | null = null;

    const connect = () => {
      if (disposed) return;
      ws = new WebSocket(`ws://${host}:${port}/ws?role=remote&token=${encodeURIComponent(token)}`);
      ws.onopen = () => setConnected(true);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === 'state' && msg.payload) {
            setState(msg.payload as StageLiveStatePayload);
          }
        } catch {
          // ignore
        }
      };
      ws.onclose = (ev) => {
        setConnected(false);
        if (ev.code === 4401) {
          setToken('');
          window.localStorage.removeItem('mh_stage_token');
          setPairError('配对码已轮换，请重新扫码或输入新配对码');
        } else if (!disposed) {
          timer = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      if (timer != null) window.clearTimeout(timer);
      ws?.close();
    };
  }, [host, port, token]);

  const sendCommand = async (cmd: StageRemoteCommand, tip?: string) => {
    if (!token) return;
    try {
      const res = await fetch(`${baseHttp}/api/command`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(cmd),
      });
      if (res.status === 401) {
        setToken('');
        window.localStorage.removeItem('mh_stage_token');
        setConnected(false);
        return;
      }
      if (res.ok) flashNotice(tip || '指令已送达桌面端');
    } catch {
      flashNotice('发送失败，请检查局域网连接');
    }
  };

  return (
    <div
      data-testid="remote-control-app"
      style={{
        minHeight: '100vh',
        background: 'radial-gradient(circle at 50% 0%, #241c11 0%, #0b0a08 55%, #030304 100%)',
        color: '#fffdf8',
        padding: '18px 16px 36px',
      }}
    >
      <div style={{ maxWidth: 460, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 13, fontWeight: 600, letterSpacing: '0.12em', color: '#e6c37a' }}>
            MELOHARBOR 手机遥控
          </span>
          <span
            style={{
              fontSize: 11,
              padding: '3px 10px',
              borderRadius: 999,
              background: connected ? 'rgba(142,240,184,0.15)' : 'rgba(230,195,122,0.16)',
              color: connected ? '#8ef0b8' : '#f6dca0',
            }}
          >
            {connected ? '已安全连接' : '待配对'}
          </span>
        </div>

        {!token ? (
          <div
            style={{
              padding: 18,
              borderRadius: 20,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid rgba(255,255,255,0.14)',
              backdropFilter: 'blur(22px)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 600 }}>输入桌面端 6 位动态配对码</div>
            <input
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              maxLength={6}
              inputMode="numeric"
              placeholder="例如 482910"
              style={{
                background: 'rgba(0,0,0,0.45)',
                color: '#fff',
                border: '1px solid rgba(255,255,255,0.2)',
                borderRadius: 12,
                padding: '10px 12px',
                fontSize: 16,
                letterSpacing: '0.2em',
              }}
            />
            <button className="mh-btn mh-btn-gold" onClick={() => void pairWithCode(codeInput)}>
              安全配对
            </button>
            {pairError && <div style={{ fontSize: 12, color: '#ff9e9e' }}>{pairError}</div>}
          </div>
        ) : (
          <>
            <div
              style={{
                padding: 16,
                borderRadius: 20,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.14)',
                backdropFilter: 'blur(22px)',
              }}
            >
              <div style={{ fontSize: 20, fontWeight: 700 }}>{state?.title || '等待播放'}</div>
              <div style={{ fontSize: 13, color: 'rgba(240,234,224,0.68)', marginTop: 2 }}>
                {state?.artist || '音栈 MeloHarbor'}
              </div>
              <div
                style={{
                  marginTop: 12,
                  padding: 12,
                  borderRadius: 14,
                  background: 'rgba(0,0,0,0.34)',
                  textAlign: 'center',
                  fontSize: 15,
                  minHeight: 52,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {state?.lyricText || '♪'}
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(1, state?.durationSec || 100)}
                value={Math.min(state?.durationSec || 100, state?.positionSec || 0)}
                onChange={(e) =>
                  void sendCommand({ type: 'playback:seek', positionSec: Number(e.target.value) })
                }
                style={{ width: '100%', accentColor: '#e6c37a', marginTop: 12 }}
              />
              <div style={{ display: 'flex', justifyContent: 'center', gap: 14, marginTop: 12 }}>
                <button className="mh-btn" onClick={() => void sendCommand({ type: 'playback:prev' })}>
                  <SkipBack size={16} />
                </button>
                <button
                  className="mh-btn mh-btn-gold"
                  style={{ minWidth: 96 }}
                  onClick={() => void sendCommand({ type: 'playback:toggle' })}
                >
                  {state?.playing ? <Pause size={16} /> : <Play size={16} />}
                  {state?.playing ? '暂停' : '播放'}
                </button>
                <button className="mh-btn" onClick={() => void sendCommand({ type: 'playback:next' })}>
                  <SkipForward size={16} />
                </button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14 }}>
                <Volume2 size={15} color="#e6c37a" />
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round((state?.volume ?? 0.8) * 100)}
                  onChange={(e) =>
                    void sendCommand({ type: 'audio:volume', volume: Number(e.target.value) / 100 })
                  }
                  style={{ flex: 1, accentColor: '#e6c37a' }}
                />
                <span style={{ fontSize: 12, minWidth: 36, textAlign: 'right' }}>
                  {Math.round((state?.volume ?? 0.8) * 100)}%
                </span>
              </div>
            </div>

            {/* AI Copilot 3.0 Direct Natural Language Prompt */}
            <div
              style={{
                padding: 14,
                borderRadius: 18,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.14)',
              }}
            >
              <div style={{ fontSize: 12, color: '#e6c37a', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={13} /> AI 听歌副驾 3.0 · 排歌与全环境控场
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="切到雨窗模式，来 3 首深夜慢歌…"
                  style={{
                    flex: 1,
                    background: 'rgba(0,0,0,0.45)',
                    color: '#fff',
                    border: '1px solid rgba(255,255,255,0.18)',
                    borderRadius: 12,
                    padding: '8px 12px',
                    fontSize: 13,
                  }}
                />
                <button
                  className="mh-btn mh-btn-gold"
                  onClick={() => {
                    const txt = aiPrompt.trim();
                    if (!txt) return;
                    void sendCommand({ type: 'ai:prompt', prompt: txt }, '已交由 AI 副驾 3.0 执行');
                    setAiPrompt('');
                  }}
                >
                  <Send size={14} />
                </button>
              </div>
            </div>

            {/* Quick Toggles & Soundscape */}
            <div
              style={{
                padding: 14,
                borderRadius: 18,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.14)',
              }}
            >
              <div style={{ fontSize: 12, color: 'rgba(240,234,224,0.68)', marginBottom: 8 }}>
                快捷控场 · 港湾声景
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                <button
                  className={`mh-btn ${state?.ktvActive ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                  style={{ fontSize: 12, padding: '6px 10px' }}
                  onClick={() => void sendCommand({ type: 'stem:toggleKtv' })}
                >
                  <MicOff size={12} /> KTV 消人声
                </button>
                <button
                  className={`mh-btn ${state?.wallpaperActive ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                  style={{ fontSize: 12, padding: '6px 10px' }}
                  onClick={() => void sendCommand({ type: 'wallpaper:toggle' })}
                >
                  <Monitor size={12} /> 动态歌词壁纸
                </button>
                {RECIPES.map((r) => (
                  <button
                    key={r.id}
                    className={`mh-btn ${state?.activeRecipe === r.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                    style={{ fontSize: 12, padding: '6px 10px' }}
                    onClick={() => void sendCommand({ type: 'soundscape:applyRecipe', recipe: r.id })}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 19 Stage Modes */}
            <div
              style={{
                padding: 14,
                borderRadius: 18,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.14)',
              }}
            >
              <div style={{ fontSize: 12, color: 'rgba(240,234,224,0.68)', marginBottom: 8 }}>
                19 套 3D / 词境舞台模式
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                {STAGE_MODE_MANIFEST.map((m) => (
                  <button
                    key={m.id}
                    className={`mh-btn ${state?.stageMode === m.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                    style={{ fontSize: 11, padding: '5px 10px', borderRadius: 999 }}
                    onClick={() => void sendCommand({ type: 'stage:setMode', stageMode: m.id })}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            </div>

            {notice && (
              <div style={{ textAlign: 'center', fontSize: 12, color: '#8ef0b8' }}>{notice}</div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
