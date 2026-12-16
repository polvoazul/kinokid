# A desktop Linux without a display, to run the built app in (tests/playback).
# Separate from the build image on purpose: no -dev packages, like a user's machine.
FROM ubuntu:26.04

ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates nodejs xvfb xauth dbus-x11 pulseaudio \
      # the .deb's own dependencies, here only so they are cached
      libwebkit2gtk-4.1-0 libgtk-3-0t64 \
      gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav \
      # for the AppImage, which expects a desktop's graphics libraries
      libgl1 libegl1 libgles2 libgbm1 fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

# no FUSE in Docker
ENV APPIMAGE_EXTRACT_AND_RUN=1 LIBGL_ALWAYS_SOFTWARE=1
COPY playback.sh /usr/local/bin/playback
WORKDIR /app
ENTRYPOINT ["playback"]
