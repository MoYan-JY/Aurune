// SPDX-License-Identifier: GPL-3.0-only

import { useSyncExternalStore } from 'react';
import {
  AuruneModRuntimeManager,
  type ModRuntimeSnapshot,
} from '@meloharbor/mod-runtime';
import {
  APP_VERSION,
  DEFAULT_MASTER_FX_ADVANCED,
  DEFAULT_MASTER_FX_SETTINGS,
  type AuruneModAudioPreset,
  type ModHostInfo,
  type ParsedLyrics,
  type Track,
} from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';

let singleton: AuruneModRuntimeManager | null = null;

/**
 * Parses standard & multi-timestamp LRC text (e.g. `[00:25.10][01:42.30]副歌`)
 * with optional translated LRC and romaji/transliteration LRC.
 */
export function parseSimpleLrcToParsedLyrics(
  lrcText: string,
  translatedLrcText?: string,
  sourceLabel = 'Mod 扩展歌词',
  romajiLrcText?: string
): ParsedLyrics | null {
  const tagRe = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  const parseLines = (raw: string) => {
    const out: Array<{ timeMs: number; text: string }> = [];
    for (const rawLine of raw.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const times: number[] = [];
      let match: RegExpExecArray | null;
      tagRe.lastIndex = 0;
      let lastTagEnd = 0;
      while ((match = tagRe.exec(trimmed)) !== null) {
        const min = Number(match[1]);
        const sec = Number(match[2]);
        const fracRaw = match[3] || '0';
        const ms =
          fracRaw.length === 2
            ? Number(fracRaw) * 10
            : fracRaw.length === 1
              ? Number(fracRaw) * 100
              : Number(fracRaw);
        times.push((min * 60 + sec) * 1000 + ms);
        lastTagEnd = match.index + match[0].length;
      }
      if (times.length === 0) continue;
      const text = trimmed.slice(lastTagEnd).replace(tagRe, '').trim();
      if (!text) continue;
      for (const timeMs of times) {
        out.push({ timeMs, text });
      }
    }
    return out.sort((a, b) => a.timeMs - b.timeMs);
  };

  const mainLines = parseLines(lrcText);
  if (mainLines.length === 0) return null;

  const transMap = new Map<number, string>();
  if (translatedLrcText) {
    for (const tl of parseLines(translatedLrcText)) {
      transMap.set(Math.round(tl.timeMs / 250), tl.text);
    }
  }

  const romajiMap = new Map<number, string>();
  if (romajiLrcText) {
    for (const rl of parseLines(romajiLrcText)) {
      romajiMap.set(Math.round(rl.timeMs / 250), rl.text);
    }
  }

  return {
    format: 'lrc',
    offsetMs: 0,
    sourceLabel,
    lines: mainLines.map((l, idx) => ({
      index: idx,
      startMs: l.timeMs,
      endMs: idx + 1 < mainLines.length ? mainLines[idx + 1].timeMs : l.timeMs + 5000,
      text: l.text,
      translation: transMap.get(Math.round(l.timeMs / 250)) || undefined,
      romaji: romajiMap.get(Math.round(l.timeMs / 250)) || undefined,
    })),
  };
}

export async function resolveModLyricsFallback(track: Track): Promise<ParsedLyrics | null> {
  const snap = getModRuntime().getSnapshot();
  if (snap.safeMode || snap.lyricProviders.length === 0) return null;
  try {
    const res = await getModRuntime().queryModLyrics({
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationMs: track.durationMs,
      trackId: track.trackId,
      source: track.source,
    });
    if (!res?.lrcText) return null;
    return parseSimpleLrcToParsedLyrics(
      res.lrcText,
      res.translatedLrcText,
      res.sourceLabel,
      res.romajiLrcText
    );
  } catch {
    return null;
  }
}

function isStoreBuildRestricted(): boolean {
  try {
    const st = usePlayerStore.getState();
    const disp = st.updaterState?.currentDisplayVersion || '';
    if (/android\s+store/i.test(disp)) return true;
    const cap = st.capabilities as { runtime?: string; storeChannel?: boolean; androidFlavor?: string } | undefined;
    if (cap?.storeChannel === true || cap?.androidFlavor === 'store') return true;
  } catch {
    // ignore
  }
  return false;
}

