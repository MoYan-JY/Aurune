// SPDX-License-Identifier: GPL-3.0-only

import type { QualityTier } from '@meloharbor/shared';
import { hexToRgb, type EditorialPaletteBundle } from '../../utils/coverPalette';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { isAndroidRuntimeHost, resolveSmartDpr } from '../stagePerfGovernor';

/** Unified normalized RGB [0..1] shader palette uniforms bridging Aurune EditorialPaletteBundle. */
export interface StagePaletteUniforms {
  bgDeep: [number, number, number];
  bgMid: [number, number, number];
  bgHighlight: [number, number, number];
  inkPrimary: [number, number, number];
  inkMuted: [number, number, number];
  accent: [number, number, number];
  chromaCyan: [number, number, number];
  chromaRed: [number, number, number];
  isLightSurface: boolean;
}

function rgb01(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex);
  return [r / 255, g / 255, b / 255];
}

/** Converts an Aurune `EditorialPaletteBundle` + theme accent into normalized GLSL vec3 uniforms. */
export function resolveStagePaletteUniforms(
  palette: EditorialPaletteBundle,
  themeAccent: string,
  isLightSurface: boolean
): StagePaletteUniforms {
  if (isLightSurface) {
    return {
      bgDeep: rgb01(palette.morandiPaper.bg),
      bgMid: rgb01(palette.morandiPaper.surface),
      bgHighlight: rgb01(palette.morandiPaper.accentGlow),
      inkPrimary: rgb01(palette.morandiPaper.primaryText),
      inkMuted: rgb01(palette.morandiPaper.secondaryText),
      accent: rgb01(palette.morandiPaper.accent),
      chromaCyan: [0.12, 0.78, 0.92],
      chromaRed: [0.94, 0.24, 0.56],
      isLightSurface: true,
    };
  }
  return {
    bgDeep: rgb01(palette.porcelainGlow.bg),
    bgMid: rgb01(palette.porcelainGlow.surface),
    bgHighlight: rgb01(palette.porcelainGlow.accentGlow),
    inkPrimary: rgb01(palette.porcelainGlow.primaryText),
    inkMuted: rgb01(palette.porcelainGlow.secondaryText),
    accent: rgb01(themeAccent || palette.porcelainGlow.accent),
    chromaCyan: [0.15, 0.91, 1.0],
    chromaRed: [1.0, 0.23, 0.66],
    isLightSurface: false,
  };
}

export interface PostComposeParams {
  timeSec: number;
  qualityTier: QualityTier;
  /** Preserve premultiplied alpha transparency for OBS / desktop overlay / video export. */
  transparentOutput?: boolean;
  /** Optional explicit DPR multiplier override (0.5..2.0). */
  dprScale?: number;
  /** Dual-Kawase bloom intensity [0..2.0], 0 bypasses bloom pyramid cleanly. */
  bloomStrength?: number;
  /** Bloom bright-pass threshold [0..1] (default 0.52). */
  bloomThreshold?: number;
  /** Horizontal transient RGB chromatic aberration amplitude in UV units (0..0.025). */
  chromaOffset?: number;
  /** Optional UV focus point [0..1, 0..1] for localized per-token CA. */
  chromaFocus?: [number, number];
  /** Focus radius in UV units; <= 0 applies uniform horizontal CA across the frame. */
  chromaRadius?: number;
  /** 10fps quantized hand-drawn line boil UV displacement amplitude (0..0.008). */
  boilAmp?: number;
  /** Quantized boil cadence in fps (default 10.0). */
  boilFps?: number;
  /** 45° fwidth()-antialiased halftone dot overlay strength [0..1]. */
  halftoneStrength?: number;
  /** Halftone screen dot pitch in physical pixels (default 7.5). */
  halftonePitchPx?: number;
  /** Cross-weave linen canvas texture overlay strength [0..1]. */
  linenStrength?: number;
  /** Micro film-grain overlay strength [0..0.25]. */
  grainStrength?: number;
}

export const POST_VERT_SRC = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

/** Dual-Kawase Downsample Pass (with optional bright-pass extraction on level 0). */
export const KAWASE_DOWN_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform vec2 u_halfPixel;
uniform float u_threshold;
uniform float u_extractBright;

