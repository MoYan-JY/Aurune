// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { DesktopLyricBroadcast, MiniCapsuleState, SmtcTrackPayload } from '@meloharbor/shared';

interface DocPiPApi {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
  window?: Window | null;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocPiPApi;
  }
}

export type OverlayCommandHandler = (
  cmd: 'toggle' | 'prev' | 'next' | 'seek' | 'showMain' | 'toggleLyricsLock' | 'closeMini' | 'closeTaskbarWidget',
  value?: number
) => void;

/**
 * Browser OS-level adapters:
 * 1. Document Picture-in-Picture API (Chrome/Edge 116+) -> always-on-top Mini Capsule & Floating Lyrics window!
 * 2. Web Media Session API -> OS lockscreen, hardware media keys & Bluetooth headset controls.
 * 3. Screen Wake Lock API -> keeps display awake during fullscreen / immersive stage playback.
 */
export class WebPlatformAdapters {
  private pipWin: Window | null = null;
  private pipMode: 'mini' | 'lyrics' | null = null;
  private lastMini: MiniCapsuleState | null = null;
  private lastLyrics: DesktopLyricBroadcast | null = null;
  private wakeLockSentinel: { release: () => Promise<void> } | null = null;
  private mediaSessionWired = false;
  private readonly onCommand: OverlayCommandHandler;

  constructor(onCommand: OverlayCommandHandler) {
    this.onCommand = onCommand;
  }

  public supportsDocumentPiP(): boolean {
    return typeof window !== 'undefined' && typeof window.documentPictureInPicture?.requestWindow === 'function';
  }

  public isMiniOpen(): boolean {
    return Boolean(this.pipWin && !this.pipWin.closed && this.pipMode === 'mini');
  }

  public isLyricsOpen(): boolean {
    return Boolean(this.pipWin && !this.pipWin.closed && this.pipMode === 'lyrics');
  }

  public async toggleMiniCapsule(open?: boolean): Promise<boolean> {
    const wantOpen = open !== undefined ? open : !this.isMiniOpen();
    if (!wantOpen) {
      if (this.pipMode === 'mini') this.closePiP();
      return false;
    }
    return this.openPiP('mini', 360, 128);
  }

  public async toggleDesktopLyrics(open?: boolean): Promise<boolean> {
    const wantOpen = open !== undefined ? open : !this.isLyricsOpen();
    if (!wantOpen) {
      if (this.pipMode === 'lyrics') this.closePiP();
      return false;
    }
    return this.openPiP('lyrics', 560, 124);
  }

  private closePiP(): void {
    try {
      if (this.pipWin && !this.pipWin.closed) {
        this.pipWin.close();
      }
    } catch {
      // ignore
    }
    this.pipWin = null;
    this.pipMode = null;
  }

  private async openPiP(mode: 'mini' | 'lyrics', width: number, height: number): Promise<boolean> {
    if (!this.supportsDocumentPiP()) return false;
    this.closePiP();
    try {
      const win = await window.documentPictureInPicture!.requestWindow({ width, height });
      this.pipWin = win;
      this.pipMode = mode;
      win.document.title = mode === 'mini' ? 'Aurune · 迷你胶囊' : 'Aurune · 悬浮歌词';
      win.document.head.innerHTML = `<style>
        *{box-sizing:border-box;margin:0;padding:0}
        html,body{width:100%;height:100%;overflow:hidden;background:#09090d;color:#f8f3e8;font-family:'Segoe UI Variable Display','Microsoft YaHei UI',system-ui,sans-serif;user-select:none}
        .wrap{width:100%;height:100%;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px;background:radial-gradient(circle at 20% 20%,rgba(230,195,122,0.16),transparent 65%),#09090d;border:1px solid rgba(230,195,122,0.28)}
        .meta{min-width:0;flex:1;display:flex;flex-direction:column;gap:4px}
        .title{font-size:14px;font-weight:600;color:#fff8ea;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .sub{font-size:12px;color:rgba(230,195,122,0.88);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .ctrls{display:flex;align-items:center;gap:6px;flex-shrink:0}
        button{border:1px solid rgba(230,195,122,0.34);background:rgba(255,255,255,0.06);color:#f7e4bc;border-radius:999px;width:32px;height:32px;cursor:pointer;font-size:13px;display:inline-flex;align-items:center;justify-content:center}
        button:hover{background:rgba(230,195,122,0.22)}
        .lyr-wrap{width:100%;height:100%;padding:12px 18px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;gap:6px;background:radial-gradient(circle at 50% 0%,rgba(230,195,122,0.16),transparent 70%),#08080c;border:1px solid rgba(230,195,122,0.26)}
        .lyr-main{font-size:20px;font-weight:600;color:#fff9ec;line-height:1.3;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .lyr-trans{font-size:13px;color:rgba(230,195,122,0.88);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .lyr-next{font-size:11.5px;color:rgba(245,240,230,0.46);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      </style>`;
      win.addEventListener('pagehide', () => {
        if (this.pipWin === win) {
          this.pipWin = null;
          this.pipMode = null;
        }
      });
      this.renderPiP();
      return true;
    } catch {
      this.pipWin = null;
      this.pipMode = null;
      return false;
    }
  }

