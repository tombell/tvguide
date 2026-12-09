// The only privileged code in the app. LG's guide services (com.webos.epgdb, and iepg's event lists) answer only a
// caller named com.webos.service.iepg or LG's own apps, which a web app can't be. As root, `luna-send -a <appId>` can, so those calls go through the
// Homebrew Channel's exec service (the same route Hearth uses for its root features). Only the URIs in PRIVILEGED can
// be sent that way, each only as its listed caller; everything else uses the app's own PalmServiceBridge.
// The one other root command reads channel logos: LG keeps them under /mnt/lg, which the app's web view may not load.

import { hasBridge, lunaCall } from "./luna.ts";
import type { LunaPayload, LunaReply } from "./luna.ts";

export type { LunaPayload, LunaReply };
interface LunaOptions {
  appId?: string;
  wait?: number;
}
export type Luna = (uri: string, payload: LunaPayload, opts?: LunaOptions) => Promise<LunaReply>;

export const IEPG = "com.webos.service.iepg";
const EXEC = "luna://org.webosbrew.hbchannel.service/exec";
const PRIVILEGED = new Map<string, string>([
  ["luna://com.webos.service.iepg/getChannelList", IEPG],
  ["luna://com.webos.service.iepg/getCurrentNextEventList", IEPG],
  ["luna://com.webos.service.iepg/getEventList", IEPG],
  ["luna://com.webos.epgdb/find", IEPG],
]);

/** The TV can't run root commands (no Homebrew Channel, or not rooted). */
export class RootUnavailableError extends Error {}
/** Not a webOS web view (and no development transport set). */
export class NotWebOSError extends Error {}

export function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, String.raw`'\''`) + "'";
}

/** The root shell command for one privileged call. Throws for a URI or caller that isn't allow-listed. */
export function lunaSendCommand(
  uri: string,
  payload: LunaPayload,
  appId: string,
  waitMs: number,
): string {
  if (PRIVILEGED.get(uri) !== appId) {
    throw new Error("not an allowed privileged call: " + uri + " as " + appId);
  }
  const wait = Number.isFinite(waitMs) ? Math.max(1000, Math.floor(waitMs)) : 5000;
  // stdin from /dev/null: on some firmware luna-send waits on an open stdin (see CYTV helper/luna.js)
  return [
    "luna-send",
    "-n",
    "1",
    "-w",
    String(wait),
    "-a",
    shellQuote(appId),
    shellQuote(uri),
    shellQuote(JSON.stringify(payload)),
    "</dev/null",
  ].join(" ");
}

let transport: Luna | null = null;
/** Development only: replace the TV with a fake (see dev.ts). */
export function setTransport(l: Luna | null): void {
  transport = l;
}

// the exec service missing, or refusing this app
const NO_EXEC = /does not exist|not found|denied|not allowed|permission/i;
// luna-send ran but wasn't allowed to call as another app (not root)
const NO_IMPERSONATION = /denied|not allowed|permission/i;

function isLunaReply(value: unknown): value is LunaReply {
  return typeof value === "object" && value !== null;
}

/** The reply luna-send printed: the whole output, or its last line when warnings come first. */
function parseOutput(out: string): LunaReply | null {
  const lines = out.split("\n").filter((l) => l.trim());
  for (const text of [out, lines[lines.length - 1] || ""]) {
    try {
      const r: unknown = JSON.parse(text);
      if (isLunaReply(r)) {
        return r;
      }
    } catch {
      // try the next form
    }
  }
  return null;
}

export const luna: Luna = async (uri, payload, opts = {}) => {
  if (transport) {
    return transport(uri, payload, opts);
  }
  if (!hasBridge()) {
    throw new NotWebOSError("not running on a webOS TV");
  }
  const wait = opts.wait || 5000;
  if (!opts.appId) {
    if (uri === EXEC) {
      throw new Error("the exec service is only used through lunaSendCommand");
    }
    return lunaCall(uri, payload, wait + 1000);
  }

  const command = lunaSendCommand(uri, payload, opts.appId, wait);
  const r = await lunaCall(EXEC, { command }, wait + 5000);
  const out = typeof r.stdoutString === "string" ? r.stdoutString.trim() : "";
  const reply = out ? parseOutput(out) : null;
  if (reply) {
    if (reply.returnValue === false && NO_IMPERSONATION.test(String(reply.errorText || ""))) {
      throw new RootUnavailableError(String(reply.errorText));
    }
    return reply;
  }
  if (r.returnValue === false && NO_EXEC.test(String(r.errorText || ""))) {
    throw new RootUnavailableError(String(r.errorText));
  }
  const detail = String(r.errorText || r.stderrString || out || "")
    .trim()
    .slice(0, 200);
  return { returnValue: false, errorText: detail || "no answer from " + uri };
};

// LG's downloaded channel logos, e.g. /mnt/lg/cmn_data/channel_logo/major_logo_img/251535565-51c9…_h356x200.png
const LOGO_PATH =
  /^\/mnt\/lg\/cmn_data\/channel_logo\/(major|minor)_logo_img\/[\w-]+(\.[\w-]+)*\.png$/;
export const isLogoPath = (path: string) => LOGO_PATH.test(path);

/** The root shell command that prints each logo as "path<TAB>base64". Throws unless every path is one of LG's logos.
 *  base64's line breaks are stripped with tr: BusyBox base64 has no -w0. */
export function logoCommand(paths: Array<string>): string {
  if (!paths.length || !paths.every(isLogoPath)) {
    throw new Error("not LG logo paths: " + paths.join(", "));
  }
  return (
    "for f in " +
    paths.map(shellQuote).join(" ") +
    String.raw`; do if [ -f "$f" ]; then printf '%s\t' "$f"; base64 "$f" | tr -d '\r\n'; echo; fi; done`
  );
}

// whole base64 only: a reply cut off mid-line must not reach atob
const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})+(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$|^(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)$/;

export interface LogoMap {
  [path: string]: string;
}

/** logoCommand's output -> data: URLs by path, for the paths asked for only. */
export function parseLogos(out: string, asked: Array<string>): LogoMap {
  const found: LogoMap = {};
  for (const line of out.split("\n")) {
    const tab = line.indexOf("\t");
    const path = line.slice(0, tab);
    const data = line.slice(tab + 1).trim();
    if (tab > 0 && asked.indexOf(path) >= 0 && BASE64.test(data)) {
      found[path] = "data:image/png;base64," + data;
    }
  }
  return found;
}

/** Reads logos as data: URLs (the web view can't load them from /mnt/lg). Missing files are left out. */
export async function readLogos(paths: Array<string>): Promise<LogoMap> {
  if (transport) {
    return {};
  } // the development TV has no logo files
  if (!hasBridge()) {
    throw new NotWebOSError("not running on a webOS TV");
  }
  const r = await lunaCall(EXEC, { command: logoCommand(paths) }, 20_000);
  if (r.returnValue === false && NO_EXEC.test(String(r.errorText || ""))) {
    throw new RootUnavailableError(String(r.errorText));
  }
  return parseLogos(typeof r.stdoutString === "string" ? r.stdoutString : "", paths);
}
