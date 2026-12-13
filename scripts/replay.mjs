#!/usr/bin/env node
// Replays a KINOKID_RECORD session: runs the app's own detector (public/aruco-detect.js) and
// CardTracker on the saved frames, and reports how each recorded spin was tracked.
//
//   node scripts/replay.mjs <session folder> [options]
//     -v, --verbose      one line per frame
//     --recorded         skip detection, feed the tracker what the app detected live
//     --seg N            only spin N
//     --dictionary NAME  --clean-up  --max-hamming N   override detection settings
//     --tracker '{...}'  CardTracker options as JSON, e.g. '{"squareOnlyMs":4000}'
//     --detect '{...}'   detector tuning as JSON: {calibrate, calC, kernelPerCell}
//
// Frames are JPEGs of the detector's input, so detection replays very nearly, not bit for bit.

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { ArucoDicts, ArucoDetect, Sanitize, CV } from "../tests/load-public.js";
import { CardTracker } from "../src/tracker.js";

const require = createRequire(import.meta.url);
const { AR } = require("js-aruco2");
const jpeg = require("jpeg-js");

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    verbose: { type: "boolean", short: "v" },
    recorded: { type: "boolean" },
    seg: { type: "string" },
    dictionary: { type: "string" },
    "clean-up": { type: "boolean" },
    "max-hamming": { type: "string" },
    tracker: { type: "string" },
    detect: { type: "string" },
  },
});
const dir = positionals[0];
if (!dir || !existsSync(join(dir, "frames.jsonl"))) {
  console.error("usage: node scripts/replay.mjs <KINOKID_RECORD session folder> [-v] [--recorded] [--seg N] ...");
  process.exit(2);
}

// ---- read the log into segments ---------------------------------------------
const segs = new Map();
for (const line of readFileSync(join(dir, "frames.jsonl"), "utf8").split("\n")) {
  if (!line.trim()) continue;
  const e = JSON.parse(line);
  if (!segs.has(e.seg)) segs.set(e.seg, { info: null, frames: [] });
  if (e.f) segs.get(e.seg).frames.push(e);
  else segs.get(e.seg).info = e;
}

const detectors = new Map();
function detectorFor(info) {
  const dictionary = opt.dictionary || info.dictionary;
  const cleanUp = opt["clean-up"] || info.cleanUp;
  const maxHamming = opt["max-hamming"] != null ? Number(opt["max-hamming"]) : null;
  // one detector per spin: calibration is per lock
  const load = (f) => require(`js-aruco2/src/dictionaries/${f}`);
  const tune = opt.detect ? JSON.parse(opt.detect) : {};
  return ArucoDetect.create({ AR, CV, ArucoDicts, Sanitize }, { dictionary, cleanUp, maxHamming, tune }, load);
}

const trackerOpts = opt.tracker ? JSON.parse(opt.tracker) : {};
const fmtIds = (ms) => ms.map((m) => `#${m.id}${m.dist ? `~${m.dist}` : ""}`).join(",") || "-";

for (const [seg, { info, frames }] of segs) {
  if (opt.seg && Number(opt.seg) !== seg) continue;
  if (!info || !frames.length) continue;
  const det = opt.recorded ? null : detectorFor(info);
  const tracker = new CardTracker(trackerOpts);
  const s = { id: 0, square: 0, missed: 0, rejected: 0, gap: 0, last: frames[0].t, turns: 0, lost: false, detectMs: 0, differ: 0 };
  const missedFiles = [];
  let started = false;

  console.log(`\n== spin ${seg}: card #${info.card} · ${frames.length} frames · ${info.dictionary}${info.cleanUp ? " · clean-up" : ""}`);
  for (const fr of frames) {
    let markers, squares;
    if (det) {
      const img = jpeg.decode(readFileSync(join(dir, fr.f)), { useTArray: true, formatAsRGBA: true });
      const t0 = performance.now();
      // same hint the app sends: the tracker's locked card and where it was last seen
      const act = tracker.active;
      const hint = act ? { lockId: act.id, near: act.ref } : null;
      ({ markers, squares } = det.detect({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data.buffer) }, hint));
      s.detectMs += performance.now() - t0;
      if (fmtIds(markers) !== fmtIds(fr.markers)) s.differ++;
    } else ({ markers, squares } = fr);

    // the app had already locked on before this segment: lock the replay tracker the same way
    let events;
    if (!started) {
      const own = markers.find((m) => m.id === info.card) || fr.markers.find((m) => m.id === info.card);
      for (let i = 0; i < tracker.stableFrames - 1; i++) tracker.update(own ? [own] : [], fr.t);
      events = tracker.update(own ? [own] : markers, fr.t, squares);
      started = true;
    } else events = tracker.update(markers, fr.t, squares);

    const spin = events.find((e) => e.type === "spin" && e.id === info.card);
    if (spin) {
      s[spin.via]++;
      if (!spin.ok) s.rejected++;
      s.gap = Math.max(s.gap, fr.t - s.last);
      s.last = fr.t;
      s.turns = spin.turns;
    } else if (!events.some((e) => e.type === "found" && e.id === info.card)) {
      s.missed++;
      missedFiles.push(fr.f);
    }
    if (events.some((e) => e.type === "lost" && e.id === info.card)) s.lost = true;

    if (opt.verbose) {
      const ev = events.map((e) => (e.type === "spin" ? `${e.via}${e.ok ? "" : "✗"} ${e.turns.toFixed(2)}t` : `${e.type}#${e.id}`)).join(" ");
      const live = det && fmtIds(markers) !== fmtIds(fr.markers) ? `  (live: ${fmtIds(fr.markers)})` : "";
      console.log(`${fr.f} +${String(fr.t - frames[0].t).padStart(5)}ms  ids ${fmtIds(markers).padEnd(10)} sq ${String(squares.length).padStart(2)}  ${ev || "· missed"}${live}`);
    }
  }
  const secs = (frames.at(-1).t - frames[0].t) / 1000 || 1;
  console.log(
    `   ${s.id} id, ${s.square} square, ${s.missed} missed, ${s.rejected} rejected · longest gap ${Math.round(s.gap)} ms` +
      ` · ${(frames.length / secs).toFixed(1)} fps · ${s.turns.toFixed(2)} turns${s.lost ? " · LOST" : ""}`,
  );
  if (det) console.log(`   detect ${(s.detectMs / frames.length).toFixed(1)} ms/frame here · ${s.differ} frames decode differently from live`);
  if (missedFiles.length) console.log(`   missed: ${missedFiles.slice(0, 20).join(" ")}${missedFiles.length > 20 ? " …" : ""}`);
}
