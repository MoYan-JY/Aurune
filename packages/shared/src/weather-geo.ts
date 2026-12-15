// SPDX-License-Identifier: GPL-3.0-only
// Global & China Weather Geolocation Engine:
// - Full 34 China provincial ISO-3166-2 mappings + suffix normalization
// - China municipality "区 · 市" inversion guard (always "重庆 · 渝中区", never "渝中区 · 重庆")
// - Bilingual (zh + en) Open-Meteo candidate recall & GeoNames ID merging
// - Administrative hierarchy (PPLC > PPLA > PPLA2 > PPLA3/4 >> PPL >> ISL/MT/HLL/AIRP) + population + region/country scoring
// - Reverse-geocode zh-Hans + coordinate-proximity Chinese enrichment for IP fallbacks

import type {
  SavedWeatherLocation,
  WeatherLocationCandidate,
  WeatherLocationSearchInput,
} from './types.js';
import { toSimplifiedChinese } from './zh-hans.js';

export type WeatherGeoJsonFetcher = <T>(url: string, timeoutMs?: number) => Promise<T | null>;

/** Raw Open-Meteo Geocoding API candidate row. */
export interface OpenMeteoGeoRow {
  id?: number;
  name: string;
  latitude: number;
  longitude: number;
  feature_code?: string;
  country_code?: string;
  country?: string;
  admin1?: string;
  admin2?: string;
  admin3?: string;
  population?: number;
}

/** Standard ISO-3166-2 codes for all 34 Chinese provincial-level divisions -> canonical zh-Hans short names. */
export const CN_PROVINCE_BY_ISO: Readonly<Record<string, string>> = {
  'CN-BJ': '北京',
  'CN-TJ': '天津',
  'CN-SH': '上海',
  'CN-CQ': '重庆',
  'CN-HE': '河北',
  'CN-SX': '山西',
  'CN-NM': '内蒙古',
  'CN-LN': '辽宁',
  'CN-JL': '吉林',
  'CN-HL': '黑龙江',
  'CN-JS': '江苏',
  'CN-ZJ': '浙江',
  'CN-AH': '安徽',
  'CN-FJ': '福建',
  'CN-JX': '江西',
  'CN-SD': '山东',
  'CN-HA': '河南',
  'CN-HB': '湖北',
  'CN-HN': '湖南',
  'CN-GD': '广东',
  'CN-GX': '广西',
  'CN-HI': '海南',
  'CN-SC': '四川',
  'CN-GZ': '贵州',
  'CN-YN': '云南',
  'CN-XZ': '西藏',
  'CN-SN': '陕西',
  'CN-GS': '甘肃',
  'CN-QH': '青海',
  'CN-NX': '宁夏',
  'CN-XJ': '新疆',
  'CN-HK': '香港',
  'CN-MO': '澳门',
  'CN-TW': '台湾',
};

export const CN_MUNICIPALITIES = new Set<string>(['北京', '天津', '上海', '重庆', '香港', '澳门']);

const CN_PROVINCE_LIST = Object.values(CN_PROVINCE_BY_ISO);
const CN_PROVINCE_SET = new Set<string>(CN_PROVINCE_LIST);

/** English -> Simplified Chinese mapping for all 34 Chinese provincial divisions. */
const CN_PROVINCE_EN_TO_ZH: Readonly<Record<string, string>> = {
  beijing: '北京',
  tianjin: '天津',
  shanghai: '上海',
  chongqing: '重庆',
  hebei: '河北',
  shanxi: '山西',
  'inner mongolia': '内蒙古',
  neimenggu: '内蒙古',
  'nei mongol': '内蒙古',
  liaoning: '辽宁',
  jilin: '吉林',
  heilongjiang: '黑龙江',
  jiangsu: '江苏',
  zhejiang: '浙江',
  anhui: '安徽',
  fujian: '福建',
  jiangxi: '江西',
  shandong: '山东',
  henan: '河南',
  hubei: '湖北',
  hunan: '湖南',
  guangdong: '广东',
  guangxi: '广西',
  hainan: '海南',
  sichuan: '四川',
  guizhou: '贵州',
  yunnan: '云南',
  tibet: '西藏',
  xizang: '西藏',
  shaanxi: '陕西',
  gansu: '甘肃',
  qinghai: '青海',
  ningxia: '宁夏',
  xinjiang: '新疆',
  'hong kong': '香港',
  hongkong: '香港',
  macau: '澳门',
  macao: '澳门',
  taiwan: '台湾',
};