function resolveHostPlatform(): ModHostInfo['platform'] {
  try {
    const st = usePlayerStore.getState();
    if (st.capabilities?.isAndroid || st.capabilities?.runtime === 'android') return 'android';
    if (st.capabilities?.runtime !== 'electron') return 'web';
    const plat = window.meloharbor?.platform;
    if (plat === 'win32' || plat === 'darwin' || plat === 'linux') return plat;
  } catch {
    // ignore
  }
  return 'web';
}

export function applyModAudioPresetToHost(
  preset: AuruneModAudioPreset,
  fullPresetId?: string
): void {
  const st = usePlayerStore.getState();
  const curFx = st.settings.audio.masterFx ?? DEFAULT_MASTER_FX_SETTINGS;
  const nextFx = {
    ...DEFAULT_MASTER_FX_SETTINGS,
    ...curFx,
    preset: 'custom' as const,
    modPresetId: fullPresetId ?? `mod:custom:${preset.id}`,
    customSpatialMode: preset.spatialMode,
    customVoicing: preset.voicing ? { ...preset.voicing } : undefined,
    abBypass: false,
    bassBoost: preset.params.bassBoost,
    clarity: preset.params.clarity,
    stereoWidth: preset.params.stereoWidth,
    tubeWarmth: preset.params.tubeWarmth,
    crossfeed: preset.params.crossfeed,
    surroundReverb: preset.params.surroundReverb,
    advanced: {
      ...DEFAULT_MASTER_FX_ADVANCED,
      ...(curFx.advanced ?? {}),
      ...(preset.advanced ?? {}),
    },
  };
  void st.updateAudioSettings({ masterFx: nextFx });
  st.pushToast(`已应用 Mod 声学预设「${preset.name}」`, 'success');
}

