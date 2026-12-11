import type { Channel, Programme } from "@tvguide/tuner";
import { render } from "preact";

import { BELL_PATH } from "./bell.ts";
import { day, duration, status, timeRange } from "./format.ts";

export interface DetailsProps {
  channel: Channel;
  /** The channel number as the grid shows it. */
  number: string;
  /** The focused programme, or null on a gap in the schedule. */
  programme: Programme | null;
  /** Why a gap has no programme, shown in place of a description. */
  gapText: string;
  reminded: boolean;
  now: number;
  hour12: boolean;
}

function Bell() {
  return (
    <svg className="bell" viewBox="0 0 16 16" aria-hidden="true">
      <path d={BELL_PATH} />
    </svg>
  );
}

function Details({ channel, number, programme: p, gapText, reminded, now, hour12 }: DetailsProps) {
  const chan = (
    <>
      {number ? <span className="d-num">{number}</span> : null}
      <span className="d-ch">{channel.name}</span>
    </>
  );
  if (!p) {
    return (
      <>
        <div className="d-meta">{chan}</div>
        <h1 className="d-title muted">No programme information</h1>
        <p className="d-desc">{gapText} Press OK to watch this channel.</p>
      </>
    );
  }
  const live = p.start <= now && p.end > now;
  const episode = [p.sub, p.ep].filter(Boolean).join(" · ");
  return (
    <>
      <div className="d-meta">
        {chan}
        <span>{day(p.start, now)}</span>
        <span className="d-when">{timeRange(p.start, p.end, hour12)}</span>
        <span>{duration(p.end - p.start)}</span>
        <span className={live ? "d-status live" : "d-status"}>
          {status(p.start, p.end, now, hour12)}
        </span>
        {live ? (
          <span className="d-bar">
            <i style={{ width: Math.round(((now - p.start) / (p.end - p.start)) * 100) + "%" }} />
          </span>
        ) : null}
        {reminded ? (
          <span className="d-remind">
            <Bell />
            Reminder set
          </span>
        ) : null}
        {p.genre ? <span>{p.genre}</span> : null}
        {p.access ? (
          <span>
            {p.access.split(" ").map((a) => (
              <b className="d-access" key={a}>
                {a}
              </b>
            ))}
          </span>
        ) : null}
      </div>
      <h1 className="d-title">
        <span className="d-name">{p.title}</span>
        {episode ? <span className="d-sub">{episode}</span> : null}
      </h1>
      {p.desc || p.guide ? (
        <p className="d-desc">
          {p.guide ? <span className="d-guide">{p.guide}</span> : null}
          {p.guide ? " " : null}
          {p.desc}
        </p>
      ) : null}
    </>
  );
}

/** Draws the focused programme's details into `el`, or clears it when nothing is focused. */
export function drawDetails(el: HTMLElement, props: DetailsProps | null): void {
  render(props ? <Details {...props} /> : null, el);
}
