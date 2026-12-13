// Follows one card's rotation as an unwrapped angle (radians) from noisy, gappy readings.
// Pure logic, no DOM (unit-tested).
//
// Each reading is resolved against a prediction (last angle + angular velocity × time since):
//   - period 2π:  a decoded ArUco marker, whose angle is unique
//   - period π/2: a bare square outline, whose angle is only known up to a quarter turn
// The reading's copy nearest the prediction wins, so turns survive dropouts, and readings
// that land too far from the prediction are rejected as glitches (e.g. a marker decoded
// at the wrong rotation). Two decoded readings in a row that agree override the prediction.

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** d wrapped into (-period/2, period/2]. */
export function wrapTo(d, period = TAU) {
  d %= period;
  if (d > period / 2) d -= period;
  else if (d <= -period / 2) d += period;
  return d;
}

export class AngleFilter {
  constructor({
    idGate = 75 * DEG, // max surprise for a decoded marker before it needs confirming
    squareGate = 40 * DEG, // must stay < 45°: beyond that the quarter turn is ambiguous
    velSmoothing = 0.5, // weight of the newest velocity estimate
    maxPredictMs = 400, // don't extrapolate spin further than this
  } = {}) {
    Object.assign(this, { idGate, squareGate, velSmoothing, maxPredictMs });
    this.angle = null;
  }

  /** Start from a decoded marker angle. */
  reset(angle, now) {
    this.angle = angle;
    this.start = angle;
    this.vel = 0; // rad/s
    this.t = now;
    this.suspect = null;
  }

  predict(now) {
    const dt = Math.min(Math.max(0, now - this.t), this.maxPredictMs) / 1000;
    return this.angle + this.vel * dt;
  }

  /** Net rotation since reset, in turns (signed). */
  get turns() {
    return (this.angle - this.start) / TAU;
  }

  /** @returns {boolean} whether the reading was accepted */
  observe(meas, now, period = TAU) {
    const pred = this.predict(now);
    const cand = pred + wrapTo(meas - pred, period);
    const gate = period === TAU ? this.idGate : this.squareGate;
    if (Math.abs(cand - pred) <= gate) {
      this.suspect = null;
      this._set(cand, now);
      return true;
    }
    if (period !== TAU) return false;
    // a big surprise from a decoded marker: believe it only if the next one agrees
    if (this.suspect != null && Math.abs(wrapTo(meas - this.suspect)) <= this.idGate) {
      this.suspect = null;
      this.angle = cand;
      this.vel = 0;
      this.t = now;
      return true;
    }
    this.suspect = meas;
    return false;
  }

  _set(angle, now) {
    const dt = (now - this.t) / 1000;
    if (dt > 0) {
      const v = (angle - this.angle) / dt;
      this.vel += this.velSmoothing * (v - this.vel);
    }
    this.angle = angle;
    if (now > this.t) this.t = now;
  }
}
