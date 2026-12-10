const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => (n < 10 ? "0" : "") + n;

export function clock(s: number, hour12 = false): string {
  const d = new Date(s * 1000);
  const h = d.getHours();
  if (hour12) {
    return (h % 12 || 12) + ":" + pad(d.getMinutes()) + (h < 12 ? "am" : "pm");
  }
  return pad(h) + ":" + pad(d.getMinutes());
}

/** "21:00–22:00", or "9:00–10:00pm" with the first am/pm left out when both are the same. */
export function timeRange(start: number, end: number, hour12 = false): string {
  const a = clock(start, hour12);
  const b = clock(end, hour12);
  return (hour12 && a.slice(-2) === b.slice(-2) ? a.slice(0, -2) : a) + "–" + b;
}

const dayNumber = (s: number) => {
  const d = new Date(s * 1000);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000; // the local date, free of DST offsets
};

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

export function status(start: number, end: number, nowS: number, hour12 = false): string {
  if (end <= nowS) {
    return "Ended";
  }
  if (start <= nowS) {
    return "On now · " + duration(end - nowS) + " left";
  }
  if (start - nowS < 3 * 3600) {
    return "Starts in " + duration(start - nowS);
  }
  return day(start, nowS) + " " + clock(start, hour12);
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

/**
 * As many whole words of `text` as fit in `max` pixels, ending "…" when words were dropped, or "" when not even
 * the first word fits, so a narrow cell never shows a fragment of a word.
 */
export function fitWords(text: string, max: number, measure: (s: string) => number): string {
  if (measure(text) <= max) {
    return text;
  }
  const words = text.split(" ");
  let fitted = "";
  for (let n = 1; n < words.length; n++) {
    const candidate =
      words
        .slice(0, n)
        .join(" ")
        .replace(/[\s,:;.–-]+$/, "") + "…";
    if (measure(candidate) > max) {
      break;
    }
    fitted = candidate;
  }
  return fitted;
}
