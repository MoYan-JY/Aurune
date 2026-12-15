// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from '../lyricLayerTypes';
import { getAudioCraftEngine } from '../../../audio/AudioCraftEngine';
import {
  AudioEnvelopeFilter,
  evaluateTokenStates,
  tokenizeSampledLyricState,
  type LyricToken,
} from '../../core';
import {
  computePhosphorDecayFactor,
  createCheckedFbo,
  sampleLissajousCurve,
  type CheckedFboTarget,
} from '../phase2Kernels';

const SCOPE_VERT_SRC = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

/**
 * Pass 1: CRT Phosphor Persistence Ping-Pong FBO.
 * Multiplies prior frame by exact exponential decay exp(-dt * 3.8) with subtle cool-shift
 * (blazing white -> emerald phosphor -> deep green) and additively overlays fresh beam scan.
 */
const PHOSPHOR_DECAY_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_prevPhosphor;
uniform sampler2D u_beamTex;
uniform float u_fade;

void main() {
  vec4 prev = texture(u_prevPhosphor, v_uv);
  // Subtle phosphor spectral cool-shift as electron trails decay (R decays slightly faster than G)
  vec3 decayedRgb = prev.rgb * vec3(u_fade * 0.90, u_fade * 0.98, u_fade * 0.94);
  float decayedA = prev.a * (u_fade * 0.92);
  if (decayedA < 0.045) {
    decayedRgb = vec3(0.0);
    decayedA = 0.0;
  }

  vec4 beam = texture(u_beamTex, v_uv);
  vec3 combinedRgb = clamp(decayedRgb + beam.rgb, 0.0, 1.0);
  float combinedA = clamp(max(decayedA, beam.a), 0.0, 1.0);
  outColor = vec4(combinedRgb, combinedA);
}`;

/**
 * Pass 2: Laboratory 10×8 Graticule + Mild Concave CRT Glass Edge Refraction + Alpha Composite.
 */
const SCOPE_COMP_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_phosphorTex;
uniform float u_bass;
uniform float u_glowScale;
uniform float u_transparentBg;
uniform float u_isLight;

void main() {
  // Subtle concave laboratory CRT glass curvature
  vec2 centered = v_uv * 2.0 - 1.0;
  float r2 = dot(centered, centered);
  vec2 uv = centered * (1.0 + 0.045 * r2) * 0.5 + 0.5;

  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    outColor = vec4(0.0);
    return;
  }

  vec4 phos = texture(u_phosphorTex, uv);

  // 10×8 centimeter precision oscilloscope graticule + center crosshairs
  vec2 gridUv = uv * vec2(10.0, 8.0);
  vec2 gridF = abs(fract(gridUv - 0.5) - 0.5) / max(vec2(0.002), fwidth(gridUv));
  float majorLine = 1.0 - min(min(gridF.x, gridF.y), 1.0);
  float centerAxis = max(
    1.0 - smoothstep(0.0, 0.004, abs(uv.x - 0.5)),
    1.0 - smoothstep(0.0, 0.005, abs(uv.y - 0.5))
  );
  float graticule = max(majorLine * 0.24, centerAxis * 0.42) * (0.7 + u_bass * 0.55);

  vec3 phosphorTint = u_isLight > 0.5 ? vec3(0.08, 0.48, 0.34) : vec3(0.24, 0.98, 0.66);
  float vig = smoothstep(1.38, 0.35, length(centered));

  float finalAlpha = u_transparentBg > 0.5
    ? clamp(max(phos.a, graticule * 0.55), 0.0, 1.0)
    : clamp(max(phos.a, max(graticule * 0.72, 0.16)), 0.0, 1.0);

  // phos.rgb is already premultiplied -> avoid double-multiplying by finalAlpha
  vec3 premulRgb = (phos.rgb * (0.95 + 0.35 * u_glowScale) + phosphorTint * graticule * finalAlpha) * (0.76 + 0.24 * vig);
  outColor = vec4(clamp(premulRgb, 0.0, finalAlpha), finalAlpha);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function linkProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const p = gl.createProgram();
  if (!p) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    gl.deleteProgram(p);
    return null;
  }
  return p;
}

/**
 * Extracts ordered stroke-by-stroke vector polylines from any CJK/Latin character once and caches them.
 * Traces connected skeleton/ink strokes in natural top-to-bottom, left-to-right writing order so the
 * CRT electron beam visibly writes each character stroke-by-stroke with a blazing beam tip!
 */
interface CachedGlyphStrokes {
  strokes: Array<Array<[number, number]>>; // normalized [-0.5, 0.5] coordinates
  strokeLengths: number[];
  totalLength: number;
}

const glyphStrokeCache = new Map<string, CachedGlyphStrokes>();
let strokeScratchCanvas: HTMLCanvasElement | null = null;

function getGlyphStrokePolylines(ch: string, fontCss: string, fontKey: string): CachedGlyphStrokes {
  const cacheKey = `${fontKey}:${ch}`;
  const existing = glyphStrokeCache.get(cacheKey);
  if (existing) return existing;

  const S = 56;
  if (!strokeScratchCanvas && typeof document !== 'undefined') {
    strokeScratchCanvas = document.createElement('canvas');
    strokeScratchCanvas.width = S;
    strokeScratchCanvas.height = S;
  }
  const empty: CachedGlyphStrokes = { strokes: [], strokeLengths: [], totalLength: 0 };
  if (!strokeScratchCanvas) return empty;
  const ctx = strokeScratchCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return empty;

  ctx.clearRect(0, 0, S, S);
  ctx.font = `400 ${Math.round(S * 0.78)}px ${fontCss || '"Noto Sans SC", "Microsoft YaHei", sans-serif'}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(ch, S * 0.5, S * 0.52);

  const img = ctx.getImageData(0, 0, S, S).data;
  const occ = new Uint8Array(S * S);
  for (let y = 1; y < S - 1; y++) {
    for (let x = 1; x < S - 1; x++) {
      if (img[(y * S + x) * 4 + 3] > 96) occ[y * S + x] = 1;
    }
  }

  const visited = new Uint8Array(S * S);
  const rawStrokes: Array<Array<[number, number]>> = [];
  const dirs: Array<[number, number]> = [
    [2, 0], [1, 0], [2, 1], [1, 1], [0, 2], [0, 1], [-1, 1], [-2, 1],
    [-1, 0], [-2, 0], [1, -1], [0, -1], [-1, -1],
  ];

  for (let sy = 2; sy < S - 2; sy += 2) {
    for (let sx = 2; sx < S - 2; sx += 2) {
      const startIdx = sy * S + sx;
      if (!occ[startIdx] || visited[startIdx]) continue;

      const chain: Array<[number, number]> = [];
      let cx = sx;
      let cy = sy;
      let prevDx = 1;
      let prevDy = 0;

      for (let step = 0; step < 96; step++) {
        chain.push([cx / S - 0.5, cy / S - 0.5]);
        for (let oy = -2; oy <= 2; oy++) {
          for (let ox = -2; ox <= 2; ox++) {
            const nx = cx + ox;
            const ny = cy + oy;
            if (nx >= 0 && nx < S && ny >= 0 && ny < S && ox * ox + oy * oy <= 4) {
              visited[ny * S + nx] = 1;
            }
          }
        }

        let bestX = -1;
        let bestY = -1;
        let bestScore = -1e9;
        for (let r = 2; r <= 4; r++) {
          for (const [dx0, dy0] of dirs) {
            const nx = cx + Math.sign(dx0) * (Math.abs(dx0) > 1 ? r : Math.min(r, 2));
            const ny = cy + Math.sign(dy0) * (Math.abs(dy0) > 1 ? r : Math.min(r, 2));
            if (nx < 1 || nx >= S - 1 || ny < 1 || ny >= S - 1) continue;
            const nIdx = ny * S + nx;
            if (!occ[nIdx] || visited[nIdx]) continue;
            const vx = nx - cx;
            const vy = ny - cy;
            const vLen = Math.hypot(vx, vy) || 1;
            const align = (vx * prevDx + vy * prevDy) / vLen;
            const score = align * 2.4 - vLen * 0.45 + (vx >= 0 ? 0.25 : 0) + (vy >= 0 ? 0.2 : 0);
            if (score > bestScore) {
              bestScore = score;
              bestX = nx;
              bestY = ny;
            }
          }
          if (bestX >= 0) break;
        }
        if (bestX < 0) break;
        const dLen = Math.hypot(bestX - cx, bestY - cy) || 1;
        prevDx = (bestX - cx) / dLen;
        prevDy = (bestY - cy) / dLen;
        cx = bestX;
        cy = bestY;
      }

      if (chain.length >= 2) {
        rawStrokes.push(chain);
      }
    }
  }

  rawStrokes.sort((a, b) => {
    const ay = Math.round(a[0][1] * 5);
    const by = Math.round(b[0][1] * 5);
    if (ay !== by) return ay - by;
    return a[0][0] - b[0][0];
  });

  const strokeLengths: number[] = [];
  let totalLength = 0;
  for (const s of rawStrokes) {
    let len = 0;
    for (let i = 1; i < s.length; i++) {
      len += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
    }
    const safeLen = Math.max(0.02, len);
    strokeLengths.push(safeLen);
    totalLength += safeLen;
  }

  const result: CachedGlyphStrokes = { strokes: rawStrokes, strokeLengths, totalLength };
  if (glyphStrokeCache.size > 512) {
    const firstKey = glyphStrokeCache.keys().next().value;
    if (firstKey) glyphStrokeCache.delete(firstKey);
  }
  glyphStrokeCache.set(cacheKey, result);
  return result;
}

