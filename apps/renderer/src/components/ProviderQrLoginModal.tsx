// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRetainedPresence } from '../hooks/useAnimatedPresence';
import { ExternalLink, Globe, Loader2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import QRCode from 'qrcode';

type QrProvider = 'netease' | 'kugou' | 'qishui';

interface QrCreateRes {
  provider: QrProvider;
  key: string;
  qrImageUrl?: string;
  qrContentUrl?: string;
  statusText: string;
  subText: string;
}

interface QrPollRes {
  state: 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'error';
  statusText: string;
  subText: string;
  nickname?: string;
  credential?: unknown;
}

interface QrSessionLike {
  create(): Promise<QrCreateRes>;
  poll(): Promise<QrPollRes>;
  cancel(): Promise<void>;
}

interface AndroidQrBridgeLike {
  androidRegisterQrModalMounted?: (mounted: boolean) => void;
  androidCreateQrSession?: (provider: QrProvider) => QrSessionLike;
  androidSubmitQrResult?: (
    requestId: string,
    result: { credential?: unknown; fallbackToWeb?: boolean; cancelled?: boolean }
  ) => void;
  androidSaveQrAndOpenApp?: (
    provider: QrProvider,
    qrDataUrl?: string,
    targetApp?: 'netease' | 'kugou' | 'qq' | 'wechat' | 'qishui' | 'douyin'
  ) => Promise<{ saved: boolean; opened: boolean }>;
  onEvent?: (channel: string, listener: (payload: unknown) => void) => () => void;
}

const PROVIDER_THEME: Record<
  QrProvider,
  {
    name: string;
    badge: string;
    badgeBg: string;
    badgeColor: string;
    accent: string;
    subtitle: string;
    footer: string;
    appLabel: string;
    allowWebFallback: boolean;
  }
> = {
  netease: {
    name: '网易云音乐 · 官方授权',
    badge: '云',
    badgeBg: 'linear-gradient(135deg, #e53935, #c62828)',
    badgeColor: '#ffffff',
    accent: '#e6c37a',
    subtitle: '支持一键存码打开网易云，或免扫码手机号登录',
    footer: '支持「我喜欢的音乐」及全部自建/收藏歌单完整同步',
    appLabel: '网易云音乐',
    allowWebFallback: true,
  },
  kugou: {
    name: '酷狗音乐 · 官方授权',
    badge: 'K',
    badgeBg: 'linear-gradient(135deg, #2196f3, #1565c0)',
    badgeColor: '#ffffff',
    accent: '#e6c37a',
    subtitle: '本机一键存码打开酷狗扫一扫，或切换网页手机号登录',
    footer: '支持「我喜欢」与全部自建/收藏云歌单同步',
    appLabel: '酷狗音乐',
    allowWebFallback: true,
  },
  qishui: {
    name: '汽水音乐 · 官方授权',
    badge: '汽',
    badgeBg: 'linear-gradient(135deg, #12ef9f, #06b6d4)',
    badgeColor: '#04130f',
    accent: '#7ef7cd',
    subtitle: '存码后使用抖音或汽水音乐扫一扫确认，切回自动同步',
    footer: '支持「我喜欢」、自建/收藏歌单完整同步与逐字歌词',
    appLabel: '抖音 / 汽水',
    allowWebFallback: false,
  },
};

/**
 * Renders any QR image/data URL onto a crisp 640x640 pure-white padded canvas (56px quiet zone)
 * with nearest-neighbor scaling so Android scanners (Douyin / KuGou / NetEase) recognize it in <0.1s!
 */
async function buildCrispPaddedQrDataUrl(rawSrc: string): Promise<string> {
  if (typeof document === 'undefined' || !rawSrc) return rawSrc;
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 640;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawSrc);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, 640, 640);
        ctx.imageSmoothingEnabled = false;
        const pad = 56;
        ctx.drawImage(img, pad, pad, 640 - pad * 2, 640 - pad * 2);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(rawSrc);
      }
    };
    img.onerror = () => resolve(rawSrc);
    img.src = rawSrc;
  });
}

