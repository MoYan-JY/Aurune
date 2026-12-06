// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React from 'react';
import ReactDOM from 'react-dom/client';
import { initBridge } from './bridge/initBridge';
import './styles/global.css';
import './styles/mobile.css';
import { App } from './App';

initBridge();
import { DesktopLyricsApp } from './overlays/DesktopLyricsApp';
import { MiniCapsuleApp } from './overlays/MiniCapsuleApp';
import { TaskbarWidgetApp } from './overlays/TaskbarWidgetApp';
import { VideoExportApp } from './overlays/VideoExportApp';
import { ObsStageApp } from './overlays/ObsStageApp';
import { RemoteControlApp } from './overlays/RemoteControlApp';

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
    <RootComponent />
  </React.StrictMode>
);
