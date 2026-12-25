// SPDX-License-Identifier: GPL-3.0-only

import { DEFAULT_MASTER_FX_SETTINGS } from './master-fx.js';
import type {
  AcousticProfile,
  AdaptiveEmotionKind,
  AdaptiveMusicMotionProfile,
  AppSettings,
  AudioSettings,
  BuiltinLyricFontFamily,
  CustomLyricFont,
  DesktopSettings,
  EqPresetId,
  LyricFontCategory,
  LyricFontFamily,
  MeloModCapabilityId,
  MeloModItem,
  ParsedLyrics,
  RhythmAnalysisSource,
  StreamQualityPreference,
  Track,
  TrackBeatGrid,
  TrackMoodTheme,
  TrackRhythmEmotionVerdict,
  UpdateSettings,
  UserProfileSettings,
  VisualSettings,
} from './types.js';

export const APP_NAME = 'Aurune';
export const APP_VERSION = 'Beta v3.4.7';
export const APP_SEMVER = '3.4.7-beta.0';
export const MAC_APP_VERSION = APP_VERSION;
export const MAC_APP_SEMVER = APP_SEMVER;
export const ANDROID_APP_VERSION = 'Beta v2.4.7';
export const ANDROID_APP_SEMVER = '2.4.7-beta.0';
export const ANDROID_VERSION_CODE = 20407;
export const LOCAL_PROTOCOL_SCHEME = 'meloharbor-local';

/**
 * Single authoritative self-hosted China-direct release mirror origin.
 * Switching to a custom domain or domestic server/OSS requires changing ONLY this constant
 * (or passing `AURUNE_SELF_HOST_ORIGIN` / `--self-host-base` during manifest generation).
 */
export const AURUNE_SELF_HOST_ORIGIN = 'https://aurune.pages.dev/dl';
export const AURUNE_CF_WORKER_ORIGIN = 'https://dl.moyan-aurune.workers.dev';
export const AURUNE_GH_PROXY_PREFIX = 'https://gh-proxy.org/';
export const AURUNE_GITHUB_REPO_URL = 'https://github.com/MoYan-JY/Aurune';

/**
 * Builds the strict 4-tier ordered download base URLs for a GitHub Release tag:
 *   1. Self-hosted China-direct primary mirror (ALWAYS #1)
 *   2. Verified China domestic GitHub release mirror (`gh-proxy.org`)
 *   3. Cloudflare Edge Worker mirror (`dl.moyan-aurune.workers.dev`)
 *   4. Official GitHub Releases direct origin (final fallback)
 */
export function buildOrderedReleaseBaseUrls(
  tag: string,
  selfHostOrigin: string = AURUNE_SELF_HOST_ORIGIN
): string[] {
  const safeTag = encodeURIComponent(String(tag || '').trim());
  const cleanSelfHost = String(selfHostOrigin || AURUNE_SELF_HOST_ORIGIN).trim().replace(/\/+$/, '');
  const ghReleaseBase = `${AURUNE_GITHUB_REPO_URL}/releases/download/${safeTag}`;
  const raw = [
    `${cleanSelfHost}/download/${safeTag}`,
    `${AURUNE_GH_PROXY_PREFIX}${ghReleaseBase}`,
    `${AURUNE_CF_WORKER_ORIGIN}/download/${safeTag}`,
    ghReleaseBase,
  ];
  return Array.from(new Set(raw));
}

/**
 * Ordered Windows update manifest feeds:
 *   1. Self-hosted China-direct primary mirror (ALWAYS #1 — zero nonexistent `win-stable` direct probe!)
 *   2. Verified China domestic GitHub mirror (`gh-proxy.org`)
 *   3. Cloudflare Edge Worker mirror (`dl.moyan-aurune.workers.dev`)
 *   4. Official GitHub Releases direct fallback (Aurune + legacy MeloHarbor)
 */
export const DEFAULT_WIN_UPDATE_FEED_URLS: readonly string[] = [
  `${AURUNE_SELF_HOST_ORIGIN}/latest/update-manifest.json`,
  `${AURUNE_GH_PROXY_PREFIX}${AURUNE_GITHUB_REPO_URL}/releases/latest/download/update-manifest.json`,
  `${AURUNE_CF_WORKER_ORIGIN}/latest/update-manifest.json`,
  `${AURUNE_GITHUB_REPO_URL}/releases/latest/download/update-manifest.json`,
  'https://github.com/MoYan-JY/MeloHarbor/releases/latest/download/update-manifest.json',
] as const;

/**
 * Ordered Android update manifest feeds (strictly self-host first):
 */
export const DEFAULT_ANDROID_UPDATE_FEED_URLS: readonly string[] = [
  `${AURUNE_SELF_HOST_ORIGIN}/latest/manifest-android.json`,
  `${AURUNE_GH_PROXY_PREFIX}${AURUNE_GITHUB_REPO_URL}/releases/latest/download/manifest-android.json`,
  `${AURUNE_CF_WORKER_ORIGIN}/latest/manifest-android.json`,
  `${AURUNE_GITHUB_REPO_URL}/releases/latest/download/manifest-android.json`,
] as const;

/**
 * 4-tier anti-404 macOS update manifest feeds (strictly independent of Windows/Android `/releases/latest/`).
 * Self-hosted China-direct primary mirror first, followed by `mac-stable` rolling pointer mirrors.
 */
