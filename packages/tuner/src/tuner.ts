// Channels and programmes of the TV's own tuner, read from the services LG's own guide uses.
// Ported from CleanYourTV's tuner add-on (addons/catalog/tuner/tuner.js, MIT); the way of asking is from Tech-Dex
// (CleanYourTV pull request 144). See THIRD_PARTY_NOTICES.md.
//
//   channels    luna://com.webos.service.iepg/getChannelList (channelMode ["Tuner"]). The reply is rows (values) plus the
//               column of each field (names), so columns are looked up, never assumed.
//   programmes  from two sources, merged:
//               - LG's guide service, as LG's own guide reads it: luna://com.webos.service.iepg/getCurrentNextEventList
//                 (now and next, every channel in one call) and getEventList (one channel's schedule). It combines LG's
//                 online listings with broadcast data, so it's complete straight after the TV starts, but online data
//                 only reaches some 12 hours ahead. Asked by LG channelId, with the range in the TV's local time.
//               - The broadcast database, luna://com.webos.epgdb/find, kinds ...programPF:4 (now and next) and
//                 ...programSCH:4 (schedules, which can run days ahead once the aerial has filled them). It returns at
//                 most 500 rows a call (more with the `next` page key) and selects by signalChannelId only.
//               Both only answer com.webos.service.iepg. Schedules are read per channel, when that channel is on screen,
//               and kept for half an hour. Either source may fail or be empty; only both failing is an error.
// Channels and programmes are joined by signalChannelId. Times are seconds since 1970 (UTC).

import { IEPG, isLogoPath, NotWebOSError, RootUnavailableError } from "./bridge.ts";
import type { Luna, LunaPayload, LunaReply } from "./bridge.ts";
import type { ChannelAttribute, EpgdbQuery, RawProgramme } from "./luna.ts";

const KIND = "com.webos.service.legacybroadcast.";
const PAGE = 500; // epgdb refuses a larger limit
const MAX_PAGES = 12;
export const FRESH_MS = 30 * 60 * 1000;
const RETRY_MS = 60 * 1000; // a refusing service isn't asked again on every key press
const BEFORE_S = 2 * 3600; // programmes that ended more than 2 hours ago are dropped
const AFTER_S = 72 * 3600;
const DESCRIPTION_MAX = 600;
const ZONE_S = 14 * 3600; // iepg takes local times: a range widened by the largest UTC offset covers any time zone

export interface Channel {
  id: string; // signalChannelId: what programmes are joined by
  cid: string; // LG's channelId: what tunes it
  n: string; // the number as LG shows it
  major: number;
  minor: number;
  name: string;
  logo: string; // the path of the logo LG keeps on the TV (read with readLogos), or ''
}

export interface Programme {
  start: number;
  end: number;
  title: string;
  desc: string;
  genre: string;
}

type ErrorKind = "platform" | "root" | "empty" | "service";
export interface TunerError {
  kind: ErrorKind;
  message: string;
}

export interface Snapshot {
  channels: Array<Channel>;
  channelsAt: number;
  pf: Record<string, Array<Programme>>;
  pfAt: number;
}

/** "2026,11,03,08,30,00" (the TV's own format) -> seconds since 1970, or 0. */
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

function col(
  row: Array<string | number | boolean | null>,
  idx: number | undefined,
): string | number | boolean | null | undefined {
  return idx === undefined ? undefined : row[idx];
}

/** A getChannelList reply -> channels in the order the viewer sees (major, minor, then name). */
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
    out.push({
      id,
      cid: String(col(row, c.channelId) || ""),
      n: String(col(row, c.channelNumber) || ""),
      major: num(col(row, c.majorNumber)),
      minor: num(col(row, c.minorNumber)),
      name: String(rawName),
      logo: isLogoPath(imgUrl) ? imgUrl : "",
    });
  }
  out.sort(
    (a, b) =>
      a.major - b.major || a.minor - b.minor || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return out;
}

/** One epgdb row -> a programme, or null (no title, no or backwards times, or outside from..to). */
export function parseProgramme(p: RawProgramme, from: number, to: number): Programme | null {
  const start = parseTime(p.startTime);
  const end = parseTime(p.endTime);
  if (!start || end <= start || end <= from || start >= to || !p.programName) {
    return null;
  }
  return {
    start,
    end,
    title: String(p.programName),
    desc: String(p.description || "").slice(0, DESCRIPTION_MAX),
    genre: String(p.genre || p.oGenreName || ""),
  };
}

