// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  isBackgroundLayerId,
  isBuiltinStageModeId,
  isLyricLayerId,
  type BackgroundLayerId,
  type LyricLayerId,
  type ParsedLyrics,
  type StageLiveStatePayload,
  type StartidePreset,
} from '@meloharbor/shared';
import { PlaybackClock } from '../audio/playbackClock';
import { StageHostCanvas } from '../stage/StageHostCanvas';

/**
 * T3.3 OBS Transparent Live Stage Overlay (`#obs-stage`):
 * - Pure transparent background reusing Sprint 1's `StageHostCanvas`
 * - URL parameters: `?mode=rain_pane&transparent=1&card=1&port=19735&token=...`
 * - Connects to `core-service` Stage Gateway WebSocket (`/ws?role=obs`) for real-time lyric sync.
 */
export const ObsStageApp: React.FC = () => {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const forcedModeRaw = params.get('mode') || '';
  const forcedMode: StartidePreset | null = isBuiltinStageModeId(forcedModeRaw)
    ? forcedModeRaw
    : null;
  const forcedBgRaw = params.get('bg') || '';
  const forcedLyricRaw = params.get('lyric') || '';
  const forcedBg: BackgroundLayerId | null = isBackgroundLayerId(forcedBgRaw) ? forcedBgRaw : null;
  const forcedLyric: LyricLayerId | null = isLyricLayerId(forcedLyricRaw) ? forcedLyricRaw : null;
  const useLayered = Boolean(forcedBg || forcedLyric);
  const transparent = params.get('transparent') !== '0';
  const showCard = params.get('card') !== '0';
  const port = Number(params.get('port')) || 19735;
  const token = params.get('token') || '';

  const [state, setState] = useState<StageLiveStatePayload | null>(null);
  const obsClockRef = useRef<PlaybackClock>(new PlaybackClock());

  useEffect(() => {
    document.documentElement.style.background = transparent ? 'transparent' : '#050507';
    document.body.style.background = transparent ? 'transparent' : '#050507';
    document.body.classList.remove('mh-booting');
    const splash = document.getElementById('mh-boot-splash');
    if (splash) splash.remove();

    let closed = false;
    let ws: WebSocket | null = null;
    let timer: number | null = null;

    const connect = () => {
      if (closed) return;
      const qs = new URLSearchParams({ role: 'obs' });
      if (token) qs.set('token', token);
      const host = window.location.hostname || '127.0.0.1';
      ws = new WebSocket(`ws://${host}:${port}/ws?${qs.toString()}`);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === 'state' && msg.payload) {
            const payload = msg.payload as StageLiveStatePayload;
            obsClockRef.current.update(payload.positionSec, payload.durationSec, payload.playing);
            setState(payload);
          }
        } catch {
          // ignore malformed payload
        }
      };
      ws.onclose = () => {
        if (!closed) {
          timer = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (timer != null) window.clearTimeout(timer);
      ws?.close();
    };
  }, [port, token, transparent]);

  const overrideLyrics: ParsedLyrics | null = useMemo(() => {
    if (!state?.lyricText) return null;
    const posMs = Math.max(0, Math.round(state.positionSec * 1000));
    const lines: ParsedLyrics['lines'] = [
      {
        startMs: Math.max(0, posMs - 200),
        endMs: posMs + 4000,
        text: state.lyricText,
        translation: state.translationText || undefined,
        isChorus: state.isChorusActive,
      },
    ];
    if (state.nextLyricText) {
      lines.push({
        startMs: posMs + 4200,
        endMs: posMs + 8200,
        text: state.nextLyricText,
      });
    }
    return { format: 'lrc', offsetMs: 0, lines };
  }, [state?.lyricText, state?.nextLyricText, state?.translationText, state?.isChorusActive, state?.positionSec]);

  const activeMode: StartidePreset = forcedMode ?? state?.stageMode ?? 'minimal_still';

  return (
    <div
      data-testid="obs-stage-overlay"
      style={{
        position: 'relative',
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        background: transparent
          ? 'transparent'
          : 'radial-gradient(circle at 50% 45%, #19150d 0%, #070605 62%, #020203 100%)',
      }}
    >
      <StageHostCanvas
        surface="obs"
        modeId={activeMode}
        stageArchitecture={useLayered ? 'layered_mix' : 'preset'}
        backgroundLayerId={forcedBg || 'bg_starfield_void'}
        lyricLayerId={forcedLyric || 'lyric_diorama_ribbon'}
        active={true}
        showLyrics={true}
        particlesEnabled={!transparent}
        transparentBg={transparent}
        motion={0.75}
        qualityTier="balanced"
        coverImageUrl={state?.coverUrl ?? ''}
        themeAccent={state?.themeAccent || '#e6c37a'}
        clock={obsClockRef.current}
        chorusActive={Boolean(state?.isChorusActive)}
        overrideLyrics={overrideLyrics}
        overrideTrack={
          state
            ? { title: state.title, artist: state.artist, album: state.album }
            : { title: '音栈 MeloHarbor', artist: 'OBS 透明舞台源' }
        }
      />

      {showCard && (
        <div
          style={{
            position: 'absolute',
            left: 24,
            top: 20,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 14px',
            borderRadius: 999,
            background: 'rgba(12, 11, 9, 0.58)',
            border: '1px solid rgba(230, 195, 122, 0.36)',
            backdropFilter: 'blur(16px)',
            color: '#fffdf8',
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: state?.themeAccent || '#e6c37a',
              boxShadow: `0 0 10px ${state?.themeAccent || '#e6c37a'}`,
            }}
          />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{state?.title || '音栈 MeloHarbor'}</div>
            <div style={{ fontSize: 11, color: 'rgba(240,234,224,0.72)' }}>
              {state?.artist || '等待桌面端播放…'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
