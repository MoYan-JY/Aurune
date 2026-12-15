// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { parseHexRgb, hexToRgba } from '../../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from '../lyricLayerTypes';
import {
  AudioEnvelopeFilter,
  evaluateTokenStates,
  tokenizeSampledLyricState,
  type LyricToken,
} from '../../core';
import { evaluateBuoyantDrift } from '../phase3Kernels';

const CAUSTICS_VERT_SRC = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const CAUSTICS_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_lyricTex;
uniform vec2 u_res;
uniform float u_time;
uniform float u_subBass;
uniform float u_mid;
uniform float u_vocal;
uniform float u_octaves;
uniform float u_rayCount;
uniform float u_transparentBg;
uniform float u_lightSurface;
uniform float u_glowScale;
uniform vec3 u_accentRgb;
uniform vec3 u_inkRgb;

float computeCaustics(vec2 uv, float t, int steps) {
  vec2 p = mod(uv * 6.2831853, 6.2831853) - 250.0;
  vec2 i = p;
  float c = 1.0;
  float inten = 0.0055;
  for (int n = 0; n < 5; n++) {
    if (n >= steps) break;
    float tn = t * (1.0 - (3.2 / float(n + 1)));
    i = p + vec2(cos(tn - i.x) + sin(tn + i.y), sin(tn - i.y) + cos(tn + i.x));
    vec2 denom = vec2(sin(i.x + tn) / inten, cos(i.y + tn) / inten);
    c += 1.0 / max(0.08, length(p / max(abs(denom), vec2(0.0005))));
  }
  c /= float(max(1, steps));
  float raw = clamp(1.17 - pow(max(0.0, c), 1.4), 0.0, 1.0);
  return clamp(pow(raw, 4.2), 0.0, 1.0);
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(1.0, u_res.y);

  // Underwater gentle buoyancy wave UV refraction
  float waveAmp = (0.003 + u_subBass * 0.0045) * (0.4 + 0.6 * (1.0 - uv.y));
  vec2 refrUv = uv + vec2(
    sin(uv.y * 12.0 + u_time * 1.45) * waveAmp,
    cos(uv.x * 9.0 - u_time * 1.15) * waveAmp * 0.7
  );

  int octs = int(clamp(u_octaves, 1.0, 5.0));
  float caustics = computeCaustics(uv * vec2(aspect * 0.62, 0.72) + vec2(0.0, u_time * 0.03), u_time * (0.48 + u_subBass * 0.35), octs);

  // Top-down volumetric Tyndall light shafts
  float rays = 0.0;
  int rCount = int(clamp(u_rayCount, 0.0, 4.0));
  for (int k = 0; k < 4; k++) {
    if (k >= rCount) break;
    float fk = float(k);
    float beamCenter = 0.2 + fk * 0.21 + sin(u_time * (0.18 + fk * 0.04) + fk * 1.7) * 0.06;
    float slantX = uv.x - (1.0 - uv.y) * (0.12 - fk * 0.04);
    float d = (slantX - beamCenter) / (0.07 + (1.0 - uv.y) * 0.14);
    float shaft = exp(-(d * d) * 2.6) * smoothstep(0.05, 0.98, uv.y);
    rays += shaft * (0.35 + 0.25 * sin(u_time * 0.7 + fk * 2.1));
  }
  rays *= (0.55 + u_mid * 0.65);

  // Sample lyric + rising micro-bubble canvas (canvas Y flipped)
  vec4 tex = texture(u_lyricTex, vec2(clamp(refrUv.x, 0.0, 1.0), 1.0 - clamp(refrUv.y, 0.0, 1.0)));
  float glyphAlpha = tex.a;
  float activeMask = tex.b;

  // Caustic net projection onto glyph surface: lyric * (0.75 + 0.65 * caustics)
  float causticBoost = 0.75 + 0.65 * caustics + rays * 0.38;
  vec3 waterTint = mix(vec3(0.05, 0.24, 0.36), vec3(0.28, 0.68, 0.78), uv.y);
  vec3 causticCol = mix(vec3(0.45, 0.92, 0.96), u_accentRgb, 0.42);
  vec3 glyphCol = mix(u_inkRgb, causticCol, activeMask * 0.45) * causticBoost;
  glyphCol += causticCol * activeMask * (0.28 + u_vocal * 0.35) * u_glowScale;

  if (u_transparentBg > 0.5) {
    float auraAlpha = clamp(glyphAlpha + (caustics * 0.22 + rays * 0.18) * smoothstep(0.0, 0.4, glyphAlpha), 0.0, 1.0);
    vec3 col = mix(causticCol, glyphCol, clamp(glyphAlpha, 0.0, 1.0));
    outColor = vec4(col * auraAlpha, auraAlpha);
    return;
  }

  // Deep sea indigo -> turquoise ambient wash (semi-translucent so orthogonal background breathes through)
  float envAlpha = u_lightSurface > 0.5 ? 0.14 : 0.28;
  vec3 envRgb = mix(waterTint, causticCol, clamp(caustics * 0.42 + rays * 0.45, 0.0, 1.0));
  float totalAlpha = clamp(max(glyphAlpha, envAlpha + rays * 0.16 + caustics * 0.14), 0.0, 1.0);
  vec3 finalRgb = mix(envRgb, glyphCol, clamp(glyphAlpha, 0.0, 1.0));
  outColor = vec4(finalRgb * totalAlpha, totalAlpha);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

/**
 * lyric_underwater_caustics — Scheme 07「焦散潜影 · Underwater Caustics」
 * Single-pass WebGL2 procedural caustics (`ultra: 5 / balanced: 3 / eco: 1` octaves) +
 * top-down Tyndall shafts + weightless buoyant drift + caustic projection & rising micro-bubbles.
 */
export const UnderwaterCausticsLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const audioFilter = new AudioEnvelopeFilter();
    const offscreen = document.createElement('canvas');
    const offCtx = offscreen.getContext('2d');

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    });
    const ctx2dFallback = gl ? null : canvas.getContext('2d');

    let prog: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let lyricTex: WebGLTexture | null = null;

    interface UniformCache {
      lyricTex: WebGLUniformLocation | null;
      res: WebGLUniformLocation | null;
      time: WebGLUniformLocation | null;
      subBass: WebGLUniformLocation | null;
      mid: WebGLUniformLocation | null;
      vocal: WebGLUniformLocation | null;
      octaves: WebGLUniformLocation | null;
      rayCount: WebGLUniformLocation | null;
      transparentBg: WebGLUniformLocation | null;
      lightSurface: WebGLUniformLocation | null;
      glowScale: WebGLUniformLocation | null;
      accentRgb: WebGLUniformLocation | null;
      inkRgb: WebGLUniformLocation | null;
    }
    let uCache: UniformCache | null = null;

    const initGl = () => {
      if (!gl || gl.isContextLost()) return;
      prog = createProgram(gl, CAUSTICS_VERT_SRC, CAUSTICS_FRAG_SRC);
      if (!prog) return;
      vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);

      lyricTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, lyricTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);

      uCache = {
        lyricTex: gl.getUniformLocation(prog, 'u_lyricTex'),
        res: gl.getUniformLocation(prog, 'u_res'),
        time: gl.getUniformLocation(prog, 'u_time'),
        subBass: gl.getUniformLocation(prog, 'u_subBass'),
        mid: gl.getUniformLocation(prog, 'u_mid'),
        vocal: gl.getUniformLocation(prog, 'u_vocal'),
        octaves: gl.getUniformLocation(prog, 'u_octaves'),
        rayCount: gl.getUniformLocation(prog, 'u_rayCount'),
        transparentBg: gl.getUniformLocation(prog, 'u_transparentBg'),
        lightSurface: gl.getUniformLocation(prog, 'u_lightSurface'),
        glowScale: gl.getUniformLocation(prog, 'u_glowScale'),
        accentRgb: gl.getUniformLocation(prog, 'u_accentRgb'),
        inkRgb: gl.getUniformLocation(prog, 'u_inkRgb'),
      };
    };

    const releaseGl = () => {
      if (gl && !gl.isContextLost()) {
        if (lyricTex) gl.deleteTexture(lyricTex);
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        if (prog) gl.deleteProgram(prog);
      }
      lyricTex = null;
      vbo = null;
      vao = null;
      prog = null;
      uCache = null;
    };

    initGl();

    const onContextLost = (e: Event) => {
      e.preventDefault();
      releaseGl();
    };
    const onContextRestored = () => initGl();
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    let rafId = 0;
    let lastWallMs = performance.now();
    let lastSimSec = 0;
    let simSec = 0;
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];

    const renderFrame = (forcedSec?: number, exportFps = 60) => {
      const p = latestRef.current;
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, gl ? 'stage_3d' : 'typography');
      if (width < 4 || height < 4) return;

      const isExport = p.surface === 'video_export' || forcedSec !== undefined;
      const tSec = forcedSec ?? p.clock.getTimeSec();
      let dt: number;
      if (isExport) {
        dt = lastSimSec > 0 ? Math.max(0.001, Math.min(0.05, Math.abs(tSec - lastSimSec) || 1 / exportFps)) : 1 / exportFps;
        simSec = tSec;
      } else {
        const nowMs = performance.now();
        dt = Math.max(0.001, Math.min(0.05, (nowMs - lastWallMs) / 1000));
        lastWallMs = nowMs;
        if (p.clock.isPlaying()) { simSec += dt * Math.max(0.25, p.motion); }
      }
      lastSimSec = tSec;

      const reducedMotion = p.motion < 0.35;
      const env = audioFilter.update({
        dtSec: dt,
        timeSec: tSec,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        stems: p.sampleStemEnergies?.(),
        deterministicSynthetic: isExport,
      });

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${sampled.timingRev}|${sampled.fontKey}`;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: p.chorusEnergy });
      }

      const texCapW = width >= height ? 1600 : 1080;
      const texCapH = height > width ? 1600 : 960;
      const texW = Math.max(256, Math.min(texCapW, Math.round(width * Math.min(dpr, 2.0))));
      const texH = Math.max(144, Math.min(texCapH, Math.round(height * Math.min(dpr, 2.0))));
      if (offscreen.width !== texW || offscreen.height !== texH) {
        offscreen.width = texW;
        offscreen.height = texH;
      }

      if (offCtx) {
        offCtx.clearRect(0, 0, texW, texH);
        if (p.showLyrics && sampled.activeText.trim()) {
          const fsScale = Math.max(0.7, Math.min(1.8, p.fontScale || 1));
          const basePx = Math.round(Math.min(texW * 0.064, texH * 0.115) * fsScale);
          const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs);

          // Weightless gentle rise across the line duration
          const riseY = texH * (0.56 - sampled.lineProgress * 0.12);
          const items = tokenStates.length
            ? tokenStates
            : [
                {
                  token: {
                    id: 'fb',
                    text: sampled.activeText,
                    charStartIdx: 0,
                    startMs: sampled.effectiveMs,
                    endMs: sampled.effectiveMs + 2000,
                    durationMs: 2000,
                    tier: 'hero' as const,
                    weight: 1,
                    preferredDir: 'horizontal' as const,
                    chars: [],
                  },
                  isActive: true,
                  isSung: false,
                  progress: sampled.lineProgress,
                  anticipationProgress: 1,
                  sinceActivationMs: 0,
                },
              ];

          offCtx.textAlign = 'center';
          offCtx.textBaseline = 'middle';
          const measured = items.map((st, idx) => {
            const px = Math.round(basePx * (st.token.tier === 'hero' ? 1.18 : 0.94));
            offCtx.font = `400 ${px}px ${sampled.fontCss}`;
            const w = offCtx.measureText(st.token.text).width + px * 0.24;
            return { st, px, w, idx };
          });
          const totalW = measured.reduce((acc, m) => acc + m.w, 0);
          const fitScale = Math.min(1, (texW * 0.82) / Math.max(1, totalW));

          let cursorX = texW * 0.5 - (totalW * fitScale) * 0.5;
          for (const item of measured) {
            const drift = evaluateBuoyantDrift(simSec, item.idx + sampled.activeIdx * 3.1, reducedMotion);
            const cx = cursorX + item.w * fitScale * 0.5 + drift.offsetX;
            const cy = riseY + drift.offsetY;
            const alpha = item.st.isActive || item.st.isSung ? 0.98 : 0.56;
            const bChannel = item.st.isActive ? 255 : item.st.isSung ? 170 : 60;

            offCtx.save();
            offCtx.translate(cx, cy);
            offCtx.rotate(drift.tiltRad);
            offCtx.scale(fitScale, fitScale);
            offCtx.font = `400 ${item.px}px ${sampled.fontCss}`;
            offCtx.fillStyle = `rgba(255, 255, ${bChannel}, ${alpha})`;
            offCtx.fillText(item.st.token.text, 0, 0);
            offCtx.restore();

            // Deterministic rising micro-bubbles escaping from active word top
            if (item.st.isActive && p.qualityTier !== 'eco') {
              const bCount = p.qualityTier === 'ultra' ? 4 : 2;
              for (let b = 0; b < bCount; b++) {
                const phase = ((simSec * (0.65 + b * 0.17) + item.idx * 0.37 + b * 0.29) % 1 + 1) % 1;
                const bx = cx + Math.sin(phase * 6.28 + b * 2.1) * 14;
                const by = cy - item.px * 0.45 - phase * (texH * 0.22);
                const br = (2.2 + (b % 3) * 1.4) * (1 - phase * 0.35);
                offCtx.strokeStyle = `rgba(220, 250, 255, ${(1 - phase) * (0.55 + env.vocal * 0.35)})`;
                offCtx.lineWidth = 1.25;
                offCtx.beginPath();
                offCtx.arc(bx, by, br, 0, Math.PI * 2);
                offCtx.stroke();
              }
            }

            cursorX += item.w * fitScale;
          }

          // Dissolving previous line drifting near top water surface
          if (sampled.prevText) {
            offCtx.save();
            offCtx.font = `300 ${Math.max(18, Math.round(basePx * 0.48))}px ${sampled.fontCss}`;
            offCtx.fillStyle = 'rgba(210, 240, 255, 0.22)';
            offCtx.fillText(sampled.prevText, texW * 0.5, texH * 0.24 - sampled.lineProgress * 28, texW * 0.72);
            offCtx.restore();
          }

          if (sampled.translation) {
            offCtx.save();
            offCtx.font = `400 ${Math.max(16, Math.round(basePx * 0.34))}px ${sampled.fontCss}`;
            offCtx.fillStyle = 'rgba(230, 248, 255, 0.78)';
            offCtx.fillText(sampled.translation, texW * 0.5, riseY + basePx * 1.05, texW * 0.78);
            offCtx.restore();
          }
        }
      }

      if (gl && prog && vao && lyricTex && uCache && !gl.isContextLost()) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(prog);
        gl.bindVertexArray(vao);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, lyricTex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, offscreen);

        const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
        const [ir, ig, ib] = parseHexRgb(ink.primary);
        const [ar, ag, ab] = parseHexRgb(ink.accent);
        const octaves = p.qualityTier === 'ultra' ? 5 : p.qualityTier === 'balanced' ? 3 : 1;
        const rayCount = p.qualityTier === 'ultra' ? 4 : p.qualityTier === 'balanced' ? 2 : 0;

        gl.uniform1i(uCache.lyricTex, 0);
        gl.uniform2f(uCache.res, canvas.width, canvas.height);
        gl.uniform1f(uCache.time, simSec);
        gl.uniform1f(uCache.subBass, env.subBass);
        gl.uniform1f(uCache.mid, env.mid);
        gl.uniform1f(uCache.vocal, env.vocal);
        gl.uniform1f(uCache.octaves, octaves);
        gl.uniform1f(uCache.rayCount, rayCount);
        gl.uniform1f(uCache.transparentBg, p.transparentBg ? 1 : 0);
        gl.uniform1f(uCache.lightSurface, p.lightSurface ? 1 : 0);
        gl.uniform1f(uCache.glowScale, p.glowScale ?? 1);
        gl.uniform3f(uCache.accentRgb, ar / 255, ag / 255, ab / 255);
        gl.uniform3f(uCache.inkRgb, ir / 255, ig / 255, ib / 255);

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
      } else if (ctx2dFallback) {
        ctx2dFallback.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx2dFallback.clearRect(0, 0, width, height);
        const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
        ctx2dFallback.fillStyle = hexToRgba(ink.primary, 0.94);
        ctx2dFallback.font = `400 ${Math.round(Math.min(72, width * 0.06))}px ${sampled.fontCss}`;
        ctx2dFallback.textAlign = 'center';
        ctx2dFallback.textBaseline = 'middle';
        if (p.showLyrics && sampled.activeText) {
          ctx2dFallback.fillText(sampled.activeText, width * 0.5, height * 0.52, width * 0.84);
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
      const detail = (ev as CustomEvent<{ clockMs?: number; fps?: number }>).detail;
      renderFrame((detail?.clockMs ?? 0) / 1000, detail?.fps || 60);
    };

    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    renderFrame();
    if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      releaseGl();
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-underwater-caustics"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
