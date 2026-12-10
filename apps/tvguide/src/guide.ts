import {
  findWatched,
  GROUPS,
  inGroup,
  preferHd,
  readLogos,
  readWatchedChannel,
  tvOnly,
} from "@tvguide/tuner";
import type { Channel, Programme, Tuner, TunerError, WatchedChannel } from "@tvguide/tuner";

import { clock, day, duration, escapeHtml, fitWords, status, timeRange } from "./format.ts";
import { KEY, digit } from "./keys.ts";
import { shrinkLogo } from "./logo.ts";
import { createPreview } from "./preview.ts";
import { createSettingsScreen } from "./settings-screen.ts";
import { layout, loadSettings, saveSettings } from "./settings.ts";
import type { Settings } from "./settings.ts";
import {
  favouriteGroup,
  lastChannel,
  loadSavedLogos,
  saveSavedLogos,
  saveSnapshot,
  setFavouriteGroup,
  setLastChannel,
} from "./store.ts";
import {
  AHEAD,
  atNow,
  fitWindow,
  indexAt,
  moveHorizontal,
  rowCells,
  HALF_HOUR,
  windowBounds,
} from "./timeline.ts";
import type { Cell, View } from "./timeline.ts";

const CH_W = 320;
const TICK_MS = 30 * 1000;
const DIGIT_MS = 1500;
const SCHEDULE_DELAY_MS = 250;
const SCHEDULE_PARALLEL = 2;
const CLOSE_FALLBACK_MS = 3000;
const LOGO_SAVE_DELAY_MS = 2000;
const ART_DELAY_MS = 400;
const LOGO_MAX_SAVED = 20_000; // a shrunk logo is a few KB; anything bigger failed to shrink
const NOW_TAG_W = { "24": 96, "12": 120 };
const PREVIEW_FOLLOW_MS = { on: 1000, slow: 3000, off: 0 };
const BELL_W = 24; // the reminder bell before a cell's title, with its gap
const BELL =
  '<svg class="bell" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5a1 1 0 0 1 1 1v.6a4.5 4.5 0 0 1 3.5 4.4v3l1.2 1.7a.5.5 0 0 1-.4.8H2.7a.5.5 0 0 1-.4-.8l1.2-1.7v-3A4.5 4.5 0 0 1 7 3.1v-.6a1 1 0 0 1 1-1zM6.3 14h3.4a1.7 1.7 0 0 1-3.4 0z"/></svg>';

const nowS = () => Math.floor(Date.now() / 1000);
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

declare global {
  interface Window {
    webOSSystem?: { activate?: () => void };
    PalmSystem?: { activate?: () => void };
  }
}

function bringToFront() {
  const system = window.webOSSystem || window.PalmSystem;
  if (system && system.activate) {
    system.activate();
  }
}

const CELL_INSET = 33; // a cell's left border and padding on both sides
const TITLE_FONT_PX = { normal: 26, large: 30 }; // .cell .title in style.css
const TIME_FONT_PX = { normal: 19, large: 22 }; // .cell .time
let titleCanvas: CanvasRenderingContext2D | null = null;
let titlePx = 0;
let fitted = new Map<string, string>();

function fitTitle(text: string, max: number, px: number): string {
  const key = px + "|" + max + "|" + text;
  let out = fitted.get(key);
  if (out === undefined) {
    if (!titleCanvas) {
      titleCanvas = document.createElement("canvas").getContext("2d");
      titlePx = 0;
    }
    if (titleCanvas && titlePx !== px) {
      titlePx = px;
      titleCanvas.font = px + "px " + getComputedStyle(document.body).fontFamily;
    }
    const ctx = titleCanvas;
    out = ctx ? fitWords(text, max, (s) => ctx.measureText(s).width) : text;
    if (fitted.size > 5000) {
      fitted = new Map();
    }
    fitted.set(key, out);
  }
  return out;
}

// Measurements taken with a fallback font are wrong once Golos Text arrives.
function forgetTitleWidths() {
  fitted = new Map();
  titleCanvas = null;
}

