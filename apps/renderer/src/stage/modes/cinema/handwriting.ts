// SPDX-License-Identifier: GPL-3.0-only

/**
 * Turns a glyph into the strokes a hand would make, then writes them the way a finger does.
 *
 * 1. `traceGlyphStrokes` thins the glyph to a skeleton, reads it as a graph, and joins the branches that run
 *    straight through a crossing, so 十 is two strokes and not four.
 * 2. `handwriteGlyph` spreads the writing time over those strokes.
 * 3. `glyphField` gives every part of the real letterform the moment at which the finger gets there. What is seen
 *    is always the outline its author drew; the strokes only decide the order in which it appears.
 *
 * Everything is a pure function of its arguments. Units are em, origin at the glyph centre, y down.
 */

export interface InkPoint {
  x: number;
  y: number;
  /** Half the width of the ink here; known once a glyph has been traced */
  r?: number;
}

export interface TracedGlyph {
  strokes: InkPoint[][];
  /** Sum of all stroke lengths */
  length: number;
}

export interface HandStroke {
  points: InkPoint[];
  length: number;
  /** Where the stroke starts and ends inside the character's writing time, 0..1 */
  from: number;
  to: number;
}

const dist = (a: InkPoint, b: InkPoint) => Math.hypot(a.x - b.x, a.y - b.y);

export function polylineLength(points: readonly InkPoint[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += dist(points[i - 1], points[i]);
  return sum;
}

/** Evenly spaced points along a polyline, both ends kept. */
export function resample(points: readonly InkPoint[], count: number): InkPoint[] {
  if (points.length === 0) return [];
  const total = polylineLength(points);
  if (total < 1e-6 || count < 2) return [{ ...points[0] }, { ...points[points.length - 1] }];
  const out: InkPoint[] = [];
  let seg = 1;
  let before = 0;
  for (let i = 0; i < count; i++) {
    const target = (total * i) / (count - 1);
    while (seg < points.length - 1 && before + dist(points[seg - 1], points[seg]) < target) {
      before += dist(points[seg - 1], points[seg]);
      seg++;
    }
    const a = points[seg - 1];
    const b = points[seg];
    const len = dist(a, b);
    const f = len > 1e-9 ? Math.min(1, (target - before) / len) : 0;
    out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, ...(a.r !== undefined && b.r !== undefined ? { r: a.r + (b.r - a.r) * f } : null) });
  }
  return out;
}

function smooth(points: InkPoint[], passes: number): InkPoint[] {
  let cur = points;
  for (let k = 0; k < passes; k++) {
    cur = cur.map((p, i) =>
      i === 0 || i === cur.length - 1
        ? p
        : { ...p, x: (cur[i - 1].x + 2 * p.x + cur[i + 1].x) / 4, y: (cur[i - 1].y + 2 * p.y + cur[i + 1].y) / 4 }
    );
  }
  return cur;
}

// ------------------------------------------------------------------ skeleton

function thin(ink: Uint8Array, n: number): Uint8Array {
  const s = new Uint8Array(ink);
  const drop: number[] = [];
  for (let iter = 0; iter < n; iter++) {
    let changed = false;
    for (let sub = 0; sub < 2; sub++) {
      drop.length = 0;
      for (let y = 1; y < n - 1; y++) {
        for (let x = 1; x < n - 1; x++) {
          const i = y * n + x;
          if (!s[i]) continue;
          const u = s[i - n];
          const ur = s[i - n + 1];
          const r = s[i + 1];
          const dr = s[i + n + 1];
          const d = s[i + n];
          const dl = s[i + n - 1];
          const l = s[i - 1];
          const ul = s[i - n - 1];
          const b = u + ur + r + dr + d + dl + l + ul;
          if (b < 2 || b > 6) continue;
          // Number of times the ring around the pixel goes from empty to ink
          const a =
            (ur & ~u) + (r & ~ur) + (dr & ~r) + (d & ~dr) + (dl & ~d) + (l & ~dl) + (ul & ~l) + (u & ~ul);
          if (a !== 1) continue;
          if (sub === 0 ? u & r & d || r & d & l : u & r & l || u & d & l) continue;
          drop.push(i);
        }
      }
      if (drop.length) changed = true;
      for (const i of drop) s[i] = 0;
    }
    if (!changed) break;
  }
  // Remove staircase corners, so that every pixel with three neighbours really is a crossing
  for (let y = 1; y < n - 1; y++) {
    for (let x = 1; x < n - 1; x++) {
      const i = y * n + x;
      if (!s[i]) continue;
      const u = s[i - n];
      const r = s[i + 1];
      const d = s[i + n];
      const l = s[i - 1];
      if (
        (u && r && !d && !l && !s[i + n - 1]) ||
        (r && d && !l && !u && !s[i - n - 1]) ||
        (d && l && !u && !r && !s[i - n + 1]) ||
        (l && u && !r && !d && !s[i + n + 1])
      ) {
        s[i] = 0;
      }
    }
  }
  return s;
}

