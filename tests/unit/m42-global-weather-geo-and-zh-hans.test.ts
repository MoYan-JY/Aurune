// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, beforeEach } from 'vitest';
import {
  CN_PROVINCE_BY_ISO,
  ZH_HANS_MAPPING_COUNT,
  buildCitySearchVariants,
  enrichIpLocationWithZhHans,
  formatWeatherLocationLabel,
  normalizeChinaMunicipalityPair,
  normalizeCityDisplay,
  normalizeRegionDisplay,
  parseWeatherLocationQuery,
  rankWeatherGeoCandidates,
  resolveChinaProvinceByIso,
  reverseGeocodeZhHans,
  searchOpenMeteoCandidates,
  stripAdminSuffix,
  toSimplifiedChinese,
  type OpenMeteoGeoRow,
  type WeatherGeoJsonFetcher,
} from '@meloharbor/shared';
import { clearWebWeatherCache, fetchWebWeather } from '../../packages/web-bridge/src/weather-web.js';

const ROOT_DIR = path.resolve(__dirname, '..', '..');

describe('M42 Global Weather Geolocation & Traditional-to-Simplified Normalization', () => {
  beforeEach(() => {
    clearWebWeatherCache();
  });

  it('converts full domestic & global Traditional Chinese toponyms to Standard Simplified Chinese', () => {
    // Covers full 2235+ standard GB/T Traditional->Simplified characters + HK/TW/geographic overrides
    expect(ZH_HANS_MAPPING_COUNT).toBeGreaterThanOrEqual(2300);

    // Domestic Chinese cities & provinces
    expect(toSimplifiedChinese('青島·山東')).toBe('青岛·山东');
    expect(toSimplifiedChinese('烏魯木齊')).toBe('乌鲁木齐');
    expect(toSimplifiedChinese('瀋陽')).toBe('沈阳');
    expect(toSimplifiedChinese('重慶')).toBe('重庆');
    expect(toSimplifiedChinese('臺灣')).toBe('台湾');
    expect(toSimplifiedChinese('香港')).toBe('香港');
    expect(toSimplifiedChinese('澳門')).toBe('澳门');
    expect(toSimplifiedChinese('煙臺')).toBe('烟台');
    expect(toSimplifiedChinese('崑明')).toBe('昆明');
    expect(toSimplifiedChinese('沖繩縣')).toBe('冲绳县');

    // Global foreign city exonyms
    expect(toSimplifiedChinese('波特蘭')).toBe('波特兰');
    expect(toSimplifiedChinese('溫哥華')).toBe('温哥华');
    expect(toSimplifiedChinese('舊金山')).toBe('旧金山');
    expect(toSimplifiedChinese('聖荷西')).toBe('圣荷西');
    expect(toSimplifiedChinese('蘇黎世')).toBe('苏黎世');
    expect(toSimplifiedChinese('法蘭克福')).toBe('法兰克福');
    expect(toSimplifiedChinese('墨爾本')).toBe('墨尔本');
    expect(toSimplifiedChinese('奧克蘭')).toBe('奥克兰');
    expect(toSimplifiedChinese('吉隆坡')).toBe('吉隆坡');
    expect(toSimplifiedChinese('聖保羅')).toBe('圣保罗');
  });

  it('maps all 34 China ISO-3166-2 provinces, strips suffixes safely, and fixes municipality inversion', () => {
    expect(Object.keys(CN_PROVINCE_BY_ISO).length).toBe(34);
    expect(resolveChinaProvinceByIso('CN-SD')).toBe('山东');
    expect(resolveChinaProvinceByIso('CN-XJ')).toBe('新疆');
    expect(resolveChinaProvinceByIso('CN-CQ')).toBe('重庆');
    expect(resolveChinaProvinceByIso('CN-GX')).toBe('广西');
    expect(resolveChinaProvinceByIso('CN-NM')).toBe('内蒙古');
    expect(resolveChinaProvinceByIso('CN-TW')).toBe('台湾');
    expect(resolveChinaProvinceByIso('CN-HK')).toBe('香港');
    expect(resolveChinaProvinceByIso('CN-MO')).toBe('澳门');

    expect(normalizeRegionDisplay('新疆维吾尔自治区', 'CN')).toBe('新疆');
    expect(normalizeRegionDisplay('广西壮族自治区', 'CN')).toBe('广西');
    expect(normalizeRegionDisplay('宁夏回族自治区', 'CN')).toBe('宁夏');
    expect(normalizeRegionDisplay('山東省', 'CN')).toBe('山东');
    expect(stripAdminSuffix('恩施土家族苗族自治州')).toBe('恩施');
    expect(stripAdminSuffix('大理白族自治州')).toBe('大理');
    // Two-character cities ending with 州 MUST NOT be truncated
    expect(stripAdminSuffix('广州')).toBe('广州');
    expect(stripAdminSuffix('杭州')).toBe('杭州');
    expect(stripAdminSuffix('苏州')).toBe('苏州');
    expect(normalizeCityDisplay('青島市', 'CN')).toBe('青岛');

    // Municipality anti-inversion: 重庆 / 渝中区
    expect(normalizeChinaMunicipalityPair('渝中区', '重庆市')).toEqual({
      city: '重庆',
      region: '渝中区',
    });
    expect(normalizeChinaMunicipalityPair('重慶市', '重慶市')).toEqual({
      city: '重庆',
      region: '',
    });

    // Global display formatting
    expect(formatWeatherLocationLabel({ city: '青岛', region: '山东', country: '中国', countryCode: 'CN' })).toBe(
      '青岛 · 山东'
    );
    expect(formatWeatherLocationLabel({ city: '重庆', region: '重庆', country: '中国', countryCode: 'CN' })).toBe(
      '重庆'
    );
    expect(
      formatWeatherLocationLabel({ city: '波特兰', region: '俄勒冈州', country: '美国', countryCode: 'US' })
    ).toBe('波特兰 · 俄勒冈州 · 美国');
  });

  it('parses single-box compound queries for domestic & overseas locations', () => {
    expect(parseWeatherLocationQuery({ city: '山东 青岛' })).toMatchObject({
      city: '青岛',
      region: '山东',
    });
    expect(parseWeatherLocationQuery({ city: '青岛 山东' })).toMatchObject({
      city: '青岛',
      region: '山东',
    });
    expect(parseWeatherLocationQuery({ city: '云南大理' })).toMatchObject({
      city: '大理',
      region: '云南',
    });
    expect(parseWeatherLocationQuery({ city: 'US, Oregon, Portland' })).toMatchObject({
      city: 'Portland',
      region: 'Oregon',
      country: 'US',
      countryCodeHint: 'US',
    });
    expect(buildCitySearchVariants('恩施')).toContain('恩施');
    expect(buildCitySearchVariants('恩施')).toContain('恩施市');
  });

  it('accurately disambiguates domestic homonymous cities (青岛 / 朝阳 / 大理 / 恩施)', () => {
    // 1) 青岛: Shandong prefecture city vs Liaoning village & island
    const qingdaoRanked = rankWeatherGeoCandidates(
      [
        { zh: { id: 11827472, name: '青岛', latitude: 39.329, longitude: 121.732, feature_code: 'PPL', country_code: 'CN', country: '中国', admin1: '辽宁', admin2: '大连市' } },
        { zh: { id: 1797930, name: '青岛', latitude: 36.488, longitude: 120.988, feature_code: 'ISL', country_code: 'CN', country: '中国', admin1: '山东' } },
        { zh: { id: 1797929, name: '青島市', latitude: 36.06488, longitude: 120.38042, feature_code: 'PPLA2', country_code: 'CN', country: '中国', admin1: '山東', admin2: '青島市', population: 7172451 } },
      ],
      { city: '青岛' }
    );
    expect(qingdaoRanked[0].id).toBe('1797929');
    expect(qingdaoRanked[0].city).toBe('青岛');
    expect(qingdaoRanked[0].region).toBe('山东');
    expect(qingdaoRanked[0].levelLabel).toBe('地级市');

    // 2) 辽宁 + 朝阳 vs 吉林 + 朝阳
    const chaoyangPool: Array<{ zh: OpenMeteoGeoRow }> = [
      { zh: { id: 2038067, name: '朝阳市', latitude: 41.5733, longitude: 120.4586, feature_code: 'PPLA2', country_code: 'CN', country: '中国', admin1: '辽宁省', population: 430000 } },
      { zh: { id: 2038068, name: '朝阳区', latitude: 43.8333, longitude: 125.2883, feature_code: 'PPLA3', country_code: 'CN', country: '中国', admin1: '吉林省', admin2: '长春市', population: 700000 } },
      { zh: { id: 1815577, name: '朝阳区', latitude: 39.9219, longitude: 116.4436, feature_code: 'PPLA3', country_code: 'CN', country: '中国', admin1: '北京市', population: 3450000 } },
    ];
    const lnChaoyang = rankWeatherGeoCandidates(chaoyangPool, { city: '朝阳', region: '辽宁' });
    expect(lnChaoyang[0].id).toBe('2038067');
    expect(lnChaoyang[0].region).toBe('辽宁');

    const jlChaoyang = rankWeatherGeoCandidates(chaoyangPool, { city: '朝阳', region: '吉林' });
    expect(jlChaoyang[0].id).toBe('2038068');
    expect(jlChaoyang[0].region).toBe('吉林');

    // 3) 云南 + 大理 vs Sichuan Luzhou Dali village
    const daliRanked = rankWeatherGeoCandidates(
      [
        { zh: { id: 9000001, name: '大理', latitude: 28.88, longitude: 105.44, feature_code: 'PPL', country_code: 'CN', country: '中国', admin1: '四川省', admin2: '泸州市', population: 1200 } },
        { zh: { id: 1814093, name: '大理市', latitude: 25.5847, longitude: 100.2123, feature_code: 'PPLA2', country_code: 'CN', country: '中国', admin1: '云南省', admin2: '大理白族自治州', population: 652000 } },
      ],
      { city: '大理', region: '云南' }
    );
    expect(daliRanked[0].id).toBe('1814093');
    expect(daliRanked[0].city).toBe('大理');
    expect(daliRanked[0].region).toBe('云南');

    // 4) 湖北 + 恩施 (registered without 市 suffix)
    const enshiRanked = rankWeatherGeoCandidates(
      [
        { zh: { id: 1811720, name: '恩施', latitude: 30.3005, longitude: 109.4833, feature_code: 'PPLA2', country_code: 'CN', country: '中国', admin1: '湖北省', admin2: '恩施土家族苗族自治州', population: 750000 } },
      ],
      { city: '恩施', region: '湖北' }
    );
    expect(enshiRanked[0].id).toBe('1811720');
    expect(enshiRanked[0].city).toBe('恩施');
    expect(enshiRanked[0].region).toBe('湖北');
  });

  it('merges bilingual zh+en Open-Meteo candidates and resolves global homonyms (Portland / Vancouver / Tokyo)', async () => {
    const requestedUrls: string[] = [];
    const mockGetJson: WeatherGeoJsonFetcher = async <T,>(url: string): Promise<T | null> => {
      requestedUrls.push(url);
      const u = new URL(url);
      const name = (u.searchParams.get('name') || '').toLowerCase();
      const lang = u.searchParams.get('language') || 'en';
      const cc = (u.searchParams.get('countryCode') || '').toUpperCase();

      if (name === 'portland') {
        const zhAll: OpenMeteoGeoRow[] = [
          { id: 5746545, name: '波特蘭', latitude: 45.52345, longitude: -122.67621, feature_code: 'PPLA2', country_code: 'US', country: '美國', admin1: '俄勒岡州', population: 652503 },
          { id: 4975802, name: '波特蘭', latitude: 43.6591, longitude: -70.25682, feature_code: 'PPLA2', country_code: 'US', country: '美國', admin1: '緬因州', population: 68408 },
          { id: 2640101, name: '波特蘭', latitude: 50.5567, longitude: -2.4414, feature_code: 'PPL', country_code: 'GB', country: '英國', admin1: '英格蘭', population: 12844 },
        ];
        const enAll: OpenMeteoGeoRow[] = [
          { id: 5746545, name: 'Portland', latitude: 45.52345, longitude: -122.67621, feature_code: 'PPLA2', country_code: 'US', country: 'United States', admin1: 'Oregon', population: 652503 },
          { id: 4975802, name: 'Portland', latitude: 43.6591, longitude: -70.25682, feature_code: 'PPLA2', country_code: 'US', country: 'United States', admin1: 'Maine', population: 68408 },
          { id: 2640101, name: 'Portland', latitude: 50.5567, longitude: -2.4414, feature_code: 'PPL', country_code: 'GB', country: 'United Kingdom', admin1: 'England', population: 12844 },
        ];
        const base = lang === 'zh' ? zhAll : enAll;
        const filtered = cc ? base.filter((r) => r.country_code === cc) : base;
        return { results: filtered } as unknown as T;
      }

      if (name === 'vancouver') {
        const zhAll: OpenMeteoGeoRow[] = [
          { id: 6173331, name: '溫哥華', latitude: 49.24966, longitude: -123.11934, feature_code: 'PPL', country_code: 'CA', country: '加拿大', admin1: '不列顛哥倫比亞省', population: 662248 },
          { id: 5814616, name: '溫哥華', latitude: 45.63873, longitude: -122.66149, feature_code: 'PPLA2', country_code: 'US', country: '美國', admin1: '華盛頓州', population: 190915 },
        ];
        const enAll: OpenMeteoGeoRow[] = [
          { id: 6173331, name: 'Vancouver', latitude: 49.24966, longitude: -123.11934, feature_code: 'PPL', country_code: 'CA', country: 'Canada', admin1: 'British Columbia', population: 662248 },
          { id: 5814616, name: 'Vancouver', latitude: 45.63873, longitude: -122.66149, feature_code: 'PPLA2', country_code: 'US', country: 'United States', admin1: 'Washington', population: 190915 },
        ];
        const base = lang === 'zh' ? zhAll : enAll;
        const filtered = cc ? base.filter((r) => r.country_code === cc) : base;
        return { results: filtered } as unknown as T;
      }

      if (name === '东京' || name === '东京市') {
        return {
          results: [
            { id: 1850147, name: '東京', latitude: 35.6895, longitude: 139.69171, feature_code: 'PPLC', country_code: 'JP', country: '日本', admin1: '東京都', population: 9733276 },
          ],
        } as unknown as T;
      }
      return { results: [] } as unknown as T;
    };

    // US + Oregon + Portland -> Simplified 波特兰 · 俄勒冈州 · 美国
    const portlandOr = await searchOpenMeteoCandidates(
      { country: 'US', region: 'Oregon', city: 'Portland' },
      mockGetJson
    );
    expect(portlandOr[0].id).toBe('5746545');
    expect(portlandOr[0].city).toBe('波特兰');
    expect(portlandOr[0].region).toBe('俄勒冈州');
    expect(portlandOr[0].country).toBe('美国');

    // 美国 + 俄勒冈 + Portland (mixed Chinese country/region + English city)
    const portlandOrZh = await searchOpenMeteoCandidates(
      { country: '美国', region: '俄勒冈', city: 'Portland' },
      mockGetJson
    );
    expect(portlandOrZh[0].id).toBe('5746545');

    // US + Maine + Portland -> Maine
    const portlandMe = await searchOpenMeteoCandidates(
      { country: 'US', region: 'Maine', city: 'Portland' },
      mockGetJson
    );
    expect(portlandMe[0].id).toBe('4975802');
    expect(portlandMe[0].region).toBe('缅因州');

    // UK + Portland -> passes countryCode=GB and hits Dorset, UK
    const portlandUk = await searchOpenMeteoCandidates(
      { country: 'UK', city: 'Portland' },
      mockGetJson
    );
    expect(portlandUk[0].id).toBe('2640101');
    expect(portlandUk[0].countryCode).toBe('GB');
    expect(requestedUrls.some((u) => u.includes('countryCode=GB'))).toBe(true);

    // Canada + BC + Vancouver vs US + Washington + Vancouver
    const vanCa = await searchOpenMeteoCandidates(
      { country: 'Canada', region: 'BC', city: 'Vancouver' },
      mockGetJson
    );
    expect(vanCa[0].id).toBe('6173331');
    expect(vanCa[0].city).toBe('温哥华');
    expect(vanCa[0].countryCode).toBe('CA');

    const vanUs = await searchOpenMeteoCandidates(
      { country: 'US', region: 'Washington', city: 'Vancouver' },
      mockGetJson
    );
    expect(vanUs[0].id).toBe('5814616');
    expect(vanUs[0].city).toBe('温哥华');
    expect(vanUs[0].countryCode).toBe('US');

    // 日本 + 东京都 + 东京
    const tokyo = await searchOpenMeteoCandidates(
      { country: '日本', region: '东京都', city: '东京' },
      mockGetJson
    );
    expect(tokyo[0].id).toBe('1850147');
    expect(tokyo[0].city).toBe('东京');
    expect(tokyo[0].countryCode).toBe('JP');
    expect(tokyo[0].levelLabel).toBe('首都');
  });

  it('reverse-geocodes with localityLanguage=zh-Hans + ISO province + full Traditional->Simplified conversion', async () => {
    let seenUrl = '';
    const mockBdc: WeatherGeoJsonFetcher = async <T,>(url: string): Promise<T | null> => {
      seenUrl = url;
      return {
        city: '青島市',
        principalSubdivision: '山東省',
        principalSubdivisionCode: 'CN-SD',
        countryCode: 'CN',
        countryName: '中華人民共和國',
      } as unknown as T;
    };
    const rev = await reverseGeocodeZhHans(36.06488, 120.38042, mockBdc);
    expect(seenUrl).toContain('localityLanguage=zh-Hans');
    expect(rev).toEqual({
      city: '青岛',
      region: '山东',
      country: '中国',
      countryCode: 'CN',
    });
  });

  it('enriches English IP fallback via Open-Meteo zh with <1.2° proximity guard and skips distant false matches', async () => {
    const mockEnrich: WeatherGeoJsonFetcher = async <T,>(url: string): Promise<T | null> => {
      if (url.includes('geocoding-api.open-meteo.com')) {
        return {
          results: [
            // Distant false match (Liaoning)
            { id: 1, name: '青岛', latitude: 39.329, longitude: 121.732, feature_code: 'PPL', country_code: 'CN', admin1: '辽宁' },
            // Close true match (Shandong Qingdao)
            { id: 2, name: '青島市', latitude: 36.06488, longitude: 120.38042, feature_code: 'PPLA2', country_code: 'CN', country: '中國', admin1: '山東' },
          ],
        } as unknown as T;
      }
      return null;
    };

    const enriched = await enrichIpLocationWithZhHans(
      { city: 'Qingdao', region: 'Shandong', country: 'China', countryCode: 'CN', lat: 36.07, lon: 120.39 },
      mockEnrich
    );
    expect(enriched.city).toBe('青岛');
    expect(enriched.region).toBe('山东');
    expect(enriched.country).toBe('中国');

    // When coordinates are far away (> 1.2° from any result), MUST NOT overwrite with wrong distant Chinese city
    const unenriched = await enrichIpLocationWithZhHans(
      { city: 'Qingdao', region: 'Shandong', country: 'China', countryCode: 'CN', lat: 22.5, lon: 114.0 },
      mockEnrich
    );
    expect(unenriched.city).toBe('Qingdao');
    expect(unenriched.region).toBe('山东');
  });

  it('web/android fetchWebWeather queries exact persisted weatherLocation coordinates directly without text search drift', async () => {
    let forecastUrl = '';
    const mockGetJson: WeatherGeoJsonFetcher = async <T,>(url: string): Promise<T | null> => {
      if (url.includes('geocoding-api.open-meteo.com') || url.includes('ipwho.is') || url.includes('bigdatacloud.net')) {
        throw new Error(`Unexpected geo/IP lookup when weatherLocation is pinned: ${url}`);
      }
      if (url.includes('api.open-meteo.com/v1/forecast')) {
        forecastUrl = url;
        return {
          current: { temperature_2m: 21.3, relative_humidity_2m: 58, apparent_temperature: 20.8, weather_code: 0, wind_speed_10m: 8.5, is_day: 1 },
          daily: {
            time: ['2026-12-16', '2026-12-17'],
            weather_code: [0, 2],
            temperature_2m_min: [15.1, 14.0],
            temperature_2m_max: [23.4, 21.8],
            precipitation_probability_max: [0, 20],
          },
        } as unknown as T;
      }
      return null;
    };

    const wx = await fetchWebWeather({
      location: {
        city: '溫哥華',
        region: '不列顛哥倫比亞省',
        country: '加拿大',
        countryCode: 'CA',
        lat: 49.24966,
        lon: -123.11934,
      },
      forceRefresh: true,
      customFetchJson: mockGetJson,
    });
    expect(forecastUrl).toContain('latitude=49.2497');
    expect(forecastUrl).toContain('longitude=-123.1193');
    expect(wx?.city).toBe('温哥华');
    expect(wx?.region).toBe('不列颠哥伦比亚省');
    expect(wx?.country).toBe('加拿大');
    expect(wx?.countryCode).toBe('CA');
    expect(wx?.isCustomCity).toBe(true);
    expect(wx?.source).toBe('Open-Meteo');

    // Switching to a DIFFERENT pinned location while offline MUST return null (never leak cached Vancouver weather!)
    const offlineOther = await fetchWebWeather({
      location: { city: '波特兰', region: '俄勒冈州', country: '美国', countryCode: 'US', lat: 45.5234, lon: -122.6762 },
      forceRefresh: true,
      customFetchJson: async () => null,
    });
    expect(offlineOther).toBeNull();
  });

  it('web/android fetchWebWeather auto-locate eliminates Traditional Chinese via zh-Hans reverse geocode', async () => {
    const mockGetJson: WeatherGeoJsonFetcher = async <T,>(url: string): Promise<T | null> => {
      if (url.includes('ipapi.co') || url.includes('ipinfo.io')) return null;
      if (url.includes('ipwho.is')) {
        return {
          success: true,
          latitude: 36.06488,
          longitude: 120.38042,
          city: 'Qingdao',
          region: 'Shandong',
          country: 'China',
          country_code: 'CN',
        } as unknown as T;
      }
      if (url.includes('bigdatacloud.net')) {
        expect(url).toContain('localityLanguage=zh-Hans');
        return {
          city: '青島市',
          principalSubdivision: '山東省',
          principalSubdivisionCode: 'CN-SD',
          countryCode: 'CN',
          countryName: '中國',
        } as unknown as T;
      }
      if (url.includes('api.open-meteo.com/v1/forecast')) {
        return {
          current: { temperature_2m: 9.2, relative_humidity_2m: 50, apparent_temperature: 8.1, weather_code: 0, wind_speed_10m: 10, is_day: 1 },
          daily: { temperature_2m_min: [4.2], temperature_2m_max: [12.1] },
        } as unknown as T;
      }
      return null;
    };

    const wx = await fetchWebWeather({ forceRefresh: true, customFetchJson: mockGetJson });
    expect(wx?.city).toBe('青岛');
    expect(wx?.region).toBe('山东');
    expect(wx?.country).toBe('中国');
    expect(wx?.countryCode).toBe('CN');
    expect(wx?.isCustomCity).toBe(false);
  });

  it('preserves UI contracts, Android Back hook, and cross-platform searchWeatherLocations wiring', () => {
    const widgetSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'apps', 'renderer', 'src', 'components', 'LocalTimeWeatherWidget.tsx'),
      'utf8'
    );
    expect(widgetSrc).toContain('data-testid="home-weather-country-input"');
    expect(widgetSrc).toContain('data-testid="home-weather-region-input"');
    expect(widgetSrc).toContain('data-testid="home-weather-city-input"');
    expect(widgetSrc).toContain('data-testid="home-weather-candidate-list"');
    expect(widgetSrc).toContain('__auruneCloseWeatherPopover');
    expect(widgetSrc).toContain('formatWeatherLocationLabel');

    const scenePanelSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'apps', 'renderer', 'src', 'components', 'ScenePanel.tsx'),
      'utf8'
    );
    expect(scenePanelSrc).toContain('data-testid="settings-weather-location-card"');
    expect(scenePanelSrc).toContain('data-testid="settings-weather-country-input"');
    expect(scenePanelSrc).toContain('data-testid="settings-weather-region-input"');
    expect(scenePanelSrc).toContain('data-testid="settings-weather-city-input"');
    expect(scenePanelSrc).toContain('data-testid="settings-weather-autolocate-btn"');

    const androidBridgeSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'packages', 'android-bridge', 'src', 'android-bridge.ts'),
      'utf8'
    );
    expect(androidBridgeSrc).toContain('searchWeatherLocations');
    expect(androidBridgeSrc).toContain('weatherLocation');

    const desktopMainSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'apps', 'desktop', 'src', 'main.ts'),
      'utf8'
    );
    expect(desktopMainSrc).toContain('system:searchWeatherLocations');
  });
});
