// Times and dates as the guide shows them (the TV's local time, 24-hour).

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => (n < 10 ? "0" : "") + n;

export function clock(s: number): string {
  const d = new Date(s * 1000);
  return pad(d.getHours()) + ":" + pad(d.getMinutes());
}

const dayNumber = (s: number) => {
  const d = new Date(s * 1000);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000; // the local date, free of DST offsets
};

/** "Today", "Tomorrow" or "Thu 10 Dec". */
export function day(s: number, nowS: number): string {
  const diff = dayNumber(s) - dayNumber(nowS);
  if (diff === 0) {
    return "Today";
  }
  if (diff === 1) {
    return "Tomorrow";
  }
  const d = new Date(s * 1000);
  return DAYS[d.getDay()] + " " + d.getDate() + " " + MONTHS[d.getMonth()];
}

export function duration(sec: number): string {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) {
    return m + " min";
  }
  const h = Math.floor(m / 60);
  return h + " h" + (m % 60 ? " " + (m % 60) + " min" : "");
}

/** "On now · 25 min left", "Starts in 40 min", "Tomorrow 20:00", "Ended". */
export function status(start: number, end: number, nowS: number): string {
  if (end <= nowS) {
    return "Ended";
  }
  if (start <= nowS) {
    return "On now · " + duration(end - nowS) + " left";
  }
  if (start - nowS < 3 * 3600) {
    return "Starts in " + duration(start - nowS);
  }
  return day(start, nowS) + " " + clock(start);
}

const HTML_ESCAPES = new Map<string, string>([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => HTML_ESCAPES.get(c) ?? c);
}
