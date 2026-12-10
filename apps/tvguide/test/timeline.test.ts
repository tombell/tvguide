import assert from "node:assert/strict";
import { test } from "node:test";

import type { Programme } from "@tvguide/tuner";

import {
  fitWindow,
  indexAt,
  moveHorizontal,
  rowCells,
  SPAN,
  windowBounds,
} from "../src/timeline.ts";

const H = 3600;
const NOW = 1_800_000_000 + 600;
const WS = NOW - 600;
const p = (start: number, end: number, title = "x"): Programme => ({
  start,
  end,
  title,
  desc: "",
  genre: "",
});

void test("a row’s gaps are filled so every moment has a cell", () => {
  const cells = rowCells([p(WS - H, WS + H, "A"), p(WS + 2 * H, WS + 3 * H, "B")], WS, WS + 4 * H);
  assert.deepEqual(
    cells.map((c) => [c.start - WS, c.end - WS, c.p ? c.p.title : null]),
    [
      [-H, H, "A"],
      [H, 2 * H, null],
      [2 * H, 3 * H, "B"],
      [3 * H, 4 * H, null],
    ],
  );
  assert.deepEqual(
    rowCells([], WS, WS + H).map((c) => c.p),
    [null],
  );
});

void test("Right scrolls through a programme longer than the window before moving on, and Left comes back the same way", () => {
  const cells = rowCells(
    [p(WS, WS + H), p(WS + H, WS + 4 * H, "long"), p(WS + 4 * H, WS + 5 * H, "after")],
    WS,
    WS + 72 * H,
  );
  const title = (v: { anchor: number }) => cells[indexAt(cells, v.anchor)].p?.title;
  let v = { ws: WS, anchor: NOW };
  v = moveHorizontal(cells, v, 1, NOW);
  assert.deepEqual([title(v), v.ws], ["long", WS]);
  v = moveHorizontal(cells, v, 1, NOW);
  assert.deepEqual([title(v), v.ws], ["long", WS + H]);
  v = moveHorizontal(cells, v, 1, NOW);
  assert.deepEqual([title(v), v.ws], ["long", WS + 2 * H]);
  v = moveHorizontal(cells, v, 1, NOW);
  assert.deepEqual([title(v), v.ws], ["after", WS + 3 * H]);
  v = moveHorizontal(cells, v, -1, NOW);
  assert.deepEqual([title(v), v.ws], ["long", WS + 3 * H]);
  v = moveHorizontal(cells, v, -1, NOW);
  assert.deepEqual([title(v), v.ws], ["long", WS + 2 * H]);
});

void test("a channel off air overnight never makes Right skip hours that other channels show", () => {
  const cells = rowCells(
    [p(WS, WS + H, "late"), p(WS + 16 * H, WS + 17 * H, "afternoon")],
    WS,
    WS + 72 * H,
  );
  let v = { ws: WS, anchor: NOW };
  let seen = "";
  for (let i = 0; i < 40 && seen !== "afternoon"; i++) {
    const next = moveHorizontal(cells, v, 1, NOW);
    assert.ok(next.ws - v.ws <= SPAN, `jumped ${(next.ws - v.ws) / H} h at once`);
    v = next;
    seen = cells[indexAt(cells, v.anchor)].p?.title || "";
  }
  assert.equal(seen, "afternoon");
});

void test("the window never goes before the current half hour or past the guide data", () => {
  const cells = rowCells([p(WS - H, WS + H)], WS, WS + 72 * H);
  const v = moveHorizontal(cells, { ws: WS, anchor: NOW }, -1, NOW);
  assert.equal(v.ws, WS);
  const long = rowCells([p(WS - H, WS + 30 * 24 * H)], WS, WS + 30 * 24 * H);
  let far = { ws: WS, anchor: NOW };
  for (let i = 0; i < 1000; i++) {
    far = moveHorizontal(long, far, 1, NOW);
  }
  assert.equal(far.ws, windowBounds(NOW).max);
  assert.ok(far.anchor >= far.ws && far.anchor < far.ws + SPAN);
});

void test("overlapping programmes (an overrun) become consecutive cells, and Right steps through each", () => {
  const list = [
    p(WS, WS + 1800, "A"),
    p(WS + 300, WS + 2100, "A overrunning"),
    p(WS + 1800, WS + H, "B"),
  ];
  const cells = rowCells(list, WS, WS + 72 * H);
  assert.deepEqual(
    cells.slice(0, 3).map((c) => [c.start - WS, c.end - WS]),
    [
      [0, 1800],
      [1800, 2100],
      [2100, H],
    ],
  );
  let v = { ws: WS, anchor: WS };
  const seen = [];
  for (let i = 0; i < 3; i++) {
    seen.push(cells[indexAt(cells, v.anchor)].p?.title);
    v = moveHorizontal(cells, v, 1, NOW);
  }
  assert.deepEqual(seen, ["A", "A overrunning", "B"]);
});

void test("a programme starting at the very end of the window brings the window to it", () => {
  const cells = rowCells(
    [p(WS, WS + SPAN - 25), p(WS + SPAN - 25, WS + SPAN + H, "next")],
    WS,
    WS + 72 * H,
  );
  const v = moveHorizontal(cells, { ws: WS, anchor: NOW }, 1, NOW);
  assert.equal(cells[indexAt(cells, v.anchor)].p?.title, "next");
  assert.ok(v.ws > WS);
});

void test("a 3-hour window scrolls only when the focused programme runs past its edge", () => {
  const cells = rowCells(
    [p(WS, WS + 2 * H, "film"), p(WS + 2 * H, WS + 4 * H, "next")],
    WS,
    WS + 72 * H,
  );
  const v = moveHorizontal(cells, { ws: WS, anchor: NOW }, 1, NOW, 3 * H);
  assert.deepEqual([cells[indexAt(cells, v.anchor)].p?.title, v.ws], ["next", WS]);
});

void test("shortening the window keeps the focused time on screen", () => {
  const v = fitWindow({ ws: WS, anchor: WS + 2.5 * H }, NOW, 1.5 * H);
  assert.ok(v.anchor >= v.ws && v.anchor < v.ws + 1.5 * H);
  assert.equal(v.anchor, WS + 2.5 * H);
  assert.deepEqual(fitWindow({ ws: WS, anchor: NOW }, NOW, 1.5 * H), { ws: WS, anchor: NOW });
});
