import type { Programme } from "@tvguide/tuner";

export const HALF_HOUR = 1800;
export const SPAN = 2 * 3600;
export const STEP = 3600;
export const AHEAD = 7 * 24 * 3600;
const MIN_VISIBLE = 10 * 60;

export interface Cell {
  start: number;
  end: number;
  p: Programme | null;
}

export const floorHalfHour = (t: number) => t - (((t % HALF_HOUR) + HALF_HOUR) % HALF_HOUR);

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

export function indexAt(cells: Array<Cell>, t: number): number {
  for (let i = 0; i < cells.length; i++) {
    if (cells[i].end > t) {
      return i;
    }
  }
  return cells.length - 1;
}

export interface View {
  ws: number;
  anchor: number;
}

export function windowBounds(nowS: number, span = SPAN) {
  const min = floorHalfHour(nowS);
  return { min, max: min + AHEAD - span };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function moveHorizontal(
  cells: Array<Cell>,
  view: View,
  dir: 1 | -1,
  nowS: number,
  span = SPAN,
): View {
  const b = windowBounds(nowS, span);
  const i = indexAt(cells, view.anchor);
  const cur = cells[i];
  const target = cells[i + dir];
  const runsOn = dir === 1 ? !cur || cur.end > view.ws + span : !cur || cur.start < view.ws;
  if (!target || runsOn) {
    const ws = clamp(view.ws + dir * STEP, b.min, b.max);
    const lo = Math.max(ws, cur ? cur.start : ws);
    const hi = Math.min(ws + span, cur ? cur.end : ws + span) - 1;
    if (ws !== view.ws || !target) {
      return { ws, anchor: clamp(view.anchor, lo, Math.max(lo, hi)) };
    }
  }
  const shows = (ws: number) =>
    Math.min(target.end, ws + span) - Math.max(target.start, ws) >=
    Math.min(MIN_VISIBLE, target.end - target.start);
  let ws = view.ws;
  if (!shows(ws)) {
    const step = clamp(ws + dir * STEP, b.min, b.max);
    ws = shows(step) ? step : clamp(floorHalfHour(target.start), b.min, b.max);
  }
  return { ws, anchor: Math.max(target.start, ws) };
}

export function atNow(nowS: number): View {
  return { ws: windowBounds(nowS).min, anchor: nowS };
}

/** Keeps the focused time on screen after the window's length changes. */
export function fitWindow(view: View, nowS: number, span: number): View {
  const b = windowBounds(nowS, span);
  const ws = clamp(
    view.anchor >= view.ws + span ? floorHalfHour(view.anchor) : view.ws,
    b.min,
    b.max,
  );
  return { ws, anchor: clamp(view.anchor, ws, ws + span - 1) };
}
