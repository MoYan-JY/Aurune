// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune True-Sync v2.2 — 4-Layer Closed-Loop Syllable Synchronization Orchestrator
 *
 * Coordinates:
 * - Layer 1: 0ms `syllable_sync_v3:<trackId>` cache check
 * - Layer 2: Verbatim lyrics (AMLL TTML / KRC / YRC / QRC / Local) -> MasterOffsetCalibrator NCC
 *            zero-point calibration (<60ms) + `refineCoarseVerbatimWords` coarse-block subdivision
 *            (with instant `version_mismatch` rejection & fallback!)
 * - Layer 3: Tier-A local offline ONNX CTC phoneme forced alignment (first-30s priority fast pass
 *            <300ms + background full-track pass)
 * - Layer 4: Tier-B Formant + YIN Pitch + HPSS zero-model syllable forced aligner
 */

import {
  computeLyricsStructureHash,
  TRUE_SYNC_ALIGNER_VERSION,
  type ParsedLyrics,
} from '@meloharbor/shared';
import {
  acquireStereo16kForAlignment,
  alignLyricsToVocalEnvelope,
  extractVocalEnvelopeFromPcm,
  refineCoarseVerbatimWords,
} from './vocalOnsetAligner';
import {
  buildActualCalibrationEnvelope,
  buildExpectedVocalEnvelopeFromLyrics,
  estimateMasterOffsetByNcc,
  type MasterOffsetCalibrationResult,
} from './masterOffsetCalibrator';

export interface TrueSyncRunOptions {
  trackId: string;
  audioUrl: string;
  provider?: string;
  lyrics: ParsedLyrics;
  /** Original pre-upgrade line-timed lyrics kept as clean fallback if cross-source lyrics fail NCC version check */
  fallbackLineLyrics?: ParsedLyrics | null;
  isVerbatim: boolean;
  forceRecalibrate?: boolean;
  signal?: AbortSignal;
  onPartialLyrics?: (partial: ParsedLyrics) => void;
}

export interface TrueSyncRunResult {
  action: 'noop_cached' | 'calibrated' | 'aligned' | 'version_mismatch_aligned' | 'unavailable';
  lyrics?: ParsedLyrics;
  calibration?: MasterOffsetCalibrationResult;
}

export function isAlreadyCalibratedV3(lyrics: ParsedLyrics | null | undefined): boolean {
  if (!lyrics || lyrics.alignerVersion !== TRUE_SYNC_ALIGNER_VERSION) return false;
  return (
    lyrics.syllableAlignedBy === 'amll_ttml' ||
    lyrics.syllableAlignedBy === 'cross_source_calibrated' ||
    lyrics.syllableAlignedBy === 'ctc_forced_align' ||
    lyrics.syllableAlignedBy === 'formant_hpss_dp' ||
    (lyrics.syllableAlignedBy === 'native_verbatim' && typeof lyrics.masterShiftMs === 'number')
  );
}

async function runLocalForcedAlignment(
  baseLyrics: ParsedLyrics,
  stereo: { left: Float32Array; right: Float32Array | null; sampleRate: number; audioContentSig?: string },
  trackId: string,
  signal?: AbortSignal,
  onPartialLyrics?: (partial: ParsedLyrics) => void
): Promise<ParsedLyrics | null> {
  if (signal?.aborted) return null;

  // Strip any untrusted coarse words before running forced alignment on fallback lines
  const cleanBase: ParsedLyrics = {
    ...baseLyrics,
    masterShiftMs: 0,
    lines: baseLyrics.lines.map((l) => ({ ...l, words: undefined })),
  };

  // Tier-A: Try local offline ONNX CTC phoneme forced aligner (if user downloaded optional model)
  const alignCtc = typeof window !== 'undefined' ? window.meloharbor?.lyricsAlignWithCtc : undefined;
  if (typeof alignCtc === 'function') {
    try {
      const modelSt = await window.meloharbor?.trueSyncGetModelStatus?.().catch(() => null);
      if (modelSt?.ready && !signal?.aborted) {
        // Priority Pass 1: First 30 seconds (<300ms immediate syllable sync!)
        const fastPass = await alignCtc({
          trackId,
          lyrics: cleanBase,
          pcmLeft: stereo.left,
          pcmRight: stereo.right,
          sampleRate: stereo.sampleRate,
          maxAudioMs: 30_000,
        }).catch(() => null);
        if (signal?.aborted) return null;
        if (fastPass?.ok && fastPass.lyrics) {
          onPartialLyrics?.({
            ...fastPass.lyrics,
            audioContentSig: stereo.audioContentSig,
            lyricsHash: computeLyricsStructureHash(fastPass.lyrics),
          });
          // Background Pass 2: Full-track CTC alignment
          const fullPass = await alignCtc({
            trackId,
            lyrics: cleanBase,
            pcmLeft: stereo.left,
            pcmRight: stereo.right,
            sampleRate: stereo.sampleRate,
          }).catch(() => null);
          if (signal?.aborted) return null;
          if (fullPass?.ok && fullPass.lyrics) {
            return {
              ...fullPass.lyrics,
              audioContentSig: stereo.audioContentSig,
              lyricsHash: computeLyricsStructureHash(fullPass.lyrics),
            };
          }
          return {
            ...fastPass.lyrics,
            audioContentSig: stereo.audioContentSig,
            lyricsHash: computeLyricsStructureHash(fastPass.lyrics),
          };
        }
      }
    } catch {
      // Seamless fallback to Tier-B
    }
  }

  if (signal?.aborted) return null;

  // Tier-B: Anti-aliased 5ms STFT HPSS + 8-band Formant + YIN Pitch Syllable Forced Aligner
  const envelope = extractVocalEnvelopeFromPcm(
    { left: stereo.left, right: stereo.right },
    stereo.sampleRate,
    5
  );
  if (signal?.aborted) return null;
  const aligned = alignLyricsToVocalEnvelope(cleanBase, envelope);
  return {
    ...aligned,
    audioContentSig: stereo.audioContentSig,
    lyricsHash: computeLyricsStructureHash(aligned),
    alignerVersion: TRUE_SYNC_ALIGNER_VERSION,
  };
}

