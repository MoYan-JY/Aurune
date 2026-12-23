// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import type { QualityTier } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';
import { shouldSkipThrottledFrame } from './stagePerfGovernor';

interface AmbientSilkShaderProps {
  active: boolean;
  coverUrl: string;
  themeAccent?: string;
  useCoverPalette?: boolean;
  motion: number;
  qualityTier: QualityTier;
}

function buildSilkPaletteFromAccent(
  hex: string
): [[number, number, number], [number, number, number], [number, number, number], [number, number, number]] {
  const clean = (hex || '#e6c37a').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  const r = Number.isNaN(n) ? 230 / 255 : ((n >> 16) & 255) / 255;
  const g = Number.isNaN(n) ? 195 / 255 : ((n >> 8) & 255) / 255;
  const b = Number.isNaN(n) ? 122 / 255 : (n & 255) / 255;
  return [
    [r * 0.025, g * 0.025, b * 0.025],
    [r * 0.14, g * 0.14, b * 0.14],
    [r * 0.30, g * 0.30, b * 0.30],
    [Math.min(1, r * 0.86 + 0.06), Math.min(1, g * 0.86 + 0.06), Math.min(1, b * 0.86 + 0.06)],
  ];
}

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Original GPU Silk Fluid Shader driven by 4 cover-extracted palette colors + audio warmth
const FRAG_SRC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_uv;
uniform float u_time;
uniform float u_energy;
uniform vec3 u_c0;
uniform vec3 u_c1;
uniform vec3 u_c2;
uniform vec3 u_c3;

