// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useState } from 'react';
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  MapPin,
  Moon,
  RefreshCw,
  Sun,
  X,
} from 'lucide-react';
import type { LocalWeatherInfo, WeatherIconKind } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';

function getDayPeriodLabel(hour: number): string {
  if (hour < 5) return '深夜';
  if (hour < 8) return '清晨';
  if (hour < 12) return '上午';
  if (hour < 14) return '正午';
  if (hour < 18) return '午后';
  if (hour < 21) return '傍晚';
  return '夜晚';
}

function renderWeatherIcon(kind: WeatherIconKind): React.ReactNode {
  switch (kind) {
    case 'sun':
      return <Sun size={14} color="#ffd982" />;
    case 'moon':
      return <Moon size={13} color="#dbe8ff" />;
    case 'partly_cloudy':
      return <CloudSun size={14} color="#f6d88b" />;
    case 'cloudy':
      return <Cloud size={14} color="#e9eef6" />;
    case 'fog':
      return <CloudFog size={14} color="#d8dfec" />;
    case 'drizzle':
      return <CloudDrizzle size={14} color="#9fd4ff" />;
    case 'rain':
      return <CloudRain size={14} color="#8bc8ff" />;
    case 'storm':
      return <CloudLightning size={14} color="#ffd166" />;
    case 'snow':
      return <CloudSnow size={14} color="#e4f4ff" />;
    default:
      return <CloudSun size={14} color="#f6d88b" />;
  }
}

