// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { ChevronDown, Cpu, Download, Radio, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import type { ParsedLyrics, TrueSyncModelStatus } from '@meloharbor/shared';
import { AudioLatencyCalibrator } from '../../lyrics/AudioLatencyCalibrator';
import { usePlayerStore } from '../../stores/usePlayerStore';

export function formatTrueSyncStatusLabel(lyrics: ParsedLyrics | null, calibrating: boolean): string {
  if (calibrating) return '音节校准中…';
  if (!lyrics || lyrics.lines.length === 0) return '待同步';
  const shiftMs = Math.round(lyrics.masterShiftMs ?? 0);
  const shiftTag = Math.abs(shiftMs) >= 20 ? (shiftMs > 0 ? ` +${shiftMs}ms` : ` ${shiftMs}ms`) : '';
  const srcTag =
    lyrics.format === 'krc'
      ? 'KRC'
      : lyrics.format === 'yrc'
        ? 'YRC'
        : lyrics.format === 'qrc'
          ? 'QRC'
          : lyrics.format === 'ttml'
            ? 'TTML'
            : '跨源';
  const hasWordTimings = lyrics.lines.some((l) => Array.isArray(l.words) && l.words.length >= 2);
  switch (lyrics.syllableAlignedBy) {
    case 'ctc_forced_align':
      return `AI 音素对齐${shiftTag}`;
    case 'amll_ttml':
      return `AMLL 逐音节${shiftTag}`;
    case 'cross_source_calibrated':
      return `${srcTag} 已校偏${shiftTag || ' 0ms'}`;
    case 'native_verbatim':
      return `${srcTag} 逐字${shiftTag}`;
    case 'formant_hpss_dp':
      return `共振峰音节对齐${shiftTag}`;
    default:
      return hasWordTimings ? `逐字同步${shiftTag}` : '行级同步';
  }
}


