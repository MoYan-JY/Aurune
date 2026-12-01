import React, { useEffect, useRef, useState } from 'react';
import { Command, Maximize2, Minimize2, Minus, SlidersHorizontal, Sparkles, Square, X } from 'lucide-react';
import { StageBackdrop } from './stage/StageBackdrop';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { StagePage } from './pages/StagePage';
import { PlayerBar } from './components/PlayerBar';
import { ScenePanel } from './components/ScenePanel';
import { QueueDrawer } from './components/QueueDrawer';
import { AiCopilotDrawer } from './components/AiCopilotDrawer';
import { PerformanceHud } from './components/PerformanceHud';
import { CommandBar } from './command-bar/CommandBar';
import { LyricPosterModal } from './lyrics/LyricPosterModal';
import { usePlayerStore } from './stores/usePlayerStore';

export const App: React.FC = () => {
  const bootstrap = usePlayerStore((s) => s.bootstrap);
  const page = usePlayerStore((s) => s.page);
  const playing = usePlayerStore((s) => s.playing);
  const scenePanelOpen = usePlayerStore((s) => s.scenePanelOpen);
  const queueOpen = usePlayerStore((s) => s.queueOpen);
  const commandBarOpen = usePlayerStore((s) => s.commandBarOpen);
  const aiDrawerOpen = usePlayerStore((s) => s.aiDrawerOpen);
  const lyricPosterOpen = usePlayerStore((s) => s.lyricPosterOpen);
  const perfHudOpen = usePlayerStore((s) => s.perfHudOpen);
  const windowFullscreen = usePlayerStore((s) => s.windowFullscreen);
  const autoHideSec = usePlayerStore((s) => s.settings.visual.autoHideControlsSec);
  const toasts = usePlayerStore((s) => s.toasts);

  const navigate = usePlayerStore((s) => s.navigate);
  const setScenePanelOpen = usePlayerStore((s) => s.setScenePanelOpen);
  const setQueueOpen = usePlayerStore((s) => s.setQueueOpen);
  const setCommandBarOpen = usePlayerStore((s) => s.setCommandBarOpen);
  const setAiDrawerOpen = usePlayerStore((s) => s.setAiDrawerOpen);
  const setLyricPosterOpen = usePlayerStore((s) => s.setLyricPosterOpen);
  const setPerfHudOpen = usePlayerStore((s) => s.setPerfHudOpen);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const replayCurrentLine = usePlayerStore((s) => s.replayCurrentLine);
  const importDroppedPaths = usePlayerStore((s) => s.importDroppedPaths);
  const dismissToast = usePlayerStore((s) => s.dismissToast);

  const [chromeVisible, setChromeVisible] = useState(true);
  const lastActivityRef = useRef(Date.now());
  const hoverHoldRef = useRef(false);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const wake = () => {
      lastActivityRef.current = Date.now();
      setChromeVisible(true);
    };
    window.addEventListener('mousemove', wake, { passive: true });
    window.addEventListener('pointerdown', wake, { passive: true });
    window.addEventListener('keydown', wake);

    const timer = setInterval(() => {
      const hold =
        page !== 'stage' ||
        !playing ||
        hoverHoldRef.current ||
        scenePanelOpen ||
        queueOpen ||
        commandBarOpen ||
        aiDrawerOpen ||
        lyricPosterOpen;
      if (hold) {
        setChromeVisible(true);
      } else {
        const idleMs = Date.now() - lastActivityRef.current;
        setChromeVisible(idleMs < Math.max(1.5, autoHideSec || 3) * 1000);
      }
    }, 300);

    return () => {
      clearInterval(timer);
      window.removeEventListener('mousemove', wake);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', wake);
    };
  }, [page, playing, scenePanelOpen, queueOpen, commandBarOpen, aiDrawerOpen, lyricPosterOpen, autoHideSec]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandBarOpen(!commandBarOpen);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setPerfHudOpen(!perfHudOpen);
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        if (commandBarOpen) setCommandBarOpen(false);
        else if (lyricPosterOpen) setLyricPosterOpen(false);
        else if (scenePanelOpen) setScenePanelOpen(false);
        else if (queueOpen) setQueueOpen(false);
        else if (aiDrawerOpen) setAiDrawerOpen(false);
        else if (windowFullscreen) void window.meloharbor.windowControl('fullscreen');
        else if (page !== 'home') navigate('home');
        return;
      }

      if (inInput) return;

      if (e.key === ' ' && !(target instanceof HTMLButtonElement)) {
        e.preventDefault();
        void togglePlay();
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        replayCurrentLine();
      } else if (e.key === 'F11') {
        e.preventDefault();
        void window.meloharbor.windowControl('fullscreen');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    commandBarOpen,
    lyricPosterOpen,
    scenePanelOpen,
    queueOpen,
    aiDrawerOpen,
    windowFullscreen,
    perfHudOpen,
    page,
    setCommandBarOpen,
    setLyricPosterOpen,
    setScenePanelOpen,
    setQueueOpen,
    setAiDrawerOpen,
    setPerfHudOpen,
    navigate,
    togglePlay,
    replayCurrentLine,
  ]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    const paths = files
      .map((f) => (f as File & { path?: string }).path)
      .filter((p): p is string => Boolean(p));
    if (paths.length > 0) {
      void importDroppedPaths(paths);
    }
  };

  return (
    <div
      style={{
        position: 'relative',
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        cursor: page === 'stage' && !chromeVisible ? 'none' : 'default',
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      {/* Persistent Shared 3D Spatial Particle Universe (NEVER unmounts!) */}
      <StageBackdrop />

      {/* Main Foreground Chrome Shell (pointerEvents: none on shell so empty space reaches 3D canvas!) */}
      <div
        style={{
          position: 'relative',
          zIndex: 10,
          width: '100%',
          height: '100%',
          display: 'grid',
          gridTemplateRows: '52px 1fr 82px',
          padding: '10px 26px 14px',
          pointerEvents: 'none',
        }}
      >
        {/* Frameless Cosmic Titlebar & Navigation */}
        <header
          className={`app-drag mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
          onMouseEnter={() => {
            hoverHoldRef.current = true;
          }}
          onMouseLeave={() => {
            hoverHoldRef.current = false;
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            pointerEvents: 'auto',
          }}
        >
          <div className="app-no-drag" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              style={{ display: 'flex', alignItems: 'center', gap: 10, marginRight: 16, cursor: 'pointer' }}
              onClick={() => navigate('home')}
            >
              <svg width="32" height="22" viewBox="0 0 36 24" fill="none" aria-hidden="true">
                <defs>
                  <linearGradient id="mhNavLogo" x1="2" y1="21" x2="34" y2="3" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#FFFFFF" />
                    <stop offset="100%" stopColor="#AEAEB2" />
                  </linearGradient>
                </defs>
                <ellipse cx="18" cy="14" rx="16" ry="5" stroke="url(#mhNavLogo)" strokeOpacity="0.35" strokeWidth="1.2" transform="rotate(-10 18 14)" />
                <path
                  d="M4,21 L13,4 L20,17 L25,9 L32,21"
                  stroke="url(#mhNavLogo)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span
                style={{
                  fontWeight: 500,
                  fontSize: 18,
                  letterSpacing: 2.2,
                  color: '#f5f5f7',
                }}
              >
                MELOHARBOR
              </span>
            </div>

            <button
              data-testid="nav-home"
              className={`mh-btn ${page === 'home' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              onClick={() => navigate('home')}
            >
              主页
            </button>
            <button
              data-testid="nav-library"
              className={`mh-btn ${page === 'library' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              onClick={() => navigate('library')}
            >
              曲库
            </button>
            <button
              data-testid="nav-stage"
              className={`mh-btn ${page === 'stage' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              onClick={() => navigate('stage')}
            >
              3D 舞台
            </button>
          </div>

          <div className="app-no-drag" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              data-testid="nav-command-bar"
              className="mh-btn mh-btn-ghost"
              style={{ fontSize: 12 }}
              onClick={() => setCommandBarOpen(true)}
              title="全局命令条 (Ctrl+K)"
            >
              <Command size={13} color="#e5e5ea" /> Ctrl+K
            </button>
            <button
              data-testid="nav-ai-copilot"
              className={`mh-btn ${aiDrawerOpen ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              style={{ fontSize: 12, color: '#f5f5f7' }}
              onClick={() => setAiDrawerOpen(!aiDrawerOpen)}
            >
              <Sparkles size={13} /> AI 副驾
            </button>
            <button
              data-testid="nav-scene-panel"
              className={`mh-btn ${scenePanelOpen ? 'mh-btn-active' : 'mh-btn-ghost'}`}
              onClick={() => setScenePanelOpen(!scenePanelOpen)}
            >
              <SlidersHorizontal size={13} /> 空间调景
            </button>
            <button
              className="mh-btn mh-btn-ghost"
              onClick={() => void window.meloharbor.windowControl('fullscreen')}
              title="全屏 (F11)"
            >
              {windowFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: '6px 9px' }}
              onClick={() => void window.meloharbor.windowControl('minimize')}
              title="最小化"
            >
              <Minus size={14} />
            </button>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: '6px 9px' }}
              onClick={() => void window.meloharbor.windowControl('toggleMaximize')}
              title="最大化/还原"
            >
              <Square size={12} />
            </button>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: '6px 9px' }}
              onClick={() => void window.meloharbor.windowControl('close')}
              title="关闭"
            >
              <X size={15} />
            </button>
          </div>
        </header>

        {/* Active View */}
        <main
          style={{
            minHeight: 0,
            overflow: 'hidden',
            position: 'relative',
            pointerEvents: page === 'library' ? 'auto' : 'none',
          }}
        >
          {page === 'home' && <HomePage />}
          {page === 'library' && <LibraryPage />}
          {page === 'stage' && <StagePage chromeVisible={chromeVisible} />}
        </main>

        {/* Bottom Spatial Glass Playback Bar */}
        <footer
          onMouseEnter={() => {
            hoverHoldRef.current = true;
          }}
          onMouseLeave={() => {
            hoverHoldRef.current = false;
          }}
          style={{ display: 'flex', alignItems: 'flex-end', pointerEvents: 'auto' }}
        >
          <PlayerBar chromeVisible={chromeVisible} />
        </footer>
      </div>

      {/* Drawers, Command Bar, Poster Modal & Diagnostics HUD */}
      <ScenePanel />
      <QueueDrawer />
      <AiCopilotDrawer />
      <CommandBar />
      <LyricPosterModal />
      <PerformanceHud />

      {/* Toast Notifications (placed cleanly at top: 104 so it never overlaps 3D hint pill) */}
      <div
        style={{
          position: 'fixed',
          top: 104,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 120,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          pointerEvents: 'none',
        }}
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            onClick={() => dismissToast(t.id)}
            style={{
              pointerEvents: 'auto',
              padding: '9px 18px',
              borderRadius: 999,
              background: 'linear-gradient(160deg, rgba(255,255,255,0.16), rgba(46,46,52,0.34))',
              backdropFilter: 'blur(38px) saturate(195%) brightness(1.16)',
              WebkitBackdropFilter: 'blur(38px) saturate(195%) brightness(1.16)',
              border:
                t.tone === 'success'
                  ? '1px solid rgba(255, 255, 255, 0.36)'
                  : t.tone === 'warn'
                    ? '1px solid rgba(255, 166, 158, 0.5)'
                    : '1px solid rgba(255, 255, 255, 0.24)',
              color: '#ffffff',
              fontSize: 13,
              boxShadow: '0 14px 36px rgba(0,0,0,0.52), inset 0 1px 0 rgba(255,255,255,0.34)',
              cursor: 'pointer',
            }}
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
};
