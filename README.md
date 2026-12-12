<p align="center">
    <img src="docs/tvguide.png" alt="TV Guide" width="600">
</p>

# TV Guide

TV Guide is a programme guide for the built-in aerial and cable tuner on rooted LG webOS TVs. It launches from [Hearth](https://github.com/rudra-avatar/Hearth), reads the same channel list and programme data as LG's own guide, and tunes LG Live TV to the selected channel when you press OK.

The webOS app ID is `dev.tombell.tvguide`. Engineering details are in [docs/](docs/README.md).

![TV Guide screenshot](docs/screenshot.png)

## Layout

- `apps/tvguide` contains the webOS app, including the guide screen, remote key handling, and IPK packaging.
- `packages/tuner` provides the `@tvguide/tuner` package for LG's tuner and guide data. It includes the Luna calls, the root bridge, the cached tuner, and the `@tvguide/tuner/mock` fake TV for desktop development.

## Requirements

- A rooted LG TV with the Homebrew Channel installed. TV Guide is tested on webOS 11; older versions aren't supported. LG's guide database only accepts requests from LG's own guide service, so TV Guide queries it through the Homebrew Channel's root exec. You do not need CleanYourTV.
- Channels tuned in the TV's settings.

## Build

```fish
pnpm install
pnpm test     # run unit tests
pnpm build    # typecheck and build dist/
pnpm package  # build apps/tvguide/build/dev.tombell.tvguide_<version>_all.ipk
pnpm dev      # start desktop preview with a fake TV at http://127.0.0.1:8000
```

## Install

If the TV is set up as an `ares` device using Developer Mode or Homebrew Channel SSH, install the package with `ares-install`:

```fish
pnpm exec ares-install apps/tvguide/build/dev.tombell.tvguide_*_all.ipk
```

You can also install over SSH on a rooted TV:

```fish
scp apps/tvguide/build/dev.tombell.tvguide_*_all.ipk root@tv:/tmp/tvguide.ipk
ssh root@tv "luna-send-pub -i luna://com.webos.appInstallService/dev/install '{\"id\":\"com.ares.defaultName\",\"ipkUrl\":\"/tmp/tvguide.ipk\",\"subscribe\":true}'"
```

Once installed, TV Guide appears in Hearth's app list.

## Remote

| Button       | Action                                                   |
| ------------ | -------------------------------------------------------- |
| Up / Down    | Move between channels                                    |
| Left / Right | Move between programmes and scroll the time window       |
| OK           | Watch the selected channel in LG Live TV                 |
| CH+ / CH-    | Page through channels                                    |
| 0 to 9       | Jump to a channel number                                 |
| Red          | Jump back to the current time                            |
| Green        | Cycle through LG favourite lists, then show all channels |
| Yellow       | Set or cancel a reminder                                 |
| Blue         | Open settings                                            |
| Back         | Close TV Guide and return to Hearth                      |

### Guide button

Hearth's button remapping can bind the remote's Guide button to TV Guide. Neither Hearth nor TV Guide needs any code changes.

1. In Hearth, open _Settings_, then _System_, then _Remote_, then _Reassign remote buttons_.
2. Choose _Guide_ and pick _TV Guide_.
3. If _Guide_ is not listed, or picking it does not work, choose _Press a button to reassign it_ and press Guide on the remote. Remotes from different years send different key codes for the same printed button, and this records the code your remote sends.

Once assigned, the Guide button opens TV Guide from anywhere, including while watching Live TV, because Hearth intercepts the key before webOS handles it. Pressing Guide while TV Guide is already open jumps back to the current time. The mapping survives TV restarts because Hearth installs a startup hook after the first reassignment. Hearth does not allow remapping the arrow keys, OK, Back, Home, channel buttons, volume buttons, or number keys, so you cannot lock out the remote.

To undo the mapping, turn off _Reassigned buttons_ on the same screen, or run this command over SSH:

```fish
ssh root@<tv-ip> "sh /media/developer/launcher-remap/apply.sh off; rm -f /var/lib/webosbrew/init.d/47-launcher-remap"
```

Known limits:

- **webOS 3 is not supported by this method.** Use Hearth's _Map additional keys_ setting instead.
- **No Guide button.** Some Magic Remotes do not have one. Reassign a colour button or an unused app button instead.

See Hearth's [`src/remap/README.md`](https://github.com/rudra-avatar/Hearth/blob/main/src/remap/README.md) for more details.

## Uninstall

Uninstall TV Guide from the TV's app list, or hold OK on it in Hearth and select Uninstall. TV Guide only stores the last channel list and current programme data in its own `localStorage`, and writes nothing else to the TV.

## Licence

TV Guide is licensed under the MIT licence. `packages/tuner/src/tuner.ts` is ported from CleanYourTV's MIT-licensed tuner add-on; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
