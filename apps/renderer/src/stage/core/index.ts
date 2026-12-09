// SPDX-License-Identifier: GPL-3.0-only

/**
 * Aurune Phase 0 Kinetic Lyric & Visualization Common Core (`stage/core/`)
 *
 * Unified entry point shared across all orthogonal background renderers and kinetic lyric engines:
 * 1. `lyricTokenEngine`    — Chinese semantic segmentation (`Intl.Segmenter`) + Hero weighting + anticipation
 * 2. `layoutPacker`        — Deterministic recursive BBox 90° interlocking anti-collision packer
 * 3. `springCameraRig`     — 2.5D/3D three-state physical spring camera with reduced-motion safety guardrails
 * 4. `audioEnvelopeFilter` — Five-band Fast-Attack/Slow-Decay smoothed audio envelope & transient detector
 * 5. `glyphAtlasPool`      — High-DPI offscreen CJK glyph/token LRU texture cache pool
 * 6. `postComposer`        — Zero-dependency WebGL2 Dual-Kawase Bloom / CA / Line Boil / Halftone composer
 */

export * from './lyricTokenEngine';
export * from './layoutPacker';
export * from './springCameraRig';
export * from './audioEnvelopeFilter';
export * from './glyphAtlasPool';
export * from './postComposer';
