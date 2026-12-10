# LG services

Every call here is taken from CleanYourTV's tuner add-on (`addons/catalog/tuner/tuner.js` and its `addon.json`), which
asks the same services LG's own guide (`com.webos.app.livemenu`) uses. The approach is Tech-Dex's (CleanYourTV pull
request 144). The event-list calls and logo paths were read from LG's guide on a TV. None of these endpoints or
payloads are guessed. Code: `packages/tuner/src/tuner.ts`.

| Purpose                         | URI                                                     | Caller                                           |
| ------------------------------- | ------------------------------------------------------- | ------------------------------------------------ |
| Channels                        | `luna://com.webos.service.iepg/getChannelList`          | `com.webos.service.iepg` (root bridge)           |
| Now/next                        | `luna://com.webos.service.iepg/getCurrentNextEventList` | `com.webos.service.iepg` (root bridge, required) |
| Schedules                       | `luna://com.webos.service.iepg/getEventList`            | `com.webos.service.iepg` (root bridge, required) |
| Now/next, schedules (broadcast) | `luna://com.webos.epgdb/find`                           | `com.webos.service.iepg` (root bridge, required) |
| Tune                            | `luna://com.webos.applicationManager/launch`            | the app itself                                   |

## Channels

```json
{
  "dataType": 0,
  "sort": 0,
  "attribute": [
    { "filterType": "skipped", "value": false },
    { "filterType": "Invisible", "value": false }
  ],
  "channelGroup": ["All"],
  "channelMode": ["Tuner"],
  "requestField": [
    "channelId",
    "channelNumber",
    "channelName",
    "signalChannelId",
    "majorNumber",
    "minorNumber",
    "channelMode",
    "imgUrl",
    "chanCode",
    "serviceType",
    "Radio",
    "Data",
    "favoriteGroup",
    "favoriteIdxA",
    "…",
    "favoriteIdxH"
  ],
  "format": 1
}
```

- `attribute` is the filter LG's guide uses (not skipped, not hidden). If it returns nothing, the call is repeated
  with `attribute: []`.
- With `format: 1`, the reply is a table: `values` is a list of rows and `names` maps each field to its column.
  Columns are always looked up through `names`, never assumed.
- `signalChannelId` joins channels to programmes. `channelId` is what tunes a channel.
- Rows without a `signalChannelId` or name are dropped, and duplicates are removed.
- `imgUrl` is the channel's logo, the same one LG's guide shows: a PNG LG has already downloaded to the TV, such as
  `/mnt/lg/cmn_data/channel_logo/minor_logo_img/<id>_h133x100.png`. The web view can't load `/mnt/lg`, so the
  root bridge reads the files (see [root-bridge.md](root-bridge.md)); only paths in LG's two logo folders are used.
  The reply's `channelLogoServerUrl` is where LG fetches them from, but its file names aren't the ones in `imgUrl`,
  so it isn't used.
- `serviceType` is the DVB service type: 1 for SD, 25 for HD (H.264), 22 for some SD channels, 12 for Freeview's
  data service. On a UK TV, 9 HD channels (101 to 107, 203, 204) carry the same listings as an SD one.
  `chanCode` is LG's code for the channel: readable for the BBC (`bbc_one_north_west_1`, `bbc_one_north_west_hd_1`),
  a hash for most others. HD and SD twins pair by name ("ITV1 HD", "ITV1") or by that code with `_hd` removed, since
  "BBC ONE NWstHD" and "BBC ONE N West" don't match by name.
- `Radio` and `Data` are true for radio stations and data services. On the test TV, 27 channels are radio (BBC and
  commercial stations at 700–732 and 800–802, `serviceType` 2) and none are data. BBC Red Button (250) and BBC RB 1
  (601) are ordinary TV services. The 38 channels with `serviceType` 12 (Freeview 100, POP, Al Jazeera, NHK World and
  others) are channels streamed over the internet with real listings, not data services, despite that DVB code.
