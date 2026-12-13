// The "show me a card" screen: idle parade -> card found -> spin to grow -> launch.

import { posterEl } from "./posters.js";
import { sfx } from "./sound.js";
import { confetti, sparkle } from "./fx.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (sel, root = document) => root.querySelector(sel);
const TICKS_PER_SPIN = 8;

export class Selector {
  constructor(root, { onLaunch }) {
    this.root = root;
    this.onLaunch = onLaunch;
    this.el = {
      camBg: $("#cam-bg", root),
      bubble: $("#bubble", root),
      bubbleVideo: $("#bubble video", root),
      bubbleCanvas: $("#bubble canvas", root),
      parade: $("#parade", root),
      hello: $("#hello", root),
      helloSub: $("#hello .sub", root),
      stage: $("#stage", root),
      stagePoster: $("#stage-poster", root),
      stageTitle: $("#stage-title", root),
      stageHint: $("#stage-hint", root),
      ringFill: $("#ring-fill", root),
      countdown: $("#countdown", root),
      toast: $("#toast", root),
    };
    this.config = null;
    this.state = "idle"; // idle | card | unknown | launching
    this.movie = null;
    this.view = { rot: 0, p: 0 };
    this.target = { rot: 0, p: 0 };
    this.lastStep = 0;
    this.typed = "";
    this.launchToken = 0;
    this._raf = 0;
  }

  setConfig(config) {
    this.config = config;
    this.byId = new Map(config.movies.map((m) => [m.id, m]));
    this.mirror = config.settings.mirrorCamera !== false;
    this.root.classList.toggle("mirror", this.mirror);
    this._buildParade();
  }

  setStream(stream) {
    for (const v of [this.el.camBg, this.el.bubbleVideo]) {
      v.srcObject = stream;
      if (stream) v.play().catch(() => {});
    }
    this.el.bubble.classList.toggle("off", !stream);
  }

  cameraProblem(msg) {
    if (this._defaultSub == null) this._defaultSub = this.el.helloSub.innerHTML;
    this.el.helloSub.innerHTML = `📷 ${msg}`;
    this.root.classList.add("no-camera");
  }

  cameraOk() {
    if (this._defaultSub != null && this.config && this.config.movies.length) this.el.helloSub.innerHTML = this._defaultSub;
    this.root.classList.remove("no-camera");
  }

  /** Short message bubble at the bottom of the screen. */
  say(html, ms = 3000) {
    this._toast(html, ms);
  }

  show() {
    this.root.classList.add("active");
    this._toIdle(false);
    this._loop();
  }

  hide() {
    this.launchToken++;
    this.root.classList.remove("active");
    cancelAnimationFrame(this._raf);
    this._raf = 0;
  }

  // ---- tracker events -------------------------------------------------------

  handle(evt) {
    if (this.state === "launching") return;
    if (evt.type === "found") {
      const movie = this.byId.get(evt.id);
      if (movie) this._showCard(movie);
      else this._showUnknown(evt.id);
    } else if (evt.type === "spin" && this.state === "card") {
      this._spin(evt.turns);
    } else if (evt.type === "lost") {
      if (this.state === "card") sfx.whoosh();
      this._toIdle(true);
    }
  }

