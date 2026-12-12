// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import type { BuiltinStageModeId } from '@meloharbor/shared';
import type { StageModeRendererProps } from '../stageModeUtils';
import { retryLazyImport } from '../../lazyImportSafe';

export type StageModeLoader = () => Promise<React.FC<StageModeRendererProps>>;

function makeCinemaLoader<TModule extends Record<string, unknown>, TKey extends keyof TModule>(
  loader: () => Promise<TModule>,
  exportName: TKey
): StageModeLoader {
  return async () => {
    const mod = await retryLazyImport(loader);
    return mod[exportName] as React.FC<StageModeRendererProps>;
  };
}

/**
 * Dynamic chunk loaders for all 42 Cinema Stage modes (A19).
 * Used by both React.lazy (on-demand Web/Desktop loading) and preload/test resolution.
 */
export const CINEMA_STAGE_MODE_LOADERS: Partial<Record<BuiltinStageModeId, StageModeLoader>> = {
  sonnet_blueprint: makeCinemaLoader(() => import('./SonnetBlueprintMode'), 'SonnetBlueprintMode'),
  chroma_construct: makeCinemaLoader(() => import('./ChromaConstructMode'), 'ChromaConstructMode'),
  tyndall_carving: makeCinemaLoader(() => import('./TyndallCarvingMode'), 'TyndallCarvingMode'),
  hanabi_pop_pv: makeCinemaLoader(() => import('./HanabiPopPvMode'), 'HanabiPopPvMode'),
  kowloon_diorama: makeCinemaLoader(() => import('./KowloonDioramaMode'), 'KowloonDioramaMode'),
  mist_window_ink: makeCinemaLoader(() => import('./MistWindowInkMode'), 'MistWindowInkMode'),
  risograph_zine: makeCinemaLoader(() => import('./RisographZineMode'), 'RisographZineMode'),
  liquid_silk_wave: makeCinemaLoader(() => import('./LiquidSilkWaveMode'), 'LiquidSilkWaveMode'),
  poster_atlas_wall: makeCinemaLoader(() => import('./PosterAtlasWallMode'), 'PosterAtlasWallMode'),
  poetic_oblique_duet: makeCinemaLoader(() => import('./PoeticObliqueDuetMode'), 'PoeticObliqueDuetMode'),
  oblique_ring_scanner: makeCinemaLoader(() => import('./ObliqueRingScannerMode'), 'ObliqueRingScannerMode'),
  pointcloud_tunnel: makeCinemaLoader(() => import('./PointcloudTunnelMode'), 'PointcloudTunnelMode'),
  ink_lotus_pond: makeCinemaLoader(() => import('./InkLotusPondMode'), 'InkLotusPondMode'),
  frost_aurora_pane: makeCinemaLoader(() => import('./FrostAuroraPaneMode'), 'FrostAuroraPaneMode'),
  vinyl_chronicle: makeCinemaLoader(() => import('./VinylChronicleMode'), 'VinylChronicleMode'),
  cinema_film_strip: makeCinemaLoader(() => import('./CinemaFilmStripMode'), 'CinemaFilmStripMode'),
  neon_synth_horizon: makeCinemaLoader(() => import('./NeonSynthHorizonMode'), 'NeonSynthHorizonMode'),
  cathedral_stained_glass: makeCinemaLoader(
    () => import('./CathedralStainedGlassMode'),
    'CathedralStainedGlassMode'
  ),
  cyber_terminal_matrix: makeCinemaLoader(
    () => import('./CyberTerminalMatrixMode'),
    'CyberTerminalMatrixMode'
  ),
  ukiyoe_gold_screen: makeCinemaLoader(() => import('./UkiyoeGoldScreenMode'), 'UkiyoeGoldScreenMode'),
  origami_prism_theatre: makeCinemaLoader(
    () => import('./OrigamiPrismTheatreMode'),
    'OrigamiPrismTheatreMode'
  ),
  oscilloscope_bloom_lab: makeCinemaLoader(
    () => import('./OscilloscopeBloomLabMode'),
    'OscilloscopeBloomLabMode'
  ),
  stroke_trace_ignition: makeCinemaLoader(
    () => import('./StrokeTraceIgnitionMode'),
    'StrokeTraceIgnitionMode'
  ),
  katana_slice_glyph: makeCinemaLoader(() => import('./KatanaSliceGlyphMode'), 'KatanaSliceGlyphMode'),
  arc_lightning_glyph: makeCinemaLoader(() => import('./ArcLightningGlyphMode'), 'ArcLightningGlyphMode'),
  crystal_shard_morph: makeCinemaLoader(() => import('./CrystalShardMorphMode'), 'CrystalShardMorphMode'),
  molten_stroke_burn: makeCinemaLoader(() => import('./MoltenStrokeBurnMode'), 'MoltenStrokeBurnMode'),
  mirror_echo_cascade: makeCinemaLoader(() => import('./MirrorEchoCascadeMode'), 'MirrorEchoCascadeMode'),
  phantom_trail_kinetic: makeCinemaLoader(
    () => import('./PhantomTrailKineticMode'),
    'PhantomTrailKineticMode'
  ),
  laser_scanline_weave: makeCinemaLoader(
    () => import('./LaserScanlineWeaveMode'),
    'LaserScanlineWeaveMode'
  ),
  stardust_forge_glyph: makeCinemaLoader(
    () => import('./StardustForgeGlyphMode'),
    'StardustForgeGlyphMode'
  ),
  ink_splash_calligraphy: makeCinemaLoader(
    () => import('./InkSplashCalligraphyMode'),
    'InkSplashCalligraphyMode'
  ),
  monolith_atlas_overdrive: makeCinemaLoader(
    () => import('./MonolithAtlasOverdriveMode'),
    'MonolithAtlasOverdriveMode'
  ),
  zine_smash_collage: makeCinemaLoader(() => import('./ZineSmashCollageMode'), 'ZineSmashCollageMode'),
  orbital_cartography_pv: makeCinemaLoader(
    () => import('./OrbitalCartographyPvMode'),
    'OrbitalCartographyPvMode'
  ),
  kinetic_billboard_rush: makeCinemaLoader(
    () => import('./KineticBillboardRushMode'),
    'KineticBillboardRushMode'
  ),
  gravity_drop_typography: makeCinemaLoader(
    () => import('./GravityDropTypographyMode'),
    'GravityDropTypographyMode'
  ),
  split_shutter_cinema: makeCinemaLoader(
    () => import('./SplitShutterCinemaMode'),
    'SplitShutterCinemaMode'
  ),
  vortex_wall_whippan: makeCinemaLoader(() => import('./VortexWallWhippanMode'), 'VortexWallWhippanMode'),
  hyper_brush_poster: makeCinemaLoader(() => import('./HyperBrushPosterMode'), 'HyperBrushPosterMode'),
  origami_kinetic_monolith: makeCinemaLoader(
    () => import('./OrigamiKineticMonolithMode'),
    'OrigamiKineticMonolithMode'
  ),
  kaleidoscope_prism_pv: makeCinemaLoader(
    () => import('./KaleidoscopePrismPvMode'),
    'KaleidoscopePrismPvMode'
  ),
};

export const CINEMA_STAGE_MODE_COMPONENTS: Partial<
  Record<BuiltinStageModeId, React.ComponentType<StageModeRendererProps>>
> = Object.fromEntries(
  Object.entries(CINEMA_STAGE_MODE_LOADERS).map(([id, loader]) => [
    id,
    React.lazy(async () => ({ default: await loader!() })),
  ])
) as Partial<Record<BuiltinStageModeId, React.ComponentType<StageModeRendererProps>>>;
