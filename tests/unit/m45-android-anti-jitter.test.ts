// SPDX-License-Identifier: GPL-3.0-only
// M45 — Android Audio-Synced Animation & Lyric Anti-Jitter Verification Suite

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PlaybackClock } from '../../apps/renderer/src/audio/playbackClock';
import { AudioEnvelopeFilter } from '../../apps/renderer/src/stage/core/audioEnvelopeFilter';
import {
  resolveTargetFrameIntervalMs,
  shouldSkipThrottledFrame,
} from '../../apps/renderer/src/stage/stagePerfGovernor';
import { advanceLiquidSilkPhase } from '../../apps/renderer/src/stage/modes/cinema/cinemaStageShared';

const REPO_ROOT = path.resolve(__dirname, '../..');
const readRepo = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

describe('M45 — Android Audio-Synced Animation & Lyric Anti-Jitter', () => {
  it('1. Android AnalyserNode upgrades from 512-FFT/0.45 to 1024-FFT/0.72 while keeping Desktop 2048-FFT/0.45', () => {
    const engineSrc = readRepo('apps/renderer/src/audio/AudioCraftEngine.ts');
    expect(engineSrc).toContain('analyser.fftSize = 1024;');
    expect(engineSrc).toContain('analyser.smoothingTimeConstant = 0.72;');
    expect(engineSrc).toContain('analyser.fftSize = 2048;');
    expect(engineSrc).toContain('analyser.smoothingTimeConstant = 0.45;');
  });

  it('2. AudioEnvelopeFilter suppresses coarse-FFT 30Hz single-bin AM beating jitter while preserving true kicks', () => {
    const filter = new AudioEnvelopeFilter({
      attackTauSec: 0.014,
      decayTauSec: 0.165,
      impulseDecayTauSec: 0.135,
      transientCooldownSec: 0.12,
    });
    const dt = 1 / 60;
    const fftSize = 512;
    const sr = 48000;
    const fluxSeries: number[] = [];

    // Simulate steady bass tone with harsh frame-to-frame 512-FFT AM beating ripple (alternating 110 <-> 146)
    for (let f = 0; f < 120; f++) {
      const bins = new Uint8Array(fftSize / 2);
      const val = f % 2 === 0 ? 146 : 110;
      bins[1] = val;
      bins[2] = Math.round(val * 0.7);
      const out = filter.update({
        timeSec: f * dt,
        dtSec: dt,
        bpm: 120,
        fftBins: bins,
        sampleRate: sr,
        fftSize,
      });
      if (f >= 45) {
        fluxSeries.push(out.bassFlux ?? 0);
      }
    }

    // Measure average absolute frame-to-frame ripple on steady beating bass (must stay calm, never sawtooth!)
    let totalDiff = 0;
    for (let i = 1; i < fluxSeries.length; i++) {
      totalDiff += Math.abs(fluxSeries[i] - fluxSeries[i - 1]);
    }
    const meanFrameJitter = totalDiff / Math.max(1, fluxSeries.length - 1);
    expect(meanFrameJitter).toBeLessThan(0.08);
  });

  it('3. PlaybackClock.getAudibleTimeSec() remains strictly monotonic even when Android outputLatency fluctuates +-20ms', () => {
    const clock = new PlaybackClock();
    const dtMs = 1000 / 60;
    let prevAudible = 0;

    clock.update(10.0, 200, true, true, {
      playbackRate: 1,
      outputLatencySec: 0.09,
      perfNowMs: 0,
    });
    prevAudible = clock.getAudibleTimeSec(0);

    // Simulate 180 frames (3s) with severe AAudio outputLatency oscillation (70ms <-> 115ms)
    for (let f = 1; f <= 180; f++) {
      const nowMs = f * dtMs;
      const mediaPos = 10.0 + nowMs / 1000;
      const jitteryLatency = 0.09 + (f % 3 === 0 ? 0.025 : f % 3 === 1 ? -0.02 : 0.008);
      clock.update(mediaPos, 200, true, false, {
        playbackRate: 1,
        outputLatencySec: jitteryLatency,
        perfNowMs: nowMs,
      });
      const audible = clock.getAudibleTimeSec(nowMs);
      expect(audible, `frame ${f} audible time must never jump backwards`).toBeGreaterThanOrEqual(prevAudible - 1e-9);
      prevAudible = audible;
    }

    // Hard seek backwards still snaps cleanly
    clock.update(3.0, 200, true, true, {
      playbackRate: 1,
      outputLatencySec: 0.09,
      perfNowMs: 4000,
    });
    expect(clock.getAudibleTimeSec(4000)).toBeCloseTo(2.91, 2);
  });

  it('4. shouldSkipThrottledFrame prevents 60Hz/90Hz/120Hz Android VSync knife-edge frame-drop aliasing', () => {
    const ultraInt = resolveTargetFrameIntervalMs('ultra', {
      playing: true,
      layerRole: 'stage_3d',
      isAndroid: true,
      androidHealth: { batteryPercent: 85, isCharging: false, lowPowerMode: false, thermalStatus: 0 },
    });
    const balInt = resolveTargetFrameIntervalMs('balanced', {
      playing: true,
      layerRole: 'stage_2d',
      isAndroid: true,
      androidHealth: { batteryPercent: 85, isCharging: false, lowPowerMode: false, thermalStatus: 0 },
    });
    const ecoInt = resolveTargetFrameIntervalMs('eco', {
      playing: true,
      layerRole: 'stage_2d',
      isAndroid: true,
      androidHealth: { batteryPercent: 85, isCharging: false, lowPowerMode: false, thermalStatus: 0 },
    });

    // 60Hz phone (16.67ms +- 1.0ms jitter) in ultra tier must NEVER skip a VSync frame!
    for (const jitteredDt of [15.6, 16.2, 16.6, 16.7, 17.1]) {
      expect(shouldSkipThrottledFrame(1000 + jitteredDt, 1000, ultraInt)).toBe(false);
    }

    // 120Hz phone (8.33ms VSync) in balanced tier (25ms -> 40fps) skips frames 1 & 2, NEVER skips frame 3 (24.5..25.5ms)
    expect(shouldSkipThrottledFrame(1008.3, 1000, balInt)).toBe(true);
    expect(shouldSkipThrottledFrame(1016.7, 1000, balInt)).toBe(true);
    expect(shouldSkipThrottledFrame(1024.4, 1000, balInt)).toBe(false);
    expect(shouldSkipThrottledFrame(1025.0, 1000, balInt)).toBe(false);

    // 60Hz/90Hz/120Hz phone in eco/background tier (33.3ms -> 30fps) never drops a 3rd VSync when 2 frames take 32.6..33.5ms
    expect(shouldSkipThrottledFrame(1016.7, 1000, ecoInt)).toBe(true);
    expect(shouldSkipThrottledFrame(1032.4, 1000, ecoInt)).toBe(false);
    expect(shouldSkipThrottledFrame(1033.3, 1000, ecoInt)).toBe(false);
  });

  it('5. drawLiquidSilkBackdrop phase integrates monotonically with zero backward teleport when bass fluctuates at high timeSec', () => {
    const fakeCtx = {} as CanvasRenderingContext2D;
    let prevPhase = -1;
    // Start at high timestamp (180s — 3 minutes into a track) where `timeSec * (0.26 + bass * 0.14)` used to jump +-25 rad!
    for (let f = 0; f < 60; f++) {
      const t = 180 + f / 60;
      const bass = f % 2 === 0 ? 0.95 : 0.05;
      const res = advanceLiquidSilkPhase(fakeCtx, t, bass, 0.5);
      if (prevPhase >= 0) {
        expect(res.phase).toBeGreaterThanOrEqual(prevPhase);
        // Single-frame phase increment at 60Hz must be tiny (< 0.02 rad), never a multi-radian jump!
        expect(res.phase - prevPhase).toBeLessThan(0.02);
      }
      prevPhase = res.phase;
    }
  });

  it('6. Static anti-jitter guards: zero audio-shaken 3D lyric Z/vertices, zero timeSec*audio phase jumps, dt-normalized springs', () => {
    const spuSrc = readRepo('apps/renderer/src/stage/SpatialParticleUniverse.tsx');
    expect(spuSrc).not.toContain('0.68 + audio.bass');
    expect(spuSrc).not.toContain('0.65 + audio.bass');
    expect(spuSrc).toContain('shouldSkipThrottledFrame');
    expect(spuSrc).toContain('const dt60 = Math.max(0.15, Math.min(2.4, dt * 60));');

    const shadersSrc = readRepo('apps/renderer/src/stage/spatial/shaders.ts');
    expect(shadersSrc).not.toContain('sin(uTime * 1.15) * 0.016 + uBeat');
    expect(shadersSrc).not.toContain('1.0 + uBass * 0.011 + uBeat');

    const cinemaShared = readRepo('apps/renderer/src/stage/modes/cinema/cinemaStageShared.ts');
    expect(cinemaShared).not.toContain('timeSec * (0.26 + audio.bass');
    expect(cinemaShared).toContain('advanceLiquidSilkPhase');

    const porcelainBg = readRepo('apps/renderer/src/stage/backgrounds/PorcelainFoldBg.tsx');
    expect(porcelainBg).not.toContain('t * (0.24 + energyFlow');

    const moltenMode = readRepo('apps/renderer/src/stage/modes/cinema/MoltenStrokeBurnMode.tsx');
    expect(moltenMode).not.toContain('timeSec * (1.5 + chorusBoost');

    const silkShader = readRepo('apps/renderer/src/stage/AmbientSilkShader.tsx');
    expect(silkShader).toContain('smoothEnergy +=');
    expect(silkShader).toContain('GL_FRAGMENT_PRECISION_HIGH');
    expect(silkShader).not.toContain('43758.5453123');
    expect(silkShader).toContain('shouldSkipThrottledFrame');

    const rainPane = readRepo('apps/renderer/src/stage/modes/RainPaneMode.tsx');
    expect(rainPane).toContain('GL_FRAGMENT_PRECISION_HIGH');
    expect(rainPane).toContain('smoothBass +=');
    expect(rainPane).toContain('shouldSkipThrottledFrame');

    const ferro = readRepo('apps/renderer/src/stage/lyrics-layers/optical/FerrofluidPulseLayer.tsx');
    expect(ferro).not.toContain('camera.position.y = 3.65 + Math.cos(simSec * 0.2 * motionScale) * 0.24 + beatPunch');
    expect(ferro).toContain('const binScale = fftBins ? fftBins.length / 1024 : 1;');

    const liquidSilk = readRepo('apps/renderer/src/stage/modes/cinema/LiquidSilkWaveMode.tsx');
    expect(liquidSilk).toContain('smoothMid +=');
    expect(liquidSilk).not.toContain('1.18 + audio.beatImpulse');

    const mobileCss = readRepo('apps/renderer/src/styles/mobile-polish.css');
    const eqBlock = mobileCss.slice(mobileCss.indexOf('@keyframes mhMiniEq'), mobileCss.indexOf('@keyframes mhMiniEq') + 220);
    expect(eqBlock).toContain('scaleY(');
    expect(eqBlock).not.toContain('height:');

    const karaokeDom = readRepo('apps/renderer/src/lyrics/KaraokeLineRenderer.tsx');
    expect(karaokeDom).toContain('prevKeys[i] === key');
  });

  it('7. PlaybackClock converges user Bluetooth latency calibration smoothly during playback without backward jumps and syncs immediately when paused', () => {
    const clock = new PlaybackClock();
    const dtMs = 1000 / 60;
    clock.update(20.0, 240, true, true, { playbackRate: 1, outputLatencySec: 0.08, perfNowMs: 0 });
    let prevAudible = clock.getAudibleTimeSec(0);

    // User shifts Bluetooth latency trim from 80ms -> 260ms (+180ms) while playing
    for (let f = 1; f <= 150; f++) {
      const nowMs = f * dtMs;
      clock.update(20.0 + nowMs / 1000, 240, true, false, {
        playbackRate: 1,
        outputLatencySec: 0.26,
        perfNowMs: nowMs,
      });
      const snap = clock.getSnapshot(nowMs);
      expect(snap.audiblePositionSec).toBeGreaterThanOrEqual(prevAudible - 1e-9);
      expect(snap.positionSec).toBeGreaterThanOrEqual(snap.audiblePositionSec);
      prevAudible = snap.audiblePositionSec;
    }
    // Within 2.5s of playback, outputLatencySec has fully converged to 0.26s
    expect(clock.getOutputLatencySec()).toBeCloseTo(0.26, 3);

    // Pause + direct setOutputLatencySec updates audible position immediately
    clock.update(25.0, 240, false, true, { playbackRate: 1, outputLatencySec: 0.26, perfNowMs: 3000 });
    clock.setOutputLatencySec(0.10);
    expect(clock.getAudibleTimeSec(3000)).toBeCloseTo(24.9, 3);
  });

  it('8. PlaybackClock never freezes lyrics when outputLatency warms up from 0 -> 180ms mid-playback or on interleaved raw/audible queries', () => {
    const clock = new PlaybackClock();
    const dtMs = 1000 / 60;
    // Start playback with initial latency 0 (before Android getOutputTimestamp produces first reading)
    clock.update(10.0, 240, true, true, { playbackRate: 1, outputLatencySec: 0, perfNowMs: 0 });
    let prevAudible = clock.getAudibleTimeSec(0);

    for (let f = 1; f <= 160; f++) {
      const nowMs = f * dtMs;
      // At frame 15 (~250ms in), hardware reports 180ms latency for the first time
      const lat = f >= 15 ? 0.18 : 0;
      clock.update(10.0 + nowMs / 1000, 240, true, false, {
        playbackRate: 1,
        outputLatencySec: lat,
        perfNowMs: nowMs,
      });
      // Interleave a slightly-ahead raw query BEFORE audible query (adversarial out-of-order timestamp check!)
      clock.getRawMediaTimeSec(nowMs + 0.5);
      const audible = clock.getAudibleTimeSec(nowMs);
      // Must NEVER move backwards AND must NEVER freeze dead (must advance >= 10ms per 16.67ms frame!)
      expect(audible - prevAudible, `frame ${f} must advance smoothly without freeze or jump-back`).toBeGreaterThanOrEqual(0.01);
      prevAudible = audible;
    }
    // Smoothly converged to 0.18s without ever freezing!
    expect(clock.getOutputLatencySec()).toBeCloseTo(0.18, 3);
  });

  it('9. AudioEnvelopeFilter preserves crisp 120 BPM real Kick response on both Android 1024-pt and Desktop 2048-pt FFTs (no over-damping)', () => {
    for (const fftSize of [1024, 2048]) {
      const filter = new AudioEnvelopeFilter();
      const dt = 1 / 60;
      const sr = 48000;
      let peakKickImpulse = 0;

      for (let f = 0; f < 180; f++) {
        const bins = new Uint8Array(fftSize / 2);
        // Quiet musical bed (val=28) + crisp 120 BPM kick bursts every 30 frames (500ms), 3 frames wide
        const inKick = f >= 30 && f % 30 < 3;
        const lowVal = inKick ? 235 : 28;
        const binHi = Math.max(2, Math.round((110 * fftSize) / sr));
        for (let b = 1; b <= binHi; b++) bins[b] = lowVal;
        const out = filter.update({
          timeSec: f * dt,
          dtSec: dt,
          bpm: 120,
          fftBins: bins,
          sampleRate: sr,
          fftSize,
        });
        if (f >= 60 && out.beatImpulse > peakKickImpulse) {
          peakKickImpulse = out.beatImpulse;
        }
      }
      expect(peakKickImpulse, `fftSize=${fftSize} must preserve crisp kick punch >= 0.50`).toBeGreaterThanOrEqual(0.5);
    }
  });

  it('10. Sub-stepped 3D particle spring integration remains strictly convergent across 30/60/90/120Hz', () => {
    for (const hz of [30, 60, 90, 120]) {
      const dt = 1 / hz;
      const dt60 = Math.max(0.15, Math.min(2.4, dt * 60));
      const stiffness = 0.14; // Three-Body upper stiffness bound
      const damping = 0.78;
      let px = 0;
      let vx = 0;
      const tx = 1.0;
      const stepsTotal = Math.round(hz * 2.0); // 2 seconds simulated
      for (let f = 0; f < stepsTotal; f++) {
        const springSteps = dt60 > 1.05 ? 2 : 1;
        const hStep = dt60 / springSteps;
        const stiffH = stiffness * hStep;
        const dampH = Math.pow(damping, hStep);
        for (let s = 0; s < springSteps; s++) {
          vx = (vx + (tx - px) * stiffH) * dampH;
          px += vx * hStep;
        }
        expect(Number.isFinite(px) && Math.abs(px) < 2.0, `hz=${hz} frame=${f} diverged: px=${px}`).toBe(true);
      }
      expect(Math.abs(px - tx), `hz=${hz} must converge cleanly to target within 2s`).toBeLessThan(0.01);
    }
  });

  it('11. PlaybackClock stays strictly monotonic without 120ms backward snap under Android 250ms HTMLMediaElement.currentTime quantization', () => {
    for (const hz of [60, 120]) {
      const clock = new PlaybackClock();
      const dtMs = 1000 / hz;
      const totalFrames = hz * 5; // 5 full seconds
      const startMediaSec = 40.0;
      const latencySec = 0.085;

      clock.update(startMediaSec, 240, true, true, {
        playbackRate: 1,
        outputLatencySec: latencySec,
        perfNowMs: 0,
      });

      let prevRaw = clock.getRawMediaTimeSec(0);
      let prevAudible = clock.getAudibleTimeSec(0);
      let lastQuantizedSec = startMediaSec;

      for (let f = 1; f <= totalFrames; f++) {
        const nowMs = f * dtMs;
        // Simulate real Android Chromium WebView: HTMLMediaElement.currentTime updates ONLY every 250ms!
        const bucket = Math.floor(nowMs / 250);
        const reportedMediaSec = startMediaSec + bucket * 0.25;
        if (reportedMediaSec !== lastQuantizedSec) {
          lastQuantizedSec = reportedMediaSec;
        }

        clock.update(reportedMediaSec, 240, true, false, {
          playbackRate: 1,
          outputLatencySec: latencySec,
          perfNowMs: nowMs,
        });

        const raw = clock.getRawMediaTimeSec(nowMs);
        const audible = clock.getAudibleTimeSec(nowMs);
        const trueMedia = startMediaSec + nowMs / 1000;

        // NEVER teleport backwards on repeated quantized ticks (>120ms stale currentTime!)
        expect(raw, `hz=${hz} frame=${f} raw time jumped backwards`).toBeGreaterThanOrEqual(prevRaw - 1e-9);
        expect(audible, `hz=${hz} frame=${f} audible time jumped backwards`).toBeGreaterThanOrEqual(prevAudible - 1e-9);
        // Must advance smoothly every frame (zero 250ms freezes)
        expect(raw - prevRaw, `hz=${hz} frame=${f} raw time froze`).toBeGreaterThanOrEqual(dtMs / 1000 * 0.5);
        // Must track true wall time tightly (< 25ms)
        expect(Math.abs(raw - trueMedia), `hz=${hz} frame=${f} drifted too far from true time`).toBeLessThan(0.025);

        prevRaw = raw;
        prevAudible = audible;
      }

      // Genuine discontinuity seek (>0.55s fresh jump) still snaps immediately
      clock.update(85.0, 240, true, false, {
        playbackRate: 1,
        outputLatencySec: latencySec,
        perfNowMs: totalFrames * dtMs + dtMs,
      });
      expect(clock.getRawMediaTimeSec(totalFrames * dtMs + dtMs)).toBeCloseTo(85.0, 3);
    }

    // Static guards for Android TrackingType & MidnightTrain anti-jitter optimizations
    const trackingSrc = readRepo('apps/renderer/src/stage/lyrics-layers/spatial3d/TrackingTypeLayer.tsx');
    expect(trackingSrc).toContain('shouldSkipThrottledFrame');
    expect(trackingSrc).toContain('getHeroOutlineSprite');

    const trainSrc = readRepo('apps/renderer/src/stage/backgrounds/MidnightTrainBg.tsx');
    expect(trainSrc).toContain('shouldSkipThrottledFrame');
    expect(trainSrc).toContain('getBokehSprite');
    expect(trainSrc).toContain('fogPaintedKey');
  });
});
