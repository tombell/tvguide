import assert from "node:assert/strict";
import { test } from "node:test";

import { loadSettings, normalize, SETTINGS, step } from "../src/settings.ts";

const items = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => items.set(k, v),
    removeItem: (k: string) => items.delete(k),
  },
});

const def = (key: string) => SETTINGS.filter((d) => d.key === key)[0];

void test("the blue key's old show-all choice carries over into settings once", () => {
  items.clear();
  items.set("tvguide-all-channels", "1");
  assert.equal(loadSettings().allChannels, true);
  assert.equal(items.has("tvguide-all-channels"), false);
  items.set("tvguide-all-channels", "0");
  assert.equal(loadSettings().allChannels, true, "saved settings win over a stray old key");
});

void test("saved settings that are missing, unknown or out of range fall back to the defaults", () => {
  const s = normalize({ rows: 40, hours: 2, clock: "12", text: 3, extra: true });
  assert.equal(s.rows, 9);
  assert.equal(s.clock, "12");
  assert.equal(s.text, "normal");
  assert.equal("extra" in s, false);
  items.set("tvguide-settings-v1", "{not json");
  assert.deepEqual(loadSettings(), normalize(null));
});

void test("Left and Right step sizes in order and wrap round", () => {
  let s = normalize(null);
  const seen = [];
  for (let i = 0; i < 3; i++) {
    s = step(s, def("rows"), 1);
    seen.push(s.rows);
  }
  assert.deepEqual(seen, [11, 7, 9]);
  assert.equal(step(normalize(null), def("hours"), -1).hours, 1.5);
});
