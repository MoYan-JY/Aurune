// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef } from 'react';
import { resizeCanvasToParent } from '../../backgrounds/bgLayerTypes';
import { hexToRgba } from '../../modes/stageModeUtils';
import { getInkColors, sampleLayerLyrics, type LyricLayerProps, shouldSkipPausedLyricLayerFrame } from '../lyricLayerTypes';
import {
  AudioEnvelopeFilter,
  GlyphAtlasPool,
  SpringCameraRig,
  evaluateTokenStates,
  resolveStagePaletteUniforms,
  tokenizeSampledLyricState,
  type LyricToken,
} from '../../core';
import {
  findNearestVoronoiCell,
  generateVoronoiSites,
  type VoronoiSite,
} from '../phase1Kernels';

const PRISM_FONT = '"Noto Serif SC", "Songti SC", "Noto Sans SC", serif';
const MAX_SITES = 26;

const PRISM_VERT_SRC = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

/**
 * Aurune 「碎镜折光 · Prism Fracture」 WebGL2 Voronoi Refraction Shader
 * - Up to 26 dynamic Voronoi crystal facets (26 ultra / 16 balanced / 8 eco)
 * - Spring-driven fracture aggregation displacement (u_fractureAmp)
 * - Differential RGB 3-channel refraction (R: 1.05x, G: 1.00x, B: 0.95x) on active lyric facet
 * - Facet bevel specular edge extraction + 240ms diagonal sweep sheen
 * - Full premultiplied alpha transparency preservation (`alpha: true`)
 */
const PRISM_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_sceneTex;
uniform vec2 u_res;
uniform float u_time;
uniform int u_siteCount;
uniform vec4 u_sites[${MAX_SITES}]; // xy = pos, zw = facet normal
uniform int u_activeCell;
uniform float u_fractureAmp;
uniform float u_subBass;
uniform float u_high;
uniform float u_beat;
uniform float u_sweepProgress;
uniform float u_glowScale;
uniform float u_isEco;
uniform float u_isLight;
uniform vec3 u_accent;

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(1.0, u_res.y);

  // Locate nearest & second-nearest Voronoi crystal facet
  float bestD = 1e9;
  float secondD = 1e9;
  int bestIdx = 0;
  vec2 bestNormal = vec2(0.0);
  vec2 bestPos = vec2(0.5);

  for (int i = 0; i < ${MAX_SITES}; i++) {
    if (i >= u_siteCount) break;
    vec4 s = u_sites[i];
    vec2 diff = (uv - s.xy) * vec2(aspect, 1.0);
    float d = length(diff);
    if (d < bestD) {
      secondD = bestD;
      bestD = d;
      bestIdx = i;
      bestPos = s.xy;
      bestNormal = s.zw;
    } else if (d < secondD) {
      secondD = d;
    }
  }

  float edgeDist = secondD - bestD;
  bool isActiveFacet = (bestIdx == u_activeCell);

  // Facet refraction offset: spring fracture aggregation + subBass micro-tremor
  float amp = u_fractureAmp + u_subBass * 0.0055;
  vec2 baseOffset = bestNormal * amp;

  vec3 rgb;
  float alpha;

  if (u_isEco > 0.5) {
    // Eco tier: lightweight single-channel geometric shard refraction
    vec2 p = clamp(uv + baseOffset, vec2(0.001), vec2(0.999));
    vec4 s = texture(u_sceneTex, p);
    rgb = s.rgb;
    alpha = s.a;
  } else {
    // Balanced / Ultra: R(1.05x) / G(1.00x) / B(0.95x) prism refraction + active facet dispersion burst
    float activeDisp = isActiveFacet ? (0.0065 + u_beat * 0.008) : (0.0012 + u_beat * 0.0022);
    vec2 rOff = baseOffset * 1.05 + bestNormal * activeDisp;
    vec2 gOff = baseOffset;
    vec2 bOff = baseOffset * 0.95 - bestNormal * activeDisp;

    vec4 sR = texture(u_sceneTex, clamp(uv + rOff, vec2(0.001), vec2(0.999)));
    vec4 sG = texture(u_sceneTex, clamp(uv + gOff, vec2(0.001), vec2(0.999)));
    vec4 sB = texture(u_sceneTex, clamp(uv + bOff, vec2(0.001), vec2(0.999)));

    rgb = vec3(sR.r, sG.g, sB.b);
    alpha = max(max(sR.a, sG.a), sB.a);
  }

  // Crisp Voronoi prism bevel line highlight driven by high-frequency sparkle & fracture
  float bevelMask = 1.0 - smoothstep(0.0015, 0.011, edgeDist);
  float shimmer = 0.45 + 0.55 * sin(float(bestIdx) * 2.7 + u_time * 3.4 + uv.x * 9.0);
  float bevelIntensity = bevelMask * (0.14 + u_high * 0.34 * shimmer + u_fractureAmp * 4.2) * u_glowScale;

  // 240ms diagonal white specular sweep across active crystal facet
  float sweepGlow = 0.0;
  if (isActiveFacet && u_sweepProgress > 0.001 && u_sweepProgress < 0.999) {
    vec2 local = uv - bestPos;
    float diagCoord = local.x * 0.8 + local.y * 0.6;
    float sweepPos = mix(-0.22, 0.22, u_sweepProgress);
    float sd = (diagCoord - sweepPos) / 0.045;
    sweepGlow = exp(-(sd * sd)) * (1.0 - u_sweepProgress) * 0.58 * u_glowScale;
  }

  vec3 specTint = u_isLight > 0.5 ? mix(u_accent, vec3(1.0), 0.35) : mix(vec3(1.0), u_accent, 0.25);
  float textPresence = smoothstep(0.02, 0.22, alpha);
  float fxAlpha = clamp((bevelIntensity * 0.42 + sweepGlow * 0.55) * (0.28 + textPresence * 0.72), 0.0, 0.85);

  // Input texture is uploaded premultiplied -> keep premultiplied RGB intact (zero dark fringe on light surfaces)
  float finalAlpha = clamp(max(alpha, fxAlpha * 0.65), 0.0, 1.0);
  vec3 premulRgb = rgb + specTint * (bevelIntensity * 0.52 + sweepGlow) * finalAlpha;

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
 * lyric_prism_fracture — Aurune 方案 02「碎镜折光 · Prism Fracture」
 * Voronoi crystal facet refraction + per-token RGB 3-channel dispersion + bevel specular sweep.
 */