export const TrueSyncSettingsCard: React.FC = () => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const trackLyricOffsetMs = usePlayerStore((s) => s.trackLyricOffsetMs);
  const trueSyncCalibrating = usePlayerStore((s) => s.trueSyncCalibrating);
  const adjustTrackLyricOffset = usePlayerStore((s) => s.adjustTrackLyricOffset);
  const recalibrateCurrentTrackLyrics = usePlayerStore((s) => s.recalibrateCurrentTrackLyrics);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [showCalibrator, setShowCalibrator] = useState(false);
  const [ctcModelStatus, setCtcModelStatus] = useState<TrueSyncModelStatus | null>(null);
  const [ctcModelBusy, setCtcModelBusy] = useState(false);

  const statusLabel = formatTrueSyncStatusLabel(lyrics, trueSyncCalibrating);

  useEffect(() => {
    let cancelled = false;
    void window.meloharbor?.trueSyncGetModelStatus?.()
      .then((st) => {
        if (!cancelled && st) setCtcModelStatus(st);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div
      data-testid="settings-true-sync-card"
      style={{
        borderTop: '1px solid rgba(255,255,255,0.12)',
        paddingTop: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div className="mh-scene-group-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 0 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Cpu size={13} color="var(--mh-accent)" /> True-Sync v2.2 音节级歌词同步
        </span>
        <span
          data-testid="settings-true-sync-status-badge"
          style={{
            fontSize: 11,
            fontWeight: 600,
            color:
              trueSyncCalibrating || lyrics?.syllableAlignedBy === 'ctc_forced_align' || lyrics?.syllableAlignedBy === 'amll_ttml'
                ? 'var(--mh-accent-soft)'
                : 'rgba(240, 240, 244, 0.86)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {statusLabel}
        </span>
      </div>

      {/* Telemetry summary */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          padding: '8px 10px',
          borderRadius: 12,
          background: 'rgba(255, 255, 255, 0.045)',
          border: '1px solid rgba(255, 255, 255, 0.08)',
          fontSize: 11.5,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, color: 'rgba(255,252,244,0.9)' }}>
          <span style={{ color: 'var(--mh-mist)', flexShrink: 0 }}>当前音轨</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {currentTrack ? `${currentTrack.title} · ${currentTrack.artist}` : '未播放曲目'}
          </span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--mh-mist)', fontVariantNumeric: 'tabular-nums' }}>
          <span>自动母带校偏</span>
          <span>
            {Math.round(lyrics?.masterShiftMs ?? 0) >= 0
              ? `+${Math.round(lyrics?.masterShiftMs ?? 0)}ms`
              : `${Math.round(lyrics?.masterShiftMs ?? 0)}ms`}
          </span>
        </div>
        {Boolean(lyrics?.audioClipStartMs) && (
          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--mh-mist)', fontVariantNumeric: 'tabular-nums' }}>
            <span>试听片段起点偏移</span>
            <span>+{Math.round(lyrics?.audioClipStartMs ?? 0)}ms</span>
          </div>
        )}
      </div>

      {/* Single-track ±25ms micro-trim & 1-click recalibrate */}
      {currentTrack && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: '8px 10px',
            borderRadius: 12,
            background: 'rgba(255, 255, 255, 0.045)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
            <span style={{ color: 'rgba(255,252,244,0.88)' }}>当前曲目 ±25ms 精调</span>
            <span style={{ color: trackLyricOffsetMs !== 0 ? 'var(--mh-accent-soft)' : 'var(--mh-mist)', fontVariantNumeric: 'tabular-nums' }}>
              {trackLyricOffsetMs > 0 ? `+${trackLyricOffsetMs}ms` : `${trackLyricOffsetMs}ms`}
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: trackLyricOffsetMs !== 0 ? '1fr 1fr auto' : '1fr 1fr', gap: 6 }}>
            <button
              type="button"
              data-testid="settings-sync-trim-minus25"
              className="mh-btn"
              style={{ fontSize: 11, padding: '5px 8px', justifyContent: 'center' }}
              onClick={() => void adjustTrackLyricOffset(-25)}
              title="歌词延后 25ms"
            >
              -25ms 延后
            </button>
            <button
              type="button"
              data-testid="settings-sync-trim-plus25"
              className="mh-btn"
              style={{ fontSize: 11, padding: '5px 8px', justifyContent: 'center' }}
              onClick={() => void adjustTrackLyricOffset(25)}
              title="歌词提前 25ms"
            >
              +25ms 提前
            </button>
            {trackLyricOffsetMs !== 0 && (
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ padding: '5px 7px' }}
                onClick={() => void adjustTrackLyricOffset(-trackLyricOffsetMs)}
                title="重置单曲偏移"
              >
                <RotateCcw size={11} />
              </button>
            )}
          </div>
          <button
            type="button"
            data-testid="settings-sync-recalibrate-btn"
            className="mh-btn"
            style={{ justifyContent: 'center', fontSize: 11.5, padding: '6px 10px' }}
            disabled={trueSyncCalibrating}
            onClick={() => void recalibrateCurrentTrackLyrics()}
          >
            <RefreshCw size={12} />
            {trueSyncCalibrating ? '正在重新校准当前音轨…' : '一键重新校准当前音轨'}
          </button>
        </div>
      )}

      {/* Main-chain Audio-Visual Latency Calibrator toggle */}
      <button
        type="button"
        data-testid="settings-sync-open-calibrator-btn"
        className={`mh-btn ${showCalibrator ? 'mh-btn-active' : 'mh-btn-ghost'}`}
        style={{ justifyContent: 'space-between', fontSize: 12, padding: '7px 10px' }}
        onClick={() => setShowCalibrator((v) => !v)}
      >
        <span>主链声画延迟校准器（蓝牙 / 声卡设备补偿）</span>
        <ChevronDown size={12} style={{ transform: showCalibrator ? 'rotate(180deg)' : 'none' }} />
      </button>
      {showCalibrator && <AudioLatencyCalibrator />}

      {/* On-demand Offline AI Phoneme CTC Model Manager (never bundled in installer!) */}
      {typeof window !== 'undefined' && window.meloharbor?.trueSyncGetModelStatus && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: '8px 10px',
            borderRadius: 12,
            background: 'rgba(255, 255, 255, 0.04)',
            border: '1px solid rgba(255, 255, 255, 0.09)',
            fontSize: 11,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: 'rgba(255,252,244,0.88)', fontWeight: 500 }}>离线 AI 音素模型（按需下载）</span>
            <span style={{ color: ctcModelStatus?.installed ? '#8ef0b8' : 'var(--mh-mist)' }}>
              {ctcModelStatus?.installed ? '已就绪' : '未安装'}
            </span>
          </div>
          <div style={{ color: 'var(--mh-mist)', fontSize: 10.5, lineHeight: 1.45 }}>
            {ctcModelStatus?.installed
              ? `模型大小 ${((ctcModelStatus.sizeBytes ?? 0) / (1024 * 1024)).toFixed(1)} MB · 后端 ${ctcModelStatus.runtimeKind}`
              : '未下载时自动使用零模型共振峰+YIN基频+HPSS音节对齐引擎（主安装包零捆绑）。'}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {!ctcModelStatus?.installed ? (
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ flex: 1, fontSize: 11, padding: '5px 8px', justifyContent: 'center' }}
                disabled={ctcModelBusy}
                onClick={async () => {
                  if (!window.meloharbor?.trueSyncDownloadModel) return;
                  setCtcModelBusy(true);
                  try {
                    const status = await window.meloharbor.trueSyncDownloadModel();
                    setCtcModelStatus(status);
                    pushToast(
                      status.installed
                        ? '离线 AI 音素模型下载并完成 SHA-256 校验'
                        : status.lastError || '模型暂不可用，继续由零模型共振峰+HPSS引擎提供音节对齐',
                      status.installed ? 'success' : 'warn'
                    );
                  } finally {
                    setCtcModelBusy(false);
                  }
                }}
              >
                <Download size={11} /> {ctcModelBusy ? '下载校验中…' : '按需下载 INT8 模型'}
              </button>
            ) : (
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ flex: 1, fontSize: 11, padding: '5px 8px', justifyContent: 'center', color: '#ff9b8f' }}
                disabled={ctcModelBusy}
                onClick={async () => {
                  if (!window.meloharbor?.trueSyncRemoveModel) return;
                  setCtcModelBusy(true);
                  try {
                    const status = await window.meloharbor.trueSyncRemoveModel();
                    setCtcModelStatus(status);
                    pushToast('已移除本地离线 AI 音素模型', 'info');
                  } finally {
                    setCtcModelBusy(false);
                  }
                }}
              >
                <Trash2 size={11} /> 清理本地模型
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