export const DEFAULT_MAC_UPDATE_FEED_URLS: readonly string[] = [
  `${AURUNE_SELF_HOST_ORIGIN}/latest/manifest-mac.json`,
  `${AURUNE_GH_PROXY_PREFIX}${AURUNE_GITHUB_REPO_URL}/releases/download/mac-stable/manifest-mac.json`,
  `${AURUNE_CF_WORKER_ORIGIN}/latest/manifest-mac.json`,
  `${AURUNE_GITHUB_REPO_URL}/releases/download/mac-stable/manifest-mac.json`,
] as const;

export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_PRESETS: Record<Exclude<EqPresetId, 'custom'>, { label: string; bands: number[] }> = {
  flat: {
    label: '原生平直',
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  harbor_warm: {
    label: '港湾暖声',
    bands: [2.5, 2.0, 1.5, 0.5, 0, -0.5, 0.5, 1.5, 2.0, 1.0],
  },
  vocal_air: {
    label: '清澈人声',
    bands: [-1.5, -1.0, 0, 1.0, 2.5, 3.0, 2.5, 1.5, 1.0, 0.5],
  },
  midnight_bass: {
    label: '深夜低潜',
    bands: [4.5, 3.5, 2.0, 0.5, -0.5, -1.0, 0, 0.5, 1.0, 0.5],
  },
  acoustic_live: {
    label: '现场原声',
    bands: [1.0, 0.5, 0, 0.5, 1.0, 1.5, 2.0, 2.5, 2.0, 1.5],
  },
};

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  '.flac',
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.wma',
  '.ape',
  '.alac',
  '.aiff',
  '.aif',
]);

export const SUPPORTED_IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.bmp',
]);

export const SUPPORTED_VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.m4v',
  '.mov',
  '.webm',
]);

export const LYRIC_FONT_CATEGORIES: ReadonlyArray<{
  id: LyricFontCategory | 'all';
  label: string;
}> = [
  { id: 'all', label: '全部' },
  { id: 'handwriting', label: '手写书法' },
  { id: 'serif', label: '典雅衬线' },
  { id: 'sans', label: '现代无衬线' },
  { id: 'display', label: '映画艺术' },
  { id: 'mono', label: '复古等宽' },
] as const;

