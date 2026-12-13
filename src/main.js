import "./styles.css";
import { loadConfig, log, loadSession, saveSession, clearSession, saveCards, openConfigFolder, setFullscreen, isFullscreen, setWindowTitle, posterFileSrc, inTauri } from "./config.js";
import { Detector } from "./detector.js";
import { CardTracker } from "./tracker.js";
import { Selector } from "./selector.js";
import { Player } from "./player.js";
import { TheEnd } from "./theend.js";
import { cardsHtml } from "./cards.js";
import { initFx } from "./fx.js";
import { unlockAudio } from "./sound.js";
import { movieColor } from "./posters.js";
import { sessionFor, today } from "./session.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let config = null;
let detector = null;
let tracker = new CardTracker();
let mode = "boot"; // boot | selector | player | end
let simulating = false;
let demoOnly = false; // KINOKID_SIM / ?sim=: never touch the real camera
let simulatedOnce = false;
let demoIndex = 0;

const selector = new Selector($("#selector"), { onLaunch: startMovie });
const player = new Player($("#player"), {
  onStop: (m) => { log("stopped", m.title); goSelector(); },
  onFinished: (m) => {
    log("finished", m.title);
    if (m.session) clearSession(m.id);
    showEnd(m);
  },
  onEvent: (...a) => log(...a),
  onSession: (s) => savePlaying(s),
});
const theEnd = new TheEnd($("#theend"), { onDone: () => goSelector() });

// ---- flow --------------------------------------------------------------------

async function boot() {
  initFx($("#fx"));
  try {
    config = await loadConfig();
  } catch (e) {
    return fatal(`Couldn't load the config: ${e}`);
  }
  applyConfig();
  log(`config loaded: ${config.movies.length} movies, ${config.warnings.length} warnings`);
  log(`origin ${location.origin} secure=${window.isSecureContext} camera-api=${!!navigator.mediaDevices}`);
  if (config.settings.fullscreen) setFullscreen(true).catch(() => {});
  await initDetector();
  const sim = new URLSearchParams(location.search).get("sim") || config.debugSim;
  demoOnly = simulating = !!sim;
  await goSelector();
  if (!sim && (config.warnings.length || !config.movies.length)) openPanel();

  if (!(await unlockAudio())) $("#start").classList.add("show");
}

function applyConfig() {
  const title = config.settings.title || "Kinokid";
  $("#hello h1").textContent = `🎬 ${title}`;
  setWindowTitle(title);
  selector.setConfig(config);
  player.setSettings(config.settings);
  tracker = new CardTracker();
  renderPanel();
}

async function initDetector() {
  detector?.stop();
  detector?.worker?.terminate();
  detector = new Detector({
    dictionary: config.settings.dictionary,
    cleanUp: config.settings.cleanUpFrames,
    onMarkers,
    onError: (e) => console.error(e),
  });
  try {
    await detector.init();
  } catch (e) {
    selector.cameraProblem(`Card reader failed: ${esc(e.message || e)}`);
  }
}

function onMarkers(markers, w, h) {
  if (mode !== "selector") return;
  selector.drawMarkers(markers, w, h);
  for (const evt of tracker.update(markers, performance.now())) {
    if (evt.type !== "spin") log(`card ${evt.type} #${evt.id}`);
    selector.handle(evt);
  }
}

async function startCamera() {
  try {
    const stream = await detector.startCamera();
    selector.setStream(stream);
    selector.cameraOk();
    log("camera ok", stream.getVideoTracks()[0]?.label || "");
  } catch (e) {
    log("camera failed", String(e && e.name), String(e && e.message));
    selector.setStream(null);
    const why = e && e.name === "NotAllowedError" ? "Camera permission was denied." : `Can't open the camera (${esc(e.name || e)}).`;
    selector.cameraProblem(`${why} <small>Grown-ups: Ctrl+H for help · type a card number + Enter</small>`);
  }
}

async function goSelector() {
  mode = "selector";
  theEnd.hide();
  tracker.reset();
  selector.show();
  if (demoOnly) {
    // test/demo mode: fake the card spin once per launch, then just sit on the selector
    if (!simulatedOnce) simulate(config.debugSim || Number(new URLSearchParams(location.search).get("sim")));
    simulatedOnce = true;
  } else if (!simulating) await startCamera();
}

