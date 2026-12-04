// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React from 'react';
import { LyricStage } from '../lyrics/LyricStage';
import { StageSongDirectory } from '../components/StageSongDirectory';
import { StageControlDock } from '../components/StageControlDock';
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
      <StageSongDirectory chromeVisible={chromeVisible} />
      <StageControlDock chromeVisible={chromeVisible} />
    </div>
  );
};