  public broadcastMiniCapsule(state: MiniCapsuleState): void {
    this.lastMini = state;
    if (this.isMiniOpen()) this.renderPiP();
  }

  public broadcastDesktopLyrics(state: DesktopLyricBroadcast): void {
    this.lastLyrics = state;
    if (this.isLyricsOpen()) this.renderPiP();
  }

  private renderPiP(): void {
    const win = this.pipWin;
    if (!win || win.closed) return;
    const doc = win.document;

    if (this.pipMode === 'mini') {
      const m = this.lastMini;
      if (!doc.getElementById('au-pip-mini')) {
        doc.body.innerHTML = `<div id="au-pip-mini" class="wrap">
          <div class="meta">
            <div class="title" id="au-t">Aurune</div>
            <div class="sub" id="au-s">3D 空间声场</div>
          </div>
          <div class="ctrls">
            <button id="au-prev" title="上一首">⏮</button>
            <button id="au-toggle" title="播放/暂停">▶</button>
            <button id="au-next" title="下一首">⏭</button>
          </div>
        </div>`;
        doc.getElementById('au-prev')?.addEventListener('click', () => this.onCommand('prev'));
        doc.getElementById('au-toggle')?.addEventListener('click', () => this.onCommand('toggle'));
        doc.getElementById('au-next')?.addEventListener('click', () => this.onCommand('next'));
      }
      const tEl = doc.getElementById('au-t');
      const sEl = doc.getElementById('au-s');
      const bEl = doc.getElementById('au-toggle');
      if (tEl) tEl.textContent = m?.title || 'Aurune';
      if (sEl) sEl.textContent = m?.currentLyric || m?.artist || 'Aurune';
      if (bEl) bEl.textContent = m?.playing ? '⏸' : '▶';
      return;
    }

    if (this.pipMode === 'lyrics') {
      const l = this.lastLyrics;
      if (!doc.getElementById('au-pip-lyr')) {
        doc.body.innerHTML = `<div id="au-pip-lyr" class="lyr-wrap">
          <div class="lyr-main" id="au-lm">Aurune · 等待播放</div>
          <div class="lyr-trans" id="au-lt"></div>
          <div class="lyr-next" id="au-ln"></div>
        </div>`;
      }
      const lm = doc.getElementById('au-lm');
      const lt = doc.getElementById('au-lt');
      const ln = doc.getElementById('au-ln');
      if (lm) lm.textContent = l?.text || l?.title || 'Aurune · 等待播放';
      if (lt) {
        lt.textContent = l?.translation || '';
        lt.style.display = l?.translation ? 'block' : 'none';
      }
      if (ln) ln.textContent = l?.nextText || '';
    }
  }

  public updateMediaSession(payload: SmtcTrackPayload, coverUrl?: string | null): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      if (typeof MediaMetadata !== 'undefined') {
        const artwork: MediaImage[] = coverUrl
          ? [{ src: coverUrl, sizes: '512x512', type: 'image/png' }]
          : [{ src: './icons/aurune-icon-256.png', sizes: '256x256', type: 'image/png' }];
        ms.metadata = new MediaMetadata({
          title: payload.title || 'Aurune',
          artist: payload.artist || 'Aurune',
          album: payload.album || 'Aurune',
          artwork,
        });
      }
      ms.playbackState = payload.playing ? 'playing' : 'paused';
      if (Number.isFinite(payload.durationSec) && payload.durationSec > 0) {
        ms.setPositionState?.({
          duration: payload.durationSec,
          playbackRate: 1,
          position: Math.max(0, Math.min(payload.durationSec, payload.positionSec || 0)),
        });
      }
      if (!this.mediaSessionWired) {
        this.mediaSessionWired = true;
        ms.setActionHandler('play', () => this.onCommand('toggle'));
        ms.setActionHandler('pause', () => this.onCommand('toggle'));
        ms.setActionHandler('previoustrack', () => this.onCommand('prev'));
        ms.setActionHandler('nexttrack', () => this.onCommand('next'));
        ms.setActionHandler('seekto', (details) => {
          if (typeof details.seekTime === 'number') this.onCommand('seek', details.seekTime);
        });
      }
    } catch {
      // non-fatal on restricted browsers
    }
  }

  public async setWakeLock(active: boolean): Promise<void> {
    if (typeof navigator === 'undefined') return;
    const wl = (navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (!wl) return;
    try {
      if (active && !this.wakeLockSentinel) {
        this.wakeLockSentinel = await wl.request('screen');
      } else if (!active && this.wakeLockSentinel) {
        await this.wakeLockSentinel.release();
        this.wakeLockSentinel = null;
      }
    } catch {
      this.wakeLockSentinel = null;
    }
  }

  public dispose(): void {
    this.closePiP();
    void this.setWakeLock(false);
  }
}
