// SPDX-License-Identifier: GPL-3.0-only

import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import os from 'node:os';
import { URL } from 'node:url';
import QRCode from 'qrcode';
import { WebSocketServer, WebSocket } from 'ws';
import {
  STAGE_MODE_MANIFEST,
  isBuiltinStageModeId,
  type ReverbRoomId,
  type SoundscapeRecipeId,
  type StageGatewaySettings,
  type StageGatewayStatus,
  type StageLiveStatePayload,
  type StageRemoteCommand,
} from '@meloharbor/shared';
import { generateSelfSignedLanCert } from './lan-tls.js';

export const STAGE_MAX_JSON_BYTES = 16 * 1024;
export const STAGE_RATE_WINDOW_MS = 10_000;
export const STAGE_RATE_MAX_REQUESTS = 30;
export const STAGE_PAIR_LOCKOUT_MAX_FAILS = 5;
export const STAGE_PAIR_LOCKOUT_WINDOW_MS = 5 * 60_000;
export const STAGE_WS_AUTH_TIMEOUT_MS = 3_000;

const VALID_ROOMS = new Set<ReverbRoomId>([
  'off',
  'vinyl_studio',
  'harbor_hall',
  'vinyl_lounge',
  'concert_hall',
]);

const VALID_RECIPES = new Set<SoundscapeRecipeId>([
  'rainy_monologue',
  'deep_pomodoro',
  'harbor_sleep',
]);

const MAC_VIRTUAL_IFACE_RE = /^(?:utun|awdl|llw|bridge|anpi|ap|feth|gif|stf|tun|tap|wg|zt)\d*$/i;
const FAKE_IP_BENCHMARK_RE = /^198\.1[89]\./;

export function detectLanIpv4(interfacesOverride?: NodeJS.Dict<os.NetworkInterfaceInfo[]>): string | null {
  const ifaces = interfacesOverride ?? os.networkInterfaces();
  const candidates: Array<{ ip: string; score: number }> = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    const low = name.toLowerCase();
    // Skip macOS / POSIX virtual, AirDrop, VM bridge, and VPN tunnel interfaces outright
    if (MAC_VIRTUAL_IFACE_RE.test(low)) continue;
    const isVirtual =
      low.includes('vethernet') ||
      low.includes('vmware') ||
      low.includes('virtualbox') ||
      low.includes('hyper-v') ||
      low.includes('loopback') ||
      low.includes('wsl') ||
      low.includes('docker') ||
      low.includes('tailscale');
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('169.254.')) continue;
      // Exclude RFC 2544 benchmark / proxy Fake-IP CIDR (198.18.0.0/15 used by Clash/Surge/mihomo)
      if (FAKE_IP_BENCHMARK_RE.test(info.address)) continue;
      let score = isVirtual ? 1 : 10;
      if (info.address.startsWith('192.168.')) score += 6;
      else if (info.address.startsWith('10.')) score += 4;
      else if (info.address.startsWith('172.')) score += 2;
      if (low === 'en0') {
        score += 5;
      } else if (/^en\d+$/i.test(low)) {
        score += 3;
      } else if (
        low.includes('wi-fi') ||
        low.includes('wlan') ||
        low.includes('ethernet') ||
        low.includes('以太网')
      ) {
        score += 3;
      }
      candidates.push({ ip: info.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.ip ?? null;
}

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function validateRemoteCommand(raw: unknown): StageRemoteCommand | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const type = obj.type;
  switch (type) {
    case 'playback:toggle':
    case 'playback:next':
    case 'playback:prev':
    case 'stem:toggleKtv':
    case 'wallpaper:toggle':
      return { type };
    case 'playback:seek': {
      const pos = Number(obj.positionSec);
      if (!Number.isFinite(pos) || pos < 0 || pos > 86_400) return null;
      return { type, positionSec: pos };
    }
    case 'audio:volume': {
      const vol = Number(obj.volume);
      if (!Number.isFinite(vol)) return null;
      return { type, volume: Math.max(0, Math.min(1, vol)) };
    }
    case 'stage:setMode': {
      if (typeof obj.stageMode !== 'string' || !isBuiltinStageModeId(obj.stageMode)) return null;
      return { type, stageMode: obj.stageMode };
    }
    case 'soundscape:setRoom': {
      if (typeof obj.room !== 'string' || !VALID_ROOMS.has(obj.room as ReverbRoomId)) return null;
      return { type, room: obj.room as ReverbRoomId };
    }
    case 'soundscape:applyRecipe': {
      if (typeof obj.recipe !== 'string' || !VALID_RECIPES.has(obj.recipe as SoundscapeRecipeId)) {
        return null;
      }
      return { type, recipe: obj.recipe as SoundscapeRecipeId };
    }
    case 'ai:prompt': {
      if (typeof obj.prompt !== 'string') return null;
      const trimmed = obj.prompt.trim();
      if (!trimmed || trimmed.length > 500) return null;
      return { type, prompt: trimmed };
    }
    default:
      return null;
  }
}

function buildStandaloneObsHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Aurune · OBS 透明舞台源</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%; height: 100%; overflow: hidden;
    background: transparent;
    font-family: "Segoe UI Variable Display", "Microsoft YaHei UI", -apple-system, sans-serif;
    color: #fffdf8;
  }
  body.solid-bg {
    background: radial-gradient(circle at 50% 42%, #1b160e 0%, #090806 62%, #020203 100%);
  }
  #wrap {
    width: 100vw; height: 100vh;
    display: flex; flex-direction: column; align-items: center; justify-content: flex-end;
    padding: 42px 56px 54px;
    gap: 14px;
    position: relative;
  }
  #wrap.centered { justify-content: center; }
  #lyric-box {
    text-align: center; max-width: 88vw;
    transition: transform 280ms cubic-bezier(.22,1,.36,1), opacity 220ms ease;
  }
  #lyric-main {
    font-size: clamp(32px, 4.4vw, 68px);
    font-weight: 700;
    line-height: 1.24;
    letter-spacing: 0.02em;
    color: #fffdf8;
    text-shadow: 0 3px 22px rgba(0,0,0,0.78), 0 0 28px var(--accent-glow, rgba(230,195,122,0.52));
    transition: font-size 260ms ease, text-shadow 260ms ease;
  }
  #lyric-main.chorus {
    font-size: clamp(36px, 5vw, 76px);
    text-shadow: 0 4px 26px rgba(0,0,0,0.85), 0 0 44px var(--accent-glow, rgba(230,195,122,0.88));
  }
  #lyric-trans {
    margin-top: 8px;
    font-size: clamp(16px, 1.9vw, 28px);
    color: rgba(246, 240, 228, 0.8);
    text-shadow: 0 2px 12px rgba(0,0,0,0.76);
  }
  #lyric-next {
    margin-top: 8px;
    font-size: clamp(14px, 1.6vw, 24px);
    color: rgba(235, 228, 214, 0.48);
    text-shadow: 0 2px 10px rgba(0,0,0,0.7);
  }
  #mini-card {
    position: absolute; left: 28px; top: 24px;
    display: flex; align-items: center; gap: 12px;
    padding: 10px 16px; border-radius: 999px;
    background: rgba(12, 11, 9, 0.56);
    border: 1px solid rgba(230, 195, 122, 0.34);
    backdrop-filter: blur(18px);
    box-shadow: 0 10px 28px rgba(0,0,0,0.42);
  }
  #mini-card.hidden { display: none; }
  .dot {
    width: 9px; height: 9px; border-radius: 50%;
    background: var(--accent, #e6c37a);
    box-shadow: 0 0 12px var(--accent, #e6c37a);
  }
  .meta-title { font-size: 14px; font-weight: 600; color: #fff; }
  .meta-artist { font-size: 11px; color: rgba(240,234,224,0.72); }
</style>
</head>
<body>
  <div id="wrap">
    <div id="mini-card">
      <span class="dot"></span>
      <div>
        <div class="meta-title" id="track-title">Aurune</div>
        <div class="meta-artist" id="track-artist">等待播放连接…</div>
      </div>
    </div>
    <div id="lyric-box">
      <div id="lyric-main">Aurune · 透明直播歌词源</div>
      <div id="lyric-trans"></div>
      <div id="lyric-next"></div>
    </div>
  </div>
<script>
(function(){
  const qs = new URLSearchParams(location.search);
  const transparent = qs.get('transparent') !== '0';
  const showCard = qs.get('card') !== '0';
  const align = qs.get('align') || 'bottom';
  const token = qs.get('token') || '';
  const code = qs.get('code') || '';
  if (!transparent) document.body.classList.add('solid-bg');
  if (!showCard) document.getElementById('mini-card').classList.add('hidden');
  if (align === 'center') document.getElementById('wrap').classList.add('centered');

  const $title = document.getElementById('track-title');
  const $artist = document.getElementById('track-artist');
  const $main = document.getElementById('lyric-main');
  const $trans = document.getElementById('lyric-trans');
  const $next = document.getElementById('lyric-next');

  function applyState(s) {
    if (!s) return;
    const accent = s.themeAccent || '#e6c37a';
    document.documentElement.style.setProperty('--accent', accent);
    $title.textContent = s.title || 'Aurune';
    $artist.textContent = (s.artist || 'Aurune') + (s.playing ? ' · 播放中' : ' · 已暂停');
    $main.textContent = s.lyricText || s.title || '♪';
    $main.classList.toggle('chorus', Boolean(s.isChorusActive));
    $trans.textContent = s.translationText || '';
    $next.textContent = s.nextLyricText || '';
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(proto + '//' + location.host + '/ws?role=obs');
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token: token || code }));
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'state') applyState(msg.payload);
      } catch {}
    };
    ws.onclose = (ev) => {
      if (ev.code === 4401 || ev.code === 4403) return;
      setTimeout(connect, 1800);
    };
  }
  connect();
})();
</script>
</body>
</html>`;
}

function buildStandaloneRemoteHtml(): string {
  const modeCount = STAGE_MODE_MANIFEST.length;
  const modeOptionsJson = JSON.stringify(
    STAGE_MODE_MANIFEST.map((m) => ({ id: m.id, name: m.name }))
  ).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>Aurune · 手机遥控台</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
  body {
    min-height: 100vh;
    background: radial-gradient(circle at 50% 0%, #241c11 0%, #0b0a08 55%, #030304 100%);
    color: #fffdf8;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI Variable Display", "PingFang SC", sans-serif;
    padding: 18px 16px 36px;
  }
  .shell { max-width: 460px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
  .glass {
    background: rgba(255,255,255,0.06);
    border: 1px solid rgba(255,255,255,0.14);
    border-radius: 20px;
    padding: 16px;
    backdrop-filter: blur(22px);
    box-shadow: 0 12px 32px rgba(0,0,0,0.45);
  }
  .brand { display: flex; justify-content: space-between; align-items: center; font-size: 13px; color: #e6c37a; letter-spacing: 0.1em; }
  .badge { font-size: 11px; padding: 3px 9px; border-radius: 999px; background: rgba(230,195,122,0.16); color: #f6dca0; }
  .title { font-size: 21px; font-weight: 700; margin-top: 4px; }
  .artist { font-size: 13px; color: rgba(240,234,224,0.68); margin-top: 2px; }
  .lyric {
    margin-top: 12px; padding: 12px; border-radius: 14px;
    background: rgba(0,0,0,0.34); font-size: 15px; line-height: 1.5;
    text-align: center; color: #fffdf8; min-height: 54px;
    display: flex; align-items: center; justify-content: center;
  }
  .controls { display: flex; align-items: center; justify-content: center; gap: 16px; margin-top: 14px; }
  button {
    border: 1px solid rgba(255,255,255,0.16);
    background: rgba(255,255,255,0.08);
    color: #fff; border-radius: 14px; padding: 10px 14px;
    font-size: 13px; cursor: pointer;
  }
  button.gold { background: linear-gradient(135deg, #e6c37a, #c79c4c); color: #120f08; border-color: transparent; font-weight: 700; }
  button.active { border-color: #e6c37a; background: rgba(230,195,122,0.2); color: #ffe7b0; }
  input[type="range"] { width: 100%; accent-color: #e6c37a; margin-top: 8px; }
  .section-title { font-size: 12px; color: rgba(240,234,224,0.68); margin-bottom: 8px; }
  .pills { display: flex; flex-wrap: wrap; gap: 7px; }
  .pills button { padding: 6px 10px; font-size: 12px; border-radius: 999px; }
  .ai-row { display: flex; gap: 8px; }
  .ai-row input, #pair-code {
    flex: 1; background: rgba(0,0,0,0.45); color: #fff;
    border: 1px solid rgba(255,255,255,0.2); border-radius: 12px;
    padding: 10px 12px; font-size: 14px; outline: none;
  }
  #pair-overlay { display: flex; flex-direction: column; gap: 12px; }
  .hidden { display: none !important; }
  #toast { font-size: 12px; color: #8ef0b8; min-height: 18px; text-align: center; }
</style>
</head>
<body>
<div class="shell">
  <div class="brand">
    <span>AURUNE 遥控台</span>
    <span class="badge" id="conn-badge">待配对</span>
  </div>

  <div class="glass" id="pair-overlay">
    <div style="font-size:15px;font-weight:600;">输入桌面端 6 位动态配对码</div>
    <input id="pair-code" type="text" inputmode="numeric" maxlength="6" placeholder="例如 482910" />
    <button class="gold" id="pair-btn">安全配对并连接</button>
    <div id="pair-err" style="font-size:12px;color:#ff9e9e;"></div>
  </div>

  <div id="app" class="hidden" style="display:flex;flex-direction:column;gap:14px;">
    <div class="glass">
      <div class="title" id="t-title">等待播放</div>
      <div class="artist" id="t-artist">Aurune</div>
      <div class="lyric" id="t-lyric">♪</div>
      <input id="seek-bar" type="range" min="0" max="100" step="0.5" value="0" />
      <div class="controls">
        <button id="btn-prev">上一首</button>
        <button class="gold" id="btn-toggle" style="min-width:104px;">播放 / 暂停</button>
        <button id="btn-next">下一首</button>
      </div>
      <div style="margin-top:12px;">
        <div class="section-title">音量 <span id="vol-val">80%</span></div>
        <input id="vol-bar" type="range" min="0" max="100" value="80" />
      </div>
    </div>

    <div class="glass">
      <div class="section-title">AI 听歌副驾 3.0 · 自然语言控场与排歌</div>
      <div class="ai-row">
        <input id="ai-input" type="text" placeholder="如：切到雨窗模式，来 3 首温柔夜色爵士" />
        <button class="gold" id="ai-send">发送</button>
      </div>
    </div>

    <div class="glass">
      <div class="section-title">快捷功能</div>
      <div class="pills">
        <button id="btn-ktv">KTV 消人声</button>
        <button id="btn-wallpaper">动态歌词壁纸</button>
        <button data-recipe="rainy_monologue">雨夜独白</button>
        <button data-recipe="deep_pomodoro">深度专注番茄</button>
        <button data-recipe="harbor_sleep">海港助眠</button>
      </div>
    </div>

    <div class="glass">
      <div class="section-title">${modeCount} 套 3D / 词境舞台模式</div>
      <div class="pills" id="mode-pills"></div>
    </div>

    <div id="toast"></div>
  </div>
</div>
<script>
(function(){
  const MODES = ${modeOptionsJson};
  const qs = new URLSearchParams(location.search);
  const hashQs = new URLSearchParams((location.hash || '').replace(/^#/, ''));
  let token = hashQs.get('token') || qs.get('token') || localStorage.getItem('mh_stage_token') || '';
  const urlCode = hashQs.get('code') || qs.get('code') || '';
  if (location.hash || qs.has('code') || qs.has('token')) {
    try { history.replaceState(null, '', location.pathname); } catch {}
  }
  let ws = null;
  let lastDuration = 100;

  const $badge = document.getElementById('conn-badge');
  const $pair = document.getElementById('pair-overlay');
  const $pairInput = document.getElementById('pair-code');
  const $pairErr = document.getElementById('pair-err');
  const $app = document.getElementById('app');
  const $toast = document.getElementById('toast');
  const $modes = document.getElementById('mode-pills');

  MODES.forEach((m) => {
    const b = document.createElement('button');
    b.textContent = m.name;
    b.dataset.mode = m.id;
    b.onclick = () => sendCmd({ type: 'stage:setMode', stageMode: m.id });
    $modes.appendChild(b);
  });

  function showToast(msg) {
    $toast.textContent = msg;
    setTimeout(() => { if ($toast.textContent === msg) $toast.textContent = ''; }, 2400);
  }

  async function sendCmd(cmd) {
    try {
      const r = await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: JSON.stringify(cmd),
      });
      if (r.status === 401) {
        token = '';
        localStorage.removeItem('mh_stage_token');
        $pair.classList.remove('hidden');
        $app.classList.add('hidden');
        $badge.textContent = '需重新配对';
        return;
      }
      if (r.ok) showToast('指令已送达桌面端');
    } catch {
      showToast('网络中断，正在重连…');
    }
  }

  function applyState(s) {
    if (!s) return;
    document.getElementById('t-title').textContent = s.title || '未在播放';
    document.getElementById('t-artist').textContent = s.artist || 'Aurune';
    document.getElementById('t-lyric').textContent = s.lyricText || '♪';
    document.getElementById('btn-toggle').textContent = s.playing ? '暂停' : '播放';
    lastDuration = Math.max(1, s.durationSec || 1);
    const seek = document.getElementById('seek-bar');
    seek.max = String(lastDuration);
    seek.value = String(Math.min(lastDuration, s.positionSec || 0));
    const volPct = Math.round((s.volume ?? 0.8) * 100);
    document.getElementById('vol-bar').value = String(volPct);
    document.getElementById('vol-val').textContent = volPct + '%';
    document.getElementById('btn-ktv').classList.toggle('active', Boolean(s.ktvActive));
    document.getElementById('btn-wallpaper').classList.toggle('active', Boolean(s.wallpaperActive));
    $modes.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === s.stageMode);
    });
  }

  function startWs() {
    if (ws) try { ws.close(); } catch {}
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(proto + '//' + location.host + '/ws?role=remote');
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token }));
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'auth_ok') {
          $badge.textContent = location.protocol === 'https:' ? 'TLS 安全连接' : '已安全连接';
          $pair.classList.add('hidden');
          $app.classList.remove('hidden');
        } else if (msg.type === 'state') {
          applyState(msg.payload);
        }
      } catch {}
    };
    ws.onclose = (ev) => {
      if (ev.code === 4401) {
        token = '';
        localStorage.removeItem('mh_stage_token');
        $pair.classList.remove('hidden');
        $app.classList.add('hidden');
        $badge.textContent = '配对码已过期';
      } else {
        $badge.textContent = '重连中…';
        setTimeout(() => { if (token) startWs(); }, 2000);
      }
    };
  }

  async function doPair(code) {
    $pairErr.textContent = '';
    const r = await fetch('/api/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: String(code || '').trim() }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.token) {
      token = j.token;
      localStorage.setItem('mh_stage_token', token);
      startWs();
    } else {
      $pairErr.textContent = j.error || '配对码不正确';
    }
  }

  document.getElementById('pair-btn').onclick = () => doPair($pairInput.value);
  document.getElementById('btn-prev').onclick = () => sendCmd({ type: 'playback:prev' });
  document.getElementById('btn-toggle').onclick = () => sendCmd({ type: 'playback:toggle' });
  document.getElementById('btn-next').onclick = () => sendCmd({ type: 'playback:next' });
  document.getElementById('btn-ktv').onclick = () => sendCmd({ type: 'stem:toggleKtv' });
  document.getElementById('btn-wallpaper').onclick = () => sendCmd({ type: 'wallpaper:toggle' });
  document.getElementById('seek-bar').onchange = (e) => sendCmd({ type: 'playback:seek', positionSec: Number(e.target.value) });
  document.getElementById('vol-bar').onchange = (e) => sendCmd({ type: 'audio:volume', volume: Number(e.target.value) / 100 });
  document.querySelectorAll('[data-recipe]').forEach((b) => {
    b.onclick = () => sendCmd({ type: 'soundscape:applyRecipe', recipe: b.dataset.recipe });
  });
  document.getElementById('ai-send').onclick = () => {
    const inp = document.getElementById('ai-input');
    const txt = inp.value.trim();
    if (!txt) return;
    sendCmd({ type: 'ai:prompt', prompt: txt });
    inp.value = '';
    showToast('已发送给 AI 听歌副驾 3.0');
  };

  if (urlCode) {
    $pairInput.value = urlCode;
    doPair(urlCode);
  } else if (token) {
    startWs();
  }
})();
</script>
</body>
</html>`;
}

