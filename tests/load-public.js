// Loads classic scripts from public/ the way the worker does (each defines self.<Name>).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";

function load(file, name) {
  // runInThisContext: a fresh vm context proxies every global lookup and runs ~20x slower.
  const holder = {};
  vm.runInThisContext(`(function (self) {${readFileSync(new URL(`../public/${file}`, import.meta.url), "utf8")}\n})`)(holder);
  return holder[name];
}

export const Sanitize = load("sanitize.js", "Sanitize");
export const ArucoDicts = load("aruco-dicts.js", "ArucoDicts");
export const ArucoDetect = load("aruco-detect.js", "ArucoDetect");

// js-aruco2's CV helpers, as the worker has them globally
export const CV = createRequire(import.meta.url)("js-aruco2/src/cv.js").CV;

/** The app's detector (public/aruco-detect.js) as the worker builds it. */
export function appDetector(dictionary = "ARUCO_4X4_50", opts = {}) {
  const req = createRequire(import.meta.url);
  const { AR } = req("js-aruco2");
  return ArucoDetect.create({ AR, CV, ArucoDicts, Sanitize }, { dictionary, ...opts }, (f) => req(`js-aruco2/src/dictionaries/${f}`));
}
