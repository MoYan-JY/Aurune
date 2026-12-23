// SPDX-License-Identifier: GPL-3.0-only

import {
  buildCharTimeline, tokenizeLyricLine, type LyricTokenChar, type TokenizableLyricLine,
} from '../../core/lyricTokenEngine';

export interface TrackingGlyph extends LyricTokenChar {
  x: number;
  y: number;
  size: number;
  width: number;
  hero: boolean;
  fromX: number;
  fromY: number;
}

export interface TrackingShot {
  glyphs: TrackingGlyph[];
  seed: number;
  path: TrackingPath;
  width: number;
  height: number;
  startMs: number;
  endMs: number;
}

const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));
export function smooth(v: number): number {
  const t = Math.max(0, Math.min(1, v));
  return t * t * (3 - 2 * t);
}

interface TrackingPath {
  x: number;
  y: number;
  bend: number;
  depth: number;
}

// The first lyric fixes the initial bearing for the song. Advancing by the
// golden angle avoids short repeating cycles, even for identical chorus lines.
export function trackingPhase(text: string): number {
  let hash = 2166136261;
  for (const c of text) hash = Math.imul(hash ^ c.codePointAt(0)!, 16777619);
  return (hash >>> 0) * (2 * Math.PI / 4294967296);
}

const goldenAngle = Math.PI * (3 - Math.sqrt(5));
function planPath(songPhase: number, index: number, page: number, text: string): TrackingPath {
  const phase = trackingPhase(text);
  // Extra pages turn away from both their neighbours and the next line.
  const turn = page === 0 ? 0 : (page % 2 ? -1.95 : 0.37) + 0.16 * Math.sin(phase + page);
  const angle = songPhase + index * goldenAngle + phase * 0.07 + turn;
  return {
    x: Math.cos(angle), y: Math.sin(angle),
    bend: Math.sin(phase + index * 1.7 + page) * 0.24,
    depth: Math.cos(phase - index * 1.23 + page) * 0.19,
  };
}

// Offsets are fractions of the usable viewport. Both groups move in the same
// direction. The previous line clears the entry path before the new one lands.
export function trackingTransition(shot: TrackingShot, ms: number, motion: number) {
  const path = shot.path;
  const span = Math.max(1, shot.endMs - shot.startMs);
  const firstHold = shot.glyphs[0].endMs - shot.startMs;
  const duration = Math.min(840, 465 + firstHold * 0.38, Math.max(100, span * 0.44));
  const t = Math.min(1, Math.max(0, (ms - shot.startMs) / duration));
  const strength = motion <= 0.2 ? 0 : Math.min(1.2, motion) * (0.45 + 0.55 * smooth(span / 1150));
  const offset = (distance: number, arc: number) => ({
    x: (path.x * distance - path.y * arc) * strength,
    y: (path.y * distance + path.x * arc) * strength,
    roll: path.bend * distance * 0.6 * strength,
    zoom: 1 + path.depth * distance * 2 * strength,
  });
  const remaining = (1 - t) ** 2;
  const lead = shot.glyphs[0];
  // Leave more room when the lead glyph already sits at the entry edge.
  const edge = Math.max(0, path.x * lead.x / shot.width, path.y * lead.y / shot.height);
  const reach = 0.46 - 0.48 * edge - (lead.hero ? 0.055 : 0);
  const out = 1 - (1 - Math.min(1, t / 0.92)) ** 2;
  return {
    incoming: offset(reach * remaining, 5 * path.bend * t * remaining),
    outgoing: offset(-0.86 * out, -2 * path.bend * out * (1 - out)),
    previousAlpha: 1 - smooth(out),
  };
}

interface Run {
  chars: LyricTokenChar[];
  score: number;
  width: number;
}

