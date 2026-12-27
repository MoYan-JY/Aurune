// SPDX-License-Identifier: GPL-3.0-only

/**
 * One sky for each 3D stage. The stages used to float in the same black void and only differed in
 * how a few dots were arranged; now every one has a place of its own, and the letter being sung
 * lights and moves that place exactly where it stands on screen.
 */
import * as THREE from 'three';
import type { Voice } from '../modes/cinema/sceneAtmosphere';
import { voiceShare } from '../modes/cinema/sceneAtmosphere';
import type { StartidePreset } from '@meloharbor/shared';

/** How many letters the shaders can hear at once */
export const SKY_VOICES = 8;

export interface SpatialWorld {
  kind: number;
  top: string;
  mid: string;
  low: string;
  /** Colour a sung letter brings into the picture */
  light: string;
  /** Colour the particle cloud leans to */
  dust: string;
}

export const SPATIAL_WORLDS = {
  nebula_vortex: { kind: 0, top: '#150a24', mid: '#24103a', low: '#0e0a20', light: '#d06aa8', dust: '#f0b4dc' },
  blackhole_accretion: { kind: 1, top: '#080507', mid: '#1c0d0a', low: '#070405', light: '#e0793a', dust: '#ffc890' },
  cover_particles: { kind: 2, top: '#14121a', mid: '#221c26', low: '#0e0c12', light: '#c8a48c', dust: '#ffe6c8' },
  star_waterfall: { kind: 3, top: '#1c1220', mid: '#6a3428', low: '#c0703a', light: '#ffc27a', dust: '#ffe0b0' },
  lyric_dissolve: { kind: 4, top: '#1c2126', mid: '#2c3438', low: '#15191d', light: '#e4d6b8', dust: '#f4ead4' },
  astrolabe_clock: { kind: 5, top: '#071c1e', mid: '#0c2b2c', low: '#06161a', light: '#d8b06a', dust: '#e8d09c' },
  kinetic_editorial: { kind: 6, top: '#34101a', mid: '#46161f', low: '#260b14', light: '#e88a6a', dust: '#f4c0a8' },
  quantum_sphere: { kind: 7, top: '#080f2e', mid: '#0d1a48', low: '#060a20', light: '#5ab8ff', dust: '#a8dcff' },
  dna_helix: { kind: 8, top: '#0f4a4c', mid: '#0a2e36', low: '#04141c', light: '#6ae8c0', dust: '#b0f4dc' },
  aurora_ribbon: { kind: 9, top: '#081426', mid: '#0f2438', low: '#16303e', light: '#58e0a4', dust: '#bcf0dc' },
  cyber_cube: { kind: 10, top: '#0d0820', mid: '#2c0f44', low: '#0a0618', light: '#ff5cb8', dust: '#c8a4ff' },
  tidal_ring: { kind: 11, top: '#101c34', mid: '#26405c', low: '#0a1a2a', light: '#cfe2f4', dust: '#d0e4f4' },
  sound_contour: { kind: 12, top: '#1a1e10', mid: '#262a16', low: '#12150b', light: '#d6c45a', dust: '#ece0a0' },
  orbit_ring: { kind: 13, top: '#120f28', mid: '#241d46', low: '#0c0a1c', light: '#b8a0f4', dust: '#d8ccff' },
} satisfies Partial<Record<StartidePreset, SpatialWorld>>;

export function resolveSpatialWorld(preset: string): SpatialWorld {
  return (SPATIAL_WORLDS as Record<string, SpatialWorld | undefined>)[preset] ?? SPATIAL_WORLDS.nebula_vortex;
}

/** Shared by the sky and the particles: how strongly the sung letters touch a point of the screen. */
export const VOICE_FIELD_GLSL = `
uniform vec3 uVoice[${SKY_VOICES}];
uniform float uAspect;
vec2 stagePoint(vec2 uv) { return (uv - 0.5) * vec2(uAspect, 1.0) / min(uAspect, 1.0); }
float voiceField(vec2 p, float reach) {
  float rest = 1.0;
  for (int i = 0; i < ${SKY_VOICES}; i++) {
    vec2 d = (p - stagePoint(uVoice[i].xy)) / reach;
    rest *= 1.0 - uVoice[i].z * exp(-dot(d, d));
  }
  return 1.0 - rest;
}
float voiceColumn(float x, float reach) {
  float rest = 1.0;
  for (int i = 0; i < ${SKY_VOICES}; i++) {
    float d = (x - stagePoint(uVoice[i].xy).x) / reach;
    rest *= 1.0 - uVoice[i].z * exp(-d * d);
  }
  return 1.0 - rest;
}
`;

