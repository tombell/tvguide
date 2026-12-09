// The guide screen: a grid of channels (down) and time (across), a details panel for the focused programme, and the
// remote keys. Only the rows on screen exist in the DOM, and each change redraws them from the data (about 10 rows, a
// few dozen elements), which keeps focus and data in step without per-element bookkeeping.

import { readLogos } from "@tvguide/tuner";
import type { Channel, Tuner, TunerError } from "@tvguide/tuner";

import { clock, day, duration, escapeHtml, status } from "./format.ts";
import { KEY, digit } from "./keys.ts";
import { lastChannel, saveSnapshot, setLastChannel } from "./store.ts";
import {
  atNow,
  indexAt,
  moveHorizontal,
  rowCells,
  shift,
  SPAN,
  HALF_HOUR,
  windowBounds,
} from "./timeline.ts";
import type { Cell, View } from "./timeline.ts";

const ROWS = 9;
const ROW_H = 80;
const CH_W = 320;
const TL_W = 1496;
const PPS = TL_W / SPAN; // pixels per second
const TICK_MS = 30 * 1000;
const DIGIT_MS = 1500;
const SCHEDULE_DELAY_MS = 250;
const SCHEDULE_PARALLEL = 2;
const CLOSE_FALLBACK_MS = 3000;
const NOW_TAG_W = 96; // the width of the current-time tag on the ruler

const nowS = () => Math.floor(Date.now() / 1000);
// a gap says why it's empty: the schedule is still loading, couldn't be read, or has nothing there
const GAP_LABEL = { loaded: "No information", failed: "Couldn’t load", pending: "Loading…" };
const GAP_TEXT = {
  loaded: "The TV has no guide data for this time.",
  failed: "Couldn’t read this channel’s schedule; it will be tried again shortly.",
  pending: "Loading the schedule…",
};

