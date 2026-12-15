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
  evaluateLetterpressStampSpring,
  formatTraditionalRollCode,
  packLetterpressGuillotineGrid,
  type LetterpressGridLayout,
} from '../phase2Kernels';

const LETTERPRESS_SERIF = '"Noto Serif SC", "Songti SC", "SimSun", Georgia, serif';

const LP_VERT_SRC = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

/**
 * Aurune 方案 01「活字印局 · Letterpress Matrix」 WebGL2 Paper Fiber + Ink Bleed + Page-Peel Pass
 * - Xuan-paper fiber micro-bump lighting
 * - Capillary noise ink bleed along pressed glyph contours (u_inkBleed)
 * - Diagonal flying-sheet page-peel curl on phrase exit (u_peel)
 * - Full premultiplied alpha output (`alpha: true`)
 */
const LP_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_plateTex;
uniform vec2 u_res;
uniform float u_inkBleed;
uniform float u_peel;
uniform float u_isLight;
uniform float u_beat;
uniform float u_time;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float fiberNoise(vec2 uv) {
  vec2 p = uv * vec2(190.0, 110.0);
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

void main() {
  vec2 uv = v_uv;
  float peel = clamp(u_peel, 0.0, 1.0);

  // Diagonal perspective sheet lift (bottom-right -> top-left) on phrase turn
  float diag = (1.0 - uv.x) * 0.58 + uv.y * 0.42;
  float curlOffset = peel * peel * (0.28 + 0.16 * sin(diag * 3.14159));
  vec2 sampleUv = uv + vec2(curlOffset * 0.65, -curlOffset * 0.42);

  if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) {
    outColor = vec4(0.0);
    return;
  }

  // Capillary xuan-paper fiber ink bleed jitter
  float fib = fiberNoise(sampleUv);
  float fib2 = fiberNoise(sampleUv * 2.1 + 3.7);
  vec2 bleedShift = (vec2(fib, fib2) - 0.5) * (u_inkBleed / max(320.0, min(u_res.x, u_res.y))) * 1.4;

  vec4 c0 = texture(u_plateTex, clamp(sampleUv, vec2(0.001), vec2(0.999)));
  vec4 cBleed = texture(u_plateTex, clamp(sampleUv + bleedShift, vec2(0.001), vec2(0.999)));

  // Combine crisp pressed core with subtle fibrous capillary ink spread
  vec4 col = mix(c0, max(c0, cBleed * 0.92), clamp(u_inkBleed * 0.24, 0.0, 0.42));

  // Paper fiber bump normal highlight + deboss edge shading
  float bump = (fib - 0.5) * 0.09 + (fib2 - 0.5) * 0.05;
  float peelShadow = 1.0 - peel * smoothstep(0.25, 0.95, diag) * 0.28;
  float peelAlpha = 1.0 - smoothstep(0.68, 1.0, peel);

  float finalAlpha = clamp(col.a * peelAlpha, 0.0, 1.0);
  vec3 premulRgb = col.rgb * (1.0 + bump * (u_isLight > 0.5 ? 0.75 : 1.05)) * peelShadow * peelAlpha;
  premulRgb += vec3(0.03 * u_beat) * finalAlpha;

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

/**
 * lyric_letterpress_matrix — Aurune 方案 01「活字印局 · Letterpress Matrix」
 * Guillotine lead-type grid + underdamped press spring (k=360, c=22) + ink roller sweep +
 * xuan-paper capillary bleed + chorus cinnabar double-overprint + flying-sheet page peel.
 */
export const LetterpressMatrixLayer: React.FC<LyricLayerProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const plateCanvas = document.createElement('canvas');
    const audioFilter = new AudioEnvelopeFilter();

    let gl: WebGL2RenderingContext | null = null;
    let program: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let plateTex: WebGLTexture | null = null;
    let ctx2dFallback: CanvasRenderingContext2D | null = null;
    let contextLost = false;
    let uniforms: {
      plateTex: WebGLUniformLocation | null;
      res: WebGLUniformLocation | null;
      inkBleed: WebGLUniformLocation | null;
      peel: WebGLUniformLocation | null;
      isLight: WebGLUniformLocation | null;
      beat: WebGLUniformLocation | null;
      time: WebGLUniformLocation | null;
    } | null = null;

    const releaseGl = () => {
      if (gl && !gl.isContextLost()) {
        if (plateTex) gl.deleteTexture(plateTex);
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        if (program) gl.deleteProgram(program);
      }
      plateTex = null;
      vbo = null;
      vao = null;
      program = null;
      uniforms = null;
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
          const vs = compileShader(gl, gl.VERTEX_SHADER, LP_VERT_SRC);
          const fs = compileShader(gl, gl.FRAGMENT_SHADER, LP_FRAG_SRC);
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
            plateTex = gl.createTexture();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            if (plateTex) {
              gl.bindTexture(gl.TEXTURE_2D, plateTex);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            }
            uniforms = {
              plateTex: gl.getUniformLocation(program, 'u_plateTex'),
              res: gl.getUniformLocation(program, 'u_res'),
              inkBleed: gl.getUniformLocation(program, 'u_inkBleed'),
              peel: gl.getUniformLocation(program, 'u_peel'),
              isLight: gl.getUniformLocation(program, 'u_isLight'),
              beat: gl.getUniformLocation(program, 'u_beat'),
              time: gl.getUniformLocation(program, 'u_time'),
            };
          }
        }
      } catch {
        gl = null;
        program = null;
      }
      if (!gl || !program) {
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
    let cachedGrid: LetterpressGridLayout | null = null;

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
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${sampled.timingRev}|${sampled.fontKey}`;
      if (lineKey !== cachedLineKey || !cachedGrid) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: audio.chorusEnergy });
        cachedGrid = packLetterpressGuillotineGrid(
          cachedTokens,
          Math.max(0, sampled.activeIdx),
          sampled.activeText,
          6,
          4
        );
      }

      const grid = cachedGrid;
      const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs, 300);
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);
      const cinnabar = '#c83e2b';
      const doubleOverprint = audio.chorusEnergy > 0.65 && p.qualityTier !== 'eco';

      if (plateCanvas.width !== canvas.width || plateCanvas.height !== canvas.height) {
        plateCanvas.width = canvas.width;
        plateCanvas.height = canvas.height;
      }
      const pctx = plateCanvas.getContext('2d');
      let maxBleedPx = 0;

      if (pctx && grid) {
        pctx.save();
        pctx.scale(dpr, dpr);
        pctx.clearRect(0, 0, width, height);

        const fsScale = Math.max(0.7, Math.min(1.25, p.fontScale ?? 1));
        const plateW = Math.min(width * 0.84, 960 * fsScale);
        const plateH = Math.min(height * 0.68, plateW * 0.62);
        const ox = (width - plateW) * 0.5;
        const oy = (height - plateH) * 0.5;
        const cellW = plateW / grid.cols;
        const cellH = plateH / grid.rows;

        // Subtle traditional double-rule woodblock / lead-plate border + fishtail ornament
        const borderCol = p.lightSurface ? 'rgba(28, 24, 20, 0.24)' : 'rgba(235, 224, 202, 0.22)';
        const gridLineCol = p.lightSurface ? 'rgba(28, 24, 20, 0.10)' : 'rgba(235, 224, 202, 0.09)';
        pctx.strokeStyle = borderCol;
        pctx.lineWidth = 2;
        pctx.strokeRect(ox - 10, oy - 10, plateW + 20, plateH + 20);
        pctx.lineWidth = 0.8;
        pctx.strokeRect(ox - 4, oy - 4, plateW + 8, plateH + 8);

        // Internal Swiss lead-plate cell grooves
        pctx.strokeStyle = gridLineCol;
        for (let c = 1; c < grid.cols; c++) {
          pctx.beginPath();
          pctx.moveTo(ox + c * cellW, oy);
          pctx.lineTo(ox + c * cellW, oy + plateH);
          pctx.stroke();
        }
        for (let r = 1; r < grid.rows; r++) {
          pctx.beginPath();
          pctx.moveTo(ox, oy + r * cellH);
          pctx.lineTo(ox + plateW, oy + r * cellH);
          pctx.stroke();
        }

        // Traditional monospace lead-type roll code (e.g., 卷○三 · 02:14)
        const rollCode = formatTraditionalRollCode(Math.max(0, sampled.activeIdx), t);
        pctx.font = '600 13px "JetBrains Mono", "Noto Serif SC", monospace';
        pctx.textAlign = 'left';
        pctx.textBaseline = 'bottom';
        pctx.fillStyle = hexToRgba(ink.primary, 0.58);
        pctx.fillText(`AURUNE 印局 · ${rollCode}`, ox, oy - 16);

        // Render each Guillotine lead-type block
        for (let i = 0; i < grid.blocks.length; i++) {
          const blk = grid.blocks[i];
          const st = tokenStates[i];
          if (!st) continue;

          const bx = ox + blk.col * cellW;
          const by = oy + blk.row * cellH;
          const bw = blk.colSpan * cellW;
          const bh = blk.rowSpan * cellH;
          const cx = bx + bw * 0.5;
          const cy = by + bh * 0.5;

          const chars = Array.from(blk.token.text);
          const fontPx =
            blk.orientation === 'horizontal'
              ? Math.round(Math.min(bh * 0.72, (bw * 0.86) / Math.max(1, chars.length)))
              : Math.round(Math.min(bw * 0.72, (bh * 0.86) / Math.max(1, chars.length)));
          const clampedPx = Math.max(20, Math.min(168, fontPx));
          const weight = blk.token.tier === 'hero' ? 900 : 700;

          const isLit = st.isActive || st.isSung;
          const sinceSec = st.sinceActivationMs >= 0 ? st.sinceActivationMs / 1000 : -1;
          const kin =
            isLit && !reducedMotion
              ? evaluateLetterpressStampSpring(Math.max(0.001, sinceSec), audio.vocal)
              : { scale: 1, inkSweep: isLit ? 1 : 0, inkBleedPx: isLit ? 1.4 : 0 };
          if (kin.inkBleedPx > maxBleedPx) maxBleedPx = kin.inkBleedPx;

          const drawBlockGlyphs = (fill: string, strokeOnly: boolean, offsetX = 0, offsetY = 0) => {
            pctx.font = `${weight} ${clampedPx}px ${sampled.fontCss}`;
            pctx.textAlign = 'center';
            pctx.textBaseline = 'middle';
            if (strokeOnly) {
              pctx.strokeStyle = fill;
              pctx.lineWidth = 1.25;
            } else {
              pctx.fillStyle = fill;
            }
            if (blk.orientation === 'vertical') {
              const step = clampedPx * 1.04;
              const startY = -((chars.length - 1) * step) * 0.5;
              for (let k = 0; k < chars.length; k++) {
                if (strokeOnly) pctx.strokeText(chars[k], offsetX, startY + k * step + offsetY);
                else pctx.fillText(chars[k], offsetX, startY + k * step + offsetY);
              }
            } else {
              if (strokeOnly) pctx.strokeText(blk.token.text, offsetX, offsetY, bw * 0.9);
              else pctx.fillText(blk.token.text, offsetX, offsetY, bw * 0.9);
            }
          };

          pctx.save();
          pctx.translate(cx, cy);

          // 1) Debossed dark metal groove pre-placement (T - 300ms anticipation)
          const grooveAlpha = isLit ? 0.12 : 0.22 + st.anticipationProgress * 0.14;
          pctx.globalAlpha = grooveAlpha;
          drawBlockGlyphs(ink.primary, true, 0, 1);

          // 2) Pressed inked impression with underdamped spring + ink roller clip sweep
          if (isLit) {
            pctx.globalAlpha = 1;
            const stampScale = kin.scale + audio.beatImpulse * 0.025;
            pctx.scale(stampScale, stampScale);

            pctx.save();
            // Clip along main axis for ink-roller sweep progression
            pctx.beginPath();
            if (blk.orientation === 'vertical') {
              pctx.rect(-bw * 0.5, -bh * 0.5, bw, bh * kin.inkSweep);
            } else {
              pctx.rect(-bw * 0.5, -bh * 0.5, bw * kin.inkSweep, bh);
            }
            pctx.clip();

            // Chorus double-color cinnabar overprint (3px offset)
            if (doubleOverprint) {
              pctx.globalAlpha = 0.72;
              drawBlockGlyphs(cinnabar, false, 3, 2);
              pctx.globalAlpha = 1;
            }

            const inkFill = blk.token.tier === 'hero' && audio.chorusEnergy > 0.72 ? cinnabar : ink.primary;
            drawBlockGlyphs(inkFill, false, 0, 0);
            pctx.restore();
          }

          pctx.restore();
        }

        // Chorus cinnabar leisure seal stamp (朱砂闲章) vibrating subtly on beatImpulse
        if (audio.chorusEnergy > 0.55) {
          const sealSize = 34;
          const sx = ox + plateW - sealSize - 8;
          const sy = oy + plateH - sealSize - 8;
          const sealScale = 1 + (reducedMotion ? 0 : audio.beatImpulse * 0.12);
          pctx.save();
          pctx.translate(sx + sealSize * 0.5, sy + sealSize * 0.5);
          pctx.scale(sealScale, sealScale);
          pctx.fillStyle = cinnabar;
          pctx.fillRect(-sealSize * 0.5, -sealSize * 0.5, sealSize, sealSize);
          pctx.strokeStyle = '#f8f2e8';
          pctx.lineWidth = 1.5;
          pctx.strokeRect(-sealSize * 0.5 + 3, -sealSize * 0.5 + 3, sealSize - 6, sealSize - 6);
          pctx.font = `700 18px ${sampled.fontCss}`;
          pctx.textAlign = 'center';
          pctx.textBaseline = 'middle';
          pctx.fillStyle = '#f8f2e8';
          pctx.fillText('韵', 0, 1);
          pctx.restore();
        }

        if (sampled.translation) {
          pctx.font = `500 ${Math.max(15, Math.round(18 * fsScale))}px ${sampled.fontCss}`;
          pctx.textAlign = 'center';
          pctx.textBaseline = 'top';
          pctx.fillStyle = hexToRgba(ink.primary, 0.78);
          pctx.fillText(sampled.translation, width * 0.5, Math.min(height - 34, oy + plateH + 20), plateW);
        }

        pctx.restore();
      }

      // Flying-sheet diagonal page peel during final 14% of phrase
      const peelProgress =
        !reducedMotion && p.qualityTier === 'ultra' && sampled.lineProgress > 0.88
          ? (sampled.lineProgress - 0.88) / 0.12
          : 0;

      if (gl && program && vao && plateTex && uniforms && !contextLost) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, plateTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, plateCanvas);

        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.uniform1i(uniforms.plateTex, 0);
        gl.uniform2f(uniforms.res, canvas.width, canvas.height);
        gl.uniform1f(
          uniforms.inkBleed,
          p.qualityTier === 'eco' ? 0.0 : p.qualityTier === 'ultra' ? maxBleedPx : maxBleedPx * 0.45
        );
        gl.uniform1f(uniforms.peel, p.qualityTier === 'eco' ? 0.0 : peelProgress);
        gl.uniform1f(uniforms.isLight, p.lightSurface ? 1.0 : 0.0);
        gl.uniform1f(uniforms.beat, p.qualityTier === 'eco' ? 0.0 : audio.beatImpulse);
        gl.uniform1f(uniforms.time, t);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2dFallback) {
        ctx2dFallback.clearRect(0, 0, canvas.width, canvas.height);
        ctx2dFallback.drawImage(plateCanvas, 0, 0);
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
      plateCanvas.width = 0;
      plateCanvas.height = 0;
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="lyric-layer-letterpress-matrix"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
