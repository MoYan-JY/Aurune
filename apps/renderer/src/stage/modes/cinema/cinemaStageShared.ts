// SPDX-License-Identifier: GPL-3.0-only

/**
 * Shared rendering helpers for the 12 v2.6 Cinema Stage Modes.
 * - Zero 60Hz React setState
 * - Zero heavy `ctx.shadowBlur` inside per-character tight loops (uses lightweight additive halo layers)
 * - 100% deterministic timing in `video_export` mode and full `transparentBg` Alpha support
 */

import { resolveLyricFontCss, type QualityTier, type StageSurfaceKind } from '@meloharbor/shared';
import { getCustomFontRevision } from '../../../utils/customFontLoader';
import { beatClockPublisher, type PlaybackClock } from '../../../audio/playbackClock';
import { AudioEnvelopeFilter, type StageAudioFrame } from '../../core/audioEnvelopeFilter';
import { computeLineTimingRev, evaluateCanonicalLine, findClauseCharOffset, splitGraphemes } from '../../core/lyricTokenEngine';
import { hexToRgba, parseHexRgb, resolveLyricTimeline, type StageModeRendererProps } from '../stageModeUtils';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import {
  resolveSmartDpr,
  resolveTargetFrameIntervalMs,
  shouldSkipThrottledFrame,
  type StageLayerRole,
} from '../../stagePerfGovernor';

export interface CinemaPalette {
  accentHex: string;
  r: number;
  g: number;
  b: number;
  bgDeep: string;
  bgMid: string;
  bgSilkBright: string;
  inkPrimary: string;
  inkSecondary: string;
  cyanChroma: string;
  magentaChroma: string;
}

export function buildCinemaPalette(themeAccent: string): CinemaPalette {
  const [r, g, b] = parseHexRgb(themeAccent || '#d4a654');
  const deepR = Math.round(r * 0.08 + 6);
  const deepG = Math.round(g * 0.07 + 5);
  const deepB = Math.round(b * 0.07 + 7);
  const midR = Math.round(r * 0.56 + 18);
  const midG = Math.round(g * 0.48 + 14);
  const midB = Math.round(b * 0.34 + 10);
  const brightR = Math.min(255, Math.round(r * 0.45 + 138));
  const brightG = Math.min(255, Math.round(g * 0.42 + 132));
  const brightB = Math.min(255, Math.round(b * 0.38 + 124));

  return {
    accentHex: themeAccent || '#d4a654',
    r,
    g,
    b,
    bgDeep: `rgb(${deepR}, ${deepG}, ${deepB})`,
    bgMid: `rgba(${midR}, ${midG}, ${midB}, 0.82)`,
    bgSilkBright: `rgba(${brightR}, ${brightG}, ${brightB}, 0.72)`,
    inkPrimary: '#f7f8fb',
    inkSecondary: 'rgba(235, 238, 246, 0.42)',
    cyanChroma: 'rgba(72, 236, 255, 0.78)',
    magentaChroma: 'rgba(255, 72, 148, 0.78)',
  };
}

export function resolveStageDpr(
  qualityTier: QualityTier,
  surface: StageSurfaceKind,
  viewportW = 1280,
  viewportH = 720,
  layerRole: StageLayerRole = 'stage_2d'
): number {
  const raw = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const st = usePlayerStore.getState();
  const gpuClass = st.gpuInfo?.gpuClass;
  return resolveSmartDpr(qualityTier, viewportW, raw, surface, gpuClass, {
    viewportH,
    layerRole,
    androidHealth: st.androidHealth,
    drsScale: st.stageDrsScale,
  });
}

const pausedFrameSignatureMap = new WeakMap<{ current: number }, string>();

/**
 * Returns true if the current live RAF tick should be skipped to honor 30fps ultrabook Eco pacing
 * or full pause-freeze on non-particle stages (never skips `video_export` frames, and immediately
 * repaints a paused frame if the user seeks, changes track, or tweaks theme/lyrics).
 */
