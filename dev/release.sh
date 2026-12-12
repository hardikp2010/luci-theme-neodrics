#!/bin/bash
# Puts the signed package of VERSION in releases/, where the theme's Update button looks
# (root/usr/libexec/neodrics-update): the package and a file `latest` naming its version.
# Usage: SIGN_KEY=/path/to/neodrics-theme-signing.pem dev/release.sh
# The private key stays outside the repo; its public half is root/usr/share/neodrics/keys/.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${SIGN_KEY:?set SIGN_KEY to the private signing key, kept outside the repo}"
V=$(cat VERSION); P=luci-theme-neodrics-$V.apk
APK=$(ls -d dev/.testrouter/sdk/*/staging_dir/host/bin)/apk
SIGN_KEY="$SIGN_KEY" bash dev/build-package.sh
$APK --keys-dir "$PWD/root/usr/share/neodrics/keys" verify dist/$P >/dev/null || { echo "Signature check failed: not released." >&2; exit 1; }
mkdir -p releases; rm -f releases/*.apk; cp dist/$P releases/; echo "$V" > releases/latest
echo "Released $V: releases/$P (signature checked). Commit and push releases/ to publish it."
