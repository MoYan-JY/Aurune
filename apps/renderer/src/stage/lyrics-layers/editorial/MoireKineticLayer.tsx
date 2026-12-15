// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { parseHexRgb, hexToRgba } from '../../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from '../lyricLayerTypes';
import {
  AudioEnvelopeFilter,
  tokenizeSampledLyricState,
  evaluateTokenStates,
  type LyricToken,
} from '../../core';
import { computeMoireDutyCycle, evaluateMoireGrating } from '../phase3Kernels';

const MOIRE_VERT_SRC = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const MOIRE_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_lyricTex;
uniform vec2 u_res;
uniform float u_time;
uniform float u_freqScale;
uniform float u_centerSep;
uniform float u_phaseShift;
uniform float u_snareFlash;
uniform float u_barrelK;
uniform float u_revealWipe;
uniform float u_transparentBg;
uniform float u_lightSurface;
uniform vec3 u_inkRgb;
uniform vec3 u_accentRgb;

float aaStripe(float phase, float duty) {
  float f = fract(phase);
  float fw = clamp(fwidth(phase) * 1.15, 0.004, 0.42);
  float up = smoothstep(0.0, fw, f);
  float dn = 1.0 - smoothstep(max(0.0, duty - fw), min(1.0, duty + fw), f);
  return clamp(up * dn, 0.0, 1.0);
}

void main() {
  vec2 centered = v_uv - 0.5;
  float r2 = dot(centered, centered);
  vec2 uv = centered * (1.0 + u_barrelK * r2) + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    outColor = vec4(0.0);
    return;
  }

  float aspect = u_res.x / max(1.0, u_res.y);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);

  // Dual-layer Op-Art concentric + angled linear Moiré interference grating
  vec2 c1 = vec2(-u_centerSep, sin(u_time * 0.45) * 0.05);
  vec2 c2 = vec2(u_centerSep, -sin(u_time * 0.45) * 0.05);
  float freq = 26.0 * u_freqScale;
  float g1 = aaStripe(length(p - c1) * freq - u_phaseShift, 0.48);
  float ang = 0.384 + sin(u_time * 0.22) * 0.14; // ~22 deg constructivist tilt
  vec2 rotP = vec2(p.x * cos(ang) - p.y * sin(ang), p.x * sin(ang) + p.y * cos(ang));
  float g2 = aaStripe(rotP.x * (freq * 1.12) + u_time * 0.35 + u_phaseShift, 0.48);
  float moire = abs(g1 - g2);

  // Scan slit reveal wipe (T + 0..260ms easeOutExpo)
  float slitBand = smoothstep(u_revealWipe - 0.08, u_revealWipe, uv.x) * (1.0 - smoothstep(u_revealWipe, u_revealWipe + 0.04, uv.x));
  float revealedMask = 1.0 - smoothstep(u_revealWipe, u_revealWipe + 0.03, uv.x);

  // Sample lyric texture (R: glyph mask, G: per-word duty cycle [0..1], B: active glow)
  vec4 tex = texture(u_lyricTex, vec2(uv.x, 1.0 - uv.y));
  float glyphAlpha = tex.a * revealedMask;
  float wordDuty = clamp(tex.g, 0.0, 1.0);
  float activeBoost = tex.b;

  // Per-word horizontal slice duty cycle (35% unsung -> 100% solid active)
  float slicePattern = aaStripe(uv.y * (42.0 * u_freqScale) + u_phaseShift * 0.5, wordDuty);
  float glyphSolid = glyphAlpha * mix(slicePattern, 1.0, smoothstep(0.92, 0.99, wordDuty));

  // XOR / Difference inversion across scanning slit and snare transient
  float xorSignal = abs(glyphSolid - moire * 0.55);
  float flashInvert = u_snareFlash * smoothstep(0.25, 0.8, moire) * 0.45;

  vec3 baseDark = mix(vec3(0.05, 0.055, 0.07), vec3(0.94, 0.93, 0.90), u_lightSurface);
  vec3 gratingCol = mix(baseDark, u_accentRgb, 0.26 + activeBoost * 0.22);
  vec3 glyphCol = mix(u_inkRgb, u_accentRgb, activeBoost * 0.58 + slitBand * 0.35);

  if (u_transparentBg > 0.5) {
    // Pure transparent alpha output for OBS / ProRes 4444 / VP9 Alpha
    float ringAperture = smoothstep(0.52, 0.14, length(p));
    float fieldAlpha = moire * ringAperture * 0.24 + slitBand * 0.25;
    float finalAlpha = clamp(max(glyphSolid, fieldAlpha), 0.0, 1.0);
    vec3 col = mix(gratingCol, glyphCol, clamp(glyphSolid + xorSignal * 0.25, 0.0, 1.0));
    col = mix(col, 1.0 - col, flashInvert * glyphSolid);
    outColor = vec4(col * finalAlpha, finalAlpha);
    return;
  }

  // Opaque/semi-translucent stage blend preserving orthogonal background peeking through geometric cutouts
  float bgFieldAlpha = (0.14 + moire * 0.16) * (0.45 + 0.55 * smoothstep(0.75, 0.12, length(p)));
  float totalAlpha = clamp(max(glyphSolid, bgFieldAlpha + slitBand * 0.22), 0.0, 1.0);
  vec3 rgb = mix(gratingCol, glyphCol, clamp(glyphSolid * 0.92 + xorSignal * 0.18, 0.0, 1.0));
  rgb += u_accentRgb * slitBand * 0.45;
  rgb = mix(rgb, 1.0 - rgb, flashInvert * (0.35 + glyphSolid * 0.65));
  outColor = vec4(rgb * totalAlpha, totalAlpha);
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
 * lyric_moire_kinetic — Scheme 03「光栅视错 · Moiré Kinetic」
 * Single-Pass WebGL2 Op-Art dual-layer Moiré interference grating with `fwidth()` analytic
 * anti-aliasing, per-word stripe duty closure (35% -> 100%), scan-slit XOR reveal, and
 * automatic comfort throttling under `eco` / reducedMotion.
 */
