#!/bin/sh
# Shows what LG's guide services hold for one channel, asked exactly as the guide asks (packages/tuner/src/tuner.ts).
# Run on the TV as root:   ssh root@<tv-ip> sh -s -- "BBC ONE" < tools/epg-probe.sh
# Prints the channel's ids, then its now/next (programPF) and the start of its schedule (programSCH), with times as
# the TV stores them (read as UTC by the guide). Read-only: it changes nothing on the TV.
NAME=${1:?usage: epg-probe.sh "<part of a channel name>"}
ask() { luna-send -n 1 -w 15000 -a com.webos.service.iepg "$1" "$2" </dev/null; }
KIND=com.webos.service.legacybroadcast.

echo "TV clock (UTC): $(date -u '+%Y-%m-%d %H:%M:%S')"
ask luna://com.webos.service.iepg/getChannelList '{"dataType":0,"sort":0,"attribute":[],"channelGroup":["All"],"channelMode":["Tuner"],"requestField":["channelId","channelNumber","channelName","signalChannelId"],"format":1}' > /tmp/epg-probe-channels.json
ID=$(node -e '
  var r = JSON.parse(require("fs").readFileSync("/tmp/epg-probe-channels.json", "utf8")), c = r.names || {}, want = process.argv[1].toLowerCase();
  var rows = (r.values || []).filter(function (v) { return String(v[c.channelName]).toLowerCase().indexOf(want) >= 0; });
  rows.forEach(function (v) { console.error("channel: " + v[c.channelNumber] + " " + v[c.channelName] + "  signalChannelId=" + JSON.stringify(v[c.signalChannelId]) + "  channelId=" + v[c.channelId]); });
  if (rows.length) console.log(rows[0][c.signalChannelId]);
' "$NAME")
rm -f /tmp/epg-probe-channels.json
[ -n "$ID" ] || { echo "no channel matching \"$NAME\""; exit 1; }

show() {
  node -e '
    var s = ""; process.stdin.on("data", function (d) { s += d; }).on("end", function () {
      var r; try { r = JSON.parse(s); } catch (e) { return console.log("  not JSON: " + s.slice(0, 300)); }
      if (r.returnValue === false) return console.log("  error: " + (r.errorText || JSON.stringify(r)));
      var rows = r.results || [];
      console.log("  " + rows.length + " rows" + (r.next ? " (more pages)" : ""));
      rows.slice(0, 12).forEach(function (p) { console.log("  " + p.startTime + "  ->  " + p.endTime + "  " + p.programName); });
    });'
}
echo "programPF (now/next), first page:"
ask luna://com.webos.epgdb/find "{\"query\":{\"from\":\"${KIND}programPF:4\",\"limit\":500}}" | node -e '
  var s = ""; process.stdin.on("data", function (d) { s += d; }).on("end", function () {
    var r = JSON.parse(s), id = process.argv[1], rows = (r.results || []).filter(function (p) { return String(p.signalChannelId) === id; });
    console.log("  " + (r.results || []).length + " rows for all channels" + (r.next ? " (more pages)" : "") + ", " + rows.length + " for this one");
    rows.forEach(function (p) { console.log("  " + p.startTime + "  ->  " + p.endTime + "  " + p.programName); });
  });' "$ID"
echo "programSCH (schedule), where signalChannelId = \"$ID\":"
ask luna://com.webos.epgdb/find "{\"query\":{\"from\":\"${KIND}programSCH:4\",\"where\":[{\"prop\":\"signalChannelId\",\"op\":\"=\",\"val\":\"$ID\"}],\"limit\":500}}" | show
