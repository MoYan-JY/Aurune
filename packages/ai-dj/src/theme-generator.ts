// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { AiSettings, Track, TrackMoodTheme, TrackThemePalette } from '@meloharbor/shared';
import { hexWithHslShift, normalizeHex, sanitizeMoodTheme } from './theme-sanitizer.js';

const THEME_SYSTEM_PROMPT = `You are the visual color-director for MeloHarbor (音栈), an immersive desktop music stage.
Given a song's title, artist, and a short lyric excerpt, create a refined dual-state (dark + light) palette reflecting the song's atmosphere.
Output STRICT JSON ONLY (no markdown, no explanation):
{
  "moodLabel": "2-6 Chinese characters mood name, e.g. 雨夜青瓷 / 琥珀星潮",
  "poetLine": "One concise poetic line under 20 chars",
  "dark": {
    "accent": "#rrggbb",
    "bgPrimary": "#rrggbb (deep dark background)",
    "bgSecondary": "#rrggbb (slightly lifted dark surface)",
    "textPrimary": "#rrggbb (high-contrast bright text)",
    "textSecondary": "#rrggbb",
    "wordGradientFrom": "#rrggbb",
    "wordGradientTo": "#rrggbb"
  },
  "light": {
    "accent": "#rrggbb",
    "bgPrimary": "#rrggbb (soft light parchment/mist)",
    "bgSecondary": "#rrggbb",
    "textPrimary": "#rrggbb (high-contrast dark ink)",
    "textSecondary": "#rrggbb",
    "wordGradientFrom": "#rrggbb",
    "wordGradientTo": "#rrggbb"
  }
}`;

interface MoodSeedRule {
  pattern: RegExp;
  moodLabel: string;
  poetLine: string;
  accent: string;
  bgDark: string;
  bgLight: string;
}

const MOOD_SEED_RULES: MoodSeedRule[] = [
  {
    pattern: /雨|泪|淋|湿|窗|rain|storm|tear|mist/i,
    moodLabel: '微雨青窗',
    poetLine: '雨滴敲窗，思绪在雾气里渐明',
    accent: '#7ec4e8',
    bgDark: '#0b141f',
    bgLight: '#ecf3f8',
  },
  {
    pattern: /雪|冬|霜|冰|寒|白|snow|winter|frost|ice/i,
    moodLabel: '霜月银潮',
    poetLine: '漫天清霜落在无声的港湾',
    accent: '#b4d6ff',
    bgDark: '#0d1320',
    bgLight: '#eef3fa',
  },
  {
    pattern: /海|港|浪|潮|帆|蓝|灯塔|sea|ocean|harbor|tide|wave/i,
    moodLabel: '深蓝星港',
    poetLine: '远海微光映照着归航的潮汐',
    accent: '#68c3d4',
    bgDark: '#081522',
    bgLight: '#ebf5f7',
  },
  {
    pattern: /花|樱|春|风|恋|爱|甜|sakura|rose|love|spring|bloom/i,
    moodLabel: '落樱暖语',
    poetLine: '晚风携着柔和花香漫过耳畔',
    accent: '#f09bb4',
    bgDark: '#1c1018',
    bgLight: '#faf0f4',
  },
  {
    pattern: /火|燃|炽|赤|热|光|太阳|日落|黄昏|薄暮|sunset|fire|gold|sun|dawn/i,
    moodLabel: '琥珀暮光',
    poetLine: '落日余晖将旋律染成鎏金',
    accent: '#f0b668',
    bgDark: '#1b120b',
    bgLight: '#faf3ea',
  },
  {
    pattern: /夜|星|月|梦|孤|寂|晚|midnight|star|moon|dream|night/i,
    moodLabel: '星夜巡航',
    poetLine: '星轨在暗夜深处缓缓流转',
    accent: '#a99bf5',
    bgDark: '#100e1f',
    bgLight: '#f1effa',
  },
  {
    pattern: /山|林|森|青|绿|草|夏|forest|mountain|green|summer/i,
    moodLabel: '青岚回声',
    poetLine: '空山松风里荡开清澈余韵',
    accent: '#7cd4a6',
    bgDark: '#0b1914',
    bgLight: '#ecf7f1',
  },
];

