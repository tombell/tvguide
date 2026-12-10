import { IEPG, isLogoPath, NotWebOSError, RootUnavailableError } from "./bridge.ts";
import type { Luna, LunaPayload, LunaReply, WatchedChannel } from "./bridge.ts";
import type { ChannelAttribute, EpgdbQuery, RawProgramme, ReservationTime } from "./luna.ts";

const KIND = "com.webos.service.legacybroadcast.";
const PAGE = 500; // epgdb refuses a larger limit
const MAX_PAGES = 12;
export const FRESH_MS = 30 * 60 * 1000;
const RETRY_MS = 60 * 1000;
// reminders can also be set in LG's own guide and vanish once they fire, so they're re-read more often
const REMINDERS_FRESH_MS = 2 * 60 * 1000;
const RESERVATIONS = "luna://com.webos.service.tvReservationAgent/";
// LG marks its online listings 3 (the BBC and Channel 4 here) or 2 (ITV); the broadcast schedule is 1
const ONLINE = [2, 3];
const LOCAL_TIME = /^\d{4},\d{1,2},\d{1,2},\d{1,2},\d{1,2},\d{1,2}$/;
const BEFORE_S = 2 * 3600;
// The broadcast schedule covers about 7 days once the TV has collected it, which took under 3 hours after a restart.
const AFTER_S = 7 * 24 * 3600;
// LG's online listings reach under a day ahead, and asking it for a week took 0.6 s a channel instead of 0.26 s.
const ONLINE_AFTER_S = 48 * 3600;
const DESCRIPTION_MAX = 600;
const ZONE_S = 14 * 3600; // iepg takes local times: widen by max UTC offset to cover any time zone
const ACCESS = ["S", "AD", "SL"];
const HD_SERVICE = 25; // DVB "H.264/AVC HD digital television"
const ACCESS_SUFFIX = /\s*\[((?:S|AD|SL|HD)(?:,(?:S|AD|SL|HD))*)\]$/;
const EPISODE_SUFFIX = /\s*\(S(\d+) Ep(\d+)(?:\/(\d+))?\)$/; // Channel 4: "(S4 Ep34/35)"
const EPISODE_PREFIX = /^(\d+)\/(\d+)\.\s*/;
const IMAGE_URL = /^https?:\/\/[^\s"'<>]{1,500}$/;
const DATE = /^\d{1,2}\/\d{1,2}\/\d{4}$/;
const DATE_SUFFIX = /:\s*\d{1,2}\/\d{1,2}\/\d{4}$/;

export interface Channel {
  id: string;
  cid: string;
  n: string;
  major: number;
  minor: number;
  name: string;
  logo: string;
  /** LG's code for the channel, e.g. "bbc_one_north_west_1"; a hash or "" for most. */
  code?: string;
  /** An HD service (DVB service type 25). */
  hd?: boolean;
  /** A radio station or data service, which the guide hides unless asked to show everything. */
  radio?: boolean;
  /** Set by preferHd: the SD channel this HD one stands in for, whose number it shows. */
  sd?: Channel;
  /** The favourite groups ("A" to "H") the channel is in, each with its place in the group. */
  fav?: Favourites;
}

export interface Favourites {
  [group: string]: number;
}

/** One of LG's eight favourite lists, with the name the viewer gave it ("Favorite 1" until renamed). */
export interface FavouriteGroup {
  id: string;
  name: string;
}

export const GROUPS = ["A", "B", "C", "D", "E", "F", "G", "H"];
const GROUP_PLACE = [
  "favoriteIdxA",
  "favoriteIdxB",
  "favoriteIdxC",
  "favoriteIdxD",
  "favoriteIdxE",
  "favoriteIdxF",
  "favoriteIdxG",
  "favoriteIdxH",
] as const;

export interface Programme {
  start: number;
  end: number;
  title: string;
  desc: string;
  genre: string;
  /** Episode title or series, e.g. "Series 3: Chesney Hawkes". */
  sub?: string;
  /** e.g. "Episode 5 of 6" or "Series 2, episode 79". */
  ep?: string;
  /** Access services, space-separated from S (subtitles), AD (audio description) and SL (signed). */
  access?: string;
  /** Content warning, e.g. "Strong language". */
  guide?: string;
  /** A picture of the programme on the web: the BBC's own, or Gracenote's through LG's servers. */
  img?: string;
  /** What a reminder needs: LG's online listing id and local times ("YYYY,MM,DD,hh,mm,ss"). */
  remind?: { id: string; from: string; to: string };
}

type ErrorKind = "platform" | "root" | "empty" | "service";
export interface TunerError {
  kind: ErrorKind;
  message: string;
}

export interface Snapshot {
  channels: Array<Channel>;
  channelsAt: number;
  groups?: Array<FavouriteGroup>;
  pf: Record<string, Array<Programme>>;
  pfAt: number;
}

export function parseTime(s: unknown): number {
  const m = /^(\d{4}),(\d{1,2}),(\d{1,2}),(\d{1,2}),(\d{1,2}),(\d{1,2})$/.exec(String(s || ""));
  return m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000) : 0;
}

