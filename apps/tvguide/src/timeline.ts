// The guide's time model, without the DOM: the cells of a channel's row, and how focus moves through them.
// Times are seconds since 1970.

import type { Programme } from '@tvguide/tuner';

export const HALF_HOUR = 1800;
export const SPAN = 2 * 3600; // the width of the visible window
export const STEP = 3600; // how far Left/Right scroll when a row has nothing further
export const AHEAD = 72 * 3600; // as far as the guide data reaches
const MIN_VISIBLE = 10 * 60; // a focused cell shows at least this much of itself, or the window moves to it

export interface Cell {
  start: number;
  end: number;
  p: Programme | null; // null: a gap with no programme information
}

export const floorHalfHour = (t: number) => t - (((t % HALF_HOUR) + HALF_HOUR) % HALF_HOUR);

/** The cells of a row from `from` to `to`: its programmes, with every gap between them filled, so a row is never empty.
 *  Cells never overlap: a programme that starts before the previous one ends (an overrun, or schedule and now/next
 *  disagreeing) starts where the previous one ends. The first cell may start before `from`. */
export function rowCells(list: Programme[], from: number, to: number): Cell[] {
  const out: Cell[] = [];
  let t = from;
  for (const p of list) {
    if (p.end <= t || p.start >= to) continue;
    if (p.start > t) out.push({ start: t, end: p.start, p: null });
    out.push({ start: out.length ? Math.max(p.start, t) : p.start, end: p.end, p });
    t = p.end;
  }
  if (t < to) out.push({ start: t, end: to, p: null });
  return out;
}

/** The cell covering time t (the first one after t if none covers it, the last one if t is past them all). */
export function indexAt(cells: Cell[], t: number): number {
  for (let i = 0; i < cells.length; i++) if (cells[i].end > t) return i;
  return cells.length - 1;
}

export interface View {
  ws: number; // window start
  anchor: number; // the time focus follows between rows
}

/** Bounds of the window start, for the current time. */
export function windowBounds(nowS: number) {
  const min = floorHalfHour(nowS);
  return { min, max: min + AHEAD - SPAN };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Left (-1) or Right (+1) within a row: the previous or next cell, scrolling the window to show it. */
export function moveHorizontal(cells: Cell[], view: View, dir: 1 | -1, nowS: number): View {
  const b = windowBounds(nowS);
  const i = indexAt(cells, view.anchor);
  const target = cells[i + dir];
  if (!target) {
    const ws = clamp(view.ws + dir * STEP, b.min, b.max);
    return { ws, anchor: clamp(view.anchor, ws, ws + SPAN - 1) };
  }
  let ws = view.ws;
  const visible = Math.min(target.end, ws + SPAN) - Math.max(target.start, ws);
  if (visible < Math.min(MIN_VISIBLE, target.end - target.start)) ws = clamp(floorHalfHour(target.start), b.min, b.max);
  return { ws, anchor: Math.max(target.start, ws) };
}

/** Shift the window (and the anchor with it) by `by` seconds. */
export function shift(view: View, by: number, nowS: number): View {
  const b = windowBounds(nowS);
  const ws = clamp(view.ws + by, b.min, b.max);
  return { ws, anchor: clamp(view.anchor + (ws - view.ws), ws, ws + SPAN - 1) };
}

/** Back to the present. */
export function atNow(nowS: number): View {
  return { ws: windowBounds(nowS).min, anchor: nowS };
}