/** Seconds since 1970 -> "YYYY,MM,DD,hh,mm,ss" in UTC, the TV's own format. */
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

/** Lists from sources in order of preference -> one list by start. A programme that a preferred source already has,
 *  at the same start or mostly overlapping (sources can disagree by a minute or two), is left out. */
export function merge(lists: Array<Array<Programme>>): Array<Programme> {
  const out: Array<Programme> = [];
  lists.forEach((l) => {
    const kept = out.length; // compare with what earlier sources gave, not with this source's own neighbours
    for (const x of l) {
      let dup = false;
      for (let i = 0; i < kept && !dup; i++) {
        const y = out[i];
        const overlap = Math.min(x.end, y.end) - Math.max(x.start, y.start);
        dup = x.start === y.start || overlap * 2 > x.end - x.start;
      }
      // within one source, the same start twice is one programme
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

/** Both sources at once (LG's service, then epgdb; LG's is null when it can't be asked): each one's rows.
 *  A failure counts only if nothing else came back, so a source still loading after the TV starts doesn't leave
 *  half an hour of empty listings: the old data stays and the read is retried after a minute. */
async function both(
  online: Promise<Array<RawProgramme>> | null,
  broadcast: Promise<Array<RawProgramme>>,
): Promise<[Array<RawProgramme>, Array<RawProgramme>]> {
  const [x, y] = await Promise.all([online ? settleRows(online) : null, settleRows(broadcast)]);
  const errors = [x && x.error, y.error].filter(Boolean);
  if (errors.length && !(x && x.rows.length) && !y.rows.length) {
    // the most telling error: no TV, then no root, then whatever the service said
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

/** One cached read: its value, when it last succeeded (0: never), and when it may be read again. */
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
  ensureNowNext(): Promise<void>;
  ensureSchedule(id: string): Promise<void>;
  /** Whether the schedule should be (re)read now: never read, or stale, and not being read. */
  scheduleDue(id: string): boolean;
  /** loaded: read at least once; failed: never read successfully and the last try failed; pending: not read yet. */
  scheduleState(id: string): ScheduleState;
  channels(): Array<Channel>;
  programmes(id: string): Array<Programme>;
  tune(id: string): Promise<{ ok: boolean; error?: string }>;
  error(): TunerError | null;
  pfError(): TunerError | null;
}

export function createTuner(opts: { luna: Luna; now?: () => number }): Tuner {
  const luna = opts.luna;
  const now = opts.now || (() => Date.now());
  const channels = cached<Array<Channel>>([]);
  const pf = cached<Record<string, Array<Programme>>>({});
  const sched: Record<string, Cached<Array<Programme>>> = {};

  // fresh: read successfully less than FRESH_MS ago, or failed less than RETRY_MS ago (a clock that went back is stale)
  const fresh = (c: Cached<unknown>) => c.at <= now() && now() < c.until;
  function load<T>(c: Cached<T>, read: () => Promise<T>): Promise<void> {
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
          c.until = c.at + FRESH_MS;
          c.error = null;
        },
        (error: unknown) => {
          // the old value stays; asked again in a minute, not on every key press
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

  // every row of a query, page by page (the page key goes back in the query)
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
    // the filter LG's guide uses: not skipped, not hidden; everything if that leaves nothing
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

  const ensureChannels = () => load(channels, loadChannels);

  // an iepg event list (its programmes carry their own signalChannelId)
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

  // now and next for every channel: iepg in one call, epgdb in one or two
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
      } // LG's service first: it wins on the same start
      return by;
    });

  // the schedule of one channel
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
              localEndTime: formatTime(w.to + ZONE_S),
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
    // a snapshot counts as read at its own times, so it's refreshed once those are stale
    hydrate(s) {
      if (Array.isArray(s.channels) && s.channels.length) {
        // a logo the reader won't accept (or none, from an older snapshot) shows the name
        // Object.assign, not spread: esbuild's spread helper needs Object.getOwnPropertyDescriptors (Chrome 54+)
        channels.value = s.channels.map((c) =>
          Object.assign({}, c, {
            logo: typeof c.logo === "string" && isLogoPath(c.logo) ? c.logo : "",
          }),
        );
        channels.at = s.channelsAt || 0;
        channels.until = channels.at + FRESH_MS;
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
      pf: pf.value,
      pfAt: pf.at,
    }),
    ensureChannels,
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
    error: () => channels.error,
    pfError: () => pf.error,
  };
}
