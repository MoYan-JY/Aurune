// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import type { TrackBeatGrid } from '@meloharbor/shared';
import { decodeAudioUnified, probeFfmpeg } from './decoder.js';
import { extractBeatAndKeyGrid, OnnxModelManager } from './beat-and-key.js';

export type AnalysisJobKind = 'beats_and_key' | 'drum_onsets' | 'stems_window';
export type AnalysisPriority = 'transition' | 'on_screen' | 'background';

export interface AnalysisJobRequest {
  jobId?: string;
  trackId: string;
  filePath: string;
  kind: AnalysisJobKind;
  priority: AnalysisPriority;
  playbackEpoch?: number; // Strongly bound for transition / on_screen tasks
  deadlineMs?: number; // Epoch timestamp ms; smallest remaining margin wins within 'transition'
  ffmpegPath?: string | null;
  maxSeconds?: number;
  customRunner?: (ctx: { signal: AbortSignal; isStale: () => boolean }) => Promise<TrackBeatGrid | null>;
}

interface InternalJob extends AnalysisJobRequest {
  jobId: string;
  enqueuedAt: number;
  resolve: (result: TrackBeatGrid | null) => void;
}

const PRIORITY_RANK: Record<AnalysisPriority, number> = {
  transition: 0,
  on_screen: 1,
  background: 2,
};

/**
 * Sprint 2 (T2.1) Preemptive Epoch-Bound Audio AI Analysis Scheduler:
 * - Priority ordering: `transition` (smallest deadline margin first) > `on_screen` > `background`
 * - Strong `playbackEpoch` binding: drops stale queued jobs & aborts active chunk processing at block boundaries
 * - Idle 30s auto-release (`idleExitMs`) to return memory to OS (strictly < 900 MB RSS budget)
 */
export class AudioAnalysisScheduler {
  private queue: InternalJob[] = [];
  private activeJob: InternalJob | null = null;
  private activeAbort: AbortController | null = null;
  private currentPlaybackEpoch = 0;
  private workerActive = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly idleExitMs: number;
  private readonly modelManager: OnnxModelManager | null;
  private readonly onWorkerIdleExit?: () => void;
  private completedCount = 0;
  private droppedStaleCount = 0;
  private seq = 1;

  constructor(options?: {
    idleExitMs?: number;
    modelsDir?: string;
    onWorkerIdleExit?: () => void;
  }) {
    this.idleExitMs = options?.idleExitMs ?? 30_000;
    this.modelManager = options?.modelsDir ? new OnnxModelManager(options.modelsDir) : null;
    this.onWorkerIdleExit = options?.onWorkerIdleExit;
  }

  public getCurrentEpoch(): number {
    return this.currentPlaybackEpoch;
  }

  public getStats(): {
    workerActive: boolean;
    queuedJobs: number;
    activeJobId: string | null;
    completedCount: number;
    droppedStaleCount: number;
    rssMb: number;
  } {
    return {
      workerActive: this.workerActive,
      queuedJobs: this.queue.length + (this.activeJob ? 1 : 0),
      activeJobId: this.activeJob?.jobId ?? null,
      completedCount: this.completedCount,
      droppedStaleCount: this.droppedStaleCount,
      rssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    };
  }

  public getModelManager(): OnnxModelManager | null {
    return this.modelManager;
  }

  /**
   * Advances `playbackEpoch`, immediately dropping stale epoch-bound queued jobs
   * and signaling the active job's AbortController so it exits cleanly at the next chunk boundary.
   */
  public updatePlaybackEpoch(newEpoch: number): { dropped: number; abortedActive: boolean } {
    if (newEpoch <= this.currentPlaybackEpoch) {
      return { dropped: 0, abortedActive: false };
    }
    this.currentPlaybackEpoch = newEpoch;

    let dropped = 0;
    const kept: InternalJob[] = [];
    for (const job of this.queue) {
      if (job.playbackEpoch !== undefined && job.playbackEpoch < newEpoch) {
        dropped += 1;
        this.droppedStaleCount += 1;
        job.resolve(null);
      } else {
        kept.push(job);
      }
    }
    this.queue = kept;

    let abortedActive = false;
    if (
      this.activeJob &&
      this.activeJob.playbackEpoch !== undefined &&
      this.activeJob.playbackEpoch < newEpoch
    ) {
      this.activeAbort?.abort();
      abortedActive = true;
    }

    return { dropped, abortedActive };
  }

