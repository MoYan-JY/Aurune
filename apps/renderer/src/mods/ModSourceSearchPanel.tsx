// SPDX-License-Identifier: GPL-3.0-only

import React, { useState } from 'react';
import { Globe, Loader2, Play, Plus, Search } from 'lucide-react';
import type { ModSourceTrackCandidate } from '@meloharbor/shared';
import { getModRuntime, useModRuntimeSnapshot } from './modRuntimeBridge';
import { usePlayerStore } from '../stores/usePlayerStore';

/**
 * Zero-footprint Source Provider Mod search & playback panel for LibraryPage.
 * Returns `null` unless at least one `source_provider` Mod is enabled (or external Mod tracks were imported).
 */
export const ModSourceSearchPanel: React.FC = () => {
  const snapshot = useModRuntimeSnapshot();
  const pushToast = usePlayerStore((s) => s.pushToast);
  const tracks = usePlayerStore((s) => s.tracks);
  const playTrackFromList = usePlayerStore((s) => s.playTrackFromList);
  const playExternalModStream = usePlayerStore((s) => s.playExternalModStream);
  const importExternalModTracks = usePlayerStore((s) => s.importExternalModTracks);
  const modImportedTracks = usePlayerStore((s) => s.modImportedTracks);

  const [selectedModId, setSelectedModId] = useState<string>('');
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [results, setResults] = useState<ModSourceTrackCandidate[]>([]);

  if (snapshot.safeMode || (snapshot.sourceProviders.length === 0 && modImportedTracks.length === 0)) {
    return null;
  }

  const activeModId = snapshot.sourceProviders.some((sp) => sp.modId === selectedModId)
    ? selectedModId
    : snapshot.sourceProviders[0]?.modId || '';
  const activeModName =
    snapshot.sourceProviders.find((sp) => sp.modId === activeModId)?.modName || 'Mod 扩展音源';

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = keyword.trim();
    if (!q || !activeModId) return;
    setLoading(true);
    try {
      const list = await getModRuntime().searchSourceProvider(activeModId, q);
      setResults(list);
      pushToast(`扩展数据源返回 ${list.length} 条结果`, list.length > 0 ? 'success' : 'info');
    } catch (err) {
      pushToast(`扩展数据源检索失败：${err instanceof Error ? err.message : String(err)}`, 'warn');
    } finally {
      setLoading(false);
    }
  };

  const handlePlayCandidate = async (modId: string, item: ModSourceTrackCandidate) => {
    setResolvingId(item.id);
    try {
      let streamUrl: string | null =
        item.streamUrl &&
        (item.streamUrl.startsWith('https://') ||
          item.streamUrl.startsWith('http://127.0.0.1:') ||
          item.streamUrl.startsWith('http://localhost:'))
          ? item.streamUrl
          : null;
      if (!streamUrl && modId) {
        try {
          streamUrl = await getModRuntime().resolveSourceStream(modId, item.id);
        } catch {
          streamUrl = null;
        }
      }
      if (streamUrl) {
        await playExternalModStream({
          modId: modId || 'external',
          candidate: item,
          streamUrl,
          goToStage: false,
        });
        return;
      }

      // Smart fallback: match same song inside user's local/online library if Mod returned metadata-only result
      const qTitle = (item.title || '').trim().toLowerCase();
      const libHit = qTitle
        ? tracks.find((t) => t.title.trim().toLowerCase() === qTitle)
        : undefined;
      if (libHit) {
        await playTrackFromList([libHit.trackId], libHit.trackId, 'manual', false);
        pushToast(`已从曲库匹配并播放《${libHit.title}》`, 'info');
        return;
      }

      pushToast(
        '该扩展数据源未返回可播放的 HTTPS 或经授权的本机回环音频流直链（需提供 streamUrl 或 sourceProvider.resolveStream）',
        'warn'
      );
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <div
      data-testid="mod-source-provider-panel"
      className="mh-liquid-surface"
      style={{
        marginTop: 8,
        padding: '10px 12px',
        borderRadius: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <div
          style={{
            fontSize: 11.5,
            fontWeight: 600,
            color: 'var(--mh-accent-soft)',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <Globe size={13} /> 扩展 Mod 数据源
        </div>
        {snapshot.sourceProviders.length > 1 && (
          <select
            value={activeModId}
            onChange={(e) => setSelectedModId(e.target.value)}
            style={{
              fontSize: 10.5,
              padding: '2px 6px',
              borderRadius: 8,
              background: 'rgba(18, 16, 14, 0.72)',
              border: '1px solid rgba(255,255,255,0.14)',
              color: '#fffdf8',
            }}
          >
            {snapshot.sourceProviders.map((sp) => (
              <option key={sp.modId} value={sp.modId}>
                {sp.modName}
              </option>
            ))}
          </select>
        )}
      </div>

      {snapshot.sourceProviders.length > 0 && (
        <form onSubmit={(e) => void handleSearch(e)} style={{ display: 'flex', gap: 6 }}>
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="检索扩展 Mod 音源…"
            style={{
              flex: 1,
              minWidth: 0,
              padding: '5px 9px',
              borderRadius: 10,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid rgba(255,255,255,0.12)',
              color: '#fffdf8',
              fontSize: 11.5,
              outline: 'none',
            }}
          />
          <button
            type="submit"
            className="mh-btn mh-btn-gold"
            disabled={loading}
            style={{ fontSize: 11, padding: '4px 10px', borderRadius: 10 }}
          >
            {loading ? <Loader2 size={12} className="mh-spin" /> : <Search size={12} />}
          </button>
        </form>
      )}

      {results.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 180, overflowY: 'auto' }}>
          {results.map((item) => {
            const busy = resolvingId === item.id;
            return (
              <div
                key={item.id}
                data-testid={`mod-source-result-${item.id}`}
                style={{
                  padding: '6px 8px',
                  borderRadius: 10,
                  background: 'rgba(255,255,255,0.045)',
                  border: '1px solid rgba(255,255,255,0.07)',
                  fontSize: 11,
                  color: '#fffdf8',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.title}
                  </div>
                  <div
                    style={{
                      fontSize: 10,
                      color: 'var(--mh-mist)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.artist}
                    {item.album ? ` · ${item.album}` : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                  <button
                    type="button"
                    data-testid={`mod-source-play-${item.id}`}
                    className="mh-btn mh-btn-active"
                    disabled={busy}
                    title="解析并播放此扩展音源曲目"
                    style={{ padding: '3px 7px', fontSize: 10, borderRadius: 8 }}
                    onClick={() => void handlePlayCandidate(activeModId, item)}
                  >
                    {busy ? <Loader2 size={11} className="mh-spin" /> : <Play size={11} />}
                  </button>
                  <button
                    type="button"
                    data-testid={`mod-source-import-${item.id}`}
                    className="mh-btn mh-btn-ghost"
                    title="导入至扩展 Mod 歌单"
                    style={{ padding: '3px 6px', fontSize: 10, borderRadius: 8 }}
                    onClick={() => void importExternalModTracks(activeModName, [item], activeModId)}
                  >
                    <Plus size={11} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modImportedTracks.length > 0 && (
        <div
          style={{
            borderTop: '1px solid rgba(255,255,255,0.08)',
            paddingTop: 6,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>
            Mod 导入外部曲目（{modImportedTracks.length}）
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 120, overflowY: 'auto' }}>
            {modImportedTracks.slice(0, 12).map((entry) => (
              <div
                key={`${entry.playlistName}-${entry.candidate.id}`}
                style={{
                  padding: '5px 8px',
                  borderRadius: 9,
                  background: 'rgba(255,255,255,0.035)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  fontSize: 10.5,
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ color: '#fffdf8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {entry.candidate.title}
                  </div>
                  <div style={{ fontSize: 9.5, color: 'var(--mh-mist)' }}>
                    {entry.candidate.artist} · {entry.playlistName}
                  </div>
                </div>
                <button
                  type="button"
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: '2px 6px', fontSize: 10, borderRadius: 7 }}
                  onClick={() => void handlePlayCandidate(entry.modId || activeModId, entry.candidate)}
                >
                  <Play size={10} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