export function buildFallbackMoodTheme(params: {
  trackId: string;
  title: string;
  artist?: string;
  lyricSample?: string;
  fallbackAccentHex?: string | null;
}): TrackMoodTheme {
  const combined = `${params.title} ${params.artist ?? ''} ${params.lyricSample ?? ''}`;
  const matched = MOOD_SEED_RULES.find((rule) => rule.pattern.test(combined));
  const hasCoverSeed = Boolean(params.fallbackAccentHex && /^#?[0-9a-f]{3,8}$/i.test(params.fallbackAccentHex.trim()));

  const baseAccent = hasCoverSeed
    ? normalizeHex(params.fallbackAccentHex, matched?.accent ?? '#e6c37a')
    : (matched?.accent ?? '#e6c37a');

  const darkBg = matched && !hasCoverSeed ? matched.bgDark : hexWithHslShift(baseAccent, 0, 0.28, 0.08);
  const lightBg = matched && !hasCoverSeed ? matched.bgLight : hexWithHslShift(baseAccent, 0, 0.22, 0.94);

  return sanitizeMoodTheme(
    {
      trackId: params.trackId,
      moodLabel: matched?.moodLabel ?? (hasCoverSeed ? '封面映色' : '黑金星港'),
      poetLine: matched?.poetLine ?? '声波与光影在此刻同频呼吸',
      dark: {
        accent: baseAccent,
        bgPrimary: darkBg,
        bgSecondary: hexWithHslShift(darkBg, 8, 0.3, 0.13),
        textPrimary: '#f6f2ea',
        textSecondary: '#c7cedb',
        wordGradientFrom: baseAccent,
        wordGradientTo: hexWithHslShift(baseAccent, 24, 0.8, 0.78),
      },
      light: {
        accent: hexWithHslShift(baseAccent, 0, 0.65, 0.38),
        bgPrimary: lightBg,
        bgSecondary: hexWithHslShift(lightBg, 6, 0.24, 0.88),
        textPrimary: '#161b24',
        textSecondary: '#475266',
        wordGradientFrom: hexWithHslShift(baseAccent, 0, 0.72, 0.36),
        wordGradientTo: hexWithHslShift(baseAccent, 24, 0.75, 0.42),
      },
      source: hasCoverSeed ? 'cover_fallback' : 'rule_fallback',
    },
    baseAccent
  );
}

export async function generateTrackMoodTheme(params: {
  track: Pick<Track, 'trackId' | 'title' | 'artist' | 'album'>;
  lyricSample?: string;
  config: AiSettings;
  apiKey: string | null;
  fallbackAccentHex?: string | null;
}): Promise<TrackMoodTheme> {
  const fallback = buildFallbackMoodTheme({
    trackId: params.track.trackId,
    title: params.track.title,
    artist: params.track.artist,
    lyricSample: params.lyricSample,
    fallbackAccentHex: params.fallbackAccentHex,
  });

  if (params.config.mode === 'offline_rules') {
    return fallback;
  }
  if (params.config.mode === 'openai_compatible' && !params.apiKey) {
    return fallback;
  }

  const baseUrl = (params.config.baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl) {
    return fallback;
  }

  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (params.apiKey) {
      headers.Authorization = `Bearer ${params.apiKey}`;
    }

    const excerpt = (params.lyricSample ?? '').trim().slice(0, 600);
    const userPrompt = [
      `Track: ${params.track.title}`,
      `Artist: ${params.track.artist}`,
      params.track.album ? `Album: ${params.track.album}` : '',
      params.fallbackAccentHex ? `Cover dominant hex: ${params.fallbackAccentHex}` : '',
      excerpt ? `Lyric excerpt:\n${excerpt}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: params.config.model || 'qwen2.5:7b',
        temperature: 0.45,
        messages: [
          { role: 'system', content: THEME_SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: ctrl.signal,
    });

    if (!res.ok) {
      return fallback;
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = data.choices?.[0]?.message?.content ?? '';
    const jsonMatch = /\{[\s\S]*\}/.exec(rawContent);
    if (!jsonMatch) {
      return fallback;
    }

    const parsed = JSON.parse(jsonMatch[0]) as {
      moodLabel?: string;
      poetLine?: string;
      dark?: Partial<TrackThemePalette>;
      light?: Partial<TrackThemePalette>;
    };

    return sanitizeMoodTheme(
      {
        trackId: params.track.trackId,
        moodLabel: parsed.moodLabel || fallback.moodLabel,
        poetLine: parsed.poetLine || fallback.poetLine,
        dark: parsed.dark,
        light: parsed.light,
        source: 'ai_llm',
        modelUsed: params.config.model || 'llm',
      },
      params.fallbackAccentHex ?? fallback.dark.accent
    );
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
