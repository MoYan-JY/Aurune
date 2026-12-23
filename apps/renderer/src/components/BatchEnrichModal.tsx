// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { CheckCircle2, Disc3, FileText, Sparkles, Square, Wand2, X } from 'lucide-react';
import type { BatchEnrichPreview } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';

export const BatchEnrichModal: React.FC = () => {
  const open = usePlayerStore((s) => s.batchEnrichModalOpen);
  const setOpen = usePlayerStore((s) => s.setBatchEnrichModalOpen);
  const progress = usePlayerStore((s) => s.batchEnrichProgress);
  const refreshLibrary = usePlayerStore((s) => s.refreshLibrary);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [preview, setPreview] = useState<BatchEnrichPreview | null>(null);
  const [fillCovers, setFillCovers] = useState(true);
  const [fillLyrics, setFillLyrics] = useState(true);
  const [fillAcousticAndBeat, setFillAcousticAndBeat] = useState(true);

  const loadPreview = async () => {
    const p = await window.meloharbor.batchEnrichPreview().catch(() => null);
    setPreview(p);
  };

  useEffect(() => {
    if (open) {
      void loadPreview();
    }
  }, [open, progress?.done]);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 180);
  if (!shouldRender) return null;

  const running = Boolean(progress?.running);
  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.processed / progress.total) * 100))
      : 0;

  const handleStart = async () => {
    const res = await window.meloharbor.batchEnrichStart({
      fillCovers,
      fillLyrics,
      fillAcousticAndBeat,
      maxTracks: 100,
    });
    if (res.done) {
      pushToast(res.message || '曲库无需补全', 'info');
      await refreshLibrary();
    } else {
      pushToast(`已启动智能洗库队列（共 ${res.total} 首待整备）`, 'success');
    }
  };

  const handleCancel = async () => {
    await window.meloharbor.batchEnrichCancel();
    pushToast('正在安全中止批量洗库…', 'info');
  };

  return (
    <div
      data-testid="batch-enrich-modal"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 93,
        background: 'rgba(3, 5, 8, 0.64)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
        boxSizing: 'border-box',
      }}
      onClick={() => !running && setOpen(false)}
    >
      <MeloGlass
        dense
        interactive={false}
        className={`mh-presence-modal${isExiting ? ' is-exiting' : ''}`}
        style={{
          width: 'min(560px, 100%)',
          maxHeight: 'min(88dvh, 100%)',
          padding: 'clamp(14px, 3vw, 22px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          boxSizing: 'border-box',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            <Wand2 size={18} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 17, fontWeight: 600, color: '#fffdf8' }}>曲库智能批量洗库 · Batch Enrich</div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                异步低占用整备缺失封面、优选逐字歌词与声学节拍调性档案
              </div>
            </div>
          </div>
          <button
            className="mh-btn mh-btn-ghost"
            style={{ padding: 5, flexShrink: 0 }}
            onClick={() => setOpen(false)}
            title="关闭窗口"
          >
            <X size={16} />
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
            paddingRight: 2,
          }}
        >

          {/* Preview Summary Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <div style={{ padding: '10px 12px', borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                <Disc3 size={11} style={{ verticalAlign: -1, marginRight: 3 }} /> 缺封面
              </div>
              <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--mh-accent)', marginTop: 3 }}>
                {preview?.missingCovers ?? '—'}
              </div>
            </div>
            <div style={{ padding: '10px 12px', borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                <FileText size={11} style={{ verticalAlign: -1, marginRight: 3 }} /> 缺歌词
              </div>
              <div style={{ fontSize: 20, fontWeight: 700, color: '#fffdf8', marginTop: 3 }}>
                {preview?.missingLyrics ?? '—'}
              </div>
            </div>
            <div style={{ padding: '10px 12px', borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)' }}>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                <Sparkles size={11} style={{ verticalAlign: -1, marginRight: 3 }} /> 缺节拍调性
              </div>
              <div style={{ fontSize: 20, fontWeight: 700, color: '#fffdf8', marginTop: 3 }}>
                {preview?.missingBeatGrid ?? '—'}
              </div>
            </div>
          </div>

          {/* Options */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={fillCovers}
                disabled={running}
                onChange={(e) => setFillCovers(e.target.checked)}
              />
              <span>深度补全本地曲目内嵌 / 同目录专辑封面</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={fillLyrics}
                disabled={running}
                onChange={(e) => setFillLyrics(e.target.checked)}
              />
              <span>联网检索高分版本匹配逐字歌词（防 Live / Remix 串词）</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={fillAcousticAndBeat}
                disabled={running}
                onChange={(e) => setFillAcousticAndBeat(e.target.checked)}
              />
              <span>提取真实 BPM 节拍网格、Camelot 调性与尾奏响度斜率</span>
            </label>
          </div>

          {/* Progress Bar */}
          {progress && (
            <div
              style={{
                padding: 12,
                borderRadius: 14,
                background: 'rgba(var(--mh-accent-rgb), 0.08)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                display: 'flex',
                flexDirection: 'column',
                gap: 7,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span style={{ color: '#fffdf8' }}>
                  {progress.running
                    ? `正在整备：${progress.currentTrackTitle || '准备中…'}`
                    : progress.message || '整备完成'}
                </span>
                <span style={{ color: 'var(--mh-accent)' }}>
                  {progress.processed} / {progress.total} ({pct}%)
                </span>
              </div>
              <div style={{ height: 6, borderRadius: 99, background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${pct}%`,
                    height: '100%',
                    background: 'linear-gradient(90deg, var(--mh-accent), #fff3cf)',
                    transition: 'width 180ms ease',
                  }}
                />
              </div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)', display: 'flex', gap: 14 }}>
                <span>封面 +{progress.coversFilled}</span>
                <span>歌词 +{progress.lyricsFilled}</span>
                <span>节拍/调性 +{progress.beatsFilled}</span>
              </div>
            </div>
          )}
        </div>

        {/* Pinned Action Footer */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, flexShrink: 0, paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
          <span style={{ fontSize: 11, color: 'var(--mh-text-muted)' }}>
            本地总曲目：{preview?.totalLocalTracks ?? 0} 首（单次最多处理 100 首）
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            {running ? (
              <button
                data-testid="batch-enrich-cancel-btn"
                className="mh-btn"
                style={{ color: '#f5be95', borderColor: 'rgba(241,165,118,0.45)' }}
                onClick={() => void handleCancel()}
              >
                <Square size={12} /> 安全中止
              </button>
            ) : (
              <button
                data-testid="batch-enrich-start-btn"
                className="mh-btn mh-btn-gold"
                disabled={!fillCovers && !fillLyrics && !fillAcousticAndBeat}
                onClick={() => void handleStart()}
              >
                <CheckCircle2 size={14} /> 开始一键洗库
              </button>
            )}
          </div>
        </div>
      </MeloGlass>
    </div>
  );
};