/** A data: URL -> a short blob: URL, so each redraw's HTML stays small and the decoded image is reused. */
function blobUrl(data: string): string | false {
  try {
    const bin = atob(data.slice(data.indexOf(",") + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
  } catch {
    return false;
  }
}

function errorText(e: TunerError): [string, string] {
  if (e.kind === "platform") {
    return [
      "Not a webOS TV",
      "This guide reads the TV’s own tuner and only runs on an LG webOS TV.",
    ];
  }
  if (e.kind === "root") {
    return [
      "Root access needed",
      "The guide reads LG’s programme data through the Homebrew Channel, which isn’t available on this TV. Install the Homebrew Channel on a rooted TV and try again.",
    ];
  }
  if (e.kind === "empty") {
    return [
      "No channels found",
      "The TV’s tuner has no channels. Run a channel scan in the TV’s settings, then open the guide again.",
    ];
  }
  return [
    "TV guide service not answering",
    "LG’s channel service didn’t reply (" + e.message + ").",
  ];
}

function requireElement(root: HTMLElement, id: string): HTMLElement {
  const el = root.querySelector<HTMLElement>("#" + id);
  if (!el) {
    throw new Error("Missing #" + id + " element");
  }
  return el;
}

export function createGuide(root: HTMLElement, tuner: Tuner) {
  root.innerHTML =
    '<section class="details" id="details"></section>' +
    '<div class="ruler" id="ruler"></div>' +
    '<div class="grid" id="grid"></div>' +
    '<footer class="footer"><span class="legend">' +
    '<b>OK</b>Watch<b>CH ▲▼</b>Page<b><span class="k-dot k-red"></span></b>Now<b><span class="k-dot k-green"></span></b>+1 day' +
    '<b><span class="k-dot k-yellow"></span></b>−1 day<b>0–9</b>Channel<b>Back</b>Exit' +
    '</span><span class="status" id="status"></span></footer>' +
    '<div class="message" id="message" hidden></div>' +
    '<div class="toast" id="toast" hidden></div>';
  const els = {
    details: requireElement(root, "details"),
    ruler: requireElement(root, "ruler"),
    grid: requireElement(root, "grid"),
    status: requireElement(root, "status"),
    message: requireElement(root, "message"),
    toast: requireElement(root, "toast"),
  };

  let mode: "loading" | "error" | "guide" = "loading";
  let view: View = atNow(nowS());
  let row = 0;
  let top = 0;
  let digits = "";
  let digitTimer = 0;
  let toastTimer = 0;
  let scheduleTimer = 0;
  let tick = 0;
  let inFlight = 0;
  let busy = false;
  let tuning = false;
  // logo path -> blob: URL, or false when the TV has no such file (then the name shows); kept while the app runs
  const logos: Record<string, string | false> = {};
  let logosBusy = false;
  let logosRetryAt = 0; // after a failed read, asked again a minute later rather than given up on
  const snapKey = () => tuner.snapshot().channelsAt + ":" + tuner.snapshot().pfAt;
  let savedKey = snapKey(); // what's in storage already (the hydrated snapshot)

  const channels = () => tuner.channels();
  const cellsOf = (c: Channel, t: number) => {
    const from = windowBounds(t).min;
    return rowCells(tuner.programmes(c.id), from, from + 72 * 3600);
  };
  const focused = (t: number): { c: Channel; cell: Cell } | null => {
    const c = channels()[row];
    if (!c) {
      return null;
    }
    const cells = cellsOf(c, t);
    return { c, cell: cells[indexAt(cells, view.anchor)] };
  };
  // when a half hour has passed, the window and the cells (which start at the current half hour) move on together
  function catchUp(t: number) {
    const min = windowBounds(t).min;
    if (view.ws < min) {
      view = { ws: min, anchor: Math.max(view.anchor, t) };
    }
  }

  // ---- drawing ----

  function render() {
    if (mode !== "guide") {
      return;
    }
    const t = nowS();
    catchUp(t);
    const list = channels();
    const ws = view.ws;
    const we = ws + SPAN;
    let html = "";
    for (let r = top; r < Math.min(list.length, top + ROWS); r++) {
      const c = list[r];
      const cells = cellsOf(c, t);
      const fi = r === row ? indexAt(cells, view.anchor) : -1;
      html +=
        '<div class="row' +
        (r === row ? " current" : "") +
        '" style="top:' +
        (r - top) * ROW_H +
        'px">';
      // LG's logo in place of the name, as LG's guide does: an empty box while it loads, the name if there's none
      const logo = c.logo ? logos[c.logo] : false;
      const label = logo
        ? '<img class="logo" src="' + logo + '" alt="">'
        : logo === undefined
          ? '<span class="logo"></span>'
          : '<span class="name">' + escapeHtml(c.name) + "</span>";
      html +=
        '<div class="ch"><span class="num">' +
        escapeHtml(c.n || String(c.major || "")) +
        "</span>" +
        label +
        "</div>";
      html += '<div class="tl">';
      for (let i = 0; i < cells.length; i++) {
        const x = cells[i];
        if (x.end <= ws || x.start >= we) {
          continue;
        }
        const left = Math.round((Math.max(x.start, ws) - ws) * PPS);
        const width = Math.round((Math.min(x.end, we) - Math.max(x.start, ws)) * PPS);
        if (width < 2) {
          continue;
        }
        const cls =
          "cell" +
          (x.p ? "" : " gap") +
          (x.p && x.start <= t && x.end > t ? " live" : "") +
          (i === fi ? " focus" : "") +
          (x.start < ws ? " cut" : "");
        const title = x.p ? escapeHtml(x.p.title) : GAP_LABEL[tuner.scheduleState(c.id)];
        const time =
          x.p && width > 160
            ? '<span class="time">' + clock(x.start) + "–" + clock(x.end) + "</span>"
            : "";
        // the part already shown is shaded, so the now line alone marks the time
        const elapsed =
          x.p && x.start <= t && x.end > t
            ? '<i class="elapsed" style="width:' +
              Math.round((t - Math.max(x.start, ws)) * PPS) +
              'px"></i>'
            : "";
        html +=
          '<div class="' +
          cls +
          '" style="left:' +
          left +
          "px;width:" +
          width +
          'px"><span class="title">' +
          title +
          "</span>" +
          time +
          elapsed +
          "</div>";
      }
      html += "</div></div>";
    }
    if (t >= ws && t < we) {
      html +=
        '<div class="now" style="left:' +
        (CH_W + 8 + Math.round((t - ws) * PPS)) +
        "px;height:" +
        Math.min(ROWS, list.length) * ROW_H +
        'px"></div>';
    }
    els.grid.innerHTML = html;

    const x = (s: number) => CH_W + 8 + Math.round((s - ws) * PPS);
    const showNow = t >= ws && t < we;
    let ruler = '<span class="day">' + day(Math.max(ws, view.anchor), t) + "</span>";
    for (let s = ws; s < we; s += HALF_HOUR) {
      // a half-hour mark under the current-time tag is left out
      if (showNow && x(s) > x(t) - NOW_TAG_W && x(s) < x(t) + NOW_TAG_W) {
        continue;
      }
      ruler += '<span class="mark" style="left:' + x(s) + 'px">' + clock(s) + "</span>";
    }
    if (showNow) {
      ruler += '<span class="now-tag" style="left:' + x(t) + 'px">' + clock(t) + "</span>";
    }
    els.ruler.innerHTML = ruler;

    renderDetails(t);
    renderStatus();
    queueSchedules();
    loadLogos();
  }

  /** Reads the logos for the screen above, this one and the next and the next in one root call (LG's files can't be loaded by the page itself). */
  function loadLogos() {
    if (logosBusy || Date.now() < logosRetryAt || document.hidden || mode !== "guide") {
      return;
    }
    const list = channels();
    const want: Array<string> = [];
    for (let r = Math.max(0, top - ROWS); r < Math.min(list.length, top + 2 * ROWS); r++) {
      const p = list[r].logo;
      if (p && logos[p] === undefined && want.indexOf(p) < 0) {
        want.push(p);
      }
    }
    if (!want.length) {
      return;
    }
    logosBusy = true;
    const done = () => {
      logosBusy = false;
      if (!document.hidden && mode === "guide") {
        render();
      }
    };
    readLogos(want).then(
      (found) => {
        want.forEach((p) => (logos[p] = found[p] ? blobUrl(found[p]) : false));
        done();
      },
      () => {
        logosRetryAt = Date.now() + 60 * 1000; // left unread: the boxes stay empty until the retry
        done();
      },
    );
  }

  function renderDetails(t: number) {
    const f = focused(t);
    if (!f) {
      els.details.innerHTML = "";
      return;
    }
    const { c, cell } = f;
    const chan =
      (c.n ? '<span class="d-num">' + escapeHtml(c.n) + "</span>" : "") +
      '<span class="d-ch">' +
      escapeHtml(c.name) +
      "</span>";
    if (!cell.p) {
      els.details.innerHTML =
        '<div class="d-meta">' +
        chan +
        '</div><h1 class="d-title muted">No programme information</h1>' +
        '<p class="d-desc">' +
        GAP_TEXT[tuner.scheduleState(c.id)] +
        " Press OK to watch this channel.</p>";
      return;
    }
    const p = cell.p;
    const when =
      "<span>" +
      day(p.start, t) +
      '</span><span class="d-when">' +
      clock(p.start) +
      "–" +
      clock(p.end) +
      "</span><span>" +
      duration(p.end - p.start) +
      "</span>";
    const live = p.start <= t && p.end > t;
    const progress = live
      ? '<span class="d-bar"><i style="width:' +
        Math.round(((t - p.start) / (p.end - p.start)) * 100) +
        '%"></i></span>'
      : "";
    els.details.innerHTML =
      '<div class="d-meta">' +
      chan +
      when +
      '<span class="d-status' +
      (live ? " live" : "") +
      '">' +
      escapeHtml(status(p.start, p.end, t)) +
      "</span>" +
      progress +
      (p.genre ? "<span>" + escapeHtml(p.genre) + "</span>" : "") +
      "</div>" +
      '<h1 class="d-title">' +
      escapeHtml(p.title) +
      "</h1>" +
      (p.desc ? '<p class="d-desc">' + escapeHtml(p.desc) + "</p>" : "");
  }

  function renderStatus() {
    const pfErr = tuner.pfError();
    els.status.textContent =
      busy || inFlight
        ? "Updating…"
        : pfErr
          ? "Programme information unavailable, retrying shortly"
          : "";
  }

  function showMessage(title: string, body: string, hint: string) {
    els.message.innerHTML =
      "<h1>" +
      escapeHtml(title) +
      "</h1><p>" +
      escapeHtml(body) +
      "</p>" +
      (hint ? '<p class="hint">' + escapeHtml(hint) + "</p>" : "");
    els.message.hidden = false;
  }

  function toast(text: string, ms = 3000, digitsStyle = false) {
    els.toast.textContent = text;
    els.toast.className = digitsStyle ? "toast digits" : "toast";
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (els.toast.hidden = true), ms);
  }

  // ---- data ----

  /** Bring channels and now/next up to date (each is a no-op while fresh). */
  async function refresh() {
    if (busy) {
      return;
    }
    busy = true;
    renderStatus();
    await tuner.ensureChannels();
    const err = tuner.error();
    if (!channels().length) {
      busy = false;
      mode = "error";
      const [title, body] = err ? errorText(err) : ["No channels found", ""];
      els.grid.innerHTML = "";
      els.details.innerHTML = "";
      els.ruler.innerHTML = "";
      showMessage(title, body, "OK  Try again     Back  Exit");
      renderStatus();
      return;
    }
    enterGuide();
    await tuner.ensureNowNext();
    busy = false;
    if (snapKey() !== savedKey) {
      savedKey = snapKey();
      saveSnapshot(tuner.snapshot());
    }
    render();
  }

  function enterGuide() {
    if (mode === "guide") {
      focusRow(row); // the list may have changed
      return render();
    }
    mode = "guide";
    els.message.hidden = true;
    const last = lastChannel();
    const i = last ? channels().findIndex((c) => c.id === last) : -1;
    focusRow(i >= 0 ? i : 0);
    render();
  }

  // schedules of the rows on screen, a moment after focus settles, a couple at a time
  function queueSchedules() {
    clearTimeout(scheduleTimer);
    scheduleTimer = window.setTimeout(pump, SCHEDULE_DELAY_MS);
  }
  function pump() {
    if (document.hidden || mode !== "guide") {
      return;
    }
    const list = channels();
    // the focused row first, then the rest of the screen
    const order = [row];
    for (let r = top; r < Math.min(list.length, top + ROWS); r++) {
      if (r !== row) {
        order.push(r);
      }
    }
    for (const r of order) {
      if (inFlight >= SCHEDULE_PARALLEL) {
        return;
      }
      const c = list[r];
      if (!c || !tuner.scheduleDue(c.id)) {
        continue;
      }
      inFlight++;
      void tuner.ensureSchedule(c.id).then(() => {
        inFlight--;
        render(); // also pumps the next ones
      });
    }
  }

  // ---- focus ----

  function focusRow(r: number) {
    const n = channels().length;
    row = Math.max(0, Math.min(n - 1, r));
    if (row < top) {
      top = row;
    }
    if (row >= top + ROWS) {
      top = row - ROWS + 1;
    }
    top = Math.max(0, Math.min(top, Math.max(0, n - ROWS)));
  }

  function cancelDigits() {
    clearTimeout(digitTimer);
    digits = "";
    els.toast.hidden = true;
  }
  function commitDigits() {
    const want = digits;
    cancelDigits();
    if (!want) {
      return;
    }
    const i = channels().findIndex((c) => c.n === want || String(c.major) === want);
    if (i < 0) {
      return toast("No channel " + want);
    }
    focusRow(i);
    top = Math.max(0, Math.min(i, channels().length - ROWS));
    render();
  }

  async function watch() {
    const f = focused(nowS());
    if (!f || tuning) {
      return;
    }
    tuning = true;
    toast("Opening " + f.c.name + "…", 10_000);
    const r = await tuner.tune(f.c.id);
    tuning = false;
    if (r.ok) {
      setLastChannel(f.c.id);
      // close once Live TV is in front (closing at once can race the switch); the timeout covers a TV that never hides us
      closeWhenHidden();
    } else {
      toast("Couldn’t switch to " + f.c.name + ": " + (r.error || "unknown error"), 5000);
    }
  }

  let closing = false;
  function closeWhenHidden() {
    closing = true;
    if (document.hidden) {
      return window.close();
    }
    window.setTimeout(() => window.close(), CLOSE_FALLBACK_MS);
  }

  /** OK, from the key or (with the Magic Remote pointer showing, which turns OK into a click) a click anywhere. */
  function ok() {
    if (mode === "error") {
      mode = "loading";
      showMessage("Loading channels…", "", "");
      void refresh();
    } else if (mode === "guide") {
      if (digits) {
        commitDigits();
      } else {
        void watch();
      }
    }
  }

  function onKey(e: KeyboardEvent) {
    const k = e.keyCode;
    if (k === KEY.BACK || k === KEY.ESCAPE) {
      e.preventDefault();
      if (digits) {
        cancelDigits();
      } else {
        window.close();
      }
      return;
    }
    if (k === KEY.OK) {
      e.preventDefault();
      return ok();
    }
    if (mode !== "guide") {
      return;
    }
    const d = digit(k);
    if (d >= 0) {
      digits = (digits + d).slice(-4);
      toast(digits + "_", DIGIT_MS + 500, true);
      clearTimeout(digitTimer);
      digitTimer = window.setTimeout(commitDigits, DIGIT_MS);
      return;
    }
    if (digits) {
      cancelDigits();
    }
    const t = nowS();
    catchUp(t);
    const c = channels()[row];
    switch (k) {
      case KEY.UP:
        focusRow(row - 1);
        break;
      case KEY.DOWN:
        focusRow(row + 1);
        break;
      case KEY.CH_UP:
        top = Math.max(0, top - ROWS);
        focusRow(row - ROWS);
        break;
      case KEY.CH_DOWN:
        top = Math.min(Math.max(0, channels().length - ROWS), top + ROWS);
        focusRow(row + ROWS);
        break;
      case KEY.LEFT:
      case KEY.RIGHT:
        if (c) {
          view = moveHorizontal(cellsOf(c, t), view, k === KEY.RIGHT ? 1 : -1, t);
        }
        break;
      case KEY.RED:
        view = atNow(t);
        break;
      case KEY.GREEN:
        view = shift(view, 24 * 3600, t);
        break;
      case KEY.YELLOW:
        view = shift(view, -24 * 3600, t);
        break;
      default:
        return;
    }
    e.preventDefault();
    render();
  }

  // ---- time ----

  // the error screen waits for OK rather than retrying on its own
  function onTick() {
    if (mode !== "guide") {
      return;
    }
    render();
    void refresh();
  }
  function setActive(on: boolean) {
    clearInterval(tick);
    clearTimeout(scheduleTimer);
    tick = on ? window.setInterval(onTick, TICK_MS) : 0;
  }

  document.addEventListener("keydown", onKey);
  document.addEventListener("click", (e) => {
    e.preventDefault();
    ok();
  });
  document.addEventListener("visibilitychange", () => {
    if (closing && document.hidden) {
      return window.close();
    }
    setActive(!document.hidden);
    if (!document.hidden) {
      onTick();
    }
  });
  // opened again while running (from Hearth, or the Guide button): back to the present
  document.addEventListener("webOSRelaunch", () => {
    view = atNow(nowS());
    onTick();
  });

  return {
    /** Show what's known at once (a snapshot), then bring it up to date. */
    start() {
      if (channels().length) {
        enterGuide();
      } else {
        showMessage("Loading channels…", "", "");
      }
      setActive(true);
      void refresh();
    },
  };
}
