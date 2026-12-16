#!/usr/bin/env bash
# Inside the test image: playback <app binary | .deb | .AppImage> [run.mjs options]
set -euo pipefail
app=$1; shift
case "$app" in
  *.deb) apt-get update -qq && apt-get install -y -qq --no-install-recommends "$(realpath "$app")" >/dev/null; app=/usr/bin/kinokid ;;
  *.AppImage) cp "$app" /tmp/kinokid.AppImage; chmod +x /tmp/kinokid.AppImage; app=/tmp/kinokid.AppImage ;;
esac
# sound goes to a dummy device; without any, GStreamer fails instead of playing silently
pulseaudio --system=false --daemonize --exit-idle-time=-1 --load="module-null-sink" 2>/dev/null || true
exec dbus-run-session -- xvfb-run -a -s "-screen 0 1280x800x24" node tests/playback/run.mjs "$app" "$@"