// Measurements are in em. Source graphemes own the actual text and timestamps,
// even if a tokenizer omits punctuation or an external override skips a word.
export function planTrackingShots(
  line: TokenizableLyricLine, index: number, portrait: boolean, measure: (s: string) => number,
  songPhase = 0
): TrackingShot[] {
  const clean = { ...line, text: line.text.trim() };
  const chars = buildCharTimeline(clean);
  const starts = new Map(tokenizeLyricLine(clean, { lineIndex: index }).map(t => [t.charStartIdx, t]));
  const runs: Run[] = [];
  const maxWidth = portrait ? 6.8 : 10.8;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const token = starts.get(i);
    let run = runs.at(-1);
    const w = measure(c.char);
    if (!run || token || (run.width + w > maxWidth && c.startMs > run.chars.at(-1)!.startMs)) {
      run = { chars: [], score: token?.weight ?? 0, width: 0 };
      runs.push(run);
    }
    run.chars.push(c);
    run.width += w;
  }

  const pages: Run[][] = [];
  let used = 0;
  for (const r of runs) {
    const prev = pages.at(-1)?.at(-1)?.chars.at(-1);
    if (!prev || (r.chars[0].startMs > prev.startMs &&
        (used + r.width > maxWidth || r.chars[0].startMs - prev.endMs > 850))) {
      pages.push([]);
      used = 0;
    }
    pages.at(-1)!.push(r);
    used += r.width;
  }

  return pages.map((page, pageIndex) => {
    const seed = index + pageIndex;
    const path = planPath(songPhase, index, pageIndex, clean.text);
    // Alternate end accents with a strong word inside the phrase. Avoid
    // always highlighting the final syllable of evenly timed LRC lines.
    const strongest = page.reduce((a, b) => b.score >= a.score ? b : a);
    const inside = page.slice(1, -1).find(r => r.score >= 0.48 && r.chars.length >= 2
      && r.chars.every(c => eastAsian.test(c.char)));
    const hero = seed % 4 >= 2 && inside ? inside : strongest;
    const head = page.slice(0, page.indexOf(hero)).flatMap(r => r.chars);
    const tail = page.slice(page.indexOf(hero) + 1).flatMap(r => r.chars);
    const key = [...hero.chars];
    while (key.length > 1 && /^[\s\p{P}]+$/u.test(key.at(-1)!.char)) tail.unshift(key.pop()!);
    // Keep a linking particle with the noun it follows when there is room.
    if (!portrait && key.length === 2 && tail.length >= 3 && tail[0].char === '的'
        && key.every(c => eastAsian.test(c.char))) key.push(tail.shift()!);
    const vertical = key.length >= 2 && key.length <= 3 && key.every(c => eastAsian.test(c.char))
      && (portrait || seed % 4 !== 2);
    const stacked = portrait || (!vertical && (seed % 2 === 0 || hero.width > 3));
    const size = vertical ? (key.length === 3 ? 1.85 : 2.35) : hero.width > 4 ? 1.55 : 2.05;
    const glyphs: TrackingGlyph[] = [];
    const span = (cs: LyricTokenChar[]) => cs.reduce((sum, c) => sum + measure(c.char), 0);
    const hw = vertical ? size : span(key) * size;
    const hh = vertical ? key.length * size : size;
    const row = (cs: LyricTokenChar[], x: number, y: number, scale = 1, big = false) => {
      for (const c of cs) {
        const width = measure(c.char) * scale;
        glyphs.push({ ...c, x: x + width / 2, y, size: scale, width, hero: big, fromX: 0, fromY: 0 });
        x += width;
      }
    };
    // Alternate cross-shaped, stepped and stacked compositions in reading order.
    const side = seed % 2 ? 1 : -1;
    const offset = Math.min(0.7, hh * 0.19) * side;
    const echo = !stacked && vertical && head.length >= 3 && head[0].char === head[1].char
      && eastAsian.test(head[0].char);
    if (echo) {
      const pair = head.splice(0, 2);
      const x = -hw / 2 - span(head) - 0.44 - size / 2;
      pair.forEach((c, i) => row([c], x - measure(c.char) * size / 2, (i - 0.5) * size, size, true));
    }
    row(head, stacked ? -Math.max(span(head), hw) / 2 : -hw / 2 - span(head) - 0.22,
        stacked ? -hh / 2 - 0.67 : offset);
    if (vertical) {
      key.forEach((c, i) => row([c], -measure(c.char) * size / 2, (i + 0.5) * size - hh / 2, size, true));
    } else {
      row(key, -hw / 2, 0, size, true);
    }
    row(tail, stacked ? Math.max(span(tail), hw) / 2 - span(tail) : hw / 2 + 0.22,
        stacked ? hh / 2 + 0.67 : -offset);
    const left = Math.min(...glyphs.map(g => g.x - g.width / 2));
    const right = Math.max(...glyphs.map(g => g.x + g.width / 2));
    const top = Math.min(...glyphs.map(g => g.y - g.size / 2));
    const bottom = Math.max(...glyphs.map(g => g.y + g.size / 2));
    for (const g of glyphs) {
      g.x -= (right + left) / 2;
      g.y -= (bottom + top) / 2;
    }
    // Turn at changes of emphasis. Keep the same approach for a whole
    // word, including letters sharing a single syllable onset.
    let angle = Math.atan2(path.y, path.x);
    let previous = glyphs[0];
    for (const g of glyphs) {
      if (g.hero !== previous.hero) {
        angle += (path.bend >= 0 ? 1 : -1) * (1.45 + 2 * Math.abs(path.bend));
      }
      // Enter from the open side of an occupied row or column. A word
      // sharing one onset moves as a unit, with no letter-by-letter reversal.
      if (g.startMs > previous.startMs) {
        if (g.y === previous.y && g.x > previous.x && Math.cos(angle) < 0) angle = Math.PI - angle;
        if (g.x === previous.x && g.y > previous.y && Math.sin(angle) < 0) angle = -angle;
      }
      g.fromX = Math.cos(angle);
      g.fromY = Math.sin(angle);
      previous = g;
    }
    return {
      glyphs, seed, path, width: right - left, height: bottom - top,
      startMs: glyphs[0].startMs, endMs: glyphs.at(-1)!.endMs,
    };
  });
}

