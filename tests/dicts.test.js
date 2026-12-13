// Dictionary setup the worker uses: 4x4 subsets and the bit errors it will correct.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { ArucoDicts } from "./load-public.js";

const require = createRequire(import.meta.url);
const { AR } = require("js-aruco2");
const load = (f) => require(`js-aruco2/src/dictionaries/${f}`);

test("4x4 subsets are the first codes of 4x4_1000, so card ids match", () => {
  for (const [name, n] of [["ARUCO_4X4_50", 50], ["ARUCO_4X4_100", 100], ["ARUCO_4X4_250", 250]]) {
    ArucoDicts.ensure(AR, name, load);
    const sub = new AR.Dictionary(name), full = new AR.Dictionary("ARUCO_4X4_1000");
    assert.equal(sub.codeList.length, n);
    assert.deepEqual(sub.codeList, full.codeList.slice(0, n));
  }
});

test("distances with rotations, and the tau that only corrects unique errors", () => {
  ArucoDicts.ensure(AR, "ARUCO_4X4_50", load);
  ArucoDicts.ensure(AR, "ARUCO_4X4_100", load);
  const d = (n) => new AR.Dictionary(n);
  assert.equal(ArucoDicts.minDistance(d("ARUCO_4X4_1000")), 2);
  assert.equal(ArucoDicts.minDistance(d("ARUCO_4X4_100")), 3);
  assert.equal(ArucoDicts.minDistance(d("ARUCO_4X4_50")), 4);
  assert.equal(ArucoDicts.safeTau(d("ARUCO_4X4_1000")), 1); // exact matches only
  assert.equal(ArucoDicts.safeTau(d("ARUCO_4X4_50")), 2); // one wrong bit corrected
});

test("unknown dictionaries fail clearly", () => {
  assert.throws(() => ArucoDicts.ensure(AR, "NOPE", () => {}), /Unknown ArUco dictionary NOPE/);
});