/** The number a row shows: an HD channel standing in for an SD one shows the SD one's. */
function number(c: Channel): string {
  const shown = c.sd || c;
  return shown.n || String(shown.major || "");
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
    '<img class="art" id="art" alt="">' +
    '<div class="preview" id="preview"><div class="preview-cover" id="preview-cover"></div></div>' +
    '<div class="ruler" id="ruler"></div>' +
    '<div class="grid" id="grid"></div>' +
    '<div class="settings" id="settings" hidden></div>' +
    '<footer class="footer"><span class="legend">' +
    '<b>OK</b>Watch<b>CH ▲▼</b>Page<b><span class="k-dot k-red"></span></b>Now' +
    '<b><span class="k-dot k-green"></span></b><span id="fav-label"></span>' +
    '<b><span class="k-dot k-yellow"></span></b><span id="remind-label">Set reminder</span>' +
    '<b><span class="k-dot k-blue"></span></b>Settings' +
    "<b>0–9</b>Channel<b>Back</b>Exit" +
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
  const art = root.querySelector<HTMLImageElement>("#art");
  const previewCover = requireElement(root, "preview-cover");
  const preview = createPreview(requireElement(root, "preview"), previewCover, () => render());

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
  // path -> blob URL, or false when the TV has no such file; saved copies are ready for the first frame
  const logos: Record<string, string | false> = {};
  const savedLogos = loadSavedLogos();
  Object.keys(savedLogos).forEach((p) => {
    const url = blobUrl(savedLogos[p]);
    if (url) {
      logos[p] = url;
    }
  });
  let logosBusy = false;
  let logosRetryAt = 0;
  let logosSaveTimer = 0;
  function keepLogo(path: string, data: string) {
    if (data.length > LOGO_MAX_SAVED) {
      return;
    }
    savedLogos[path] = data;
    clearTimeout(logosSaveTimer);
    logosSaveTimer = window.setTimeout(() => {
      const paths = tuner
        .channels()
        .map((c) => c.logo)
        .filter(Boolean);
      saveSavedLogos(savedLogos, paths);
    }, LOGO_SAVE_DELAY_MS);
  }
  const snapKey = () => tuner.snapshot().channelsAt + ":" + tuner.snapshot().pfAt;
  let savedKey = snapKey();

  let settings = loadSettings();
  let lay = layout(settings);
  // TV channels, in HD where a channel has both, unless the viewer asked for everything
  let showAll = settings.allChannels;
  // one of LG's favourite lists (the green key), or "" for every channel
  let group = favouriteGroup();
  let baseFor: Array<Channel> | null = null;
  let baseAll = showAll;
  let base: Array<Channel> = [];
  let paired: Array<Channel> = [];
  const pairedRows = (): Array<Channel> => {
    const all = tuner.channels();
    if (baseFor !== all || baseAll !== showAll) {
      baseFor = all;
      baseAll = showAll;
      paired = showAll ? all : preferHd(all);
      base = showAll ? paired : tvOnly(paired);
    }
    return paired;
  };
  // a favourite list keeps any radio station the viewer put in it
  const baseRows = (): Array<Channel> => {
    pairedRows();
    return base;
  };
  let rowsFrom: Array<Channel> | null = null;
  let rowsGroup = "";
  let rows: Array<Channel> = [];
  const channels = (): Array<Channel> => {
    const b = baseRows();
    if (!group) {
      return b;
    }
    if (rowsFrom !== b || rowsGroup !== group) {
      rowsFrom = b;
      rowsGroup = group;
      rows = inGroup(pairedRows(), group);
      // the group was emptied in LG's channel list
      if (!rows.length && b.length) {
        setGroup("");
        return b;
      }
    }
    return rows;
  };
  function setGroup(g: string) {
    group = g;
    setFavouriteGroup(g);
  }
  const groupName = (g: string) => {
    const found = tuner.groups().filter((x) => x.id === g)[0];
    return found ? found.name : "Favourites " + (GROUPS.indexOf(g) + 1);
  };
  // favourite groups with channels in them, in LG's order
  const groupsInUse = () => GROUPS.filter((g) => inGroup(pairedRows(), g).length > 0);
  const nextGroup = () => {
    const used = groupsInUse();
    return used[used.indexOf(group) + 1] || "";
  };
  const favLabel = root.querySelector("#fav-label");
  const labelFavourites = () => {
    if (favLabel) {
      const next = group ? nextGroup() : "";
      favLabel.textContent = !group ? "Favourites" : next ? groupName(next) : "Every channel";
    }
  };
  function cycleGroup() {
    if (!groupsInUse().length) {
      return toast("No favourite channels yet: add some in LG’s channel list", 4000);
    }
    const c = channels()[row];
    const ids = c ? [c.id, c.sd ? c.sd.id : ""] : [];
    setGroup(nextGroup());
    const i = channels().findIndex(
      (x) => ids.indexOf(x.id) >= 0 || (!!x.sd && ids.indexOf(x.sd.id) >= 0),
    );
    jumpTo(Math.max(0, i));
    toast(group ? groupName(group) : "Every channel", 2000);
  }
  const remindLabel = root.querySelector("#remind-label");

  function applyLook() {
    root.style.setProperty("--row-h", lay.rowH + "px");
    root.setAttribute("data-rows", String(settings.rows));
    root.setAttribute("data-text", settings.text);
    preview.setFollowDelay(PREVIEW_FOLLOW_MS[settings.preview] || PREVIEW_FOLLOW_MS.on);
  }
  applyLook();
  // Draws the guide with new settings, keeping focus on the same channel and time.
  function applySettings(next: Settings) {
    const was = settings;
    settings = next;
    saveSettings(next);
    lay = layout(next);
    applyLook();
    if (next.preview === "off" && was.preview !== "off") {
      void preview.restore().then(() => preview.stop());
    } else if (
      next.preview !== "off" &&
      was.preview === "off" &&
      mode === "guide" &&
      !document.hidden
    ) {
      preview.start();
    }
    view = fitWindow(view, nowS(), lay.span);
    if (next.allChannels !== showAll) {
      const c = channels()[row];
      const ids = c ? [c.id, c.sd ? c.sd.id : ""] : [];
      showAll = next.allChannels;
      const i = channels().findIndex(
        (x) => ids.indexOf(x.id) >= 0 || (!!x.sd && ids.indexOf(x.sd.id) >= 0),
      );
      jumpTo(Math.max(0, i));
    } else {
      focusRow(row);
    }
  }
  const setShowAll = (on: boolean) =>
    applySettings(Object.assign({}, settings, { allChannels: on }));
  const reminded = (p: Programme | null) => !!p && !!p.remind && !!tuner.reminders()[p.remind.id];
  const cellsOf = (c: Channel, t: number) => {
    const from = windowBounds(t).min;
    return rowCells(tuner.programmes(c.id), from, from + AHEAD);
  };
  const focused = (t: number): { c: Channel; cell: Cell } | null => {
    const c = channels()[row];
    if (!c) {
      return null;
    }
    const cells = cellsOf(c, t);
    return { c, cell: cells[indexAt(cells, view.anchor)] };
  };
  function catchUp(t: number) {
    const min = windowBounds(t).min;
    if (view.ws < min) {
      view = { ws: min, anchor: Math.max(view.anchor, t) };
    }
  }

  function render() {
    if (mode !== "guide") {
      return;
    }
    const t = nowS();
    catchUp(t);
    const list = channels();
    const ws = view.ws;
    const we = ws + lay.span;
    const h12 = settings.clock === "12";
    const titlePx = TITLE_FONT_PX[settings.text];
    const timeCharW = 0.6 * TIME_FONT_PX[settings.text]; // IBM Plex Mono is 0.6 em wide
    let html = "";
    for (let r = top; r < Math.min(list.length, top + lay.rows); r++) {
      const c = list[r];
      const cells = cellsOf(c, t);
      const fi = r === row ? indexAt(cells, view.anchor) : -1;
      html +=
        '<div class="row' +
        (r === row ? " current" : "") +
        '" style="top:' +
        (r - top) * lay.rowH +
        'px">';
      const logo = c.logo && settings.channelColumn === "logo" ? logos[c.logo] : false;
      const label = logo
        ? '<img class="logo" src="' + logo + '" alt="">'
        : logo === undefined
          ? '<span class="logo"></span>'
          : '<span class="name">' + escapeHtml(c.name) + "</span>";
      html +=
        '<div class="ch"><span class="num">' + escapeHtml(number(c)) + "</span>" + label + "</div>";
      html += '<div class="tl">';
      for (let i = 0; i < cells.length; i++) {
        const x = cells[i];
        if (x.end <= ws || x.start >= we) {
          continue;
        }
        const left = Math.round((Math.max(x.start, ws) - ws) * lay.pps);
        const width = Math.round((Math.min(x.end, we) - Math.max(x.start, ws)) * lay.pps);
        if (width < 2) {
          continue;
        }
        const bell = reminded(x.p);
        const cls =
          "cell" +
          (x.p ? "" : " gap") +
          (x.p && x.start <= t && x.end > t ? " live" : "") +
          (i === fi ? " focus" : "") +
          (x.start < ws ? " cut" : "");
        const title =
          (bell ? BELL : "") +
          escapeHtml(
            fitTitle(
              x.p ? x.p.title : GAP_LABEL[tuner.scheduleState(c.id)],
              width - CELL_INSET - (bell ? BELL_W : 0),
              titlePx,
            ),
          );
        const range = x.p ? timeRange(x.start, x.end, h12) : "";
        const time =
          range && width > CELL_INSET + range.length * timeCharW
            ? '<span class="time">' + range + "</span>"
            : "";
        const elapsed =
          x.p && x.start <= t && x.end > t
            ? '<i class="elapsed" style="width:' +
              Math.round((t - Math.max(x.start, ws)) * lay.pps) +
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
        (CH_W + 8 + Math.round((t - ws) * lay.pps)) +
        "px;height:" +
        Math.min(lay.rows, list.length) * lay.rowH +
        'px"></div>';
    }
    els.grid.innerHTML = html;

    const x = (s: number) => CH_W + 8 + Math.round((s - ws) * lay.pps);
    const showNow = t >= ws && t < we;
    let ruler =
      '<span class="day">' +
      day(Math.max(ws, view.anchor), t) +
      (group ? '<span class="list">' + escapeHtml(groupName(group)) + "</span>" : "") +
      "</span>";
    for (let s = ws; s < we; s += HALF_HOUR) {
      const tagW = NOW_TAG_W[settings.clock];
      if (showNow && x(s) > x(t) - tagW && x(s) < x(t) + tagW) {
        continue;
      }
      ruler += '<span class="mark" style="left:' + x(s) + 'px">' + clock(s, h12) + "</span>";
    }
    if (showNow) {
      ruler += '<span class="now-tag" style="left:' + x(t) + 'px">' + clock(t, h12) + "</span>";
    }
    els.ruler.innerHTML = ruler;

    renderDetails(t);
    labelFavourites();
    renderStatus();
    queueSchedules();
    loadLogos();
  }

  // LG's logo files live under /mnt/lg and can't be loaded by the page itself.
  function loadLogos() {
    if (
      logosBusy ||
      Date.now() < logosRetryAt ||
      document.hidden ||
      mode !== "guide" ||
      settings.channelColumn !== "logo"
    ) {
      return;
    }
    const list = channels();
    const want: Array<string> = [];
    for (let r = Math.max(0, top - lay.rows); r < Math.min(list.length, top + 2 * lay.rows); r++) {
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
        want.forEach((p) => {
          logos[p] = found[p] ? blobUrl(found[p]) : false;
          if (found[p]) {
            void shrinkLogo(found[p]).then((small) => keepLogo(p, small));
          }
        });
        done();
      },
      () => {
        logosRetryAt = Date.now() + 60 * 1000;
        done();
      },
    );
  }

  // The programme picture fades in beside the details once focus has rested on it, and never moves the text.
  let artWanted = "";
  let artTimer = 0;
  function showArt(url: string) {
    if (!art || url === artWanted) {
      return;
    }
    artWanted = url;
    clearTimeout(artTimer);
    art.classList.remove("shown");
    if (url) {
      artTimer = window.setTimeout(() => {
        art.onload = () => {
          if (artWanted === url) {
            art.classList.add("shown");
          }
        };
        art.src = url;
      }, ART_DELAY_MS);
    }
  }

  function renderDetails(t: number) {
    const f = focused(t);
    if (f && f.c.cid) {
      if (previewCover.textContent !== f.c.name) {
        previewCover.textContent = f.c.name;
      }
      preview.show(f.c.cid);
    }
    if (remindLabel) {
      remindLabel.textContent = f && reminded(f.cell.p) ? "Remove reminder" : "Set reminder";
    }
    showArt(!preview.active() && f && f.cell.p && f.cell.p.img ? f.cell.p.img : "");
    if (!f) {
      els.details.innerHTML = "";
      return;
    }
    const { c, cell } = f;
    const chan =
      (number(c) ? '<span class="d-num">' + escapeHtml(number(c)) + "</span>" : "") +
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
      timeRange(p.start, p.end, settings.clock === "12") +
      "</span><span>" +
      duration(p.end - p.start) +
      "</span>";
    const episode = [p.sub, p.ep].filter(Boolean).join(" · ");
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
      escapeHtml(status(p.start, p.end, t, settings.clock === "12")) +
      "</span>" +
      progress +
      (reminded(p) ? '<span class="d-remind">' + BELL + "Reminder set</span>" : "") +
      (p.genre ? "<span>" + escapeHtml(p.genre) + "</span>" : "") +
      (p.access
        ? "<span>" +
          p.access
            .split(" ")
            .map((a) => '<b class="d-access">' + escapeHtml(a) + "</b>")
            .join("") +
          "</span>"
        : "") +
      "</div>" +
      '<h1 class="d-title">' +
      '<span class="d-name">' +
      escapeHtml(p.title) +
      "</span>" +
      (episode ? '<span class="d-sub">' + escapeHtml(episode) + "</span>" : "") +
      "</h1>" +
      (p.desc || p.guide
        ? '<p class="d-desc">' +
          (p.guide ? '<span class="d-guide">' + escapeHtml(p.guide) + "</span> " : "") +
          escapeHtml(p.desc) +
          "</p>"
        : "");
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
    showArt("");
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
    await Promise.all([tuner.ensureNowNext(), tuner.ensureReminders()]);
    busy = false;
    if (snapKey() !== savedKey) {
      savedKey = snapKey();
      saveSnapshot(tuner.snapshot());
    }
    render();
  }

  function enterGuide() {
    if (mode === "guide") {
      focusRow(row);
      return render();
    }
    mode = "guide";
    els.message.hidden = true;
    if (!document.hidden && settings.preview !== "off") {
      preview.start();
    }
    jumpTo(openingRow());
    render();
  }

  // Open on the channel Live TV is showing, else the one last chosen here.
  let watched: WatchedChannel | null = null;
  let moves = 0;
  let watchedRequest = 0;
  function openingRow(): number {
    const list = channels();
    const w = watched ? findWatched(list, watched) : -1;
    if (w >= 0) {
      return w;
    }
    const last = lastChannel();
    return Math.max(
      0,
      last ? list.findIndex((c) => c.id === last || (!!c.sd && c.sd.id === last)) : 0,
    );
  }
  function followWatched() {
    const request = ++watchedRequest;
    const movesBefore = moves;
    void readWatchedChannel().then((w) => {
      if (request !== watchedRequest) {
        return;
      }
      watched = w;
      // a slow reply must not pull focus away from where the viewer has already moved
      const i = w && mode === "guide" && moves === movesBefore ? findWatched(channels(), w) : -1;
      if (i >= 0) {
        jumpTo(i);
        render();
      }
    });
  }

  function queueSchedules() {
    clearTimeout(scheduleTimer);
    scheduleTimer = window.setTimeout(pump, SCHEDULE_DELAY_MS);
  }
  function pump() {
    if (document.hidden || mode !== "guide") {
      return;
    }
    const list = channels();
    const order = [row];
    for (let r = top; r < Math.min(list.length, top + lay.rows); r++) {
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
        render();
      });
    }
  }

  function focusRow(r: number) {
    const n = channels().length;
    row = Math.max(0, Math.min(n - 1, r));
    if (row < top) {
      top = row;
    }
    if (row >= top + lay.rows) {
      top = row - lay.rows + 1;
    }
    top = Math.max(0, Math.min(top, Math.max(0, n - lay.rows)));
  }
  function jumpTo(r: number) {
    focusRow(r);
    top = Math.max(0, Math.min(row, channels().length - lay.rows));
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
    const is = (c: Channel) => c.n === want || String(c.major) === want;
    const find = () => channels().findIndex((c) => is(c) || (!!c.sd && is(c.sd)));
    let i = find();
    // a channel outside the favourites, or a hidden radio station, shows more channels to reach it
    if (i < 0 && tuner.channels().some(is)) {
      if (group) {
        setGroup("");
        i = find();
      }
      if (i < 0 && !showAll) {
        setShowAll(true);
        i = find();
      }
    }
    if (i < 0) {
      return toast("No channel " + want);
    }
    moves++;
    jumpTo(i);
    render();
  }

  async function watch() {
    const f = focused(nowS());
    if (!f || tuning) {
      return;
    }
    if (settings.ok === "stay" && preview.active() && f.c.cid) {
      preview.adopt(f.c.cid);
      setLastChannel(f.c.id);
      return toast("Watching " + f.c.name, 2000);
    }
    tuning = true;
    toast("Opening " + f.c.name + "…", 10_000);
    preview.keep(true);
    const r = await tuner.tune(f.c.id);
    tuning = false;
    if (!r.ok) {
      preview.keep(false);
    }
    if (r.ok) {
      setLastChannel(f.c.id);
      // close once Live TV is in front (closing at once can race the switch); the timeout covers a TV that never hides us
      closeWhenHidden();
    } else {
      toast("Couldn’t switch to " + f.c.name + ": " + (r.error || "unknown error"), 5000);
    }
  }

  let reminding = false;
  async function toggleReminder() {
    const t = nowS();
    const f = focused(t);
    const p = f && f.cell.p;
    if (!f || !p || reminding) {
      return;
    }
    if (p.start <= t) {
      return toast("This programme has already started");
    }
    if (!p.remind) {
      return toast(
        "A reminder needs LG’s online listing, which doesn’t reach this programme yet",
        4000,
      );
    }
    const on = reminded(p);
    reminding = true;
    toast(on ? "Cancelling the reminder…" : "Setting a reminder…", 10_000);
    const r = on ? await tuner.cancelReminder(p) : await tuner.remind(f.c.id, p);
    reminding = false;
    if (r.ok) {
      toast(on ? "Reminder cancelled" : "Reminder set for " + p.title);
    } else {
      toast(
        "Couldn’t " + (on ? "cancel" : "set") + " the reminder: " + (r.error || "unknown error"),
        5000,
      );
    }
    render();
  }

  // Back or Exit: put Live TV back on its channel first, as the preview may have moved the tuner
  let leaving = false;
  function leave() {
    if (leaving) {
      return;
    }
    leaving = true;
    void preview.restore().then(() => {
      preview.stop();
      window.close();
    });
  }

  let closing = false;
  let closeTimer = 0;
  function closeWhenHidden() {
    closing = true;
    if (document.hidden) {
      return window.close();
    }
    closeTimer = window.setTimeout(() => window.close(), CLOSE_FALLBACK_MS);
  }

  /** OK, from the key or (with the Magic Remote pointer showing, which turns OK into a click) a click anywhere. */
  function ok() {
    if (mode === "error") {
      mode = "loading";
      showMessage("Loading channels…", "", "");
      followWatched();
      void refresh();
    } else if (screen.isOpen()) {
      screen.key(KEY.OK);
      render();
    } else if (mode === "guide") {
      if (digits) {
        commitDigits();
      } else {
        void watch();
      }
    }
  }

  const screen = createSettingsScreen(
    requireElement(root, "settings"),
    () => settings,
    (next) => applySettings(next),
  );

  function onKey(e: KeyboardEvent) {
    const k = e.keyCode;
    if (screen.isOpen()) {
      e.preventDefault();
      screen.key(k);
      return render();
    }
    if (k === KEY.BACK || k === KEY.ESCAPE) {
      e.preventDefault();
      if (digits) {
        cancelDigits();
      } else {
        leave();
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
        top = Math.max(0, top - lay.rows);
        focusRow(row - lay.rows);
        break;
      case KEY.CH_DOWN:
        top = Math.min(Math.max(0, channels().length - lay.rows), top + lay.rows);
        focusRow(row + lay.rows);
        break;
      case KEY.LEFT:
      case KEY.RIGHT:
        if (c) {
          view = moveHorizontal(cellsOf(c, t), view, k === KEY.RIGHT ? 1 : -1, t, lay.span);
        }
        break;
      case KEY.RED:
        view = atNow(t);
        break;
      case KEY.BLUE:
        screen.open();
        break;
      case KEY.GREEN:
        cycleGroup();
        break;
      case KEY.YELLOW:
        void toggleReminder();
        break;
      default:
        return;
    }
    moves++;
    e.preventDefault();
    render();
  }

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

  if (document.fonts) {
    const refit = () => {
      forgetTitleWidths();
      render();
    };
    void document.fonts.ready.then(refit);
    document.fonts.addEventListener("loadingdone", refit);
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
    if (document.hidden) {
      // another app came in front (Home, Input): hand the tuner back on Live TV's channel
      void preview.restore().then(() => {
        if (document.hidden) {
          preview.stop();
        }
      });
    } else {
      if (mode === "guide" && settings.preview !== "off") {
        preview.start();
      }
      onTick();
    }
  });
  // With handlesRelaunch, webOS leaves bringing the window forward to the app.
  document.addEventListener("webOSRelaunch", () => {
    // reopened just after tuning: stay open
    closing = false;
    leaving = false;
    clearTimeout(closeTimer);
    preview.rebase();
    cancelDigits();
    screen.close();
    bringToFront();
    view = atNow(nowS());
    followWatched();
    onTick();
  });

  return {
    start() {
      if (channels().length) {
        enterGuide();
      } else {
        showMessage("Loading channels…", "", "");
      }
      setActive(true);
      followWatched();
      void refresh();
    },
  };
}
