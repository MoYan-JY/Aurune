// SPDX-License-Identifier: GPL-3.0-only

import type { RectBBox } from './layoutPacker';

export type CameraRigMode = 'smooth' | 'bouncy' | 'cut';

export interface CameraRigState {
  pos: [number, number, number];
  vel: [number, number, number];
  targetPos: [number, number, number];
  zoom: number;
  zoomVel: number;
  targetZoom: number;
  rollRad: number;
  rollVel: number;
  targetRollRad: number;
  mode: CameraRigMode;
}

export interface CameraSafetyOptions {
  /** Accessibility reduced-motion mode: zeroes roll & avoids whip-pan / hard cuts. */
  reducedMotion?: boolean;
  /** Motion multiplier (Aurune setting, typically 0..2). Values <= 0.25 engage gentle clamp. */
  motion?: number;
  /** Max continuous cruise roll angle in degrees (blueprint default: 6°). */
  maxCruiseRollDeg?: number;
  /** Max bouncy Dutch angle roll in degrees (blueprint default: 15°). */
  maxDutchRollDeg?: number;
}

export interface CameraTargetUpdate {
  pos?: [number, number, number];
  zoom?: number;
  rollRad?: number;
  mode?: CameraRigMode;
}

const DEG_TO_RAD = Math.PI / 180;
/** Fixed maximum integration substep (<= 1/60s) ensuring 30Hz / 60Hz / 144Hz parity. */
export const CAMERA_MAX_SUBSTEP_SEC = 1 / 240;

const MODE_PARAMS: Record<'smooth' | 'bouncy', { stiffness: number; damping: number }> = {
  // Critically damped: k = 120, c = 2 * sqrt(120) ≈ 21.9089 (zero overshoot)
  smooth: { stiffness: 120, damping: 2 * Math.sqrt(120) },
  // Underdamped pop whip-pan: k = 280, c = 15.5 (zeta ≈ 0.46)
  bouncy: { stiffness: 280, damping: 15.5 },
};

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

export function createInitialCameraRigState(mode: CameraRigMode = 'smooth'): CameraRigState {
  return {
    pos: [0, 0, 0],
    vel: [0, 0, 0],
    targetPos: [0, 0, 0],
    zoom: 1,
    zoomVel: 0,
    targetZoom: 1,
    rollRad: 0,
    rollVel: 0,
    targetRollRad: 0,
    mode,
  };
}

/**
 * Computes a zoom & target position that fits a packed lyric `unionBBox` cleanly inside
 * the viewport with safe margins.
 */
export function fitCameraToBBox(
  bbox: RectBBox,
  viewportWidth: number,
  viewportHeight: number,
  paddingFactor = 0.72
): { targetPos: [number, number, number]; targetZoom: number } {
  const vw = Math.max(320, viewportWidth);
  const vh = Math.max(180, viewportHeight);
  const isPortrait = vw < vh * 0.9;
  const safeW = vw * clamp(paddingFactor, 0.35, 0.92) * (isPortrait ? 0.9 : 1);
  const safeH = vh * clamp(paddingFactor, 0.35, 0.92) * (isPortrait ? 0.72 : 1);

  if (bbox.width <= 1 || bbox.height <= 1) {
    return { targetPos: [0, 0, 0], targetZoom: 1 };
  }

  const fitZoom = Math.min(safeW / bbox.width, safeH / bbox.height);
  return {
    targetPos: [bbox.centerX, bbox.centerY, 0],
    // Allow zooming down to 0.18 on narrow portrait phones so wide 12–20 char lyric blocks NEVER clip off-screen!
    targetZoom: clamp(fitZoom, 0.18, 1.85),
  };
}

/**
 * 2.5D / 3D Three-State Physical Spring Virtual Camera Rig.
 * - Supports `smooth` (critically damped), `bouncy` (underdamped pop), and `cut` (zero-interpolation snap).
 * - Uses fixed max sub-stepping (<= 1/60s, specifically 1/240s) for 30Hz / 60Hz / 144Hz refresh-rate parity.
 * - Enforces anti-motion-sickness guardrails under `reducedMotion` or low `motion` coefficients.
 */
export class SpringCameraRig {
  public readonly state: CameraRigState;

  constructor(initialMode: CameraRigMode = 'smooth') {
    this.state = createInitialCameraRigState(initialMode);
  }