/**
 * lyric_oscilloscope_vector — Aurune 方案 18「声纹织锦 · Oscilloscope Vector」
 * Analog laboratory CRT vector oscilloscope + real stereo XY Lissajous curves (1024/512/256 pts) +
 * electron-beam monoline vector lyric scanning + WebGL2 Ping-Pong exponential phosphor persistence FBO
 * (`exp(-dt * 3.8)` with cool spectral decay) + 10×8 centimeter graticule & telemetry HUD.
 */
export const OscilloscopeVectorLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const beamCanvas = document.createElement('canvas');
    const audioFilter = new AudioEnvelopeFilter();

    let gl: WebGL2RenderingContext | null = null;
    let decayProg: WebGLProgram | null = null;
    let compProg: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let beamTex: WebGLTexture | null = null;
    let phosphorFbos: [CheckedFboTarget | null, CheckedFboTarget | null] = [null, null];
    let pIdx = 0;
    let allocW = 0;
    let allocH = 0;
    let ctx2dFallback: CanvasRenderingContext2D | null = null;
    let contextLost = false;
    let uDecay: {
      prevPhosphor: WebGLUniformLocation | null;
      beamTex: WebGLUniformLocation | null;
      fade: WebGLUniformLocation | null;
    } | null = null;
    let uComp: {
      phosphorTex: WebGLUniformLocation | null;
      bass: WebGLUniformLocation | null;
      glowScale: WebGLUniformLocation | null;
      transparentBg: WebGLUniformLocation | null;
      isLight: WebGLUniformLocation | null;
    } | null = null;

    const deleteTarget = (t: CheckedFboTarget | null) => {
      if (!t || !gl || gl.isContextLost()) return;
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.tex);
    };

    const releaseFbos = () => {
      deleteTarget(phosphorFbos[0]);
      deleteTarget(phosphorFbos[1]);
      phosphorFbos = [null, null];
      allocW = 0;
      allocH = 0;
    };

    const releaseGl = () => {
      releaseFbos();
      if (gl && !gl.isContextLost()) {
        if (beamTex) gl.deleteTexture(beamTex);
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        if (decayProg) gl.deleteProgram(decayProg);
        if (compProg) gl.deleteProgram(compProg);
      }
      beamTex = null;
      vbo = null;
      vao = null;
      decayProg = null;
      compProg = null;
      uDecay = null;
      uComp = null;
    };

    const ensurePhosphorFbos = (w: number, h: number): boolean => {
      if (!gl) return false;
      const cw = Math.min(960, Math.max(320, Math.floor(w)));
      const ch = Math.min(540, Math.max(180, Math.floor(h)));
      if (allocW === cw && allocH === ch && phosphorFbos[0] && phosphorFbos[1]) return true;
      releaseFbos();
      const f0 = createCheckedFbo(gl, cw, ch, false);
      const f1 = createCheckedFbo(gl, cw, ch, false);
      if (!f0 || !f1) {
        deleteTarget(f0);
        deleteTarget(f1);
        return false;
      }
      for (const f of [f0, f1]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo);
        gl.viewport(0, 0, f.width, f.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      phosphorFbos = [f0, f1];
      allocW = cw;
      allocH = ch;
      return true;
    };

    const initGl = () => {
      releaseGl();
      try {
        gl = canvas.getContext('webgl2', {
          alpha: true,
          premultipliedAlpha: true,
          antialias: false,
          preserveDrawingBuffer: true,
        });
        if (gl) {
          decayProg = linkProgram(gl, SCOPE_VERT_SRC, PHOSPHOR_DECAY_FRAG_SRC);
          compProg = linkProgram(gl, SCOPE_VERT_SRC, SCOPE_COMP_FRAG_SRC);
          if (decayProg && compProg) {
            vao = gl.createVertexArray();
            vbo = gl.createBuffer();
            beamTex = gl.createTexture();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            if (beamTex) {
              gl.bindTexture(gl.TEXTURE_2D, beamTex);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            }
            uDecay = {
              prevPhosphor: gl.getUniformLocation(decayProg, 'u_prevPhosphor'),
              beamTex: gl.getUniformLocation(decayProg, 'u_beamTex'),
              fade: gl.getUniformLocation(decayProg, 'u_fade'),
            };
            uComp = {
              phosphorTex: gl.getUniformLocation(compProg, 'u_phosphorTex'),
              bass: gl.getUniformLocation(compProg, 'u_bass'),
              glowScale: gl.getUniformLocation(compProg, 'u_glowScale'),
              transparentBg: gl.getUniformLocation(compProg, 'u_transparentBg'),
              isLight: gl.getUniformLocation(compProg, 'u_isLight'),
            };
          } else {
            releaseGl();
            gl = null;
          }
        }
      } catch {
        gl = null;
      }
      if (!gl || !compProg) {
        ctx2dFallback = canvas.getContext('2d');
      }
    };

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
      initGl();
    };
    canvas.addEventListener('webglcontextlost', onContextLost, false);
    canvas.addEventListener('webglcontextrestored', onContextRestored, false);
    initGl();

    let rafId = 0;
    let simSec = 0;
    let lastTs = performance.now();
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];

    const renderFrame = (forcedSec?: number) => {
      const p = latestRef.current;
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, gl ? 'stage_3d' : 'typography');
      const now = performance.now();
      const dt = forcedSec !== undefined ? 1 / 60 : Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const reducedMotion = p.qualityTier === 'still' || p.motion <= 0.2;
      const motionFactor = p.qualityTier === 'still' ? 0 : Math.max(0.15, p.motion);
      simSec = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? simSec + dt * motionFactor : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);

      if (!p.showLyrics) {
        if (gl && !contextLost) {
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
        } else if (ctx2dFallback) {
          ctx2dFallback.clearRect(0, 0, canvas.width, canvas.height);
        }
        return;
      }

      // Attempt real stereo L/R time-domain waveform read from AudioCraftEngine (fallback to synthetic)
      let liveWaves: { left: Float32Array; right: Float32Array } | null = null;
      if (forcedSec === undefined && p.surface !== 'video_export') {
        try {
          const engine = getAudioCraftEngine() as {
            sampleStereoWaveforms?: () => { left: Float32Array; right: Float32Array } | null;
          };
          liveWaves = engine?.sampleStereoWaveforms?.() ?? null;
        } catch {
          liveWaves = null;
        }
      }

      const lissajousPts = p.qualityTier === 'ultra' ? 1024 : p.qualityTier === 'balanced' ? 512 : 256;
      const stems = forcedSec !== undefined ? null : p.sampleStemEnergies();
      const audio = audioFilter.update({
        timeSec: t,
        dtSec: dt,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        stems,
        waveLeft: liveWaves?.left,
        waveRight: liveWaves?.right,
        deterministicSynthetic: forcedSec !== undefined || p.surface === 'video_export',
        includeWaveform: true,
        waveformSize: lissajousPts,
      });

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${sampled.timingRev}|${sampled.fontKey}`;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: audio.chorusEnergy });
      }
      const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs, 260);

      const bw = Math.min(960, Math.max(320, Math.round(width)));
      const bh = Math.min(540, Math.max(180, Math.round(height)));
      if (beamCanvas.width !== bw || beamCanvas.height !== bh) {
        beamCanvas.width = bw;
        beamCanvas.height = bh;
      }

      const bctx = beamCanvas.getContext('2d');
      const phosphorCore = p.lightSurface ? '#0a6c4c' : '#d8ffec';
      const phosphorHalo = p.lightSurface ? 'rgba(14, 138, 96, 0.55)' : 'rgba(54, 245, 162, 0.68)';
      const beamColor = p.lightSurface ? '#0c8a5f' : '#4effb4';

      if (bctx) {
        bctx.clearRect(0, 0, bw, bh);
        const cx = bw * 0.5;
        const cy = bh * 0.5;
        const scopeR = Math.min(bw, bh) * 0.36;

        // 1) Silky Harmonic-Stabilized Stereo XY Lissajous Figure (calm, musical, zero noisy tangle!)
        const harmonicA = 3;
        const harmonicB = p.chorusEnergy > 0.62 ? 4 : 2;
        const lissPhase = t * (0.48 * motionFactor);
        const rx = scopeR * (0.86 + audio.bass * 0.22);
        const ry = scopeR * (0.78 + audio.vocal * 0.22);
        const lissSegs = p.qualityTier === 'eco' ? 96 : 160;
        const wavePts = sampleLissajousCurve(audio.waveLeft, audio.waveRight, lissSegs);

        bctx.save();
        bctx.lineJoin = 'round';
        bctx.lineCap = 'round';
        for (let pass = 0; pass < 2; pass++) {
          const pOff = pass * 0.16;
          const sc = 1 - pass * 0.06;
          bctx.strokeStyle = pass === 0 ? phosphorHalo : (p.lightSurface ? 'rgba(14, 138, 96, 0.24)' : 'rgba(62, 238, 168, 0.28)');
          bctx.lineWidth = pass === 0 ? 1.85 : 1.1;
          bctx.beginPath();
          for (let i = 0; i <= lissSegs; i++) {
            const u = (i / lissSegs) * Math.PI * 2;
            const liveMicro = wavePts.length > 0 ? (wavePts[i % wavePts.length].x * 0.035 * audio.vocal) : 0;
            const x = cx + (Math.sin(u * harmonicA + lissPhase - pOff) * sc + liveMicro) * rx;
            const y = cy - (Math.sin(u * harmonicB + lissPhase * 0.65 - pOff + Math.PI * 0.25) * sc) * ry;
            if (i === 0) bctx.moveTo(x, y);
            else bctx.lineTo(x, y);
          }
          bctx.stroke();
        }
        bctx.restore();

        // 2) Crisp High-Resolution Vector Typography Traced Stroke-by-Stroke by the Electron Beam!
        const fsScale = p.fontScale ?? 1;
        const glyphPx = Math.round(Math.min(86, Math.max(40, bw * 0.072)) * fsScale);
        const charCells: Array<{
          ch: string;
          startMs: number;
          endMs: number;
          isActive: boolean;
          isSung: boolean;
          progress: number;
        }> = [];

        for (let i = 0; i < cachedTokens.length; i++) {
          const tk = cachedTokens[i];
          const chars = tk.chars.length > 0
            ? tk.chars
            : Array.from(tk.text).map((ch, idx, arr) => ({
                char: ch,
                startMs: tk.startMs + ((tk.endMs - tk.startMs) * idx) / Math.max(1, arr.length),
                endMs: tk.startMs + ((tk.endMs - tk.startMs) * (idx + 1)) / Math.max(1, arr.length),
              }));
          for (const c of chars) {
            const cSpan = Math.max(40, c.endMs - c.startMs);
            const isSung = sampled.effectiveMs >= c.endMs;
            const isActive = sampled.effectiveMs >= c.startMs && sampled.effectiveMs < c.endMs;
            const progress = isSung ? 1 : isActive ? Math.max(0.02, Math.min(1, (sampled.effectiveMs - c.startMs) / cSpan)) : 0;
            charCells.push({ ch: c.char, startMs: c.startMs, endMs: c.endMs, isActive, isSung, progress });
          }
        }

        const cellStep = glyphPx * 1.04;
        const rawLineW = charCells.length * cellStep;
        const fit = rawLineW > bw * 0.84 ? (bw * 0.84) / rawLineW : 1;
        const drawSize = glyphPx * fit;
        const stepX = cellStep * fit;
        const startX = cx - (charCells.length * stepX) * 0.5 + stepX * 0.5;
        const waveArr = audio.waveLeft;

        bctx.lineCap = 'round';
        bctx.lineJoin = 'round';
        bctx.font = `600 ${Math.round(drawSize)}px ${sampled.fontCss}`;
        bctx.textAlign = 'center';
        bctx.textBaseline = 'middle';

        let activeBeamTip: [number, number] | null = null;

        for (let i = 0; i < charCells.length; i++) {
          const cell = charCells[i];
          const charCx = startX + i * stepX;

          // Subtle unscanned faint CRT outline guide
          if (!cell.isActive && !cell.isSung) {
            bctx.strokeStyle = p.lightSurface ? 'rgba(14, 138, 96, 0.16)' : 'rgba(64, 240, 168, 0.16)';
            bctx.lineWidth = 0.9;
            bctx.strokeText(cell.ch, charCx, cy);
            continue;
          }

          const voltageAmp = !reducedMotion && cell.isActive ? (0.9 + audio.vocal * 1.8) : 0;
          const sampleIdx = waveArr && waveArr.length > 0 ? (i * 19 + Math.floor(t * 180)) % waveArr.length : 0;
          const jitterY = waveArr && voltageAmp > 0 ? waveArr[sampleIdx] * voltageAmp : 0;
          const charCy = cy + jitterY;

          // Use ordered stroke skeleton ONLY to drive the authentic beam-tip position (zero ugly zigzag rendering!)
          if (cell.isActive) {
            const glyph = getGlyphStrokePolylines(cell.ch, sampled.fontCss, sampled.fontKey);
            if (glyph.strokes.length > 0 && glyph.totalLength > 0) {
              const targetLen = glyph.totalLength * cell.progress;
              let accLen = 0;
              for (let sIdx = 0; sIdx < glyph.strokes.length; sIdx++) {
                const st = glyph.strokes[sIdx];
                const sLen = glyph.strokeLengths[sIdx];
                if (accLen + sLen >= targetLen) {
                  const localFrac = sLen > 1e-5 ? (targetLen - accLen) / sLen : 1;
                  const ptIdx = Math.min(st.length - 1, Math.floor(localFrac * (st.length - 1)));
                  activeBeamTip = [charCx + st[ptIdx][0] * drawSize, charCy + st[ptIdx][1] * drawSize];
                  break;
                }
                accLen += sLen;
              }
            }
          }

          // Progressive directional laser reveal clip over RAZOR-SHARP high-resolution vector typography
          bctx.save();
          if (cell.isActive) {
            const padBox = drawSize * 0.66;
            const diag = (cell.progress * 2.15 - 0.05) * padBox * 2;
            bctx.beginPath();
            bctx.moveTo(charCx - padBox, charCy - padBox);
            bctx.lineTo(charCx - padBox + diag, charCy - padBox);
            bctx.lineTo(charCx - padBox, charCy - padBox + diag);
            bctx.closePath();
            bctx.clip();
          }

          // Crisp outer emerald laser halo stroke + pure readable luminous vector glyph
          bctx.strokeStyle = phosphorHalo;
          bctx.lineWidth = Math.max(2.4, drawSize * 0.055);
          bctx.strokeText(cell.ch, charCx, charCy);
          bctx.fillStyle = phosphorCore;
          bctx.fillText(cell.ch, charCx, charCy);
          bctx.restore();
        }

        // Blazing CRT electron-beam hot-spot & faint steering ray at the exact active stroke tip!
        if (activeBeamTip && !reducedMotion) {
          const [bx, by] = activeBeamTip;
          bctx.save();
          bctx.strokeStyle = p.lightSurface ? 'rgba(12, 138, 95, 0.22)' : 'rgba(120, 255, 200, 0.24)';
          bctx.lineWidth = 0.85;
          bctx.beginPath();
          bctx.moveTo(cx, cy);
          bctx.lineTo(bx, by);
          bctx.stroke();

          bctx.fillStyle = phosphorHalo;
          bctx.beginPath();
          bctx.arc(bx, by, 9.5, 0, Math.PI * 2);
          bctx.fill();
          bctx.fillStyle = '#ffffff';
          bctx.beginPath();
          bctx.arc(bx, by, 3.6, 0, Math.PI * 2);
          bctx.fill();
          bctx.restore();
        }

        // 3) Corner Monospace Laboratory Telemetry HUD (hidden in chromeVisible === false)
        if (p.chromeVisible !== false) {
          bctx.font = '600 11px "JetBrains Mono", monospace';
          bctx.textAlign = 'left';
          bctx.textBaseline = 'top';
          bctx.fillStyle = beamColor;
          bctx.fillText(`CH1: 500mV · XY MODE · ${liveWaves ? 'LIVE STEREO' : 'SYNTH LOCK'}`, 22, 20);
          bctx.textAlign = 'right';
          bctx.fillText(`BPM ${Math.round(audio.bpm)} · 48kHz · AURUNE CRT`, bw - 22, 20);
        }
      }

      const hasGl = Boolean(gl && decayProg && compProg && uDecay && uComp && vao && beamTex && !contextLost);
      const useGpuFbo = hasGl && p.qualityTier !== 'eco';

      if (useGpuFbo && ensurePhosphorFbos(bw, bh)) {
        const g = gl!;
        const readFbo = phosphorFbos[pIdx]!;
        const writeFbo = phosphorFbos[1 - pIdx]!;

        g.bindVertexArray(vao);
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, beamTex);
        g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, 1);
        g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, beamCanvas);

        // Pass 1: Crisp CRT phosphor persistence decay exp(-dt * 7.8) + zero muddy smudge
        const fade = forcedSec !== undefined ? 0.0 : computePhosphorDecayFactor(dt, 7.8);
        g.bindFramebuffer(g.FRAMEBUFFER, writeFbo.fbo);
        g.viewport(0, 0, writeFbo.width, writeFbo.height);
        g.useProgram(decayProg);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, readFbo.tex);
        g.uniform1i(uDecay!.prevPhosphor, 0);
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, beamTex);
        g.uniform1i(uDecay!.beamTex, 1);
        g.uniform1f(uDecay!.fade, fade);
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
        pIdx = 1 - pIdx;

        // Pass 2: 10×8 Graticule + subtle concave glass + alpha composite
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        g.viewport(0, 0, canvas.width, canvas.height);
        g.clearColor(0, 0, 0, 0);
        g.clear(g.COLOR_BUFFER_BIT);
        g.useProgram(compProg);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, writeFbo.tex);
        g.uniform1i(uComp!.phosphorTex, 0);
        g.uniform1f(uComp!.bass, audio.bass);
        g.uniform1f(uComp!.glowScale, p.glowScale ?? 1);
        g.uniform1f(uComp!.transparentBg, p.transparentBg ? 1.0 : 0.0);
        g.uniform1f(uComp!.isLight, p.lightSurface ? 1.0 : 0.0);
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      } else if (hasGl) {
        // Eco zero-FBO direct single-pass beam + graticule composite on active WebGL2 context
        const g = gl!;
        g.bindVertexArray(vao);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, beamTex);
        g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, 1);
        g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, beamCanvas);
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        g.viewport(0, 0, canvas.width, canvas.height);
        g.clearColor(0, 0, 0, 0);
        g.clear(g.COLOR_BUFFER_BIT);
        g.useProgram(compProg);
        g.uniform1i(uComp!.phosphorTex, 0);
        g.uniform1f(uComp!.bass, audio.bass);
        g.uniform1f(uComp!.glowScale, p.glowScale ?? 1);
        g.uniform1f(uComp!.transparentBg, p.transparentBg ? 1.0 : 0.0);
        g.uniform1f(uComp!.isLight, p.lightSurface ? 1.0 : 0.0);
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2dFallback) {
        ctx2dFallback.save();
        ctx2dFallback.scale(dpr, dpr);
        if (p.transparentBg || forcedSec !== undefined) {
          ctx2dFallback.clearRect(0, 0, width, height);
        } else {
          ctx2dFallback.fillStyle = 'rgba(4, 14, 10, 0.28)';
          ctx2dFallback.fillRect(0, 0, width, height);
        }
        ctx2dFallback.strokeStyle = 'rgba(64, 240, 160, 0.12)';
        ctx2dFallback.lineWidth = 1;
        for (let gx = 1; gx < 10; gx++) {
          ctx2dFallback.beginPath();
          ctx2dFallback.moveTo((gx / 10) * width, 0);
          ctx2dFallback.lineTo((gx / 10) * width, height);
          ctx2dFallback.stroke();
        }
        for (let gy = 1; gy < 8; gy++) {
          ctx2dFallback.beginPath();
          ctx2dFallback.moveTo(0, (gy / 8) * height);
          ctx2dFallback.lineTo(width, (gy / 8) * height);
          ctx2dFallback.stroke();
        }
        ctx2dFallback.drawImage(beamCanvas, 0, 0, width, height);
        ctx2dFallback.restore();
      }
    };

    const pauseGate = { painted: false, sig: '' };
    const loop = () => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (shouldSkipPausedLyricLayerFrame(canvasRef.current, p, pauseGate)) return;
        renderFrame();
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
      renderFrame((detail?.clockMs ?? 0) / 1000);
    };

    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    renderFrame();
    if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
      canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
      releaseGl();
      beamCanvas.width = 0;
      beamCanvas.height = 0;
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-oscilloscope-vector"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
