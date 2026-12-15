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

  it('resolves local city via public ipwho.is + Open-Meteo and honors cache', async () => {
    let forecastCalls = 0;
    const mockFetch = async (url: string): Promise<Response> => {
      if (url.includes('ipwho.is')) {
        return new Response(
          JSON.stringify({
            success: true,
            country_code: 'CN',
            country: 'China',
            region: 'Shandong',
            city: 'Qingdao',
            latitude: 36.06488,
            longitude: 120.38042,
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
    expect(first?.city).toBe('Qingdao');
    expect(first?.region).toBe('山东');
    expect(first?.country).toBe('中国');
    expect(first?.countryCode).toBe('CN');
    expect(first?.lat).toBeCloseTo(36.06488, 3);
    expect(first?.lon).toBeCloseTo(120.38042, 3);
    expect(first?.temperatureC).toBe(12);
    expect(first?.tempMinC).toBe(6);
    expect(first?.tempMaxC).toBe(14);
    expect(first?.conditionText).toBe('晴');
    expect(first?.icon).toBe('sun');
    expect(first?.source).toBe('open-meteo+ipwho');
    expect(forecastCalls).toBe(1);

    // Second call hits 10-min cache
    const cached = await fetchLocalWeather(undefined, false, mockFetch);
    expect(cached?.city).toBe('Qingdao');
    expect(forecastCalls).toBe(1);

    // Force refresh bypasses cache
    await fetchLocalWeather(undefined, true, mockFetch);
    expect(forecastCalls).toBe(2);
  });

  it('resolves manually entered city via Open-Meteo Geocoding + Forecast without IP geolocation', async () => {
    const mockOpenMeteoOnly = async (url: string): Promise<Response> => {
      if (url.includes('ipwho.is')) {
        throw new Error('IP geolocation must not be called for manual city');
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
        return new Response(
          JSON.stringify({
            current: {
              temperature_2m: 14.1,
              relative_humidity_2m: 78,
              apparent_temperature: 13.2,
              weather_code: 2,
              wind_speed_10m: 15.0,
              is_day: 1,
            },
            daily: {
              temperature_2m_max: [15.4],
              temperature_2m_min: [8.8],
            },
          }),
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    };

    const wx = await fetchLocalWeather('青岛', true, mockOpenMeteoOnly);
    expect(wx).not.toBeNull();
    expect(wx?.city).toBe('青岛');
    expect(wx?.temperatureC).toBe(14);
    expect(wx?.tempMinC).toBe(9);
    expect(wx?.tempMaxC).toBe(15);
    expect(wx?.conditionText).toBe('多云');
    expect(wx?.isCustomCity).toBe(true);
    expect(wx?.source).toBe('open-meteo-city');
  });

  it('parses multi-day dailyForecast series from Open-Meteo response', async () => {
    const mockMultiDay = async (url: string): Promise<Response> => {
      if (url.includes('geocoding-api.open-meteo.com')) {
        return new Response(
          JSON.stringify({
            results: [
              { id: 1797929, name: '青岛市', latitude: 36.06488, longitude: 120.38042, feature_code: 'PPLA2', country_code: 'CN', admin1: '山东', population: 7172451 },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('api.open-meteo.com/v1/forecast')) {
        expect(url).toContain('forecast_days=6');
        return new Response(
          JSON.stringify({
            current: { temperature_2m: 2.4, relative_humidity_2m: 48, apparent_temperature: -0.5, weather_code: 1, wind_speed_10m: 11, is_day: 1 },
            daily: {
              time: ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15'],
              weather_code: [1, 0, 61, 2, 3],
              temperature_2m_min: [-2.1, -1.0, 0.4, -3.2, -2.5],
              temperature_2m_max: [6.2, 7.8, 5.1, 4.0, 6.5],
              precipitation_probability_max: [5, 0, 72, 10, 20],
            },
          }),
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    };

    const wx = await fetchLocalWeather('青岛', true, mockMultiDay);
    expect(wx?.dailyForecast).toHaveLength(5);
    expect(wx?.dailyForecast?.[0]).toMatchObject({ date: '2026-12-11', dayLabel: '今天', tempMinC: -2, tempMaxC: 6 });
    expect(wx?.dailyForecast?.[1]).toMatchObject({ date: '2026-12-12', dayLabel: '明天', conditionText: '晴' });
    expect(wx?.dailyForecast?.[2]).toMatchObject({ date: '2026-12-13', dayLabel: '后天', icon: 'rain', precipitationProbabilityMax: 72 });
  });

  it('uses persisted SavedWeatherLocation coordinates directly without re-geocoding or IP lookup', async () => {
    let forecastUrl = '';
    const mockExactOnly = async (url: string): Promise<Response> => {
      if (url.includes('geocoding-api.open-meteo.com')) {
        throw new Error('Geocoding API MUST NOT be called when persisted lat/lon is provided');
      }
      if (url.includes('ipwho.is') || url.includes('bigdatacloud.net')) {
        throw new Error('IP/reverse-geocode API MUST NOT be called when persisted lat/lon is provided');
      }
      if (url.includes('api.open-meteo.com/v1/forecast')) {
        forecastUrl = url;
        return new Response(
          JSON.stringify({
            current: { temperature_2m: 16.2, relative_humidity_2m: 62, apparent_temperature: 15.6, weather_code: 1, wind_speed_10m: 9, is_day: 1 },
            daily: { temperature_2m_max: [19.4], temperature_2m_min: [11.2] },
          }),
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    };

    const wx = await fetchLocalWeather(undefined, true, mockExactOnly, {
      city: '波特蘭',
      region: '俄勒岡州',
      country: '美國',
      countryCode: 'US',
      lat: 45.52345,
      lon: -122.67621,
    });
    expect(forecastUrl).toContain('latitude=45.5234');
    expect(forecastUrl).toContain('longitude=-122.6762');
    expect(wx).not.toBeNull();
    expect(wx?.city).toBe('波特兰');
    expect(wx?.region).toBe('俄勒冈州');
    expect(wx?.country).toBe('美国');
    expect(wx?.countryCode).toBe('US');
    expect(wx?.lat).toBeCloseTo(45.52345, 4);
    expect(wx?.lon).toBeCloseTo(-122.67621, 4);
    expect(wx?.isCustomCity).toBe(true);
    expect(wx?.source).toBe('open-meteo-coords');
  });
});