vec4 softBright(vec4 c, float thresh) {
  if (u_extractBright < 0.5) return c;
  float luma = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  float knee = smoothstep(thresh, thresh + 0.35, luma);
  return vec4(c.rgb * knee, c.a * knee);
}

void main() {
  vec4 sum = softBright(texture(u_tex, v_uv), u_threshold) * 4.0;
  sum += softBright(texture(u_tex, v_uv - u_halfPixel), u_threshold);
  sum += softBright(texture(u_tex, v_uv + u_halfPixel), u_threshold);
  sum += softBright(texture(u_tex, v_uv + vec2(u_halfPixel.x, -u_halfPixel.y)), u_threshold);
  sum += softBright(texture(u_tex, v_uv - vec2(u_halfPixel.x, -u_halfPixel.y)), u_threshold);
  outColor = sum * 0.125;
}`;

/** Dual-Kawase 8-Tap Tent-Filter Upsample Pass. */
export const KAWASE_UP_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform vec2 u_halfPixel;

void main() {
  vec2 hp = u_halfPixel;
  vec4 sum = texture(u_tex, v_uv + vec2(-hp.x * 2.0, 0.0));
  sum += texture(u_tex, v_uv + vec2(-hp.x, hp.y)) * 2.0;
  sum += texture(u_tex, v_uv + vec2(0.0, hp.y * 2.0));
  sum += texture(u_tex, v_uv + vec2(hp.x, hp.y)) * 2.0;
  sum += texture(u_tex, v_uv + vec2(hp.x * 2.0, 0.0));
  sum += texture(u_tex, v_uv + vec2(hp.x, -hp.y)) * 2.0;
  sum += texture(u_tex, v_uv + vec2(0.0, -hp.y * 2.0));
  sum += texture(u_tex, v_uv + vec2(-hp.x, -hp.y)) * 2.0;
  outColor = sum * (1.0 / 12.0);
}`;