  public setTarget(update: CameraTargetUpdate, safety: CameraSafetyOptions = {}): void {
    const motion = safety.motion ?? 1;
    const reduced = Boolean(safety.reducedMotion) || motion <= 0.2;
    const requestedMode = update.mode ?? this.state.mode;

    // Anti-motion-sickness guardrail: downgrade bouncy / hard cuts when reducedMotion or very low motion
    const effectiveMode: CameraRigMode = reduced ? 'smooth' : requestedMode;
    this.state.mode = effectiveMode;

    const motionScale = reduced ? 0.35 : clamp(motion, 0.2, 1.5);

    if (update.pos) {
      if (reduced) {
        // Idempotent reduced-motion clamping: keep target deterministic & calm without Zeno drift
        this.state.targetPos[0] = clamp(update.pos[0], -1200, 1200);
        this.state.targetPos[1] = clamp(update.pos[1], -1200, 1200);
        this.state.targetPos[2] = clamp(update.pos[2] * 0.25, -240, 240);
      } else {
        this.state.targetPos[0] = update.pos[0];
        this.state.targetPos[1] = update.pos[1];
        this.state.targetPos[2] = update.pos[2];
      }
    }

    if (update.zoom !== undefined) {
      const clampedZoom = clamp(update.zoom, 0.16, 2.4);
      this.state.targetZoom = reduced ? 1 + (clampedZoom - 1) * 0.45 : clampedZoom;
    }

    if (update.rollRad !== undefined) {
      if (reduced) {
        this.state.targetRollRad = 0;
      } else {
        const maxDeg =
          effectiveMode === 'bouncy'
            ? safety.maxDutchRollDeg ?? 15
            : safety.maxCruiseRollDeg ?? 6;
        const maxRad = maxDeg * DEG_TO_RAD * Math.min(1, motionScale);
        this.state.targetRollRad = clamp(update.rollRad, -maxRad, maxRad);
      }
    }
  }

  /** Applies an instantaneous impulse (e.g. beat punch zoom kick) respecting motion safety. */
  public applyImpulse(
    params: { posVel?: [number, number, number]; zoomVel?: number; rollVel?: number },
    safety: CameraSafetyOptions = {}
  ): void {
    const motion = safety.motion ?? 1;
    const reduced = Boolean(safety.reducedMotion) || motion <= 0.2;
    if (reduced) return;

    const scale = clamp(motion, 0.2, 1.25);
    if (params.posVel) {
      this.state.vel[0] += params.posVel[0] * scale;
      this.state.vel[1] += params.posVel[1] * scale;
      this.state.vel[2] += params.posVel[2] * scale;
    }
    if (params.zoomVel !== undefined) {
      this.state.zoomVel += params.zoomVel * scale;
    }
    if (params.rollVel !== undefined) {
      this.state.rollVel += params.rollVel * scale;
    }
  }

  /** Resets camera immediately to target with zero velocity. */
  public snapToTarget(): CameraRigState {
    this.state.pos[0] = this.state.targetPos[0];
    this.state.pos[1] = this.state.targetPos[1];
    this.state.pos[2] = this.state.targetPos[2];
    this.state.vel[0] = 0;
    this.state.vel[1] = 0;
    this.state.vel[2] = 0;
    this.state.zoom = this.state.targetZoom;
    this.state.zoomVel = 0;
    this.state.rollRad = this.state.targetRollRad;
    this.state.rollVel = 0;
    return this.state;
  }

  /**
   * Advances camera physics by `dtSec` using fixed-cap sub-stepping for refresh-rate parity.
   */
  public step(dtSec: number, safety: CameraSafetyOptions = {}): CameraRigState {
    const motion = safety.motion ?? 1;
    const reduced = Boolean(safety.reducedMotion) || motion <= 0.2;

    if (reduced) {
      this.state.targetRollRad = 0;
      if (this.state.mode !== 'smooth') {
        this.state.mode = 'smooth';
      }
    }

    const totalDt = clamp(dtSec, 0, 0.12);
    if (totalDt <= 0) return this.state;

    if (this.state.mode === 'cut') {
      return this.snapToTarget();
    }

    const { stiffness, damping } = MODE_PARAMS[this.state.mode];
    const subSteps = Math.max(1, Math.ceil(totalDt / CAMERA_MAX_SUBSTEP_SEC));
    const h = totalDt / subSteps;

    const maxDeg =
      reduced
        ? 0
        : this.state.mode === 'bouncy'
          ? safety.maxDutchRollDeg ?? 15
          : safety.maxCruiseRollDeg ?? 6;
    const maxRollRad = maxDeg * DEG_TO_RAD * Math.min(1, Math.max(0, motion));

    for (let s = 0; s < subSteps; s++) {
      for (let axis = 0; axis < 3; axis++) {
        const acc = stiffness * (this.state.targetPos[axis] - this.state.pos[axis]) - damping * this.state.vel[axis];
        this.state.vel[axis] += acc * h;
        this.state.pos[axis] += this.state.vel[axis] * h;
      }

      const zAcc = stiffness * (this.state.targetZoom - this.state.zoom) - damping * this.state.zoomVel;
      this.state.zoomVel += zAcc * h;
      this.state.zoom = clamp(this.state.zoom + this.state.zoomVel * h, 0.16, 3.0);

      const rAcc = stiffness * (this.state.targetRollRad - this.state.rollRad) - damping * this.state.rollVel;
      this.state.rollVel += rAcc * h;
      this.state.rollRad = clamp(this.state.rollRad + this.state.rollVel * h, -maxRollRad, maxRollRad);
      if (reduced) {
        this.state.rollRad = 0;
        this.state.rollVel = 0;
      }
    }

    return this.state;
  }
}