/** Distance to the edge of the ink, in pixels. */
function inkDepth(ink: Uint8Array, n: number, beyond = 0): Float32Array {
  const d = new Float32Array(n * n);
  for (let i = 0; i < d.length; i++) d[i] = ink[i] ? 1e3 : 0;
  const D = Math.SQRT2;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= n || y >= n ? beyond : d[y * n + x]);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      if (d[y * n + x])
        d[y * n + x] = Math.min(d[y * n + x], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + D, at(x + 1, y - 1) + D);
  for (let y = n - 1; y >= 0; y--)
    for (let x = n - 1; x >= 0; x--)
      if (d[y * n + x])
        d[y * n + x] = Math.min(d[y * n + x], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + D, at(x - 1, y + 1) + D);
  return d;
}

interface Edge {
  a: number;
  b: number;
  pts: InkPoint[];
}

function skeletonGraph(skel: Uint8Array, n: number): { nodes: InkPoint[]; edges: Edge[] } {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && skel[y * n + x] === 1;
  const around = (i: number) => {
    const x = i % n;
    const y = (i - x) / n;
    const out: number[] = [];
    // Straight neighbours first: a diagonal one that is also reached through a straight one is the same path
    for (const [ox, oy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) if (at(x + ox, y + oy)) out.push((y + oy) * n + x + ox);
    for (const [ox, oy] of [[1, -1], [1, 1], [-1, 1], [-1, -1]])
      if (at(x + ox, y + oy) && !at(x + ox, y) && !at(x, y + oy)) out.push((y + oy) * n + x + ox);
    return out;
  };
  const cells: number[] = [];
  for (let i = 0; i < skel.length; i++) if (skel[i]) cells.push(i);
  const nodeOf = new Map<number, number>();
  const nodes: InkPoint[] = [];
  const degree = new Map(cells.map((i) => [i, around(i).length]));
  for (const i of cells) {
    if (degree.get(i) === 2 || nodeOf.has(i)) continue;
    const id = nodes.length;
    const group = [i];
    nodeOf.set(i, id);
    if (degree.get(i)! > 2) {
      for (let k = 0; k < group.length; k++)
        for (const j of around(group[k]))
          if (!nodeOf.has(j) && degree.get(j)! > 2) {
            nodeOf.set(j, id);
            group.push(j);
          }
    }
    let sx = 0;
    let sy = 0;
    for (const g of group) {
      sx += g % n;
      sy += Math.floor(g / n);
    }
    nodes.push({ x: sx / group.length, y: sy / group.length });
  }
  const pt = (i: number): InkPoint => ({ x: i % n, y: Math.floor(i / n) });
  const edges: Edge[] = [];
  const used = new Set<number>();
  const walk = (from: number, first: number, a: number) => {
    const pts = [nodes[a], pt(first)];
    let prev = from;
    let cur = first;
    used.add(cur);
    for (;;) {
      const next = around(cur).filter((j) => j !== prev);
      const end = next.find((j) => nodeOf.has(j) && !(nodeOf.get(j) === a && pts.length < 4));
      if (end !== undefined) {
        const b = nodeOf.get(end)!;
        pts.push(nodes[b]);
        edges.push({ a, b, pts });
        return;
      }
      const go = next.find((j) => !used.has(j) && !nodeOf.has(j));
      if (go === undefined) {
        nodes.push(pt(cur));
        edges.push({ a, b: nodes.length - 1, pts });
        return;
      }
      prev = cur;
      cur = go;
      used.add(cur);
      pts.push(pt(cur));
    }
  };
  for (const [i, id] of nodeOf) {
    for (const j of around(i)) {
      if (nodeOf.has(j)) {
        if (nodeOf.get(j)! > id) edges.push({ a: id, b: nodeOf.get(j)!, pts: [nodes[id], nodes[nodeOf.get(j)!]] });
      } else if (!used.has(j)) walk(i, j, id);
    }
  }
  // Closed rings have no node at all: open them at the top left corner
  for (const i of cells) {
    if (used.has(i) || nodeOf.has(i)) continue;
    const ring = [i];
    used.add(i);
    for (let cur = i; ; ) {
      const go = around(cur).find((j) => !used.has(j) && !nodeOf.has(j));
      if (go === undefined) break;
      used.add(go);
      ring.push(go);
      cur = go;
    }
    let start = 0;
    ring.forEach((c, k) => {
      const p = pt(c);
      const q = pt(ring[start]);
      if (p.x + p.y < q.x + q.y) start = k;
    });
    const pts = [...ring.slice(start), ...ring.slice(0, start + 1)].map(pt);
    nodes.push(pts[0]);
    edges.push({ a: nodes.length - 1, b: nodes.length - 1, pts });
  }
  return { nodes, edges };
}

/** Direction in which an edge leaves its end, measured past the blob that thinning leaves at a crossing. */
function leaving(pts: InkPoint[], skip: number): InkPoint {
  let i = 1;
  while (i < pts.length - 1 && dist(pts[0], pts[i]) < skip) i++;
  let j = i;
  while (j < pts.length - 1 && dist(pts[i], pts[j]) < skip * 1.6) j++;
  const from = j > i ? pts[i] : pts[0];
  const l = dist(from, pts[j]) || 1;
  return { x: (pts[j].x - from.x) / l, y: (pts[j].y - from.y) / l };
}

function chains(nodes: InkPoint[], edges: Edge[], depth: (p: InkPoint) => number): InkPoint[][] {
  const root = nodes.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  const degree = (list: Edge[]) => {
    const d = new Map<number, number>();
    for (const e of list) for (const v of [find(e.a), find(e.b)]) d.set(v, (d.get(v) ?? 0) + 1);
    return d;
  };
  let live = edges;
  // Hairs that grow out of a thick stroke end
  for (let pass = 0; pass < 2; pass++) {
    const d = degree(live);
    live = live.filter((e) => {
      const ends = [d.get(find(e.a))!, d.get(find(e.b))!];
      if (Math.max(...ends) < 3 || Math.min(...ends) > 1) return true;
      const joint = ends[0] > ends[1] ? nodes[e.a] : nodes[e.b];
      return polylineLength(e.pts) > depth(joint) * 1.55;
    });
  }
  // A crossing of two thick strokes thins to two forks joined by a short bridge
  {
    const d = degree(live);
    live = live.filter((e) => {
      const a = find(e.a);
      const b = find(e.b);
      if (a === b || d.get(a)! < 3 || d.get(b)! < 3) return true;
      if (polylineLength(e.pts) > Math.max(depth(nodes[e.a]), depth(nodes[e.b])) * 1.5) return true;
      root[b] = a;
      nodes[a] = { x: (nodes[a].x + nodes[b].x) / 2, y: (nodes[a].y + nodes[b].y) / 2 };
      return false;
    });
  }
  // Pair the branches that run straight on
  const ends = new Map<number, Array<{ e: number; side: 0 | 1; dir: InkPoint }>>();
  live.forEach((e, i) => {
    const w = Math.max(2, depth(e.pts[0]) * 1.1);
    const v = Math.max(2, depth(e.pts[e.pts.length - 1]) * 1.1);
    const add = (node: number, side: 0 | 1, dir: InkPoint) => {
      const k = find(node);
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k)!.push({ e: i, side, dir });
    };
    add(e.a, 0, leaving(e.pts, w));
    add(e.b, 1, leaving([...e.pts].reverse(), v));
  });
  const mate = new Map<string, string>();
  for (const list of ends.values()) {
    const pairs: Array<{ s: number; i: number; j: number }> = [];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].e === list[j].e) continue;
        pairs.push({ s: -(list[i].dir.x * list[j].dir.x + list[i].dir.y * list[j].dir.y), i, j });
      }
    pairs.sort((p, q) => q.s - p.s);
    const taken = new Set<number>();
    for (const p of pairs) {
      if (taken.has(p.i) || taken.has(p.j) || (list.length > 2 && p.s < 0.72)) continue;
      taken.add(p.i).add(p.j);
      const a = `${list[p.i].e}:${list[p.i].side}`;
      const b = `${list[p.j].e}:${list[p.j].side}`;
      mate.set(a, b);
      mate.set(b, a);
    }
  }
  const done = new Set<number>();
  const out: InkPoint[][] = [];
  const follow = (start: number, side: 0 | 1) => {
    const line: InkPoint[] = [];
    let e = start;
    let s = side;
    for (;;) {
      done.add(e);
      const pts = s === 0 ? live[e].pts : [...live[e].pts].reverse();
      // Skip the bent pixels right at a joint, the smoothing pass bridges them
      const r = line.length ? depth(pts[0]) * 0.9 : 0;
      if (r) while (line.length > 2 && dist(line[line.length - 1], pts[0]) < r) line.pop();
      line.push(...pts.filter((p, k) => k === pts.length - 1 || !r || dist(p, pts[0]) >= r));
      const m = mate.get(`${e}:${s === 0 ? 1 : 0}`);
      if (!m) break;
      const [ne, ns] = m.split(':').map(Number);
      if (done.has(ne)) break;
      e = ne;
      s = ns as 0 | 1;
    }
    out.push(line);
  };
  live.forEach((_, i) => {
    if (!done.has(i) && !mate.has(`${i}:0`)) follow(i, 0);
    if (!done.has(i) && !mate.has(`${i}:1`)) follow(i, 1);
  });
  live.forEach((_, i) => {
    if (!done.has(i)) follow(i, 0);
  });
  return out;
}

