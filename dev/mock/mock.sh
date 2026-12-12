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
network.interface.dump) [ -e /mock/ap ] && { echo "{\"interface\":[{\"interface\":\"lan\",\"up\":true,\"uptime\":$UP,\"l3_device\":\"br-home\",\"device\":\"br-home\",\"proto\":\"static\",\"ipv4-address\":[{\"address\":\"192.168.20.2\",\"mask\":24}],\"route\":[{\"target\":\"0.0.0.0\",\"mask\":0,\"nexthop\":\"192.168.20.1\"}]}]}"; exit; }
	sed "s/@UP@/$UP/g" /mock/interfaces.json;;
network.wireless.status) cat /mock/wireless.json;;
network.device.status)
	if [ -n "$DEV" ]; then
		awk -v t="$(cut -d' ' -f1 /proc/uptime)" 'BEGIN{ rx=t*4200000+2.6e7*sin(t/7)+9e6*sin(t/2.3)+6e8; tx=t*520000+2.4e6*sin(t/5)+9e7; printf "{\"up\":true,\"carrier\":true,\"speed\":\"1000F\",\"type\":\"Network device\",\"mtu\":1500,\"macaddr\":\"02:00:00:00:00:01\",\"statistics\":{\"rx_bytes\":%.0f,\"tx_bytes\":%.0f,\"rx_packets\":1,\"tx_packets\":1}}\n",rx,tx }'
	else awk -v t="$(cut -d' ' -f1 /proc/uptime)" 'function st(a,b){ return sprintf("\"statistics\":{\"rx_bytes\":%.0f,\"tx_bytes\":%.0f},",t*a+a*sin(t/7)*3+6e8,t*b+b*sin(t/5)*3+9e8) }
		{ gsub(/@WAN@/,st(4200000,520000)); gsub(/@OFFICE@/,st(310000,2600000)); gsub(/@HOME@/,st(190000,1500000)); gsub(/@SRV@/,st(20000,100000)); print }' /mock/links.json; fi;;
rc.list) echo '{"dnsmasq":{"start":19,"enabled":true,"running":true},"firewall":{"start":19,"enabled":true},"wpad":{"enabled":true,"running":true},"adblock":{"enabled":true,"running":true},"sysntpd":{"enabled":true,"running":false},"dropbear":{"enabled":true,"running":true},"ttyd":{"enabled":false,"running":false}}';;
iwinfo.devices) echo '{"devices":["phy0-ap0","phy0-ap1","phy1-ap0","phy1-ap1","phy1-ap1.sta1","phy0-ap1.sta1"]}';;
iwinfo.survey) case $DEV in phy0*) echo "{\"results\":[{\"mhz\":2412,\"noise\":-90,\"active_time\":$((UP*1000)),\"busy_time\":$((UP*760))}]}";; *) echo "{\"results\":[{\"mhz\":5745,\"noise\":-92,\"active_time\":$((UP*1000)),\"busy_time\":$((UP*180))}]}";; esac;;
iwinfo.info) case $DEV in phy0*) c=1;f=2412;w=HE20;;*) c=149;f=5745;w=HE80;;esac; case $DEV in *ap0) n=OFFICE;;*) n=HOME;;esac; [ -e /mock/hostile ] && n='<img/src=x/onerror=window.pwned=2>'; echo "{\"phy\":\"${DEV%%-*}\",\"ssid\":\"DEMO-$n\",\"mode\":\"Master\",\"channel\":$c,\"frequency\":$f,\"quality\":55,\"quality_max\":70,\"signal\":-55,\"noise\":-92,\"bitrate\":866000,\"encryption\":{\"enabled\":true,\"wpa\":[2],\"authentication\":[\"psk\"],\"ciphers\":[\"ccmp\"]},\"htmode\":\"$w\",\"hwmodes\":[\"ax\"],\"hardware\":{\"name\":\"Demo radio\"}}";;
iwinfo.assoclist) case $DEV in
	phy1-ap0) echo '{"results":[{"mac":"02:00:00:00:10:01","signal":-48,"noise":-92,"rx":{"rate":866000,"mhz":80},"tx":{"rate":866000,"mhz":80}}]}';;
	phy1-ap1) echo '{"results":[{"mac":"02:00:00:00:20:01","signal":-61,"noise":-92,"rx":{"rate":600000,"mhz":80},"tx":{"rate":600000,"mhz":80}},{"mac":"02:00:00:00:20:02","signal":-70,"noise":-92,"rx":{"rate":300000,"mhz":80},"tx":{"rate":300000,"mhz":80}}]}';;
	phy1-ap1.sta1) awk -v t="$(cut -d' ' -f1 /proc/uptime)" 'BEGIN{ printf "{\"results\":[{\"mac\":\"06:00:00:00:55:12\",\"signal\":-58,\"noise\":-92,\"rx\":{\"rate\":1201000,\"mhz\":80,\"bytes\":%.0f},\"tx\":{\"rate\":1201000,\"mhz\":80,\"bytes\":%.0f}}]}\n", t*90000+1e7, t*800000+2e7 }';;
	phy0-ap1.sta1) echo '{"results":[{"mac":"06:00:00:00:55:11","signal":-47,"noise":-90,"rx":{"rate":286000,"mhz":20},"tx":{"rate":286000,"mhz":20}}]}';;
	phy0-ap1) [ -e /mock/moved ] && { echo '{"results":[{"mac":"02:00:00:00:20:05","signal":-64,"noise":-90,"inactive":'"${MOVED_MS:-300000}"',"rx":{"rate":1000},"tx":{"rate":1000}}]}'; exit; }
		echo '{"results":[{"mac":"02:00:00:00:77:20","signal":-66,"noise":-90,"rx":{"rate":144000,"mhz":20},"tx":{"rate":144000,"mhz":20}},{"mac":"02:00:00:00:20:03","signal":-82,"noise":-90,"rx":{"rate":19500,"mhz":20},"tx":{"rate":19500,"mhz":20}}]}';;
	*) echo '{"results":[]}';; esac;;
*) echo '{"results":[]}';;
esac
