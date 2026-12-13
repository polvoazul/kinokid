// Full-screen <video> player with kid-sized on-screen feedback.
//
// Keys: Space pause/play · ↑/↓ volume · ←/→ seek (Shift = ×6) · M mute · Esc twice = stop
//
// Playlist sessions (see session.js) play as ONE timeline: the progress bar, seek and
// rewind span all episodes, so you can seek past an episode boundary and back.

import { sfx } from "./sound.js";
import { confettiRain } from "./fx.js";
import { itemAt, breakBefore } from "./session.js";
import { draw as drawBathroom } from "./bathroom.js";
import { playBathroomMusic } from "./bathroomMusic.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const LAST_EPISODE_BREAK_MS = 6000;

const $ = (sel, root) => root.querySelector(sel);
const store = {
  get: (k, d = null) => { try { const v = localStorage.getItem("kk:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem("kk:" + k, JSON.stringify(v)); } catch {} },
  del: (k) => { try { localStorage.removeItem("kk:" + k); } catch {} },
};

const BATHROOM_FADE_MS = 3000; // keep in step with #bathroom's transition in styles.css
const BATHROOM_REWIND = 10; // movies continue this many seconds before the break

function fmt(t) {
  if (!isFinite(t)) return "0:00";
  t = Math.max(0, Math.floor(t));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return (h ? h + ":" : "") + mm + ":" + String(s).padStart(2, "0");
}

function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Player {
  constructor(root, { onStop, onFinished, onEvent, onSession }) {
    this.root = root;
    this.onSession = onSession || (() => {});
    this.onEvent = onEvent || (() => {});
    this.onStop = onStop;
    this.onFinished = onFinished;
    this.video = $("video", root);
    this.osd = {
      title: $("#osd-title", root),
      center: $("#osd-center", root),
      volume: $("#osd-volume", root),
      volIcon: $("#osd-volume .vol-icon", root),
      volBars: $("#osd-volume .vol-bars", root),
      progress: $("#osd-progress", root),
      fill: $("#osd-progress .fill", root),
      time: $("#osd-progress .time", root),
      dots: $("#osd-progress .playlist-dots", root),
      ticks: $("#osd-progress .ticks", root),
      lastEp: $("#last-ep", root),
    };
    this.bathroom = $("#bathroom", root);
    for (let i = 0; i < 10; i++) this.osd.volBars.append(document.createElement("i"));
    this.settings = {};
    this.movie = null;
    this.items = []; // [{path, url}]
    this.index = 0;
    this.active = false;
    this.escArmed = 0;
    this.lastSave = 0;
    this.errors = 0;
    this.session = null; // {items, total} when playing a playlist session
    this.startAt = 0; // seconds into the item to start at, applied on loadedmetadata
    this.inBreak = false;

    const v = this.video;
    v.volume = store.get("vol", 0.8);
    v.addEventListener("ended", () => this._ended());
    v.addEventListener("error", () => this._error());
    v.addEventListener("timeupdate", () => this._time());
    v.addEventListener("loadedmetadata", () => this._resumePosition());
    v.addEventListener("playing", () => {
      this.errors = 0;
      this.onEvent("playing", `${this.index + 1}/${this.items.length}`, this.items[this.index]?.path);
    });
  }

  setSettings(s) {
    this.settings = s;
  }

  /** `session`: {items:[{path,url,duration,offset}], total, position, resumed} for playlists. */
  play(movie, session = null) {
    this.movie = movie;
    this.session = session;
    if (session) {
      this.items = session.items;
      this.index = itemAt(session.items, session.position);
      this.breakIdx = breakBefore(session.items, movie.bathroomBreak?.at);
      this.active = true;
      this.errors = 0;
      this.root.classList.add("active");
      this._renderDots();
      this._load(session.position - session.items[this.index].offset);
      if (session.resumed && session.position > 15) this._center('⏩<div class="small">Continuing where you stopped</div>', 2200);
      return;
    }
    const items = movie.files.map((path, i) => ({ path, url: movie.fileUrls[i] }));
    this.items = movie.shuffle ? shuffled(items) : items;
    this.index = 0;
    if (this.settings.resume && !movie.shuffle) {
      const saved = store.get(`idx:${movie.id}`, 0);
      if (saved > 0 && saved < this.items.length) this.index = saved;
    }
    this.active = true;
    this.errors = 0;
    this.root.classList.add("active");
    this._renderDots();
    this._load();
  }

  stop() {
    if (!this.active) return;
    this._savePosition(true);
    this._teardown();
    this.onStop && this.onStop(this.movie);
  }

  /** @returns {boolean} handled */
  handleKey(e) {
    if (!this.active) return false;
    if (this.inBreak === "ready" && [" ", "k", "MediaPlayPause", "Enter"].includes(e.key)) {
      this._endBathroom();
      return true;
    }
    if (this.inBreak && !["Escape", "Backspace", "MediaStop"].includes(e.key)) return true;
    const v = this.video;
    const seekBy = (this.settings.seekSeconds || 10) * (e.shiftKey ? 6 : 1);
    switch (e.key) {
      case " ":
      case "k":
      case "MediaPlayPause":
        if (v.paused) { v.play().catch(() => {}); this._center("▶️", 700); this.root.classList.remove("show-progress"); }
        else { v.pause(); this._center('⏸️<div class="small">Paused</div>', 0); this._progress(0); }
        return true;
      case "ArrowUp":
        this._volume(+0.1);
        return true;
      case "ArrowDown":
        this._volume(-0.1);
        return true;
      case "m":
        v.muted = !v.muted;
        this._volume(0);
        return true;
      case "ArrowRight":
        this._seek(seekBy);
        return true;
      case "ArrowLeft":
        this._seek(-seekBy);
        return true;
      case "Escape":
      case "Backspace":
      case "MediaStop":
        if (Date.now() - this.escArmed < 2500) { this.escArmed = 0; this.stop(); }
        else { this.escArmed = Date.now(); this._center('⏹️<div class="small">Press again to stop</div>', 2500); }
        return true;
    }
    return false;
  }

  // ---- internals -------------------------------------------------------------

  _load(startAt = 0) {
    const item = this.items[this.index];
    const v = this.video;
    this.startAt = startAt;
    this.loading = true; // until loadedmetadata: currentTime is meaningless, startAt is the truth
    v.src = item.url;
    v.load();
    v.play().catch(() => {});
    const multi = this.items.length > 1;
    const file = esc(item.path.split(/[\\/]/).pop());
    this._title(multi ? `${esc(this.movie.title)} <span>${this.index + 1}/${this.items.length}</span><div class="file">${file}</div>` : esc(this.movie.title));
    this._renderDots();
    if (this.settings.resume && !this.movie.shuffle && !this.session) store.set(`idx:${this.movie.id}`, this.index);
  }

  /** Global position in the session timeline (seconds). */
  _global() {
    const it = this.items[this.index];
    return (it ? it.offset : 0) + (this.loading ? this.startAt : this.video.currentTime || 0);
  }

  /** Go to global time t: same episode = plain seek, otherwise load that episode there. */
  _seekGlobal(t) {
    const s = this.session;
    t = Math.min(Math.max(0, t), Math.max(0, s.total - 0.5));
    const i = itemAt(s.items, t);
    if (i === this.index && this.loading) this.startAt = t - s.items[i].offset; // held key while loading
    else if (i === this.index) this.video.currentTime = t - s.items[i].offset;
    else {
      this.index = i;
      this._load(t - s.items[i].offset);
    }
  }

  /**
   * Bathroom break (`bathroom_break` in the config): fades to the toilet over 3 s, whose tank
   * fills for the configured length, flushes, then waits for Space. Playlists: between two
   * episodes; movies: at the mark, and they continue 10 s back. The caller records it as shown.
   */
  _bathroomBreak(then) {
    const fillMs = (this.movie.bathroomBreak?.length || 90) * 1000;
    const c = this.bathroom, v = this.video;
    const vol0 = v.volume, playing = !v.paused && !v.ended;
    this.inBreak = "fading";
    this._afterBathroom = then;
    this._restoreVolume = vol0;
    this.root.classList.remove("show-progress");
    c.classList.add("show"); // CSS fades it in over BATHROOM_FADE_MS
    this.onEvent("bathroom break", `${fillMs / 1000}s`);
    const start = performance.now();
    const frame = (now) => {
      if (!this.inBreak) return;
      const e = now - start;
      if (this.inBreak === "fading") {
        // the movie keeps going underneath, its sound fading out with it
        if (playing) v.volume = vol0 * Math.max(0, 1 - e / BATHROOM_FADE_MS);
        if (e >= BATHROOM_FADE_MS) {
          v.pause();
          v.volume = vol0;
          this.inBreak = "filling";
          this._bathroomMusic = playBathroomMusic(fillMs / 1000);
        }
      }
      const dpr = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
      if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
      const g = c.getContext("2d");
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const phase = drawBathroom(g, W, H, Math.max(0, e - BATHROOM_FADE_MS), fillMs, now / 1000);
      if (this.inBreak !== "fading") {
        if (phase === "flushing" && this.inBreak === "filling") { this._bathroomMusic?.stop(); sfx.flush(); }
        if (phase === "ready" && this.inBreak !== "ready") sfx.ready();
        this.inBreak = phase;
      }
      this._bathroomRaf = requestAnimationFrame(frame);
    };
    this._bathroomRaf = requestAnimationFrame(frame);
  }

  /** Space after the flush: back to the movies. */
  _endBathroom() {
    cancelAnimationFrame(this._bathroomRaf);
    this._bathroomMusic?.stop();
    this.inBreak = false;
    this.bathroom.classList.remove("show");
    this.onEvent("bathroom break over");
    const then = this._afterBathroom;
    this._afterBathroom = null;
    if (this.active && then) then();
    this._savePosition(true);
  }

  /** Movies: crossing the `bathroom_break` mark while playing (not by seeking) starts the break. */
  _checkMovieBreak() {
    const v = this.video, bb = this.movie?.bathroomBreak, t = v.currentTime;
    const prev = this._lastT ?? t;
    this._lastT = t;
    if (this.session || !bb || this.inBreak || v.paused) return;
    if (!(prev < bb.at && t >= bb.at && t - prev < 2)) return;
    const key = `brk:${this.movie.id}`;
    if (store.get(key, false)) return; // already had it this time through the movie
    store.set(key, true); // burned as soon as it starts
    this._bathroomBreak(() => {
      v.currentTime = Math.max(0, v.currentTime - BATHROOM_REWIND);
      v.play().catch(() => {});
    });
  }

  /** Fun 6 s card before the last episode of a session, then play it. */
  _lastEpisodeBreak(then) {
    // once per session: rewinding and coming back to the last episode just plays it
    if (this.session.lastEpShown) return then();
    this.session.lastEpShown = true;
    this._savePosition(true);
    const el = this.osd.lastEp;
    this.inBreak = true;
    this.video.pause();
    el.classList.add("show");
    sfx.fanfare();
    confettiRain(120);
    this.onEvent("last episode");
    clearTimeout(this._breakT);
    this._breakT = setTimeout(() => {
      this.inBreak = false;
      el.classList.remove("show");
      if (this.active) then();
    }, LAST_EPISODE_BREAK_MS);
  }

  _resumePosition() {
    this.loading = false;
    if (this.session) {
      if (this.startAt > 0) this.video.currentTime = this.startAt;
      this.startAt = 0;
      return;
    }
    this._lastT = undefined;
    const item = this.items[this.index];
    const pos = this.settings.resume ? store.get(`pos:${item.path}`, 0) : 0;
    const d = this.video.duration;
    if (pos > 15 && (!isFinite(d) || pos < d - 30)) {
      this.video.currentTime = pos;
      this._center('⏩<div class="small">Continuing where you stopped</div>', 2200);
    } else if (this.index === 0) {
      store.del(`brk:${this.movie.id}`); // watching from the start: the break is back
    }
  }

  _savePosition(force = false) {
    if (!this.active) return;
    if (this.session) {
      const now = Date.now();
      if (!force && now - this.lastSave < 4000) return;
      this.lastSave = now;
      this.onSession({ index: this.index, position: this._global(), lastEpShown: !!this.session.lastEpShown, breaksShown: this.session.breaksShown || [] });
      return;
    }
    if (!this.settings.resume) return;
    const now = Date.now();
    if (!force && now - this.lastSave < 4000) return;
    this.lastSave = now;
    const item = this.items[this.index];
    if (item) store.set(`pos:${item.path}`, this.video.currentTime || 0);
  }

  _time() {
    this._checkMovieBreak();
    this._savePosition();
    if (this.root.classList.contains("show-progress")) this._updateProgress();
  }

  _ended() {
    const item = this.items[this.index];
    if (this.session) {
      const next = this.index + 1;
      if (next >= this.items.length) return this._finished();
      const go = () => { this.index = next; this._load(); };
      const lastEp = () => (next === this.items.length - 1 ? this._lastEpisodeBreak(go) : go());
      if (next === this.breakIdx && !(this.session.breaksShown || []).includes(next)) {
        // once per session, per break: recorded (and saved) as soon as it starts, so quitting
        // in the middle or rewinding past it never brings it back
        this.session.breaksShown = [...(this.session.breaksShown || []), next];
        this._savePosition(true);
        this._bathroomBreak(lastEp);
      }
      else lastEp();
      return;
    }
    if (item) store.del(`pos:${item.path}`);
    if (this.index + 1 < this.items.length) {
      this.index++;
      this._load();
    } else {
      this._finished();
    }
  }

  _finished() {
    const movie = this.movie;
    store.del(`idx:${movie.id}`);
    store.del(`brk:${movie.id}`);
    this._teardown();
    this.onFinished && this.onFinished(movie);
  }

  _error() {
    if (!this.active || !this.video.getAttribute("src")) return;
    const item = this.items[this.index];
    this.onEvent("can't play", item && item.path, `code ${this.video.error && this.video.error.code}`, this.video.error && this.video.error.message);
    this.errors++;
    this._center(`😕<div class="small">Oops, can't play this one</div><div class="tiny">${item ? item.path : ""}</div>`, 3500);
    setTimeout(() => {
      if (!this.active) return;
      if (this.errors >= this.items.length || this.index + 1 >= this.items.length) this.stop();
      else { this.index++; this._load(); }
    }, 3500);
  }

  _seek(delta) {
    const v = this.video;
    if (this.session) this._seekGlobal(this._global() + delta);
    else {
      if (!isFinite(v.duration)) return;
      v.currentTime = Math.min(Math.max(0, v.currentTime + delta), Math.max(0, v.duration - 0.5));
    }
    const secs = Math.abs(delta);
    this._center(`${delta > 0 ? "⏩" : "⏪"}<div class="small">${secs >= 60 ? secs / 60 + " min" : secs + " s"}</div>`, 900);
    this._progress(1800);
  }

  _volume(delta) {
    const v = this.video;
    if (delta) {
      v.muted = false;
      v.volume = Math.round(Math.min(1, Math.max(0, v.volume + delta)) * 10) / 10;
      store.set("vol", v.volume);
      sfx.blip(delta > 0);
    }
    const level = v.muted ? 0 : Math.round(v.volume * 10);
    this.osd.volIcon.textContent = level === 0 ? "🔇" : level < 4 ? "🔈" : level < 8 ? "🔉" : "🔊";
    [...this.osd.volBars.children].forEach((b, i) => b.classList.toggle("on", i < level));
    this._flash(this.osd.volume, 1500);
  }

  _title(html) {
    this.osd.title.innerHTML = html;
    this._flash(this.osd.title, 3500);
  }

  _center(html, ms) {
    const c = this.osd.center;
    c.innerHTML = html;
    this._flash(c, ms);
  }

  /** ms = 0 keeps it visible (until another flash replaces the timer). */
  _flash(el, ms) {
    el.classList.remove("show");
    void el.offsetWidth;
    el.classList.add("show");
    clearTimeout(el._t);
    if (ms) el._t = setTimeout(() => el.classList.remove("show"), ms);
  }

  _progress(ms) {
    this.root.classList.add("show-progress");
    this._updateProgress();
    clearTimeout(this._progT);
    if (ms) this._progT = setTimeout(() => !this.video.paused && this.root.classList.remove("show-progress"), ms);
  }

  _updateProgress() {
    const v = this.video;
    if (this.session) {
      const g = this._global(), total = this.session.total;
      this.osd.fill.style.width = `${((g / total) * 100).toFixed(2)}%`;
      this.osd.time.textContent = `${fmt(g)} / ${fmt(total)}`;
      return;
    }
    const p = isFinite(v.duration) && v.duration ? v.currentTime / v.duration : 0;
    this.osd.fill.style.width = `${(p * 100).toFixed(2)}%`;
    this.osd.time.textContent = `${fmt(v.currentTime)} / ${fmt(v.duration)}`;
  }

  _renderDots() {
    const d = this.osd.dots;
    d.replaceChildren();
    // sessions: episode boundaries as ticks on the one long bar
    this.osd.ticks.replaceChildren(
      ...(this.session ? this.items.slice(1) : []).map((it) => {
        const t = document.createElement("i");
        t.style.left = `${(it.offset / this.session.total) * 100}%`;
        return t;
      }),
    );
    if (this.items.length < 2 || this.items.length > 40) return;
    this.items.forEach((_, i) => {
      const dot = document.createElement("i");
      if (i < this.index) dot.className = "done";
      if (i === this.index) dot.className = "now";
      d.append(dot);
    });
  }

  _teardown() {
    this.active = false;
    if (this.inBreak === "fading" && this._restoreVolume != null) this.video.volume = this._restoreVolume;
    this.inBreak = false;
    clearTimeout(this._breakT);
    cancelAnimationFrame(this._bathroomRaf);
    this._bathroomMusic?.stop();
    this._afterBathroom = null;
    this.bathroom.classList.remove("show");
    this.osd.lastEp.classList.remove("show");
    const v = this.video;
    v.pause();
    v.removeAttribute("src");
    v.load();
    this.root.classList.remove("active", "show-progress");
    for (const el of Object.values(this.osd)) el.classList && el.classList.remove("show");
  }
}
