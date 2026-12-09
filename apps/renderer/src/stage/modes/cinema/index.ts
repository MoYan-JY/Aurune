// SPDX-License-Identifier: GPL-3.0-only

import type React from 'react';
import type { BuiltinStageModeId } from '@meloharbor/shared';
import type { StageModeRendererProps } from '../stageModeUtils';
import { SonnetBlueprintMode } from './SonnetBlueprintMode';
import { ChromaConstructMode } from './ChromaConstructMode';
import { TyndallCarvingMode } from './TyndallCarvingMode';
import { HanabiPopPvMode } from './HanabiPopPvMode';
import { KowloonDioramaMode } from './KowloonDioramaMode';
import { MistWindowInkMode } from './MistWindowInkMode';
import { RisographZineMode } from './RisographZineMode';
import { LiquidSilkWaveMode } from './LiquidSilkWaveMode';
import { PosterAtlasWallMode } from './PosterAtlasWallMode';
import { PoeticObliqueDuetMode } from './PoeticObliqueDuetMode';
import { ObliqueRingScannerMode } from './ObliqueRingScannerMode';
import { PointcloudTunnelMode } from './PointcloudTunnelMode';
import { InkLotusPondMode } from './InkLotusPondMode';
import { FrostAuroraPaneMode } from './FrostAuroraPaneMode';
import { VinylChronicleMode } from './VinylChronicleMode';
import { CinemaFilmStripMode } from './CinemaFilmStripMode';
import { NeonSynthHorizonMode } from './NeonSynthHorizonMode';
import { CathedralStainedGlassMode } from './CathedralStainedGlassMode';
import { CyberTerminalMatrixMode } from './CyberTerminalMatrixMode';
import { UkiyoeGoldScreenMode } from './UkiyoeGoldScreenMode';
import { OrigamiPrismTheatreMode } from './OrigamiPrismTheatreMode';
import { OscilloscopeBloomLabMode } from './OscilloscopeBloomLabMode';
import { StrokeTraceIgnitionMode } from './StrokeTraceIgnitionMode';
import { KatanaSliceGlyphMode } from './KatanaSliceGlyphMode';
import { ArcLightningGlyphMode } from './ArcLightningGlyphMode';
import { CrystalShardMorphMode } from './CrystalShardMorphMode';
import { MoltenStrokeBurnMode } from './MoltenStrokeBurnMode';
import { MirrorEchoCascadeMode } from './MirrorEchoCascadeMode';
import { PhantomTrailKineticMode } from './PhantomTrailKineticMode';
import { LaserScanlineWeaveMode } from './LaserScanlineWeaveMode';
import { StardustForgeGlyphMode } from './StardustForgeGlyphMode';
import { InkSplashCalligraphyMode } from './InkSplashCalligraphyMode';
import { MonolithAtlasOverdriveMode } from './MonolithAtlasOverdriveMode';
import { ZineSmashCollageMode } from './ZineSmashCollageMode';
import { OrbitalCartographyPvMode } from './OrbitalCartographyPvMode';
import { KineticBillboardRushMode } from './KineticBillboardRushMode';
import { GravityDropTypographyMode } from './GravityDropTypographyMode';
import { SplitShutterCinemaMode } from './SplitShutterCinemaMode';
import { VortexWallWhippanMode } from './VortexWallWhippanMode';
import { HyperBrushPosterMode } from './HyperBrushPosterMode';
import { OrigamiKineticMonolithMode } from './OrigamiKineticMonolithMode';
import { KaleidoscopePrismPvMode } from './KaleidoscopePrismPvMode';

export const CINEMA_STAGE_MODE_COMPONENTS: Partial<Record<BuiltinStageModeId, React.FC<StageModeRendererProps>>> = {
  sonnet_blueprint: SonnetBlueprintMode,
  chroma_construct: ChromaConstructMode,
  tyndall_carving: TyndallCarvingMode,
  hanabi_pop_pv: HanabiPopPvMode,
  kowloon_diorama: KowloonDioramaMode,
  mist_window_ink: MistWindowInkMode,
  risograph_zine: RisographZineMode,
  liquid_silk_wave: LiquidSilkWaveMode,
  poster_atlas_wall: PosterAtlasWallMode,
  poetic_oblique_duet: PoeticObliqueDuetMode,
  oblique_ring_scanner: ObliqueRingScannerMode,
  pointcloud_tunnel: PointcloudTunnelMode,
  ink_lotus_pond: InkLotusPondMode,
  frost_aurora_pane: FrostAuroraPaneMode,
  vinyl_chronicle: VinylChronicleMode,
  cinema_film_strip: CinemaFilmStripMode,
  neon_synth_horizon: NeonSynthHorizonMode,
  cathedral_stained_glass: CathedralStainedGlassMode,
  cyber_terminal_matrix: CyberTerminalMatrixMode,
  ukiyoe_gold_screen: UkiyoeGoldScreenMode,
  origami_prism_theatre: OrigamiPrismTheatreMode,
  oscilloscope_bloom_lab: OscilloscopeBloomLabMode,
  stroke_trace_ignition: StrokeTraceIgnitionMode,
  katana_slice_glyph: KatanaSliceGlyphMode,
  arc_lightning_glyph: ArcLightningGlyphMode,
  crystal_shard_morph: CrystalShardMorphMode,
  molten_stroke_burn: MoltenStrokeBurnMode,
  mirror_echo_cascade: MirrorEchoCascadeMode,
  phantom_trail_kinetic: PhantomTrailKineticMode,
  laser_scanline_weave: LaserScanlineWeaveMode,
  stardust_forge_glyph: StardustForgeGlyphMode,
  ink_splash_calligraphy: InkSplashCalligraphyMode,
  monolith_atlas_overdrive: MonolithAtlasOverdriveMode,
  zine_smash_collage: ZineSmashCollageMode,
  orbital_cartography_pv: OrbitalCartographyPvMode,
  kinetic_billboard_rush: KineticBillboardRushMode,
  gravity_drop_typography: GravityDropTypographyMode,
  split_shutter_cinema: SplitShutterCinemaMode,
  vortex_wall_whippan: VortexWallWhippanMode,
  hyper_brush_poster: HyperBrushPosterMode,
  origami_kinetic_monolith: OrigamiKineticMonolithMode,
  kaleidoscope_prism_pv: KaleidoscopePrismPvMode,
};
