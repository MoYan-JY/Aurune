// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { hexToRgba } from '../../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from '../lyricLayerTypes';
import {
  AudioEnvelopeFilter,
  evaluateTokenStates,
  tokenizeSampledLyricState,
  type LyricToken,
} from '../../core';
import {
  evaluateHurterDriffieldCurve,
  evaluateSolarizationFlash,
  formatFilmEdgeCode,
} from '../phase3Kernels';

const DARKROOM_VERT_SRC = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const DARKROOM_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_lyricTex;
uniform vec2 u_res;
uniform float u_time;
uniform float u_devProgress;
uniform float u_vocal;
uniform float u_bass;
uniform float u_chorus;
uniform float u_solarFlash;
uniform float u_grainStep;
uniform float u_transparentBg;
uniform float u_lightSurface;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int k = 0; k < 4; k++) {
    v += a * vnoise(p);
    p *= 2.04;
    a *= 0.5;
  }
  return v;
}

float hdCurve(float x) {
  float g = 5.4;
  float s0 = 1.0 / (1.0 + exp(g * 0.48));
  float s1 = 1.0 / (1.0 + exp(-g * 0.52));
  float raw = 1.0 / (1.0 + exp(-g * (clamp(x, 0.0, 1.0) - 0.48)));
  return clamp((raw - s0) / max(0.0001, s1 - s0), 0.0, 1.0);
}