// the playlist session being played, persisted so a relaunch the same day resumes it
let playing = null; // {date, id, seed, paths, position}
function savePlaying({ position, lastEpShown, breaksShown }) {
  if (!playing) return;
  Object.assign(playing, { position, lastEpShown, breaksShown });
  saveSession(playing.id, playing);
}

async function startMovie(movie) {
  log("launch", movie.title, `${movie.fileUrls.length} file(s)`);
  mode = "player";
  simulating = false;
  detector.stop();
  selector.setStream(null);
  selector.hide();
  if (!movie.fileUrls.length) {
    return goSelector().then(() => selector.say(`😕 Nothing to play for “${esc(movie.title)}” yet`, 4000));
  }
  playing = null;
  if (!movie.session) return player.play(movie);
  const saved = await loadSession(movie.id);
  const s = sessionFor(movie, saved);
  s.lastEpShown = s.resumed && !!saved.lastEpShown;
  s.breaksShown = s.resumed && Array.isArray(saved.breaksShown) ? saved.breaksShown : [];
  for (const it of s.items) it.url = movie.fileUrls[movie.files.indexOf(it.path)];
  playing = { date: today(), id: movie.id, seed: s.seed, paths: s.items.map((it) => it.path), position: s.position, lastEpShown: s.lastEpShown, breaksShown: s.breaksShown };
  saveSession(movie.id, playing);
  log("session", movie.title, `${s.items.length} episodes, ${Math.round(s.total / 60)} min`, s.resumed ? `resumed at ${Math.round(s.position)}s` : "new");
  player.play(movie, s);
}

function showEnd(movie) {
  mode = "end";
  endTyped = "";
  theEnd.show(movie, config.settings.endScreenTimeout, player.video.muted ? 0 : player.video.volume);
}

/** Pretend a card is held up and spun (no camera or printed card needed). */
async function simulate(id) {
  if (mode !== "selector") return;
  simulating = true;
  tracker.reset();
  log("simulating card", id);
  try {
    await detector.startSim(id);
    selector.setStream(detector.stream);
    selector.cameraOk();
  } catch (e) {
    simulating = false;
    console.error(e);
  }
}

async function reload() {
  const oldDict = config && config.settings.dictionary;
  try {
    config = await loadConfig();
  } catch (e) {
    return fatal(`Couldn't load the config: ${e}`);
  }
  applyConfig();
  if (config.settings.dictionary !== oldDict) await initDetector();
  if (mode === "selector") await goSelector();
  openPanel();
}

async function printCards() {
  try {
    const svgs = await detector.svgs(config.movies.map((m) => m.id));
    const html = cardsHtml(config.movies, svgs, {
      posterSrc: posterFileSrc,
      colorOf: movieColor,
      dictionary: config.settings.dictionary,
    });
    const where = await saveCards(html);
    panelNote(`Cards page written to ${esc(where)} and opened in your browser.`);
  } catch (e) {
    panelNote(`Couldn't make the cards: ${esc(e)}`);
  }
}

function fatal(msg) {
  const f = $("#fatal");
  f.innerHTML = `<h2>😕 Oops</h2><p>${esc(msg)}</p><p><small>Fix it and press Ctrl+R.</small></p>`;
  f.classList.add("show");
  document.body.classList.add("show-cursor");
}

// ---- parent panel ------------------------------------------------------------

