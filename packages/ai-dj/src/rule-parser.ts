// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type {
  AcousticProfile,
  AiEnvironmentAction,
  AiIntent,
  AmbientSoundId,
  ReverbRoomId,
  StartidePreset,
} from '@meloharbor/shared';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function extractChineseNumber(text: string): number | null {
  const arabic = /(\d+)\s*首/.exec(text);
  if (arabic) return clamp(Number(arabic[1]), 1, 20);

  const cnMap: Record<string, number> = {
    一: 1,
    两: 2,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
  };
  const cnMatch = /([一两二三四五六七八九十])\s*首/.exec(text);
  if (cnMatch && cnMatch[1] in cnMap) return cnMap[cnMatch[1]];
  return null;
}

function extractDurationMinutes(text: string): number | undefined {
  if (/半小时|半个小时/.test(text)) return 30;
  const minMatch = /(\d+)\s*分钟/.exec(text);
  if (minMatch) return clamp(Number(minMatch[1]), 5, 180);
  const hrMatch = /(\d+)\s*小时/.exec(text);
  if (hrMatch) return clamp(Number(hrMatch[1]) * 60, 15, 240);
  return undefined;
}

/**
 * Zero-network, millisecond-latency Chinese + English acoustic intent parser.
 * Works completely offline as both the default fast engine and automatic fallback
 * when OpenAI-compatible or Ollama LLM endpoints are unreachable.
 */
