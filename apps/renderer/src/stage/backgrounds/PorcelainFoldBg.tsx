// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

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
uniform vec3 u_nextAccent;
uniform float u_nextBlend;

float foldHeight(vec2 p, float t) {
  // Sculptural velvet-matte porcelain silk folding wave field (smooth crests, zero harsh specular cusps)
  float w1 = sin(p.x * 2.4 + cos(p.y * 1.8 + t * 0.34) * 1.25 + t * 0.20);
  float w2 = cos(p.y * 2.8 - sin(p.x * 2.0 - t * 0.28) * 1.15 - t * 0.15);
  float w3 = sin((p.x + p.y) * 1.9 + t * 0.24) * 0.55;
  float raw = w1 * 0.52 + w2 * 0.38 + w3 * 0.25;
  // Soft hyperbolic fold instead of sharp abs() cusp so highlights stay silky and non-glaring
  float crease = sqrt(raw * raw + 0.08);
  return smoothstep(0.22, 1.35, crease);
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * 0.38;
  float eps = 0.014;

  float h0 = foldHeight(p, t);
  float hx = foldHeight(p + vec2(eps, 0.0), t);
  float hy = foldHeight(p + vec2(0.0, eps), t);
  vec3 normal = normalize(vec3((h0 - hx) * 6.8, (h0 - hy) * 6.8, 1.0));

  vec3 lightDir = normalize(vec3(-0.48 + 0.12 * sin(t * 0.42), 0.56, 0.84));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 halfVec = normalize(lightDir + viewDir);

  float diff = max(dot(normal, lightDir), 0.0);
  float spec = pow(max(dot(normal, halfVec), 0.0), 14.0);
  float rim = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.6);

  // Smooth pre-fade into next track palette when remainingSec <= 10s
  vec3 activeAccent = mix(u_accent, u_nextAccent, clamp(u_nextBlend, 0.0, 1.0));

  // Velvet dark obsidian valleys -> soft satin ceramic ridges -> subtle warm undertone (anti-glare)
  vec3 valley = vec3(0.052, 0.052, 0.060);
  vec3 pearl = vec3(0.46, 0.45, 0.44);
  vec3 sss = mix(activeAccent, vec3(0.86, 0.58, 0.46), 0.32);

  vec3 col = mix(valley, pearl * 0.52, diff * (0.48 + h0 * 0.26));
  col += sss * rim * (0.16 + u_chorus * 0.08 + u_beat * 0.03);
  col += vec3(0.84, 0.82, 0.78) * spec * (0.075 + u_beat * 0.025);

  // Soft studio vignette + Reinhard luminance rolloff so bright glare never flashes in corners
  float vig = smoothstep(1.28, 0.16, length(p));
  col *= (0.36 + 0.64 * vig);
  col = col / (1.0 + col * 0.65);
  outColor = vec4(clamp(col, 0.0, 0.44), 1.0);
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
 * bg_porcelain_fold — 「液态瓷光」3D 折叠曲面 Shader + 曲尾 <=10s 平滑预渐变下首主色
 */
export const PorcelainFoldBg: React.FC<BackgroundLayerProps> = ({
  active,
  transparentBg,
  motion,
  qualityTier,
  palette,
  nextPalette,
  remainingSec = 999,
  clock,
  chorusEnergy,
  bpm = 112,
  surface,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef({
    active,
    transparentBg,
    motion,
    qualityTier,
    palette,
    nextPalette,
    remainingSec,
    clock,
    chorusEnergy,
    bpm,
    surface,
  });
  latestRef.current = {
    active,
    transparentBg,
    motion,
    qualityTier,
    palette,
    nextPalette,
    remainingSec,
    clock,
    chorusEnergy,
    bpm,
    surface,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let gl: WebGL2RenderingContext | null = null;
    let program: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let ctx2d: CanvasRenderingContext2D | null = null;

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

    if (!gl || !program) {
      ctx2d = canvas.getContext('2d');
    }

    let rafId = 0;
    let simSec = 0;
    let smoothBeat = 0;
    let smoothChorus = 0;
    let lastTs = performance.now();

    const renderFrame = (forcedSec?: number) => {
      const p = latestRef.current;
      const { width, height, dpr } = resizeCanvasToParent(canvas, p.qualityTier, p.surface);
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      simSec = forcedSec !== undefined ? forcedSec : simSec + dt * Math.max(0.25, p.motion);
      const t = forcedSec !== undefined ? forcedSec : p.clock.isPlaying() ? p.clock.getTimeSec() : simSec;
      const rawBeat = computeBeatPulse(t, p.bpm);
      if (forcedSec !== undefined) {
        smoothBeat = rawBeat;
        smoothChorus = p.chorusEnergy;
      } else {
        const damp = 1 - Math.exp(-dt * 3.0);
        smoothBeat += (rawBeat - smoothBeat) * damp;
        smoothChorus += (p.chorusEnergy - smoothChorus) * damp;
      }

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

      const nextBlend =
        p.nextPalette && Number.isFinite(p.remainingSec) && p.remainingSec <= 10 && p.remainingSec >= 0
          ? Math.max(0, Math.min(1, (10 - p.remainingSec) / 10))
          : 0;

      const [ar, ag, ab] = hexToRgb(p.palette.porcelainGlow.accentGlow);
      const [nr, ng, nb] = hexToRgb(p.nextPalette?.porcelainGlow.accentGlow || p.palette.porcelainGlow.accentGlow);

      if (gl && program && vao) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.uniform2f(gl.getUniformLocation(program, 'u_res'), canvas.width, canvas.height);
        gl.uniform1f(gl.getUniformLocation(program, 'u_time'), t);
        gl.uniform1f(gl.getUniformLocation(program, 'u_beat'), smoothBeat);
        gl.uniform1f(gl.getUniformLocation(program, 'u_chorus'), smoothChorus);
        gl.uniform3f(gl.getUniformLocation(program, 'u_accent'), ar / 255, ag / 255, ab / 255);
        gl.uniform3f(gl.getUniformLocation(program, 'u_nextAccent'), nr / 255, ng / 255, nb / 255);
        gl.uniform1f(gl.getUniformLocation(program, 'u_nextBlend'), nextBlend);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2d) {
        ctx2d.save();
        ctx2d.scale(dpr, dpr);
        const grad = ctx2d.createLinearGradient(0, 0, width, height);
        grad.addColorStop(0, '#121114');
        grad.addColorStop(0.45, p.palette.porcelainGlow.surface);
        grad.addColorStop(1, '#09090b');
        ctx2d.fillStyle = grad;
        ctx2d.fillRect(0, 0, width, height);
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
  }, [active, surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="bg-layer-porcelain-fold"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
