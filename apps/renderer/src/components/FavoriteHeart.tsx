// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';
import { Heart } from 'lucide-react';

/**
 * Favorite heart that pops when the song it belongs to is liked. Switching to another song that is
 * already a favorite, or reusing a list row for one, does not trigger it.
 */
export const FavoriteHeart: React.FC<{
  trackId: string | undefined;
  active: boolean;
  size: number;
  activeColor: string;
  idleColor?: string;
}> = ({ trackId, active, size, activeColor, idleColor }) => {
  const previous = useRef({ trackId, active });
  const [popping, setPopping] = useState(false);

  useEffect(() => {
    const before = previous.current;
    previous.current = { trackId, active };
    setPopping(before.trackId === trackId && !before.active && active);
  }, [trackId, active]);

  return (
    <span
      className={`mh-heart${popping && active ? ' is-popping' : ''}`}
      style={{ ['--mh-heart-ring' as string]: activeColor }}
    >
      <Heart size={size} fill={active ? activeColor : 'none'} color={active ? activeColor : idleColor} />
    </span>
  );
};
