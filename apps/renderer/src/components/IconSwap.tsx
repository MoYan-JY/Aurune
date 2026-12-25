// SPDX-License-Identifier: GPL-3.0-only

import React, { useRef } from 'react';

/** Animates an icon that is replaced in place (play/pause, play mode, mute). Stays still on first render. */
export const IconSwap: React.FC<{ id: string; children: React.ReactNode }> = ({ id, children }) => {
  const firstId = useRef(id);
  const swapped = useRef(false);
  if (firstId.current !== id) swapped.current = true;
  return (
    <span key={id} className={`mh-icon-swap${swapped.current ? ' is-swapped' : ''}`}>
      {children}
    </span>
  );
};
