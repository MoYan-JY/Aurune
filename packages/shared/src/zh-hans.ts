// SPDX-License-Identifier: GPL-3.0-only
// Full Traditional -> Simplified Chinese (zh-Hans) normalizer powered by ISC `chinese-s2t` (2553+ standard mappings)
// augmented with geographic variant & phrase corrections so domestic & overseas place names NEVER leak Traditional forms.

import zhData from 'chinese-s2t/lang/zh.js';

/**
 * Unambiguous geographic & common traditional/variant single-character overrides
 * that `chinese-s2t` leaves untouched or maps to non-mainland variants (e.g. 臺->台, 瀋->沈, 裡/裏->里, 崑->昆, 峯->峰, 羣->群, 恆->恒).
 */
const EXTRA_TRAD_TO_SIMP: Record<string, string> = {
  臺: '台',
  檯: '台',
  颱: '台',
  瀋: '沈',
  裡: '里',
  裏: '里',
  崑: '昆',
  崙: '仑',
  峯: '峰',
  羣: '群',
  恆: '恒',
  衛: '卫',
  啓: '启',
  啟: '启',
  衆: '众',
  綫: '线',
  蹟: '迹',
  祕: '秘',
  採: '采',
  穀: '谷',
  彙: '汇',
  滙: '汇',
  昇: '升',
  邨: '村',
  溼: '湿',
  汙: '污',
  豔: '艳',
  麪: '面',
  麵: '面',
  嶽: '岳',
  岡: '冈',
  崗: '岗',
  鐘: '钟',
  鍾: '钟',
  餘: '余',
  雲: '云',
  鬱: '郁',
  沖: '冲',
  準: '准',
  範: '范',
  鬆: '松',
  週: '周',
  遊: '游',
  湧: '涌',
  迴: '回',
  閒: '闲',
  併: '并',
  並: '并',
  祇: '只',
  係: '系',
  繫: '系',
  製: '制',
  築: '筑',
  註: '注',
  據: '据',
  誌: '志',
  徵: '征',
  緻: '致',
  錶: '表',
  託: '托',
  佔: '占',
  佈: '布',
  剋: '克',
  曆: '历',
  歷: '历',
  復: '复',
  複: '复',
  劃: '划',
  畫: '画',
  發: '发',
  髮: '发',
  後: '后',
  島: '岛',
  峽: '峡',
  灣: '湾',
  區: '区',
  縣: '县',
  鎮: '镇',
  鄉: '乡',
  廳: '厅',
  館: '馆',
  廣: '广',
  慶: '庆',
  蘭: '兰',
  寧: '宁',
  蘇: '苏',
  華: '华',
  漢: '汉',
  陽: '阳',
  陰: '阴',
  齊: '齐',
  烏: '乌',
  魯: '鲁',
  溫: '温',
  舊: '旧',
  聖: '圣',
  奧: '奥',
  爾: '尔',
  羅: '罗',
  馬: '马',
  亞: '亚',
  歐: '欧',
  國: '国',
  東: '东',
  遼: '辽',
  陝: '陕',
  貴: '贵',
  濱: '滨',
  賓: '宾',
  紐: '纽',
  約: '约',
  磯: '矶',
  倫: '伦',
  愛: '爱',
  維: '维',
  薩: '萨',
  達: '达',
  萊: '莱',
  麥: '麦',
  橫: '横',
  櫻: '樱',
  繩: '绳',
};

/** Multi-character geographic phrase corrections applied after single-char conversion. */
const GEO_PHRASE_FIXES: ReadonlyArray<readonly [RegExp, string]> = [
  [/渖阳/g, '沈阳'],
  [/渖河/g, '沈河'],
  [/渖北/g, '沈北'],
  [/臺湾/g, '台湾'],
  [/臺北/g, '台北'],
  [/臺中/g, '台中'],
  [/臺南/g, '台南'],
  [/臺东/g, '台东'],
  [/烟臺/g, '烟台'],
  [/邢臺/g, '邢台'],
  [/丰臺/g, '丰台'],
  [/内蒙(?!古)/g, '内蒙古'],
];

const TRAD_CHAR_MAP: Map<string, string> = (() => {
  const map = new Map<string, string>();
  const trad = zhData?.T ?? '';
  const simp = zhData?.S ?? '';
  const len = Math.min(trad.length, simp.length);
  for (let i = 0; i < len; i += 1) {
    const t = trad[i];
    const s = simp[i];
    if (t && s && t !== s) {
      map.set(t, s);
    }
  }
  for (const [t, s] of Object.entries(EXTRA_TRAD_TO_SIMP)) {
    if (t.length === 1 && s.length === 1) {
      map.set(t, s);
    }
  }
  return map;
})();

/** Total unique Traditional -> Simplified character entries loaded in the converter table. */
export const ZH_HANS_MAPPING_COUNT: number = TRAD_CHAR_MAP.size;

/**
 * Converts Traditional Chinese (zh-Hant / Hong Kong / Taiwan variants) into standard Mainland Simplified Chinese (zh-Hans).
 * Leaves ASCII, Latin, Kana, Hangul, and already-Simplified text untouched in O(n) time.
 */
export function toSimplifiedChinese(input: string): string {
  if (!input || typeof input !== 'string') return '';
  let changed = false;
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const mapped = TRAD_CHAR_MAP.get(ch);
    if (mapped) {
      out += mapped;
      changed = true;
    } else {
      out += ch;
    }
  }
  let res = changed ? out : input;
  for (const [pattern, replacement] of GEO_PHRASE_FIXES) {
    if (pattern.test(res)) {
      res = res.replace(pattern, replacement);
    }
  }
  return res;
}