  /**
   * Debug outlines in the camera bubble:
   *   solid green / orange  marker decoded (known / unknown card)
   *   dashed yellow         active card followed by its bare square (id not read)
   *   faint white           other squares seen, unused
   */
  drawMarkers(markers, w, h, { squares = [], locked = null } = {}) {
    const c = this.el.bubbleCanvas;
    const cw = c.clientWidth, ch = c.clientHeight;
    if (!cw) return;
    if (c.width !== cw) c.width = cw;
    if (c.height !== ch) c.height = ch;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, cw, ch);
    const s = Math.max(cw / w, ch / h); // object-fit: cover
    const ox = (cw - w * s) / 2, oy = (ch - h * s) / 2;
    const outline = (corners, color, width, dash = []) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineJoin = "round";
      ctx.setLineDash(dash);
      ctx.beginPath();
      corners.forEach((p, i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, ox + p.x * s, oy + p.y * s));
      ctx.closePath();
      ctx.stroke();
    };
    for (const q of squares) if (q !== locked) outline(q, "rgba(255,255,255,0.35)", 1);
    for (const m of markers) {
      const known = this.byId && this.byId.has(m.id);
      outline(m.corners, known ? "#3bceac" : "#ff8c42", 5);
    }
    if (locked) outline(locked, "#ffd23f", 5, [10, 7]);
    ctx.setLineDash([]);
  }

  // ---- keyboard (parent shortcuts) -----------------------------------------

  typeDigit(d) {
    if (this.state === "launching") return;
    this.typed = (this.typed + d).slice(-4);
    this._toast(`🔢 Card #${this.typed} — press Enter`, 4000);
  }

  enter() {
    if (!this.typed) return;
    const id = Number(this.typed);
    this.typed = "";
    this.launchById(id);
  }

  launchById(id) {
    const movie = this.byId && this.byId.get(id);
    if (!movie) {
      sfx.boing();
      this._toast(`🤔 No movie for card #${id}`, 2500);
      return;
    }
    this._showCard(movie, false);
    this._launch(movie);
  }

  cancel() {
    this.typed = "";
    this._toIdle(true);
  }

  // ---- states ----------------------------------------------------------------

  _toIdle(animated) {
    this.launchToken++;
    this.state = "idle";
    this.movie = null;
    this.target = { rot: 0, p: 0 };
    this.lastStep = 0;
    const st = this.el.stage;
    st.classList.remove("show", "launch", "zoom");
    if (!animated) st.classList.add("instant");
    else st.classList.remove("instant");
    this.root.classList.remove("has-card");
    this.el.countdown.className = "";
    this._hideToast();
  }

  _showCard(movie, withSound = true) {
    this.state = "card";
    this.movie = movie;
    this.lastStep = 0;
    this.view = { rot: 0, p: 0 };
    this.target = { rot: 0, p: 0 };
    this.el.stagePoster.replaceChildren(posterEl(movie));
    this.el.stageTitle.textContent = movie.title;
    this.el.stageHint.innerHTML = 'Spin the card! <span class="spin-icon">🔄</span>';
    const st = this.el.stage;
    st.classList.remove("instant", "launch", "zoom", "show");
    void st.offsetWidth; // restart the pop-in animation
    st.classList.add("show");
    this.root.classList.add("has-card");
    this._hideToast();
    if (withSound) {
      sfx.pop();
      sparkle(innerWidth / 2, innerHeight / 2, 10, 200);
    }
  }

  _showUnknown(id) {
    this._toIdle(true);
    this.state = "unknown";
    sfx.boing();
    this._toast(`🤔 Hmm… I don't know card #${id}`, 0);
  }

  _spin(turns) {
    const need = Math.max(0.25, this.config.settings.spinTurns || 0.5);
    const p = Math.min(1, Math.abs(turns) / need);
    this.target.p = p;
    // the poster always shows one full turn by launch time, whatever spin_turns is
    // (with 0.5 it spins twice as fast as the card)
    this.target.rot = (this.mirror ? -1 : 1) * (turns / need) * 360;
    const step = Math.floor(p * TICKS_PER_SPIN);
    if (step > this.lastStep) {
      sfx.tick(step);
      const r = this.el.stagePoster.getBoundingClientRect();
      sparkle(r.left + r.width / 2, r.top + r.height / 2, 5, Math.max(r.width, r.height) * 0.6);
    }
    this.lastStep = step;
    if (p >= 1) this._launch(this.movie);
  }

  async _launch(movie) {
    this.state = "launching";
    const token = ++this.launchToken;
    const alive = () => token === this.launchToken;
    const st = this.el.stage;
    this.target = { rot: 0, p: 1 };
    st.classList.add("launch");
    this.el.stageHint.textContent = "Here we go! 🎉";
    sfx.fanfare();
    confetti(innerWidth / 2, innerHeight * 0.55, 220, 1000);
    await sleep(1400);
    if (!alive()) return;
    if (this.config.settings.countdown !== false) {
      for (const n of [3, 2, 1]) {
        this._count(String(n));
        sfx.count(n);
        await sleep(800);
        if (!alive()) return;
      }
      this._count("🍿");
      sfx.count(0);
      await sleep(500);
      if (!alive()) return;
    }
    st.classList.add("zoom");
    await sleep(650);
    if (!alive()) return;
    this.el.countdown.className = "";
    this.onLaunch(movie);
  }

  _count(text) {
    const c = this.el.countdown;
    c.textContent = text;
    c.className = "";
    void c.offsetWidth;
    c.className = "pop";
  }

  // ---- visuals ---------------------------------------------------------------

  _loop() {
    const tick = () => {
      // ease toward the latest detection so 15–20 fps tracking looks smooth
      const k = 0.25;
      this.view.rot += (this.target.rot - this.view.rot) * k;
      this.view.p += (this.target.p - this.view.p) * k;
      const s = this.el.stage.style;
      s.setProperty("--rot", `${this.state === "launching" ? 0 : this.view.rot}deg`);
      s.setProperty("--p", this.view.p.toFixed(4));
      this.el.ringFill.style.strokeDashoffset = String(1 - this.view.p);
      this._raf = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(this._raf);
    this._raf = requestAnimationFrame(tick);
  }

  _buildParade() {
    const p = this.el.parade;
    p.replaceChildren();
    const movies = this.config.movies;
    if (!movies.length) {
      this.el.helloSub.innerHTML = "No movies yet! <small>(grown-ups: press Ctrl+H)</small>";
      return;
    }
    const lanes = Math.min(3, movies.length);
    // enough copies to fill the screen with drifting posters
    const copies = Math.max(1, Math.ceil(9 / movies.length));
    let i = 0;
    for (let c = 0; c < copies; c++) {
      for (const m of movies) {
        const el = posterEl(m, "parade-item");
        const dur = 26 + ((i * 7) % 13);
        el.style.setProperty("--dur", `${dur}s`);
        el.style.setProperty("--delay", `${-((i * dur) / (movies.length * copies)) * 1.0}s`);
        el.style.setProperty("--lane", String(i % lanes));
        el.style.setProperty("--tilt", `${((i * 37) % 20) - 10}deg`);
        p.append(el);
        i++;
      }
    }
  }

  _toast(html, ms) {
    const t = this.el.toast;
    t.innerHTML = html;
    t.classList.add("show");
    clearTimeout(this._toastTimer);
    if (ms) this._toastTimer = setTimeout(() => this._hideToast(), ms);
  }

  _hideToast() {
    clearTimeout(this._toastTimer);
    this.el.toast.classList.remove("show");
  }
}
