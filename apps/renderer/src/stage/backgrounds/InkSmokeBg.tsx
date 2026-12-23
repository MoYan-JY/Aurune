// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { computeBeatPulse, resizeCanvasToParent, type BackgroundLayerProps } from './bgLayerTypes';
import { hexToRgb } from '../../utils/coverPalette';

const VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform vec2 u_res;
uniform float u_time;
uniform float u_beat;
uniform float u_chorus;
uniform vec3 u_accent;
uniform vec3 u_paper;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = rot * p * 2.04 + vec2(1.7, 9.2);
    a *= 0.52;
  }
  return v;
}

void main() {
  vec2 uv = v_uv;
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);

  // Clean-room curl-warped ink smoke diffusion
  float t = u_time * 0.16;
  vec2 q = vec2(fbm(p * 1.4 + vec2(t, -t * 0.6)), fbm(p * 1.4 + vec2(-t * 0.8, t * 0.5) + 4.3));
  vec2 r = vec2(fbm(p * 1.9 + 2.2 * q + vec2(1.7, 9.2) + t * 0.35), fbm(p * 1.9 + 2.2 * q + vec2(8.3, 2.8) - t * 0.28));
  float smoke = fbm(p * 1.65 + 1.85 * r);

  // Beat-driven ink bloom from off-center sumi source
  float dist = length(p - vec2(0.18 * sin(t), -0.08 * cos(t * 1.3)));
  float plume = smoothstep(0.95, 0.12, dist) * (0.58 + u_beat * 0.24 + u_chorus * 0.25);
  float ink = clamp(smoke * 0.85 + plume * 0.62 - 0.26, 0.0, 1.0);

  // Ordered Bayer-like halftone stipple grain along ink edges
  vec2 cell = floor(gl_FragCoord.xy / 3.5);
  float dither = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
  float stippleEdge = smoothstep(0.16, 0.62, ink + (dither - 0.5) * 0.22);

  vec3 paperCol = mix(u_paper, u_paper * 0.92, uv.y);
  vec3 sumiDark = vec3(0.085, 0.085, 0.095);
  vec3 tintInk = mix(sumiDark, u_accent * 0.42 + vec3(0.06), 0.26 + u_chorus * 0.28);

  vec3 col = mix(paperCol, tintInk, stippleEdge * 0.78);
  // Subtle rice paper fiber grain
  float fiber = (hash(gl_FragCoord.xy * 0.35) - 0.5) * 0.032;
  col += fiber;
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
 * bg_ink_smoke — 「墨境」WebGL2 半调水墨烟雾着色器（含 Canvas2D 自动回退）
 */
