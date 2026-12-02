import { describe, expect, it, beforeEach } from 'vitest';
import {
  buildCitySearchVariants,
  clearWeatherCache,
  fetchLocalWeather,
  mapWmoWeatherCode,
  pickBestGeocodeCandidate,
  type GeoCandidate,
} from '../../apps/desktop/src/weather.js';

describe('M5 Local Time & Weather Engine', () => {
  beforeEach(() => {
    clearWeatherCache();
  });

  it('maps WMO weather codes cleanly for day & night', () => {
    expect(mapWmoWeatherCode(0, true)).toEqual({ conditionText: '晴', icon: 'sun' });
    expect(mapWmoWeatherCode(0, false)).toEqual({ conditionText: '晴', icon: 'moon' });
    expect(mapWmoWeatherCode(2, true)).toEqual({ conditionText: '多云', icon: 'partly_cloudy' });
    expect(mapWmoWeatherCode(61, true)).toEqual({ conditionText: '小雨', icon: 'rain' });
    expect(mapWmoWeatherCode(73, false)).toEqual({ conditionText: '中雪', icon: 'snow' });
    expect(mapWmoWeatherCode(95, true)).toEqual({ conditionText: '雷阵雨', icon: 'storm' });
  });

  it('expands Chinese city names with/without 市 suffix for GeoNames recall', () => {
    expect(buildCitySearchVariants('青岛')).toEqual(['青岛', '青岛市']);
    expect(buildCitySearchVariants('青岛市')).toEqual(['青岛市', '青岛']);
    expect(buildCitySearchVariants('Tokyo')).toEqual(['Tokyo']);
  });

  it('ranks prefecture city over homonymous villages or islands', () => {
    const candidates: GeoCandidate[] = [
      {
        id: 11827472,
        name: '青岛',
        latitude: 39.329,
        longitude: 121.732,
        feature_code: 'PPL',
        country_code: 'CN',
        admin1: '辽宁',
        admin2: '大连市',
      },
      {
        id: 1797930,
        name: '青岛',
        latitude: 36.488,
        longitude: 120.988,
        feature_code: 'ISL',
        country_code: 'CN',
        admin1: '山东',
      },
      {
        id: 1797929,
        name: '青岛市',
        latitude: 36.06488,
        longitude: 120.38042,
        feature_code: 'PPLA2',
        country_code: 'CN',
        admin1: '山东',
        admin2: '青岛市',
        population: 7172451,
      },
    ];

    const picked = pickBestGeocodeCandidate(candidates, '青岛', '山东省');
    expect(picked?.id).toBe(1797929);
    expect(picked?.latitude).toBeCloseTo(36.06488, 3);
  });

  it('resolves local China city via Tencent IP-to-City + Open-Meteo and honors cache', async () => {
    let forecastCalls = 0;
    const mockFetch = async (url: string): Promise<Response> => {
      if (url.includes('r.inews.qq.com/api/ip2city')) {
        return new Response(
          JSON.stringify({
            ret: 0,
            country: '中国',
            province: '山东省',
            city: '青岛市',
          }),
          { status: 200 }
        );
      }
      if (url.includes('geocoding-api.open-meteo.com')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 1797929,
                name: '青岛市',
                latitude: 36.06488,
                longitude: 120.38042,
                feature_code: 'PPLA2',
                country_code: 'CN',
                admin1: '山东',
                population: 7172451,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('api.open-meteo.com/v1/forecast')) {
        forecastCalls += 1;
        return new Response(
          JSON.stringify({
            current: {
              temperature_2m: 11.6,
              relative_humidity_2m: 54,
              apparent_temperature: 9.8,
              weather_code: 0,
              wind_speed_10m: 12.4,
              is_day: 1,
            },
            daily: {
              temperature_2m_max: [14.2],
              temperature_2m_min: [5.7],
            },
          }),
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    };

    const first = await fetchLocalWeather(undefined, false, mockFetch);
    expect(first).not.toBeNull();
    expect(first?.city).toBe('青岛');
    expect(first?.region).toBe('山东省');
    expect(first?.temperatureC).toBe(12);
    expect(first?.tempMinC).toBe(6);
    expect(first?.tempMaxC).toBe(14);
    expect(first?.conditionText).toBe('晴');
    expect(first?.icon).toBe('sun');
    expect(forecastCalls).toBe(1);

    // Second call hits 10-min cache
    const cached = await fetchLocalWeather(undefined, false, mockFetch);
    expect(cached?.city).toBe('青岛');
    expect(forecastCalls).toBe(1);

    // Force refresh bypasses cache
    await fetchLocalWeather(undefined, true, mockFetch);
    expect(forecastCalls).toBe(2);
  });

  it('uses China-direct Tencent Weather (wis.qq.com) without requiring overseas Open-Meteo', async () => {
    const mockChinaDirectFetch = async (url: string): Promise<Response> => {
      if (url.includes('r.inews.qq.com/api/ip2city')) {
        return new Response(
          JSON.stringify({ ret: 0, country: '中国', province: '山东省', city: '青岛市' }),
          { status: 200 }
        );
      }
      if (url.includes('wis.qq.com/weather/common')) {
        return new Response(
          JSON.stringify({
            status: 200,
            data: {
              observe: { degree: '14', humidity: '78', weather_short: '多云', wind_power: '3-4' },
              forecast_24h: { '1': { min_degree: '9', max_degree: '15' } },
            },
          }),
          { status: 200 }
        );
      }
      throw new Error('Overseas endpoint should not be needed when Tencent Weather responds');
    };

    const wx = await fetchLocalWeather(undefined, true, mockChinaDirectFetch);
    expect(wx).not.toBeNull();
    expect(wx?.city).toBe('青岛');
    expect(wx?.temperatureC).toBe(14);
    expect(wx?.tempMinC).toBe(9);
    expect(wx?.tempMaxC).toBe(15);
    expect(wx?.conditionText).toBe('多云');
    expect(wx?.source).toContain('wis-qq');
  });
});
