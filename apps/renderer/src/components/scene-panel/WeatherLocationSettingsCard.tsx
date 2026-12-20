// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, MapPin } from 'lucide-react';
import type { SavedWeatherLocation, WeatherLocationCandidate } from '@meloharbor/shared';
import { formatWeatherLocationLabel, isValidSavedWeatherLocation } from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { SwitchRow } from './shared';

export const WeatherLocationSettingsCard: React.FC = () => {
  const weatherCity = usePlayerStore((s) => s.settings.desktop.weatherCity ?? '');
  const weatherLocation = usePlayerStore((s) => s.settings.desktop.weatherLocation ?? null);
  const weatherLocationEnabled = usePlayerStore((s) => Boolean(s.settings.desktop.weatherLocationEnabled));
  const localWeather = usePlayerStore((s) => s.localWeather);
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const setLocalWeather = usePlayerStore((s) => s.setLocalWeather);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const validSavedLoc = isValidSavedWeatherLocation(weatherLocation) ? weatherLocation : null;

  const [countryDraft, setCountryDraft] = useState<string>(validSavedLoc?.country ?? '');
  const [regionDraft, setRegionDraft] = useState<string>(validSavedLoc?.region ?? '');
  const [cityDraft, setCityDraft] = useState<string>(validSavedLoc?.city ?? weatherCity ?? '');
  const [candidates, setCandidates] = useState<WeatherLocationCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [applying, setApplying] = useState(false);
  const [userEdited, setUserEdited] = useState(false);
  const searchSeqRef = useRef(0);

  // Sync drafts whenever persisted weather location changes externally (e.g. from Home widget)
  useEffect(() => {
    setCountryDraft(validSavedLoc?.country ?? '');
    setRegionDraft(validSavedLoc?.region ?? '');
    setCityDraft(validSavedLoc?.city ?? weatherCity ?? '');
    setCandidates([]);
    setUserEdited(false);
  }, [
    weatherCity,
    validSavedLoc?.city,
    validSavedLoc?.region,
    validSavedLoc?.country,
    validSavedLoc?.lat,
    validSavedLoc?.lon,
  ]);

  // Debounced live candidate search while editing
  useEffect(() => {
    if (!userEdited) {
      setCandidates([]);
      setSearching(false);
      return;
    }
    const trimmedCity = cityDraft.trim();
    if (!trimmedCity) {
      setCandidates([]);
      setSearching(false);
      return;
    }
    const seq = ++searchSeqRef.current;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const list =
          (await window.meloharbor.searchWeatherLocations?.({
            city: trimmedCity,
            region: regionDraft.trim() || undefined,
            country: countryDraft.trim() || undefined,
          })) ?? [];
        if (searchSeqRef.current === seq) {
          setCandidates(list.slice(0, 6));
        }
      } catch {
        if (searchSeqRef.current === seq) setCandidates([]);
      } finally {
        if (searchSeqRef.current === seq) setSearching(false);
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [userEdited, cityDraft, regionDraft, countryDraft]);

  const applyCandidate = useCallback(
    async (cand: WeatherLocationCandidate) => {
      const pinned: SavedWeatherLocation = {
        city: cand.city,
        region: cand.region || undefined,
        country: cand.country || undefined,
        countryCode: cand.countryCode || undefined,
        lat: cand.lat,
        lon: cand.lon,
      };
      setApplying(true);
      setUserEdited(false);
      setCandidates([]);
      try {
        await updateDesktopSettings({ weatherCity: pinned.city, weatherLocation: pinned });
        const label = formatWeatherLocationLabel(pinned);
        try {
          const fresh = await window.meloharbor.getLocalWeather(pinned.city, true, pinned);
          if (fresh) setLocalWeather(fresh);
        } catch {
          // Home widget will refresh on next mount/poll
        }
        pushToast(`已固定天气位置：${label}`, 'success');
      } finally {
        setApplying(false);
      }
    },
    [pushToast, setLocalWeather, updateDesktopSettings]
  );

  const handleApplyManual = useCallback(async () => {
    const trimmedCity = cityDraft.trim();
    if (!trimmedCity) {
      pushToast('请输入地级市、城市或区县名称', 'info');
      return;
    }
    setApplying(true);
    try {
      let top: WeatherLocationCandidate | null = null;
      if (window.meloharbor.searchWeatherLocations) {
        const list = await window.meloharbor.searchWeatherLocations({
          city: trimmedCity,
          region: regionDraft.trim() || undefined,
          country: countryDraft.trim() || undefined,
        });
        top = list[0] ?? null;
      }
      if (!top && candidates.length > 0) {
        top = candidates[0];
      }
      if (top) {
        await applyCandidate(top);
        return;
      }
      const queryStr = [countryDraft.trim(), regionDraft.trim(), trimmedCity].filter(Boolean).join(' ');
      setUserEdited(false);
      setCandidates([]);
      await updateDesktopSettings({ weatherCity: queryStr, weatherLocation: null });
      try {
        const fresh = await window.meloharbor.getLocalWeather(queryStr, true, null);
        if (fresh) setLocalWeather(fresh);
      } catch {
        // ignore transient network failure
      }
      pushToast(`已设置天气位置：${queryStr}`, 'success');
    } finally {
      setApplying(false);
    }
  }, [applyCandidate, candidates, cityDraft, countryDraft, pushToast, regionDraft, setLocalWeather, updateDesktopSettings]);

  const handleResetAutoLocate = useCallback(async () => {
    setApplying(true);
    setUserEdited(false);
    setCandidates([]);
    try {
      await updateDesktopSettings({
        weatherCity: '',
        weatherLocation: null,
        weatherLocationEnabled: true,
      });
      try {
        const fresh = await window.meloharbor.getLocalWeather('', true, null);
        if (fresh) setLocalWeather(fresh);
      } catch {
        // ignore transient network failure
      }
      pushToast('已切回自动定位（简体中文归属）', 'info');
    } finally {
      setApplying(false);
    }
  }, [pushToast, setLocalWeather, updateDesktopSettings]);

  const statusText = validSavedLoc
    ? `已固定：${formatWeatherLocationLabel(validSavedLoc)}`
    : weatherCity.trim()
      ? `已固定：${weatherCity.trim()}`
      : weatherLocationEnabled
        ? `自动定位中${localWeather?.city ? ` · ${formatWeatherLocationLabel(localWeather)}` : ''}`
        : '未固定位置（可在下方指定城市或开启自动定位）';

  const inputStyle: React.CSSProperties = {
    flex: '1 1 130px',
    minWidth: 0,
    padding: '7px 10px',
    borderRadius: 9,
    border: '1px solid rgba(255,255,255,0.14)',
    background: 'rgba(255,255,255,0.06)',
    color: '#f7f4ee',
    fontSize: 12,
    outline: 'none',
  };

  return (
    <div
      data-testid="settings-weather-location-card"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '12px 14px',
        borderRadius: 12,
        background: 'rgba(255,255,255,0.04)',
        border: '1px solid rgba(255,255,255,0.075)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#f7f4ee' }}>
          <MapPin size={13} color="var(--mh-accent)" />
          固定天气位置（国家/地区 · 省/州 · 地级市/城市）
        </span>
        <span style={{ fontSize: 11, color: 'var(--mh-accent-soft)' }}>{statusText}</span>
      </div>
      <div style={{ fontSize: 11, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
        支持国内与全球重名城市精准区分（如 山东·青岛、云南·大理、US·Oregon·Portland），点选候选将锁定精确经纬度避免漂移，与主页天气组件双向同步。
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
        <input
          type="text"
          data-testid="settings-weather-country-input"
          value={countryDraft}
          onChange={(e) => {
            setCountryDraft(e.target.value);
            setUserEdited(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleApplyManual();
          }}
          placeholder="国家/地区（选填，如 中国 / 美国 / 日本）"
          style={inputStyle}
        />
        <input
          type="text"
          data-testid="settings-weather-region-input"
          value={regionDraft}
          onChange={(e) => {
            setRegionDraft(e.target.value);
            setUserEdited(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleApplyManual();
          }}
          placeholder="省 / 州（选填，如 山东 / 云南 / Oregon）"
          style={inputStyle}
        />
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 7 }}>
        <input
          type="text"
          data-testid="settings-weather-city-input"
          value={cityDraft}
          onChange={(e) => {
            setCityDraft(e.target.value);
            setUserEdited(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleApplyManual();
          }}
          placeholder="地级市 / 城市 / 区县（如 青岛 / 大理 / Portland）"
          style={{ ...inputStyle, flex: '2 1 180px' }}
        />
        <button
          type="button"
          className="mh-btn mh-btn-accent"
          data-testid="settings-weather-apply-btn"
          disabled={applying}
          style={{ fontSize: 11.5, padding: '6px 12px', flexShrink: 0 }}
          onClick={() => void handleApplyManual()}
        >
          {applying ? <Loader2 size={12} className="mh-spin" /> : '应用位置'}
        </button>
        <button
          type="button"
          className="mh-btn mh-btn-ghost"
          data-testid="settings-weather-autolocate-btn"
          disabled={applying}
          style={{ fontSize: 11.5, padding: '6px 10px', flexShrink: 0 }}
          onClick={() => void handleResetAutoLocate()}
        >
          自动定位
        </button>
      </div>
      {userEdited && (searching || candidates.length > 0) && (
        <div
          data-testid="settings-weather-candidate-list"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            maxHeight: 200,
            overflowY: 'auto',
            paddingTop: 4,
            borderTop: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          {searching && candidates.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--mh-mist)', padding: '6px 4px', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Loader2 size={12} className="mh-spin" /> 正在检索全球匹配城市…
            </div>
          ) : (
            candidates.map((cand, idx) => {
              const sub = [cand.region, cand.country].filter(Boolean).join(' · ');
              return (
                <button
                  key={`${cand.id}-${idx}`}
                  type="button"
                  data-testid={`settings-weather-candidate-${idx}`}
                  onClick={() => void applyCandidate(cand)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    width: '100%',
                    padding: '7px 10px',
                    borderRadius: 8,
                    border: '1px solid rgba(255,255,255,0.08)',
                    background: 'rgba(255,255,255,0.04)',
                    color: '#f7f4ee',
                    fontSize: 12,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                    <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {cand.city}
                    </span>
                    {sub && (
                      <span style={{ fontSize: 10.5, color: 'var(--mh-mist)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {sub}
                      </span>
                    )}
                  </span>
                  {cand.levelLabel && (
                    <span
                      style={{
                        fontSize: 10,
                        padding: '2px 7px',
                        borderRadius: 999,
                        background: 'rgba(var(--mh-accent-rgb), 0.16)',
                        color: 'var(--mh-accent-soft)',
                        flexShrink: 0,
                      }}
                    >
                      {cand.levelLabel}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
