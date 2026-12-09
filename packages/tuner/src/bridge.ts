// The only privileged code in the app. LG's guide database (com.webos.epgdb) answers only a caller named
// com.webos.service.iepg, which a web app can't be. As root, `luna-send -a <appId>` can, so those calls go through the
// Homebrew Channel's exec service (the same route Hearth uses for its root features). Only the URIs in PRIVILEGED can
// be sent that way, each only as its listed caller; everything else uses the app's own PalmServiceBridge.

import { hasBridge, lunaCall, type LunaReply } from './luna.ts';

export type { LunaReply };
interface LunaOptions {
  appId?: string;
  wait?: number;
}
export type Luna = (uri: string, payload: object, opts?: LunaOptions) => Promise<LunaReply>;

export const IEPG = 'com.webos.service.iepg';
const EXEC = 'luna://org.webosbrew.hbchannel.service/exec';
const PRIVILEGED: Record<string, string> = {
  'luna://com.webos.service.iepg/getChannelList': IEPG,
  'luna://com.webos.epgdb/find': IEPG,
};

/** The TV can't run root commands (no Homebrew Channel, or not rooted). */
export class RootUnavailableError extends Error {}
/** Not a webOS web view (and no development transport set). */
export class NotWebOSError extends Error {}

export function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

/** The root shell command for one privileged call. Throws for a URI or caller that isn't allow-listed. */
export function lunaSendCommand(uri: string, payload: object, appId: string, waitMs: number): string {
  if (!Object.prototype.hasOwnProperty.call(PRIVILEGED, uri) || PRIVILEGED[uri] !== appId) {
    throw new Error('not an allowed privileged call: ' + uri + ' as ' + appId);
  }
  const wait = Number.isFinite(waitMs) ? Math.max(1000, Math.floor(waitMs)) : 5000;
  // stdin from /dev/null: on some firmware luna-send waits on an open stdin (see CYTV helper/luna.js)
  return ['luna-send', '-n', '1', '-w', String(wait), '-a', shellQuote(appId), shellQuote(uri), shellQuote(JSON.stringify(payload)), '</dev/null'].join(' ');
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

/** The reply luna-send printed: the whole output, or its last line when warnings come first. */
function parseOutput(out: string): LunaReply | null {
  const lines = out.split('\n').filter(l => l.trim());
  for (const text of [out, lines[lines.length - 1] || '']) {
    try {
      const r = JSON.parse(text);
      if (r && typeof r === 'object') return r as LunaReply;
    } catch (_) {
      // try the next form
    }
  }
  return null;
}

export const luna: Luna = async (uri, payload, opts = {}) => {
  if (transport) return transport(uri, payload, opts);
  if (!hasBridge()) throw new NotWebOSError('not running on a webOS TV');
  const wait = opts.wait || 5000;
  if (!opts.appId) {
    if (uri === EXEC) throw new Error('the exec service is only used through lunaSendCommand');
    return lunaCall(uri, payload, wait + 1000);
  }

  const command = lunaSendCommand(uri, payload, opts.appId, wait);
  const r = await lunaCall(EXEC, { command }, wait + 5000);
  const out = typeof r.stdoutString === 'string' ? r.stdoutString.trim() : '';
  const reply = out ? parseOutput(out) : null;
  if (reply) {
    if (reply.returnValue === false && NO_IMPERSONATION.test(String(reply.errorText || ''))) {
      throw new RootUnavailableError(String(reply.errorText));
    }
    return reply;
  }
  if (r.returnValue === false && NO_EXEC.test(String(r.errorText || ''))) {
    throw new RootUnavailableError(String(r.errorText));
  }
  const detail = String(r.errorText || r.stderrString || out || '').trim().slice(0, 200);
  return { returnValue: false, errorText: detail || 'no answer from ' + uri };
};
