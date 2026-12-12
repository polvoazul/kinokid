import { test } from "node:test";
import assert from "node:assert/strict";
import { CardTracker, wrapAngle } from "../src/tracker.js";

// square marker of side 100 centred at (cx, cy), rotated by `a` radians
function marker(id, a = 0, cx = 200, cy = 200) {
  const pts = [[-50, -50], [50, -50], [50, 50], [-50, 50]];
  return { id, corners: pts.map(([x, y]) => ({ x: cx + x * Math.cos(a) - y * Math.sin(a), y: cy + x * Math.sin(a) + y * Math.cos(a) })) };
}

test("wrapAngle", () => {
  assert.ok(Math.abs(wrapAngle(3 * Math.PI) - Math.PI) < 1e-9);
  assert.ok(Math.abs(wrapAngle(-Math.PI / 2) + Math.PI / 2) < 1e-9);
});

test("needs stable frames before found", () => {
  const t = new CardTracker({ stableFrames: 3 });
  assert.deepEqual(t.update([marker(7)], 0), []);
  assert.deepEqual(t.update([marker(7)], 50), []);
  const ev = t.update([marker(7)], 100);
  assert.equal(ev[0].type, "found");
  assert.equal(ev[0].id, 7);
});

test("a gap resets a pending card", () => {
  const t = new CardTracker({ stableFrames: 3 });
  t.update([marker(7)], 0);
  t.update([marker(7)], 50);
  t.update([], 100);
  assert.deepEqual(t.update([marker(7)], 150), []);
});

test("accumulates a full turn across the ±π wrap", () => {
  const t = new CardTracker({ stableFrames: 1 });
  t.update([marker(3, 0)], 0);
  let last;
  const steps = 40;
  for (let i = 1; i <= steps; i++) last = t.update([marker(3, (i / steps) * 2 * Math.PI)], i * 50);
  const spin = last.find((e) => e.type === "spin");
  assert.ok(Math.abs(spin.turns - 1) < 1e-6, `turns=${spin.turns}`);
});

test("counter-clockwise gives negative turns; back-and-forth cancels", () => {
  const t = new CardTracker({ stableFrames: 1 });
  t.update([marker(3, 0)], 0);
  let ev;
  for (let i = 1; i <= 10; i++) ev = t.update([marker(3, -i * 0.3)], i * 50);
  assert.ok(ev[0].turns < -0.4);
  for (let i = 9; i >= 0; i--) ev = t.update([marker(3, -i * 0.3)], 600 + i);
  assert.ok(Math.abs(ev[0].turns) < 1e-9);
});

test("ignores implausible jumps (glitches)", () => {
  const t = new CardTracker({ stableFrames: 1 });
  t.update([marker(3, 0)], 0);
  const ev = t.update([marker(3, Math.PI * 0.9)], 50);
  assert.equal(ev[0].turns, 0);
});

test("lost after lostMs; brief dropouts are tolerated", () => {
  const t = new CardTracker({ stableFrames: 1, lostMs: 1000 });
  t.update([marker(1)], 0);
  assert.deepEqual(t.update([], 500), []);
  assert.equal(t.update([marker(1)], 600)[0].type, "spin");
  assert.deepEqual(t.update([], 1500), []);
  assert.deepEqual(t.update([], 1601).map((e) => e.type), ["lost"]);
});

test("switching cards: new card must be stable, then old is lost", () => {
  const t = new CardTracker({ stableFrames: 2, lostMs: 5000 });
  t.update([marker(1)], 0);
  t.update([marker(1)], 50);
  assert.deepEqual(t.update([marker(2)], 100), []);
  assert.deepEqual(t.update([marker(2)], 150).map((e) => e.type + e.id), ["lost1", "found2"]);
});

test("prefers the active card, else the biggest", () => {
  const t = new CardTracker({ stableFrames: 1 });
  const small = { id: 9, corners: marker(9).corners.map((p) => ({ x: p.x / 4, y: p.y / 4 })) };
  assert.equal(t.update([small, marker(4)], 0)[0].id, 4);
  assert.equal(t.update([marker(9, 0, 500, 500), marker(4)], 50)[0].id, 4);
});