void main() {
  vec2 uv = v_uv;
  vec2 paperMin = vec2(0.11, 0.16);
  vec2 paperMax = vec2(0.89, 0.84);
  bool inPaper = uv.x >= paperMin.x && uv.x <= paperMax.x && uv.y >= paperMin.y && uv.y <= paperMax.y;
  bool inBorder =
    uv.x >= paperMin.x - 0.014 && uv.x <= paperMax.x + 0.014 &&
    uv.y >= paperMin.y - 0.02 && uv.y <= paperMax.y + 0.02;

  // 35mm film sprocket holes along top & bottom margins
  float sprocketMask = 0.0;
  if (uv.y < 0.095 || uv.y > 0.905) {
    float cell = fract(uv.x * 16.0);
    float bandY = uv.y < 0.5 ? smoothstep(0.025, 0.032, uv.y) * (1.0 - smoothstep(0.068, 0.075, uv.y))
                             : smoothstep(0.925, 0.932, uv.y) * (1.0 - smoothstep(0.968, 0.975, uv.y));
    float holeX = smoothstep(0.24, 0.28, cell) * (1.0 - smoothstep(0.72, 0.76, cell));
    sprocketMask = bandY * holeX;
  }

  // Chemical developer wave front modulated by organic FBM
  float chemNoise = fbm(uv * 5.2 + vec2(u_time * 0.16, -u_time * 0.11));
  float waveFront = clamp((u_devProgress * 1.25 + 0.12 - uv.x * 0.72) + (chemNoise - 0.5) * 0.36 + u_vocal * 0.14, 0.0, 1.0);
  float devDensity = hdCurve(waveFront);

  // Sample lyric + 35mm edge code offscreen canvas (paper glyphs carry G=1, edge code carries B=1,G=0)
  vec4 tex = texture(u_lyricTex, vec2(uv.x, 1.0 - uv.y));
  float glyphAlpha = tex.a * step(0.5, tex.g) * (0.18 + 0.82 * devDensity);
  float edgeCodeMask = tex.b * tex.a * step(0.5, 1.0 - tex.g);

  // Rocking tray specular liquid reflection band driven by bass
  float tilt = 0.28 + sin(u_time * 0.85) * (0.08 + u_bass * 0.12);
  float bandDist = (uv.y - 0.5) * cos(tilt) - (uv.x - 0.5) * sin(tilt) - sin(u_time * 0.6) * 0.18;
  float liquidSheen = exp(-(bandDist * bandDist) * 32.0) * (0.16 + u_bass * 0.14);

  // Fine silver halide film grain
  float grainTime = floor(u_time * u_grainStep);
  float grain = (hash21(floor(uv * u_res * 0.5) + grainTime * 17.3) - 0.5) * 0.08;

  // Safelight amber/red smoothly lifting to rich silver-gelatin B&W on chorus
  float bwMix = smoothstep(0.45, 0.85, u_chorus);
  if (u_lightSurface > 0.5) bwMix = max(bwMix, 0.75);
  vec3 safelightPaper = vec3(0.42, 0.11, 0.08);
  vec3 silverPaper = vec3(0.91, 0.89, 0.84);
  vec3 paperCol = mix(safelightPaper, silverPaper, bwMix * (0.35 + 0.65 * devDensity));

  vec3 safelightInk = vec3(1.0, 0.78, 0.62);
  vec3 silverInk = vec3(0.08, 0.08, 0.09);
  vec3 glyphCol = mix(safelightInk, silverInk, bwMix);

  // Sabattier solarization edge flash on chorus heavy beat (disabled in reducedMotion)
  float edgeEnergy = abs(dFdx(glyphAlpha)) + abs(dFdy(glyphAlpha));
  float solarRim = clamp(edgeEnergy * 18.0, 0.0, 1.0) * u_solarFlash;

  if (u_transparentBg > 0.5) {
    float alpha = clamp(max(glyphAlpha, edgeCodeMask * 0.85 + solarRim), 0.0, 1.0);
    vec3 col = mix(glyphCol, vec3(1.0, 0.42, 0.22), edgeCodeMask);
    col = mix(col, 1.0 - col, solarRim * 0.85) + vec3(grain);
    outColor = vec4(col * alpha, alpha);
    return;
  }

  vec3 trayCol = mix(vec3(0.08, 0.025, 0.02), vec3(0.11, 0.11, 0.12), bwMix);
  vec3 col = trayCol;
  float outA = 0.38;

  if (inBorder && !inPaper) {
    col = mix(vec3(0.62, 0.24, 0.18), vec3(0.96, 0.95, 0.92), bwMix);
    outA = 0.88;
  } else if (inPaper) {
    col = mix(paperCol, glyphCol, clamp(glyphAlpha, 0.0, 1.0));
    col += vec3(1.0, 0.68, 0.48) * liquidSheen * (1.0 - bwMix * 0.45);
    col = mix(col, 1.0 - col, solarRim * 0.85);
    outA = 0.92;
  } else if (edgeCodeMask > 0.05) {
    col = vec3(1.0, 0.44, 0.18);
    outA = clamp(0.4 + edgeCodeMask * 0.55, 0.0, 1.0);
  }

  if (sprocketMask > 0.1) {
    col *= (1.0 - sprocketMask * 0.65);
    outA = max(outA, 0.55);
  }

  col = clamp(col + vec3(grain), 0.0, 1.0);
  outColor = vec4(col * outA, outA);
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
 * lyric_darkroom_silver — Scheme 09「暗房显影 · Darkroom Silver」
 * Single-pass WebGL2 analog safelight darkroom developer tray with FBM chemical wave front,
 * Hurter-Driffield S-curve silver halide emergence, 35mm sprockets & edge code, rocking tray
 * specular liquid sheen, and 120ms Sabattier chorus solarization edge flash.
 */
export const DarkroomSilverLayer: React.FC<LyricLayerProps> = (props) => {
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
      devProgress: WebGLUniformLocation | null;
      vocal: WebGLUniformLocation | null;
      bass: WebGLUniformLocation | null;
      chorus: WebGLUniformLocation | null;
      solarFlash: WebGLUniformLocation | null;
      grainStep: WebGLUniformLocation | null;
      transparentBg: WebGLUniformLocation | null;
      lightSurface: WebGLUniformLocation | null;
    }
    let uCache: UniformCache | null = null;

    const initGl = () => {
      if (!gl || gl.isContextLost()) return;
      prog = createProgram(gl, DARKROOM_VERT_SRC, DARKROOM_FRAG_SRC);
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
        devProgress: gl.getUniformLocation(prog, 'u_devProgress'),
        vocal: gl.getUniformLocation(prog, 'u_vocal'),
        bass: gl.getUniformLocation(prog, 'u_bass'),
        chorus: gl.getUniformLocation(prog, 'u_chorus'),
        solarFlash: gl.getUniformLocation(prog, 'u_solarFlash'),
        grainStep: gl.getUniformLocation(prog, 'u_grainStep'),
        transparentBg: gl.getUniformLocation(prog, 'u_transparentBg'),
        lightSurface: gl.getUniformLocation(prog, 'u_lightSurface'),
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
    let lastBeatSec = -10;
    let prevBeatImpulse = 0;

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

      if (env.beatImpulse > 0.72 && prevBeatImpulse <= 0.72) {
        lastBeatSec = simSec;
      }
      prevBeatImpulse = env.beatImpulse;
      const solarFlash = evaluateSolarizationFlash(
        isExport ? env.beatPhase * (60 / Math.max(60, p.bpm || 112)) : Math.max(0, simSec - lastBeatSec),
        p.chorusEnergy,
        reducedMotion
      );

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
        const fsScale = Math.max(0.7, Math.min(1.8, p.fontScale || 1));
        const basePx = Math.round(Math.min(texW * 0.068, texH * 0.12) * fsScale);

        if (p.showLyrics && sampled.activeText.trim()) {
          const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs);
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

          offCtx.save();
          offCtx.textAlign = 'left';
          offCtx.textBaseline = 'middle';
          const measured = items.map((st) => {
            const px = Math.round(basePx * (st.token.tier === 'hero' ? 1.18 : 0.92));
            offCtx.font = `700 ${px}px ${sampled.fontCss}`;
            const w = offCtx.measureText(st.token.text).width + px * 0.08;
            return { st, px, w };
          });
          const totalW = measured.reduce((a, b) => a + b.w, 0);
          const fitScale = Math.min(1, (texW * 0.68) / Math.max(1, totalW));

          offCtx.translate(texW * 0.5, texH * 0.49);
          offCtx.scale(fitScale, fitScale);
          let cursorX = -totalW * 0.5;
          for (const m of measured) {
            const exposure = m.st.isSung ? 1 : m.st.isActive ? 0.35 + m.st.progress * 0.65 : 0.22;
            const alpha = evaluateHurterDriffieldCurve(exposure);
            offCtx.font = `700 ${m.px}px ${sampled.fontCss}`;
            offCtx.fillStyle = `rgba(255, 255, 0, ${Math.max(0.14, alpha)})`;
            offCtx.fillText(m.st.token.text, cursorX, 0);
            cursorX += m.w;
          }
          offCtx.restore();

          if (sampled.translation) {
            offCtx.save();
            offCtx.font = `500 ${Math.max(15, Math.round(basePx * 0.32))}px ${sampled.fontCss}`;
            offCtx.textAlign = 'center';
            offCtx.textBaseline = 'middle';
            offCtx.fillStyle = 'rgba(255, 255, 0, 0.72)';
            offCtx.fillText(sampled.translation, texW * 0.5, texH * 0.68, texW * 0.68);
            offCtx.restore();
          }
        }

        // 35mm Orange Film Edge Code (encoded in B=255, G=0 so shader colors it authentic orange-amber)
        const edgeCode = formatFilmEdgeCode(Math.max(0, sampled.activeIdx), tSec);
        offCtx.save();
        offCtx.font = `700 ${Math.max(13, Math.round(texH * 0.024))}px "JetBrains Mono", monospace`;
        offCtx.textAlign = 'left';
        offCtx.textBaseline = 'middle';
        offCtx.fillStyle = 'rgba(255, 0, 255, 0.92)';
        offCtx.fillText(edgeCode, texW * 0.12, texH * 0.125);
        offCtx.textAlign = 'right';
        offCtx.fillText(sampled.trackTitle.slice(0, 24), texW * 0.88, texH * 0.875);
        offCtx.restore();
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

        gl.uniform1i(uCache.lyricTex, 0);
        gl.uniform2f(uCache.res, canvas.width, canvas.height);
        gl.uniform1f(uCache.time, simSec);
        gl.uniform1f(uCache.devProgress, Math.min(1, 0.18 + sampled.lineProgress * 0.92));
        gl.uniform1f(uCache.vocal, env.vocal);
        gl.uniform1f(uCache.bass, env.bass);
        gl.uniform1f(uCache.chorus, p.chorusEnergy);
        gl.uniform1f(uCache.solarFlash, solarFlash);
        gl.uniform1f(uCache.grainStep, p.qualityTier === 'eco' ? 12 : 24);
        gl.uniform1f(uCache.transparentBg, p.transparentBg ? 1 : 0);
        gl.uniform1f(uCache.lightSurface, p.lightSurface ? 1 : 0);

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
      } else if (ctx2dFallback) {
        ctx2dFallback.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx2dFallback.clearRect(0, 0, width, height);
        const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
        ctx2dFallback.fillStyle = hexToRgba(ink.primary, 0.92);
        ctx2dFallback.font = `700 ${Math.round(Math.min(72, width * 0.06))}px ${sampled.fontCss}`;
        ctx2dFallback.textAlign = 'center';
        ctx2dFallback.textBaseline = 'middle';
        if (p.showLyrics && sampled.activeText) {
          ctx2dFallback.fillText(sampled.activeText, width * 0.5, height * 0.5, width * 0.8);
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
      data-testid="lyric-layer-darkroom-silver"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
