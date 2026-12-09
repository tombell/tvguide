// The guide's time model, without the DOM: the cells of a channel's row, and how focus moves through them.
// Times are seconds since 1970.

import type { Programme } from "@tvguide/tuner";

export const HALF_HOUR = 1800;
export const SPAN = 2 * 3600; // the width of the visible window
export const STEP = 3600; // how far Left/Right scroll through a cell longer than the window shows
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
export function rowCells(list: Array<Programme>, from: number, to: number): Array<Cell> {
  const out: Array<Cell> = [];
  let t = from;
  for (const p of list) {
    if (p.end <= t || p.start >= to) {
      continue;
    }
    if (p.start > t) {
      out.push({ start: t, end: p.start, p: null });
    }
    out.push({ start: out.length ? Math.max(p.start, t) : p.start, end: p.end, p });
    t = p.end;
  }
  if (t < to) {
    out.push({ start: t, end: to, p: null });
  }
  return out;
}

/** The cell covering time t (the first one after t if none covers it, the last one if t is past them all). */
export function indexAt(cells: Array<Cell>, t: number): number {
  for (let i = 0; i < cells.length; i++) {
    if (cells[i].end > t) {
      return i;
    }
  }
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

/** Left (-1) or Right (+1) within a row. While the focused cell runs past that edge of the window, the window scrolls
 *  by STEP and focus stays, so a long programme or gap never jumps the window past what other rows show. Otherwise
 *  focus moves to the previous or next cell, and the window moves only as far as it takes to show it. */
export function moveHorizontal(cells: Array<Cell>, view: View, dir: 1 | -1, nowS: number): View {
  const b = windowBounds(nowS);
  const i = indexAt(cells, view.anchor);
  const cur = cells[i];
  const target = cells[i + dir];
  const runsOn = dir === 1 ? !cur || cur.end > view.ws + SPAN : !cur || cur.start < view.ws;
  if (!target || runsOn) {
    const ws = clamp(view.ws + dir * STEP, b.min, b.max);
    // the anchor stays in the focused cell, and in view
    const lo = Math.max(ws, cur ? cur.start : ws);
    const hi = Math.min(ws + SPAN, cur ? cur.end : ws + SPAN) - 1;
    if (ws !== view.ws || !target) {
      return { ws, anchor: clamp(view.anchor, lo, Math.max(lo, hi)) };
    }
  }
  const shows = (ws: number) =>
    Math.min(target.end, ws + SPAN) - Math.max(target.start, ws) >=
    Math.min(MIN_VISIBLE, target.end - target.start);
  let ws = view.ws;
  if (!shows(ws)) {
    // one step if that's enough, else straight to the cell
    const step = clamp(ws + dir * STEP, b.min, b.max);
    ws = shows(step) ? step : clamp(floorHalfHour(target.start), b.min, b.max);
  }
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
