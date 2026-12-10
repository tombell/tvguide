import assert from "node:assert/strict";
import { test } from "node:test";

import { parseLastChannel, RootUnavailableError } from "../src/bridge.ts";
import type { Luna, LunaPayload, LunaReply } from "../src/bridge.ts";
import type { RawProgramme } from "../src/luna.ts";
import type { Channel } from "../src/tuner.ts";
import {
  createTuner,
  findWatched,
  FRESH_MS,
  inGroup,
  merge,
  parseProgramme,
  parseTime,
  preferHd,
  tvOnly,
} from "../src/tuner.ts";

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
    ? { returnValue: true, names: NAMES, values: [] }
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
  assert.deepEqual(
    t.channels().map((c) => c.logo),
    ["/mnt/lg/cmn_data/channel_logo/minor_logo_img/bbc1_h133x100.png", "", ""],
  );
  assert.equal(calls.filter((c) => c.uri.endsWith("/getChannelList")).length, 2);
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
  const nextWeek = {
    signalChannelId: "s1",
    programName: "Next week",
    startTime: "2026,12,15,20,00,00",
    endTime: "2026,12,15,21,00,00",
  };
  let onlineDown = false;
  const { luna, calls } = fake({
    "/getChannelList": channelList,
    "/getCurrentNextEventList": () => ({ returnValue: true, programList: online }),
    "/getEventList": () =>
      onlineDown
        ? { returnValue: false, errorText: "no network" }
        : { returnValue: true, programList: online },
    "/find": (p) => ({
      returnValue: true,
      // the broadcast schedule reaches a week ahead
      results: String(p.query?.from).includes("programSCH")
        ? broadcast.concat(nextWeek)
        : broadcast,
    }),
  });
  const t = createTuner({ luna, now: () => T0 });
  await t.ensureChannels();
  await t.ensureNowNext();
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
  assert.ok(t.programmes("s1").some((p) => p.title === "Next week"));
  // LG's online listings reach under a day, so they're only asked for two
  const ask = calls.find((c) => c.uri.endsWith("/getEventList"))?.payload;
  assert.deepEqual(ask?.channelId, ["c1"]);
  assert.ok(parseTime(ask?.localStartTime) <= T0 / 1000 - 2 * 3600 - 14 * 3600);
  assert.equal(parseTime(ask?.localEndTime), T0 / 1000 + 48 * 3600 + 14 * 3600);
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
    "/find": () => ({ returnValue: true, results: [] }),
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
  };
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

  now = T0 - 3600 * 1000;
  await t.ensureNowNext();
  assert.equal(calls.length, before + 2);
});

const ch = (cid: string, major: number, minor: number): Channel => ({
  id: cid,
  cid,
  n: String(major),
  major,
  minor,
  name: cid,
  logo: "",
});

void test("Live TV's last channel file finds the channel being watched", () => {
  // as written by the TV after switching to Channel 4
  const file =
    '{"lastInputType":0,"lastTransMedia":1,"lastFrequency":"578000","lastMajorNum":4,"lastMinorNum":4,' +
    '"last_ts_Id":0,"last_svc_Id":0,"lastPhysicalNum":34,"isARMode":0}';
  const list = [
    ch("1_32_1_1_4168_4168_9018", 1, 1),
    ch("1_22_4_4_1_2_3", 4, 4), // same numbers from another transmitter
    ch("1_34_4_4_8203_8384_9018", 4, 4),
  ];
  const w = parseLastChannel(file);
  assert.deepEqual(w, { physical: 34, major: 4, minor: 4 });
  assert.equal(w && findWatched(list, w), 2);
  assert.equal(
    findWatched(list, { physical: 99, major: 4, minor: 4 }),
    1,
    "falls back to the numbers",
  );
  assert.equal(findWatched(list, { physical: 34, major: 7, minor: 7 }), -1);
  assert.equal(
    findWatched([ch("1_34_4_40_1_2_3", 4, 40)], { physical: 34, major: 4, minor: 4 }),
    -1,
    "4_40 isn't 4_4",
  );
  assert.equal(parseLastChannel(""), null);
  assert.equal(parseLastChannel('{"lastMajorNum":0,"lastMinorNum":0,"lastPhysicalNum":0}'), null);
});

