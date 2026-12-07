// SPDX-License-Identifier: GPL-3.0-only

import React, { useState } from 'react';
import { Globe, Search } from 'lucide-react';
import type { ModSourceTrackCandidate } from '@meloharbor/shared';
import { getModRuntime, useModRuntimeSnapshot } from './modRuntimeBridge';
import { usePlayerStore } from '../stores/usePlayerStore';

/**
 * Zero-footprint Source Provider Mod search panel for LibraryPage.
 * Returns `null` unless at least one `source_provider` Mod is enabled.
 */
export const ModSourceSearchPanel: React.FC = () => {
  const snapshot = useModRuntimeSnapshot();
  const pushToast = usePlayerStore((s) => s.pushToast);
  const [selectedModId, setSelectedModId] = useState<string>('');
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<ModSourceTrackCandidate[]>([]);

  if (snapshot.safeMode || snapshot.sourceProviders.length === 0) return null;

  const activeModId = selectedModId || snapshot.sourceProviders[0].modId;

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = keyword.trim();
    if (!q) return;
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
        <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--mh-accent-soft)', display: 'flex', alignItems: 'center', gap: 5 }}>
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
          <Search size={12} />
        </button>
      </form>

      {results.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 160, overflowY: 'auto' }}>
          {results.map((item) => (
            <div
              key={item.id}
              style={{
                padding: '5px 8px',
                borderRadius: 10,
                background: 'rgba(255,255,255,0.04)',
                fontSize: 11,
                color: '#fffdf8',
              }}
            >
              <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.title}
              </div>
              <div style={{ fontSize: 10, color: 'var(--mh-mist)' }}>{item.artist}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
