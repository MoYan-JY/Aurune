import React from 'react';
import { LyricStage } from '../lyrics/LyricStage';
import { usePlayerStore } from '../stores/usePlayerStore';

export const StagePage: React.FC<{ chromeVisible: boolean }> = ({ chromeVisible }) => {
  const queueOpen = usePlayerStore((s) => s.queueOpen);
  const setQueueOpen = usePlayerStore((s) => s.setQueueOpen);

  return (
    <div
      data-testid="stage-page"
      style={{ position: 'relative', width: '100%', height: '100%' }}
      onContextMenu={(e) => {
        e.preventDefault();
        setQueueOpen(!queueOpen);
      }}
    >
      <LyricStage chromeVisible={chromeVisible} />
    </div>
  );
};
