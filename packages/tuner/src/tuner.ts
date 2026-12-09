// Channels and programmes of the TV's own tuner, read from the services LG's own guide uses.
// Ported from CleanYourTV's tuner add-on (addons/catalog/tuner/tuner.js, MIT); the way of asking is from Tech-Dex
// (CleanYourTV pull request 144). See THIRD_PARTY_NOTICES.md.
//
//   channels    luna://com.webos.service.iepg/getChannelList (channelMode ["Tuner"]). The reply is rows (values) plus the
//               column of each field (names), so columns are looked up, never assumed.
//   programmes  luna://com.webos.epgdb/find, kinds ...programPF:4 (now and next for every channel, one or two calls) and
//               ...programSCH:4 (the schedule). epgdb only answers com.webos.service.iepg, returns at most 500 rows a call
//               (more with the `next` page key) and can only select by signalChannelId: no time range. The whole schedule
//               is some 30000 rows, so it's read per channel, when that channel is on screen, and kept for half an hour.
// Channels and programmes are joined by signalChannelId. Times are seconds since 1970 (UTC).

import { IEPG, isLogoPath, NotWebOSError, RootUnavailableError, type Luna, type LunaReply } from './bridge.ts';

const KIND = 'com.webos.service.legacybroadcast.';
const PAGE = 500; // epgdb refuses a larger limit
const MAX_PAGES = 12;
export const FRESH_MS = 30 * 60 * 1000;
const RETRY_MS = 60 * 1000; // a refusing service isn't asked again on every key press
const BEFORE_S = 2 * 3600; // programmes that ended more than 2 hours ago are dropped
const AFTER_S = 72 * 3600;
const DESCRIPTION_MAX = 600;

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

type ErrorKind = 'platform' | 'root' | 'empty' | 'service';
export interface TunerError {
  kind: ErrorKind;
  message: string;
}

export interface Snapshot {
  channels: Channel[];
  channelsAt: number;
  pf: Record<string, Programme[]>;
  pfAt: number;
}

/** "2026,11,03,08,30,00" (the TV's own format) -> seconds since 1970, or 0. */
export function parseTime(s: unknown): number {
  const m = /^(\d{4}),(\d{1,2}),(\d{1,2}),(\d{1,2}),(\d{1,2}),(\d{1,2})$/.exec(String(s || ''));
  return m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000) : 0;
}

/** A getChannelList reply -> channels in the order the viewer sees (major, minor, then name). */
export function parseChannels(r: LunaReply | null | undefined): Channel[] {
  if (!r || !Array.isArray(r.values) || !r.names || typeof r.names !== 'object') return [];
  const c = r.names as Record<string, number>;
  const out: Channel[] = [];
  const seen: Record<string, boolean> = {};
  const num = (v: unknown) => (typeof v === 'number' ? v : parseInt(String(v), 10) || 0);
  for (const row of r.values as unknown[]) {
    if (!Array.isArray(row)) continue;
    const id = row[c.signalChannelId];
    const name = row[c.channelName];
    if (!id || !name || seen[id]) continue;
    seen[id] = true;
    out.push({
      id: String(id),
      cid: String(row[c.channelId] || ''),
      n: String(row[c.channelNumber] || ''),
      major: num(row[c.majorNumber]),
      minor: num(row[c.minorNumber]),
      name: String(name),
      logo: isLogoPath(String(row[c.imgUrl] || '')) ? String(row[c.imgUrl]) : '',
    });
  }
  out.sort((a, b) => a.major - b.major || a.minor - b.minor || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return out;
}

/** One epgdb row -> a programme, or null (no title, no or backwards times, or outside from..to). */
export function parseProgramme(p: Record<string, unknown>, from: number, to: number): Programme | null {
  const start = parseTime(p.startTime);
  const end = parseTime(p.endTime);
  if (!start || end <= start || end <= from || start >= to || !p.programName) return null;
  return {
    start,
    end,
    title: String(p.programName),
    desc: String(p.description || '').slice(0, DESCRIPTION_MAX),
    genre: String(p.genre || ''),
  };
}

/** Lists of several kinds -> one list, one programme per start time, by start. */
export function merge(lists: Programme[][]): Programme[] {
  const seen: Record<number, boolean> = {};
  const out: Programme[] = [];
  for (const l of lists)
    for (const x of l)
      if (!seen[x.start]) {
        seen[x.start] = true;
        out.push(x);
      }
  return out.sort((a, b) => a.start - b.start);
}

function classify(e: unknown): TunerError {
  const message = String((e && (e as Error).message) || e);
  if (e instanceof NotWebOSError) return { kind: 'platform', message };
  if (e instanceof RootUnavailableError) return { kind: 'root', message };
  if (e instanceof EmptyError) return { kind: 'empty', message };
  return { kind: 'service', message };
}
class EmptyError extends Error {}

/** One cached read: its value, when it last succeeded (0: never), and when it may be read again. */
interface Cached<T> {
  value: T;
  at: number;
  until: number;
  busy: Promise<void> | null;
  error: TunerError | null;
}
const cached = <T>(value: T): Cached<T> => ({ value, at: 0, until: 0, busy: null, error: null });

export type ScheduleState = 'loaded' | 'failed' | 'pending';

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
  channels(): Channel[];
  programmes(id: string): Programme[];
  tune(id: string): Promise<{ ok: boolean; error?: string }>;
  error(): TunerError | null;
  pfError(): TunerError | null;
}

