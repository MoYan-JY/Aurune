import React from 'react';
import { LyricStage } from '../lyrics/LyricStage';

export const StagePage: React.FC<{ chromeVisible: boolean }> = ({ chromeVisible }) => {
  return (
    <div
      data-testid="stage-page"
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
      }}
    >
      <LyricStage chromeVisible={chromeVisible} />
    </div>
  );
};
