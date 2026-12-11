# Guide UI

Code: `apps/tvguide/src/guide.ts` (state and keys), `grid.tsx` and `details.tsx` (views), `timeline.ts` (time model),
`settings.ts` and `settings-screen.tsx` (settings), `format.ts`, `style.css`.

## Layout

Drawn for 1920 × 1080. `main.ts` scales `#app` to the web view's width, and `appinfo.json` asks for `1920x1080`.

| Area                                                                                                                                                                                                       | Top  | Height |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------ |
| Details panel: channel, day and time, status, progress, reminder, genre, access services, title with episode, description (3 lines); text 1440 px wide, then a 348 × 196 live picture or programme picture | 36   | 200    |
| Time ruler (half hours), the day and the favourite list being shown                                                                                                                                        | 252  | 44     |
| Grid: 9 rows of 80 px. Channel column 320 px, then a 1496 px timeline covering 2 hours (see Settings)                                                                                                      | 300  | 720    |
| Footer: key legend, status (updating / data unavailable)                                                                                                                                                   | 1030 | 36     |

The look is a printed listings page on a dark screen: warm paper-coloured ink on near-black, hairline rules between
rows and programmes instead of boxes, and one signal colour (red-orange) for what's on air.

- Type: Golos Text for words, IBM Plex Mono for times and channel numbers. Both are bundled in static weights,
  because the TV shouldn't need a network to draw text and Chromium 53 has no variable fonts. Only the Latin and
  Latin Extended subsets are included, and the Latin files are preloaded.
- Programmes on now have a slightly lighter background and full-strength titles. The part already shown is shaded a
  touch lighter again. Only the now line and ruler tag use the signal colour, so it doesn't repeat down every row.
- The focused cell is a solid paper-coloured block with dark text.
- The box at the top right shows the focused channel live, muted. It follows focus once it has rested for a second,
  with the channel's name over the box until the new picture has had 1.5 s to arrive. The TV has one tuner, so this
  moves Live TV too: Back, Home or another app puts Live TV back on the channel it was on when the guide opened,
  and OK keeps the focused channel. When there's no broadcast to show (another input, or not a TV) the box shows the
  programme's picture instead.
- Each row shows the channel's logo in place of its name, as LG's guide does, using the logo files LG keeps on the
  TV. A channel without a logo, or whose logo fails to load, shows its name. The details panel always shows the name.
- Logos are read through the root bridge for the rows on screen and a page either side. Each one is scaled down to
  its 244 × 56 box and saved (`tvguide-logos-v1`, about 3–4 KB a logo), so later launches draw them in the first
  frame. LG's logo file names carry a version, so a saved logo never goes stale; logos of channels no longer in the
  list are dropped when the saved set is next written.
- The focused row's channel number turns signal-coloured.
- Gaps with no data are faint. A programme with no description shows none, not a placeholder.
- The current time is a signal-coloured tag on the ruler, with a faint line down the grid. Half-hour marks under the
  tag are left out.

CSS avoids anything Chromium 53 lacks: no grid, no flex `gap`, no `inset`. Positions are absolute.

## Time model

Focus is a channel row plus an **anchor time**, not a DOM element. The focused cell is whichever cell of that row
covers the anchor. Data can therefore arrive or refresh at any moment without losing focus, and Up/Down keeps to
roughly the same time across channels.

- `rowCells` turns a channel's programmes into cells and fills every gap with a "no information" cell, so a row
  always has something to focus and OK always has a channel to tune. Cells never overlap: a programme that starts
  before the previous one ends (an overrun) starts where it ends.
- The visible window is 2 hours (or as set), starting on a half hour. It can't start before the current half hour or run past
  the 7 days of guide data.
- **Left/Right** scroll the window by an hour while the focused cell runs past that edge of the window, keeping
  focus on it. A long programme, or a channel off air overnight, therefore never makes the window jump past hours
  other channels show. Otherwise they go to the previous or next cell. If less than 10 minutes of that cell would
  show, the window scrolls an hour if that's enough, or else jumps to the half hour of its start.
- Cells start at the current half hour. When a half hour passes, the window moves on with them before the next key
  or redraw is handled.
- **Red** returns to now.
- **Yellow** sets a reminder for the focused programme, or cancels the one it has. It works like LG's own guide: when
  the programme starts the TV offers to switch to it. Only programmes from LG's online listings (about 16 hours ahead)
  can have one; a programme that has started can't. A bell marks reminded programmes in their cell and the details
  panel, including reminders set in LG's guide. The footer reads "Remove reminder" on a reminded programme, else
  "Set reminder". There are no day jumps, as the guide is used hours ahead.
- **Green** steps through LG's favourite lists that have channels, then back to every channel. A list shows its
  channels in LG's order, under its name beside the day; an HD row counts when its SD twin is in the list. The
  footer names where Green goes next. The choice is remembered (`tvguide-favourites`); a list emptied in LG's
  channel list falls back to every channel. Typing the number of a channel outside the list shows every channel.
