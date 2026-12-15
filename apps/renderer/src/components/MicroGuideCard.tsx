// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import { Sparkles, X } from 'lucide-react';
import type { OnboardingGuideKey } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';

const GUIDE_CONTENT: Record<OnboardingGuideKey, { title: string; body: string }> = {
  spatial_split: {
    title: '3D 分离交互小贴士',
    body: '左键按住拖动可平移歌词，单击空白处激发星尘涟漪；点击工具栏「分离交互」可随时切换空间联动或锁定歌词。',
  },
  stem_mixer: {
    title: '四轨分轨与练唱工坊',
    body: '一键切换 KTV 消人声 / 纯人声提取，支持 ±6 半音独立升降调（FFmpeg librubberband 保速变调）与 R 键单句重听。',
  },
  wallpaper_mode: {
    title: '动态歌词壁纸守护',
    body: '原生支持 Win10 与 Win11 24H2，全屏游戏/视频自动停帧归零 GPU；随时按 Ctrl+Alt+W 或右键托盘图标毫秒退出。',
  },
  video_export: {
    title: '双通道 PV 与透明视频导出',
    body: '通道 A 免 FFmpeg 极速出 MP4；通道 B 自动启用本机 NVENC 硬编及 ProRes/VP9 Alpha 透明视频，支持 9:16 竖屏安全区。',
  },
};

export const MicroGuideCard: React.FC<{
  guideKey: OnboardingGuideKey;
  compact?: boolean;
  style?: React.CSSProperties;
}> = ({ guideKey, compact = false, style }) => {
  const seen = usePlayerStore((s) => Boolean(s.settings.desktop.onboardingSeen?.[guideKey]));
  const isMac = usePlayerStore((s) => Boolean(s.capabilities.isMac));
  const markOnboardingSeen = usePlayerStore((s) => s.markOnboardingSeen);

  if (seen) return null;
  const baseInfo = GUIDE_CONTENT[guideKey];
  const info =
    guideKey === 'video_export' && isMac
      ? {
          title: baseInfo.title,
          body: '通道 A 免 FFmpeg 极速出 MP4；通道 B 自动启用本机 Apple VideoToolbox 硬编及 ProRes/VP9 Alpha 透明视频，支持 9:16 竖屏安全区。',
        }
      : baseInfo;

  return (
    <div
      data-testid={`micro-guide-${guideKey}`}
      onClick={(e) => e.stopPropagation()}
      style={{
        padding: compact ? '8px 10px' : '10px 13px',
        borderRadius: 14,
        background: 'linear-gradient(150deg, rgba(var(--mh-accent-rgb), 0.16), rgba(10, 8, 6, 0.72))',
        border: '1px solid rgba(var(--mh-accent-rgb), 0.42)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.45)',
        display: 'flex',
        alignItems: 'flex-start',
        gap: 9,
        pointerEvents: 'auto',
        ...style,
      }}
    >
      <Sparkles size={14} color="var(--mh-accent)" style={{ flexShrink: 0, marginTop: 2 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--mh-accent-soft)', marginBottom: 3 }}>
          {info.title}
        </div>
        <div style={{ fontSize: 11, color: 'rgba(245, 240, 232, 0.85)', lineHeight: 1.5 }}>
          {info.body}
        </div>
      </div>
      <button
        data-testid={`micro-guide-dismiss-${guideKey}`}
        className="mh-btn mh-btn-ghost"
        style={{ padding: '3px 7px', fontSize: 11, flexShrink: 0 }}
        onClick={() => void markOnboardingSeen(guideKey)}
        title="不再提示（可在设置中重置引导）"
      >
        <X size={12} /> 知道了
      </button>
    </div>
  );
};