function num(v: unknown): number {
  return typeof v === "number" ? v : Number.parseInt(String(v), 10) || 0;
}

function two(n: number): string {
  return (n < 10 ? "0" : "") + n;
}

type Cell = string | number | boolean | null | Array<string>;

function col(row: Array<Cell>, idx: number | undefined): Cell | undefined {
  return idx === undefined ? undefined : row[idx];
}

export function parseChannels(r: LunaReply | null | undefined): Array<Channel> {
  if (!r || !Array.isArray(r.values) || !r.names || typeof r.names !== "object") {
    return [];
  }
  const c = r.names;
  const out: Array<Channel> = [];
  const seen = new Set<string>();
  for (const row of r.values) {
    if (!Array.isArray(row)) {
      continue;
    }
    const rawId = col(row, c.signalChannelId);
    const rawName = col(row, c.channelName);
    if (!rawId || !rawName) {
      continue;
    }
    const id = String(rawId);
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const imgUrl = String(col(row, c.imgUrl) || "");
    const ch: Channel = {
      id,
      cid: String(col(row, c.channelId) || ""),
      n: String(col(row, c.channelNumber) || ""),
      major: num(col(row, c.majorNumber)),
      minor: num(col(row, c.minorNumber)),
      name: String(rawName),
      logo: isLogoPath(imgUrl) ? imgUrl : "",
      code: String(col(row, c.chanCode) || ""),
      hd: num(col(row, c.serviceType)) === HD_SERVICE,
    };
    if (col(row, c.Radio) === true || col(row, c.Data) === true) {
      ch.radio = true;
    }
    const groups = col(row, c.favoriteGroup);
    if (Array.isArray(groups)) {
      const fav: Favourites = {};
      GROUPS.forEach((g, i) => {
        if (groups.indexOf(g) >= 0) {
          fav[g] = num(col(row, c[GROUP_PLACE[i]]));
        }
      });
      if (Object.keys(fav).length) {
        ch.fav = fav;
      }
    }
    out.push(ch);
  }
  out.sort(
    (a, b) =>
      a.major - b.major || a.minor - b.minor || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return out;
}

export function parseGroups(r: LunaReply | null | undefined): Array<FavouriteGroup> {
  const out: Array<FavouriteGroup> = [];
  for (const g of r && Array.isArray(r.channelGroupList) ? r.channelGroupList : []) {
    const id = String((g && g.channelGroupName) || "");
    if (g && g.isFavoriteGroup && GROUPS.indexOf(id) >= 0) {
      out.push({ id, name: String(g.userEditedName || id) });
    }
  }
  return out;
}

/** TV channels only: no radio stations or data services. */
export function tvOnly(channels: Array<Channel>): Array<Channel> {
  return channels.filter((c) => !c.radio);
}

/** The channels in a favourite group, in the group's order; an HD row counts if its SD twin is in the group. */
export function inGroup(channels: Array<Channel>, group: string): Array<Channel> {
  const placed: Array<{ c: Channel; at: number }> = [];
  for (const c of channels) {
    const fav =
      c.fav && group in c.fav ? c.fav : c.sd && c.sd.fav && group in c.sd.fav ? c.sd.fav : null;
    if (fav) {
      placed.push({ c, at: fav[group] });
    }
  }
  return placed.sort((a, b) => a.at - b.at).map((x) => x.c);
}

const sameName = (s: string) => s.toLowerCase().replace(/\s*hd$/, "");

/**
 * One row per channel: an HD channel that carries an SD one's programmes takes the SD one's place, and keeps it in
 * `sd`. Pairs are found by name ("ITV1 HD" for "ITV1") or LG's code ("bbc_one_north_west_hd_1" for
 * "bbc_one_north_west_1", whose names "BBC ONE NWstHD" and "BBC ONE N West" don't match).
 */
export function preferHd(channels: Array<Channel>): Array<Channel> {
  const hdFor = new Map<string, Channel>();
  for (const h of channels) {
    if (!h.hd) {
      continue;
    }
    const code = (h.code || "").replace(/_hd(_\d+)$/, "$1");
    const sd = channels.find(
      (c) =>
        !c.hd &&
        !hdFor.has(c.id) &&
        ((code !== h.code && c.code === code) || sameName(c.name) === sameName(h.name)),
    );
    if (sd) {
      hdFor.set(sd.id, h);
    }
  }
  const replaced = new Set<string>();
  hdFor.forEach((h) => replaced.add(h.id));
  const out: Array<Channel> = [];
  for (const c of channels) {
    const h = hdFor.get(c.id);
    if (h) {
      out.push(Object.assign({}, h, { sd: c }));
    } else if (!replaced.has(c.id)) {
      out.push(c);
    }
  }
  return out;
}

/** The row of the channel Live TV is on: its channel ID starts <medium>_<physical>_<major>_<minor>_. */
export function findWatched(channels: Array<Channel>, w: WatchedChannel): number {
  const key = "_" + w.physical + "_" + w.major + "_" + w.minor + "_";
  const isKey = (c: Channel) => {
    const at = c.cid.indexOf("_");
    return at > 0 && c.cid.slice(at, at + key.length) === key;
  };
  const isNumber = (c: Channel) => c.major === w.major && c.minor === w.minor;
  const exact = channels.findIndex((c) => isKey(c) || (!!c.sd && isKey(c.sd)));
  if (exact >= 0) {
    return exact;
  }
  return channels.findIndex((c) => isNumber(c) || (!!c.sd && isNumber(c.sd)));
}

export function parseProgramme(p: RawProgramme, from: number, to: number): Programme | null {
  const start = parseTime(p.startTime);
  const end = parseTime(p.endTime);
  if (!start || end <= start || end <= from || start >= to || !p.programName) {
    return null;
  }
  const title = String(p.programName);
  let desc = String(p.description || "").trim();

  // UK descriptions end with the access services, e.g. "[AD,S]", which the broadcast database rows also carry
  const has = new Set<string>();
  // HD channels add a second marker: "[S] [HD]"
  for (let marks = ACCESS_SUFFIX.exec(desc); marks; marks = ACCESS_SUFFIX.exec(desc)) {
    marks[1].split(",").forEach((m) => has.add(m));
    desc = desc.slice(0, marks.index).trim();
  }
  if (p.isSubtitle === true) {
    has.add("S");
  }
  if (p.isAD === true) {
    has.add("AD");
  }
  if (p.isSignLanguage === true) {
    has.add("SL");
  }
  const access = ACCESS.filter((a) => has.has(a)).join(" ");

  let sub = String(p.programSubTitle || "").trim();
  sub = DATE.test(sub) ? "" : sub.replace(DATE_SUFFIX, "");
  if (sub === title) {
    sub = "";
  }

  // the broadcaster's "5/6." beats LG's season and episode numbers, which don't always agree with it
  let ep = "";
  const n = EPISODE_PREFIX.exec(desc);
  const c4 = EPISODE_SUFFIX.exec(desc);
  if (n) {
    ep = "Episode " + n[1] + " of " + n[2];
    desc = desc.slice(n[0].length);
  } else if (c4) {
    ep = "Series " + c4[1] + ", episode " + c4[2] + (c4[3] ? " of " + c4[3] : "");
    desc = desc.slice(0, c4.index);
  } else {
    const season = Number(p.seasonNo) || 0;
    const episode = Number(p.epsdNo) || 0;
    if (season > 0 && episode > 0) {
      ep = /\bSeries\b/i.test(sub)
        ? "Episode " + episode
        : "Series " + season + ", episode " + episode;
    }
  }

  const out: Programme = {
    start,
    end,
    title,
    desc: desc.slice(0, DESCRIPTION_MAX),
    genre: String(p.genre || p.oGenreName || ""),
  };
  // only set when present, to keep the snapshot small
  if (sub) {
    out.sub = sub;
  }
  if (ep) {
    out.ep = ep;
  }
  if (access) {
    out.access = access;
  }
  const guide = String(p.guidance || "").trim();
  if (guide) {
    out.guide = guide;
  }
  const img = String(p.imgUrl || "");
  if (IMAGE_URL.test(img)) {
    out.img = img;
  }
  const localStart = String(p.localStartTime || "");
  const localEnd = String(p.localEndTime || "");
  if (
    ONLINE.indexOf(Number(p.epgDataType)) >= 0 &&
    p.recordProgramId &&
    LOCAL_TIME.test(localStart) &&
    LOCAL_TIME.test(localEnd)
  ) {
    out.remind = { id: String(p.recordProgramId), from: localStart, to: localEnd };
  }
  return out;
}

export function formatTime(s: number): string {
  const d = new Date(s * 1000);
  return [
    d.getUTCFullYear(),
    two(d.getUTCMonth() + 1),
    two(d.getUTCDate()),
    two(d.getUTCHours()),
    two(d.getUTCMinutes()),
    two(d.getUTCSeconds()),
  ].join(",");
}

export function reservationTime(s: string): ReservationTime {
  const [year, month, day, hour, minute, second] = s.split(",").map(Number);
  return { year, month, day, hour, minute, second };
}

/** Programme id (Programme.remind.id) -> the TV's reminder id. */
export interface Reminders {
  [programmeId: string]: string;
}

export function parseReminders(r: LunaReply | null | undefined): Reminders {
  const out: Reminders = {};
  for (const x of r && Array.isArray(r.results) ? r.results : []) {
    if (x && typeof x.programId === "string" && typeof x._id === "string") {
      out[x.programId] = x._id;
    }
  }
  return out;
}

export function merge(lists: Array<Array<Programme>>): Array<Programme> {
  const out: Array<Programme> = [];
  lists.forEach((l) => {
    const kept = out.length;
    for (const x of l) {
      let dup = false;
      for (let i = 0; i < kept && !dup; i++) {
        const y = out[i];
        const overlap = Math.min(x.end, y.end) - Math.max(x.start, y.start);
        dup = x.start === y.start || overlap * 2 > x.end - x.start;
      }
      for (let i = kept; i < out.length && !dup; i++) {
        dup = out[i].start === x.start;
      }
      if (!dup) {
        out.push(x);
      }
    }
  });
  return out.sort((a, b) => a.start - b.start);
}

function errorMessage(e: unknown): string {
  if (e && typeof e === "object" && "message" in e && typeof e.message === "string") {
    return e.message;
  }
  return String(e);
}

function classify(e: unknown): TunerError {
  const message = errorMessage(e);
  if (e instanceof NotWebOSError) {
    return { kind: "platform", message };
  }
  if (e instanceof RootUnavailableError) {
    return { kind: "root", message };
  }
  if (e instanceof EmptyError) {
    return { kind: "empty", message };
  }
  return { kind: "service", message };
}
class EmptyError extends Error {}

function settleRows(
  p: Promise<Array<RawProgramme>>,
): Promise<{ rows: Array<RawProgramme>; error: unknown }> {
  return p.then(
    (rows) => ({ rows, error: null }),
    (error: unknown) => ({ rows: [], error }),
  );
}

async function both(
  online: Promise<Array<RawProgramme>> | null,
  broadcast: Promise<Array<RawProgramme>>,
): Promise<[Array<RawProgramme>, Array<RawProgramme>]> {
  const [x, y] = await Promise.all([online ? settleRows(online) : null, settleRows(broadcast)]);
  const errors = [x && x.error, y.error].filter(Boolean);
  if (errors.length && !(x && x.rows.length) && !y.rows.length) {
    throw (
      errors.filter((e) => e instanceof NotWebOSError)[0] ||
      errors.filter((e) => e instanceof RootUnavailableError)[0] ||
      errors[0]
    );
  }
  return [x ? x.rows : [], y.rows];
}

function isProgramme(x: unknown): x is Programme {
  return (
    typeof x === "object" &&
    x !== null &&
    "start" in x &&
    typeof x.start === "number" &&
    "end" in x &&
    typeof x.end === "number" &&
    "title" in x &&
    typeof x.title === "string"
  );
}

function validList(l: unknown): l is Array<Programme> {
  return Array.isArray(l) && l.every(isProgramme);
}

interface Cached<T> {
  value: T;
  at: number;
  until: number;
  busy: Promise<void> | null;
  error: TunerError | null;
}
const cached = <T>(value: T): Cached<T> => ({ value, at: 0, until: 0, busy: null, error: null });

export type ScheduleState = "loaded" | "failed" | "pending";

export interface Tuner {
  hydrate(s: Snapshot): void;
  snapshot(): Snapshot;
  ensureChannels(): Promise<void>;
  /** LG's favourite lists, read with the channels. */
  groups(): Array<FavouriteGroup>;
  ensureNowNext(): Promise<void>;
  ensureSchedule(id: string): Promise<void>;
  scheduleDue(id: string): boolean;
  scheduleState(id: string): ScheduleState;
  channels(): Array<Channel>;
  programmes(id: string): Array<Programme>;
  tune(id: string): Promise<{ ok: boolean; error?: string }>;
  /** Reminders set here or in LG's own guide. */
  reminders(): Reminders;
  ensureReminders(): Promise<void>;
  /** Sets a reminder like LG's guide does: the TV offers to switch channel when the programme starts. */
  remind(channelId: string, p: Programme): Promise<{ ok: boolean; error?: string }>;
  cancelReminder(p: Programme): Promise<{ ok: boolean; error?: string }>;
  error(): TunerError | null;
  pfError(): TunerError | null;
}

export function createTuner(opts: { luna: Luna; now?: () => number }): Tuner {
  const luna = opts.luna;
  const now = opts.now || (() => Date.now());
  const channels = cached<Array<Channel>>([]);
  const groups = cached<Array<FavouriteGroup>>([]);
  const pf = cached<Record<string, Array<Programme>>>({});
  const sched: Record<string, Cached<Array<Programme>>> = {};

  const fresh = (c: Cached<unknown>) => c.at <= now() && now() < c.until;
  function load<T>(c: Cached<T>, read: () => Promise<T>, freshMs = FRESH_MS): Promise<void> {
    if (c.busy) {
      return c.busy;
    }
    if (fresh(c)) {
      return Promise.resolve();
    }
    c.busy = read()
      .then(
        (v) => {
          c.value = v;
          c.at = now();
          c.until = c.at + freshMs;
          c.error = null;
        },
        (error: unknown) => {
          c.error = classify(error);
          c.until = now() + RETRY_MS;
        },
      )
      .then(() => {
        c.busy = null;
      });
    return c.busy;
  }

  const ask = (uri: string, payload: LunaPayload) =>
    luna(uri, payload, { appId: IEPG, wait: 15_000 });
  const range = () => {
    const t = Math.floor(now() / 1000);
    return { from: t - BEFORE_S, to: t + AFTER_S };
  };

  async function rows(query: EpgdbQuery): Promise<Array<RawProgramme>> {
    const all: Array<RawProgramme> = [];
    let page = "";
    for (let i = 0; i < MAX_PAGES; i++) {
      const q: EpgdbQuery = Object.assign({ limit: PAGE }, query);
      if (page) {
        q.page = page;
      }
      const r = await ask("luna://com.webos.epgdb/find", { query: q });
      if (!r || r.returnValue === false) {
        throw new Error((r && r.errorText) || "epgdb gave no answer");
      }
      const results = Array.isArray(r.results) ? r.results : [];
      all.push(...results);
      if (!r.next || !results.length) {
        return all;
      }
      page = String(r.next);
    }
    return all;
  }

  async function loadChannels(): Promise<Array<Channel>> {
    const requestField = [
      "channelId",
      "channelNumber",
      "channelName",
      "signalChannelId",
      "majorNumber",
      "minorNumber",
      "channelMode",
      "imgUrl",
      "chanCode",
      "serviceType",
      "Radio",
      "Data",
      "favoriteGroup",
      ...GROUP_PLACE,
    ];
    const get = async (attribute: Array<ChannelAttribute>) => {
      const r = await ask("luna://com.webos.service.iepg/getChannelList", {
        dataType: 0,
        sort: 0,
        attribute,
        channelGroup: ["All"],
        channelMode: ["Tuner"],
        requestField,
        format: 1,
      });
      if (r && r.returnValue === false) {
        throw new Error(r.errorText || "the channel list service refused");
      }
      return r;
    };
    let list = parseChannels(
      await get([
        { filterType: "skipped", value: false },
        { filterType: "Invisible", value: false },
      ]),
    );
    if (!list.length) {
      list = parseChannels(await get([]));
    }
    if (!list.length) {
      throw new EmptyError("the tuner has no channels");
    }
    return list;
  }

  const loadGroups = async () =>
    parseGroups(await ask("luna://com.webos.service.iepg/getFavoriteGroupList", {}));
  // a channel list read again also re-reads favourites the viewer edited in LG's channel list
  const ensureChannels = () =>
    Promise.all([load(channels, loadChannels), load(groups, loadGroups)]).then(() => undefined);

  async function events(
    method: "getCurrentNextEventList" | "getEventList",
    payload: LunaPayload,
  ): Promise<Array<RawProgramme>> {
    const r = await ask(
      "luna://com.webos.service.iepg/" + method,
      Object.assign({ dataType: 0 }, payload),
    );
    if (!r || r.returnValue === false) {
      throw new Error((r && r.errorText) || "the guide service gave no answer");
    }
    return Array.isArray(r.programList) ? r.programList : [];
  }

  const ensureNowNext = () =>
    load(pf, async () => {
      const w = range();
      const ids = channels.value.map((c) => c.cid).filter(Boolean);
      const [online, broadcast] = await both(
        ids.length ? events("getCurrentNextEventList", { channelId: ids }) : null,
        rows({ from: KIND + "programPF:4" }),
      );
      const lists: Record<string, Array<Array<Programme>>> = {};
      [online, broadcast].forEach((source, n) => {
        for (const p of source) {
          const x = parseProgramme(p, w.from, w.to);
          const id = String(p.signalChannelId || "");
          if (!x || !id) {
            continue;
          }
          const l = (lists[id] = lists[id] || [[], []]);
          l[n].push(x);
        }
      });
      const by: Record<string, Array<Programme>> = {};
      for (const id of Object.keys(lists)) {
        by[id] = merge(lists[id]);
      }
      return by;
    });

  function ensureSchedule(id: string): Promise<void> {
    const ch = channels.value.filter((c) => c.id === id)[0];
    if (!ch) {
      return Promise.resolve();
    }
    const c = (sched[id] = sched[id] || cached<Array<Programme>>([]));
    return load(c, async () => {
      const w = range();
      const [online, broadcast] = await both(
        ch.cid
          ? events("getEventList", {
              sort: 0,
              channelId: [ch.cid],
              localStartTime: formatTime(w.from - ZONE_S),
              localEndTime: formatTime(Math.min(w.to, w.from + BEFORE_S + ONLINE_AFTER_S) + ZONE_S),
            })
          : null,
        rows({
          from: KIND + "programSCH:4",
          where: [{ prop: "signalChannelId", op: "=", val: id }],
        }),
      );
      const parse = (l: Array<RawProgramme>) => {
        const parsed: Array<Programme> = [];
        for (const p of l) {
          const x = parseProgramme(p, w.from, w.to);
          if (x) {
            parsed.push(x);
          }
        }
        return parsed;
      };
      return merge([parse(online), parse(broadcast)]);
    });
  }

  const reminders = cached<Reminders>({});
  const ensureReminders = () =>
    load(
      reminders,
      async () => {
        const ids = channels.value.map((c) => c.cid).filter(Boolean);
        if (!ids.length) {
          return {};
        }
        const w = range();
        // an empty channel list finds nothing, so every channel is named
        const r = await ask("luna://com.webos.service.iepg/getReservationEventList", {
          channelId: ids,
          localStartTime: formatTime(w.from - ZONE_S),
          localEndTime: formatTime(w.to + ZONE_S),
        });
        if (!r || r.returnValue === false) {
          throw new Error((r && r.errorText) || "the reminder list gave no answer");
        }
        return parseReminders(r);
      },
      REMINDERS_FRESH_MS,
    );
  // reminders.busy may hold a read started before the change; wait for it, then read again
  async function rereadReminders() {
    await reminders.busy;
    reminders.until = 0;
    await ensureReminders();
  }
  async function reservation(method: string, payload: LunaPayload) {
    try {
      const r = await luna(RESERVATIONS + method, payload, { wait: 5000 });
      if (!r || r.returnValue === false) {
        return { ok: false, error: String((r && r.errorText) || "the TV refused") };
      }
      await rereadReminders();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }
  function remind(channelId: string, p: Programme) {
    const c = channels.value.filter((x) => x.id === channelId)[0];
    if (!c || !c.cid || !p.remind) {
      return Promise.resolve({ ok: false, error: "no listing to set a reminder from" });
    }
    // the payload LG's reminder popup sends once the viewer presses Done
    return reservation("watch/epgProgram/add", {
      scheduleType: "watching",
      channelId: c.cid,
      programId: p.remind.id,
      programIdType: "online",
      startTime: reservationTime(p.remind.from),
      endTime: reservationTime(p.remind.to),
      repeatType: "once",
      repeatedWeekday: 0,
      title: p.title,
    });
  }
  function cancelReminder(p: Programme) {
    const id = p.remind ? reminders.value[p.remind.id] : "";
    if (!id) {
      return Promise.resolve({ ok: false, error: "no reminder is set" });
    }
    return reservation("delete", { scheduleIdList: [id] });
  }

  async function tune(id: string) {
    const c = channels.value.filter((x) => x.id === id)[0];
    if (!c || !c.cid) {
      return { ok: false, error: "unknown channel" };
    }
    try {
      const r = await luna(
        "luna://com.webos.applicationManager/launch",
        { id: "com.webos.app.livetv", params: { id: "channelChange", channelId: c.cid } },
        { wait: 5000 },
      );
      return r && r.returnValue !== false
        ? { ok: true }
        : { ok: false, error: String((r && r.errorText) || "Live TV refused") };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  return {
    hydrate(s) {
      if (Array.isArray(s.channels) && s.channels.length) {
        // Object.assign, not spread: esbuild's spread helper needs Object.getOwnPropertyDescriptors (Chrome 54+)
        channels.value = s.channels.map((c) =>
          Object.assign({}, c, {
            logo: typeof c.logo === "string" && isLogoPath(c.logo) ? c.logo : "",
          }),
        );
        channels.at = s.channelsAt || 0;
        channels.until = channels.at + FRESH_MS;
      }
      if (Array.isArray(s.groups)) {
        groups.value = s.groups.filter(
          (g) => g && GROUPS.indexOf(g.id) >= 0 && typeof g.name === "string",
        );
        groups.at = s.channelsAt || 0;
        groups.until = groups.at + FRESH_MS;
      }
      if (s.pf && typeof s.pf === "object") {
        const by: Record<string, Array<Programme>> = {};
        for (const id of Object.keys(s.pf)) {
          if (validList(s.pf[id])) {
            by[id] = s.pf[id];
          }
        }
        pf.value = by;
        pf.at = s.pfAt || 0;
        pf.until = pf.at + FRESH_MS;
      }
    },
    snapshot: () => ({
      channels: channels.value,
      channelsAt: channels.at,
      groups: groups.value,
      pf: pf.value,
      pfAt: pf.at,
    }),
    ensureChannels,
    groups: () => groups.value,
    ensureNowNext,
    ensureSchedule,
    scheduleDue: (id) => !sched[id] || (!sched[id].busy && !fresh(sched[id])),
    scheduleState: (id) => {
      const c = sched[id];
      return c && c.at ? "loaded" : c && c.error ? "failed" : "pending";
    },
    channels: () => channels.value,
    programmes: (id) => merge([(sched[id] && sched[id].value) || [], pf.value[id] || []]),
    tune,
    reminders: () => reminders.value,
    ensureReminders,
    remind,
    cancelReminder,
    error: () => channels.error,
    pfError: () => pf.error,
  };
}
