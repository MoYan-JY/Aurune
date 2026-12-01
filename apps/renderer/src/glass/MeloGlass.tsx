import React, { useCallback, useRef, useState } from 'react';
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
 * MeloGlass 2.0 + GlassContact:
 * - Real-time 60fps GPU backdrop-filter frosted glass
 * - Cursor-tracking physical specular border highlight
 * - Optional Ultra-tier subtle 3-channel chromatic micro-dispersion
 * - Background-luminance adaptive smoke veil (crystal-clear over both snowy & midnight scenes)
 * - Authentic mouse + multi-touch GlassContact glow & expanding release ripple (never hijacks range sliders)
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

  const qualityTier = usePlayerStore((s) => s.settings.visual.qualityTier);
  const glassDispersion = usePlayerStore((s) => s.settings.visual.glassDispersion);
  const adaptiveSmoke = usePlayerStore((s) => s.settings.visual.adaptiveSmoke);
  const userGlassOpacity = usePlayerStore((s) => s.settings.visual.glassOpacity);
  const userGlassBlur = usePlayerStore((s) => s.settings.visual.glassBlur);
  const backdropLuminance = usePlayerStore((s) => s.backdropLuminance);

  // Crystal Clear Transparent Glass (透明玻璃): user-tunable opacity & optical clarity blur!
  const baseOpacity = typeof userGlassOpacity === 'number' ? userGlassOpacity : 0.06;
  const baseSmoke = dense ? Math.min(0.55, baseOpacity + 0.14) : baseOpacity;
  const smokeBoost = adaptiveSmoke ? Math.max(0, backdropLuminance - 0.38) * 0.28 : 0;
  const smokeAlpha = Math.min(0.62, baseSmoke + smokeBoost);

  const rawBlur = typeof userGlassBlur === 'number' ? userGlassBlur : 8;
  const blurPx = qualityTier === 'still' ? Math.min(4, rawBlur) : rawBlur;
  const useDispersion = glassDispersion && qualityTier === 'ultra';

  const setPointerVars = useCallback((clientX: number, clientY: number, active: number, glow: number) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--gx', `${clientX - rect.left}px`);
    el.style.setProperty('--gy', `${clientY - rect.top}px`);
    el.style.setProperty('--g-active', String(active));
    el.style.setProperty('--g-glow', String(glow));
  }, []);

  const spawnRipple = useCallback((clientX: number, clientY: number) => {
    const el = cardRef.current;
    if (!el || qualityTier === 'still') return;
    const rect = el.getBoundingClientRect();
    const id = nextRippleId.current++;
    setRipples((prev) => [...prev.slice(-3), { id, x: clientX - rect.left, y: clientY - rect.top }]);
    setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 380);
  }, [qualityTier]);

  const isRangeInput = (target: EventTarget | null) =>
    target instanceof HTMLInputElement && target.type === 'range';

  return (
    <div
      ref={cardRef}
      className={`melo-glass ${useDispersion ? 'glass-dispersion' : ''} ${className}`}
      style={{
        ...style,
        ['--mh-smoke-alpha' as string]: smokeAlpha.toFixed(3),
        ['--mh-glass-blur' as string]: `${blurPx}px`,
      }}
      onPointerMove={
        interactive
          ? (e) => {
              setPointerVars(e.clientX, e.clientY, 1, e.buttons > 0 ? 0.9 : 0.45);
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
                setPointerVars(e.clientX, e.clientY, 0.8, 0.35);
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
      <div style={{ position: 'relative', zIndex: 1, height: '100%' }}>{children}</div>
    </div>
  );
};
