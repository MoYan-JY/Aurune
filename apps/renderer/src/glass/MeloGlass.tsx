// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePlayerStore } from '../stores/usePlayerStore';

interface Ripple {
  id: number;
  x: number;
  y: number;
}

export interface MeloGlassProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  dense?: boolean;
  interactive?: boolean;
}

/**
 * MeloGlass 3.0 — Apple Liquid Crystal Glass:
 * - Ultra-high transparency (default 2% tint) + feather-light optical blur (default 4px)
 * - Real-time cursor-tracking caustic rim refraction + diagonal liquid sheen reflection
 * - Optional subtle 3-channel chromatic prism bevel dispersion
 * - Silky dual-ring water-drop release ripple (never hijacks range sliders)
 */
export const MeloGlass: React.FC<MeloGlassProps> = ({
  children,
  dense = false,
  interactive = true,
  className = '',
  style,
  ...rest
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const nextRippleId = useRef(1);
  const pointerStateRef = useRef<{
    targetX: number;
    targetY: number;
    currX: number;
    currY: number;
    rectW: number;
    rectH: number;
    active: number;
    glow: number;
    initialized: boolean;
    rafId: number | null;
    lastTs: number;
  }>({
    targetX: -500,
    targetY: -500,
    currX: -500,
    currY: -500,
    rectW: 1,
    rectH: 1,
    active: 0,
    glow: 0,
    initialized: false,
    rafId: null,
    lastTs: 0,
  });

  useEffect(() => {
    return () => {
      if (pointerStateRef.current.rafId !== null) {
        cancelAnimationFrame(pointerStateRef.current.rafId);
        pointerStateRef.current.rafId = null;
      }
    };
  }, []);

  const stepPointerDamping = useCallback((now: number) => {
    const st = pointerStateRef.current;
    st.rafId = null;
    const el = cardRef.current;
    if (!el) return;

    const dt = st.lastTs > 0 ? Math.min(0.05, Math.max(0.001, (now - st.lastTs) / 1000)) : 1 / 60;
    st.lastTs = now;
    // Frame-rate independent exponential damping (identical feel on 60Hz / 120Hz ProMotion / 144Hz)
    const alpha = 1 - Math.exp(-18 * dt);
    st.currX += (st.targetX - st.currX) * alpha;
    st.currY += (st.targetY - st.currY) * alpha;

    const px = st.rectW > 0 ? Math.max(0, Math.min(1, st.currX / st.rectW)) : 0.5;
    const py = st.rectH > 0 ? Math.max(0, Math.min(1, st.currY / st.rectH)) : 0.5;
    el.style.setProperty('--gx', `${st.currX.toFixed(1)}px`);
    el.style.setProperty('--gy', `${st.currY.toFixed(1)}px`);
    el.style.setProperty('--gx-pct', `${Math.round(px * 100)}%`);
    el.style.setProperty('--gy-pct', `${Math.round(py * 100)}%`);
    el.style.setProperty('--g-active', String(st.active));
    el.style.setProperty('--g-glow', String(st.glow));

    if (st.active > 0 && (Math.abs(st.targetX - st.currX) > 0.6 || Math.abs(st.targetY - st.currY) > 0.6)) {
      st.rafId = requestAnimationFrame(stepPointerDamping);
    } else {
      st.lastTs = 0;
    }
  }, []);

  const qualityTier = usePlayerStore((s) => s.settings.visual.qualityTier);
  const glassDispersion = usePlayerStore((s) => s.settings.visual.glassDispersion);
  const adaptiveSmoke = usePlayerStore((s) => s.settings.visual.adaptiveSmoke);
  const userGlassOpacity = usePlayerStore((s) => s.settings.visual.glassOpacity);
  const userGlassBlur = usePlayerStore((s) => s.settings.visual.glassBlur);
  const backdropLuminance = usePlayerStore((s) => s.backdropLuminance);

  // Ultra-clear Crystal Liquid Glass: keep tint feather-light even on dense drawers/library!
  const baseOpacity = typeof userGlassOpacity === 'number' ? userGlassOpacity : 0.02;
  const baseSmoke = dense ? Math.min(0.45, baseOpacity + 0.045) : baseOpacity;
  const smokeBoost = adaptiveSmoke ? Math.max(0, backdropLuminance - 0.52) * 0.14 : 0;
  const smokeAlpha = Math.min(0.5, baseSmoke + smokeBoost);

  const rawBlur = typeof userGlassBlur === 'number' ? userGlassBlur : 4;
  const effectiveBlur = dense ? Math.min(28, rawBlur + 2) : rawBlur;
  // Ultrabook Eco & Zero-GPU Still tiers disable live blur & pointer RAF damping to slash compositor load
  const isLowPowerTier = qualityTier === 'eco' || qualityTier === 'still';
  const blurPx = isLowPowerTier ? 0 : effectiveBlur;
  const useDispersion = glassDispersion && qualityTier === 'ultra';

  const setPointerVars = useCallback(
    (clientX: number, clientY: number, active: number, glow: number) => {
      if (isLowPowerTier) return;
      const el = cardRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const lx = clientX - rect.left;
      const ly = clientY - rect.top;
      const st = pointerStateRef.current;
      st.rectW = Math.max(1, rect.width);
      st.rectH = Math.max(1, rect.height);
      st.targetX = lx;
      st.targetY = ly;
      st.active = active;
      st.glow = glow;
      if (!st.initialized) {
        st.currX = lx;
        st.currY = ly;
        st.initialized = true;
      }
      if (st.rafId === null) {
        st.rafId = requestAnimationFrame(stepPointerDamping);
      }
    },
    [isLowPowerTier, stepPointerDamping]
  );

  const spawnRipple = useCallback(
    (clientX: number, clientY: number) => {
      const el = cardRef.current;
      if (!el || isLowPowerTier) return;
      const rect = el.getBoundingClientRect();
      const id = nextRippleId.current++;
      setRipples((prev) => [...prev.slice(-3), { id, x: clientX - rect.left, y: clientY - rect.top }]);
      setTimeout(() => {
        setRipples((prev) => prev.filter((r) => r.id !== id));
      }, 460);
    },
    [isLowPowerTier]
  );

  const isRangeInput = (target: EventTarget | null) =>
    target instanceof HTMLInputElement && target.type === 'range';

  // Forward flex-column/row container props onto `.melo-glass-content` so any `<MeloGlass>` with
  // `display: 'flex'` + `maxHeight` preserves bounded `flex: 1; minHeight: 0; overflowY: 'auto'` scrolling!
  const isFlexContainer = style?.display === 'flex' || style?.display === 'inline-flex';
  const {
    gap: forwardedGap,
    rowGap: forwardedRowGap,
    columnGap: forwardedColumnGap,
    flexWrap: forwardedFlexWrap,
    alignItems: forwardedAlignItems,
    alignContent: forwardedAlignContent,
    justifyContent: forwardedJustifyContent,
    ...outerFlexStyle
  } = style ?? {};
  const resolvedOuterStyle: React.CSSProperties = isFlexContainer ? outerFlexStyle : (style ?? {});
  const contentStyle: React.CSSProperties = isFlexContainer
    ? {
        position: 'relative',
        zIndex: 1,
        display: 'flex',
        flexDirection: style?.flexDirection ?? 'row',
        flex: '1 1 auto',
        minHeight: 0,
        minWidth: 0,
        width: '100%',
        ...(forwardedGap !== undefined ? { gap: forwardedGap } : {}),
        ...(forwardedRowGap !== undefined ? { rowGap: forwardedRowGap } : {}),
        ...(forwardedColumnGap !== undefined ? { columnGap: forwardedColumnGap } : {}),
        ...(forwardedFlexWrap !== undefined ? { flexWrap: forwardedFlexWrap } : {}),
        ...(forwardedAlignItems !== undefined ? { alignItems: forwardedAlignItems } : {}),
        ...(forwardedAlignContent !== undefined ? { alignContent: forwardedAlignContent } : {}),
        ...(forwardedJustifyContent !== undefined ? { justifyContent: forwardedJustifyContent } : {}),
      }
    : {
        position: 'relative',
        zIndex: 1,
        height: '100%',
      };

  return (
    <div
      ref={cardRef}
      className={`melo-glass ${useDispersion ? 'glass-dispersion' : ''} ${className}`}
      style={{
        ...resolvedOuterStyle,
        ['--mh-smoke-alpha' as string]: smokeAlpha.toFixed(3),
        ['--mh-glass-blur' as string]: `${blurPx}px`,
      }}
      onPointerMove={
        interactive
          ? (e) => {
              setPointerVars(e.clientX, e.clientY, 1, e.buttons > 0 ? 1 : 0.72);
              rest.onPointerMove?.(e);
            }
          : rest.onPointerMove
      }
      onPointerDown={
        interactive
          ? (e) => {
              if (!isRangeInput(e.target)) {
                setPointerVars(e.clientX, e.clientY, 1, 1);
              }
              rest.onPointerDown?.(e);
            }
          : rest.onPointerDown
      }
      onPointerUp={
        interactive
          ? (e) => {
              if (!isRangeInput(e.target)) {
                spawnRipple(e.clientX, e.clientY);
                setPointerVars(e.clientX, e.clientY, 0.9, 0.55);
              }
              rest.onPointerUp?.(e);
            }
          : rest.onPointerUp
      }
      onPointerLeave={
        interactive
          ? (e) => {
              const el = cardRef.current;
              if (el) {
                el.style.setProperty('--g-active', '0');
                el.style.setProperty('--g-glow', '0');
              }
              rest.onPointerLeave?.(e);
            }
          : rest.onPointerLeave
      }
      {...rest}
    >
      <div className="melo-glass-meniscus" aria-hidden="true" />
      <div className="melo-glass-rim" aria-hidden="true" />
      {interactive && <div className="melo-glass-sheen" aria-hidden="true" />}
      {interactive && <div className="melo-glass-contact-glow" aria-hidden="true" />}
      {interactive && <div className="melo-glass-specular" aria-hidden="true" />}
      {ripples.map((r) => (
        <span
          key={r.id}
          className="melo-glass-ripple"
          style={{ left: r.x, top: r.y }}
          aria-hidden="true"
        />
      ))}
      <div className="melo-glass-content" style={contentStyle}>{children}</div>
    </div>
  );
};
