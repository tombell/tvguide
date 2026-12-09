import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexAt, moveHorizontal, rowCells, shift, SPAN, windowBounds } from '../src/timeline.ts';
import type { Programme } from '@tvguide/tuner';

const H = 3600;
const NOW = 1_800_000_000 + 600; // 10 minutes past a half hour
const WS = NOW - 600;
const p = (start: number, end: number, title = 'x'): Programme => ({ start, end, title, desc: '', genre: '' });

test('a row’s gaps are filled so every moment has a cell', () => {
  const cells = rowCells([p(WS - H, WS + H, 'A'), p(WS + 2 * H, WS + 3 * H, 'B')], WS, WS + 4 * H);
  assert.deepEqual(
    cells.map(c => [c.start - WS, c.end - WS, c.p ? c.p.title : null]),
    [[-H, H, 'A'], [H, 2 * H, null], [2 * H, 3 * H, 'B'], [3 * H, 4 * H, null]]
  );
  assert.deepEqual(rowCells([], WS, WS + H).map(c => c.p), [null]);
});

test('Right onto a programme past the window scrolls the window to it', () => {
  const cells = rowCells([p(WS, WS + H), p(WS + H, WS + 3 * H, 'long'), p(WS + 3 * H, WS + 4 * H, 'after')], WS, WS + 72 * H);
  let v = { ws: WS, anchor: NOW };
  v = moveHorizontal(cells, v, 1, NOW);
  assert.deepEqual(v, { ws: WS, anchor: WS + H }); // 'long' starts inside the window: no scroll
  v = moveHorizontal(cells, v, 1, NOW);
  assert.equal(cells[indexAt(cells, v.anchor)].p?.title, 'after');
  assert.equal(v.ws, WS + 3 * H);
  v = moveHorizontal(cells, v, -1, NOW);
  assert.equal(cells[indexAt(cells, v.anchor)].p?.title, 'long');
});

test('the window never goes before the current half hour or past the guide data', () => {
  const cells = rowCells([p(WS - H, WS + H)], WS, WS + 72 * H);
  const v = moveHorizontal(cells, { ws: WS, anchor: NOW }, -1, NOW);
  assert.equal(v.ws, WS);
  const far = shift({ ws: WS, anchor: NOW }, 100 * H, NOW);
  assert.equal(far.ws, windowBounds(NOW).max);
  assert.ok(far.anchor >= far.ws && far.anchor < far.ws + SPAN);
});

test('overlapping programmes (an overrun) become consecutive cells, and Right steps through each', () => {
  const list = [p(WS, WS + 1800, 'A'), p(WS + 300, WS + 2100, 'A overrunning'), p(WS + 1800, WS + H, 'B')];
  const cells = rowCells(list, WS, WS + 72 * H);
  assert.deepEqual(cells.slice(0, 3).map(c => [c.start - WS, c.end - WS]), [[0, 1800], [1800, 2100], [2100, H]]);
  let v = { ws: WS, anchor: WS };
  const seen = [];
  for (let i = 0; i < 3; i++) {
    seen.push(cells[indexAt(cells, v.anchor)].p?.title);
    v = moveHorizontal(cells, v, 1, NOW);
  }
  assert.deepEqual(seen, ['A', 'A overrunning', 'B']);
});

test('a programme starting at the very end of the window brings the window to it', () => {
  const cells = rowCells([p(WS, WS + SPAN - 25), p(WS + SPAN - 25, WS + SPAN + H, 'next')], WS, WS + 72 * H);
  const v = moveHorizontal(cells, { ws: WS, anchor: NOW }, 1, NOW);
  assert.equal(cells[indexAt(cells, v.anchor)].p?.title, 'next');
  assert.ok(v.ws > WS);
});
