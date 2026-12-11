#!/bin/sh
mkdir -p /tmp/run/ubus /tmp/run/adblock /tmp/log /tmp/lock /tmp/state /tmp/resolv.conf.d; ln -s /tmp/run /var/run 2>/dev/null
cat > /tmp/dhcp.leases <<L
$(( $(date +%s) + 41000 )) 02:00:00:00:10:01 192.168.10.21 work-laptop *
$(( $(date +%s) + 13000 )) 02:00:00:00:10:02 192.168.10.22 office-pc *
$(( $(date +%s) + 26000 )) 02:00:00:00:20:01 192.168.20.31 iPhone *
$(( $(date +%s) + 9000 )) 02:00:00:00:20:02 192.168.20.32 living-room-tv *
$(( $(date +%s) + 33000 )) 02:00:00:00:20:03 192.168.20.33 Camera-hall *
$(( $(date +%s) + 12000 )) 02:00:00:00:20:04 192.168.20.34 * *
$(( $(date +%s) + 36000 )) 02:00:00:00:20:05 192.168.20.35 Galaxy-S24 *
$(( $(date +%s) + 39000 )) 02:00:00:00:20:06 192.168.20.36 bedroom-speaker-with-a-very-long-name-indeed *
$(( $(date +%s) + 2000 )) 02:00:00:00:20:07 192.168.20.37 old-tablet *
$(( $(date +%s) + 40000 )) 02:00:00:00:30:01 192.168.30.3 server1 *
L
echo "{\"adblock_status\":\"enabled\",\"blocked_domains\":\"334 671\"}" > /tmp/run/adblock/adblock.runtime.json
[ -e /mock/hostile ] && echo "$(( $(date +%s) + 9000 )) 02:00:00:00:20:66 192.168.20.66 <img/src=x/onerror=window.pwned=1> *" >> /tmp/dhcp.leases
ubusd & sleep 1
logd -S 64 & 
rpcd & sleep 1
exec uhttpd -f -h /www -r OpenWrt -x /cgi-bin -u /ubus -t 60 -T 30 -k 20 -A 1 -n 3 -N 100 -p 127.0.0.1:$PORT
