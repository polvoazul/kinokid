import { test } from "node:test";
import assert from "node:assert/strict";
import { planSession, seededShuffle, sessionFor, itemAt, today, breakBefore } from "../src/session.js";

const files = Array.from({ length: 30 }, (_, i) => `/tj/ep${i + 1}.mp4`);
const durations = files.map((_, i) => 300 + (i % 7) * 60); // 5..11 min

test("seeded shuffle is deterministic and a permutation", () => {
  const a = seededShuffle(files, 42), b = seededShuffle(files, 42), c = seededShuffle(files, 43);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.deepEqual([...a].sort(), [...files].sort());
});

test("session reaches the target and keeps the crossing episode whole", () => {
  for (let seed = 1; seed < 200; seed++) {
    const { items, total } = planSession(files, durations, 3600, seed);
    assert.ok(total >= 3600, `seed ${seed}: total ${total}`);
    assert.ok(total - items.at(-1).duration < 3600, "stops right after crossing the hour");
    assert.equal(new Set(items.map((i) => i.path)).size, items.length, "no repeats");
    let off = 0;
    for (const it of items) { assert.equal(it.offset, off); off += it.duration; }
  }
});

test("short playlist plays everything once", () => {
  const { items, total } = planSession(files.slice(0, 3), durations.slice(0, 3), 3600, 7);
  assert.equal(items.length, 3);
  assert.equal(total, durations[0] + durations[1] + durations[2]);
});

test("itemAt maps global time to the episode", () => {
  const { items } = planSession(files, durations, 3600, 5);
  assert.equal(itemAt(items, 0), 0);
  assert.equal(itemAt(items, items[2].offset), 2);
  assert.equal(itemAt(items, items[2].offset - 0.1), 1);
});

test("resumes only the same movie on the same day", () => {
  const movie = { id: 9, files, durations, session: 3600 };
  const first = sessionFor(movie, null, "2026-12-12");
  assert.equal(first.resumed, false);
  const saved = { date: "2026-12-12", id: 9, seed: first.seed, paths: first.items.map((i) => i.path), position: 1234 };

  const again = sessionFor(movie, saved, "2026-12-12");
  assert.equal(again.resumed, true);
  assert.equal(again.position, 1234);
  assert.deepEqual(again.items, first.items);

  assert.equal(sessionFor(movie, saved, "2026-12-13").resumed, false, "next day: new session");
  assert.equal(sessionFor({ ...movie, id: 10 }, saved, "2026-12-12").resumed, false, "other movie");
  const changed = { ...movie, files: files.slice(1), durations: durations.slice(1) };
  assert.equal(sessionFor(changed, saved, "2026-12-12").resumed, false, "playlist changed on disk");
});

test("today is a local YYYY-MM-DD", () => {
  assert.equal(today(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
});

test("bathroom break goes at the episode boundary nearest the mark", () => {
  const items = [0, 700, 1500, 2300, 2650, 3300].map((offset, i, a) => ({ path: `e${i}`, offset, duration: (a[i + 1] ?? 3900) - offset }));
  assert.equal(breakBefore(items, 2400), 3); // 2300 is closer than 2650
  assert.equal(breakBefore(items, 2500), 4); // 2650
  assert.equal(breakBefore(items, 0), 1); // never before the first episode
  assert.equal(breakBefore(items, 3800), 5); // can coincide with the last episode
  assert.equal(breakBefore(items, 3900), null); // past the end
  assert.equal(breakBefore(items, undefined), null);
  assert.equal(breakBefore(items.slice(0, 1), 10), null);
});
