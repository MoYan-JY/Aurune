// SPDX-License-Identifier: GPL-3.0-only

﻿import React, { useEffect, useState } from 'react';
import { Activity, Trash2, X } from 'lucide-react';
import { formatGpuClassLabel, type PerformanceTelemetry } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { usePlayerStore } from '../stores/usePlayerStore';

export const PerformanceHud: React.FC = () => {
  const open = usePlayerStore((s) => s.perfHudOpen);
  const setOpen = usePlayerStore((s) => s.setPerfHudOpen);
  const gpuInfo = usePlayerStore((s) => s.gpuInfo);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [fps, setFps] = useState(60);
  const [frameMs, setFrameMs] = useState(16.6);
  const [tel, setTel] = useState<PerformanceTelemetry | null>(null);

  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    let frames = 0;
    let lastSample = performance.now();
    let lastFrame = lastSample;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      frames += 1;
      const dt = now - lastFrame;
      lastFrame = now;
      if (now - lastSample >= 700) {
        setFps(Math.round((frames * 1000) / (now - lastSample)));
        setFrameMs(Math.round(dt * 10) / 10);
        frames = 0;
        lastSample = now;
      }
    };
    rafId = requestAnimationFrame(tick);

    const poll = setInterval(() => {
      void window.meloharbor.getTelemetry().then(setTel);
    }, 1500);
    void window.meloharbor.getTelemetry().then(setTel);

    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(poll);
    };
  }, [open]);

  if (!open) return null;

  return (
    <MeloGlass
      dense
      interactive={false}
      data-testid="perf-hud"
      style={{
        position: 'fixed',
        top: 66,
        left: 22,
        width: 268,
        zIndex: 75,
        padding: 14,
        fontSize: 12,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, color: '#ffffff' }}>
          <Activity size={14} /> 实时性能诊断浮层
        </span>
        <button className="mh-btn mh-btn-ghost" style={{ padding: 3 }} onClick={() => setOpen(false)}>
          <X size={14} />
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, color: '#e5e5ea' }}>
        <div>实时帧率</div>
        <div style={{ textAlign: 'right', color: '#ffffff', fontWeight: 600 }}>
          {fps} FPS ({frameMs} ms)
        </div>
        <div>画质档位</div>
        <div style={{ textAlign: 'right' }}>{tel?.gpuTier ?? gpuInfo.recommendedTier}</div>
        <div>硬件分级</div>
        <div style={{ textAlign: 'right' }}>{formatGpuClassLabel(gpuInfo.gpuClass)}</div>
        <div>供电状态</div>
        <div style={{ textAlign: 'right' }}>{gpuInfo.onBattery ? '电池续航省电' : '交流电源'}</div>
        <div>总工作集内存</div>
        <div style={{ textAlign: 'right' }}>{tel?.memoryRssMb ?? '--'} MB</div>
        <div>视频硬解活跃</div>
        <div style={{ textAlign: 'right', color: '#e5e5ea' }}>
          {tel?.videoDecodingActive ? '活跃解码' : '0% 已停算'}
        </div>
        <div>渲染自愈次数</div>
        <div style={{ textAlign: 'right' }}>{tel?.crashRecoveryCount ?? 0}</div>
      </div>

      <div style={{ fontSize: 10, color: 'var(--mh-text-muted)', marginTop: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        GPU: {gpuInfo.adapter}
      </div>

      <button
        className="mh-btn"
        style={{ width: '100%', marginTop: 8, fontSize: 11, padding: '5px 8px' }}
        onClick={async () => {
          await window.meloharbor.triggerMemoryTrim();
          pushToast('已触发后台缓存与内存工作集回收', 'success');
        }}
      >
        <Trash2 size={12} /> 立即回收后台内存
      </button>
    </MeloGlass>
  );
};
