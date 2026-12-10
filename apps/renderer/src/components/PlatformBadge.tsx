// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import type { Track, TrackSource } from '@meloharbor/shared';

export const PLATFORM_DISPLAY_NAME: Record<TrackSource, string> = {
  local: '本地曲库',
  navidrome: 'Navidrome NAS',
  netease: '网易云音乐',
  kugou: '酷狗音乐',
  qq: 'QQ 音乐',
  qishui: '汽水音乐',
  mod: '扩展 Mod 音源',
};

/**
 * Extracts the concise dynamic Mod source badge from any Mod-sourced Track's `providerMeta`,
 * keeping Aurune 100% Mod-agnostic (zero hardcoded Mod IDs).
 */
export function getTrackModBadgeLabel(track?: Track | null): string | undefined {
  if (!track || track.source !== 'mod') return undefined;
  const meta = (track.providerMeta ?? {}) as Record<string, unknown>;
  const badge = typeof meta.modBadge === 'string' && meta.modBadge.trim() ? meta.modBadge.trim() : '';
  if (badge) return badge;
  const modName = typeof meta.modName === 'string' && meta.modName.trim() ? meta.modName.trim() : '';
  const sourceLabel =
    typeof meta.sourceLabel === 'string' && meta.sourceLabel.trim() ? meta.sourceLabel.trim() : '';
  if (modName && sourceLabel) return `${modName} · ${sourceLabel}`;
  if (modName) return modName;
  const modId = typeof meta.modId === 'string' && meta.modId.trim() ? meta.modId.trim() : '';
  if (modId) return `Mod · ${modId}`;
  return 'Mod';
}

interface PlatformLogoBadgeProps {
  source: TrackSource;
  size?: number;
  title?: string;
  /** Optional dynamic pill label (used when source === 'mod' to identify the exact Mod / sub-source) */
  badgeLabel?: string;
  onClick?: (e: React.MouseEvent) => void;
}

/**
 * Clean-room original geometric vector platform source emblems displayed inline after song titles:
 * - NetEase: Crimson circular vinyl-note emblem
 * - KuGou: Sapphire blue K-wave emblem
 * - QQ Music: Emerald-gold circular note emblem
 * - Local: Black-gold Hi-Res disc emblem
 */
