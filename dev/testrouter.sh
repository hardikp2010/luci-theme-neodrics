#!/bin/bash
# Runs a real OpenWrt web interface on this computer, with made-up router data, to test the theme safely.
# Usage: dev/testrouter.sh start | stop | sync | install FILE.apk | remove        Page: http://127.0.0.1:8088   user: root   password: test
set -e
cd "$(dirname "$0")/.."
VER=25.12.6; T=dev/.testrouter; ROOT=$T/root; PORT=8088
URL=https://downloads.openwrt.org/releases/$VER/targets/x86/64; TAR=openwrt-$VER-x86-64-rootfs.tar.gz
inside() { bwrap --unshare-user --unshare-pid --uid 0 --gid 0 --bind $ROOT / --dev /dev --proc /proc --tmpfs /tmp --clearenv --setenv PATH /usr/sbin:/usr/bin:/sbin:/bin "$@"; }
# With an installed package, the package's own files are tested, not the working copy.
installed() { [ -f $ROOT/lib/apk/packages/luci-theme-neodrics.list ]; }
sync_theme() {
	installed || copy_theme
	copy_mocks
}
copy_theme() {
	sh build-css.sh >/dev/null
	cp -r htdocs/. "$ROOT/www/"; cp -r root/www/. "$ROOT/www/"
	cp -r ucode/. "$ROOT/usr/share/ucode/luci/"
	cp -r root/usr/. "$ROOT/usr/"
	mkdir -p "$ROOT/etc/neodrics"
	for f in bg:login-bg logo:logo; do ln -sfn "/etc/neodrics/${f#*:}" "$ROOT/www/luci-static/neodrics/${f%%:*}"; done
	[ -f "$ROOT/etc/config/neodrics" ] || cp root/etc/config/neodrics "$ROOT/etc/config/"
}
copy_mocks() {
	cp dev/mock/uci/* "$ROOT/etc/config/"
	mkdir -p "$ROOT/usr/libexec/rpcd"
	install -m755 dev/mock/mock.sh "$ROOT/usr/libexec/rpcd/system"
	for o in network.interface network.device network.wireless iwinfo rc; do cp "$ROOT/usr/libexec/rpcd/system" "$ROOT/usr/libexec/rpcd/$o"; done
	mkdir -p "$ROOT/mock"; cp dev/mock/*.json "$ROOT/mock/"
	# Stand-ins for the add-ons, so the Tools area can be tested.
	cp dev/mock/addons/menu.json "$ROOT/usr/share/luci/menu.d/zz-mock-addons.json"
	cp dev/mock/addons/acl.json "$ROOT/usr/share/rpcd/acl.d/zz-mock-addons.json"
	install -m755 dev/mock/addons/nlbwmon-action "$ROOT/usr/libexec/nlbwmon-action"
	cp dev/mock/addons/luci-wol "$ROOT/etc/config/"
	rm -f "$ROOT/bin/ping"; install -m755 dev/mock/ping "$ROOT/bin/ping"
	rm -f "$ROOT/usr/sbin/brctl" "$ROOT/sbin/ip"; install -m755 dev/mock/brctl "$ROOT/usr/sbin/brctl"; install -m755 dev/mock/ip "$ROOT/sbin/ip"
	printf "config neodrics settings\n\nconfig node n020000005510\n\toption mac 02:00:00:00:55:10\n\toption name 'Upstairs router'\n\toption place 'First floor'\n\toption url http://192.168.20.2\n\nconfig node n020000009901\n\toption mac 02:00:00:00:99:01\n\toption name 'Provider box'\n" > "$ROOT/etc/config/neodrics"
}
stop() { [ -f $T/pid ] && kill -- "-$(cat $T/pid)" 2>/dev/null || true; rm -f $T/pid; }
case "$1" in
start)
	mkdir -p $T
	[ -f $T/$TAR ] || { curl -fL -o $T/$TAR.part $URL/$TAR; mv $T/$TAR.part $T/$TAR; }
	( cd $T && curl -fs $URL/sha256sums | grep " \*$TAR" | sha256sum -c )
	if [ ! -d $ROOT ]; then
		mkdir -p $ROOT; tar xzf $T/$TAR -C $ROOT --exclude='./dev/*'
		H=$(openssl passwd -1 test); sed -i "s|^root:[^:]*:|root:$H:|" $ROOT/etc/shadow
		rm -f $ROOT/usr/lib/rpcd/iwinfo.so
	fi
	stop; sync_theme
	cp dev/mock/init.sh $ROOT/init-test.sh
	setsid bwrap --unshare-user --unshare-pid --unshare-ipc --unshare-uts --uid 0 --gid 0 --hostname OpenWrt \
		--bind $ROOT / --dev /dev --proc /proc --ro-bind /sys /sys --tmpfs /tmp --setenv PORT $PORT \
		--clearenv --setenv PATH /usr/sbin:/usr/bin:/sbin:/bin --setenv PORT $PORT \
		/bin/sh /init-test.sh > $T/router.log 2>&1 < /dev/null &
	echo $! > $T/pid
	for i in $(seq 1 30); do curl -s -o /dev/null http://127.0.0.1:$PORT/cgi-bin/luci/ && break; sleep 0.5; done
	echo "Test router: http://127.0.0.1:$PORT  (root / test)";;
sync) sync_theme; echo "Theme copied. Reload the page.";;
install) [ -f "$2" ] || exit 1
	stop; rm -rf $ROOT; "$0" start >/dev/null; stop          # a fresh router ...
	cp "$2" $ROOT/theme.apk
	# ... without the copied theme, so that only the package provides it
	(cd htdocs && find . -type f | grep -E 'neodrics|/nx-') | while read -r f; do rm -f "$ROOT/www/$f"; done
	rm -rf $ROOT/usr/share/ucode/luci/template/themes/neodrics $ROOT/usr/share/luci/menu.d/*neodrics* $ROOT/usr/share/rpcd/acl.d/*neodrics* $ROOT/etc/config/neodrics $ROOT/etc/neodrics $ROOT/www/cgi-bin/*neodrics*
	inside /usr/bin/apk add --allow-untrusted --no-network /theme.apk;;
remove) stop; inside /usr/bin/apk del --no-network luci-theme-neodrics;;
stop) stop; echo "Stopped.";;
*) sed -n 2,4p "$0";;
esac
