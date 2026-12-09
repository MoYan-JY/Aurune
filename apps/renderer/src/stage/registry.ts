// SPDX-License-Identifier: GPL-3.0-only

import type React from 'react';
import {
  BUILTIN_STAGE_MODE_IDS,
  STAGE_MODE_MANIFEST,
  type BuiltinStageModeId,
  type StageModeMeta,
} from '@meloharbor/shared';
import type { StageModeRendererProps } from './modes/stageModeUtils';
import { RainPaneMode } from './modes/RainPaneMode';
import { TideEditorialMode } from './modes/TideEditorialMode';
import { EchoScrollMode } from './modes/EchoScrollMode';
import { DuetDialogueMode } from './modes/DuetDialogueMode';
import { MinimalStillMode } from './modes/MinimalStillMode';
import { CINEMA_STAGE_MODE_COMPONENTS } from './modes/cinema';

export interface RegisteredStageMode {
  meta: StageModeMeta;
  /**
   * Dedicated React renderer component for standalone engines (rain_pane, tide_editorial, etc.).
   * When omitted and `meta.engine === 'three_spatial'`, StageHostCanvas routes to SpatialParticleUniverse.
   */
  component?: React.FC<StageModeRendererProps>;
  isDynamic?: boolean;
  basePresetId?: BuiltinStageModeId;
  accentOverride?: string;
}

const registryMap = new Map<string, RegisteredStageMode>();

export function defineStageMode(entry: RegisteredStageMode): RegisteredStageMode {
  registryMap.set(entry.meta.id, entry);
  return entry;
}

export function registerDynamicStageMode(entry: Omit<RegisteredStageMode, 'isDynamic'>): RegisteredStageMode {
  const dynamicEntry: RegisteredStageMode = { ...entry, isDynamic: true };
  registryMap.set(entry.meta.id, dynamicEntry);
  return dynamicEntry;
}

export function unregisterDynamicStageMode(modeId: string): boolean {
  const existing = registryMap.get(modeId);
  if (!existing || !existing.isDynamic) return false;
  return registryMap.delete(modeId);
}

const DEDICATED_COMPONENTS: Partial<Record<BuiltinStageModeId, React.FC<StageModeRendererProps>>> = {
  rain_pane: RainPaneMode,
  tide_editorial: TideEditorialMode,
  echo_scroll: EchoScrollMode,
  duet_dialogue: DuetDialogueMode,
  minimal_still: MinimalStillMode,
  ...CINEMA_STAGE_MODE_COMPONENTS,
};

// Register all 61 built-in modes declaratively from the shared manifest
for (const meta of STAGE_MODE_MANIFEST) {
  defineStageMode({
    meta,
    component: DEDICATED_COMPONENTS[meta.id],
  });
}

/**
 * Startup manifest consistency assertion (T1.2 Gate):
 * Guarantees 1:1 parity between packages/shared/stage-modes.ts and renderer registry.
 */
export function assertStageRegistryConsistency(): { ok: boolean; count: number; missing: string[] } {
  const missing: string[] = [];
  for (const id of BUILTIN_STAGE_MODE_IDS) {
    const entry = registryMap.get(id);
    if (!entry) {
      missing.push(id);
      continue;
    }
    if (entry.meta.engine !== 'three_spatial' && !entry.component) {
      missing.push(`${id}:missing_component`);
    }
  }
  if (missing.length > 0) {
    throw new Error(`[MeloHarbor StageRegistry] Manifest mismatch! Missing: ${missing.join(', ')}`);
  }
  return { ok: true, count: BUILTIN_STAGE_MODE_IDS.length, missing: [] };
}

assertStageRegistryConsistency();

export function getStageModeEntry(modeId: string): RegisteredStageMode {
  return registryMap.get(modeId) ?? registryMap.get('nebula_vortex')!;
}

export function listRegisteredStageModes(): RegisteredStageMode[] {
  return Array.from(registryMap.values());
}
