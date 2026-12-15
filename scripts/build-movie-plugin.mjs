import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (process.platform !== "linux") process.exit(0);

const root = fileURLToPath(new URL("../", import.meta.url));

execFileSync("cargo", [
  "build",
  "--locked",
  "--release",
  "--manifest-path", "gst-movie/Cargo.toml",
  "--target-dir", "gst-movie/target",
], { cwd: root, stdio: "inherit" });