export interface StageGatewayServerOptions {
  onCommand: (cmd: StageRemoteCommand, meta: { clientIp: string }) => void;
  onStatusChange?: (status: StageGatewayStatus) => void;
  rateLimitMax?: number;
  rateWindowMs?: number;
  maxBodyBytes?: number;
}

/**
 * T3.3 Open Stage Gateway Server (`core-service` HTTP + WebSocket):
 * - Default disabled; when enabled binds `127.0.0.1` unless `allowLanRemote` is explicitly checked.
 * - Provides transparent OBS Browser Source (`/obs` + `/ws?role=obs`).
 * - Provides LAN Mobile Remote Control (`/remote` + `/api/pair` + `/api/command` + `/ws?role=remote`)
 *   secured with 6-digit dynamic pairing code, Bearer token, JSON body size limit (16 KB), and
 *   per-IP sliding-window rate limiting (30 req / 10s).
 */
export class StageGatewayServer {
  private server: http.Server | https.Server | null = null;
  private wss: WebSocketServer | null = null;
  private readonly obsClients = new Set<WebSocket>();
  private readonly remoteClients = new Set<WebSocket>();
  private readonly rateHits = new Map<string, number[]>();
  private readonly pairFailures = new Map<string, number[]>();

  private settings: StageGatewaySettings = {
    enabled: false,
    port: 19735,
    allowLanRemote: false,
    autoEcoOnObsConnect: true,
  };
  private actualPort = 19735;
  private bindHost = '127.0.0.1';
  private tlsEnabled = false;
  private tlsFingerprint: string | null = null;
  private pairingCode = '';
  private authToken = '';
  private obsToken = '';
  private qrDataUrl: string | null = null;
  private lanIp: string | null = null;
  private lastError: string | null = null;
  private latestState: StageLiveStatePayload | null = null;

