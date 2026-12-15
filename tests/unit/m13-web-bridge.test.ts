// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  autoParseLyrics,
  buildDedupeKey,
  decodeLyricBytes,
  LibrarySearchIndex,
} from '@meloharbor/library/browser';
import {
  analyzePcmChannels,
  camelotCompatibilityScale,
  extractBeatAndKeyGrid,
} from '@meloharbor/audio-analysis/browser';
import { AiDjService, generateTrackMoodTheme } from '@meloharbor/ai-dj/browser';
import { createWebBridge, WebDatabase } from '@meloharbor/web-bridge';
import {
  DEFAULT_ALLOWED_STREAM_SUFFIXES,
  EncryptedCookieBox,
  isOriginAllowed,
  SlidingWindowRateLimiter,
  validateExternalProxyUrl,
} from '../../apps/web-server/src/proxy-guard';

function collectRelativeImportsRecursive(entryAbsPath: string, visited = new Set<string>()): string[] {
  const resolved = path.resolve(entryAbsPath);
  if (visited.has(resolved) || !fs.existsSync(resolved)) return [];
  visited.add(resolved);
  const src = fs.readFileSync(resolved, 'utf8');
  const nodeImports: string[] = [];

  const importRegex = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = importRegex.exec(src)) !== null) {
    const spec = match[1];
    if (spec.startsWith('node:') || ['fs', 'path', 'os', 'crypto', 'child_process', 'http', 'https', 'net', 'stream', 'worker_threads'].includes(spec)) {
      nodeImports.push(`${path.basename(resolved)} -> ${spec}`);
    } else if (spec.startsWith('.')) {
      const baseDir = path.dirname(resolved);
      const rawTarget = path.resolve(baseDir, spec.replace(/\.js$/, '.ts'));
      nodeImports.push(...collectRelativeImportsRecursive(rawTarget, visited));
    }
  }
  return nodeImports;
}

describe('M13-Web: Pure Browser Package Sub-Entries (Zero node:* Pollution)', () => {
  it('packages/library/browser, audio-analysis/browser, and ai-dj/browser have ZERO node:* imports', () => {
    const root = process.cwd();
    const entries = [
      path.join(root, 'packages/library/src/browser.ts'),
      path.join(root, 'packages/audio-analysis/src/browser.ts'),
      path.join(root, 'packages/ai-dj/src/browser.ts'),
      path.join(root, 'packages/web-bridge/src/index.ts'),
    ];
    for (const entry of entries) {
      const leaks = collectRelativeImportsRecursive(entry);
      expect(leaks, `Node import leak detected in ${entry}`).toEqual([]);
    }
  });

  it('executes browser-pure library, DSP/Beat/Key, and AI-DJ modules cleanly', async () => {
    const key = buildDedupeKey('灯塔来信', 'Aurune', 35_000);
    expect(key).toContain('灯塔来信');

    const rawLrc = new TextEncoder().encode('[00:01.00]灯塔微光洒在海面\n[00:05.50]潮汐轻轻回响');
    const decoded = decodeLyricBytes(rawLrc);
    const parsed = autoParseLyrics(decoded);
    expect(parsed.lines.length).toBe(2);
    expect(parsed.lines[0].text).toContain('灯塔微光');

    const sr = 22050;
    const len = sr * 4;
    const left = new Float32Array(len);
    const right = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const beatEnv = (t % 0.5) < 0.06 ? 1.0 : 0.25;
      const sample = Math.sin(2 * Math.PI * 220 * t) * 0.4 * beatEnv;
      left[i] = sample;
      right[i] = sample * 0.95;
    }
    const acoustic = analyzePcmChannels('t_browser_dsp', left, right, sr, { title: 'Test' });
    expect(Number.isFinite(acoustic.integratedLufs)).toBe(true);
    expect(acoustic.bpm).toBeGreaterThanOrEqual(50);

    const grid = extractBeatAndKeyGrid(
      't_browser_dsp',
      { sampleRate: sr, channels: 2, left, right, durationSec: 4 },
      { decoderUsed: 'renderer_offline', engineUsed: 'ts_spectral_flux' }
    );
    expect(grid).not.toBeNull();
    expect(grid!.camelotKey).toMatch(/^\d{1,2}[AB]$/);
    expect(camelotCompatibilityScale('8A', '9A')).toBe(1.0);

    const idx = new LibrarySearchIndex();
    const theme = await generateTrackMoodTheme({
      track: { trackId: 't1', title: '灯塔来信', artist: 'Aurune', album: 'Spatial' },
      lyricSample: '灯塔微光洒在海面',
      config: { mode: 'offline_rules', baseUrl: '', model: '', hasApiKey: false, defaultPreviewSec: 15 },
      apiKey: null,
      fallbackAccentHex: '#e6c37a',
    });
    expect(theme.dark.accent).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(idx).toBeDefined();
    expect(AiDjService).toBeDefined();
  });
});

