// Loads classic scripts from public/ the way the worker does (each defines self.<Name>).
import { readFileSync } from "node:fs";
import vm from "node:vm";

function load(file, name) {
  // runInThisContext: a fresh vm context proxies every global lookup and runs ~20x slower.
  const holder = {};
  vm.runInThisContext(`(function (self) {${readFileSync(new URL(`../public/${file}`, import.meta.url), "utf8")}\n})`)(holder);
  return holder[name];
}

export const Sanitize = load("sanitize.js", "Sanitize");
export const ArucoDicts = load("aruco-dicts.js", "ArucoDicts");
export const ArucoDetect = load("aruco-detect.js", "ArucoDetect");
