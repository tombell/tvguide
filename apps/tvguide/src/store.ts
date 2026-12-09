// What the guide keeps between launches, so it opens with the last known channels and now/next at once.
// localStorage only: it lives in the app's own sandbox and goes with the app on uninstall.

import type { Snapshot } from "@tvguide/tuner";

const KEY = "tvguide-snapshot-v4"; // v4: now/next from LG's guide service too
const OLD_KEYS = ["tvguide-snapshot-v1", "tvguide-snapshot-v2", "tvguide-snapshot-v3"];
const LAST = "tvguide-last-channel";
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;

function get(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function set(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage refused or full: the next launch just starts cold
  }
}

function isSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== "object") {
    return false;
  }
  return "channels" in value && Array.isArray(value.channels);
}

export function loadSnapshot(nowMs: number): Snapshot | null {
  try {
    const s: unknown = JSON.parse(get(KEY) || "null");
    if (!isSnapshot(s) || nowMs - (s.channelsAt || 0) > MAX_AGE_MS) {
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

export function saveSnapshot(s: Snapshot): void {
  if (!s.channels.length) {
    return;
  }
  try {
    OLD_KEYS.forEach((k) => localStorage.removeItem(k)); // first, so they don't take the room the new one needs
  } catch {
    // nothing to tidy
  }
  set(KEY, JSON.stringify(s));
}

export const lastChannel = () => get(LAST);
export const setLastChannel = (id: string) => set(LAST, id);
