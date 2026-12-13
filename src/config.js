// Loads the resolved config from the Rust side (or a demo config in a plain browser).

import { invoke, convertFileSrc, isTauri } from "@tauri-apps/api/core";

export const inTauri = isTauri();

const DEFAULT_SETTINGS = {
  title: "Kinokid",
  dictionary: "ARUCO_4X4_1000",
  spinTurns: 0.5,
  fullscreen: true,
  resume: true,
  seekSeconds: 10,
  endScreenTimeout: 20,
  countdown: true,
  mirrorCamera: true,
  cleanUpFrames: false,
  endScreenPassword: "pass",
};

const toUrl = (p) => (inTauri ? convertFileSrc(p) : p);
// videos stream through our own movie:// protocol (src-tauri/src/stream.rs), which also fixes hev1-tagged HEVC
const toVideoUrl = (p) => (inTauri ? convertFileSrc(p, "movie") : p);

export async function loadConfig() {
  const raw = inTauri
    ? await invoke("load_config")
    : await (await fetch("demo/config.json", { cache: "no-store" })).json();
  const settings = { ...DEFAULT_SETTINGS, ...(raw.settings || {}) };
  const movies = (raw.movies || []).map((m) => ({
    ...m,
    files: m.files || [],
    posterUrl: m.poster ? toUrl(m.poster) : null,
    fileUrls: (m.files || []).map(toVideoUrl),
  }));
  return { ...raw, settings, movies, warnings: raw.warnings || [] };
}

/** console.log + stdout of the app process (so `tauri dev` shows what the kid did). */
export function log(...parts) {
  const msg = parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(" ");
  console.log(msg);
  if (inTauri) invoke("ui_log", { msg }).catch(() => {});
}

export async function saveCards(html) {
  if (inTauri) return invoke("save_cards", { html });
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  window.open(url, "_blank");
  return "(opened in a new tab)";
}

export async function openConfigFolder() {
  if (inTauri) return invoke("open_config_folder");
}

export async function setFullscreen(on) {
  if (inTauri) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setFullscreen(on);
  } else if (on && !document.fullscreenElement) {
    await document.documentElement.requestFullscreen?.().catch(() => {});
  } else if (!on && document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {});
  }
}

export async function setWindowTitle(title) {
  document.title = title;
  if (!inTauri) return;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setTitle(title);
  } catch {}
}

export async function isFullscreen() {
  if (inTauri) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().isFullscreen();
  }
  return !!document.fullscreenElement;
}

/** Poster path usable from the printable cards page (opened from disk in a browser). */
export function posterFileSrc(movie) {
  if (!movie.poster) return null;
  if (!inTauri) return new URL(movie.poster, location.href).href;
  return "file://" + movie.poster.split("/").map(encodeURIComponent).join("/");
}

// ---- playlist session state (OS temp folder via Rust; localStorage in the browser demo) ----

export async function loadSession(id) {
  try {
    const text = inTauri ? await invoke("load_session", { id }) : localStorage.getItem(`kk:session:${id}`);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export function saveSession(id, state) {
  const text = JSON.stringify(state);
  if (inTauri) return invoke("save_session", { id, state: text }).catch(() => {});
  try { localStorage.setItem(`kk:session:${id}`, text); } catch {}
}

export function clearSession(id) {
  if (inTauri) return invoke("clear_session", { id }).catch(() => {});
  try { localStorage.removeItem(`kk:session:${id}`); } catch {}
}
