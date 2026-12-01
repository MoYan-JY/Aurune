import type { AcousticProfile, AiIntent } from '@meloharbor/shared';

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

  return intent;
}