function renderPanel() {
  const rows = config.movies
    .map(
      (m) => `<tr class="${m.files.length ? "" : "bad"}"><td>#${m.id}</td><td>${esc(m.emoji || "")} ${esc(m.title)}</td>
        <td>${m.files.length} file${m.files.length === 1 ? "" : "s"}</td><td>${m.poster ? "🖼️" : "—"}</td></tr>`,
    )
    .join("");
  const warn = config.warnings.map((w) => `<li>${esc(w)}</li>`).join("");
  $("#panel .body").innerHTML = `
    <p class="path">Config: <code>${esc(config.configPath || "(demo)")}</code><br>Movies: <code>${esc(config.moviesDir || "")}</code></p>
    ${warn ? `<ul class="warnings">${warn}</ul>` : ""}
    <table><thead><tr><th>Card</th><th>Movie</th><th>Plays</th><th>Poster</th></tr></thead><tbody>${rows || '<tr><td colspan="4">No movies configured.</td></tr>'}</tbody></table>
    <div class="actions">
      <button data-act="reload">🔄 Reload config <kbd>Ctrl+R</kbd></button>
      <button data-act="cards">🖨️ Print cards <kbd>Ctrl+P</kbd></button>
      ${inTauri ? '<button data-act="folder">📂 Open folder <kbd>Ctrl+O</kbd></button>' : ""}
      <button data-act="demo">🪄 Demo spin <kbd>Ctrl+D</kbd></button>
      <button data-act="fullscreen">🖥️ Fullscreen <kbd>Ctrl+F</kbd></button>
      <button data-act="close">✖ Close <kbd>Esc</kbd></button>
    </div>
    <p class="note"></p>
    <details><summary>Keys</summary>
      <p><b>Picking:</b> show a card, spin it once · or type the card number + Enter</p>
      <p><b>Movie:</b> Space pause · ↑/↓ volume · ←/→ seek (Shift = 1 min) · M mute · Esc twice = stop</p>
    </details>`;
}

function panelNote(html) {
  const n = $("#panel .note");
  if (n) n.innerHTML = html;
}

function openPanel() {
  $("#panel").classList.add("show");
  document.body.classList.add("show-cursor");
}

function closePanel() {
  $("#panel").classList.remove("show");
  document.body.classList.remove("show-cursor");
}

const panelOpen = () => $("#panel").classList.contains("show");

function demo() {
  closePanel();
  if (!config.movies.length) return;
  const m = config.movies[demoIndex++ % config.movies.length];
  if (mode !== "selector") return;
  simulate(m.id);
}

async function toggleFullscreen() {
  setFullscreen(!(await isFullscreen())).catch(() => {});
}

$("#panel").addEventListener("click", (e) => {
  const act = e.target.closest("button")?.dataset.act;
  ({ reload, cards: printCards, folder: openConfigFolder, demo, fullscreen: toggleFullscreen, close: closePanel })[act]?.();
});

// ---- keyboard ----------------------------------------------------------------

// The end screen only leaves on its timeout or when a grown-up types the password
// (settings.end_screen_password). Silent on purpose: no feedback for right or wrong keys.
let endTyped = "";
function endScreenKey(e) {
  const pass = String(config.settings.endScreenPassword || "").toLowerCase();
  if (!pass || e.key.length !== 1) return;
  endTyped = (endTyped + e.key.toLowerCase()).slice(-pass.length);
  if (endTyped === pass) theEnd.finish();
}

addEventListener("keydown", (e) => {
  const start = $("#start");
  if (start.classList.contains("show")) {
    start.classList.remove("show");
    unlockAudio();
    e.preventDefault();
    return;
  }

  // grown-up shortcuts: Ctrl (not Cmd, so macOS Cmd+H/Cmd+Q keep their meaning)
  if (e.ctrlKey && !e.metaKey && !e.altKey) {
    const k = e.key.toLowerCase();
    const act = { h: () => (panelOpen() ? closePanel() : openPanel()), r: reload, p: printCards, o: openConfigFolder, d: demo, f: toggleFullscreen }[k];
    if (act) {
      e.preventDefault();
      if (config || k === "r") act();
      return;
    }
  }
  if (e.key === "F11") {
    e.preventDefault();
    toggleFullscreen();
    return;
  }
  if (!config) return;

  if (panelOpen()) {
    if (e.key === "Escape") closePanel();
    return;
  }

  if (mode === "player") {
    if (player.handleKey(e)) e.preventDefault();
  } else if (mode === "end") {
    e.preventDefault();
    endScreenKey(e);
  } else if (mode === "selector") {
    if (/^[0-9]$/.test(e.key)) selector.typeDigit(e.key);
    else if (e.key === "Enter") selector.enter();
    else if (e.key === "Escape") selector.cancel();
  }
});

addEventListener("pointerdown", () => {
  const start = $("#start");
  if (start.classList.contains("show")) {
    start.classList.remove("show");
    unlockAudio();
  }
});

// no browser context menu / text selection in the kid UI
addEventListener("contextmenu", (e) => { if (!panelOpen()) e.preventDefault(); });

boot();
