#!/usr/bin/env bash
# Plays tests/playback in a Linux build of the app, in Docker (no display needed).
#   scripts/test-linux.sh <.deb | .AppImage | binary, inside this repo> [run.mjs options]
# ARCH=amd64|arm64 to test a build for the other architecture (emulated).
set -euo pipefail
[ $# -ge 1 ] || { sed -n '2,4p' "$0"; exit 2; }
app=$(realpath "$1"); shift
cd "$(dirname "$0")/.."
ARCH="${ARCH:-$(docker version --format '{{.Server.Arch}}')}"
docker buildx build -q --platform "linux/$ARCH" -f docker/test.Dockerfile -t "kinokid-test:$ARCH" --load docker >/dev/null
docker run --rm --platform "linux/$ARCH" -v "$PWD":/app:ro "kinokid-test:$ARCH" "${app#"$PWD"/}" "$@"
