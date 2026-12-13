// Real-world photos of cards, run through the same detector and frame size as the app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import jpeg from "jpeg-js";
import { Sanitize } from "./load-public.js";

const require = createRequire(import.meta.url);
const { AR } = require("js-aruco2");
require("js-aruco2/src/dictionaries/aruco_4x4_1000.js");

const DETECT_WIDTH = 640; // same as src/detector.js

// Area-average downscale, roughly what canvas drawImage does in the app.
function downscale(img, width) {
  const s = img.width / width, height = Math.round(img.height / s);
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.floor(x * s), x1 = Math.floor((x + 1) * s);
    const y0 = Math.floor(y * s), y1 = Math.floor((y + 1) * s);
    const acc = [0, 0, 0];
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
      const i = (yy * img.width + xx) * 4;
      acc[0] += img.data[i]; acc[1] += img.data[i + 1]; acc[2] += img.data[i + 2];
    }
    const n = (x1 - x0) * (y1 - y0), o = (y * width + x) * 4;
    out[o] = acc[0] / n; out[o + 1] = acc[1] / n; out[o + 2] = acc[2] / n; out[o + 3] = 255;
  }
  return { width, height, data: out };
}

function detectIds(url, { cleanUp }) {
  const raw = jpeg.decode(readFileSync(url), { useTArray: true, maxMemoryUsageInMB: 1024 });
  let img = downscale(raw, DETECT_WIDTH);
  if (cleanUp) img = Sanitize.clean(img);
  const det = new AR.Detector({ dictionaryName: "ARUCO_4X4_1000", maxHammingDistance: 1 }); // as the worker sets it
  return det.detect(img).map((m) => m.id);
}

// Same card: the versioned photo has the face scribbled out; the originals live in the
// gitignored demo/ folder, so those only run where they exist.
const PHOTOS = [
  ["redacted fixture", new URL("fixtures/hand-drawn-id1.jpg", import.meta.url)],
  ["redacted fixture, repainted darker", new URL("fixtures/hand-drawn-id1-darker.jpg", import.meta.url)],
  ["original (demo/fiducial.jpg)", new URL("../demo/fiducial.jpg", import.meta.url)],
  ["repainted darker (demo/fiducial2.jpg)", new URL("../demo/fiducial2.jpg", import.meta.url)],
  ["black pen outline (demo/fid3.jpg)", new URL("../demo/fid3.jpg", import.meta.url)],
];

for (const [name, url] of PHOTOS) {
  test(`hand-drawn card on yellow sticky note reads as id 1 with clean-up: ${name}`, { skip: !existsSync(url) && "not present" }, () => {
    assert.deepEqual(detectIds(url, { cleanUp: true }), [1]);
  });
}
