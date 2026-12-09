import assert from "node:assert/strict";
import { test } from "node:test";

import { RootUnavailableError } from "../src/bridge.ts";
import type { Luna, LunaPayload, LunaReply } from "../src/bridge.ts";
import { createTuner, FRESH_MS, merge, parseTime } from "../src/tuner.ts";

const T0 = Date.UTC(2026, 11, 9, 20, 10, 0);
const tv = (h: number, m: number) => `2026,12,09,${h},${m},00`;
const NAMES = {
  channelId: 4,
  channelNumber: 3,
  channelName: 1,
  signalChannelId: 0,
  majorNumber: 2,
  minorNumber: 5,
  imgUrl: 6,
};

/** A fake Luna that answers from handlers and records each call. */
function fake(handlers: Record<string, (p: LunaPayload) => LunaReply | Promise<LunaReply>>) {
  const calls: Array<{ uri: string; payload: LunaPayload; appId?: string }> = [];
  const luna: Luna = async (uri, payload, opts = {}) => {
    calls.push({ uri, payload, appId: opts.appId });
    const h = Object.keys(handlers).find((k) => uri.endsWith(k));
    if (!h) {
      throw new Error("unexpected " + uri);
    }
    return handlers[h](payload);
  };
  return { luna, calls };
}

const channelList = (p: LunaPayload): LunaReply =>
  p.attribute?.length
    ? { returnValue: true, names: NAMES, values: [] } // the "not skipped, not hidden" filter matches nothing on some TVs
    : {
        returnValue: true,
        names: NAMES,
        values: [
          ["s2", "BBC TWO", 2, "2", "c2", 0, ""],
          [
            "s1",
            "BBC ONE",
            1,
            "1",
            "c1",
            0,
            "/mnt/lg/cmn_data/channel_logo/minor_logo_img/bbc1_h133x100.png",
          ],
          ["s1", "BBC ONE duplicate", 1, "1", "c1", 0, ""],
          ["s3", "BBC ONE HD", 101, "101", "c3", 0, "/mnt/lg/cmn_data/../../../etc/passwd.png"],
        ],
      };

void test("reads channels in the viewer’s order, falling back to the unfiltered list", async () => {
  const { luna, calls } = fake({ "/getChannelList": channelList });
  const t = createTuner({ luna, now: () => T0 });
  await t.ensureChannels();
  assert.deepEqual(
    t.channels().map((c) => [c.id, c.name, c.cid]),
    [
      ["s1", "BBC ONE", "c1"],
      ["s2", "BBC TWO", "c2"],
      ["s3", "BBC ONE HD", "c3"],
    ],
  );
  // logos are LG's own files on the TV; any other path is dropped
  assert.deepEqual(
    t.channels().map((c) => c.logo),
    ["/mnt/lg/cmn_data/channel_logo/minor_logo_img/bbc1_h133x100.png", "", ""],
  );
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.appId === "com.webos.service.iepg"));
});

