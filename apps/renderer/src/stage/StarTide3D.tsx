import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { QualityTier, StartidePreset } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';

interface StarTide3DProps {
  preset: StartidePreset;
  active: boolean;
  motion: number;
  qualityTier: QualityTier;
  coverImageUrl: string;
}

/**
 * 100% Clean-Room Original Three.js WebGL2 StarTide 3D Stage (T2.3):
 * Three switchable audio-reactive presets:
 * 1. tidal_ring     — Orbital luminous harbor rings & golden stardust pulsing with live FFT
 * 2. sound_contour  — Topographic acoustic wave ridge undulating with live frequency bins
 * 3. cover_particles — 3D depth-displaced particle relief sampled from active cover / harbor artwork
 *
 * Interactive gentle drag-to-orbit with smooth damped spring return.
 * Respects 4-tier quality & stops rAF completely when hidden or minimized!
 */
export const StarTide3D: React.FC<StarTide3DProps> = ({
  preset,
  active,
  motion,
  qualityTier,
  coverImageUrl,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const sampleAudioMetrics = usePlayerStore((s) => s.sampleAudioMetrics);
  const dragRef = useRef({ down: false, lastX: 0, lastY: 0, rotX: 0, rotY: 0 });

  useEffect(() => {
    const container = hostRef.current;
    if (!container || !active) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: qualityTier === 'ultra',
        alpha: true,
        powerPreference: qualityTier === 'eco' ? 'low-power' : 'high-performance',
      });
    } catch {
      return;
    }

    const dpr = qualityTier === 'ultra' ? Math.min(window.devicePixelRatio, 2) : qualityTier === 'balanced' ? 1.25 : 1;
    renderer.setPixelRatio(dpr);
    renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    renderer.setClearColor(0x060c13, 1);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x060c13, 0.045);

    const camera = new THREE.PerspectiveCamera(
      52,
      (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight),
      0.1,
      200
    );
    camera.position.set(0, 1.4, 9.5);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    // Soft circular bokeh particle texture (eliminates raw square WebGL point sprites)
    const spriteCanvas = document.createElement('canvas');
    spriteCanvas.width = 64;
    spriteCanvas.height = 64;
    const sCtx = spriteCanvas.getContext('2d');
    if (sCtx) {
      const grad = sCtx.createRadialGradient(32, 32, 0, 32, 32, 30);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.35, 'rgba(255,255,255,0.85)');
      grad.addColorStop(0.7, 'rgba(255,255,255,0.22)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, 64, 64);
    }
    const bokehTexture = new THREE.CanvasTexture(spriteCanvas);

    // Subtle deep ambient stars shared across all 3 presets
    const bgStarCount = qualityTier === 'ultra' ? 900 : qualityTier === 'balanced' ? 500 : 240;
    const bgPos = new Float32Array(bgStarCount * 3);
    for (let i = 0; i < bgStarCount; i++) {
      bgPos[i * 3] = (Math.random() - 0.5) * 44;
      bgPos[i * 3 + 1] = (Math.random() - 0.5) * 26;
      bgPos[i * 3 + 2] = -6 - Math.random() * 24;
    }
    const bgGeo = new THREE.BufferGeometry();
    bgGeo.setAttribute('position', new THREE.BufferAttribute(bgPos, 3));
    const bgMat = new THREE.PointsMaterial({
      color: 0x9ec4d6,
      size: 0.14,
      map: bokehTexture,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const bgStars = new THREE.Points(bgGeo, bgMat);
    scene.add(bgStars);

    // Preset-specific geometries
    let updatePreset: (t: number, bass: number, mid: number, treble: number, bins: Uint8Array) => void = () => {};
    const disposables: Array<{ dispose: () => void }> = [bgGeo, bgMat, bokehTexture];

    if (preset === 'tidal_ring') {
      const particleCount = qualityTier === 'ultra' ? 4200 : qualityTier === 'balanced' ? 2400 : 1100;
      const positions = new Float32Array(particleCount * 3);
      const colors = new Float32Array(particleCount * 3);
      const seeds = new Float32Array(particleCount * 3);

      const gold = new THREE.Color('#f1c99b');
      const cyan = new THREE.Color('#6ec6d9');
      const indigo = new THREE.Color('#7a6bb8');

      for (let i = 0; i < particleCount; i++) {
        const ringBand = i % 3;
        const baseRadius = ringBand === 0 ? 2.4 : ringBand === 1 ? 3.8 : 5.2;
        const angle = Math.random() * Math.PI * 2;
        const spread = (Math.random() - 0.5) * (0.45 + ringBand * 0.25);
        const r = baseRadius + spread;
        const y = (Math.random() - 0.5) * (0.35 + ringBand * 0.16);

        positions[i * 3] = Math.cos(angle) * r;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = Math.sin(angle) * r;

        seeds[i * 3] = angle;
        seeds[i * 3 + 1] = r;
        seeds[i * 3 + 2] = Math.random() * Math.PI * 2;

        const c = ringBand === 0 ? gold : ringBand === 1 ? cyan : indigo;
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

      const mat = new THREE.PointsMaterial({
        size: qualityTier === 'ultra' ? 0.145 : 0.17,
        map: bokehTexture,
        vertexColors: true,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      const points = new THREE.Points(geo, mat);
      points.rotation.x = 0.42;
      rootGroup.add(points);

      // Central lighthouse core torus
      const coreGeo = new THREE.TorusGeometry(1.55, 0.018, 12, 96);
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xf1c99b,
        transparent: true,
        opacity: 0.45,
      });
      const coreRing = new THREE.Mesh(coreGeo, coreMat);
      coreRing.rotation.x = Math.PI / 2.2;
      rootGroup.add(coreRing);

      disposables.push(geo, mat, coreGeo, coreMat);

      updatePreset = (t, bass, mid, treble) => {
        const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const waveAmp = 0.14 + bass * 0.65;
        const radialPulse = 1 + bass * 0.12 + mid * 0.06;

        for (let i = 0; i < particleCount; i++) {
          const baseAngle = seeds[i * 3];
          const baseR = seeds[i * 3 + 1];
          const phase = seeds[i * 3 + 2];
          const speed = baseR < 3 ? 0.22 : baseR < 4.5 ? -0.14 : 0.09;
          const a = baseAngle + t * speed * motion;
          const r = baseR * radialPulse;
          arr[i * 3] = Math.cos(a) * r;
          arr[i * 3 + 1] = Math.sin(a * 3 + t * 1.4 + phase) * waveAmp;
          arr[i * 3 + 2] = Math.sin(a) * r;
        }
        posAttr.needsUpdate = true;
        coreRing.scale.setScalar(1 + bass * 0.22);
        coreRing.rotation.z = t * 0.28;
        mat.opacity = 0.72 + treble * 0.26;
      };
    } else if (preset === 'sound_contour') {
      const segX = qualityTier === 'ultra' ? 76 : qualityTier === 'balanced' ? 54 : 34;
      const segZ = qualityTier === 'ultra' ? 48 : qualityTier === 'balanced' ? 34 : 22;
      const planeGeo = new THREE.PlaneGeometry(18, 12, segX, segZ);
      planeGeo.rotateX(-Math.PI / 2);

      const wireMat = new THREE.MeshBasicMaterial({
        color: 0x72bdd0,
        wireframe: true,
        transparent: true,
        opacity: 0.42,
      });
      const mesh = new THREE.Mesh(planeGeo, wireMat);
      mesh.position.set(0, -1.6, -1.0);
      rootGroup.add(mesh);

      // Luminous crest points on vertices
      const crestMat = new THREE.PointsMaterial({
        color: 0xf1c99b,
        size: 0.13,
        map: bokehTexture,
        transparent: true,
        opacity: 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const crestPts = new THREE.Points(planeGeo, crestMat);
      crestPts.position.copy(mesh.position);
      rootGroup.add(crestPts);

      disposables.push(planeGeo, wireMat, crestMat);

      updatePreset = (t, bass, mid, _treble, bins) => {
        const pos = planeGeo.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const z = pos.getZ(i);
          const binIdx = Math.min(180, Math.floor((Math.abs(x) / 9) * 140));
          const fftVal = (bins[binIdx] ?? 0) / 255;
          const ripple =
            Math.sin(x * 0.65 + t * 1.1 * motion) * Math.cos(z * 0.55 - t * 0.8 * motion) * (0.45 + bass * 0.9);
          const ridge = fftVal * (1.2 + mid * 1.4) * Math.exp(-Math.abs(z) * 0.18);
          pos.setY(i, ripple + ridge);
        }
        pos.needsUpdate = true;
      };
    } else {
      // cover_particles: 3D depth-displaced particle relief from active cover / harbor art
      const cols = qualityTier === 'ultra' ? 92 : qualityTier === 'balanced' ? 68 : 44;
      const rows = Math.round(cols * 0.62);
      const total = cols * rows;
      const positions = new Float32Array(total * 3);
      const baseDepth = new Float32Array(total);
      const colors = new Float32Array(total * 3);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          positions[i * 3] = (c / (cols - 1) - 0.5) * 11.5;
          positions[i * 3 + 1] = -(r / (rows - 1) - 0.5) * 7.2;
          positions[i * 3 + 2] = 0;
          baseDepth[i] = Math.sin(c * 0.14) * Math.cos(r * 0.14) * 0.6;
          colors[i * 3] = 0.88;
          colors[i * 3 + 1] = 0.76;
          colors[i * 3 + 2] = 0.62;
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const mat = new THREE.PointsMaterial({
        size: qualityTier === 'ultra' ? 0.16 : 0.19,
        map: bokehTexture,
        vertexColors: true,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const relief = new THREE.Points(geo, mat);
      rootGroup.add(relief);
      disposables.push(geo, mat);

      // Sample artwork pixels asynchronously into colors + depth map
      if (coverImageUrl) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = cols;
          canvas.height = rows;
          const ctx2d = canvas.getContext('2d');
          if (!ctx2d) return;
          ctx2d.drawImage(img, 0, 0, cols, rows);
          const pixels = ctx2d.getImageData(0, 0, cols, rows).data;
          const colAttr = geo.getAttribute('color') as THREE.BufferAttribute;
          const colArr = colAttr.array as Float32Array;
          for (let i = 0; i < total; i++) {
            const R = pixels[i * 4] / 255;
            const G = pixels[i * 4 + 1] / 255;
            const B = pixels[i * 4 + 2] / 255;
            const lum = 0.2126 * R + 0.7152 * G + 0.0722 * B;
            colArr[i * 3] = Math.min(1, R * 1.15 + 0.08);
            colArr[i * 3 + 1] = Math.min(1, G * 1.12 + 0.06);
            colArr[i * 3 + 2] = Math.min(1, B * 1.12 + 0.08);
            baseDepth[i] = (lum - 0.35) * 2.4;
          }
          colAttr.needsUpdate = true;
        };
        img.src = coverImageUrl;
      }

      updatePreset = (t, bass, mid) => {
        const pos = geo.getAttribute('position') as THREE.BufferAttribute;
        const arr = pos.array as Float32Array;
        const reliefScale = 0.85 + bass * 0.95;
        for (let i = 0; i < total; i++) {
          const x = arr[i * 3];
          const y = arr[i * 3 + 1];
          arr[i * 3 + 2] =
            baseDepth[i] * reliefScale +
            Math.sin(x * 0.55 + t * 1.2 * motion) * Math.cos(y * 0.55 + t * 0.9 * motion) * (0.12 + mid * 0.32);
        }
        pos.needsUpdate = true;
      };
    }

    const onResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = Math.max(1, container.clientHeight || window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    let lastRender = 0;
    const targetFrameMs = qualityTier === 'eco' ? 33.3 : 16.0;
    const startTs = performance.now();

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      if (qualityTier === 'still' && lastRender > 0) return;
      if (now - lastRender < targetFrameMs) return;
      lastRender = now;

      const t = (now - startTs) / 1000;
      const audio = sampleAudioMetrics();
      updatePreset(t, audio.bass, audio.mid, audio.treble, audio.bins);

      // Spring-return interactive camera orbit
      if (!dragRef.current.down) {
        dragRef.current.rotX *= 0.94;
        dragRef.current.rotY *= 0.94;
      }
      rootGroup.rotation.y = dragRef.current.rotY + Math.sin(t * 0.16 * motion) * 0.18;
      rootGroup.rotation.x = dragRef.current.rotX + Math.cos(t * 0.12 * motion) * 0.06;
      bgStars.rotation.y = t * 0.015 * motion;

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      container.innerHTML = '';
    };
  }, [preset, active, motion, qualityTier, coverImageUrl, sampleAudioMetrics]);

  return (
    <div
      ref={hostRef}
      data-testid="startide-3d-stage"
      data-preset={preset}
      onPointerDown={(e) => {
        dragRef.current.down = true;
        dragRef.current.lastX = e.clientX;
        dragRef.current.lastY = e.clientY;
      }}
      onPointerMove={(e) => {
        if (!dragRef.current.down) return;
        const dx = (e.clientX - dragRef.current.lastX) * 0.004;
        const dy = (e.clientY - dragRef.current.lastY) * 0.004;
        dragRef.current.lastX = e.clientX;
        dragRef.current.lastY = e.clientY;
        dragRef.current.rotY = Math.max(-0.9, Math.min(0.9, dragRef.current.rotY + dx));
        dragRef.current.rotX = Math.max(-0.5, Math.min(0.5, dragRef.current.rotX + dy));
      }}
      onPointerUp={() => {
        dragRef.current.down = false;
      }}
      onPointerLeave={() => {
        dragRef.current.down = false;
      }}
      style={{ position: 'absolute', inset: 0 }}
    />
  );
};
