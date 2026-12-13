// Renders rotated ArUco markers into RGBA buffers and runs the real js-aruco2 detector:
// checks ids decode at every rotation and that tracker angles follow the card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { markerAngle, wrapAngle } from "../src/tracker.js";
import { Sanitize, appDetector } from "./load-public.js";

const require = createRequire(import.meta.url);
const { AR } = require("js-aruco2");
require("js-aruco2/src/dictionaries/aruco_4x4_1000.js");

function render(id, angle, { W = 480, H = 360, size = 150, dict }) {
  const code = dict.codeList[id]; // "0101..." row-major, 4x4
  const n = 4, cells = n + 2; // black border included
  const data = new Uint8ClampedArray(W * H * 4);
  const cx = W / 2, cy = H / 2, cos = Math.cos(-angle), sin = Math.sin(-angle);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    // inverse-rotate into marker space
    const dx = x - cx, dy = y - cy;
    const mx = dx * cos - dy * sin, my = dx * sin + dy * cos;
    const u = (mx / size + 0.5) * cells, v = (my / size + 0.5) * cells;
    let val = 200; // grey background
    const quiet = 0.8; // white margin around the black border
    if (u >= -quiet && v >= -quiet && u < cells + quiet && v < cells + quiet) val = 255;
    if (u >= 0 && v >= 0 && u < cells && v < cells) {
      const cu = Math.floor(u), cv = Math.floor(v);
      val = 0;
      if (cu > 0 && cv > 0 && cu < cells - 1 && cv < cells - 1 && code[(cv - 1) * n + (cu - 1)] === "1") val = 255;
    }
    const i = (y * W + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = val;
    data[i + 3] = 255;
  }
  return { width: W, height: H, data };
}

test("decodes 4x4 markers at all rotations with consistent angle", () => {
  const det = appDetector("ARUCO_4X4_1000");
  for (const id of [0, 1, 7, 42, 99]) {
    let base = null;
    for (let deg = 0; deg < 360; deg += 30) {
      const a = (deg * Math.PI) / 180;
      const found = det.detect(render(id, a, { dict: det.dictionary })).markers;
      assert.equal(found.length, 1, `id ${id} @ ${deg}°: ${found.length} markers`);
      assert.equal(found[0].id, id, `id ${id} @ ${deg}° decoded as ${found[0].id}`);
      const ang = markerAngle(found[0]);
      if (base === null) base = ang - a;
      const err = Math.abs(wrapAngle(ang - a - base));
      assert.ok(err < 0.1, `id ${id} @ ${deg}°: angle off by ${err.toFixed(3)} rad`);
    }
  }
});

test("clean-up keeps printed markers readable at all rotations", () => {
  const det = new AR.Detector({ dictionaryName: "ARUCO_4X4_1000", maxHammingDistance: 1 }); // as the worker sets it
  for (const id of [0, 1, 7, 42, 99]) {
    for (let k = 0; k < 12; k++) {
      const img = Sanitize.clean(render(id, (k * Math.PI) / 6, { dict: det.dictionary }));
      assert.deepEqual(det.detect(img).map((m) => m.id), [id], `id ${id} at ${k * 30}°`);
    }
  }
});

// a faint brown-on-yellow card on a dark background, like a dim room (recorded in /tmp/kk-rec)
function faint(img, { dark = [120, 95, 55], light = [150, 130, 70], bg = [25, 22, 30] } = {}) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const c = d[i] === 0 ? dark : d[i] === 255 ? light : bg;
    const n = ((i * 2654435761) >>> 24) % 7 - 3; // a little sensor noise
    d[i] = c[0] + n; d[i + 1] = c[1] + n; d[i + 2] = c[2] + n;
  }
  return img;
}

test("faint card: js-aruco2's own threshold misses it, the app's reads it", () => {
  const det = appDetector("ARUCO_4X4_50");
  const img = () => faint(render(2, 0.4, { dict: det.dictionary, size: 60 }));
  const stock = new AR.Detector({ dictionaryName: "ARUCO_4X4_1000" });
  assert.deepEqual(stock.detect(img()).map((m) => m.id), []);
  assert.deepEqual(det.detect(img()).markers.map((m) => m.id), [2]);
});

test("calibrates to the locked card and drops it when the lock ends", () => {
  const det = appDetector("ARUCO_4X4_50");
  const img = (a) => faint(render(2, a, { dict: det.dictionary, size: 60 }));
  det.detect(img(0), { lockId: 2, near: null });
  const cal = det.calibration;
  assert.ok(cal, "calibrated");
  assert.ok(cal.d[0] > 0 && cal.d[1] > 0, "light cells are lighter in red and green");
  for (let k = 1; k < 12; k++) assert.deepEqual(det.detect(img(k * 0.5), { lockId: 2, near: null }).markers.map((m) => m.id), [2]);
  det.detect(img(0), null);
  assert.equal(det.calibration, null);
});