/** Canonical ISO-3166-1 alpha-2 country code -> Simplified Chinese display name & lookup aliases. */
const COUNTRY_GROUPS: ReadonlyArray<{ code: string; zh: string; aliases: string[] }> = [
  { code: 'CN', zh: '中国', aliases: ['cn', 'china', 'prc', '中国', '中华人民共和国', '中国大陆'] },
  { code: 'HK', zh: '中国香港', aliases: ['hk', 'hong kong', 'hongkong', '香港', '中国香港'] },
  { code: 'MO', zh: '中国澳门', aliases: ['mo', 'macau', 'macao', '澳门', '中国澳门'] },
  { code: 'TW', zh: '中国台湾', aliases: ['tw', 'taiwan', '台湾', '中国台湾'] },
  { code: 'US', zh: '美国', aliases: ['us', 'usa', 'u.s.', 'u.s.a.', 'united states', 'united states of america', 'america', '美国'] },
  { code: 'GB', zh: '英国', aliases: ['gb', 'uk', 'u.k.', 'united kingdom', 'great britain', 'britain', 'england', '英国'] },
  { code: 'CA', zh: '加拿大', aliases: ['ca', 'canada', '加拿大'] },
  { code: 'JP', zh: '日本', aliases: ['jp', 'japan', '日本'] },
  { code: 'KR', zh: '韩国', aliases: ['kr', 'south korea', 'korea', 'republic of korea', '韩国'] },
  { code: 'AU', zh: '澳大利亚', aliases: ['au', 'australia', '澳大利亚', '澳洲'] },
  { code: 'NZ', zh: '新西兰', aliases: ['nz', 'new zealand', '新西兰', '纽西兰'] },
  { code: 'DE', zh: '德国', aliases: ['de', 'germany', 'deutschland', '德国'] },
  { code: 'FR', zh: '法国', aliases: ['fr', 'france', '法国'] },
  { code: 'CH', zh: '瑞士', aliases: ['ch', 'switzerland', '瑞士'] },
  { code: 'IT', zh: '意大利', aliases: ['it', 'italy', '意大利', '义大利'] },
  { code: 'ES', zh: '西班牙', aliases: ['es', 'spain', '西班牙'] },
  { code: 'SG', zh: '新加坡', aliases: ['sg', 'singapore', '新加坡'] },
  { code: 'MY', zh: '马来西亚', aliases: ['my', 'malaysia', '马来西亚', '大马'] },
  { code: 'TH', zh: '泰国', aliases: ['th', 'thailand', '泰国'] },
  { code: 'VN', zh: '越南', aliases: ['vn', 'vietnam', 'viet nam', '越南'] },
  { code: 'ID', zh: '印度尼西亚', aliases: ['id', 'indonesia', '印度尼西亚', '印尼'] },
  { code: 'PH', zh: '菲律宾', aliases: ['ph', 'philippines', '菲律宾'] },
  { code: 'IN', zh: '印度', aliases: ['in', 'india', '印度'] },
  { code: 'RU', zh: '俄罗斯', aliases: ['ru', 'russia', 'russian federation', '俄罗斯'] },
  { code: 'BR', zh: '巴西', aliases: ['br', 'brazil', '巴西'] },
  { code: 'MX', zh: '墨西哥', aliases: ['mx', 'mexico', '墨西哥'] },
  { code: 'AR', zh: '阿根廷', aliases: ['ar', 'argentina', '阿根廷'] },
  { code: 'AE', zh: '阿联酋', aliases: ['ae', 'uae', 'united arab emirates', '阿联酋', '阿拉伯联合酋长国'] },
  { code: 'TR', zh: '土耳其', aliases: ['tr', 'turkey', 'turkiye', '土耳其'] },
  { code: 'NL', zh: '荷兰', aliases: ['nl', 'netherlands', 'holland', '荷兰'] },
  { code: 'SE', zh: '瑞典', aliases: ['se', 'sweden', '瑞典'] },
  { code: 'NO', zh: '挪威', aliases: ['no', 'norway', '挪威'] },
  { code: 'DK', zh: '丹麦', aliases: ['dk', 'denmark', '丹麦'] },
  { code: 'FI', zh: '芬兰', aliases: ['fi', 'finland', '芬兰'] },
  { code: 'AT', zh: '奥地利', aliases: ['at', 'austria', '奥地利'] },
  { code: 'PL', zh: '波兰', aliases: ['pl', 'poland', '波兰'] },
  { code: 'CZ', zh: '捷克', aliases: ['cz', 'czechia', 'czech republic', '捷克'] },
  { code: 'GR', zh: '希腊', aliases: ['gr', 'greece', '希腊'] },
  { code: 'PT', zh: '葡萄牙', aliases: ['pt', 'portugal', '葡萄牙'] },
  { code: 'IE', zh: '爱尔兰', aliases: ['ie', 'ireland', '爱尔兰'] },
  { code: 'BE', zh: '比利时', aliases: ['be', 'belgium', '比利时'] },
  { code: 'ZA', zh: '南非', aliases: ['za', 'south africa', '南非'] },
  { code: 'EG', zh: '埃及', aliases: ['eg', 'egypt', '埃及'] },
];

const COUNTRY_BY_CODE = new Map<string, string>();
const COUNTRY_ALIAS_TO_CODE = new Map<string, string>();
for (const g of COUNTRY_GROUPS) {
  COUNTRY_BY_CODE.set(g.code, g.zh);
  for (const a of g.aliases) {
    COUNTRY_ALIAS_TO_CODE.set(a.toLowerCase(), g.code);
  }
}

