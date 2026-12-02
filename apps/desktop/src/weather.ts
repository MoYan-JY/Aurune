import type { LocalWeatherInfo, WeatherIconKind } from '@meloharbor/shared';

export interface GeoCandidate {
  id?: number;
  name: string;
  latitude: number;
  longitude: number;
  feature_code?: string;
  country_code?: string;
  country?: string;
  admin1?: string;
  admin2?: string;
  population?: number;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const PROVINCE_CAPITALS: Record<string, string> = {
  北京: '北京市',
  天津: '天津市',
  上海: '上海市',
  重庆: '重庆市',
  河北: '石家庄市',
  山西: '太原市',
  辽宁: '沈阳市',
  吉林: '长春市',
  黑龙江: '哈尔滨市',
  江苏: '南京市',
  浙江: '杭州市',
  安徽: '合肥市',
  福建: '福州市',
  江西: '南昌市',
  山东: '济南市',
  河南: '郑州市',
  湖北: '武汉市',
  湖南: '长沙市',
  广东: '广州市',
  海南: '海口市',
  四川: '成都市',
  贵州: '贵阳市',
  云南: '昆明市',
  陕西: '西安市',
  甘肃: '兰州市',
  青海: '西宁市',
  台湾: '台北市',
  内蒙古: '呼和浩特市',
  广西: '南宁市',
  西藏: '拉萨市',
  宁夏: '银川市',
  新疆: '乌鲁木齐市',
  香港: '香港',
  澳门: '澳门',
};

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

function stripAdminSuffix(text: string): string {
  return text.trim().replace(/(省|市|自治区|特别行政区|壮族自治区|回族自治区|维吾尔自治区)$/u, '');
}

export function buildCitySearchVariants(rawCity: string): string[] {
  const clean = rawCity.trim();
  if (!clean) return [];
  const hasCjk = /[\u4e00-\u9fff]/u.test(clean);
  if (!hasCjk) return [clean];

  const variants: string[] = [];
  const pushUnique = (v: string) => {
    if (v && !variants.includes(v)) variants.push(v);
  };

  pushUnique(clean);
  if (clean.endsWith('市')) {
    pushUnique(clean.slice(0, -1));
  } else if (!/(区|县|州|省|盟|旗)$/u.test(clean)) {
    // Open-Meteo GeoNames indexes many Chinese prefecture cities with the "市" suffix (e.g. "青岛市")
    pushUnique(`${clean}市`);
  }
  return variants;
}

export function pickBestGeocodeCandidate(
  candidates: GeoCandidate[],
  rawQuery: string,
  hintProvince?: string
): GeoCandidate | null {
  if (!candidates.length) return null;

  const cleanQuery = stripAdminSuffix(rawQuery).toLowerCase();
  const cleanProvince = hintProvince ? stripAdminSuffix(hintProvince).toLowerCase() : '';

  const featureWeight = (code?: string): number => {
    switch (code) {
      case 'PPLC':
        return 65;
      case 'PPLA':
        return 58;
      case 'PPLA2':
        return 52;
      case 'PPLA3':
        return 36;
      case 'PPLA4':
        return 24;
      case 'PPL':
        return 12;
      case 'ISL':
      case 'MT':
      case 'HLL':
        return -25;
      default:
        return 0;
    }
  };

  let best: GeoCandidate | null = null;
  let bestScore = -Infinity;

  for (const c of candidates) {
    let score = featureWeight(c.feature_code);
    if (typeof c.population === 'number' && c.population > 0) {
      score += Math.log10(c.population) * 14;
    }
    const cName = stripAdminSuffix(c.name || '').toLowerCase();
    if (cName === cleanQuery) {
      score += 18;
    } else if (cName.includes(cleanQuery)) {
      score += 6;
    }
    if (cleanProvince) {
      const admin1 = stripAdminSuffix(c.admin1 || '').toLowerCase();
      const admin2 = stripAdminSuffix(c.admin2 || '').toLowerCase();
      if (admin1 && (admin1.includes(cleanProvince) || cleanProvince.includes(admin1))) {
        score += 32;
      } else if (admin2 && admin2.includes(cleanProvince)) {
        score += 16;
      }
    }
    if (c.country_code === 'CN' && /[\u4e00-\u9fff]/u.test(rawQuery)) {
      score += 12;
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

async function fetchWithTimeout(
  fetchImpl: FetchFn,
  url: string,
  timeoutMs = 6000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json, text/plain, */*',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function geocodeCity(
  fetchImpl: FetchFn,
  rawCity: string,
  hintProvince?: string
): Promise<{ lat: number; lon: number; displayCity: string; displayRegion: string } | null> {
  const variants = buildCitySearchVariants(rawCity);
  if (!variants.length) return null;

  const seen = new Map<string, GeoCandidate>();
  await Promise.all(
    variants.map(async (q) => {
      try {
        const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=10&language=zh&format=json`;
        const resp = await fetchWithTimeout(fetchImpl, url, 5500);
        if (!resp.ok) return;
        const json = (await resp.json()) as { results?: GeoCandidate[] };
        for (const item of json.results ?? []) {
          const key = item.id ? String(item.id) : `${item.latitude.toFixed(3)},${item.longitude.toFixed(3)}`;
          if (!seen.has(key)) seen.set(key, item);
        }
      } catch {
        // ignore single variant failure
      }
    })
  );

  const best = pickBestGeocodeCandidate([...seen.values()], rawCity, hintProvince);
  if (!best) return null;

  const displayCity = stripAdminSuffix(best.name || rawCity) || rawCity.trim();
  const displayRegion = best.admin1 || best.country || hintProvince || '';
  return {
    lat: best.latitude,
    lon: best.longitude,
    displayCity,
    displayRegion,
  };
}

interface DetectedGeo {
  city: string;
  region: string;
  lat?: number;
  lon?: number;
  source: string;
}

async function detectLocalGeo(fetchImpl: FetchFn): Promise<DetectedGeo | null> {
  // 1. China-direct Tencent IP-to-City (accurately resolves real local China city even behind a proxy!)
  try {
    const resp = await fetchWithTimeout(fetchImpl, 'https://r.inews.qq.com/api/ip2city', 4500);
    if (resp.ok) {
      const data = (await resp.json()) as {
        ret?: number;
        country?: string;
        province?: string;
        city?: string;
      };
      if (data && data.ret === 0 && (data.city || data.province)) {
        const city = (data.city || '').trim();
        const region = (data.province || data.country || '').trim();
        if (city) {
          return { city, region, source: 'qq-ip2city' };
        }
        const provKey = stripAdminSuffix(region);
        const capital = PROVINCE_CAPITALS[provKey];
        if (capital) {
          return { city: capital, region, source: 'qq-ip2city-prov' };
        }
      }
    }
  } catch {
    // fall through
  }

  // 2. China-direct PConline (GBK-encoded)
  try {
    const resp = await fetchWithTimeout(
      fetchImpl,
      'https://whois.pconline.com.cn/ipJson.jsp?json=true',
      4500
    );
    if (resp.ok) {
      const buf = await resp.arrayBuffer();
      const text = new TextDecoder('gbk').decode(buf).trim();
      const data = JSON.parse(text) as { pro?: string; city?: string };
      const city = (data.city || '').trim();
      const region = (data.pro || '').trim();
      if (city) {
        return { city, region, source: 'pconline' };
      }
      const provKey = stripAdminSuffix(region);
      const capital = PROVINCE_CAPITALS[provKey];
      if (capital) {
        return { city: capital, region, source: 'pconline-prov' };
      }
    }
  } catch {
    // fall through
  }

  // 3. International fallback (provides direct lat/lon without needing geocoding)
  try {
    const resp = await fetchWithTimeout(fetchImpl, 'https://ipwho.is/', 5000);
    if (resp.ok) {
      const data = (await resp.json()) as {
        success?: boolean;
        city?: string;
        region?: string;
        country?: string;
        latitude?: number;
        longitude?: number;
      };
      if (data && data.success !== false && typeof data.latitude === 'number' && typeof data.longitude === 'number') {
        return {
          city: data.city || data.region || '本地',
          region: data.region || data.country || '',
          lat: data.latitude,
          lon: data.longitude,
          source: 'ipwho',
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
  customFetch?: FetchFn
): Promise<LocalWeatherInfo | null> {
  const trimmedCustom = (customCity ?? '').trim();
  const cacheKey = trimmedCustom ? `custom:${trimmedCustom.toLowerCase()}` : '__auto__';

  if (!forceRefresh) {
    const cached = weatherCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }

  const fetchImpl: FetchFn = customFetch ?? ((url, init) => fetch(url, init));

  let lat: number | undefined;
  let lon: number | undefined;
  let city = '';
  let region = '';
  let source = 'open-meteo';

  if (trimmedCustom) {
    const geo = await geocodeCity(fetchImpl, trimmedCustom);
    if (!geo) return null;
    lat = geo.lat;
    lon = geo.lon;
    city = geo.displayCity;
    region = geo.displayRegion;
    source = 'custom-city';
  } else {
    const detected = await detectLocalGeo(fetchImpl);
    if (!detected) return null;
    source = detected.source;
    region = detected.region;
    if (typeof detected.lat === 'number' && typeof detected.lon === 'number') {
      lat = detected.lat;
      lon = detected.lon;
      city = stripAdminSuffix(detected.city) || detected.city;
    } else {
      const geo = await geocodeCity(fetchImpl, detected.city, detected.region);
      if (!geo) return null;
      lat = geo.lat;
      lon = geo.lon;
      city = geo.displayCity;
      if (!region) region = geo.displayRegion;
    }
  }

  if (lat === undefined || lon === undefined) return null;

  try {
    const forecastUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day` +
      `&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`;
    const resp = await fetchWithTimeout(fetchImpl, forecastUrl, 6000);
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
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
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

    const info: LocalWeatherInfo = {
      city,
      region,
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
      isCustomCity: Boolean(trimmedCustom),
      source,
    };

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
