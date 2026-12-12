// Playlist sessions: a seeded shuffle of the episodes, cut once the running total
// reaches the session length (the episode that crosses it is kept whole).
// Pure functions, no DOM: tested in tests/session.test.js.

/** Small fast seeded PRNG (mulberry32): same seed, same shuffle. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle(arr, seed) {
  const r = rng(seed);
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const newSeed = () => Math.floor(Math.random() * 2 ** 32);

/**
 * @param {string[]} files
 * @param {number[]} durations seconds, same order as files
 * @param {number} sessionSecs target length
 * @returns {{items: {path: string, duration: number, offset: number}[], total: number}}
 */
export function planSession(files, durations, sessionSecs, seed) {
  const order = seededShuffle(files.map((_, i) => i), seed);
  const items = [];
  let total = 0;
  for (const i of order) {
    if (total >= sessionSecs && items.length) break;
    items.push({ path: files[i], duration: durations[i], offset: total });
    total += durations[i];
  }
  return { items, total };
}

/** Local calendar day, e.g. "2026-12-12". */
export function today(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Index of the item containing global time t (clamped to the session). */
export function itemAt(items, t) {
  for (let i = items.length - 1; i >= 0; i--) if (t >= items[i].offset) return i;
  return 0;
}

/**
 * The session to play: the saved one if it is from today, for this movie, still
 * consistent with the config; otherwise a fresh one.
 * @returns {{seed, items, total, position, resumed: boolean}}
 */
export function sessionFor(movie, saved, day = today()) {
  if (saved && saved.date === day && saved.id === movie.id) {
    const plan = planSession(movie.files, movie.durations, movie.session, saved.seed);
    const same = plan.items.length === saved.paths?.length && plan.items.every((it, i) => it.path === saved.paths[i]);
    if (same && saved.position >= 0 && saved.position < plan.total) {
      return { seed: saved.seed, ...plan, position: saved.position, resumed: true };
    }
  }
  const seed = newSeed();
  return { seed, ...planSession(movie.files, movie.durations, movie.session, seed), position: 0, resumed: false };
}

/**
 * Where the bathroom break goes: the index of the item that starts at the episode
 * boundary nearest `at` seconds (the break plays before it). null when there is no
 * boundary or the mark is past the end of the session.
 */
export function breakBefore(items, at) {
  if (at == null || items.length < 2) return null;
  const total = items.at(-1).offset + items.at(-1).duration;
  if (at >= total) return null;
  let best = 1;
  for (let i = 2; i < items.length; i++) {
    if (Math.abs(items[i].offset - at) < Math.abs(items[best].offset - at)) best = i;
  }
  return best;
}
