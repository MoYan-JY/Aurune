// SPDX-License-Identifier: GPL-3.0-only

import * as THREE from 'three';
import type { StartidePreset } from '@meloharbor/shared';
export function getThreeBodySunPos(sunIdx: number, t: number, mot: number): [number, number, number] {
  const m = Math.max(0.15, mot);
  if (sunIdx === 0) {
    // Sun Alpha: sweeping golden figure-8 orbit
    const w = t * 0.34 * m;
    return [3.95 * Math.cos(w), 1.55 * Math.sin(w * 2.0), -2.0 + 2.35 * Math.sin(w)];
  }
  if (sunIdx === 1) {
    // Sun Beta: inclined cyan-blue main-sequence companion
    const w = t * 0.42 * m + 2.094;
    return [3.65 * Math.cos(w), 2.15 * Math.sin(w + 0.58), -2.0 + 2.55 * Math.sin(w)];
  }
  // Sun Gamma: counter-inclined crimson dwarf
  const w = t * 0.28 * m + 4.189;
  return [3.45 * Math.cos(w), -1.85 * Math.cos(w * 1.24), -2.0 + 2.25 * Math.sin(w)];
}


function rotatePointX(y: number, z: number, angle: number): [number, number] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [y * c - z * s, y * s + z * c];
}

function rotatePointZ(x: number, y: number, angle: number): [number, number] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [x * c - y * s, x * s + y * c];
}

