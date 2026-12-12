// "The End" music: an 8 s fixed theme, then simple procedural music for as long as the
// end screen stays up. Everything is synthesised with WebAudio (no assets).
//
// Grid: 120 bpm, eighth-note steps of 0.25 s, 8 steps per bar, 4-bar cycles (8 s).
// The generator keeps it pleasant by construction: a happy chord progression per cycle,
// melody notes from C major pentatonic (nothing clashes), strong beats snapped to chord
// tones, and 2-bar motifs that repeat with a varied ending.

import { audio, tone, noise, NOTE } from "./sound.js";

const STEP = 0.25;
const STEPS_PER_BAR = 8;
const LOOKAHEAD = 1.0; // seconds scheduled ahead
const TICK_MS = 250;

// chords as MIDI roots + triad (in the C4 octave)
const CHORDS = {
  C: [60, 64, 67],
  G: [55, 59, 62],
  Am: [57, 60, 64],
  F: [53, 57, 60],
  Dm: [50, 53, 57],
};
export const PROGRESSIONS = [
  ["C", "G", "Am", "F"],
  ["F", "G", "C", "C"],
  ["Am", "F", "C", "G"],
  ["C", "Am", "F", "G"],
  ["C", "F", "Dm", "G"],
];
// C major pentatonic, C5..C7
export const SCALE = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93, 96];

// The fixed opening (the old jingle, extended to 4 bars): [midi, step, lengthInSteps]
const THEME_CHORDS = ["C", "G", "Am", "F"];
const THEME = [
  [72, 0, 1], [76, 1, 1], [79, 2, 1], [84, 3, 2], [81, 5, 1], [84, 6, 2],
  [88, 8, 2], [86, 10, 1], [84, 11, 1], [79, 12, 1], [81, 13, 1], [83, 14, 2],
  [84, 16, 1], [88, 17, 1], [91, 18, 2], [88, 20, 1], [84, 21, 1], [81, 22, 2],
  [84, 24, 1], [81, 25, 1], [77, 26, 2], [79, 28, 1], [81, 29, 1], [84, 30, 2],
];

// rhythms for a 2-bar motif: [step, lengthInSteps]
const RHYTHMS = [
  [[0, 2], [2, 1], [3, 1], [4, 2], [6, 2], [8, 1], [9, 1], [10, 2], [12, 4]],
  [[0, 1], [1, 1], [2, 2], [4, 1], [5, 1], [6, 2], [8, 3], [11, 1], [12, 2], [14, 2]],
  [[0, 3], [3, 1], [4, 2], [6, 2], [8, 2], [10, 2], [12, 4]],
  [[0, 1], [2, 1], [3, 1], [4, 1], [6, 2], [8, 1], [10, 1], [11, 1], [12, 4]],
];

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const nearestIdx = (midi) => SCALE.reduce((b, n, i) => (Math.abs(n - midi) < Math.abs(SCALE[b] - midi) ? i : b), 0);

// snap a scale index to the nearest note whose pitch class is in the chord
function toChordTone(idx, chord) {
  const pcs = CHORDS[chord].map((n) => n % 12);
  for (let d = 0; d < SCALE.length; d++) {
    for (const j of [idx - d, idx + d]) if (SCALE[j] != null && pcs.includes(SCALE[j] % 12)) return j;
  }
  return idx;
}

// a 2-bar motif as [[scaleIdx, step, len]], following the chords of those bars
function makeMotif(chords, startIdx) {
  const rhythm = pick(RHYTHMS);
  let idx = startIdx;
  return rhythm.map(([step, len]) => {
    idx = Math.max(0, Math.min(SCALE.length - 1, idx + pick([-2, -1, -1, 0, 1, 1, 2])));
    if (step % 4 === 0) idx = toChordTone(idx, chords[Math.floor(step / STEPS_PER_BAR)]);
    return [idx, step, len];
  });
}

