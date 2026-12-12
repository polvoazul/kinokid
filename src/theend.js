// "The End!" celebration after the last item of a movie/playlist finishes.

import { posterEl } from "./posters.js";
import { startEndMusic, stopEndMusic, bang } from "./music.js";
import { confettiRain, firework, clearFx } from "./fx.js";

const FRIENDS = ["🦄", "🐻", "🚀", "🐶", "🦖", "🐱", "🌈", "🐸", "🦁", "🐙"];

export class TheEnd {
  constructor(root, { onDone }) {
    this.root = root;
    this.onDone = onDone;
    this.title = root.querySelector(".the-end");
    this.poster = root.querySelector(".end-poster");
    this.msg = root.querySelector(".end-msg");
    this.friends = root.querySelector(".end-friends");
    this.hint = root.querySelector(".end-hint");
    this.active = false;
    this.title.replaceChildren(
      ...[..."The End!"].map((ch, i) => {
        const s = document.createElement("span");
        s.textContent = ch === " " ? " " : ch;
        s.style.setProperty("--i", String(i));
        return s;
      }),
    );
  }

  /** `volume` 0..1: the movie volume, so the music is as loud as what came before. */
  show(movie, seconds, volume = 0.8) {
    this.active = true;
    this.poster.replaceChildren(posterEl(movie));
    this.msg.innerHTML = `You watched <b></b>! ⭐`;
    this.msg.querySelector("b").textContent = movie.title;
    this.friends.replaceChildren(
      ...FRIENDS.map((f, i) => {
        const s = document.createElement("span");
        s.textContent = f;
        s.style.setProperty("--x", `${(i + 0.5) * (100 / FRIENDS.length)}%`);
        s.style.setProperty("--d", `${(i % 5) * 0.35}s`);
        return s;
      }),
    );
    this.hint.textContent = "";
    this.root.classList.add("active");
    startEndMusic(volume);
    confettiRain(160);
    let n = 0;
    this._fw = setInterval(() => {
      firework(() => bang());
      if (++n % 6 === 0) confettiRain(40);
    }, 750);
    clearTimeout(this._done);
    if (seconds > 0) this._done = setTimeout(() => this.finish(), seconds * 1000);
  }

  finish() {
    if (!this.active) return;
    this.hide();
    this.onDone && this.onDone();
  }

  hide() {
    this.active = false;
    clearInterval(this._fw);
    clearTimeout(this._done);
    stopEndMusic();
    clearFx();
    this.root.classList.remove("active");
  }
}
