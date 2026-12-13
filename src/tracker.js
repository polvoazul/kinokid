// Turns per-frame marker detections into card events. Pure logic, no DOM (unit-tested).
//
// Events:
//   {type:'found', id, marker}            card held steadily for `stableFrames` frames
//   {type:'spin',  id, turns, angle, via, quad, ok}  every frame while the active card is seen
//                                         turns = net rotation in full turns (signed)
//                                         via = 'id' (marker decoded) | 'square' (outline only)
//                                         ok = false if the reading was rejected as a glitch
//   {type:'lost',  id}                    active card unseen for `lostMs`
//
// Lock-in: once a card is found, decoded markers still come first (another card held
// steadily takes over). When the active card's id can't be read, a bare square outline
// near where it was is taken to be the same card, for up to `squareOnlyMs` after the last
// decoded read. Rotation goes through AngleFilter, which resolves a square's quarter-turn
// ambiguity from the predicted spin.
// A partly covered marker often decodes as a *different* id. So while locked, another id
// right where the active card is counts as a misread of it (used as a square); it takes
// over only after `swapFrames` frames in a row there without the real id being read.
//
// Detection-backend agnostic: a marker is {id, corners:[{x,y} x4]} with corners in
// clockwise order starting top-left of the printed marker (ArUco convention); a square is
// a bare [{x,y} x4] clockwise outline with no known first corner.

import { AngleFilter, wrapTo } from "./angleFilter.js";
import { quadAngle, quadArea, quadCenter, quadRef, matchSquare } from "./quad.js";

const TAU = Math.PI * 2;

export const markerAngle = (m) => quadAngle(m.corners, TAU);
export const markerArea = (m) => quadArea(m.corners);
export const wrapAngle = (d) => wrapTo(d, TAU);

export class CardTracker {
  constructor({ stableFrames = 3, swapFrames = 10, lostMs = 5000, squareOnlyMs = 2500, filter = {}, match = {} } = {}) {
    this.stableFrames = stableFrames;
    this.swapFrames = swapFrames;
    this.lostMs = lostMs;
    this.squareOnlyMs = squareOnlyMs;
    this.filterOpts = filter;
    this.matchOpts = match;
    this.reset();
  }

  reset() {
    this.active = null; // {id, lastSeen, lastIdSeen, filter, ref, swap}
    this.pending = null; // {id, count}
  }

  /**
   * @param markers decoded markers this frame
   * @param squares outlines whose id could not be read (optional)
   * @returns {Array} events
   */
  update(markers, now, squares = []) {
    const events = [];
    const act = this.active;
    let m = null;
    if (act) m = markers.find((k) => k.id === act.id) || null;
    if (!m && markers.length) m = markers.reduce((a, b) => (markerArea(b) > markerArea(a) ? b : a));

    if (!markers.length) this.pending = null;

    if (m && act && m.id === act.id) {
      const ang = markerAngle(m);
      const ok = act.filter.observe(ang, now, TAU);
      act.ref = quadRef(m.corners);
      act.lastSeen = act.lastIdSeen = now;
      act.swap = 0;
      this.pending = null;
      events.push(this._spin(act, ang, "id", m.corners, ok));
    } else {
      let switched = false;
      // another id where the active card is: probably the active card misread
      const overActive = m && act && matchSquare([m.corners], act.ref, this.matchOpts);
      if (overActive) {
        this.pending = null;
        if (++act.swap >= this.swapFrames) {
          events.push({ type: "lost", id: act.id });
          this._lock(m, now);
          switched = true;
          events.push({ type: "found", id: m.id, marker: m });
        }
      } else if (m) {
        // a different (or first) card: must be stable before it takes over
        if (this.pending && this.pending.id === m.id) this.pending.count++;
        else this.pending = { id: m.id, count: 1 };
        if (this.pending.count >= this.stableFrames) {
          if (act) events.push({ type: "lost", id: act.id });
          this._lock(m, now);
          switched = true;
          events.push({ type: "found", id: m.id, marker: m });
        }
      }
      if (!switched && act && now - act.lastIdSeen <= this.squareOnlyMs) {
        const q = overActive ? m.corners : matchSquare(squares, act.ref, this.matchOpts);
        if (q) {
          const ang = quadAngle(q, Math.PI / 2);
          const ok = act.filter.observe(ang, now, Math.PI / 2);
          // follow the square's position but keep the marker's size, so the lock can't
          // creep onto a bigger outline in the background
          Object.assign(act.ref, quadCenter(q));
          act.lastSeen = now;
          events.push(this._spin(act, ang, "square", q, ok));
        }
      }
    }

    if (this.active && this.active === act && now - act.lastSeen > this.lostMs) {
      events.push({ type: "lost", id: act.id });
      this.active = null;
    }
    return events;
  }

  _lock(m, now) {
    const filter = new AngleFilter(this.filterOpts);
    filter.reset(markerAngle(m), now);
    this.active = { id: m.id, lastSeen: now, lastIdSeen: now, filter, ref: quadRef(m.corners), swap: 0 };
    this.pending = null;
  }

  _spin(act, angle, via, quad, ok) {
    return { type: "spin", id: act.id, turns: act.filter.turns, angle, via, quad, ok };
  }
}