float hash(vec2 p) {
  // FP16-safe hash (avoids sin()*43758.5453 overflow/quantization flicker on Android Adreno/Mali GPUs)
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.02 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = v_uv;
  float t = u_time * 0.14;
  vec2 q = vec2(fbm(uv * 2.1 + vec2(t, t * 0.6)), fbm(uv * 2.1 + vec2(4.2 - t * 0.5, 1.3)));
  vec2 r = vec2(fbm(uv * 2.6 + 1.8 * q + vec2(1.7, 9.2) + t * 0.4), fbm(uv * 2.4 + 1.6 * q - t * 0.35));
  float f = fbm(uv * 1.9 + r + u_energy * 0.12);

  vec3 col = mix(u_c0, u_c1, smoothstep(0.15, 0.62, f));
  col = mix(col, u_c2, smoothstep(0.35, 0.85, length(q)));
  col = mix(col, u_c3, smoothstep(0.55, 0.96, r.x) * (0.48 + u_energy * 0.32));

  // Silky luminous ribbon highlight
  float ribbon = pow(clamp(1.0 - abs(f - 0.52) * 3.4, 0.0, 1.0), 2.4);
  col += u_c3 * ribbon * (0.22 + u_energy * 0.25);

  // Deep harbor vignette for lyric legibility
  float dist = distance(uv, vec2(0.5));
  col *= smoothstep(1.15, 0.22, dist);
  gl_FragColor = vec4(col, 1.0);
}
`;

function extractFourPaletteColors(
  imageUrl: string,
  cb: (colors: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]]) => void
): void {
  // Default luxury black-gold obsidian silk palette
  const fallback: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]] = [
    [0.01, 0.008, 0.006],
    [0.1, 0.08, 0.048],
    [0.2, 0.16, 0.09],
    [0.62, 0.5, 0.28],
  ];
  if (!imageUrl) {
    cb(fallback);
    return;
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const c = document.createElement('canvas');
      c.width = 24;
      c.height = 24;
      const ctx = c.getContext('2d');
      if (!ctx) return cb(fallback);
      ctx.drawImage(img, 0, 0, 24, 24);
      const data = ctx.getImageData(0, 0, 24, 24).data;
      const sampleQuadrant = (x0: number, y0: number): [number, number, number] => {
        let r = 0, g = 0, b = 0, cnt = 0;
        for (let y = y0; y < y0 + 12; y++) {
          for (let x = x0; x < x0 + 12; x++) {
            const idx = (y * 24 + x) * 4;
            r += data[idx] / 255;
            g += data[idx + 1] / 255;
            b += data[idx + 2] / 255;
            cnt++;
          }
        }
        return [r / cnt, g / cnt, b / cnt];
      };
      const q0 = sampleQuadrant(0, 0);
      const q1 = sampleQuadrant(12, 0);
      const q2 = sampleQuadrant(0, 12);
      const q3 = sampleQuadrant(12, 12);
      // Boost chromatic richness so low-saturation covers still bloom into luminous silk folds
      const enrich = (c3: [number, number, number], factor: number, satBoost: number): [number, number, number] => {
        const avg = (c3[0] + c3[1] + c3[2]) / 3;
        return [
          Math.max(0, Math.min(1, (avg + (c3[0] - avg) * satBoost) * factor)),
          Math.max(0, Math.min(1, (avg + (c3[1] - avg) * satBoost) * factor)),
          Math.max(0, Math.min(1, (avg + (c3[2] - avg) * satBoost) * factor)),
        ];
      };
      cb([
        enrich(q0, 0.58, 1.8),
        enrich(q1, 1.15, 2.2),
        enrich(q2, 1.05, 1.9),
        [
          Math.min(1, enrich(q3, 1.25, 2.3)[0] + 0.18),
          Math.min(1, enrich(q3, 1.15, 2.1)[1] + 0.09),
          Math.min(1, enrich(q3, 1.05, 1.8)[2] + 0.04),
        ],
      ]);
    } catch {
      cb(fallback);
    }
  };
  img.onerror = () => cb(fallback);
  img.src = imageUrl;
}

export const AmbientSilkShader: React.FC<AmbientSilkShaderProps> = ({
  active,
  coverUrl,
  themeAccent = '#e6c37a',
  useCoverPalette = false,
  motion,
  qualityTier,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sampleAudioMetrics = usePlayerStore((s) => s.sampleAudioMetrics);
  const targetPaletteRef = useRef<[number[], number[], number[], number[]]>(
    buildSilkPaletteFromAccent(themeAccent)
  );
  const paletteVersionRef = useRef(0);

  useEffect(() => {
    if (!useCoverPalette) {
      targetPaletteRef.current = buildSilkPaletteFromAccent(themeAccent);
      paletteVersionRef.current += 1;
      return;
    }
    extractFourPaletteColors(coverUrl, (cols) => {
      targetPaletteRef.current = cols;
      paletteVersionRef.current += 1;
    });
  }, [coverUrl, themeAccent, useCoverPalette]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active) return;

    const gl = canvas.getContext('webgl', { alpha: false, antialias: false });
    if (!gl || gl.isContextLost()) return;

    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = vs && fs ? gl.createProgram() : null;
    if (!vs || !fs || !prog) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return;
    }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    if (!buf) {
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const loc = gl.getAttribLocation(prog, 'a_pos');
    if (loc < 0) {
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return;
    }
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uEnergy = gl.getUniformLocation(prog, 'u_energy');
    const uC = [
      gl.getUniformLocation(prog, 'u_c0'),
      gl.getUniformLocation(prog, 'u_c1'),
      gl.getUniformLocation(prog, 'u_c2'),
      gl.getUniformLocation(prog, 'u_c3'),
    ];

    const curPalette = targetPaletteRef.current.map((c) => [...c]);

    let rafId = 0;
    let lastTs = 0;
    let lastClockMs = performance.now();
    let simTimeSec = 0;
    let smoothEnergy = 0.12;
    let renderedVersion = -1;
    let pausedPainted = false;
    const minFrameMs = qualityTier === 'eco' ? 31.0 : 28.0;

    const resize = () => {
      // Smooth fluid shader upscales cleanly via GPU bilinear filtering; capping internal buffer slashes GPU load
      const scale = qualityTier === 'ultra' ? 0.45 : 0.32;
      canvas.width = Math.max(256, Math.min(768, Math.round(window.innerWidth * scale)));
      canvas.height = Math.max(144, Math.min(432, Math.round(window.innerHeight * scale)));
      gl.viewport(0, 0, canvas.width, canvas.height);
      renderedVersion = -1;
      pausedPainted = false;
    };
    resize();
    window.addEventListener('resize', resize);

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      if (typeof document !== 'undefined' && document.hidden) return;
      const versionChanged = renderedVersion !== paletteVersionRef.current;
      if (qualityTier === 'still' && lastTs > 0 && !versionChanged) return;
      const livePlaying = usePlayerStore.getState().playing;

      // Complete pause-freeze: once the paused frame is painted (and palette hasn't changed), 0% GPU!
      let frameDtSec = 0.016;
      if (!livePlaying) {
        lastClockMs = now;
        if (pausedPainted && !versionChanged) return;
        pausedPainted = true;
      } else {
        pausedPainted = false;
        if (!versionChanged && shouldSkipThrottledFrame(now, lastTs, minFrameMs)) return;
        frameDtSec = Math.min(0.05, Math.max(0.001, (now - lastClockMs) / 1000));
        lastClockMs = now;
        simTimeSec += frameDtSec * Math.max(0.15, motion);
      }
      lastTs = now;

      // Instant snap on still/paused mode & responsive morphing on active playback when theme color changes
      const target = targetPaletteRef.current;
      const blend = qualityTier === 'still' || !livePlaying ? 1.0 : versionChanged ? 0.45 : 0.12;
      renderedVersion = paletteVersionRef.current;
      for (let i = 0; i < 4; i++) {
        for (let k = 0; k < 3; k++) {
          curPalette[i][k] += (target[i][k] - curPalette[i][k]) * blend;
        }
        gl.uniform3fv(uC[i], curPalette[i]);
      }

      const audio = livePlaying ? sampleAudioMetrics() : { energy: 0.12, bass: 0, mid: 0, treble: 0 };
      const energyAlpha = livePlaying ? 1 - Math.exp(-frameDtSec / 0.24) : 0.2;
      smoothEnergy += (audio.energy - smoothEnergy) * energyAlpha;
      gl.uniform1f(uTime, simTimeSec);
      gl.uniform1f(uEnergy, smoothEnergy);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [active, motion, qualityTier, sampleAudioMetrics]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="ambient-silk-stage"
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        pointerEvents: 'none',
      }}
    />
  );
};