// A time-addressable camera, with no frame integration. Seeking, looping and
// offline rendering give the same pose even at different refresh rates.
export function trackingCamera(shot: TrackingShot, ms: number, motion: number) {
  const amount = motion <= 0.2 ? 0 : Math.min(1.2, motion);
  const first = shot.glyphs[0];
  let x = first.x, y = first.y, zoom = first.hero ? 1.15 : 1.04;
  let prev = first;
  for (const g of shot.glyphs) {
    if (g.startMs > ms + 145) break;
    const t = smooth((ms - g.startMs + 145) / 415);
    x += (g.x - prev.x) * t;
    y += (g.y - prev.y) * t;
    zoom += (Number(g.hero) - Number(prev.hero)) * 0.11 * t;
    prev = g;
  }
  const progress = smooth((ms - shot.startMs) / Math.max(1, shot.endMs - shot.startMs));
  const follow = amount * (1 - 0.84 * smooth((progress - 0.68) / 0.32));
  // Continue moving on sustained notes. Keep the rest position slightly
  // off centre and let the phrase sweep across the lens as it unfolds.
  const sweep = 0.105 - 0.19 * progress;
  const curve = Math.sin(Math.PI * progress) * shot.path.bend * 0.48;
  return {
    driftX: (sweep * shot.path.x - curve * shot.path.y) * amount,
    driftY: (sweep * shot.path.y + curve * shot.path.x) * amount,
    x: clamp(x * 0.68, shot.width * 0.32) * follow,
    y: clamp(y * 0.64, shot.height * 0.32) * follow,
    zoom: 1 + (zoom - 1) * follow,
    roll: Math.sin(shot.seed * 2.1 + progress * 2.8) * 0.036 * amount,
  };
}
