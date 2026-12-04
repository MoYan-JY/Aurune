// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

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
    default:
      return <ClockworkAstrolabeLayer {...props} />;
  }
};