export const LocalTimeWeatherWidget: React.FC<{ variant?: 'stacked' | 'inline' }> = ({ variant = 'stacked' }) => {
  const savedCity = usePlayerStore((s) => s.settings.desktop.weatherCity ?? '');
  const weatherLocationEnabled = usePlayerStore((s) => Boolean(s.settings.desktop.weatherLocationEnabled));
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const setLocalWeather = usePlayerStore((s) => s.setLocalWeather);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [now, setNow] = useState(() => new Date());
  const [weather, setWeather] = useState<LocalWeatherInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [failed, setFailed] = useState<boolean>(false);
  const [editingCity, setEditingCity] = useState<boolean>(false);
  const [cityDraft, setCityDraft] = useState<string>('');

  // Live 1-second local clock
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const loadWeather = useCallback(async (cityOverride: string, forceRefresh = false) => {
    const api = window.meloharbor;
    if (!api?.getLocalWeather) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setFailed(false);
    try {
      const result = await api.getLocalWeather(cityOverride || undefined, forceRefresh);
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
  }, [setLocalWeather]);

  useEffect(() => {
    if (!savedCity.trim() && !weatherLocationEnabled) {
      setWeather(null);
      setLocalWeather(null);
      setLoading(false);
      setFailed(false);
      return;
    }
    void loadWeather(savedCity, false);
    const interval = setInterval(() => {
      void loadWeather(savedCity, true);
    }, 20 * 60 * 1000);
    return () => clearInterval(interval);
  }, [savedCity, weatherLocationEnabled, loadWeather, setLocalWeather]);

  const handleSaveCity = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = cityDraft.trim();
    const api = window.meloharbor;
    if (!api?.getLocalWeather) return;

    if (!target && !weatherLocationEnabled) {
      await updateDesktopSettings({ weatherCity: '', weatherLocationEnabled: true });
    }

    setLoading(true);
    try {
      const result = await api.getLocalWeather(target || undefined, true);
      if (!result) {
        pushToast(target ? `未找到城市「${target}」，请检查名称` : '自动定位失败，请手动输入城市', 'warn');
        setLoading(false);
        return;
      }
      await updateDesktopSettings({ weatherCity: target });
      setWeather(result);
      setLocalWeather(result);
      setFailed(false);
      setEditingCity(false);
      pushToast(target ? `天气城市已切换为 ${result.city}` : `已开启自动定位：${result.city}`, 'success');
    } catch {
      pushToast('天气服务暂时不可用，请稍后重试', 'warn');
    } finally {
      setLoading(false);
    }
  };

  const handleResetAutoCity = async () => {
    setCityDraft('');
    setEditingCity(false);
    await updateDesktopSettings({ weatherCity: '', weatherLocationEnabled: true });
    await loadWeather('', true);
  };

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

  const weatherTooltip = weather
    ? `${weather.region ? `${weather.region} ` : ''}${weather.city} · ${weather.conditionText} ${weather.temperatureC}°C · 体感 ${weather.apparentTempC}°C · 湿度 ${weather.humidity}% · 风速 ${weather.windKmh} km/h`
    : '本地实时天气';

  if (variant === 'inline') {
    return (
      <div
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
                title={weather.region ? `${weather.region} · 点击切换天气城市` : '点击切换天气城市'}
                onClick={() => {
                  setCityDraft(savedCity || weather.city);
                  setEditingCity((v) => !v);
                }}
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
                onClick={() => void loadWeather(savedCity, true)}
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
                onClick={() => {
                  setCityDraft(savedCity);
                  setEditingCity((v) => !v);
                }}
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
                <span>{loading ? '定位天气…' : (!savedCity.trim() && !weatherLocationEnabled) ? '设城市' : failed ? '设城市' : '本地天气'}</span>
              </button>
              {(savedCity.trim() || weatherLocationEnabled) && (
                <button
                  type="button"
                  data-testid="home-weather-refresh-btn"
                  aria-label="刷新本地天气"
                  disabled={loading}
                  onClick={() => void loadWeather(savedCity, true)}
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

        {editingCity && (
          <form
            onSubmit={(e) => void handleSaveCity(e)}
            style={{
              position: 'absolute',
              top: 'calc(100% + 8px)',
              right: 0,
              zIndex: 40,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '5px 8px 5px 12px',
              borderRadius: 999,
              background: 'rgba(12, 10, 8, 0.86)',
              backdropFilter: 'blur(14px)',
              WebkitBackdropFilter: 'blur(14px)',
              border: '1px solid rgba(var(--mh-accent-rgb), 0.48)',
              boxShadow: '0 12px 32px rgba(0, 0, 0, 0.5)',
            }}
          >
            <input
              data-testid="home-weather-city-input"
              type="text"
              value={cityDraft}
              autoFocus
              onChange={(e) => setCityDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setEditingCity(false);
              }}
              placeholder="城市名，如 青岛 / 北京"
              style={{
                width: 132,
                border: 'none',
                background: 'transparent',
                color: '#fffdf8',
                fontSize: 11.5,
                outline: 'none',
              }}
            />
            <button
              type="submit"
              className="mh-btn mh-btn-gold"
              style={{ padding: '3px 10px', fontSize: 11, borderRadius: 999 }}
              disabled={loading}
            >
              确定
            </button>
            {(savedCity || !weatherLocationEnabled) && (
              <button
                type="button"
                onClick={() => void handleResetAutoCity()}
                style={{
                  padding: '2px 6px',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--mh-accent-soft)',
                  fontSize: 10.5,
                  cursor: 'pointer',
                }}
                title="授权并自动定位当前城市"
              >
                自动定位
              </button>
            )}
            <button
              type="button"
              aria-label="取消"
              onClick={() => setEditingCity(false)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 2,
                border: 'none',
                background: 'transparent',
                color: 'var(--mh-mist)',
                cursor: 'pointer',
              }}
            >
              <X size={12} />
            </button>
          </form>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="home-time-weather-widget"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        textAlign: 'right',
      }}
    >
      {/* Weightless Floating Local Clock — matches top-left airy hero typography with zero boxy container */}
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

      {/* Crisp Floating Date + Time Period Line */}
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

      {/* Ultra-slim Translucent Weather Capsule — seamlessly matches the Listening Summary pill right below */}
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
              title={weather.region ? `${weather.region} · 点击切换天气城市` : '点击切换天气城市'}
              onClick={() => {
                setCityDraft(savedCity || weather.city);
                setEditingCity((v) => !v);
              }}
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
              onClick={() => void loadWeather(savedCity, true)}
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
              {loading ? '定位本地天气…' : (!savedCity.trim() && !weatherLocationEnabled) ? '天气未开启' : failed ? '暂未获取天气' : '本地天气'}
            </span>
            <button
              type="button"
              data-testid="home-weather-city-btn"
              onClick={() => {
                setCityDraft(savedCity);
                setEditingCity((v) => !v);
              }}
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
            {(savedCity.trim() || weatherLocationEnabled) && (
              <button
                type="button"
                data-testid="home-weather-refresh-btn"
                aria-label="刷新本地天气"
                disabled={loading}
                onClick={() => void loadWeather(savedCity, true)}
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

      {/* Sleek Floating City Picker Capsule (only expands when user clicks the city name) */}
      {editingCity && (
        <form
          onSubmit={(e) => void handleSaveCity(e)}
          style={{
            marginTop: 7,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '5px 8px 5px 12px',
            borderRadius: 999,
            background: 'rgba(12, 10, 8, 0.56)',
            backdropFilter: 'blur(10px)',
            WebkitBackdropFilter: 'blur(10px)',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.42)',
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.36)',
          }}
        >
          <input
            data-testid="home-weather-city-input"
            type="text"
            value={cityDraft}
            autoFocus
            onChange={(e) => setCityDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditingCity(false);
            }}
            placeholder="城市名，如 青岛 / 北京"
            style={{
              width: 132,
              border: 'none',
              background: 'transparent',
              color: '#fffdf8',
              fontSize: 11.5,
              outline: 'none',
            }}
          />
          <button
            type="submit"
            className="mh-btn mh-btn-gold"
            style={{ padding: '3px 10px', fontSize: 11, borderRadius: 999 }}
            disabled={loading}
          >
            确定
          </button>
          {(savedCity || !weatherLocationEnabled) && (
            <button
              type="button"
              onClick={() => void handleResetAutoCity()}
              style={{
                padding: '2px 6px',
                border: 'none',
                background: 'transparent',
                color: 'var(--mh-accent-soft)',
                fontSize: 10.5,
                cursor: 'pointer',
              }}
              title="授权并自动定位当前城市"
            >
              自动定位
            </button>
          )}
          <button
            type="button"
            aria-label="取消"
            onClick={() => setEditingCity(false)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 2,
              border: 'none',
              background: 'transparent',
              color: 'var(--mh-mist)',
              cursor: 'pointer',
            }}
          >
            <X size={12} />
          </button>
        </form>
      )}
    </div>
  );
};