- `favoriteGroup` lists the favourite groups a channel is in (`["A"]`; LG has eight, `A` to `H`), and
  `favoriteIdxA` to `favoriteIdxH` give its place in each (from 0; 250 when it isn't in that group).
  `iepg/getFavoriteGroupList` (private to iepg, so through the root bridge) names them: `channelGroupName` `A` to
  `H`, `userEditedName` "Favorite 1" until the viewer renames it, `isFavoriteGroup` true. LG's channel list adds
  channels to a group with `iepg/setChannelFavoriteGroup` and removes them with
  `iepg/releaseChannelFavoriteGroup`, both taking `{ "channelId": [...], "favoriteGroup": ["A"] }`. Both reply
  `returnValue: false` even when the change is saved, so read the group back to check. Setting `favoriteGroup: []`
  removes nothing and holds iepg's edit lock for a while: calls meanwhile log "other edit is in progress" and do
  nothing. The guide only reads favourites.
- Order: `majorNumber`, then `minorNumber`, then name. This is CleanYourTV's approach and is meant to match the TV's
  own order (still to be confirmed on Freeview, see [development.md](development.md)).

## Programmes

Programmes come from two sources at once, merged per channel. Either may fail or be empty; only both failing counts
as an error. When both have a programme at the same start, LG's guide service wins.

### LG's guide service (iepg event lists)

What LG's own guide reads. It combines LG's online listings (`itemId` like `com.lge.crawler.xml.ibs.EpgCrawlerGB|…`)
with broadcast data, so it's complete straight after the TV starts, when `epgdb` is still empty. Its online data
(`epgDataType` 3) reaches only 16 to 20 hours ahead; beyond that its rows are the broadcast schedule (`epgDataType` 1),
the same rows `epgdb` holds.

How far ahead there's data, measured on a UK TV 2.5 hours after it started: the broadcast schedule reached 7 to 8 days
for BBC ONE, ITV1, Channel 4 and E4 (145 to 225 programmes a channel). Straight after a restart it's empty and fills
from the aerial, so for that first while only the online listings' day is complete.

LG's guide has a Freeview Play mode for later days, `"bFVPChannelId": true, "fepgType": "Forward"` added to
`getEventList`, used only when a channel on screen has `isFreeviewPlay`. No channel on this TV does, and the mode
returned the same broadcast rows, so the guide doesn't use it.

```json
{"dataType": 0, "channelId": ["<channelId>", "…"]}
{"dataType": 0, "sort": 0, "channelId": ["<channelId>"],
 "localStartTime": "2026,12,09,06,00,00", "localEndTime": "2026,12,13,10,00,00"}
```

- `getCurrentNextEventList` takes every channel at once: about 1 second and 550 KB for 185 channels on a UK TV.
- `getEventList` is asked per channel, for the 2 days its online listings can cover: asking for 8 days took 0.61 s
  and 563 KB a channel, against 0.26 s and 231 KB for 3. Its range is in the TV's local time; the guide widens it by
  14 hours either side, so any time zone is covered, and filters by UTC afterwards.
- Both answer only LG's own apps or `com.webos.service.iepg`; a plain app call gets "Denied method call".
- Items are in `programList`, with the same fields as `epgdb` rows (`signalChannelId`, `programName`, `startTime`,
  `endTime`, `description`), plus `oGenreName` for the genre.
- Episode details, as seen on UK channels (a survey of 299 programmes over 12 hours):
  - `programSubTitle`: "Series 3: Chesney Hawkes", "Series 31", "Chantel", or for news just a date
    ("10/12/2026", "Evening News: 10/12/2026"). Dates are dropped.
  - `seasonNo` (a string) and `epsdNo`: LG's own numbers. They don't always match the broadcaster's (Escape to the
    Country is "Series 26" in its subtitle and season 52 here), and news has running numbers like 182 with no season.
    The BBC's "45/50." at the start of a description, or Channel 4's "(S4 Ep34/35)" at the end, wins;
    otherwise both numbers must be set.
  - `isSubtitle`, `isAD`, `isSignLanguage`: access services. UK descriptions also end with them, e.g. `[AD,S]`, which
    `epgdb` rows carry too; the guide takes either and drops the marker from the text.
  - `guidance`: a content warning ("Strong language"), on about 1 in 10 programmes. `parentalRating` is always empty.
  - `imgUrl`: a picture for 271 of the 299. 43 are the BBC's own (`https://ichef.bbci.co.uk/…/480x270_…jpg`), the rest
    Gracenote's through LG's servers (`http://eic-img-ngfts.lge.com/fts/gftsDownload.lge?…`, 414 px tall or square).
  - `programMainTitle` and `seriesTitle` name the series, not the programme ("BBC News at Six" for a "BBC News"), so the
    guide doesn't use them.

### The broadcast database (epgdb)

```json
{"query": {"from": "com.webos.service.legacybroadcast.programPF:4", "limit": 500}}
{"query": {"from": "com.webos.service.legacybroadcast.programSCH:4", "limit": 500,
           "where": [{"prop": "signalChannelId", "op": "=", "val": "<id>"}]}}
```

- These hold what the aerial has delivered: empty just after the TV starts, but schedules can run days ahead.
- `programPF` is present/following: now and next for every channel, in one or two pages.
- `programSCH` is the schedule. It can only be selected by `signalChannelId`: there's no time filter.
- `epgdb` refuses a `limit` above 500. A reply with `next` has more rows, and the value goes back as `query.page`.
  Reading stops after 12 pages (6,000 rows for one channel).
