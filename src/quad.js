// Geometry of four-corner outlines (decoded markers or bare squares), and finding the
// square that continues a tracked card. Pure logic, no DOM (unit-tested).
//
// Corners are clockwise in image coordinates (y down), so edge i points along edge 0
// turned by i·90°. Angles average all four edges, which halves the corner noise.

const HALF_PI = Math.PI / 2;

export function quadArea(c) {
  let s = 0; // shoelace
  for (let i = 0; i < c.length; i++) {
    const p = c[i], q = c[(i + 1) % c.length];
    s += p.x * q.y - q.x * p.y;
  }
  return Math.abs(s) / 2;
}

export function quadCenter(c) {
  let x = 0, y = 0;
  for (const p of c) { x += p.x; y += p.y; }
  return { x: x / c.length, y: y / c.length };
}

/** Side length of a square with the same area. */
export function quadSize(c) {
  return Math.sqrt(quadArea(c));
}

/**
 * Angle of edge 0 averaged over all edges.
 * period 2π: corner 0 is meaningful (decoded marker); period π/2: any corner may be first.
 */
export function quadAngle(c, period = Math.PI * 2) {
  const k = (Math.PI * 2) / period; // 1 for markers, 4 for bare squares
  let sx = 0, sy = 0;
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4];
    const e = (Math.atan2(b.y - a.y, b.x - a.x) - i * HALF_PI) * k;
    sx += Math.cos(e);
    sy += Math.sin(e);
  }
  return Math.atan2(sy, sx) / k;
}

/** Where a tracked card is: {x, y, size}. */
export function quadRef(c) {
  return { ...quadCenter(c), size: quadSize(c) };
}

/**
 * The square most likely to be the tracked card, or null.
 * @param ref {x, y, size} last known place of the card
 * maxShift: centre may move this many card sizes; sizeTol: size may change by this factor
 * (wide enough to also accept the paper card's own outline around the marker)
 */
export function matchSquare(squares, ref, { maxShift = 0.75, sizeTol = 1.6 } = {}) {
  let best = null, bestScore = Infinity;
  for (const q of squares) {
    if (q.length !== 4) continue;
    const r = quadSize(q) / ref.size;
    if (!(r <= sizeTol && r >= 1 / sizeTol)) continue;
    const c = quadCenter(q);
    const d = Math.hypot(c.x - ref.x, c.y - ref.y) / ref.size;
    if (d > maxShift) continue;
    const score = d + Math.abs(Math.log(r));
    if (score < bestScore) { bestScore = score; best = q; }
  }
  return best;
}
