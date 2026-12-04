// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

/**
 * Sprint 3 (T3.2) Pure-TypeScript ISO BMFF / MP4 Duration Back-Filler (100% Clean-Room):
 *
 * MediaRecorder fragmented MP4 outputs often leave `moov/mvhd`, `trak/tkhd`, `mdia/mdhd`,
 * and `mvex/mehd` durations as `0` or `0xFFFFFFFF`, breaking timeline scrubbing in players.
 * This pure binary parser walks the MP4 box hierarchy safely (supporting 32-bit & 64-bit
 * sizes and both v0 32-bit & v1 64-bit FullBox headers) and patches accurate durations
 * in-place without spawning any external binary.
 */

export interface Mp4DurationInspectResult {
  hasMoov: boolean;
  mvhdTimescale: number | null;
  mvhdDurationTicks: number | null;
  mvhdDurationSec: number | null;
  trackCount: number;
  tkhdDurations: number[];
  mdhdDurations: number[];
}

export interface Mp4DurationPatchResult {
  bytes: Uint8Array;
  patchedBoxes: string[];
  mvhdDurationSec: number | null;
  changed: boolean;
}

const CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'mvex']);

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function readUint64AsNumber(view: DataView, offset: number): number {
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  return hi * 0x100000000 + lo;
}

function writeUint64FromNumber(view: DataView, offset: number, val: number): void {
  const safe = Math.max(0, Math.floor(val));
  const hi = Math.floor(safe / 0x100000000);
  const lo = safe >>> 0;
  view.setUint32(offset, hi >>> 0, false);
  view.setUint32(offset + 4, lo, false);
}

interface ParsedBox {
  type: string;
  start: number;
  headerSize: number;
  end: number;
}

function iterateBoxes(view: DataView, start: number, end: number): ParsedBox[] {
  const boxes: ParsedBox[] = [];
  let cursor = start;
  while (cursor + 8 <= end) {
    const size32 = view.getUint32(cursor, false);
    const type = readFourCC(view, cursor + 4);
    let headerSize = 8;
    let boxSize = size32;

    if (size32 === 1) {
      if (cursor + 16 > end) break;
      headerSize = 16;
      boxSize = readUint64AsNumber(view, cursor + 8);
    } else if (size32 === 0) {
      boxSize = end - cursor;
    }

    if (boxSize < headerSize || cursor + boxSize > end) {
      break;
    }

    boxes.push({
      type,
      start: cursor,
      headerSize,
      end: cursor + boxSize,
    });
    cursor += boxSize;
  }
  return boxes;
}

/**
 * Inspects MP4/ISO BMFF duration metadata across `moov/mvhd`, `trak/tkhd`, and `mdia/mdhd`.
 */
export function inspectMp4Duration(input: Uint8Array): Mp4DurationInspectResult {
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const result: Mp4DurationInspectResult = {
    hasMoov: false,
    mvhdTimescale: null,
    mvhdDurationTicks: null,
    mvhdDurationSec: null,
    trackCount: 0,
    tkhdDurations: [],
    mdhdDurations: [],
  };

  const walk = (start: number, end: number) => {
    for (const box of iterateBoxes(view, start, end)) {
      const payload = box.start + box.headerSize;
      if (box.type === 'moov') {
        result.hasMoov = true;
        walk(payload, box.end);
      } else if (box.type === 'trak') {
        result.trackCount += 1;
        walk(payload, box.end);
      } else if (CONTAINER_BOXES.has(box.type)) {
        walk(payload, box.end);
      } else if (box.type === 'mvhd' && payload + 20 <= box.end) {
        const version = view.getUint8(payload);
        if (version === 0 && payload + 20 <= box.end) {
          const ts = view.getUint32(payload + 12, false);
          const dur = view.getUint32(payload + 16, false);
          result.mvhdTimescale = ts;
          result.mvhdDurationTicks = dur;
          result.mvhdDurationSec = ts > 0 ? dur / ts : null;
        } else if (version === 1 && payload + 32 <= box.end) {
          const ts = view.getUint32(payload + 20, false);
          const dur = readUint64AsNumber(view, payload + 24);
          result.mvhdTimescale = ts;
          result.mvhdDurationTicks = dur;
          result.mvhdDurationSec = ts > 0 ? dur / ts : null;
        }
      } else if (box.type === 'tkhd' && payload + 24 <= box.end) {
        const version = view.getUint8(payload);
        if (version === 0 && payload + 24 <= box.end) {
          result.tkhdDurations.push(view.getUint32(payload + 20, false));
        } else if (version === 1 && payload + 36 <= box.end) {
          result.tkhdDurations.push(readUint64AsNumber(view, payload + 28));
        }
      } else if (box.type === 'mdhd' && payload + 20 <= box.end) {
        const version = view.getUint8(payload);
        if (version === 0 && payload + 20 <= box.end) {
          result.mdhdDurations.push(view.getUint32(payload + 16, false));
        } else if (version === 1 && payload + 32 <= box.end) {
          result.mdhdDurations.push(readUint64AsNumber(view, payload + 24));
        }
      }
    }
  };

  walk(0, input.byteLength);
  return result;
}

