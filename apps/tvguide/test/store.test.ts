import assert from "node:assert/strict";
import { test } from "node:test";

import { loadSavedLogos, saveSavedLogos } from "../src/store.ts";

const items = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => items.set(k, v),
    removeItem: (k: string) => items.delete(k),
  },
});

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const BBC = "/mnt/lg/cmn_data/channel_logo/major_logo_img/bbc1_202611211002_h356x200.png";
const GONE = "/mnt/lg/cmn_data/channel_logo/major_logo_img/gone_202001010000_h356x200.png";

void test("saved logos come back next launch, without channels that have left the list", () => {
  saveSavedLogos({ [BBC]: PNG, [GONE]: PNG }, [BBC]);
  assert.deepEqual(loadSavedLogos(), { [BBC]: PNG });
});

void test("unreadable saved logos start empty", () => {
  items.set("tvguide-logos-v1", "{not json");
  assert.deepEqual(loadSavedLogos(), {});
});
