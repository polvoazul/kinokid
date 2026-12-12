// Loads public/sanitize.js the way the worker does (a classic script defining self.Sanitize).
import { readFileSync } from "node:fs";
import vm from "node:vm";

// runInThisContext: a fresh vm context proxies every global lookup and runs ~20x slower.
const holder = {};
vm.runInThisContext(`(function (self) {${readFileSync(new URL("../public/sanitize.js", import.meta.url), "utf8")}\n})`)(holder);
export const Sanitize = holder.Sanitize;
