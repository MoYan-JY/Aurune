// SPDX-License-Identifier: GPL-3.0-only

import { useSyncExternalStore } from 'react';
import {
  AuruneModRuntimeManager,
  type ModRuntimeSnapshot,
} from '@meloharbor/mod-runtime';
import {
  DEFAULT_MASTER_FX_ADVANCED,
  DEFAULT_MASTER_FX_SETTINGS,
  type AuruneModAudioPreset,
  type ParsedLyrics,
  type Track,
} from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';

let singleton: AuruneModRuntimeManager | null = null;

function parseSimpleLrcToParsedLyrics(
  lrcText: string,
  translatedLrcText?: string,
  sourceLabel = 'Mod 扩展歌词'
): ParsedLyrics | null {
  const lineRe = /^\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\](.*)$/;
  const parseLines = (raw: string) => {
    const out: Array<{ timeMs: number; text: string }> = [];
    for (const rawLine of raw.split(/\r?\n/)) {
      const m = rawLine.trim().match(lineRe);
      if (!m) continue;
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const fracRaw = m[3] || '0';
      const ms = fracRaw.length === 2 ? Number(fracRaw) * 10 : fracRaw.length === 1 ? Number(fracRaw) * 100 : Number(fracRaw);
      const text = (m[4] || '').trim();
      if (!text) continue;
      out.push({ timeMs: (min * 60 + sec) * 1000 + ms, text });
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
    });
    if (!res?.lrcText) return null;
    return parseSimpleLrcToParsedLyrics(res.lrcText, res.translatedLrcText, res.sourceLabel);
  } catch {
    return null;
  }
}

function isStoreBuildRestricted(): boolean {
  try {
    const st = usePlayerStore.getState();
    const disp = st.updaterState?.currentDisplayVersion || '';
    if (/android\s+store/i.test(disp)) return true;
    const cap = st.capabilities as { runtime?: string; storeChannel?: boolean } | undefined;
    if (cap?.storeChannel === true) return true;
  } catch {
    // ignore
  }
  return false;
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
    allowScriptMods: !isStoreBuildRestricted(),
    getBundle: async (modId) => {
      if (!window.meloharbor?.meloModGetBundle) {
        return { ok: false, error: '当前宿主桥接不支持脚本加载' };
      }
      return window.meloharbor.meloModGetBundle(modId);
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
            }
          : null,
      };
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
