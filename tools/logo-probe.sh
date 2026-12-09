#!/bin/sh
# Finds where LG's own guide (com.webos.app.livemenu) gets each channel's logo image.
# Run on the TV as root:   ssh root@<tv-ip> sh -s < tools/logo-probe.sh
# Read-only: it reads files and asks for the channel list. It changes nothing on the TV.
APP=/usr/palm/applications/com.webos.app.livemenu/qml
ask() { luna-send -n 1 -w 15000 -a com.webos.service.iepg "$1" "$2" </dev/null; }

echo "=== every logo line in the channel row"
grep -n -i "logo" $APP/Pages/Page1/Components/ChannelItem.qml | cut -c1-300 | head -60

echo
echo "=== the code that sets the logo image there"
for n in $(grep -n -i -E "logo.*(source|url|path)|(source|url|path).*logo" $APP/Pages/Page1/Components/ChannelItem.qml | cut -d: -f1 | head -6); do
  echo "--- ChannelItem.qml:$n"
  sed -n "$((n > 10 ? n - 10 : 1)),$((n + 10))p" $APP/Pages/Page1/Components/ChannelItem.qml | cut -c1-300
done

echo
echo "=== the channel list calls LG's guide makes"
sed -n '1,60p' $APP/Interfaces/ChannelInterfaces/AppServices.js | cut -c1-300
grep -n -A6 "requestField" $APP/Interfaces/ChannelInterfaces/ChannelInterfaces.qml | cut -c1-400 | head -40

echo
echo "=== every logo or image field the channel interface reads"
grep -n -i -E "logo|imgUrl|image" $APP/Interfaces/ChannelInterfaces/ChannelInterfaces.qml | cut -c1-300 | head -60

echo
echo "=== the channel list's columns and first channel, asking for likely logo fields"
R=$(ask luna://com.webos.service.iepg/getChannelList \
  '{"dataType":0,"sort":0,"channelGroup":["All"],"channelMode":["Tuner"],"format":1,"requestField":["channelId","channelName","imgUrl","imgUrl2","channelLogo","logoUrl","channelLogoUrl"]}')
echo "$R" | sed -n 's/.*"names":\({[^}]*}\).*/columns: \1/p'
echo "$R" | sed -n 's/.*"values":\[\(\[[^]]*\]\).*/first:   \1/p' | cut -c1-600
