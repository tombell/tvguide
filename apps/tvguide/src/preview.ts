import { luna } from "@tvguide/tuner";
import type { LunaPayload } from "@tvguide/tuner";

const BROADCAST = "luna://com.webos.service.utp.broadcast/";
const SETTLE_MS = 1500; // after a channel change, the old picture or black shows for about this long
const RESTORE_WAIT_MS = 3000;

const call = (method: string, payload: LunaPayload) =>
  luna(BROADCAST + method, payload, { wait: 4000 });

declare global {
  interface HTMLVideoElement {
    /** webOS: the broadcast video's id in com.webos.service.utp.broadcast. */
    mediaId?: string;
  }
}

/**
 * The live picture of the focused channel. The TV has one tuner, which the box takes over from Live TV, so moving
 * the box to another channel moves Live TV too: `restore` puts it back on the channel it was showing.
 */
export function createPreview(box: HTMLElement, cover: HTMLElement, onState: () => void) {
  let video: HTMLVideoElement | null = null;
  let playing = false;
  let original = ""; // the channel Live TV was on when the box opened
  let current = ""; // the channel the box is on, or is being moved to
  let wanted = "";
  let followTimer = 0;
  let settleTimer = 0;
  let keepChannel = false;
  let followMs = 1000; // focus has to rest this long before the tuner moves

  function setCover(on: boolean) {
    cover.classList.toggle("shown", on);
  }

  function start() {
    if (video) {
      return;
    }
    keepChannel = false;
    const v = document.createElement("video");
    v.className = "live";
    v.autoplay = true;
    v.muted = true;
    const source = document.createElement("source");
    source.type = "service/webos-broadcast";
    source.src = "tv://";
    // oxlint-disable-next-line prefer-dom-node-append -- Node.append is Chrome 54+, and webOS 4 runs Chrome 53
    v.appendChild(source);
    v.addEventListener("playing", () => {
      if (video !== v || playing) {
        return;
      }
      void call("getCurrentChannel", { broadcastId: v.mediaId || "" }).then(
        (r) => {
          const id = r && r.channel && r.channel.channelId;
          if (video !== v || !id) {
            return stop();
          }
          original = current = id;
          playing = true;
          box.classList.add("shown");
          onState();
          follow();
        },
        () => stop(),
      );
    });
    // not a TV, or no broadcast to show (another input, no signal): the programme picture stays
    v.addEventListener("error", () => stop());
    video = v;
    // oxlint-disable-next-line prefer-dom-node-append -- Node.append is Chrome 54+
    box.appendChild(v);
  }

  function stop() {
    clearTimeout(followTimer);
    clearTimeout(settleTimer);
    const v = video;
    video = null;
    playing = false;
    box.classList.remove("shown");
    setCover(false);
    if (v) {
      v.pause();
      v.innerHTML = "";
      v.load();
      v.remove();
    }
    onState();
  }

  function follow() {
    const v = video;
    if (!v || !playing || !wanted || wanted === current) {
      return;
    }
    const id = wanted;
    current = id;
    void call("changeChannel", {
      broadcastId: v.mediaId || "",
      channelId: id,
      connection_timeout: 500,
    }).then(
      () => {
        clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => setCover(current !== id), SETTLE_MS);
      },
      () => setCover(false),
    );
  }

  return {
    start,
    stop,
    /** Whether the box is showing a picture, which then stands in for the programme picture. */
    active: () => playing,
    /** Follows focus to a channel once it rests there. */
    show(channelId: string) {
      if (!channelId || channelId === wanted) {
        return;
      }
      wanted = channelId;
      if (!playing) {
        return;
      }
      setCover(channelId !== current);
      clearTimeout(followTimer);
      followTimer = window.setTimeout(follow, followMs);
    },
    setFollowDelay(ms: number) {
      followMs = ms;
    },
    /** Moves to the channel at once and makes it the one Live TV is left on: the viewer chose to watch it. */
    adopt(channelId: string) {
      clearTimeout(followTimer);
      wanted = channelId;
      setCover(channelId !== current);
      follow();
      keepChannel = false;
      original = channelId;
    },
    /** Whether the viewer chose to watch the focused channel, so the tuner stays where it ends up. */
    keep(on: boolean) {
      keepChannel = on;
    },
    /** Live TV now shows the box's channel (the guide was reopened after tuning): restore to that. */
    rebase() {
      keepChannel = false;
      original = current;
    },
    /** Puts Live TV back on the channel it was showing, unless the viewer chose another. */
    async restore() {
      clearTimeout(followTimer);
      const v = video;
      if (!v || !playing || keepChannel || current === original) {
        return;
      }
      current = original;
      await Promise.race([
        call("changeChannel", {
          broadcastId: v.mediaId || "",
          channelId: original,
          connection_timeout: 500,
        }).catch(() => null),
        new Promise<void>((resolve) => {
          setTimeout(resolve, RESTORE_WAIT_MS);
        }),
      ]);
    },
  };
}
