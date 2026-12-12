// Bathroom-break music: a 20 s theme, then an improvisation on it, speeding up all the
// way to the flush (accelerando), when it stops. Generated with WebAudio, no files.
//   compose(fillSec, seed) → the notes (pure, tested in tests/bathroomMusic.test.js)
//   playBathroomMusic(fillSec) → {stop()}: plays them with a small look-ahead scheduler

import { rng } from "./session.js";
import { audio, bus, tone, noise, NOTE } from "./sound.js";

export const THEME_SECS = 20;

// 8 bars of eighth notes: [midi, eighths] (0 = rest); the chord of each bar below
const THEME = [
  [[72, 1], [0, 1], [67, 1], [0, 1], [64, 1], [67, 1], [72, 2]],
  [[76, 1], [74, 1], [72, 1], [67, 1], [69, 2], [67, 2]],
  [[65, 1], [69, 1], [72, 1], [69, 1], [77, 2], [76, 1], [74, 1]],
  [[72, 3], [0, 1], [64, 1], [0, 1], [67, 2]],
  [[71, 1], [74, 1], [79, 1], [74, 1], [71, 1], [67, 1], [71, 2]],
  [[74, 1], [72, 1], [71, 1], [69, 1], [67, 2], [0, 2]],
  [[72, 1], [0, 1], [72, 1], [74, 1], [76, 1], [79, 1], [76, 1], [74, 1]],
  [[72, 2], [67, 1], [64, 1], [60, 2], [0, 2]],
];
const THEME_CHORDS = ["C", "C", "F", "C", "G", "G", "C", "C"];
const IMPRO_CHORDS = ["C", "Am", "F", "G", "C", "F", "G", "C"];
const CHORD = { C: [48, 52, 55], F: [53, 57, 60], G: [43, 47, 50], Am: [45, 48, 52] };
const PENTA = [64, 67, 69, 72, 74, 76, 79, 81, 84]; // C major pentatonic, E4..C6
const RHYTHMS = [
  [1, 1, 1, 1, 1, 1, 2],
  [2, 1, 1, 2, 2],
  [1, 1, 2, 1, 1, 2],
  [3, 1, 1, 1, 2],
  [1, 1, 1, 1, 1, 1, 1, 1],
  [2, 2, 1, 1, 2],
];

/** Tempo at second t of a fill lasting `fill` seconds: a little faster through the theme, then much faster. */
export function bpm(t, fill) {
  if (fill <= THEME_SECS + 5) return 96 + 100 * Math.pow(Math.min(1, t / fill), 1.4);
  if (t < THEME_SECS) return 96 + (8 * t) / THEME_SECS;
  return 104 + 96 * Math.pow(Math.min(1, (t - THEME_SECS) / (fill - THEME_SECS)), 1.4);
}

/**
 * @returns {{t: number, midi: number, dur: number, part: "melody"|"bass"|"chord"|"drop"|"tick"}[]}
 * every note starts before `fill` seconds
 */
export function compose(fill, seed = 1) {
  const r = rng(seed);
  const out = [];
  let t = 0, bar = 0, last = 72;
  while (t < fill) {
    const theme = t < THEME_SECS;
    let melody, chord;
    if (theme) {
      melody = THEME[bar % 8];
      chord = THEME_CHORDS[bar % 8];
    } else {
      chord = IMPRO_CHORDS[bar % 8];
      if (r() < 0.2) {
        melody = THEME[Math.floor(r() * 8)]; // quote the theme now and then
      } else {
        const rhythm = RHYTHMS[Math.floor(r() * RHYTHMS.length)];
        melody = rhythm.map((len) => {
          if (r() < 0.12) return [0, len];
          // random walk on the pentatonic, leaning toward chord tones
          let i = PENTA.indexOf(last);
          if (i < 0) i = 3;
          i = Math.max(0, Math.min(PENTA.length - 1, i + Math.round((r() - 0.5) * 4)));
          let n = PENTA[i];
          if (r() < 0.35) n = CHORD[chord][Math.floor(r() * 3)] + 24;
          last = n;
          return [n, len];
        });
      }
    }
    // walk the bar in eighths; each eighth's length follows the tempo at that moment
    const notes = [];
    let step = 0;
    for (const [n, len] of melody) { notes.push([step, n, len]); step += len; }
    const steps = [];
    let tt = t;
    for (let k = 0; k <= 8; k++) { steps.push(tt); tt += 30 / bpm(tt, fill); }
    const at = (k) => steps[k];
    const progress = t / fill;
    for (const [k, n, len] of notes) {
      if (n && at(k) < fill) out.push({ t: at(k), midi: n, dur: (at(k + len) - at(k)) * 0.85, part: "melody" });
    }
    // oom-pah: root on 1 and 3, chord on 2 and 4
    const [root, third, fifth] = CHORD[chord];
    for (const k of [0, 4]) if (at(k) < fill) out.push({ t: at(k), midi: root - 12, dur: (at(k + 1) - at(k)) * 1.6, part: "bass" });
    for (const k of [2, 6]) {
      if (at(k) >= fill) continue;
      for (const m of [third, fifth]) out.push({ t: at(k), midi: m + 12, dur: (at(k + 1) - at(k)) * 0.8, part: "chord" });
    }
    // water drops: every other bar at first, then on most bars
    if ((bar % 2 === 1 || progress > 0.5) && at(7) < fill) out.push({ t: at(7), midi: 84 + (bar % 3) * 2, dur: 0.12, part: "drop" });
    // off-beat ticks once it gets going
    if (progress > 0.6) for (const k of [1, 3, 5, 7]) if (at(k) < fill) out.push({ t: at(k), midi: 0, dur: 0.05, part: "tick" });
    t = tt;
    bar++;
  }
  return out;
}

/** Starts the music now; it ends by itself at `fillSec`. stop() fades it out at once. */
export function playBathroomMusic(fillSec, seed = Math.floor(Math.random() * 2 ** 31)) {
  const c = audio();
  const out = bus(0.9);
  const notes = compose(fillSec, seed);
  const t0 = c.currentTime + 0.1;
  let i = 0, stopped = false;
  const schedule = () => {
    const horizon = c.currentTime + 0.6;
    while (i < notes.length && t0 + notes[i].t < horizon) {
      const n = notes[i++], when = t0 + n.t;
      if (when < c.currentTime) continue; // fell behind (throttled timer): skip, don't pile up
      if (n.part === "melody") tone(NOTE(n.midi), { when, dur: n.dur, type: "triangle", vol: 0.16, out });
      else if (n.part === "bass") tone(NOTE(n.midi), { when, dur: n.dur, type: "sine", vol: 0.22, out });
      else if (n.part === "chord") tone(NOTE(n.midi), { when, dur: n.dur, type: "square", vol: 0.025, out });
      else if (n.part === "drop") tone(NOTE(n.midi), { when, dur: n.dur, type: "sine", vol: 0.1, slideTo: NOTE(n.midi + 12), out });
      else noise({ when, dur: n.dur, vol: 0.04, from: 6000, to: 9000, out });
    }
    if (i >= notes.length) clearInterval(timer);
  };
  const timer = setInterval(schedule, 100);
  schedule();
  return {
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      out.gain.setTargetAtTime(0, c.currentTime, 0.05);
      setTimeout(() => out.disconnect(), 600);
    },
  };
}
