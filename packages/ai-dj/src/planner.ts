import crypto from 'node:crypto';
import type {
  AcousticProfile,
  AiCandidate,
  AiIntent,
  AiProposal,
  AiSettings,
  QueueSnapshot,
  Track,
} from '@meloharbor/shared';
import { parseAiIntentWithEngine } from './llm-client.js';
import { runPlayabilityGate } from './playability-gate.js';

export interface AiDjStorePort {
  listAllTracks(): Track[];
  getTrackById(trackId: string): Track | null;
  getAcousticProfile(trackId: string): AcousticProfile | null;
  listAllAcousticProfiles(): Map<string, AcousticProfile>;
  getQueueSnapshot(): QueueSnapshot;
  enqueueTracks(
    trackIds: string[],
    mode: 'next' | 'end',
    origin: 'ai_single' | 'ai_journey',
    aiProposalId: string,
    options?: { skipEpochBump?: boolean }
  ): QueueSnapshot;
  removeQueueItemsByProposal(aiProposalId: string): QueueSnapshot;
}

function sourceBadgeForTrack(track: Track): string {
  if (track.source === 'local') {
    return track.audioSpec.lossless ? `本地无损 ${track.audioSpec.codec}` : '本地曲库';
  }
  if (track.source === 'netease') return '网易云歌单';
  if (track.source === 'kugou') return '酷狗歌单';
  if (track.source === 'qq') return 'QQ 音乐';
  return '本地曲库';
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function buildTrackReason(
  track: Track,
  profile: AcousticProfile | null,
  intent: AiIntent,
  currentProfile: AcousticProfile | null
): string {
  const parts: string[] = [];
  if (profile) {
    if (profile.vocalness <= 0.22) {
      parts.push('纯器乐织体，几乎无人声干扰');
    } else if (
      currentProfile &&
      profile.vocalness < currentProfile.vocalness - 0.12
    ) {
      parts.push(
        `人声占比显著更低（${Math.round(profile.vocalness * 100)}% vs 当前 ${Math.round(currentProfile.vocalness * 100)}%）`
      );
    } else if (profile.vocalness <= 0.45) {
      parts.push(`轻人声氛围（占比 ${Math.round(profile.vocalness * 100)}%）`);
    }

    if (intent.targetEnergy !== undefined && Math.abs(profile.energy - intent.targetEnergy) < 0.22) {
      parts.push(profile.energy < 0.38 ? '能量柔和静谧' : '律动能量贴合');
    } else if (profile.bpm > 0) {
      parts.push(`约 ${Math.round(profile.bpm)} BPM`);
    }
  } else {
    parts.push('已通过可播性校验');
  }

  if (track.source === 'local' && track.audioSpec.lossless) {
    parts.push(`本地 ${track.audioSpec.codec} 无损直播`);
  } else {
    parts.push(sourceBadgeForTrack(track));
  }
  return parts.join(' · ');
}

function scoreTrackForTarget(
  track: Track,
  profile: AcousticProfile | null,
  target: {
    vocalness?: number;
    energy?: number;
    brightness?: number;
    bpmMin?: number;
    bpmMax?: number;
    keywords: string[];
    preferLossless?: boolean;
  },
  currentProfile: AcousticProfile | null
): number {
  let score = 0.5;
  const p = profile ?? {
    trackId: track.trackId,
    integratedLufs: -14,
    truePeakDb: -1,
    bpm: 96,
    energy: 0.45,
    vocalness: 0.5,
    brightness: 0.5,
    moodTags: [],
    analyzedAt: '',
  };

  if (target.vocalness !== undefined) {
    const dist = Math.abs(p.vocalness - target.vocalness);
    score += (1 - dist) * 0.45;
    // Extra bonus when strictly lower vocalness than current track when requested
    if (currentProfile && target.vocalness < currentProfile.vocalness && p.vocalness < currentProfile.vocalness) {
      score += 0.15;
    }
  }

  if (target.energy !== undefined) {
    score += (1 - Math.abs(p.energy - target.energy)) * 0.3;
  }

  if (target.brightness !== undefined) {
    score += (1 - Math.abs(p.brightness - target.brightness)) * 0.12;
  }

  if (target.bpmMin !== undefined && p.bpm >= target.bpmMin) score += 0.08;
  if (target.bpmMax !== undefined && p.bpm <= target.bpmMax) score += 0.08;

  const metaHaystack = `${track.title} ${track.artist} ${track.album} ${p.moodTags.join(' ')}`.toLowerCase();
  for (const kw of target.keywords) {
    if (kw && metaHaystack.includes(kw.toLowerCase())) {
      score += 0.12;
    }
  }

  if (target.preferLossless && track.source === 'local' && track.audioSpec.lossless) {
    score += 0.15;
  }
  if (track.isFavorite) {
    score += 0.05;
  }

  return Math.round(score * 1000) / 1000;
}

export class AiDjService {
  private readonly store: AiDjStorePort;
  private proposals = new Map<string, AiProposal>();

  constructor(store: AiDjStorePort) {
    this.store = store;
  }

  public async createProposal(params: {
    prompt: string;
    currentTrackId: string | null;
    expectedQueueEpoch: number;
    config: AiSettings;
    apiKey: string | null;
    verifyLocalDisk?: boolean;
  }): Promise<AiProposal> {
    const currentProfile = params.currentTrackId
      ? this.store.getAcousticProfile(params.currentTrackId)
      : null;

    const { intent, engineUsed } = await parseAiIntentWithEngine(
      params.prompt,
      params.config,
      params.apiKey,
      currentProfile
    );

    const allTracks = this.store.listAllTracks();
    const exclude = new Set<string>();
    if (params.currentTrackId) exclude.add(params.currentTrackId);

    // Mandatory Playability Gate — ZERO hallucination possible!
    const gate = runPlayabilityGate(allTracks, {
      excludeTrackIds: exclude,
      verifyLocalDisk: params.verifyLocalDisk,
    });

    const profileMap = this.store.listAllAcousticProfiles();
    let candidates: AiCandidate[] = [];

    if (intent.kind === 'journey') {
      candidates = this.planJourneyCurve(
        gate.admitted,
        profileMap,
        intent,
        currentProfile
      );
    } else {
      const scored = gate.admitted
        .map((track) => {
          const profile = profileMap.get(track.trackId) ?? null;
          const score = scoreTrackForTarget(
            track,
            profile,
            {
              vocalness: intent.targetVocalness,
              energy: intent.targetEnergy,
              brightness: intent.targetBrightness,
              bpmMin: intent.bpmMin,
              bpmMax: intent.bpmMax,
              keywords: intent.keywords,
              preferLossless: intent.preferLossless,
            },
            currentProfile
          );
          return {
            track,
            acoustic: profile,
            score,
            reason: buildTrackReason(track, profile, intent, currentProfile),
            sourceBadge: sourceBadgeForTrack(track),
            playabilityVerified: true,
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, Math.min(3, Math.max(1, intent.count)));

      candidates = scored;
    }

    const summary =
      candidates.length === 0
        ? '曲库中没有符合可播性门控的候选曲目（试听与无版权曲目已自动过滤）'
        : intent.kind === 'journey'
          ? `已按「${intent.curve === 'instrumental_fade' ? '渐入纯器乐' : intent.curve === 'energize' ? '渐进提神' : '平稳沉静'}」曲线规划 ${candidates.length} 首真实可播曲目`
          : `已从本人真实可播曲库甄选 ${candidates.length} 首候选项，可在不打断当前歌曲的前提下 15 秒试听`;

    const proposal: AiProposal = {
      proposalId: `prop_${crypto.randomUUID().slice(0, 12)}`,
      queueEpoch: params.expectedQueueEpoch,
      createdAt: new Date().toISOString(),
      intent,
      engineUsed,
      summary,
      candidates,
      filteredOutCount: gate.rejected.length,
      applied: false,
      undone: false,
    };

    this.proposals.set(proposal.proposalId, proposal);
    return proposal;
  }

  private planJourneyCurve(
    admitted: Track[],
    profileMap: Map<string, AcousticProfile>,
    intent: AiIntent,
    currentProfile: AcousticProfile | null
  ): AiCandidate[] {
    const steps = Math.min(intent.count, admitted.length);
    if (steps <= 0) return [];

    const startEnergy = currentProfile?.energy ?? 0.55;
    const startVocal = currentProfile?.vocalness ?? 0.65;

    let endEnergy = intent.targetEnergy ?? 0.25;
    let endVocal = intent.targetVocalness ?? 0.15;
    if (intent.curve === 'energize') {
      endEnergy = intent.targetEnergy ?? 0.82;
      endVocal = intent.targetVocalness ?? 0.6;
    } else if (intent.curve === 'instrumental_fade') {
      endEnergy = intent.targetEnergy ?? 0.24;
      endVocal = 0.08;
    }

    const remaining = [...admitted];
    const picked: AiCandidate[] = [];

    for (let step = 0; step < steps; step++) {
      const t = steps === 1 ? 1 : (step + 1) / steps;
      const targetEnergy = clamp(startEnergy + (endEnergy - startEnergy) * t, 0.05, 0.95);
      const targetVocalness = clamp(startVocal + (endVocal - startVocal) * t, 0.05, 0.95);

      let bestIdx = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const track = remaining[i];
        const profile = profileMap.get(track.trackId) ?? null;
        const s = scoreTrackForTarget(
          track,
          profile,
          {
            vocalness: targetVocalness,
            energy: targetEnergy,
            brightness: intent.targetBrightness,
            keywords: intent.keywords,
            preferLossless: intent.preferLossless,
          },
          currentProfile
        );
        if (s > bestScore) {
          bestScore = s;
          bestIdx = i;
        }
      }

      const [chosen] = remaining.splice(bestIdx, 1);
      const profile = profileMap.get(chosen.trackId) ?? null;
      picked.push({
        track: chosen,
        acoustic: profile,
        score: bestScore,
        reason: `第 ${step + 1}/${steps} 站 · ${buildTrackReason(chosen, profile, intent, currentProfile)}`,
        sourceBadge: sourceBadgeForTrack(chosen),
        playabilityVerified: true,
        stepIndex: step,
        targetEnergy: Math.round(targetEnergy * 100) / 100,
        targetVocalness: Math.round(targetVocalness * 100) / 100,
      });
    }

    return picked;
  }

  /**
   * Transactionally applies an AI proposal to the queue ONLY IF queueEpoch has NOT changed
   * since the proposal was created (strictly prevents stale AI proposals from mutating
   * a user's manually changed queue!).
   */
  public applyProposal(
    proposalId: string,
    selectedTrackIds: string[],
    expectedQueueEpoch: number
  ): { applied: boolean; reason?: string; queue: QueueSnapshot } {
    const currentQueue = this.store.getQueueSnapshot();
    const proposal = this.proposals.get(proposalId);
    if (!proposal) {
      return { applied: false, reason: '提案不存在或已失效', queue: currentQueue };
    }
    if (proposal.undone) {
      return { applied: false, reason: '该提案已被撤销，无法再次应用', queue: currentQueue };
    }
    if (
      proposal.queueEpoch !== currentQueue.queueEpoch ||
      expectedQueueEpoch !== currentQueue.queueEpoch
    ) {
      return {
        applied: false,
        reason: '检测到您已手动切歌或修改播放队列，旧 AI 建议已自动作废',
        queue: currentQueue,
      };
    }

    // Re-verify all selected IDs are actually part of this verified proposal
    const allowedSet = new Set(proposal.candidates.map((c) => c.track.trackId));
    const safeIds = selectedTrackIds.filter((id) => allowedSet.has(id));
    if (safeIds.length === 0) {
      return { applied: false, reason: '未选择有效曲目', queue: currentQueue };
    }

    const origin = proposal.intent.kind === 'journey' ? 'ai_journey' : 'ai_single';
    const updatedQueue = this.store.enqueueTracks(safeIds, 'next', origin, proposalId);
    proposal.applied = true;
    return { applied: true, queue: updatedQueue };
  }

  public undoProposal(proposalId: string): { undone: boolean; queue: QueueSnapshot } {
    const proposal = this.proposals.get(proposalId);
    if (proposal) {
      proposal.undone = true;
      proposal.applied = false;
    }
    const queue = this.store.removeQueueItemsByProposal(proposalId);
    return { undone: true, queue };
  }

  public invalidateProposalsForEpoch(newQueueEpoch: number): void {
    for (const proposal of this.proposals.values()) {
      if (proposal.queueEpoch < newQueueEpoch && !proposal.applied) {
        proposal.undone = true;
      }
    }
  }
}
