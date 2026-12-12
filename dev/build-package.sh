#!/bin/bash
# Builds dist/luci-theme-neodrics-<version>.apk for OpenWrt 25.12 and newer. The package is the same for every
# router model (it holds no compiled code). Usage: dev/build-package.sh [version]
# Follows the steps of our Makefile, which does the same inside OpenWrt's own build system.
# SIGN_KEY=/path/to/private.pem signs it for the Update button (dev/release.sh); the key never goes in the repo.
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=luci-theme-neodrics; VER=${1:-$(cat VERSION)}; REL=25.12.6
SDK=dev/.testrouter/sdk; TAR=openwrt-sdk-$REL-x86-64_gcc-14.3.0_musl.Linux-x86_64; URL=https://downloads.openwrt.org/releases/$REL/targets/x86/64
APK=$SDK/$TAR/staging_dir/host/bin/apk
if [ ! -x $APK ]; then
	mkdir -p $SDK; [ -f $SDK/$TAR.tar.zst ] || curl -fL -o $SDK/$TAR.tar.zst $URL/$TAR.tar.zst
	( cd $SDK && curl -fs $URL/sha256sums | grep "$TAR" | sha256sum -c )
	tar -I zstd -xf $SDK/$TAR.tar.zst -C $SDK $TAR/staging_dir/host
fi
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT; B=$W/build; F=$W/files; mkdir -p $B $F/www $F/usr/share/ucode/luci dist
cp -r htdocs root ucode $B/
sh build-css.sh $B/htdocs/luci-static/neodrics/cascade.css
for s in mangle-tokens mangle-classes; do sh $s.sh $B/htdocs/luci-static/neodrics/cascade.css $B/htdocs/luci-static/resources $B/ucode; done
sh strip-build.sh templates $B/ucode; sh strip-build.sh shell $B/root; sh strip-build.sh assets $B/htdocs/luci-static/neodrics
sed -i "s/const FS_VERSION *= *'[^']*'/const FS_VERSION = '$VER'/" $B/htdocs/luci-static/resources/nx-version.js
cp -r $B/htdocs/. $F/www/; cp -r $B/root/. $F/; cp -r $B/ucode/. $F/usr/share/ucode/luci/
find $F -type d -exec chmod 755 {} +; find $F -type f -exec chmod 644 {} +; chmod 755 $F/www/cgi-bin/* $F/etc/uci-defaults/* $F/usr/libexec/neodrics-update
M=$F/lib/apk/packages; mkdir -p $M
echo /etc/config/neodrics > $M/$NAME.conffiles
echo "/etc/config/neodrics $(sha256sum $F/etc/config/neodrics | cut -d' ' -f1)" > $M/$NAME.conffiles_static
( cd $F && find . -type f | sed 's/^\.//' | grep -v "^/lib/apk/packages" | sort ) > $M/$NAME.list
# Install scripts: the bodies come from the Makefile, so there is one copy of them.
body() { awk -v d="define Package/$NAME/$1" '$0==d{f=1;next} f&&/^endef/{exit} f' Makefile | sed '1{/^#!/d}; s/\$\$/$/g'; }
head_() { printf '#!/bin/sh\n%s[ "${IPKG_NO_SCRIPT}" = "1" ] && exit 0\n[ -s ${IPKG_INSTROOT}/lib/functions.sh ] || exit 0\n. ${IPKG_INSTROOT}/lib/functions.sh\nexport root="${IPKG_INSTROOT}"\nexport pkgname="%s"\n' "$1" $NAME; }
{ head_ ''; printf 'add_group_and_user\ndefault_postinst\n'; body postinst; } > $W/post-install
{ head_ $'export PKG_UPGRADE=1\n'; printf 'add_group_and_user\ndefault_postinst\n'; body postinst; } > $W/post-upgrade
{ head_ ''; echo default_prerm; } > $W/pre-deinstall
{ echo '#!/bin/sh'; body postrm; } > $W/post-deinstall
for s in post-install post-upgrade pre-deinstall post-deinstall; do sh -n $W/$s; done
OUT=dist/$NAME-$VER.apk
# As root of a private namespace, so that every file in the package belongs to root.
unshare --map-root-user $APK mkpkg --info "name:$NAME" --info "version:$VER" --info "arch:noarch" --info "license:Apache-2.0" \
	--info "description:Neodrics theme for OpenWrt, based on Footstrap: live Home page, devices, security check, tools" \
	--info "maintainer:Neodrics Technologies" --info "url:https://neodrics.com" --info "origin:$NAME" --info "depends:libc luci-base" \
	$(for s in post-install post-upgrade pre-deinstall post-deinstall; do echo --script $s:$W/$s; done) \
	${SIGN_KEY:+--sign-key "$SIGN_KEY"} --files $F --output $OUT
( cd dist && sha256sum $NAME-$VER.apk > $NAME-$VER.apk.sha256 ); ls -l $OUT
