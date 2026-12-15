// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { hexToRgba } from '../../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from '../lyricLayerTypes';
import {
  AudioEnvelopeFilter,
  evaluateTokenStates,
  resolveStagePaletteUniforms,
  tokenizeSampledLyricState,
  type LyricToken,
} from '../../core';
import {
  createCheckedFbo,
  evaluateAnalyticPondField,
  type CheckedFboTarget,
  type PondRippleImpulse,
} from '../phase2Kernels';

const CALLIGRAPHY_FONT = '"KaiTi", "STKaiti", "Noto Serif SC", "Songti SC", serif';

const POND_VERT_SRC = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

/**
 * Pass 1: 2D Shallow-Water Wave Equation Ping-Pong Solver (RGBA8/RGBA16F safe encoding).
 * R channel = current height (centered at 0.5), G channel = previous height (centered at 0.5).
 */
const WAVE_STEP_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_prevWave;
uniform vec2 u_texel;
uniform float u_damping;
uniform int u_dropCount;
uniform vec4 u_drops[4]; // xy = uv, z = radius, w = amplitude

void main() {
  vec2 st = texture(u_prevWave, v_uv).rg;
  float hCur = (st.r - 0.5) * 2.0;
  float hPrev = (st.g - 0.5) * 2.0;

  float nL = (texture(u_prevWave, v_uv - vec2(u_texel.x, 0.0)).r - 0.5) * 2.0;
  float nR = (texture(u_prevWave, v_uv + vec2(u_texel.x, 0.0)).r - 0.5) * 2.0;
  float nB = (texture(u_prevWave, v_uv - vec2(0.0, u_texel.y)).r - 0.5) * 2.0;
  float nT = (texture(u_prevWave, v_uv + vec2(0.0, u_texel.y)).r - 0.5) * 2.0;

  // Classic stable 2D discrete wave equation (c^2 <= 0.45)
  float hNext = ((nL + nR + nB + nT) * 0.5 - hPrev) * u_damping;

  // Inject raindrop / vocal onset impulses
  for (int i = 0; i < 4; i++) {
    if (i >= u_dropCount) break;
    vec4 d = u_drops[i];
    float dist = distance(v_uv, d.xy);
    float dr = dist / max(0.006, d.z);
    float imp = exp(-(dr * dr)) * d.w;
    hNext += imp;
  }

  hNext = clamp(hNext, -0.95, 0.95);
  outColor = vec4(hNext * 0.5 + 0.5, hCur * 0.5 + 0.5, 0.0, 1.0);
}`;

/**
 * Pass 2: Persistent Advected Ink Diffusion FBO (0.985/frame decay + gentle wave normal advection).
 */
const INK_ADVECTION_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_prevInk;
uniform sampler2D u_newInk;
uniform sampler2D u_waveTex;
uniform vec2 u_waveTexel;
uniform float u_fade;

void main() {
  float hL = texture(u_waveTex, v_uv - vec2(u_waveTexel.x, 0.0)).r;
  float hR = texture(u_waveTex, v_uv + vec2(u_waveTexel.x, 0.0)).r;
  float hB = texture(u_waveTex, v_uv - vec2(0.0, u_waveTexel.y)).r;
  float hT = texture(u_waveTex, v_uv + vec2(0.0, u_waveTexel.y)).r;
  vec2 grad = vec2(hR - hL, hT - hB);

  // Advect dissolving ink slightly along water wave gradients
  vec2 advUv = clamp(v_uv - grad * 0.012, vec2(0.001), vec2(0.999));
  vec4 oldInk = texture(u_prevInk, advUv) * u_fade;
  vec4 freshInk = texture(u_newInk, v_uv);

  // Porter-Duff over in premultiplied space
  outColor = freshInk + oldInk * (1.0 - freshInk.a);
}`;

/**
 * Pass 3: Obsidian Ink Pond Refraction + Moonlight Fresnel Specular Composite (`alpha: true`).
 */