export function shouldSkipCinemaFrame(
  surface: StageSurfaceKind,
  qualityTier: QualityTier,
  nowMs: number,
  lastPaintedRef: { current: number },
  freezeOnPause = true
): boolean {
  if (surface === 'video_export') return false;
  const st = usePlayerStore.getState();
  const minInterval = resolveTargetFrameIntervalMs(qualityTier, {
    playing: st.playing,
    hidden: typeof document !== 'undefined' ? Boolean(document.hidden) : false,
    onBattery: Boolean(st.gpuInfo?.onBattery),
    gpuClass: st.gpuInfo?.gpuClass,
    surface,
    layerRole: 'stage_2d',
    androidHealth: st.androidHealth,
    freezeOnPause,
  });
  if (!Number.isFinite(minInterval)) {
    // Allow instant single-frame repaint while paused when user seeks, changes song, or updates theme
    const vpW = typeof window !== 'undefined' ? window.innerWidth : 0;
    const vpH = typeof window !== 'undefined' ? window.innerHeight : 0;
    const activeTimingRev = computeLineTimingRev(
      st.activeLyricIndex >= 0 ? st.lyrics?.lines[st.activeLyricIndex] : null
    );
    const activePreset = st.settings.visual.startidePreset;
    const tuningSnap = st.settings.visual.modeTunings?.[activePreset];
    const tuningKey = tuningSnap
      ? `${tuningSnap.intensity ?? ''},${tuningSnap.density ?? ''},${tuningSnap.glow ?? ''},${tuningSnap.speed ?? ''},${tuningSnap.blur ?? ''},${tuningSnap.fontScale ?? ''}`
      : '';
    const sig = `${Math.round((st.positionSec || 0) * 20)}|${st.currentTrack?.trackId || ''}|${st.lyrics?.lines.length ?? 0}|${st.activeLyricIndex}|${activeTimingRev}|${st.settings.visual.themeAccent}|${st.settings.visual.lyricSize}|${st.settings.visual.lyricFontFamily}|${getCustomFontRevision()}|${activePreset}|${tuningKey}|${st.settings.visual.scene}|${st.settings.visual.backdropType}|${st.settings.visual.backdropPath ? 1 : 0}|${st.settings.visual.overlayParticlesOnCustom ? 1 : 0}|${st.page === 'stage' ? 1 : 0}|${vpW}x${vpH}`;
    const prevSig = pausedFrameSignatureMap.get(lastPaintedRef);
    if (lastPaintedRef.current > 0 && prevSig === sig) {
      return true;
    }
    pausedFrameSignatureMap.set(lastPaintedRef, sig);
    lastPaintedRef.current = nowMs || 1;
    return false;
  }
  pausedFrameSignatureMap.delete(lastPaintedRef);
  if (shouldSkipThrottledFrame(nowMs, lastPaintedRef.current, minInterval)) {
    return true;
  }
  lastPaintedRef.current = nowMs;
  return false;
}

export function syncCanvasSize(
  canvas: HTMLCanvasElement,
  qualityTier: QualityTier,
  surface: StageSurfaceKind,
  layerRole: StageLayerRole = 'stage_2d'
): { w: number; h: number; dpr: number } {
  const parent = canvas.parentElement;
  const w = Math.max(320, Math.round(parent?.clientWidth || canvas.clientWidth || window.innerWidth || 1280));
  const h = Math.max(180, Math.round(parent?.clientHeight || canvas.clientHeight || window.innerHeight || 720));
  const dpr = resolveStageDpr(qualityTier, surface, w, h, layerRole);
  const pw = Math.round(w * dpr);
  const ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx2d = canvas.getContext('2d');
  if (ctx2d) {
    ctx2d.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx2d) {
      ctx2d.imageSmoothingQuality = 'high';
    }
  }
  return { w, h, dpr };
}

