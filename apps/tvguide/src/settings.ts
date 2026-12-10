const KEY = "tvguide-settings-v1";
// before settings, the blue key's choice was saved on its own
const OLD_ALL_CHANNELS = "tvguide-all-channels";

// Each setting's choices; the first is the default.
const VALUES = {
  /** List radio stations, data services and SD channels that have an HD twin too. */
  allChannels: [false, true],
  /** Whether the box at the top right follows focus with the live picture, and how long focus rests first. */
  preview: ["on", "slow", "off"],
  /** What OK does: tune Live TV and close, or move the live picture there and stay in the guide. */
  ok: ["close", "stay"],
  rows: [9, 7, 11],
  hours: [2, 1.5, 3],
  channelColumn: ["logo", "name"],
  clock: ["24", "12"],
  text: ["normal", "large"],
} as const;

type Values = typeof VALUES;
export type Settings = { -readonly [K in keyof Values]: Values[K][number] };

export interface SettingDef {
  key: keyof Settings;
  label: string;
  /** Labels of the choices, in Left/Right order (sizes smallest first). */
  options: Array<{ value: Settings[keyof Settings]; label: string }>;
}

const def = (key: keyof Settings, label: string, labels: Array<string>): SettingDef => {
  const options = VALUES[key].map((value: Settings[keyof Settings], i: number) => ({
    value,
    label: labels[i],
  }));
  if (typeof options[0].value === "number") {
    options.sort((a, b) => Number(a.value) - Number(b.value));
  }
  return { key, label, options };
};

/** Every setting in the order the settings screen lists them. */
export const SETTINGS: Array<SettingDef> = [
  def("allChannels", "Radio and SD channels", ["Hidden", "Shown"]),
  def("preview", "Live picture", ["Follows focus", "After 3 seconds", "Off"]),
  def("ok", "OK button", ["Watch and close", "Watch here"]),
  def("rows", "Rows", ["9", "7", "11"]),
  def("hours", "Hours shown", ["2", "1½", "3"]),
  def("channelColumn", "Channel column", ["Logos", "Names"]),
  def("clock", "Clock", ["24-hour", "12-hour"]),
  def("text", "Text size", ["Normal", "Large"]),
];

/** The saved value of `key` when it's one of `allowed`, else the default. */
function pick<T>(saved: unknown, key: string, allowed: ReadonlyArray<T>): T {
  const d =
    saved && typeof saved === "object" ? Object.getOwnPropertyDescriptor(saved, key) : undefined;
  for (const a of allowed) {
    if (d && a === d.value) {
      return a;
    }
  }
  return allowed[0];
}

/** Saved settings with anything missing or no longer valid set back to its default. */
export function normalize(saved: unknown): Settings {
  return {
    allChannels: pick(saved, "allChannels", VALUES.allChannels),
    preview: pick(saved, "preview", VALUES.preview),
    ok: pick(saved, "ok", VALUES.ok),
    rows: pick(saved, "rows", VALUES.rows),
    hours: pick(saved, "hours", VALUES.hours),
    channelColumn: pick(saved, "channelColumn", VALUES.channelColumn),
    clock: pick(saved, "clock", VALUES.clock),
    text: pick(saved, "text", VALUES.text),
  };
}

/** The choice after (or before) the current one, wrapping round. */
export function step(s: Settings, d: SettingDef, dir: 1 | -1): Settings {
  const i = d.options.findIndex((o) => o.value === s[d.key]);
  const next = d.options[(i + dir + d.options.length) % d.options.length];
  return normalize(Object.assign({}, s, { [d.key]: next.value }));
}

export function label(s: Settings, d: SettingDef): string {
  const found = d.options.filter((o) => o.value === s[d.key])[0];
  return found ? found.label : "";
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null) {
      return normalize(JSON.parse(raw));
    }
    const s = normalize({ allChannels: localStorage.getItem(OLD_ALL_CHANNELS) === "1" });
    saveSettings(s);
    localStorage.removeItem(OLD_ALL_CHANNELS);
    return s;
  } catch {
    return normalize(null);
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // ignore storage errors
  }
}

const GRID_H = 720;
const TIMELINE_W = 1496;

/** The grid's geometry for a choice of rows and hours. */
export function layout(s: Settings) {
  const span = s.hours * 3600;
  return {
    rows: s.rows,
    rowH: Math.floor(GRID_H / s.rows),
    span,
    pps: TIMELINE_W / span,
  };
}
