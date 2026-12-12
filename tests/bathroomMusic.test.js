import { test } from "node:test";
import assert from "node:assert/strict";
import { compose, bpm, THEME_SECS } from "../src/bathroomMusic.js";

test("tempo only speeds up, ending about twice as fast", () => {
  for (const fill of [20, 90, 300]) {
    let prev = 0;
    for (let t = 0; t <= fill; t += 0.5) {
      const b = bpm(t, fill);
      assert.ok(b >= prev, `${fill}s: ${b} < ${prev} at ${t}`);
      prev = b;
    }
    assert.ok(bpm(fill, fill) > 180, `${fill}s ends at ${bpm(fill, fill)}`);
  }
});

test("theme first, then improvised; nothing after the flush", () => {
  const a = compose(90, 1), b = compose(90, 2);
  const mel = (ns, from, to) => ns.filter((n) => n.part === "melody" && n.t >= from && n.t < to).map((n) => n.midi).join();
  assert.equal(mel(a, 0, THEME_SECS - 1), mel(b, 0, THEME_SECS - 1), "the theme is fixed");
  assert.notEqual(mel(a, 30, 90), mel(b, 30, 90), "the rest is improvised");
  assert.deepEqual(compose(90, 1), a, "same seed, same tune");
  assert.ok(a.every((n) => n.t >= 0 && n.t < 90));
  assert.ok(a.at(-1).t > 88, "plays right up to the flush");
  assert.equal(a[0].t, 0);
});

test("notes get closer together as it speeds up", () => {
  const bass = compose(90, 3).filter((n) => n.part === "bass").map((n) => n.t);
  const gap = (i) => bass[i + 1] - bass[i];
  assert.ok(gap(bass.length - 2) < gap(0) * 0.6);
});
