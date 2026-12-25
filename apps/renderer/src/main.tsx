// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import ReactDOM from 'react-dom/client';
import { initBridge } from './bridge/initBridge';
import './styles/global.css';
import './styles/mobile.css';
import './styles/studio-polish.css';
import './styles/mobile-polish.css';
import './styles/scene-library.css';
import './styles/motion.css';
import './styles/interface.css';
import { App } from './App';

initBridge();
import { DesktopLyricsApp } from './overlays/DesktopLyricsApp';
import { MiniCapsuleApp } from './overlays/MiniCapsuleApp';
import { TaskbarWidgetApp } from './overlays/TaskbarWidgetApp';
import { VideoExportApp } from './overlays/VideoExportApp';
import { ObsStageApp } from './overlays/ObsStageApp';
import { RemoteControlApp } from './overlays/RemoteControlApp';
import { RootErrorBoundary, reportRendererDiagnosticError } from './components/AppErrorBoundary';

window.addEventListener('error', (event) => {
  const err = event.error ?? `${event.message || 'Window error'} (${event.filename}:${event.lineno}:${event.colno})`;
  reportRendererDiagnosticError('window.error', err);
});

window.addEventListener('unhandledrejection', (event) => {
  reportRendererDiagnosticError('window.unhandledrejection', event.reason);
});

const hash = window.location.hash.split('?')[0];

const RootComponent =
  hash === '#desktop-lyrics'
    ? DesktopLyricsApp
    : hash === '#mini-capsule'
      ? MiniCapsuleApp
      : hash === '#taskbar-widget'
        ? TaskbarWidgetApp
        : hash === '#video-export'
          ? VideoExportApp
          : hash === '#obs-stage'
            ? ObsStageApp
            : hash === '#remote'
              ? RemoteControlApp
              : App;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <RootComponent />
    </RootErrorBoundary>
  </React.StrictMode>
);
