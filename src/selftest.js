// KINOKID_SELFTEST=<report.json>: play every configured file in the real webview, write what
// happened and quit. Run by tests/playback/run.mjs against a built app, on any OS.
// Checks picture, time and seeking; webviews don't say whether sound was decoded.

import { invoke } from "@tauri-apps/api/core";

const STEP_TIMEOUT = 15000;
const PLAY_FOR = 0.7; // seconds of movie that must go by for it to count as playing

const MEDIA_ERRORS = ["", "aborted", "network", "decode", "format not supported"];

/** Resolves when `check()` is true; rejects on a media error or after STEP_TIMEOUT. */
function until(video, what, check) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const timer = setInterval(() => {
      const err = video.error;
      const late = performance.now() - t0 > STEP_TIMEOUT;
      if (!err && !late && !check()) return;
      clearInterval(timer);
      if (err) reject(new Error(`${what}: ${MEDIA_ERRORS[err.code]} ${err.message || ""}`.trim()));
      else if (late) reject(new Error(`${what}: timed out at ${video.currentTime.toFixed(2)} s, ${frames(video)} frames, readyState ${video.readyState}, ${video.paused ? "paused" : "playing"}, page ${document.visibilityState}`));
      else resolve();
    }, 50);
  });
}

const frames = (v) => v.getVideoPlaybackQuality?.().totalVideoFrames ?? v.webkitDecodedFrameCount ?? 0;

async function playsFrom(video, what) {
  const t = video.currentTime, f = frames(video);
  await until(video, what, () => video.currentTime > t + PLAY_FOR && frames(video) > f);
}

async function check(url) {
  const v = document.createElement("video");
  v.playsInline = true;
  v.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:9999;background:#000";
  document.body.append(v);
  const r = { ok: false };
  try {
    v.src = url;
    v.play().catch((e) => { r.playRejected = String(e); });
    await until(v, "load", () => v.readyState >= 1);
    Object.assign(r, { width: v.videoWidth, height: v.videoHeight, duration: v.duration });
    await playsFrom(v, "play");
    for (const at of [0.6, 0.1]) { // forward, then back
      v.currentTime = v.duration * at;
      await until(v, `seek to ${at * 100}%`, () => !v.seeking && Math.abs(v.currentTime - v.duration * at) < 1.5);
      await playsFrom(v, `play after seek to ${at * 100}%`);
    }
    r.ok = true;
  } catch (e) {
    r.error = e.message + (r.playRejected ? ` (${r.playRejected})` : "");
  }
  r.frames = frames(v);
  r.hidden = document.hidden;
  v.removeAttribute("src");
  v.load();
  v.remove();
  return r;
}

export async function selftest(movies) {
  const results = {};
  for (const m of movies) {
    results[m.title] = await check(m.fileUrls[0]);
    results[m.title].url = m.fileUrls[0];
  }
  await invoke("selftest_done", { report: JSON.stringify({ userAgent: navigator.userAgent, origin: location.origin, results }, null, 2) });
}
