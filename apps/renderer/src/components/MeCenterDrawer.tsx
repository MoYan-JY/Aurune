// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Camera,
  Check,
  Clock,
  Cpu,
  Download,
  FolderOpen,
  Heart,
  Image as ImageIcon,
  ListMusic,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  Music,
  Palette,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Upload,
  User,
  Volume2,
  X,
} from 'lucide-react';
import type { EqPresetId, InstallFlavor, ProviderId, QualityTier } from '@meloharbor/shared';
import { APP_VERSION, DEFAULT_UPDATE_SETTINGS, EQ_FREQUENCIES, EQ_PRESETS } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { AvatarCropModal } from './AvatarCropModal';
import { OpenSourceNoticesCard } from './OpenSourceNoticesCard';
import { PlatformLogoBadge } from './PlatformBadge';
import { usePlayerStore, type MeCenterTabId } from '../stores/usePlayerStore';

const FLAVOR_BADGE: Record<InstallFlavor, string> = {
  nsis: 'NSIS 安装版',
  portable_exe: '单文件便携版',
  portable_zip: '绿色解压版',
  dev: '开发运行态',
};

type MeTab = MeCenterTabId;

const THEME_PRESETS = [
  { id: 'black_gold', name: '黑金典藏（默认）', hex: '#e6c37a' },
  { id: 'champagne_rose', name: '黑曜玫瑰金', hex: '#e8a2ad' },
  { id: 'obsidian_white', name: '极简星银白', hex: '#f2f2f7' },
  { id: 'deep_sapphire', name: '深空苍蓝', hex: '#6cb8ff' },
  { id: 'emerald_night', name: '黑金翡翠绿', hex: '#63d6a9' },
  { id: 'nebula_violet', name: '暗夜星云紫', hex: '#b695ff' },
];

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
  const sleepTimer = usePlayerStore((s) => s.sleepTimer);
  const desktopLyricsOpen = usePlayerStore((s) => s.desktopLyricsOpen);
  const desktopLyricsLocked = usePlayerStore((s) => s.desktopLyricsLocked);
  const miniCapsuleOpen = usePlayerStore((s) => s.miniCapsuleOpen);
  const perfHudOpen = usePlayerStore((s) => s.perfHudOpen);

  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const importAudioFiles = usePlayerStore((s) => s.importAudioFiles);
  const importAudioFolder = usePlayerStore((s) => s.importAudioFolder);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const pickCurrentTrackCover = usePlayerStore((s) => s.pickCurrentTrackCover);
  const refreshLibrary = usePlayerStore((s) => s.refreshLibrary);
  const loginProvider = usePlayerStore((s) => s.loginProvider);
  const syncProviderPlaylists = usePlayerStore((s) => s.syncProviderPlaylists);
  const syncAllProviders = usePlayerStore((s) => s.syncAllProviders);
  const logoutProvider = usePlayerStore((s) => s.logoutProvider);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const toggleDesktopLyrics = usePlayerStore((s) => s.toggleDesktopLyrics);
  const toggleDesktopLyricsLock = usePlayerStore((s) => s.toggleDesktopLyricsLock);
  const toggleMiniCapsule = usePlayerStore((s) => s.toggleMiniCapsule);
  const setPerfHudOpen = usePlayerStore((s) => s.setPerfHudOpen);
  const userAvatarUrl = usePlayerStore((s) => s.userAvatarUrl);
  const updaterState = usePlayerStore((s) => s.updaterState);
  const setUpdateModalOpen = usePlayerStore((s) => s.setUpdateModalOpen);
  const checkForUpdates = usePlayerStore((s) => s.checkForUpdates);
  const downloadUpdate = usePlayerStore((s) => s.downloadUpdate);
  const installUpdateAndRestart = usePlayerStore((s) => s.installUpdateAndRestart);
  const skipAvailableUpdate = usePlayerStore((s) => s.skipAvailableUpdate);
  const updateUpdaterSettings = usePlayerStore((s) => s.updateUpdaterSettings);
  const updateUserProfile = usePlayerStore((s) => s.updateUserProfile);
  const saveUserAvatarDataUrl = usePlayerStore((s) => s.saveUserAvatarDataUrl);
  const clearUserAvatar = usePlayerStore((s) => s.clearUserAvatar);
  const importProfileFromProvider = usePlayerStore((s) => s.importProfileFromProvider);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [tab, setTab] = useState<MeTab>('profile');
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [aiApiKeyInput, setAiApiKeyInput] = useState('');
  const [aiBaseUrl, setAiBaseUrl] = useState(settings.ai.baseUrl);
  const [aiModel, setAiModel] = useState(settings.ai.model);
  const [rescanningCovers, setRescanningCovers] = useState(false);

  // User Profile inline edit & Avatar cropper state
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null);
  const aiConfigSectionRef = useRef<HTMLDivElement | null>(null);
  const aiApiKeyInputRef = useRef<HTMLInputElement | null>(null);
  const aiFocusTimerRef = useRef<number | null>(null);
  const aiGlowTimerRef = useRef<number | null>(null);
  const [highlightAiConfig, setHighlightAiConfig] = useState(false);
  const [nicknameInput, setNicknameInput] = useState(settings.profile?.nickname ?? '');
  const [signatureInput, setSignatureInput] = useState(settings.profile?.signature ?? '在星港聆听此刻');
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null);
  const [importingProviderProfile, setImportingProviderProfile] = useState(false);

  // Updater custom feed input
  const updaterCfg = { ...DEFAULT_UPDATE_SETTINGS, ...(settings.desktop.updater ?? {}) };
  const [customFeedInput, setCustomFeedInput] = useState((updaterCfg.customFeedUrls ?? []).join('\n'));
  const [showCustomFeed, setShowCustomFeed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAiBaseUrl(settings.ai.baseUrl);
    setAiModel(settings.ai.model);
    setNicknameInput(settings.profile?.nickname ?? '');
    setSignatureInput(settings.profile?.signature ?? '在星港聆听此刻');
    setCustomFeedInput((settings.desktop.updater?.customFeedUrls ?? []).join('\n'));
    if (navigator.mediaDevices?.enumerateDevices) {
      void navigator.mediaDevices.enumerateDevices().then((devs) => {
        setAudioDevices(devs.filter((d) => d.kind === 'audiooutput'));
      });
    }
  }, [open, settings.ai.baseUrl, settings.ai.model, settings.profile?.nickname, settings.profile?.signature, settings.desktop.updater]);

  useEffect(() => {
    return () => {
      if (aiFocusTimerRef.current !== null) window.clearTimeout(aiFocusTimerRef.current);
      if (aiGlowTimerRef.current !== null) window.clearTimeout(aiGlowTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open || !meCenterTarget) return;
    setTab(meCenterTarget.tab);
    const shouldFocusApiKey = Boolean(meCenterTarget.focusAiApiKey);
    clearMeCenterTarget();

    if (shouldFocusApiKey) {
      setHighlightAiConfig(true);
      const scrollAndFocus = () => {
        if (aiFocusTimerRef.current !== null) window.clearTimeout(aiFocusTimerRef.current);
        aiFocusTimerRef.current = window.setTimeout(() => {
          aiConfigSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          aiApiKeyInputRef.current?.focus();
        }, 120);
      };

      if (settings.ai.mode !== 'openai_compatible') {
        void window.meloharbor
          .aiUpdateConfig({ mode: 'openai_compatible' })
          .then((nextAi) => {
            usePlayerStore.setState((s) => ({ settings: { ...s.settings, ai: nextAi } }));
            scrollAndFocus();
          })
          .catch(() => {
            scrollAndFocus();
          });
      } else {
        scrollAndFocus();
      }

      if (aiGlowTimerRef.current !== null) window.clearTimeout(aiGlowTimerRef.current);
      aiGlowTimerRef.current = window.setTimeout(() => {
        setHighlightAiConfig(false);
      }, 2400);
    }
  }, [open, meCenterTarget, clearMeCenterTarget, settings.ai.mode]);

  if (!open) return null;

  const { visual, audio, desktop, ai } = settings;
  const favCount = tracks.filter((t) => t.isFavorite).length;
  const curAccent = visual.themeAccent || '#e6c37a';
  const curGlassOpacity = typeof visual.glassOpacity === 'number' ? visual.glassOpacity : 0.02;
  const curGlassBlur = typeof visual.glassBlur === 'number' ? visual.glassBlur : 4;

  const handleRescanCovers = async () => {
    if (rescanningCovers) return;
    setRescanningCovers(true);
    try {
      const rep = await window.meloharbor.libraryRescanMissingCovers();
      await refreshLibrary();
      pushToast(
        rep.extracted > 0
          ? `已成功提取 ${rep.extracted} 首歌曲的专辑封面`
          : `已检查 ${rep.checked} 首曲目，所有内嵌与同目录封面均已就绪`,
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
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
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
                {settings.profile?.nickname ? `${settings.profile.nickname} · 个人中心` : '我的 · 个人中心与全部设置'}
              </div>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                {settings.profile?.signature || '曲库档案 · 黑金主题调试 · 音频与系统'}
              </div>
            </div>
          </div>
          <button className="mh-btn mh-btn-ghost" style={{ padding: 5 }} onClick={() => setOpen(false)}>
            <X size={17} />
          </button>
        </div>

        {/* 4 Integrated Tabs */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5, marginBottom: 14 }}>
          <button
            data-testid="me-tab-profile"
            className={`mh-btn ${tab === 'profile' ? 'mh-btn-active' : ''}`}
            style={{ fontSize: 11, padding: '6px 4px' }}
            onClick={() => setTab('profile')}
          >
            <User size={12} /> 总览
          </button>
          <button
            data-testid="me-tab-theme"
            className={`mh-btn ${tab === 'theme' ? 'mh-btn-active' : ''}`}
            style={{ fontSize: 11, padding: '6px 4px' }}
            onClick={() => setTab('theme')}
          >
            <Palette size={12} /> 外观主题
          </button>
          <button
            data-testid="me-tab-audio"
            className={`mh-btn ${tab === 'audio' ? 'mh-btn-active' : ''}`}
            style={{ fontSize: 11, padding: '6px 4px' }}
            onClick={() => setTab('audio')}
          >
            <Sliders size={12} /> 音频工坊
          </button>
          <button
            data-testid="me-tab-system"
            className={`mh-btn ${tab === 'system' ? 'mh-btn-active' : ''}`}
            style={{ fontSize: 11, padding: '6px 4px' }}
            onClick={() => setTab('system')}
          >
            <Monitor size={12} /> 桌面与 AI
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', paddingRight: 4, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* TAB 1: PROFILE, STATS, LIBRARY & MULTI-PLATFORM ACCOUNTS */}
          {tab === 'profile' && (
            <>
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
                        maxLength={24}
                        value={nicknameInput}
                        onChange={(e) => setNicknameInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            void updateUserProfile({ nickname: nicknameInput, signature: signatureInput });
                          }
                        }}
                        placeholder="设置你的星港昵称（1–24 字）"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          padding: '5px 9px',
                          borderRadius: 9,
                          background: 'rgba(0,0,0,0.34)',
                          border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                          color: '#fffdf8',
                          fontSize: 12.5,
                          fontWeight: 500,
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
                        maxLength={48}
                        value={signatureInput}
                        onChange={(e) => setSignatureInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            void updateUserProfile({ nickname: nicknameInput, signature: signatureInput });
                          }
                        }}
                        placeholder="写一句个性听歌签名…"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          padding: '4px 9px',
                          borderRadius: 9,
                          background: 'rgba(0,0,0,0.28)',
                          border: '1px solid rgba(255,255,255,0.14)',
                          color: 'rgba(240,234,224,0.9)',
                          fontSize: 11.5,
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
                  <button
                    type="button"
                    data-testid="me-profile-save-btn"
                    className="mh-btn mh-btn-gold"
                    style={{ fontSize: 11.5, padding: '4px 12px' }}
                    onClick={() => void updateUserProfile({ nickname: nicknameInput, signature: signatureInput })}
                  >
                    <Check size={12} /> 保存名片
                  </button>
                </div>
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
                    <SlidersHorizontal size={13} color="var(--mh-accent)" /> 打开 3D 调景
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
                  onClick={() => void handleRescanCovers()}
                >
                  <RefreshCw size={13} /> {rescanningCovers ? '正在深度扫描歌曲封面…' : '一键补扫全部本地歌曲内嵌封面'}
                </button>
              </div>

              {/* Multi-Platform Accounts */}
              <div style={{ borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.16)', paddingTop: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>我的平台账号授权（支持四平台同时登录同步）</span>
                  <button
                    className="mh-btn"
                    style={{ fontSize: 11, padding: '3px 8px' }}
                    onClick={() => void syncAllProviders()}
                  >
                    <RefreshCw size={11} /> 全部同步
                  </button>
                </div>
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
                            {acc?.loggedIn ? `已授权：${acc.nickname || acc.userId}` : '未登录 · DPAPI 安全隔离'}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 5 }}>
                          {!acc?.loggedIn ? (
                            <button
                              className="mh-btn"
                              style={{ fontSize: 11, padding: '4px 10px' }}
                              onClick={() => void loginProvider(pid)}
                            >
                              <LogIn size={11} /> 登录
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

              {/* Brand Copyright & Author Attribution */}
              <div
                data-testid="me-copyright-card"
                style={{
                  borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.16)',
                  paddingTop: 12,
                  marginTop: 2,
                }}
              >
                <div
                  style={{
                    padding: '11px 14px',
                    borderRadius: 14,
                    background: 'rgba(var(--mh-accent-rgb), 0.06)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    fontSize: 12,
                  }}
                >
                  <div style={{ fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                    音栈 MeloHarbor {updaterState?.currentDisplayVersion || APP_VERSION}
                  </div>
                  <div style={{ color: 'var(--mh-mist)' }}>版权归属：青岛萬视工坊传媒工作室</div>
                  <div style={{ color: 'var(--mh-text-muted)' }}>作者：MoYan</div>
                </div>
              </div>
            </>
          )}

          {/* TAB 2: BLACK-GOLD THEME & TRANSPARENT GLASS CUSTOMIZER */}
          {tab === 'theme' && (
            <>
              <div>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 8 }}>
                  界面色调预设（默认黑金典藏，支持随时自由调色）
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  {THEME_PRESETS.map((tp) => {
                    const active = curAccent.toLowerCase() === tp.hex.toLowerCase();
                    return (
                      <button
                        key={tp.id}
                        data-testid={`theme-preset-${tp.id}`}
                        className={`mh-btn ${active ? 'mh-btn-active' : ''}`}
                        style={{ justifyContent: 'flex-start', fontSize: 12, padding: '7px 10px' }}
                        onClick={() => void updateVisualSettings({ themeAccent: tp.hex })}
                      >
                        <span
                          style={{
                            width: 14,
                            height: 14,
                            borderRadius: '50%',
                            background: tp.hex,
                            border: '1px solid rgba(255,255,255,0.45)',
                            flexShrink: 0,
                          }}
                        />
                        <span>{tp.name}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Custom Color Picker */}
                <div
                  style={{
                    marginTop: 10,
                    padding: '9px 12px',
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.2)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span style={{ fontSize: 12, color: '#fffdf8' }}>自定义主题主色</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 11, color: 'var(--mh-mist)', fontFamily: 'monospace' }}>
                      {curAccent.toUpperCase()}
                    </span>
                    <input
                      data-testid="theme-color-picker"
                      type="color"
                      value={curAccent}
                      onChange={(e) => void updateVisualSettings({ themeAccent: e.target.value })}
                      style={{
                        width: 30,
                        height: 24,
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        padding: 0,
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Transparent Glass Optics Sliders */}
              <div
                style={{
                  borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.14)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--mh-mist)' }}>透明玻璃材质微调（默认清透光学玻璃）</div>

                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>玻璃底色浓度（越低越透明）</span>
                    <span>{Math.round(curGlassOpacity * 100)}%</span>
                  </span>
                  <input
                    className="mh-slider"
                    type="range"
                    min={0}
                    max={0.45}
                    step={0.01}
                    value={curGlassOpacity}
                    onChange={(e) => void updateVisualSettings({ glassOpacity: Number(e.target.value) })}
                  />
                </label>

                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>玻璃光学模糊（0px 纯透明 ~ 36px 磨砂）</span>
                    <span>{curGlassBlur}px</span>
                  </span>
                  <input
                    className="mh-slider"
                    type="range"
                    min={0}
                    max={36}
                    step={1}
                    value={curGlassBlur}
                    onChange={(e) => void updateVisualSettings({ glassBlur: Number(e.target.value) })}
                  />
                </label>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.glassDispersion}
                    onChange={(e) => void updateVisualSettings({ glassDispersion: e.target.checked })}
                  />
                  启用透明玻璃边缘高光倒角
                </label>

                <button
                  className="mh-btn"
                  style={{ fontSize: 11, padding: '6px 10px' }}
                  onClick={() =>
                    void updateVisualSettings({
                      themeAccent: '#e6c37a',
                      glassOpacity: 0.02,
                      glassBlur: 4,
                    })
                  }
                >
                  <Sparkles size={12} color="var(--mh-accent)" /> 恢复默认「黑金 + 液态水晶玻璃」
                </button>
              </div>

              {/* Quality Tier */}
              <div style={{ borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.14)', paddingTop: 12 }}>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>画质与能耗档位（四档）</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5 }}>
                  {(
                    [
                      ['ultra', '极致 60'],
                      ['balanced', '平衡 60'],
                      ['eco', '省电 30'],
                      ['still', '零动效'],
                    ] as Array<[QualityTier, string]>
                  ).map(([tier, label]) => (
                    <button
                      key={tier}
                      className={`mh-btn ${visual.qualityTier === tier ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 11, padding: '6px 4px' }}
                      onClick={() => void updateVisualSettings({ qualityTier: tier, autoQualityTier: false })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Export / Import Scene Pack */}
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className="mh-btn"
                  style={{ flex: 1, fontSize: 12 }}
                  onClick={async () => {
                    const res = await window.meloharbor.exportScenePack('我的黑金透明声场');
                    if (res.saved) pushToast('已导出 .meloscene 场景包（零账号隐私）', 'success');
                  }}
                >
                  <Download size={13} /> 导出场景包
                </button>
                <button
                  className="mh-btn"
                  style={{ flex: 1, fontSize: 12 }}
                  onClick={async () => {
                    const res = await window.meloharbor.importScenePack();
                    if (res.imported && res.settings) {
                      usePlayerStore.setState({ settings: res.settings });
                      pushToast(`已导入场景包「${res.pack?.name}」`, 'success');
                    } else if (res.error) {
                      pushToast(`导入失败：${res.error}`, 'warn');
                    }
                  }}
                >
                  <Upload size={13} /> 导入场景包
                </button>
              </div>
            </>
          )}

          {/* TAB 3: AUDIO CRAFT SETTINGS */}
          {tab === 'audio' && (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={audio.gaplessEnabled}
                    onChange={(e) => void updateAudioSettings({ gaplessEnabled: e.target.checked })}
                  />
                  现场专辑 Gapless 0ms 真无缝衔接
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={audio.replayGainEnabled}
                    onChange={(e) => void updateAudioSettings({ replayGainEnabled: e.target.checked })}
                  />
                  EBU R128 跨平台响度标准化（目标 {audio.targetLufs} LUFS）
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={audio.crossfadeEnabled}
                    onChange={(e) => void updateAudioSettings({ crossfadeEnabled: e.target.checked })}
                  />
                  平滑 Crossfade / AutoMix（{audio.crossfadeSec.toFixed(1)}s）
                </label>
                {audio.crossfadeEnabled && (
                  <input
                    className="mh-slider"
                    type="range"
                    min={1}
                    max={10}
                    step={0.5}
                    value={audio.crossfadeSec}
                    onChange={(e) => void updateAudioSettings({ crossfadeSec: Number(e.target.value) })}
                  />
                )}
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>10 段专业均衡器 (EQ)</span>
                  <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={audio.eqEnabled}
                      onChange={(e) => void updateAudioSettings({ eqEnabled: e.target.checked })}
                    />
                    启用 EQ
                  </label>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 10 }}>
                  {(Object.keys(EQ_PRESETS) as Array<Exclude<EqPresetId, 'custom'>>).map((key) => (
                    <button
                      key={key}
                      className={`mh-btn ${audio.eqPreset === key ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 11, padding: '4px 9px' }}
                      onClick={() =>
                        void updateAudioSettings({
                          eqEnabled: true,
                          eqPreset: key,
                          eqBands: [...EQ_PRESETS[key].bands],
                        })
                      }
                    >
                      {EQ_PRESETS[key].label}
                    </button>
                  ))}
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(5, 1fr)',
                    gap: 8,
                    padding: 10,
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.16)',
                    opacity: audio.eqEnabled ? 1 : 0.45,
                  }}
                >
                  {EQ_FREQUENCIES.map((freq, idx) => (
                    <div key={freq} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                      <span style={{ fontSize: 10, color: 'var(--mh-accent)' }}>
                        {(audio.eqBands[idx] ?? 0) > 0 ? '+' : ''}
                        {(audio.eqBands[idx] ?? 0).toFixed(1)}
                      </span>
                      <input
                        className="mh-slider"
                        type="range"
                        min={-12}
                        max={12}
                        step={0.5}
                        value={audio.eqBands[idx] ?? 0}
                        onChange={(e) => {
                          const next = [...audio.eqBands];
                          next[idx] = Number(e.target.value);
                          void updateAudioSettings({ eqEnabled: true, eqPreset: 'custom', eqBands: next });
                        }}
                        style={{ width: 52 }}
                      />
                      <span style={{ fontSize: 10, color: 'var(--mh-mist)' }}>
                        {freq >= 1000 ? `${freq / 1000}k` : freq}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>播放倍速</span>
                  <span>{audio.playbackRate.toFixed(2)}x</span>
                </span>
                <input
                  className="mh-slider"
                  type="range"
                  min={0.5}
                  max={1.75}
                  step={0.05}
                  value={audio.playbackRate}
                  onChange={(e) => void updateAudioSettings({ playbackRate: Number(e.target.value) })}
                />
              </label>

              <div>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 5 }}>
                  <Volume2 size={12} style={{ verticalAlign: -1, marginRight: 4 }} />
                  音频输出设备热切换
                </div>
                <select
                  value={audio.outputDeviceId}
                  onChange={(e) => void updateAudioSettings({ outputDeviceId: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '7px 10px',
                    borderRadius: 10,
                    background: 'rgba(14,12,10,0.86)',
                    color: '#fffdf8',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                    fontSize: 12,
                  }}
                >
                  <option value="default">系统默认音频设备</option>
                  {audioDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `音频设备 (${d.deviceId.slice(0, 8)})`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>
                  <Moon size={12} style={{ verticalAlign: -1, marginRight: 4 }} />
                  睡眠渐弱定时（结束前 10 秒温柔淡出）
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                  <button
                    className={`mh-btn ${sleepTimer.mode === 'minutes' ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 11 }}
                    onClick={() => void setSleepTimer('minutes', 15)}
                  >
                    15 分钟
                  </button>
                  <button className="mh-btn" style={{ fontSize: 11 }} onClick={() => void setSleepTimer('minutes', 30)}>
                    30 分钟
                  </button>
                  <button className="mh-btn" style={{ fontSize: 11 }} onClick={() => void setSleepTimer('minutes', 60)}>
                    60 分钟
                  </button>
                  <button
                    className={`mh-btn ${sleepTimer.mode === 'end_of_track' ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 11 }}
                    onClick={() => void setSleepTimer('end_of_track')}
                  >
                    播完本首
                  </button>
                  <button
                    className={`mh-btn ${sleepTimer.mode === 'end_of_album' ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 11 }}
                    onClick={() => void setSleepTimer('end_of_album')}
                  >
                    播完本专辑
                  </button>
                  <button
                    className="mh-btn"
                    style={{ fontSize: 11, color: '#ff9fa8' }}
                    onClick={() => void setSleepTimer('off')}
                  >
                    关闭定时
                  </button>
                </div>
              </div>
            </>
          )}

          {/* TAB 4: DESKTOP & AI SETTINGS */}
          {tab === 'system' && (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Windows 桌面融合</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <button
                    className={`mh-btn ${desktopLyricsOpen ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 12 }}
                    onClick={() => void toggleDesktopLyrics()}
                  >
                    桌面悬浮歌词
                  </button>
                  <button
                    className={`mh-btn ${desktopLyricsLocked ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 12 }}
                    onClick={() => void toggleDesktopLyricsLock()}
                  >
                    {desktopLyricsLocked ? '已锁(鼠标穿透)' : '已解锁(可拖动)'}
                  </button>
                  <button
                    className={`mh-btn ${miniCapsuleOpen ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 12 }}
                    onClick={() => void toggleMiniCapsule()}
                  >
                    迷你悬浮胶囊窗
                  </button>
                  <button
                    className={`mh-btn ${perfHudOpen ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 12 }}
                    onClick={() => setPerfHudOpen(!perfHudOpen)}
                  >
                    <Activity size={13} /> 性能诊断浮层
                  </button>
                </div>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 4 }}>
                  <input
                    data-testid="me-toggle-taskbar-widget"
                    type="checkbox"
                    checked={desktop.taskbarWidgetEnabled !== false}
                    onChange={(e) => void updateDesktopSettings({ taskbarWidgetEnabled: e.target.checked })}
                  />
                  屏幕下方任务栏小部件（默认开，可随时关闭）
                </label>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.closeToTray}
                    onChange={(e) => void updateDesktopSettings({ closeToTray: e.target.checked })}
                  />
                  关闭主窗口时最小化至系统托盘
                </label>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.globalHotkeysEnabled}
                    onChange={(e) => void updateDesktopSettings({ globalHotkeysEnabled: e.target.checked })}
                  />
                  启用全局媒体键与桌面歌词快捷键 (Ctrl+Alt+L)
                </label>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.preferredLocalLossless}
                    onChange={(e) => void updateDesktopSettings({ preferredLocalLossless: e.target.checked })}
                  />
                  在线曲目自动优先匹配本地无损 FLAC/WAV
                </label>
              </div>

              <div
                ref={aiConfigSectionRef}
                data-testid="me-ai-config-section"
                style={{
                  borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.16)',
                  paddingTop: 12,
                  padding: highlightAiConfig ? '12px 10px' : '12px 0 0',
                  borderRadius: highlightAiConfig ? 12 : 0,
                  background: highlightAiConfig ? 'rgba(var(--mh-accent-rgb), 0.10)' : 'transparent',
                  boxShadow: highlightAiConfig ? '0 0 0 1px rgba(var(--mh-accent-rgb), 0.45)' : 'none',
                  transition: 'all 0.28s ease',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  <Cpu size={13} style={{ verticalAlign: -2, marginRight: 5, color: 'var(--mh-accent)' }} />
                  AI 听歌副驾 3.0 引擎与 API Key 配置
                </div>
                <select
                  value={ai.mode}
                  onChange={async (e) => {
                    const nextAi = await window.meloharbor.aiUpdateConfig({
                      mode: e.target.value as typeof ai.mode,
                    });
                    usePlayerStore.setState((s) => ({ settings: { ...s.settings, ai: nextAi } }));
                  }}
                  style={{
                    width: '100%',
                    padding: '7px 10px',
                    borderRadius: 10,
                    background: 'rgba(14,12,10,0.86)',
                    color: '#fffdf8',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                    fontSize: 12,
                  }}
                >
                  <option value="offline_rules">纯离线中文声学规则引擎（零网络 · 毫秒级）</option>
                  <option value="ollama">本地 Ollama（断网自动回退声学规则）</option>
                  <option value="openai_compatible">自定义 OpenAI 兼容 API（Gemini / DeepSeek 等）</option>
                </select>

                {ai.mode !== 'offline_rules' && (
                  <>
                    <input
                      value={aiBaseUrl}
                      onChange={(e) => setAiBaseUrl(e.target.value)}
                      placeholder="API Base URL (如 http://127.0.0.1:11434/v1)"
                      style={{
                        padding: 7,
                        borderRadius: 10,
                        background: 'rgba(255,255,255,0.05)',
                        border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                        color: '#fff',
                        fontSize: 12,
                      }}
                    />
                    <input
                      value={aiModel}
                      onChange={(e) => setAiModel(e.target.value)}
                      placeholder="模型名称 (如 qwen2.5:7b / gemini-2.5-flash)"
                      style={{
                        padding: 7,
                        borderRadius: 10,
                        background: 'rgba(255,255,255,0.05)',
                        border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                        color: '#fff',
                        fontSize: 12,
                      }}
                    />
                    {ai.mode === 'openai_compatible' && (
                      <input
                        ref={aiApiKeyInputRef}
                        data-testid="me-ai-apikey-input"
                        type="password"
                        value={aiApiKeyInput}
                        onChange={(e) => setAiApiKeyInput(e.target.value)}
                        placeholder={ai.hasApiKey ? '已安全加密存储至 DPAPI（留空保持不变）' : '输入 API Key（DPAPI 加密存储）'}
                        style={{
                          padding: 7,
                          borderRadius: 10,
                          background: 'rgba(255,255,255,0.05)',
                          border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                          color: '#fff',
                          fontSize: 12,
                        }}
                      />
                    )}
                    <button
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12 }}
                      onClick={async () => {
                        if (aiApiKeyInput.trim()) {
                          await window.meloharbor.aiSetApiKey(aiApiKeyInput.trim());
                          setAiApiKeyInput('');
                        }
                        const updatedAi = await window.meloharbor.aiUpdateConfig({
                          baseUrl: aiBaseUrl.trim(),
                          model: aiModel.trim(),
                        });
                        usePlayerStore.setState((s) => ({ settings: { ...s.settings, ai: updatedAi } }));
                        pushToast('AI 听歌副驾引擎配置已安全保存', 'success');
                      }}
                    >
                      保存 AI 配置
                    </button>
                  </>
                )}
              </div>

              {/* Version & Online Auto-Update Card (MeloUpdater v2.2.0) */}
              <div
                data-testid="me-updater-card"
                style={{
                  borderTop: '1px solid rgba(var(--mh-accent-rgb), 0.18)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 9,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldCheck size={14} color="var(--mh-accent)" />
                    版本与在线更新
                  </div>
                  <span
                    data-testid="me-updater-flavor-badge"
                    style={{
                      fontSize: 10.5,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: 'rgba(var(--mh-accent-rgb), 0.14)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                      color: 'var(--mh-accent-soft)',
                    }}
                  >
                    {FLAVOR_BADGE[updaterState?.flavor ?? 'dev']}
                  </span>
                </div>

                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.035)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                    <span style={{ color: '#fffdf8', fontWeight: 500 }}>
                      当前版本：{updaterState?.currentDisplayVersion || APP_VERSION}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                      {updaterState?.lastCheckedAt
                        ? `上次检查：${new Date(updaterState.lastCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                        : '尚未检查'}
                    </span>
                  </div>

                  {/* Official Public Release Channel */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 11.5, color: 'var(--mh-mist)' }}>更新通道</span>
                    <span
                      data-testid="updater-channel-stable"
                      style={{
                        fontSize: 11,
                        padding: '3px 10px',
                        borderRadius: 999,
                        background: 'rgba(var(--mh-accent-rgb), 0.14)',
                        border: '1px solid rgba(var(--mh-accent-rgb), 0.4)',
                        color: 'var(--mh-accent-soft)',
                        fontWeight: 500,
                      }}
                    >
                      正式版（公开发布最新）
                    </span>
                  </div>

                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={updaterCfg.autoCheckOnStartup !== false}
                      onChange={(e) => void updateUpdaterSettings({ autoCheckOnStartup: e.target.checked })}
                    />
                    启动 8 秒后静默检查更新（不打扰听歌）
                  </label>
                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={updaterCfg.silentInstall !== false}
                      onChange={(e) => void updateUpdaterSettings({ silentInstall: e.target.checked })}
                    />
                    NSIS 安装版升级时使用静默覆盖安装
                  </label>

                  {/* Advanced: Custom Mirror Feed URL */}
                  <div>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11, padding: '2px 4px', color: 'var(--mh-mist)' }}
                      onClick={() => setShowCustomFeed((v) => !v)}
                    >
                      {showCustomFeed ? '▾ 收起自定义更新源' : '▸ 高级：自定义更新源 URL（内网/自建镜像）'}
                    </button>
                    {showCustomFeed && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                        <textarea
                          data-testid="updater-custom-feed-input"
                          rows={2}
                          value={customFeedInput}
                          onChange={(e) => setCustomFeedInput(e.target.value)}
                          placeholder="每行一个 HTTPS 更新源 URL（如 https://releases.example.com/latest/update-manifest.json）"
                          style={{
                            width: '100%',
                            padding: 7,
                            borderRadius: 9,
                            background: 'rgba(0,0,0,0.34)',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                            color: '#fffdf8',
                            fontSize: 11,
                            resize: 'vertical',
                          }}
                        />
                        <button
                          type="button"
                          data-testid="updater-save-feeds-btn"
                          className="mh-btn"
                          style={{ fontSize: 11, alignSelf: 'flex-end', padding: '4px 10px' }}
                          onClick={async () => {
                            const urls = customFeedInput
                              .split(/\r?\n/)
                              .map((s) => s.trim())
                              .filter(Boolean);
                            await updateUpdaterSettings({ customFeedUrls: urls });
                            pushToast('已保存自定义更新源配置', 'success');
                          }}
                        >
                          保存更新源
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Status summary & Primary CTA */}
                  {updaterState?.status === 'downloading' && updaterState.progress && (
                    <div style={{ fontSize: 11.5, color: 'var(--mh-accent)' }}>
                      正在下载新版本：{updaterState.progress.percent}%（点击下方查看详情）
                    </div>
                  )}
                  {updaterState?.status === 'error' && updaterState.error && (
                    <div style={{ fontSize: 11, color: '#ffb4b4' }}>{updaterState.error}</div>
                  )}

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                    {updaterState?.status === 'ready_to_install' ? (
                      <button
                        type="button"
                        data-testid="updater-install-btn"
                        className="mh-btn mh-btn-gold"
                        style={{ flex: 1, fontSize: 12 }}
                        onClick={() => void installUpdateAndRestart()}
                      >
                        <RotateCw size={13} /> 立即重启完成更新 ({updaterState.availableRelease?.displayVersion})
                      </button>
                    ) : updaterState?.status === 'available' && updaterState.availableRelease ? (
                      <>
                        <button
                          type="button"
                          data-testid="updater-open-modal-btn"
                          className="mh-btn mh-btn-gold"
                          style={{ flex: 1, fontSize: 12 }}
                          onClick={() => setUpdateModalOpen(true)}
                        >
                          <Download size={13} /> 一键下载更新 ({updaterState.availableRelease.displayVersion})
                        </button>
                        {!updaterState.availableRelease.forceUpdate && (
                          <button
                            type="button"
                            className="mh-btn mh-btn-ghost"
                            style={{ fontSize: 11 }}
                            onClick={() => void skipAvailableUpdate()}
                          >
                            跳过
                          </button>
                        )}
                      </>
                    ) : updaterState?.status === 'downloading' || updaterState?.status === 'verifying' ? (
                      <button
                        type="button"
                        className="mh-btn mh-btn-gold"
                        style={{ flex: 1, fontSize: 12 }}
                        onClick={() => setUpdateModalOpen(true)}
                      >
                        查看下载进度 ({updaterState.progress?.percent ?? 0}%)
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid="updater-check-btn"
                        className="mh-btn mh-btn-gold"
                        style={{ flex: 1, fontSize: 12 }}
                        disabled={updaterState?.status === 'checking'}
                        onClick={() => void checkForUpdates({ manual: true })}
                      >
                        <RefreshCw size={13} />{' '}
                        {updaterState?.status === 'checking' ? '正在检查更新…' : '检查更新'}
                      </button>
                    )}
                    {updaterState?.status === 'available' && (
                      <button
                        type="button"
                        className="mh-btn"
                        style={{ fontSize: 11.5 }}
                        onClick={() => void downloadUpdate()}
                      >
                        后台下载
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Open-Source Licenses & Attribution (Bottom of Settings) */}
              <OpenSourceNoticesCard />
            </>
          )}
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
