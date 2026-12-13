import { test } from "node:test";
import assert from "node:assert/strict";
import { quadAngle, quadSize, matchSquare } from "../src/quad.js";
import { AngleFilter, wrapTo } from "../src/angleFilter.js";

const sq = (a, cx = 0, cy = 0, side = 100) =>
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => ({
    x: cx + (side / 2) * (x * Math.cos(a) - y * Math.sin(a)),
    y: cy + (side / 2) * (x * Math.sin(a) + y * Math.cos(a)),
  }));

test("quadAngle: full angle for markers, quarter-turn angle for squares", () => {
  assert.ok(Math.abs(quadAngle(sq(2.5)) - 2.5) < 1e-9);
  const rolled = sq(0.3).slice(2).concat(sq(0.3).slice(0, 2)); // first corner unknown
  assert.ok(Math.abs(quadAngle(rolled, Math.PI / 2) - 0.3) < 1e-9);
});

test("quadAngle averages corner noise", () => {
  const c = sq(0);
  c[1] = { x: c[1].x, y: c[1].y + 4 }; // one corner off by 4px
  const oneEdge = Math.atan2(c[1].y - c[0].y, c[1].x - c[0].x);
  assert.ok(Math.abs(quadAngle(c)) < Math.abs(oneEdge));
});

test("matchSquare picks the nearest similar-sized square", () => {
  const ref = { x: 0, y: 0, size: 100 };
  const near = sq(0.4, 20, 0);
  assert.equal(matchSquare([sq(0, 300, 0), near, sq(0, 0, 0, 20)], ref), near);
  assert.equal(matchSquare([sq(0, 300, 0)], ref), null);
  assert.ok(Math.abs(quadSize(near) - 100) < 1e-9);
});

test("AngleFilter extrapolates through gaps and rejects square readings far off", () => {
  const f = new AngleFilter();
  f.reset(0, 0);
  for (let i = 1; i <= 4; i++) f.observe(i * 0.5, i * 100); // 5 rad/s
  const p = f.predict(500);
  assert.ok(p > 2.4 && p < 2.5, `pred=${p}`); // velocity smoothed toward 5 rad/s
  assert.equal(f.observe(p + 0.75, 500, Math.PI / 2), false); // 43° off: too close to ambiguous, refused
  assert.equal(f.observe(p + 0.3, 500, Math.PI / 2), true);
  assert.equal(wrapTo(Math.PI * 3), Math.PI);
});