export function parseAiIntentOffline(
  rawPrompt: string,
  currentProfile?: AcousticProfile | null
): AiIntent {
  const prompt = rawPrompt.trim();
  const lower = prompt.toLowerCase();

  const explicitCount = extractChineseNumber(prompt);
  const durationMinutes = extractDurationMinutes(prompt);

  const isJourney =
    (explicitCount !== null && explicitCount >= 2) ||
    durationMinutes !== undefined ||
    /逐步|慢慢|过渡|渐变|旅程|连播|排几首|排\s*\d+|接下来|半小时|一小时|playlist|journey|gradual/.test(
      lower
    );

  const count = isJourney
    ? explicitCount ?? (durationMinutes ? clamp(Math.round(durationMinutes / 4.5), 3, 12) : 5)
    : 3; // return top 1-3 candidates for single-next selection

  const intent: AiIntent = {
    kind: isJourney ? 'journey' : 'single_next',
    rawPrompt: prompt,
    count,
    durationMinutes,
    keywords: [],
  };

  // Vocalness signals
  if (/纯音乐|纯器乐|无人声|不要人声|没[有]?人声|器乐|钢琴|提琴|instrumental|no vocal/.test(lower)) {
    intent.targetVocalness = 0.08;
    intent.keywords.push('纯器乐');
  } else if (/人声少|少[一点些]?人声|人声轻|少唱|轻人声|less vocal|fewer vocal/.test(lower)) {
    const baseV = currentProfile?.vocalness ?? 0.65;
    intent.vocalnessDelta = -0.32;
    intent.targetVocalness = clamp(baseV - 0.35, 0.05, 0.35);
    intent.keywords.push('少人声');
  } else if (/人声多|多[一点些]?人声|抒情唱|想听唱歌|vocal/.test(lower)) {
    intent.vocalnessDelta = 0.25;
    intent.targetVocalness = 0.78;
    intent.keywords.push('人声');
  }

  // Energy & Calmness signals
  if (/安静|舒缓|柔和|助眠|睡前|深夜|放松|静谧|治愈|慢一点|calm|quiet|sleep|chill|ambient/.test(lower)) {
    intent.targetEnergy = 0.25;
    intent.energyDelta = -0.25;
    intent.bpmMax = 96;
    intent.keywords.push('安静舒缓');
  } else if (/提神|燃|嗨|节奏快|动感|高能|运动|轻快|energetic|upbeat|fast/.test(lower)) {
    intent.targetEnergy = 0.78;
    intent.energyDelta = 0.28;
    intent.bpmMin = 112;
    intent.keywords.push('高能节奏');
  }

  // Brightness / Warmth
  if (/温暖|低沉|厚实|暖声|warm|dark|mellow/.test(lower)) {
    intent.targetBrightness = 0.32;
    intent.keywords.push('温暖');
  } else if (/明亮|清澈|通透|空灵|bright|airy|clear/.test(lower)) {
    intent.targetBrightness = 0.74;
    intent.keywords.push('清澈明亮');
  }

  // Lossless preference
  if (/无损|flac|wav|hi-res|发烧|本地/.test(lower)) {
    intent.preferLossless = true;
    intent.keywords.push('无损优先');
  }

  // Curve direction for journeys
  if (isJourney) {
    if (intent.targetVocalness !== undefined && intent.targetVocalness <= 0.2) {
      intent.curve = 'instrumental_fade';
    } else if (intent.targetEnergy !== undefined && intent.targetEnergy <= 0.35) {
      intent.curve = 'calm_down';
    } else if (intent.targetEnergy !== undefined && intent.targetEnergy >= 0.65) {
      intent.curve = 'energize';
    } else {
      intent.curve = 'calm_down';
    }
  }

  // Extract additional free keywords (e.g. artist/mood tokens like 雨、海、夜、爵士、民谣)
  const extraTokens = [
    '爵士',
    '民谣',
    '钢琴',
    '吉他',
    '雨',
    '海',
    '夜',
    '港湾',
    '灯塔',
    '摇滚',
    '古典',
    '电子',
    'jazz',
    'folk',
    'piano',
    'ambient',
    'lofi',
  ];
  for (const tok of extraTokens) {
    if (lower.includes(tok) && !intent.keywords.includes(tok)) {
      intent.keywords.push(tok);
    }
  }

  // Sprint 2 (E4 AI Copilot 3.0): Multi-Domain Environment Control + Harmonic Flow Intent
  const envAction: AiEnvironmentAction = { summaryLabel: '' };
  const envParts: string[] = [];

  const stageRules: Array<[RegExp, StartidePreset, string]> = [
    [/雨窗手笺|雨窗/, 'rain_pane', '雨窗手笺舞台'],
    [/潮汐诗稿|诗稿/, 'tide_editorial', '潮汐诗稿舞台'],
    [/流光叠影|叠影/, 'echo_scroll', '流光叠影舞台'],
    [/双声对白|对白/, 'duet_dialogue', '双声对白舞台'],
    [/星轨环词|星轨/, 'orbit_ring', '星轨环词舞台'],
    [/静谧极简|极简/, 'minimal_still', '静谧极简舞台'],
    [/时计星盘|星盘/, 'astrolabe_clock', '时计星盘舞台'],
    [/浮光辞境/, 'kinetic_editorial', '浮光辞境舞台'],
    [/黑洞/, 'blackhole_accretion', '黑洞吸积盘舞台'],
    [/星云/, 'nebula_vortex', '星云漩涡舞台'],
  ];
  for (const [re, modeId, label] of stageRules) {
    if (re.test(prompt)) {
      envAction.scene = 'startide';
      envAction.stageMode = modeId;
      envParts.push(`切${label}`);
      break;
    }
  }

  const reverbRules: Array<[RegExp, ReverbRoomId, number, string]> = [
    [/唱片室混响|深夜唱片室/, 'vinyl_studio', 0.32, '深夜唱片室混响'],
    [/海湾礼堂|礼堂混响/, 'harbor_hall', 0.36, '海湾礼堂混响'],
    [/黑胶酒馆|酒馆混响/, 'vinyl_lounge', 0.3, '黑胶酒馆混响'],
    [/音乐厅混响|音乐厅/, 'concert_hall', 0.38, '金色音乐厅混响'],
  ];
  for (const [re, room, wet, label] of reverbRules) {
    if (re.test(prompt)) {
      envAction.reverbRoom = room;
      envAction.reverbWet = wet;
      envParts.push(`开${label}`);
      break;
    }
  }

  const ambientMix: Partial<Record<AmbientSoundId, number>> = {};
  if (/细雨声?|雨声|下雨声/.test(prompt)) {
    ambientMix.rain = 0.45;
    envParts.push('开细雨声');
  }
  if (/海浪声?|潮汐声/.test(prompt)) {
    ambientMix.waves = 0.46;
    envParts.push('开海浪声');
  }
  if (/壁炉声?|炉火/.test(prompt)) {
    ambientMix.fireplace = 0.4;
    envParts.push('开壁炉声');
  }
  if (/夜风声?|风声/.test(prompt)) {
    ambientMix.night_wind = 0.32;
    envParts.push('开夜风声');
  }
  if (/黑胶底噪|底噪/.test(prompt)) {
    ambientMix.vinyl_crackle = 0.24;
    envParts.push('开黑胶底噪');
  }
  if (Object.keys(ambientMix).length > 0) {
    envAction.ambientMix = ambientMix;
  }

  if (/雨夜独白/.test(prompt)) {
    envAction.recipe = 'rainy_monologue';
    envParts.push('应用雨夜独白配方');
  } else if (/番茄钟|专注\s*25/.test(prompt)) {
    envAction.recipe = 'deep_pomodoro';
    envParts.push('启动 25min 深空番茄钟');
  } else if (/海港入眠|入眠配方/.test(prompt)) {
    envAction.recipe = 'harbor_sleep';
    envAction.sleepTimerMinutes = 30;
    envParts.push('启动 30min 海港入眠');
  }

  if (envParts.length > 0) {
    envAction.summaryLabel = envParts.join(' + ');
    intent.environmentAction = envAction;
  }

  if (
    isJourney ||
    /谐波|调性|顺滑|平滑|接歌|过渡|dj|harmonic|flow/.test(lower)
  ) {
    intent.harmonicFlow = true;
  }

  // Extract explicit song / artist lookup query (e.g. "给我放一首春娇与志明", "我想听周杰伦的晴天", "冬眠")
  const hasAcousticIntent =
    intent.targetVocalness !== undefined ||
    intent.targetEnergy !== undefined ||
    intent.targetBrightness !== undefined ||
    intent.bpmMin !== undefined ||
    intent.bpmMax !== undefined ||
    Boolean(intent.preferLossless) ||
    Boolean(intent.environmentAction) ||
    isJourney;

  const stripMoodWords = (text: string) =>
    text
      .replace(
        /(?:等这首播完|接一首|来一首|给我放一首|帮我放一首|放一首|播一首|播放一首|我想听|想听|播放|找一首|搜一首|搜索|点一首|换一首|一首|一些|一点|的|歌|歌曲|曲子|曲目|音乐|纯音乐|纯器乐|无人声|人声少|少人声|人声多|安静|舒缓|柔和|助眠|睡前|深夜|放松|静谧|治愈|提神|动感|高能|本地|无损|温暖|明亮|清澈|通透|空灵)/g,
        ''
      )
      .replace(/[\s，,。！？!?《》「」"'“”]/g, '')
      .trim();

  const extractExplicitSongQuery = (text: string): string | undefined => {
    const patterns = [
      /(?:给我|帮我|请)?(?:放|播|播放|来|点|找|搜|换)(?:一首|首)\s*[《「"'“]?([^《》「」"'“”！？!?\n]{1,36})[》」"'”]?/,
      /(?:给我|帮我|请)?(?:播放|放一下|搜一下|搜索|查找|我想听|想听)\s*[《「"'“]?([^《》「」"'“”！？!?\n]{1,36})[》」"'”]?/,
      /[《「]([^《》「」]{1,36})[》」]/,
    ];
    for (const re of patterns) {
      const m = re.exec(text);
      if (m && m[1]) {
        const candidate = m[1]
          .replace(/^(?:一首|首|歌曲|歌)\s*/, '')
          .replace(/(?:这首歌|这首|的歌|歌曲|吧|呀|啊|呢|呗)+$/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (candidate && stripMoodWords(candidate).length >= 1) {
          // Turn "周杰伦的晴天" -> "周杰伦 晴天" while preserving titles with "的" like "夜的第七章" if short
          return candidate;
        }
      }
    }
    // Short direct song/artist query without acoustic modifiers (e.g., "春娇与志明", "冬眠", "By2 爱丫爱丫")
    if (!hasAcousticIntent && text.length >= 1 && text.length <= 28) {
      const cleaned = text.replace(/[《》「」"'“”！？!?]/g, '').trim();
      if (cleaned && stripMoodWords(cleaned).length >= 1) {
        return cleaned;
      }
    }
    return undefined;
  };

  const detectedSongQuery = extractExplicitSongQuery(prompt);
  if (detectedSongQuery && (!hasAcousticIntent || /[《「]|(?:放|播|播放|我想听|想听|找|搜)(?:一首|首)?/.test(prompt))) {
    // Only attach searchQuery when it isn't purely an acoustic/mood prompt like "来一首深夜安静治愈的本地无损"
    if (stripMoodWords(detectedSongQuery).length >= 1 && !isJourney) {
      intent.searchQuery = detectedSongQuery;
      if (!intent.keywords.includes(detectedSongQuery)) {
        intent.keywords.push(detectedSongQuery);
      }
      // Split artist/title helper tokens (e.g., "周杰伦的晴天" -> ["周杰伦", "晴天"])
      const splitTokens = detectedSongQuery
        .split(/[\s\-_/]+|的/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2);
      for (const tok of splitTokens) {
        if (!intent.keywords.includes(tok)) {
          intent.keywords.push(tok);
        }
      }
    }
  }

  return intent;
}
