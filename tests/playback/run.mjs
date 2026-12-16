#!/usr/bin/env node
// Plays tests/playback/clips in a built app and compares with expected.json.
//   node tests/playback/run.mjs <app binary> [--only <text>]
// Uses the real webview, so it opens a window (in Docker/CI: under xvfb).

import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
const only = opt("--only");
const platform = { darwin: "macos", win32: "windows" }[process.platform] || "linux";
const app = args[0] && resolve(args[0]);
if (!app || !existsSync(app)) {
  console.error("usage: node tests/playback/run.mjs <app binary> [--only <text>]");
  process.exit(2);
}

const expected = JSON.parse(readFileSync(join(here, "expected.json"), "utf8"));
const clips = readdirSync(join(here, "clips")).filter((f) => !f.startsWith(".")).map((f) => [f, join(here, "clips", f)]);
clips.push(["big-sample.mp4", join(here, "../../samples/felix-goes-a-hunting-1923.mp4")]); // 7 MB: more than one chunk

// a folder name that breaks sloppy URL handling
const work = mkdtempSync(join(tmpdir(), "kinokid-playback-"));
const movies = join(work, "Vídeos #1 100% [kid's]");
mkdirSync(movies);
// Apple only decodes AV1 in hardware (M3 or newer), which GitHub's Macs don't have: the clip
// loads, then fails with "Media failed to decode". It plays on a newer Mac, so only skip it there.
const skipped = process.env.GITHUB_ACTIONS && platform === "macos" ? ["av1-aac.mp4"] : [];
const chosen = clips.filter(([name]) => !skipped.includes(name) && (!only || name.includes(only)));
for (const [name, src] of chosen) copyFileSync(src, join(movies, name));
const config = join(movies, "config.toml");
writeFileSync(config, "[settings]\nfullscreen = false\n\n" + chosen
  .map(([name], i) => `[movies.${i + 1}]\ntitle = ${JSON.stringify(name)}\nfiles = [${JSON.stringify(name)}]\n`).join("\n"));

const report = join(work, "report.json");
const child = spawn(app, [config], { env: { ...process.env, KINOKID_SELFTEST: report }, stdio: ["ignore", "pipe", "pipe"] });
let output = "";
for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { output += d; });
const timer = setTimeout(() => child.kill("SIGKILL"), 60000 + chosen.length * 60000);
const status = await new Promise((done) => {
  child.on("error", (e) => done(e.message));
  child.on("exit", (code, signal) => done(signal || code));
});
clearTimeout(timer);

const finished = existsSync(report);
const { results = {}, userAgent } = finished ? JSON.parse(readFileSync(report, "utf8")) : {};
rmSync(work, { recursive: true, force: true });
if (!finished) {
  console.error(output);
  console.error(`The app ended (${status}) without a report.`);
  process.exit(1);
}

console.log(`${platform} · ${userAgent}\n`);
for (const name of skipped) console.log(`skip            ${name}`);
let bad = 0;
for (const [name] of chosen) {
  const r = results[name] || { error: "not in the report (config warning?)" };
  const want = !(expected[platform]?.unsupported || []).includes(name);
  const right = !!r.ok === want;
  if (!right) bad++;
  const note = r.ok ? `${r.width}x${r.height}, ${r.frames} frames` : r.error;
  console.log(`${right ? "ok  " : "FAIL"} ${r.ok ? "plays     " : "can't play"} ${name.padEnd(20)} ${note}${right ? "" : want ? "" : "  <- expected not to play: update expected.json"}`);
}
if (bad && Object.values(results).some((r) => r.hidden))
  console.error("\nThe window was hidden (covered, or the screen is locked), so failures above mean nothing. Run it again with the window visible.");
if (bad) console.error(`\n${bad} of ${chosen.length} not as expected\n\n--- app output ---\n${output}`);
process.exit(bad ? 1 : 0);
