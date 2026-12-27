// SPDX-License-Identifier: GPL-3.0-only
/** The Aurune brand mark (36×36 box). The header and the lyric poster both draw from here. */
export const AURUNE_MARK_SIZE = 36;
export const AURUNE_MARK = {
  rings: [
    { r: 15.5, width: 0.9, opacity: 0.22 },
    { r: 12.2, width: 0.7, opacity: 0.14 },
  ],
  letter: { d: 'M11,27 L18,8.5 L25,27', width: 2.35 },
  orbitBack: { d: 'M7.5,21.5 C4.6,19.8 6.8,14.5 14.5,11.6', width: 1.15, opacity: 0.78 },
  orbitFront: { d: 'M22.5,10.2 C30.2,9.5 31.2,14.4 22.6,19.2 C15.6,23 9.8,23.2 7.5,21.5', width: 1.65 },
  star: { cx: 23.4, cy: 10.2, r: 1.55 },
} as const;

/** Draw the mark on a 2D canvas with its top-left corner at (x, y). */
export function drawAuruneMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color = '#e6c37a',
  starColor = '#f6e3b4'
): void {
  const { rings, letter, orbitBack, orbitFront, star } = AURUNE_MARK;
  const c = AURUNE_MARK_SIZE / 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / AURUNE_MARK_SIZE, size / AURUNE_MARK_SIZE);
  ctx.strokeStyle = color;
  for (const ring of rings) {
    ctx.globalAlpha = ring.opacity;
    ctx.lineWidth = ring.width;
    ctx.beginPath();
    ctx.arc(c, c, ring.r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  ctx.lineWidth = letter.width;
  ctx.stroke(new Path2D(letter.d));
  ctx.lineCap = 'round';
  ctx.globalAlpha = orbitBack.opacity;
  ctx.lineWidth = orbitBack.width;
  ctx.stroke(new Path2D(orbitBack.d));
  ctx.globalAlpha = 1;
  ctx.lineWidth = orbitFront.width;
  ctx.stroke(new Path2D(orbitFront.d));
  ctx.fillStyle = starColor;
  ctx.beginPath();
  ctx.arc(star.cx, star.cy, star.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
