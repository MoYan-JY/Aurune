// SPDX-License-Identifier: GPL-3.0-only

import { STAGE_MODE_MANIFEST, type StartidePreset } from '@meloharbor/shared';

export const SPATIAL_PRESET_CATALOG: Array<{
  id: StartidePreset;
  name: string;
  sub: string;
}> = STAGE_MODE_MANIFEST.map((m) => ({
  id: m.id,
  name: m.name,
  sub: m.sub,
}));
