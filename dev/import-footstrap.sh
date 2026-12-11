#!/bin/bash
# Copies the Footstrap theme into this repo under our own name, so both can be installed together.
# Usage, on the branch "footstrap" only (see README, "Taking updates from Footstrap"):
#   dev/import-footstrap.sh /path/to/luci-theme-footstrap-checkout
set -euo pipefail
SRC=$(cd "$1" && pwd)/luci-theme-footstrap; REPO=$(cd "$(dirname "$0")/.." && pwd)
[ -f "$SRC/build-css.sh" ] || { echo "Not a Footstrap checkout: $1" >&2; exit 1; }
cd "$REPO"
rm -rf htdocs root ucode styles po build-css.sh mangle-tokens.sh mangle-classes.sh strip-build.sh Makefile LICENSE
cp -r "$SRC"/{htdocs,root,ucode,styles,po,build-css.sh,mangle-tokens.sh,mangle-classes.sh,strip-build.sh,Makefile,LICENSE} .
rm -f htdocs/luci-static/footstrap/cascade.css
# File and folder names. fs-*.js become nx-*.js: two packages must not own the same file.
find htdocs root ucode po -depth -name '*footstrap*' | while read -r f; do mv "$f" "$(dirname "$f")/$(basename "$f" | sed 's/footstrap/neodrics/')"; done
MODS=$(cd htdocs/luci-static/resources && ls fs-*.js | sed 's/^fs-//; s/\.js$//' | paste -sd'|')
for f in htdocs/luci-static/resources/fs-*.js; do mv "$f" "$(dirname "$f")/nx-${f##*/fs-}"; done
# Names inside the files. Copyright lines and links to the original project stay as they are.
grep -rlIE "footstrap|Footstrap|fs-($MODS)" htdocs root ucode styles po *.sh Makefile | while read -r f; do
	sed -i -E "/Copyright|VizzleTF/! { s/footstrap/neodrics/g; s/Footstrap/Neodrics/g }
		s/(require |require\('|: '|resources\/|\`)fs-($MODS)\b/\1nx-\2/g; s/\bfs-($MODS)\.js/nx-\1.js/g" "$f"
done
git -C "$1" log -1 --format='%H %cs' > dev/footstrap-version
echo "Imported $(cat dev/footstrap-version)"
