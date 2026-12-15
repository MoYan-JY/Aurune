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
  buildFrostNoisePixels,
  createCheckedFbo,
  stepFrostRefreezeMask,
  type CheckedFboTarget,
} from '../phase2Kernels';

const FROST_FONT = '"Noto Serif SC", "Songti SC", "KaiTi", serif';

const FROST_VERT_SRC = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

/**
 * Pass 1: Persistent Thermal Melt & Dendritic Refreeze Mask FBO.
 * Monotonically refreezes old strokes via u_refreezeFactor (~0.994/frame at 60Hz)
 * while active vocal heat melts dendritic crystal branches open.
 */
const FROST_MASK_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_prevMask;
uniform sampler2D u_heatTex;
uniform sampler2D u_frostNoise;
uniform float u_refreeze;
uniform float u_vocalBoost;

void main() {
  float prev = texture(u_prevMask, v_uv).r;
  float heat = texture(u_heatTex, v_uv).a;
  float branch = texture(u_frostNoise, v_uv * 2.4).r;

  // Dendritic branches refreeze faster along outer crystal tips
  float localDecay = mix(u_refreeze * 0.992, u_refreeze, branch);
  float decayed = prev * localDecay;

  float melt = clamp(heat * (1.05 + u_vocalBoost * 0.45), 0.0, 1.0);
  float nextMask = max(decayed, melt);
  outColor = vec4(nextMask, heat, 0.0, 1.0);
}`;

/**
 * Pass 2: Dual-Layer Meniscus Frost Optics Composite (`alpha: true`):
 * - Beer-Lambert dark wet absorption rim on back-lit stroke edge
 * - Specular meniscus bright highlight on lit stroke edge
 * - Refracted aurora/street warmth visible cleanly inside melted strokes
 * - High-frequency diamond glitter sparkles along crystal ridges
 */
const FROST_COMP_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_maskTex;
uniform sampler2D u_frostNoise;
uniform vec2 u_texel;
uniform float u_time;
uniform float u_high;
uniform float u_chorus;
uniform float u_glowScale;
uniform float u_isLight;
uniform float u_isEco;
uniform vec3 u_accent;
uniform vec3 u_inkPrimary;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

void main() {
  if (u_isEco > 0.5) {
    vec4 direct = texture(u_maskTex, v_uv);
    float fnA = texture(u_frostNoise, v_uv * 2.4).r;
    float a = clamp(direct.a * (0.78 + fnA * 0.22), 0.0, 1.0);
    outColor = vec4(u_inkPrimary * a, a);
    return;
  }
  vec2 maskInfo = texture(u_maskTex, v_uv).rg;
  float melt = maskInfo.r;
  float liveHeat = maskInfo.g;
  vec4 fn = texture(u_frostNoise, v_uv * 2.4);

  // Melt gradient for dual-layer meniscus optics (dark Beer-Lambert rim + lit specular meniscus)
  float mL = texture(u_maskTex, v_uv - vec2(u_texel.x, 0.0)).r;
  float mR = texture(u_maskTex, v_uv + vec2(u_texel.x, 0.0)).r;
  float mB = texture(u_maskTex, v_uv - vec2(0.0, u_texel.y)).r;
  float mT = texture(u_maskTex, v_uv + vec2(0.0, u_texel.y)).r;
  vec2 grad = vec2(mR - mL, mT - mB);
  float gLen = length(grad);
  vec2 gDir = gLen > 0.0005 ? grad / gLen : vec2(0.0);

  vec2 lightDir = normalize(vec2(0.65, 0.76));
  float rimDelta = (melt - 0.44) / 0.22;
  float rimBand = exp(-(rimDelta * rimDelta));
  float ndl = dot(gDir, lightDir);

  // Beer-Lambert dark rim on shadowed side + bright Fresnel meniscus on lit side
  float darkRim = rimBand * clamp(-ndl * 0.85 + 0.18, 0.0, 1.0) * smoothstep(0.01, 0.12, gLen);
  float specMeniscus = rimBand * pow(max(0.0, ndl), 1.6) * smoothstep(0.01, 0.1, gLen);

  // Refracted winter aurora / warm window glow visible through melted crystal glyphs
  vec2 crystalNormal = (fn.gb - 0.5) * 2.0;
  float auroraWave = 0.5 + 0.5 * sin(v_uv.x * 5.0 + v_uv.y * 2.4 + u_time * 0.65 + crystalNormal.x * 1.6);
  vec3 auroraCol = mix(vec3(0.72, 0.91, 1.0), u_accent, 0.38 + u_chorus * 0.42 * auroraWave);

  // Frosted crystal edge halo surrounding melted glyph strokes
  float frostCrystal = fn.a * smoothstep(0.04, 0.45, melt + 0.14 * fn.r) * (1.0 - smoothstep(0.55, 0.92, melt));

  // Diamond crystal glitter sparkles modulated by high audio frequency
  vec2 sparkCell = floor(v_uv * vec2(140.0, 80.0));
  float sparkSeed = hash21(sparkCell);
  float twinkle = pow(0.5 + 0.5 * sin(u_time * 7.5 + sparkSeed * 62.8), 10.0);
  float glitter = step(0.92, sparkSeed) * twinkle * (0.25 + u_high * 0.95) * (frostCrystal + rimBand * 0.7);

  // Compose crisp melted stroke body + ice-crystal rim + Beer-Lambert dark edge + meniscus specular
  vec3 glyphCore = mix(u_inkPrimary, auroraCol, 0.35 + liveHeat * 0.35);
  vec3 col = glyphCore * smoothstep(0.24, 0.86, melt);
  col = mix(col, vec3(0.05, 0.10, 0.18), darkRim * (u_isLight > 0.5 ? 0.52 : 0.72));
  col += vec3(0.86, 0.95, 1.0) * (frostCrystal * 0.32 + specMeniscus * 0.85 * u_glowScale);
  col += vec3(1.0) * glitter * u_glowScale;

  float finalAlpha = clamp(
    max(smoothstep(0.16, 0.72, melt), max(frostCrystal * 0.45, max(darkRim * 0.55, specMeniscus * 0.75 + glitter))),
    0.0,
    1.0
  );

  // Premultiplied alpha output
  outColor = vec4(clamp(col, 0.0, 1.0) * finalAlpha, finalAlpha);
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
 * lyric_frost_etch — Aurune 方案 06「冰霜刻痕 · Frost Etch」
 * Procedural dendritic winter crystal noise + persistent thermal-melt / slow-refreeze FBO (0.994/frame) +
 * dual-layer meniscus optics (Beer-Lambert wet dark rim + specular highlight) + diamond glitter sparkles.
 */
export const FrostEtchLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const heatCanvas = document.createElement('canvas');
    const audioFilter = new AudioEnvelopeFilter();

    let gl: WebGL2RenderingContext | null = null;
    let maskProg: WebGLProgram | null = null;
    let compProg: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let heatTex: WebGLTexture | null = null;
    let frostNoiseTex: WebGLTexture | null = null;
    let maskFbos: [CheckedFboTarget | null, CheckedFboTarget | null] = [null, null];
    let maskIdx = 0;
    let allocW = 0;
    let allocH = 0;
    let ctx2dFallback: CanvasRenderingContext2D | null = null;
    let contextLost = false;
    let uMask: {
      prevMask: WebGLUniformLocation | null;
      heatTex: WebGLUniformLocation | null;
      frostNoise: WebGLUniformLocation | null;
      refreeze: WebGLUniformLocation | null;
      vocalBoost: WebGLUniformLocation | null;
    } | null = null;
    let uComp: {
      maskTex: WebGLUniformLocation | null;
      frostNoise: WebGLUniformLocation | null;
      texel: WebGLUniformLocation | null;
      time: WebGLUniformLocation | null;
      high: WebGLUniformLocation | null;
      chorus: WebGLUniformLocation | null;
      glowScale: WebGLUniformLocation | null;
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
      deleteTarget(maskFbos[0]);
      deleteTarget(maskFbos[1]);
      maskFbos = [null, null];
      allocW = 0;
      allocH = 0;
    };

    const releaseGl = () => {
      releaseFbos();
      if (gl && !gl.isContextLost()) {
        if (heatTex) gl.deleteTexture(heatTex);
        if (frostNoiseTex) gl.deleteTexture(frostNoiseTex);
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        if (maskProg) gl.deleteProgram(maskProg);
        if (compProg) gl.deleteProgram(compProg);
      }
      heatTex = null;
      frostNoiseTex = null;
      vbo = null;
      vao = null;
      maskProg = null;
      compProg = null;
      uMask = null;
      uComp = null;
    };

    const ensureMaskFbos = (w: number, h: number): boolean => {
      if (!gl) return false;
      const cw = Math.min(640, Math.max(160, Math.floor(w)));
      const ch = Math.min(360, Math.max(90, Math.floor(h)));
      if (allocW === cw && allocH === ch && maskFbos[0] && maskFbos[1]) return true;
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
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      maskFbos = [f0, f1];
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
          maskProg = linkProgram(gl, FROST_VERT_SRC, FROST_MASK_FRAG_SRC);
          compProg = linkProgram(gl, FROST_VERT_SRC, FROST_COMP_FRAG_SRC);
          if (maskProg && compProg) {
            vao = gl.createVertexArray();
            vbo = gl.createBuffer();
            heatTex = gl.createTexture();
            frostNoiseTex = gl.createTexture();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

            if (heatTex) {
              gl.bindTexture(gl.TEXTURE_2D, heatTex);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            }
            if (frostNoiseTex) {
              const pixels = buildFrostNoisePixels(128, 60612);
              gl.bindTexture(gl.TEXTURE_2D, frostNoiseTex);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            }
            uMask = {
              prevMask: gl.getUniformLocation(maskProg, 'u_prevMask'),
              heatTex: gl.getUniformLocation(maskProg, 'u_heatTex'),
              frostNoise: gl.getUniformLocation(maskProg, 'u_frostNoise'),
              refreeze: gl.getUniformLocation(maskProg, 'u_refreeze'),
              vocalBoost: gl.getUniformLocation(maskProg, 'u_vocalBoost'),
            };
            uComp = {
              maskTex: gl.getUniformLocation(compProg, 'u_maskTex'),
              frostNoise: gl.getUniformLocation(compProg, 'u_frostNoise'),
              texel: gl.getUniformLocation(compProg, 'u_texel'),
              time: gl.getUniformLocation(compProg, 'u_time'),
              high: gl.getUniformLocation(compProg, 'u_high'),
              chorus: gl.getUniformLocation(compProg, 'u_chorus'),
              glowScale: gl.getUniformLocation(compProg, 'u_glowScale'),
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
    let frostPhase = 0;
    let lastTs = performance.now();
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let lastFoleySec = -5;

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

      if (forcedSec !== undefined) {
        frostPhase = forcedSec * motionFactor;
      } else {
        frostPhase += dt * motionFactor;
      }

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const frostFont = sampled.fontCss || FROST_FONT;
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${sampled.timingRev}|${sampled.fontKey}`;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: audio.chorusEnergy });
        if (!reducedMotion && forcedSec === undefined && Math.abs(t - lastFoleySec) > 1.2) {
          lastFoleySec = t;
          p.onFoley?.('fog_wipe');
        }
      }

      const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs, 260);
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      const hw = Math.min(640, Math.max(320, Math.round(width * 0.5)));
      const hh = Math.min(360, Math.max(180, Math.round(height * 0.5)));
      if (heatCanvas.width !== hw || heatCanvas.height !== hh) {
        heatCanvas.width = hw;
        heatCanvas.height = hh;
      }

      const hctx = heatCanvas.getContext('2d');
      if (hctx) {
        hctx.clearRect(0, 0, hw, hh);
        const fsScale = p.fontScale ?? 1;
        const heroPx = Math.round(Math.min(72, Math.max(28, hw * 0.095)) * fsScale);
        const subPx = Math.round(heroPx * 0.58);

        hctx.textAlign = 'center';
        hctx.textBaseline = 'middle';

        const measured = cachedTokens.map((tk, idx) => {
          const px = tk.tier === 'hero' ? heroPx : subPx;
          hctx.font = `700 ${px}px ${frostFont}`;
          const tw = hctx.measureText(tk.text).width + px * 0.14;
          return { tk, st: tokenStates[idx], px, tw };
        });

        const totalW = measured.reduce((a, m) => a + m.tw, 0);
        const fit = totalW > hw * 0.84 ? (hw * 0.84) / totalW : 1;
        let cursorX = hw * 0.5 - totalW * 0.5 * fit;
        const cy = hh * 0.5;

        for (const item of measured) {
          const drawW = item.tw * fit;
          const cx = cursorX + drawW * 0.5;
          const px = Math.round(item.px * fit);
          const isLit = Boolean(item.st?.isActive || item.st?.isSung);

          if (isLit) {
            hctx.save();
            // Progressive stroke wipe along active token (thermal thaw)
            const sweep = item.st?.isActive ? Math.max(0.25, item.st.progress) : 1.0;
            hctx.beginPath();
            hctx.rect(cursorX - 6, cy - px, drawW * sweep + 12, px * 2);
            hctx.clip();
            hctx.font = `700 ${px}px ${frostFont}`;
            hctx.fillStyle = ink.primary;
            hctx.fillText(item.tk.text, cx, cy);
            hctx.restore();
          }
          cursorX += drawW;
        }
      }

      const hasGl = Boolean(gl && maskProg && compProg && uMask && uComp && vao && heatTex && frostNoiseTex && !contextLost);
      const useGpuFbo = hasGl && p.qualityTier !== 'eco';
      const pal = resolveStagePaletteUniforms(p.palette, p.themeAccent, p.lightSurface);

      if (useGpuFbo && ensureMaskFbos(hw, hh)) {
        const g = gl!;
        const readFbo = maskFbos[maskIdx]!;
        const writeFbo = maskFbos[1 - maskIdx]!;

        g.bindVertexArray(vao);
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, heatTex);
        g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, 1);
        g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, heatCanvas);

        // Pass 1: Update persistent thermal-melt / slow-refreeze Mask FBO
        const refreeze = stepFrostRefreezeMask(1.0, dt, 0.994);
        g.bindFramebuffer(g.FRAMEBUFFER, writeFbo.fbo);
        g.viewport(0, 0, writeFbo.width, writeFbo.height);
        g.useProgram(maskProg);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, readFbo.tex);
        g.uniform1i(uMask!.prevMask, 0);
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, heatTex);
        g.uniform1i(uMask!.heatTex, 1);
        g.activeTexture(g.TEXTURE2);
        g.bindTexture(g.TEXTURE_2D, frostNoiseTex);
        g.uniform1i(uMask!.frostNoise, 2);
        g.uniform1f(uMask!.refreeze, refreeze);
        g.uniform1f(uMask!.vocalBoost, audio.vocal);
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
        maskIdx = 1 - maskIdx;

        // Pass 2: Dual-layer meniscus frost optical composite to screen
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        g.viewport(0, 0, canvas.width, canvas.height);
        g.clearColor(0, 0, 0, 0);
        g.clear(g.COLOR_BUFFER_BIT);
        g.useProgram(compProg);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, writeFbo.tex);
        g.uniform1i(uComp!.maskTex, 0);
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, frostNoiseTex);
        g.uniform1i(uComp!.frostNoise, 1);
        g.uniform2f(uComp!.texel, 1 / writeFbo.width, 1 / writeFbo.height);
        g.uniform1f(uComp!.time, frostPhase);
        g.uniform1f(uComp!.high, audio.high);
        g.uniform1f(uComp!.chorus, audio.chorusEnergy);
        g.uniform1f(uComp!.glowScale, p.glowScale ?? 1);
        g.uniform1f(uComp!.isLight, p.lightSurface ? 1.0 : 0.0);
        g.uniform1f(uComp!.isEco, 0.0);
        g.uniform3fv(uComp!.accent, pal.accent);
        g.uniform3fv(uComp!.inkPrimary, pal.inkPrimary);
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      } else if (hasGl) {
        // Eco zero-FBO single-pass frost dissolve on active WebGL2 context (avoids blank screen on live tier switch!)
        const g = gl!;
        g.bindVertexArray(vao);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, heatTex);
        g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, 1);
        g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, heatCanvas);
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        g.viewport(0, 0, canvas.width, canvas.height);
        g.clearColor(0, 0, 0, 0);
        g.clear(g.COLOR_BUFFER_BIT);
        g.useProgram(compProg);
        g.uniform1i(uComp!.maskTex, 0);
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, frostNoiseTex);
        g.uniform1i(uComp!.frostNoise, 1);
        g.uniform1f(uComp!.isEco, 1.0);
        g.uniform3fv(uComp!.inkPrimary, pal.inkPrimary);
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2dFallback) {
        ctx2dFallback.save();
        ctx2dFallback.scale(dpr, dpr);
        ctx2dFallback.clearRect(0, 0, width, height);
        ctx2dFallback.globalAlpha = 0.92;
        ctx2dFallback.drawImage(heatCanvas, 0, 0, width, height);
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
      heatCanvas.width = 0;
      heatCanvas.height = 0;
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-frost-etch"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