void test("a schedule is read page by page and merged with now/next without duplicates", async () => {
  const sch = [
    {
      signalChannelId: "s1",
      programName: "News",
      startTime: tv(20, 0),
      endTime: tv(20, 30),
      description: "Headlines",
    },
    { signalChannelId: "s1", programName: "Film", startTime: tv(20, 30), endTime: tv(22, 0) },
    { signalChannelId: "s1", programName: "Late", startTime: tv(22, 0), endTime: tv(23, 0) },
  ];
  const { luna, calls } = fake({
    "/getChannelList": channelList,
    "/find": ({ query }) => {
      if (query?.from?.includes("programPF")) {
        return { returnValue: true, results: sch.slice(0, 2) };
      }
      const from = Number(query?.page || 0);
      return from === 0
        ? { returnValue: true, results: sch.slice(0, 2), next: "2" }
        : { returnValue: true, results: sch.slice(2) };
    },
  });
  const t = createTuner({ luna, now: () => T0 });
  await t.ensureChannels();
  await t.ensureNowNext();
  assert.deepEqual(
    t.programmes("s1").map((p) => p.title),
    ["News", "Film"],
  );
  await t.ensureSchedule("s1");
  assert.deepEqual(
    t.programmes("s1").map((p) => [p.title, p.start]),
    [
      ["News", parseTime(tv(20, 0))],
      ["Film", parseTime(tv(20, 30))],
      ["Late", parseTime(tv(22, 0))],
    ],
  );
  assert.equal(t.programmes("s1")[0].desc, "Headlines");
  const pages = calls.filter(
    (c) => c.uri.endsWith("/find") && c.payload.query?.from?.includes("SCH"),
  );
  assert.deepEqual(
    pages.map((c) => c.payload.query?.page),
    [undefined, "2"],
  );
  assert.deepEqual(pages[0].payload.query?.where, [
    { prop: "signalChannelId", op: "=", val: "s1" },
  ]);
});

void test("LG’s guide service and the broadcast database are merged, and either one alone is enough", async () => {
  const online = [
    {
      signalChannelId: "s1",
      programName: "News (online)",
      startTime: tv(20, 0),
      endTime: tv(20, 30),
      oGenreName: "News",
    },
    { signalChannelId: "s1", programName: "Film", startTime: tv(20, 30), endTime: tv(22, 0) },
  ];
  const broadcast = [
    {
      signalChannelId: "s1",
      programName: "News (broadcast)",
      startTime: tv(20, 0),
      endTime: tv(20, 30),
    },
    { signalChannelId: "s1", programName: "Tomorrow", startTime: tv(23, 0), endTime: tv(23, 30) },
  ];
  let onlineDown = false;
  const { luna, calls } = fake({
    "/getChannelList": channelList,
    "/getCurrentNextEventList": () => ({ returnValue: true, programList: online }),
    "/getEventList": () =>
      onlineDown
        ? { returnValue: false, errorText: "no network" }
        : { returnValue: true, programList: online },
    "/find": () => ({ returnValue: true, results: broadcast }),
  });
  const t = createTuner({ luna, now: () => T0 });
  await t.ensureChannels();
  await t.ensureNowNext();
  // the same start in both: LG's service wins; each source adds what the other lacks
  assert.deepEqual(
    t.programmes("s1").map((p) => p.title),
    ["News (online)", "Film", "Tomorrow"],
  );
  assert.equal(t.programmes("s1")[0].genre, "News");
  assert.deepEqual(
    calls.find((c) => c.uri.endsWith("/getCurrentNextEventList"))?.payload.channelId,
    ["c1", "c2", "c3"],
  );

  onlineDown = true;
  await t.ensureSchedule("s1");
  assert.equal(t.scheduleState("s1"), "loaded");
  const ask = calls.find((c) => c.uri.endsWith("/getEventList"))?.payload;
  assert.deepEqual(ask?.channelId, ["c1"]);
  // the range is in local time: widened so any time zone's local "now" falls inside it
  assert.ok(parseTime(ask?.localStartTime) <= T0 / 1000 - 2 * 3600 - 14 * 3600);
  assert.ok(parseTime(ask?.localEndTime) >= T0 / 1000 + 72 * 3600 + 14 * 3600);
});

void test("a programme both sources list a minute or two apart shows once, as LG’s service has it", () => {
  const online = [
    { start: 100, end: 1900, title: "News", desc: "", genre: "" },
    { start: 1900, end: 3700, title: "Film", desc: "", genre: "" },
  ];
  const broadcast = [
    { start: 160, end: 1960, title: "News (late start)", desc: "", genre: "" },
    { start: 1960, end: 3700, title: "Film", desc: "", genre: "" },
    { start: 3700, end: 5500, title: "Late", desc: "", genre: "" },
  ];
  assert.deepEqual(
    merge([online, broadcast]).map((p) => p.title),
    ["News", "Film", "Late"],
  );
});

