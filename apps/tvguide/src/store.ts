import type { Snapshot } from "@tvguide/tuner";

// v8: channels say whether they're radio
const KEY = "tvguide-snapshot-v8";
const OLD_KEYS = [
  "tvguide-snapshot-v7",
  "tvguide-snapshot-v6",
  "tvguide-snapshot-v5",
  "tvguide-snapshot-v1",
  "tvguide-snapshot-v2",
  "tvguide-snapshot-v3",
  "tvguide-snapshot-v4",
];
const LAST = "tvguide-last-channel";
const LOGOS = "tvguide-logos-v1";
const ALL_CHANNELS = "tvguide-all-channels";
const FAVOURITES = "tvguide-favourites";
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
    // ignore storage errors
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
    // Remove old keys first so they don't take storage space needed by the new snapshot.
    OLD_KEYS.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore storage errors
  }
  set(KEY, JSON.stringify(s));
}

export const lastChannel = () => get(LAST);
export const setLastChannel = (id: string) => set(LAST, id);

export interface SavedLogos {
  [path: string]: string;
}

/** Logos saved by path. LG's logo file names carry a version, so a saved copy never goes stale. */
export function loadSavedLogos(): SavedLogos {
  const out: SavedLogos = {};
  try {
    // collect the string values of the saved { path: data URL } object
    JSON.parse(get(LOGOS) || "{}", (key: string, value: unknown) => {
      if (key && typeof value === "string") {
        out[key] = value;
      }
      return value;
    });
  } catch {
    // start without saved logos
  }
  return out;
}

/** Saves the logos of the paths still in the channel list, dropping the rest. */
export function saveSavedLogos(logos: SavedLogos, paths: Array<string>): void {
  const keep: SavedLogos = {};
  for (const p of paths) {
    if (typeof logos[p] === "string" && logos[p].indexOf("data:image/png;base64,") === 0) {
      keep[p] = logos[p];
    }
  }
  set(LOGOS, JSON.stringify(keep));
}

/** Whether to list radio, and SD channels that have an HD version, too. */
export const showAllChannels = () => get(ALL_CHANNELS) === "1";
export const setShowAllChannels = (on: boolean) => set(ALL_CHANNELS, on ? "1" : "0");

/** The favourite group shown ("A" to "H"), or "" for every channel. */
export const favouriteGroup = () => {
  const g = get(FAVOURITES) || "";
  return /^[A-H]$/.test(g) ? g : "";
};
export const setFavouriteGroup = (group: string) => set(FAVOURITES, group);
