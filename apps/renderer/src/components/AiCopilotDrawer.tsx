// SPDX-License-Identifier: GPL-3.0-only

﻿import React, { useState } from 'react';
import { ArrowUpRight, Check, Headphones, KeyRound, Play, RefreshCw, Send, Sparkles, Square, Undo2, X, ShieldCheck } from 'lucide-react';
import { MeloGlass } from '../glass/MeloGlass';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';
import { PlatformLogoBadge } from './PlatformBadge';

const QUICK_PROMPTS = [
  '等这首播完，接一首人声少一点的',
  '外面在下雨，帮我切雨窗手笺、开细雨声和唱片室混响，再接 3 首舒缓曲目',
  '接下来半小时逐步过渡到纯音乐，谐波平滑排 6 首',
];

export const AiCopilotDrawer: React.FC = () => {
  const open = usePlayerStore((s) => s.aiDrawerOpen);
  const setOpen = usePlayerStore((s) => s.setAiDrawerOpen);
  const openScenePanel = usePlayerStore((s) => s.openScenePanel);
  const hasApiKey = usePlayerStore((s) => Boolean(s.settings.ai?.hasApiKey));
  const aiLoading = usePlayerStore((s) => s.aiLoading);
  const aiProposal = usePlayerStore((s) => s.aiProposal);
  const aiPreviewActive = usePlayerStore((s) => s.aiPreviewActive);
  const aiPreviewTrack = usePlayerStore((s) => s.aiPreviewTrack);
  const aiPreviewRemainingSec = usePlayerStore((s) => s.aiPreviewRemainingSec);
  const queueEpoch = usePlayerStore((s) => s.queueEpoch);

  const askAiCopilot = usePlayerStore((s) => s.askAiCopilot);
  const previewAiCandidate = usePlayerStore((s) => s.previewAiCandidate);
  const stopAiPreview = usePlayerStore((s) => s.stopAiPreview);
  const applyAiProposal = usePlayerStore((s) => s.applyAiProposal);
  const undoAiProposal = usePlayerStore((s) => s.undoAiProposal);
  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);

  const [prompt, setPrompt] = useState('');

  const { shouldRender, isExiting } = useAnimatedPresence(open, 180);
  if (!shouldRender) return null;

  const isStale = Boolean(aiProposal && !aiProposal.applied && aiProposal.queueEpoch !== queueEpoch);

  const handleSubmit = async () => {
    if (!prompt.trim()) return;
    await askAiCopilot(prompt);
  };

  // Visual Journey Curve SVG for multi-track AI journeys
  const renderJourneyCurve = () => {
    if (!aiProposal || aiProposal.intent.kind !== 'journey' || aiProposal.candidates.length < 2) {
      return null;
    }
    const pts = aiProposal.candidates;
    const W = 320;
    const H = 64;
    const toPath = (vals: number[]) =>
      vals
        .map((v, i) => {
          const x = 14 + (i / Math.max(1, vals.length - 1)) * (W - 28);
          const y = H - 10 - v * (H - 22);
          return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');

    const energyPath = toPath(pts.map((c) => c.acoustic?.energy ?? c.targetEnergy ?? 0.4));
    const vocalPath = toPath(pts.map((c) => c.acoustic?.vocalness ?? c.targetVocalness ?? 0.3));

    return (
      <div
        style={{
          padding: 10,
          borderRadius: 12,
          background: 'rgba(255,255,255,0.05)',
          border: '1px solid rgba(255,255,255,0.12)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--mh-mist)', marginBottom: 4 }}>
          <span>氛围旅程曲线预览</span>
          <span>
            <span style={{ color: '#ffffff' }}>● 能量</span>{' '}
            <span style={{ color: '#a1a1aa', marginLeft: 6 }}>● 人声占比</span>
          </span>
        </div>
        <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
          <path d={energyPath} fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
          <path d={vocalPath} fill="none" stroke="#a1a1aa" strokeWidth="2.2" strokeDasharray="4 3" strokeLinecap="round" />
        </svg>
      </div>
    );
  };

  return (
    <MeloGlass
      dense
      interactive={false}
      data-testid="ai-copilot-drawer"
      className={`mh-presence-drawer ${isExiting ? 'is-exiting' : ''}`}
      style={{
        position: 'fixed',
        top: 66,
        right: 22,
        bottom: 94,
        width: 382,
        zIndex: 62,
        padding: 18,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0, height: '100%', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <Sparkles size={17} color="var(--mh-accent)" />
            <span style={{ fontSize: 17, fontWeight: 600, color: '#ffffff', whiteSpace: 'nowrap' }}>AI 听歌副驾 3.0</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              data-testid="ai-add-apikey-btn"
              className="mh-btn"
              title={hasApiKey ? '已配置 API Key，点击前往修改或切换大模型' : '前往「空间调景&设置 → 桌面与 AI」配置大模型 API Key'}
              onClick={() => openScenePanel('system', { focusAiApiKey: true })}
              style={{
                fontSize: 11.5,
                padding: '4px 10px',
                borderRadius: 999,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                whiteSpace: 'nowrap',
                borderColor: hasApiKey ? 'rgba(94, 214, 154, 0.38)' : 'rgba(var(--mh-accent-rgb), 0.46)',
                background: hasApiKey ? 'rgba(94, 214, 154, 0.10)' : 'rgba(var(--mh-accent-rgb), 0.14)',
                color: hasApiKey ? '#a8f0c8' : 'var(--mh-accent)',
              }}
            >
              <KeyRound size={12} />
              <span>添加 API Key</span>
              {hasApiKey && (
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    background: '#5ed69a',
                    display: 'inline-block',
                  }}
                />
              )}
            </button>
            <button className="mh-btn mh-btn-ghost" style={{ padding: 5 }} onClick={() => setOpen(false)}>
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Prompt Input */}
        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
          <input
            data-testid="ai-prompt-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void handleSubmit()}
            placeholder="例如：等这首播完，接一首人声少一点的…"
            style={{
              flex: 1,
              padding: '8px 12px',
              borderRadius: 12,
              border: '1px solid rgba(255, 255, 255, 0.16)',
              background: 'rgba(255, 255, 255, 0.06)',
              color: '#fff',
              fontSize: 12,
              outline: 'none',
            }}
          />
          <button
            data-testid="ai-submit-btn"
            className="mh-btn mh-btn-gold"
            disabled={aiLoading}
            onClick={() => void handleSubmit()}
          >
            <Send size={13} />
          </button>
        </div>

        {/* Quick Prompts */}
        <div className="mh-ai-prompts">
          {QUICK_PROMPTS.map((q, i) => (
            <button
              key={q}
              type="button"
              className="mh-ai-prompt"
              style={{ '--i': i } as React.CSSProperties}
              disabled={aiLoading}
              onClick={() => {
                setPrompt(q);
                void askAiCopilot(q);
              }}
            >
              <span>{q}</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          ))}
        </div>

        {/* Active 15s Preview Banner */}
        {aiPreviewActive && aiPreviewTrack && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '8px 12px',
              borderRadius: 10,
              background: 'rgba(255, 255, 255, 0.1)',
              border: '1px solid rgba(255, 255, 255, 0.24)',
              fontSize: 12,
            }}
          >
            <span>
              试听《{aiPreviewTrack.title}》({aiPreviewRemainingSec}s 后自动续播原曲)
            </span>
            <button
              className="mh-btn"
              style={{ padding: '3px 8px', fontSize: 11 }}
              onClick={stopAiPreview}
            >
              <Square size={11} /> 停止试听
            </button>
          </div>
        )}

        {/* Proposal Body */}
        <div
          data-testid="ai-copilot-scroll-body"
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            paddingRight: 2,
          }}
        >
          {aiLoading && (
            <div style={{ padding: 26, textAlign: 'center', color: '#f5f5f7', fontSize: 13 }}>
              正在结合声学特征与可播性门控为您甄选…
            </div>
          )}

          {!aiLoading && aiProposal && (
            <>
              <div style={{ fontSize: 12, color: 'var(--mh-mist)', lineHeight: 1.5 }}>
                <ShieldCheck size={13} color="#e5e5ea" style={{ verticalAlign: -2, marginRight: 5 }} />
                {aiProposal.summary}
                <div style={{ fontSize: 11, opacity: 0.72, marginTop: 3 }}>
                  引擎：{aiProposal.engineUsed === 'offline_rules' ? '离线声学规则' : aiProposal.engineUsed} ·
                  已过滤 {aiProposal.filteredOutCount} 首不可播/试听/排除曲目 · 队列锁 #{aiProposal.queueEpoch}
                </div>
              </div>

              {isStale && (
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'rgba(243, 164, 142, 0.16)',
                    border: '1px solid rgba(243, 164, 142, 0.4)',
                    fontSize: 12,
                    color: '#f7c2b0',
                  }}
                >
                  您已手动切歌或修改了队列，此旧提案已自动作废。请重新生成以匹配新队列。
                </div>
              )}

              {aiProposal.environmentAction && (
                <div
                  data-testid="ai-env-action-banner"
                  style={{
                    padding: '9px 12px',
                    borderRadius: 12,
                    background: 'rgba(var(--mh-accent-rgb), 0.14)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                    fontSize: 11.5,
                    color: '#fffdf8',
                    lineHeight: 1.45,
                  }}
                >
                  <div style={{ fontWeight: 600, color: 'var(--mh-accent-soft)', marginBottom: 2 }}>
                    多域控场编排（确认后原子生效 · 支持一键撤销）
                  </div>
                  <div>{aiProposal.environmentAction.summaryLabel}</div>
                </div>
              )}

              {renderJourneyCurve()}

              {aiProposal.candidates.map((cand) => {
                const isThisPreview = aiPreviewActive && aiPreviewTrack?.trackId === cand.track.trackId;
                return (
                  <div
                    key={cand.track.trackId}
                    data-testid={`ai-cand-${cand.track.trackId}`}
                    style={{
                      padding: 12,
                      borderRadius: 14,
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13, color: '#ffffff', minWidth: 0 }}>
                        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {cand.track.title}
                        </span>
                        <PlatformLogoBadge source={cand.track.source} size={14} />
                      </div>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                        {cand.camelotKey && (
                          <span
                            style={{
                              fontSize: 10,
                              padding: '2px 6px',
                              borderRadius: 99,
                              background: 'rgba(var(--mh-accent-rgb), 0.2)',
                              border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                              color: 'var(--mh-accent-soft)',
                            }}
                            title="Camelot 调性与节拍"
                          >
                            {cand.camelotKey}
                            {cand.bpm ? ` · ${Math.round(cand.bpm)}` : ''}
                          </span>
                        )}
                        <span
                          style={{
                            fontSize: 10,
                            padding: '2px 7px',
                            borderRadius: 99,
                            background: 'rgba(255, 255, 255, 0.12)',
                            color: '#f5f5f7',
                          }}
                        >
                          {cand.sourceBadge}
                        </span>
                      </div>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--mh-text-muted)' }}>
                      {cand.track.artist} · {cand.reason}
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                      <button
                        className="mh-btn"
                        style={{ fontSize: 11, padding: '4px 9px' }}
                        onClick={() =>
                          void playTrackFromList(
                            aiProposal.candidates.map((c) => c.track.trackId),
                            cand.track.trackId,
                            'manual',
                            true
                          )
                        }
                      >
                        <Play size={11} /> 立即播放
                      </button>
                      <button
                        className="mh-btn"
                        style={{ fontSize: 11, padding: '4px 9px' }}
                        onClick={() =>
                          isThisPreview ? stopAiPreview() : void previewAiCandidate(cand.track)
                        }
                      >
                        <Headphones size={12} /> {isThisPreview ? '结束试听' : '15s 试听'}
                      </button>
                      {aiProposal.intent.kind === 'single_next' && !aiProposal.applied && !isStale && (
                        <button
                          data-testid={`ai-apply-single-${cand.track.trackId}`}
                          className="mh-btn mh-btn-gold"
                          style={{ fontSize: 11, padding: '4px 9px', flex: 1 }}
                          onClick={() => void applyAiProposal([cand.track.trackId])}
                        >
                          <Check size={12} /> 本曲后播放
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Journey / Multi-Domain Batch Confirm / Undo / Refresh */}
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                {(aiProposal.intent.kind === 'journey' || Boolean(aiProposal.environmentAction)) &&
                  (aiProposal.candidates.length > 0 || Boolean(aiProposal.environmentAction)) &&
                  !aiProposal.applied &&
                  !isStale && (
                    <button
                      data-testid="ai-apply-journey-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ flex: 1, fontSize: 12 }}
                      onClick={() =>
                        void applyAiProposal(aiProposal.candidates.map((c) => c.track.trackId))
                      }
                    >
                      <Check size={13} />{' '}
                      {aiProposal.environmentAction
                        ? `一键控场${aiProposal.candidates.length > 0 ? `并加入 ${aiProposal.candidates.length} 首` : ''}`
                        : '全部加入本曲后播放'}
                    </button>
                  )}

                {aiProposal.applied && !aiProposal.undone && (
                  <button
                    data-testid="ai-undo-btn"
                    className="mh-btn"
                    style={{ flex: 1, fontSize: 12, color: '#ffffff' }}
                    onClick={() => void undoAiProposal()}
                  >
                    <Undo2 size={13} /> 一键撤销本次 AI 安排
                  </button>
                )}

                <button
                  className="mh-btn"
                  style={{ fontSize: 12 }}
                  onClick={() => void askAiCopilot(aiProposal.intent.rawPrompt)}
                >
                  <RefreshCw size={12} /> 换一批
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </MeloGlass>
  );
};
