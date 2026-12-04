import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/global.css';
import { App } from './App';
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
