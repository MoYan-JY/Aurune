// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import { ShieldCheck } from 'lucide-react';

export const ANDROID_PRIVACY_CONSENT_KEY = 'aurune_android_privacy_consent_v1';

export function hasAndroidPrivacyConsent(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(ANDROID_PRIVACY_CONSENT_KEY) === 'accepted';
  } catch {
    return false;
  }
}

export const AndroidPrivacyConsentModal: React.FC<{
  onAccept: () => void;
  onOfflineOnly: () => void;
  isExiting?: boolean;
}> = ({ onAccept, onOfflineOnly, isExiting = false }) => {
  return (
    <div
      data-testid="android-privacy-consent-modal"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="android-privacy-title"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(14px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(14px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(14px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(14px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
        boxSizing: 'border-box',
        background: 'rgba(6, 6, 8, 0.72)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
      }}
    >
      <div
        className={`mh-liquid-surface mh-presence-modal${isExiting ? ' is-exiting' : ''}`}
        style={{
          width: '100%',
          maxWidth: 440,
          maxHeight: 'min(90dvh, 100%)',
          borderRadius: 22,
          padding: '20px 20px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          color: '#fffdf8',
          boxSizing: 'border-box',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 12,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(var(--mh-accent-rgb), 0.16)',
              border: '1px solid rgba(var(--mh-accent-rgb), 0.35)',
              color: 'var(--mh-accent)',
            }}
          >
            <ShieldCheck size={20} />
          </div>
          <div>
            <div id="android-privacy-title" style={{ fontSize: 16, fontWeight: 700, letterSpacing: 0.2 }}>
              隐私保护与权限使用说明
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--mh-mist)', marginTop: 2 }}>
              Aurune 严格遵循最小权限与本地优先原则
            </div>
          </div>
        </div>

        <div
          style={{
            fontSize: 12.5,
            lineHeight: 1.65,
            color: 'rgba(255, 252, 244, 0.86)',
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
            padding: '10px 12px',
            borderRadius: 14,
            background: 'rgba(255, 255, 255, 0.04)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          <p style={{ margin: '0 0 8px' }}>
            在您点击「同意并继续」之前，Aurune 不会发起任何联网更新检查或位置定位请求。继续使用即表示您了解以下权限用途：
          </p>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <li>
              <strong>本地音频读取</strong>：仅在您点击扫描本地音乐时读取设备音频文件与同目录歌词，不上传任何本地文件。
            </li>
            <li>
              <strong>网络与版本更新</strong>：仅用于加载您主动登录的音乐服务、在线歌词及校验 Ed25519 签名的应用更新。
            </li>
            <li>
              <strong>位置天气（默认关闭）</strong>：不静默采集设备位置；仅当您在「系统设置」主动开启定位或手动输入城市时查询开源气象接口 Open-Meteo。
            </li>
            <li>
              <strong>悬浮歌词与授权跳转</strong>：悬浮窗权限与官方客户端登录跳转均仅在您主动点击对应功能时按需触发。
            </li>
            <li>
              <strong>安全存储</strong>：账号凭据均通过 Android Keystore 硬件加密保存于本机，退出登录即彻底清除。
            </li>
          </ul>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, marginTop: 2, flexShrink: 0 }}>
          <button
            type="button"
            data-testid="android-privacy-offline-btn"
            className="mh-btn mh-btn-ghost"
            style={{ fontSize: 12.5, padding: '8px 14px', borderRadius: 999 }}
            onClick={onOfflineOnly}
          >
            仅离线浏览
          </button>
          <button
            type="button"
            data-testid="android-privacy-accept-btn"
            className="mh-btn mh-btn-gold"
            style={{ fontSize: 12.5, padding: '8px 18px', borderRadius: 999, fontWeight: 600 }}
            onClick={onAccept}
          >
            同意并继续
          </button>
        </div>
      </div>
    </div>
  );
};
