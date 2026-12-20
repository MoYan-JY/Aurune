// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';
import type { ModSettingField } from '@meloharbor/shared';

export const ModSettingFieldRow: React.FC<{
  modId: string;
  field: ModSettingField;
  value: unknown;
  secretSet: boolean;
  onCommit: (patch: Record<string, string | number | boolean>) => Promise<void>;
}> = ({ modId, field, value, secretSet, onCommit }) => {
  const [draft, setDraft] = useState<string>(() =>
    field.type === 'password' ? '' : String(value ?? field.defaultValue ?? '')
  );
  const [saving, setSaving] = useState(false);
  const skipNextBlurCommitRef = useRef(false);

  useEffect(() => {
    if (field.type !== 'password') {
      setDraft(String(value ?? field.defaultValue ?? ''));
    }
  }, [field.type, field.defaultValue, value]);

  const handleInputBlur = () => {
    if (skipNextBlurCommitRef.current) {
      skipNextBlurCommitRef.current = false;
      return;
    }
    void commitDraft();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      skipNextBlurCommitRef.current = true;
      setDraft(field.type === 'password' ? '' : String(value ?? field.defaultValue ?? ''));
      e.currentTarget.blur();
    }
  };

  const commitDraft = async () => {
    if (saving) return;
    if (field.type === 'number') {
      let n = Number(draft);
      if (!Number.isFinite(n)) {
        setDraft(String(value ?? field.defaultValue ?? 0));
        return;
      }
      if (typeof field.min === 'number' && Number.isFinite(field.min)) {
        n = Math.max(field.min, n);
      }
      if (typeof field.max === 'number' && Number.isFinite(field.max)) {
        n = Math.min(field.max, n);
      }
      setDraft(String(n));
      if (n === Number(value ?? field.defaultValue)) return;
      setSaving(true);
      try {
        await onCommit({ [field.key]: n });
      } finally {
        setSaving(false);
      }
      return;
    }
    if (field.type === 'password') {
      const trimmed = draft.trim();
      if (!trimmed) return;
      setSaving(true);
      try {
        await onCommit({ [field.key]: trimmed });
        setDraft('');
      } finally {
        setSaving(false);
      }
      return;
    }
    if (draft === String(value ?? field.defaultValue ?? '')) return;
    setSaving(true);
    try {
      await onCommit({ [field.key]: draft });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid={`mod-setting-${modId}-${field.key}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 8,
        fontSize: 11,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 140, flex: '1 1 160px' }}>
        <span style={{ color: '#f7f4ee', fontWeight: 500 }}>{field.label}</span>
        {field.description && (
          <span style={{ fontSize: 10, color: 'var(--mh-mist)', lineHeight: 1.35 }}>
            {field.description}
          </span>
        )}
      </div>
      {field.type === 'boolean' ? (
        <button
          type="button"
          className={`mh-btn ${value ? 'mh-btn-active' : 'mh-btn-ghost'}`}
          style={{ fontSize: 10, padding: '2px 10px', flexShrink: 0 }}
          onClick={() => void onCommit({ [field.key]: !value })}
        >
          {value ? '开' : '关'}
        </button>
      ) : field.type === 'select' && field.options ? (
        <select
          value={String(value ?? field.defaultValue ?? '')}
          onChange={(e) => void onCommit({ [field.key]: e.target.value })}
          style={{
            minWidth: 140,
            maxWidth: 210,
            padding: '4px 8px',
            borderRadius: 8,
            background: 'rgba(18,16,14,0.75)',
            border: '1px solid rgba(255,255,255,0.14)',
            color: '#fffdf8',
            fontSize: 11,
            flexShrink: 0,
          }}
        >
          {field.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      ) : field.type === 'password' ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          <input
            type="password"
            value={draft}
            disabled={saving}
            placeholder={secretSet ? '已加密保存（输入新值替换）' : '输入密钥（回车保存）…'}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={handleInputBlur}
            onKeyDown={handleInputKeyDown}
            style={{
              width: 176,
              padding: '4px 8px',
              borderRadius: 8,
              background: 'rgba(255,255,255,0.07)',
              border: '1px solid rgba(255,255,255,0.14)',
              color: '#fffdf8',
              fontSize: 11,
            }}
          />
          {secretSet && (
            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              style={{ fontSize: 10, padding: '3px 6px', color: '#f3a48e' }}
              title="清除已保存的加密密钥"
              onClick={async () => {
                setSaving(true);
                try {
                  await onCommit({ [field.key]: '' });
                  setDraft('');
                } finally {
                  setSaving(false);
                }
              }}
            >
              清除
            </button>
          )}
        </div>
      ) : field.type === 'number' ? (
        <input
          type="number"
          min={field.min}
          max={field.max}
          step={field.step ?? 1}
          value={draft}
          disabled={saving}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={handleInputBlur}
          onKeyDown={handleInputKeyDown}
          style={{
            width: 112,
            padding: '4px 8px',
            borderRadius: 8,
            background: 'rgba(255,255,255,0.07)',
            border: '1px solid rgba(255,255,255,0.14)',
            color: '#fffdf8',
            fontSize: 11,
            flexShrink: 0,
          }}
        />
      ) : (
        <input
          type="text"
          value={draft}
          disabled={saving}
          placeholder="回车或失焦保存"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={handleInputBlur}
          onKeyDown={handleInputKeyDown}
          style={{
            width: 196,
            padding: '4px 8px',
            borderRadius: 8,
            background: 'rgba(255,255,255,0.07)',
            border: '1px solid rgba(255,255,255,0.14)',
            color: '#fffdf8',
            fontSize: 11,
            flexShrink: 0,
          }}
        />
      )}
    </div>
  );
};
