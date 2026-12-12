// Copies js-aruco2 (classic scripts that rely on `this`/importScripts) into public/
// so the detector Web Worker can importScripts() them in dev and in the bundled app.
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "js-aruco2");
const dst = join(root, "public", "vendor", "js-aruco2");
mkdirSync(join(dst, "dictionaries"), { recursive: true });
for (const f of ["cv.js", "aruco.js"]) cpSync(join(src, "src", f), join(dst, f));
cpSync(join(src, "src", "dictionaries"), join(dst, "dictionaries"), { recursive: true });
cpSync(join(src, "LICENSE.txt"), join(dst, "LICENSE.txt"));
console.log("vendored js-aruco2 ->", dst);