/** Final Unified Composite Shader: 10fps Line Boil + Localized RGB CA + Dual-Kawase Bloom + fwidth() 45° Halftone + Linen/Grain + Alpha Preservation. */
export const POST_COMPOSITE_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_sceneTex;
uniform sampler2D u_bloomTex;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bloomStrength;
uniform float u_chroma;
uniform vec2 u_chromaFocus;
uniform float u_chromaRadius;
uniform float u_boilAmp;
uniform float u_boilFps;
uniform float u_halftoneStrength;
uniform float u_dotPitch;
uniform float u_linenStrength;
uniform float u_grainStrength;
uniform float u_transparentOutput;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 uv = v_uv;

  // 1) 10fps quantized hand-drawn line boil UV displacement
  if (u_boilAmp > 0.00001) {
    float qTime = floor(u_time * max(1.0, u_boilFps));
    vec2 cell = floor(uv * 36.0);
    vec2 boil = (vec2(hash21(cell + qTime * 1.37), hash21(cell * 1.41 - qTime * 0.91)) - 0.5) * u_boilAmp;
    uv = clamp(uv + boil, vec2(0.001), vec2(0.999));
  }

  // 2) Localized or global transient horizontal RGB chromatic aberration
  float localChroma = u_chroma;
  if (u_chromaRadius > 0.001) {
    float dFocus = distance(uv, u_chromaFocus);
    float mask = 1.0 - smoothstep(u_chromaRadius * 0.35, u_chromaRadius, dFocus);
    localChroma *= mask;
  }

  vec4 baseSample = texture(u_sceneTex, uv);
  vec3 rgb = baseSample.rgb;
  float alpha = baseSample.a;

  if (localChroma > 0.00005) {
    vec4 sR = texture(u_sceneTex, clamp(uv + vec2(localChroma, 0.0), vec2(0.0), vec2(1.0)));
    vec4 sB = texture(u_sceneTex, clamp(uv - vec2(localChroma, 0.0), vec2(0.0), vec2(1.0)));
    rgb = vec3(sR.r, baseSample.g, sB.b);
    alpha = max(max(sR.a, baseSample.a), sB.a);
  }

  // 3) Dual-Kawase Multi-Pass Bloom additive composite
  if (u_bloomStrength > 0.001) {
    vec4 bloom = texture(u_bloomTex, uv);
    rgb += bloom.rgb * u_bloomStrength;
    alpha = clamp(max(alpha, bloom.a * u_bloomStrength * 0.45), 0.0, 1.0);
  }

  // Mask surface overlays by alpha when rendering transparent overlays / OBS / ProRes Alpha
  float surfaceMask = u_transparentOutput > 0.5 ? smoothstep(0.01, 0.15, alpha) : 1.0;

  // 4) fwidth() derivative anti-aliased 45° halftone dots
  if (u_halftoneStrength > 0.001 && surfaceMask > 0.001) {
    float pitch = max(3.0, u_dotPitch);
    vec2 rotUV = mat2(0.70710678, -0.70710678, 0.70710678, 0.70710678) * (gl_FragCoord.xy / pitch);
    float dotField = length(fract(rotUV) - 0.5);
    float aa = max(0.002, fwidth(dotField));
    float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    float radius = clamp((1.0 - luma) * 0.48, 0.04, 0.48);
    float halftone = smoothstep(radius - aa, radius + aa, dotField);
    vec3 dotted = mix(rgb * 0.82, rgb * 1.06, halftone);
    rgb = mix(rgb, dotted, u_halftoneStrength * surfaceMask);
  }

  // 5) Linen cross-weave texture + micro film grain
  if (u_linenStrength > 0.001 && surfaceMask > 0.001) {
    float warp = sin(gl_FragCoord.x * 0.75) * 0.5 + 0.5;
    float weft = sin(gl_FragCoord.y * 0.75) * 0.5 + 0.5;
    float weave = (warp * 0.5 + weft * 0.5 - 0.5) * 0.08;
    rgb += weave * u_linenStrength * surfaceMask;
  }

  if (u_grainStrength > 0.001 && surfaceMask > 0.001) {
    float g = (hash21(gl_FragCoord.xy + floor(u_time * 24.0) * 19.1) - 0.5) * u_grainStrength;
    rgb += g * surfaceMask;
  }

  rgb = clamp(rgb, 0.0, 1.0);
  if (u_transparentOutput > 0.5) {
    outColor = vec4(rgb * alpha, alpha);
  } else {
    outColor = vec4(rgb, 1.0);
  }
}`;

interface BloomLevel {
  width: number;
  height: number;
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
}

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

export function resolvePostDpr(
  qualityTier: QualityTier,
  explicitScale?: number,
  logicalWidth?: number,
  logicalHeight?: number
): number {
  const baseDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  if (explicitScale !== undefined && Number.isFinite(explicitScale)) {
    return Math.max(0.5, Math.min(2.5, explicitScale));
  }
  if (isAndroidRuntimeHost()) {
    const st = usePlayerStore.getState();
    const w = logicalWidth || (typeof window !== 'undefined' ? window.innerWidth : 393) || 393;
    const h = logicalHeight || (typeof window !== 'undefined' ? window.innerHeight : 873) || 873;
    return resolveSmartDpr(qualityTier, w, baseDpr, 'main', st.gpuInfo?.gpuClass, {
      viewportH: h,
      layerRole: 'post',
      androidHealth: st.androidHealth,
      drsScale: st.stageDrsScale,
    });
  }
  if (qualityTier === 'eco') return Math.min(1.0, baseDpr);
  if (qualityTier === 'balanced' || qualityTier === 'still') return Math.min(1.25, baseDpr);
  return Math.min(1.5, baseDpr);
}

export function resolveBloomPassCount(
  qualityTier: QualityTier,
  bloomStrength: number,
  isAndroidOverride?: boolean
): number {
  if (bloomStrength <= 0.001) return 0;
  const android = isAndroidOverride ?? isAndroidRuntimeHost();
  if (android) {
    // Mobile bandwidth saving: balanced uses 1 crisp Kawase pass, ultra uses 2
    if (qualityTier === 'ultra') return 2;
    return 1;
  }
  if (qualityTier === 'ultra') return 3;
  if (qualityTier === 'balanced') return 2;
  // eco & still: single lightweight downsample/upsample pass
  return 1;
}

/**
 * Zero-dependency Pure WebGL2 Unified Post-Processing Composer.
 * Supports Dual-Kawase Multi-Pass Bloom, localized transient RGB Chromatic Aberration,
 * 10fps quantized Line Boil, `fwidth()` 45° Halftone & Linen/Grain overlays,
 * full `alpha: true` premultiplied transparent output, DPR tier control,
 * `webglcontextlost` graceful fallback, and thorough `dispose()` GPU cleanup.
 */
export class StagePostComposer {
  private readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private contextLost = false;
  private disposed = false;

  private downProgram: WebGLProgram | null = null;
  private upProgram: WebGLProgram | null = null;
  private compProgram: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private srcTex: WebGLTexture | null = null;

  private uDown: {
    tex: WebGLUniformLocation | null;
    halfPixel: WebGLUniformLocation | null;
    threshold: WebGLUniformLocation | null;
    extractBright: WebGLUniformLocation | null;
  } | null = null;
  private uUp: {
    tex: WebGLUniformLocation | null;
    halfPixel: WebGLUniformLocation | null;
  } | null = null;
  private uComp: {
    sceneTex: WebGLUniformLocation | null;
    bloomTex: WebGLUniformLocation | null;
    res: WebGLUniformLocation | null;
    time: WebGLUniformLocation | null;
    bloomStrength: WebGLUniformLocation | null;
    chroma: WebGLUniformLocation | null;
    chromaFocus: WebGLUniformLocation | null;
    chromaRadius: WebGLUniformLocation | null;
    boilAmp: WebGLUniformLocation | null;
    boilFps: WebGLUniformLocation | null;
    halftoneStrength: WebGLUniformLocation | null;
    dotPitch: WebGLUniformLocation | null;
    linenStrength: WebGLUniformLocation | null;
    grainStrength: WebGLUniformLocation | null;
    transparentOutput: WebGLUniformLocation | null;
  } | null = null;

  private bloomPyramid: BloomLevel[] = [];
  private allocatedW = 0;
  private allocatedH = 0;
  private allocatedLevels = 0;

  private readonly onContextLost = (ev: Event) => {
    ev.preventDefault();
    this.contextLost = true;
  };

  private readonly onContextRestored = () => {
    this.contextLost = false;
    if (!this.disposed) {
      this.initResources();
    }
  };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    if (typeof canvas.addEventListener === 'function') {
      canvas.addEventListener('webglcontextlost', this.onContextLost, false);
      canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    }
    this.initResources();
  }

  public isReady(): boolean {
    return Boolean(!this.disposed && !this.contextLost && this.gl && this.compProgram && this.vao && this.srcTex);
  }

  public isContextLost(): boolean {
    return this.contextLost;
  }

  private initResources(): void {
    this.releaseGpuObjects();
    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = this.canvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
      });
    } catch {
      gl = null;
    }
    if (!gl) {
      this.gl = null;
      return;
    }

    const downProgram = linkProgram(gl, POST_VERT_SRC, KAWASE_DOWN_FRAG_SRC);
    const upProgram = linkProgram(gl, POST_VERT_SRC, KAWASE_UP_FRAG_SRC);
    const compProgram = linkProgram(gl, POST_VERT_SRC, POST_COMPOSITE_FRAG_SRC);
    if (!downProgram || !upProgram || !compProgram) {
      if (downProgram) gl.deleteProgram(downProgram);
      if (upProgram) gl.deleteProgram(upProgram);
      if (compProgram) gl.deleteProgram(compProgram);
      this.gl = null;
      return;
    }

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const srcTex = gl.createTexture();
    if (!vao || !vbo || !srcTex) {
      gl.deleteProgram(downProgram);
      gl.deleteProgram(upProgram);
      gl.deleteProgram(compProgram);
      if (vao) gl.deleteVertexArray(vao);
      if (vbo) gl.deleteBuffer(vbo);
      if (srcTex) gl.deleteTexture(srcTex);
      this.gl = null;
      return;
    }

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.gl = gl;
    this.downProgram = downProgram;
    this.upProgram = upProgram;
    this.compProgram = compProgram;
    this.vao = vao;
    this.vbo = vbo;
    this.srcTex = srcTex;
    this.uDown = {
      tex: gl.getUniformLocation(downProgram, 'u_tex'),
      halfPixel: gl.getUniformLocation(downProgram, 'u_halfPixel'),
      threshold: gl.getUniformLocation(downProgram, 'u_threshold'),
      extractBright: gl.getUniformLocation(downProgram, 'u_extractBright'),
    };
    this.uUp = {
      tex: gl.getUniformLocation(upProgram, 'u_tex'),
      halfPixel: gl.getUniformLocation(upProgram, 'u_halfPixel'),
    };
    this.uComp = {
      sceneTex: gl.getUniformLocation(compProgram, 'u_sceneTex'),
      bloomTex: gl.getUniformLocation(compProgram, 'u_bloomTex'),
      res: gl.getUniformLocation(compProgram, 'u_res'),
      time: gl.getUniformLocation(compProgram, 'u_time'),
      bloomStrength: gl.getUniformLocation(compProgram, 'u_bloomStrength'),
      chroma: gl.getUniformLocation(compProgram, 'u_chroma'),
      chromaFocus: gl.getUniformLocation(compProgram, 'u_chromaFocus'),
      chromaRadius: gl.getUniformLocation(compProgram, 'u_chromaRadius'),
      boilAmp: gl.getUniformLocation(compProgram, 'u_boilAmp'),
      boilFps: gl.getUniformLocation(compProgram, 'u_boilFps'),
      halftoneStrength: gl.getUniformLocation(compProgram, 'u_halftoneStrength'),
      dotPitch: gl.getUniformLocation(compProgram, 'u_dotPitch'),
      linenStrength: gl.getUniformLocation(compProgram, 'u_linenStrength'),
      grainStrength: gl.getUniformLocation(compProgram, 'u_grainStrength'),
      transparentOutput: gl.getUniformLocation(compProgram, 'u_transparentOutput'),
    };
  }

  private ensureBloomPyramid(width: number, height: number, levels: number): void {
    const gl = this.gl;
    if (!gl) return;
    if (this.allocatedW === width && this.allocatedH === height && this.allocatedLevels === levels) {
      return;
    }
    this.releaseBloomPyramid();
    this.allocatedW = width;
    this.allocatedH = height;
    this.allocatedLevels = levels;

    let lw = width;
    let lh = height;
    for (let i = 0; i < levels; i++) {
      lw = Math.max(8, Math.floor(lw / 2));
      lh = Math.max(8, Math.floor(lh / 2));
      const tex = gl.createTexture();
      const fbo = gl.createFramebuffer();
      if (!tex || !fbo) {
        if (tex) gl.deleteTexture(tex);
        if (fbo) gl.deleteFramebuffer(fbo);
        break;
      }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, lw, lh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.bloomPyramid.push({ width: lw, height: lh, fbo, tex });
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /**
   * Composes a source canvas/image/video through Dual-Kawase Bloom + Post FX onto this composer's canvas.
   * Returns `false` if WebGL2 is unavailable or context-lost so callers can seamlessly fall back.
   */
  public renderFromSource(
    source: TexImageSource,
    logicalWidth: number,
    logicalHeight: number,
    params: PostComposeParams
  ): boolean {
    if (!this.isReady()) return false;
    const gl = this.gl!;
    const dpr = resolvePostDpr(params.qualityTier, params.dprScale, logicalWidth, logicalHeight);
    const pw = Math.max(32, Math.round(logicalWidth * dpr));
    const ph = Math.max(32, Math.round(logicalHeight * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }

    // Upload source image (flip Y so Canvas2D top-left matches WebGL UV)
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

    const bloomStrength = Math.max(0, params.bloomStrength ?? 0);
    const bloomThreshold = Math.max(0, Math.min(1, params.bloomThreshold ?? 0.52));
    const levels = resolveBloomPassCount(params.qualityTier, bloomStrength);

    gl.bindVertexArray(this.vao);

    let bloomTexToBind: WebGLTexture = this.srcTex!;
    if (levels > 0 && this.downProgram && this.upProgram && this.uDown && this.uUp) {
      this.ensureBloomPyramid(pw, ph, levels);
      if (this.bloomPyramid.length > 0) {
        // Downsample pyramid
        gl.useProgram(this.downProgram);
        gl.uniform1i(this.uDown.tex, 0);
        gl.uniform1f(this.uDown.threshold, bloomThreshold);

        let inTex: WebGLTexture = this.srcTex!;
        let inW = pw;
        let inH = ph;
        for (let i = 0; i < this.bloomPyramid.length; i++) {
          const lvl = this.bloomPyramid[i];
          gl.bindFramebuffer(gl.FRAMEBUFFER, lvl.fbo);
          gl.viewport(0, 0, lvl.width, lvl.height);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, inTex);
          gl.uniform2f(this.uDown.halfPixel, 0.5 / inW, 0.5 / inH);
          gl.uniform1f(this.uDown.extractBright, i === 0 ? 1.0 : 0.0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          inTex = lvl.tex;
          inW = lvl.width;
          inH = lvl.height;
        }

        // Upsample pyramid (bottom-up)
        gl.useProgram(this.upProgram);
        gl.uniform1i(this.uUp.tex, 0);
        for (let i = this.bloomPyramid.length - 2; i >= 0; i--) {
          const srcLvl = this.bloomPyramid[i + 1];
          const dstLvl = this.bloomPyramid[i];
          gl.bindFramebuffer(gl.FRAMEBUFFER, dstLvl.fbo);
          gl.viewport(0, 0, dstLvl.width, dstLvl.height);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, srcLvl.tex);
          gl.uniform2f(this.uUp.halfPixel, 0.5 / srcLvl.width, 0.5 / srcLvl.height);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        bloomTexToBind = this.bloomPyramid[0].tex;
      }
    }

    // Final unified composite pass to screen
    const uc = this.uComp;
    if (!uc) return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.compProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(uc.sceneTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomTexToBind);
    gl.uniform1i(uc.bloomTex, 1);

    const focus = params.chromaFocus ?? [0.5, 0.5];
    gl.uniform2f(uc.res, pw, ph);
    gl.uniform1f(uc.time, params.timeSec);
    gl.uniform1f(uc.bloomStrength, levels > 0 ? bloomStrength : 0);
    gl.uniform1f(uc.chroma, Math.max(0, params.chromaOffset ?? 0));
    gl.uniform2f(uc.chromaFocus, focus[0], focus[1]);
    gl.uniform1f(uc.chromaRadius, Math.max(0, params.chromaRadius ?? 0));
    gl.uniform1f(uc.boilAmp, Math.max(0, params.boilAmp ?? 0));
    gl.uniform1f(uc.boilFps, Math.max(1, params.boilFps ?? 10));
    gl.uniform1f(uc.halftoneStrength, Math.max(0, Math.min(1, params.halftoneStrength ?? 0)));
    gl.uniform1f(uc.dotPitch, Math.max(3, params.halftonePitchPx ?? 7.5));
    gl.uniform1f(uc.linenStrength, Math.max(0, Math.min(1, params.linenStrength ?? 0)));
    gl.uniform1f(uc.grainStrength, Math.max(0, Math.min(0.25, params.grainStrength ?? 0)));
    gl.uniform1f(uc.transparentOutput, params.transparentOutput ? 1.0 : 0.0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }

  private releaseBloomPyramid(): void {
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      for (const lvl of this.bloomPyramid) {
        gl.deleteFramebuffer(lvl.fbo);
        gl.deleteTexture(lvl.tex);
      }
    }
    this.bloomPyramid = [];
    this.allocatedW = 0;
    this.allocatedH = 0;
    this.allocatedLevels = 0;
  }

  private releaseGpuObjects(): void {
    this.releaseBloomPyramid();
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      if (this.srcTex) gl.deleteTexture(this.srcTex);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.downProgram) gl.deleteProgram(this.downProgram);
      if (this.upProgram) gl.deleteProgram(this.upProgram);
      if (this.compProgram) gl.deleteProgram(this.compProgram);
    }
    this.srcTex = null;
    this.vbo = null;
    this.vao = null;
    this.downProgram = null;
    this.upProgram = null;
    this.compProgram = null;
    this.uDown = null;
    this.uUp = null;
    this.uComp = null;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (typeof this.canvas.removeEventListener === 'function') {
      this.canvas.removeEventListener('webglcontextlost', this.onContextLost, false);
      this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored, false);
    }
    this.releaseGpuObjects();
    this.gl = null;
  }
}