/** Dots thin down to a pixel or two. Read them as one short press along the length of the blob. */
function dots(ink: Uint8Array, n: number, depth: Float32Array): { lines: InkPoint[][]; isDot: Uint8Array } {
  const seen = new Uint8Array(n * n);
  const isDot = new Uint8Array(n * n);
  const lines: InkPoint[][] = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start]) continue;
    const cells = [start];
    seen[start] = 1;
    let mx = 0;
    let my = 0;
    let thick = 0;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      const x = i % n;
      const y = (i - x) / n;
      mx += x;
      my += y;
      thick = Math.max(thick, depth[i]);
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + ox;
        const ny = y + oy;
        const j = ny * n + nx;
        if (nx < 0 || ny < 0 || nx >= n || ny >= n || !ink[j] || seen[j]) continue;
        seen[j] = 1;
        cells.push(j);
      }
    }
    // A stroke is long for its thickness, a dot is not
    if (cells.length > thick * thick * 14) continue;
    mx /= cells.length;
    my /= cells.length;
    let xx = 0;
    let xy = 0;
    let yy = 0;
    for (const i of cells) {
      const x = (i % n) - mx;
      const y = Math.floor(i / n) - my;
      xx += x * x;
      xy += x * y;
      yy += y * y;
    }
    const angle = Math.atan2(2 * xy, xx - yy) / 2;
    const ax = Math.cos(angle);
    const ay = Math.sin(angle);
    let half = 0;
    let side0 = 0;
    for (const i of cells) {
      const x = (i % n) - mx;
      const y = Math.floor(i / n) - my;
      half = Math.max(half, Math.abs(x * ax + y * ay));
      side0 = Math.max(side0, Math.abs(y * ax - x * ay));
    }
    // A small 口 or a hook is short too, but it is wider than its own ink is thick
    if (side0 > thick * 1.45 + 1 || half > thick * 2.6) continue;
    for (const i of cells) isDot[i] = 1;
    half = Math.max(half - thick * 0.55, thick * 0.5);
    const side = ay < 0 || (ay === 0 && ax < 0) ? -1 : 1;
    lines.push([-1, 0, 1].map((k) => ({ x: mx + ax * half * k * side, y: my + ay * half * k * side })));
  }
  return { lines, isDot };
}