export const PrismFractureLayer: React.FC<LyricLayerProps> = (props) => {
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const canvas = glCanvasRef.current;
    if (!canvas) return;

    const sceneCanvas = document.createElement('canvas');
    const audioFilter = new AudioEnvelopeFilter();
    const springRig = new SpringCameraRig('smooth');
    const glyphPool = new GlyphAtlasPool({ maxEntries: 64 });

    let gl: WebGL2RenderingContext | null = null;
    let program: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let sceneTex: WebGLTexture | null = null;
    let ctx2dFallback: CanvasRenderingContext2D | null = null;
    let contextLost = false;

    let uniforms: {
      sceneTex: WebGLUniformLocation | null;
      res: WebGLUniformLocation | null;
      time: WebGLUniformLocation | null;
      siteCount: WebGLUniformLocation | null;
      sites: WebGLUniformLocation | null;
      activeCell: WebGLUniformLocation | null;
      fractureAmp: WebGLUniformLocation | null;
      subBass: WebGLUniformLocation | null;
      high: WebGLUniformLocation | null;
      beat: WebGLUniformLocation | null;
      sweepProgress: WebGLUniformLocation | null;
      glowScale: WebGLUniformLocation | null;
      isEco: WebGLUniformLocation | null;
      isLight: WebGLUniformLocation | null;
      accent: WebGLUniformLocation | null;
    } | null = null;

    const releaseGl = () => {
      if (gl && !gl.isContextLost()) {
        if (sceneTex) gl.deleteTexture(sceneTex);
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        if (program) gl.deleteProgram(program);
      }
      sceneTex = null;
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
          const vs = compileShader(gl, gl.VERTEX_SHADER, PRISM_VERT_SRC);
          const fs = compileShader(gl, gl.FRAGMENT_SHADER, PRISM_FRAG_SRC);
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
            sceneTex = gl.createTexture();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

            if (sceneTex) {
              gl.bindTexture(gl.TEXTURE_2D, sceneTex);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
              gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            }

            uniforms = {
              sceneTex: gl.getUniformLocation(program, 'u_sceneTex'),
              res: gl.getUniformLocation(program, 'u_res'),
              time: gl.getUniformLocation(program, 'u_time'),
              siteCount: gl.getUniformLocation(program, 'u_siteCount'),
              sites: gl.getUniformLocation(program, 'u_sites'),
              activeCell: gl.getUniformLocation(program, 'u_activeCell'),
              fractureAmp: gl.getUniformLocation(program, 'u_fractureAmp'),
              subBass: gl.getUniformLocation(program, 'u_subBass'),
              high: gl.getUniformLocation(program, 'u_high'),
              beat: gl.getUniformLocation(program, 'u_beat'),
              sweepProgress: gl.getUniformLocation(program, 'u_sweepProgress'),
              glowScale: gl.getUniformLocation(program, 'u_glowScale'),
              isEco: gl.getUniformLocation(program, 'u_isEco'),
              isLight: gl.getUniformLocation(program, 'u_isLight'),
              accent: gl.getUniformLocation(program, 'u_accent'),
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
    let prismPhase = 0;
    let lastTs = performance.now();
    let cachedLineKey = '';
    let cachedTokens: LyricToken[] = [];
    let cachedSiteCount = 0;
    let baseSites: VoronoiSite[] = [];
    const packedSites = new Float32Array(MAX_SITES * 4);
    let beatArmed = true;
    let lastBeatImpulseSec = -10;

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
        prismPhase = forcedSec * 0.45 * motionFactor;
      } else {
        prismPhase += dt * motionFactor * (0.4 + audio.mid * 0.25);
      }

      // Select Voronoi facet count by qualityTier: 26 ultra / 16 balanced / 8 eco
      const targetSites =
        p.qualityTier === 'eco'
          ? 8
          : p.qualityTier === 'balanced' || p.qualityTier === 'still'
            ? 16
            : Math.min(MAX_SITES, Math.max(14, Math.round(26 * (p.densityScale ?? 1))));

      if (targetSites !== cachedSiteCount || baseSites.length === 0) {
        cachedSiteCount = targetSites;
        baseSites = generateVoronoiSites(targetSites, 202604);
      }

      const sampled = sampleLayerLyrics(p.clock, simSec, p.surface, p.overrideLyrics, p.overrideTrack);
      const prismFont = sampled.fontCss || PRISM_FONT;
      const lineKey = `${sampled.activeIdx}|${sampled.activeText}|${sampled.timingRev}|${sampled.fontKey}`;
      if (lineKey !== cachedLineKey) {
        cachedLineKey = lineKey;
        cachedTokens = tokenizeSampledLyricState(sampled, { chorusEnergy: audio.chorusEnergy });
        // Trigger crisp crystal shatter-in -> critically damped convergence (28px -> 0px over ~320ms)
        if (!reducedMotion) {
          springRig.state.pos[0] = 28; // fracture offset px
          springRig.state.vel[0] = 0;
          springRig.setTarget({ pos: [0, 0, 0], zoom: 1.0, mode: 'smooth' }, { reducedMotion, motion: p.motion });
        } else {
          springRig.setTarget({ pos: [0, 0, 0], zoom: 1.0, mode: 'smooth' }, { reducedMotion: true });
          springRig.snapToTarget();
        }
      }

      // Beat impact zoom punch (hysteresis + 480ms cooldown prevents audio threshold chatter on mobile!)
      if (audio.beatImpulse < 0.42) {
        beatArmed = true;
      } else if (beatArmed && audio.beatImpulse > 0.74 && t - lastBeatImpulseSec >= 0.48 && !reducedMotion) {
        beatArmed = false;
        lastBeatImpulseSec = t;
        springRig.applyImpulse({ zoomVel: 0.18 }, { reducedMotion, motion: p.motion });
      }
      const rigState = springRig.step(dt, { reducedMotion, motion: p.motion });

      // Exit shatter burst at end of line (> 90% progress)
      const exitBurstPx =
        !reducedMotion && sampled.lineProgress > 0.9
          ? ((sampled.lineProgress - 0.9) / 0.1) * 34
          : 0;
      const fractureAmpUv = Math.max(0, (rigState.pos[0] + exitBurstPx) / Math.max(480, width));

      const tokenStates = evaluateTokenStates(cachedTokens, sampled.effectiveMs, 260);
      const ink = getInkColors(p.lightSurface, p.palette, p.themeAccent);

      // 1) Pass 1: Render sharp typography + 2.6x low-opacity giant echo into offscreen sceneCanvas
      if (sceneCanvas.width !== canvas.width || sceneCanvas.height !== canvas.height) {
        sceneCanvas.width = canvas.width;
        sceneCanvas.height = canvas.height;
      }
      const sctx = sceneCanvas.getContext('2d');
      let activeTokenUvX = 0.5;
      let activeTokenUvY = 0.5;
      let sweepProgress = 1;

      if (sctx) {
        sctx.save();
        sctx.scale(dpr, dpr);
        sctx.clearRect(0, 0, width, height);

        const cx = width * 0.5;
        const cy = height * 0.5;
        const handheldRoll = reducedMotion ? 0 : Math.sin(prismPhase * 0.9) * ((0.8 * Math.PI) / 180);
        const zoom = reducedMotion ? 1 : Math.max(0.95, Math.min(1.08, rigState.zoom));

        sctx.translate(cx, cy);
        sctx.rotate(handheldRoll);
        sctx.scale(zoom, zoom);

        const fsScale = p.fontScale ?? 1;
        const heroPx = Math.round(Math.min(136, Math.max(52, width * 0.08)) * fsScale);
        const subPx = Math.round(heroPx * 0.54);

        // 2.6x giant low-opacity background echo of primary hero word
        const heroTok = cachedTokens.find((tk) => tk.tier === 'hero') ?? cachedTokens[0];
        if (heroTok) {
          sctx.save();
          sctx.font = `900 ${Math.round(heroPx * 2.25)}px ${prismFont}`;
          sctx.textAlign = 'center';
          sctx.textBaseline = 'middle';
          sctx.fillStyle = hexToRgba(ink.primary, 0.09 + audio.chorusEnergy * 0.04);
          sctx.fillText(heroTok.text, 0, -heroPx * 0.06, width * 0.92);
          sctx.restore();
        }

        // Measure & center horizontal token row using GlyphAtlasPool (zero shadowBlur!)
        const entries = cachedTokens.map((tok, idx) => {
          const st = tokenStates[idx];
          const fontPx = tok.tier === 'hero' ? heroPx : subPx;
          const isLit = Boolean(st?.isActive || st?.isSung);
          const entry = glyphPool.acquire({
            text: tok.text,
            fontSizePx: fontPx,
            fontWeight: tok.tier === 'hero' ? 800 : 500,
            fontFamily: prismFont,
            color: isLit ? ink.primary : ink.secondary,
            direction: 'horizontal',
            dpr,
          });
          return { tok, st, entry, fontPx };
        });

        const totalLogicalW = entries.reduce((acc, e) => acc + e.entry.logicalWidth, 0);
        const fitScale = totalLogicalW > width * 0.84 ? (width * 0.84) / totalLogicalW : 1;
        let cursorX = -totalLogicalW * 0.5 * fitScale;

        for (const item of entries) {
          const drawW = item.entry.logicalWidth * fitScale;
          const drawH = item.entry.logicalHeight * fitScale;
          const centerX = cursorX + drawW * 0.5;
          const isLit = Boolean(item.st?.isActive || item.st?.isSung);
          const alpha = isLit ? 1.0 : 0.26 + (item.st?.anticipationProgress ?? 0) * 0.16;

          if (item.st?.isActive) {
            activeTokenUvX = Math.max(0.08, Math.min(0.92, (cx + centerX) / Math.max(1, width)));
            activeTokenUvY = 0.5;
            sweepProgress = Math.max(0, Math.min(1, item.st.sinceActivationMs / 240));
          }

          sctx.save();
          sctx.globalAlpha = alpha;
          sctx.drawImage(
            item.entry.canvas as unknown as CanvasImageSource,
            centerX - drawW * 0.5,
            -drawH * 0.5,
            drawW,
            drawH
          );
          sctx.restore();
          cursorX += drawW;
        }

        if (sampled.translation) {
          const transPx = Math.max(15, Math.round(subPx * 0.52));
          sctx.font = `500 ${transPx}px ${prismFont}`;
          sctx.textAlign = 'center';
          sctx.textBaseline = 'middle';
          sctx.fillStyle = hexToRgba(ink.primary, 0.8);
          sctx.fillText(sampled.translation, 0, heroPx * 0.84, width * 0.78);
        }

        sctx.restore();
      }

      // 2) Pass 2: WebGL2 Voronoi Refraction + RGB 3-Channel Dispersion + Specular Prism Bevels
      if (gl && program && vao && sceneTex && uniforms && !contextLost) {
        const dynamicDrift = p.qualityTier === 'ultra' && !reducedMotion ? 0.022 : 0;
        const liveSites: VoronoiSite[] = baseSites.map((s, idx) => {
          const sx = Math.max(0.03, Math.min(0.97, s.x + Math.sin(prismPhase * 0.65 + s.phase) * dynamicDrift));
          const sy = Math.max(0.04, Math.min(0.96, s.y + Math.cos(prismPhase * 0.52 + s.phase * 1.3) * dynamicDrift));
          packedSites[idx * 4] = sx;
          packedSites[idx * 4 + 1] = sy;
          packedSites[idx * 4 + 2] = s.normalX;
          packedSites[idx * 4 + 3] = s.normalY;
          return { ...s, x: sx, y: sy };
        });

        // Flip Y for WebGL UV space (origin bottom-left)
        const activeLookup = findNearestVoronoiCell(activeTokenUvX, 1 - activeTokenUvY, liveSites);
        const pal = resolveStagePaletteUniforms(p.palette, p.themeAccent, p.lightSurface);

        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sceneCanvas);

        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.uniform1i(uniforms.sceneTex, 0);
        gl.uniform2f(uniforms.res, canvas.width, canvas.height);
        gl.uniform1f(uniforms.time, prismPhase);
        gl.uniform1i(uniforms.siteCount, liveSites.length);
        gl.uniform4fv(uniforms.sites, packedSites);
        gl.uniform1i(uniforms.activeCell, activeLookup.cellIndex);
        gl.uniform1f(uniforms.fractureAmp, fractureAmpUv);
        gl.uniform1f(uniforms.subBass, audio.subBass);
        gl.uniform1f(uniforms.high, audio.high);
        gl.uniform1f(uniforms.beat, audio.beatImpulse);
        gl.uniform1f(uniforms.sweepProgress, sweepProgress);
        gl.uniform1f(uniforms.glowScale, p.glowScale ?? 1);
        gl.uniform1f(uniforms.isEco, p.qualityTier === 'eco' ? 1.0 : 0.0);
        gl.uniform1f(uniforms.isLight, p.lightSurface ? 1.0 : 0.0);
        gl.uniform3fv(uniforms.accent, pal.accent);

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2dFallback) {
        ctx2dFallback.clearRect(0, 0, canvas.width, canvas.height);
        ctx2dFallback.drawImage(sceneCanvas, 0, 0);
      }
    };

    const pauseGate = { painted: false, sig: '' };
    const loop = () => {
      const p = latestRef.current;
      if (p.active && p.surface !== 'video_export') {
        rafId = requestAnimationFrame(loop);
        if (shouldSkipPausedLyricLayerFrame(glCanvasRef.current, p, pauseGate)) return;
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
      glyphPool.dispose();
      sceneCanvas.width = 0;
      sceneCanvas.height = 0;
    };
  }, [props.active, props.surface]);

  return (
    <canvas
      ref={glCanvasRef}
      data-testid="lyric-layer-prism-fracture"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
    />
  );
};
