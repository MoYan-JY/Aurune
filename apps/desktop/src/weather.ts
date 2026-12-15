// SPDX-License-Identifier: GPL-3.0-only

import {
  buildCitySearchVariants,
  enrichIpLocationWithZhHans,
  isValidSavedWeatherLocation,
  normalizeChinaMunicipalityPair,
  normalizeCountryDisplay,
  rankWeatherGeoCandidates,
  reverseGeocodeZhHans,
  searchOpenMeteoCandidates,
  toSimplifiedChinese,
  type DailyWeatherForecastItem,
  type LocalWeatherInfo,
  type OpenMeteoGeoRow,
  type SavedWeatherLocation,
  type WeatherGeoJsonFetcher,
  type WeatherIconKind,
  type WeatherLocationCandidate,
  type WeatherLocationSearchInput,
} from '@meloharbor/shared';

export { buildCitySearchVariants };
export type GeoCandidate = OpenMeteoGeoRow;

function formatForecastDayLabel(dateIso: string, idx: number): string {
  if (idx === 0) return '今天';
  if (idx === 1) return '明天';
  if (idx === 2) return '后天';
  const dt = new Date(`${dateIso}T12:00:00`);
  if (Number.isNaN(dt.getTime())) return dateIso.slice(5);
  const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return names[dt.getDay()] || dateIso.slice(5);
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const WEATHER_CACHE_PREFIX = 'v3:';
const WEATHER_CACHE_TTL_MS = 10 * 60 * 1000;
const weatherCache = new Map<string, { data: LocalWeatherInfo; expiresAt: number }>();

export function mapWmoWeatherCode(
  code: number,
  isDay: boolean
): { conditionText: string; icon: WeatherIconKind } {
  if (code === 0) return { conditionText: '晴', icon: isDay ? 'sun' : 'moon' };
  if (code === 1) return { conditionText: '晴间多云', icon: isDay ? 'partly_cloudy' : 'moon' };
  if (code === 2) return { conditionText: '多云', icon: 'partly_cloudy' };
  if (code === 3) return { conditionText: '阴', icon: 'cloudy' };
  if (code === 45 || code === 48) return { conditionText: '雾', icon: 'fog' };
  if (code >= 51 && code <= 57) return { conditionText: '毛毛雨', icon: 'drizzle' };
  if (code === 61 || code === 80) return { conditionText: '小雨', icon: 'rain' };
  if (code === 63 || code === 81) return { conditionText: '中雨', icon: 'rain' };
  if (code === 65 || code === 66 || code === 67 || code === 82) return { conditionText: '大雨', icon: 'rain' };
  if (code === 71 || code === 77 || code === 85) return { conditionText: '小雪', icon: 'snow' };
  if (code === 73) return { conditionText: '中雪', icon: 'snow' };
  if (code === 75 || code === 86) return { conditionText: '大雪', icon: 'snow' };
  if (code >= 95 && code <= 99) return { conditionText: '雷阵雨', icon: 'storm' };
  return { conditionText: '多云', icon: 'partly_cloudy' };
}

export function mapChineseConditionToIcon(text: string, isDay: boolean): WeatherIconKind {
  if (text.includes('雷')) return 'storm';
  if (text.includes('雪') || text.includes('冰雹') || text.includes('冻')) return 'snow';
  if (text.includes('毛毛雨') || text.includes('阵雨')) return 'drizzle';
  if (text.includes('雨')) return 'rain';
  if (text.includes('雾') || text.includes('霾') || text.includes('沙') || text.includes('尘')) return 'fog';
  if (text.includes('阴')) return 'cloudy';
  if (text.includes('多云')) return isDay ? 'partly_cloudy' : 'cloudy';
  if (text.includes('晴')) return isDay ? 'sun' : 'moon';
  return isDay ? 'partly_cloudy' : 'cloudy';
}

export function pickBestGeocodeCandidate(
  candidates: GeoCandidate[],
  rawQuery: string,
  hintProvince?: string,
  hintCountry?: string
): GeoCandidate | null {
  if (!candidates.length) return null;
  const ranked = rankWeatherGeoCandidates(
    candidates.map((row) => ({ zh: row })),
    { city: rawQuery, region: hintProvince, country: hintCountry }
  );
  const top = ranked[0];
  if (!top) return null;
  return (
    candidates.find((c) => c.id != null && String(c.id) === top.id) ??
    candidates.find(
      (c) => Math.abs(c.latitude - top.lat) < 0.001 && Math.abs(c.longitude - top.lon) < 0.001
    ) ??
    candidates[0] ??
    null
  );
}

async function fetchWithTimeout(
  fetchImpl: FetchFn,
  url: string,
  timeoutMs = 5000,
  extraHeaders?: Record<string, string>
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json, text/plain, */*',
        ...(extraHeaders ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function makeJsonFetcher(fetchImpl: FetchFn): WeatherGeoJsonFetcher {
  return async <T>(url: string, timeoutMs = 5000): Promise<T | null> => {
    try {
      const resp = await fetchWithTimeout(fetchImpl, url, timeoutMs);
      if (!resp.ok) return null;
      return (await resp.json()) as T;
    } catch {
      return null;
    }
  };
}

/**
 * Global & domestic structured weather location search (shared across Desktop IPC & tests).
 */
export async function searchLocalWeatherLocations(
  input: WeatherLocationSearchInput,
  customFetch?: FetchFn,
  limit = 8
): Promise<WeatherLocationCandidate[]> {
  const fetchImpl: FetchFn = customFetch ?? ((url, init) => fetch(url, init));
  const getJson = makeJsonFetcher(fetchImpl);
  return searchOpenMeteoCandidates(input, getJson, limit);
}

interface DetectedGeo {
  city: string;
  region: string;
  country: string;
  countryCode: string;
  lat: number;
  lon: number;
  source: string;
}

/**
 * Privacy-respecting public IP geolocation (only called when user explicitly enables `weatherLocationEnabled`).
 * Enriches coordinates into guaranteed Simplified Chinese via BigDataCloud `zh-Hans` + Open-Meteo `zh` proximity check.
 */
async function detectLocalGeo(fetchImpl: FetchFn): Promise<DetectedGeo | null> {
  const getJson = makeJsonFetcher(fetchImpl);
  try {
    const resp = await fetchWithTimeout(fetchImpl, 'https://ipwho.is/', 4500);
    if (resp.ok) {
      const data = (await resp.json()) as {
        success?: boolean;
        country_code?: string;
        city?: string;
        region?: string;
        country?: string;
        latitude?: number;
        longitude?: number;
      };
      if (data && data.success !== false && typeof data.latitude === 'number' && typeof data.longitude === 'number') {
        const zh = await reverseGeocodeZhHans(data.latitude, data.longitude, getJson);
        if (zh) {
          return {
            city: zh.city,
            region: zh.region,
            country: zh.country,
            countryCode: zh.countryCode || (data.country_code || '').toUpperCase(),
            lat: data.latitude,
            lon: data.longitude,
            source: 'open-meteo+ipwho',
          };
        }
        const enriched = await enrichIpLocationWithZhHans(
          {
            lat: data.latitude,
            lon: data.longitude,
            city: data.city,
            region: data.region,
            country: data.country,
            countryCode: data.country_code,
          },
          getJson
        );
        return {
          ...enriched,
          lat: data.latitude,
          lon: data.longitude,
          source: 'open-meteo+ipwho',
        };
      }
    }
  } catch {
    // ignore
  }

  return null;
}

export async function fetchLocalWeather(
  customCity?: string,
  forceRefresh = false,
  customFetch?: FetchFn,
  locationOverride?: SavedWeatherLocation | null
): Promise<LocalWeatherInfo | null> {
  const pinnedLoc = isValidSavedWeatherLocation(locationOverride) ? locationOverride : null;
  const trimmedCustom = (customCity ?? '').trim();

  const cacheKey = pinnedLoc
    ? `${WEATHER_CACHE_PREFIX}loc:${pinnedLoc.lat.toFixed(4)},${pinnedLoc.lon.toFixed(4)}|${toSimplifiedChinese(pinnedLoc.city)}`
    : trimmedCustom
      ? `${WEATHER_CACHE_PREFIX}custom:${toSimplifiedChinese(trimmedCustom).toLowerCase()}`
      : `${WEATHER_CACHE_PREFIX}__auto__`;

  if (!forceRefresh) {
    const cached = weatherCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }

  const fetchImpl: FetchFn = customFetch ?? ((url, init) => fetch(url, init));
  const getJson = makeJsonFetcher(fetchImpl);

  // Pure Open-Meteo public open-source weather pipeline (zero unauthorized third-party scraping)
  let lat: number | undefined;
  let lon: number | undefined;
  let city = '';
  let region = '';
  let country = '';
  let countryCode = '';
  let isCustomCity = false;
  let source = 'open-meteo';

  if (pinnedLoc) {
    // Exact pinned coordinates: skip ALL geocoding & IP detection!
    lat = pinnedLoc.lat;
    lon = pinnedLoc.lon;
    countryCode = (pinnedLoc.countryCode || '').trim().toUpperCase();
    const pair = normalizeChinaMunicipalityPair(pinnedLoc.city, pinnedLoc.region || '', countryCode || undefined);
    city = pair.city || toSimplifiedChinese(pinnedLoc.city);
    region = pair.region;
    country = normalizeCountryDisplay(pinnedLoc.country || '', countryCode || undefined);
    isCustomCity = true;
    source = 'open-meteo-coords';
  } else if (trimmedCustom) {
    const candidates = await searchOpenMeteoCandidates({ city: trimmedCustom }, getJson, 8);
    const best = candidates[0];
    if (!best) return null;
    lat = best.lat;
    lon = best.lon;
    city = best.city;
    region = best.region;
    country = best.country;
    countryCode = best.countryCode;
    isCustomCity = true;
    source = 'open-meteo-city';
  } else {
    const detectedGeo = await detectLocalGeo(fetchImpl);
    if (!detectedGeo) return null;
    source = detectedGeo.source;
    lat = detectedGeo.lat;
    lon = detectedGeo.lon;
    city = detectedGeo.city;
    region = detectedGeo.region;
    country = detectedGeo.country;
    countryCode = detectedGeo.countryCode;
  }

  if (lat === undefined || lon === undefined) return null;

  try {
    const forecastUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=6`;
    const resp = await fetchWithTimeout(fetchImpl, forecastUrl, 5000);
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      current?: {
        temperature_2m?: number;
        relative_humidity_2m?: number;
        apparent_temperature?: number;
        weather_code?: number;
        wind_speed_10m?: number;
        is_day?: number;
      };
      daily?: {
        time?: string[];
        weather_code?: number[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
      };
    };
    const cur = data.current;
    if (!cur || typeof cur.temperature_2m !== 'number') return null;

    const isDay = cur.is_day !== 0;
    const weatherCode = typeof cur.weather_code === 'number' ? cur.weather_code : 2;
    const { conditionText, icon } = mapWmoWeatherCode(weatherCode, isDay);
    const tempNow = Math.round(cur.temperature_2m);
    const apparent = Math.round(cur.apparent_temperature ?? cur.temperature_2m);
    const maxVal = data.daily?.temperature_2m_max?.[0];
    const minVal = data.daily?.temperature_2m_min?.[0];

    const dailyForecast: DailyWeatherForecastItem[] = [];
    const dailyTimes = data.daily?.time ?? [];
    for (let i = 0; i < Math.min(6, dailyTimes.length); i += 1) {
      const dateStr = String(dailyTimes[i] || '');
      if (!dateStr) continue;
      const dCode = typeof data.daily?.weather_code?.[i] === 'number' ? data.daily.weather_code[i] : weatherCode;
      const dMapped = mapWmoWeatherCode(dCode, true);
      const dMin = data.daily?.temperature_2m_min?.[i];
      const dMax = data.daily?.temperature_2m_max?.[i];
      const dPrecip = data.daily?.precipitation_probability_max?.[i];
      dailyForecast.push({
        date: dateStr,
        dayLabel: formatForecastDayLabel(dateStr, i),
        weatherCode: dCode,
        conditionText: dMapped.conditionText,
        icon: dMapped.icon,
        tempMinC: typeof dMin === 'number' ? Math.round(dMin) : tempNow - 3,
        tempMaxC: typeof dMax === 'number' ? Math.round(dMax) : tempNow + 3,
        precipitationProbabilityMax: typeof dPrecip === 'number' ? Math.round(dPrecip) : undefined,
      });
    }

    const info: LocalWeatherInfo = {
      city: toSimplifiedChinese(city),
      region: toSimplifiedChinese(region),
      country: country ? toSimplifiedChinese(country) : undefined,
      countryCode: countryCode || undefined,
      lat,
      lon,
      temperatureC: tempNow,
      apparentTempC: apparent,
      tempMinC: typeof minVal === 'number' ? Math.round(minVal) : tempNow - 3,
      tempMaxC: typeof maxVal === 'number' ? Math.round(maxVal) : tempNow + 3,
      humidity: Math.round(cur.relative_humidity_2m ?? 50),
      windKmh: Math.round(cur.wind_speed_10m ?? 0),
      weatherCode,
      conditionText,
      icon,
      isDay,
      updatedAt: Date.now(),
      isCustomCity,
      source,
      dailyForecast: dailyForecast.length > 0 ? dailyForecast : undefined,
    };

    if (weatherCache.size >= 64) {
      const oldestKey = weatherCache.keys().next().value;
      if (oldestKey !== undefined) weatherCache.delete(oldestKey);
    }
    weatherCache.set(cacheKey, {
      data: info,
      expiresAt: Date.now() + WEATHER_CACHE_TTL_MS,
    });
    return info;
  } catch {
    return null;
  }
}

export function clearWeatherCache(): void {
  weatherCache.clear();
}