/** Bilingual equivalence groups for major global states/provinces/prefectures. */
const GLOBAL_REGION_ALIAS_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ['oregon', 'or', '俄勒冈', '俄勒冈州'],
  ['maine', 'me', '缅因', '缅因州'],
  ['washington', 'wa', '华盛顿', '华盛顿州'],
  ['california', 'ca', '加利福尼亚', '加利福尼亚州', '加州'],
  ['new york', 'ny', '纽约', '纽约州'],
  ['texas', 'tx', '德克萨斯', '德克萨斯州', '得克萨斯', '得克萨斯州', '德州'],
  ['florida', 'fl', '佛罗里达', '佛罗里达州'],
  ['illinois', 'il', '伊利诺伊', '伊利诺伊州'],
  ['massachusetts', 'ma', '马萨诸塞', '马萨诸塞州', '麻省'],
  ['pennsylvania', 'pa', '宾夕法尼亚', '宾夕法尼亚州'],
  ['ohio', 'oh', '俄亥俄', '俄亥俄州'],
  ['michigan', 'mi', '密歇根', '密歇根州'],
  ['georgia', 'ga', '佐治亚', '佐治亚州', '乔治亚', '乔治亚州'],
  ['nevada', 'nv', '内华达', '内华达州'],
  ['arizona', 'az', '亚利桑那', '亚利桑那州'],
  ['colorado', 'co', '科罗拉多', '科罗拉多州'],
  ['virginia', 'va', '弗吉尼亚', '弗吉尼亚州', '维吉尼亚', '维吉尼亚州'],
  ['north carolina', 'nc', '北卡罗来纳', '北卡罗来纳州'],
  ['minnesota', 'mn', '明尼苏达', '明尼苏达州'],
  ['hawaii', 'hi', '夏威夷', '夏威夷州'],
  ['alaska', 'ak', '阿拉斯加', '阿拉斯加州'],
  ['british columbia', 'bc', '不列颠哥伦比亚', '不列颠哥伦比亚省', '英属哥伦比亚', '英属哥伦比亚省', '卑诗', '卑诗省'],
  ['ontario', 'on', '安大略', '安大略省'],
  ['quebec', 'qc', '魁北克', '魁北克省'],
  ['alberta', 'ab', '艾伯塔', '艾伯塔省', '阿尔伯塔', '阿尔伯塔省'],
  ['england', 'dorset', '英格兰', '多塞特'],
  ['scotland', '苏格兰'],
  ['wales', '威尔士'],
  ['tokyo', 'tokyo prefecture', '东京', '东京都'],
  ['osaka', '大阪', '大阪府'],
  ['kyoto', '京都', '京都府'],
  ['hokkaido', '北海道'],
  ['kanagawa', '神奈川', '神奈川县'],
  ['aichi', '爱知', '爱知县'],
  ['fukuoka', '福冈', '福冈县'],
  ['okinawa', '冲绳', '冲绳县'],
  ['new south wales', 'nsw', '新南威尔士', '新南威尔士州'],
  ['victoria', 'vic', '维多利亚', '维多利亚州'],
  ['queensland', 'qld', '昆士兰', '昆士兰州'],
  ['western australia', 'wa-au', '西澳大利亚', '西澳大利亚州'],
  ['south australia', 'sa', '南澳大利亚', '南澳大利亚州'],
  ['bavaria', 'bayern', '巴伐利亚', '巴伐利亚州'],
  ['hesse', 'hessen', '黑森', '黑森州'],
  ['zurich', 'zürich', '苏黎世', '苏黎世州'],
  ['ile-de-france', 'îles-de-france', '法兰西岛'],
  ['seoul', '首尔', '首尔特别市'],
  ['busan', '釜山', '釜山广域市'],
  ['auckland', '奥克兰'],
  ['sao paulo', 'são paulo', '圣保罗', '圣保罗州'],
  ['kuala lumpur', '吉隆坡'],
];

const REGION_CANONICAL_MAP = new Map<string, string>();
for (const [en, zh] of Object.entries(CN_PROVINCE_EN_TO_ZH)) {
  REGION_CANONICAL_MAP.set(en, `cn:${zh}`);
  REGION_CANONICAL_MAP.set(zh, `cn:${zh}`);
}
for (const [iso, zh] of Object.entries(CN_PROVINCE_BY_ISO)) {
  REGION_CANONICAL_MAP.set(iso.toLowerCase(), `cn:${zh}`);
  REGION_CANONICAL_MAP.set(zh, `cn:${zh}`);
}
GLOBAL_REGION_ALIAS_GROUPS.forEach((group, idx) => {
  const key = `global:${idx}`;
  for (const alias of group) {
    REGION_CANONICAL_MAP.set(alias.toLowerCase(), key);
  }
});

/**
 * Strips administrative suffixes safely (never truncates 2-char cities like 广州/苏州/贵州/吉林).
 */
export function stripAdminSuffix(text: string): string {
  const simp = toSimplifiedChinese(text || '').trim();
  if (!simp) return '';
  let out = simp.replace(
    /(维吾尔自治区|壮族自治区|回族自治区|自治区|特别行政区|土家族苗族自治州|白族自治州|傣族自治州|彝族自治州|藏族自治州|哈萨克自治州|朝鲜族自治州|苗族侗族自治州|布依族苗族自治州|自治州|广域市|特别市|地区)$/u,
    ''
  );
  // Strip trailing 省 / 市 when length > 2 (e.g. 青岛市->青岛, 山东省->山东, 北京市->北京, 辽宁省->辽宁)
  if (out.length > 2 && /(省|市)$/u.test(out)) {
    out = out.slice(0, -1);
  }
  // Strip trailing overseas 州 / 府 / 都 / 县 when length >= 3 (preserves 2-char Chinese names like 广州/杭州/苏州/贵州/沧州)
  if (out.length >= 3 && /(州|府|都)$/u.test(out)) {
    out = out.slice(0, -1);
  }
  // Strip English "Province" / "Municipality" / "Prefecture" / "State" / "City" / "Region" suffixes
  out = out.replace(/\s+(Province|Municipality|Prefecture|State|City|Region|Autonomous Region|SAR)$/i, '').trim();
  return out || simp;
}

/**
 * Normalizes a Chinese ISO-3166-2 subdivision code (e.g. `CN-SD` -> `山东`, `CN-XJ` -> `新疆`).
 */
export function resolveChinaProvinceByIso(subdivisionCode?: string | null): string {
  if (!subdivisionCode) return '';
  const code = subdivisionCode.trim().toUpperCase();
  return CN_PROVINCE_BY_ISO[code] || '';
}

/** Resolves a country name or ISO code input (e.g., "美国", "US", "UK", "日本", "中国") to ISO-3166-1 alpha-2 code. */
export function resolveCountryCodeHint(rawCountry?: string | null): string {
  if (!rawCountry) return '';
  const clean = toSimplifiedChinese(rawCountry).trim().toLowerCase();
  if (!clean) return '';
  const exact = COUNTRY_ALIAS_TO_CODE.get(clean);
  if (exact) return exact;
  if (/^[a-z]{2}$/i.test(clean)) return clean.toUpperCase();
  for (const [alias, code] of COUNTRY_ALIAS_TO_CODE.entries()) {
    if (alias.length >= 2 && (clean.includes(alias) || alias.includes(clean))) {
      return code;
    }
  }
  return '';
}