void test("a source failing while the other has nothing is a failure: old data stays and is retried in a minute", async () => {
  let now = T0;
  const { luna } = fake({
    "/getChannelList": channelList,
    "/getCurrentNextEventList": () => ({ returnValue: false, errorText: "no network yet" }),
    "/getEventList": () => ({ returnValue: false, errorText: "no network yet" }),
    "/find": () => ({ returnValue: true, results: [] }), // the aerial hasn't filled epgdb yet
  });
  const t = createTuner({ luna, now: () => now });
  t.hydrate({
    channels: [],
    channelsAt: 0,
    pf: { s1: [{ start: T0 / 1000, end: T0 / 1000 + 600, title: "Saved", desc: "", genre: "" }] },
    pfAt: T0 - FRESH_MS,
  });
  await t.ensureChannels();
  await t.ensureNowNext();
  assert.equal(t.pfError()?.message, "no network yet");
  assert.equal(t.programmes("s1")[0].title, "Saved");
  await t.ensureSchedule("s1");
  assert.equal(t.scheduleState("s1"), "failed");
  now += 61 * 1000;
  assert.equal(t.scheduleDue("s1"), true);
});

void test("with only epgdb to ask (no LG channel id), its failure is reported, and no root wins over other errors", async () => {
  const noCid = (p: LunaPayload): LunaReply => {
    const r = channelList(p);
    return {
      ...r,
      values: r.values?.map((v) => [v[0], v[1], v[2], v[3], "", v[5], v[6]]),
    };
  };
  const t = createTuner({
    luna: fake({
      "/getChannelList": noCid,
      "/find": () => Promise.reject(new RootUnavailableError("denied")),
    }).luna,
    now: () => T0,
  });
  await t.ensureChannels();
  await t.ensureSchedule("s1");
  assert.equal(t.scheduleState("s1"), "failed");
  await t.ensureNowNext();
  assert.equal(t.pfError()?.kind, "root");

  const both = createTuner({
    luna: fake({
      "/getChannelList": channelList,
      "/getCurrentNextEventList": () => ({ returnValue: false, errorText: "busy" }),
      "/find": () => Promise.reject(new RootUnavailableError("denied")),
    }).luna,
    now: () => T0,
  });
  await both.ensureChannels();
  await both.ensureNowNext();
  assert.equal(both.pfError()?.kind, "root");
});

void test("data is cached for half an hour; a failure keeps the old data and retries after a minute", async () => {
  let now = T0;
  let fail = false;
  const { luna, calls } = fake({
    "/getChannelList": channelList,
    "/find": () =>
      fail
        ? { returnValue: false, errorText: "busy" }
        : {
            returnValue: true,
            results: [
              {
                signalChannelId: "s1",
                programName: "News",
                startTime: tv(20, 0),
                endTime: tv(21, 0),
              },
            ],
          },
    "/getCurrentNextEventList": () =>
      fail ? { returnValue: false, errorText: "busy" } : { returnValue: true, programList: [] },
  });
  const pfCalls = () => calls.filter((c) => c.uri.endsWith("/find")).length;
  const t = createTuner({ luna, now: () => now });
  await t.ensureChannels();
  await t.ensureNowNext();
  now += FRESH_MS - 1000;
  await t.ensureNowNext();
  assert.equal(pfCalls(), 1);

  now += 2000;
  fail = true;
  await t.ensureNowNext();
  assert.equal(pfCalls(), 2);
  assert.equal(t.pfError()?.message, "busy");
  assert.equal(t.programmes("s1")[0].title, "News");
  now += 30 * 1000;
  await t.ensureNowNext();
  assert.equal(pfCalls(), 2);
  now += 31 * 1000;
  fail = false;
  await t.ensureNowNext();
  assert.equal(pfCalls(), 3);
  assert.equal(t.pfError(), null);
});

