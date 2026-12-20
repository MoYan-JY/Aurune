// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import type { InstallFlavor } from '@meloharbor/shared';

export const FLAVOR_BADGE: Record<InstallFlavor, string> = {
  nsis: 'NSIS 安装版',
  portable_exe: '单文件便携版',
  portable_zip: '绿色解压版',
  mac_app: 'macOS 应用包',
  mac_readonly: 'macOS 只读镜像',
  dev: '开发运行态',
};

export const THEME_PRESETS = [
  { id: 'black_gold', name: '黑金典藏', hex: '#e6c37a' },
  { id: 'champagne_rose', name: '黑曜玫瑰金', hex: '#e8a2ad' },
  { id: 'obsidian_white', name: '极简星银白', hex: '#f2f2f7' },
  { id: 'deep_sapphire', name: '深空苍蓝', hex: '#6cb8ff' },
  { id: 'emerald_night', name: '黑金翡翠绿', hex: '#63d6a9' },
  { id: 'nebula_violet', name: '暗夜星云紫', hex: '#b695ff' },
];

export type PanelTab = 'theme' | 'visual' | 'audio' | 'system';


export const SwitchRow: React.FC<{
  title: string;
  desc?: string;
  on: boolean;
  onToggle: () => void;
  testId?: string;
}> = ({ title, desc, on, onToggle, testId }) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 14,
      padding: '11px 14px',
      borderRadius: 12,
      background: 'rgba(255,255,255,0.045)',
      border: '1px solid rgba(255,255,255,0.07)',
    }}
  >
    <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <span style={{ fontSize: 13, color: '#f7f4ee' }}>{title}</span>
      {desc && <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>{desc}</span>}
    </span>
    <button
      type="button"
      role="switch"
      aria-checked={on}
      data-testid={testId}
      className={`mh-switch ${on ? 'is-on' : ''}`}
      aria-label={title}
      onClick={onToggle}
    />
  </div>
);


export const formatCountdown = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

export interface ScenePanelScrubProps {
  scrubLabelProps: (key: string, isGlass?: boolean) => {
    'data-scrub-active': 'true' | undefined;
    'data-scrub-glass': 'true' | undefined;
  };
  scrubInputProps: (key: string) => {
    onPointerDown: () => void;
    onMouseDown: () => void;
    onTouchStart: () => void;
    onPointerUp: () => void;
    onMouseUp: () => void;
    onTouchEnd: () => void;
  };
  pickBackdrop: (kind: 'image' | 'video') => Promise<void>;
}