const POND_COMPOSITE_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_waveTex;
uniform sampler2D u_inkTex;
uniform vec2 u_waveTexel;
uniform float u_glowScale;
uniform float u_high;
uniform float u_isLight;
uniform float u_isEco;
uniform vec3 u_accent;
uniform vec3 u_inkPrimary;

void main() {
  if (u_isEco > 0.5) {
    vec4 direct = texture(u_inkTex, v_uv);
    outColor = direct;
    return;
  }
  float hL = (texture(u_waveTex, v_uv - vec2(u_waveTexel.x, 0.0)).r - 0.5) * 2.0;
  float hR = (texture(u_waveTex, v_uv + vec2(u_waveTexel.x, 0.0)).r - 0.5) * 2.0;
  float hB = (texture(u_waveTex, v_uv - vec2(0.0, u_waveTexel.y)).r - 0.5) * 2.0;
  float hT = (texture(u_waveTex, v_uv + vec2(0.0, u_waveTexel.y)).r - 0.5) * 2.0;

  vec3 normal = normalize(vec3((hL - hR) * 2.8, (hB - hT) * 2.8, 1.0));
  vec2 refractUv = clamp(v_uv + normal.xy * 0.016, vec2(0.001), vec2(0.999));

  vec4 ink = texture(u_inkTex, refractUv);

  // Moonlight Fresnel reflection & high-frequency raindrop glint on pond ripples
  vec3 lightDir = normalize(vec3(-0.35, 0.62, 0.72));
  vec3 halfVec = normalize(lightDir + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(normal, halfVec), 0.0), 42.0);
  float rim = pow(clamp(1.0 - max(normal.z, 0.0), 0.0, 1.0), 2.1);

  vec3 moonTint = mix(vec3(0.96, 0.94, 0.88), u_accent, 0.42);
  float glint = (spec * (0.55 + u_high * 0.45) + rim * 0.34) * u_glowScale;

  // Transparent-friendly water highlight + refracted submerged ink
  float rippleAlpha = clamp(glint * 0.65, 0.0, 0.78);
  float finalAlpha = clamp(max(ink.a, rippleAlpha), 0.0, 1.0);
  vec3 premulRgb = ink.rgb + moonTint * glint * (u_isLight > 0.5 ? 0.55 : 0.85);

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
 * lyric_raindrop_ink_pond — Aurune 方案 05「雨漪砚池 · Raindrop Ink Pond」
 * WebGL2 2D shallow-water Ping-Pong wave FBO (256×144 ultra / 160×90 balanced) +
 * persistent advected ink diffusion FBO + Fresnel moonlight refraction,
 * with automatic 8-wave analytic fallback on `eco` tier or restricted GPU drivers (< 32MB VRAM).
 */
