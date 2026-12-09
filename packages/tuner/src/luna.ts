// One-shot Luna (LS2) calls through the PalmServiceBridge that webOS injects into every web app.

export interface RawProgramme {
  signalChannelId?: string;
  programName?: string;
  startTime?: string;
  endTime?: string;
  description?: string;
  genre?: string;
  oGenreName?: string;
}

export interface ChannelListNames {
  channelId?: number;
  channelNumber?: number;
  channelName?: number;
  signalChannelId?: number;
  majorNumber?: number;
  minorNumber?: number;
  channelMode?: number;
  imgUrl?: number;
}

export interface LunaReply {
  returnValue?: boolean;
  errorText?: string;
  errorCode?: number | string;
  stdoutString?: string;
  stderrString?: string;
  names?: ChannelListNames;
  values?: Array<Array<string | number | boolean | null>>;
  results?: Array<RawProgramme>;
  programList?: Array<RawProgramme>;
  next?: string;
}

export interface EpgdbWhere {
  prop?: string;
  op?: string;
  val?: string;
}

export interface EpgdbQuery {
  from?: string;
  where?: Array<EpgdbWhere>;
  limit?: number;
  page?: string;
}

export interface ChannelAttribute {
  filterType: string;
  value: boolean;
}

export interface LunaPayload {
  command?: string;
  query?: EpgdbQuery;
  dataType?: number;
  sort?: number;
  attribute?: Array<ChannelAttribute>;
  channelGroup?: Array<string>;
  channelMode?: Array<string>;
  requestField?: Array<string>;
  format?: number;
  channelId?: Array<string>;
  localStartTime?: string;
  localEndTime?: string;
  id?: string;
  params?: { id: string; channelId: string };
}

interface PalmServiceBridge {
  onservicecallback: ((message: string) => void) | null;
  call(uri: string, params: string): void;
  cancel?(): void;
}

declare global {
  interface Window {
    PalmServiceBridge?: new () => PalmServiceBridge;
  }
}

export function hasBridge(): boolean {
  return typeof window !== "undefined" && typeof window.PalmServiceBridge === "function";
}

function isLunaReply(value: unknown): value is LunaReply {
  return typeof value === "object" && value !== null;
}

/** Resolves with the reply as given (including `returnValue: false`); rejects on a missing bridge, bad JSON or timeout. */
export function lunaCall(uri: string, params: LunaPayload, timeoutMs: number): Promise<LunaReply> {
  return new Promise((resolve, reject) => {
    const Bridge = window.PalmServiceBridge;
    if (!Bridge) {
      reject(new Error("not running on webOS"));
      return;
    }
    const bridge = new Bridge();
    let done = false;
    const finish = (fn: () => void) => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      bridge.onservicecallback = null;
      try {
        if (bridge.cancel) {
          bridge.cancel();
        }
      } catch {
        // already finished
      }
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error("timed out: " + uri))), timeoutMs);
    bridge.onservicecallback = (message) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(message);
      } catch (error) {
        finish(() => reject(error));
        return;
      }
      if (!isLunaReply(parsed)) {
        finish(() => reject(new Error("unexpected reply from " + uri)));
        return;
      }
      const reply = parsed;
      finish(() => resolve(reply));
    };
    try {
      bridge.call(uri, JSON.stringify(params));
    } catch (error) {
      finish(() => reject(error));
    }
  });
}
