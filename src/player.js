// Full-screen <video> player with kid-sized on-screen feedback.
//
// Keys: Space pause/play · ↑/↓ volume · ←/→ seek (Shift = ×6) · Esc twice = stop
//       N / PageDown next · P / PageUp previous · M mute

import { sfx } from "./sound.js";

const $ = (sel, root) => root.querySelector(sel);
const store = {
  get: (k, d = null) => { try { const v = localStorage.getItem("mc:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem("mc:" + k, JSON.stringify(v)); } catch {} },
  del: (k) => { try { localStorage.removeItem("mc:" + k); } catch {} },
};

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
  constructor(root, { onStop, onFinished, onEvent }) {
    this.root = root;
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
    };
    for (let i = 0; i < 10; i++) this.osd.volBars.append(document.createElement("i"));
    this.settings = {};
    this.movie = null;
    this.items = []; // [{path, url}]
    this.index = 0;
    this.active = false;
    this.escArmed = 0;
    this.lastSave = 0;
    this.errors = 0;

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

  play(movie) {
    this.movie = movie;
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
      case "n":
      case "PageDown":
      case "MediaTrackNext":
        this._jump(+1);
        return true;
      case "p":
      case "PageUp":
      case "MediaTrackPrevious":
        this._jump(-1);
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

  _load() {
    const item = this.items[this.index];
    const v = this.video;
    v.src = item.url;
    v.load();
    v.play().catch(() => {});
    const multi = this.items.length > 1;
    this._title(multi ? `${this.movie.title} <span>${this.index + 1}/${this.items.length}</span>` : this.movie.title);
    this._renderDots();
    if (this.settings.resume && !this.movie.shuffle) store.set(`idx:${this.movie.id}`, this.index);
  }

  _resumePosition() {
    if (!this.settings.resume) return;
    const item = this.items[this.index];
    const pos = store.get(`pos:${item.path}`, 0);
    const d = this.video.duration;
    if (pos > 15 && (!isFinite(d) || pos < d - 30)) {
      this.video.currentTime = pos;
      this._center('⏩<div class="small">Continuing where you stopped</div>', 2200);
    }
  }

  _savePosition(force = false) {
    if (!this.active || !this.settings.resume) return;
    const now = Date.now();
    if (!force && now - this.lastSave < 4000) return;
    this.lastSave = now;
    const item = this.items[this.index];
    if (item) store.set(`pos:${item.path}`, this.video.currentTime || 0);
  }

  _time() {
    this._savePosition();
    if (this.root.classList.contains("show-progress")) this._updateProgress();
  }

  _ended() {
    const item = this.items[this.index];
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

  _jump(delta) {
    const n = this.index + delta;
    if (n < 0 || n >= this.items.length) { sfx.blip(false); return; }
    this._savePosition(true);
    this.index = n;
    this._load();
  }

  _seek(delta) {
    const v = this.video;
    if (!isFinite(v.duration)) return;
    v.currentTime = Math.min(Math.max(0, v.currentTime + delta), Math.max(0, v.duration - 0.5));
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
    const p = isFinite(v.duration) && v.duration ? v.currentTime / v.duration : 0;
    this.osd.fill.style.width = `${(p * 100).toFixed(2)}%`;
    this.osd.time.textContent = `${fmt(v.currentTime)} / ${fmt(v.duration)}`;
  }

  _renderDots() {
    const d = this.osd.dots;
    d.replaceChildren();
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
    const v = this.video;
    v.pause();
    v.removeAttribute("src");
    v.load();
    this.root.classList.remove("active", "show-progress");
    for (const el of Object.values(this.osd)) el.classList && el.classList.remove("show");
  }
}
