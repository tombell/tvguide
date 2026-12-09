# LG services

Every call here is taken from CleanYourTV's tuner add-on (`addons/catalog/tuner/tuner.js` and its `addon.json`), which
asks the same services LG's own guide (`com.webos.app.livemenu`) uses. The approach is Tech-Dex's (CleanYourTV pull
request 144). None of these endpoints or payloads are guessed. Code: `packages/tuner/src/tuner.ts`.

| Purpose | URI | Caller |
| --- | --- | --- |
| Channels | `luna://com.webos.service.iepg/getChannelList` | `com.webos.service.iepg` (root bridge) |
| Now/next, schedules | `luna://com.webos.epgdb/find` | `com.webos.service.iepg` (root bridge, required) |
| Tune | `luna://com.webos.applicationManager/launch` | the app itself |

## Channels

```json
{
  "dataType": 0, "sort": 0,
  "attribute": [{"filterType": "skipped", "value": false}, {"filterType": "Invisible", "value": false}],
  "channelGroup": ["All"], "channelMode": ["Tuner"],
  "requestField": ["channelId", "channelNumber", "channelName", "signalChannelId", "majorNumber", "minorNumber", "channelMode"],
  "format": 1
}
```

- `attribute` is the filter LG's guide uses (not skipped, not hidden). If it returns nothing, the call is repeated
  with `attribute: []`.
- With `format: 1`, the reply is a table: `values` is a list of rows and `names` maps each field to its column.
  Columns are always looked up through `names`, never assumed.
- `signalChannelId` joins channels to programmes. `channelId` is what tunes a channel.
- Rows without a `signalChannelId` or name are dropped, and duplicates are removed.
- Order: `majorNumber`, then `minorNumber`, then name. This is CleanYourTV's approach and is meant to match the TV's
  own order (still to be confirmed on Freeview, see [development.md](development.md)).

## Programmes

```json
{"query": {"from": "com.webos.service.legacybroadcast.programPF:4", "limit": 500}}
{"query": {"from": "com.webos.service.legacybroadcast.programSCH:4", "limit": 500,
           "where": [{"prop": "signalChannelId", "op": "=", "val": "<id>"}]}}
```

- `programPF` is present/following: now and next for every channel, in one or two pages.
- `programSCH` is the schedule. It can only be selected by `signalChannelId`: there's no time filter.
- `epgdb` refuses a `limit` above 500. A reply with `next` has more rows, and the value goes back as `query.page`.
  Reading stops after 12 pages (6,000 rows for one channel).
- `epgdb` only answers a caller named `com.webos.service.iepg`, which is why the root bridge exists.
- Row fields used: `signalChannelId`, `programName`, `startTime`, `endTime`, `description` (kept up to 600
  characters), `genre`.
- Times look like `"2026,12,09,20,30,00"` and are read as **UTC**, as CleanYourTV does. Display converts to the TV's
  local time. This needs checking on a UK TV during British Summer Time.
- Programmes outside "ended more than 2 hours ago" to "72 hours ahead", or without a title or times, are dropped.

## Tuning

```json
{"id": "com.webos.app.livetv", "params": {"id": "channelChange", "channelId": "<channelId>"}}
```

This goes to `applicationManager/launch` as an ordinary app call (no root). Behaviour when Live TV is already open, or
the TV is on another input, is still to be confirmed on a TV.

## Not used

- Channel logos: the channel list call above has no logo field.
- Anything that changes TV state other than tuning.
