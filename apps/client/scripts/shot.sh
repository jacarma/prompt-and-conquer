#!/bin/sh
# A screenshot of the map without a phone: headless Chrome with software WebGL
# (SwiftShader), the game in simulator mode (no pairing needed).
#
#   scripts/shot.sh out.png [seed] [x,z] [zoom] [width,height]
#
# x,z: the absolute tile to look at; zoom: half the width seen, in tiles.
# Needs the game served at http://localhost:8080 (the sandbox) and Chrome.
set -e
out=${1:?usage: shot.sh out.png [seed] [x,z] [zoom] [w,h]}
seed=${2:-7}; at=${3:-24,32}; zoom=${4:-6}; size=${5:-600,600}
chrome=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
"$chrome" --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --hide-scrollbars \
  --window-size="$size" --virtual-time-budget=15000 --screenshot="$out" \
  "http://localhost:8080/?backend=sim&speed=0.01&seed=$seed&at=$at&zoom=$zoom" >/dev/null 2>&1
echo "$out"
