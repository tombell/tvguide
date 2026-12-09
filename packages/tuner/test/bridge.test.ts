import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";

import type { LunaReply } from "../src/bridge.ts";
import {
  IEPG,
  isLogoPath,
  logoCommand,
  luna,
  lunaSendCommand,
  parseLogos,
  RootUnavailableError,
} from "../src/bridge.ts";

void test("the payload reaches luna-send as one intact argument, whatever it contains", () => {
  const payload = { query: { from: "x'; rm -rf / #", where: [{ val: '$(reboot) `id` "q"' }] } };
  const cmd = lunaSendCommand("luna://com.webos.epgdb/find", payload, IEPG, 15_000);
  // a stand-in luna-send that prints its arguments, one per line
  const out = execFileSync(
    "/bin/sh",
    [
      "-c",
      String.raw`luna_send() { for a; do printf "%s\n" "$a"; done; }; ` +
        cmd.replace(/^luna-send/, "luna_send"),
    ],
    { encoding: "utf8" },
  );
  const args = out.trimEnd().split("\n");
  assert.deepEqual(args.slice(0, 6), ["-n", "1", "-w", "15000", "-a", IEPG]);
  assert.equal(args[6], "luna://com.webos.epgdb/find");
  assert.deepEqual(JSON.parse(args[7]), payload);
  assert.equal(args.length, 8);
});

void test("only allow-listed services, as their listed caller, can be sent as root", () => {
  assert.throws(() =>
    lunaSendCommand("luna://com.webos.service.tv.systemproperty/setProperties", {}, IEPG, 5000),
  );
  assert.throws(() =>
    lunaSendCommand("luna://com.webos.epgdb/find", {}, "com.webos.app.settings", 5000),
  );
  assert.throws(() => lunaSendCommand("luna://com.webos.epgdb/find", {}, "", 5000));
});

void test("logos are read only from LG’s logo folders, and come back as data URLs for the paths asked", () => {
  const dir = "/mnt/lg/cmn_data/channel_logo/major_logo_img/";
  const asked = [dir + "itv1_202611211002_h356x200.png", dir + "gone.png"];
  for (const bad of [
    "/etc/passwd",
    dir + "../../../../etc/x.png",
    dir + "a'b.png",
    dir + "a b.png",
    dir + "..png",
    "/mnt/lg/cmn_data/x.png",
  ]) {
    assert.equal(isLogoPath(bad), false, bad);
    assert.throws(() => logoCommand([asked[0], bad]));
  }
  // run the real command against a copy of the folder, with a stand-in for the TV's `base64 -w0`
  const root = mkdtempSync(tmpdir() + "/logos-");
  mkdirSync(root + dir, { recursive: true });
  writeFileSync(root + asked[0], Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  const cmd = logoCommand(asked)
    .split("/mnt/lg/")
    .join(root + "/mnt/lg/");
  try {
    // a base64 that wraps its output, as BusyBox's does: the command joins the lines
    const out = execFileSync(
      "/bin/sh",
      ["-c", 'base64() { openssl base64 -in "$1" | fold -w 4; }; ' + cmd],
      { encoding: "utf8" },
    )
      .split(root)
      .join("");
    assert.deepEqual(parseLogos(out, asked), { [asked[0]]: "data:image/png;base64,iVBORwECAw==" });
    assert.deepEqual(parseLogos(out, [dir + "other.png"]), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  // a reply cut off mid-file is dropped rather than handed to atob
  assert.deepEqual(
    parseLogos(asked[0] + "\tiVBORwECA\n" + asked[0] + "\tiVBORwECAw===\n", asked),
    {},
  );
});

/** A stand-in PalmServiceBridge answering the exec service with `reply`. */
function onTv(reply: LunaReply) {
  (globalThis as { window?: unknown }).window = {
    PalmServiceBridge: class {
      onservicecallback: ((m: string) => void) | null = null;
      call() {
        setTimeout(
          () => this.onservicecallback && this.onservicecallback(JSON.stringify(reply)),
          0,
        );
      }
    },
  };
}
const find = () => luna("luna://com.webos.epgdb/find", { query: {} }, { appId: IEPG, wait: 1000 });

void test("a privileged call returns what luna-send printed, even after warnings", async () => {
  onTv({
    returnValue: true,
    stdoutString: 'warning: something\n{"returnValue":true,"results":[1]}\n',
  });
  assert.deepEqual(await find(), { returnValue: true, results: [1] });
});

void test("no exec service, or a call refused as another app, means no root", async () => {
  onTv({
    returnValue: false,
    errorText: "Service does not exist: org.webosbrew.hbchannel.service.",
  });
  await assert.rejects(find(), RootUnavailableError);
  onTv({
    returnValue: true,
    stdoutString: String.raw`{"returnValue":false,"errorCode":-1,"errorText":"Denied method call \"find\""}`,
  });
  await assert.rejects(find(), RootUnavailableError);
});

void test("any other failure is a failed reply that says what went wrong", async () => {
  onTv({ returnValue: false, errorText: "timed out", stdoutString: "" });
  assert.deepEqual(await find(), { returnValue: false, errorText: "timed out" });
  onTv({ returnValue: true, stdoutString: '{"returnValue":false,"errorText":"busy"}' });
  assert.deepEqual(await find(), { returnValue: false, errorText: "busy" });
});
