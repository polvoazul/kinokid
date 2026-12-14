# Demo samples

Public-domain cartoons the app downloads on first run (see `src-tauri/src/samples.rs` and
`config.demo.toml`). They are served from this folder via raw.githubusercontent.com: each
build fetches from its own release tag (`v<version>`), falling back to `main` when untagged.

| File | Cartoon | Source |
|---|---|---|
| `steamboat-willie-1928.mp4` | Steamboat Willie (1928), Walt Disney / Ub Iwerks | Internet Archive `steamboat-willie-1928-by-walt-disney-and-ub-iwerks_202401` (1296×1080 AV1 webm) |
| `felix-goes-a-hunting-1923.mp4` | Felix Goes A-Hunting (1923), Pat Sullivan / Otto Messmer | Wikimedia Commons `File:Felix_Goes_A_Hunting_(1923).webm` |
| `popeye-floor-flusher-1954.mp4` | Popeye: Floor Flusher (1954), Famous Studios | Internet Archive `Popeye_Floor_Flusher_1954` (720×480 DivX avi) |

Encoding: 480p HEVC, x265 `slower` + `tune animation`, mono 64k AAC. The CRF is the highest
that kept VMAF ≥ 90 against a lossless 480p reference of a 60 s excerpt (Willie 30, Felix 27).
Floor Flusher is a noisy 29.97 fps SD transfer: duplicate pulldown frames are dropped
(`decimate`) and it is denoised (`hqdn3d`) before encoding at CRF 30.

```bash
ffmpeg -i SRC -vf "scale=trunc(480*dar/2)*2:480:flags=lanczos,setsar=1" \
  -c:v libx265 -preset slower -tune animation -crf 30 -pix_fmt yuv420p -tag:v hvc1 \
  -c:a aac -ac 1 -b:a 64k -movflags +faststart OUT.mp4
# Floor Flusher: -vf "decimate,hqdn3d,scale=trunc(480*dar/2)*2:480:flags=lanczos,setsar=1"
```

0.2.3 fetched its own (since removed) Felix WebMs from `main`, so its first-run download now
fails with a warning; 0.2.4 and later fetch from their own tag.