// ------------------------------------------------------------------ strokes

/** Splits a line where it turns sharply. */
function splitCorners(points: InkPoint[], em: number): InkPoint[][] {
  const total = polylineLength(points);
  const count = Math.max(3, Math.round(total / (em * 0.03)) + 1);
  const p = resample(points, count);
  const reach = 3;
  const turn = p.map((c, i) => {
    if (i < 2 || i > p.length - 3) return 0;
    const a = p[Math.max(0, i - reach)];
    const b = p[Math.min(p.length - 1, i + reach)];
    const la = dist(a, c) || 1;
    const lb = dist(c, b) || 1;
    return Math.acos(Math.max(-1, Math.min(1, ((c.x - a.x) * (b.x - c.x) + (c.y - a.y) * (b.y - c.y)) / (la * lb))));
  });
  const cuts = [0];
  for (let i = 1; i < p.length - 1; i++) {
    if (turn[i] < 0.95 || i - cuts[cuts.length - 1] < 3 || p.length - 1 - i < 2) continue;
    let best = true;
    for (let k = -reach; k <= reach; k++) if (turn[i + k] > turn[i] || (turn[i + k] === turn[i] && k < 0)) best = false;
    if (best) cuts.push(i);
  }
  cuts.push(p.length - 1);
  return cuts.slice(1).map((c, i) => p.slice(cuts[i], c + 1));
}

