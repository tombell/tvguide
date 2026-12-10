import assert from "node:assert/strict";
import { test } from "node:test";

import { clock, fitWords, timeRange } from "../src/format.ts";

const chars = (s: string) => s.length * 10; // 10px a character

void test("a title too wide for its cell keeps whole words only, or nothing", () => {
  assert.equal(fitWords("Bargain Hunt", 120, chars), "Bargain Hunt");
  assert.equal(fitWords("Homes Under the Hammer", 110, chars), "Homes…");
  assert.equal(fitWords("Homes Under the Hammer", 150, chars), "Homes Under…");
  assert.equal(fitWords("Escape to the Country", 60, chars), "", "not even Escape fits");
  assert.equal(fitWords("Minder", 50, chars), "", "a single word is all or nothing");
  assert.equal(
    fitWords("Pointless: Celebrities", 120, chars),
    "Pointless…",
    "no dangling punctuation",
  );
});

const at = (h: number, m: number) => new Date(2026, 11, 10, h, m).getTime() / 1000;

void test("the 12-hour clock writes midnight and noon as 12, and a range names am or pm once when it can", () => {
  assert.equal(clock(at(0, 5), true), "12:05am");
  assert.equal(clock(at(12, 0), true), "12:00pm");
  assert.equal(clock(at(21, 0)), "21:00");
  assert.equal(timeRange(at(21, 0), at(22, 30), true), "9:00–10:30pm");
  assert.equal(timeRange(at(11, 30), at(12, 30), true), "11:30am–12:30pm");
});
