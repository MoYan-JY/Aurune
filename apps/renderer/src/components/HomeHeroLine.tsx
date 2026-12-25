// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import { usePlayerStore } from '../stores/usePlayerStore';

/** The line being sung, or what is known about the recording while there is nothing to sing. */
export const HomeHeroLine: React.FC = () => {
  const text = usePlayerStore((s) =>
    s.playing && s.lyrics && s.activeLyricIndex >= 0 ? (s.lyrics.lines[s.activeLyricIndex]?.text.trim() ?? '') : ''
  );
  const track = usePlayerStore((s) => s.currentTrack);
  const spec = track?.audioSpec;
  const quiet = [track?.album, spec?.lossless ? `${spec.codec.toUpperCase()} 无损` : ''].filter(Boolean).join(' · ');
  return (
    <div className="mh-hero-line" aria-live="off">
      <span key={text || quiet} className={text ? 'is-sung' : undefined}>
        {text || quiet}
      </span>
    </div>
  );
};