void test("episode details come from the broadcaster's text first, then LG's numbers", () => {
  const at = (extra: RawProgramme) =>
    parseProgramme(
      Object.assign({ programName: "Show", startTime: tv(20, 0), endTime: tv(21, 0) }, extra),
      0,
      Infinity,
    );
  // BBC: the series is in the subtitle, the episode starts the description, the access services end it
  assert.deepEqual(
    at({
      programSubTitle: "Series 26: Worcestershire",
      seasonNo: "52",
      epsdNo: 45,
      description: "45/50. Ginny Buckley is in rural Worcestershire. [AD,S]",
      isSubtitle: true,
    }),
    {
      start: parseTime(tv(20, 0)),
      end: parseTime(tv(21, 0)),
      title: "Show",
      desc: "Ginny Buckley is in rural Worcestershire.",
      genre: "",
      sub: "Series 26: Worcestershire",
      ep: "Episode 45 of 50",
      access: "S AD",
    },
  );
  const c4 = at({
    seasonNo: "4",
    epsdNo: 34,
    description: "In Normandy, Tracey and Budo. (S4 Ep34/35)",
  });
  assert.equal(c4 && c4.ep, "Series 4, episode 34 of 35");
  assert.equal(c4 && c4.desc, "In Normandy, Tracey and Budo.");
  // ITV: only LG's numbers
  const hd = at({ description: "Stepping on the truths and avoiding the lies. [S,AD] [HD]" });
  assert.equal(hd && hd.desc, "Stepping on the truths and avoiding the lies.");
  assert.equal(hd && hd.access, "S AD");
  const itv = at({ programSubTitle: "Chantel", seasonNo: "2", epsdNo: 79, isSignLanguage: true });
  assert.equal(itv && itv.ep, "Series 2, episode 79");
  assert.equal(itv && itv.access, "SL");
  const series = at({ programSubTitle: "Series 31", seasonNo: "31", epsdNo: 13 });
  assert.equal(series && series.ep, "Episode 13", "the subtitle already names the series");
  // news: a date isn't a subtitle, and a running number with no season isn't an episode
  const news = at({
    programSubTitle: "Evening News: 10/12/2026",
    epsdNo: 254,
    description: "The latest news.",
  });
  assert.equal(news && news.sub, "Evening News");
  assert.equal(news && news.ep, undefined);
  const dated = at({ programSubTitle: "10/12/2026", guidance: "Strong language" });
  assert.equal(dated && dated.sub, undefined);
  assert.equal(dated && dated.guide, "Strong language");
});

const pictureOf = (imgUrl: string) => {
  const p = parseProgramme(
    { programName: "Show", startTime: tv(20, 0), endTime: tv(21, 0), imgUrl },
    0,
    Infinity,
  );
  return p && p.img;
};

void test("a programme picture must be a web address", () => {
  const bbc = "https://ichef.bbci.co.uk/redbutton-ichef/480x270_bbcdk/p0nnqlpp.jpg";
  const lg =
    "http://eic-img-ngfts.lge.com/fts/gftsDownload.lge?biz_code=GRACE_NOTE&func_code=GRACE_NOTE_IMAGE&file_path=/metadata/gn/image/p31461527_e_h10_aa_414.jpg";
  assert.equal(pictureOf(bbc), bbc);
  assert.equal(pictureOf(lg), lg);
  assert.equal(pictureOf(""), undefined);
  assert.equal(pictureOf("javascript:alert(1)"), undefined);
  assert.equal(pictureOf("file:///mnt/lg/x.png"), undefined);
  assert.equal(pictureOf('https://x.test/a.jpg" onerror="alert(1)'), undefined);
});

const tunerChannel = (n: number, name: string, code: string, hd = false): Channel => ({
  id: "s" + n,
  cid: "1_32_" + n + "_" + n + "_1_" + n + "_9018",
  n: String(n),
  major: n,
  minor: n,
  name,
  logo: "",
  code,
  hd,
});

void test("an HD channel takes its SD twin's place, keeping the SD one for its number", () => {
  // as listed by a UK TV: the BBC pairs only by LG's code, ITV only by name
  const list = [
    tunerChannel(1, "BBC ONE N West", "bbc_one_north_west_1"),
    tunerChannel(3, "ITV1", "251535565-51C9559B4FA723735C224B298459EDE6"),
    tunerChannel(7, "That's TV", "139681"),
    tunerChannel(101, "BBC ONE NWstHD", "bbc_one_north_west_hd_1", true),
    tunerChannel(103, "ITV1 HD", "251535368-9142F73E36FC81169196EF56B80E1CDB", true),
    tunerChannel(204, "CBeebies HD", "cbeebies_hd_1", true), // no SD twin listed
  ];
  const rows = preferHd(list);
  assert.deepEqual(
    rows.map((r) => r.n + (r.sd ? " for " + r.sd.n : "")),
    ["101 for 1", "103 for 3", "7", "204"],
  );
  // Live TV on either twin finds the row
  assert.equal(findWatched(rows, { physical: 32, major: 101, minor: 101 }), 0);
  assert.equal(findWatched(rows, { physical: 32, major: 3, minor: 3 }), 1);
});

