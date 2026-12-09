// Development only: a fake TV that answers the same Luna calls, in the same shapes, as the real services (see tuner.ts).
// Not part of the TV build (only dev.ts imports it).

import type { Luna, LunaReply } from "./bridge.ts";
import type { EpgdbQuery, RawProgramme } from "./luna.ts";
import { parseTime } from "./tuner.ts";

const NAMES = [
  "Northlight One",
  "Northlight Two",
  "Harbour TV",
  "Channel Four Ways",
  "Five Star",
  "Meridian HD",
  "Atlas News",
  "Kestrel",
  "Lumen",
  "Orbit Kids",
  "Granite Drama",
  "Fable",
  "Quay Sport",
  "Riverside Local",
  "Cinder Films",
  "Tempo Music",
  "Vale Gold",
  "Archive",
  "Signal Shop",
  "Parliament Live",
  "Delta Docs",
  "Comet Comedy",
  "Fjord",
  "Halo +1",
  "Ivy Lifestyle",
  "Juniper",
  "Keystone",
  "Lantern",
  "Mosaic",
  "Nova Radio",
];
const SHOWS = [
  "Evening News",
  "The Long Coast",
  "Garden Hour",
  "Quiz Night",
  "Weather",
  "Antiques on Tour",
  "Midnight Film: The Glass Bridge",
  "Breakfast",
  "Cooking Simply",
  "The Inspectors",
  "Wild Islands",
  "Late Debate",
  "Football Tonight",
  "Kids Club",
  "Documentary: Rivers",
];
const STEPS = [30, 30, 60, 60, 90, 120];

const fmt = (s: number) => {
  const d = new Date(s * 1000);
  return [
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    d.getUTCDate(),
    d.getUTCHours(),
    d.getUTCMinutes(),
    d.getUTCSeconds(),
  ].join(",");
};

function isNowNext(r: RawProgramme, list: Array<RawProgramme>): boolean {
  const now = Math.floor(Date.now() / 1000);
  const i = list.findIndex((x) => parseTime(x.endTime) > now);
  return i >= 0 && (list[i] === r || list[i + 1] === r);
}

function page(all: Array<RawProgramme>, q: EpgdbQuery): LunaReply {
  const from = q.page ? Number(q.page) : 0;
  const limit = Number(q.limit) || 500;
  const results = all.slice(from, from + limit);
  return from + limit < all.length
    ? { returnValue: true, results, next: String(from + limit) }
    : { returnValue: true, results };
}

export function createMockTv(opts: { latencyMs?: number; channels?: number } = {}): Luna {
  const latency = opts.latencyMs ?? 200;
  const count = opts.channels ?? 60;
  const t0 = Math.floor(Date.now() / 1000);
  const start = t0 - (t0 % 1800) - 3 * 3600;
  const channels = Array.from({ length: count }, (_, i) => ({
    sig: String(1000 + i),
    cid: "3_" + (i + 1) + "_0_0_1234",
    major: i + 1,
    name: NAMES[i % NAMES.length] + (i >= NAMES.length ? " " + (i + 1) : ""),
  }));
  const sched: Record<string, Array<RawProgramme>> = {};
  channels.forEach((c, i) => {
    const rows: Array<RawProgramme> = [];
    // every fifth channel has no guide data, like some real ones
    if (i % 5 !== 4) {
      for (let t = start, k = i; t < t0 + 72 * 3600; k++) {
        const len = STEPS[(k * 7 + i) % STEPS.length] * 60;
        rows.push({
          signalChannelId: c.sig,
          programName: SHOWS[(k + i * 3) % SHOWS.length],
          startTime: fmt(t),
          endTime: fmt(t + len),
          description:
            k % 4
              ? "A " +
                len / 60 +
                "-minute programme, made up for development. " +
                "Lorem ipsum dolor sit amet. ".repeat(1 + (k % 6))
              : "",
          genre: k % 3 ? "Entertainment" : "",
        });
        t += len;
      }
    }
    sched[c.sig] = rows;
  });

  return (uri, payload) =>
    new Promise((resolve) => {
      setTimeout(() => {
        if (uri.endsWith("/getChannelList")) {
          resolve({
            returnValue: true,
            names: {
              channelId: 0,
              channelNumber: 1,
              channelName: 2,
              signalChannelId: 3,
              majorNumber: 4,
              minorNumber: 5,
              channelMode: 6,
            },
            values: channels.map((c) => [
              c.cid,
              String(c.major),
              c.name,
              c.sig,
              c.major,
              0,
              "Tuner",
            ]),
          });
          return;
        }
        if (uri.endsWith("/find")) {
          const q = payload.query ?? {};
          if (String(q.from).indexOf("programPF") >= 0) {
            const all: Array<RawProgramme> = [];
            for (const c of channels) {
              const list = sched[c.sig];
              all.push(...list.filter((r) => isNowNext(r, list)));
            }
            resolve(page(all, q));
            return;
          }
          const id = q.where?.[0]?.val ?? "";
          resolve(page(sched[id] || [], q));
          return;
        }
        // LG's guide service: the same programmes, asked by LG channelId
        if (uri.endsWith("/getCurrentNextEventList") || uri.endsWith("/getEventList")) {
          const now = uri.endsWith("/getCurrentNextEventList");
          const ids = payload.channelId ?? [];
          const asked = channels.filter((c) => ids.indexOf(c.cid) >= 0);
          const programList: Array<RawProgramme> = [];
          for (const c of asked) {
            const list = sched[c.sig];
            programList.push(...list.filter((r) => !now || isNowNext(r, list)));
          }
          resolve({ returnValue: true, programList });
          return;
        }
        if (uri.endsWith("/launch")) {
          // oxlint-disable-next-line no-console -- dev mock logs tune requests in the browser console
          console.log("[mock] launch", JSON.stringify(payload));
          resolve({ returnValue: true });
          return;
        }
        resolve({ returnValue: false, errorText: "mock: unknown " + uri });
      }, latency);
    });
}
