# 🎬 Movie Cards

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

On the first run the app creates `~/MovieCards/config.toml` from [config.example.toml](config.example.toml) and opens the grown-up panel. Put movies and posters in `~/MovieCards/`, edit the config, then press **Ctrl+R**.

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
| `settings.dictionary` | ArUco dictionary. Default `ARUCO_4X4_1000`, the same ids as OpenCV `DICT_4X4_50/100/250/1000`. |
| `settings.spin_turns` | Card turns needed to launch (default `0.5`). The poster animation always does one full turn. |
| `settings.resume` | Remember position and episode per movie (default `true`) |
| `settings.end_screen_timeout` | How long "The End" stays up: seconds, or `"90s"` / `"5m"` / `"1h"`. `0` = until the password is typed (handy for "one movie, then bed"). |
| `settings.end_screen_password` | Typed on "The End" to leave early. Silent: nothing on screen shows the keys. Default `pass`. |
| `settings.seek_seconds` | Arrow-key seek step; same duration format. |
| `settings.countdown`, `mirror_camera`, `fullscreen` | Self-explanatory |

Unknown keys are reported as errors, so typos don't get silently ignored. The config path is the first command-line argument (`movie-cards path/to/config.toml`); without one it's `~/MovieCards/config.toml`.

**Formats:** MP4 (H.264/AAC) works on both macOS and Linux. WebM also works. MKV/AVI won't play on macOS.

### Cards

Press **Ctrl+P**: the app writes `cards.html` next to the config and opens it in your browser. Print it at 100% scale, cut, fold on the dashed line, and glue. The poster side faces the kid and the marker faces the camera. Cardboard inside makes the cards sturdy. Markers can also come from any OpenCV ArUco generator (4x4 dictionary).

## Keys

| Where | Key | Action |
|---|---|---|
| Movie | Space | Pause / play |
| | ↑ / ↓ | Volume |
| | ← / → | Seek 10 s (Shift: 1 min) |
| | N / P | Next / previous in a playlist |
| | M | Mute |
| | Esc (twice) | Stop. The double press guards against little hands. |
| Selector | digits + Enter | Play card N without a card |
| Anywhere | Ctrl+H | Grown-up panel: config, warnings, movie list |
| | Ctrl+R / Ctrl+P / Ctrl+O | Reload config / print cards / open the MovieCards folder |
| | Ctrl+D | Demo: fakes a card being spun (no camera or printed card needed) |
| | Ctrl+F or F11 | Toggle fullscreen |

## Linux build (Docker)

```bash
scripts/build-linux.sh          # amd64 laptop -> release/linux-amd64/*.AppImage, *.deb
scripts/build-linux.sh arm64    # Raspberry Pi (64-bit OS)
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
scripts/make-demo.sh /tmp/mc-demo # test clips + a demo MovieCards folder
MOVIE_CARDS_SIM=2 npm run tauri dev -- -- /tmp/mc-demo/config.toml
```

UI events (`card found`, `launch`, `playing`, `can't play …`) are printed to the app's stdout.

Layout: `src-tauri/src/config.rs` (TOML config + path resolution), `src/tracker.js` (detections → found/spin/lost; detector-agnostic), `public/aruco-worker.js` (the only ArUco-specific code; swap it to try other fiducials), `src/selector.js`, `src/player.js`, `src/theend.js`, `src/sound.js` (synthesised sound effects, no audio assets).
