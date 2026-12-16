#!/usr/bin/env bash
# Regenerates tests/playback/clips/. The clips are committed: run this only to add or change one.
# Each is 6 s of moving test pattern + a tone, with a keyframe every second.
set -euo pipefail
cd "$(dirname "$0")/clips"

make() { # <file> <ffmpeg output options...>
  local out=$1; shift
  ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i testsrc2=size=320x180:rate=24:duration=6 \
    -f lavfi -i sine=frequency=440:sample_rate=48000:duration=6 \
    -map_metadata -1 -fflags +bitexact -pix_fmt yuv420p -g 24 -b:a 64k "$@" "$out"
}
H264="-c:v libx264 -preset slow -crf 30"
HEVC="-c:v libx265 -preset slow -crf 32 -x265-params log-level=error:keyint=24"

make h264-aac.mp4        $H264 -c:a aac                      # index (moov) at the end of the file
make h264-aac-fast.mp4   $H264 -c:a aac -movflags +faststart
make h264-aac.mov        $H264 -c:a aac
make h264-ac3.mp4        $H264 -c:a ac3
make hevc-hvc1.mp4       $HEVC -tag:v hvc1 -c:a aac
make hevc-hev1.mp4       $HEVC -tag:v hev1 -c:a aac          # Apple refuses this tag: patched on read
make hevc10-hvc1.mp4     $HEVC -pix_fmt yuv420p10le -tag:v hvc1 -c:a aac
make av1-aac.mp4         -c:v libsvtav1 -preset 6 -crf 45 -c:a aac
make vp9-opus.webm       -c:v libvpx-vp9 -crf 42 -b:v 0 -c:a libopus
make h264-aac.mkv        $H264 -c:a aac
make hevc-ac3.mkv        $HEVC -c:a ac3
make h264-dts.mkv        $H264 -ac 2 -c:a dca -strict -2 -b:a 768k