export const LYRIC_FONT_CATALOG: ReadonlyArray<{
  id: BuiltinLyricFontFamily;
  name: string;
  sample: string;
  category: LyricFontCategory;
  cssFamily: string;
}> = [
  // ---- 现代无衬线 ----
  {
    id: 'system_sans',
    name: '默认无衬线',
    sample: '清澈现代',
    category: 'sans',
    cssFamily: '"Segoe UI Variable Display", "SF Pro Display", "PingFang SC", "Microsoft YaHei UI", "Source Han Sans SC", sans-serif',
  },
  {
    id: 'rounded_soft',
    name: '圆润柔黑',
    sample: '柔和亲切',
    category: 'sans',
    cssFamily: '"YouYuan", "STYuanti", "Yuanti SC", "AuruneRounded", "PingFang SC", "Microsoft YaHei UI", sans-serif',
  },
  {
    id: 'dengxian_clean',
    name: '清澈等线',
    sample: '匀称极简',
    category: 'sans',
    cssFamily: '"DengXian", "等线", "PingFang SC", "Microsoft YaHei UI", sans-serif-condensed, sans-serif',
  },
  {
    id: 'dengxian_light',
    name: '纤细微风',
    sample: '轻盈空灵',
    category: 'sans',
    cssFamily: '"DengXian Light", "STXihei", "华文细黑", "PingFang SC", sans-serif-light, sans-serif',
  },
  {
    id: 'yahei_light',
    name: '雅黑轻影',
    sample: '都市通透',
    category: 'sans',
    cssFamily: '"Microsoft YaHei Light", "STXihei", "Helvetica Neue", "PingFang SC", sans-serif-thin, sans-serif-light, sans-serif',
  },
  {
    id: 'century_avant',
    name: '几何先锋',
    sample: '摩登星轨',
    category: 'sans',
    cssFamily: '"Century Gothic", "Futura", "DengXian", "PingFang SC", sans-serif-condensed, sans-serif',
  },
  // ---- 手写书法 (11 款) ----
  {
    id: 'kaiti_calligraphy',
    name: '书韵楷体',
    sample: '手写风骨',
    category: 'handwriting',
    cssFamily: '"KaiTi", "STKaiti", "Kaiti SC", "BiauKai", "AuruneCalligraphy", Georgia, serif',
  },
  {
    id: 'xingkai_brush',
    name: '华文行楷',
    sample: '行云流水',
    category: 'handwriting',
    cssFamily: '"STXingkai", "华文行楷", "Xingkai SC", "KaiTi", "AuruneCalligraphy", cursive, serif',
  },
  {
    id: 'shuti_flowing',
    name: '方正舒体',
    sample: '温润笔意',
    category: 'handwriting',
    cssFamily: '"FZShuTi", "方正舒体", "HanziPen SC", "STKaiti", "AuruneCalligraphy", cursive, serif',
  },
  {
    id: 'lishu_ancient',
    name: '汉风隶书',
    sample: '古雅苍劲',
    category: 'handwriting',
    cssFamily: '"LiSu", "隶书", "STLiti", "Baoli SC", "AuruneCalligraphy", serif',
  },
  {
    id: 'huawen_kaiti',
    name: '华文手楷',
    sample: '清雅手抄',
    category: 'handwriting',
    cssFamily: '"STKaiti", "华文楷体", "Kaiti SC", "KaiTi", "AuruneCalligraphy", cursive, serif',
  },
  {
    id: 'yaoti_brush',
    name: '方正姚体',
    sample: '瘦长墨韵',
    category: 'handwriting',
    cssFamily: '"FZYaoti", "方正姚体", "STXingkai", "KaiTi", "AuruneCalligraphy", serif',
  },
  {
    id: 'ink_free_script',
    name: '钢笔手写',
    sample: '雨夜日记',
    category: 'handwriting',
    cssFamily: '"Ink Free", "Segoe Script", "STXingkai", "KaiTi", "AuruneCalligraphy", cursive, serif',
  },
  {
    id: 'segoe_script_flow',
    name: '羽毛花体',
    sample: '优雅连笔',
    category: 'handwriting',
    cssFamily: '"Segoe Script", "Apple Chancery", "FZShuTi", "STKaiti", "AuruneCalligraphy", cursive, serif',
  },
  {
    id: 'gabriola_poetic',
    name: '浪漫手札',
    sample: '古典情书',
    category: 'handwriting',
    cssFamily: '"Gabriola", "Snell Roundhand", "STKaiti", "KaiTi", "AuruneCalligraphy", cursive, serif',
  },
  {
    id: 'bradley_notebook',
    name: '随笔手帐',
    sample: '治愈便签',
    category: 'handwriting',
    cssFamily: '"Bradley Hand", "Segoe Print", "YouYuan", "AuruneRounded", "KaiTi", cursive, serif',
  },
  {
    id: 'mv_boli_casual',
    name: '轻墨手绘',
    sample: '涂鸦信笺',
    category: 'handwriting',
    cssFamily: '"MV Boli", "Segoe Print", "FZShuTi", "AuruneRounded", "YouYuan", cursive, serif',
  },
  // ---- 典雅衬线 (8 款) ----
  {
    id: 'editorial_serif',
    name: '典雅宋体',
    sample: '杂志诗意',
    category: 'serif',
    cssFamily: '"STZhongsong", "Songti SC", "SimSun", "Noto Serif CJK SC", "Noto Serif SC", Georgia, serif',
  },
  {
    id: 'fangsong_poetic',
    name: '诗词仿宋',
    sample: '清雅修长',
    category: 'serif',
    cssFamily: '"FangSong", "STFangsong", "FangSong_GB2312", "Noto Serif CJK SC", "Noto Serif SC", serif',
  },
  {
    id: 'xinwei_stele',
    name: '华文新魏',
    sample: '金石碑刻',
    category: 'serif',
    cssFamily: '"STXinwei", "华文新魏", "Weibei SC", "AuruneCalligraphy", "Noto Serif CJK SC", serif',
  },
  {
    id: 'huawen_songti',
    name: '华文雅宋',
    sample: '书卷醇厚',
    category: 'serif',
    cssFamily: '"STSong", "华文宋体", "Songti SC", "SimSun", "Noto Serif CJK SC", serif',
  },
  {
    id: 'nsimsun_classic',
    name: '雕版新宋',
    sample: '复古印本',
    category: 'serif',
    cssFamily: '"NSimSun", "新宋体", "SimSun", "Songti SC", "Noto Serif CJK SC", serif',
  },
  {
    id: 'georgia_cinema',
    name: '胶片衬线',
    sample: '文艺影院',
    category: 'serif',
    cssFamily: '"Georgia", "STZhongsong", "Songti SC", "Noto Serif CJK SC", serif',
  },
  {
    id: 'palatino_literary',
    name: '书卷帕拉',
    sample: '典藏诗集',
    category: 'serif',
    cssFamily: '"Palatino Linotype", "Book Antiqua", "Palatino", "STSong", "Noto Serif CJK SC", serif',
  },
  {
    id: 'cambria_magazine',
    name: '期刊锐宋',
    sample: '高清社论',
    category: 'serif',
    cssFamily: '"Cambria", "Constantia", "STZhongsong", "Songti SC", "Noto Serif CJK SC", serif',
  },
  // ---- 映画艺术 (5 款) ----
  {
    id: 'heiti_bold',
    name: '映画黑体',
    sample: '巨幕张力',
    category: 'display',
    cssFamily: '"SimHei", "STHeiti", "Heiti SC", "PingFang SC", "Microsoft YaHei UI", sans-serif-black, sans-serif',
  },
  {
    id: 'hupo_vintage',
    name: '华文琥珀',
    sample: '复古海报',
    category: 'display',
    cssFamily: '"STHupo", "华文琥珀", "AuruneRounded", "SimHei", "PingFang SC", fantasy, serif',
  },
  {
    id: 'caiyun_outline',
    name: '华文彩云',
    sample: '霓虹镂空',
    category: 'display',
    cssFamily: '"STCaiyun", "华文彩云", "STHupo", "AuruneRounded", "SimHei", fantasy, serif',
  },
  {
    id: 'bahnschrift_poster',
    name: '海报窄体',
    sample: '建筑锋芒',
    category: 'display',
    cssFamily: '"Bahnschrift Condensed", "Bahnschrift", "SimHei", "PingFang SC", sans-serif-condensed, sans-serif',
  },
  {
    id: 'impact_billboard',
    name: '巨幕冲击',
    sample: '高能燃向',
    category: 'display',
    cssFamily: '"Impact", "Haettenschweiler", "STHupo", "AuruneRounded", "SimHei", sans-serif-black, sans-serif',
  },
  // ---- 复古等宽 (3 款) ----
  {
    id: 'mono_studio',
    name: '录音室等宽',
    sample: '先锋律动',
    category: 'mono',
    cssFamily: '"JetBrains Mono", "Cascadia Mono", "SF Mono", "Consolas", "DroidSansMono", monospace, "Noto Serif CJK SC", serif',
  },
  {
    id: 'cascadia_code',
    name: '极客终端',
    sample: '赛博讯号',
    category: 'mono',
    cssFamily: '"Cascadia Code", "Fira Code", "Consolas", "DroidSansMono", monospace, sans-serif',
  },
  {
    id: 'courier_typewriter',
    name: '打字机诗行',
    sample: '纸带胶卷',
    category: 'mono',
    cssFamily: '"Courier New", "Courier", "CutiveMono", "FangSong", serif-monospace, monospace, "Noto Serif CJK SC", serif',
  },
] as const;