- **Blue** opens the settings (below). Its _Radio and SD channels_ setting switches between TV channels with one
  row each (the default) and every channel. By default radio stations and data services are hidden, and an HD channel takes its SD twin's place and
  shows the SD number (BBC ONE HD as 1); OK tunes the HD channel, and typing either number (1 or 101) finds the row.
  Typing a hidden radio station's number shows every channel and jumps to it. A favourite list keeps any radio
  station in it.

## Keys

| Key       | Code                 | Action                                             |
| --------- | -------------------- | -------------------------------------------------- |
| Arrows    | 37–40                | Move focus                                         |
| OK        | 13                   | Tune LG Live TV to the focused channel, then close |
| CH+ / CH− | 33 / 34              | Page by 9 rows                                     |
| 0–9       | 48–57                | Type a channel number; jumps after 1.5 s           |
| Red       | 403                  | Back to now                                        |
| Green     | 404                  | Next favourite list, then every channel            |
| Yellow    | 405                  | Set or cancel a reminder                           |
| Blue      | 406                  | Open or close the settings                         |
| Back      | 461 (Esc on desktop) | Cancel number entry, else close the app            |

Any other key cancels number entry. OK during number entry jumps at once.

`disableBackHistoryAPI` is set so Back reaches the page. Closing with `window.close()` returns to the previous app
(Hearth, or Live TV if the guide was opened from there). The pointer is never needed and doesn't move focus. With
the Magic Remote pointer showing, OK arrives as a click, so a click anywhere acts as OK.

## Settings

Blue opens a panel over the right of the grid. Up/Down choose a setting, Left/Right (or OK, or a click) change it,
and Back or Blue close it. Each change is saved (`tvguide-settings-v1`) and drawn at once, keeping focus on the same
channel and time. Other keys do nothing while it's open. Saved values that are missing or no longer valid fall back
to the defaults, and the old `tvguide-all-channels` choice is carried over once.

| Setting               | Choices (default first)             | Effect                                                                                                                                                              |
| --------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Radio and SD channels | Hidden, Shown                       | See Blue above                                                                                                                                                      |
| Live picture          | Follows focus, After 3 seconds, Off | How long focus rests before the box moves the tuner. Off hands the tuner back to Live TV's channel and shows programme pictures instead                             |
| OK button             | Watch and close, Watch here         | Watch here moves the live picture to the channel at once and makes it Live TV's channel when the guide closes. Without a live picture, OK tunes and closes as usual |
| Rows                  | 9, 7, 11                            | Rows share the grid's 720 px (102, 80 or 65 px each). At 11 rows cells show only the title                                                                          |
| Hours shown           | 2, 1½, 3                            | The timeline's span. Left/Right still scroll by an hour                                                                                                             |
| Channel column        | Logos, Names                        | Names never reads LG's logo files                                                                                                                                   |
| Clock                 | 24-hour, 12-hour                    | 12-hour times read `9:00–10:30pm`, naming am or pm once when both ends share it                                                                                     |
| Text size             | Normal, Large                       | Larger grid titles, times and names, and details text. Cell titles are fitted at the larger size                                                                    |

## Rendering

Only the rows on screen exist. Every change redraws them, the ruler and the details panel from the data, so there's no
per-element state to keep in step. They're Preact components, so a redraw changes only what differs on screen: rows
are matched by channel and cells by start time, and moving focus usually changes a class or two. The full-screen
error message is still an HTML string, with its values HTML-escaped.

## Lifecycle

- **Start:** draw the snapshot if there is one, otherwise "Loading channels…". Then refresh. Focus starts on the channel
  Live TV is on (read from `lastchannel.json`, see [lg-services.md](lg-services.md#current-channel)), or else the
  last channel tuned from the guide. A key press before that reply arrives keeps focus where the viewer put it.
- **Errors with no channels:** a full-screen message for each case (not webOS, no root, no channels, service not
  answering). OK retries. The screen doesn't retry on its own.
- **Errors with channels:** the guide stays usable, and the footer says programme data is unavailable.
- **Every 30 s while visible:** move the window forward if the half hour has passed, redraw, and refresh stale data.
- **Gaps:** a gap says _Loading…_ while the channel's schedule is being read, _Couldn’t load_ if reading it failed
  (retried shortly), and _No information_ only when the schedule was read and has nothing there. The details panel
  says the same at more length.
- **`visibilitychange`:** when hidden, stop the interval and schedule loading. Catch up when shown again.
- **`webOSRelaunch`** (opened again while running, from Hearth or the Guide button; needs `handlesRelaunch` in
  `appinfo.json`): bring the window forward with `activate()` (webOS leaves that to the app), stay open if a tune
  was about to close the guide, go back to now, and focus the channel Live TV is on again.
