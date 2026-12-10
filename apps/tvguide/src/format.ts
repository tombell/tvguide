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