/** Normalizes a country name into standard Simplified Chinese when known. */
export function normalizeCountryDisplay(rawCountry?: string | null, countryCode?: string | null): string {
  const code = (countryCode || '').trim().toUpperCase();
  if (code && COUNTRY_BY_CODE.has(code)) {
    return COUNTRY_BY_CODE.get(code)!;
  }
  const simp = toSimplifiedChinese(rawCountry || '').trim();
  if (!simp) return '';
  const hinted = resolveCountryCodeHint(simp);
  if (hinted && COUNTRY_BY_CODE.has(hinted)) {
    return COUNTRY_BY_CODE.get(hinted)!;
  }
  return simp;
}

/** Normalizes a region/province/state name into clean Simplified Chinese. */
export function normalizeRegionDisplay(
  rawRegion?: string | null,
  countryCode?: string | null,
  subdivisionCode?: string | null
): string {
  const isoHit = resolveChinaProvinceByIso(subdivisionCode);
  if (isoHit) return isoHit;

  const simp = toSimplifiedChinese(rawRegion || '').trim();
  if (!simp) return '';

  const lower = simp.toLowerCase();
  const cnEn = CN_PROVINCE_EN_TO_ZH[lower.replace(/\s+(province|municipality|autonomous region|sar)$/i, '').trim()];
  if (cnEn) return cnEn;

  const isChina = !countryCode || countryCode.toUpperCase() === 'CN';
  if (isChina) {
    const stripped = stripAdminSuffix(simp);
    if (CN_PROVINCE_SET.has(stripped)) return stripped;
    // Handle Chinese municipality names with 市
    if (CN_MUNICIPALITIES.has(stripped)) return stripped;
  }

  return simp.replace(/(维吾尔自治区|壮族自治区|回族自治区|自治区|特别行政区)$/u, '').trim() || simp;
}

/** Cleans display city name into Simplified Chinese without trailing 市 when appropriate. */
export function normalizeCityDisplay(rawCity?: string | null, countryCode?: string | null): string {
  const simp = toSimplifiedChinese(rawCity || '').trim();
  if (!simp) return '';
  const isChina = !countryCode || countryCode.toUpperCase() === 'CN';
  if (isChina && simp.length > 2 && simp.endsWith('市')) {
    return simp.slice(0, -1);
  }
  return simp;
}

/**
 * Fixes Chinese municipality inversion:
 * e.g. BigDataCloud returns `{ city: "渝中区", region: "重庆市" }` -> normalizes to `{ city: "重庆", region: "渝中区" }`
 * so compact weather pills show "重庆" and full headers show "重庆 · 渝中区" (NEVER "渝中区 · 重庆"!).
 */
export function normalizeChinaMunicipalityPair(
  city: string,
  region: string,
  countryCode?: string
): { city: string; region: string } {
  const isChina = !countryCode || countryCode.toUpperCase() === 'CN';
  const cleanCity = normalizeCityDisplay(city, countryCode);
  const cleanRegion = normalizeRegionDisplay(region, countryCode);
  if (!isChina) {
    return { city: cleanCity, region: cleanRegion };
  }
  if (CN_MUNICIPALITIES.has(cleanRegion) && cleanCity && cleanCity !== cleanRegion && /[区县镇街]$/u.test(cleanCity)) {
    return { city: cleanRegion, region: cleanCity };
  }
  if (CN_MUNICIPALITIES.has(cleanCity) && cleanRegion === cleanCity) {
    return { city: cleanCity, region: '' };
  }
  return { city: cleanCity, region: cleanRegion };
}

/**
 * Formats a human-friendly, simplified-Chinese location label for headers, tooltips, and candidate rows:
 * - China prefecture city: "青岛 · 山东"
 * - China municipality (no district): "重庆" (never "重庆 · 重庆")
 * - China municipality + district: "重庆 · 渝中区" (never inverted "渝中区 · 重庆")
 * - Overseas city: "波特兰 · 俄勒冈州 · 美国"
 */
export function formatWeatherLocationLabel(loc: {
  city?: string | null;
  region?: string | null;
  country?: string | null;
  countryCode?: string | null;
}): string {
  const code = (loc.countryCode || '').trim().toUpperCase();
  const rawCity = normalizeCityDisplay(loc.city, code || undefined);
  const rawRegion = normalizeRegionDisplay(loc.region, code || undefined);
  const rawCountry = normalizeCountryDisplay(loc.country, code || undefined);

  const isChina =
    code === 'CN' ||
    rawCountry === '中国' ||
    (!code && !rawCountry && (CN_PROVINCE_SET.has(stripAdminSuffix(rawRegion)) || CN_MUNICIPALITIES.has(stripAdminSuffix(rawCity))));

  if (isChina) {
    // Prevent "渝中区 · 重庆" inversion regardless of caller field order
    const pair = normalizeChinaMunicipalityPair(rawCity, rawRegion, 'CN');
    if (pair.region && pair.region !== pair.city) {
      return `${pair.city} · ${pair.region}`;
    }
    return pair.city || pair.region;
  }

  const parts: string[] = [];
  const pushUnique = (part: string) => {
    const clean = part.trim();
    if (!clean) return;
    if (!parts.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
      parts.push(clean);
    }
  };
  pushUnique(rawCity);
  pushUnique(rawRegion);
  pushUnique(rawCountry);
  return parts.join(' · ');
}