/** Right or down, the way Chinese strokes run. Only a short flick may rise. */
function orient(points: InkPoint[]): InkPoint[] {
  const a = points[0];
  const b = points[points.length - 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const flat = Math.abs(dx) > Math.abs(dy) * 1.5;
  return (flat ? dx < 0 : dy < 0) ? [...points].reverse() : points;
}

/** Joins oriented pieces that meet in a corner a hand writes in one go: 横折, 竖折, 横撇. */
function joinTurns(pieces: InkPoint[][], em: number): InkPoint[][] {
  const out = pieces.map(orient);
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++)
      for (let j = 0; j < out.length && !changed; j++) {
        if (i === j) continue;
        const a = out[i];
        const b = out[j];
        if (dist(a[a.length - 1], b[0]) > em * 0.05) continue;
        const across = b[b.length - 1].x - b[0].x;
        const down = b[b.length - 1].y - b[0].y;
        const aAcross = a[a.length - 1].x - a[0].x;
        const aDown = a[a.length - 1].y - a[0].y;
        const flatA = Math.abs(aAcross) > Math.abs(aDown) * 1.2;
        const flatB = Math.abs(across) > Math.abs(down) * 1.2;
        if (flatA === flatB && polylineLength(b) > em * 0.16) continue;
        out[i] = [...a, ...b.slice(1)];
        out.splice(j, 1);
        changed = true;
      }
  }
  return out;
}

const box = (s: InkPoint[]) => ({
  x0: Math.min(...s.map((p) => p.x)),
  x1: Math.max(...s.map((p) => p.x)),
  y0: Math.min(...s.map((p) => p.y)),
  y1: Math.max(...s.map((p) => p.y)),
});

