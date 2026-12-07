// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import type { AuruneModSlotId } from '@meloharbor/shared';
import { getModRuntime, useModRuntimeSnapshot } from './modRuntimeBridge';
import { ModUiRenderer } from './ModUiRenderer';

export interface ModSlotHostProps {
  slot: AuruneModSlotId;
  modIdFilter?: string;
  style?: React.CSSProperties;
}

/**
 * Zero-footprint host slot mount for Aurune Mod Framework v2.
 * Returns `null` when no enabled Mod renders into this slot (100% clean default UI).
 */
export const ModSlotHost: React.FC<ModSlotHostProps> = ({ slot, modIdFilter, style }) => {
  const snapshot = useModRuntimeSnapshot();
  if (snapshot.safeMode) return null;

  const entries = (snapshot.slots[slot] ?? []).filter(
    (entry) => !modIdFilter || entry.modId === modIdFilter
  );
  if (entries.length === 0) return null;

  return (
    <div
      data-testid={`mod-slot-${slot}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        ...style,
      }}
    >
      {entries.map((entry) => (
        <ModUiRenderer
          key={`${entry.modId}:${entry.slotId}`}
          modId={entry.modId}
          node={entry.node}
          onAction={(actionId, payload) => {
            void getModRuntime().dispatchUiAction(entry.modId, entry.slotId, actionId, payload);
          }}
        />
      ))}
    </div>
  );
};
