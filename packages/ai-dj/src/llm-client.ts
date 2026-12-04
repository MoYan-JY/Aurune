// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { AcousticProfile, AiIntent, AiSettings } from '@meloharbor/shared';
import { parseAiIntentOffline } from './rule-parser.js';

const SYSTEM_PROMPT = `You are the acoustic intent parser for MeloHarbor (音栈), an immersive desktop music player.
Convert the user's natural language listening request into strict JSON ONLY (no markdown, no explanation).
Schema:
{
  "kind": "single_next" | "journey",
  "count": number (1-12; for single_next use 3 candidates; for journey use requested track count),
  "targetVocalness": number | null (0 = pure instrumental, 1 = heavy vocal),
  "vocalnessDelta": number | null (-0.5..+0.5 relative change from current track),
  "targetEnergy": number | null (0 = very calm/sleep, 1 = intense),
  "energyDelta": number | null (-0.5..+0.5),
  "targetBrightness": number | null (0 = warm/dark, 1 = bright/airy),
  "bpmMin": number | null,
  "bpmMax": number | null,
  "curve": "calm_down" | "energize" | "steady" | "instrumental_fade" | null,
  "durationMinutes": number | null,
  "keywords": string[],
  "preferLossless": boolean
}
NEVER invent song titles or artist names. Only output acoustic intent parameters.`;

/**
 * Calls user-configured OpenAI-compatible API or local Ollama endpoint to parse intent,
 * transparently falling back to the offline rule engine if offline, unconfigured, or timed out.
 */
export async function parseAiIntentWithEngine(
  prompt: string,
  config: AiSettings,
  apiKey: string | null,
  currentProfile?: AcousticProfile | null
): Promise<{ intent: AiIntent; engineUsed: AiSettings['mode'] }> {
  const offlineFallback = parseAiIntentOffline(prompt, currentProfile);

  if (config.mode === 'offline_rules') {
    return { intent: offlineFallback, engineUsed: 'offline_rules' };
  }

  if (config.mode === 'openai_compatible' && !apiKey) {
    return { intent: offlineFallback, engineUsed: 'offline_rules' };
  }

  const baseUrl = (config.baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl) {
    return { intent: offlineFallback, engineUsed: 'offline_rules' };
  }

  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const userContext = currentProfile
      ? `Current track acoustic profile: vocalness=${currentProfile.vocalness}, energy=${currentProfile.energy}, brightness=${currentProfile.brightness}, bpm=${currentProfile.bpm}.\nUser request: ${prompt}`
      : `User request: ${prompt}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model || 'qwen2.5:7b',
        temperature: 0.1,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userContext },
        ],
      }),
      signal: ctrl.signal,
    });

    if (!res.ok) {
      return { intent: offlineFallback, engineUsed: 'offline_rules' };
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = data.choices?.[0]?.message?.content ?? '';
    const jsonMatch = /\{[\s\S]*\}/.exec(rawContent);
    if (!jsonMatch) {
      return { intent: offlineFallback, engineUsed: 'offline_rules' };
    }

    const parsed = JSON.parse(jsonMatch[0]) as Partial<AiIntent>;
    const merged: AiIntent = {
      ...offlineFallback,
      kind: parsed.kind === 'journey' ? 'journey' : offlineFallback.kind,
      count:
        typeof parsed.count === 'number' && parsed.count >= 1 && parsed.count <= 15
          ? Math.round(parsed.count)
          : offlineFallback.count,
      targetVocalness:
        typeof parsed.targetVocalness === 'number'
          ? Math.max(0, Math.min(1, parsed.targetVocalness))
          : offlineFallback.targetVocalness,
      vocalnessDelta:
        typeof parsed.vocalnessDelta === 'number'
          ? parsed.vocalnessDelta
          : offlineFallback.vocalnessDelta,
      targetEnergy:
        typeof parsed.targetEnergy === 'number'
          ? Math.max(0, Math.min(1, parsed.targetEnergy))
          : offlineFallback.targetEnergy,
      energyDelta:
        typeof parsed.energyDelta === 'number' ? parsed.energyDelta : offlineFallback.energyDelta,
      targetBrightness:
        typeof parsed.targetBrightness === 'number'
          ? Math.max(0, Math.min(1, parsed.targetBrightness))
          : offlineFallback.targetBrightness,
      bpmMin: typeof parsed.bpmMin === 'number' ? parsed.bpmMin : offlineFallback.bpmMin,
      bpmMax: typeof parsed.bpmMax === 'number' ? parsed.bpmMax : offlineFallback.bpmMax,
      curve: parsed.curve ?? offlineFallback.curve,
      durationMinutes:
        typeof parsed.durationMinutes === 'number'
          ? parsed.durationMinutes
          : offlineFallback.durationMinutes,
      keywords: Array.isArray(parsed.keywords)
        ? Array.from(new Set([...offlineFallback.keywords, ...parsed.keywords.map(String)]))
        : offlineFallback.keywords,
      preferLossless:
        typeof parsed.preferLossless === 'boolean'
          ? parsed.preferLossless
          : offlineFallback.preferLossless,
    };

    return { intent: merged, engineUsed: config.mode };
  } catch {
    return { intent: offlineFallback, engineUsed: 'offline_rules' };
  } finally {
    clearTimeout(timer);
  }
}
