#!/bin/sh
# Stamp a new version on every CSS/JS link so browsers and Cloudflare fetch fresh files.
# Run before committing a change to css/ or js/:   sh scripts/bump-version.sh
set -e
cd "$(dirname "$0")/.."
V=$(date -u +%Y%m%d%H%M)
sed -i.bak -E "s/\?v=[0-9a-z]+/?v=$V/g; s/FF_VERSION = \"[0-9a-z]+\"/FF_VERSION = \"$V\"/" index.html privacy.html && rm -f index.html.bak privacy.html.bak
echo "Asset version is now $V"
