// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { LocalWeatherInfo, WeatherIconKind } from '@meloharbor/shared';

interface WeatherCacheEntry {
  key: string;
  fetchedAt: number;
  info: LocalWeatherInfo;
}

let cachedWeather: WeatherCacheEntry | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000;

function mapWmoWeather(code: number, isDay: boolean): { text: string; icon: WeatherIconKind } {
  if (code === 0) return { text: isDay ? '晴' : '晴夜', icon: isDay ? 'sun' : 'moon' };
  if (code === 1 || code === 2) return { text: '多云', icon: 'partly_cloudy' };
  if (code === 3) return { text: '阴', icon: 'cloudy' };
  if (code === 45 || code === 48) return { text: '雾', icon: 'fog' };
  if (code >= 51 && code <= 57) return { text: '细雨', icon: 'drizzle' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { text: '雨', icon: 'rain' };
  if (code >= 71 && code <= 77 || code === 85 || code === 86) return { text: '雪', icon: 'snow' };
  if (code >= 95) return { text: '雷雨', icon: 'storm' };
  return { text: '晴', icon: isDay ? 'sun' : 'moon' };
}

async function fetchJsonTimeout<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Browser-safe real-time weather via CORS-friendly Open-Meteo (zero API key required).
 * Falls back cleanly to optional companion gateway `/api/weather` if configured.
 */
export async function fetchWebWeather(options?: {
  customCity?: string;
  forceRefresh?: boolean;
  gatewayBaseUrl?: string | null;
}): Promise<LocalWeatherInfo | null> {
  const cityQuery = (options?.customCity ?? '').trim();
  const cacheKey = `${cityQuery.toLowerCase()}|${options?.gatewayBaseUrl ?? ''}`;

  if (
    !options?.forceRefresh &&
    cachedWeather &&
    cachedWeather.key === cacheKey &&
    Date.now() - cachedWeather.fetchedAt < CACHE_TTL_MS
  ) {
    return cachedWeather.info;
  }

  // Optional companion gateway first (supports domestic Tencent weather)
  if (options?.gatewayBaseUrl) {
    const gwUrl = `${options.gatewayBaseUrl.replace(/\/+$/, '')}/api/weather${cityQuery ? `?city=${encodeURIComponent(cityQuery)}` : ''}`;
    const gwData = await fetchJsonTimeout<LocalWeatherInfo>(gwUrl, 4500);
    if (gwData && typeof gwData.temperatureC === 'number') {
      cachedWeather = { key: cacheKey, fetchedAt: Date.now(), info: gwData };
      return gwData;
    }
  }

  let lat = 36.0671; // Default Qingdao coastal coordinates
  let lon = 120.3826;
  let city = '青岛';
  let region = '山东';
  let isCustomCity = false;

  if (cityQuery) {
    const geo = await fetchJsonTimeout<{
      results?: Array<{ name: string; admin1?: string; latitude: number; longitude: number }>;
    }>(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityQuery)}&count=1&language=zh&format=json`,
      5000
    );
    const hit = geo?.results?.[0];
    if (hit) {
      lat = hit.latitude;
      lon = hit.longitude;
      city = hit.name;
      region = hit.admin1 ?? '';
      isCustomCity = true;
    }
  } else if (typeof navigator !== 'undefined' && navigator.geolocation) {
    // Non-intrusive: only query geolocation if already granted (never pop an unexpected prompt on first boot!)
    try {
      const perm = await navigator.permissions?.query?.({ name: 'geolocation' as PermissionName });
      if (perm?.state === 'granted') {
        const pos = await new Promise<GeolocationPosition | null>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (p) => resolve(p),
            () => resolve(null),
            { timeout: 2500, maximumAge: 600_000 }
          );
        });
        if (pos) {
          lat = pos.coords.latitude;
          lon = pos.coords.longitude;
          city = '当前位置';
          region = '';
        }
      }
    } catch {
      // keep default coordinates
    }
  }

  const meteo = await fetchJsonTimeout<{
    current?: {
      temperature_2m?: number;
      apparent_temperature?: number;
      relative_humidity_2m?: number;
      wind_speed_10m?: number;
      weather_code?: number;
      is_day?: number;
    };
    daily?: {
      temperature_2m_min?: number[];
      temperature_2m_max?: number[];
    };
  }>(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day&daily=temperature_2m_min,temperature_2m_max&timezone=auto&forecast_days=1`,
    5500
  );

  if (!meteo?.current) {
    return cachedWeather?.info ?? null;
  }

  const c = meteo.current;
  const isDay = c.is_day !== 0;
  const code = Number(c.weather_code ?? 0);
  const mapped = mapWmoWeather(code, isDay);
  const temp = Math.round(Number(c.temperature_2m ?? 18));

  const info: LocalWeatherInfo = {
    city,
    region,
    temperatureC: temp,
    apparentTempC: Math.round(Number(c.apparent_temperature ?? temp)),
    tempMinC: Math.round(Number(meteo.daily?.temperature_2m_min?.[0] ?? temp - 3)),
    tempMaxC: Math.round(Number(meteo.daily?.temperature_2m_max?.[0] ?? temp + 3)),
    humidity: Math.round(Number(c.relative_humidity_2m ?? 55)),
    windKmh: Math.round(Number(c.wind_speed_10m ?? 10)),
    weatherCode: code,
    conditionText: mapped.text,
    icon: mapped.icon,
    isDay,
    updatedAt: Date.now(),
    isCustomCity,
    source: 'Open-Meteo',
  };

  cachedWeather = { key: cacheKey, fetchedAt: Date.now(), info };
  return info;
}