void test("a reminder is set and cancelled the way LG's guide does, and only for LG's online listings", async () => {
  const set: Record<string, string> = {};
  const { luna, calls } = fake({
    "/getChannelList": channelList,
    "/getReservationEventList": (p) => {
      assert.deepEqual(p.channelId, ["c1", "c2", "c3"]);
      return {
        returnValue: true,
        results: Object.keys(set).map((programId) => ({ programId, _id: set[programId] })),
      };
    },
    "/watch/epgProgram/add": (p) => {
      set[String(p.programId)] = "resv1";
      return { returnValue: true };
    },
    "/delete": (p) => {
      assert.deepEqual(p.scheduleIdList, ["resv1"]);
      delete set["bbc_two/2026-12-0921:00"];
      return { returnValue: true };
    },
  });
  const t = createTuner({ luna, now: () => T0 });
  await t.ensureChannels();
  const raw: RawProgramme = {
    programName: "Gardeners' World",
    startTime: tv(21, 0),
    endTime: tv(22, 0),
    localStartTime: tv(21, 0),
    localEndTime: tv(22, 0),
    epgDataType: 3,
    recordProgramId: "bbc_two/2026-12-0921:00",
  };
  const p = parseProgramme(raw, 0, Infinity);
  assert.ok(p && p.remind);
  assert.equal(parseProgramme({ ...raw, epgDataType: 1 }, 0, Infinity)?.remind, undefined);
  // ITV's online listings are type 2
  assert.ok(parseProgramme({ ...raw, epgDataType: 2 }, 0, Infinity)?.remind);

  assert.deepEqual(await t.remind("s2", p), { ok: true });
  const add = calls.find((c) => c.uri.endsWith("/watch/epgProgram/add"));
  assert.equal(add?.appId, undefined);
  assert.deepEqual(add?.payload, {
    scheduleType: "watching",
    channelId: "c2",
    programId: "bbc_two/2026-12-0921:00",
    programIdType: "online",
    startTime: { year: 2026, month: 12, day: 9, hour: 21, minute: 0, second: 0 },
    endTime: { year: 2026, month: 12, day: 9, hour: 22, minute: 0, second: 0 },
    repeatType: "once",
    repeatedWeekday: 0,
    title: "Gardeners' World",
  });
  assert.deepEqual(t.reminders(), { "bbc_two/2026-12-0921:00": "resv1" });

  assert.deepEqual(await t.cancelReminder(p), { ok: true });
  assert.deepEqual(t.reminders(), {});
  assert.equal((await t.cancelReminder(p)).ok, false);
});

const channelNames = (l: Array<Channel>) => l.map((c) => c.name);

void test("favourite lists come with their names and the channels' order, and an HD row counts for its SD twin", async () => {
  const names = {
    signalChannelId: 0,
    channelName: 1,
    majorNumber: 2,
    channelId: 3,
    favoriteGroup: 4,
    favoriteIdxA: 5,
    favoriteIdxB: 6,
    serviceType: 7,
  };
  const { luna } = fake({
    "/getChannelList": () => ({
      returnValue: true,
      names,
      values: [
        ["s1", "BBC ONE", 1, "c1", ["A"], 2, 250, 1],
        ["s4", "Channel 4", 4, "c4", ["A", "B"], 0, 0, 1],
        ["s13", "E4", 13, "c13", [], 250, 250, 1],
        ["s101", "BBC ONE HD", 101, "c101", [], 250, 250, 25],
        ["s14", "Film4", 14, "c14", ["A"], 1, 250, 1],
      ],
    }),
    "/getFavoriteGroupList": () => ({
      returnValue: true,
      channelGroupList: [
        { channelGroupName: "All", userEditedName: "All", isFavoriteGroup: false },
        { channelGroupName: "A", userEditedName: "Evenings", isFavoriteGroup: true },
        { channelGroupName: "B", userEditedName: "Favorite 2", isFavoriteGroup: true },
      ],
    }),
  });
  const t = createTuner({ luna, now: () => T0 });
  await t.ensureChannels();
  assert.deepEqual(t.groups(), [
    { id: "A", name: "Evenings" },
    { id: "B", name: "Favorite 2" },
  ]);
  assert.deepEqual(channelNames(inGroup(t.channels(), "A")), ["Channel 4", "Film4", "BBC ONE"]);
  assert.deepEqual(channelNames(inGroup(preferHd(t.channels()), "A")), [
    "Channel 4",
    "Film4",
    "BBC ONE HD",
  ]);
  assert.deepEqual(channelNames(inGroup(t.channels(), "B")), ["Channel 4"]);
  assert.deepEqual(inGroup(t.channels(), "C"), []);
  assert.deepEqual(t.snapshot().groups, t.groups());
});

void test("radio stations and data services are told apart from TV channels", async () => {
  const { luna } = fake({
    "/getChannelList": () => ({
      returnValue: true,
      names: {
        signalChannelId: 0,
        channelName: 1,
        majorNumber: 2,
        channelId: 3,
        Radio: 4,
        Data: 5,
      },
      values: [
        ["s1", "BBC ONE", 1, "c1", false, false],
        ["s704", "BBC Radio 4", 704, "c704", true, false],
        ["s9", "Teletext", 9, "c9", false, true],
        ["s250", "BBC Red Button", 250, "c250", false, false],
      ],
    }),
  });
  const t = createTuner({ luna, now: () => T0 });
  await t.ensureChannels();
  assert.deepEqual(channelNames(tvOnly(t.channels())), ["BBC ONE", "BBC Red Button"]);
});