export const ProviderQrLoginModal: React.FC = () => {
  const [activeReq, setActiveReq] = useState<{ requestId: string; provider: QrProvider } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [statusText, setStatusText] = useState<string>('正在生成官方授权二维码…');
  const [subText, setSubText] = useState<string>('请稍候片刻');
  const [state, setState] = useState<'loading' | 'waiting' | 'scanned' | 'expired' | 'error'>('loading');

  const sessionRef = useRef<QrSessionLike | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const pollNowRef = useRef<(() => Promise<void>) | null>(null);
  const activeReqRef = useRef<{ requestId: string; provider: QrProvider } | null>(null);

  const getBridge = (): AndroidQrBridgeLike | null => {
    if (typeof window === 'undefined') return null;
    return (window.meloharbor as unknown as AndroidQrBridgeLike | undefined) ?? null;
  };

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const closeModal = useCallback(
    (result: { credential?: unknown; fallbackToWeb?: boolean; cancelled?: boolean }) => {
      stopPolling();
      const sess = sessionRef.current;
      sessionRef.current = null;
      if (sess) {
        void sess.cancel().catch(() => {});
      }
      const req = activeReqRef.current;
      activeReqRef.current = null;
      setActiveReq(null);
      if (req) {
        getBridge()?.androidSubmitQrResult?.(req.requestId, result);
      }
    },
    [stopPolling]
  );

  const loadQr = useCallback(
    async (provider: QrProvider) => {
      stopPolling();
      const prevSess = sessionRef.current;
      if (prevSess) {
        void prevSess.cancel().catch(() => {});
      }
      const bridge = getBridge();
      if (!bridge?.androidCreateQrSession) {
        setState('error');
        setStatusText('当前运行环境不支持内置扫码登录');
        setSubText('请尝试使用网页授权');
        return;
      }

      setState('loading');
      setQrDataUrl('');
      setStatusText('正在连接官方授权服务…');
      setSubText('请稍候片刻');

      const session = bridge.androidCreateQrSession(provider);
      sessionRef.current = session;

      try {
        const created = await session.create();
        if (sessionRef.current !== session) return;
        let dataUrl = created.qrImageUrl || '';
        if (!dataUrl && created.qrContentUrl) {
          dataUrl = await QRCode.toDataURL(created.qrContentUrl, {
            width: 260,
            margin: 2,
            errorCorrectionLevel: 'M',
            color: { dark: '#0b0b0c', light: '#ffffff' },
          });
        }
        if (sessionRef.current !== session) return;
        setQrDataUrl(dataUrl);
        setState('waiting');
        setStatusText(created.statusText);
        setSubText(created.subText);

        let polling = false;
        const runPollOnce = async () => {
          if (polling || sessionRef.current !== session) return;
          polling = true;
          try {
            const p = await session.poll();
            if (sessionRef.current !== session) return;
            setStatusText(p.statusText);
            setSubText(p.subText);
            if (p.state === 'scanned') {
              setState('scanned');
            } else if (p.state === 'expired') {
              setState('expired');
              stopPolling();
            } else if (p.state === 'error') {
              setState('error');
              stopPolling();
            } else if (p.state === 'confirmed' && p.credential) {
              closeModal({ credential: p.credential });
            }
          } catch {
            // Keep polling cleanly across transient mobile network hiccups
          } finally {
            polling = false;
          }
        };
        pollNowRef.current = runPollOnce;
        pollTimerRef.current = window.setInterval(() => {
          void runPollOnce();
        }, 1800);
      } catch (err) {
        if (sessionRef.current !== session) return;
        setState('error');
        setStatusText('二维码获取失败');
        setSubText(err instanceof Error ? err.message : String(err));
      }
    },
    [closeModal, stopPolling]
  );

  useEffect(() => {
    const bridge = getBridge();
    if (!bridge?.androidRegisterQrModalMounted || !bridge.onEvent) return;
    bridge.androidRegisterQrModalMounted(true);
    const off = bridge.onEvent('android:qrAuthRequest', (payload) => {
      const req = payload as { requestId?: string; provider?: QrProvider } | null;
      if (!req?.requestId || !req.provider) return;
      if (activeReqRef.current) {
        closeModal({ cancelled: true });
      }
      const next = { requestId: req.requestId, provider: req.provider };
      activeReqRef.current = next;
      setActiveReq(next);
      void loadQr(req.provider);
    });
    return () => {
      off?.();
      bridge.androidRegisterQrModalMounted?.(false);
      stopPolling();
      if (activeReqRef.current) {
        const req = activeReqRef.current;
        activeReqRef.current = null;
        bridge.androidSubmitQrResult?.(req.requestId, { cancelled: true });
      }
    };
  }, [closeModal, loadQr, stopPolling]);

  // Android hardware back gesture & Escape key support (highest priority so Back closes QR modal, not MeCenter underneath!)
  useEffect(() => {
    if (!activeReq) return;
    const win = window as unknown as { __auruneCloseQrModal?: () => boolean };
    win.__auruneCloseQrModal = () => {
      closeModal({ cancelled: true });
      return true;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal({ cancelled: true });
      }
    };
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        void pollNowRef.current?.();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      delete win.__auruneCloseQrModal;
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [activeReq, closeModal]);

  const { value: shownReq, isExiting } = useRetainedPresence(activeReq);
  if (!shownReq || typeof document === 'undefined') return null;
  const theme = PROVIDER_THEME[shownReq.provider];

  return createPortal(
    <div
      data-testid="android-provider-qr-modal"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
      data-provider={shownReq.provider}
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
        background: 'rgba(5, 6, 9, 0.90)',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeModal({ cancelled: true });
        }
      }}
    >
      <div
        className={`mh-presence-modal${isExiting ? ' is-exiting' : ''}`}
        style={{
          position: 'relative',
          width: 'min(372px, 100%)',
          maxHeight: 'min(92dvh, 100%)',
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          WebkitOverflowScrolling: 'touch',
          touchAction: 'pan-y',
          boxSizing: 'border-box',
          padding: '24px 22px 20px',
          borderRadius: 24,
          background:
            'linear-gradient(155deg, rgba(28, 25, 22, 0.98), rgba(10, 10, 12, 0.99))',
          border: `1px solid ${shownReq.provider === 'qishui' ? 'rgba(20, 240, 168, 0.42)' : 'rgba(230, 195, 122, 0.42)'}`,
          boxShadow: '0 28px 64px rgba(0, 0, 0, 0.78), inset 0 1px 0 rgba(255, 255, 255, 0.22)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          color: '#fffdf8',
        }}
      >
        <button
          type="button"
          data-testid="android-qr-close-btn"
          aria-label="关闭扫码登录"
          onClick={() => closeModal({ cancelled: true })}
          style={{
            position: 'absolute',
            top: 14,
            right: 14,
            width: 32,
            height: 32,
            borderRadius: '50%',
            border: '1px solid rgba(255,255,255,0.14)',
            background: 'rgba(255,255,255,0.06)',
            color: '#fffdf8',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
          }}
        >
          <X size={16} />
        </button>

        {/* Brand Title */}
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 9, marginBottom: 6 }}>
          <span
            style={{
              width: 26,
              height: 26,
              borderRadius: 8,
              background: theme.badgeBg,
              color: theme.badgeColor,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: 13,
              flexShrink: 0,
            }}
          >
            {theme.badge}
          </span>
          <span style={{ fontSize: 16, fontWeight: 600, letterSpacing: '0.3px' }}>{theme.name}</span>
        </div>
        <div
          style={{
            fontSize: 11.5,
            color: 'rgba(236, 224, 200, 0.72)',
            marginBottom: 16,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <ShieldCheck size={13} color={theme.accent} />
          <span>{theme.subtitle}</span>
        </div>

        {/* Crisp Centered QR Box */}
        <div
          data-testid="android-qr-box"
          style={{
            position: 'relative',
            width: 216,
            height: 216,
            padding: 12,
            borderRadius: 18,
            background: qrDataUrl ? '#ffffff' : 'rgba(255,255,255,0.06)',
            boxShadow: `0 14px 36px rgba(0,0,0,0.48), 0 0 0 1px ${shownReq.provider === 'qishui' ? 'rgba(20,240,168,0.45)' : 'rgba(230,195,122,0.45)'}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxSizing: 'border-box',
          }}
        >
          {qrDataUrl ? (
            <img
              data-testid="android-qr-image"
              src={qrDataUrl}
              alt={theme.name}
              style={{
                width: '100%',
                height: '100%',
                display: 'block',
                borderRadius: 8,
                opacity: state === 'expired' ? 0.18 : 1,
                filter: state === 'expired' ? 'blur(2px)' : 'none',
              }}
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, color: theme.accent }}>
              {state === 'loading' ? <Loader2 size={28} className="mh-spin" /> : null}
              <span style={{ fontSize: 12 }}>
                {state === 'error' ? '二维码获取失败' : '正在生成官方二维码…'}
              </span>
            </div>
          )}

          {state === 'expired' && (
            <button
              type="button"
              onClick={() => void loadQr(shownReq.provider)}
              style={{
                position: 'absolute',
                inset: 0,
                borderRadius: 18,
                border: 'none',
                background: 'rgba(10, 9, 7, 0.78)',
                color: theme.accent,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={20} />
              <span>二维码已过期</span>
              <span style={{ fontSize: 11.5, opacity: 0.85 }}>点击立即刷新</span>
            </button>
          )}
        </div>

        {/* Live Status */}
        <div
          data-testid="android-qr-status"
          style={{
            marginTop: 16,
            fontSize: 13.5,
            fontWeight: 600,
            color: state === 'error' ? '#ff9c8a' : state === 'scanned' ? '#7ef7cd' : theme.accent,
          }}
        >
          {statusText}
        </div>
        <div
          style={{
            marginTop: 5,
            fontSize: 11.5,
            color: 'rgba(235, 228, 214, 0.68)',
            lineHeight: 1.5,
            minHeight: 18,
          }}
        >
          {subText}
        </div>

        {/* Primary One-Tap Single-Phone Action (Saves 640x640 crisp white-padded QR PNG + opens chosen App!) */}
        {qrDataUrl && state === 'waiting' && (
          <div style={{ marginTop: 14, width: '100%', display: 'flex', gap: 8 }}>
            {shownReq.provider === 'qishui' ? (
              <>
                <button
                  type="button"
                  data-testid="android-qr-save-open-douyin-btn"
                  className="mh-btn mh-btn-gold"
                  style={{
                    flex: 1,
                    justifyContent: 'center',
                    fontSize: 12.5,
                    fontWeight: 600,
                    padding: '10px 10px',
                    borderRadius: 14,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                  }}
                  onClick={async () => {
                    const bridge = getBridge();
                    if (!bridge?.androidSaveQrAndOpenApp) return;
                    const padded = await buildCrispPaddedQrDataUrl(qrDataUrl);
                    const res = await bridge.androidSaveQrAndOpenApp('qishui', padded, 'douyin');
                    setStatusText(res.saved && res.opened ? '已存高清码并打开抖音' : res.saved ? '高清码已存至相册' : '保存失败');
                    setSubText('请在抖音点「扫一扫 → 相册」选第一张图确认授权后切回 Aurune');
                  }}
                >
                  <ExternalLink size={13} />
                  存码打开抖音
                </button>
                <button
                  type="button"
                  data-testid="android-qr-save-open-qishui-btn"
                  className="mh-btn"
                  style={{
                    flex: 1,
                    justifyContent: 'center',
                    fontSize: 12.5,
                    fontWeight: 600,
                    padding: '10px 10px',
                    borderRadius: 14,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                  }}
                  onClick={async () => {
                    const bridge = getBridge();
                    if (!bridge?.androidSaveQrAndOpenApp) return;
                    const padded = await buildCrispPaddedQrDataUrl(qrDataUrl);
                    const res = await bridge.androidSaveQrAndOpenApp('qishui', padded, 'qishui');
                    setStatusText(res.saved && res.opened ? '已存高清码并打开汽水音乐' : res.saved ? '高清码已存至相册' : '保存失败');
                    setSubText('请在汽水音乐点「扫一扫 → 相册」选第一张图确认授权后切回 Aurune');
                  }}
                >
                  <ExternalLink size={13} />
                  存码打开汽水
                </button>
              </>
            ) : (
              <button
                type="button"
                data-testid="android-qr-save-open-btn"
                className="mh-btn mh-btn-gold"
                style={{
                  width: '100%',
                  justifyContent: 'center',
                  fontSize: 13,
                  fontWeight: 600,
                  padding: '10px 16px',
                  borderRadius: 14,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7,
                }}
                onClick={async () => {
                  const bridge = getBridge();
                  if (!bridge?.androidSaveQrAndOpenApp) return;
                  const padded = await buildCrispPaddedQrDataUrl(qrDataUrl);
                  const res = await bridge.androidSaveQrAndOpenApp(shownReq.provider, padded, shownReq.provider);
                  if (res.saved && res.opened) {
                    setStatusText(`已存高清码并打开${theme.appLabel}`);
                    setSubText('在 App 中点「扫一扫 → 相册」选择第一张图确认后切回 Aurune 即可自动完成登录');
                  } else if (res.saved) {
                    setStatusText('高清二维码已自动保存到手机相册');
                    setSubText(`未检测到已安装的${theme.appLabel}，请手动打开并从相册扫码`);
                  } else {
                    setStatusText('未能自动保存二维码');
                    setSubText('可点击下方「免扫码 · 手机号/网页登录」一步登录');
                  }
                }}
              >
                <ExternalLink size={14} />
                一键存码并打开{theme.appLabel}
              </button>
            )}
          </div>
        )}

        {/* Secondary Actions */}
        <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', width: '100%' }}>
          {theme.allowWebFallback && (
            <button
              type="button"
              data-testid="android-qr-web-fallback-btn"
              className="mh-btn"
              style={{ fontSize: 12, padding: '7px 13px', borderRadius: 999, display: 'inline-flex', alignItems: 'center', gap: 5 }}
              onClick={() => closeModal({ fallbackToWeb: true })}
            >
              <Globe size={13} />
              免扫码 · 手机号/网页登录
            </button>
          )}

          <button
            type="button"
            data-testid="android-qr-refresh-btn"
            className="mh-btn mh-btn-ghost"
            style={{ fontSize: 12, padding: '7px 12px', borderRadius: 999, display: 'inline-flex', alignItems: 'center', gap: 5 }}
            onClick={() => void loadQr(shownReq.provider)}
          >
            <RefreshCw size={12} />
            刷新
          </button>

          <button
            type="button"
            data-testid="android-qr-cancel-btn"
            className="mh-btn mh-btn-ghost"
            style={{ fontSize: 12, padding: '7px 12px', borderRadius: 999 }}
            onClick={() => closeModal({ cancelled: true })}
          >
            取消
          </button>
        </div>

        <div style={{ marginTop: 14, fontSize: 10.5, color: 'rgba(230, 214, 184, 0.48)' }}>
          {theme.footer}
        </div>
      </div>
    </div>,
    document.body
  );
};