/** Maps GeoNames feature_code to a concise Simplified Chinese administrative tier badge. */
export function formatFeatureLevelLabel(featureCode?: string | null): string {
  switch ((featureCode || '').toUpperCase()) {
    case 'PPLC':
      return '首都';
    case 'PPLA':
      return '省会/州府';
    case 'PPLA2':
      return '地级市';
    case 'PPLA3':
    case 'PPLA4':
      return '城市/区县';
    case 'PPL':
    case 'PPLX':
      return '城镇';
    case 'ISL':
    case 'MT':
    case 'HLL':
    case 'AIRP':
    case 'AIRF':
      return '地标';
    default:
      return '地区';
  }
}

function canonicalizeRegionToken(raw: string): string {
  const simp = toSimplifiedChinese(raw || '').trim();
  if (!simp) return '';
  const lower = simp.toLowerCase();
  if (REGION_CANONICAL_MAP.has(lower)) return REGION_CANONICAL_MAP.get(lower)!;
  const stripped = stripAdminSuffix(simp).toLowerCase();
  if (REGION_CANONICAL_MAP.has(stripped)) return REGION_CANONICAL_MAP.get(stripped)!;
  return stripped || lower;
}

function isKnownRegionToken(token: string): boolean {
  const simp = toSimplifiedChinese(token || '').trim();
  if (!simp) return false;
  const lower = simp.toLowerCase();
  if (REGION_CANONICAL_MAP.has(lower)) return true;
  const stripped = stripAdminSuffix(simp).toLowerCase();
  return REGION_CANONICAL_MAP.has(stripped);
}

/**
 * Parses either structured `{ city, region, country }` OR compound single-box queries:
 * - "山东 青岛" / "青岛 山东" -> `{ city: "青岛", region: "山东", country: "" }`
 * - "云南大理" -> `{ city: "大理", region: "云南", country: "" }`
 * - "US, Oregon, Portland" / "美国 俄勒冈 波特兰" -> `{ city: "Portland"/"波特兰", region: "Oregon"/"俄勒冈", country: "US"/"美国" }`
 */
