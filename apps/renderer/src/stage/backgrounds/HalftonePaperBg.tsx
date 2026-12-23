// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import {
  drawCoverFit,
  isAndroidBackgroundRuntime,
  resizeCanvasToParent,
  useCachedCoverImage,
  type BackgroundLayerProps,
} from './bgLayerTypes';
import { hexToRgb } from '../../utils/coverPalette';
import { AudioEnvelopeFilter, resolveStagePaletteUniforms } from '../core';

const ROAM_VERT_SRC = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

/**
 * Aurune 「漫游 · 封面巡航与黑白半调网纸背景」 WebGL2 Real-Time Shader
 * - High-scale cover Ken Burns slow Lissajous drift (2.15x zoom)
 * - Editorial high-contrast luma S-curve modulated gently by StageAudioFrame
 * - 8x8 Bayer ordered dithering blended with fwidth()-antialiased 45° halftone comic dots
 * - Warm printing paper fiber grain & Morandi ink/paper palette preserving lightSurface readability
 */
const ROAM_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_coverTex;
uniform float u_hasCover;
uniform vec2 u_res;
uniform vec2 u_coverAspect;
uniform float u_driftPhase;
uniform float u_beat;
uniform float u_chorus;
uniform float u_dotPitch;
uniform float u_quality;
uniform vec3 u_paperCol;
uniform vec3 u_paperDeep;
uniform vec3 u_inkCol;
uniform vec3 u_accentCol;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// 8x8 Bayer ordered dithering threshold in [0..1)
float bayer8x8(vec2 fragCoord) {
  int x = int(mod(fragCoord.x, 8.0));
  int y = int(mod(fragCoord.y, 8.0));
  int idx = 0;
  int xc = x ^ y;
  // Bit-interleaved recursive Bayer index calculation (exact 8x8 ordered matrix)
  idx |= ((xc & 1) << 5) | ((y & 1) << 4);
  idx |= (((xc >> 1) & 1) << 3) | (((y >> 1) & 1) << 2);
  idx |= (((xc >> 2) & 1) << 1) | ((y >> 2) & 1);
  return (float(idx) + 0.5) / 64.0;
}

float proceduralCoverLuma(vec2 uv, float t) {
  vec2 c = uv - 0.5;
  float w1 = sin(c.x * 5.2 + t * 0.25) * cos(c.y * 4.4 - t * 0.18);
  float w2 = sin(length(c * 4.2) - t * 0.32);
  float diag = smoothstep(-0.6, 0.7, c.x * 0.8 - c.y * 0.7);
  return clamp(0.56 + w1 * 0.24 + w2 * 0.14 - diag * 0.22, 0.08, 0.96);
}