export function resolveCinemaFrameTime(
  surface: StageSurfaceKind,
  clock: PlaybackClock,
  nowMs: number,
  lastNowRef: { current: number },
  simElapsedRef: { current: number },
  speed: number
): { timeSec: number; dtSec: number } {
  if (surface === 'video_export') {
    const t = Math.max(0, clock.getTimeSec());
    const dt = Math.max(1 / 120, Math.min(0.05, Math.abs(t - simElapsedRef.current) || 1 / 60));
    simElapsedRef.current = t;
    return { timeSec: t, dtSec: dt };
  }
  const isLivePlaying = clock.isPlaying() && usePlayerStore.getState().playing;
  if (!isLivePlaying) {
    // Complete freeze when paused: hold exact visual simulation clock without drift
    lastNowRef.current = nowMs;
    return { timeSec: simElapsedRef.current, dtSec: 0 };
  }
  const rawDt = lastNowRef.current > 0 ? (nowMs - lastNowRef.current) / 1000 : 1 / 60;
  lastNowRef.current = nowMs;
  const dtSec = Math.max(1 / 240, Math.min(0.05, rawDt));
  simElapsedRef.current += dtSec * Math.max(0.05, speed);
  return { timeSec: simElapsedRef.current, dtSec };
}

export function sampleCinemaAudio(
  filter: AudioEnvelopeFilter,
  timeSec: number,
  dtSec: number,
  chorusActive: boolean,
  intensity: number,
  surface: StageSurfaceKind,
  options?: {
    includeWaveform?: boolean;
    waveformSize?: number;
  }
): StageAudioFrame {
  const store = usePlayerStore.getState();
  if (surface !== 'video_export' && !store.playing) {
    const size = options?.includeWaveform ? Math.max(32, Math.min(1024, options.waveformSize ?? 256)) : 0;
    return {
      timeSec,
      dtSec: 0,
      subBass: 0,
      bass: 0,
      mid: 0,
      vocal: 0,
      high: 0,
      beatImpulse: 0,
      snareImpulse: 0,
      bassFlux: 0,
      energyFlux: 0,
      bpm: 112,
      beatPhase: 0,
      chorusEnergy: 0,
      ...(size > 0 ? { waveLeft: new Float32Array(size), waveRight: new Float32Array(size) } : {}),
    };
  }
  const metrics = store.sampleAudioMetrics?.();
  const energy = metrics?.energy ?? 0.38;
  const bass = metrics?.bass ?? energy * 0.9;
  const treble = metrics?.treble ?? energy * 0.7;
  const resolvedBpm =
    store.currentBeatGrid?.bpm ??
    store.currentRhythmVerdict?.bpmUsed ??
    store.currentAcoustic?.bpm ??
    112;
  const chorusEnergy = Math.min(1, (chorusActive ? 0.86 : 0.24) * Math.max(0.35, intensity));
  const beatClock = surface === 'video_export' ? null : beatClockPublisher.sample();

  return filter.update({
    timeSec,
    dtSec,
    bpm: resolvedBpm,
    chorusEnergy,
    deterministicSynthetic: surface === 'video_export',
    includeWaveform: options?.includeWaveform,
    waveformSize: options?.waveformSize,
    fftBins: surface === 'video_export' ? null : (metrics?.bins ?? null),
    sampleRate: metrics?.sampleRate,
    fftSize: metrics?.fftSize,
    beatClock,
    stems: {
      vocals: Math.min(1, energy * 1.08),
      bass: Math.min(1, bass),
      drums: Math.min(1, bass * 0.82 + treble * 0.3),
      other: Math.min(1, treble),
    },
  });
}

