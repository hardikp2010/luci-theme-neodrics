#!/bin/sh
# Pretends to be a router's status services. Every value is made up.
O=${0##*/}
[ "$1" = list ] && { case $O in
system) echo '{"board":{},"info":{}}';;
network.interface) echo '{"dump":{}}';;
network.device) echo '{"status":{"name":"str"}}';;
network.wireless) echo '{"status":{}}';;
rc) echo '{"list":{"name":"str","skip_running_check":true},"init":{"name":"str","action":"str"}}';;
iwinfo) echo '{"devices":{},"info":{"device":"str"},"assoclist":{"device":"str"},"scan":{"device":"str"},"freqlist":{"device":"str"},"txpowerlist":{"device":"str"},"countrylist":{"device":"str"},"survey":{"device":"str"},"phyname":{"section":"str"}}';;
esac; exit; }
read -r IN
DEV=$(echo "$IN" | jsonfilter -e '@.device' -e '@.name' 2>/dev/null | head -1)
UP=$(cut -d. -f1 /proc/uptime)
[ -e /mock/broken ] && [ "$O" != system ] && exit 1
case $O.$2 in
system.info) echo "{\"localtime\":$(date +%s),\"uptime\":$UP,\"load\":[9830,6553,4096],\"memory\":{\"total\":507625472,\"free\":317465344,\"shared\":13553664,\"buffered\":0,\"available\":331087872,\"cached\":62151936},\"root\":{\"total\":111588,\"free\":103268,\"used\":8320,\"avail\":103268},\"tmp\":{\"total\":247864,\"free\":234628,\"used\":13236,\"avail\":234628},\"swap\":{\"total\":0,\"free\":0}}";;
system.board) cat /mock/board.json;;
network.interface.dump) sed "s/@UP@/$UP/g" /mock/interfaces.json;;
network.wireless.status) cat /mock/wireless.json;;
network.device.status)
	if [ -n "$DEV" ]; then
		awk -v t="$(cut -d' ' -f1 /proc/uptime)" 'BEGIN{ rx=t*4200000+2.6e7*sin(t/7)+9e6*sin(t/2.3)+6e8; tx=t*520000+2.4e6*sin(t/5)+9e7; printf "{\"up\":true,\"carrier\":true,\"speed\":\"1000F\",\"type\":\"Network device\",\"mtu\":1500,\"macaddr\":\"02:00:00:00:00:01\",\"statistics\":{\"rx_bytes\":%.0f,\"tx_bytes\":%.0f,\"rx_packets\":1,\"tx_packets\":1}}\n",rx,tx }'
	else echo '{"lan1":{"up":true,"carrier":true,"speed":"1000F","link-supported":["1000baseT-F"]},"lan2":{"up":true,"carrier":true,"speed":"100F","link-supported":["1000baseT-F"]},"lan3":{"up":true,"carrier":true,"speed":"2500F","link-supported":["1000baseT-F"]},"lan4":{"up":true,"carrier":false,"link-supported":["1000baseT-F"]},"wan":{"speed":"1000F","link-supported":["1000baseT-F"],"up":true,"carrier":true,"type":"Network device","macaddr":"02:00:00:00:00:01"},"br-lan":{"up":true,"carrier":true,"type":"bridge","macaddr":"02:00:00:00:00:02","bridge-members":["lan1","phy0-ap0","phy1-ap0"]},"br-home":{"up":true,"carrier":true,"type":"bridge","macaddr":"02:00:00:00:00:03","bridge-members":["lan2","phy0-ap1","phy1-ap1"]},"br-servers":{"up":true,"carrier":true,"type":"bridge","macaddr":"02:00:00:00:00:04","bridge-members":["lan3","lan4"]}}'; fi;;
rc.list) echo '{"dnsmasq":{"start":19,"enabled":true,"running":true},"firewall":{"start":19,"enabled":true},"wpad":{"enabled":true,"running":true},"adblock":{"enabled":true,"running":true},"sysntpd":{"enabled":true,"running":false},"dropbear":{"enabled":true,"running":true},"ttyd":{"enabled":false,"running":false}}';;
iwinfo.devices) echo '{"devices":["phy0-ap0","phy0-ap1","phy1-ap0","phy1-ap1"]}';;
iwinfo.info) case $DEV in phy0*) c=1;f=2412;;*) c=149;f=5745;;esac; case $DEV in *ap0) n=OFFICE;;*) n=HOME;;esac; [ -e /mock/hostile ] && n='<img/src=x/onerror=window.pwned=2>'; echo "{\"phy\":\"${DEV%%-*}\",\"ssid\":\"DEMO-$n\",\"mode\":\"Master\",\"channel\":$c,\"frequency\":$f,\"quality\":55,\"quality_max\":70,\"signal\":-55,\"noise\":-92,\"bitrate\":866000,\"encryption\":{\"enabled\":true,\"wpa\":[2],\"authentication\":[\"psk\"],\"ciphers\":[\"ccmp\"]},\"htmode\":\"HE80\",\"hwmodes\":[\"ax\"],\"hardware\":{\"name\":\"Demo radio\"}}";;
iwinfo.assoclist) case $DEV in
	phy1-ap0) echo '{"results":[{"mac":"02:00:00:00:10:01","signal":-48,"noise":-92,"rx":{"rate":866000,"mhz":80},"tx":{"rate":866000,"mhz":80}}]}';;
	phy1-ap1) echo '{"results":[{"mac":"02:00:00:00:20:01","signal":-61,"noise":-92,"rx":{"rate":600000,"mhz":80},"tx":{"rate":600000,"mhz":80}},{"mac":"02:00:00:00:20:02","signal":-70,"noise":-92,"rx":{"rate":300000,"mhz":80},"tx":{"rate":300000,"mhz":80}}]}';;
	phy0-ap1) echo '{"results":[{"mac":"02:00:00:00:20:03","signal":-82,"noise":-90,"rx":{"rate":19500,"mhz":20},"tx":{"rate":19500,"mhz":20}}]}';;
	*) echo '{"results":[]}';; esac;;
*) echo '{"results":[]}';;
esac
