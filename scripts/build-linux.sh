#!/usr/bin/env bash
# Build the Linux AppImage + .deb in Docker.
#   scripts/build-linux.sh            # amd64 (x86_64 laptop) – emulated on Apple Silicon, slow first time
#   scripts/build-linux.sh arm64      # arm64 (Raspberry Pi 4/5 with 64-bit OS)
# Output: release/linux-<arch>/
set -euo pipefail
ARCH="${1:-amd64}"
case "$ARCH" in amd64|arm64) ;; *) echo "arch must be amd64 or arm64"; exit 1 ;; esac
cd "$(dirname "$0")/.."

IMAGE="kinokid-build:$ARCH"
docker buildx build --platform "linux/$ARCH" -f docker/linux.Dockerfile -t "$IMAGE" --load docker

# node_modules and target/ live in named volumes: the host (macOS) copies have
# native binaries for the wrong OS, and keeping them makes rebuilds incremental.
# dist/ and public/vendor/ are generated: throwaway volumes, because files Node copies onto
# a Docker Desktop share can come back unreadable ("Permission denied").
docker run --rm --platform "linux/$ARCH" \
  -v "$PWD":/app \
  -v "kinokid-node-modules-$ARCH":/app/node_modules \
  -v "kinokid-target-26.04-$ARCH":/app/src-tauri/target \
  -v /app/dist -v /app/public/vendor \
  -v "kinokid-cargo-$ARCH":/usr/local/cargo/registry \
  "$IMAGE" bash -euo pipefail -c "
    npm ci --no-audit --no-fund
    npx tauri build --bundles appimage,deb
    out=release/linux-$ARCH; rm -rf \$out; mkdir -p \$out
    cp src-tauri/target/release/bundle/appimage/*.AppImage src-tauri/target/release/bundle/deb/*.deb \$out/
    ls -lh \$out
  "