const SKY_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

const SKY_FRAG = `
uniform float uKind;
uniform float uTime;
uniform float uFine;
uniform float uGlow;
uniform vec3 uTop;
uniform vec3 uMid;
uniform vec3 uLow;
uniform vec3 uLight;
varying vec2 vUv;
${VOICE_FIELD_GLSL}
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// The same noise closed into a ring of n cells along x, so an angle can run full circle without a seam
float ringNoise(vec2 p, float n) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = floor(mod(i.x + 0.5, n));
  float b = floor(mod(i.x + 1.5, n));
  return mix(mix(hash(vec2(a, i.y)), hash(vec2(b, i.y)), f.x), mix(hash(vec2(a, i.y + 1.0)), hash(vec2(b, i.y + 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = noise(p) * 0.6 + noise(p * 2.1 + 7.3) * 0.28;
  if (uFine > 0.5) v += noise(p * 4.3 + 3.1) * 0.12;
  else v += 0.06;
  return v;
}
mat2 turn(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }

void main() {
  vec2 p = stagePoint(vUv);
  float r = length(p);
  float t = uTime;
  vec3 col = vUv.y > 0.5 ? mix(uMid, uTop, (vUv.y - 0.5) * 2.0) : mix(uLow, uMid, vUv.y * 2.0);
  float lit = voiceField(p, 0.24);

  if (uKind < 0.5) {
    // Nebula: clouds wound into a spiral
    float n = fbm(turn(1.5 * log(r + 0.18) - t * 0.018) * p * 3.0 + 4.0);
    float cloud = smoothstep(0.4, 0.86, n);
    col = mix(col, uLight, cloud * (0.24 + lit * 0.5));
    col = mix(col, vec3(0.2, 0.26, 0.6), smoothstep(0.5, 0.9, fbm(p * 2.0 - 3.0)) * 0.35);
  } else if (uKind < 1.5) {
    // Black hole: embers drawn round in long arcs
    float a = atan(p.y * 1.7, p.x) / 6.2831853;
    float n = ringNoise(vec2(a * 14.0 + t * 0.03 / (r + 0.3), r * 13.0), 14.0) * ringNoise(vec2(a * 7.0, r * 5.0 + 9.0), 7.0);
    col += uLight * n * (0.2 + lit * 0.5) * smoothstep(0.16, 0.5, r);
    col *= smoothstep(0.02, 0.3, r) * 0.6 + 0.4;
  } else if (uKind < 2.5) {
    // Cover silk: a quiet curtain around the picture
    float fold = 0.5 + 0.5 * sin(p.x * 17.0 + sin(p.y * 2.0 + t * 0.12) * 1.1 + sin(p.x * 6.0) * 1.4);
    col = mix(col * 0.72, col * 1.5, fold * fold);
    col += uLight * voiceColumn(p.x, 0.22) * (0.05 + 0.12 * fold);
  } else if (uKind < 3.5) {
    // Three suns: dunes under a hot evening
    col = mix(uLow * 0.72, uTop, smoothstep(-0.3, 0.42, p.y));
    for (int i = 0; i < 3; i++) {
      float k = float(i);
      float crest = -0.25 - k * 0.095 + (noise(vec2(p.x * (1.5 + k * 0.5) + k * 8.0, 2.0)) - 0.5) * 0.17;
      float side = noise(vec2(p.x * (1.5 + k * 0.5) + k * 8.0 + 0.06, 2.0)) - noise(vec2(p.x * (1.5 + k * 0.5) + k * 8.0, 2.0));
      vec3 sand = mix(vec3(0.34, 0.15, 0.12), vec3(0.15, 0.07, 0.09), k * 0.5) * (1.0 + clamp(side * 9.0, -0.4, 0.5));
      sand += uLight * voiceColumn(p.x, 0.2) * exp((p.y - crest) * 13.0) * 0.42;
      col = mix(col, sand, smoothstep(crest + 0.003, crest - 0.003, p.y));
    }
  } else if (uKind < 4.5) {
    // Words into dust: morning mist, light breaking through behind the letters
    float m = fbm(vec2(p.x * 1.3 - t * 0.03, p.y * 3.4 + t * 0.008));
    col = mix(col, col * 1.85, smoothstep(0.36, 0.8, m));
    col += uLight * lit * (0.08 + 0.26 * m);
  } else if (uKind < 5.5) {
    // Astrolabe: engraved circles on verdigris
    vec2 q = p - vec2(uAspect > 1.0 ? -0.42 : 0.0, uAspect > 1.0 ? 0.0 : 0.3);
    float d = length(q);
    float ring = smoothstep(0.012, 0.0, abs(fract(d * 6.5 - 0.1) - 0.5) / 6.5 * 2.0);
    float ticks = smoothstep(0.1, 0.0, abs(fract((atan(q.y, q.x) + t * 0.01) * 11.46) - 0.5)) * step(0.5, fract(d * 3.25));
    float patina = fbm(p * 3.0);
    col *= 0.75 + patina * 0.6;
    col += uLight * (ring * 0.13 + ticks * 0.035) * (0.7 + lit * 3.2) + uLight * lit * 0.05;
  } else if (uKind < 6.5) {
    // Editorial: folded sheets of paper, the sheet behind the word turns to the light
    vec2 q = turn(-0.32) * p;
    float sheet = floor(q.x * 3.4 + 0.5);
    float inside = fract(q.x * 3.4 + 0.5);
    float sung = 0.0;
    for (int i = 0; i < ${SKY_VOICES}; i++) {
      vec2 v = turn(-0.32) * stagePoint(uVoice[i].xy);
      sung = max(sung, uVoice[i].z * (1.0 - smoothstep(0.5, 1.4, abs(v.x * 3.4 - sheet))));
    }
    col *= 0.72 + 0.34 * hash(vec2(sheet, 3.0)) + 0.36 * inside;
    col = mix(col, uLight * 0.62, sung * (0.16 + 0.3 * inside));
  } else if (uKind < 7.5) {
    // Quantum: each sung letter is a source; their waves cross
    float wave = 0.0;
    for (int i = 0; i < ${SKY_VOICES}; i++) {
      float d = distance(p, stagePoint(uVoice[i].xy));
      wave += uVoice[i].z * sin(d * 46.0 - t * 2.2) * exp(-d * 2.6);
    }
    float calm = sin(length(p - vec2(-0.7, 0.36)) * 34.0 - t * 0.5) * sin(length(p - vec2(0.74, -0.3)) * 34.0 - t * 0.4);
    col += uLight * (max(calm, 0.0) * 0.06 + clamp(wave, 0.0, 1.0) * 0.3 + lit * 0.06);
  } else if (uKind < 8.5) {
    // Helix: sunlight falling through deep water
    float slant = p.x + (0.5 - p.y) * 0.2;
    float shaft = noise(vec2(slant * 5.0 + t * 0.03, t * 0.05)) * noise(vec2(slant * 11.0 - t * 0.04, 4.0));
    float sung = voiceColumn(slant - 0.1, 0.13);
    col += uLight * (shaft * 0.5 + sung * 0.26) * smoothstep(-0.62, 0.6, p.y);
  } else if (uKind < 9.5) {
    // Aurora above a mountain range
    float sung = voiceColumn(p.x, 0.22);
    float base = 0.1 + sin(p.x * 3.1 + t * 0.09) * 0.07 + sin(p.x * 7.0 - t * 0.06) * 0.03 - sung * 0.05;
    float up = p.y - base;
    float veil = smoothstep(-0.03, 0.03, up) * exp(-max(up, 0.0) * (6.5 - sung * 2.4));
    float grain = 0.55 + 0.45 * noise(vec2(p.x * 26.0 + sin(up * 5.0) * 0.8, t * 0.16));
    col += mix(uLight, vec3(0.5, 0.36, 0.86), clamp(up * 2.6, 0.0, 1.0)) * veil * grain * (0.3 + sung * 0.42);
    float far = -0.2 + (noise(vec2(p.x * 3.6, 1.0)) - 0.5) * 0.2 + (noise(vec2(p.x * 12.0, 5.0)) - 0.5) * 0.05;
    float near = -0.33 + (noise(vec2(p.x * 2.6 + 9.0, 2.0)) - 0.5) * 0.18 + (noise(vec2(p.x * 10.0, 8.0)) - 0.5) * 0.05;
    col = mix(col, vec3(0.05, 0.12, 0.16) + uLight * sung * 0.07, smoothstep(far + 0.003, far - 0.003, p.y));
    col = mix(col, vec3(0.02, 0.05, 0.075), smoothstep(near + 0.003, near - 0.003, p.y));
  } else if (uKind < 10.5) {
    // Cube: a lattice room; the tiles under the letter switch on
    float y = p.y + 0.05;
    float depth = 0.16 / max(abs(y), 0.012);
    vec2 cell = vec2(p.x * depth * 7.0 + 0.5, depth * 5.0 + t * 0.12);
    vec2 g = abs(fract(cell) - 0.5);
    vec2 w = fwidth(cell);
    float line = max(smoothstep(0.5 - w.x * 1.6, 0.5, g.x), smoothstep(0.5 - w.y * 1.6, 0.5, g.y));
    float fade = smoothstep(0.03, 0.3, abs(y));
    float sung = voiceColumn(floor(cell.x) / (depth * 7.0), 0.13);
    col += uLight * (line * 0.24 + sung * 0.22 * step(0.35, hash(floor(cell)))) * fade;
    col += uLight * exp(-abs(y) * 9.0) * 0.2;
  } else if (uKind < 11.5) {
    // Tide: the moon road on a night sea, laid under the words
    float line = -0.12;
    if (p.y > line) {
      col = mix(uMid, uTop, smoothstep(line, 0.5, p.y));
      col += uLight * exp(-length(p - vec2(0.3, 0.3)) * 5.0) * 0.3;
      col = mix(col, uLight * 0.86, smoothstep(0.077, 0.073, length(p - vec2(0.3, 0.3))));
    } else {
      float z = 0.09 / (line - p.y + 0.012);
      col = mix(uMid * 0.7, uLow, smoothstep(line, -0.5, p.y));
      float swell = noise(vec2(p.x * z * 5.0, z * 9.0 + t * 0.5));
      float glint = smoothstep(0.6, 0.9, swell);
      float road = exp(-pow((p.x - 0.3) / 0.12, 2.0)) * 0.6 + voiceColumn(p.x, 0.12);
      col += uLight * glint * (0.06 + road * 0.6) * smoothstep(-0.52, -0.16, p.y) + uLight * road * 0.04;
    }
  } else if (uKind < 12.5) {
    // Contour: a map whose hills rise where the song is
    float height = fbm(p * 1.9 + vec2(t * 0.008, 3.0)) + lit * 0.34;
    float band = height * 13.0;
    float w = fwidth(band);
    float line = smoothstep(w * 1.5, 0.0, abs(fract(band) - 0.5));
    float major = step(0.75, fract(floor(band) * 0.25 + 0.01));
    col *= 0.7 + height * 0.7;
    col += uLight * line * (0.13 + major * 0.1 + lit * 0.42);
  } else {
    // Ring: riding above a banded planet
    vec2 c = p - vec2(0.0, -1.18);
    float d = length(c);
    float rim = 0.86;
    col += uLight * exp(-max(d - rim, 0.0) * 9.0) * (0.24 + voiceColumn(p.x, 0.22) * 0.42);
    if (d < rim) {
      float bands = noise(vec2(d * 26.0 + sin(atan(c.x, c.y) * 5.0) * 0.4, 3.0));
      vec3 ground = mix(vec3(0.14, 0.1, 0.27), vec3(0.32, 0.24, 0.5), bands);
      col = ground * (0.35 + 0.75 * smoothstep(rim - 0.3, rim, d)) + uLight * voiceColumn(p.x, 0.2) * smoothstep(rim - 0.14, rim, d) * 0.24;
    }
    float arc = length((turn(0.34) * (p - vec2(0.1, 0.16))) * vec2(1.0, 4.6));
    col += uLight * smoothstep(0.05, 0.0, abs(arc - 0.98)) * 0.1;
  }

  float vignette = smoothstep(1.25, 0.35, length((vUv - 0.5) * vec2(1.5, 1.35)));
  col = mix(col * 0.55, col, vignette);
  col += (hash(vUv * 917.0 + fract(t) * 3.0) - 0.5) / 160.0;
  gl_FragColor = vec4(col * uGlow, 1.0);
}
`;