export const MoireKineticLayer: React.FC<LyricLayerProps> = (props) => {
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
      freqScale: WebGLUniformLocation | null;
      centerSep: WebGLUniformLocation | null;
      phaseShift: WebGLUniformLocation | null;
      snareFlash: WebGLUniformLocation | null;
      barrelK: WebGLUniformLocation | null;
      revealWipe: WebGLUniformLocation | null;
      transparentBg: WebGLUniformLocation | null;
      lightSurface: WebGLUniformLocation | null;
      inkRgb: WebGLUniformLocation | null;
      accentRgb: WebGLUniformLocation | null;
    }
    let uCache: UniformCache | null = null;

    const initGl = () => {
      if (!gl || gl.isContextLost()) return;
      prog = createProgram(gl, MOIRE_VERT_SRC, MOIRE_FRAG_SRC);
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
        freqScale: gl.getUniformLocation(prog, 'u_freqScale'),
        centerSep: gl.getUniformLocation(prog, 'u_centerSep'),
        phaseShift: gl.getUniformLocation(prog, 'u_phaseShift'),
        snareFlash: gl.getUniformLocation(prog, 'u_snareFlash'),
        barrelK: gl.getUniformLocation(prog, 'u_barrelK'),
        revealWipe: gl.getUniformLocation(prog, 'u_revealWipe'),
        transparentBg: gl.getUniformLocation(prog, 'u_transparentBg'),
        lightSurface: gl.getUniformLocation(prog, 'u_lightSurface'),
        inkRgb: gl.getUniformLocation(prog, 'u_inkRgb'),
        accentRgb: gl.getUniformLocation(prog, 'u_accentRgb'),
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
    const onContextRestored = () => {
      initGl();
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    let rafId = 0;
    let lastWallMs = performance.now();
    let lastSimSec = 0;
    let simSec = 0;
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let lineStartSimSec = 0;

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
      const activeLineObj = sampled.activeIdx >= 0 ? sampled.lines[sampled.activeIdx] : null;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: p.chorusEnergy });
        lineStartSimSec = simSec;
      }

      const lineElapsed = isExport && activeLineObj
        ? Math.max(0, (sampled.effectiveMs - activeLineObj.startMs) / 1000)
        : Math.max(0, simSec - lineStartSimSec);
      const revealT = Math.min(1, lineElapsed / 0.26);
      const revealWipe = 1 - Math.pow(2, -10 * revealT); // easeOutExpo
      const exitProgress = sampled.lineProgress > 0.94 ? (sampled.lineProgress - 0.94) / 0.06 : 0;

      const grating = evaluateMoireGrating({
        subBass: env.subBass,
        beatPhase: env.beatPhase,
        snareImpulse: env.snareImpulse,
        qualityTier: p.qualityTier,
        reducedMotion,
      });

      const texCapW = width >= height ? 1600 : 1080;
      const texCapH = height > width ? 1600 : 960;
      const texW = Math.max(256, Math.min(texCapW, Math.round(width * Math.min(dpr, 2.0))));
      const texH = Math.max(144, Math.min(texCapH, Math.round(height * Math.min(dpr, 2.0))));
      if (offscreen.width !== texW || offscreen.height !== texH) {
        offscreen.width = texW;
        offscreen.height = texH;
      }

      const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs);

      // Paint glyph duty-cycle map into offscreen canvas (R: 255, G: duty*255, B: active*255, A: glyph)
      if (offCtx) {
        offCtx.clearRect(0, 0, texW, texH);
        if (p.showLyrics && sampled.activeText.trim()) {
          const basePx = Math.round(Math.min(texW * 0.11, texH * 0.2) * Math.max(0.7, Math.min(1.8, p.fontScale || 1)));
          const tiltRad = reducedMotion ? 0 : ((sampled.activeIdx % 3) - 1) * 0.16; // constructivist tilt
          offCtx.save();
          offCtx.translate(texW * 0.5, texH * 0.5);
          offCtx.rotate(tiltRad);
          offCtx.textAlign = 'left';
          offCtx.textBaseline = 'middle';

          const items = tokenStates.length
            ? tokenStates
            : [
                {
                  token: {
                    id: 'fallback',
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

          let totalW = 0;
          const measured = items.map((st) => {
            const scale = st.token.tier === 'hero' ? 1.28 : st.token.tier === 'secondary' ? 0.95 : 0.78;
            const px = Math.max(26, Math.round(basePx * scale));
            offCtx.font = `900 ${px}px ${sampled.fontCss}`;
            const w = offCtx.measureText(st.token.text).width + px * 0.12;
            totalW += w;
            return { st, px, w };
          });

          const fitScale = Math.min(1, (texW * 0.82) / Math.max(1, totalW));
          offCtx.scale(fitScale, fitScale);
          let cursorX = -totalW * 0.5;
          for (const item of measured) {
            const duty = computeMoireDutyCycle(
              item.st.progress,
              item.st.isActive,
              item.st.isSung,
              exitProgress
            );
            const gVal = Math.round(duty * 255);
            const bVal = Math.round((item.st.isActive ? 1 : item.st.token.tier === 'hero' ? 0.45 : 0.1) * 255);
            offCtx.font = `900 ${item.px}px ${sampled.fontCss}`;
            offCtx.fillStyle = `rgba(255, ${gVal}, ${bVal}, 1)`;
            offCtx.fillText(item.st.token.text, cursorX, 0);
            cursorX += item.w;
          }

          if (sampled.translation) {
            const transPx = Math.max(16, Math.round(basePx * 0.24));
            offCtx.font = `600 ${transPx}px ${sampled.fontCss}`;
            offCtx.textAlign = 'center';
            offCtx.fillStyle = 'rgba(255, 240, 120, 0.92)';
            offCtx.fillText(sampled.translation, 0, basePx * 0.85, texW * 0.78);
          }

          // Corner monospace op-art telemetry stamp
          offCtx.font = `500 ${Math.max(12, Math.round(texH * 0.022))}px "JetBrains Mono", monospace`;
          offCtx.textAlign = 'left';
          offCtx.fillStyle = 'rgba(255, 255, 160, 0.72)';
          offCtx.fillText(
            `MOIRE//OP-ART · ${Math.round(p.bpm || 112)}BPM · ${p.camelotKey || 'AURUNE'}`,
            -texW * 0.44,
            -texH * 0.39
          );
          offCtx.restore();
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

        gl.uniform1i(uCache.lyricTex, 0);
        gl.uniform2f(uCache.res, canvas.width, canvas.height);
        gl.uniform1f(uCache.time, simSec);
        gl.uniform1f(uCache.freqScale, grating.frequencyScale);
        gl.uniform1f(uCache.centerSep, grating.centerSeparation);
        gl.uniform1f(uCache.phaseShift, grating.phaseShift);
        gl.uniform1f(uCache.snareFlash, grating.snareInvertFlash);
        gl.uniform1f(uCache.barrelK, grating.barrelK);
        gl.uniform1f(uCache.revealWipe, revealWipe);
        gl.uniform1f(uCache.transparentBg, p.transparentBg ? 1 : 0);
        gl.uniform1f(uCache.lightSurface, p.lightSurface ? 1 : 0);
        gl.uniform3f(uCache.inkRgb, ir / 255, ig / 255, ib / 255);
        gl.uniform3f(uCache.accentRgb, ar / 255, ag / 255, ab / 255);

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
      } else if (ctx2dFallback) {
        ctx2dFallback.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx2dFallback.clearRect(0, 0, width, height);
        const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
        ctx2dFallback.fillStyle = hexToRgba(ink.primary, 0.95);
        ctx2dFallback.font = `900 ${Math.round(Math.min(92, width * 0.08))}px ${sampled.fontCss}`;
        ctx2dFallback.textAlign = 'center';
        ctx2dFallback.textBaseline = 'middle';
        if (p.showLyrics && sampled.activeText) {
          ctx2dFallback.fillText(sampled.activeText, width * 0.5, height * 0.5, width * 0.86);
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
      data-testid="lyric-layer-moire-kinetic"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
