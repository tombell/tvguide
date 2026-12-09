# TV Guide

A fast programme guide for the built-in aerial/cable tuner of rooted LG webOS TVs (webOS 4 and newer), made to be
launched from [Hearth](https://github.com/rudra-avatar/Hearth). It reads the channels and programme data LG's own guide
uses, and OK switches LG's Live TV to the chosen channel.

App ID: `dev.tombell.tvguide`. Engineering details are in [docs/](docs/README.md).

## Layout

- `apps/tvguide`: the webOS app (guide screen, remote keys, packaging).
- `packages/tuner` (`@tvguide/tuner`): LG's tuner and guide data. Luna calls, the root bridge, the cached tuner, and a fake TV (`@tvguide/tuner/mock`) for desktop development.

## Requirements

- A rooted LG webOS TV (webOS 4+) with the Homebrew Channel. The guide database only answers LG's own guide service,
  so the guide asks it through the Homebrew Channel's root exec. CleanYourTV is not needed.
- Channels tuned in the TV's settings.

## Build

```fish
pnpm install
pnpm test     # unit tests
pnpm build    # typecheck + dist/
pnpm package  # apps/tvguide/build/dev.tombell.tvguide_<version>_all.ipk
pnpm dev      # desktop preview with a fake TV: http://127.0.0.1:8000
```

## Install

With the TV set up as an `ares` device (Developer Mode or Homebrew Channel SSH):

```fish
pnpm exec ares-install apps/tvguide/build/dev.tombell.tvguide_*_all.ipk
```

Or over SSH on a rooted TV:

```fish
scp apps/tvguide/build/dev.tombell.tvguide_*_all.ipk root@tv:/tmp/tvguide.ipk
ssh root@tv "luna-send-pub -i luna://com.webos.appInstallService/dev/install '{\"id\":\"com.ares.defaultName\",\"ipkUrl\":\"/tmp/tvguide.ipk\",\"subscribe\":true}'"
```

It then appears in Hearth's app list like any other app.

## Remote

| Button | Action |
| --- | --- |
| ▲ ▼ | Channels |
| ◀ ▶ | Programmes (the window scrolls as needed) |
| OK | Watch the focused channel in LG Live TV |
| CH + / − | Page through channels |
| 0–9 | Jump to a channel number |
| Red | Back to now |
| Green / Yellow | Forward / back one day |
| Back | Close (returns to Hearth) |

### Guide button

Hearth can open the guide from the remote's Guide button without changes: in Hearth, *Settings → System → Remote →
Reassign remote buttons*, choose *Guide* and pick *TV Guide*. Hearth's mapping is volatile and reversible (see its
`src/remap/README.md`).

## Uninstall

Uninstall from the TV's app list or Hearth (hold OK → Uninstall). The app keeps only its own localStorage (the last
channel list and now/next, for an instant start) and writes nothing else to the TV.

## Licence

MIT. `packages/tuner/src/tuner.ts` is ported from CleanYourTV's tuner add-on (MIT); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
