// Tiny WebAudio synth: every sound effect is generated, no assets to ship.

let ctx = null;
let master = null;

export function audio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  }
  return ctx;
}

/** A gain node into the master volume, for a group of sounds that can be faded out together. */
export function bus(vol = 1) {
  const c = audio();
  const g = c.createGain();
  g.gain.value = vol;
  g.connect(master);
  return g;
}

export async function unlockAudio() {
  const c = audio();
  if (c.state !== "running") await c.resume().catch(() => {});
  return c.state === "running";
}

export const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12); // MIDI -> Hz

/** `at` is relative to now, or to `when` (absolute AudioContext time) if given; `out` defaults to master. */
export function tone(freq, { at = 0, when = null, out = null, dur = 0.2, type = "sine", vol = 0.3, slideTo = null, attack = 0.01 } = {}) {
  const c = audio();
  const t = (when ?? c.currentTime) + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out || master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

export function noise({ at = 0, when = null, out = null, dur = 0.4, vol = 0.2, from = 400, to = 4000 } = {}) {
  const c = audio();
  const t = (when ?? c.currentTime) + at;
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = "bandpass";
  f.Q.value = 1.2;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out || master);
  src.start(t);
}

// C major pentatonic, climbing: used for spin progress ticks.
const PENTA = [60, 62, 64, 67, 69, 72, 74, 76, 79, 81, 84, 86, 88, 91];

export const sfx = {
  /** card recognised */
  pop() {
    tone(NOTE(72), { dur: 0.12, type: "triangle", vol: 0.35, slideTo: NOTE(84) });
    tone(NOTE(84), { at: 0.08, dur: 0.18, type: "sine", vol: 0.25 });
  },
  /** spin progress, step 0..N */
  tick(step) {
    const n = PENTA[Math.min(step, PENTA.length - 1)];
    tone(NOTE(n), { dur: 0.16, type: "triangle", vol: 0.25 });
    tone(NOTE(n + 12), { dur: 0.1, type: "sine", vol: 0.08 });
  },
  /** card went away */
  whoosh() {
    noise({ dur: 0.45, vol: 0.18, from: 3000, to: 300 });
    tone(NOTE(67), { dur: 0.3, type: "sine", vol: 0.12, slideTo: NOTE(55) });
  },
  /** unknown card */
  boing() {
    tone(NOTE(55), { dur: 0.35, type: "square", vol: 0.12, slideTo: NOTE(67) });
    tone(NOTE(62), { at: 0.15, dur: 0.3, type: "square", vol: 0.1, slideTo: NOTE(50) });
  },
  /** bathroom break: the toilet flushes */
  flush() {
    noise({ dur: 1.6, vol: 0.3, from: 2500, to: 180 });
    noise({ at: 0.5, dur: 1.4, vol: 0.18, from: 900, to: 120 });
    [0.9, 1.3, 1.6].forEach((at, i) => tone(NOTE(76 - i * 5), { at, dur: 0.14, type: "sine", vol: 0.12, slideTo: NOTE(84 - i * 5) }));
  },
  /** bathroom break: ready to go again */
  ready() {
    [72, 76, 79, 84].forEach((n, i) => tone(NOTE(n), { at: i * 0.11, dur: 0.25, type: "triangle", vol: 0.18 }));
  },
  /** full spin reached */
  fanfare() {
    const seq = [60, 64, 67, 72, 67, 72, 76, 79];
    seq.forEach((n, i) => tone(NOTE(n), { at: i * 0.09, dur: 0.22, type: "square", vol: 0.12 }));
    [72, 76, 79, 84].forEach((n) => tone(NOTE(n), { at: 0.8, dur: 0.9, type: "triangle", vol: 0.14, attack: 0.03 }));
    noise({ at: 0.75, dur: 0.6, vol: 0.08, from: 6000, to: 9000 });
  },
  /** countdown beep, n = 3,2,1 ; n = 0 is the "go!" */
  count(n) {
    if (n > 0) tone(NOTE(n === 1 ? 79 : 72), { dur: 0.25, type: "square", vol: 0.13 });
    else {
      tone(NOTE(84), { dur: 0.5, type: "square", vol: 0.12 });
      tone(NOTE(91), { at: 0.05, dur: 0.6, type: "triangle", vol: 0.12 });
    }
  },
  /** UI blip for OSD */
  blip(up = true) {
    tone(NOTE(up ? 81 : 74), { dur: 0.07, type: "sine", vol: 0.12 });
  },
  /** firework pop */
  bang() {
    noise({ dur: 0.35, vol: 0.12, from: 1200, to: 200 });
  },
};
