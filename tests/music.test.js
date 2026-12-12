// The procedural end-screen music: generated cycles stay in key, in range and on the grid.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeCycle, PROGRESSIONS, SCALE } from "../src/music.js";

test("generated cycles stay on the 4-bar grid and in the pentatonic range", () => {
  let motif = null;
  for (let i = 0; i < 500; i++) {
    const prog = PROGRESSIONS[i % PROGRESSIONS.length];
    const cyc = makeCycle(prog, motif);
    motif = cyc.motif;
    assert.ok(cyc.notes.length >= 8);
    for (const [midi, step, len] of cyc.notes) {
      assert.ok(SCALE.includes(midi), `note ${midi} not in scale`);
      assert.ok(step >= 0 && step + len <= 32, `note at ${step}+${len} spills out of the cycle`);
    }
    const last = cyc.notes[cyc.notes.length - 1][0] % 12;
    const chordTones = { C: [0, 4, 7], G: [7, 11, 2], Am: [9, 0, 4], F: [5, 9, 0], Dm: [2, 5, 9] }[prog[3]];
    assert.ok(chordTones.includes(last), `cycle should end on a note of ${prog[3]}`);
  }
});