/** Writing order: cut the character into left/right or top/bottom parts first, then go down inside each part. */
export function orderStrokes(strokes: InkPoint[][]): InkPoint[][] {
  if (strokes.length < 2) return strokes;
  const cut = (lo: 'x0' | 'y0', hi: 'x1' | 'y1', slack: number) => {
    const list = strokes.map((s) => ({ s, b: box(s) })).sort((p, q) => p.b[lo] + p.b[hi] - q.b[lo] - q.b[hi]);
    let reach = -Infinity;
    for (let i = 0; i < list.length - 1; i++) {
      reach = Math.max(reach, list[i].b[hi]);
      const rest = Math.min(...list.slice(i + 1).map((q) => q.b[lo]));
      if (rest > reach - slack) return [list.slice(0, i + 1).map((q) => q.s), list.slice(i + 1).map((q) => q.s)];
    }
    return null;
  };
  const parts = cut('x0', 'x1', 0.015) ?? cut('y0', 'y1', 0.03);
  if (parts) return [...orderStrokes(parts[0]), ...orderStrokes(parts[1])];
  const key = (s: InkPoint[]) => {
    const b = box(s);
    const flat = b.x1 - b.x0 > (b.y1 - b.y0) * 1.5;
    return (b.y0 + (flat ? 0 : 0.1 * (b.y1 - b.y0))) * 1 + s[0].x * 0.45;
  };
  const out = [...strokes].sort((p, q) => key(p) - key(q));
  // Where two strokes really cross, the flat one comes first: 十, 木, 丰
  for (const s of [...out]) {
    const v = box(s);
    if (v.y1 - v.y0 < (v.x1 - v.x0) * 1.5) continue;
    const vx = (v.x0 + v.x1) / 2;
    let last = -1;
    out.forEach((f, i) => {
      const b = box(f);
      const fy = (b.y0 + b.y1) / 2;
      const crosses = b.x0 < vx - 0.05 && b.x1 > vx + 0.05 && v.y0 < fy - 0.05 && v.y1 > fy + 0.05;
      if (f !== s && crosses && b.x1 - b.x0 > (b.y1 - b.y0) * 1.5) last = i;
    });
    const at = out.indexOf(s);
    if (last > at) {
      out.splice(last + 1, 0, s);
      out.splice(at, 1);
    }
  }
  return out;
}

/**
 * @param ink one byte per pixel, 1 inside the glyph
 * @param n bitmap side
 * @param em font size the glyph was drawn at, in pixels
 */
export function traceGlyphStrokes(ink: Uint8Array, n: number, em: number, latin = false): TracedGlyph {
  const depthMap = inkDepth(ink, n);
  const depth = (p: InkPoint) => depthMap[Math.min(n * n - 1, Math.max(0, Math.round(p.y) * n + Math.round(p.x)))];
  const dot = dots(ink, n, depthMap);
  const { nodes, edges } = skeletonGraph(thin(ink.map((v, i) => (dot.isDot[i] ? 0 : v)), n), n);
  const lines = chains(nodes, edges, depth);
  let pieces: InkPoint[][] = dot.lines;
  for (const line of lines) {
    const len = polylineLength(line);
    if (latin) {
      const s = resample(line, Math.max(3, Math.round(len / (em * 0.03))));
      const a = s[0];
      const b = s[s.length - 1];
      pieces.push(b.y < a.y - em * 0.1 || (Math.abs(b.y - a.y) <= em * 0.1 && b.x < a.x) ? s.reverse() : s);
    } else pieces.push(...joinTurns(splitCorners(line, em), em));
  }
  pieces = pieces.filter((s) => polylineLength(s) > em * 0.035);
  const norm = pieces.map((s) =>
    s.map((p) => ({ x: (p.x + 0.5 - n / 2) / em, y: (p.y + 0.5 - n / 2) / em, r: Math.max(0.6, depth(p) - 0.5) / em }))
  );
  const strokes = latin ? norm.sort((a, b) => box(a).x0 - box(b).x0) : orderStrokes(norm);
  return { strokes, length: strokes.reduce((sum, s) => sum + polylineLength(s), 0) };
}

// ------------------------------------------------------------------ the hand

/** Spreads the time for one character over its strokes. Between two of them the finger is in the air. */
export function handwriteGlyph(glyph: TracedGlyph): HandStroke[] {
  const strokes: HandStroke[] = glyph.strokes.map((raw) => {
    const count = Math.max(3, Math.min(40, Math.round(polylineLength(raw) / 0.028) + 2));
    const points = smooth(resample(raw, count), 1);
    return { points, length: polylineLength(points), from: 0, to: 0 };
  });
  const pause = strokes.map((s, i) => {
    if (i === 0) return 0;
    const before = strokes[i - 1].points;
    return 0.16 + dist(before[before.length - 1], s.points[0]) * 0.35;
  });
  const total = strokes.reduce((sum, s, i) => sum + pause[i] + 0.1 + s.length, 0) || 1;
  let t = 0;
  strokes.forEach((s, i) => {
    s.from = (t + pause[i]) / total;
    t += pause[i] + 0.1 + s.length;
    s.to = t / total;
  });
  return strokes;
}