/**
 * Executes the True-Sync v2.2 calibration (for verbatim lyrics) or Tier-A/Tier-B forced alignment
 * (for line-timed lyrics / rejected wrong-edition cross-source lyrics) and persists calibrated
 * results to `syllable_sync_v3:<trackId>`.
 */
export async function runTrueSyncCalibrationOrAlignment(
  opts: TrueSyncRunOptions
): Promise<TrueSyncRunResult> {
  const { trackId, audioUrl, provider, lyrics, fallbackLineLyrics, isVerbatim, forceRecalibrate, signal, onPartialLyrics } = opts;
  if (!audioUrl || !lyrics || !Array.isArray(lyrics.lines) || lyrics.lines.length === 0) {
    return { action: 'unavailable' };
  }
  if (signal?.aborted) return { action: 'unavailable' };
  if (!forceRecalibrate && isAlreadyCalibratedV3(lyrics)) {
    return { action: 'noop_cached', lyrics };
  }

  const stereo = await acquireStereo16kForAlignment(audioUrl, trackId, signal, provider);
  if (!stereo || signal?.aborted) {
    return { action: 'unavailable' };
  }

  if (isVerbatim) {
    const envelope = extractVocalEnvelopeFromPcm(
      { left: stereo.left, right: stereo.right },
      stereo.sampleRate,
      5
    );
    if (signal?.aborted) return { action: 'unavailable' };

    const expectedEnv = buildExpectedVocalEnvelopeFromLyrics(lyrics, envelope.durationMs, 10);
    const actualEnv = buildActualCalibrationEnvelope(envelope, 10);
    const cal = estimateMasterOffsetByNcc(expectedEnv, actualEnv, 10, 2500);
    if (signal?.aborted) return { action: 'unavailable' };

    const isCrossSource =
      lyrics.verbatimSource === 'cross_source_verbatim' ||
      Boolean(lyrics.sourceLabel && /跨源|AMLL/i.test(lyrics.sourceLabel));

    // Gate: Reject wrong-edition cross-source lyrics immediately (NEVER pollute syllable_sync_v3!)
    if (cal.status === 'version_mismatch' && isCrossSource) {
      const recoverySource =
        fallbackLineLyrics && fallbackLineLyrics.lines.length > 0 ? fallbackLineLyrics : lyrics;
      const localAligned = await runLocalForcedAlignment(
        recoverySource,
        stereo,
        trackId,
        signal,
        onPartialLyrics
      );
      if (signal?.aborted || !localAligned) {
        return { action: 'unavailable', calibration: cal };
      }
      void window.meloharbor
        ?.lyricsSaveCalibratedCache?.(trackId, {
          lyrics: localAligned,
          audioContentSig: stereo.audioContentSig,
          lyricsHash: localAligned.lyricsHash,
          masterShiftMs: localAligned.masterShiftMs ?? 0,
          alignerVersion: TRUE_SYNC_ALIGNER_VERSION,
        })
        .catch(() => {});
      return { action: 'version_mismatch_aligned', lyrics: localAligned, calibration: cal };
    }

    // Apply calibrated masterShiftMs and refine coarse (>520ms, >=2 syllables) words strictly in-bounds
    const shifted: ParsedLyrics = {
      ...lyrics,
      masterShiftMs: cal.masterShiftMs,
    };
    const refined = refineCoarseVerbatimWords(shifted, envelope);
    const alignedBy =
      lyrics.syllableAlignedBy === 'amll_ttml'
        ? 'amll_ttml'
        : isCrossSource
          ? 'cross_source_calibrated'
          : 'native_verbatim';
    const finalized: ParsedLyrics = {
      ...refined,
      masterShiftMs: cal.masterShiftMs,
      syllableAlignedBy: alignedBy,
      alignerVersion: TRUE_SYNC_ALIGNER_VERSION,
      audioContentSig: stereo.audioContentSig,
      lyricsHash: computeLyricsStructureHash(refined),
      alignmentConfidence: cal.peakNcc > 0 ? Math.min(1, Math.max(0.5, cal.peakNcc)) : refined.alignmentConfidence ?? 1,
    };

    void window.meloharbor
      ?.lyricsSaveCalibratedCache?.(trackId, {
        lyrics: finalized,
        audioContentSig: stereo.audioContentSig,
        lyricsHash: finalized.lyricsHash,
        masterShiftMs: finalized.masterShiftMs ?? 0,
        alignerVersion: TRUE_SYNC_ALIGNER_VERSION,
      })
      .catch(() => {});

    return { action: 'calibrated', lyrics: finalized, calibration: cal };
  }

  // Non-verbatim line-timed lyrics -> Tier-A CTC or Tier-B Formant+YIN+HPSS
  const aligned = await runLocalForcedAlignment(lyrics, stereo, trackId, signal, onPartialLyrics);
  if (signal?.aborted || !aligned) {
    return { action: 'unavailable' };
  }
  void window.meloharbor
    ?.lyricsSaveCalibratedCache?.(trackId, {
      lyrics: aligned,
      audioContentSig: stereo.audioContentSig,
      lyricsHash: aligned.lyricsHash,
      masterShiftMs: aligned.masterShiftMs ?? 0,
      alignerVersion: TRUE_SYNC_ALIGNER_VERSION,
    })
    .catch(() => {});
  return { action: 'aligned', lyrics: aligned };
}
