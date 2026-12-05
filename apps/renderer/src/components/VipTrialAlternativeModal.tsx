// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React from 'react';
import { Crown, Disc, Loader2, Play, ShieldCheck, Sparkles, UserCheck, X } from 'lucide-react';
import { MeloGlass } from '../glass/MeloGlass';
import { PlatformLogoBadge } from './PlatformBadge';
import { usePlayerStore } from '../stores/usePlayerStore';

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.round((ms || 0) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

/**
 * VipTrialAlternativeModal (v2.3.0):
 * Shown immediately when a non-VIP account clicks a VIP/paid track that only returns a trial preview
 * or copyright restriction. Concurrently searches local library, Navidrome NAS, user's VIP/authorized
 * platforms, and free licensed full-length versions — each verified playable with one-click Play!
 */
export const VipTrialAlternativeModal: React.FC = () => {
  const prompt = usePlayerStore((s) => s.vipTrialPrompt);
  const closeVipTrialPrompt = usePlayerStore((s) => s.closeVipTrialPrompt);
  const continuePlayingTrialPreview = usePlayerStore((s) => s.continuePlayingTrialPreview);
  const playAlternativeTrack = usePlayerStore((s) => s.playAlternativeTrack);
  const setMePanelOpen = usePlayerStore((s) => s.setMePanelOpen);

  if (!prompt || !prompt.open) return null;

  const { track, sourceProviderName, reason, trialUrl, loading, searchedSources, candidates } = prompt;

  return (
    <div
      data-testid="vip-trial-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 97,
        background: 'rgba(3, 5, 8, 0.74)',
        backdropFilter: 'blur(12px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
      onClick={closeVipTrialPrompt}
    >
      <MeloGlass
        dense
        style={{ width: 'min(580px, 94vw)', maxHeight: '84vh', padding: 22 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Header */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  background: 'rgba(230, 195, 122, 0.16)',
                  border: '1px solid rgba(230, 195, 122, 0.45)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Crown size={18} color="var(--mh-accent)" />
              </div>
              <div>
                <div style={{ fontSize: 16, fontWeight: 600, color: '#fffdf8' }}>
                  当前账号非会员 · 本曲仅支持试听
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--mh-mist)', marginTop: 2 }}>
                  《{track.title}》— {track.artist}（{sourceProviderName}）
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="vip-trial-close-btn"
              className="mh-btn mh-btn-ghost"
              style={{ padding: 5 }}
              onClick={closeVipTrialPrompt}
            >
              <X size={16} />
            </button>
          </div>

          {/* Restriction Explanation Banner */}
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 12,
              background: 'rgba(230, 195, 122, 0.08)',
              border: '1px solid rgba(230, 195, 122, 0.28)',
              fontSize: 12,
              color: 'rgba(248, 243, 232, 0.9)',
              lineHeight: 1.55,
            }}
          >
            {reason || `您当前登录的 ${sourceProviderName} 账号暂无本曲完整会员权限，平台仅提供试听片段。`}
            <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginTop: 4 }}>
              Aurune 已自动为您从本地曲库、私有 NAS 及已登录的会员/正版可播平台检索完整可播版本：
            </div>
          </div>

          {/* Alternative Playable Tracks List */}
          <div
            data-testid="vip-trial-alternatives-list"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              maxHeight: '42vh',
              overflowY: 'auto',
              paddingRight: 2,
            }}
          >
            {loading ? (
              <div
                style={{
                  padding: '24px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 10,
                  color: 'var(--mh-accent-soft)',
                  fontSize: 12.5,
                }}
              >
                <Loader2 size={16} className="mh-spin" />
                正在检索有会员权限或完整正版音源的相近曲目并校验可播性…
              </div>
            ) : candidates.length > 0 ? (
              candidates.map((cand) => (
                <div
                  key={`${cand.providerId}:${cand.track.trackId}`}
                  data-testid={`vip-alt-item-${cand.track.trackId}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'rgba(255, 255, 255, 0.045)',
                    border: cand.isVipSource || cand.providerId === 'local'
                      ? '1px solid rgba(var(--mh-accent-rgb), 0.38)'
                      : '1px solid rgba(255, 255, 255, 0.1)',
                  }}
                >
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 9,
                      background: 'rgba(255, 255, 255, 0.06)',
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      overflow: 'hidden',
                    }}
                  >
                    <Disc size={18} color="var(--mh-accent)" />
                  </div>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: '#fffdf8',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          maxWidth: 210,
                        }}
                      >
                        {cand.track.title}
                      </span>
                      <PlatformLogoBadge source={cand.track.source} size={15} />
                      <span
                        style={{
                          fontSize: 10,
                          padding: '1px 7px',
                          borderRadius: 999,
                          background: cand.isVipSource || cand.providerId === 'local'
                            ? 'rgba(134, 239, 172, 0.16)'
                            : 'rgba(var(--mh-accent-rgb), 0.16)',
                          border: cand.isVipSource || cand.providerId === 'local'
                            ? '1px solid rgba(134, 239, 172, 0.42)'
                            : '1px solid rgba(var(--mh-accent-rgb), 0.38)',
                          color: cand.isVipSource || cand.providerId === 'local' ? '#aef5ca' : 'var(--mh-accent-soft)',
                          fontWeight: 600,
                        }}
                      >
                        {cand.badgeText}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginTop: 2, display: 'flex', gap: 8 }}>
                      <span>{cand.track.artist}</span>
                      {cand.track.durationMs > 0 && <span>· {formatDuration(cand.track.durationMs)}</span>}
                      <span>· 匹配度 {cand.matchScore}%</span>
                    </div>
                    <div style={{ fontSize: 10.5, color: 'rgba(230, 195, 122, 0.78)', marginTop: 2 }}>
                      <ShieldCheck size={10} style={{ display: 'inline', verticalAlign: '-1px', marginRight: 3 }} />
                      {cand.reason}
                    </div>
                  </div>

                  <button
                    type="button"
                    data-testid={`vip-alt-play-${cand.track.trackId}`}
                    className="mh-btn mh-btn-gold"
                    style={{ fontSize: 12, padding: '6px 12px', flexShrink: 0, whiteSpace: 'nowrap' }}
                    onClick={() => void playAlternativeTrack(cand)}
                  >
                    <Play size={12} fill="#000" /> 一键播放
                  </button>
                </div>
              ))
            ) : (
              <div
                style={{
                  padding: '18px 14px',
                  borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.03)',
                  border: '1px dashed rgba(255, 255, 255, 0.14)',
                  textAlign: 'center',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <Sparkles size={18} color="var(--mh-accent)" />
                <div style={{ fontSize: 12.5, color: '#fffdf8' }}>
                  暂未在当前已登录平台或本地曲库找到可完整播放的同曲/相近版权音源
                </div>
                <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                  {searchedSources.length > 0
                    ? `已检索：${searchedSources.join(' / ')}`
                    : '您可以在「我的 → 平台账号」中登录其他拥有会员的平台，或导入本地无损音频。'}
                </div>
                <button
                  type="button"
                  className="mh-btn"
                  style={{ fontSize: 11.5, padding: '5px 12px', marginTop: 2 }}
                  onClick={() => {
                    closeVipTrialPrompt();
                    setMePanelOpen(true);
                  }}
                >
                  <UserCheck size={13} /> 前往管理/登录其他会员平台
                </button>
              </div>
            )}
          </div>

          {/* Footer */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              paddingTop: 6,
              borderTop: '1px solid rgba(255, 255, 255, 0.08)',
            }}
          >
            <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>
              {searchedSources.length > 0 ? `已检索来源：${searchedSources.join(' · ')}` : '仅展示实测拥有完整版权音源的曲目'}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {trialUrl && (
                <button
                  type="button"
                  data-testid="vip-trial-continue-preview-btn"
                  className="mh-btn"
                  style={{ fontSize: 12, padding: '6px 12px' }}
                  onClick={() => void continuePlayingTrialPreview()}
                >
                  继续试听片段
                </button>
              )}
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ fontSize: 12, padding: '6px 12px' }}
                onClick={closeVipTrialPrompt}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      </MeloGlass>
    </div>
  );
};