export function createTuner(opts: { luna: Luna; now?: () => number }): Tuner {
  const luna = opts.luna;
  const now = opts.now || (() => Date.now());
  const channels = cached<Channel[]>([]);
  const pf = cached<Record<string, Programme[]>>({});
  const sched: Record<string, Cached<Programme[]>> = {};

  // fresh: read successfully less than FRESH_MS ago, or failed less than RETRY_MS ago (a clock that went back is stale)
  const fresh = (c: Cached<unknown>) => c.at <= now() && now() < c.until;
  function load<T>(c: Cached<T>, read: () => Promise<T>): Promise<void> {
    if (c.busy) return c.busy;
    if (fresh(c)) return Promise.resolve();
    c.busy = read()
      .then(
        v => {
          c.value = v;
          c.at = now();
          c.until = c.at + FRESH_MS;
          c.error = null;
        },
        e => {
          // the old value stays; asked again in a minute, not on every key press
          c.error = classify(e);
          c.until = now() + RETRY_MS;
        }
      )
      .then(() => {
        c.busy = null;
      });
    return c.busy;
  }

  const ask = (uri: string, payload: object) => luna(uri, payload, { appId: IEPG, wait: 15000 });
  const range = () => {
    const t = Math.floor(now() / 1000);
    return { from: t - BEFORE_S, to: t + AFTER_S };
  };

  // every row of a query, page by page (the page key goes back in the query)
  async function rows(query: object, each: (p: Record<string, unknown>) => void) {
    let page = '';
    for (let i = 0; i < MAX_PAGES; i++) {
      const q: Record<string, unknown> = Object.assign({ limit: PAGE }, query);
      if (page) q.page = page;
      const r = await ask('luna://com.webos.epgdb/find', { query: q });
      if (!r || r.returnValue === false) throw new Error((r && r.errorText) || 'epgdb gave no answer');
      const results = (Array.isArray(r.results) ? r.results : []) as Record<string, unknown>[];
      for (const p of results) each(p);
      if (!r.next || !results.length) return;
      page = String(r.next);
    }
  }

  async function loadChannels(): Promise<Channel[]> {
    const requestField = ['channelId', 'channelNumber', 'channelName', 'signalChannelId', 'majorNumber', 'minorNumber', 'channelMode'];
    const get = async (attribute: object[]) => {
      const r = await ask('luna://com.webos.service.iepg/getChannelList', {
        dataType: 0,
        sort: 0,
        attribute,
        channelGroup: ['All'],
        channelMode: ['Tuner'],
        requestField,
        format: 1,
      });
      if (r && r.returnValue === false) throw new Error(r.errorText || 'the channel list service refused');
      return r;
    };
    // the filter LG's guide uses: not skipped, not hidden; everything if that leaves nothing
    let list = parseChannels(
      await get([
        { filterType: 'skipped', value: false },
        { filterType: 'Invisible', value: false },
      ])
    );
    if (!list.length) list = parseChannels(await get([]));
    if (!list.length) throw new EmptyError('the tuner has no channels');
    return list;
  }

  const ensureChannels = () => load(channels, loadChannels);

  // now and next for every channel (one or two calls)
  const ensureNowNext = () =>
    load(pf, async () => {
      const w = range();
      const by: Record<string, Programme[]> = {};
      await rows({ from: KIND + 'programPF:4' }, p => {
        const x = parseProgramme(p, w.from, w.to);
        if (x) (by[String(p.signalChannelId)] = by[String(p.signalChannelId)] || []).push(x);
      });
      return by;
    });

  // the schedule of one channel
  function ensureSchedule(id: string): Promise<void> {
    if (!channels.value.some(c => c.id === id)) return Promise.resolve();
    const c = (sched[id] = sched[id] || cached<Programme[]>([]));
    return load(c, async () => {
      const w = range();
      const got: Programme[] = [];
      await rows({ from: KIND + 'programSCH:4', where: [{ prop: 'signalChannelId', op: '=', val: id }] }, p => {
        const x = parseProgramme(p, w.from, w.to);
        if (x) got.push(x);
      });
      return got.sort((a, b) => a.start - b.start);
    });
  }

  async function tune(id: string) {
    const c = channels.value.filter(x => x.id === id)[0];
    if (!c || !c.cid) return { ok: false, error: 'unknown channel' };
    try {
      const r = await luna(
        'luna://com.webos.applicationManager/launch',
        { id: 'com.webos.app.livetv', params: { id: 'channelChange', channelId: c.cid } },
        { wait: 5000 }
      );
      return r && r.returnValue !== false ? { ok: true } : { ok: false, error: String((r && r.errorText) || 'Live TV refused') };
    } catch (e) {
      return { ok: false, error: String((e && (e as Error).message) || e) };
    }
  }

  const validList = (l: unknown): l is Programme[] => Array.isArray(l) && l.every(x => x && typeof x.start === 'number' && typeof x.end === 'number' && typeof x.title === 'string');

  return {
    // a snapshot counts as read at its own times, so it's refreshed once those are stale
    hydrate(s) {
      if (Array.isArray(s.channels) && s.channels.length) {
        // a logo the reader won't accept (or none, from an older snapshot) shows the name
        // Object.assign, not spread: esbuild's spread helper needs Object.getOwnPropertyDescriptors (Chrome 54+)
        channels.value = s.channels.map(c => Object.assign({}, c, { logo: typeof c.logo === 'string' && isLogoPath(c.logo) ? c.logo : '' }));
        channels.at = s.channelsAt || 0;
        channels.until = channels.at + FRESH_MS;
      }
      if (s.pf && typeof s.pf === 'object') {
        const by: Record<string, Programme[]> = {};
        for (const id of Object.keys(s.pf)) if (validList(s.pf[id])) by[id] = s.pf[id];
        pf.value = by;
        pf.at = s.pfAt || 0;
        pf.until = pf.at + FRESH_MS;
      }
    },
    snapshot: () => ({ channels: channels.value, channelsAt: channels.at, pf: pf.value, pfAt: pf.at }),
    ensureChannels,
    ensureNowNext,
    ensureSchedule,
    scheduleDue: id => !sched[id] || (!sched[id].busy && !fresh(sched[id])),
    scheduleState: id => {
      const c = sched[id];
      return c && c.at ? 'loaded' : c && c.error ? 'failed' : 'pending';
    },
    channels: () => channels.value,
    programmes: id => merge([(sched[id] && sched[id].value) || [], pf.value[id] || []]),
    tune,
    error: () => channels.error,
    pfError: () => pf.error,
  };
}
