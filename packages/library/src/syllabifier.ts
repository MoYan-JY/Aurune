// SPDX-License-Identifier: GPL-3.0-only

import type { LyricLine, LyricWord } from '@meloharbor/shared';

export type SyllableLang = 'zh' | 'en' | 'ja' | 'ko' | 'other';

export interface SyllableAtom {
  text: string;
  /** Grapheme/codepoint index start within the input text (`Array.from(text)` indexing) */
  charStart: number;
  /** Grapheme/codepoint index end (exclusive) */
  charEnd: number;
  /** True for punctuation, brackets, whitespace, symbols — NEVER steals sung duration */
  isNonSpoken: boolean;
  lang: SyllableLang;
  /** Physiological relative duration weight for DP priors (0 for non-spoken) */
  weight: number;
}

export interface CoarseVerbatimWordHit {
  wordIndex: number;
  word: LyricWord;
  durationMs: number;
  syllables: SyllableAtom[];
}

const HANZI_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const HANGUL_RE = /[\uac00-\ud7af]/;
const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff]/;
const SMALL_YOON_KANA_RE = /[ゃゅょぁぃぅぇぉャュョァィゥェォゎヮ]/;
const KANA_EXTEND_RE = /[ーっッ]/;
const LATIN_WORD_CHAR_RE = /[A-Za-z'’]/;
const NON_SPOKEN_RE = /^[\s\p{P}\p{S}]$/u;

const LIGHT_ZH_PARTICLES = new Set(['的', '了', '呢', '吗', '吧', '啊', '呀', '着', '过', '么', '得', '地']);

/**
 * High-frequency English irregular / lyrical exception syllabification dictionary.
 * Keys are lowercase; output segments preserve exact input casing via length slicing.
 */
const EN_SYLLABLE_EXCEPTIONS: Record<string, string[]> = {
  // Core specification & irregular benchmarks
  beautiful: ['beau', 'ti', 'ful'],
  beautifully: ['beau', 'ti', 'ful', 'ly'],
  through: ['through'],
  throughout: ['through', 'out'],
  unbelievable: ['un', 'be', 'liev', 'a', 'ble'],
  believable: ['be', 'liev', 'a', 'ble'],
  believe: ['be', 'lieve'],
  believing: ['be', 'liev', 'ing'],
  believed: ['be', 'lieved'],
  // Silent-gh / silent-e / monosyllabic traps
  though: ['though'],
  thought: ['thought'],
  thoughts: ['thoughts'],
  brought: ['brought'],
  caught: ['caught'],
  taught: ['taught'],
  laugh: ['laugh'],
  laughed: ['laughed'],
  cough: ['cough'],
  rough: ['rough'],
  tough: ['tough'],
  enough: ['e', 'nough'],
  breathe: ['breathe'],
  breathing: ['breath', 'ing'],
  clothes: ['clothes'],
  where: ['where'],
  there: ['there'],
  their: ['their'],
  whose: ['whose'],
  whole: ['whole'],
  while: ['while'],
  white: ['white'],
  write: ['write'],
  smile: ['smile'],
  shine: ['shine'],
  fire: ['fire'],
  hour: ['hour'],
  hours: ['hours'],
  our: ['our'],
  ours: ['ours'],
  your: ['your'],
  yours: ['yours'],
  youre: ['youre'],
  "you're": ["you're"],
  world: ['world'],
  heart: ['heart'],
  love: ['love'],
  loved: ['loved'],
  loves: ['loves'],
  change: ['change'],
  changed: ['changed'],
  strange: ['strange'],
  voice: ['voice'],
  choice: ['choice'],
  noise: ['noise'],
  dream: ['dream'],
  dreams: ['dreams'],
  dreamed: ['dreamed'],
  night: ['night'],
  nights: ['nights'],
  light: ['light'],
  lights: ['lights'],
  bright: ['bright'],
  flight: ['flight'],
  sight: ['sight'],
  might: ['might'],
  right: ['right'],
  tight: ['tight'],
  fight: ['fight'],
  high: ['high'],
  sigh: ['sigh'],
  sky: ['sky'],
  eyes: ['eyes'],
  tears: ['tears'],
  years: ['years'],
  yeah: ['yeah'],
  ooh: ['ooh'],
  ahh: ['ahh'],
  woah: ['woah'],
  whoa: ['whoa'],
  // Common lyric polysyllables & hiatus/syllabic-le words
  every: ['ev', 'ery'],
  everything: ['ev', 'ery', 'thing'],
  everyone: ['ev', 'ery', 'one'],
  everybody: ['ev', 'ery', 'bod', 'y'],
  different: ['dif', 'fer', 'ent'],
  chocolate: ['choc', 'o', 'late'],
  favorite: ['fa', 'vo', 'rite'],
  favourite: ['fa', 'vou', 'rite'],
  evening: ['eve', 'ning'],
  quiet: ['qui', 'et'],
  poem: ['po', 'em'],
  chaos: ['cha', 'os'],
  create: ['cre', 'ate'],
  created: ['cre', 'a', 'ted'],
  idea: ['i', 'de', 'a'],
  ideas: ['i', 'de', 'as'],
  radio: ['ra', 'di', 'o'],
  video: ['vid', 'e', 'o'],
  piano: ['pi', 'an', 'o'],
  angel: ['an', 'gel'],
  angels: ['an', 'gels'],
  people: ['peo', 'ple'],
  little: ['lit', 'tle'],
  middle: ['mid', 'dle'],
  bottle: ['bot', 'tle'],
  simple: ['sim', 'ple'],
  purple: ['pur', 'ple'],
  bubble: ['bub', 'ble'],
  trouble: ['trou', 'ble'],
  double: ['dou', 'ble'],
  couple: ['cou', 'ple'],
  circle: ['cir', 'cle'],
  miracle: ['mir', 'a', 'cle'],
  invisible: ['in', 'vis', 'i', 'ble'],
  impossible: ['im', 'pos', 'si', 'ble'],
  possible: ['pos', 'si', 'ble'],
  terrible: ['ter', 'ri', 'ble'],
  horrible: ['hor', 'ri', 'ble'],
  wonderful: ['won', 'der', 'ful'],
  unstoppable: ['un', 'stop', 'pa', 'ble'],
  unforgettable: ['un', 'for', 'get', 'ta', 'ble'],
  comfortable: ['com', 'fort', 'a', 'ble'],
  forever: ['for', 'ev', 'er'],
  together: ['to', 'geth', 'er'],
  remember: ['re', 'mem', 'ber'],
  yesterday: ['yes', 'ter', 'day'],
  tomorrow: ['to', 'mor', 'row'],
  tonight: ['to', 'night'],
  today: ['to', 'day'],
  away: ['a', 'way'],
  always: ['al', 'ways'],
  never: ['nev', 'er'],
  heaven: ['heav', 'en'],
  seven: ['sev', 'en'],
  eleven: ['e', 'lev', 'en'],
  someone: ['some', 'one'],
  something: ['some', 'thing'],
  anything: ['an', 'y', 'thing'],
  nothing: ['noth', 'ing'],
  somewhere: ['some', 'where'],
  anywhere: ['an', 'y', 'where'],
  nowhere: ['no', 'where'],
  somebody: ['some', 'bod', 'y'],
  nobody: ['no', 'bod', 'y'],
  because: ['be', 'cause'],
  before: ['be', 'fore'],
  behind: ['be', 'hind'],
  between: ['be', 'tween'],
  beyond: ['be', 'yond'],
  without: ['with', 'out'],
  within: ['with', 'in'],
  another: ['an', 'oth', 'er'],
  brother: ['broth', 'er'],
  mother: ['moth', 'er'],
  father: ['fa', 'ther'],
  other: ['oth', 'er'],
  over: ['o', 'ver'],
  under: ['un', 'der'],
  water: ['wa', 'ter'],
  after: ['af', 'ter'],
  better: ['bet', 'ter'],
  letter: ['let', 'ter'],
  lover: ['lov', 'er'],
  heartbreak: ['heart', 'break'],
  heartbeat: ['heart', 'beat'],
  sunshine: ['sun', 'shine'],
  moonlight: ['moon', 'light'],
  starlight: ['star', 'light'],
  midnight: ['mid', 'night'],
  daylight: ['day', 'light'],
  paradise: ['par', 'a', 'dise'],
  melody: ['mel', 'o', 'dy'],
  harmony: ['har', 'mo', 'ny'],
  symphony: ['sym', 'pho', 'ny'],
  memory: ['mem', 'o', 'ry'],
  memories: ['mem', 'o', 'ries'],
  destiny: ['des', 'ti', 'ny'],
  energy: ['en', 'er', 'gy'],
  mystery: ['mys', 'ter', 'y'],
  history: ['his', 'to', 'ry'],
  family: ['fam', 'i', 'ly'],
  finally: ['fi', 'nal', 'ly'],
  actually: ['ac', 'tu', 'al', 'ly'],
  usually: ['u', 'su', 'al', 'ly'],
  suddenly: ['sud', 'den', 'ly'],
  lonely: ['lone', 'ly'],
  only: ['on', 'ly'],
  really: ['re', 'al', 'ly'],
  baby: ['ba', 'by'],
  maybe: ['may', 'be'],
  crazy: ['cra', 'zy'],
  lady: ['la', 'dy'],
  story: ['sto', 'ry'],
  sorry: ['sor', 'ry'],
  happy: ['hap', 'py'],
  pretty: ['pret', 'ty'],
  ready: ['read', 'y'],
  heavy: ['heav', 'y'],
  empty: ['emp', 'ty'],
  city: ['cit', 'y'],
  party: ['par', 'ty'],
  body: ['bod', 'y'],
  money: ['mon', 'ey'],
  honey: ['hon', 'ey'],
  ocean: ['o', 'cean'],
  emotion: ['e', 'mo', 'tion'],
  motion: ['mo', 'tion'],
  station: ['sta', 'tion'],
  nation: ['na', 'tion'],
  attention: ['at', 'ten', 'tion'],
  direction: ['di', 'rec', 'tion'],
  reflection: ['re', 'flec', 'tion'],
  connection: ['con', 'nec', 'tion'],
  perfection: ['per', 'fec', 'tion'],
  imagination: ['i', 'mag', 'i', 'na', 'tion'],
  destination: ['des', 'ti', 'na', 'tion'],
  alone: ['a', 'lone'],
  alive: ['a', 'live'],
  awake: ['a', 'wake'],
  around: ['a', 'round'],
  again: ['a', 'gain'],
  against: ['a', 'gainst'],
  about: ['a', 'bout'],
  above: ['a', 'bove'],
  across: ['a', 'cross'],
  almost: ['al', 'most'],
  already: ['al', 'read', 'y'],
  although: ['al', 'though'],
  amazing: ['a', 'maz', 'ing'],
  shadow: ['shad', 'ow'],
  window: ['win', 'dow'],
  follow: ['fol', 'low'],
  sorrow: ['sor', 'row'],
  yellow: ['yel', 'low'],
  pillow: ['pil', 'low'],
  rainbow: ['rain', 'bow'],
  diamond: ['dia', 'mond'],
  silence: ['si', 'lence'],
  distance: ['dis', 'tance'],
  moment: ['mo', 'ment'],
  broken: ['bro', 'ken'],
  open: ['o', 'pen'],
  frozen: ['fro', 'zen'],
  chosen: ['cho', 'sen'],
  golden: ['gold', 'en'],
  fallen: ['fall', 'en'],
  universe: ['u', 'ni', 'verse'],
  galaxy: ['gal', 'ax', 'y'],
  gravity: ['grav', 'i', 'ty'],
  eternity: ['e', 'ter', 'ni', 'ty'],
  infinity: ['in', 'fin', 'i', 'ty'],
  reality: ['re', 'al', 'i', 'ty'],
  velocity: ['ve', 'loc', 'i', 'ty'],
  electricity: ['e', 'lec', 'tric', 'i', 'ty'],
  being: ['be', 'ing'],
  seeing: ['see', 'ing'],
  going: ['go', 'ing'],
  doing: ['do', 'ing'],
  knowing: ['know', 'ing'],
  showing: ['show', 'ing'],
  growing: ['grow', 'ing'],
  flowing: ['flow', 'ing'],
  glowing: ['glow', 'ing'],
  flying: ['fly', 'ing'],
  crying: ['cry', 'ing'],
  trying: ['try', 'ing'],
  dying: ['dy', 'ing'],
  lying: ['ly', 'ing'],
};

/** Legal English syllable-initial consonant clusters for Maximal Onset Principle (MOP). */
const VALID_ENGLISH_ONSETS = new Set([
  'b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm', 'n', 'p', 'q', 'r', 's', 't', 'v', 'w', 'x', 'y', 'z',
  'bl', 'br', 'ch', 'cl', 'cr', 'dr', 'dw', 'fl', 'fr', 'gh', 'gl', 'gr', 'kn', 'ph', 'pl', 'pr', 'qu',
  'sc', 'sh', 'sk', 'sl', 'sm', 'sn', 'sp', 'st', 'sw', 'th', 'tr', 'tw', 'wh', 'wr',
  'chr', 'phr', 'sch', 'scr', 'shr', 'sph', 'spl', 'spr', 'squ', 'str', 'thr',
]);

/** Vowel pairs that split across two syllables in English (hiatus). */
const HIATUS_PAIRS = new Set(['ia', 'io', 'iu', 'eo', 'ua', 'uo', 'ao', 'ae', 'oe', 'ii']);

function isVowelChar(ch: string, idx: number, lower: string): boolean {
  if (ch === 'a' || ch === 'e' || ch === 'i' || ch === 'o') return true;
  if (ch === 'u') {
    // In `qu` + vowel (e.g. quiet, queen, question), `u` acts as glide onset /w/
    if (idx > 0 && lower[idx - 1] === 'q' && idx + 1 < lower.length && /[aeiouy]/.test(lower[idx + 1])) {
      return false;
    }
    return true;
  }
  if (ch === 'y') {
    // Word-initial `y` before vowel (yes, you, young) is a consonant glide
    if (idx === 0 && lower.length > 1 && /[aeiou]/.test(lower[1])) return false;
    // Intervocalic `y` (beyond, kayak) is a consonant glide
    if (idx > 0 && idx + 1 < lower.length && /[aeiou]/.test(lower[idx - 1]) && /[aeiou]/.test(lower[idx + 1])) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Slices `original` according to reference lowercase syllable lengths, guaranteeing
 * exact original case preservation and lossless round-trip concatenation.
 */
function sliceWithOriginalCase(original: string, lowerParts: string[]): string[] {
  const totalRef = lowerParts.reduce((a, b) => a + b.length, 0);
  if (totalRef !== original.length) return [original];
  const out: string[] = [];
  let pos = 0;
  for (const part of lowerParts) {
    out.push(original.slice(pos, pos + part.length));
    pos += part.length;
  }
  return out;
}

/**
 * Splits a single English word into deterministic spoken syllables using:
 * 1. Curated high-frequency exception dictionary (preserving original casing)
 * 2. Vowel-nucleus identification with diphthong/hiatus separation
 * 3. Silent-e / silent-ed / silent-es & syllabic `-le` rules
 * 4. Maximal Onset Principle (MOP) consonant-cluster splitting
 */
export function syllabifyEnglishWord(word: string): string[] {
  if (!word) return [];
  const lower = word.toLowerCase();

  // Direct exception dictionary hit
  const dictHit = EN_SYLLABLE_EXCEPTIONS[lower];
  if (dictHit) {
    return sliceWithOriginalCase(word, dictHit);
  }

  // Handle common apostrophe contractions gracefully (e.g. don't, can't, I'm, won't)
  const stripped = lower.replace(/['’]/g, '');
  if (stripped.length <= 3) return [word];

  // Handle possessive `'s` or contraction `'ll` / `'ve` / `'re` / `'d` / `'m` / `'t`
  const aposIdx = lower.search(/['’]/);
  if (aposIdx > 0 && aposIdx < lower.length - 1) {
    const suffix = lower.slice(aposIdx + 1);
    if (suffix === 't' || suffix === 's' || suffix === 'm' || suffix === 'd' || suffix === 'll' || suffix === 've' || suffix === 're') {
      const stem = word.slice(0, aposIdx);
      const stemSyls = syllabifyEnglishWord(stem);
      if (stemSyls.length > 0) {
        // Attach contraction to final syllable (unless sibilant + 's or -n't? In singing, don't=1, didn't=2 via stem)
        if (suffix === 't' && lower.endsWith("n't") && aposIdx >= 2 && !/[aeiouy]/.test(lower[aposIdx - 2])) {
          // e.g. didn't -> did + n't, couldn't -> could + n't
          const base = word.slice(0, aposIdx - 1);
          const baseSyls = syllabifyEnglishWord(base);
          return [...baseSyls, word.slice(aposIdx - 1)];
        }
        stemSyls[stemSyls.length - 1] += word.slice(aposIdx);
        return stemSyls;
      }
    }
  }

  // 1. Collect vowel nucleus intervals [start, end)
  interface Nucleus {
    start: number;
    end: number;
  }
  const nuclei: Nucleus[] = [];
  let i = 0;
  while (i < lower.length) {
    if (!isVowelChar(lower[i], i, lower)) {
      i++;
      continue;
    }
    const start = i;
    i++;
    while (i < lower.length && isVowelChar(lower[i], i, lower)) {
      const pair = lower[i - 1] + lower[i];
      // Check hiatus pair (except `tion`/`sion`/`cial`/`tial` where `i` is palatalized)
      const isPalatalSuffix =
        lower[i - 1] === 'i' &&
        start > 0 &&
        /[tscg]/.test(lower[start - 1]) &&
        (lower.slice(i - 1).startsWith('ion') ||
          lower.slice(i - 1).startsWith('ial') ||
          lower.slice(i - 1).startsWith('ious') ||
          lower.slice(i - 1).startsWith('ian'));
      if (!isPalatalSuffix && HIATUS_PAIRS.has(pair)) {
        break;
      }
      i++;
    }
    nuclei.push({ start, end: i });
  }

  if (nuclei.length <= 1) return [word];

  // 2. Filter silent trailing `-e`, `-es`, `-ed` nuclei
  const last = nuclei[nuclei.length - 1];
  const lastText = lower.slice(last.start, last.end);
  if (nuclei.length >= 2) {
    // Silent final `e` (e.g. make, love, smile, time, believe), EXCEPT consonant + `le` (table, able, simple)
    if (last.end === lower.length && lastText === 'e') {
      const prevChar = last.start > 0 ? lower[last.start - 1] : '';
      const prevPrev = last.start > 1 ? lower[last.start - 2] : '';
      const isSyllabicLe = prevChar === 'l' && prevPrev !== '' && !/[aeiouyl]/.test(prevPrev);
      if (!isSyllabicLe) {
        nuclei.pop();
      }
    } else if (last.end === lower.length - 1 && lastText === 'e' && lower[lower.length - 1] === 'd') {
      // Silent `-ed` unless preceded by `t` or `d` (e.g. waited, needed) or consonant+l (settled)
      const prevChar = last.start > 0 ? lower[last.start - 1] : '';
      const prevPrev = last.start > 1 ? lower[last.start - 2] : '';
      const isPronouncedEd = prevChar === 't' || prevChar === 'd' || (prevChar === 'l' && !/[aeiouyl]/.test(prevPrev));
      if (!isPronouncedEd) {
        nuclei.pop();
      }
    } else if (last.end === lower.length - 1 && lastText === 'e' && lower[lower.length - 1] === 's') {
      // Silent `-es` unless preceded by sibilants (`s, x, z, sh, ch, ge, ce`) or consonant+l
      const before = lower.slice(0, last.start);
      const isPronouncedEs = /(?:s|x|z|sh|ch|g|c)$/.test(before) || (/[^aeiouyl]l$/.test(before));
      if (!isPronouncedEs) {
        nuclei.pop();
      }
    }
  }

  if (nuclei.length <= 1) return [word];

  // 3. Split consonant clusters between adjacent nuclei via Maximal Onset Principle (MOP)
  const splitPoints: number[] = [];
  for (let k = 0; k < nuclei.length - 1; k++) {
    const leftEnd = nuclei[k].end;
    const rightStart = nuclei[k + 1].start;
    const cluster = lower.slice(leftEnd, rightStart);

    if (cluster.length === 0) {
      splitPoints.push(rightStart);
      continue;
    }

    // Special case: syllabic `-ble` / `-cle` / `-dle` / `-fle` / `-gle` / `-kle` / `-ple` / `-tle` / `-zle`
    const isFinalSyllabicLe =
      k === nuclei.length - 2 &&
      nuclei[k + 1].end === lower.length &&
      lower[nuclei[k + 1].start] === 'e' &&
      cluster.endsWith('l') &&
      cluster.length >= 2;
    if (isFinalSyllabicLe) {
      splitPoints.push(rightStart - 2);
      continue;
    }

    // Special case: `-tion` / `-sion` keeps `t`/`s` as onset
    if (
      k === nuclei.length - 2 &&
      (lower.slice(rightStart).startsWith('ion') || lower.slice(rightStart).startsWith('ian')) &&
      /[ts]$/.test(cluster)
    ) {
      splitPoints.push(rightStart - 1);
      continue;
    }

    // Double identical consonant splits in the middle (e.g. lit-tle, hap-py, sum-mer, bet-ter)
    if (cluster.length === 2 && cluster[0] === cluster[1]) {
      splitPoints.push(leftEnd + 1);
      continue;
    }

    // Maximal Onset Principle: take the largest valid English onset cluster for the right syllable
    let onsetLen = 1;
    const maxTry = Math.min(3, cluster.length);
    for (let len = maxTry; len >= 1; len--) {
      const candidateOnset = cluster.slice(cluster.length - len);
      if (VALID_ENGLISH_ONSETS.has(candidateOnset)) {
        onsetLen = len;
        break;
      }
    }
    // Keep prefix boundary clean for `un-`, `dis-`, `mis-`, `out-`, `sub-`
    if (k === 0 && leftEnd <= 3) {
      const prefixCandidate = lower.slice(0, leftEnd + (cluster.length - onsetLen));
      if (
        (lower.startsWith('un') && leftEnd === 1 && cluster.startsWith('n')) ||
        (lower.startsWith('in') && leftEnd === 1 && cluster.startsWith('n'))
      ) {
        splitPoints.push(2);
        continue;
      }
      if (prefixCandidate === 'dis' || prefixCandidate === 'mis' || prefixCandidate === 'sub') {
        splitPoints.push(3);
        continue;
      }
    }

    splitPoints.push(rightStart - onsetLen);
  }

  const out: string[] = [];
  let prev = 0;
  for (const sp of splitPoints) {
    const safeSp = Math.max(prev + 1, Math.min(word.length - 1, sp));
    if (safeSp > prev) {
      out.push(word.slice(prev, safeSp));
      prev = safeSp;
    }
  }
  if (prev < word.length) {
    out.push(word.slice(prev));
  }
  return out.length > 0 ? out : [word];
}

/**
 * Deterministic multi-language line syllabifier (Zero external heavy dependencies, 100% offline):
 * - Chinese Hanzi -> 1 SyllableAtom per character
 * - Korean Hangul -> 1 SyllableAtom per Hangul syllable block
 * - Japanese Kana -> merges Yoon (きゃ/しゃ/ちゅ/ティ...) and trailing `ー`/`っ`/`ッ` cleanly
 * - English -> dictionary + MOP + silent-e syllable splitting (`Beautiful` -> `Beau|ti|ful`)
 * - Punctuation & spaces -> `isNonSpoken: true`, `weight: 0` (never steals vocal duration)
 */
export function syllabifyLine(text: string): SyllableAtom[] {
  if (!text) return [];
  const chars = Array.from(text);
  const atoms: SyllableAtom[] = [];
  let i = 0;

  while (i < chars.length) {
    const ch = chars[i];

    // 1. Whitespace & punctuation -> non-spoken atom (zero sung duration!)
    if (NON_SPOKEN_RE.test(ch)) {
      atoms.push({
        text: ch,
        charStart: i,
        charEnd: i + 1,
        isNonSpoken: true,
        lang: 'other',
        weight: 0,
      });
      i++;
      continue;
    }

    // 2. Chinese Hanzi -> 1 syllable per character
    if (HANZI_RE.test(ch)) {
      atoms.push({
        text: ch,
        charStart: i,
        charEnd: i + 1,
        isNonSpoken: false,
        lang: 'zh',
        weight: LIGHT_ZH_PARTICLES.has(ch) ? 0.72 : 1.0,
      });
      i++;
      continue;
    }

    // 3. Korean Hangul -> 1 syllable per syllable block
    if (HANGUL_RE.test(ch)) {
      atoms.push({
        text: ch,
        charStart: i,
        charEnd: i + 1,
        isNonSpoken: false,
        lang: 'ko',
        weight: 1.0,
      });
      i++;
      continue;
    }

    // 4. Japanese Kana -> merge Yoon small kana (`きゃ/しゃ/ちゅ/ティ...`) + trailing `ー` / `っ` / `ッ`
    if (KANA_RE.test(ch)) {
      const start = i;
      let token = ch;
      i++;
      // Attach following small yoon/vowel kana (e.g. き + ゃ -> きゃ, テ + ィ -> ティ)
      while (i < chars.length && SMALL_YOON_KANA_RE.test(chars[i])) {
        token += chars[i];
        i++;
      }
      // Attach prolonged sound mark `ー` or geminate `っ`/`ッ` to this mora so they never form a ghost onset
      let extended = false;
      while (i < chars.length && KANA_EXTEND_RE.test(chars[i])) {
        if (chars[i] === 'ー') extended = true;
        token += chars[i];
        i++;
      }
      atoms.push({
        text: token,
        charStart: start,
        charEnd: i,
        isNonSpoken: false,
        lang: 'ja',
        weight: extended ? 1.35 : 1.0,
      });
      continue;
    }

    // 5. English / Latin word -> syllabify whole word then emit per-syllable atoms
    if (LATIN_WORD_CHAR_RE.test(ch) && ch !== "'" && ch !== '’') {
      const start = i;
      let word = ch;
      i++;
      while (i < chars.length && LATIN_WORD_CHAR_RE.test(chars[i])) {
        // Stop before trailing lone apostrophe followed by space/punctuation
        if ((chars[i] === "'" || chars[i] === '’') && (i + 1 >= chars.length || !/[A-Za-z]/.test(chars[i + 1]))) {
          break;
        }
        word += chars[i];
        i++;
      }
      const syls = syllabifyEnglishWord(word);
      let cursor = start;
      for (const s of syls) {
        const sLen = Array.from(s).length;
        atoms.push({
          text: s,
          charStart: cursor,
          charEnd: cursor + sLen,
          isNonSpoken: false,
          lang: 'en',
          weight: sLen <= 2 ? 0.78 : sLen >= 5 ? 1.18 : 0.96,
        });
        cursor += sLen;
      }
      continue;
    }

    // 6. Digits or other spoken characters (treat consecutive digits as 1 spoken atom per digit)
    atoms.push({
      text: ch,
      charStart: i,
      charEnd: i + 1,
      isNonSpoken: false,
      lang: 'other',
      weight: 0.9,
    });
    i++;
  }

  return atoms;
}

/**
 * Detects coarse multi-syllable word blocks in legacy QRC/YRC/KRC lines (duration > 520ms
 * and >= 2 spoken syllables) that benefit from sub-word syllable refinement within
 * the word's hard `[word.startMs, word.endMs]` boundaries.
 */
export function detectCoarseVerbatimWords(
  line: LyricLine,
  minDurationMs = 520
): CoarseVerbatimWordHit[] {
  if (!line || !Array.isArray(line.words) || line.words.length === 0) return [];
  const hits: CoarseVerbatimWordHit[] = [];
  for (let i = 0; i < line.words.length; i++) {
    const word = line.words[i];
    if (!word || !word.text) continue;
    const durationMs = (Number.isFinite(word.endMs) ? word.endMs : 0) - (Number.isFinite(word.startMs) ? word.startMs : 0);
    if (durationMs <= minDurationMs) continue;
    // Skip words already carrying fine-grained multi-syllable breakdown
    if (Array.isArray(word.syllables) && word.syllables.length >= 2) continue;
    const allAtoms = syllabifyLine(word.text);
    const spoken = allAtoms.filter((a) => !a.isNonSpoken);
    if (spoken.length >= 2) {
      hits.push({
        wordIndex: i,
        word,
        durationMs,
        syllables: allAtoms,
      });
    }
  }
  return hits;
}
