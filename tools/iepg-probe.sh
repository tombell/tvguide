#!/bin/sh
# Tries the schedule calls LG's own guide (com.webos.app.livemenu) makes, for one channel, and prints what comes back.
# Run on the TV as root:   ssh root@<tv-ip> sh -s -- "BBC ONE" < tools/iepg-probe.sh
# Read-only: it asks for guide data and the broadcast time, and changes nothing on the TV.
NAME=${1:?usage: iepg-probe.sh "<part of a channel name>"}
QML=/usr/palm/applications/com.webos.app.livemenu/qml
ask() { luna-send -n 1 -w 15000 -a "$1" "$2" "$3" </dev/null; }

echo "=== how LG's guide formats times and decides on Freeview Play ids"
grep -rn -A10 "function getStrFromDateObj" $QML | head -24
grep -rn -B2 -A3 "bFVPChannelId *[:=]" $QML | grep -v "fepgType" | head -24

echo "=== broadcast time"
TIME=$(ask com.webos.app.livemenu luna://com.palm.systemservice/time/getEffectiveBroadcastTime '{}')
echo "$TIME"

ask com.webos.service.iepg luna://com.webos.service.iepg/getChannelList '{"dataType":0,"sort":0,"attribute":[],"channelGroup":["All"],"channelMode":["Tuner"],"requestField":["channelId","channelName"],"format":1}' > /tmp/iepg-probe-channels.json
CID=$(node -e '
  var r = JSON.parse(require("fs").readFileSync("/tmp/iepg-probe-channels.json", "utf8")), c = r.names || {}, want = process.argv[1].toLowerCase();
  var row = (r.values || []).filter(function (v) { return String(v[c.channelName]).toLowerCase().indexOf(want) >= 0; })[0];
  if (row) { console.error("channel: " + row[c.channelName] + "  channelId=" + row[c.channelId]); console.log(row[c.channelId]); }
' "$NAME")
rm -f /tmp/iepg-probe-channels.json
[ -n "$CID" ] || { echo "no channel matching \"$NAME\""; exit 1; }

# local broadcast time, now and in 12 hours, in the TV's own "YYYY,MM,DD,hh,mm,ss" form (LG reads "local" with UTC getters)
RANGE=$(echo "$TIME" | node -e '
  var s = ""; process.stdin.on("data", function (d) { s += d; }).on("end", function () {
    var r = JSON.parse(s), t = r.local || Math.floor(Date.now() / 1000), p = function (n) { return (n < 10 ? "0" : "") + n; };
    var f = function (x) { var d = new Date(x * 1000); return [d.getUTCFullYear(), p(d.getUTCMonth() + 1), p(d.getUTCDate()), p(d.getUTCHours()), p(d.getUTCMinutes()), p(d.getUTCSeconds())].join(","); };
    console.log(f(t - (t % 1800)) + " " + f(t - (t % 1800) + 12 * 3600));
  });')
FROM=${RANGE% *}; TO=${RANGE#* }
echo "range (local): $FROM -> $TO"

show() {
  node -e '
    var s = ""; process.stdin.on("data", function (d) { s += d; }).on("end", function () {
      var r; try { r = JSON.parse(s); } catch (e) { return console.log("  not JSON: " + s.slice(0, 400)); }
      if (r.returnValue === false) return console.log("  error: " + JSON.stringify(r).slice(0, 400));
      var list = r.programList || [];
      console.log("  keys: " + Object.keys(r).join(", ") + "  |  programList: " + list.length);
      if (list[0]) console.log("  first item: " + JSON.stringify(list[0]).slice(0, 900));
      list.slice(0, 30).forEach(function (p) { console.log("  " + p.localStartTime + "  ->  " + p.localEndTime + "  " + (p.programName || p.title || "?")); });
    });'
}

for CALLER in com.webos.app.livemenu com.webos.service.iepg; do
  echo "=== as $CALLER: getCurrentNextEventList"
  ask $CALLER luna://com.webos.service.iepg/getCurrentNextEventList "{\"dataType\":0,\"channelId\":[\"$CID\"]}" | show
  echo "=== as $CALLER: getEventList (broadcast)"
  ask $CALLER luna://com.webos.service.iepg/getEventList "{\"dataType\":0,\"sort\":0,\"channelId\":[\"$CID\"],\"localStartTime\":\"$FROM\",\"localEndTime\":\"$TO\"}" | show
  echo "=== as $CALLER: getEventList (Freeview Play forward guide)"
  ask $CALLER luna://com.webos.service.iepg/getEventList "{\"dataType\":0,\"sort\":0,\"channelId\":[\"$CID\"],\"localStartTime\":\"$FROM\",\"localEndTime\":\"$TO\",\"bFVPChannelId\":true,\"fepgType\":\"Forward\"}" | show
done
