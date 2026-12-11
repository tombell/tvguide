import type { Channel, Programme } from "@tvguide/tuner";
import { render } from "preact";

import { Bell } from "./bell.tsx";
import { clock, fitWords, timeRange } from "./format.ts";
import type { Settings } from "./settings.ts";
import { HALF_HOUR } from "./timeline.ts";
import type { Cell } from "./timeline.ts";

/** Where the timeline starts: the channel column and its gap. */
const TL_X = 320 + 8;
const NOW_TAG_W = { "24": 96, "12": 120 };
const BELL_W = 24; // the reminder bell before a cell's title, with its gap
const CELL_INSET = 33; // a cell's left border and padding on both sides
const TITLE_FONT_PX = { normal: 26, large: 30 }; // .cell .title in style.css
const TIME_FONT_PX = { normal: 19, large: 22 }; // .cell .time

let titleCanvas: CanvasRenderingContext2D | null = null;
let titlePx = 0;
let fitted = new Map<string, string>();

function fitTitle(text: string, max: number, px: number): string {
  const key = px + "|" + max + "|" + text;
  let out = fitted.get(key);
  if (out === undefined) {
    if (!titleCanvas) {
      titleCanvas = document.createElement("canvas").getContext("2d");
      titlePx = 0;
    }
    if (titleCanvas && titlePx !== px) {
      titlePx = px;
      titleCanvas.font = px + "px " + getComputedStyle(document.body).fontFamily;
    }
    const ctx = titleCanvas;
    out = ctx ? fitWords(text, max, (s) => ctx.measureText(s).width) : text;
    if (fitted.size > 5000) {
      fitted = new Map();
    }
    fitted.set(key, out);
  }
  return out;
}

/** Measurements taken with a fallback font are wrong once Golos Text arrives. */
export function forgetTitleWidths() {
  fitted = new Map();
  titleCanvas = null;
}

export interface GridRow {
  channel: Channel;
  /** The channel number as the row shows it. */
  number: string;
  cells: Array<Cell>;
  /** The focused cell's index, or -1 in rows without focus. */
  focus: number;
  /** What a gap says: loading, couldn't load or no information. */
  gapLabel: string;
  /** A logo's URL, false to show the name, or undefined while the logo is still being read. */
  logo: string | false | undefined;
}

interface Timeline {
  /** The window's start and span, in seconds, and its scale. */
  ws: number;
  span: number;
  pps: number;
  now: number;
  settings: Settings;
}

export interface GridProps extends Timeline {
  rows: Array<GridRow>;
  /** The focused row's index in `rows`. */
  current: number;
  rowH: number;
  /** How tall the now line is: every row the grid can show, or the whole list if it's shorter. */
  nowHeight: number;
}

export interface RulerProps extends Timeline {
  day: string;
  /** The favourites group being shown, if any. */
  group: string;
}

function ChannelLabel({ row }: { row: GridRow }) {
  return (
    <div className="ch">
      <span className="num">{row.number}</span>
      {row.logo ? (
        <img className="logo" src={row.logo} alt="" />
      ) : row.logo === undefined ? (
        <span className="logo" />
      ) : (
        <span className="name">{row.channel.name}</span>
      )}
    </div>
  );
}

function Row({
  row,
  reminded,
  t,
}: {
  row: GridRow;
  reminded: (p: Programme | null) => boolean;
  t: Timeline;
}) {
  const { ws, pps, now, settings } = t;
  const we = ws + t.span;
  const titlePx = TITLE_FONT_PX[settings.text];
  const timeCharW = 0.6 * TIME_FONT_PX[settings.text]; // IBM Plex Mono is 0.6 em wide
  return (
    <div className="tl">
      {row.cells.map((x, i) => {
        if (x.end <= ws || x.start >= we) {
          return null;
        }
        const left = Math.round((Math.max(x.start, ws) - ws) * pps);
        const width = Math.round((Math.min(x.end, we) - Math.max(x.start, ws)) * pps);
        if (width < 2) {
          return null;
        }
        const live = !!x.p && x.start <= now && x.end > now;
        // Nothing has elapsed in view once the window starts after now.
        const elapsed = live ? Math.round((now - Math.max(x.start, ws)) * pps) : 0;
        const bell = reminded(x.p);
        const title = fitTitle(
          x.p ? x.p.title : row.gapLabel,
          width - CELL_INSET - (bell ? BELL_W : 0),
          titlePx,
        );
        const range = x.p ? timeRange(x.start, x.end, settings.clock === "12") : "";
        const cls =
          "cell" +
          (x.p ? "" : " gap") +
          (live ? " live" : "") +
          (i === row.focus ? " focus" : "") +
          (x.start < ws ? " cut" : "");
        return (
          <div className={cls} style={{ left, width }} key={x.start}>
            <span className="title">
              {bell ? <Bell /> : null}
              {title}
            </span>
            {range && width > CELL_INSET + range.length * timeCharW ? (
              <span className="time">{range}</span>
            ) : null}
            {elapsed > 0 ? <i className="elapsed" style={{ width: elapsed }} /> : null}
          </div>
        );
      })}
    </div>
  );
}

function Grid(props: GridProps & { reminded: (p: Programme | null) => boolean }) {
  const { ws, span, pps, now } = props;
  return (
    <>
      {props.rows.map((row, r) => (
        <div
          className={r === props.current ? "row current" : "row"}
          style={{ top: r * props.rowH }}
          key={row.channel.id}
        >
          <ChannelLabel row={row} />
          <Row row={row} reminded={props.reminded} t={props} />
        </div>
      ))}
      {now >= ws && now < ws + span ? (
        <div
          className="now"
          style={{ left: TL_X + Math.round((now - ws) * pps), height: props.nowHeight }}
        />
      ) : null}
    </>
  );
}

function Ruler({ ws, span, pps, now, settings, day, group }: RulerProps) {
  const h12 = settings.clock === "12";
  const x = (s: number) => TL_X + Math.round((s - ws) * pps);
  const showNow = now >= ws && now < ws + span;
  const tagW = NOW_TAG_W[settings.clock];
  const marks = [];
  for (let s = ws; s < ws + span; s += HALF_HOUR) {
    if (!(showNow && x(s) > x(now) - tagW && x(s) < x(now) + tagW)) {
      marks.push(
        <span className="mark" style={{ left: x(s) }} key={s}>
          {clock(s, h12)}
        </span>,
      );
    }
  }
  return (
    <>
      <span className="day">
        {day}
        {group ? <span className="list">{group}</span> : null}
      </span>
      {marks}
      {showNow ? (
        <span className="now-tag" style={{ left: x(now) }}>
          {clock(now, h12)}
        </span>
      ) : null}
    </>
  );
}

/** Draws the rows on screen and the time ruler above them. */
export function drawGrid(
  grid: HTMLElement,
  ruler: HTMLElement,
  props: GridProps & RulerProps,
  reminded: (p: Programme | null) => boolean,
): void {
  render(<Grid {...props} reminded={reminded} />, grid);
  render(<Ruler {...props} />, ruler);
}

export function clearGrid(grid: HTMLElement, ruler: HTMLElement): void {
  render(null, grid);
  render(null, ruler);
}
