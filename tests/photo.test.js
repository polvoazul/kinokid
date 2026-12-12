// Real-world photos of cards, run through the same detector and frame size as the app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import jpeg from "jpeg-js";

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

function detectIds(file) {
  const raw = jpeg.decode(readFileSync(new URL(`fixtures/${file}`, import.meta.url)), {
    useTArray: true,
    maxMemoryUsageInMB: 1024,
  });
  const det = new AR.Detector({ dictionaryName: "ARUCO_4X4_1000" });
  return det.detect(downscale(raw, DETECT_WIDTH)).map((m) => m.id);
}

test("reads id 1 from a hand-drawn card (marker on yellow sticky note)", () => {
  assert.deepEqual(detectIds("hand-drawn-id1.jpg"), [1]);
});
