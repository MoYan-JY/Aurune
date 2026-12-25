// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Clock,
  Download,
  FolderOpen,
  Heart,
  Image as ImageIcon,
  ListMusic,
  LogIn,
  LogOut,
  Music,
  Pencil,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react';
import type { ProviderId } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { AvatarCropModal } from './AvatarCropModal';
import { PlatformLogoBadge } from './PlatformBadge';
import { usePlayerStore } from '../stores/usePlayerStore';

function formatDurationHm(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export const MeCenterDrawer: React.FC = () => {
  const open = usePlayerStore((s) => s.mePanelOpen);
  const setOpen = usePlayerStore((s) => s.setMePanelOpen);
  const meCenterTarget = usePlayerStore((s) => s.meCenterTarget);
  const clearMeCenterTarget = usePlayerStore((s) => s.clearMeCenterTarget);
  const setScenePanelOpen = usePlayerStore((s) => s.setScenePanelOpen);
  const setWrappedModalOpen = usePlayerStore((s) => s.setWrappedModalOpen);
  const navigate = usePlayerStore((s) => s.navigate);
  const settings = usePlayerStore((s) => s.settings);
  const tracks = usePlayerStore((s) => s.tracks);
  const playlists = usePlayerStore((s) => s.playlists);
  const listeningSummary = usePlayerStore((s) => s.listeningSummary);
  const providerAccounts = usePlayerStore((s) => s.providerAccounts);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const isWebStatic = capabilities.runtime === 'web_static';

  const importAudioFiles = usePlayerStore((s) => s.importAudioFiles);
  const importAudioFolder = usePlayerStore((s) => s.importAudioFolder);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const pickCurrentTrackCover = usePlayerStore((s) => s.pickCurrentTrackCover);
  const refreshLibrary = usePlayerStore((s) => s.refreshLibrary);
  const loginProvider = usePlayerStore((s) => s.loginProvider);
  const syncProviderPlaylists = usePlayerStore((s) => s.syncProviderPlaylists);
  const syncAllProviders = usePlayerStore((s) => s.syncAllProviders);
  const logoutProvider = usePlayerStore((s) => s.logoutProvider);
  const userAvatarUrl = usePlayerStore((s) => s.userAvatarUrl);
  const updateUserProfile = usePlayerStore((s) => s.updateUserProfile);
  const saveUserAvatarDataUrl = usePlayerStore((s) => s.saveUserAvatarDataUrl);
  const clearUserAvatar = usePlayerStore((s) => s.clearUserAvatar);
  const importProfileFromProvider = usePlayerStore((s) => s.importProfileFromProvider);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [rescanningCovers, setRescanningCovers] = useState(false);

  // User Profile inline edit & Avatar cropper state (collapsed by default; click edit icon to open)
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [nicknameInput, setNicknameInput] = useState(settings.profile?.nickname ?? '');
  const [signatureInput, setSignatureInput] = useState(settings.profile?.signature ?? '在星港聆听此刻');
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null);
  const [importingProviderProfile, setImportingProviderProfile] = useState(false);

  useEffect(() => {
    if (!open) {
      setEditingProfile(false);
      return;
    }
    setNicknameInput(settings.profile?.nickname ?? '');
    setSignatureInput(settings.profile?.signature ?? '在星港聆听此刻');
  }, [open, settings.profile?.nickname, settings.profile?.signature]);

  useEffect(() => {
    if (!open || !meCenterTarget) return;
    clearMeCenterTarget();
  }, [open, meCenterTarget, clearMeCenterTarget]);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 185);
  if (!shouldRender) return null;

  const favCount = tracks.filter((t) => t.isFavorite).length;

  const handleRescanCovers = async () => {
    if (rescanningCovers) return;
    setRescanningCovers(true);
    try {
      const rep = await window.meloharbor.libraryRescanMissingCovers();
      await refreshLibrary();
      const srcNames: Record<string, string> = {
        local: '本地',
        navidrome: 'NAS',
        netease: '网易云',
        kugou: '酷狗',
        qq: 'QQ',
        qishui: '汽水',
      };
      const detail = rep.bySource
        ? Object.entries(rep.bySource)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => `${srcNames[k] || k} ${n}`)
            .join(' · ')
        : '';
      pushToast(
        rep.extracted > 0
          ? `已同步 ${rep.extracted} 首歌曲封面${detail ? `（${detail}）` : ''}`
          : `已检查 ${rep.checked} 首曲目，全平台歌曲封面均已就绪`,
        rep.extracted > 0 ? 'success' : 'info'
      );
    } finally {
      setRescanningCovers(false);
    }
  };

  return (
    <MeloGlass
      dense
      data-testid="me-panel"
      className={`mh-presence-drawer${isExiting ? ' is-exiting' : ''}`}
      style={{
        position: 'fixed',
        top: 66,
        right: 22,
        bottom: 94,
        width: 416,
        zIndex: 64,
        padding: 18,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, height: '100%' }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: '50%',
                background: 'rgba(var(--mh-accent-rgb), 0.16)',
                border: '1.5px solid rgba(var(--mh-accent-rgb), 0.52)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                flexShrink: 0,
              }}
            >
              {userAvatarUrl ? (
                <img
                  src={userAvatarUrl}
                  alt={settings.profile?.nickname || '头像'}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              ) : (
                <User size={16} color="var(--mh-accent)" />
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: 15.5,
                  fontWeight: 600,
                  color: '#fffdf8',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {settings.profile?.nickname ? `${settings.profile.nickname} · 个人中心` : '我的 · 个人中心'}
              </div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                {settings.profile?.signature || '曲库档案 · 听歌统计 · 平台账号'}
              </div>
            </div>
          </div>
          <button className="mh-btn mh-btn-ghost" style={{ padding: 5 }} onClick={() => setOpen(false)}>
            <X size={17} />
          </button>
        </div>


        {/* Body */}
        <div
          className="mh-scroll-fade"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
            paddingRight: 4,
            paddingBottom: 48,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
              {/* Personal Profile Card: Managed Circular Avatar + Inline Nickname/Signature */}
              <div
                data-testid="me-profile-card"
                style={{
                  padding: 13,
                  borderRadius: 16,
                  background: 'linear-gradient(155deg, rgba(var(--mh-accent-rgb), 0.11), rgba(255,255,255,0.03))',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <input
                  ref={avatarFileInputRef}
                  data-testid="me-profile-avatar-file-input"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/bmp"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === 'string') {
                        setCropImageSrc(reader.result);
                      }
                    };
                    reader.readAsDataURL(file);
                  }}
                />
                {!editingProfile ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div
                      style={{
                        width: 52,
                        height: 52,
                        borderRadius: '50%',
                        border: '2px solid rgba(var(--mh-accent-rgb), 0.62)',
                        background: 'rgba(12, 10, 8, 0.72)',
                        boxShadow: '0 0 16px rgba(var(--mh-accent-rgb), 0.2)',
                        overflow: 'hidden',
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {userAvatarUrl ? (
                        <img
                          data-testid="me-profile-avatar-img"
                          src={userAvatarUrl}
                          alt={settings.profile?.nickname || '用户头像'}
                          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                        />
                      ) : (
                        <User size={22} color="var(--mh-accent)" />
                      )}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 15,
                          fontWeight: 600,
                          color: '#fffdf8',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {settings.profile?.nickname || '未设置昵称'}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: 'rgba(240,234,224,0.72)',
                          marginTop: 2,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {settings.profile?.signature || '在星港聆听此刻'}
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="me-profile-edit-btn"
                      className="mh-btn mh-btn-ghost"
                      title="编辑个人名片"
                      aria-label="编辑个人名片"
                      style={{
                        width: 34,
                        height: 34,
                        padding: 0,
                        borderRadius: '50%',
                        justifyContent: 'center',
                        border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                        color: 'var(--mh-accent-soft)',
                        flexShrink: 0,
                      }}
                      onClick={() => {
                        setNicknameInput(settings.profile?.nickname ?? '');
                        setSignatureInput(settings.profile?.signature ?? '在星港聆听此刻');
                        setEditingProfile(true);
                      }}
                    >
                      <Pencil size={14} />
                    </button>
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <button
                        type="button"
                        data-testid="me-profile-avatar-btn"
                        onClick={() => avatarFileInputRef.current?.click()}
                        title="点击更换并裁剪个人头像"
                        style={{
                          position: 'relative',
                          width: 58,
                          height: 58,
                          borderRadius: '50%',
                          padding: 0,
                          border: '2px solid rgba(var(--mh-accent-rgb), 0.65)',
                          background: 'rgba(12, 10, 8, 0.72)',
                          boxShadow: '0 0 20px rgba(var(--mh-accent-rgb), 0.24)',
                          overflow: 'hidden',
                          cursor: 'pointer',
                          flexShrink: 0,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {userAvatarUrl ? (
                          <img
                            data-testid="me-profile-avatar-img"
                            src={userAvatarUrl}
                            alt={settings.profile?.nickname || '用户头像'}
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                          />
                        ) : (
                          <User size={24} color="var(--mh-accent)" />
                        )}
                        <span
                          style={{
                            position: 'absolute',
                            bottom: 0,
                            left: 0,
                            right: 0,
                            height: 18,
                            background: 'rgba(0, 0, 0, 0.62)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Camera size={11} color="#fffdf8" />
                        </span>
                      </button>

                      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <input
                            data-testid="me-profile-nickname-input"
                            type="text"
                            inputMode="text"
                            enterKeyHint="done"
                            maxLength={24}
                            value={nicknameInput}
                            onFocus={(e) => {
                              e.currentTarget.scrollIntoView({ block: 'center', behavior: 'smooth' });
                            }}
                            onChange={(e) => setNicknameInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                void updateUserProfile({ nickname: nicknameInput, signature: signatureInput }).then(() =>
                                  setEditingProfile(false)
                                );
                              }
                            }}
                            placeholder="设置你的星港昵称（1–24 字）"
                            style={{
                              flex: 1,
                              minWidth: 0,
                              padding: '6px 10px',
                              borderRadius: 9,
                              background: 'rgba(0,0,0,0.34)',
                              border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                              color: '#fffdf8',
                              fontSize: 13.5,
                              fontWeight: 500,
                              userSelect: 'text',
                              WebkitUserSelect: 'text',
                            }}
                          />
                          <span style={{ fontSize: 10, color: 'var(--mh-mist)', flexShrink: 0 }}>
                            {Array.from(nicknameInput).length}/24
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <input
                            data-testid="me-profile-signature-input"
                            type="text"
                            inputMode="text"
                            enterKeyHint="done"
                            maxLength={48}
                            value={signatureInput}
                            onFocus={(e) => {
                              e.currentTarget.scrollIntoView({ block: 'center', behavior: 'smooth' });
                            }}
                            onChange={(e) => setSignatureInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                void updateUserProfile({ nickname: nicknameInput, signature: signatureInput }).then(() =>
                                  setEditingProfile(false)
                                );
                              }
                            }}
                            placeholder="写一句个性听歌签名…"
                            style={{
                              flex: 1,
                              minWidth: 0,
                              padding: '6px 10px',
                              borderRadius: 9,
                              background: 'rgba(0,0,0,0.28)',
                              border: '1px solid rgba(255,255,255,0.14)',
                              color: 'rgba(240,234,224,0.9)',
                              fontSize: 13,
                              userSelect: 'text',
                              WebkitUserSelect: 'text',
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="mh-btn mh-btn-ghost"
                          style={{ fontSize: 11, padding: '4px 8px' }}
                          onClick={() => avatarFileInputRef.current?.click()}
                        >
                          <Camera size={11} /> 换头像
                        </button>
                        {userAvatarUrl && (
                          <button
                            type="button"
                            data-testid="me-profile-clear-avatar-btn"
                            className="mh-btn mh-btn-ghost"
                            style={{ fontSize: 11, padding: '4px 8px', color: 'var(--mh-mist)' }}
                            onClick={() => void clearUserAvatar()}
                          >
                            <RotateCcw size={11} /> 恢复默认
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="me-profile-import-provider-btn"
                          className="mh-btn mh-btn-ghost"
                          style={{ fontSize: 11, padding: '4px 8px' }}
                          disabled={importingProviderProfile}
                          onClick={async () => {
                            setImportingProviderProfile(true);
                            try {
                              await importProfileFromProvider();
                            } finally {
                              setImportingProviderProfile(false);
                            }
                          }}
                          title="从当前已登录的网易云/酷狗/QQ/汽水音乐账号一键同步昵称与头像"
                        >
                          <Download size={11} /> {importingProviderProfile ? '导入中…' : '导入平台资料'}
                        </button>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          data-testid="me-profile-cancel-btn"
                          className="mh-btn mh-btn-ghost"
                          style={{ fontSize: 11, padding: '4px 9px' }}
                          onClick={() => setEditingProfile(false)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          data-testid="me-profile-save-btn"
                          className="mh-btn mh-btn-gold"
                          style={{ fontSize: 11.5, padding: '4px 12px' }}
                          onClick={async () => {
                            await updateUserProfile({ nickname: nicknameInput, signature: signatureInput });
                            setEditingProfile(false);
                          }}
                        >
                          <Check size={12} /> 保存名片
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 8,
                }}
              >
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.2)',
                  }}
                >
                  <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                    <Music size={11} style={{ verticalAlign: -1, marginRight: 3 }} /> 曲库总数
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 600, color: 'var(--mh-accent)', marginTop: 4 }}>
                    {tracks.length}
                  </div>
                </div>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.2)',
                  }}
                >
                  <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                    <Heart size={11} style={{ verticalAlign: -1, marginRight: 3 }} /> 我喜欢
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 600, color: '#fffdf8', marginTop: 4 }}>{favCount}</div>
                </div>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.2)',
                  }}
                >
                  <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                    <ListMusic size={11} style={{ verticalAlign: -1, marginRight: 3 }} /> 歌单数
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 600, color: '#fffdf8', marginTop: 4 }}>
                    {playlists.length}
                  </div>
                </div>
              </div>

              {listeningSummary && (
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: 14,
                    background: 'rgba(var(--mh-accent-rgb), 0.07)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 12,
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#fffdf8' }}>
                    <Clock size={14} color="var(--mh-accent)" />
                    累计聆听 {formatDurationHm(listeningSummary.totalListenedMs)}
                  </span>
                  <button
                    className="mh-btn mh-btn-ghost"
                    style={{ fontSize: 11, padding: '2px 8px', color: 'var(--mh-accent)' }}
                    onClick={() => {
                      setOpen(false);
                      setWrappedModalOpen(true);
                    }}
                  >
                    时光年鉴 →
                  </button>
                </div>
              )}

              {/* Quick Actions */}
              <div>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>常用操作与曲库维护</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <button
                    className="mh-btn"
                    style={{ fontSize: 12 }}
                    onClick={() => {
                      setOpen(false);
                      navigate('library');
                    }}
                  >
                    <Music size={13} color="var(--mh-accent)" /> 打开音乐曲库
                  </button>
                  <button
                    className="mh-btn"
                    style={{ fontSize: 12 }}
                    onClick={() => {
                      setOpen(false);
                      setScenePanelOpen(true);
                    }}
                  >
                    <SlidersHorizontal size={13} color="var(--mh-accent)" /> 空间调景&amp;设置
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void importAudioFiles()}>
                    <FolderOpen size={13} /> 导入本地歌曲
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void importAudioFolder()}>
                    <FolderOpen size={13} /> 导入音乐文件夹
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void pickBackgroundImage()}>
                    <ImageIcon size={13} color="var(--mh-accent)" /> 导入舞台背景图
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void pickCurrentTrackCover()}>
                    <ImageIcon size={13} /> 替换当前歌封面
                  </button>
                </div>
                <button
                  data-testid="me-rescan-covers-btn"
                  className="mh-btn mh-btn-gold"
                  style={{ width: '100%', fontSize: 12, marginTop: 8 }}
                  disabled={rescanningCovers}
                  title="一键同步网易云 / 酷狗 / QQ / 汽水 / 本地 / NAS 全平台歌曲封面并缓存到本地"
                  onClick={() => void handleRescanCovers()}
                >
                  <RefreshCw size={13} />{' '}
                  {rescanningCovers ? '正在同步全平台歌曲封面…' : '一键同步全平台歌曲封面'}
                </button>
              </div>

              {/* Multi-Platform Accounts */}
              <div style={{ borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.16)', paddingTop: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                    {isWebStatic
                      ? '平台账号授权（当前纯静态网页模式）'
                      : '我的平台账号授权（支持四平台同时登录同步）'}
                  </span>
                  {capabilities.supportsProviders && (
                    <button
                      className="mh-btn"
                      style={{ fontSize: 11, padding: '3px 8px' }}
                      onClick={() => void syncAllProviders()}
                    >
                      <RefreshCw size={11} /> 全部同步
                    </button>
                  )}
                </div>
                {isWebStatic && (
                  <div
                    data-testid="me-web-static-provider-hint"
                    style={{
                      padding: '9px 11px',
                      borderRadius: 11,
                      marginBottom: 8,
                      background: 'rgba(var(--mh-accent-rgb), 0.08)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                      fontSize: 11.5,
                      color: 'var(--mh-mist)',
                      lineHeight: 1.5,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <span>
                      受浏览器跨域（CORS）安全策略限制，纯静态网页版可直接导入本地无损曲库并直连私有 Navidrome NAS；如需四大平台扫码登录，可在「设置 → 系统」配置自托管伴生网关或下载 Windows 桌面版。
                    </span>
                    <button
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 11, padding: '4px 10px', alignSelf: 'flex-start' }}
                      onClick={() =>
                        void window.meloharbor.openExternalUrl('https://github.com/MoYan-JY/Aurune/releases/latest')
                      }
                    >
                      <Download size={11} /> 下载 Windows 完整版
                    </button>
                  </div>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  {(['netease', 'kugou', 'qq', 'qishui'] as ProviderId[]).map((pid) => {
                    const acc = providerAccounts.find((a) => a.provider === pid);
                    const labels: Record<ProviderId, string> = {
                      netease: '网易云音乐',
                      kugou: '酷狗音乐',
                      qq: 'QQ 音乐',
                      qishui: '汽水音乐',
                      navidrome: 'Navidrome NAS',
                    };
                    return (
                      <div
                        key={pid}
                        style={{
                          padding: '9px 12px',
                          borderRadius: 12,
                          background: 'rgba(255,255,255,0.03)',
                          border: '1px solid rgba(var(--mh-accent-rgb), 0.18)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: '#fffdf8' }}>
                            <PlatformLogoBadge source={pid} size={15} />
                            {labels[pid]}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--mh-text-muted)' }}>
                            {acc?.loggedIn
                              ? `已授权：${acc.nickname || acc.userId}`
                              : isWebStatic
                                ? '需伴生网关或桌面版'
                                : capabilities.isAndroid
                                  ? '未登录 · Android Keystore 安全隔离'
                                  : capabilities.isMac
                                    ? '未登录 · macOS Keychain 安全隔离'
                                    : '未登录 · DPAPI 安全隔离'}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 5 }}>
                          {!acc?.loggedIn ? (
                            <button
                              className="mh-btn"
                              style={{ fontSize: 11, padding: '4px 10px', opacity: isWebStatic ? 0.65 : 1 }}
                              onClick={() => {
                                if (isWebStatic) {
                                  pushToast('纯静态网页版受 CORS 限制，请在「设置 → 系统」填入伴生网关或下载桌面版', 'info');
                                  return;
                                }
                                void loginProvider(pid);
                              }}
                            >
                              <LogIn size={11} /> {isWebStatic ? '需网关' : '登录'}
                            </button>
                          ) : (
                            <>
                              <button
                                className="mh-btn"
                                style={{ fontSize: 11, padding: '4px 8px' }}
                                onClick={() => void syncProviderPlaylists(pid)}
                              >
                                同步
                              </button>
                              <button
                                className="mh-btn"
                                style={{ fontSize: 11, padding: '4px 8px', color: '#f3a48e' }}
                                onClick={() => void logoutProvider(pid)}
                              >
                                <LogOut size={11} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
        </div>
      </div>

      {/* 1:1 Circular Avatar Cropper Modal */}
      <AvatarCropModal
        imageSrc={cropImageSrc}
        onCancel={() => setCropImageSrc(null)}
        onConfirm={async (croppedDataUrl) => {
          const ok = await saveUserAvatarDataUrl(croppedDataUrl);
          if (ok) setCropImageSrc(null);
        }}
      />
    </MeloGlass>
  );
};