export function resolveLyricFontCss(
  fontId?: LyricFontFamily | string | null,
  customFonts?: readonly CustomLyricFont[] | null
): string {
  if (fontId && customFonts && customFonts.length > 0) {
    const custom = customFonts.find((item) => item.id === fontId);
    if (
      custom?.cssFamily &&
      typeof custom.cssFamily === 'string' &&
      custom.cssFamily.length <= 240 &&
      !/[;{}\r\n<>]|url\s*\(/i.test(custom.cssFamily)
    ) {
      return custom.cssFamily;
    }
  }
  const matched = LYRIC_FONT_CATALOG.find((item) => item.id === fontId);
  return matched ? matched.cssFamily : LYRIC_FONT_CATALOG[0].cssFamily;
}

/**
 * Computes musical pacing multipliers (`motionScale`, `pulseScale`, `swayScale`) from a track's
 * rhythm (BPM), acoustic energy/brightness, mood tags, and live chorus state so slow ballads drift
 * serenely while upbeat pop/rock/EDM choruses surge dynamically in sync with the song's emotion.
 */
export function computeAdaptiveMusicMotion(params: {
  bpm?: number | null;
  energy?: number | null;
  brightness?: number | null;
  vocalness?: number | null;
  moodTags?: string[] | null;
  moodLabel?: string | null;
  isChorus?: boolean;
  playing?: boolean;
}): AdaptiveMusicMotionProfile {
  const rawBpm = Number(params.bpm);
  const bpm = Number.isFinite(rawBpm) && rawBpm >= 40 && rawBpm <= 220 ? rawBpm : 96;
  const energy = Number.isFinite(Number(params.energy))
    ? Math.max(0, Math.min(1, Number(params.energy)))
    : 0.46;
  const brightness = Number.isFinite(Number(params.brightness))
    ? Math.max(0, Math.min(1, Number(params.brightness)))
    : 0.5;
  const tagBlob = `${(params.moodTags ?? []).join(' ')} ${params.moodLabel ?? ''}`.toLowerCase();

  const isCalmMood = /(calm|serene|sleep|chill|ambient|soft|lullaby|piano|acoustic|静谧|舒缓|治愈|助眠|晚安|轻柔|微风|古风|纯音乐)/.test(
    tagBlob
  );
  const isMelancholicMood = /(sad|melanchol|rain|lonely|nostalg|blue|ballad|忧郁|伤感|雨夜|思念|孤单|怀旧|抒情|慢歌)/.test(
    tagBlob
  );
  const isHighMood = /(rock|edm|dance|party|epic|hype|energetic|upbeat|club|electronic|metal|燃|热血|电音|摇滚|舞曲|动感|澎湃|高能|欢快)/.test(
    tagBlob
  );

  // Base tempo factor anchored around 98 BPM = 1.0x
  const tempoFactor = Math.max(0.62, Math.min(1.42, 0.52 + (bpm / 100) * 0.48));
  const energyFactor = 0.76 + energy * 0.48 + (brightness - 0.5) * 0.12;
  let moodBias = 1.0;
  if (isHighMood) moodBias = 1.14;
  else if (isCalmMood) moodBias = 0.78;
  else if (isMelancholicMood) moodBias = 0.84;

  const chorusBoost = params.isChorus ? 1.16 : 1.0;
  const playingFactor = params.playing === false ? 0.62 : 1.0;

  const motionScale = Number(
    Math.max(0.48, Math.min(1.65, tempoFactor * energyFactor * moodBias * chorusBoost * playingFactor)).toFixed(3)
  );
  const pulseScale = Number(
    Math.max(0.55, Math.min(1.55, (0.72 + energy * 0.58) * (isCalmMood ? 0.82 : isHighMood ? 1.14 : 1.0) * (params.isChorus ? 1.18 : 1.0))).toFixed(3)
  );
  const swayScale = Number(
    Math.max(0.6, Math.min(1.45, 0.76 + energy * 0.36 + (bpm > 115 ? 0.14 : bpm < 78 ? -0.1 : 0))).toFixed(3)
  );

  let emotionKind: AdaptiveEmotionKind = 'warm';
  let emotionLabel = '温暖律动';
  if (params.isChorus && (energy >= 0.62 || bpm >= 118 || isHighMood)) {
    emotionKind = 'euphoric';
    emotionLabel = '澎湃高潮';
  } else if (energy >= 0.66 || bpm >= 122 || isHighMood) {
    emotionKind = 'energetic';
    emotionLabel = '燃情跃动';
  } else if (isCalmMood || (energy <= 0.32 && bpm <= 84)) {
    emotionKind = 'serene';
    emotionLabel = '静谧抒情';
  } else if (isMelancholicMood || (energy <= 0.44 && brightness <= 0.46)) {
    emotionKind = 'melancholic';
    emotionLabel = '温柔沉思';
  }

  return {
    emotionKind,
    emotionLabel,
    motionScale,
    pulseScale,
    swayScale,
    bpmUsed: Math.round(bpm),
  };
}

/**
 * Pre-playback comprehensive Rhythm & Emotion Analyzer:
 * Runs BEFORE a song begins playing (combining real FFmpeg/audio beat grid + acoustic profile when available,
 * LRC lyric cadence / singing-rate / line-pause density, and bilingual emotional lexicon analysis)
 * so background particles lock onto the track's determined pace, energy, and rhythm from the very first frame.
 */
export function analyzeTrackRhythmAndEmotion(params: {
  track: Pick<Track, 'trackId' | 'title' | 'artist' | 'album' | 'durationMs'>;
  lyrics?: ParsedLyrics | null;
  acoustic?: AcousticProfile | null;
  beatGrid?: TrackBeatGrid | null;
  moodTheme?: TrackMoodTheme | null;
  isChorus?: boolean;
  playing?: boolean;
}): TrackRhythmEmotionVerdict {
  const { track, lyrics, acoustic, beatGrid, moodTheme } = params;

  // 1. Collect semantic corpus from track metadata + up to 48 lyric lines
  const lines = lyrics?.lines ?? [];
  const lyricSampleText = lines
    .slice(0, 48)
    .map((l) => l.text)
    .join(' ');
  const corpus = `${track.title || ''} ${track.album || ''} ${track.artist || ''} ${moodTheme?.moodLabel || ''} ${(acoustic?.moodTags ?? []).join(' ')} ${lyricSampleText}`.toLowerCase();

  // Weighted emotion keyword scoring (CN + EN)
  const countMatches = (re: RegExp) => (corpus.match(re) || []).length;
  const sereneScore = countMatches(
    /(静谧|舒缓|治愈|晚安|月光|星空|微风|安眠|轻柔|安静|湖面|海风|雪|白雪|古风|纯音乐|钢琴|独奏|清风|星河|calm|serene|sleep|chill|ambient|lullaby|piano|acoustic|soft|whisper|moon|gentle|quiet)/g
  );
  const melancholicScore = countMatches(
    /(伤感|思念|孤单|孤独|遗憾|眼泪|流泪|告别|再见|雨夜|下雨|失落|心碎|回忆|深夜|离别|寂寞|忧郁|悲伤|痛|哭|想你|错过|sad|rain|lonely|tears|goodbye|sorry|broken|melanchol|miss you|cry|alone|nostalg)/g
  );
  const energeticScore = countMatches(
    /(燃|热血|电音|摇滚|舞曲|动感|澎湃|高能|狂欢|奔跑|疯狂|炸|节奏|派对|霓虹|心跳|火焰|爆发|战斗|疾风|rock|edm|dance|party|fire|beat|club|funk|rap|remix|dj|hype|run|jump|electric|wild|fast|boom|bass)/g
  );
  const euphoricScore = countMatches(
    /(青春|梦想|自由|骄傲|飞翔|张扬|火热|星辰|光芒|盛大|奇迹|热爱|勇敢|灿烂|无畏|希望|一起|forever|dream|fly|free|shine|alive|rise|light|youth|epic|glory|soar|hero)/g
  );
  const warmScore = countMatches(
    /(温暖|微笑|阳光|陪伴|温柔|喜欢|恋爱|甜蜜|晴天|春天|拥抱|幸福|约定|微光|暖|warm|smile|sunny|love|sweet|hug|together|happy|home|spring)/g
  );

  // 2. Measure LRC Lyric Cadence (syllables/chars per second & line pacing) for pre-play tempo estimation!
  let cadenceBpm: number | null = null;
  let cadenceEnergy: number | null = null;
  let hasLyricCadence = false;
  if (lines.length >= 4) {
    let totalUnits = 0;
    let totalSpanSec = 0;
    let shortLineCount = 0;
    let validPairs = 0;
    for (let i = 0; i < lines.length - 1; i++) {
      const text = lines[i].text.trim();
      if (!text || /^(作词|作曲|编曲|制作|混音|词|曲|演唱|lyric|composer|arranger)/i.test(text)) continue;
      const gapSec = (lines[i + 1].startMs - lines[i].startMs) / 1000;
      if (gapSec < 0.7 || gapSec > 16) continue;
      // Count CJK characters + English words as rhythmic syllables
      const cjkCount = (text.match(/[\u4e00-\u9fff]/g) || []).length;
      const latinWords = (text.replace(/[\u4e00-\u9fff]/g, ' ').match(/[a-z0-9]+/gi) || []).length;
      const units = cjkCount + latinWords * 1.45;
      if (units < 2) continue;
      totalUnits += units;
      totalSpanSec += gapSec;
      if (gapSec <= 3.1) shortLineCount += 1;
      validPairs += 1;
    }
    if (validPairs >= 3 && totalSpanSec >= 5) {
      hasLyricCadence = true;
      const unitsPerSec = totalUnits / totalSpanSec; // ~1.4 slow ballad, ~2.6 mid pop, ~4.2+ fast upbeat/rap
      const fastLineRatio = shortLineCount / validPairs;
      cadenceBpm = Math.round(
        Math.max(64, Math.min(152, 62 + (unitsPerSec - 1.2) * 21.5 + fastLineRatio * 18))
      );
      cadenceEnergy = Math.max(0.2, Math.min(0.88, 0.24 + (unitsPerSec - 1.2) * 0.17 + fastLineRatio * 0.16));
    }
  }

  // 3. Fuse Real DSP (highest priority) + Lyric Cadence + Semantic Lexicon
  const hasRealGridBpm = Boolean(
    beatGrid && Number.isFinite(beatGrid.bpm) && beatGrid.bpm >= 45 && beatGrid.bpm <= 210 && (beatGrid.confidence ?? 0) >= 0.2
  );
  const hasRealAcousticBpm = Boolean(
    acoustic && Number.isFinite(acoustic.bpm) && acoustic.bpm >= 45 && acoustic.bpm <= 210 && acoustic.bpm !== 96 && acoustic.bpm !== 100
  );

  let source: RhythmAnalysisSource = 'metadata_heuristic';
  let resolvedBpm = 94;
  let resolvedEnergy = 0.46;
  let resolvedBrightness = 0.5;
  let confidence = 0.52;

  if (hasRealGridBpm && beatGrid) {
    source = 'audio_dsp';
    resolvedBpm = beatGrid.bpm;
    const durSec = Math.max(30, (track.durationMs || 180_000) / 1000);
    const onsetRate = (beatGrid.drumOnsets?.length ?? 0) / durSec;
    const onsetEnergy = onsetRate > 0 ? Math.max(0.22, Math.min(0.92, 0.22 + onsetRate * 0.24)) : null;
    resolvedEnergy = acoustic?.energy ?? onsetEnergy ?? cadenceEnergy ?? (resolvedBpm >= 118 ? 0.72 : resolvedBpm <= 82 ? 0.28 : 0.5);
    resolvedBrightness = acoustic?.brightness ?? (resolvedBpm >= 118 ? 0.66 : 0.48);
    confidence = Math.max(0.75, Math.min(0.98, beatGrid.confidence || 0.85));
  } else if (hasRealAcousticBpm && acoustic) {
    source = 'audio_dsp';
    resolvedBpm = acoustic.bpm;
    resolvedEnergy = acoustic.energy;
    resolvedBrightness = acoustic.brightness;
    confidence = 0.82;
  } else if (hasLyricCadence && cadenceBpm !== null && cadenceEnergy !== null) {
    source = 'lyrics_cadence';
    resolvedBpm = cadenceBpm;
    resolvedEnergy = cadenceEnergy;
    resolvedBrightness = Math.max(0.25, Math.min(0.85, 0.38 + cadenceEnergy * 0.42));
    confidence = 0.72;
  } else {
    // Metadata & duration heuristic (e.g., instrumental/online track without lyrics yet)
    const durSec = (track.durationMs || 210_000) / 1000;
    if (energeticScore >= 2) {
      resolvedBpm = 128;
      resolvedEnergy = 0.78;
      resolvedBrightness = 0.72;
    } else if (euphoricScore >= 2) {
      resolvedBpm = 116;
      resolvedEnergy = 0.68;
      resolvedBrightness = 0.66;
    } else if (sereneScore >= 2 || durSec > 300) {
      resolvedBpm = 72;
      resolvedEnergy = 0.26;
      resolvedBrightness = 0.4;
    } else if (melancholicScore >= 2) {
      resolvedBpm = 78;
      resolvedEnergy = 0.34;
      resolvedBrightness = 0.36;
    } else if (warmScore >= 2) {
      resolvedBpm = 94;
      resolvedEnergy = 0.48;
      resolvedBrightness = 0.56;
    }
  }

  // Apply gentle semantic nudges to energy/brightness & synthesized mood tags so emotion verdict is expressive
  const inferredTags: string[] = [...(acoustic?.moodTags ?? [])];
  const maxScore = Math.max(sereneScore, melancholicScore, energeticScore, euphoricScore, warmScore);
  if (maxScore >= 1) {
    if (energeticScore === maxScore && energeticScore >= 2) {
      inferredTags.push('动感', '燃');
      resolvedEnergy = Math.min(0.95, resolvedEnergy + 0.12);
      if (source !== 'audio_dsp') resolvedBpm = Math.max(resolvedBpm, 118);
    } else if (euphoricScore === maxScore && euphoricScore >= 2) {
      inferredTags.push('澎湃', '燃');
      resolvedEnergy = Math.min(0.92, resolvedEnergy + 0.1);
      resolvedBrightness = Math.min(0.92, resolvedBrightness + 0.1);
      if (source !== 'audio_dsp') resolvedBpm = Math.max(resolvedBpm, 110);
    } else if (sereneScore === maxScore && sereneScore >= 2) {
      inferredTags.push('静谧', '舒缓');
      resolvedEnergy = Math.max(0.16, resolvedEnergy - 0.12);
      if (source !== 'audio_dsp') resolvedBpm = Math.min(resolvedBpm, 82);
    } else if (melancholicScore === maxScore && melancholicScore >= 2) {
      inferredTags.push('伤感', '抒情');
      resolvedEnergy = Math.max(0.2, resolvedEnergy - 0.08);
      resolvedBrightness = Math.max(0.22, resolvedBrightness - 0.1);
      if (source !== 'audio_dsp') resolvedBpm = Math.min(resolvedBpm, 88);
    } else if (warmScore === maxScore) {
      inferredTags.push('温暖');
    }
  }

  const profile = computeAdaptiveMusicMotion({
    bpm: resolvedBpm,
    energy: resolvedEnergy,
    brightness: resolvedBrightness,
    vocalness: acoustic?.vocalness,
    moodTags: inferredTags,
    moodLabel: moodTheme?.moodLabel,
    isChorus: params.isChorus,
    playing: params.playing,
  });

  const tempoWord =
    profile.bpmUsed < 82
      ? '舒缓慢板'
      : profile.bpmUsed < 104
        ? '从容中板'
        : profile.bpmUsed < 124
          ? '轻快律动'
          : '劲爽快板';

  return {
    ...profile,
    trackId: track.trackId,
    rhythmLabel: `${tempoWord} · ${profile.bpmUsed} BPM`,
    energyUsed: Number(resolvedEnergy.toFixed(3)),
    brightnessUsed: Number(resolvedBrightness.toFixed(3)),
    tempoHz: Number((profile.bpmUsed / 60).toFixed(3)),
    source,
    confidence: Number(confidence.toFixed(2)),
    analyzedAt: Date.now(),
  };
}

export const DEFAULT_VISUAL_SETTINGS: VisualSettings = {
  scene: 'startide',
  startidePreset: 'nebula_vortex',
  stageArchitecture: 'preset',
  backgroundLayerId: 'bg_halftone_paper',
  lyricLayerId: 'lyric_clockwork_astrolabe',
  stageChromeStyle: 'classic_bar',
  dockCollapsed: false,
  showUpNextToast: true,
  showBottomMiniLyric: true,
  showStageHudTag: true,
  stageLayout: 'panoramic',
  interactionMode: 'split',
  particlesEnabled: true,
  overlayParticlesOnCustom: true,
  backdropType: 'builtin_harbor',
  backdropPath: '',
  backdropFocusX: 0.5,
  backdropFocusY: 0.5,
  backdropBrightness: 1.0,
  backdropContrast: 1.0,
  backdropSaturation: 1.0,
  backdropBlur: 0,
  backdropScale: 1.0,
  portraitBlurFill: true,
  motion: 1.0,
  dim: 0.14,
  lyricSize: 62,
  lyricFontFamily: 'system_sans',
  customFonts: [],
  editorialWatermarkStyle: 'contrast_outline',
  showNextLine: true,
  showTranslation: true,
  showRomaji: false,
  lyricOffsetMs: 0,
  spark: true,
  glassDispersion: true,
  adaptiveSmoke: true,
  adaptiveCoverAccent: false,
  weatherSyncEnabled: false,
  chorusIgnitionEnabled: true,
  rhythmEmotionMotionEnabled: true,
  beatFxMode: 'analyzed_only',
  randomModePerSong: false,
  favoriteScenes: [],
  recentScenes: [],
  randomScenePool: [],
  autoStageMatch: false,
  aiThemeEnabled: false,
  modeTunings: {},
  themeAccent: '#e6c37a',
  glassOpacity: 0.02,
  glassBlur: 4,
  playerBarWidthPct: 82,
  qualityTier: 'ultra',
  autoQualityTier: true,
  recordShelf3D: true,
  autoHideControlsSec: 3,
};

export const STREAM_QUALITY_OPTIONS: ReadonlyArray<{
  id: StreamQualityPreference;
  label: string;
  desc: string;
}> = [
  { id: 'max', label: '最高音质', desc: 'Hi-Res / 母带 / 无损优先（默认）' },
  { id: 'lossless', label: '无损 SQ', desc: 'FLAC 16bit / 44.1kHz' },
  { id: 'high', label: '极高 320k', desc: 'MP3 / AAC 320kbps' },
  { id: 'standard', label: '标准 128k', desc: '流畅省流 128kbps' },
];

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  volume: 0.65,
  muted: false,
  playMode: 'sequence',
  streamQuality: 'max',
  gaplessEnabled: true,
  replayGainEnabled: true,
  targetLufs: -14,
  eqEnabled: false,
  eqPreset: 'flat',
  eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  crossfadeEnabled: false,
  crossfadeSec: 3.5,
  autoMixEnabled: false,
  playbackRate: 1.0,
  outputDeviceId: 'default',
  ffmpegPath: '',
  stemMixer: {
    enabled: false,
    preset: 'original',
    gains: { vocals: 1, drums: 1, bass: 1, other: 1 },
    pitchSemitones: 0,
    useOnnxDemucs: false,
  },
  soundscape: {
    reverbRoom: 'off',
    reverbWet: 0.44,
    ambientMix: {
      rain: 0,
      waves: 0,
      fireplace: 0,
      night_wind: 0,
      vinyl_crackle: 0,
    },
    keepAmbientOnPause: true,
    activeRecipe: null,
    pomodoroEndsAtMs: null,
  },
  immersive: {
    binaural: {
      enabled: false,
      preset: 'livehouse_front',
      stageCoupled: false,
      customPositions: {
        vocals: { x: 0, z: -1.35 },
        drums: { x: 0, z: -3.0 },
        bass: { x: -1.1, z: -2.1 },
        other: { x: 1.75, z: -1.8 },
      },
    },
    chamber: {
      mode: 'off',
      distance: 0.45,
    },
    chorusExpander: {
      enabled: false,
      intensity: 0.85,
    },
    ritual: {
      startMode: 'off',
      breathingSleepEnabled: false,
      harmonicFoleyEnabled: true,
    },
  },
  masterFx: { ...DEFAULT_MASTER_FX_SETTINGS },
  hifi: {
    enabled: false,
    mpvPath: '',
    exclusiveMode: true,
    audioDevice: 'auto',
  },
};

