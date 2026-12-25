// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';

/** Must match the thumb width in motion.css: the thumb's centre never reaches the ends of the track. */
const THUMB_PX = 14;

function trackPosition(value: number, min: number, max: number): string {
  const ratio = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;
  return `calc(${(ratio * 100).toFixed(2)}% + ${((0.5 - ratio) * THUMB_PX).toFixed(2)}px)`;
}

/** Where the filled part starts and ends. A range that spans zero (pitch, gain in dB) fills from zero. */
export function rangeFill(value: number, min: number, max: number): { from: string; to: string } {
  if (min < 0 && max > 0) {
    return {
      from: trackPosition(Math.min(0, value), min, max),
      to: trackPosition(Math.max(0, value), min, max),
    };
  }
  return { from: '0%', to: trackPosition(value, min, max) };
}

/** `<input type="range">` that shows how far it is set. Set `--mh-fill` in `style` for another fill color. */
export const RangeSlider: React.FC<React.ComponentPropsWithoutRef<'input'>> = ({ className, style, ...rest }) => {
  const { from, to } = rangeFill(Number(rest.value ?? 0), Number(rest.min ?? 0), Number(rest.max ?? 100));
  return (
    <input
      {...rest}
      type="range"
      className={`mh-slider mh-range${className ? ` ${className}` : ''}`}
      style={{ ...style, ['--mh-fill-from' as string]: from, ['--mh-fill-to' as string]: to }}
    />
  );
};
