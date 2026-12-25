// SPDX-License-Identifier: GPL-3.0-only

import { usePlayerStore } from '../stores/usePlayerStore';
import { resolveEffectiveVisualTier } from './stagePerfGovernor';

/**
 * 试看画面用的画质档：最高到「均衡」。
 * 主舞台已经在省电或静止档时，试看也降到省电档，不额外拖慢机器。
 */
export function usePreviewTier(): 'eco' | 'balanced' {
  const qualityTier = usePlayerStore((s) => s.settings.visual.qualityTier);
  const autoQualityTier = usePlayerStore((s) => Boolean(s.settings.visual.autoQualityTier));
  const gpuInfo = usePlayerStore((s) => s.gpuInfo);
  const androidHealth = usePlayerStore((s) => s.androidHealth);
  const isAndroid = usePlayerStore((s) => Boolean(s.capabilities.isAndroid));
  const tier = resolveEffectiveVisualTier({
    qualityTier,
    autoQualityTier,
    isAndroid,
    gpuInfo,
    androidHealth,
  });
  return tier === 'eco' || tier === 'still' ? 'eco' : 'balanced';
}
