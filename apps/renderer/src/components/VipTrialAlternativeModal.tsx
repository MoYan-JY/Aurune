// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, Crown, Disc, Loader2, Play, ShieldCheck, SkipForward, Sparkles, UserCheck, X } from 'lucide-react';
import { MeloGlass } from '../glass/MeloGlass';
import { PlatformLogoBadge } from './PlatformBadge';
import { useRetainedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.round((ms || 0) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

/**
 * VipTrialAlternativeModal (v2.3.0 / v3.3.4):
 * Shown immediately when the external cross-source Mod takes over a VIP/trial, no-copyright,
 * no-source, or stream-failed track. Concurrently searches local library, Navidrome NAS, user's
 * VIP/authorized platforms, and free licensed full-length versions — each verified playable!
 * - When a high-similarity candidate (>= 95% by default) is found, runs a 5-second no-operation
 *   countdown and automatically plays the highest-similarity candidate unless the user interacts.
 * - When no >= 95% candidate is found, runs a 5-second no-operation countdown and automatically
 *   closes this modal and plays the next track unless the user interacts.
 */
export const VipTrialAlternativeModal: React.FC = () => {
  const livePrompt = usePlayerStore((s) => s.vipTrialPrompt);
  const isOpen = Boolean(livePrompt?.open);
  const { value: prompt, isExiting } = useRetainedPresence(isOpen ? livePrompt : null);
  const pendingAutoSkip = usePlayerStore((s) => s.pendingAutoSkip);
  const closeVipTrialPrompt = usePlayerStore((s) => s.closeVipTrialPrompt);
  const suspendVipAlternativeAutoPlayTimer = usePlayerStore((s) => s.suspendVipAlternativeAutoPlayTimer);
  const cancelVipAlternativeAutoPlay = usePlayerStore((s) => s.cancelVipAlternativeAutoPlay);
  const continuePlayingTrialPreview = usePlayerStore((s) => s.continuePlayingTrialPreview);
  const playAlternativeTrack = usePlayerStore((s) => s.playAlternativeTrack);
  const suspendPendingAutoSkipTimer = usePlayerStore((s) => s.suspendPendingAutoSkipTimer);
  const cancelAutoSkip = usePlayerStore((s) => s.cancelAutoSkip);
  const skipNowFromAutoSkip = usePlayerStore((s) => s.skipNowFromAutoSkip);
  const setMePanelOpen = usePlayerStore((s) => s.setMePanelOpen);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const countdownStartedAtRef = useRef<number>(0);
  const pointerOriginRef = useRef<{ x: number; y: number } | null>(null);
  const pendingButtonPointerCleanupRef = useRef<(() => void) | null>(null);

  const autoPlay = prompt?.autoPlay ?? null;
  const showAutoPlayBar = Boolean(prompt?.open && autoPlay);
  const showAutoSkipBar = Boolean(
    prompt?.open &&
      !showAutoPlayBar &&
      pendingAutoSkip &&
      (!pendingAutoSkip.trackId || pendingAutoSkip.trackId === prompt.track.trackId)
  );
  const hasActiveCountdown = isOpen && (showAutoPlayBar || showAutoSkipBar);

  useEffect(() => {
    return () => {
      pendingButtonPointerCleanupRef.current?.();
      pendingButtonPointerCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!hasActiveCountdown) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 150);
    return () => window.clearInterval(id);
  }, [hasActiveCountdown]);

  const cancelActiveCountdownByInteraction = useCallback(() => {
    if (showAutoPlayBar) {
      cancelVipAlternativeAutoPlay('user_interaction');
    } else if (showAutoSkipBar) {
      cancelAutoSkip('user_interaction');
    }
  }, [showAutoPlayBar, showAutoSkipBar, cancelVipAlternativeAutoPlay, cancelAutoSkip]);

  useEffect(() => {
    if (!hasActiveCountdown) {
      countdownStartedAtRef.current = 0;
      pointerOriginRef.current = null;
      return;
    }
    countdownStartedAtRef.current = Date.now();
    pointerOriginRef.current = null;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
      if (e.key === 'Escape') return; // Escape is handled globally to close the modal cleanly
      cancelActiveCountdownByInteraction();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [hasActiveCountdown, showAutoPlayBar, showAutoSkipBar, cancelActiveCountdownByInteraction]);

  const handleModalUserInteraction = useCallback(() => {
    if (!hasActiveCountdown) return;
    cancelActiveCountdownByInteraction();
  }, [hasActiveCountdown, cancelActiveCountdownByInteraction]);

  const handleModalPointerDownCapture = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!hasActiveCountdown) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button')) {
        // Suspend the underlying timer immediately (so it can NEVER fire mid-press at t=4.99s)
        // WITHOUT collapsing banner height before `click` fires (zero mid-click layout shift!).
        if (showAutoPlayBar) {
          suspendVipAlternativeAutoPlayTimer();
        } else if (showAutoSkipBar) {
          suspendPendingAutoSkipTimer();
        }
        pendingButtonPointerCleanupRef.current?.();
        let fallbackTimer: number | null = null;
        const finish = () => {
          window.removeEventListener('pointerup', finish, true);
          window.removeEventListener('pointercancel', finish, true);
          fallbackTimer = window.setTimeout(() => {
            fallbackTimer = null;
            pendingButtonPointerCleanupRef.current = null;
            const stNow = usePlayerStore.getState();
            if (stNow.vipTrialPrompt?.autoPlay) {
              stNow.cancelVipAlternativeAutoPlay('user_interaction');
            } else if (stNow.vipTrialPrompt?.open && stNow.pendingAutoSkip) {
              stNow.cancelAutoSkip('user_interaction');
            }
          }, 0);
        };
        window.addEventListener('pointerup', finish, true);
        window.addEventListener('pointercancel', finish, true);
        pendingButtonPointerCleanupRef.current = () => {
          window.removeEventListener('pointerup', finish, true);
          window.removeEventListener('pointercancel', finish, true);
          if (fallbackTimer !== null) {
            window.clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
        };
        return;
      }
      cancelActiveCountdownByInteraction();
    },
    [
      hasActiveCountdown,
      showAutoPlayBar,
      showAutoSkipBar,
      suspendVipAlternativeAutoPlayTimer,
      suspendPendingAutoSkipTimer,
      cancelActiveCountdownByInteraction,
    ]
  );

  const handleModalPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!hasActiveCountdown) return;
      // Ignore tiny residual cursor movement in the first 250ms right after the countdown appears
      if (Date.now() - countdownStartedAtRef.current < 250) return;
      if (!pointerOriginRef.current) {
        pointerOriginRef.current = { x: e.clientX, y: e.clientY };
        return;
      }
      const dist = Math.hypot(
        e.clientX - pointerOriginRef.current.x,
        e.clientY - pointerOriginRef.current.y
      );
      if (dist >= 36) {
        cancelActiveCountdownByInteraction();
      }
    },
    [hasActiveCountdown, cancelActiveCountdownByInteraction]
  );

  if (!prompt || !prompt.open) return null;

  const {
    track,
    sourceProviderName,
    reason,
    trialUrl,
    loading,
    searchedSources,
    candidates,
    autoPlayCancelledReason,
    autoSkipCancelledReason,
  } = prompt;
  const isGeneralUnplayable =
    prompt.triggerKind === 'unplayable' || (!trialUrl && !/会员|VIP|试听/i.test(reason || ''));
  const autoPlayRemainingMs = autoPlay
    ? Math.min(autoPlay.delayMs, Math.max(0, autoPlay.expiresAtMs - nowMs))
    : 0;
  const autoPlayRemainingSec = autoPlay
    ? Math.max(1, Math.ceil(autoPlayRemainingMs / 1000))
    : 0;
  const autoPlayProgressPct =
    autoPlay && autoPlay.delayMs > 0
      ? Math.max(0, Math.min(100, (autoPlayRemainingMs / autoPlay.delayMs) * 100))
      : 0;

  const autoSkipRemainingMs = pendingAutoSkip
    ? Math.min(pendingAutoSkip.delayMs, Math.max(0, pendingAutoSkip.expiresAtMs - nowMs))
    : 0;
  const remainingSec = pendingAutoSkip
    ? Math.max(1, Math.ceil(autoSkipRemainingMs / 1000))
    : 0;
  const autoSkipProgressPct =
    pendingAutoSkip && pendingAutoSkip.delayMs > 0
      ? Math.max(0, Math.min(100, (autoSkipRemainingMs / pendingAutoSkip.delayMs) * 100))
      : 0;

  return (
    <div
      data-testid="vip-trial-modal"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 97,
        background: 'rgba(3, 5, 8, 0.74)',
        backdropFilter: 'blur(12px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
        boxSizing: 'border-box',
      }}
      onClick={closeVipTrialPrompt}
    >
      <MeloGlass
        dense
        interactive={false}
        className={`mh-presence-modal${isExiting ? ' is-exiting' : ''}`}
        style={{
          width: 'min(580px, 100%)',
          maxHeight: 'min(88dvh, 100%)',
          padding: 'clamp(14px, 3vw, 22px)',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: '1 1 auto', minHeight: 0 }}
          onPointerDownCapture={handleModalPointerDownCapture}
          onPointerMove={handleModalPointerMove}
          onWheel={handleModalUserInteraction}
          onTouchMove={handleModalUserInteraction}
        >
          {/* Pinned Header */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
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
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 600, color: '#fffdf8' }}>
                  {isGeneralUnplayable
                    ? '无版权 / 无可用音源 · 跨源替代检索'
                    : '当前账号非会员 · 本曲仅支持试听'}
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
              style={{ padding: 5, flexShrink: 0 }}
              onClick={closeVipTrialPrompt}
            >
              <X size={16} />
            </button>
          </div>

          {/* Scrollable Middle Body */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              flex: '1 1 auto',
              minHeight: 0,
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              WebkitOverflowScrolling: 'touch',
              touchAction: 'pan-y',
              paddingRight: 2,
            }}
          >

          {/* High-Similarity (>=95%) 5s Idle Auto-Play Countdown Strip */}
          {showAutoPlayBar && autoPlay && (
            <div
              data-testid="vip-modal-autoplay-bar"
              style={{
                position: 'relative',
                overflow: 'hidden',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
                minHeight: 46,
                padding: '9px 12px 11px',
                borderRadius: 12,
                background: 'rgba(134, 239, 172, 0.14)',
                border: '1px solid rgba(134, 239, 172, 0.48)',
                fontSize: 12,
                color: '#f2fff7',
              }}
            >
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 210 }}>
                <Clock size={14} color="#86efac" style={{ flexShrink: 0 }} />
                <span>
                  <strong style={{ color: '#86efac' }}>{autoPlayRemainingSec}s</strong> 后无操作将自动播放最高匹配版本（
                  <strong style={{ color: '#86efac' }}>{autoPlay.candidate.matchScore}%</strong>）：
                  《{autoPlay.candidate.track.title}》· {autoPlay.candidate.providerName}
                </span>
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  data-testid="vip-modal-autoplay-now-btn"
                  className="mh-btn mh-btn-gold"
                  style={{ fontSize: 11.5, padding: '4px 10px', borderRadius: 999 }}
                  onClick={() => void playAlternativeTrack(autoPlay.candidate)}
                >
                  <Play size={11} fill="#000" /> 立即播放
                </button>
                <button
                  type="button"
                  data-testid="vip-modal-cancel-autoplay-btn"
                  className="mh-btn mh-btn-ghost"
                  style={{ fontSize: 11.5, padding: '4px 10px', borderRadius: 999 }}
                  onClick={() => cancelVipAlternativeAutoPlay('user_button')}
                >
                  取消自动播放
                </button>
              </div>
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: 2.5,
                  background: 'rgba(134, 239, 172, 0.16)',
                }}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${autoPlayProgressPct}%`,
                    background: 'linear-gradient(90deg, #86efac, #e6c37a)',
                    transition: 'width 150ms linear',
                  }}
                />
              </div>
            </div>
          )}

          {!showAutoPlayBar && autoPlayCancelledReason && (
            <div
              data-testid="vip-modal-autoplay-cancelled"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                minHeight: 46,
                padding: '9px 12px',
                borderRadius: 12,
                background: 'rgba(255, 255, 255, 0.045)',
                border: '1px solid rgba(255, 255, 255, 0.12)',
                fontSize: 12,
                color: 'var(--mh-mist)',
              }}
            >
              <Clock size={14} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
              <span>
                {autoPlayCancelledReason === 'user_interaction'
                  ? '检测到您的操作，已取消自动播放 · 请手动选择下方完整版本或关闭弹窗'
                  : '已取消自动播放 · 您可手动选择下方任一完整版本播放'}
              </span>
            </div>
          )}

          {/* Auto-Skip Countdown Strip (5s on no >=95% match via Mod, or default 6s fallback) */}
          {showAutoSkipBar && pendingAutoSkip && (
            <div
              data-testid="vip-modal-autoskip-bar"
              style={{
                position: 'relative',
                overflow: 'hidden',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
                minHeight: 46,
                padding: '9px 12px 11px',
                borderRadius: 12,
                background: 'rgba(241, 165, 118, 0.14)',
                border: '1px solid rgba(241, 165, 118, 0.45)',
                fontSize: 12,
                color: '#fff6ea',
              }}
            >
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 210 }}>
                <Clock size={14} color="#f5be95" style={{ flexShrink: 0 }} />
                <span>
                  {pendingAutoSkip.source === 'mod_no_match' ? (
                    <>
                      未找到 ≥{pendingAutoSkip.minSimilarity ?? 95}% 匹配版本 ·{' '}
                      <strong style={{ color: '#f5be95' }}>{remainingSec}s</strong> 后无操作将自动播放下一首
                    </>
                  ) : (
                    <>
                      <strong style={{ color: '#f5be95' }}>{remainingSec}s</strong> 后无操作将自动关闭弹窗并播放下一首
                    </>
                  )}
                </span>
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  data-testid="vip-modal-skip-now-btn"
                  className="mh-btn mh-btn-gold"
                  style={{ fontSize: 11.5, padding: '4px 10px', borderRadius: 999 }}
                  onClick={() => void skipNowFromAutoSkip()}
                >
                  <SkipForward size={12} /> 立即下一首
                </button>
                <button
                  type="button"
                  data-testid="vip-modal-cancel-skip-btn"
                  className="mh-btn mh-btn-ghost"
                  style={{ fontSize: 11.5, padding: '4px 10px', borderRadius: 999 }}
                  onClick={() => cancelAutoSkip('user_button')}
                >
                  取消跳过
                </button>
              </div>
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: 2.5,
                  background: 'rgba(241, 165, 118, 0.16)',
                }}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${autoSkipProgressPct}%`,
                    background: 'linear-gradient(90deg, #f5be95, #e6c37a)',
                    transition: 'width 150ms linear',
                  }}
                />
              </div>
            </div>
          )}

          {!showAutoPlayBar && !showAutoSkipBar && !autoPlayCancelledReason && autoSkipCancelledReason && (
            <div
              data-testid="vip-modal-autoskip-cancelled"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                minHeight: 46,
                padding: '9px 12px',
                borderRadius: 12,
                background: 'rgba(255, 255, 255, 0.045)',
                border: '1px solid rgba(255, 255, 255, 0.12)',
                fontSize: 12,
                color: 'var(--mh-mist)',
              }}
            >
              <Clock size={14} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
              <span>
                {autoSkipCancelledReason === 'user_interaction'
                  ? '检测到您的操作，已取消自动跳过 · 您可手动选择下方曲目、切歌或关闭弹窗'
                  : '已取消自动跳过 · 您可手动选择下方曲目或关闭弹窗'}
              </span>
            </div>
          )}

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
            {reason ||
              (isGeneralUnplayable
                ? '该曲目暂无版权或无可用播放音源，已由跨源替代 Mod 接管检索。'
                : `您当前登录的 ${sourceProviderName} 账号暂无本曲完整会员权限，平台仅提供试听片段。`)}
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
              candidates.map((cand) => {
                const isAutoPlayTarget = Boolean(
                  autoPlay &&
                    autoPlay.candidate.providerId === cand.providerId &&
                    autoPlay.candidate.track.trackId === cand.track.trackId
                );
                return (
                <div
                  key={`${cand.providerId}:${cand.track.trackId}`}
                  data-testid={`vip-alt-item-${cand.track.trackId}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: isAutoPlayTarget
                      ? 'rgba(134, 239, 172, 0.09)'
                      : 'rgba(255, 255, 255, 0.045)',
                    border: isAutoPlayTarget
                      ? '1px solid rgba(134, 239, 172, 0.62)'
                      : cand.isVipSource || cand.providerId === 'local'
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
                      {isAutoPlayTarget && (
                        <span
                          data-testid="vip-alt-autoplay-badge"
                          style={{
                            fontSize: 10,
                            padding: '1px 7px',
                            borderRadius: 999,
                            background: 'rgba(134, 239, 172, 0.22)',
                            border: '1px solid rgba(134, 239, 172, 0.58)',
                            color: '#bbf7d0',
                            fontWeight: 600,
                          }}
                        >
                          最高匹配 · {autoPlayRemainingSec}s 后自动播放
                        </span>
                      )}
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
                );
              })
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
          </div>

          {/* Pinned Footer */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
              flexShrink: 0,
              paddingTop: 8,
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
