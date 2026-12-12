// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Globe, ListPlus, Loader2, Play, Plus, Search, Trash2 } from 'lucide-react';
import type { ModSourceTrackCandidate } from '@meloharbor/shared';
import { getModRuntime, useModRuntimeSnapshot } from './modRuntimeBridge';
import { usePlayerStore } from '../stores/usePlayerStore';

function formatDurationMs(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '';
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface ModSourceSearchPanelProps {
  /** Fill the entire available height when rendered as a dedicated workspace tab. */
  fullHeight?: boolean;
}

/**
 * Zero-footprint Source Provider Mod search & playback panel for LibraryPage.
 * Returns `null` unless at least one `source_provider` Mod is enabled (or external Mod tracks were imported).
 */
export const ModSourceSearchPanel: React.FC<ModSourceSearchPanelProps> = ({ fullHeight = false }) => {
  const snapshot = useModRuntimeSnapshot();
  const pushToast = usePlayerStore((s) => s.pushToast);
  const playModTrackCandidate = usePlayerStore((s) => s.playModTrackCandidate);
  const playModQueue = usePlayerStore((s) => s.playModQueue);
  const enqueueModTrack = usePlayerStore((s) => s.enqueueModTrack);
  const importExternalModTracks = usePlayerStore((s) => s.importExternalModTracks);
  const removeExternalModTrack = usePlayerStore((s) => s.removeExternalModTrack);
  const clearExternalModTracks = usePlayerStore((s) => s.clearExternalModTracks);
  const modImportedTracks = usePlayerStore((s) => s.modImportedTracks);
  const modSearchPrefillKeyword = usePlayerStore((s) => s.modSearchPrefillKeyword);
  const modSearchPrefillModId = usePlayerStore((s) => s.modSearchPrefillModId);
  const setModSearchPrefill = usePlayerStore((s) => s.setModSearchPrefill);

  const [selectedModId, setSelectedModId] = useState<string>('');
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [results, setResults] = useState<ModSourceTrackCandidate[]>([]);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchSeqRef = useRef(0);

  const activeModId = snapshot.sourceProviders.some((sp) => sp.modId === selectedModId)
    ? selectedModId
    : snapshot.sourceProviders[0]?.modId || '';
  const activeModName =
    snapshot.sourceProviders.find((sp) => sp.modId === activeModId)?.modName || 'Mod 扩展音源';

  const runSearch = useCallback(
    async (qRaw: string, overrideModId?: string) => {
      const q = qRaw.trim();
      const targetModId = overrideModId || activeModId;
      if (!q || !targetModId) return;
      const seq = ++searchSeqRef.current;
      setLoading(true);
      try {
        const list = await getModRuntime().searchSourceProvider(targetModId, q);
        if (searchSeqRef.current !== seq) return;
        setResults(list);
        pushToast(`扩展数据源返回 ${list.length} 条结果`, list.length > 0 ? 'success' : 'info');
      } catch (err) {
        if (searchSeqRef.current !== seq) return;
        pushToast(`扩展数据源检索失败：${err instanceof Error ? err.message : String(err)}`, 'warn');
      } finally {
        if (searchSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [activeModId, pushToast]
  );

  // Consume shortcut prefill from LibraryPage 0-hit search or HeaderQuickSearch alternative channels
  useEffect(() => {
    if ((!modSearchPrefillKeyword && !modSearchPrefillModId) || snapshot.safeMode) return;
    if (snapshot.sourceProviders.length === 0) return;

    const targetModId =
      modSearchPrefillModId && snapshot.sourceProviders.some((sp) => sp.modId === modSearchPrefillModId)
        ? modSearchPrefillModId
        : activeModId;
    if (!targetModId) return;

    const q = modSearchPrefillKeyword.trim();
    if (modSearchPrefillModId && targetModId === modSearchPrefillModId) {
      setSelectedModId(targetModId);
    }
    setModSearchPrefill('', '');
    if (q) {
      setKeyword(q);
      void runSearch(q, targetModId);
    } else {
      window.setTimeout(() => searchInputRef.current?.focus(), 60);
    }
  }, [
    modSearchPrefillKeyword,
    modSearchPrefillModId,
    activeModId,
    snapshot.safeMode,
    snapshot.sourceProviders,
    setModSearchPrefill,
    runSearch,
  ]);

  if (snapshot.safeMode || (snapshot.sourceProviders.length === 0 && modImportedTracks.length === 0)) {
    return null;
  }

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await runSearch(keyword);
  };

  const handlePlayCandidate = async (modId: string, item: ModSourceTrackCandidate) => {
    setResolvingId(item.id);
    try {
      // Rule 3: Always stay strictly within the corresponding Mod's own playlist (never jump into 「全部歌曲」);
      // if unplayable / stream missing, `playModTrackCandidate` handles the 6s prompt & auto-skip inside that Mod!
      await playModTrackCandidate(modId || activeModId || 'external', item, { goToStage: false });
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <div
      data-testid="mod-source-provider-panel"
      className="mh-liquid-surface"
      style={{
        marginTop: fullHeight ? 0 : 8,
        padding: fullHeight ? '16px 18px' : '12px 14px',
        borderRadius: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: fullHeight ? 12 : 10,
        ...(fullHeight
          ? {
              flex: 1,
              minHeight: 0,
              overflow: 'hidden',
            }
          : {}),
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', flexShrink: 0 }}>
        <div
          style={{
            fontSize: fullHeight ? 13 : 12,
            fontWeight: 600,
            color: 'var(--mh-accent-soft)',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Globe size={fullHeight ? 15 : 14} /> 扩展 Mod 数据源
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {results.length > 0 && activeModId && (
            <button
              type="button"
              data-testid="mod-source-play-all-btn"
              className="mh-btn mh-btn-gold"
              style={{ fontSize: 11, padding: '4px 11px', borderRadius: 999, display: 'inline-flex', alignItems: 'center', gap: 4 }}
              onClick={() => void playModQueue(activeModId, results, 0)}
            >
              <Play size={11} /> 播放全部 ({results.length})
            </button>
          )}
          {snapshot.sourceProviders.length > 1 && (
            <select
              value={activeModId}
              onChange={(e) => setSelectedModId(e.target.value)}
              style={{
                fontSize: 11,
                padding: '4px 9px',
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
      </div>

      {snapshot.sourceProviders.length > 0 && (
        <form onSubmit={(e) => void handleSearch(e)} style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
          <input
            ref={searchInputRef}
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={`在「${activeModName}」中检索歌名 / 歌手…`}
            style={{
              flex: 1,
              minWidth: 0,
              padding: fullHeight ? '8px 12px' : '6px 10px',
              borderRadius: 10,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid rgba(255,255,255,0.12)',
              color: '#fffdf8',
              fontSize: fullHeight ? 13 : 12,
              outline: 'none',
            }}
          />
          <button
            type="submit"
            className="mh-btn mh-btn-gold"
            disabled={loading}
            style={{ fontSize: 12, padding: fullHeight ? '7px 16px' : '5px 12px', borderRadius: 10 }}
          >
            {loading ? <Loader2 size={14} className="mh-spin" /> : <Search size={14} />}
          </button>
        </form>
      )}

      {results.length > 0 ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: fullHeight ? 7 : 5,
            overflowY: 'auto',
            paddingRight: 4,
            ...(fullHeight
              ? {
                  flex: 1,
                  minHeight: 0,
                }
              : {
                  maxHeight: 380,
                }),
          }}
        >
          {results.map((item) => {
            const busy = resolvingId === item.id;
            const durText = formatDurationMs(item.durationMs);
            return (
              <div
                key={item.id}
                data-testid={`mod-source-result-${item.id}`}
                style={{
                  padding: fullHeight ? '9px 12px' : '7px 9px',
                  borderRadius: 11,
                  background: 'rgba(255,255,255,0.045)',
                  border: '1px solid rgba(255,255,255,0.07)',
                  fontSize: fullHeight ? 12.5 : 11.5,
                  color: '#fffdf8',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: fullHeight ? 11 : 8, minWidth: 0, flex: 1 }}>
                  {item.coverUrl ? (
                    <img
                      src={item.coverUrl}
                      alt={item.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      style={{
                        width: fullHeight ? 42 : 34,
                        height: fullHeight ? 42 : 34,
                        borderRadius: 8,
                        objectFit: 'cover',
                        flexShrink: 0,
                        background: 'rgba(255,255,255,0.06)',
                      }}
                    />
                  ) : null}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.title}
                      </span>
                      {item.lossless && (
                        <span
                          style={{
                            fontSize: 9.5,
                            padding: '1px 6px',
                            borderRadius: 999,
                            background: 'rgba(var(--mh-accent-rgb), 0.22)',
                            color: 'var(--mh-accent-soft)',
                            flexShrink: 0,
                          }}
                        >
                          无损
                        </span>
                      )}
                      {item.codec && (
                        <span
                          style={{
                            fontSize: 9.5,
                            padding: '1px 6px',
                            borderRadius: 999,
                            background: 'rgba(255,255,255,0.09)',
                            color: 'var(--mh-mist)',
                            flexShrink: 0,
                          }}
                        >
                          {item.codec.toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div
                      style={{
                        fontSize: fullHeight ? 11 : 10,
                        marginTop: fullHeight ? 2 : 0,
                        color: 'var(--mh-mist)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.artist}
                      {item.album ? ` · ${item.album}` : ''}
                      {durText ? ` · ${durText}` : ''}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                  <button
                    type="button"
                    data-testid={`mod-source-play-${item.id}`}
                    className="mh-btn mh-btn-active"
                    disabled={busy}
                    title="解析并播放此扩展音源曲目"
                    style={{ padding: fullHeight ? '6px 10px' : '4px 8px', fontSize: 11, borderRadius: 8 }}
                    onClick={() => void handlePlayCandidate(activeModId, item)}
                  >
                    {busy ? <Loader2 size={12} className="mh-spin" /> : <Play size={12} />}
                  </button>
                  <button
                    type="button"
                    className="mh-btn mh-btn-ghost"
                    title="加入下一首播放"
                    style={{ padding: fullHeight ? '6px 9px' : '4px 7px', fontSize: 11, borderRadius: 8 }}
                    onClick={() => enqueueModTrack(activeModId, item)}
                  >
                    <ListPlus size={12} />
                  </button>
                  <button
                    type="button"
                    data-testid={`mod-source-import-${item.id}`}
                    className="mh-btn mh-btn-ghost"
                    title="收藏至「我喜欢的」「全部歌曲」与歌单"
                    style={{ padding: fullHeight ? '6px 9px' : '4px 7px', fontSize: 11, borderRadius: 8 }}
                    onClick={() => void importExternalModTracks(activeModName, [{ ...item, favorite: true }], activeModId)}
                  >
                    <Plus size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : fullHeight && modImportedTracks.length === 0 ? (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            color: 'var(--mh-mist)',
            fontSize: 12.5,
            textAlign: 'center',
            padding: 24,
          }}
        >
          <Globe size={28} style={{ opacity: 0.45 }} />
          <div>输入歌名、歌手或专辑名并按回车，即可在「{activeModName}」中聚合检索</div>
          <div style={{ fontSize: 11, opacity: 0.72 }}>支持直接播放无损音质、加入下一首队列，或一键导入歌单</div>
        </div>
      ) : null}

      {modImportedTracks.length > 0 && (
        <div
          style={{
            borderTop: '1px solid rgba(255,255,255,0.08)',
            paddingTop: 10,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            ...(fullHeight
              ? results.length > 0
                ? { flexShrink: 0, maxHeight: '34%', minHeight: 120 }
                : { flex: 1, minHeight: 0 }
              : {}),
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexShrink: 0 }}>
            <div style={{ fontSize: 11.5, color: 'var(--mh-mist)' }}>
              Mod 收藏与导入曲目（{modImportedTracks.length}）
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ fontSize: 10.5, padding: '3px 9px', borderRadius: 999 }}
                onClick={() => {
                  const fallbackMod = (modImportedTracks[0]?.modId || 'external').trim() || 'external';
                  const targetMod = (activeModId || fallbackMod).trim() || 'external';
                  const scoped = modImportedTracks.filter(
                    (x) => ((x.modId || 'external').trim() || 'external') === targetMod
                  );
                  const list =
                    scoped.length > 0
                      ? scoped
                      : modImportedTracks.filter(
                          (x) => ((x.modId || 'external').trim() || 'external') === fallbackMod
                        );
                  const finalMod = ((list[0]?.modId || targetMod).trim() || 'external');
                  void playModQueue(
                    finalMod,
                    list.map((x) => x.candidate),
                    0
                  );
                }}
              >
                播放全部
              </button>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ fontSize: 10.5, padding: '3px 9px', borderRadius: 999, color: '#f5be95' }}
                onClick={() => clearExternalModTracks()}
              >
                清空
              </button>
            </div>
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
              overflowY: 'auto',
              paddingRight: 4,
              ...(fullHeight
                ? { flex: 1, minHeight: 0 }
                : { maxHeight: 220 }),
            }}
          >
            {modImportedTracks.slice(0, 200).map((entry) => {
              const durText = formatDurationMs(entry.candidate.durationMs);
              return (
                <div
                  key={`${entry.playlistName}-${entry.candidate.id}`}
                  style={{
                    padding: fullHeight ? '7px 10px' : '5px 8px',
                    borderRadius: 9,
                    background: 'rgba(255,255,255,0.035)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    fontSize: fullHeight ? 11.5 : 10.5,
                    flexShrink: 0,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                    {entry.candidate.coverUrl && (
                      <img
                        src={entry.candidate.coverUrl}
                        alt={entry.candidate.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        style={{ width: fullHeight ? 32 : 26, height: fullHeight ? 32 : 26, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
                      />
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ color: '#fffdf8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {entry.candidate.title}
                      </div>
                      <div style={{ fontSize: fullHeight ? 10 : 9.5, color: 'var(--mh-mist)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {entry.candidate.artist} · {entry.playlistName}
                        {durText ? ` · ${durText}` : ''}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      title="播放"
                      style={{ padding: fullHeight ? '4px 8px' : '3px 6px', fontSize: 10.5, borderRadius: 7 }}
                      onClick={() => void handlePlayCandidate(entry.modId || activeModId, entry.candidate)}
                    >
                      <Play size={11} />
                    </button>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      title="删除此条"
                      style={{ padding: fullHeight ? '4px 8px' : '3px 6px', fontSize: 10.5, borderRadius: 7, color: 'var(--mh-mist)' }}
                      onClick={() => removeExternalModTrack(entry.playlistName, entry.candidate.id)}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
