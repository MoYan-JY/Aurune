// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  Loader2,
  MapPin,
  Moon,
  RefreshCw,
  Sun,
  Wind,
  X,
} from 'lucide-react';
import {
  formatWeatherLocationLabel,
  isValidSavedWeatherLocation,
  type DailyWeatherForecastItem,
  type LocalWeatherInfo,
  type SavedWeatherLocation,
  type WeatherIconKind,
  type WeatherLocationCandidate,
} from '@meloharbor/shared';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';

function mapClientWmoCode(code: number): { conditionText: string; icon: WeatherIconKind } {
  if (code === 0) return { conditionText: '晴', icon: 'sun' };
  if (code === 1) return { conditionText: '晴间多云', icon: 'partly_cloudy' };
  if (code === 2) return { conditionText: '多云', icon: 'partly_cloudy' };
  if (code === 3) return { conditionText: '阴', icon: 'cloudy' };
  if (code === 45 || code === 48) return { conditionText: '雾', icon: 'fog' };
  if (code >= 51 && code <= 57) return { conditionText: '细雨', icon: 'drizzle' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { conditionText: '雨', icon: 'rain' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { conditionText: '雪', icon: 'snow' };
  if (code >= 95) return { conditionText: '雷雨', icon: 'storm' };
  return { conditionText: '多云', icon: 'partly_cloudy' };
}

function formatClientDayLabel(dateIso: string, idx: number): string {
  if (idx === 0) return '今天';
  if (idx === 1) return '明天';
  if (idx === 2) return '后天';
  const dt = new Date(`${dateIso}T12:00:00`);
  if (Number.isNaN(dt.getTime())) return dateIso.slice(5);
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][dt.getDay()] || dateIso.slice(5);
}

function getDayPeriodLabel(hour: number): string {
  if (hour < 5) return '深夜';
  if (hour < 8) return '清晨';
  if (hour < 12) return '上午';
  if (hour < 14) return '正午';
  if (hour < 18) return '午后';
  if (hour < 21) return '傍晚';
  return '夜晚';
}

function renderWeatherIcon(kind: WeatherIconKind, size = 14): React.ReactNode {
  switch (kind) {
    case 'sun':
      return <Sun size={size} color="#ffd982" />;
    case 'moon':
      return <Moon size={Math.max(12, size - 1)} color="#dbe8ff" />;
    case 'partly_cloudy':
      return <CloudSun size={size} color="#f6d88b" />;
    case 'cloudy':
      return <Cloud size={size} color="#e9eef6" />;
    case 'fog':
      return <CloudFog size={size} color="#d8dfec" />;
    case 'drizzle':
      return <CloudDrizzle size={size} color="#9fd4ff" />;
    case 'rain':
      return <CloudRain size={size} color="#8bc8ff" />;
    case 'storm':
      return <CloudLightning size={size} color="#ffd166" />;
    case 'snow':
      return <CloudSnow size={size} color="#e4f4ff" />;
    default:
      return <CloudSun size={size} color="#f6d88b" />;
  }
}

export const LocalTimeWeatherWidget: React.FC<{ variant?: 'stacked' | 'inline' | 'clock' | 'weather' }> = ({
  variant = 'stacked',
}) => {
  const savedCity = usePlayerStore((s) => s.settings.desktop.weatherCity ?? '');
  const savedLocation = usePlayerStore((s) => s.settings.desktop.weatherLocation ?? null);
  const weatherLocationEnabled = usePlayerStore((s) => Boolean(s.settings.desktop.weatherLocationEnabled));
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const setLocalWeather = usePlayerStore((s) => s.setLocalWeather);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [now, setNow] = useState(() => new Date());
  const [weather, setWeather] = useState<LocalWeatherInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [failed, setFailed] = useState<boolean>(false);
  const [editingCity, setEditingCity] = useState<boolean>(false);
  const [countryDraft, setCountryDraft] = useState<string>('');
  const [regionDraft, setRegionDraft] = useState<string>('');
  const [cityDraft, setCityDraft] = useState<string>('');
  const [candidates, setCandidates] = useState<WeatherLocationCandidate[]>([]);
  const [searchingCandidates, setSearchingCandidates] = useState<boolean>(false);
  const [forecastOpen, setForecastOpen] = useState<boolean>(false);
  const forecast = useAnimatedPresence(forecastOpen, 150);
  const cityEditor = useAnimatedPresence(editingCity, 150);
  const [fallbackForecast, setFallbackForecast] = useState<DailyWeatherForecastItem[]>([]);
  const [fallbackCityKey, setFallbackCityKey] = useState<string>('');
  const [loadingForecast, setLoadingForecast] = useState<boolean>(false);
  const weatherRootRef = useRef<HTMLDivElement | null>(null);
  const searchSeqRef = useRef<number>(0);

  const validSavedLoc = isValidSavedWeatherLocation(savedLocation) ? savedLocation : null;
  const hasPinnedTarget = Boolean(validSavedLoc || savedCity.trim());

  // Live 1-second local clock (only runs when clock is visible)
  useEffect(() => {
    if (variant === 'weather') return;
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [variant]);

  // Close forecast popover / city editor on outside click, Escape, or Android Back
  useEffect(() => {
    const win = window as unknown as { __auruneCloseWeatherPopover?: () => boolean };
    if (!forecastOpen && !editingCity) {
      delete win.__auruneCloseWeatherPopover;
      return;
    }
    win.__auruneCloseWeatherPopover = () => {
      setForecastOpen(false);
      setEditingCity(false);
      return true;
    };
    const onDown = (ev: MouseEvent) => {
      if (weatherRootRef.current && !weatherRootRef.current.contains(ev.target as Node)) {
        setForecastOpen(false);
        setEditingCity(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setForecastOpen(false);
        setEditingCity(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      delete win.__auruneCloseWeatherPopover;
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [forecastOpen, editingCity]);

  // Debounced live structured candidate search (~280ms)
  useEffect(() => {
    if (!editingCity) {
      setCandidates([]);
      setSearchingCandidates(false);
      return;
    }
    const city = cityDraft.trim();
    const region = regionDraft.trim();
    const country = countryDraft.trim();
    if (!city) {
      setCandidates([]);
      setSearchingCandidates(false);
      return;
    }
    const api = window.meloharbor;
    if (!api?.searchWeatherLocations) return;

    const seq = ++searchSeqRef.current;
    setSearchingCandidates(true);
    const timer = setTimeout(() => {
      void api
        .searchWeatherLocations({
          city,
          region: region || undefined,
          country: country || undefined,
        })
        .then((rows) => {
          if (searchSeqRef.current !== seq) return;
          setCandidates(Array.isArray(rows) ? rows.slice(0, 6) : []);
        })
        .catch(() => {
          if (searchSeqRef.current !== seq) return;
          setCandidates([]);
        })
        .finally(() => {
          if (searchSeqRef.current === seq) {
            setSearchingCandidates(false);
          }
        });
    }, 280);

    return () => clearTimeout(timer);
  }, [editingCity, cityDraft, regionDraft, countryDraft]);

  const openCityEditor = useCallback(() => {
    setForecastOpen(false);
    setCityDraft(validSavedLoc?.city || savedCity || weather?.city || '');
    setRegionDraft(validSavedLoc?.region || weather?.region || '');
    setCountryDraft(validSavedLoc?.country || weather?.country || '');
    setEditingCity((v) => !v);
  }, [savedCity, validSavedLoc, weather]);

  const loadWeather = useCallback(
    async (
      cityOverride: string,
      forceRefresh = false,
      locationOverride?: SavedWeatherLocation | null
    ) => {
      const api = window.meloharbor;
      if (!api?.getLocalWeather) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setFailed(false);
      try {
        const result = await api.getLocalWeather(
          cityOverride || undefined,
          forceRefresh,
          locationOverride ?? undefined
        );
        if (result) {
          setWeather(result);
          setLocalWeather(result);
          setFailed(false);
        } else {
          setFailed(true);
        }
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    },
    [setLocalWeather]
  );

  const savedLocKey = validSavedLoc
    ? `${validSavedLoc.city}|${validSavedLoc.region || ''}|${validSavedLoc.lat.toFixed(4)},${validSavedLoc.lon.toFixed(4)}`
    : '';

  useEffect(() => {
    if (variant === 'clock') return;
    if (!hasPinnedTarget && !weatherLocationEnabled) {
      setWeather(null);
      setLocalWeather(null);
      setLoading(false);
      setFailed(false);
      return;
    }
    void loadWeather(savedCity, false, validSavedLoc);
    const interval = setInterval(() => {
      void loadWeather(savedCity, true, validSavedLoc);
    }, 20 * 60 * 1000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant, savedCity, savedLocKey, weatherLocationEnabled, loadWeather, setLocalWeather]);

  // Fallback multi-day Open-Meteo fetch: strictly prefers exact `weather.lat / weather.lon` (ZERO name re-lookup drift!)
  useEffect(() => {
    if (!forecastOpen || !weather?.city) return;
    if (weather.dailyForecast && weather.dailyForecast.length > 0) return;
    const cityKey = `${weather.city}::${weather.region || ''}::${weather.lat ?? ''},${weather.lon ?? ''}`;
    if (fallbackCityKey === cityKey && fallbackForecast.length > 0) return;
    let cancelled = false;
    setLoadingForecast(true);
    void (async () => {
      try {
        let targetLat = typeof weather.lat === 'number' && Number.isFinite(weather.lat) ? weather.lat : null;
        let targetLon = typeof weather.lon === 'number' && Number.isFinite(weather.lon) ? weather.lon : null;

        if (targetLat === null || targetLon === null) {
          const api = window.meloharbor;
          if (api?.searchWeatherLocations) {
            const hits = await api.searchWeatherLocations({
              city: weather.city,
              region: weather.region || undefined,
              country: weather.country || undefined,
            });
            if (hits[0]) {
              targetLat = hits[0].lat;
              targetLon = hits[0].lon;
            }
          }
        }
        if (targetLat === null || targetLon === null) return;

        const fcResp = await fetch(
          `https://api.open-meteo.com/v1/forecast?latitude=${targetLat.toFixed(4)}&longitude=${targetLon.toFixed(4)}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=6`
        );
        if (!fcResp.ok) return;
        const fcJson = (await fcResp.json()) as {
          daily?: {
            time?: string[];
            weather_code?: number[];
            temperature_2m_min?: number[];
            temperature_2m_max?: number[];
            precipitation_probability_max?: number[];
          };
        };
        const times = fcJson.daily?.time ?? [];
        const items: DailyWeatherForecastItem[] = [];
        for (let i = 0; i < Math.min(6, times.length); i += 1) {
          const dStr = String(times[i] || '');
          if (!dStr) continue;
          const dCode = Number(fcJson.daily?.weather_code?.[i] ?? weather.weatherCode ?? 1);
          const mapped = mapClientWmoCode(dCode);
          const precip = fcJson.daily?.precipitation_probability_max?.[i];
          items.push({
            date: dStr,
            dayLabel: formatClientDayLabel(dStr, i),
            weatherCode: dCode,
            conditionText: mapped.conditionText,
            icon: mapped.icon,
            tempMinC: Math.round(Number(fcJson.daily?.temperature_2m_min?.[i] ?? weather.tempMinC)),
            tempMaxC: Math.round(Number(fcJson.daily?.temperature_2m_max?.[i] ?? weather.tempMaxC)),
            precipitationProbabilityMax: typeof precip === 'number' ? Math.round(precip) : undefined,
          });
        }
        if (!cancelled && items.length > 0) {
          setFallbackForecast(items);
          setFallbackCityKey(cityKey);
        }
      } catch {
        // non-fatal
      } finally {
        if (!cancelled) setLoadingForecast(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [forecastOpen, weather, fallbackCityKey, fallbackForecast.length]);

  const applyCandidate = async (cand: WeatherLocationCandidate) => {
    const api = window.meloharbor;
    if (!api?.getLocalWeather) return;
    const pinned: SavedWeatherLocation = {
      city: cand.city,
      region: cand.region || undefined,
      country: cand.country || undefined,
      countryCode: cand.countryCode || undefined,
      lat: cand.lat,
      lon: cand.lon,
    };
    setLoading(true);
    try {
      const result = await api.getLocalWeather(cand.city, true, pinned);
      if (!result) {
        pushToast(`暂无法获取「${formatWeatherLocationLabel(cand)}」的天气数据`, 'warn');
        return;
      }
      await updateDesktopSettings({ weatherCity: cand.city, weatherLocation: pinned });
      setWeather(result);
      setLocalWeather(result);
      setFailed(false);
      setEditingCity(false);
      setCandidates([]);
      pushToast(`天气位置已固定为 ${formatWeatherLocationLabel(cand)}`, 'success');
    } catch {
      pushToast('天气服务暂时不可用，请稍后重试', 'warn');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveCity = async (e: React.FormEvent) => {
    e.preventDefault();
    const city = cityDraft.trim();
    const region = regionDraft.trim();
    const country = countryDraft.trim();
    const api = window.meloharbor;
    if (!api?.getLocalWeather) return;

    if (!city) {
      await handleResetAutoCity();
      return;
    }

    setLoading(true);
    try {
      // 1. Prefer structured candidate search so rank #1 locks exact coordinates (zero ambiguity!)
      let picked: WeatherLocationCandidate | null = null;
      if (api.searchWeatherLocations) {
        const fresh = await api.searchWeatherLocations({
          city,
          region: region || undefined,
          country: country || undefined,
        });
        if (Array.isArray(fresh) && fresh.length > 0) {
          picked = fresh[0];
        }
      }
      if (!picked && candidates.length > 0) {
        picked = candidates[0];
      }

      if (picked) {
        await applyCandidate(picked);
        return;
      }

      // 2. Fallback to compound text query if structured search returned no candidates
      const compoundQuery = [country, region, city].filter(Boolean).join(' ');
      const result = await api.getLocalWeather(compoundQuery, true);
      if (!result) {
        pushToast(`未找到城市「${compoundQuery}」，请补充省/州或检查拼写`, 'warn');
        return;
      }
      const nextLoc: SavedWeatherLocation | null =
        typeof result.lat === 'number' && typeof result.lon === 'number'
          ? {
              city: result.city,
              region: result.region || undefined,
              country: result.country || undefined,
              countryCode: result.countryCode || undefined,
              lat: result.lat,
              lon: result.lon,
            }
          : null;
      await updateDesktopSettings({ weatherCity: result.city, weatherLocation: nextLoc });
      setWeather(result);
      setLocalWeather(result);
      setFailed(false);
      setEditingCity(false);
      pushToast(`天气城市已切换为 ${formatWeatherLocationLabel(result)}`, 'success');
    } catch {
      pushToast('天气服务暂时不可用，请稍后重试', 'warn');
    } finally {
      setLoading(false);
    }
  };

  const handleResetAutoCity = async () => {
    setCountryDraft('');
    setRegionDraft('');
    setCityDraft('');
    setCandidates([]);
    setEditingCity(false);
    await updateDesktopSettings({
      weatherCity: '',
      weatherLocation: null,
      weatherLocationEnabled: true,
    });
    await loadWeather('', true, null);
  };

  const renderCityEditorPopover = (stackedInline = false) => (
    <form
      className={`mh-weather-city-popover mh-pop-in${cityEditor.isExiting ? ' is-exiting' : ''}`}
      onSubmit={(e) => void handleSaveCity(e)}
      style={{
        position: stackedInline ? 'relative' : 'absolute',
        ...(stackedInline ? { marginTop: 8 } : { top: 'calc(100% + 10px)', right: 0 }),
        zIndex: 62,
        width: 'clamp(290px, 24vw, 356px)',
        padding: '12px 13px',
        borderRadius: 16,
        background: 'rgba(13, 12, 17, 0.94)',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
        border: '1px solid rgba(var(--mh-accent-rgb), 0.44)',
        boxShadow: '0 18px 46px rgba(0, 0, 0, 0.6), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        textAlign: 'left',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <span style={{ fontSize: 11.5, fontWeight: 600, color: '#fffdf8', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <MapPin size={12} color="var(--mh-accent)" /> 选择天气位置（支持全国与全球）
        </span>
        <button
          type="button"
          aria-label="取消"
          onClick={() => setEditingCity(false)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 3,
            border: 'none',
            background: 'transparent',
            color: 'var(--mh-mist)',
            cursor: 'pointer',
          }}
        >
          <X size={13} />
        </button>
      </div>

      {/* Row 1: Optional Country + Province/State compact dual fields */}
      <div
        className="mh-weather-city-row-dual"
        style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}
      >
        <input
          data-testid="home-weather-country-input"
          className="mh-bare-input"
          type="text"
          value={countryDraft}
          onChange={(e) => setCountryDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setEditingCity(false);
          }}
          placeholder="国家/地区（选填）"
          aria-label="国家或地区（选填）"
          style={{
            minWidth: 0,
            width: '100%',
            padding: '6px 9px',
            borderRadius: 10,
            border: '1px solid rgba(255, 255, 255, 0.12)',
            background: 'rgba(255, 255, 255, 0.05)',
            color: '#fffdf8',
            fontSize: 11.5,
            outline: 'none',
          }}
        />
        <input
          data-testid="home-weather-region-input"
          className="mh-bare-input"
          type="text"
          value={regionDraft}
          onChange={(e) => setRegionDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setEditingCity(false);
          }}
          placeholder="省 / 州（选填）"
          aria-label="省或州（选填）"
          style={{
            minWidth: 0,
            width: '100%',
            padding: '6px 9px',
            borderRadius: 10,
            border: '1px solid rgba(255, 255, 255, 0.12)',
            background: 'rgba(255, 255, 255, 0.05)',
            color: '#fffdf8',
            fontSize: 11.5,
            outline: 'none',
          }}
        />
      </div>

      {/* Row 2: Primary City Input (preserves data-testid="home-weather-city-input") + Actions */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          data-testid="home-weather-city-input"
          className="mh-bare-input"
          type="text"
          value={cityDraft}
          autoFocus
          onChange={(e) => setCityDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setEditingCity(false);
          }}
          placeholder="地级市 / 城市 / 区县，如 青岛 / Portland"
          aria-label="地级市或城市"
          style={{
            flex: 1,
            minWidth: 0,
            padding: '7px 10px',
            borderRadius: 10,
            border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
            background: 'rgba(255, 255, 255, 0.07)',
            color: '#fffdf8',
            fontSize: 12,
            outline: 'none',
          }}
        />
        <button
          type="submit"
          className="mh-btn mh-btn-gold"
          style={{ padding: '6px 12px', fontSize: 11.5, borderRadius: 10, flexShrink: 0 }}
          disabled={loading}
        >
          确定
        </button>
      </div>

      {/* Live Debounced Candidate Picker */}
      {(searchingCandidates || candidates.length > 0) && (
        <div
          data-testid="home-weather-candidate-list"
          className="mh-weather-candidate-list"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            maxHeight: 196,
            overflowY: 'auto',
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
            paddingTop: 6,
          }}
        >
          {searchingCandidates && candidates.length === 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--mh-mist)', padding: '4px 6px' }}>
              <Loader2 size={12} className="mh-spin" /> 正在检索匹配城市…
            </div>
          ) : (
            candidates.map((cand, idx) => (
              <button
                key={`${cand.id}-${idx}`}
                type="button"
                data-testid={`home-weather-candidate-${idx}`}
                onClick={() => void applyCandidate(cand)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  width: '100%',
                  padding: '6px 8px',
                  borderRadius: 9,
                  border: '1px solid rgba(255, 255, 255, 0.06)',
                  background: idx === 0 ? 'rgba(var(--mh-accent-rgb), 0.14)' : 'rgba(255, 255, 255, 0.035)',
                  color: '#fffdf8',
                  fontSize: 11.5,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                  {formatWeatherLocationLabel(cand)}
                </span>
                <span
                  style={{
                    flexShrink: 0,
                    fontSize: 10,
                    padding: '1px 6px',
                    borderRadius: 999,
                    background: 'rgba(var(--mh-accent-rgb), 0.18)',
                    color: 'var(--mh-accent-soft)',
                  }}
                >
                  {cand.levelLabel}
                </span>
              </button>
            ))
          )}
        </div>
      )}

      {/* Footer Actions: Auto-locate + helpful hint */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingTop: 2 }}>
        <span style={{ fontSize: 10, color: 'var(--mh-text-muted)' }}>
          重名城市可补填省/州或点选候选锁定坐标
        </span>
        {(hasPinnedTarget || !weatherLocationEnabled) && (
          <button
            type="button"
            data-testid="home-weather-autolocate-btn"
            onClick={() => void handleResetAutoCity()}
            style={{
              padding: '2px 7px',
              borderRadius: 999,
              border: '1px solid rgba(var(--mh-accent-rgb), 0.3)',
              background: 'rgba(var(--mh-accent-rgb), 0.1)',
              color: 'var(--mh-accent-soft)',
              fontSize: 10.5,
              cursor: 'pointer',
              flexShrink: 0,
            }}
            title="清空固定城市并开启自动定位"
          >
            自动定位
          </button>
        )}
      </div>
    </form>
  );

  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const periodLabel = getDayPeriodLabel(now.getHours());
  const dateStr = now.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });

  const weatherFullLabel = weather ? formatWeatherLocationLabel(weather) : '';
  const weatherTooltip = weather
    ? `${weatherFullLabel} · ${weather.conditionText} ${weather.temperatureC}°C · 体感 ${weather.apparentTempC}°C · 湿度 ${weather.humidity}% · 风速 ${weather.windKmh} km/h`
    : '本地实时天气';

  if (variant === 'clock') {
    return (
      <div
        data-testid="home-time-weather-widget"
        style={{
          display: 'inline-flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <div
          data-testid="home-local-clock"
          className="mh-home-clock-pill"
          title={`${dateStr} · ${periodLabel}`}
          style={{
            display: 'inline-flex',
            alignItems: 'baseline',
            justifyContent: 'center',
            padding: 'clamp(5px, 0.45vw, 9px) clamp(18px, 1.5vw, 28px)',
            borderRadius: 999,
            background: 'rgba(10, 9, 13, 0.30)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            boxShadow: '0 8px 26px rgba(0, 0, 0, 0.28)',
            color: 'rgba(255, 252, 244, 0.96)',
            lineHeight: 1.08,
            textShadow: '0 3px 18px rgba(0, 0, 0, 0.72)',
          }}
        >
          <span
            style={{
              fontSize: 'clamp(22px, 1.85vw, 34px)',
              fontWeight: 400,
              letterSpacing: '0.07em',
            }}
          >
            {hh}:{mm}
          </span>
          <span
            style={{
              fontSize: 'clamp(14px, 1.05vw, 19px)',
              fontWeight: 400,
              color: 'rgba(var(--mh-accent-rgb), 0.84)',
              marginLeft: 2,
              letterSpacing: '0.04em',
            }}
          >
            :{ss}
          </span>
        </div>
        <span className="mh-sr-only" data-testid="home-local-date">
          {dateStr} · {periodLabel}
        </span>
      </div>
    );
  }

  if (variant === 'weather') {
    const curCityKey = weather ? `${weather.city}::${weather.region || ''}::${weather.lat ?? ''},${weather.lon ?? ''}` : '';
    const forecastDays =
      weather?.dailyForecast && weather.dailyForecast.length > 0
        ? weather.dailyForecast
        : fallbackCityKey === curCityKey
          ? fallbackForecast
          : [];
    const weekMin =
      forecastDays.length > 0 ? Math.min(...forecastDays.map((d) => d.tempMinC)) : (weather?.tempMinC ?? 0);
    const weekMax =
      forecastDays.length > 0 ? Math.max(...forecastDays.map((d) => d.tempMaxC)) : (weather?.tempMaxC ?? 10);
    const weekSpan = Math.max(1, weekMax - weekMin);

    return (
      <div
        ref={weatherRootRef}
        data-testid="home-local-weather"
        style={{
          position: 'relative',
          display: 'inline-flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <div
          className="mh-home-weather-pill"
          title={weatherTooltip}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 'clamp(7px, 0.65vw, 11px)',
            padding: 'clamp(7px, 0.55vw, 10px) clamp(14px, 1.25vw, 22px)',
            borderRadius: 999,
            background: 'rgba(10, 9, 13, 0.36)',
            backdropFilter: 'blur(14px)',
            WebkitBackdropFilter: 'blur(14px)',
            border: forecastOpen
              ? '1px solid rgba(var(--mh-accent-rgb), 0.48)'
              : '1px solid rgba(255, 255, 255, 0.11)',
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
            color: 'rgba(255, 252, 244, 0.94)',
            textShadow: '0 2px 14px rgba(0, 0, 0, 0.68)',
            transition: 'border-color 180ms ease, background 180ms ease',
          }}
        >
          {weather ? (
            <>
              <button
                type="button"
                data-testid="home-weather-forecast-toggle"
                onClick={() => {
                  setEditingCity(false);
                  setForecastOpen((v) => !v);
                }}
                title={forecastOpen ? '收起近几日天气预报' : '点击查看近几日天气预报'}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 'clamp(7px, 0.6vw, 10px)',
                  padding: 0,
                  border: 'none',
                  background: 'transparent',
                  color: 'inherit',
                  cursor: 'pointer',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  {renderWeatherIcon(weather.icon, 20)}
                </span>
                <span style={{ fontSize: 'clamp(15px, 1.12vw, 20px)', fontWeight: 500 }}>
                  {weather.city}
                </span>
                <span
                  data-testid="home-weather-temp"
                  style={{ fontSize: 'clamp(17px, 1.3vw, 23px)', fontWeight: 600, color: '#fffdf8' }}
                >
                  {weather.temperatureC}°
                </span>
                <span
                  data-testid="home-weather-condition"
                  style={{ fontSize: 'clamp(13.5px, 0.98vw, 18px)', color: 'rgba(240, 230, 210, 0.88)' }}
                >
                  {weather.conditionText}
                </span>
                <ChevronDown
                  size={15}
                  style={{
                    color: 'var(--mh-accent-soft)',
                    opacity: 0.85,
                    transform: forecastOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 200ms ease',
                  }}
                />
              </button>
              <button
                type="button"
                data-testid="home-weather-refresh-btn"
                title="刷新本地天气"
                aria-label="刷新本地天气"
                disabled={loading}
                onClick={(e) => {
                  e.stopPropagation();
                  void loadWeather(savedCity, true, validSavedLoc);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 3,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--mh-mist)',
                  cursor: loading ? 'default' : 'pointer',
                  opacity: 0.76,
                }}
              >
                <RefreshCw size={13} className={loading ? 'mh-spin' : undefined} />
              </button>
            </>
          ) : (
            <>
              <CloudSun size={18} color="var(--mh-accent)" />
              <button
                type="button"
                data-testid="home-weather-city-btn"
                onClick={openCityEditor}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: 0,
                  border: 'none',
                  background: 'transparent',
                  color: 'rgba(248, 242, 230, 0.88)',
                  fontSize: 'clamp(14px, 1.05vw, 18px)',
                  cursor: 'pointer',
                }}
              >
                <span>
                  {loading
                    ? '定位天气…'
                    : !hasPinnedTarget && !weatherLocationEnabled
                      ? '设置天气城市'
                      : failed
                        ? '设置城市'
                        : '本地天气'}
                </span>
              </button>
              {(hasPinnedTarget || weatherLocationEnabled) && (
                <button
                  type="button"
                  data-testid="home-weather-refresh-btn"
                  aria-label="刷新本地天气"
                  disabled={loading}
                  onClick={() => void loadWeather(savedCity, true, validSavedLoc)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    padding: 3,
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--mh-mist)',
                    cursor: loading ? 'default' : 'pointer',
                  }}
                >
                  <RefreshCw size={13} className={loading ? 'mh-spin' : undefined} />
                </button>
              )}
            </>
          )}
        </div>

        {/* Collapsible Multi-Day Weather Forecast Popover (Collapsed by default!) */}
        {forecast.shouldRender && weather && (
          <div
            data-testid="home-weather-forecast-panel"
            className={`mh-weather-forecast-popover mh-pop-in${forecast.isExiting ? ' is-exiting' : ''}`}
            style={{
              position: 'absolute',
              top: 'calc(100% + 10px)',
              right: 0,
              zIndex: 55,
              width: 'clamp(296px, 23vw, 368px)',
              padding: '14px 16px',
              borderRadius: 18,
              background: 'rgba(13, 12, 17, 0.90)',
              backdropFilter: 'blur(20px)',
              WebkitBackdropFilter: 'blur(20px)',
              border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
              boxShadow: '0 20px 52px rgba(0, 0, 0, 0.58), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
              color: '#fffdf8',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <MapPin size={13} color="var(--mh-accent)" />
                <span
                  data-testid="home-weather-forecast-location"
                  style={{ fontSize: 13.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {weatherFullLabel}
                </span>
              </div>
              <button
                type="button"
                data-testid="home-weather-city-btn"
                className="mh-btn mh-btn-ghost"
                style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, color: 'var(--mh-accent-soft)', flexShrink: 0 }}
                onClick={openCityEditor}
              >
                切换城市
              </button>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '7px 10px',
                borderRadius: 12,
                background: 'rgba(255, 255, 255, 0.045)',
                fontSize: 11.5,
                color: 'var(--mh-mist)',
              }}
            >
              <span>体感 {weather.apparentTempC}°</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <Droplets size={11} color="#9fd4ff" /> 湿度 {weather.humidity}%
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <Wind size={11} color="var(--mh-accent-soft)" /> {weather.windKmh} km/h
              </span>
            </div>

            <div style={{ borderTop: '1px solid rgba(255, 255, 255, 0.08)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 11, color: 'var(--mh-mist)', letterSpacing: 0.4 }}>
                近 {Math.max(1, forecastDays.length)} 日天气预报
              </div>
              {forecastDays.length > 0 ? (
                forecastDays.map((day, idx) => {
                  const leftPct = ((day.tempMinC - weekMin) / weekSpan) * 100;
                  const widthPct = Math.max(12, ((day.tempMaxC - day.tempMinC) / weekSpan) * 100);
                  return (
                    <div
                      key={day.date || idx}
                      data-testid={`home-weather-forecast-day-${idx}`}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '52px 24px 1fr 52px 62px',
                        alignItems: 'center',
                        gap: 6,
                        padding: '5px 6px',
                        borderRadius: 10,
                        background: idx === 0 ? 'rgba(var(--mh-accent-rgb), 0.11)' : 'rgba(255, 255, 255, 0.025)',
                        fontSize: 12,
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
                        <span style={{ fontWeight: idx === 0 ? 600 : 400, color: idx === 0 ? 'var(--mh-accent-soft)' : '#fffdf8' }}>
                          {day.dayLabel}
                        </span>
                        <span style={{ fontSize: 9.5, color: 'var(--mh-mist)' }}>{day.date.slice(5)}</span>
                      </div>
                      <span style={{ display: 'inline-flex', justifyContent: 'center' }}>
                        {renderWeatherIcon(day.icon, 16)}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                        <span style={{ fontSize: 11.5, color: 'rgba(242, 236, 224, 0.88)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {day.conditionText}
                        </span>
                        {typeof day.precipitationProbabilityMax === 'number' && day.precipitationProbabilityMax >= 15 && (
                          <span style={{ fontSize: 10, color: '#8bc8ff', flexShrink: 0 }}>
                            {day.precipitationProbabilityMax}%
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          position: 'relative',
                          height: 4,
                          borderRadius: 99,
                          background: 'rgba(255, 255, 255, 0.10)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            position: 'absolute',
                            top: 0,
                            bottom: 0,
                            left: `${Math.max(0, Math.min(88, leftPct))}%`,
                            width: `${Math.min(100 - Math.max(0, leftPct), widthPct)}%`,
                            borderRadius: 99,
                            background: 'linear-gradient(90deg, #8bc8ff, var(--mh-accent))',
                          }}
                        />
                      </div>
                      <span style={{ textAlign: 'right', fontSize: 11.5, color: 'rgba(248, 242, 232, 0.92)' }}>
                        <span style={{ color: 'var(--mh-mist)' }}>{day.tempMinC}°</span>
                        <span style={{ opacity: 0.4, margin: '0 2px' }}>/</span>
                        <span style={{ fontWeight: 600 }}>{day.tempMaxC}°</span>
                      </span>
                    </div>
                  );
                })
              ) : (
                <div style={{ fontSize: 11.5, color: 'var(--mh-mist)', padding: '6px 2px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span>{loadingForecast ? '正在获取近几日天气预报…' : `今日 ${weather.tempMinC}° / ${weather.tempMaxC}°`}</span>
                  {!loadingForecast && (
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999 }}
                      onClick={() => void loadWeather(savedCity, true, validSavedLoc)}
                    >
                      刷新预报
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {cityEditor.shouldRender && renderCityEditorPopover(false)}
      </div>
    );
  }

  if (variant === 'inline') {
    return (
      <div
        ref={weatherRootRef}
        data-testid="home-time-weather-widget"
        style={{
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <span
          data-testid="home-local-clock"
          title={`${dateStr} · ${periodLabel}`}
          style={{
            display: 'inline-flex',
            alignItems: 'baseline',
            color: 'rgba(255, 252, 244, 0.92)',
            fontSize: 'clamp(13px, 0.94vw, 17px)',
            fontWeight: 500,
            letterSpacing: 0.6,
          }}
        >
          <span>{hh}:{mm}</span>
          <span style={{ fontSize: 'clamp(11px, 0.78vw, 14px)', color: 'rgba(var(--mh-accent-rgb), 0.72)', marginLeft: 1 }}>:{ss}</span>
        </span>
        <span className="mh-sr-only" data-testid="home-local-date">
          {dateStr} · {periodLabel}
        </span>

        <span style={{ opacity: 0.36 }}>·</span>

        <div
          data-testid="home-local-weather"
          title={weatherTooltip}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            fontSize: 'clamp(13px, 0.92vw, 17px)',
            color: 'rgba(248, 242, 230, 0.88)',
          }}
        >
          {weather ? (
            <>
              <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                {renderWeatherIcon(weather.icon)}
              </span>
              <button
                type="button"
                data-testid="home-weather-city-btn"
                title={`${weatherFullLabel} · 点击切换天气城市`}
                onClick={openCityEditor}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 2,
                  padding: 0,
                  border: 'none',
                  background: 'transparent',
                  color: 'rgba(255, 252, 244, 0.92)',
                  fontSize: 'clamp(13px, 0.92vw, 17px)',
                  cursor: 'pointer',
                }}
              >
                <span>{weather.city}</span>
              </button>
              <span data-testid="home-weather-temp" style={{ fontWeight: 500 }}>
                {weather.temperatureC}°
              </span>
              <span data-testid="home-weather-condition" style={{ color: 'rgba(236, 224, 200, 0.84)', fontSize: 'clamp(12.5px, 0.88vw, 16px)' }}>
                {weather.conditionText}
              </span>
              <button
                type="button"
                data-testid="home-weather-refresh-btn"
                title="刷新本地天气"
                aria-label="刷新本地天气"
                disabled={loading}
                onClick={() => void loadWeather(savedCity, true, validSavedLoc)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 2,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--mh-mist)',
                  cursor: loading ? 'default' : 'pointer',
                  opacity: 0.62,
                }}
              >
                <RefreshCw size={11} className={loading ? 'mh-spin' : undefined} />
              </button>
            </>
          ) : (
            <>
              <CloudSun size={13} color="var(--mh-accent)" />
              <button
                type="button"
                data-testid="home-weather-city-btn"
                onClick={openCityEditor}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  padding: 0,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--mh-mist)',
                  fontSize: 12.5,
                  cursor: 'pointer',
                }}
              >
                <span>{loading ? '定位天气…' : (!hasPinnedTarget && !weatherLocationEnabled) ? '设城市' : failed ? '设城市' : '本地天气'}</span>
              </button>
              {(hasPinnedTarget || weatherLocationEnabled) && (
                <button
                  type="button"
                  data-testid="home-weather-refresh-btn"
                  aria-label="刷新本地天气"
                  disabled={loading}
                  onClick={() => void loadWeather(savedCity, true, validSavedLoc)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    padding: 2,
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--mh-mist)',
                    cursor: loading ? 'default' : 'pointer',
                  }}
                >
                  <RefreshCw size={11} className={loading ? 'mh-spin' : undefined} />
                </button>
              )}
            </>
          )}
        </div>

        {cityEditor.shouldRender && renderCityEditorPopover(false)}
      </div>
    );
  }

  return (
    <div
      ref={weatherRootRef}
      data-testid="home-time-weather-widget"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        textAlign: 'right',
      }}
    >
      <div
        data-testid="home-local-clock"
        style={{
          display: 'inline-flex',
          alignItems: 'baseline',
          fontVariantNumeric: 'tabular-nums',
          lineHeight: 1.04,
          textShadow: '0 4px 24px rgba(0, 0, 0, 0.55)',
        }}
      >
        <span
          style={{
            fontSize: 44,
            fontWeight: 200,
            letterSpacing: 2,
            color: '#fffdf8',
          }}
        >
          {hh}:{mm}
        </span>
        <span
          style={{
            fontSize: 16,
            fontWeight: 300,
            letterSpacing: 1,
            color: 'var(--mh-accent)',
            marginLeft: 4,
            opacity: 0.9,
          }}
        >
          :{ss}
        </span>
      </div>

      <div
        data-testid="home-local-date"
        style={{
          fontSize: 12,
          color: 'var(--mh-mist)',
          marginTop: 4,
          letterSpacing: 0.4,
          textShadow: '0 2px 12px rgba(0, 0, 0, 0.6)',
        }}
      >
        {dateStr} · {periodLabel}
      </div>

      <div
        data-testid="home-local-weather"
        title={weatherTooltip}
        style={{
          marginTop: 11,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 7,
          padding: '5px 12px',
          borderRadius: 999,
          background: 'rgba(12, 10, 8, 0.22)',
          backdropFilter: 'blur(var(--mh-glass-blur))',
          WebkitBackdropFilter: 'blur(var(--mh-glass-blur))',
          border: '1px solid rgba(var(--mh-accent-rgb), 0.26)',
          boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 6px 20px rgba(0, 0, 0, 0.18)',
          fontSize: 12,
          color: '#fffdf8',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {weather ? (
          <>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              {renderWeatherIcon(weather.icon)}
            </span>
            <span data-testid="home-weather-temp" style={{ fontWeight: 600, letterSpacing: 0.2 }}>
              {weather.temperatureC}°
            </span>
            <span data-testid="home-weather-condition" style={{ color: 'var(--mh-accent-soft)', fontSize: 11.5 }}>
              {weather.conditionText}
            </span>
            <span style={{ opacity: 0.32 }}>·</span>
            <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
              {weather.tempMinC}°/{weather.tempMaxC}°
            </span>
            <span style={{ opacity: 0.32 }}>·</span>
            <button
              type="button"
              data-testid="home-weather-city-btn"
              title={`${weatherFullLabel} · 点击切换天气城市`}
              onClick={openCityEditor}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                padding: '0 2px',
                border: 'none',
                background: 'transparent',
                color: '#fffdf8',
                fontSize: 11.5,
                cursor: 'pointer',
              }}
            >
              <MapPin size={11} color="var(--mh-accent)" />
              <span>{weather.city}</span>
            </button>
            <button
              type="button"
              data-testid="home-weather-refresh-btn"
              title="刷新本地天气"
              aria-label="刷新本地天气"
              disabled={loading}
              onClick={() => void loadWeather(savedCity, true, validSavedLoc)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 2,
                border: 'none',
                background: 'transparent',
                color: 'var(--mh-mist)',
                cursor: loading ? 'default' : 'pointer',
                opacity: 0.78,
              }}
            >
              <RefreshCw size={11} className={loading ? 'mh-spin' : undefined} />
            </button>
          </>
        ) : (
          <>
            <CloudSun size={13} color="var(--mh-accent)" />
            <span style={{ fontSize: 11.5, color: 'var(--mh-mist)' }}>
              {loading ? '定位本地天气…' : (!hasPinnedTarget && !weatherLocationEnabled) ? '天气未开启' : failed ? '暂未获取天气' : '本地天气'}
            </span>
            <button
              type="button"
              data-testid="home-weather-city-btn"
              onClick={openCityEditor}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 2,
                padding: '0 4px',
                border: 'none',
                background: 'transparent',
                color: 'var(--mh-accent-soft)',
                fontSize: 11,
                cursor: 'pointer',
              }}
            >
              <MapPin size={10} /> 设城市
            </button>
            {(hasPinnedTarget || weatherLocationEnabled) && (
              <button
                type="button"
                data-testid="home-weather-refresh-btn"
                aria-label="刷新本地天气"
                disabled={loading}
                onClick={() => void loadWeather(savedCity, true, validSavedLoc)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: 2,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--mh-mist)',
                  cursor: loading ? 'default' : 'pointer',
                }}
              >
                <RefreshCw size={11} className={loading ? 'mh-spin' : undefined} />
              </button>
            )}
          </>
        )}
      </div>

      {cityEditor.shouldRender && renderCityEditorPopover(true)}
    </div>
  );
};
