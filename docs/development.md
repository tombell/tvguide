# Development

## Workspace

pnpm workspace (`pnpm-workspace.yaml`), with node and pnpm pinned in `mise.toml`.

| Path             | Package          | Contents                                                     |
| ---------------- | ---------------- | ------------------------------------------------------------ |
| `apps/tvguide`   | `@tvguide/app`   | The webOS app, build script, icons, packaging                |
| `packages/tuner` | `@tvguide/tuner` | LG data access, root bridge, fake TV (`@tvguide/tuner/mock`) |

Packages export TypeScript source directly. esbuild bundles it for the TV, and Node runs it in tests with its
built-in type stripping, so there's no compile step between packages. Source uses only erasable TypeScript
(`erasableSyntaxOnly`) and imports with `.ts` extensions.

Only esbuild may run an install script (`allowBuilds`). The webOS CLI's script only changes config file permissions,
and the ssh2 and cpu-features scripts build optional native add-ons; packaging needs none of them.

## Commands (from the root)

```fish
pnpm install
pnpm test        # node --test in every package
pnpm typecheck   # tsc in every package
pnpm build       # typecheck + apps/tvguide/dist
pnpm package     # apps/tvguide/build/dev.tombell.tvguide_<version>_all.ipk
pnpm dev         # http://127.0.0.1:8000 with the fake TV
```

The app's version comes from `apps/tvguide/package.json` and is written into the packaged `appinfo.json`.

## Fake TV

`pnpm dev` builds `src/dev.ts`, which calls `setTransport(createMockTv())`. The fake TV answers the same three calls in
the same shapes (table-shaped channel list, paged `epgdb` replies, launch). It has 60 channels, programmes from 3 hours
ago to 72 hours ahead, every fifth channel with no guide data, and a 200 ms delay per call so the lazy loading is
visible. On the desktop, Enter is OK, Esc is Back, and Page Up/Down are CH+/CH−.

## Tests

- `packages/tuner/test/tuner.test.ts`:
  - channel order and the unfiltered fallback
  - paging and merging schedules with now/next
  - the 30-minute cache and the retry a minute after a failure
  - schedule load states (failed, retried, loaded)
  - snapshot hydration: fresh, stale, clock gone back, corrupt entries
  - error kinds
  - the tune call
- `packages/tuner/test/bridge.test.ts`:
  - shell quoting through a real `/bin/sh`, and the allow-list
  - reading `luna-send` output (including after warnings)
  - telling "no root" apart from other failures, using a stand-in `PalmServiceBridge`
- `apps/tvguide/test/timeline.test.ts`:
  - gap filling and overlapping programmes
  - Left/Right window scrolling, including a programme at the window's edge
  - window limits

The tests don't cover rendering or anything that needs LG's services. Those are checked on a TV.

## Icons

`apps/tvguide/scripts/icons.mjs` draws `public/icon.png` (80 px) and `public/largeIcon.png` (130 px). Run it after
changing the drawing and commit the PNGs.

## Checking on a TV

Install steps are in the root README. Things only a TV can confirm:

1. Channels appear in the TV's own order (Freeview channel numbers and regional variants).
2. Now/next appears, and on-screen rows fill with schedules. Note how long that takes: each root call starts a shell.
3. Programme times match the TV's own guide in both GMT and BST (times are read as UTC).
4. OK switches Live TV and the guide closes, including when Live TV is already open or the TV is on another input.
5. Back returns to Hearth. Reopening is instant (the snapshot), including after standby.
6. The Guide button, if mapped in Hearth, opens the guide, and pressing it again while open returns to now.
7. Without the Homebrew Channel, the "Root access needed" message appears.

## Checking guide data on the TV

When a channel shows "No information", ask the TV for what the guide asks for, as root over SSH. These calls are
read-only. Channel ids come from `getChannelList` (see [lg-services.md](lg-services.md)); times are UTC.

```fish
# LG's guide service: one channel's schedule
ssh root@<tv-ip> 'luna-send -n 1 -w 15000 -a com.webos.service.iepg luna://com.webos.service.iepg/getEventList \
  "{\"dataType\":0,\"sort\":0,\"channelId\":[\"<channelId>\"],\"localStartTime\":\"2026,12,10,00,00,00\",\"localEndTime\":\"2026,12,11,00,00,00\"}"'

# the broadcast database: one channel's schedule
ssh root@<tv-ip> 'luna-send -n 1 -w 15000 -a com.webos.service.iepg luna://com.webos.epgdb/find \
  "{\"query\":{\"from\":\"com.webos.service.legacybroadcast.programSCH:4\",\"where\":[{\"prop\":\"signalChannelId\",\"op\":\"=\",\"val\":\"<signalChannelId>\"}],\"limit\":50}}"'
```
