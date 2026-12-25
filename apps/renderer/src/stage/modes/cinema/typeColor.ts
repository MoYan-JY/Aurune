// SPDX-License-Identifier: GPL-3.0-only

/** Colour helpers of the 百变活字 stages. */

export type Rgb = readonly [number, number, number];
export const css = (c: Rgb, a = 1) => `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${a.toFixed(3)})`;
export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export const hue = (c: Rgb): [number, number, number] => {
  const [r, g, b] = [c[0] / 255, c[1] / 255, c[2] / 255];
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  const d = hi - lo;
  if (d < 0.02) return [225, 0.35, (hi + lo) / 2];
  const k = hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const l = (hi + lo) / 2;
  return [k * 60, d / (1 - Math.abs(2 * l - 1) + 1e-6), l];
};
export const hsl = (h: number, s: number, l: number): Rgb => {
  const k = (n: number) => (n + (((h % 360) + 360) % 360) / 30) % 12;
  const f = (n: number) => 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return [f(0), f(8), f(4)];
};

export const luminance = (c: Rgb): number => {
  const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : Math.pow((v / 255 + 0.055) / 1.055, 2.4));
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};
/** Darkens or lightens a colour just far enough to be read. */
export const atMost = (c: Rgb, l: number): Rgb => {
  let out = c;
  for (let i = 0; i < 40 && luminance(out) > l; i++) out = mix(out, [0, 0, 0], 0.05);
  return out;
};
export const atLeast = (c: Rgb, l: number): Rgb => {
  let out = c;
  for (let i = 0; i < 40 && luminance(out) < l; i++) out = mix(out, [255, 255, 255], 0.05);
  return out;
};

export const contrast = (a: Rgb, b: Rgb): number => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