const SHADE_FRAG = `
uniform float uStrength;
varying vec2 vUv;
void main() {
  vec2 q = (vUv - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.1, 1.0, abs(q.y))) * (1.0 - smoothstep(0.45, 1.0, abs(q.x)));
  gl_FragColor = vec4(0.025, 0.015, 0.03, a * uStrength);
}
`;

const SHADE_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** Hex to raw 0..1 values: these shaders write display colours directly. */
function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** The loudest letters first; quick lines share their light so the sky never turns white. */
export function packVoices(voices: readonly Voice[], out: THREE.Vector3[]): void {
  const loud = voices.length > out.length ? [...voices].sort((a, b) => b.force - a.force) : voices;
  const share = 0.4 + 0.6 * voiceShare(voices);
  for (let i = 0; i < out.length; i++) {
    const v = loud[i];
    if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) out[i].set(v.x, v.y, v.force * share);
    else out[i].set(0.5, 0.5, 0);
  }
}

export interface WorldSky {
  mesh: THREE.Mesh;
  /** Soft shade that keeps the lyric readable on the bright stages; lives in the lyrics group */
  shade: THREE.Mesh;
  /** Hand these to the particle materials, so dust and sky hear the same letters */
  voiceUniforms: { uVoice: { value: THREE.Vector3[] }; uAspect: { value: number }; uDust: { value: THREE.Vector3 } };
  update(frame: { preset: string; visible: boolean; timeSec: number; aspect: number; glow: number; voices: readonly Voice[] }): void;
  dispose(): void;
}