/** How far along a character's writing time the finger is after the share `f` of a stroke: slow into it, then quick. */
export function strokeMoment(s: HandStroke, f: number): number {
  return s.from + (s.to - s.from) * (f * 0.55 + f * f * (3 - 2 * f) * 0.45);
}

/** The letterform itself, with the moment every part of it is written. */
export interface GlyphField {
  /** Side in pixels, and in em */
  n: number;
  span: number;
  /** Two bytes per pixel: how deep inside the ink (128 at its edge), and when it is written (0..255 of the writing time) */
  data: Uint8Array;
}

/** Distance in em over which the first byte runs from 0 to 255 */
const FIELD_REACH = 0.07;
/** Half the thickness of an even hand. A font is drawn one character at a time, and some came out much heavier. */
const EVEN_HALF = 0.034;

export function glyphField(ink: Uint8Array, n: number, em: number, strokes: readonly HandStroke[]): GlyphField {
  const inside = inkDepth(ink, n);
  const outside = inkDepth(ink.map((v) => 1 - v), n, 1e3);
  const raw = new Float32Array(n * n);
  let area = 0;
  for (let i = 0; i < raw.length; i++) {
    raw[i] = ink[i] ? inside[i] - 0.5 : 0.5 - outside[i];
    area += ink[i];
  }
  const written = strokes.reduce((sum, s) => sum + s.length, 0) * em;
  const half = written > 0 ? area / written / 2 / em : EVEN_HALF;
  const even = Math.max(-0.014, Math.min(0.01, (EVEN_HALF - half) * 0.75));

  // Pieces of the path, each with the moment the finger reaches it
  const path: number[] = [];
  for (const s of strokes) {
    let run = 0;
    s.points.forEach((p, k) => {
      if (k > 0) run += dist(s.points[k - 1], p);
      path.push(p.x * em + n / 2 - 0.5, p.y * em + n / 2 - 0.5, (p.r ?? 0) * em * 1.1 + 0.5, strokeMoment(s, s.length > 0 ? run / s.length : 0));
    });
  }
  const moment = (x: number, y: number): number => {
    let near = Infinity;
    let when = 0;
    for (let q = 0; q < path.length; q += 4) {
      const dx = path[q] - x;
      const dy = path[q + 1] - y;
      const away = Math.max(0, Math.sqrt(dx * dx + dy * dy) - path[q + 2]);
      // Where two strokes cross, the first one has already cleared the glass
      if (away > near || (away === near && path[q + 3] >= when)) continue;
      near = away;
      when = path[q + 3];
    }
    return when;
  };
  // Two pixels of a hand's path are one moment
  const cells = Math.ceil(n / 2);
  const moments = new Float32Array(cells * cells).fill(-1);
  const data = new Uint8Array(n * n * 2);
  const at = (x: number, y: number) => raw[Math.max(0, Math.min(n - 1, y)) * n + Math.max(0, Math.min(n - 1, x))];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (raw[i] < -em * FIELD_REACH) continue;
      // The bitmap has steps, the outline has none
      const d =
        (at(x, y) * 4 + (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) * 2 +
          at(x - 1, y - 1) + at(x + 1, y - 1) + at(x - 1, y + 1) + at(x + 1, y + 1)) / 16;
      const k = 0.5 + (d / em + even) / FIELD_REACH;
      if (k <= 0) continue;
      const cell = (y >> 1) * cells + (x >> 1);
      if (moments[cell] < 0) moments[cell] = moment((x | 1) - 0.5, (y | 1) - 0.5);
      data[i * 2] = Math.round(Math.min(1, k) * 255);
      data[i * 2 + 1] = Math.round(moments[cell] * 255);
    }
  }
  return { n, span: n / em, data };
}