  private readonly onCommand: StageGatewayServerOptions['onCommand'];
  private readonly onStatusChange?: StageGatewayServerOptions['onStatusChange'];
  private readonly rateLimitMax: number;
  private readonly rateWindowMs: number;
  private readonly maxBodyBytes: number;
  private readonly obsHtml: string;
  private readonly remoteHtml: string;

  constructor(options: StageGatewayServerOptions) {
    this.onCommand = options.onCommand;
    this.onStatusChange = options.onStatusChange;
    this.rateLimitMax = options.rateLimitMax ?? STAGE_RATE_MAX_REQUESTS;
    this.rateWindowMs = options.rateWindowMs ?? STAGE_RATE_WINDOW_MS;
    this.maxBodyBytes = options.maxBodyBytes ?? STAGE_MAX_JSON_BYTES;
    this.obsHtml = buildStandaloneObsHtml();
    this.remoteHtml = buildStandaloneRemoteHtml();
    this.generateCredentials();
  }

  private generateCredentials(): void {
    this.pairingCode = String(crypto.randomInt(100000, 1000000));
    this.authToken = crypto.randomBytes(24).toString('hex');
    this.obsToken = crypto.randomBytes(24).toString('hex');
  }

  private async refreshQrDataUrl(): Promise<void> {
    if (!this.server) {
      this.qrDataUrl = null;
      return;
    }
    const proto = this.tlsEnabled ? 'https' : 'http';
    // Use URL #fragment so pairing code is NEVER sent in HTTP GET lines or Referer headers
    const targetUrl =
      this.settings.allowLanRemote && this.lanIp
        ? `https://${this.lanIp}:${this.actualPort}/remote#code=${this.pairingCode}`
        : `${proto}://127.0.0.1:${this.actualPort}/remote#code=${this.pairingCode}`;
    try {
      this.qrDataUrl = await QRCode.toDataURL(targetUrl, {
        margin: 1,
        width: 220,
        errorCorrectionLevel: 'M',
        color: {
          dark: '#0f0d0a',
          light: '#fffdf8',
        },
      });
    } catch {
      this.qrDataUrl = null;
    }
  }

