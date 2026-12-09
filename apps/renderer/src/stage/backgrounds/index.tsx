// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import { HalftonePaperBg } from './HalftonePaperBg';
import { InkSmokeBg } from './InkSmokeBg';
import { PorcelainFoldBg } from './PorcelainFoldBg';
import { PrismPlanesBg } from './PrismPlanesBg';
import { StarfieldVoidBg } from './StarfieldVoidBg';
import { MonetCanvasBg } from './MonetCanvasBg';
import { MidnightTrainBg } from './MidnightTrainBg';
import type { BackgroundLayerProps } from './bgLayerTypes';

export type { BackgroundLayerProps };

export const StageBackgroundLayerHost: React.FC<BackgroundLayerProps> = (props) => {
  switch (props.layerId) {
    case 'bg_halftone_paper':
      return <HalftonePaperBg {...props} />;
    case 'bg_ink_smoke':
      return <InkSmokeBg {...props} />;
    case 'bg_porcelain_fold':
      return <PorcelainFoldBg {...props} />;
    case 'bg_prism_planes':
      return <PrismPlanesBg {...props} />;
    case 'bg_starfield_void':
      return <StarfieldVoidBg {...props} />;
    case 'bg_monet_canvas':
      return <MonetCanvasBg {...props} />;
    case 'bg_midnight_train':
      return <MidnightTrainBg {...props} />;
    case 'bg_classic_media':
    default:
      if (props.transparentBg) return null;
      return (
        <div
          data-testid="bg-layer-classic-media"
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            background: `radial-gradient(ellipse 78% 64% at 50% 40%, ${props.themeAccent || '#d4a654'}36 0%, rgba(22, 18, 16, 0.90) 56%, rgba(6, 6, 9, 0.98) 100%)`,
          }}
        />
      );
  }
};