export function sampleStageModeLyrics(
  props: Pick<StageModeRendererProps, 'clock' | 'surface' | 'overrideLyrics' | 'overrideTrack'>,
  simElapsedSec: number
) {
  const state = usePlayerStore.getState();
  const track = props.overrideTrack ?? state.currentTrack;
  const resolved = resolveLyricTimeline({
    lyrics: state.lyrics,
    overrideLyrics: props.overrideLyrics,
    clock: props.clock,
    globalOffsetMs: state.settings.visual.lyricOffsetMs ?? 0,
    trackOffsetMs: state.trackLyricOffsetMs ?? 0,
    simElapsedSec,
    surface: props.surface,
  });
  const activeLine = resolved.activeIdx >= 0 ? resolved.lines[resolved.activeIdx] : null;
  const prevLine = resolved.activeIdx > 0 ? resolved.lines[resolved.activeIdx - 1] : null;
  const nextLine =
    resolved.activeIdx >= 0 && resolved.activeIdx + 1 < resolved.lines.length
      ? resolved.lines[resolved.activeIdx + 1]
      : null;

  const trackId: string =
    track && 'trackId' in track && typeof track.trackId === 'string'
      ? track.trackId
      : track?.title || '';

  const fallbackText = activeLine?.text || track?.title || 'Aurune';
  const canonical = activeLine
    ? {
        chars: resolved.charStates,
        activeCharFloat: resolved.activeCharFloat,
        timingRev: resolved.timingRev,
      }
    : evaluateCanonicalLine(null, resolved.effectiveMs, fallbackText);

  return {
    ...resolved,
    trackId,
    activeLine,
    prevLine,
    nextLine,
    activeText: fallbackText,
    prevText: prevLine?.text || '',
    nextText: nextLine?.text || (activeLine ? '' : track?.artist || 'Spatial Soundstage'),
    /** Exact real-word / audio-onset-aligned character float position [0..chars.length] */
    activeCharFloat: canonical.activeCharFloat,
    /** Per-grapheme evaluated states from CanonicalCharTimeline */
    charStates: canonical.chars,
    /** Fast revision fingerprint of current line timing data */
    timingRev: canonical.timingRev,
    trackTitle: track?.title || 'Aurune',
    trackArtist: track?.artist || 'Spatial Soundstage',
    trackAlbum: track?.album || '',
    fontCss: resolveLyricFontCss(
      state.settings.visual.lyricFontFamily || 'system_sans',
      state.settings.visual.customFonts
    ),
  };
}

/** Cached cover image loader (CORS-safe) */
const coverCache = new Map<string, HTMLImageElement>();
export function getCachedStageCover(url: string): HTMLImageElement | null {
  if (!url || typeof Image === 'undefined') return null;
  const existing = coverCache.get(url);
  if (existing && existing.complete && existing.naturalWidth > 0) return existing;
  if (!existing) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.src = url;
    if (coverCache.size > 16) {
      const first = coverCache.keys().next().value;
      if (first) coverCache.delete(first);
    }
    coverCache.set(url, img);
  }
  return coverCache.get(url) ?? null;
}

const liquidSilkPhaseMap = new WeakMap<
  CanvasRenderingContext2D,
  { lastTimeSec: number; phase: number; smoothBass: number; smoothMid: number }
>();

/**
 * Computes monotonically integrated silk wave phase so audio bass fluctuations NEVER cause
 * timeSec * audio.bass backward phase jumps (a major source of backdrop shaking at high timestamps!).
 */
export function advanceLiquidSilkPhase(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  bass: number,
  mid: number
): { phase: number; smoothBass: number; smoothMid: number } {
  const safeTime = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
  const safeBass = Number.isFinite(bass) ? Math.max(0, Math.min(1, bass)) : 0;
  const safeMid = Number.isFinite(mid) ? Math.max(0, Math.min(1, mid)) : 0;
  const prev = liquidSilkPhaseMap.get(ctx);
  if (!prev) {
    const init = {
      lastTimeSec: safeTime,
      phase: safeTime * 0.28,
      smoothBass: safeBass,
      smoothMid: safeMid,
    };
    liquidSilkPhaseMap.set(ctx, init);
    return { phase: init.phase, smoothBass: init.smoothBass, smoothMid: init.smoothMid };
  }
  const dt = safeTime - prev.lastTimeSec;
  if (dt < -0.05 || dt > 1.0) {
    // Seek or track switch: cleanly re-anchor without sudden jump
    prev.lastTimeSec = safeTime;
    prev.phase = safeTime * 0.28;
    prev.smoothBass = safeBass;
    prev.smoothMid = safeMid;
  } else if (dt > 0) {
    const smoothAlpha = 1 - Math.exp(-dt / 0.18);
    prev.smoothBass += (safeBass - prev.smoothBass) * smoothAlpha;
    prev.smoothMid += (safeMid - prev.smoothMid) * smoothAlpha;
    prev.phase += dt * (0.26 + prev.smoothBass * 0.14);
    prev.lastTimeSec = safeTime;
  }
  return { phase: prev.phase, smoothBass: prev.smoothBass, smoothMid: prev.smoothMid };
}