  public getStatus(): StageGatewayStatus {
    const running = this.server !== null;
    const port = running ? this.actualPort : this.settings.port;
    const proto = this.tlsEnabled ? 'https' : 'http';
    const obsUrl = `${proto}://127.0.0.1:${port}/obs?transparent=0&card=1&token=${this.obsToken}`;
    const obsTransparentUrl = `${proto}://127.0.0.1:${port}/obs?transparent=1&card=1&token=${this.obsToken}`;
    const remoteLocalUrl = `${proto}://127.0.0.1:${port}/remote#code=${this.pairingCode}`;
    const remoteLanUrl =
      running && this.settings.allowLanRemote && this.lanIp
        ? `https://${this.lanIp}:${port}/remote#code=${this.pairingCode}`
        : null;
    return {
      running,
      port,
      bindHost: this.bindHost,
      allowLanRemote: this.settings.allowLanRemote,
      pairingCode: this.pairingCode,
      authToken: this.authToken,
      obsToken: this.obsToken,
      tlsEnabled: this.tlsEnabled,
      tlsFingerprint: this.tlsFingerprint,
      obsUrl,
      obsTransparentUrl,
      remoteLocalUrl,
      remoteLanUrl,
      lanIp: this.lanIp,
      qrDataUrl: this.qrDataUrl,
      obsClientCount: this.obsClients.size,
      remoteClientCount: this.remoteClients.size,
      lastError: this.lastError,
    };
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus());
  }

  public async configure(next: StageGatewaySettings): Promise<StageGatewayStatus> {
    const port = Number.isInteger(next.port) && next.port >= 0 && next.port <= 65535 ? next.port : 19735;
    const normalized: StageGatewaySettings = {
      enabled: Boolean(next.enabled),
      port,
      allowLanRemote: Boolean(next.allowLanRemote),
      autoEcoOnObsConnect: next.autoEcoOnObsConnect !== false,
    };

    const needsRestart =
      this.server !== null &&
      (this.settings.port !== normalized.port ||
        this.settings.allowLanRemote !== normalized.allowLanRemote);

    this.settings = normalized;
    this.lastError = null;

    if (!normalized.enabled) {
      await this.stop();
      return this.getStatus();
    }

    if (needsRestart) {
      await this.stop();
    }

    if (!this.server) {
      await this.startInternal();
    } else {
      await this.refreshQrDataUrl();
      this.emitStatus();
    }
    return this.getStatus();
  }

  public async rotateCode(): Promise<StageGatewayStatus> {
    this.generateCredentials();
    this.pairFailures.clear();
    // Disconnect existing remote AND OBS clients so rotated tokens cannot keep operating
    for (const ws of [...this.remoteClients, ...this.obsClients]) {
      try {
        ws.close(4401, 'Credentials rotated');
      } catch {
        // ignore
      }
    }
    this.remoteClients.clear();
    this.obsClients.clear();
    await this.refreshQrDataUrl();
    this.emitStatus();
    return this.getStatus();
  }

  public publishState(state: StageLiveStatePayload): void {
    this.latestState = state;
    if (this.obsClients.size === 0 && this.remoteClients.size === 0) return;
    const wire = JSON.stringify({ type: 'state', payload: state });
    for (const ws of this.obsClients) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(wire);
        } catch {
          // ignore
        }
      }
    }
    for (const ws of this.remoteClients) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(wire);
        } catch {
          // ignore
        }
      }
    }
  }

  private checkRateLimit(ip: string): boolean {
    const now = Date.now();
    if (!this.rateHits.has(ip) && this.rateHits.size >= 1024) {
      for (const [k, v] of this.rateHits) {
        const alive = v.filter((ts) => now - ts < this.rateWindowMs);
        if (alive.length === 0) this.rateHits.delete(k);
        else this.rateHits.set(k, alive);
      }
      while (this.rateHits.size >= 1024) {
        const oldest = this.rateHits.keys().next().value;
        if (oldest === undefined) break;
        this.rateHits.delete(oldest);
      }
    }
    const list = this.rateHits.get(ip) ?? [];
    const fresh = list.filter((ts) => now - ts < this.rateWindowMs);
    if (fresh.length >= this.rateLimitMax) {
      this.rateHits.set(ip, fresh);
      return false;
    }
    fresh.push(now);
    this.rateHits.set(ip, fresh);
    return true;
  }

  private isPairingLockedOut(ip: string): boolean {
    const now = Date.now();
    const list = (this.pairFailures.get(ip) ?? []).filter((ts) => now - ts < STAGE_PAIR_LOCKOUT_WINDOW_MS);
    if (list.length === 0) this.pairFailures.delete(ip);
    else this.pairFailures.set(ip, list);
    return list.length >= STAGE_PAIR_LOCKOUT_MAX_FAILS;
  }

  private recordPairingFailure(ip: string): void {
    const now = Date.now();
    if (!this.pairFailures.has(ip) && this.pairFailures.size >= 1024) {
      for (const [k, v] of this.pairFailures) {
        const alive = v.filter((ts) => now - ts < STAGE_PAIR_LOCKOUT_WINDOW_MS);
        if (alive.length === 0) this.pairFailures.delete(k);
        else this.pairFailures.set(k, alive);
      }
      while (this.pairFailures.size >= 1024) {
        const oldest = this.pairFailures.keys().next().value;
        if (oldest === undefined) break;
        this.pairFailures.delete(oldest);
      }
    }
    const list = (this.pairFailures.get(ip) ?? []).filter((ts) => now - ts < STAGE_PAIR_LOCKOUT_WINDOW_MS);
    list.push(now);
    this.pairFailures.set(ip, list);
  }

  private isAllowedWsOrigin(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin) return true; // Non-browser native clients (OBS / Node ws)
    try {
      const parsed = new URL(origin);
      const host = parsed.hostname.toLowerCase();
      if (host === '127.0.0.1' || host === 'localhost' || host === '::1') return true;
      if (this.lanIp && host === this.lanIp.toLowerCase()) return true;
      return false;
    } catch {
      return false;
    }
  }

  private isValidRemoteSecret(candidate: string): boolean {
    if (!candidate) return false;
    return timingSafeEquals(candidate, this.authToken);
  }

  private isValidObsSecret(candidate: string): boolean {
    if (!candidate) return false;
    return timingSafeEquals(candidate, this.obsToken) || timingSafeEquals(candidate, this.authToken);
  }

  private isAuthorized(req: IncomingMessage, url: URL): boolean {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      const candidate = authHeader.slice(7).trim();
      if (this.isValidRemoteSecret(candidate)) return true;
    }
    const qToken = url.searchParams.get('token') || '';
    if (this.isValidRemoteSecret(qToken)) return true;
    return false;
  }

  private isObsAuthorized(req: IncomingMessage, url: URL): boolean {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      const candidate = authHeader.slice(7).trim();
      if (this.isValidObsSecret(candidate)) return true;
    }
    const qToken = url.searchParams.get('token') || '';
    if (this.isValidObsSecret(qToken)) return true;
    return false;
  }

  private readJsonBody(req: IncomingMessage): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
    return new Promise((resolve) => {
      const contentLen = Number(req.headers['content-length'] || 0);
      if (Number.isFinite(contentLen) && contentLen > this.maxBodyBytes) {
        req.resume();
        resolve({ ok: false, status: 413, error: 'Payload exceeds 16 KB limit' });
        return;
      }

      const chunks: Buffer[] = [];
      let total = 0;
      let rejected = false;

      req.on('data', (chunk: Buffer) => {
        if (rejected) return;
        total += chunk.length;
        if (total > this.maxBodyBytes) {
          rejected = true;
          resolve({ ok: false, status: 413, error: 'Payload exceeds 16 KB limit' });
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (rejected) return;
        const text = Buffer.concat(chunks).toString('utf8').trim();
        if (!text) {
          resolve({ ok: true, data: {} });
          return;
        }
        try {
          resolve({ ok: true, data: JSON.parse(text) });
        } catch {
          resolve({ ok: false, status: 400, error: 'Invalid JSON body' });
        }
      });
      req.on('error', () => {
        if (!rejected) resolve({ ok: false, status: 400, error: 'Stream read error' });
      });
    });
  }

  private sendJson(res: ServerResponse, status: number, body: unknown): void {
    const payload = JSON.stringify(body);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    };
    if (this.tlsEnabled) {
      headers['Strict-Transport-Security'] = 'max-age=3600';
    }
    res.writeHead(status, headers);
    res.end(payload);
  }

  private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const clientIp = req.socket.remoteAddress || 'unknown';
    const method = (req.method || 'GET').toUpperCase();
    const proto = this.tlsEnabled ? 'https' : 'http';
    const url = new URL(req.url || '/', `${proto}://127.0.0.1:${this.actualPort}`);

    // Reject cross-site browser requests to API endpoints (prevents cross-origin pairing lockout DoS)
    if (url.pathname.startsWith('/api/')) {
      if (req.headers.origin && !this.isAllowedWsOrigin(req)) {
        this.sendJson(res, 403, { ok: false, error: 'Forbidden cross-origin API request' });
        return;
      }
      if (!this.checkRateLimit(clientIp)) {
        this.sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' });
        return;
      }
    }

    if (method === 'GET' && url.pathname === '/health') {
      // Minimal health check — do not leak connected client telemetry to unauthenticated LAN scanners
      this.sendJson(res, 200, { ok: true, tls: this.tlsEnabled });
      return;
    }

    if (method === 'GET' && (url.pathname === '/obs' || url.pathname === '/obs/')) {
      // Mandatory OBS token authentication EVEN on loopback (prevents unauthenticated local/cross-origin snooping!)
      if (!this.isObsAuthorized(req, url)) {
        this.sendJson(res, 401, { ok: false, error: 'Unauthorized OBS request: valid obs token required' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        ...(this.tlsEnabled ? { 'Strict-Transport-Security': 'max-age=3600' } : {}),
      });
      res.end(this.obsHtml);
      return;
    }

    if (method === 'GET' && (url.pathname === '/remote' || url.pathname === '/remote/' || url.pathname === '/')) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        ...(this.tlsEnabled ? { 'Strict-Transport-Security': 'max-age=3600' } : {}),
      });
      res.end(this.remoteHtml);
      return;
    }

    if (method === 'POST' && url.pathname === '/api/pair') {
      if (this.isPairingLockedOut(clientIp)) {
        this.sendJson(res, 429, { ok: false, error: 'Too many invalid pairing attempts; temporarily locked' });
        return;
      }
      const parsed = await this.readJsonBody(req);
      if (!parsed.ok) {
        this.sendJson(res, parsed.status, { ok: false, error: parsed.error });
        return;
      }
      const code =
        parsed.data && typeof parsed.data === 'object'
          ? String((parsed.data as Record<string, unknown>).code ?? '').trim()
          : '';
      if (!code || !timingSafeEquals(code, this.pairingCode)) {
        this.recordPairingFailure(clientIp);
        this.sendJson(res, 401, { ok: false, error: 'Invalid pairing code' });
        return;
      }
      this.pairFailures.delete(clientIp);
      this.sendJson(res, 200, { ok: true, token: this.authToken });
      return;
    }

    if (method === 'GET' && url.pathname === '/api/state') {
      if (!this.isAuthorized(req, url)) {
        this.sendJson(res, 401, { ok: false, error: 'Unauthorized' });
        return;
      }
      this.sendJson(res, 200, { ok: true, state: this.latestState });
      return;
    }

    if (method === 'POST' && url.pathname === '/api/command') {
      if (!this.isAuthorized(req, url)) {
        this.sendJson(res, 401, { ok: false, error: 'Unauthorized' });
        return;
      }
      const parsed = await this.readJsonBody(req);
      if (!parsed.ok) {
        this.sendJson(res, parsed.status, { ok: false, error: parsed.error });
        return;
      }
      const cmd = validateRemoteCommand(parsed.data);
      if (!cmd) {
        this.sendJson(res, 400, { ok: false, error: 'Invalid remote command' });
        return;
      }
      this.onCommand(cmd, { clientIp });
      this.sendJson(res, 200, { ok: true, accepted: cmd.type });
      return;
    }

    this.sendJson(res, 404, { ok: false, error: 'Not found' });
  }

  private async startInternal(): Promise<void> {
    this.bindHost = this.settings.allowLanRemote ? '0.0.0.0' : '127.0.0.1';
    this.lanIp = this.settings.allowLanRemote ? detectLanIpv4() : null;

    const requestHandler = (req: IncomingMessage, res: ServerResponse) => {
      void this.handleHttpRequest(req, res).catch(() => {
        if (!res.headersSent) {
          this.sendJson(res, 500, { ok: false, error: 'Internal gateway error' });
        }
      });
    };

    // Security: LAN remote mode ALWAYS runs over TLS 1.2/1.3 (HTTPS + WSS) using an auto-generated
    // ECDSA P-256 X.509 v3 certificate (zero plaintext credentials/commands over Wi-Fi!).
    let srv: http.Server | https.Server;
    if (this.settings.allowLanRemote) {
      const tlsBundle = generateSelfSignedLanCert(this.lanIp);
      this.tlsEnabled = true;
      this.tlsFingerprint = tlsBundle.fingerprintSha256;
      srv = https.createServer(
        {
          key: tlsBundle.keyPem,
          cert: tlsBundle.certPem,
          minVersion: 'TLSv1.2',
        },
        requestHandler
      );
    } else {
      this.tlsEnabled = false;
      this.tlsFingerprint = null;
      srv = http.createServer(requestHandler);
    }

    const wss = new WebSocketServer({
      server: srv,
      path: '/ws',
      maxPayload: this.maxBodyBytes,
    });

    // ws re-emits the HTTP server's errors here (e.g. EADDRINUSE). They are handled on `srv` below, but
    // without a listener Node would treat them as uncaught and exit the whole core service.
    wss.on('error', () => {});

    wss.on('connection', (ws, req) => {
      // Oversized or malformed frames raise 'error' on the socket; drop that client only.
      ws.on('error', () => ws.terminate());

      const clientIp = req.socket.remoteAddress || 'unknown';
      if (!this.isAllowedWsOrigin(req)) {
        ws.close(4403, 'Forbidden cross-site WebSocket origin');
        return;
      }

      const proto = this.tlsEnabled ? 'https' : 'http';
      const url = new URL(req.url || '/ws', `${proto}://127.0.0.1:${this.actualPort}`);
      const role = url.searchParams.get('role') === 'obs' ? 'obs' : 'remote';

      const attachObs = () => {
        this.obsClients.add(ws);
        this.emitStatus();
        try {
          ws.send(JSON.stringify({ type: 'auth_ok', role: 'obs' }));
          if (this.latestState) {
            ws.send(JSON.stringify({ type: 'state', payload: this.latestState }));
          }
        } catch {
          // ignore
        }
        ws.on('close', () => {
          this.obsClients.delete(ws);
          this.emitStatus();
        });
      };

      const attachRemote = () => {
        this.remoteClients.add(ws);
        this.emitStatus();
        try {
          ws.send(JSON.stringify({ type: 'auth_ok', role: 'remote' }));
          if (this.latestState) {
            ws.send(JSON.stringify({ type: 'state', payload: this.latestState }));
          }
        } catch {
          // ignore
        }
        ws.on('message', (raw) => {
          if (!this.checkRateLimit(clientIp)) {
            ws.send(JSON.stringify({ type: 'error', status: 429, error: 'Rate limit exceeded' }));
            return;
          }
          try {
            const parsed = JSON.parse(raw.toString('utf8'));
            if (parsed?.type === 'auth') return;
            const payload = parsed?.type === 'command' ? parsed.payload : parsed;
            const cmd = validateRemoteCommand(payload);
            if (cmd) {
              this.onCommand(cmd, { clientIp });
              ws.send(JSON.stringify({ type: 'ack', accepted: cmd.type }));
            }
          } catch {
            // ignore malformed WS frames
          }
        });
        ws.on('close', () => {
          this.remoteClients.delete(ws);
          this.emitStatus();
        });
      };

      // Option 1: Already authenticated via Authorization header or explicit token param
      const hasImmediateToken =
        Boolean(req.headers.authorization) || url.searchParams.has('token') || url.searchParams.has('code');
      if (role === 'obs') {
        if (this.isObsAuthorized(req, url)) {
          attachObs();
          return;
        }
        if (hasImmediateToken) {
          ws.close(4401, 'Unauthorized OBS client');
          return;
        }
      } else {
        if (this.isAuthorized(req, url)) {
          attachRemote();
          return;
        }
        if (hasImmediateToken) {
          ws.close(4401, 'Unauthorized remote client');
          return;
        }
      }

      // Option 2: First-frame JSON auth handshake `{ type: 'auth', token }` (no secrets in WS URL!)
      let settled = false;
      const authTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.close(4401, role === 'obs' ? 'Unauthorized OBS client' : 'Unauthorized remote client');
        }
      }, STAGE_WS_AUTH_TIMEOUT_MS);

      ws.once('close', () => {
        settled = true;
        clearTimeout(authTimer);
      });

      ws.once('message', (raw) => {
        if (settled) return;
        settled = true;
        clearTimeout(authTimer);
        try {
          const msg = JSON.parse(raw.toString('utf8')) as { type?: string; token?: string };
          const cand = typeof msg?.token === 'string' ? msg.token.trim() : '';
          if (msg?.type === 'auth' && role === 'obs' && this.isValidObsSecret(cand)) {
            attachObs();
            return;
          }
          if (msg?.type === 'auth' && role === 'remote' && this.isValidRemoteSecret(cand)) {
            attachRemote();
            return;
          }
        } catch {
          // fall through to 4401 close
        }
        ws.close(4401, role === 'obs' ? 'Unauthorized OBS client' : 'Unauthorized remote client');
      });
    });

    await new Promise<void>((resolve) => {
      srv.once('error', (err) => {
        this.lastError = err.message;
        try {
          wss.close();
        } catch {
          // ignore
        }
        this.server = null;
        this.wss = null;
        resolve();
      });
      srv.listen(this.settings.port, this.bindHost, () => {
        const addr = srv.address();
        this.actualPort = typeof addr === 'object' && addr ? addr.port : this.settings.port;
        this.server = srv;
        this.wss = wss;
        this.lastError = null;
        resolve();
      });
    });

    await this.refreshQrDataUrl();
    this.emitStatus();
  }

  public async stop(): Promise<void> {
    for (const ws of [...this.obsClients, ...this.remoteClients]) {
      try {
        ws.close(1000, 'Gateway stopped');
      } catch {
        // ignore
      }
    }
    this.obsClients.clear();
    this.remoteClients.clear();
    this.rateHits.clear();

    if (this.wss) {
      const w = this.wss;
      this.wss = null;
      await new Promise<void>((resolve) => w.close(() => resolve()));
    }
    if (this.server) {
      const s = this.server;
      this.server = null;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    this.qrDataUrl = null;
    this.tlsEnabled = false;
    this.tlsFingerprint = null;
    this.pairFailures.clear();
    this.emitStatus();
  }
}