/**
 * Patches accurate duration (in seconds) into `moov/mvhd`, every `trak/tkhd`,
 * every `trak/mdia/mdhd`, and `moov/mvex/mehd` so MediaRecorder MP4 files are 100% seekable.
 */
export function patchMp4Duration(input: Uint8Array, durationSec: number): Mp4DurationPatchResult {
  const safeDurationSec = Math.max(0.05, Number.isFinite(durationSec) ? durationSec : 0.05);
  const out = new Uint8Array(input.byteLength);
  out.set(input);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  const patchedBoxes: string[] = [];
  let moovTimescale = 1000;
  let finalMvhdDurationSec: number | null = null;

  // Pass 1: find movie timescale from moov/mvhd first so tkhd uses the exact movie timescale
  const preInfo = inspectMp4Duration(out);
  if (preInfo.mvhdTimescale && preInfo.mvhdTimescale > 0) {
    moovTimescale = preInfo.mvhdTimescale;
  }

  const walkAndPatch = (start: number, end: number) => {
    for (const box of iterateBoxes(view, start, end)) {
      const payload = box.start + box.headerSize;

      if (CONTAINER_BOXES.has(box.type)) {
        walkAndPatch(payload, box.end);
        continue;
      }

      if (box.type === 'mvhd' && payload + 20 <= box.end) {
        const version = view.getUint8(payload);
        if (version === 0 && payload + 20 <= box.end) {
          let ts = view.getUint32(payload + 12, false);
          if (ts === 0) {
            ts = 1000;
            view.setUint32(payload + 12, ts, false);
          }
          moovTimescale = ts;
          const ticks = Math.min(0xfffffffe, Math.max(1, Math.round(safeDurationSec * ts)));
          view.setUint32(payload + 16, ticks, false);
          finalMvhdDurationSec = ticks / ts;
          patchedBoxes.push('mvhd');
        } else if (version === 1 && payload + 32 <= box.end) {
          let ts = view.getUint32(payload + 20, false);
          if (ts === 0) {
            ts = 1000;
            view.setUint32(payload + 20, ts, false);
          }
          moovTimescale = ts;
          const ticks = Math.max(1, Math.round(safeDurationSec * ts));
          writeUint64FromNumber(view, payload + 24, ticks);
          finalMvhdDurationSec = ticks / ts;
          patchedBoxes.push('mvhd');
        }
      } else if (box.type === 'tkhd' && payload + 24 <= box.end) {
        const version = view.getUint8(payload);
        const ticks = Math.max(1, Math.round(safeDurationSec * moovTimescale));
        if (version === 0 && payload + 24 <= box.end) {
          view.setUint32(payload + 20, Math.min(0xfffffffe, ticks), false);
          patchedBoxes.push('tkhd');
        } else if (version === 1 && payload + 36 <= box.end) {
          writeUint64FromNumber(view, payload + 28, ticks);
          patchedBoxes.push('tkhd');
        }
      } else if (box.type === 'mdhd' && payload + 20 <= box.end) {
        const version = view.getUint8(payload);
        if (version === 0 && payload + 20 <= box.end) {
          let ts = view.getUint32(payload + 12, false);
          if (ts === 0) {
            ts = 90000;
            view.setUint32(payload + 12, ts, false);
          }
          const ticks = Math.min(0xfffffffe, Math.max(1, Math.round(safeDurationSec * ts)));
          view.setUint32(payload + 16, ticks, false);
          patchedBoxes.push('mdhd');
        } else if (version === 1 && payload + 32 <= box.end) {
          let ts = view.getUint32(payload + 20, false);
          if (ts === 0) {
            ts = 90000;
            view.setUint32(payload + 20, ts, false);
          }
          const ticks = Math.max(1, Math.round(safeDurationSec * ts));
          writeUint64FromNumber(view, payload + 24, ticks);
          patchedBoxes.push('mdhd');
        }
      } else if (box.type === 'mehd' && payload + 8 <= box.end) {
        const version = view.getUint8(payload);
        const ticks = Math.max(1, Math.round(safeDurationSec * moovTimescale));
        if (version === 0 && payload + 8 <= box.end) {
          view.setUint32(payload + 4, Math.min(0xfffffffe, ticks), false);
          patchedBoxes.push('mehd');
        } else if (version === 1 && payload + 12 <= box.end) {
          writeUint64FromNumber(view, payload + 4, ticks);
          patchedBoxes.push('mehd');
        }
      }
    }
  };

  walkAndPatch(0, out.byteLength);

  return {
    bytes: out,
    patchedBoxes,
    mvhdDurationSec: finalMvhdDurationSec,
    changed: patchedBoxes.length > 0,
  };
}
