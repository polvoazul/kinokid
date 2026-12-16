# Build environment for the Linux bundles (AppImage + .deb).
# Only the latest Ubuntu LTS is supported: what is built here needs its glibc or newer.
FROM ubuntu:26.04

ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential curl wget file ca-certificates git pkg-config patchelf xdg-utils \
      libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev \
      # GStreamer headers: native Linux camera capture (src-tauri/src/linux_camera.rs)
      libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev \
      # GStreamer plugins: copied into the AppImage by bundleMediaFramework
      # (base/good: webm, v4l2 camera; bad: misc; libav: H.264/AAC mp4)
      gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad \
      gstreamer1.0-libav gstreamer1.0-gl \
    && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs && rm -rf /var/lib/apt/lists/*

ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo PATH=/usr/local/cargo/bin:$PATH
RUN curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable

# linuxdeploy (used for the AppImage) is itself an AppImage; there is no FUSE in Docker.
ENV APPIMAGE_EXTRACT_AND_RUN=1
WORKDIR /app