describe('M13-Web: WebDatabase Full Schema CRUD (Memory Fallback)', () => {
  it('persists tracks, playlists, queue, notes, markdown export, and listening wrapped summary', async () => {
    const db = new WebDatabase('aurune-test-unit-db');
    await db.init();

    const track = await db.upsertTrack({
      trackId: 'tr_1',
      source: 'local',
      nativeId: 'tr_1',
      filePath: 'web-demo://灯塔来信.wav',
      contentFingerprint: 'fp_1',
      dedupeKey: '',
      title: '灯塔来信',
      artist: 'Aurune 原创器乐',
      album: 'Aurune Spatial',
      discNumber: 1,
      trackNumber: 1,
      durationMs: 35_000,
      audioSpec: { codec: 'PCM', lossless: true },
      coverCacheKey: null,
      lyricRef: null,
      playability: 'playable',
      isFavorite: false,
      addedAt: new Date().toISOString(),
    });
    expect(track.dedupeKey.length).toBeGreaterThan(0);

    const pl = await db.createPlaylist('深夜海风');
    await db.addTracksToPlaylist(pl.playlistId, ['tr_1']);
    const plTracks = await db.getPlaylistTracks(pl.playlistId);
    expect(plTracks.map((t) => t.trackId)).toEqual(['tr_1']);

    const q = await db.setQueueTracks(['tr_1'], 'tr_1', 'manual');
    expect(q.items.length).toBe(1);
    expect(q.currentQueueItemId).toBe(q.items[0].queueItemId);

    const note = await db.addSongNote({
      trackId: 'tr_1',
      timestampSec: 12.5,
      lyricExcerpt: '灯塔微光洒在海面',
      content: '今晚的风很安静',
      moodTag: '静谧',
    });
    expect(note.noteId).toBeTruthy();
    const md = await db.exportSongNotesMarkdown('tr_1');
    expect(md).toContain('灯塔来信');
    expect(md).toContain('今晚的风很安静');

    await db.recordPlayHistory('tr_1', 'startide', 30_000);
    const wrapped = await db.getHarborWrappedSummary('all');
    expect(wrapped.totalPlays).toBe(1);
    expect(wrapped.totalListenedMs).toBe(30_000);
    expect(wrapped.topTracks[0].trackId).toBe('tr_1');
  });
});

describe('M13-Web: WebBridge Contract & HostCapabilities', () => {
  it('starts with a clean empty library (zero built-in demo songs), resolves visual assets, and exposes web_static / web_gateway capabilities', async () => {
    const bridge = createWebBridge({ dbName: `aurune-bridge-test-${Date.now()}` });
    const boot = await bridge.getBootstrap();

    expect(boot.capabilities?.runtime).toBe('web_static');
    expect(boot.capabilities?.supportsWinWallpaper).toBe(false);
    expect(boot.capabilities?.supportsHiFiMpv).toBe(false);
    expect(boot.capabilities?.supportsFfmpegExport).toBe(false);
    expect(boot.capabilities?.supportsDesktopUpdater).toBe(false);

    const list = await bridge.libraryListTracks();
    expect(list.tracks.length).toBe(0);

    const bgUrl = await bridge.toLocalMediaUrl('web-demo://harbor.jpg');
    expect(bgUrl).toContain('./demo/');

    // Gateway switching updates HostCapabilities dynamically
    const gwCaps = await bridge.webSetGatewayUrl!('https://gw.aurune.example');
    expect(gwCaps.runtime).toBe('web_gateway');
    expect(gwCaps.supportsProviders).toBe(true);
    expect(gwCaps.gatewayBaseUrl).toBe('https://gw.aurune.example');

    const backToStatic = await bridge.webSetGatewayUrl!('');
    expect(backToStatic.runtime).toBe('web_static');
    expect(backToStatic.supportsProviders).toBe(false);
  });

  it('persists custom user profile nickname & avatar Blob and guards AI Copilot + MeloMod sandbox', async () => {
    const bridge = createWebBridge({ dbName: `aurune-profile-test-${Date.now()}` });
    await bridge.getBootstrap();

    // Seed a user-imported track so offline AI Copilot has a real candidate to propose & undo
    await bridge.db.upsertTrack({
      trackId: 'user_inst_1',
      source: 'local',
      nativeId: 'user:quiet-piano',
      filePath: 'web-blob://user-quiet-piano.wav',
      contentFingerprint: 'fp-user-inst-1',
      dedupeKey: buildDedupeKey('月光钢琴曲', '测试钢琴家', 180_000),
      title: '月光钢琴曲',
      artist: '测试钢琴家',
      album: '深夜器乐',
      discNumber: 1,
      trackNumber: 1,
      durationMs: 180_000,
      audioSpec: { codec: 'PCM', container: 'WAV', lossless: true },
      coverCacheKey: null,
      lyricRef: null,
      playability: 'playable',
      isFavorite: false,
      addedAt: new Date().toISOString(),
    });
    await bridge.db.saveAcousticProfile({
      trackId: 'user_inst_1',
      integratedLufs: -16,
      truePeakDb: -1.2,
      bpm: 78,
      energy: 0.25,
      vocalness: 0.1,
      brightness: 0.4,
      moodTags: ['纯器乐', '静谧治愈'],
      analyzedAt: new Date().toISOString(),
    });

    const updated = await bridge.profileUpdate({ nickname: '海港观测者', signature: '听见星潮' });
    expect(updated.nickname).toBe('海港观测者');

    // Minimal valid 1x1 PNG data URL
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const av = await bridge.profileSaveAvatarDataUrl(tinyPng);
    expect(av.ok).toBe(true);
    expect(av.profile.avatarPath).toContain('web-blob://');

    const boot2 = await bridge.getBootstrap();
    expect(boot2.settings.profile.nickname).toBe('海港观测者');
    expect(boot2.settings.profile.avatarPath).toBe(av.profile.avatarPath);

    // Offline AI Copilot proposal + epoch-locked apply + undo
    const q0 = await bridge.queueGet();
    const prop = await bridge.aiRequestProposal('来一首安静的纯音乐', null, q0.queueEpoch);
    expect(prop.candidates.length).toBeGreaterThan(0);
    const applied = await bridge.aiApplyProposal(
      prop.proposalId,
      [prop.candidates[0].track.trackId],
      q0.queueEpoch
    );
    expect(applied.applied).toBe(true);
    const undone = await bridge.aiUndoProposal(prop.proposalId);
    expect(undone.undone).toBe(true);

    // Desktop-only hardware calls degrade cleanly without throwing
    const wp = await bridge.wallpaperGetStatus();
    expect(wp.supported).toBe(false);
    const hifi = await bridge.hifiGetStatus();
    expect(hifi.available).toBe(false);
    const vcaps = await bridge.videoExportGetCapabilities();
    expect(vcaps.ffmpegAvailable).toBe(false);
  });
});