void main() {
  vec2 uv = v_uv;
  // u_driftPhase is monotonically integrated on CPU (never jumps when motion slider changes or still mode activates)
  float phase = u_driftPhase;

  // 1) High-scale Ken Burns slow Lissajous cover cruise (~2.15x zoom)
  float zoom = 2.15 + 0.12 * sin(phase * 0.7) + u_beat * 0.025;
  vec2 pan = vec2(
    0.16 * sin(phase * 0.63 + 0.4),
    0.14 * cos(phase * 0.49 - 0.2)
  );

  // Aspect-correct cover fit before Ken Burns zoom & pan
  float screenRatio = u_res.x / max(1.0, u_res.y);
  float imgRatio = max(0.25, u_coverAspect.x / max(1.0, u_coverAspect.y));
  vec2 fitScale = screenRatio > imgRatio
    ? vec2(1.0, imgRatio / screenRatio)
    : vec2(screenRatio / imgRatio, 1.0);
  vec2 coverUV = (uv - 0.5) * fitScale / zoom + 0.5 + pan;
  coverUV = clamp(coverUV, vec2(0.01), vec2(0.99));

  float rawLuma = u_hasCover > 0.5
    ? dot(texture(u_coverTex, coverUV).rgb, vec3(0.299, 0.587, 0.114))
    : proceduralCoverLuma(coverUV, phase * 3.2);

  // 2) Editorial high-contrast luma S-curve
  float contrast = 1.48 + u_chorus * 0.22 + u_beat * 0.12;
  float luma = clamp((rawLuma - 0.5) * contrast + 0.54, 0.0, 1.0);
  luma = smoothstep(0.06, 0.94, luma);

  // Bottom-up editorial breathability mask so lower/center lyrics keep crisp contrast
  float dissolve = smoothstep(0.05, 0.72, uv.y) * 0.78 + 0.22;
  float darkness = clamp((1.0 - luma) * dissolve, 0.0, 0.92);

  // 3) 45° fwidth()-antialiased comic halftone screen dots
  float pitch = max(4.0, u_dotPitch);
  vec2 rotUV = mat2(0.70710678, -0.70710678, 0.70710678, 0.70710678) * (gl_FragCoord.xy / pitch);
  float dotDist = length(fract(rotUV) - 0.5);
  float aa = max(0.008, fwidth(dotDist));
  float dotRadius = sqrt(clamp(darkness, 0.0, 0.92)) * 0.48 * (0.94 + u_beat * 0.08);
  float halftoneInk = 1.0 - smoothstep(dotRadius - aa, dotRadius + aa, dotDist);

  // 4) 8x8 Bayer ordered dithering screen for vintage risograph stipple micro-detail
  float bayerScale = u_quality > 1.5 ? 2.0 : u_quality > 0.5 ? 2.5 : 3.5;
  float bayerThresh = bayer8x8(floor(gl_FragCoord.xy / bayerScale));
  float bayerInk = step(bayerThresh, darkness * 0.85);

  // Blend 45° halftone comic dots with 8x8 Bayer ordered dithering
  float screenInk = mix(halftoneInk, bayerInk, 0.28);

  // Warm printing paper gradient + subtle linen/paper fiber grain
  vec3 paper = mix(u_paperDeep, u_paperCol, clamp(uv.y * 0.75 + 0.25, 0.0, 1.0));
  float fiber = (hash21(floor(gl_FragCoord.xy * 0.5)) - 0.5) * 0.032;
  paper += fiber;

  // Duotone ink: deep charcoal ink gently kissed with Morandi editorial accent on chorus peaks
  vec3 ink = mix(u_inkCol, u_accentCol, clamp(u_chorus * 0.36 + (1.0 - uv.y) * 0.14, 0.0, 0.52));

  // Keep ink opacity refined (editorial printmaking wash, never overpowering foreground text)
  float inkAlpha = screenInk * (0.18 + darkness * 0.24);
  vec3 col = mix(paper, ink, inkAlpha);

  // Soft print-sheet edge vignette
  float dist = distance(uv, vec2(0.5));
  col *= (1.0 - smoothstep(0.45, 0.92, dist) * 0.12);

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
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

/**
 * bg_halftone_paper — Aurune 「漫游 · 封面巡航与黑白半调网纸背景」
 * Real-time WebGL2 Ken Burns cover cruise + high-contrast luma curve + 8×8 Bayer ordered dithering /
 * 45° fwidth()-antialiased halftone comic dots (with seamless Canvas2D fallback).
 */
export const HalftonePaperBg: React.FC<BackgroundLayerProps> = ({
  active,
  transparentBg,
  motion,
  qualityTier,
  coverImageUrl,
  themeAccent,
  palette,
  clock,
  chorusEnergy,
  bpm = 112,
  surface,
  sampleStemEnergies,
  preferCanvas2d = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const latestPropsRef = useRef({
    active,
    transparentBg,
    motion,
    qualityTier,
    coverImageUrl,
    themeAccent,
    palette,
    clock,
    chorusEnergy,
    bpm,
    surface,
    sampleStemEnergies,
  });
  latestPropsRef.current = {
    active,
    transparentBg,
    motion,
    qualityTier,
    coverImageUrl,
    themeAccent,
    palette,
    clock,
    chorusEnergy,
    bpm,
    surface,
    sampleStemEnergies,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const audioFilter = new AudioEnvelopeFilter();
    let gl: WebGL2RenderingContext | null = null;
    let program: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let coverTex: WebGLTexture | null = null;
    let ctx2d: CanvasRenderingContext2D | null = null;
    let contextLost = false;
    let uploadedCoverKey = '';
    let hasCoverUploaded = false;
    let coverDims: [number, number] = [1, 1];
    let uniforms: {
      coverTex: WebGLUniformLocation | null;
      hasCover: WebGLUniformLocation | null;
      res: WebGLUniformLocation | null;
      coverAspect: WebGLUniformLocation | null;
      driftPhase: WebGLUniformLocation | null;
      beat: WebGLUniformLocation | null;
      chorus: WebGLUniformLocation | null;
      dotPitch: WebGLUniformLocation | null;
      quality: WebGLUniformLocation | null;
      paperCol: WebGLUniformLocation | null;
      paperDeep: WebGLUniformLocation | null;
      inkCol: WebGLUniformLocation | null;
      accentCol: WebGLUniformLocation | null;
    } | null = null;

    const releaseGl = () => {
      if (gl && !gl.isContextLost()) {
        if (coverTex) gl.deleteTexture(coverTex);
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        if (program) gl.deleteProgram(program);
      }
      coverTex = null;
      vbo = null;
      vao = null;
      program = null;
      uniforms = null;
      uploadedCoverKey = '';
      hasCoverUploaded = false;
    };

    const initGl = () => {
      releaseGl();
      if (!preferCanvas2d) {
        try {
          gl = canvas.getContext('webgl2', {
            alpha: true,
            premultipliedAlpha: true,
            antialias: false,
            preserveDrawingBuffer: true,
          });
        if (gl) {
          const vs = compileShader(gl, gl.VERTEX_SHADER, ROAM_VERT_SRC);
          const fs = compileShader(gl, gl.FRAGMENT_SHADER, ROAM_FRAG_SRC);
          if (vs && fs) {
            program = gl.createProgram();
            if (program) {
              gl.attachShader(program, vs);
              gl.attachShader(program, fs);
              gl.linkProgram(program);
              if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
                gl.deleteProgram(program);
                program = null;
              }
            }
            gl.deleteShader(vs);
            gl.deleteShader(fs);
          }
          if (program) {
            vao = gl.createVertexArray();
            vbo = gl.createBuffer();
            coverTex = gl.createTexture();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            uniforms = {
              coverTex: gl.getUniformLocation(program, 'u_coverTex'),
              hasCover: gl.getUniformLocation(program, 'u_hasCover'),
              res: gl.getUniformLocation(program, 'u_res'),
              coverAspect: gl.getUniformLocation(program, 'u_coverAspect'),
              driftPhase: gl.getUniformLocation(program, 'u_driftPhase'),
              beat: gl.getUniformLocation(program, 'u_beat'),
              chorus: gl.getUniformLocation(program, 'u_chorus'),
              dotPitch: gl.getUniformLocation(program, 'u_dotPitch'),
              quality: gl.getUniformLocation(program, 'u_quality'),
              paperCol: gl.getUniformLocation(program, 'u_paperCol'),
              paperDeep: gl.getUniformLocation(program, 'u_paperDeep'),
              inkCol: gl.getUniformLocation(program, 'u_inkCol'),
              accentCol: gl.getUniformLocation(program, 'u_accentCol'),
            };
            if (coverTex) {
              gl.bindTexture(gl.TEXTURE_2D, coverTex);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
              gl.texImage2D(
                gl.TEXTURE_2D,
                0,
                gl.RGBA,
                1,
                1,
                0,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                new Uint8Array([128, 128, 128, 255])
              );
            }
          }
        }
      } catch {
        gl = null;
        program = null;
      }
      }

      if (!gl || !program) {
        ctx2d = canvas.getContext('2d');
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
    let driftPhase = 0;
    let lastTs = performance.now();
    let pausedPaintedKey = '';
    let fallbackCacheKey = '';
    let fallbackStipple: ImageData | null = null;

    const buildFallbackStipple = (img: HTMLImageElement | null, accentHex: string) => {
      if (!offscreenRef.current) {
        offscreenRef.current = document.createElement('canvas');
      }
      const gridW = 80;
      const gridH = 45;
      const off = offscreenRef.current;
      off.width = gridW;
      off.height = gridH;
      const octx = off.getContext('2d');
      if (!octx) return null;
      const drawProceduralGradient = () => {
        const [r, g, b] = hexToRgb(accentHex);
        const grad = octx.createRadialGradient(gridW * 0.62, gridH * 0.34, 4, gridW * 0.5, gridH * 0.5, gridW * 0.72);
        grad.addColorStop(0, `rgb(${Math.round(r * 0.45)}, ${Math.round(g * 0.45)}, ${Math.round(b * 0.45)})`);
        grad.addColorStop(1, 'rgb(225, 218, 206)');
        octx.fillStyle = grad;
        octx.fillRect(0, 0, gridW, gridH);
      };
      if (img && img.complete && img.naturalWidth > 0) {
        try {
          drawCoverFit(octx, img, 0, 0, gridW, gridH);
          return octx.getImageData(0, 0, gridW, gridH);
        } catch {
          // Cross-origin cover tainted canvas: redraw clean procedural fallback on fresh offscreen
          const clean = document.createElement('canvas');
          clean.width = gridW;
          clean.height = gridH;
          offscreenRef.current = clean;
          const cctx = clean.getContext('2d');
          if (!cctx) return null;
          const [r, g, b] = hexToRgb(accentHex);
          const grad = cctx.createRadialGradient(gridW * 0.62, gridH * 0.34, 4, gridW * 0.5, gridH * 0.5, gridW * 0.72);
          grad.addColorStop(0, `rgb(${Math.round(r * 0.45)}, ${Math.round(g * 0.45)}, ${Math.round(b * 0.45)})`);
          grad.addColorStop(1, 'rgb(225, 218, 206)');
          cctx.fillStyle = grad;
          cctx.fillRect(0, 0, gridW, gridH);
          return cctx.getImageData(0, 0, gridW, gridH);
        }
      }
      drawProceduralGradient();
      return octx.getImageData(0, 0, gridW, gridH);
    };

    const renderFrame = (forcedSec?: number) => {
      const p = latestPropsRef.current;
      const now = performance.now();
      const isPlaying = forcedSec !== undefined || p.clock.isPlaying();
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'background');
      if (!isPlaying && forcedSec === undefined) {
        const key = `${width}x${height}|${p.coverImageUrl}|${p.themeAccent}|${p.transparentBg}`;
        lastTs = now;
        if (pausedPaintedKey === key) return;
        pausedPaintedKey = key;
      } else {
        pausedPaintedKey = '';
      }

      const dt = forcedSec !== undefined ? 1 / 60 : isPlaying ? Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000)) : 0;
      lastTs = now;

      const motionFactor = p.qualityTier === 'still' || !isPlaying ? 0 : Math.max(0, p.motion);
      simSec = forcedSec !== undefined ? forcedSec : isPlaying ? simSec + dt * motionFactor : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      if (forcedSec !== undefined) {
        driftPhase = forcedSec * Math.max(0, p.motion) * 0.11;
      } else if (isPlaying) {
        driftPhase += dt * motionFactor * 0.11;
      }

      if (p.transparentBg) {
        if (gl && !contextLost) {
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
        } else if (ctx2d) {
          ctx2d.clearRect(0, 0, canvas.width, canvas.height);
        }
        return;
      }

      const stems = forcedSec !== undefined ? null : p.sampleStemEnergies?.() ?? null;
      const audio = audioFilter.update({
        timeSec: t,
        dtSec: dt,
        bpm: p.bpm,
        chorusEnergy: p.chorusEnergy,
        stems,
        deterministicSynthetic: forcedSec !== undefined || p.surface === 'video_export',
      });

      const img = useCachedCoverImage(p.coverImageUrl);

      if (gl && program && vao && coverTex && uniforms && !contextLost) {
        // Upload cover texture only when URL changes or image completes loading
        const coverReady = Boolean(img && img.complete && img.naturalWidth > 0);
        const key = `${p.coverImageUrl}|${coverReady ? `${img!.naturalWidth}x${img!.naturalHeight}` : '0'}`;
        if (key !== uploadedCoverKey) {
          uploadedCoverKey = key;
          if (coverReady && img) {
            try {
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, coverTex);
              gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
              hasCoverUploaded = true;
              coverDims = [img.naturalWidth, img.naturalHeight];
            } catch {
              // Tainted / CORS-blocked cover falls back cleanly to procedural print luma
              hasCoverUploaded = false;
            }
          } else {
            hasCoverUploaded = false;
          }
        }

        const pal = resolveStagePaletteUniforms(p.palette, p.themeAccent, true);
        const qualityValue = p.qualityTier === 'ultra' ? 2.0 : p.qualityTier === 'balanced' ? 1.0 : 0.0;
        const dotPitch =
          (p.qualityTier === 'eco' ? 10.5 : p.qualityTier === 'balanced' ? 8.2 : 6.8) * Math.max(1, dpr * 0.72);

        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, coverTex);
        gl.uniform1i(uniforms.coverTex, 0);
        gl.uniform1f(uniforms.hasCover, hasCoverUploaded ? 1.0 : 0.0);
        gl.uniform2f(uniforms.res, canvas.width, canvas.height);
        gl.uniform2f(uniforms.coverAspect, coverDims[0], coverDims[1]);
        gl.uniform1f(uniforms.driftPhase, driftPhase);
        gl.uniform1f(uniforms.beat, audio.beatImpulse);
        gl.uniform1f(uniforms.chorus, audio.chorusEnergy);
        gl.uniform1f(uniforms.dotPitch, dotPitch);
        gl.uniform1f(uniforms.quality, qualityValue);
        gl.uniform3fv(uniforms.paperCol, pal.bgMid);
        gl.uniform3fv(uniforms.paperDeep, pal.bgDeep);
        gl.uniform3fv(uniforms.inkCol, pal.inkPrimary);
        gl.uniform3fv(uniforms.accentCol, pal.accent);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2d) {
        // Graceful Canvas2D fallback
        ctx2d.save();
        ctx2d.scale(dpr, dpr);
        const paper = p.palette.morandiPaper;
        const bgGrad = ctx2d.createLinearGradient(0, 0, width, height);
        bgGrad.addColorStop(0, paper.surface);
        bgGrad.addColorStop(0.55, paper.bg);
        bgGrad.addColorStop(1, '#ddd4c5');
        ctx2d.fillStyle = bgGrad;
        ctx2d.fillRect(0, 0, width, height);

        const cacheKey = `${p.coverImageUrl}|${img?.complete ? '1' : '0'}|${paper.accent}`;
        if (cacheKey !== fallbackCacheKey || !fallbackStipple) {
          fallbackStipple = buildFallbackStipple(img, paper.accent);
          fallbackCacheKey = cacheKey;
        }
        if (fallbackStipple) {
          const cols = fallbackStipple.width;
          const rows = fallbackStipple.height;
          const data = fallbackStipple.data;
          const step = p.qualityTier === 'eco' ? 2 : 1;
          const cellW = width / cols;
          const cellH = height / rows;
          const [inkR, inkG, inkB] = hexToRgb(paper.primaryText);
          for (let y = 0; y < rows; y += step) {
            const ny = y / rows;
            const dissolveBand = 1 - Math.max(0, (ny - 0.56) * 1.9);
            if (dissolveBand <= 0.02) continue;
            for (let x = 0; x < cols; x += step) {
              const idx = (y * cols + x) * 4;
              const lum = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
              const radius = Math.max(cellW, cellH) * step * 0.42 * (1 - lum) * dissolveBand;
              if (radius < 0.6) continue;
              ctx2d.fillStyle = `rgba(${inkR},${inkG},${inkB},${(0.14 + (1 - lum) * 0.2).toFixed(3)})`;
              ctx2d.beginPath();
              ctx2d.arc((x + (y % 2 === 0 ? 0.3 : 0.8)) * cellW, (y + 0.5) * cellH, radius, 0, Math.PI * 2);
              ctx2d.fill();
            }
          }
        }
        ctx2d.restore();
      }
    };

    let lastPaintedMs = 0;
    const isAndroid = isAndroidBackgroundRuntime();
    const loop = (nowMs = performance.now()) => {
      if (latestPropsRef.current.active && latestPropsRef.current.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (isAndroid && lastPaintedMs > 0 && nowMs - lastPaintedMs < 30.5) return;
        lastPaintedMs = nowMs;
        renderFrame();
      }
    };

    const onExportFrame = (ev: Event) => {
      const detail = (ev as CustomEvent<{ clockMs?: number }>).detail;
      renderFrame((detail?.clockMs ?? 0) / 1000);
    };

    window.addEventListener('meloharbor:exportRenderFrame', onExportFrame);
    renderFrame();
    if (latestPropsRef.current.active && latestPropsRef.current.surface !== 'video_export') {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('meloharbor:exportRenderFrame', onExportFrame);
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
      canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
      releaseGl();
    };
  }, [active, surface, preferCanvas2d]);

  return (
    <canvas
      key={preferCanvas2d ? 'c2d' : 'gl2'}
      ref={canvasRef}
      data-testid="bg-layer-halftone-paper"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