/**
 * Pseudo-3D Liquid Silk Backdrop (shared by Sonnet / Liquid Silk / Poster Atlas / Poetic Oblique / Ring / Tunnel).
 * Produces deep obsidian shadows, warm amber/accent marbled folds, and a razor-smooth specular S-ridge.
 */
export function drawLiquidSilkBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  pal: CinemaPalette,
  audio: StageAudioFrame,
  options: {
    transparentBg?: boolean;
    intensity?: number;
    ridgeHighlight?: number;
    darkness?: number;
  } = {}
): void {
  ctx.clearRect(0, 0, w, h);
  if (options.transparentBg) return;

  const intensity = options.intensity ?? 1;
  const darkness = options.darkness ?? 1;
  const { phase: t, smoothMid } = advanceLiquidSilkPhase(ctx, timeSec, audio.bass, audio.mid);

  // Base obsidian canvas
  ctx.fillStyle = pal.bgDeep;
  ctx.fillRect(0, 0, w, h);

  // 3 undulating domain-warped silk pools
  ctx.save();
  for (let i = 0; i < 3; i++) {
    const phase = t * (0.7 + i * 0.25) + i * 2.15;
    const cx = w * (0.5 + Math.sin(phase) * 0.34);
    const cy = h * (0.5 + Math.cos(phase * 0.82 + i) * 0.28);
    const rad = Math.max(w, h) * (0.48 + 0.14 * Math.sin(t + i) + smoothMid * 0.06 * intensity);
    const grad = ctx.createRadialGradient(cx, cy, rad * 0.04, cx, cy, rad);
    if (i === 0) {
      grad.addColorStop(0, hexToRgba(pal.accentHex, 0.42 * darkness));
      grad.addColorStop(0.55, hexToRgba(pal.accentHex, 0.14 * darkness));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
    } else if (i === 1) {
      grad.addColorStop(0, `rgba(225, 218, 205, ${(0.24 * darkness).toFixed(3)})`);
      grad.addColorStop(0.45, hexToRgba(pal.accentHex, 0.12 * darkness));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
    } else {
      grad.addColorStop(0, 'rgba(4, 3, 4, 0.86)');
      grad.addColorStop(0.65, 'rgba(8, 6, 6, 0.42)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  // Signature S-curve folded silk specular ridge (like Folia `隐现` & `流光`)
  const ridgeStrength = (options.ridgeHighlight ?? 0.65) * (0.85 + audio.chorusEnergy * 0.3);
  if (ridgeStrength > 0.02) {
    const x0 = -w * 0.08;
    const y0 = h * (0.78 + Math.sin(t * 0.9) * 0.12);
    const cp1x = w * (0.32 + Math.cos(t * 0.7) * 0.12);
    const cp1y = h * (0.16 + Math.sin(t * 0.6) * 0.18);
    const cp2x = w * (0.68 + Math.sin(t * 0.65) * 0.12);
    const cp2y = h * (0.88 + Math.cos(t * 0.8) * 0.16);
    const x1 = w * 1.08;
    const y1 = h * (0.24 + Math.cos(t * 0.85) * 0.14);

    // Dark velvet crease shadow alongside ridge
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(4, 3, 2, ${(0.62 * darkness).toFixed(3)})`;
    ctx.lineWidth = Math.max(48, h * 0.14);
    ctx.beginPath();
    ctx.moveTo(x0, y0 + 22);
    ctx.bezierCurveTo(cp1x, cp1y + 26, cp2x, cp2y + 26, x1, y1 + 22);
    ctx.stroke();

    // Soft satin sheen band
    const sheenGrad = ctx.createLinearGradient(0, h, w, 0);
    sheenGrad.addColorStop(0, 'rgba(255,255,255,0)');
    sheenGrad.addColorStop(0.32, `rgba(235, 228, 214, ${(0.24 * ridgeStrength).toFixed(3)})`);
    sheenGrad.addColorStop(0.55, hexToRgba(pal.accentHex, 0.32 * ridgeStrength));
    sheenGrad.addColorStop(0.78, `rgba(246, 240, 228, ${(0.28 * ridgeStrength).toFixed(3)})`);
    sheenGrad.addColorStop(1, 'rgba(255,255,255,0)');

    ctx.strokeStyle = sheenGrad;
    ctx.lineWidth = Math.max(24, h * 0.062);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x1, y1);
    ctx.stroke();

    // Crisp specular crest line
    ctx.strokeStyle = `rgba(252, 248, 238, ${(0.22 * ridgeStrength).toFixed(3)})`;
    ctx.lineWidth = Math.max(4, h * 0.011);
    ctx.beginPath();
    ctx.moveTo(x0, y0 - 6);
    ctx.bezierCurveTo(cp1x, cp1y - 8, cp2x, cp2y - 8, x1, y1 - 6);
    ctx.stroke();
  }

  // Soft cinematic edge vignette
  const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.25, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.48)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/**
 * Lightweight Bloom Halo behind text (NO `ctx.shadowBlur`, GPU-friendly across Linux/Windows/macOS).
 */
export function drawSoftLuminousText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: {
    color: string;
    glowColor?: string;
    glowStrength?: number;
    chromaOffsetPx?: number;
    cyanColor?: string;
    magentaColor?: string;
    alpha?: number;
  }
): void {
  const alpha = options.alpha ?? 1;
  if (alpha <= 0.01 || !text) return;

  ctx.save();
  const glow = Math.max(0, options.glowStrength ?? 0);
  if (glow > 0.04) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = options.glowColor || 'rgba(240, 246, 255, 1)';
    // Crisp zero-ghost concentric stroke bloom (replaces 6 offset fillText copies -> 3x faster & razor-sharp!)
    const innerW = Math.min(7.5, 2.0 + glow * 2.6);
    ctx.lineWidth = innerW;
    ctx.globalAlpha = Math.min(0.28, alpha * 0.16 * glow);
    ctx.strokeText(text, x, y);

    ctx.lineWidth = innerW * 2.15;
    ctx.globalAlpha = Math.min(0.11, alpha * 0.065 * glow);
    ctx.strokeText(text, x, y);
    ctx.globalCompositeOperation = 'source-over';
  }

  const chroma = options.chromaOffsetPx ?? 0;
  if (chroma > 0.35) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha * 0.72;
    ctx.fillStyle = options.cyanColor || 'rgba(68, 240, 255, 0.82)';
    ctx.fillText(text, x - chroma, y);
    ctx.fillStyle = options.magentaColor || 'rgba(255, 68, 152, 0.82)';
    ctx.fillText(text, x + chroma, y);
    ctx.globalCompositeOperation = 'source-over';
  }

  ctx.globalAlpha = alpha;
  ctx.fillStyle = options.color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

export { findClauseCharOffset, splitGraphemes };

/** Draws subtle cinema bottom preview bar (next line whisper) without crowding the canvas */
export function drawCinemaWhisperPreview(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  nextText: string,
  fontCss: string,
  alpha = 0.24
): void {
  if (!nextText || alpha <= 0.01) return;
  ctx.save();
  ctx.font = `400 13px ${fontCss}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = `rgba(244, 246, 252, ${alpha.toFixed(3)})`;
  ctx.fillText(nextText, w * 0.5, h - 54);
  ctx.restore();
}