export const InkSmokeBg: React.FC<BackgroundLayerProps> = ({
  active,
  transparentBg,
  motion,
  qualityTier,
  palette,
  clock,
  chorusEnergy,
  bpm = 112,
  surface,
  preferCanvas2d = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef({ active, transparentBg, motion, qualityTier, palette, clock, chorusEnergy, bpm, surface });
  latestRef.current = { active, transparentBg, motion, qualityTier, palette, clock, chorusEnergy, bpm, surface };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let gl: WebGL2RenderingContext | null = null;
    let program: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let ctx2d: CanvasRenderingContext2D | null = null;

    if (!preferCanvas2d) {
      try {
        gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: true });
        if (gl) {
          const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
          const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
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
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(program, 'a_pos');
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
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

    const uniforms =
      gl && program
        ? {
            res: gl.getUniformLocation(program, 'u_res'),
            time: gl.getUniformLocation(program, 'u_time'),
            beat: gl.getUniformLocation(program, 'u_beat'),
            chorus: gl.getUniformLocation(program, 'u_chorus'),
            accent: gl.getUniformLocation(program, 'u_accent'),
            paper: gl.getUniformLocation(program, 'u_paper'),
          }
        : null;

    let rafId = 0;
    let simSec = 0;
    let lastTs = performance.now();
    let lastPaintedMs = 0;
    let pausedPaintedKey = '';

    const renderFrame = (forcedSec?: number) => {
      const p = latestRef.current;
      const now = performance.now();
      const isPlaying = forcedSec !== undefined || p.clock.isPlaying();

      const cssW = Math.max(320, Math.round(canvas.clientWidth || window.innerWidth || 1280));
      const cssH = Math.max(180, Math.round(canvas.clientHeight || window.innerHeight || 720));

      if (!isPlaying && forcedSec === undefined) {
        const key = `${cssW}x${cssH}|${p.palette.movableInk.accent}|${p.palette.movableInk.bg}|${p.transparentBg}`;
        lastTs = now;
        if (pausedPaintedKey === key) return;
        pausedPaintedKey = key;
      } else {
        pausedPaintedKey = '';
        if (forcedSec === undefined && lastPaintedMs > 0 && now - lastPaintedMs < 30.5) {
          return;
        }
        lastPaintedMs = now;
      }

      let width = cssW;
      let height = cssH;
      let dpr = 1;
      if (gl && program) {
        // Low-res internal fluid render + hardware bilinear upscale slashes GPU cost by ~10x
        const capW = p.qualityTier === 'ultra' ? 768 : 560;
        const scale = Math.min(0.5, capW / cssW);
        const pw = Math.max(256, Math.round(cssW * scale));
        const ph = Math.max(144, Math.round(cssH * scale));
        if (canvas.width !== pw || canvas.height !== ph) {
          canvas.width = pw;
          canvas.height = ph;
        }
      } else {
        const sized = resizeCanvasToParent(canvas, p.qualityTier, p.surface, 'background');
        width = sized.width;
        height = sized.height;
        dpr = sized.dpr;
      }

      const dt = isPlaying ? Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000)) : 0;
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : isPlaying ? simSec + dt * Math.max(0.25, p.motion) : simSec;
      const t = forcedSec !== undefined ? forcedSec : (p.clock.getTimeSec() || simSec);
      const beat = isPlaying ? computeBeatPulse(t, p.bpm) : 0;

      if (p.transparentBg) {
        if (gl) {
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
        } else if (ctx2d) {
          ctx2d.clearRect(0, 0, canvas.width, canvas.height);
        }
        return;
      }

      const [ar, ag, ab] = hexToRgb(p.palette.movableInk.accent);
      const [pr, pg, pb] = hexToRgb(p.palette.movableInk.bg);

      if (gl && program && vao && uniforms) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.uniform2f(uniforms.res, canvas.width, canvas.height);
        gl.uniform1f(uniforms.time, t);
        gl.uniform1f(uniforms.beat, beat);
        gl.uniform1f(uniforms.chorus, isPlaying ? p.chorusEnergy : 0);
        gl.uniform3f(uniforms.accent, ar / 255, ag / 255, ab / 255);
        gl.uniform3f(uniforms.paper, pr / 255, pg / 255, pb / 255);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2d) {
        ctx2d.save();
        ctx2d.scale(dpr, dpr);
        ctx2d.fillStyle = p.palette.movableInk.bg;
        ctx2d.fillRect(0, 0, width, height);
        for (let i = 0; i < 6; i++) {
          const cx = width * (0.28 + 0.44 * (0.5 + 0.5 * Math.sin(t * 0.25 + i * 1.4)));
          const cy = height * (0.25 + 0.5 * (0.5 + 0.5 * Math.cos(t * 0.21 + i * 1.1)));
          const rad = Math.min(width, height) * (0.26 + 0.08 * beat + (i % 3) * 0.09);
          const g = ctx2d.createRadialGradient(cx, cy, 4, cx, cy, rad);
          g.addColorStop(0, `rgba(22, 22, 26, ${(0.22 + p.chorusEnergy * 0.14).toFixed(3)})`);
          g.addColorStop(1, 'rgba(22, 22, 26, 0)');
          ctx2d.fillStyle = g;
          ctx2d.beginPath();
          ctx2d.arc(cx, cy, rad, 0, Math.PI * 2);
          ctx2d.fill();
        }
        ctx2d.restore();
      }
    };

    const loop = () => {
      if (latestRef.current.active && latestRef.current.surface !== 'video_export') {
        renderFrame();
        rafId = requestAnimationFrame(loop);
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
      if (gl) {
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        if (program) gl.deleteProgram(program);
      }
    };
  }, [active, surface, preferCanvas2d]);

  return (
    <canvas
      key={preferCanvas2d ? 'c2d' : 'gl2'}
      ref={canvasRef}
      data-testid="bg-layer-ink-smoke"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
