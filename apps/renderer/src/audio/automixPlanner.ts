// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { TrackBeatGrid } from '@meloharbor/shared';

export type AutomixStrategy = 'beatCut' | 'bassSwap' | 'tailRide' | 'plainBlend';

export interface AutomixTransitionPlan {
  strategy: AutomixStrategy;
  durationSec: number;
  keyCompatibility: number; // 1.0 | 0.85 | 0.70 | 0.40
  outgoingTempoTarget: number; // 0.94..1.06 (locked with preservesPitch = true)
  incomingTempoStart: number; // 0.94..1.06 (ramps smoothly to 1.0)
  bassSwapAtFraction: number; // 0..1
  entryOffsetSec: number;
  triggerRemainingSec: number;
  reason: string;
}

export interface AutomixPlanInput {
  outgoing: TrackBeatGrid | null;
  incoming: TrackBeatGrid | null;
  outgoingDurationSec: number;
  baseCrossfadeSec?: number;
  incomingHotStart?: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeCamelotCompatibility(keyA?: string | null, keyB?: string | null): number {
  const parse = (code?: string | null): { num: number; letter: 'A' | 'B' } | null => {
    if (!code) return null;
    const m = /^(\d{1,2})\s*([AB])$/i.exec(code.trim());
    if (!m) return null;
    const num = Number(m[1]);
    if (num < 1 || num > 12) return null;
    return { num, letter: m[2].toUpperCase() as 'A' | 'B' };
  };

  const a = parse(keyA);
  const b = parse(keyB);
  if (!a || !b) return 0.85;

  const rawDiff = Math.abs(a.num - b.num);
  const ringDist = Math.min(rawDiff, 12 - rawDiff);
  const sameMode = a.letter === b.letter;

  if (ringDist === 0) return 1.0;
  if (ringDist === 1 && sameMode) return 1.0;
  if (ringDist === 1 && !sameMode) return 0.85;
  if (ringDist === 2 && sameMode) return 0.85;
  if (ringDist <= 3) return 0.7;
  return 0.4;
}

function resolveEffectiveBpmRatio(outBpm: number, inBpm: number): number {
  if (outBpm <= 0 || inBpm <= 0) return 1;
  // Fold half/double-time BPM cleanly (e.g., 75 BPM <-> 150 BPM)
  const candidates = [inBpm / outBpm, (inBpm * 2) / outBpm, (inBpm * 0.5) / outBpm];
  let best = candidates[0];
  let bestDist = Math.abs(1 - best);
  for (const c of candidates) {
    const d = Math.abs(1 - c);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/**
 * Four-State Real-Beat AutoMix 2.0 Decision Machine (T2.2):
 * 1. `plainBlend` — missing/low-confidence beat grid or huge tempo divergence (> ±18%)
 * 2. `tailRide`   — outgoing track decays gently (`outroSlopeDbPerSec < -1.5 dB/s`), cradling its natural tail
 * 3. `beatCut`    — hot opening on incoming track (zero intro silence) or strong key clash (0.40) -> 40ms beat-snapped hard cut
 * 4. `bassSwap`   — default DJ beat-matched transition with low-band BiquadFilter swap + ±6% pitch-preserved tempo bend
 */
export function planAutomixTransition(input: AutomixPlanInput): AutomixTransitionPlan {
  const { outgoing, incoming, outgoingDurationSec } = input;
  const baseFade = clamp(input.baseCrossfadeSec ?? 6.0, 2.0, 12.0);
  const keyCompat = computeCamelotCompatibility(outgoing?.camelotKey, incoming?.camelotKey);

  const hasReliableGrids =
    Boolean(outgoing && incoming) &&
    (outgoing?.confidence ?? 0) >= 0.25 &&
    (incoming?.confidence ?? 0) >= 0.25 &&
    (outgoing?.beats.length ?? 0) >= 4 &&
    (incoming?.beats.length ?? 0) >= 4;

  if (!hasReliableGrids || !outgoing || !incoming) {
    const dur = Math.round(clamp(baseFade * keyCompat, 1.4, 8.0) * 100) / 100;
    return {
      strategy: 'plainBlend',
      durationSec: dur,
      keyCompatibility: keyCompat,
      outgoingTempoTarget: 1.0,
      incomingTempoStart: 1.0,
      bassSwapAtFraction: 0.5,
      entryOffsetSec: Math.max(0, Math.min(2.0, incoming?.introSilenceSec ?? 0)),
      triggerRemainingSec: dur,
      reason: '缺少可靠节拍网格，使用调性缩放平稳渐变 (plainBlend)',
    };
  }

  const bpmRatio = resolveEffectiveBpmRatio(outgoing.bpm, incoming.bpm);
  const tempoDeltaPct = Math.abs(bpmRatio - 1);

  if (tempoDeltaPct > 0.18) {
    const dur = Math.round(clamp(baseFade * keyCompat, 1.5, 6.5) * 100) / 100;
    return {
      strategy: 'plainBlend',
      durationSec: dur,
      keyCompatibility: keyCompat,
      outgoingTempoTarget: 1.0,
      incomingTempoStart: 1.0,
      bassSwapAtFraction: 0.5,
      entryOffsetSec: Math.max(0, Math.min(2.0, incoming.introSilenceSec)),
      triggerRemainingSec: dur,
      reason: `前后曲 BPM 跨度较大（${Math.round(outgoing.bpm)} → ${Math.round(incoming.bpm)}），回退平滑淡入 (plainBlend)`,
    };
  }

  // Smooth pitch-preserved tempo bend clamped strictly within ±6% ([0.94, 1.06])
  const midRatio = Math.sqrt(bpmRatio);
  const outgoingTempoTarget = Math.round(clamp(midRatio, 0.94, 1.06) * 1000) / 1000;
  const incomingTempoStart = Math.round(clamp(1 / midRatio, 0.94, 1.06) * 1000) / 1000;

  // Strategy A: `tailRide` when outgoing song has a clear fade-out slope (< -1.5 dB/s)
  if (outgoing.outroSlopeDbPerSec < -1.5) {
    const beatDur = 60 / Math.max(60, outgoing.bpm);
    const dur = Math.round(clamp(beatDur * 12 * keyCompat, 2.2, 9.5) * 100) / 100;
    return {
      strategy: 'tailRide',
      durationSec: dur,
      keyCompatibility: keyCompat,
      outgoingTempoTarget,
      incomingTempoStart,
      bassSwapAtFraction: 0.35,
      entryOffsetSec: Math.max(0, Math.min(2.5, incoming.introSilenceSec)),
      triggerRemainingSec: Math.min(Math.max(2.0, outgoingDurationSec * 0.25), dur + 0.5),
      reason: `尾奏自然衰减 (${outgoing.outroSlopeDbPerSec} dB/s)，启用余韵托举过渡 (tailRide · 调性系数 ${keyCompat})`,
    };
  }

  // Strategy B: `beatCut` for hot-opening incoming track (introSilence < 0.25s and explicit hot start or harmonic clash 0.40)
  const isHotOpen = input.incomingHotStart || (incoming.introSilenceSec <= 0.12 && keyCompat <= 0.4);
  if (isHotOpen) {
    const beatDur = 60 / Math.max(60, outgoing.bpm);
    const snapEntry = incoming.downbeats[0] ?? incoming.beats[0] ?? 0;
    return {
      strategy: 'beatCut',
      durationSec: 0.04, // Crisp 40ms beat-snapped hard cut!
      keyCompatibility: keyCompat,
      outgoingTempoTarget,
      incomingTempoStart,
      bassSwapAtFraction: 0.0,
      entryOffsetSec: Math.max(0, Math.min(1.5, snapEntry)),
      triggerRemainingSec: Math.max(0.25, Math.min(2.0, beatDur * 2)),
      reason: `热开场/强节拍瞬切（40ms 踩点硬切 beatCut · 调性 ${outgoing.camelotKey} → ${incoming.camelotKey}）`,
    };
  }

  // Strategy C: `bassSwap` (default real-beat DJ low-band swap!)
  const beatDur = 60 / Math.max(60, outgoing.bpm);
  const rawBarsSec = beatDur * 12; // 3 bars of 4/4
  const dur = Math.round(clamp(rawBarsSec * keyCompat, 2.0, 10.0) * 100) / 100;
  const entryOffset = Math.max(0, Math.min(2.0, incoming.introSilenceSec));

  return {
    strategy: 'bassSwap',
    durationSec: dur,
    keyCompatibility: keyCompat,
    outgoingTempoTarget,
    incomingTempoStart,
    bassSwapAtFraction: 0.5,
    entryOffsetSec: entryOffset,
    triggerRemainingSec: Math.min(Math.max(2.0, outgoingDurationSec * 0.3), dur),
    reason: `真节拍低频互换 (bassSwap · ${Math.round(outgoing.bpm)}→${Math.round(incoming.bpm)} BPM · ${outgoing.camelotKey}→${incoming.camelotKey} · 系数 ${keyCompat})`,
  };
}