void test("errors are told apart: no root, no channels", async () => {
  const noRoot = createTuner({
    luna: fake({
      "/getChannelList": () => Promise.reject(new RootUnavailableError("Service does not exist")),
    }).luna,
  });
  await noRoot.ensureChannels();
  assert.equal(noRoot.error()?.kind, "root");

  const empty = createTuner({
    luna: fake({ "/getChannelList": () => ({ returnValue: true, names: NAMES, values: [] }) }).luna,
  });
  await empty.ensureChannels();
  assert.equal(empty.error()?.kind, "empty");
});

void test("tune opens LG Live TV on the channel’s own id", async () => {
  const { luna, calls } = fake({
    "/getChannelList": channelList,
    "/launch": () => ({ returnValue: true }),
  });
  const t = createTuner({ luna, now: () => T0 });
  await t.ensureChannels();
  assert.deepEqual(await t.tune("s2"), { ok: true });
  const launch = calls.find((c) => c.uri.endsWith("/launch"));
  assert.deepEqual(launch?.payload, {
    id: "com.webos.app.livetv",
    params: { id: "channelChange", channelId: "c2" },
  });
  assert.equal(launch?.appId, undefined);
  assert.equal((await t.tune("nope")).ok, false);
});

void test("a schedule that failed to load is reported as failed, retried after a minute, then loaded", async () => {
  let now = T0;
  let fail = true;
  const { luna } = fake({
    "/getChannelList": channelList,
    "/find": () =>
      fail
        ? { returnValue: false, errorText: "busy" }
        : {
            returnValue: true,
            results: [
              {
                signalChannelId: "s1",
                programName: "News",
                startTime: tv(20, 0),
                endTime: tv(21, 0),
              },
            ],
          },
  });
  const t = createTuner({ luna, now: () => now });
  await t.ensureChannels();
  assert.equal(t.scheduleState("s1"), "pending");
  assert.equal(t.scheduleDue("s1"), true);
  await t.ensureSchedule("s1");
  assert.equal(t.scheduleState("s1"), "failed");
  assert.equal(t.scheduleDue("s1"), false);
  now += 61 * 1000;
  assert.equal(t.scheduleDue("s1"), true);
  fail = false;
  await t.ensureSchedule("s1");
  assert.equal(t.scheduleState("s1"), "loaded");
  assert.equal(t.programmes("s1")[0].title, "News");
});

void test("a snapshot is used while fresh, refreshed when stale or from a clock that went back, and bad entries are dropped", async () => {
  let now = T0;
  const { luna, calls } = fake({
    "/getChannelList": channelList,
    "/find": () => ({ returnValue: true, results: [] }),
    "/getCurrentNextEventList": () => ({ returnValue: true, programList: [] }),
  });
  const source = createTuner({ luna, now: () => now });
  await source.ensureChannels();
  await source.ensureNowNext();
  const snap = source.snapshot();
  snap.pf = {
    s1: [{ start: 1, end: 2, title: "ok", desc: "", genre: "" }],
  };
  Reflect.set(snap.pf, "s2", "corrupt");
  snap.channels[1] = {
    ...snap.channels[1],
    logo: "file:///mnt/lg/cmn_data/channel_logo/major_logo_img/old.png",
  }; // an older build's form
  const before = calls.length;

  const t = createTuner({ luna, now: () => now });
  t.hydrate(snap);
  await t.ensureChannels();
  await t.ensureNowNext();
  assert.equal(calls.length, before);
  assert.equal(t.channels().length, 3);
  assert.deepEqual(
    t.channels().map((c) => c.logo),
    ["/mnt/lg/cmn_data/channel_logo/minor_logo_img/bbc1_h133x100.png", "", ""],
  );
  assert.deepEqual(t.programmes("s2"), []);

  now = T0 - 3600 * 1000; // the TV's clock is behind the snapshot
  await t.ensureNowNext();
  assert.equal(calls.length, before + 2); // both sources
});