- `epgdb` only answers a caller named `com.webos.service.iepg`, which is why the root bridge exists.
- Row fields used: `signalChannelId`, `programName`, `startTime`, `endTime`, `description` (kept up to 600
  characters), `genre` (or `oGenreName` from iepg).
- Times look like `"2026,12,09,20,30,00"` and are read as **UTC**, as CleanYourTV does. Display converts to the TV's
  local time. This needs checking on a UK TV during British Summer Time.
- Programmes outside "ended more than 2 hours ago" to "7 days ahead", or without a title or times, are dropped.

## Tuning

```json
{ "id": "com.webos.app.livetv", "params": { "id": "channelChange", "channelId": "<channelId>" } }
```

This goes to `applicationManager/launch` as an ordinary app call (no root). Behaviour when Live TV is already open, or
the TV is on another input, is still to be confirmed on a TV.

## Live picture

A web page can show broadcast TV with `<video autoplay muted><source type="service/webos-broadcast" src="tv://">`.
WAM opens a `utp.broadcast` session for the app's window (`open` with `updateLastChannelId: true`), takes the
picture and sound from Live TV (whose window is then "blocked"), and starts on Live TV's channel in about 2 s.
`muted` mutes it. Removing the element closes the session and hands the tuner back.

- `video.mediaId` is the session's `broadcastId` (`000000b6-4592-…`; the `b6F35…` id in the DVB logs isn't).
- `utp.broadcast/getCurrentChannel { "broadcastId" }` gives the channel it shows (`channel.channelId`).
- `utp.broadcast/changeChannel { "broadcastId", "channelId", "connection_timeout": 500 }` retunes it. `open`,
  `changeChannel` and `close` are in `default.permission`; `getChannelState` and `bind` aren't.
- The test TV has one tuner (`tv.hw.supportDualTuner` false), and because of `updateLastChannelId` a channel change
  also becomes Live TV's channel (`lastchannel.json`), so the guide changes it back when it leaves.
- LG's own guide shares Live TV's pipeline instead (`utp.broadcast/bind`, private), shrinking Live TV's picture into
  its box, or opens its own with `utp.broadcast/open { "options": { "appId", "windowId" } }`.

## Reminders

LG's guide sets a reminder by launching `com.webos.app.dvrpopup` with `activateType: "setReminder"` and the
programme's fields. The popup asks the viewer to press Done (it closes itself after about 18 s without a key) and then
makes one call, which the guide makes directly. It's in `default.permission`, open to every app, so no root is needed:

```json
// luna://com.webos.service.tvReservationAgent/watch/epgProgram/add
{
  "scheduleType": "watching",
  "channelId": "1_32_1_1_4168_4168_9018",
  "programId": "bbc_one_north_west_1/2026-12-1015:45",
  "programIdType": "online",
  "startTime": { "year": 2026, "month": 12, "day": 10, "hour": 15, "minute": 45, "second": 0 },
  "endTime": { "year": 2026, "month": 12, "day": 10, "hour": 16, "minute": 30, "second": 0 },
  "repeatType": "once",
  "repeatedWeekday": 0,
  "title": "The Marvellous Miniature Workshop"
}
```

- `programId` is the online event's `recordProgramId` (`epgDataType` 3 for the BBC and Channel 4, 2 for ITV), and the times are its `localStartTime` and
  `localEndTime`. The service checks the programme id against LG's listings ("Invalid program ID" otherwise); what a
  broadcast-only programme would need isn't known, so those can't have reminders.
- `tvReservationAgent/delete` with `{ "scheduleIdList": ["<_id>"] }` cancels one.
- `iepg/getReservationEventList` with `channelId` (every channel: an empty list finds nothing), `localStartTime` and
  `localEndTime` lists reminders and scheduled recordings, each with `_id`, `programId`, `channelId`, `startTime`
  and `title`. It's private to iepg, so it goes through the root bridge.

## Current channel

Live TV rewrites `/mnt/lg/cmn_data/lastchannel.json` (root-readable only) each time it tunes, and the file outlives
Live TV closing. The guide reads it through the root bridge:

```json
{ "lastInputType": 0, "lastPhysicalNum": 34, "lastMajorNum": 4, "lastMinorNum": 4, "lastFrequency": "578000", ... }
```

`<physical>_<major>_<minor>` is the middle of the iepg `channelId` (`1_34_4_4_8203_8384_9018`), which picks the
channel even when two transmitters carry the same numbers. Matching on major and minor alone is the fallback.

`luna://com.webos.service.apiadapter/tv/getCurrentChannel` returns the full channel, but only while Live TV's broadcast
is active. With Hearth or the guide in front it fails with "There is no active broadcast to bind", and its permission
groups (`system.remote`, `secondscreen.all`) aren't open to a dev app anyway.

## Not used

- Anything that changes TV state other than tuning and reminders.
