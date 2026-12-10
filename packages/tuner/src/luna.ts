export interface RawProgramme {
  signalChannelId?: string;
  programName?: string;
  startTime?: string;
  endTime?: string;
  description?: string;
  genre?: string;
  oGenreName?: string;
  programSubTitle?: string;
  seasonNo?: string | number;
  epsdNo?: string | number;
  isSubtitle?: boolean;
  isAD?: boolean;
  isSignLanguage?: boolean;
  guidance?: string;
  imgUrl?: string;
  /** 2 or 3 for LG's online listings, 1 for the broadcast schedule. */
  epgDataType?: number;
  /** The online listing's programme id, which reminders are set against. */
  recordProgramId?: string;
  localStartTime?: string;
  localEndTime?: string;
}

/** A reminder or scheduled recording, from getReservationEventList. */
export interface RawReservation {
  _id?: string;
  programId?: string;
  channelId?: string;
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
  chanCode?: number;
  serviceType?: number;
  Radio?: number;
  Data?: number;
  favoriteGroup?: number;
  favoriteIdxA?: number;
  favoriteIdxB?: number;
  favoriteIdxC?: number;
  favoriteIdxD?: number;
  favoriteIdxE?: number;
  favoriteIdxF?: number;
  favoriteIdxG?: number;
  favoriteIdxH?: number;
}

/** A channel group from getFavoriteGroupList: "All", or favourites "A" to "H". */
export interface RawGroup {
  channelGroupName?: string;
  userEditedName?: string;
  isFavoriteGroup?: boolean;
}

export interface LunaReply {
  returnValue?: boolean;
  errorText?: string;
  errorCode?: number | string;
  stdoutString?: string;
  stderrString?: string;
  names?: ChannelListNames;
  values?: Array<Array<string | number | boolean | null | Array<string>>>;
  channelGroupList?: Array<RawGroup>;
  results?: Array<RawProgramme & RawReservation>;
  scheduleId?: string;
  /** utp.broadcast/getCurrentChannel: the channel a broadcast video is showing. */
  channel?: { channelId?: string };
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
  /** A list for the guide service, one id for a reminder. */
  channelId?: string | Array<string>;
  localStartTime?: string;
  localEndTime?: string;
  id?: string;
  params?: { id: string; channelId: string };
  scheduleType?: string;
  programId?: string;
  programIdType?: string;
  startTime?: ReservationTime;
  endTime?: ReservationTime;
  repeatType?: string;
  repeatedWeekday?: number;
  title?: string;
  scheduleIdList?: Array<string>;
  broadcastId?: string;
  connection_timeout?: number;
}

export interface ReservationTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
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
        // ignore if already finished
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
