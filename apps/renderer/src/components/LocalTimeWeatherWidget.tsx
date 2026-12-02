import React, { useCallback, useEffect, useState } from 'react';
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  MapPin,
  Moon,
  RefreshCw,
  Sun,
  Wind,
  X,
} from 'lucide-react';
import type { LocalWeatherInfo, WeatherIconKind } from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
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
      return <Sun size={22} color="#ffd982" />;
    case 'moon':
      return <Moon size={20} color="#dbe8ff" />;
    case 'partly_cloudy':
      return <CloudSun size={22} color="#f6d88b" />;
    case 'cloudy':
      return <Cloud size={21} color="#e7ebf4" />;
    case 'fog':
      return <CloudFog size={21} color="#d6dce8" />;
    case 'drizzle':
      return <CloudDrizzle size={21} color="#9fd4ff" />;
    case 'rain':
      return <CloudRain size={21} color="#8bc8ff" />;
    case 'storm':
      return <CloudLightning size={21} color="#ffd166" />;
    case 'snow':
      return <CloudSnow size={21} color="#e4f4ff" />;
    default:
      return <CloudSun size={22} color="#f6d88b" />;
  }
}

export const LocalTimeWeatherWidget: React.FC = () => {
  const savedCity = usePlayerStore((s) => s.settings.desktop.weatherCity ?? '');
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [now, setNow] = useState(() => new Date());
  const [weather, setWeather] = useState<LocalWeatherInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [failed, setFailed] = useState<boolean>(false);
  const [editingCity, setEditingCity] = useState<boolean>(false);
  const [cityDraft, setCityDraft] = useState<string>('');

  // Live 1-second local clock
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const loadWeather = useCallback(
    async (cityOverride: string, forceRefresh = false) => {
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
    []
  );

  // Fetch on mount, whenever pinned city changes, and auto-refresh every 20 minutes
  useEffect(() => {
    void loadWeather(savedCity, false);
    const interval = setInterval(() => {
      void loadWeather(savedCity, true);
    }, 20 * 60 * 1000);
    return () => clearInterval(interval);
  }, [savedCity, loadWeather]);

  const handleSaveCity = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = cityDraft.trim();
    const api = window.meloharbor;
    if (!api?.getLocalWeather) return;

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
      setFailed(false);
      setEditingCity(false);
      pushToast(target ? `天气城市已切换为 ${result.city}` : `已恢复自动定位：${result.city}`, 'success');
    } catch {
      pushToast('天气服务暂时不可用，请稍后重试', 'warn');
    } finally {
      setLoading(false);
    }
  };

  const handleResetAutoCity = async () => {
    setCityDraft('');
    setEditingCity(false);
    await updateDesktopSettings({ weatherCity: '' });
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

  return (
    <MeloGlass
      data-testid="home-time-weather-widget"
      style={{
        width: 308,
        padding: '14px 18px',
        borderRadius: 22,
        textAlign: 'left',
      }}
    >
      {/* Top Section: Real-time Local Clock & Date */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
        <div
          data-testid="home-local-clock"
          style={{
            display: 'inline-flex',
            alignItems: 'baseline',
            fontVariantNumeric: 'tabular-nums',
            lineHeight: 1.05,
            textShadow: '0 4px 20px rgba(0, 0, 0, 0.48)',
          }}
        >
          <span
            style={{
              fontSize: 38,
              fontWeight: 200,
              letterSpacing: 1.6,
              color: '#fffdf8',
            }}
          >
            {hh}:{mm}
          </span>
          <span
            style={{
              fontSize: 16,
              fontWeight: 300,
              letterSpacing: 0.8,
              color: 'var(--mh-accent)',
              marginLeft: 4,
              opacity: 0.92,
            }}
          >
            :{ss}
          </span>
        </div>

        <span
          style={{
            fontSize: 11,
            fontWeight: 500,
            padding: '3px 9px',
            borderRadius: 999,
            background: 'rgba(var(--mh-accent-rgb), 0.14)',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
            color: 'var(--mh-accent-soft)',
            letterSpacing: 0.8,
            flexShrink: 0,
          }}
        >
          {periodLabel}
        </span>
      </div>

      <div
        data-testid="home-local-date"
        style={{
          fontSize: 11.5,
          color: 'var(--mh-mist)',
          marginTop: 5,
          letterSpacing: 0.3,
          textShadow: '0 1px 8px rgba(0, 0, 0, 0.5)',
        }}
      >
        {dateStr}
      </div>

      {/* Hairline Prismatic Divider */}
      <div
        style={{
          height: 1,
          margin: '11px 0 10px',
          background:
            'linear-gradient(90deg, rgba(255, 255, 255, 0.22), rgba(var(--mh-accent-rgb), 0.24), transparent)',
        }}
      />

      {/* Bottom Section: Real-time Local Weather */}
      <div data-testid="home-local-weather">
        {weather ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    filter: 'drop-shadow(0 2px 8px rgba(0, 0, 0, 0.35))',
                  }}
                >
                  {renderWeatherIcon(weather.icon)}
                </span>
                <span
                  data-testid="home-weather-temp"
                  style={{
                    fontSize: 24,
                    fontWeight: 500,
                    fontVariantNumeric: 'tabular-nums',
                    color: '#fffdf8',
                    lineHeight: 1,
                    textShadow: '0 2px 12px rgba(0, 0, 0, 0.48)',
                  }}
                >
                  {weather.temperatureC}°
                </span>
                <span
                  data-testid="home-weather-condition"
                  style={{
                    fontSize: 13,
                    fontWeight: 500,
                    color: 'var(--mh-accent-soft)',
                    textShadow: '0 1px 10px rgba(0, 0, 0, 0.5)',
                  }}
                >
                  {weather.conditionText}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  data-testid="home-weather-city-btn"
                  title={
                    weather.region
                      ? `${weather.region} · 点击切换天气城市`
                      : '点击切换天气城市'
                  }
                  onClick={() => {
                    setCityDraft(savedCity || weather.city);
                    setEditingCity((v) => !v);
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '3px 8px',
                    borderRadius: 999,
                    border: '1px solid rgba(255, 255, 255, 0.16)',
                    background: 'rgba(255, 255, 255, 0.06)',
                    color: '#fffdf8',
                    fontSize: 11.5,
                    cursor: 'pointer',
                    maxWidth: 102,
                    transition: 'border-color 180ms ease, background 180ms ease',
                  }}
                >
                  <MapPin size={11} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {weather.city}
                  </span>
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
                    width: 24,
                    height: 24,
                    borderRadius: 999,
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    background: 'rgba(255, 255, 255, 0.04)',
                    color: 'var(--mh-mist)',
                    cursor: loading ? 'default' : 'pointer',
                  }}
                >
                  <RefreshCw size={11} className={loading ? 'mh-spin' : undefined} />
                </button>
              </div>
            </div>

            {/* Secondary Weather Metrics Row */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                marginTop: 7,
                fontSize: 11,
                color: 'var(--mh-mist)',
                fontVariantNumeric: 'tabular-nums',
                textShadow: '0 1px 8px rgba(0, 0, 0, 0.5)',
              }}
            >
              <span>
                {weather.tempMinC}° / {weather.tempMaxC}°
              </span>
              <span style={{ opacity: 0.4 }}>·</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <Droplets size={11} color="#9fd4ff" />
                {weather.humidity}%
              </span>
              <span style={{ opacity: 0.4 }}>·</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <Wind size={11} color="var(--mh-accent-soft)" />
                {weather.windKmh} km/h
              </span>
            </div>
          </>
        ) : (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: 12,
              color: 'var(--mh-mist)',
              padding: '2px 0',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <CloudSun size={15} color="var(--mh-accent)" />
              {loading ? '正在定位本地天气…' : failed ? '暂未获取天气' : '本地天气'}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ padding: '2px 8px', fontSize: 11 }}
                onClick={() => {
                  setCityDraft(savedCity);
                  setEditingCity((v) => !v);
                }}
              >
                <MapPin size={11} color="var(--mh-accent)" /> 设城市
              </button>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ padding: '2px 6px', fontSize: 11 }}
                disabled={loading}
                onClick={() => void loadWeather(savedCity, true)}
              >
                <RefreshCw size={11} className={loading ? 'mh-spin' : undefined} />
              </button>
            </div>
          </div>
        )}

        {/* Inline City Picker Drawer inside the Glass Widget */}
        {editingCity && (
          <form
            onSubmit={(e) => void handleSaveCity(e)}
            style={{
              marginTop: 10,
              paddingTop: 9,
              borderTop: '1px solid rgba(255, 255, 255, 0.12)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                data-testid="home-weather-city-input"
                type="text"
                value={cityDraft}
                autoFocus
                onChange={(e) => setCityDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setEditingCity(false);
                }}
                placeholder="输入城市名，如 青岛 / 北京"
                style={{
                  flex: 1,
                  minWidth: 0,
                  padding: '5px 10px',
                  borderRadius: 10,
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                  background: 'rgba(10, 9, 8, 0.42)',
                  color: '#fffdf8',
                  fontSize: 12,
                  outline: 'none',
                }}
              />
              <button
                type="submit"
                className="mh-btn mh-btn-gold"
                style={{ padding: '5px 11px', fontSize: 11.5, borderRadius: 10 }}
                disabled={loading}
              >
                确定
              </button>
              <button
                type="button"
                aria-label="取消"
                onClick={() => setEditingCity(false)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 24,
                  height: 24,
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--mh-mist)',
                  cursor: 'pointer',
                }}
              >
                <X size={13} />
              </button>
            </div>
            {savedCity && (
              <button
                type="button"
                onClick={() => void handleResetAutoCity()}
                style={{
                  alignSelf: 'flex-start',
                  padding: 0,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--mh-accent-soft)',
                  fontSize: 11,
                  cursor: 'pointer',
                  textDecoration: 'underline',
                  textUnderlineOffset: 3,
                }}
              >
                恢复自动定位当前城市
              </button>
            )}
          </form>
        )}
      </div>
    </MeloGlass>
  );
};