export const RaindropInkPondLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const inkCanvas = document.createElement('canvas');
    const audioFilter = new AudioEnvelopeFilter();

    let gl: WebGL2RenderingContext | null = null;
    let waveProg: WebGLProgram | null = null;
    let inkProg: WebGLProgram | null = null;
    let compProg: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let freshInkTex: WebGLTexture | null = null;
    let waveFbos: [CheckedFboTarget | null, CheckedFboTarget | null] = [null, null];
    let inkFbos: [CheckedFboTarget | null, CheckedFboTarget | null] = [null, null];
    let waveIdx = 0;
    let inkIdx = 0;
    let allocWaveW = 0;
    let allocInkW = 0;
    let allocInkH = 0;
    let ctx2dFallback: CanvasRenderingContext2D | null = null;
    let contextLost = false;
    let uWave: {
      prevWave: WebGLUniformLocation | null;
      texel: WebGLUniformLocation | null;
      damping: WebGLUniformLocation | null;
      dropCount: WebGLUniformLocation | null;
      drops: WebGLUniformLocation | null;
    } | null = null;
    let uInk: {
      prevInk: WebGLUniformLocation | null;
      newInk: WebGLUniformLocation | null;
      waveTex: WebGLUniformLocation | null;
      waveTexel: WebGLUniformLocation | null;
      fade: WebGLUniformLocation | null;
    } | null = null;
    let uComp: {
      waveTex: WebGLUniformLocation | null;
      inkTex: WebGLUniformLocation | null;
      waveTexel: WebGLUniformLocation | null;
      glowScale: WebGLUniformLocation | null;
      high: WebGLUniformLocation | null;
      isLight: WebGLUniformLocation | null;
      isEco: WebGLUniformLocation | null;
      accent: WebGLUniformLocation | null;
      inkPrimary: WebGLUniformLocation | null;
    } | null = null;

    const deleteTarget = (t: CheckedFboTarget | null) => {
      if (!t || !gl || gl.isContextLost()) return;
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.tex);
    };

    const releaseFbos = () => {
      deleteTarget(waveFbos[0]);
      deleteTarget(waveFbos[1]);
      deleteTarget(inkFbos[0]);
      deleteTarget(inkFbos[1]);
      waveFbos = [null, null];
      inkFbos = [null, null];
      allocWaveW = 0;
      allocInkW = 0;
      allocInkH = 0;
    };

    const releaseGl = () => {
      releaseFbos();
      if (gl && !gl.isContextLost()) {
        if (freshInkTex) gl.deleteTexture(freshInkTex);
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        if (waveProg) gl.deleteProgram(waveProg);
        if (inkProg) gl.deleteProgram(inkProg);
        if (compProg) gl.deleteProgram(compProg);
      }
      freshInkTex = null;
      vbo = null;
      vao = null;
      waveProg = null;
      inkProg = null;
      compProg = null;
      uWave = null;
      uInk = null;
      uComp = null;
    };

    const clearFboTarget = (target: CheckedFboTarget, r: number, g: number, b: number, a: number) => {
      if (!gl) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.width, target.height);
      gl.clearColor(r, g, b, a);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    };

    const ensureFbos = (waveW: number, waveH: number, inkW: number, inkH: number): boolean => {
      if (!gl) return false;
      if (allocWaveW === waveW && allocInkW === inkW && allocInkH === inkH && waveFbos[0] && inkFbos[0]) {
        return true;
      }
      releaseFbos();
      const w0 = createCheckedFbo(gl, waveW, waveH, true);
      const w1 = createCheckedFbo(gl, waveW, waveH, true);
      // Cap ink FBO resolution to <= 960×540 (~4MB total for 2 RGBA8 buffers, well under 32MB limit)
      const cappedW = Math.min(960, Math.max(128, Math.floor(inkW)));
      const cappedH = Math.min(540, Math.max(72, Math.floor(inkH)));
      const i0 = createCheckedFbo(gl, cappedW, cappedH, false);
      const i1 = createCheckedFbo(gl, cappedW, cappedH, false);
      if (!w0 || !w1 || !i0 || !i1) {
        deleteTarget(w0);
        deleteTarget(w1);
        deleteTarget(i0);
        deleteTarget(i1);
        return false;
      }
      clearFboTarget(w0, 0.5, 0.5, 0, 1);
      clearFboTarget(w1, 0.5, 0.5, 0, 1);
      clearFboTarget(i0, 0, 0, 0, 0);
      clearFboTarget(i1, 0, 0, 0, 0);
      waveFbos = [w0, w1];
      inkFbos = [i0, i1];
      allocWaveW = waveW;
      allocInkW = inkW;
      allocInkH = inkH;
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
          waveProg = linkProgram(gl, POND_VERT_SRC, WAVE_STEP_FRAG_SRC);
          inkProg = linkProgram(gl, POND_VERT_SRC, INK_ADVECTION_FRAG_SRC);
          compProg = linkProgram(gl, POND_VERT_SRC, POND_COMPOSITE_FRAG_SRC);
          if (waveProg && inkProg && compProg) {
            vao = gl.createVertexArray();
            vbo = gl.createBuffer();
            freshInkTex = gl.createTexture();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            if (freshInkTex) {
              gl.bindTexture(gl.TEXTURE_2D, freshInkTex);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            }
            uWave = {
              prevWave: gl.getUniformLocation(waveProg, 'u_prevWave'),
              texel: gl.getUniformLocation(waveProg, 'u_texel'),
              damping: gl.getUniformLocation(waveProg, 'u_damping'),
              dropCount: gl.getUniformLocation(waveProg, 'u_dropCount'),
              drops: gl.getUniformLocation(waveProg, 'u_drops'),
            };
            uInk = {
              prevInk: gl.getUniformLocation(inkProg, 'u_prevInk'),
              newInk: gl.getUniformLocation(inkProg, 'u_newInk'),
              waveTex: gl.getUniformLocation(inkProg, 'u_waveTex'),
              waveTexel: gl.getUniformLocation(inkProg, 'u_waveTexel'),
              fade: gl.getUniformLocation(inkProg, 'u_fade'),
            };
            uComp = {
              waveTex: gl.getUniformLocation(compProg, 'u_waveTex'),
              inkTex: gl.getUniformLocation(compProg, 'u_inkTex'),
              waveTexel: gl.getUniformLocation(compProg, 'u_waveTexel'),
              glowScale: gl.getUniformLocation(compProg, 'u_glowScale'),
              high: gl.getUniformLocation(compProg, 'u_high'),
              isLight: gl.getUniformLocation(compProg, 'u_isLight'),
              isEco: gl.getUniformLocation(compProg, 'u_isEco'),
              accent: gl.getUniformLocation(compProg, 'u_accent'),
              inkPrimary: gl.getUniformLocation(compProg, 'u_inkPrimary'),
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
    const triggeredTokens = new Set<string>();
    const analyticRipples: PondRippleImpulse[] = [];
    let lastBassDropSec = -5;
    let lastHighDropSec = -5;
    const dropUniformBuf = new Float32Array(16); // up to 4 drops/frame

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

      const stems = forcedSec !== undefined ? null : p.sampleStemEnergies();
      const audio = audioFilter.update({
        timeSec: t,
        dtSec: dt,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        stems,
        deterministicSynthetic: forcedSec !== undefined || p.surface === 'video_export',
      });

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const inkFont = sampled.fontCss || CALLIGRAPHY_FONT;
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${sampled.timingRev}|${sampled.fontKey}`;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: audio.chorusEnergy });
        triggeredTokens.clear();
      }

      const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs, 260);
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      // Prepare poetic scattered calligraphic ink canvas + collect new raindrop impulses
      const targetInkW = Math.min(960, Math.max(320, Math.round(width)));
      const targetInkH = Math.min(540, Math.max(180, Math.round(height)));
      if (inkCanvas.width !== targetInkW || inkCanvas.height !== targetInkH) {
        inkCanvas.width = targetInkW;
        inkCanvas.height = targetInkH;
      }

      let dropCount = 0;
      const pushDrop = (u: number, v: number, radius: number, amp: number, wavelength: number) => {
        if (dropCount < 4) {
          dropUniformBuf[dropCount * 4] = u;
          dropUniformBuf[dropCount * 4 + 1] = v;
          dropUniformBuf[dropCount * 4 + 2] = radius;
          dropUniformBuf[dropCount * 4 + 3] = amp;
          dropCount += 1;
        }
        analyticRipples.push({ x: u, y: v, startSec: t, amp, wavelength });
        while (analyticRipples.length > 8) analyticRipples.shift();
      };

      const ictx = inkCanvas.getContext('2d');
      if (ictx) {
        ictx.clearRect(0, 0, targetInkW, targetInkH);
        const fsScale = p.fontScale ?? 1;
        const heroPx = Math.round(Math.min(108, Math.max(44, targetInkW * 0.088)) * fsScale);
        const subPx = Math.round(heroPx * 0.62);
        const count = Math.max(1, cachedTokens.length);
        const spanW = targetInkW * 0.68;
        const startX = targetInkW * 0.16;

        ictx.textAlign = 'center';
        ictx.textBaseline = 'middle';

        for (let i = 0; i < cachedTokens.length; i++) {
          const tk = cachedTokens[i];
          const st = tokenStates[i];
          if (!st || (!st.isActive && !st.isSung)) continue;

          const u = count === 1 ? 0.5 : 0.16 + (i / (count - 1)) * 0.68;
          const vWave = 0.5 + Math.sin(i * 1.65 + sampled.activeIdx * 0.9) * 0.12;
          const gx = startX + (count === 1 ? spanW * 0.5 : (i / (count - 1)) * spanW);
          const gy = targetInkH * vWave;

          // Inject exact glyph-center raindrop wave on syllable onset
          const trigKey = `${lineKey}:${tk.id}`;
          if (!triggeredTokens.has(trigKey)) {
            triggeredTokens.add(trigKey);
            pushDrop(u, 1 - vWave, 0.024, 0.85, 0.065);
          }

          // Noise-condensing ink emergence over 220ms easeOutCubic
          const emerge = Math.max(0, Math.min(1, st.sinceActivationMs / 220));
          const ease = 1 - Math.pow(1 - emerge, 3);
          const px = Math.round((tk.tier === 'hero' ? heroPx : subPx) * (0.92 + ease * 0.08));

          ictx.save();
          ictx.globalAlpha = ease;
          ictx.font = `${tk.tier === 'hero' ? 700 : 500} ${px}px ${inkFont}`;
          ictx.fillStyle = st.isActive ? ink.primary : hexToRgba(ink.primary, 0.88);
          ictx.fillText(tk.text, gx, gy);
          ictx.restore();
        }
      }

      // Bass -> wide edge rain ring; High -> delicate surface raindrops
      if (!reducedMotion && audio.bass > 0.62 && Math.abs(t - lastBassDropSec) > 0.65) {
        lastBassDropSec = t;
        const sideU = ((Math.floor(t * 10) % 2) === 0 ? 0.12 : 0.88);
        const sideV = 0.22 + ((t * 0.37) % 0.56);
        pushDrop(sideU, sideV, 0.042, 0.52, 0.1);
      }
      if (!reducedMotion && audio.high > 0.55 && Math.abs(t - lastHighDropSec) > 0.32) {
        lastHighDropSec = t;
        pushDrop(0.15 + ((t * 0.73) % 0.7), 0.18 + ((t * 0.51) % 0.64), 0.014, 0.36, 0.045);
      }

      const hasGl = Boolean(gl && waveProg && inkProg && compProg && uWave && uInk && uComp && vao && freshInkTex && !contextLost);
      const useGpuFbo = hasGl && p.qualityTier !== 'eco';

      const waveW = p.qualityTier === 'ultra' ? 256 : 160;
      const waveH = p.qualityTier === 'ultra' ? 144 : 90;

      if (useGpuFbo && ensureFbos(waveW, waveH, targetInkW, targetInkH)) {
        const g = gl!;
        const wRead = waveFbos[waveIdx]!;
        const wWrite = waveFbos[1 - waveIdx]!;
        const iRead = inkFbos[inkIdx]!;
        const iWrite = inkFbos[1 - inkIdx]!;

        g.bindVertexArray(vao);

        // Pass 1: Step 2D shallow-water wave equation
        g.bindFramebuffer(g.FRAMEBUFFER, wWrite.fbo);
        g.viewport(0, 0, wWrite.width, wWrite.height);
        g.useProgram(waveProg);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, wRead.tex);
        g.uniform1i(uWave!.prevWave, 0);
        g.uniform2f(uWave!.texel, 1 / wWrite.width, 1 / wWrite.height);
        g.uniform1f(uWave!.damping, reducedMotion ? 0.92 : 0.978);
        g.uniform1i(uWave!.dropCount, dropCount);
        g.uniform4fv(uWave!.drops, dropUniformBuf);
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
        waveIdx = 1 - waveIdx;

        // Upload fresh ink canvas (premultiplied alpha)
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, freshInkTex);
        g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, 1);
        g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, inkCanvas);

        // Pass 2: Persistent advected dissolving ink FBO (0.985/frame fade)
        g.bindFramebuffer(g.FRAMEBUFFER, iWrite.fbo);
        g.viewport(0, 0, iWrite.width, iWrite.height);
        g.useProgram(inkProg);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, iRead.tex);
        g.uniform1i(uInk!.prevInk, 0);
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, freshInkTex);
        g.uniform1i(uInk!.newInk, 1);
        g.activeTexture(g.TEXTURE2);
        g.bindTexture(g.TEXTURE_2D, wWrite.tex);
        g.uniform1i(uInk!.waveTex, 2);
        g.uniform2f(uInk!.waveTexel, 1 / wWrite.width, 1 / wWrite.height);
        g.uniform1f(uInk!.fade, Math.pow(0.965, dt * 60));
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
        inkIdx = 1 - inkIdx;

        // Pass 3: Refracted pond ink + Fresnel moonlight specular glints to screen
        const pal = resolveStagePaletteUniforms(p.palette, p.themeAccent, p.lightSurface);
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        g.viewport(0, 0, canvas.width, canvas.height);
        g.clearColor(0, 0, 0, 0);
        g.clear(g.COLOR_BUFFER_BIT);
        g.useProgram(compProg);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, wWrite.tex);
        g.uniform1i(uComp!.waveTex, 0);
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, iWrite.tex);
        g.uniform1i(uComp!.inkTex, 1);
        g.uniform2f(uComp!.waveTexel, 1 / wWrite.width, 1 / wWrite.height);
        g.uniform1f(uComp!.glowScale, p.glowScale ?? 1);
        g.uniform1f(uComp!.high, audio.high);
        g.uniform1f(uComp!.isLight, p.lightSurface ? 1.0 : 0.0);
        g.uniform1f(uComp!.isEco, 0.0);
        g.uniform3fv(uComp!.accent, pal.accent);
        g.uniform3fv(uComp!.inkPrimary, pal.inkPrimary);
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      } else {
        // Eco / analytic 8-wave fallback: draw concentric ripples directly onto inkCanvas, then blit via WebGL2 or Canvas2D
        if (ictx) {
          for (const r of analyticRipples) {
            const age = t - r.startSec;
            if (age < 0 || age > 3.2) continue;
            const surf = evaluateAnalyticPondField(r.x + 0.02, r.y, t, analyticRipples);
            const rad = age * Math.min(targetInkW, targetInkH) * 0.24;
            const alpha = Math.exp(-age * 1.2) * (0.28 + surf.fresnel * 0.45);
            ictx.strokeStyle = hexToRgba(ink.accent, alpha);
            ictx.lineWidth = 1.4;
            ictx.beginPath();
            ictx.arc(r.x * targetInkW, (1 - r.y) * targetInkH, rad, 0, Math.PI * 2);
            ictx.stroke();
          }
        }
        if (hasGl) {
          const g = gl!;
          g.bindVertexArray(vao);
          g.activeTexture(g.TEXTURE1);
          g.bindTexture(g.TEXTURE_2D, freshInkTex);
          g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, 1);
          g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
          g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, inkCanvas);
          g.bindFramebuffer(g.FRAMEBUFFER, null);
          g.viewport(0, 0, canvas.width, canvas.height);
          g.clearColor(0, 0, 0, 0);
          g.clear(g.COLOR_BUFFER_BIT);
          g.useProgram(compProg);
          g.uniform1i(uComp!.inkTex, 1);
          g.uniform1f(uComp!.isEco, 1.0);
          g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
        } else if (ctx2dFallback) {
          ctx2dFallback.save();
          ctx2dFallback.scale(dpr, dpr);
          ctx2dFallback.clearRect(0, 0, width, height);
          ctx2dFallback.drawImage(inkCanvas, 0, 0, width, height);
          ctx2dFallback.restore();
        }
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
      inkCanvas.width = 0;
      inkCanvas.height = 0;
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-raindrop-ink-pond"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