export function createWorldSky(fine: boolean): WorldSky {
  const voiceUniforms = {
    uVoice: { value: Array.from({ length: SKY_VOICES }, () => new THREE.Vector3(0.5, 0.5, 0)) },
    uAspect: { value: 1 },
    uDust: { value: new THREE.Vector3(1, 1, 1) },
  };
  const uniforms = {
    uVoice: voiceUniforms.uVoice,
    uAspect: voiceUniforms.uAspect,
    uKind: { value: 0 },
    uTime: { value: 0 },
    uFine: { value: fine ? 1 : 0 },
    uGlow: { value: 1 },
    uTop: { value: new THREE.Vector3() },
    uMid: { value: new THREE.Vector3() },
    uLow: { value: new THREE.Vector3() },
    uLight: { value: new THREE.Vector3() },
  };
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;

  const shadeGeo = new THREE.PlaneGeometry(1, 1);
  const shadeMat = new THREE.ShaderMaterial({
    vertexShader: SHADE_VERT,
    fragmentShader: SHADE_FRAG,
    uniforms: { uStrength: { value: 0 } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const shade = new THREE.Mesh(shadeGeo, shadeMat);
  shade.renderOrder = 15;
  shade.visible = false;

  let current: string | null = null;
  return {
    mesh,
    shade,
    voiceUniforms,
    update({ preset, visible, timeSec, aspect, glow, voices }) {
      mesh.visible = visible;
      if (preset !== current) {
        current = preset;
        const world = resolveSpatialWorld(preset);
        uniforms.uKind.value = world.kind;
        uniforms.uTop.value.set(...rgb(world.top));
        uniforms.uMid.value.set(...rgb(world.mid));
        uniforms.uLow.value.set(...rgb(world.low));
        uniforms.uLight.value.set(...rgb(world.light));
        voiceUniforms.uDust.value.set(...rgb(world.dust));
      }
      uniforms.uTime.value = timeSec;
      uniforms.uGlow.value = 0.85 + 0.15 * Math.min(1.4, Math.max(0, glow));
      voiceUniforms.uAspect.value = Math.max(0.1, aspect);
      packVoices(voices, voiceUniforms.uVoice.value);
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      shadeGeo.dispose();
      shadeMat.dispose();
    },
  };
}
