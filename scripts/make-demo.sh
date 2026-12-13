#!/usr/bin/env bash
# Generates short H.264/AAC test clips for the browser demo (public/demo) and,
# with an argument, a complete demo Kinokid folder you can point the app at:
#   scripts/make-demo.sh                 -> public/demo/*.mp4
#   scripts/make-demo.sh /tmp/kinokid-demo    -> /tmp/kinokid-demo/{config.toml,movies,posters}
#   npm run tauri dev -- -- /tmp/kinokid-demo/config.toml
set -euo pipefail
cd "$(dirname "$0")/.."
command -v ffmpeg >/dev/null || { echo "needs ffmpeg"; exit 1; }

clip() { # out seconds pattern freq
  ffmpeg -loglevel error -y -f lavfi -i "$3=size=1280x720:rate=30:duration=$2" \
    -f lavfi -i "sine=frequency=$4:duration=$2" -shortest \
    -c:v libx264 -pix_fmt yuv420p -preset veryfast -c:a aac -movflags +faststart "$1"
}

mkdir -p public/demo
clip public/demo/rainbow.mp4 8 testsrc2 440
clip public/demo/ep1.mp4 5 smptebars 330
clip public/demo/ep2.mp4 5 rgbtestsrc 550
echo "browser demo clips -> public/demo"

if [ $# -ge 1 ]; then
  D="$1"; mkdir -p "$D/movies" "$D/cartoons" "$D/posters"
  cp public/demo/rainbow.mp4 "$D/movies/"
  cp public/demo/ep1.mp4 "$D/cartoons/Episode 1.mp4"
  cp public/demo/ep2.mp4 "$D/cartoons/Episode 2.mp4"
  cp public/demo/ep1.mp4 "$D/cartoons/Episode 10.mp4"
  ffmpeg -loglevel error -y -f lavfi -i "mandelbrot=size=400x600" -frames:v 1 "$D/posters/rainbow.jpg"
  cat > "$D/config.toml" <<'TOML'
[settings]
fullscreen = false
end_screen_timeout = 8

[movies.1]
title = "Rainbow Test"
poster = "posters/rainbow.jpg"
file = "movies/rainbow.mp4"

[movies.2]
title = "Cartoon Party"
files = ["cartoons/"]
emoji = "🐶"
color = "#3bceac"

[movies.3]
title = "Missing Movie"
file = "movies/nope.mp4"
emoji = "🦖"
TOML
  echo "demo Kinokid folder -> $D"
fi
