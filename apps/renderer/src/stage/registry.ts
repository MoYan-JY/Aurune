// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import {
  BUILTIN_STAGE_MODE_IDS,
  STAGE_MODE_MANIFEST,
  type BuiltinStageModeId,
  type StageModeMeta,
} from '@meloharbor/shared';
import type { StageModeRendererProps } from './modes/stageModeUtils';
import {
  CINEMA_STAGE_MODE_COMPONENTS,
  CINEMA_STAGE_MODE_LOADERS,
  type StageModeLoader,
} from './modes/cinema';
import { retryLazyImport } from './lazyImportSafe';

const STANDALONE_LOADERS: Partial<Record<BuiltinStageModeId, StageModeLoader>> = {
  rain_pane: async () => (await retryLazyImport(() => import('./modes/RainPaneMode'))).RainPaneMode,
  tide_editorial: async () => (await retryLazyImport(() => import('./modes/TideEditorialMode'))).TideEditorialMode,
  echo_scroll: async () => (await retryLazyImport(() => import('./modes/EchoScrollMode'))).EchoScrollMode,
  duet_dialogue: async () => (await retryLazyImport(() => import('./modes/DuetDialogueMode'))).DuetDialogueMode,
  minimal_still: async () => (await retryLazyImport(() => import('./modes/MinimalStillMode'))).MinimalStillMode,
};

const ALL_STAGE_LOADERS: Partial<Record<BuiltinStageModeId, StageModeLoader>> = {
  ...STANDALONE_LOADERS,
  ...CINEMA_STAGE_MODE_LOADERS,
};

const RainPaneMode = React.lazy(async () => ({ default: await STANDALONE_LOADERS.rain_pane!() }));
const TideEditorialMode = React.lazy(async () => ({ default: await STANDALONE_LOADERS.tide_editorial!() }));
const EchoScrollMode = React.lazy(async () => ({ default: await STANDALONE_LOADERS.echo_scroll!() }));
const DuetDialogueMode = React.lazy(async () => ({ default: await STANDALONE_LOADERS.duet_dialogue!() }));
const MinimalStillMode = React.lazy(async () => ({ default: await STANDALONE_LOADERS.minimal_still!() }));

export interface RegisteredStageMode {
  meta: StageModeMeta;
  /**
   * Dedicated React renderer component for standalone engines (rain_pane, tide_editorial, cinema, etc.).
   * Supports both synchronous React.FC and React.LazyExoticComponent (A19 code-splitting).
   * When omitted and `meta.engine === 'three_spatial'`, StageHostCanvas routes to SpatialParticleUniverse.
   */
  component?: React.ComponentType<StageModeRendererProps>;
  loadComponent?: StageModeLoader;
  isDynamic?: boolean;
  basePresetId?: BuiltinStageModeId;
  accentOverride?: string;
}

export function isValidStageComponent(
  comp: unknown
): comp is React.ComponentType<StageModeRendererProps> {
  if (typeof comp === 'function') return true;
  return Boolean(comp && typeof comp === 'object' && '$$typeof' in (comp as Record<string, unknown>));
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

const DEDICATED_COMPONENTS: Partial<
  Record<BuiltinStageModeId, React.ComponentType<StageModeRendererProps>>
> = {
  rain_pane: RainPaneMode,
  tide_editorial: TideEditorialMode,
  echo_scroll: EchoScrollMode,
  duet_dialogue: DuetDialogueMode,
  minimal_still: MinimalStillMode,
  ...CINEMA_STAGE_MODE_COMPONENTS,
};

// Register all built-in modes declaratively from the shared manifest
for (const meta of STAGE_MODE_MANIFEST) {
  defineStageMode({
    meta,
    component: DEDICATED_COMPONENTS[meta.id],
    loadComponent: ALL_STAGE_LOADERS[meta.id],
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
    if (entry.meta.engine !== 'three_spatial' && !isValidStageComponent(entry.component)) {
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

/**
 * Resolves the concrete synchronous React.FC for any stage mode (triggering lazy chunk load if needed).
 */
async function loadStageModeComponent(
  modeId: string
): Promise<React.FC<StageModeRendererProps> | undefined> {
  const entry = getStageModeEntry(modeId);
  if (entry.loadComponent) {
    return entry.loadComponent();
  }
  return typeof entry.component === 'function'
    ? (entry.component as React.FC<StageModeRendererProps>)
    : undefined;
}

/** 已经取回来的舞台组件：直接渲染它就不会经过 React.lazy 的加载占位 */
const loadedComponents = new Map<string, Awaited<ReturnType<typeof loadStageModeComponent>>>();

export const resolveStageModeComponent: typeof loadStageModeComponent = async (id) => {
  const component = await loadStageModeComponent(id);
  loadedComponents.set(id, component);
  return component;
};

export function getLoadedStageModeComponent(id: string): Awaited<ReturnType<typeof loadStageModeComponent>> | undefined {
  return loadedComponents.get(id);
}

export function listRegisteredStageModes(): RegisteredStageMode[] {
  return Array.from(registryMap.values());
}