export function parseWeatherLocationQuery(input: WeatherLocationSearchInput): {
  city: string;
  region: string;
  country: string;
  countryCodeHint: string;
} {
  let city = toSimplifiedChinese(input.city || '').trim();
  let region = toSimplifiedChinese(input.region || '').trim();
  let country = toSimplifiedChinese(input.country || '').trim();

  if (city && !region && !country) {
    const tokens = city
      .split(/[\s,，/·、]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    if (tokens.length >= 3) {
      // Extract country from first or last token
      let remaining = [...tokens];
      if (resolveCountryCodeHint(remaining[0])) {
        country = remaining.shift()!;
        region = remaining.shift()!;
        city = remaining.join(' ');
      } else if (resolveCountryCodeHint(remaining[remaining.length - 1])) {
        country = remaining.pop()!;
        region = remaining.pop()!;
        city = remaining.join(' ');
      } else {
        region = remaining[0];
        city = remaining.slice(1).join(' ');
      }
    } else if (tokens.length === 2) {
      const [a, b] = tokens;
      const aCountry = resolveCountryCodeHint(a);
      const bCountry = resolveCountryCodeHint(b);
      const aRegion = isKnownRegionToken(a);
      const bRegion = isKnownRegionToken(b);

      if (aCountry && !bCountry) {
        country = a;
        city = b;
      } else if (bCountry && !aCountry) {
        country = b;
        city = a;
      } else if (aRegion && !bRegion) {
        region = a;
        city = b;
      } else if (bRegion && !aRegion) {
        region = b;
        city = a;
      } else if (aRegion && bRegion) {
        // e.g. "吉林 吉林" or "辽宁 朝阳"
        region = a;
        city = b;
      }
    } else if (tokens.length === 1 && /[\u4e00-\u9fff]/u.test(city) && city.length >= 4) {
      // Split unspaced Chinese province+city like "云南大理" / "山东青岛" / "新疆乌鲁木齐"
      const sortedProvs = [...CN_PROVINCE_LIST].sort((x, y) => y.length - x.length);
      for (const prov of sortedProvs) {
        for (const prefix of [`${prov}维吾尔自治区`, `${prov}壮族自治区`, `${prov}回族自治区`, `${prov}自治区`, `${prov}省`, prov]) {
          if (city.startsWith(prefix) && city.length - prefix.length >= 2) {
            const rest = city.slice(prefix.length).trim();
            if (rest && !/^(省|市|自治区|特别行政区)$/u.test(rest)) {
              region = prov;
              city = rest;
              break;
            }
          }
        }
        if (region) break;
      }
    }
  }

  // If user typed a country name into `region` by mistake and left `country` blank
  if (!country && region && resolveCountryCodeHint(region) && !isKnownRegionToken(region)) {
    country = region;
    region = '';
  }

  let countryCodeHint = resolveCountryCodeHint(country);
  if (!countryCodeHint && region) {
    const regCanon = canonicalizeRegionToken(region);
    if (regCanon.startsWith('cn:')) {
      countryCodeHint = 'CN';
    }
  }

  return { city, region, country, countryCodeHint };
}

/**
 * Expands Chinese city queries with/without `市` suffix so Open-Meteo recalls both
 * suffixed entries ("青岛市", "大理市", "朝阳市") and unsuffixed entries ("恩施", "拉萨").
 */
export function buildCitySearchVariants(rawCity: string): string[] {
  const clean = toSimplifiedChinese(rawCity || '').trim();
  if (!clean) return [];
  const hasCjk = /[\u4e00-\u9fff]/u.test(clean);
  if (!hasCjk) return [clean];

  const variants: string[] = [];
  const pushUnique = (v: string) => {
    if (v && !variants.includes(v)) variants.push(v);
  };

  pushUnique(clean);
  if (clean.endsWith('市') && clean.length > 2) {
    pushUnique(clean.slice(0, -1));
  } else if (!/(区|县|州|省|盟|旗|镇|乡)$/u.test(clean)) {
    pushUnique(`${clean}市`);
  }
  return variants;
}

interface MergedGeoRecord {
  id: string;
  zh?: OpenMeteoGeoRow;
  en?: OpenMeteoGeoRow;
}

function matchesCountry(rec: MergedGeoRecord, targetCode: string, targetCountryRaw: string): boolean {
  const code = (rec.zh?.country_code || rec.en?.country_code || '').trim().toUpperCase();
  if (targetCode && code) {
    if (code === targetCode) return true;
    // Allow CN to match HK/MO/TW if user searched 中国
    if (targetCode === 'CN' && (code === 'HK' || code === 'MO' || code === 'TW')) return true;
  }
  if (!targetCountryRaw) return false;
  const want = toSimplifiedChinese(targetCountryRaw).trim().toLowerCase();
  const haystacks = [
    toSimplifiedChinese(rec.zh?.country || '').toLowerCase(),
    (rec.en?.country || '').toLowerCase(),
    normalizeCountryDisplay(rec.zh?.country || rec.en?.country, code).toLowerCase(),
    code.toLowerCase(),
  ].filter(Boolean);
  return haystacks.some((h) => h === want || h.includes(want) || want.includes(h));
}

function matchRegionStrength(rec: MergedGeoRecord, targetRegionRaw: string): 'admin1' | 'admin2' | 'none' {
  if (!targetRegionRaw) return 'none';
  const wantCanon = canonicalizeRegionToken(targetRegionRaw);
  const wantClean = stripAdminSuffix(targetRegionRaw).toLowerCase();

  const checkField = (raw?: string): boolean => {
    if (!raw) return false;
    const simp = toSimplifiedChinese(raw).trim();
    const fieldCanon = canonicalizeRegionToken(simp);
    if (wantCanon && fieldCanon && wantCanon === fieldCanon) return true;
    const fieldClean = stripAdminSuffix(simp).toLowerCase();
    if (!fieldClean || !wantClean) return false;
    if (fieldClean === wantClean) return true;
    if (wantClean.length >= 2 && (fieldClean.includes(wantClean) || wantClean.includes(fieldClean))) {
      return true;
    }
    return false;
  };

  if (checkField(rec.zh?.admin1) || checkField(rec.en?.admin1)) return 'admin1';
  if (checkField(rec.zh?.admin2) || checkField(rec.en?.admin2)) return 'admin2';
  // Also allow municipality name match (e.g. searching region="重庆" city="渝中区" where admin1="重庆市")
  if (checkField(rec.zh?.name) || checkField(rec.en?.name)) return 'admin2';
  return 'none';
}

function scoreFeatureCode(code?: string): number {
  switch ((code || '').toUpperCase()) {
    case 'PPLC':
      return 74;
    case 'PPLA':
      return 64;
    case 'PPLA2':
      return 56;
    case 'PPLA3':
      return 40;
    case 'PPLA4':
      return 26;
    case 'PPL':
    case 'PPLX':
      return 12;
    case 'ISL':
    case 'MT':
    case 'HLL':
    case 'AIRP':
    case 'AIRF':
    case 'PRK':
    case 'RES':
    case 'STN':
      return -48;
    default:
      return 0;
  }
}

/**
 * Ranks merged bilingual Open-Meteo records and converts them to clean Simplified Chinese `WeatherLocationCandidate[]`.
 */
export function rankWeatherGeoCandidates(
  records: Array<{ zh?: OpenMeteoGeoRow; en?: OpenMeteoGeoRow }>,
  input: WeatherLocationSearchInput
): WeatherLocationCandidate[] {
  if (!records.length) return [];
  const parsed = parseWeatherLocationQuery(input);
  const cleanCityQuery = stripAdminSuffix(parsed.city).toLowerCase();
  const hasCjkCity = /[\u4e00-\u9fff]/u.test(parsed.city);

  const normalizedRecords: MergedGeoRecord[] = [];
  for (const r of records) {
    const base = r.zh ?? r.en;
    if (!base || typeof base.latitude !== 'number' || typeof base.longitude !== 'number') continue;
    const id = base.id != null ? String(base.id) : `${base.latitude.toFixed(3)},${base.longitude.toFixed(3)}`;
    normalizedRecords.push({ id, zh: r.zh, en: r.en });
  }

  const hasCountryFilter = Boolean(parsed.country || parsed.countryCodeHint);
  const anyCountryMatch =
    hasCountryFilter &&
    normalizedRecords.some((rec) => matchesCountry(rec, parsed.countryCodeHint, parsed.country));

  const hasRegionFilter = Boolean(parsed.region);
  const anyRegionMatch =
    hasRegionFilter &&
    normalizedRecords.some((rec) => matchRegionStrength(rec, parsed.region) !== 'none');

  const scored = normalizedRecords.map((rec) => {
    const primary = rec.zh ?? rec.en!;
    const featureCode = (primary.feature_code || rec.en?.feature_code || '').toUpperCase();
    const pop = primary.population ?? rec.en?.population;
    const countryCode = (primary.country_code || rec.en?.country_code || '').toUpperCase();

    let score = scoreFeatureCode(featureCode);
    if (typeof pop === 'number' && pop > 0) {
      score += Math.log10(pop) * 15;
    }

    // Name equivalence match (check both zh and en names)
    const candidateNames = [
      stripAdminSuffix(rec.zh?.name || '').toLowerCase(),
      toSimplifiedChinese(rec.zh?.name || '').trim().toLowerCase(),
      stripAdminSuffix(rec.en?.name || '').toLowerCase(),
      (rec.en?.name || '').trim().toLowerCase(),
    ].filter(Boolean);

    if (cleanCityQuery) {
      if (candidateNames.some((n) => n === cleanCityQuery)) {
        score += 26;
      } else if (candidateNames.some((n) => n.startsWith(cleanCityQuery))) {
        score += 14;
      } else if (candidateNames.some((n) => n.includes(cleanCityQuery))) {
        score += 7;
      }
    }

    // Country filter & boost
    if (hasCountryFilter) {
      if (matchesCountry(rec, parsed.countryCodeHint, parsed.country)) {
        score += 90;
      } else if (anyCountryMatch) {
        score -= 120;
      }
    } else if (hasCjkCity && !hasRegionFilter && countryCode === 'CN') {
      // Bare Chinese query with no explicit overseas hint prefers domestic cities gently
      score += 14;
    }

    // Region (Province / State) filter & boost
    if (hasRegionFilter) {
      const regMatch = matchRegionStrength(rec, parsed.region);
      if (regMatch === 'admin1') {
        score += 95;
      } else if (regMatch === 'admin2') {
        score += 58;
      } else if (anyRegionMatch) {
        score -= 90;
      }
    }

    const rawDisplayCity = normalizeCityDisplay(rec.zh?.name || rec.en?.name || parsed.city, countryCode);
    const rawDisplayRegion = normalizeRegionDisplay(
      rec.zh?.admin1 || rec.en?.admin1 || '',
      countryCode
    );
    const pair = normalizeChinaMunicipalityPair(rawDisplayCity, rawDisplayRegion, countryCode);
    const displayCountry = normalizeCountryDisplay(rec.zh?.country || rec.en?.country || '', countryCode);

    const candidate: WeatherLocationCandidate = {
      id: rec.id,
      city: pair.city || rawDisplayCity,
      region: pair.region,
      country: displayCountry,
      countryCode,
      featureCode,
      levelLabel: formatFeatureLevelLabel(featureCode),
      population: typeof pop === 'number' && pop > 0 ? pop : undefined,
      lat: primary.latitude,
      lon: primary.longitude,
    };
    return { candidate, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.candidate.population ?? 0) - (a.candidate.population ?? 0);
  });

  // Deduplicate identical display tuples at virtually the same coordinates
  const seenKey = new Set<string>();
  const deduped: WeatherLocationCandidate[] = [];
  for (const item of scored) {
    const c = item.candidate;
    const key = `${c.city}|${c.region}|${c.countryCode}|${c.lat.toFixed(1)},${c.lon.toFixed(1)}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    deduped.push(c);
  }
  return deduped;
}

/**
 * Global & domestic multi-variant bilingual Open-Meteo candidate search.
 * - Expands Chinese city names with/without `市` suffix (`count=15&language=zh`)
 * - Concurrently queries `language=zh` & `language=en` whenever Latin letters or overseas hints appear,
 *   merging by GeoNames `id` so bilingual filtering works and display names are always zh-Hans!
 */
export async function searchOpenMeteoCandidates(
  input: WeatherLocationSearchInput,
  getJson: WeatherGeoJsonFetcher,
  limit = 8
): Promise<WeatherLocationCandidate[]> {
  const parsed = parseWeatherLocationQuery(input);
  if (!parsed.city) return [];

  const variants = buildCitySearchVariants(parsed.city);
  if (!variants.length) return [];

  const hasLatin = /[a-zA-Z]/.test(`${parsed.city} ${parsed.region} ${parsed.country}`);
  const isLikelyOverseas = Boolean(parsed.countryCodeHint && parsed.countryCodeHint !== 'CN');
  const needEnglish = hasLatin || isLikelyOverseas;

  const merged = new Map<string, { zh?: OpenMeteoGeoRow; en?: OpenMeteoGeoRow }>();

  const ingest = (lang: 'zh' | 'en', rows?: OpenMeteoGeoRow[]) => {
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (!row || typeof row.latitude !== 'number' || typeof row.longitude !== 'number') continue;
      const key = row.id != null ? String(row.id) : `${row.latitude.toFixed(3)},${row.longitude.toFixed(3)}`;
      const entry = merged.get(key) ?? {};
      if (lang === 'zh') {
        if (!entry.zh) entry.zh = row;
      } else {
        if (!entry.en) entry.en = row;
      }
      merged.set(key, entry);
    }
  };

  const buildUrl = (q: string, lang: 'zh' | 'en', countryCode?: string) =>
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=15&language=${lang}&format=json` +
    (countryCode ? `&countryCode=${encodeURIComponent(countryCode)}` : '');

  const tasks: Promise<void>[] = [];
  for (const q of variants) {
    tasks.push(
      getJson<{ results?: OpenMeteoGeoRow[] }>(buildUrl(q, 'zh', parsed.countryCodeHint || undefined), 4800)
        .then((res) => ingest('zh', res?.results))
        .catch(() => undefined)
    );
    if (needEnglish) {
      tasks.push(
        getJson<{ results?: OpenMeteoGeoRow[] }>(buildUrl(q, 'en', parsed.countryCodeHint || undefined), 4800)
          .then((res) => ingest('en', res?.results))
          .catch(() => undefined)
      );
    }
  }
  await Promise.all(tasks);

  // Fallback without countryCode restriction if filtered query yielded zero hits (e.g. Hong Kong under CN)
  if (merged.size === 0 && parsed.countryCodeHint) {
    const fallbackTasks: Promise<void>[] = [];
    for (const q of variants) {
      fallbackTasks.push(
        getJson<{ results?: OpenMeteoGeoRow[] }>(buildUrl(q, 'zh'), 4800)
          .then((res) => ingest('zh', res?.results))
          .catch(() => undefined)
      );
      if (needEnglish) {
        fallbackTasks.push(
          getJson<{ results?: OpenMeteoGeoRow[] }>(buildUrl(q, 'en'), 4800)
            .then((res) => ingest('en', res?.results))
            .catch(() => undefined)
        );
      }
    }
    await Promise.all(fallbackTasks);
  }

  return rankWeatherGeoCandidates([...merged.values()], input).slice(0, Math.max(1, limit));
}

/**
 * Reverse geocodes `(lat, lon)` into guaranteed Simplified Chinese (`localityLanguage=zh-Hans` + ISO-3166-2 + `toSimplifiedChinese`),
 * fixing China municipality inversion ("渝中区 · 重庆" -> `{ city: "重庆", region: "渝中区" }`).
 */
export async function reverseGeocodeZhHans(
  lat: number,
  lon: number,
  getJson: WeatherGeoJsonFetcher
): Promise<{ city: string; region: string; country: string; countryCode: string } | null> {
  const data = await getJson<{
    city?: string;
    locality?: string;
    principalSubdivision?: string;
    principalSubdivisionCode?: string;
    countryName?: string;
    countryCode?: string;
  }>(
    `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=zh-Hans`,
    3800
  );
  if (!data) return null;

  const countryCode = (data.countryCode || '').trim().toUpperCase();
  const region = normalizeRegionDisplay(
    data.principalSubdivision || '',
    countryCode,
    data.principalSubdivisionCode
  );
  const rawCity = (data.city || data.locality || '').trim();
  const pair = normalizeChinaMunicipalityPair(rawCity || region, region, countryCode);
  const country = normalizeCountryDisplay(data.countryName || '', countryCode);

  if (!pair.city && !pair.region) return null;
  return {
    city: pair.city || pair.region,
    region: pair.region,
    country,
    countryCode,
  };
}

/**
 * When reverse-geocoding times out and an IP geolocation provider returns English names (e.g. "Qingdao", "Shandong"),
 * enriches into Simplified Chinese via Open-Meteo `language=zh` verified strictly by coordinate proximity (< 1.2°).
 */
export async function enrichIpLocationWithZhHans(
  raw: {
    lat: number;
    lon: number;
    city?: string;
    region?: string;
    country?: string;
    countryCode?: string;
  },
  getJson: WeatherGeoJsonFetcher
): Promise<{ city: string; region: string; country: string; countryCode: string }> {
  const countryCode = (raw.countryCode || '').trim().toUpperCase();
  const baseRegion = normalizeRegionDisplay(raw.region || '', countryCode);
  const baseCountry = normalizeCountryDisplay(raw.country || '', countryCode);
  const rawCity = toSimplifiedChinese(raw.city || '').trim();

  // If city is already CJK, normalize directly without an extra network roundtrip
  if (rawCity && /[\u4e00-\u9fff]/u.test(rawCity)) {
    const pair = normalizeChinaMunicipalityPair(rawCity, baseRegion, countryCode);
    return {
      city: pair.city || rawCity,
      region: pair.region,
      country: baseCountry,
      countryCode,
    };
  }

  // Try Open-Meteo `language=zh` lookup verified by tight coordinate distance (< 1.2 degrees)
  if (rawCity) {
    try {
      const url =
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(rawCity)}&count=10&language=zh&format=json` +
        (countryCode ? `&countryCode=${encodeURIComponent(countryCode)}` : '');
      const res = await getJson<{ results?: OpenMeteoGeoRow[] }>(url, 3800);
      const rows = Array.isArray(res?.results) ? res.results : [];
      let bestRow: OpenMeteoGeoRow | null = null;
      let bestDist = 1.2;
      for (const row of rows) {
        if (typeof row.latitude !== 'number' || typeof row.longitude !== 'number') continue;
        const dist = Math.hypot(row.latitude - raw.lat, row.longitude - raw.lon);
        if (dist < bestDist) {
          bestDist = dist;
          bestRow = row;
        }
      }
      if (bestRow) {
        const hitCode = (bestRow.country_code || countryCode).toUpperCase();
        const hitRegion = normalizeRegionDisplay(bestRow.admin1 || baseRegion, hitCode);
        const pair = normalizeChinaMunicipalityPair(bestRow.name || rawCity, hitRegion, hitCode);
        return {
          city: pair.city || normalizeCityDisplay(bestRow.name || rawCity, hitCode),
          region: pair.region,
          country: normalizeCountryDisplay(bestRow.country || baseCountry, hitCode),
          countryCode: hitCode,
        };
      }
    } catch {
      // keep fallback below
    }
  }

  const pair = normalizeChinaMunicipalityPair(rawCity || baseRegion || '本地', baseRegion, countryCode);
  return {
    city: pair.city || '本地',
    region: pair.region,
    country: baseCountry,
    countryCode,
  };
}

/** Validates whether a saved location object has usable finite coordinates and a display city name. */
export function isValidSavedWeatherLocation(loc: unknown): loc is SavedWeatherLocation {
  if (!loc || typeof loc !== 'object') return false;
  const o = loc as Record<string, unknown>;
  return (
    typeof o.city === 'string' &&
    o.city.trim().length > 0 &&
    typeof o.lat === 'number' &&
    Number.isFinite(o.lat) &&
    o.lat >= -90 &&
    o.lat <= 90 &&
    typeof o.lon === 'number' &&
    Number.isFinite(o.lon) &&
    o.lon >= -180 &&
    o.lon <= 180
  );
}
