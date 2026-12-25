// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resolveLyricFontCss } from '@meloharbor/shared';
import { getCustomFontRevision } from '../../utils/customFontLoader';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { beatClockPublisher } from '../../audio/playbackClock';
import {
  hexToRgba,
  parseHexRgb,
  resolveLyricTimeline,
  wrapPoeticLines,
  type StageModeRendererProps,
} from './stageModeUtils';
import { resolveStageDpr } from './cinema/cinemaStageShared';
import { smoothstep } from './cinema/cinemaModeKernels';
import { VoiceTracker } from './cinema/sceneAtmosphere';
import { shouldSkipThrottledFrame } from '../stagePerfGovernor';

const RAIN_VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// 100% Original Clean-Room Rain-Glass Frosted Refraction & Harbor Bokeh Shader
const RAIN_FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;
uniform float uTime;
uniform vec2 uRes;
uniform vec3 uAccent;
uniform float uBass;
uniform float uChorus;
uniform float uRainStrength;
uniform float uGlow;
uniform float uTransparent;
uniform float uDaylight;
uniform vec3 uVoice[6]; // x, y in stage units, strength

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Procedural falling droplet streak layer
vec2 rainLayer(vec2 uv, float t, float cols, float speed) {
  vec2 st = uv;
  st.y += t * speed * 0.22;
  vec2 grid = vec2(cols, cols * 0.34);
  vec2 id = floor(st * grid);
  vec2 gv = fract(st * grid) - 0.5;

  float n = hash21(id);
  float phase = fract(t * (0.18 + n * 0.14) + n * 6.2831);
  float xWiggle = sin(uv.y * 14.0 + n * 18.0) * 0.18 * (0.5 - abs(gv.x));
  float dropY = -0.38 + (1.0 - phase) * 0.76;
  vec2 dropPos = vec2((n - 0.5) * 0.42 + xWiggle, dropY);

  vec2 d = (gv - dropPos) * vec2(1.0, 2.35);
  float dropMask = smoothstep(0.19, 0.03, length(d));

  // Fine trailing condensation tail above each bead
  vec2 trailD = vec2(gv.x - dropPos.x, (gv.y - dropPos.y) * 0.65);
  float above = smoothstep(0.0, 0.34, gv.y - dropPos.y) * smoothstep(0.5, 0.06, gv.y - dropPos.y);
  float trailMask = smoothstep(0.065, 0.01, abs(trailD.x)) * above * 0.45;

  vec2 normalOffset = (gv - dropPos) * dropMask * 2.2 + vec2(trailD.x, -0.05) * trailMask;
  return normalOffset;
}