export const PlatformLogoBadge: React.FC<PlatformLogoBadgeProps> = ({
  source,
  size = 16,
  title,
  badgeLabel,
  onClick,
}) => {
  const label = title || (source === 'mod' && badgeLabel ? `Mod 音源：${badgeLabel}` : `来源：${PLATFORM_DISPLAY_NAME[source]}`);

  const renderSvg = () => {
    if (source === 'mod') {
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="mh-mod-src-grad" x1="1" y1="1" x2="19" y2="19" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#9D7CFF" />
              <stop offset="100%" stopColor="#5B3FD8" />
            </linearGradient>
          </defs>
          <rect x="0.8" y="0.8" width="18.4" height="18.4" rx="5.4" fill="url(#mh-mod-src-grad)" />
          <path
            d="M10 4.2L11.55 8.45L15.8 10L11.55 11.55L10 15.8L8.45 11.55L4.2 10L8.45 8.45L10 4.2Z"
            fill="#FFF7E2"
          />
        </svg>
      );
    }

    if (source === 'netease') {
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="9.2" fill="#E60026" />
          <path
            d="M11.6 4.8C10.5 4.9 9.7 5.8 9.9 7.1L10.8 11.4C11 12.2 10.4 13 9.5 13C8.5 13 7.8 12.2 7.8 11.2C7.8 9.9 8.9 8.9 10.4 8.9C12.1 8.9 13.5 10.1 13.5 11.7C13.5 13.6 11.9 15 9.8 15C7.3 15 5.4 13.1 5.4 10.7C5.4 8.4 7.1 6.7 9.4 6.5"
            stroke="#FFFFFF"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12.9" cy="5.5" r="1.15" fill="#FFFFFF" />
        </svg>
      );
    }

    if (source === 'kugou') {
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <rect x="0.8" y="0.8" width="18.4" height="18.4" rx="5.2" fill="#1E88FF" />
          <path
            d="M6.8 5.2V14.8M13.5 5.5L8.2 10.1L13.8 14.8"
            stroke="#FFFFFF"
            strokeWidth="2.15"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    }

    if (source === 'qq') {
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="9.2" fill="#12C968" />
          <path
            d="M12.6 5.4V12.2C12.6 13.5 11.4 14.5 9.9 14.5C8.5 14.5 7.4 13.6 7.4 12.4C7.4 11.2 8.5 10.3 9.9 10.3C10.5 10.3 11 10.5 11.4 10.8V6.4L14.4 5.6V7.5L12.6 8"
            fill="#FFE249"
          />
          <path
            d="M11.6 5.8L14.4 5.1V7.3L11.6 8V12.4C11.6 13.5 10.6 14.3 9.4 14.3C8.2 14.3 7.3 13.5 7.3 12.4C7.3 11.3 8.2 10.5 9.4 10.5C10.1 10.5 10.7 10.8 11.1 11.2V5.8H11.6Z"
            fill="#FFFFFF"
            fillOpacity="0.92"
          />
        </svg>
      );
    }

    if (source === 'qishui') {
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="mh-qs-grad" x1="2" y1="2" x2="18" y2="18" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#00F0B5" />
              <stop offset="100%" stopColor="#00B4D8" />
            </linearGradient>
          </defs>
          <rect x="0.8" y="0.8" width="18.4" height="18.4" rx="5.6" fill="url(#mh-qs-grad)" />
          <path
            d="M11.8 5.2V12.1C11.8 13.5 10.7 14.6 9.2 14.6C7.8 14.6 6.8 13.7 6.8 12.5C6.8 11.3 7.8 10.4 9.2 10.4C9.8 10.4 10.3 10.6 10.7 10.9V6.1L14.2 5.2V7.2L11.8 7.8"
            fill="#071B1E"
          />
          <circle cx="6.2" cy="6.4" r="1.25" fill="#FFFFFF" fillOpacity="0.92" />
          <circle cx="14.4" cy="13.4" r="0.95" fill="#FFFFFF" fillOpacity="0.82" />
        </svg>
      );
    }

    if (source === 'navidrome') {
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <rect x="0.8" y="0.8" width="18.4" height="18.4" rx="5.2" fill="#0B5ED7" />
          <circle cx="10" cy="10" r="6" stroke="#FFFFFF" strokeWidth="1.4" strokeOpacity="0.9" />
          <circle cx="10" cy="10" r="2.2" fill="#E6C37A" />
        </svg>
      );
    }

    // Local lossless / local library obsidian-gold disc emblem
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <circle cx="10" cy="10" r="8.8" fill="#17130C" stroke="#E6C37A" strokeWidth="1.4" />
        <circle cx="10" cy="10" r="4.8" stroke="#E6C37A" strokeOpacity="0.45" strokeWidth="1" />
        <circle cx="10" cy="10" r="2.1" fill="#E6C37A" />
      </svg>
    );
  };

  if (source === 'mod' && badgeLabel) {
    return (
      <span
        data-testid="platform-logo-mod"
        data-source="mod"
        title={label}
        onClick={onClick}
        role={onClick ? 'button' : undefined}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          padding: '1px 6px 1px 2px',
          borderRadius: 999,
          background: 'rgba(134, 98, 240, 0.22)',
          border: '1px solid rgba(176, 146, 255, 0.42)',
          color: '#ece2ff',
          fontSize: Math.max(9.5, Math.min(11, size - 4)),
          fontWeight: 500,
          lineHeight: 1.2,
          flexShrink: 0,
          verticalAlign: 'middle',
          whiteSpace: 'nowrap',
          cursor: onClick ? 'pointer' : 'default',
          filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.45))',
          transition: 'transform 140ms ease, filter 140ms ease',
        }}
      >
        {renderSvg()}
        <span>{badgeLabel}</span>
      </span>
    );
  }

  return (
    <span
      data-testid={`platform-logo-${source}`}
      data-source={source}
      title={label}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        flexShrink: 0,
        verticalAlign: 'middle',
        cursor: onClick ? 'pointer' : 'default',
        filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.55))',
        transition: 'transform 140ms ease, filter 140ms ease',
      }}
    >
      {renderSvg()}
    </span>
  );
};