export const DEFAULT_UPDATE_SETTINGS: UpdateSettings = {
  autoCheckOnStartup: true,
  channel: 'stable',
  silentInstall: true,
  skippedVersion: null,
  customFeedUrls: [],
  lastCheckedAt: null,
};

export const DEFAULT_PROFILE_SETTINGS: UserProfileSettings = {
  nickname: '',
  signature: '在星港聆听此刻',
  avatarPath: null,
  updatedAt: null,
};

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  closeToTray: true,
  closeBehavior: 'tray',
  globalHotkeysEnabled: true,
  desktopLyricsEnabled: false,
  desktopLyricsLocked: true,
  desktopLyricsFontSize: 30,
  desktopLyricsY: 0.85,
  miniCapsuleEnabled: false,
  taskbarWidgetEnabled: false,
  preferredLocalLossless: true,
  watchedFolders: [],
  wallpaperEnginePath: '',
  weatherCity: '',
  weatherLocation: null,
  weatherLocationEnabled: false,
  wallpaper: {
    displayId: null,
    interactiveMouse: true,
    pauseOnFullscreen: true,
    confirmedFirstWarning: false,
  },
  stageGateway: {
    enabled: false,
    port: 19735,
    allowLanRemote: false,
    autoEcoOnObsConnect: true,
  },
  crossSourceFallbackEnabled: false,
  lattice: {
    autoFocusOnTrackChange: true,
    zoom: 1.0,
    source: 'queue',
    layoutMode: 'bento',
    inlineHeroLyrics: true,
  },
  onboardingSeen: {},
  sync: {
    enabled: false,
    endpointUrl: '',
    deviceId: '',
    hasAuthToken: false,
    autoSyncOnStartup: false,
  },
  meloModSafeMode: false,
  macMenuBarLyricsMode: 'off',
  pauseOnAudioDeviceDisconnect: true,
  launchAtLogin: false,
  updater: DEFAULT_UPDATE_SETTINGS,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  visual: DEFAULT_VISUAL_SETTINGS,
  audio: DEFAULT_AUDIO_SETTINGS,
  desktop: DEFAULT_DESKTOP_SETTINGS,
  ai: {
    mode: 'offline_rules',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
    hasApiKey: false,
    defaultPreviewSec: 15,
  },
  playback: {
    currentTrackId: null,
    currentQueueItemId: null,
    positionSec: 0,
  },
  profile: DEFAULT_PROFILE_SETTINGS,
  migratedFromV0: false,
};

export const MELO_MOD_CAPABILITY_LABELS: Record<MeloModCapabilityId, string> = {
  stage_theme: '视觉舞台主题',
  vip_cross_source_fallback: '跨源试听替代检索',
  lyric_pv_export: '动态歌词 PV 导出',
  ui_extension: '界面组件与工具',
  audio_fx: '声学实验室预设',
  lyric_extension: '歌词与元数据扩展',
  automation: '播放联动自动化',
  source_provider: '数据源与歌单扩展',
};

/**
 * Checks whether a specific optional external Mod capability is currently installed, enabled,
 * and not suspended by MeloMod Safe Mode.
 */
export function hasActiveMeloModCapability(
  mods: ReadonlyArray<MeloModItem> | null | undefined,
  safeMode: boolean,
  capability: MeloModCapabilityId
): boolean {
  if (safeMode || !Array.isArray(mods) || mods.length === 0) return false;
  return mods.some((m) => {
    if (!m?.enabled || !m.manifest) return false;
    const caps = m.manifest.capabilities;
    if (Array.isArray(caps) && caps.length > 0) {
      return caps.includes(capability);
    }
    return capability === 'stage_theme' && m.manifest.kind !== 'feature_mod';
  });
}
