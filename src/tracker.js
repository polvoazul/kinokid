// Turns per-frame marker detections into card events. Pure logic, no DOM (unit-tested).
//
// Events:
//   {type:'found', id, marker}            card held steadily for `stableFrames` frames
//   {type:'spin',  id, turns, angle, marker}  every frame while the active card is seen
//                                         turns = net rotation in full turns (signed)
//   {type:'lost',  id}                    active card unseen for `lostMs`
//
// Detection-backend agnostic: a marker is {id, corners:[{x,y} x4]} with corners in
// clockwise order starting top-left of the printed marker (ArUco convention).

const TAU = Math.PI * 2;

export function markerAngle(m) {
  const [a, b] = m.corners;
  return Math.atan2(b.y - a.y, b.x - a.x);
}

export function markerArea(m) {
  // shoelace
  let s = 0;
  const c = m.corners;
  for (let i = 0; i < c.length; i++) {
    const p = c[i], q = c[(i + 1) % c.length];
    s += p.x * q.y - q.x * p.y;
  }
  return Math.abs(s) / 2;
}

export function wrapAngle(d) {
  while (d > Math.PI) d -= TAU;
  while (d <= -Math.PI) d += TAU;
  return d;
}

export class CardTracker {
  constructor({ stableFrames = 3, lostMs = 1200, maxStepRad = (100 * Math.PI) / 180 } = {}) {
    this.stableFrames = stableFrames;
    this.lostMs = lostMs;
    this.maxStepRad = maxStepRad;
    this.reset();
  }

  reset() {
    this.active = null; // {id, lastSeen, prevAngle, accum}
    this.pending = null; // {id, count}
  }

  /** @returns {Array} events */
  update(markers, now) {
    const events = [];
    const act = this.active;
    let m = null;
    if (act) m = markers.find((k) => k.id === act.id) || null;
    if (!m && markers.length) m = markers.reduce((a, b) => (markerArea(b) > markerArea(a) ? b : a));

    if (!markers.length) this.pending = null;

    if (m && act && m.id === act.id) {
      const ang = markerAngle(m);
      const step = wrapAngle(ang - act.prevAngle);
      if (Math.abs(step) <= this.maxStepRad) act.accum += step; // ignore glitches / flips
      act.prevAngle = ang;
      act.lastSeen = now;
      this.pending = null;
      events.push({ type: "spin", id: act.id, turns: act.accum / TAU, angle: ang, marker: m });
    } else if (m) {
      // a different (or first) card: must be stable before it takes over
      if (this.pending && this.pending.id === m.id) this.pending.count++;
      else this.pending = { id: m.id, count: 1 };
      if (this.pending.count >= this.stableFrames) {
        if (act) events.push({ type: "lost", id: act.id });
        this.active = { id: m.id, lastSeen: now, prevAngle: markerAngle(m), accum: 0 };
        this.pending = null;
        events.push({ type: "found", id: m.id, marker: m });
      }
    }

    if (this.active && this.active === act && now - act.lastSeen > this.lostMs) {
      events.push({ type: "lost", id: act.id });
      this.active = null;
    }
    return events;
  }
}
