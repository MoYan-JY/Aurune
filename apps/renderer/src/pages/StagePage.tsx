// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import { LyricStage } from '../lyrics/LyricStage';
import { StageSongDirectory } from '../components/StageSongDirectory';
import { StageControlDock } from '../components/StageControlDock';
import { ModSlotHost } from '../mods/ModSlotHost';
import { usePlayerStore } from '../stores/usePlayerStore';

export const StagePage: React.FC<{ chromeVisible: boolean }> = ({ chromeVisible }) => {
  const openSongNotesModal = usePlayerStore((s) => s.openSongNotesModal);
  return (
    <div
      data-testid="stage-page"
      onContextMenu={(e) => {
        e.preventDefault();
        openSongNotesModal();
      }}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
      }}
    >
      <LyricStage chromeVisible={chromeVisible} />
      <ModSlotHost
        slot="stage.canvas"
        style={{
          position: 'absolute',
          left: 24,
          bottom: 112,
          zIndex: 25,
          maxWidth: 360,
          pointerEvents: 'auto',
        }}
      />
      <StageSongDirectory chromeVisible={chromeVisible} />
      <StageControlDock chromeVisible={chromeVisible} />
    </div>
  );
};
