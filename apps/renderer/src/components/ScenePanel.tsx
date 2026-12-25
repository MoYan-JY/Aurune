// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';
import { Monitor, Orbit, Palette, Sliders, X } from 'lucide-react';
import { MeloGlass } from '../glass/MeloGlass';
import { usePlayerStore } from '../stores/usePlayerStore';
import type { PanelTab } from './scene-panel/shared';
import { ThemeSettingsTab } from './scene-panel/ThemeSettingsTab';
import { VisualSettingsTab } from './scene-panel/VisualSettingsTab';
import { AudioSettingsTab } from './scene-panel/AudioSettingsTab';
import { SystemSettingsTab } from './scene-panel/SystemSettingsTab';

export const ScenePanel: React.FC = () => {
  const open = usePlayerStore((s) => s.scenePanelOpen);
  const setOpen = usePlayerStore((s) => s.setScenePanelOpen);
  const setSceneLiveScrubbing = usePlayerStore((s) => s.setSceneLiveScrubbing);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const scenePanelTabRequest = usePlayerStore((s) => s.scenePanelTab);
  const scenePanelFocusAiApiKey = usePlayerStore((s) => s.scenePanelFocusAiApiKey);
  const consumeScenePanelTab = usePlayerStore((s) => s.consumeScenePanelTab);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const refreshWallpaperState = usePlayerStore((s) => s.refreshWallpaperState);
  const refreshStageGateway = usePlayerStore((s) => s.refreshStageGateway);
  const refreshSyncStatus = usePlayerStore((s) => s.refreshSyncStatus);
  const refreshMeloMods = usePlayerStore((s) => s.refreshMeloMods);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [tab, setTab] = useState<PanelTab>('visual');
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [activeScrubKey, setActiveScrubKey] = useState<string | null>(null);
  const isLiveScrubbing = activeScrubKey !== null;

  const aiConfigSectionRef = useRef<HTMLDivElement | null>(null);
  const aiApiKeyInputRef = useRef<HTMLInputElement | null>(null);
  const aiFocusTimerRef = useRef<number | null>(null);
  const aiGlowTimerRef = useRef<number | null>(null);
  const [highlightAiConfig, setHighlightAiConfig] = useState(false);

  useEffect(() => {
    if (!open) return;
    void refreshWallpaperState();
    void refreshStageGateway();
    void refreshSyncStatus();
    void refreshMeloMods();
  }, [open, refreshWallpaperState, refreshStageGateway, refreshSyncStatus, refreshMeloMods]);

  useEffect(() => {
    return () => {
      if (aiFocusTimerRef.current !== null) window.clearTimeout(aiFocusTimerRef.current);
      if (aiGlowTimerRef.current !== null) window.clearTimeout(aiGlowTimerRef.current);
    };
  }, []);

  // Honor an external request to open a specific section (e.g. from the AI copilot API Key CTA).
  useEffect(() => {
    if (!open || !scenePanelTabRequest) return;
    const shouldFocusAi = scenePanelFocusAiApiKey;
    setTab(scenePanelTabRequest);
    consumeScenePanelTab();

    if (shouldFocusAi) {
      const currentAiMode = usePlayerStore.getState().settings.ai.mode;
      if (currentAiMode === 'offline_rules') {
        void window.meloharbor
          .aiUpdateConfig({ mode: 'openai_compatible' })
          .then((nextAi) => {
            usePlayerStore.setState((s) => ({ settings: { ...s.settings, ai: nextAi } }));
          })
          .catch(() => {});
      }
      setHighlightAiConfig(true);
      if (aiFocusTimerRef.current !== null) window.clearTimeout(aiFocusTimerRef.current);
      if (aiGlowTimerRef.current !== null) window.clearTimeout(aiGlowTimerRef.current);
      aiFocusTimerRef.current = window.setTimeout(() => {
        aiConfigSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        aiApiKeyInputRef.current?.focus();
      }, 140);
      aiGlowTimerRef.current = window.setTimeout(() => {
        setHighlightAiConfig(false);
      }, 2400);
    }
  }, [open, scenePanelTabRequest, scenePanelFocusAiApiKey, consumeScenePanelTab]);

  // Keep the modal mounted through its exit animation instead of unmounting instantly on close.
  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    setClosing(true);
    const timer = setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, 190);
    return () => clearTimeout(timer);
  }, [open, rendered]);

  // Live-Scrub 3D Stage Peek: release pointer/mouse/touch anywhere to restore Settings panel cleanly
  useEffect(() => {
    setSceneLiveScrubbing(isLiveScrubbing);
    if (!isLiveScrubbing) return;
    const endScrub = () => setActiveScrubKey(null);
    window.addEventListener('pointerup', endScrub, true);
    window.addEventListener('pointercancel', endScrub, true);
    window.addEventListener('mouseup', endScrub, true);
    window.addEventListener('touchend', endScrub, true);
    window.addEventListener('blur', endScrub);
    return () => {
      window.removeEventListener('pointerup', endScrub, true);
      window.removeEventListener('pointercancel', endScrub, true);
      window.removeEventListener('mouseup', endScrub, true);
      window.removeEventListener('touchend', endScrub, true);
      window.removeEventListener('blur', endScrub);
    };
  }, [isLiveScrubbing, setSceneLiveScrubbing]);

  useEffect(() => {
    if (!open) setActiveScrubKey(null);
  }, [open]);

  const scrubLabelProps = (key: string, isGlass = false) => ({
    'data-scrub-active': (activeScrubKey === key ? 'true' : undefined) as 'true' | undefined,
    'data-scrub-glass': (isGlass ? 'true' : undefined) as 'true' | undefined,
  });

  const scrubInputProps = (key: string) => ({
    onPointerDown: () => setActiveScrubKey(key),
    onMouseDown: () => setActiveScrubKey(key),
    onTouchStart: () => setActiveScrubKey(key),
    onPointerUp: () => setActiveScrubKey(null),
    onMouseUp: () => setActiveScrubKey(null),
    onTouchEnd: () => setActiveScrubKey(null),
  });

  if (!rendered) return null;

  const pickBackdrop = async (kind: 'image' | 'video') => {
    const picked = await window.meloharbor.pickFiles(kind);
    if (!picked[0]) return;
    await updateVisualSettings({
      scene: 'harbor',
      backdropType: kind,
      backdropPath: picked[0],
      overlayParticlesOnCustom: true,
    });
    pushToast(kind === 'video' ? '已载入自定义静音循环视频背景' : '已切换自定义背景图片', 'success');
  };

  return (
    <div
      className={`mh-scene-overlay${closing ? ' is-closing' : ''}${isLiveScrubbing ? ' is-live-scrubbing' : ''}`}
      data-testid="scene-panel-overlay"
      data-live-scrubbing={isLiveScrubbing ? 'true' : 'false'}
      onClick={() => {
        if (!isLiveScrubbing) setOpen(false);
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 95,
        background: 'rgba(4, 5, 8, 0.72)',
        backdropFilter: 'blur(12px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      {isLiveScrubbing && (
        <div
          data-testid="scene-live-scrub-pill"
          style={{
            position: 'fixed',
            top: 66,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 110,
            pointerEvents: 'none',
            padding: '6px 14px',
            borderRadius: 999,
            background: 'rgba(8, 10, 14, 0.62)',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.45)',
            backdropFilter: 'blur(10px)',
            WebkitBackdropFilter: 'blur(10px)',
            color: 'var(--mh-accent-soft)',
            fontSize: 12,
            letterSpacing: 0.3,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
          }}
        >
          实时透视 3D 舞台中 · 松开滑块返回设置
        </div>
      )}
      <MeloGlass
        dense
        className={`mh-scene-panel${closing ? ' is-closing' : ''}${isLiveScrubbing ? ' is-live-scrubbing' : ''}`}
        data-testid="scene-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(1180px, 94vw)',
          height: 'min(864px, 88vh)',
          padding: 24,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', height: '100%', minHeight: 0 }}>
          <div
            className="mh-scene-header"
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 18 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Orbit size={18} color="var(--mh-accent)" />
              <div>
                <div style={{ fontSize: 19, fontWeight: 600, color: '#ffffff', lineHeight: 1.2 }}>3D 空间调景与工坊</div>
                <div style={{ fontSize: 11.5, color: 'rgba(240, 234, 224, 0.52)', marginTop: 3 }}>
                  外观 · 舞台 · 声场 · 桌面，全部设置集中于此
                </div>
              </div>
            </div>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: 6, borderRadius: 999 }}
              onClick={() => setOpen(false)}
              title="关闭面板（Esc）"
            >
              <X size={17} />
            </button>
          </div>

          <div className="mh-scene-body">
            <div className="mh-scene-nav">
              <button
                data-testid="panel-tab-theme"
                className={tab === 'theme' ? 'is-active' : ''}
                onClick={() => setTab('theme')}
              >
                <Palette size={15} /> 外观主题
              </button>
              <button
                data-testid="panel-tab-visual"
                className={tab === 'visual' ? 'is-active' : ''}
                onClick={() => setTab('visual')}
              >
                <Orbit size={15} /> 3D 空间
              </button>
              <button
                data-testid="panel-tab-audio"
                className={tab === 'audio' ? 'is-active' : ''}
                onClick={() => setTab('audio')}
              >
                <Sliders size={15} /> 音频工坊
              </button>
              <button
                data-testid="panel-tab-system"
                className={tab === 'system' ? 'is-active' : ''}
                onClick={() => setTab('system')}
              >
                <Monitor size={15} /> {capabilities.isAndroid ? '系统与 AI' : '桌面与 AI'}
              </button>
            </div>

            <div className="mh-scene-scroll-wrap mh-scroll-fade">
              <div key={tab} className="mh-scene-scroll mh-tab-fade-in">
                {tab === 'theme' && (
                  <ThemeSettingsTab
                    scrubLabelProps={scrubLabelProps}
                    scrubInputProps={scrubInputProps}
                    pickBackdrop={pickBackdrop}
                  />
                )}
                {tab === 'visual' && (
                  <VisualSettingsTab
                    scrubLabelProps={scrubLabelProps}
                    scrubInputProps={scrubInputProps}
                    pickBackdrop={pickBackdrop}
                  />
                )}
                {tab === 'audio' && <AudioSettingsTab open={open} />}
                {tab === 'system' && (
                  <SystemSettingsTab
                    open={open}
                    highlightAiConfig={highlightAiConfig}
                    aiConfigSectionRef={aiConfigSectionRef}
                    aiApiKeyInputRef={aiApiKeyInputRef}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </MeloGlass>
    </div>
  );
};
