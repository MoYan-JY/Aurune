// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import { ClockworkAstrolabeLayer } from './ClockworkAstrolabeLayer';
import { DioramaRibbonLayer } from './DioramaRibbonLayer';
import { PrismEditorialLayer } from './PrismEditorialLayer';
import { KineticHudLayer } from './KineticHudLayer';
import { ShadowCondenseLayer } from './ShadowCondenseLayer';
import { PoeticDriftLayer } from './PoeticDriftLayer';
import { DirectorCutLayer } from './DirectorCutLayer';
import { StemTerrariumLayer } from './StemTerrariumLayer';
import { AcousticLatheLayer } from './AcousticLatheLayer';
import { PhysicsSandboxLayer } from './PhysicsSandboxLayer';
import { MovableSundialLayer } from './MovableSundialLayer';
import { PrismFractureLayer } from './editorial/PrismFractureLayer';
import { MobiusRibbonLayer } from './spatial3d/MobiusRibbonLayer';
import { OrigamiFoldLayer } from './spatial3d/OrigamiFoldLayer';
import { TrackingTypeLayer } from './spatial3d/TrackingTypeLayer';
import { SplitFlapLayer } from './spatial3d/SplitFlapLayer';
import { ZineCollageLayer } from './experimental/ZineCollageLayer';
import { LetterpressMatrixLayer } from './editorial/LetterpressMatrixLayer';
import { RaindropInkPondLayer } from './optical/RaindropInkPondLayer';
import { FrostEtchLayer } from './optical/FrostEtchLayer';
import { MidnightCommuterLayer } from './diorama/MidnightCommuterLayer';
import { OscilloscopeVectorLayer } from './experimental/OscilloscopeVectorLayer';
import { MoireKineticLayer } from './editorial/MoireKineticLayer';
import { BlueprintCadLayer } from './editorial/BlueprintCadLayer';
import { UnderwaterCausticsLayer } from './optical/UnderwaterCausticsLayer';
import { FerrofluidPulseLayer } from './optical/FerrofluidPulseLayer';
import { DarkroomSilverLayer } from './optical/DarkroomSilverLayer';
import { CelestialArmillaryLayer } from './spatial3d/CelestialArmillaryLayer';
import { RetroVhsArcadeLayer } from './diorama/RetroVhsArcadeLayer';
import { UkiyoeScreenLayer } from './diorama/UkiyoeScreenLayer';
import type { LyricLayerProps } from './lyricLayerTypes';

export type { LyricLayerProps };

export const StageLyricLayerHost: React.FC<LyricLayerProps> = (props) => {
  switch (props.layerId) {
    case 'lyric_clockwork_astrolabe':
      return <ClockworkAstrolabeLayer {...props} />;
    case 'lyric_diorama_ribbon':
      return <DioramaRibbonLayer {...props} />;
    case 'lyric_prism_editorial':
      return <PrismEditorialLayer {...props} />;
    case 'lyric_kinetic_hud':
      return <KineticHudLayer {...props} />;
    case 'lyric_shadow_condense':
      return <ShadowCondenseLayer {...props} />;
    case 'lyric_poetic_drift':
      return <PoeticDriftLayer {...props} />;
    case 'lyric_director_cut':
      return <DirectorCutLayer {...props} />;
    case 'lyric_stem_terrarium':
      return <StemTerrariumLayer {...props} />;
    case 'lyric_acoustic_lathe':
      return <AcousticLatheLayer {...props} />;
    case 'lyric_physics_sandbox':
      return <PhysicsSandboxLayer {...props} />;
    case 'lyric_movable_sundial':
      return <MovableSundialLayer {...props} />;
    case 'lyric_prism_fracture':
      return <PrismFractureLayer {...props} />;
    case 'lyric_mobius_ribbon':
      return <MobiusRibbonLayer {...props} />;
    case 'lyric_origami_fold':
      return <OrigamiFoldLayer {...props} />;
    case 'lyric_tracking_type':
      return <TrackingTypeLayer {...props} />;
    case 'lyric_split_flap':
      return <SplitFlapLayer {...props} />;
    case 'lyric_zine_collage':
      return <ZineCollageLayer {...props} />;
    case 'lyric_letterpress_matrix':
      return <LetterpressMatrixLayer {...props} />;
    case 'lyric_raindrop_ink_pond':
      return <RaindropInkPondLayer {...props} />;
    case 'lyric_frost_etch':
      return <FrostEtchLayer {...props} />;
    case 'lyric_midnight_commuter':
      return <MidnightCommuterLayer {...props} />;
    case 'lyric_oscilloscope_vector':
      return <OscilloscopeVectorLayer {...props} />;
    case 'lyric_moire_kinetic':
      return <MoireKineticLayer {...props} />;
    case 'lyric_blueprint_cad':
      return <BlueprintCadLayer {...props} />;
    case 'lyric_underwater_caustics':
      return <UnderwaterCausticsLayer {...props} />;
    case 'lyric_ferrofluid_pulse':
      return <FerrofluidPulseLayer {...props} />;
    case 'lyric_darkroom_silver':
      return <DarkroomSilverLayer {...props} />;
    case 'lyric_celestial_armillary':
      return <CelestialArmillaryLayer {...props} />;
    case 'lyric_retro_vhs_arcade':
      return <RetroVhsArcadeLayer {...props} />;
    case 'lyric_ukiyoe_screen':
      return <UkiyoeScreenLayer {...props} />;
    default:
      return <ClockworkAstrolabeLayer {...props} />;
  }
};