  public schedule(req: AnalysisJobRequest): Promise<TrackBeatGrid | null> {
    // Reject immediately if already bound to an outdated playbackEpoch
    if (req.playbackEpoch !== undefined && req.playbackEpoch < this.currentPlaybackEpoch) {
      this.droppedStaleCount += 1;
      return Promise.resolve(null);
    }

    const jobId = req.jobId ?? `ana_${this.seq++}_${req.trackId.slice(0, 8)}`;

    return new Promise<TrackBeatGrid | null>((resolve) => {
      const job: InternalJob = {
        ...req,
        jobId,
        enqueuedAt: Date.now(),
        resolve,
      };

      this.queue.push(job);
      this.sortQueue();

      // Preempt lower-priority active background job when a higher-priority transition/on_screen job arrives!
      if (
        this.activeJob &&
        PRIORITY_RANK[job.priority] < PRIORITY_RANK[this.activeJob.priority]
      ) {
        const preempted = this.activeJob;
        this.activeAbort?.abort();
        // Re-enqueue preempted lower-priority job if still valid for current playbackEpoch
        if (
          (preempted.priority === 'background' || preempted.priority === 'on_screen') &&
          (preempted.playbackEpoch === undefined || preempted.playbackEpoch >= this.currentPlaybackEpoch) &&
          !this.queue.includes(preempted)
        ) {
          this.queue.push(preempted);
          this.sortQueue();
        }
      }

      this.clearIdleTimer();
      this.pump();
    });
  }

  private sortQueue(): void {
    const now = Date.now();
    this.queue.sort((a, b) => {
      const rankDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (rankDiff !== 0) return rankDiff;
      if (a.priority === 'transition' && b.priority === 'transition') {
        const marginA = (a.deadlineMs ?? now + 60_000) - now;
        const marginB = (b.deadlineMs ?? now + 60_000) - now;
        if (marginA !== marginB) return marginA - marginB;
      }
      return a.enqueuedAt - b.enqueuedAt;
    });
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private armIdleTimer(): void {
    this.clearIdleTimer();
    if (!this.workerActive) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.activeJob && this.queue.length === 0) {
        this.workerActive = false;
        this.onWorkerIdleExit?.();
      }
    }, this.idleExitMs);
    this.idleTimer.unref?.();
  }

  private pump(): void {
    if (this.activeJob) return;
    const next = this.queue.shift();
    if (!next) {
      this.armIdleTimer();
      return;
    }

    // Re-check epoch right before executing
    if (next.playbackEpoch !== undefined && next.playbackEpoch < this.currentPlaybackEpoch) {
      this.droppedStaleCount += 1;
      next.resolve(null);
      this.pump();
      return;
    }

    this.workerActive = true;
    this.clearIdleTimer();
    this.activeJob = next;
    const ctrl = new AbortController();
    this.activeAbort = ctrl;

    const isStale = () =>
      ctrl.signal.aborted ||
      (next.playbackEpoch !== undefined && next.playbackEpoch < this.currentPlaybackEpoch);

    const runJob = async (): Promise<TrackBeatGrid | null> => {
      // Yield once so rapid burst schedules can sort/preempt cleanly before heavy DSP starts
      await new Promise((r) => setImmediate(r));
      if (isStale()) return null;

      if (next.customRunner) {
        return await next.customRunner({ signal: ctrl.signal, isStale });
      }

      const decoded = await decodeAudioUnified(next.filePath, {
        ffmpegPath: next.ffmpegPath,
        maxSeconds: next.maxSeconds ?? 180,
        signal: ctrl.signal,
      });
      if (!decoded || isStale()) return null;

      return extractBeatAndKeyGrid(next.trackId, decoded, {
        decoderUsed: decoded.decoderUsed,
        engineUsed: 'ts_spectral_flux',
        shouldAbort: isStale,
      });
    };

    void runJob()
      .then((grid) => {
        if (this.activeJob === next) {
          this.activeJob = null;
          this.activeAbort = null;
        }
        const wasRequeued = this.queue.includes(next);
        if (!wasRequeued) {
          if (grid && !isStale()) {
            this.completedCount += 1;
            next.resolve(grid);
          } else {
            this.droppedStaleCount += 1;
            next.resolve(null);
          }
        }
      })
      .catch(() => {
        if (this.activeJob === next) {
          this.activeJob = null;
          this.activeAbort = null;
        }
        if (!this.queue.includes(next)) {
          next.resolve(null);
        }
      })
      .finally(() => {
        this.pump();
      });
  }

  public dispose(): void {
    this.clearIdleTimer();
    this.activeAbort?.abort();
    for (const j of this.queue) j.resolve(null);
    this.queue = [];
    this.activeJob = null;
    this.workerActive = false;
  }

  public buildRuntimeStatus(customFfmpegPath?: string | null) {
    const ff = probeFfmpeg(customFfmpegPath);
    const st = this.getStats();
    return {
      ffmpegPath: ff.ffmpegPath,
      ffmpegVersion: ff.version,
      hasRubberband: ff.hasRubberband,
      workerActive: st.workerActive,
      rssMb: st.rssMb,
      queuedJobs: st.queuedJobs,
      models: this.modelManager ? this.modelManager.listStatuses() : [],
    };
  }
}
