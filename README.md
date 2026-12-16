# 🎬 Kinokid

A movie player for a 5-year-old: hold a printed card up to the camera, **spin it once**, and its movie plays.

- **Selector:** the camera looks for ArUco markers. When a card is found, its poster pops in. Spinning the card turns the poster and makes it grow while a ring fills and notes climb. After a full turn you get a fanfare, confetti, a 3-2-1 countdown, and the movie starts.
- **Player:** full-screen `<video>` inside the app (nothing else to install). Big, simple on-screen feedback, playlists, and it remembers where you stopped.
- **The End:** fireworks, confetti, and hopping friends, then it goes back to "show me a card".

Built with Tauri v2 (Rust) + plain JS/Vite. Detection runs [js-aruco2](https://github.com/damianofalcioni/js-aruco2) in a Web Worker.

## Setup

```bash
npm install
npm run tauri dev
```

On the first run the app creates `~/Kinokid/config.toml` from [config.demo.toml](config.demo.toml) and downloads three public-domain cartoons, Steamboat Willie, Felix Goes A-Hunting and Popeye's Floor Flusher (~35 MB, 480p HEVC, from this repo's [samples/](samples)) into `~/Kinokid/samples/`, on cards 1–3, so there's something to play right away. If the download fails (offline), **Ctrl+R** retries it as long as the demo config is unedited. Put movies and posters in `~/Kinokid/`, edit the config ([config.example.toml](config.example.toml) shows every option), then press **Ctrl+R**. A config path given on the command line that doesn't exist yet gets the example instead, with no downloads.

### Config

```toml
movies_dir = "."              # base for relative paths (default: the config's folder; "~/" works)

[settings]
spin_turns = 0.5
fullscreen = true
end_screen_timeout = 20

[movies.1]                    # card id = ArUco marker id
title = "Toy Robots"
poster = "posters/robots.jpg"
file = "movies/robots.mp4"

[movies.2]
title = "Puppy Show"
poster = "posters/puppy.jpg"
files = ["puppy-show/"]       # a folder plays all its videos in natural order (ep2 before ep10)
emoji = "🐶"
```

| Key | Meaning |
|---|---|
| `[movies.N]` | Card id N (the ArUco marker id) |
| `file` / `files` | Video files and/or folders |
| `poster` | Optional. Without one, a coloured card with `emoji` and the title is drawn (`color` sets its colour). |
| `shuffle` | Shuffle the playlist each time |
| `settings.dictionary` | ArUco dictionary. Default `ARUCO_4X4_50` (card ids 0–49). `ARUCO_4X4_100`/`250`/`1000` allow more cards with the same ids, as in OpenCV `DICT_4X4_*`, but their codes are closer together, so a smudged card is likelier to read as another one. |
| `settings.spin_turns` | Card turns needed to launch (default `0.5`). The poster animation always does one full turn. |
| `settings.linux_camera_bypass_webview` | **Experimental**, Linux only: for old Linux hardware where the camera doesn't work through the webview; it can sometimes make it work. Reads the camera directly instead. `"auto"` uses the first camera that delivers 640×480; or name one, e.g. `"/dev/video0"` or a stable `/dev/v4l/by-id/…` path. Captures MJPEG when the camera offers it, else raw. Omit to use the webview camera. |
| `settings.resume` | Remember position and episode per movie (default `true`) |
| `settings.end_screen_timeout` | How long "The End" stays up: seconds, or `"90s"` / `"5m"` / `"1h"`. `0` = until the password is typed (handy for "one movie, then bed"). |
| `settings.end_screen_password` | Typed on "The End" to leave early. Silent: nothing on screen shows the keys. Default `pass`. |
| `settings.seek_seconds` | Arrow-key seek step; same duration format. |
| `settings.countdown`, `mirror_camera`, `fullscreen` | Self-explanatory |

Unknown keys are reported as errors, so typos don't get silently ignored. The config path is the first command-line argument (`kinokid path/to/config.toml`); without one it's `~/Kinokid/config.toml`.

**Formats:** MP4 (H.264/AAC) works on both macOS and Linux. WebM also works. MKV/AVI won't play on macOS.

### Cards

Press **Ctrl+P**: the app writes `cards.html` next to the config and opens it in your browser. Print it at 100% scale, cut, fold on the dashed line, and glue. The poster side faces the kid and the marker faces the camera. Cardboard inside makes the cards sturdy. Markers can also come from any OpenCV ArUco generator (4x4 dictionary).

## Keys

