# Architecture

A single webOS web app with no background service. It reads the TV's tuner channels and programme data from LG's own
services and hands playback to LG's Live TV app.

```
apps/tvguide (web app, one classic script)
  guide.ts      state, keys, data loading, lifecycle
  grid.tsx      the grid and time ruler (Preact)
  details.tsx   the details panel (Preact)
  settings.ts   saved settings and the grid geometry they give
  settings-screen.tsx  the settings panel (blue key, Preact)
  timeline.ts   time window and focus movement (pure)
  store.ts      snapshot in localStorage for an instant start
        │
packages/tuner (@tvguide/tuner)
  tuner.ts      channels, now/next, schedules; parsing and caching
  bridge.ts     luna(uri, payload, {appId}) → PalmServiceBridge, or root exec for allow-listed calls
  luna.ts       one-shot PalmServiceBridge calls
  mock.ts       fake TV for desktop development (not in the TV build)
```

## Data flow

1. **Start.** `main.ts` loads the last snapshot (channels plus now/next) from localStorage into the tuner, and the guide
   draws it at once. Nothing is fetched before the first frame.
2. **Channels.** One `getChannelList` call, fresh for 30 minutes.
3. **Now/next.** One `iepg/getCurrentNextEventList` call and one or two `epgdb/find` calls (`programPF`) cover
   every channel, merged, fresh for 30 minutes. The snapshot is saved only when channels or now/next actually
   changed.
4. **Schedules.** Read per channel from both `iepg/getEventList` and `epgdb` (`programSCH`, whose whole table is
   about 30,000 rows), merged, and only when the channel's row is on screen. Requests start 250 ms after focus settles, the
   focused row first, at most two at a time. Each is kept for 30 minutes and not persisted.
5. **Failures.** A failed read keeps the previous data and is retried after a minute, not on every key press. Each
   read keeps when it last succeeded separately from when it may be tried again, so a failure never looks like fresh
   or empty data, and a TV clock that went backwards counts as stale.
6. **Tune.** OK launches `com.webos.app.livetv` with the channel's LG id. The guide closes once Live TV is in front
   (it's hidden), or after 3 seconds.

`tuner.programmes(id)` merges the channel's schedule with its now/next rows (one programme per start time), so a row
shows now/next immediately and fills in when its schedule arrives.

The snapshot is written only when channels or now/next were read successfully since it was last written, so a warm
start doesn't rewrite it. Entries that don't look like programme lists are dropped when it's loaded.

## Decisions

- **Port, not reuse, of CleanYourTV's tuner code.** `tuner.js` from its tuner add-on is the reference for every LG
  call. It's ported to TypeScript with the same queries, paging, filtering and cache rules. CleanYourTV's guide
  frontend is bound to its own HTTP API and IPTV player, so the UI is new.
- **No companion service.** The only privileged needs are calling LG's guide services as `com.webos.service.iepg`
  and reading LG's channel logo files. The Homebrew
  Channel's exec service (already used by Hearth) does that, so there's no service to install, start or remove.
  See [root-bridge.md](root-bridge.md).
- **Preact for the views.** The grid, ruler, details panel and settings panel are Preact components. `guide.ts` keeps
  the state and passes it down; there are no hooks or component state. Preact adds about 11 KB to a script of about
  50 KB (20 KB gzipped). Bundled fonts add about 92 KB. Preact is pinned to 10.x: 11.x calls `queueMicrotask`, which
  Chromium 53 doesn't have.
- **Tested on webOS 11 only.** Older webOS versions aren't supported.
- **esbuild, one classic script.** The build still targets Chromium 53, from when webOS 4 was supported: no module
  scripts, CSS grid or flex `gap`. esbuild bundles to an IIFE targeting `chrome53`, which also lowers
  `async`/`await`, `?.` and `??`. It hasn't been run on webOS 4 since the move to Preact.
- **Hearth is untouched.** Hearth lists installed apps through `listLaunchPoints`, and its _Reassign remote buttons_
  can already send the Guide button (`Key_webOS_TVGuide`) to any app.

## Footprint

- Storage: five localStorage keys in the app's own origin (`tvguide-snapshot-v8`, `tvguide-last-channel`,
  `tvguide-logos-v1`, `tvguide-settings-v1`, `tvguide-favourites`), removed with the app.
- Timers: one 30-second interval while the app is visible (moves the now line, refreshes stale data), stopped when
  hidden. A debounce for schedule loading and short toast and digit-entry timers.
- Nothing is written outside the app, and no LG or Hearth settings are changed.