// a 4-bar cycle of melody notes [[midi, step, len]]: motif, then the motif with a new ending
export function makeCycle(prog, prevMotif) {
  const motif = prevMotif && Math.random() < 0.4 ? prevMotif : makeMotif(prog.slice(0, 2), nearestIdx(pick([76, 79, 84])));
  const answer = motif.map(([i, step, len], k) => {
    if (k < motif.length - 2) return [i, step, len];
    // re-pitch the last two notes; the very last lands on a note of the final chord
    const chord = prog[2 + Math.floor(step / STEPS_PER_BAR)];
    const j = k === motif.length - 1 ? toChordTone(nearestIdx(CHORDS[chord][0] + 12), chord) : toChordTone(i + pick([-1, 1]), chord);
    return [j, step, len];
  });
  const notes = [
    ...motif.map(([i, step, len]) => [SCALE[i], step, len]),
    ...answer.map(([i, step, len]) => [SCALE[i], step + 2 * STEPS_PER_BAR, len]),
  ];
  return { notes, motif };
}

let state = null;

/** Start the end-screen music. `volume` 0..1 (follows the movie volume). */
export function startEndMusic(volume = 0.8) {
  stopEndMusic();
  const c = audio();
  const bus = c.createGain();
  bus.gain.value = Math.max(0, Math.min(1, volume)) * 0.9;
  const comp = c.createDynamicsCompressor(); // keeps the louder mix from clipping
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  bus.connect(comp).connect(c.destination);

  state = {
    bus,
    comp,
    next: c.currentTime + 0.1, // time of the next cycle start
    cycle: 0,
    motif: null,
    timer: setInterval(schedule, TICK_MS),
  };
  schedule();
}

/** Fade out and stop. Safe to call when not playing. */
export function stopEndMusic() {
  if (!state) return;
  const { bus, comp, timer } = state;
  clearInterval(timer);
  state = null;
  const c = audio();
  bus.gain.setTargetAtTime(0, c.currentTime, 0.15);
  setTimeout(() => {
    bus.disconnect();
    comp.disconnect();
  }, 1200);
}

/** A firework bang on the music bus (so it follows the same volume). */
export function bang() {
  if (!state) return;
  noise({ out: state.bus, dur: 0.4, vol: 0.35, from: 1400, to: 180 });
  tone(NOTE(36), { out: state.bus, dur: 0.25, type: "sine", vol: 0.3, slideTo: NOTE(24) });
}

function schedule() {
  const c = audio();
  while (state && state.next < c.currentTime + LOOKAHEAD) {
    playCycle(state.next, state.cycle);
    state.next += 4 * STEPS_PER_BAR * STEP;
    state.cycle++;
  }
}

function playCycle(t0, n) {
  let prog, notes;
  if (n === 0) {
    prog = THEME_CHORDS;
    notes = THEME;
  } else {
    prog = pick(PROGRESSIONS);
    const cyc = makeCycle(prog, state.motif);
    state.motif = cyc.motif;
    notes = cyc.notes;
  }
  const out = state.bus;
  const at = (step) => ({ when: t0, at: step * STEP, out });
  // every 4th cycle the lead switches to a brighter square wave for variety
  const lead = n > 0 && n % 4 === 3 ? { type: "square", vol: 0.13 } : { type: "triangle", vol: 0.3 };

  for (const [midi, step, len] of notes) {
    tone(NOTE(midi), { ...at(step), dur: len * STEP * 0.95, attack: 0.015, ...lead });
  }
  prog.forEach((chord, bar) => {
    const base = bar * STEPS_PER_BAR;
    const [root, third, fifth] = CHORDS[chord];
    // bass: root on 1 and 3, fifth on the last eighth
    tone(NOTE(root - 24), { ...at(base), dur: 0.45, type: "sine", vol: 0.4 });
    tone(NOTE(root - 24), { ...at(base + 4), dur: 0.45, type: "sine", vol: 0.32 });
    tone(NOTE(fifth - 24), { ...at(base + 7), dur: 0.2, type: "sine", vol: 0.25 });
    // soft pad
    for (const nn of [root, third, fifth]) tone(NOTE(nn), { ...at(base), dur: 1.9, type: "sine", vol: 0.05, attack: 0.2 });
    // beat: kick on 1 and 3, hats on the off-beats (not in the opening theme)
    if (n > 0) {
      for (const k of [0, 4]) tone(150, { ...at(base + k), dur: 0.18, type: "sine", vol: 0.45, slideTo: 45 });
      for (const h of [1, 3, 5, 7]) noise({ ...at(base + h), dur: 0.05, vol: 0.05, from: 7000, to: 9000 });
    }
  });
}