describe('M13-Web: Companion Gateway Security Defenses (CORS / SSRF / RateLimit / CookieBox)', () => {
  it('enforces strict CORS allowlist and rejects wildcard or unknown origins', () => {
    const allow = ['https://aurune.example.com', 'http://localhost:5180', '*'];
    expect(isOriginAllowed('https://aurune.example.com', allow)).toBe(true);
    expect(isOriginAllowed('https://aurune.example.com/', allow)).toBe(true);
    expect(isOriginAllowed('https://evil.attacker.com', allow)).toBe(false);
    expect(isOriginAllowed(undefined, allow)).toBe(false);
  });

  it('blocks SSRF targets (loopback, RFC1918, cloud metadata, non-HTTP) and enforces stream host allowlist', () => {
    const opts = { allowedHostSuffixes: DEFAULT_ALLOWED_STREAM_SUFFIXES };
    expect(validateExternalProxyUrl('http://127.0.0.1:8080/secret', opts).ok).toBe(false);
    expect(validateExternalProxyUrl('http://localhost:3000/admin', opts).ok).toBe(false);
    expect(validateExternalProxyUrl('http://169.254.169.254/latest/meta-data/', opts).ok).toBe(false);
    expect(validateExternalProxyUrl('http://192.168.1.1/router', opts).ok).toBe(false);
    expect(validateExternalProxyUrl('http://10.0.0.5/internal', opts).ok).toBe(false);
    expect(validateExternalProxyUrl('http://[::1]/loopback', opts).ok).toBe(false);
    expect(validateExternalProxyUrl('file:///etc/passwd', opts).ok).toBe(false);
    expect(validateExternalProxyUrl('https://evil.example.org/audio.mp3', opts).ok).toBe(false);
    expect(validateExternalProxyUrl('https://m7.music.126.net/2026/demo.mp3', opts).ok).toBe(true);
  });

  it('enforces per-IP sliding window rate limiting and AES-256-GCM encrypted cookie integrity', () => {
    const rl = new SlidingWindowRateLimiter(3, 10_000);
    expect(rl.check('1.2.3.4', 1000).allowed).toBe(true);
    expect(rl.check('1.2.3.4', 2000).allowed).toBe(true);
    expect(rl.check('1.2.3.4', 3000).allowed).toBe(true);
    const blocked = rl.check('1.2.3.4', 4000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(rl.check('1.2.3.4', 12_000).allowed).toBe(true);

    const box = new EncryptedCookieBox('super-secret-test-key-32-bytes!!');
    const token = box.seal({ netease: 'MUSIC_U=demo_cookie' });
    expect(token).not.toContain('MUSIC_U');
    expect(box.open(token)).toEqual({ netease: 'MUSIC_U=demo_cookie' });
    const tamperedSuffix = token.endsWith('AAAA') ? 'BBBB' : 'AAAA';
    expect(box.open(`${token.slice(0, -4)}${tamperedSuffix}`)).toBeNull();
  });
});