void main() {
  vec2 aspect = vec2(uRes.x / max(1.0, uRes.y), 1.0);
  vec2 p = (vUv - 0.5) * aspect;
  float t = uTime;

  // Multi-scale raindrop refraction normals
  vec2 refractA = rainLayer(vUv * aspect, t, 14.0, 1.05);
  vec2 refractB = rainLayer(vUv * aspect + vec2(3.7, 1.3), t * 1.15, 24.0, 0.78) * 0.62;
  vec2 refractOffset = (refractA + refractB) * (0.045 + uRainStrength * 0.055 + uChorus * 0.025);
  vec2 bp = p + refractOffset;

  // Deep twilight harbor backdrop with soft bokeh lanterns
  vec3 deepNight = mix(vec3(0.025, 0.045, 0.085), vec3(0.07, 0.11, 0.16), uDaylight * 0.45);
  vec3 horizonGlow = mix(vec3(0.08, 0.13, 0.21), uAccent * 0.38, 0.42 + uChorus * 0.22);
  vec3 col = mix(deepNight, horizonGlow, smoothstep(-0.55, 0.55, -bp.y));

  // Soft out-of-focus harbor bokeh orbs refracting through glass drops
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    vec2 orbPos = vec2(
      sin(fi * 2.13 + t * 0.08) * 0.68,
      cos(fi * 1.71 - t * 0.06) * 0.34 - 0.04
    );
    float dist = length(bp - orbPos);
    float rad = 0.14 + 0.06 * sin(fi * 3.1 + t * 0.4);
    float orb = smoothstep(rad, rad * 0.18, dist);
    vec3 orbCol = mod(fi, 2.0) < 0.5
      ? mix(uAccent, vec3(1.0, 0.92, 0.76), 0.35)
      : vec3(0.45, 0.74, 0.96);
    col += orbCol * orb * (0.16 + uBass * 0.14 + uChorus * 0.14) * uGlow;
  }

  // Specular rim glints along falling droplets
  float dropSpec = clamp(length(refractA + refractB) * 1.9, 0.0, 1.0);
  col += mix(vec3(0.84, 0.92, 1.0), uAccent, 0.4) * dropSpec * (0.28 + uChorus * 0.22) * uGlow;

  // A sung letter warms the pane: the city behind it shows through
  float warm = 0.0;
  for (int i = 0; i < 6; i++) {
    vec2 d = (p - uVoice[i].xy) / 0.2;
    warm = max(warm, uVoice[i].z * exp(-dot(d, d)));
  }
  col += mix(vec3(0.95, 0.72, 0.46), uAccent, 0.4) * warm * (0.2 + dropSpec * 0.5) * uGlow;

  // Subtle frosted glass vignette
  float vig = smoothstep(1.15, 0.22, length(p));
  col *= (0.58 + 0.42 * vig);

  float alpha = uTransparent > 0.5
    ? clamp(0.18 + dropSpec * 0.56 + uRainStrength * 0.12, 0.16, 0.78)
    : 1.0;

  gl_FragColor = vec4(col, alpha);
}
`;

export const RainPaneMode: React.FC<StageModeRendererProps> = ({
  active,
  showLyrics,
  transparentBg = false,
  motion,
  qualityTier,
  themeAccent,
  surface,
  clock,
  chorusActive,
  weatherSignal,
  tuning,
  overrideLyrics,
  overrideTrack,
}) => {
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sampleAudioMetrics = usePlayerStore((s) => s.sampleAudioMetrics);

  const propsRef = useRef({
    showLyrics,
    transparentBg,
    motion,
    themeAccent,
    clock,
    chorusActive,
    weatherSignal,
    tuning,
    overrideLyrics,
    overrideTrack,
  });
  propsRef.current = {
    showLyrics,
    transparentBg,
    motion,
    themeAccent,
    clock,
    chorusActive,
    weatherSignal,
    tuning,
    overrideLyrics,
    overrideTrack,
  };

  useEffect(() => {
    if (!active) return;
    const glCanvas = glCanvasRef.current;
    const txtCanvas = textCanvasRef.current;
    if (!glCanvas || !txtCanvas) return;

    const gl = glCanvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: false });
    const ctx2d = txtCanvas.getContext('2d');
    if (!ctx2d) return;

    let program: WebGLProgram | null = null;
    let buf: WebGLBuffer | null = null;
    let loc: Record<string, WebGLUniformLocation | null> = {};

    if (gl) {
      const compile = (type: number, src: string) => {
        const s = gl.createShader(type);
        if (!s) return null;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
      };
      const vs = compile(gl.VERTEX_SHADER, RAIN_VERT);
      const fs = compile(gl.FRAGMENT_SHADER, RAIN_FRAG);
      if (vs && fs) {
        program = gl.createProgram();
        if (program) {
          gl.attachShader(program, vs);
          gl.attachShader(program, fs);
          gl.linkProgram(program);
          if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
            buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(
              gl.ARRAY_BUFFER,
              new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
              gl.STATIC_DRAW
            );
            const aPos = gl.getAttribLocation(program, 'aPos');
            gl.enableVertexAttribArray(aPos);
            gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
            loc = {
              uTime: gl.getUniformLocation(program, 'uTime'),
              uRes: gl.getUniformLocation(program, 'uRes'),
              uAccent: gl.getUniformLocation(program, 'uAccent'),
              uBass: gl.getUniformLocation(program, 'uBass'),
              uChorus: gl.getUniformLocation(program, 'uChorus'),
              uRainStrength: gl.getUniformLocation(program, 'uRainStrength'),
              uGlow: gl.getUniformLocation(program, 'uGlow'),
              uTransparent: gl.getUniformLocation(program, 'uTransparent'),
              uDaylight: gl.getUniformLocation(program, 'uDaylight'),
              uVoice: gl.getUniformLocation(program, 'uVoice'),
            };
          }
        }
      }
    }

    let dpr = 1;
    const resize = () => {
      const parent = txtCanvas.parentElement;
      const w = Math.max(240, parent?.clientWidth || window.innerWidth);
      const h = Math.max(180, parent?.clientHeight || window.innerHeight);
      // Perceptual Split-DPR: rain glass shader stays soft/low-power ('background'), lyric overlay stays razor-sharp ('typography')!
      const bgScale = resolveStageDpr(qualityTier, surface, w, h, 'background');
      const glScale = Math.min(qualityTier === 'eco' ? 0.65 : 0.9, bgScale);
      dpr = resolveStageDpr(qualityTier, surface, w, h, 'typography');
      glCanvas.width = Math.round(w * glScale);
      glCanvas.height = Math.round(h * glScale);
      txtCanvas.width = Math.round(w * dpr);
      txtCanvas.height = Math.round(h * dpr);
      ctx2d.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in ctx2d) ctx2d.imageSmoothingQuality = 'high';
      if (gl) gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    };
    resize();
    window.addEventListener('resize', resize);

    const tracker = new VoiceTracker();
    const voiceData = new Float32Array(18);
    let rafId = 0;
    let lastTs = 0;
    let chorusEnergy = 0;
    let smoothBass = 0;
    let prevActiveIdx = -999;
    let lineFade = 1;
    const startTs = performance.now();
    const minFrameMs = qualityTier === 'eco' ? 40.0 : 22.0;

    const renderStep = (elapsed: number, dt: number) => {
      const p = propsRef.current;
      const st = usePlayerStore.getState();
      const rawAudio = sampleAudioMetrics();
      const beatFx = beatClockPublisher.sample(p.clock);
      const targetBass = Math.min(1, rawAudio.bass + beatFx.beatPulse * 0.16 + beatFx.downbeatPulse * 0.12);
      const bassAlpha = dt > 0 ? 1 - Math.exp(-dt / 0.14) : 1;
      smoothBass += (targetBass - smoothBass) * bassAlpha;
      const audio = {
        ...rawAudio,
        bass: smoothBass,
      };

      const timeline = resolveLyricTimeline({
        lyrics: st.lyrics,
        overrideLyrics: p.overrideLyrics,
        clock: p.clock,
        globalOffsetMs: st.settings.visual.lyricOffsetMs,
        trackOffsetMs: st.trackLyricOffsetMs,
        simElapsedSec: elapsed,
        surface,
      });

      const wantChorus = p.chorusActive || timeline.isChorus;
      chorusEnergy += ((wantChorus ? 1 : 0) - chorusEnergy) * Math.min(1, dt * 3.0);

      // E1 weather resonance boosts raindrop density when raining/storming!
      const wKind = p.weatherSignal?.weatherKind;
      const rainWeatherBoost =
        wKind === 'storm' ? 1.0 : wKind === 'rain' ? 0.85 : wKind === 'drizzle' ? 0.55 : wKind === 'snow' ? 0.45 : 0.25;
      const rainStrength = Math.min(1.5, rainWeatherBoost * (p.tuning.density ?? 1) * (p.tuning.intensity ?? 1));
      const speed = Math.max(0.15, p.motion * (p.tuning.speed ?? 1));

      const paneW = txtCanvas.width / dpr;
      const paneH = txtCanvas.height / dpr;
      const voices = tracker
        .listen(null, {
          w: paneW,
          h: paneH,
          effectiveMs: timeline.effectiveMs,
          lineIndex: timeline.activeIdx,
          states: p.showLyrics ? timeline.charStates : [],
        })
        .sort((a, b) => b.force - a.force);

      if (gl && program) {
        gl.useProgram(program);
        for (let i = 0; i < 6; i++) {
          const v = voices[i];
          voiceData[i * 3] = v ? (v.x - paneW * 0.5) / paneH : 0;
          voiceData[i * 3 + 1] = v ? 0.5 - v.y / paneH : 0;
          voiceData[i * 3 + 2] = v ? v.force : 0;
        }
        gl.uniform3fv(loc.uVoice, voiceData);
        const [r, g, b] = parseHexRgb(p.themeAccent);
        gl.uniform1f(loc.uTime, elapsed * speed);
        gl.uniform2f(loc.uRes, glCanvas.width, glCanvas.height);
        gl.uniform3f(loc.uAccent, r / 255, g / 255, b / 255);
        gl.uniform1f(loc.uBass, audio.bass * (p.tuning.intensity ?? 1));
        gl.uniform1f(loc.uChorus, chorusEnergy);
        gl.uniform1f(loc.uRainStrength, rainStrength);
        gl.uniform1f(loc.uGlow, p.tuning.glow ?? 1);
        gl.uniform1f(loc.uTransparent, p.transparentBg ? 1 : 0);
        gl.uniform1f(loc.uDaylight, p.weatherSignal?.isDay ? 1 : 0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      // Draw hand-written brush-note lyrics gently condensing on the glass pane
      const W = txtCanvas.width;
      const H = txtCanvas.height;
      ctx2d.clearRect(0, 0, W, H);
      if (!p.showLyrics) return;

      if (timeline.activeIdx !== prevActiveIdx) {
        prevActiveIdx = timeline.activeIdx;
        lineFade = 0;
      }
      lineFade = Math.min(1, lineFade + dt * 1.45);
      const ease = lineFade * lineFade * lineFade * (lineFade * (lineFade * 6 - 15) + 10);

      const activeLine = timeline.activeIdx >= 0 ? timeline.lines[timeline.activeIdx] : null;
      const nextLine =
        timeline.activeIdx + 1 >= 0 && timeline.activeIdx + 1 < timeline.lines.length
          ? timeline.lines[timeline.activeIdx + 1]
          : null;
      const prevLine = timeline.activeIdx > 0 ? timeline.lines[timeline.activeIdx - 1] : null;

      const trackTitle = p.overrideTrack?.title || st.currentTrack?.title || '雨窗手笺';
      const trackArtist = p.overrideTrack?.artist || st.currentTrack?.artist || 'Aurune';
      const mainText = activeLine?.text || trackTitle;

      ctx2d.save();
      ctx2d.scale(dpr, dpr);
      const vw = W / dpr;
      const vh = H / dpr;

      // Subtle poetic top-left window note stamp
      ctx2d.font = '500 12px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx2d.fillStyle = hexToRgba(p.themeAccent, 0.72);
      ctx2d.textAlign = 'left';
      const weatherTag = p.weatherSignal
        ? ` · ${p.weatherSignal.weatherKind.toUpperCase()}${p.weatherSignal.temperatureC !== undefined ? ` ${Math.round(p.weatherSignal.temperatureC)}°C` : ''}`
        : '';
      ctx2d.fillText(`雨窗手笺  ·  ${trackTitle} — ${trackArtist}${weatherTag}`, 44, 92);

      // Soft frosted parchment hairline frame
      ctx2d.strokeStyle = hexToRgba(p.themeAccent, 0.16 + chorusEnergy * 0.22);
      ctx2d.lineWidth = 1;
      ctx2d.beginPath();
      ctx2d.moveTo(44, 104);
      ctx2d.lineTo(Math.min(vw - 44, 340), 104);
      ctx2d.stroke();

      const baseFontPx = Math.round(
        Math.max(24, Math.min(126, (st.settings.visual.lyricSize || 62) * 1.05 * (p.tuning.fontScale ?? 1)))
      );
      const customFontId = st.settings.visual.lyricFontFamily || 'system_sans';
      const rainFontFamily =
        customFontId === 'system_sans'
          ? '"STKaiti", "Kaiti SC", "Songti SC", "PingFang SC", serif'
          : resolveLyricFontCss(customFontId, st.settings.visual.customFonts);
      const mainFont = `600 ${baseFontPx}px ${rainFontFamily}`;
      const maxTextW = Math.min(vw * 0.86, 1320);
      const wrapped = wrapPoeticLines(mainText, maxTextW, mainFont, baseFontPx, 3);

      // Previous whispering line above (zero-cost crisp offset shadow, no Canvas2D shadowBlur!)
      if (prevLine) {
        ctx2d.save();
        ctx2d.font = `400 ${Math.round(baseFontPx * 0.44)}px ${rainFontFamily}`;
        ctx2d.textAlign = 'center';
        const prevY = vh * 0.48 - wrapped.length * baseFontPx * 0.62 - 34;
        ctx2d.fillStyle = 'rgba(0, 0, 0, 0.56)';
        ctx2d.fillText(prevLine.text, vw / 2, prevY + 2);
        ctx2d.fillStyle = 'rgba(226, 234, 245, 0.44)';
        ctx2d.fillText(prevLine.text, vw / 2, prevY);
        ctx2d.restore();
      }

      // Main luminous ink-on-glass active lyric with 0-cost layered black drop shadow
      ctx2d.font = mainFont;
      ctx2d.textAlign = 'center';
      ctx2d.textBaseline = 'middle';
      ctx2d.shadowBlur = 0;
      const lineH = baseFontPx * 1.38;
      const startY = vh * 0.48 - ((wrapped.length - 1) * lineH) / 2 + (1 - ease) * 14;

      ctx2d.fillStyle = `rgba(0, 0, 0, ${(0.34 * ease).toFixed(3)})`;
      wrapped.forEach((seg, idx) => {
        ctx2d.fillText(seg, vw / 2 + 1, startY + idx * lineH + 5);
      });
      ctx2d.fillStyle = `rgba(0, 0, 0, ${(0.68 * ease).toFixed(3)})`;
      wrapped.forEach((seg, idx) => {
        ctx2d.fillText(seg, vw / 2, startY + idx * lineH + 2.5);
      });

      // Unsung letters are breath on the glass; each one clears as it is sung
      const sung = timeline.charStates;
      let ci = 0;
      ctx2d.textAlign = 'left';
      wrapped.forEach((seg, idx) => {
        const left = vw / 2 - ctx2d.measureText(seg).width / 2;
        let before = '';
        for (const ch of Array.from(seg)) {
          const x = left + ctx2d.measureText(before).width;
          before += ch;
          if (!ch.trim()) continue;
          while (ci < sung.length && !sung[ci].char.trim()) ci++;
          const cs = activeLine ? sung[ci] : undefined;
          if (cs) tracker.mark(null, ci, (x + left + ctx2d.measureText(before).width) / 2, startY + idx * lineH, baseFontPx);
          ci++;
          const clear = !cs || cs.isSung ? 1 : smoothstep(0, 1, cs.progress01);
          ctx2d.fillStyle = `rgba(252, 248, 240, ${((0.42 + 0.58 * clear) * (0.3 + 0.7 * ease)).toFixed(3)})`;
          ctx2d.fillText(ch, x, startY + idx * lineH);
        }
      });
      ctx2d.textAlign = 'center';

      // Bilingual translation or background harmony whisper (anchored strictly below last wrapped line)
      const lastLineBottomY = startY + (wrapped.length - 1) * lineH + baseFontPx * 0.56;
      const subText =
        (st.settings.visual.showTranslation && activeLine?.translation) ||
        activeLine?.bgText ||
        (!activeLine ? trackArtist : '');
      const subPx = Math.max(14, Math.round(baseFontPx * 0.36));
      let subBottomY = lastLineBottomY;
      if (subText) {
        ctx2d.save();
        ctx2d.font = `500 ${subPx}px ${rainFontFamily}`;
        const subY = lastLineBottomY + subPx * 0.65 + 14;
        ctx2d.fillStyle = `rgba(0, 0, 0, ${(0.72 * ease).toFixed(3)})`;
        ctx2d.fillText(subText, vw / 2, subY + 2, maxTextW);
        ctx2d.fillStyle = hexToRgba(p.themeAccent, 0.92 * ease);
        ctx2d.fillText(subText, vw / 2, subY, maxTextW);
        ctx2d.restore();
        subBottomY = subY + subPx * 0.56;
      }

      // Next lyric faint preview below
      if (st.settings.visual.showNextLine && nextLine) {
        ctx2d.save();
        const nextPx = Math.round(baseFontPx * 0.44);
        ctx2d.font = `400 ${nextPx}px ${rainFontFamily}`;
        const nextY = subBottomY + nextPx * 0.65 + 22;
        ctx2d.fillStyle = 'rgba(0, 0, 0, 0.62)';
        ctx2d.fillText(nextLine.text, vw / 2, nextY + 2, maxTextW);
        ctx2d.fillStyle = 'rgba(232, 238, 246, 0.64)';
        ctx2d.fillText(nextLine.text, vw / 2, nextY, maxTextW);
        ctx2d.restore();
      }

      ctx2d.restore();
    };

    let lastStillSig = '';
    let elapsedSim = 0;
    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (surface === 'video_export') return;
      const stNow = usePlayerStore.getState();
      const frozen = qualityTier === 'still' || !stNow.playing;
      if (frozen && lastTs > 0) {
        const sig = `${stNow.currentTrack?.trackId ?? ''}|${Math.round((stNow.positionSec || 0) * 10)}|${stNow.activeLyricIndex}|${stNow.settings.visual.showTranslation}|${stNow.settings.visual.lyricSize}|${stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}|${propsRef.current.themeAccent}`;
        if (sig === lastStillSig) {
          lastTs = now;
          return;
        }
        lastStillSig = sig;
        renderStep(elapsedSim, 0.001);
        lastTs = now;
        return;
      }
      if (shouldSkipThrottledFrame(now, lastTs, minFrameMs)) return;
      const dt = Math.min(0.05, Math.max(0.008, (now - (lastTs || now)) / 1000));
      lastTs = now;
      if (!frozen) {
        elapsedSim += dt;
      } else {
        lastStillSig = `${stNow.currentTrack?.trackId ?? ''}|${Math.round((stNow.positionSec || 0) * 10)}|${stNow.activeLyricIndex}|${stNow.settings.visual.showTranslation}|${stNow.settings.visual.lyricSize}|${stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}|${propsRef.current.themeAccent}`;
      }
      renderStep(elapsedSim, frozen ? 0.001 : dt);
    };

    const onExportFrame = (ev: Event) => {
      if (surface !== 'video_export') return;
      const detail = (ev as CustomEvent<{ clockMs?: number; fps?: number }>).detail;
      renderStep(Math.max(0, Number(detail?.clockMs ?? 0) / 1000), 1 / Math.max(15, Number(detail?.fps ?? 60)));
    };
    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);

    if (surface === 'video_export') {
      renderStep(propsRef.current.clock.getTimeSec(), 1 / 60);
    } else {
      rafId = requestAnimationFrame(tick);
    }
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      window.removeEventListener('resize', resize);
      if (gl && buf) gl.deleteBuffer(buf);
      if (gl && program) gl.deleteProgram(program);
    };
  }, [active, qualityTier, sampleAudioMetrics, surface]);

  return (
    <div
      data-testid={surface === 'main' ? 'startide-3d-stage' : `stage-surface-${surface}`}
      data-surface={surface}
      data-preset="rain_pane"
      data-chorus={chorusActive ? 'true' : 'false'}
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}
    >
      <canvas
        ref={glCanvasRef}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
      />
      <canvas
        ref={textCanvasRef}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
      />
    </div>
  );
};