export function computeFormationTargets(
  preset: StartidePreset,
  count: number,
  outPos: Float32Array,
  outCol: Float32Array,
  accentHex: string,
  coverPixels?: { cols: number; rows: number; data: Uint8ClampedArray } | null
): void {
  const cPure = new THREE.Color('#fffdf7');
  const cAccent = new THREE.Color(accentHex || '#e6c37a');
  const cAccentLight = cAccent.clone().lerp(cPure, 0.48);
  const cAccentDeep = cAccent.clone().multiplyScalar(0.46);
  const cAmberHot = new THREE.Color('#ffb54a');
  const cAmberDeep = new THREE.Color('#b85418');
  const cAurora = new THREE.Color('#82e6c8');
  const cIce = new THREE.Color('#a8d4ff');
  const cViolet = new THREE.Color('#bba0ff');
  const tmpCol = new THREE.Color();

  // Precompute 12 edges + 8 vertices of unit cube for precision architectural hypercube sculpture
  const cubeEdges: Array<[[number, number, number], [number, number, number]]> = [
    [[-1, -1, -1], [1, -1, -1]], [[1, -1, -1], [1, 1, -1]], [[1, 1, -1], [-1, 1, -1]], [[-1, 1, -1], [-1, -1, -1]],
    [[-1, -1, 1], [1, -1, 1]], [[1, -1, 1], [1, 1, 1]], [[1, 1, 1], [-1, 1, 1]], [[-1, 1, 1], [-1, -1, 1]],
    [[-1, -1, -1], [-1, -1, 1]], [[1, -1, -1], [1, -1, 1]], [[1, 1, -1], [1, 1, 1]], [[-1, 1, -1], [-1, 1, 1]],
  ];

  for (let i = 0; i < count; i++) {
    const u = i / Math.max(1, count - 1);
    let x = 0;
    let y = 0;
    let z = 0;

    if (preset === 'nebula_vortex') {
      // Gallery-grade refined 3-arm Logarithmic Spiral Galaxy: crisp sculpted arms + generous calm negative space
      if (i < count * 0.12) {
        const r = Math.pow(Math.random(), 2.0) * 1.95;
        const a = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        x = r * Math.sin(phi) * Math.cos(a);
        y = r * Math.cos(phi) * 0.34;
        z = r * Math.sin(phi) * Math.sin(a) - 2.4;
        tmpCol.lerpColors(cPure, cAccentLight, r / 1.95);
      } else if (i < count * 0.94) {
        const arms = 3;
        const arm = i % arms;
        const tArm = (i - count * 0.12) / (count * 0.82);
        const radius = 1.65 + Math.pow(tArm, 0.76) * 10.0;
        const isRidge = i % 4 !== 0; // 3/4 clean sculptural arm ribbon, 1/4 subtle gossamer mist
        const spin = radius * 0.44 + (arm / arms) * Math.PI * 2 + (isRidge ? 0 : 0.18);
        const spreadAmp = isRidge ? 0.09 + radius * 0.024 : 0.28 + radius * 0.065;
        const lx = Math.cos(spin) * radius + (Math.random() - 0.5) * spreadAmp;
        const ly = (Math.random() - 0.5) * (isRidge ? 0.12 + radius * 0.02 : 0.34 + radius * 0.036);
        const lz = Math.sin(spin) * radius + (Math.random() - 0.5) * spreadAmp;
        const [ry, rz] = rotatePointX(ly, lz, 0.66);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.18);
        x = rx;
        y = ry2;
        z = rz - 2.4;
        const tCol = Math.min(1, radius / 11.4);
        if (tCol < 0.3) tmpCol.lerpColors(cPure, cAccentLight, tCol / 0.3);
        else if (tCol < 0.7) tmpCol.lerpColors(cAccentLight, cAccent, (tCol - 0.3) / 0.4);
        else tmpCol.lerpColors(cAccent, isRidge ? cIce : cAccentDeep, (tCol - 0.7) / 0.3);
      } else {
        // Sparse outer perimeter anchor stars keeping central lyric zone breathable & uncluttered
        const a = Math.random() * Math.PI * 2;
        const r = 6.2 + Math.random() * 6.8;
        const lx = Math.cos(a) * r;
        const ly = (Math.random() - 0.5) * 5.2;
        const lz = Math.sin(a) * r * 0.48;
        x = lx;
        y = ly;
        z = lz - 3.8;
        tmpCol.lerpColors(cAccentLight, cIce, Math.random() * 0.5);
      }
    } else if (preset === 'blackhole_accretion') {
      // Gargantua Cinematic Accretion Disk: inner incandescent photon sparks + 4-arm Keplerian disk + Einstein lensing arches
      if (i < count * 0.14) {
        // Razor-crisp inner photon-ring sparks hugging the event horizon
        const a = (i / (count * 0.14)) * Math.PI * 2 + (Math.random() - 0.5) * 0.05;
        const r = 1.66 + Math.pow(Math.random(), 2.2) * 0.32;
        const [rx, ry] = rotatePointZ(Math.cos(a) * r, Math.sin(a) * r, -0.16);
        x = rx;
        y = ry;
        z = -1.4 + (Math.random() - 0.5) * 0.14;
        tmpCol.lerpColors(cPure, cAccentLight, Math.random() * 0.5);
      } else if (i < count * 0.76) {
        const f = (i - count * 0.14) / (count * 0.62);
        const arm = i % 4;
        const r = 1.72 + Math.pow(f, 1.38) * 7.2;
        const spiralAngle = Math.log(r) * 3.1 + (arm / 4) * Math.PI * 2 + f * Math.PI * 2 * 16;
        const jitterA = (Math.random() - 0.5) * (0.22 + (r - 1.7) * 0.04);
        const a = spiralAngle + jitterA;
        const thickness = 0.05 + Math.pow((r - 1.7) / 7.2, 1.35) * 0.30;
        const lx = Math.cos(a) * r;
        const ly = (Math.random() - 0.5) * thickness;
        const lz = Math.sin(a) * r;
        const [ry, rz] = rotatePointX(ly, lz, 0.44);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.16);
        x = rx;
        y = ry2;
        z = rz - 1.4;
        const heat = Math.max(0, 1 - (r - 1.72) / 6.6);
        if (heat > 0.65) tmpCol.lerpColors(cAccentLight, cPure, (heat - 0.65) / 0.35);
        else if (heat > 0.3) tmpCol.lerpColors(cAmberHot, cAccentLight, (heat - 0.3) / 0.35);
        else tmpCol.lerpColors(cAmberDeep, cAmberHot, heat / 0.3);
      } else {
        // Upper & Lower Curved Gravitational-Lensing Einstein Photon Halos
        const isUpper = i % 2 === 0;
        const rArch = 1.66 + Math.pow(Math.random(), 2.1) * 1.45;
        const theta = (Math.random() * 0.88 + 0.06) * Math.PI;
        const lx = Math.cos(theta) * rArch * 1.12;
        const ly = (isUpper ? 1 : -1) * Math.sin(theta) * rArch * (isUpper ? 1.02 : 0.84);
        const lz = -0.22 - Math.sin(theta) * 0.68 + (Math.random() - 0.5) * 0.16;
        const [rx, ry] = rotatePointZ(lx, ly, -0.16);
        x = rx;
        y = ry;
        z = lz - 1.4;
        const edgeHeat = Math.max(0, 1 - (rArch - 1.66) / 1.45);
        tmpCol.lerpColors(cAccent, cPure, edgeHeat * 0.86);
      }
    } else if (preset === 'cover_particles') {
      const side = Math.ceil(Math.sqrt(count));
      const cx = i % side;
      const cy = Math.floor(i / side);
      const sizeWorld = 7.4;
      x = (cx / Math.max(1, side - 1) - 0.5) * sizeWorld;
      y = -(cy / Math.max(1, side - 1) - 0.5) * sizeWorld;
      if (coverPixels && coverPixels.cols > 0 && coverPixels.rows > 0) {
        const px = Math.min(coverPixels.cols - 1, Math.floor((cx / side) * coverPixels.cols));
        const py = Math.min(coverPixels.rows - 1, Math.floor((cy / side) * coverPixels.rows));
        const pIdx = (py * coverPixels.cols + px) * 4;
        const R = coverPixels.data[pIdx] / 255;
        const G = coverPixels.data[pIdx + 1] / 255;
        const B = coverPixels.data[pIdx + 2] / 255;
        z = -1.4;
        tmpCol.setRGB(
          Math.min(1, Math.pow(R, 0.92) * 1.06 + 0.03),
          Math.min(1, Math.pow(G, 0.92) * 1.06 + 0.03),
          Math.min(1, Math.pow(B, 0.92) * 1.06 + 0.03)
        );
      } else {
        z = -1.4;
        tmpCol.lerpColors(cAccentLight, cAccentDeep, u);
      }
    } else if (preset === 'quantum_sphere') {
      // Concentric Dual-Shell Geodesic Dyson Sphere + Meridian Arcs + 3 Tilted Gyroscopic Energy Rings
      if (i < count * 0.22) {
        // Luminous inner quantum nucleus shell
        const idx = i / (count * 0.22);
        const phi = Math.acos(1 - 2 * idx);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const r = 1.95 + (Math.random() - 0.5) * 0.08;
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi);
        z = r * Math.sin(phi) * Math.sin(theta) - 1.6;
        tmpCol.lerpColors(cPure, cAccentLight, (Math.cos(phi) + 1) * 0.45);
      } else if (i < count * 0.68) {
        // Outer crystalline geodesic sphere + subtle latitude bands
        const idx = (i - count * 0.22) / (count * 0.46);
        const phi = Math.acos(1 - 2 * idx);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const bandHighlight = Math.abs(Math.sin(phi * 6)) < 0.14;
        const r = 3.85 + (bandHighlight ? 0.06 : 0) + (Math.random() - 0.5) * 0.06;
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi);
        z = r * Math.sin(phi) * Math.sin(theta) - 1.6;
        tmpCol.copy(bandHighlight ? cPure : cAccent).lerp(cIce, bandHighlight ? 0.18 : 0.08);
      } else {
        // 3 mutually tilted gossamer gyroscopic rings
        const ringIdx = i % 3;
        const angle = ((i - count * 0.68) / (count * 0.32)) * Math.PI * 2 * 3;
        const r = ringIdx === 0 ? 5.15 : ringIdx === 1 ? 5.95 : 6.75;
        const lx = Math.cos(angle) * r + (Math.random() - 0.5) * 0.07;
        const ly = (Math.random() - 0.5) * 0.07;
        const lz = Math.sin(angle) * r + (Math.random() - 0.5) * 0.07;
        const tiltX = ringIdx === 0 ? 0.55 : ringIdx === 1 ? -0.68 : 1.15;
        const tiltZ = ringIdx === 0 ? 0.26 : ringIdx === 1 ? -0.38 : 0.58;
        const [ry, rz] = rotatePointX(ly, lz, tiltX);
        const [rx, ry2] = rotatePointZ(lx, ry, tiltZ);
        x = rx;
        y = ry2;
        z = rz - 1.6;
        tmpCol.copy(ringIdx === 0 ? cPure : ringIdx === 1 ? cAccentLight : cIce);
      }
    } else if (preset === 'dna_helix') {
      // Sculptural Quantized Double Helix: 2 glowing braided phosphate strands + 28 crisp discrete base-pair rungs + junction nodes!
      if (i < count * 0.64) {
        const strand = i % 2 === 0 ? 0 : Math.PI;
        const tLocal = (i / (count * 0.64) - 0.5) * 16.4;
        const angle = tLocal * 0.68;
        const rHelix = 2.55;
        // Thin braided ribbon thickness for silky architectural depth
        const subAngle = (i % 5) * 1.256;
        const tubeR = 0.11;
        const lx = tLocal * 0.88;
        const ly = Math.cos(angle + strand) * rHelix + Math.cos(subAngle) * tubeR;
        const lz = Math.sin(angle + strand) * rHelix + Math.sin(subAngle) * tubeR;
        const [rx, ry] = rotatePointZ(lx, ly, 0.22);
        x = rx;
        y = ry;
        z = lz - 1.8;
        tmpCol.lerpColors(strand === 0 ? cPure : cAccent, strand === 0 ? cAccentLight : cIce, 0.32);
      } else if (i < count * 0.90) {
        // 28 discrete evenly spaced base-pair rungs (crisp architectural ladder, zero random fog!)
        const rungCount = 28;
        const rungIdx = i % rungCount;
        const tRung = ((rungIdx + 0.5) / rungCount - 0.5) * 15.6;
        const angle = tRung * 0.68;
        const bridge = (Math.random() - 0.5) * 2;
        const rHelix = 2.52;
        const lx = tRung * 0.88 + (Math.random() - 0.5) * 0.04;
        const ly = Math.cos(angle) * rHelix * bridge;
        const lz = Math.sin(angle) * rHelix * bridge;
        const [rx, ry] = rotatePointZ(lx, ly, 0.22);
        x = rx;
        y = ry;
        z = lz - 1.8;
        tmpCol.lerpColors(cAccentLight, bridge >= 0 ? cPure : cIce, Math.abs(bridge) * 0.72);
      } else {
        // Luminous nucleotide junction light-beads at each rung anchor
        const rungCount = 28;
        const rungIdx = i % rungCount;
        const strand = (Math.floor(i / rungCount) % 2) * Math.PI;
        const tRung = ((rungIdx + 0.5) / rungCount - 0.5) * 15.6;
        const angle = tRung * 0.68;
        const rHelix = 2.55;
        const lx = tRung * 0.88 + (Math.random() - 0.5) * 0.14;
        const ly = Math.cos(angle + strand) * rHelix + (Math.random() - 0.5) * 0.14;
        const lz = Math.sin(angle + strand) * rHelix + (Math.random() - 0.5) * 0.14;
        const [rx, ry] = rotatePointZ(lx, ly, 0.22);
        x = rx;
        y = ry;
        z = lz - 1.8;
        tmpCol.copy(cPure);
      }
    } else if (preset === 'aurora_ribbon') {
      // 4 Flowing Silk-Curtain Aurora Waves with crisp vertical magnetic light striations & emerald-gold-violet spectrum
      const curtain = i % 4;
      const tCurtain = Math.floor(i / 4) / Math.max(1, Math.floor(count / 4));
      const s = (tCurtain - 0.5) * 20.0 + (Math.random() - 0.5) * 0.16;
      // Quantized vertical shimmer columns along the curtain
      const vFrac = Math.pow(Math.random(), 0.78); // denser luminous lower hem, gossamer rising crown
      const h = (vFrac - 0.42) * 5.8;
      const wave =
        Math.sin(s * 0.34 + curtain * 1.55) * 2.1 +
        Math.cos(s * 0.18 - curtain * 0.9) * 1.1;
      x = s;
      y = h + Math.cos(s * 0.24 + curtain * 1.2) * 0.95 + (curtain - 1.5) * 0.65;
      z = wave - 2.6 + (curtain - 1.5) * 1.45;
      if (vFrac < 0.25) tmpCol.lerpColors(cPure, cAurora, vFrac / 0.25);
      else if (vFrac < 0.65) tmpCol.lerpColors(cAurora, cAccentLight, (vFrac - 0.25) / 0.4);
      else tmpCol.lerpColors(cAccentLight, cViolet, (vFrac - 0.65) / 0.35);
    } else if (preset === 'star_waterfall') {
      // THREE-BODY TRI-SOLAR ORBITAL SYSTEM (三体·三日环绕): 3 incandescent orbiting suns + sweeping 3D figure-8 trails + Trisolaris crystal planet!
      const pCorona = count * 0.36;
      const pTrail = count * 0.78;
      const pPlanet = count * 0.92;
      const cSunGold = new THREE.Color('#ffcf6b');
      const cSunBlue = new THREE.Color('#80d4ff');
      const cSunRed = new THREE.Color('#ff724c');

      if (i < pCorona) {
        // Dense coronal photosphere shells & flare prominences anchored on the 3 suns
        const sunIdx = i % 3;
        const [sx, sy, sz] = getThreeBodySunPos(sunIdx, 0, 1);
        const baseR = sunIdx === 0 ? 0.88 : sunIdx === 1 ? 0.68 : 0.56;
        const shellR = baseR * (0.45 + Math.pow(Math.random(), 0.72) * 0.95);
        const a = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        x = sx + shellR * Math.sin(phi) * Math.cos(a);
        y = sy + shellR * Math.cos(phi);
        z = sz + shellR * Math.sin(phi) * Math.sin(a);
        const sc = sunIdx === 0 ? cSunGold : sunIdx === 1 ? cSunBlue : cSunRed;
        tmpCol.lerpColors(cPure, sc, Math.min(1, shellR / (baseR * 1.3)));
      } else if (i < pTrail) {
        // Sweeping luminous figure-8 / three-body orbital ribbons trailing behind each sun!
        const sunIdx = i % 3;
        const frac = (i - pCorona) / Math.max(1, pTrail - pCorona);
        const [tx0, ty0, tz0] = getThreeBodySunPos(sunIdx, -frac * 5.2, 1);
        const spread = 0.06 + frac * 0.28;
        x = tx0 + (Math.random() - 0.5) * spread;
        y = ty0 + (Math.random() - 0.5) * spread;
        z = tz0 + (Math.random() - 0.5) * spread;
        const sc = sunIdx === 0 ? cSunGold : sunIdx === 1 ? cSunBlue : cSunRed;
        tmpCol.lerpColors(cPure, sc, 0.35 + frac * 0.6);
      } else if (i < pPlanet) {
        // Trisolaris planet + fine tilted golden ring orbiting the shared gravitational center
        const localIdx = i - pTrail;
        const localTotal = Math.max(1, pPlanet - pTrail);
        if (localIdx < localTotal * 0.55) {
          const idx = localIdx / (localTotal * 0.55);
          const phi = Math.acos(1 - 2 * idx);
          const theta = Math.PI * (1 + Math.sqrt(5)) * localIdx;
          const r = 0.44;
          x = r * Math.sin(phi) * Math.cos(theta);
          y = r * Math.cos(phi);
          z = r * Math.sin(phi) * Math.sin(theta) - 2.0;
          tmpCol.lerpColors(cIce, cPure, 0.45);
        } else {
          const ang = Math.random() * Math.PI * 2;
          const r = 0.68 + Math.random() * 0.44;
          const lx = Math.cos(ang) * r;
          const ly = (Math.random() - 0.5) * 0.03;
          const lz = Math.sin(ang) * r;
          const [ry, rz] = rotatePointX(ly, lz, 0.62);
          x = lx;
          y = ry;
          z = rz - 2.0;
          tmpCol.lerpColors(cAccent, cPure, 0.5);
        }
      } else {
        // Subtle deep gravitational stardust halo
        const r = 4.6 + Math.random() * 4.4;
        const a = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        x = r * Math.sin(phi) * Math.cos(a);
        y = r * Math.cos(phi) * 0.72;
        z = r * Math.sin(phi) * Math.sin(a) - 2.0;
        tmpCol.lerpColors(cAccentDeep, cAccentLight, Math.random());
      }
    } else if (preset === 'lyric_dissolve') {
      // Background formation stays quiescent (hidden during lyric_dissolve mode)
      x = 0;
      y = 0;
      z = -20;
      tmpCol.copy(cAccent);
    } else if (preset === 'astrolabe_clock' || preset === 'kinetic_editorial') {
      // Serene perimeter constellation stardust ring framing Typography PV stages with generous calm negative space
      const angle = (i / Math.max(1, count)) * Math.PI * 2 * 13 + (Math.random() - 0.5) * 0.14;
      const r = 5.6 + Math.pow(Math.random(), 0.85) * 6.4;
      const lx = Math.cos(angle) * r;
      const ly = (Math.random() - 0.5) * 5.4;
      const lz = Math.sin(angle) * r * 0.48 - 4.0;
      x = lx;
      y = ly;
      z = lz;
      tmpCol.lerpColors(cAccentDeep, i % 6 === 0 ? cPure : cAccentLight, Math.random() * 0.75);
    } else if (preset === 'cyber_cube') {
      // ARCHITECTURAL 4D TESSERACT SANCTUARY (triple nested golden-ratio cubes + vertex light-beads + subtle crystal face lattice + equatorial calibration ring!)
      const p0 = count * 0.28; // Outer cube crisp double-rail edges
      const p1 = count * 0.50; // Middle golden-ratio cube rotated 45 deg around Y
      const p2 = count * 0.64; // Inner hyper-core cube
      const p3 = count * 0.78; // 8 diagonal 4D hyper-struts + central singularity core
      const p4 = count * 0.86; // Luminous corner vertex star-nodes
      const p5 = count * 0.93; // Subtle crystal face grid lattice (restrained & clean!)
      let lx = 0;
      let ly = 0;
      let lz = 0;

      if (i < p0) {
        const edge = cubeEdges[i % cubeEdges.length];
        const tEdge = Math.random();
        const rail = i % 2 === 0 ? 3.85 : 3.72; // crisp beveled double-rail
        const jitter = (Math.random() - 0.5) * 0.035;
        lx = (edge[0][0] + (edge[1][0] - edge[0][0]) * tEdge) * rail + jitter;
        ly = (edge[0][1] + (edge[1][1] - edge[0][1]) * tEdge) * rail + jitter;
        lz = (edge[0][2] + (edge[1][2] - edge[0][2]) * tEdge) * rail + jitter;
        tmpCol.lerpColors(cAccent, cPure, Math.abs(tEdge - 0.5) * 1.4);
      } else if (i < p1) {
        // Middle nested cube rotated 45° for sacred diamond-cube crystal geometry!
        const edge = cubeEdges[i % cubeEdges.length];
        const tEdge = Math.random();
        const half = 2.48;
        const cx = (edge[0][0] + (edge[1][0] - edge[0][0]) * tEdge) * half;
        const cy = (edge[0][1] + (edge[1][1] - edge[0][1]) * tEdge) * half;
        const cz = (edge[0][2] + (edge[1][2] - edge[0][2]) * tEdge) * half;
        const c45 = Math.SQRT1_2;
        lx = cx * c45 - cz * c45;
        ly = cy;
        lz = cx * c45 + cz * c45;
        tmpCol.lerpColors(cAccentLight, cIce, 0.28);
      } else if (i < p2) {
        const edge = cubeEdges[i % cubeEdges.length];
        const tEdge = Math.random();
        const half = 1.26;
        lx = (edge[0][0] + (edge[1][0] - edge[0][0]) * tEdge) * half;
        ly = (edge[0][1] + (edge[1][1] - edge[0][1]) * tEdge) * half;
        lz = (edge[0][2] + (edge[1][2] - edge[0][2]) * tEdge) * half;
        tmpCol.lerpColors(cPure, cAccentLight, 0.4);
      } else if (i < p3) {
        if (i % 5 === 0) {
          // Central incandescent quantum core gem
          const r = Math.pow(Math.random(), 1.5) * 0.55;
          const a = Math.random() * Math.PI * 2;
          const phi = Math.acos(2 * Math.random() - 1);
          lx = r * Math.sin(phi) * Math.cos(a);
          ly = r * Math.cos(phi);
          lz = r * Math.sin(phi) * Math.sin(a);
          tmpCol.copy(cPure);
        } else {
          // 8 diagonal tesseract hyper-struts connecting inner <-> outer vertices
          const cornerIdx = i % 8;
          const sx = cornerIdx & 1 ? 1 : -1;
          const sy = cornerIdx & 2 ? 1 : -1;
          const sz = cornerIdx & 4 ? 1 : -1;
          const tStrut = Math.random();
          const half = 1.26 + tStrut * (3.85 - 1.26);
          lx = sx * half;
          ly = sy * half;
          lz = sz * half;
          tmpCol.lerpColors(cPure, cAccent, tStrut);
        }
      } else if (i < p4) {
        // Luminous precision light-beads at all 16 inner & outer corners
        const isOuterCorner = i % 2 === 0;
        const cornerIdx = Math.floor(i / 2) % 8;
        const half = isOuterCorner ? 3.85 : 1.26;
        const sx = cornerIdx & 1 ? 1 : -1;
        const sy = cornerIdx & 2 ? 1 : -1;
        const sz = cornerIdx & 4 ? 1 : -1;
        const r = Math.pow(Math.random(), 1.8) * 0.22;
        const a = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        lx = sx * half + r * Math.sin(phi) * Math.cos(a);
        ly = sy * half + r * Math.cos(phi);
        lz = sz * half + r * Math.sin(phi) * Math.sin(a);
        tmpCol.copy(cPure);
      } else if (i < p5) {
        // Delicate architectural crosshairs on the 6 faces of the outer cube (clean, zero clutter!)
        const face = i % 6;
        const tLine = (Math.random() - 0.5) * 2 * 3.82;
        const axis = Math.floor(i / 6) % 2;
        const uCoord = axis === 0 ? tLine : 0;
        const vCoord = axis === 1 ? tLine : 0;
        const h = 3.82;
        if (face === 0) { lx = uCoord; ly = vCoord; lz = h; }
        else if (face === 1) { lx = uCoord; ly = vCoord; lz = -h; }
        else if (face === 2) { lx = h; ly = uCoord; lz = vCoord; }
        else if (face === 3) { lx = -h; ly = uCoord; lz = vCoord; }
        else if (face === 4) { lx = uCoord; ly = h; lz = vCoord; }
        else { lx = uCoord; ly = -h; lz = vCoord; }
        tmpCol.lerpColors(cAccentDeep, cAccentLight, 0.55);
      } else {
        // Sleek equatorial calibration halo orbiting the hypercube
        const a = ((i - p5) / Math.max(1, count - p5)) * Math.PI * 2;
        const r = 5.95 + (Math.random() - 0.5) * 0.08;
        lx = Math.cos(a) * r;
        ly = (Math.random() - 0.5) * 0.06;
        lz = Math.sin(a) * r;
        tmpCol.lerpColors(cAccent, cPure, 0.45);
      }

      const [ry, rz] = rotatePointX(ly, lz, 0.44);
      const [rx, ry2] = rotatePointZ(lx, ry, 0.22);
      x = rx;
      y = ry2;
      z = rz - 1.8;
    } else if (preset === 'tidal_ring') {
      // Sculpted Saturnian Planet with Equatorial Cloud Bands + 4 Concentric Rings with Crisp Cassini Division + 3 Orbiting Moonlets
      if (i < count * 0.24) {
        const idx = i / (count * 0.24);
        const phi = Math.acos(1 - 2 * idx);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const r = 1.92;
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi) * 0.92; // authentic oblate planetary elegance
        z = r * Math.sin(phi) * Math.sin(theta) - 1.6;
        const band = 0.5 + 0.5 * Math.sin(phi * 10);
        tmpCol.lerpColors(cAccent, cPure, band * 0.68);
      } else if (i < count * 0.96) {
        // 4 Rings with genuine Cassini dark gap between r=4.85 and r=5.45!
        const band = i % 4;
        const ringRanges: Array<[number, number]> = [
          [2.75, 3.55], // Inner C ring
          [3.65, 4.85], // Dense luminous B ring
          [5.48, 6.65], // Crisp outer A ring (after Cassini gap!)
          [7.05, 7.65], // Gossamer F ring
        ];
        const [rMin, rMax] = ringRanges[band];
        const angle = (i / count) * Math.PI * 2 * 31 + Math.random() * 0.05;
        const r = rMin + Math.random() * (rMax - rMin);
        const lx = Math.cos(angle) * r;
        const ly = (Math.random() - 0.5) * 0.06;
        const lz = Math.sin(angle) * r;
        const [ry, rz] = rotatePointX(ly, lz, 0.6);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.22);
        x = rx;
        y = ry2;
        z = rz - 1.6;
        tmpCol.copy(band === 1 ? cPure : band === 2 ? cAccentLight : band === 0 ? cAccent : cIce);
      } else {
        // 3 delicate glowing shepherd moonlets
        const moonIdx = i % 3;
        const mAng = moonIdx * 2.15 + 0.4;
        const mR = moonIdx === 0 ? 5.16 : moonIdx === 1 ? 6.85 : 8.15;
        const rDot = Math.pow(Math.random(), 1.6) * 0.24;
        const a = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const lx = Math.cos(mAng) * mR + rDot * Math.sin(phi) * Math.cos(a);
        const ly = rDot * Math.cos(phi);
        const lz = Math.sin(mAng) * mR + rDot * Math.sin(phi) * Math.sin(a);
        const [ry, rz] = rotatePointX(ly, lz, 0.6);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.22);
        x = rx;
        y = ry2;
        z = rz - 1.6;
        tmpCol.copy(cPure);
      }
    } else if (preset === 'orbit_ring') {
      // orbit_ring (星轨环词): Twin inclined luminous celestial star-rings + equatorial dust halo
      const ringBand = i % 10;
      const theta = Math.random() * Math.PI * 2;
      if (ringBand < 6) {
        const radius = 4.95 + (Math.random() - 0.5) * 0.52;
        const lx = Math.cos(theta) * radius;
        const ly = (Math.random() - 0.5) * 0.14;
        const lz = Math.sin(theta) * radius;
        const [ry, rz] = rotatePointX(ly, lz, 0.34);
        const [rx, ry2] = rotatePointZ(lx, ry, -0.14);
        x = rx;
        y = ry2;
        z = rz - 1.3;
        tmpCol.lerpColors(cAccent, cPure, Math.random() * 0.65);
      } else if (ringBand < 9) {
        const radius = 6.35 + (Math.random() - 0.5) * 0.85;
        const lx = Math.cos(theta) * radius;
        const ly = (Math.random() - 0.5) * 0.24;
        const lz = Math.sin(theta) * radius;
        const [ry, rz] = rotatePointX(ly, lz, -0.28);
        const [rx, ry2] = rotatePointZ(lx, ry, 0.16);
        x = rx;
        y = ry2;
        z = rz - 1.5;
        tmpCol.lerpColors(cIce, cAccentLight, Math.random() * 0.72);
      } else {
        const r = 1.6 + Math.random() * 6.8;
        const phi = Math.acos(2 * Math.random() - 1);
        x = r * Math.sin(phi) * Math.cos(theta);
        y = r * Math.cos(phi) * 0.55;
        z = r * Math.sin(phi) * Math.sin(theta) - 2.4;
        tmpCol.lerpColors(cAccentDeep, cPure, Math.random() * 0.5);
      }
    } else {
      // sound_contour: Architectural 100x100 Concentric Harmonic Wave Amphitheater
      const side = Math.ceil(Math.sqrt(count));
      const row = Math.floor(i / side);
      const col = i % side;
      const gx = (col / Math.max(1, side - 1) - 0.5) * 19.0;
      const gz = (row / Math.max(1, side - 1) - 0.5) * 13.0;
      const radial = Math.hypot(gx * 0.72, gz);
      const gy = -1.7 + Math.cos(radial * 0.85) * 0.48 * Math.exp(-radial * 0.08) + Math.sin(gx * 0.42) * 0.28;
      const [ry, rz] = rotatePointX(gy, gz, 0.36);
      x = gx;
      y = ry;
      z = rz - 2.2;
      const crest = Math.max(0, Math.min(1, 0.52 + Math.cos(radial * 0.85) * 0.48));
      tmpCol.lerpColors(cAccentDeep, crest > 0.72 ? cPure : cAccentLight, crest);
    }

    outPos[i * 3] = x;
    outPos[i * 3 + 1] = y;
    outPos[i * 3 + 2] = z;

    outCol[i * 3] = tmpCol.r;
    outCol[i * 3 + 1] = tmpCol.g;
    outCol[i * 3 + 2] = tmpCol.b;
  }
}
