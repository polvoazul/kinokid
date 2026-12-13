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

test("switching cards: new card elsewhere must be stable, then old is lost", () => {
  const t = new CardTracker({ stableFrames: 2, lostMs: 5000 });
  t.update([marker(1)], 0);
  t.update([marker(1)], 50);
  assert.deepEqual(t.update([marker(2, 0, 600, 200)], 100), []);
  assert.deepEqual(t.update([marker(2, 0, 600, 200)], 150).map((e) => e.type + e.id), ["lost1", "found2"]);
});

test("prefers the active card, else the biggest", () => {
  const t = new CardTracker({ stableFrames: 1 });
  const small = { id: 9, corners: marker(9).corners.map((p) => ({ x: p.x / 4, y: p.y / 4 })) };
  assert.equal(t.update([small, marker(4)], 0)[0].id, 4);
  assert.equal(t.update([marker(9, 0, 500, 500), marker(4)], 50)[0].id, 4);
});

// ---- lock-in: square fallback + predicted angle ------------------------------

// the bare outline of marker(): same square, first corner unknown (rotate the list)
const square = (a, cx = 200, cy = 200, shift = 1) => {
  const c = marker(0, a, cx, cy).corners;
  return c.map((_, i) => c[(i + shift) % 4]);
};
const DEG = Math.PI / 180;

function locked(opts = {}) {
  const t = new CardTracker({ stableFrames: 1, ...opts });
  for (let i = 0; i < t.stableFrames; i++) t.update([marker(5, 0)], 0);
  return t;
}

test("square fallback keeps the spin going when the id can't be read", () => {
  const t = locked();
  let ev;
  // 30°/frame for a full turn, id unreadable every frame after the first
  for (let i = 1; i <= 12; i++) ev = t.update([], i * 50, [square(i * 30 * DEG, 200, 200, i % 4)]);
  assert.equal(ev[0].type, "spin");
  assert.equal(ev[0].via, "square");
  assert.ok(Math.abs(ev[0].turns - 1) < 1e-6, `turns=${ev[0].turns}`);
});

test("square fallback mixes with decoded reads", () => {
  const t = locked();
  let ev;
  for (let i = 1; i <= 24; i++) {
    const a = i * 30 * DEG;
    ev = i % 3 ? t.update([], i * 50, [square(a)]) : t.update([marker(5, a)], i * 50);
  }
  assert.ok(Math.abs(ev[0].turns - 2) < 1e-6, `turns=${ev[0].turns}`);
});

test("a dropout during a steady spin still counts, in the right direction", () => {
  const t = locked();
  for (let i = 1; i <= 5; i++) t.update([marker(5, i * 30 * DEG)], i * 50); // 600°/s
  // 250 ms unseen: +150°, more than the old 100° limit
  const ev = t.update([marker(5, 300 * DEG)], 500);
  assert.ok(Math.abs(ev[0].turns - 300 / 360) < 1e-6, `turns=${ev[0].turns}`);
});

test("a marker decoded a quarter turn off is ignored, but two agreeing reads win", () => {
  const t = locked();
  for (let i = 1; i <= 3; i++) t.update([marker(5, 0)], i * 50);
  assert.equal(t.update([marker(5, 90 * DEG)], 200)[0].turns, 0);
  assert.equal(t.update([marker(5, 0)], 250)[0].turns, 0);
  // a real jump confirmed by the next read is accepted
  t.update([marker(5, 90 * DEG)], 300);
  assert.ok(Math.abs(t.update([marker(5, 92 * DEG)], 350)[0].turns - 92 / 360) < 1e-6);
});

test("squares far away, or of the wrong size, are not the card", () => {
  const t = locked();
  const big = marker(0, 0.2).corners.map((p) => ({ x: (p.x - 200) * 3 + 200, y: (p.y - 200) * 3 + 200 }));
  assert.deepEqual(t.update([], 50, [square(0.2, 500, 500), big]), []);
});

test("square fallback stops squareOnlyMs after the last decoded read", () => {
  const t = locked({ squareOnlyMs: 1000, lostMs: 5000 });
  assert.equal(t.update([], 900, [square(0.1)])[0].via, "square");
  assert.deepEqual(t.update([], 1100, [square(0.1)]), []);
});

test("square seen keeps the card from being lost", () => {
  const t = locked({ squareOnlyMs: 3000, lostMs: 1000 });
  for (let i = 1; i <= 50; i++) t.update([], i * 50, [square(0)]);
  assert.equal(t.active.id, 5);
});

test("another card held steadily still takes over during square tracking", () => {
  const t = locked({ stableFrames: 2 });
  t.update([marker(7, 0, 600, 200)], 50, [square(0)]);
  const ev = t.update([marker(7, 0, 600, 200)], 100, [square(0)]);
  assert.deepEqual(ev.map((e) => e.type + e.id), ["lost5", "found7"]);
});

test("another id right where the locked card is counts as a misread of it", () => {
  const t = locked({ stableFrames: 3, swapFrames: 10 });
  let ev;
  for (let i = 1; i <= 6; i++) ev = t.update([marker(319, i * 20 * DEG)], i * 50);
  assert.deepEqual(ev.map((e) => e.type + e.id + e.via), ["spin5square"]);
  assert.ok(Math.abs(ev[0].turns - 120 / 360) < 1e-6, `turns=${ev[0].turns}`);
});

test("a card swapped into the same spot takes over after swapFrames", () => {
  const t = locked({ stableFrames: 3, swapFrames: 10 });
  let ev;
  for (let i = 1; i <= 10; i++) ev = t.update([marker(8)], i * 50);
  assert.deepEqual(ev.map((e) => e.type + e.id), ["lost5", "found8"]);
});

test("reading the real id resets the swap count", () => {
  const t = locked({ stableFrames: 3, swapFrames: 4 });
  for (let i = 1; i <= 9; i++) {
    const ev = t.update([marker(i % 3 ? 8 : 5)], i * 50);
    assert.ok(!ev.some((e) => e.type === "found"));
  }
});
