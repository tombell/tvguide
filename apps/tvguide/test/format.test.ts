import assert from "node:assert/strict";
import { test } from "node:test";

import { fitWords } from "../src/format.ts";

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