export function getModRuntime(): AuruneModRuntimeManager {
  if (singleton) return singleton;

  singleton = new AuruneModRuntimeManager({
    allowScriptMods: () => !isStoreBuildRestricted(),
    getBundle: async (modId) => {
      if (!window.meloharbor?.meloModGetBundle) {
        return { ok: false, error: '当前宿主桥接不支持脚本加载' };
      }
      return window.meloharbor.meloModGetBundle(modId);
    },
    getHostInfo: (): ModHostInfo => {
      const st = usePlayerStore.getState();
      return {
        appVersion: APP_VERSION,
        apiVersion: '2.1',
        platform: resolveHostPlatform(),
        locale: (typeof navigator !== 'undefined' && navigator.language) || 'zh-CN',
        accentHex: st.adaptiveCoverHex || st.settings.visual.themeAccent || '#e6c37a',
      };
    },
    getPlayerState: () => {
      const st = usePlayerStore.getState();
      const t = st.currentTrack;
      return {
        isPlaying: st.playing,
        currentTimeSec: st.positionSec,
        durationSec: st.durationSec,
        volume: st.settings.audio.volume,
        track: t
          ? {
              trackId: t.trackId,
              title: t.title,
              artist: t.artist,
              album: t.album,
              source: t.source,
              durationMs: t.durationMs,
              audioSpec: t.audioSpec
                ? {
                    codec: t.audioSpec.codec,
                    sampleRate: t.audioSpec.sampleRate,
                    bitDepth: t.audioSpec.bitDepth,
                    bitrateKbps: t.audioSpec.bitrate ? Math.round(t.audioSpec.bitrate / 1000) : undefined,
                    lossless: t.audioSpec.lossless,
                  }
                : undefined,
            }
          : null,
      };
    },
    getLyrics: () => {
      const lrc = usePlayerStore.getState().lyrics;
      if (!lrc) return null;
      return {
        format: lrc.format,
        sourceLabel: lrc.sourceLabel,
        lines: lrc.lines.slice(0, 400).map((l, idx) => ({
          index: idx,
          startMs: l.startMs,
          endMs: l.endMs,
          text: l.text,
          translation: l.translation,
        })),
      };
    },
    getQueue: () => {
      const st = usePlayerStore.getState();
      if (st.queueItems.length > 0) {
        return st.queueItems.slice(0, 100).map((q) => ({
          trackId: q.track?.trackId || q.trackId,
          title: q.track?.title || '',
          artist: q.track?.artist || '',
          album: q.track?.album || '',
          source: q.track?.source || 'local',
          durationMs: q.track?.durationMs ?? 0,
        }));
      }
      if (st.modPlaybackQueue.length > 0) {
        return st.modPlaybackQueue.slice(0, 100).map((item) => ({
          trackId: `mod:${item.modId}:${item.candidate.id}`,
          title: item.candidate.title,
          artist: item.candidate.artist,
          album: item.candidate.album || `Mod · ${item.modId}`,
          source: 'mod',
          durationMs: item.candidate.durationMs ?? 0,
        }));
      }
      return [];
    },
    controlPlayer: async (command, value) => {
      const st = usePlayerStore.getState();
      if (command === 'play') {
        if (!st.playing) await st.togglePlay();
      } else if (command === 'pause') {
        if (st.playing) await st.togglePlay();
      } else if (command === 'toggle') {
        await st.togglePlay();
      } else if (command === 'next') {
        await st.stepTrack(1);
      } else if (command === 'prev') {
        await st.stepTrack(-1);
      } else if (command === 'seek' && typeof value === 'number') {
        st.seekTo(value);
      }
    },
    playTrack: async (modId, candidate, opts) => {
      await usePlayerStore.getState().playModTrackCandidate(modId, candidate, opts);
    },
    playQueue: async (modId, candidates, startIndex) => {
      await usePlayerStore.getState().playModQueue(modId, candidates, startIndex ?? 0);
    },
    enqueueTrack: async (modId, candidate) => {
      usePlayerStore.getState().enqueueModTrack(modId, candidate);
    },
    searchLibrary: async (keyword) => {
      const q = keyword.trim().toLowerCase();
      const tracks = usePlayerStore.getState().tracks;
      const matched = q
        ? tracks.filter(
            (t) =>
              t.title.toLowerCase().includes(q) ||
              t.artist.toLowerCase().includes(q) ||
              t.album.toLowerCase().includes(q)
          )
        : tracks;
      return matched.slice(0, 50).map((t) => ({
        trackId: t.trackId,
        title: t.title,
        artist: t.artist,
        album: t.album,
      }));
    },
    getPlaylists: async () => {
      return usePlayerStore.getState().playlists.map((p) => ({
        id: p.playlistId,
        name: p.name,
        trackCount: p.trackCount ?? 0,
      }));
    },
    importExternalTracks: async (playlistName, tracks, modId) => {
      return usePlayerStore.getState().importExternalModTracks(playlistName, tracks, modId);
    },
    applyModAudioPreset: (modId, preset) => {
      applyModAudioPresetToHost(preset, `mod:${modId}:${preset.id}`);
    },
    showToast: (message, tone) => {
      usePlayerStore.getState().pushToast(message, tone);
    },
    copyText: async (text) => {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {
        // fallback below
      }
      try {
        if (typeof document !== 'undefined') {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand('copy');
          document.body.removeChild(ta);
          return ok;
        }
      } catch {
        // ignore
      }
      return false;
    },
    storageGet: async (modId, key) => {
      if (!window.meloharbor?.meloModStorageGet) return null;
      return window.meloharbor.meloModStorageGet(modId, key);
    },
    storageSet: async (modId, key, value) => {
      if (!window.meloharbor?.meloModStorageSet) {
        return { ok: false, error: '当前宿主不支持 Mod 存储' };
      }
      return window.meloharbor.meloModStorageSet(modId, key, value);
    },
    storageRemove: async (modId, key) => {
      if (window.meloharbor?.meloModStorageRemove) {
        return window.meloharbor.meloModStorageRemove(modId, key);
      }
      if (window.meloharbor?.meloModStorageSet) {
        return window.meloharbor.meloModStorageSet(modId, key, null);
      }
      return { ok: false, error: '当前宿主不支持 Mod 存储' };
    },
    storageKeys: async (modId) => {
      if (!window.meloharbor?.meloModStorageKeys) return [];
      return window.meloharbor.meloModStorageKeys(modId);
    },
    netFetch: async (modId, req) => {
      if (!window.meloharbor?.meloModNetFetch) {
        return { ok: false, status: 403, bodyText: '', error: '当前宿主不支持 Mod 受控网络代理' };
      }
      return window.meloharbor.meloModNetFetch(modId, req);
    },
  });

  return singleton;
}

const subscribeRuntime = (cb: () => void) => getModRuntime().subscribe(cb);
const getRuntimeSnapshot = (): ModRuntimeSnapshot => getModRuntime().getSnapshot();

export function useModRuntimeSnapshot(): ModRuntimeSnapshot {
  return useSyncExternalStore(subscribeRuntime, getRuntimeSnapshot, getRuntimeSnapshot);
}
