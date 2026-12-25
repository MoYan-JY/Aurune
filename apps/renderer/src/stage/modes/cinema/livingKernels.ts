// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune「字景相生 · Living Scenes」pure kernels (no DOM, no wall clock, no randomness).
 * In this series every syllable moves the picture behind it and the picture moves the syllables,
 * so the curves here describe that exchange as a function of lyric time alone.
 */
import { parseHexRgb } from '../stageModeUtils';
import { clamp01, smoothstep } from './cinemaModeKernels';
import { finite } from './glyphFxKernels';
import { rgbToHsl, toneHex } from './metamorphKernels';

export function mixHex(a: string, b: string, t: number): string {
  const p = parseHexRgb(a);
  const q = parseHexRgb(b);
  const u = clamp01(finite(t, 0));
  return `#${p.map((v, i) => Math.round(v + (q[i] - v) * u).toString(16).padStart(2, '0')).join('')}`;
}

/** Leans a scene colour towards the theme accent without giving up its lightness. */
export function tintHex(base: string, accent: string, amount: number): string {
  const [, s, l] = rgbToHsl(...parseHexRgb(base));
  return mixHex(base, toneHex(accent, 0, Math.max(0.3, s), l), amount);
}

/**
 * Seconds a syllable may take to settle. Early syllables of a slow line get more time, fast lines
 * stay crisp, and nothing is left half-visible for longer than a breath.
 */
export function settleWindowSec(startMs: number, lineEndMs: number): number {
  const room = Math.max(0, (finite(lineEndMs, 0) - finite(startMs, 0)) / 1000 - 0.45);
  return Math.min(1.2, 0.45 + room * 0.22);
}

/** 0..1 how far a syllable struck at `startMs` has arrived. */
export function evalArrival(nowMs: number, startMs: number, lineEndMs: number): number {
  return smoothstep(0, settleWindowSec(startMs, lineEndMs), (finite(nowMs, 0) - finite(startMs, 0)) / 1000);
}

/** The swell a syllable sends through the scene: up while it is sung, then a long easy release. */
export function evalSwell(ageSec: number, holdSec: number): number {
  const age = finite(ageSec, -1);
  const hold = Math.max(0.5, Math.min(2.5, finite(holdSec, 0.5)));
  return smoothstep(0, 0.5, age) * (1 - smoothstep(hold, hold + 1.7, age));
}

/** Signed height of one ring of water `dist` away from where a syllable fell. */
export function evalRipple(dist: number, ageSec: number, speed: number, wavelength: number): number {
  const age = finite(ageSec, -1);
  if (age <= 0 || age > 5) return 0;
  const u = (Math.max(0, finite(dist, 0)) - speed * age) / Math.max(1e-6, wavelength);
  if (u > 1.8 || u < -1.8) return 0;
  return Math.sin(u * Math.PI * 2) * Math.exp(-u * u * 1.5) * Math.exp(-age * 0.95) * smoothstep(0, 0.2, age);
}

export interface GuidePoint {
  ms: number;
  x: number;
  y: number;
}

/** Position on a timed polyline, averaged over a window so corners and row changes become glides. */
export function followGuide(points: readonly GuidePoint[], nowMs: number, windowMs: number): { x: number; y: number } {
  if (points.length === 0) return { x: 0, y: 0 };
  const at = (ms: number) => {
    if (ms <= points[0].ms) return points[0];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      if (ms > b.ms) continue;
      const t = b.ms > a.ms ? (ms - a.ms) / (b.ms - a.ms) : 1;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    return points[points.length - 1];
  };
  let x = 0;
  let y = 0;
  let sum = 0;
  for (let k = -6; k <= 6; k++) {
    const weight = 1 + Math.cos((k / 7) * Math.PI);
    const p = at(finite(nowMs, 0) + (k / 6) * windowMs * 0.5);
    x += p.x * weight;
    y += p.y * weight;
    sum += weight;
  }
  return { x: x / sum, y: y / sum };
}

export interface Route {
  x: number[];
  y: number[];
  /** Distance travelled at every point */
  len: number[];
  /** Distance travelled at every input point */
  stops: number[];
}

/** Polyline with rounded corners, measured, so a train can run along it at an even pace. */
export function buildRoute(points: ReadonlyArray<readonly [number, number]>, radius: number): Route {
  const route: Route = { x: [], y: [], len: [], stops: [] };
  const push = (x: number, y: number) => {
    const n = route.x.length;
    const step = n > 0 ? Math.hypot(x - route.x[n - 1], y - route.y[n - 1]) : 0;
    route.x.push(x);
    route.y.push(y);
    route.len.push(n > 0 ? route.len[n - 1] + step : 0);
  };
  points.forEach(([x, y], i) => {
    const prev = points[i - 1];
    const next = points[i + 1];
    if (!prev || !next) {
      push(x, y);
      route.stops.push(route.len[route.len.length - 1]);
      return;
    }
    const a = Math.hypot(x - prev[0], y - prev[1]) || 1;
    const b = Math.hypot(next[0] - x, next[1] - y) || 1;
    const r = Math.min(radius, a / 2, b / 2);
    const x0 = x + ((prev[0] - x) / a) * r;
    const y0 = y + ((prev[1] - y) / a) * r;
    const x1 = x + ((next[0] - x) / b) * r;
    const y1 = y + ((next[1] - y) / b) * r;
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      const u = 1 - t;
      push(u * u * x0 + 2 * u * t * x + t * t * x1, u * u * y0 + 2 * u * t * y + t * t * y1);
      if (k === 3) route.stops.push(route.len[route.len.length - 1]);
    }
  });
  return route;
}

/** Point and heading on a route at a travelled distance. */
export function routeAt(route: Route, distance: number): { x: number; y: number; angle: number; index: number } {
  const n = route.x.length;
  if (n === 0) return { x: 0, y: 0, angle: 0, index: 0 };
  const d = Math.max(0, Math.min(route.len[n - 1], finite(distance, 0)));
  let i = 1;
  while (i < n - 1 && route.len[i] < d) i++;
  const j = Math.min(i, n - 1);
  const a = Math.max(0, j - 1);
  const span = route.len[j] - route.len[a];
  const t = span > 0 ? (d - route.len[a]) / span : 0;
  return {
    x: route.x[a] + (route.x[j] - route.x[a]) * t,
    y: route.y[a] + (route.y[j] - route.y[a]) * t,
    angle: Math.atan2(route.y[j] - route.y[a], route.x[j] - route.x[a]),
    index: j,
  };
}