| Where | Key | Action |
|---|---|---|
| Movie | Space | Pause / play |
| | ↑ / ↓ | Volume |
| | ← / → | Seek 10 s (Shift: 1 min) |
| | M | Mute |
| | Esc (twice) | Stop. The double press guards against little hands. |
| Selector | digits + Enter | Play card N without a card |
| Anywhere | Ctrl+H | Grown-up panel: config, warnings, movie list |
| | Ctrl+R / Ctrl+P / Ctrl+O | Reload config / print cards / open the Kinokid folder |
| | Ctrl+D | Demo: fakes a card being spun (no camera or printed card needed) |
| | Ctrl+F or F11 | Toggle fullscreen |

## Linux build (Docker)

Supported: the latest Ubuntu LTS (26.04), or a distribution at least as new.

```bash
scripts/build-linux.sh          # amd64 laptop -> release/linux-amd64/*.AppImage, *.deb
scripts/build-linux.sh arm64    # Raspberry Pi (64-bit OS)
./scripts/docker-compile.py     # debug binary only (no bundle) -> src-tauri/target/docker/<arch>/kinokid
```

The AppImage is built with `bundleMediaFramework`, which copies the GStreamer plugins from the build image, including `gstreamer1.0-libav` for H.264, so videos play without installing anything. The `.deb` depends on those packages instead. On Apple Silicon the amd64 build runs under emulation and is slow the first time. Later builds reuse the cached Docker volumes.

## Development

```bash
npm test                          # JS (tracker, ArUco decoding, card photos) + Rust (config)
npm run test:js / test:rust       # one side only
# Rust tests build into src-tauri/target/test: a bare `cargo test` shares target/debug with
# `tauri build --debug`, and the two keep forcing each other to recompile Tauri.
npm run dev                       # UI in a browser at http://localhost:1420 (uses public/demo/config.json)
                                  #   ?sim=2 fakes card 2 being spun
scripts/make-demo.sh /tmp/kinokid-demo # test clips + a demo Kinokid folder
KINOKID_SIM=2 npm run tauri dev -- -- /tmp/kinokid-demo/config.toml
```

UI events (`card found`, `launch`, `playing`, `can't play …`) are printed to the app's stdout, plus one `tracking #N: … id, … square, … missed` line per card with how it was followed.

### Video playback

Videos reach the webview over HTTP from a server inside the app (`src-tauri/src/stream.rs`): loopback only, a random token in the URL, and only files named by the config. Small labelling problems are fixed on the way out, without touching the file: see `fixes` in `src-tauri/src/media.rs`. What can be decoded is up to the system: GStreamer on Linux, AVFoundation on macOS (no MKV).

`tests/playback` plays short clips in the real app and compares with `expected.json`. Release tags run it on macOS and Linux. Keep the window visible on macOS: a covered window doesn't decode the picture.

```bash
npx tauri build --debug --bundles app
node tests/playback/run.mjs src-tauri/target/debug/bundle/macos/Kinokid.app/Contents/MacOS/kinokid

scripts/test-linux.sh release/linux-arm64/*.deb     # in Docker: a .deb, .AppImage or bare binary
tests/playback/make-clips.sh                        # only to change the clips (needs ffmpeg)
```

### Card tracking

Once a card is found the tracker locks on: it keeps reading ids (another card held steadily takes over), and when the card's id can't be read it follows the bare square outline near where the card was. Rotation is predicted from the spin speed, which keeps turns counting through dropouts and settles a square's quarter-turn ambiguity. The camera bubble shows it: solid green = id read, dashed yellow = following the square only, faint white = other squares seen.

To debug tracking with real spins, record them and replay offline:

```bash
KINOKID_RECORD=~/tmp/kk-rec ./src-tauri/target/debug/kinokid demo/config.toml   # saves frames from found to launch/lost
node scripts/replay.mjs ~/tmp/kk-rec/<launch time> -v      # rerun detection + tracker, frame by frame
node scripts/replay.mjs <folder> --tracker '{"squareOnlyMs":4000}'   # try tracker settings
```

Layout: `src-tauri/src/config.rs` (TOML config + path resolution), `src/tracker.js` (detections → found/spin/lost; detector-agnostic) with `src/angleFilter.js` (spin prediction) and `src/quad.js` (outline geometry, square matching), `public/aruco-detect.js` + `public/aruco-dicts.js` (the only ArUco-specific code, shared by `public/aruco-worker.js` and the replay; swap them to try other fiducials), `src/recorder.js` (`KINOKID_RECORD`), `src/selector.js`, `src/player.js`, `src/theend.js`, `src/sound.js` (synthesised sound effects, no audio assets).
