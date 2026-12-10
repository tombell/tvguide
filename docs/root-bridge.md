# Root bridge

`packages/tuner/src/bridge.ts` is the only privileged code in the app.

## Why

`com.webos.epgdb` and iepg's event lists only answer a caller named `com.webos.service.iepg`. A web app always calls as itself, but as root
`luna-send -a <appId>` can call as another app. CleanYourTV does this from its own root helper. This app uses the
Homebrew Channel's exec service (`luna://org.webosbrew.hbchannel.service/exec`), which Hearth also uses, so no
companion service is needed.

## How

`luna(uri, payload, {appId, wait})`:

- **No `appId`**: an ordinary call through `PalmServiceBridge` (used for tuning).
- **With `appId`**: `lunaSendCommand` builds

  ```sh
  luna-send -n 1 -w <wait> -a '<appId>' '<uri>' '<json payload>' </dev/null
  ```

  This is sent to the exec service as `{command}`, and the call's reply is parsed from `stdoutString`.

## Limits

- **Allow-list.** Only `iepg/getChannelList`, `iepg/getCurrentNextEventList`, `iepg/getEventList`,
  `iepg/getReservationEventList`, `iepg/getFavoriteGroupList` and `epgdb/find` can go this way, and only as `com.webos.service.iepg`. Any other URI or caller throws before a command is built.
- **Logos.** One other command prints LG's channel logo files as base64 (the web view can't load
  `/mnt/lg`). It only accepts paths in LG's two logo folders, ending in `.png`.
- **Current channel.** The last is a fixed `cat /mnt/lg/cmn_data/lastchannel.json`, with no input from the app.
- **Quoting.** Every argument is single-quoted (`'` becomes `'\''`), so the JSON payload reaches `luna-send` as one
  argument whatever it contains. `test/bridge.test.ts` checks this through a real `/bin/sh` with hostile input.
- **stdin.** `</dev/null` keeps `luna-send` from waiting on an open stdin, which some firmware does (see CleanYourTV's
  `helper/luna.js`).
- **No direct exec.** A plain call to the exec service itself is refused, so every root command is built in
  `bridge.ts`: luna calls by `lunaSendCommand`, plus the logo and current-channel commands above.
- **Timeouts.** `luna-send` waits `wait` ms (15 s for guide data); the exec call itself gets 5 s more.

## Errors

- `stdoutString` is parsed as JSON whole, or from its last line when `luna-send` printed warnings first. That reply is
  returned as is, except that a refusal (denied, not allowed, permission) throws `RootUnavailableError`: `luna-send -a`
  ran without root.
- An exec error mentioning a missing service, or denied or not allowed access, throws `RootUnavailableError`. The
  guide then explains that it needs a rooted TV with the Homebrew Channel.
- No `PalmServiceBridge` (not a webOS web view) throws `NotWebOSError`.
- Anything else becomes `{returnValue: false, errorText}` and is reported as the service not answering.

## Development

`setTransport(fn)` replaces both paths with a function. `apps/tvguide/src/dev.ts` uses it to plug in the fake TV from
`@tvguide/tuner/mock`. The TV entry (`app.ts`) never calls it.

## Known risk

Large replies (500 `programPF` rows with descriptions, or about 550 KB of now/next from iepg) travel through the exec service's `stdoutString`. If a
firmware truncates or refuses big outputs, the first thing to try is a smaller page size (`PAGE` in `tuner.ts`).
