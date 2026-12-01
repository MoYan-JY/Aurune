import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/global.css';
import { App } from './App';
import { DesktopLyricsApp } from './overlays/DesktopLyricsApp';
import { MiniCapsuleApp } from './overlays/MiniCapsuleApp';

const hash = window.location.hash;

const RootComponent =
  hash === '#desktop-lyrics'
    ? DesktopLyricsApp
    : hash === '#mini-capsule'
      ? MiniCapsuleApp
      : App;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootComponent />
  </React.StrictMode>
);
