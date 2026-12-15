#!/usr/bin/env python3
"""Compile the local checkout into an unbundled Linux debug binary."""
import argparse
import os
from pathlib import Path
import platform
import subprocess
import sys


def main():
    root = Path(__file__).resolve().parent.parent
    native_arch = {"x86_64": "amd64", "aarch64": "arm64", "arm64": "arm64"}.get(platform.machine(), "amd64")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arch", default=native_arch, choices=("amd64", "arm64"))
    parser.add_argument("--jobs", type=int, help="parallel rustc jobs (default: one per CPU)")
    args = parser.parse_args()
    if args.jobs is not None and args.jobs < 1:
        parser.error("--jobs must be positive")

    arch = args.arch
    image = f"kinokid-build:{arch}"
    target_platform = f"linux/{arch}"
    output = root / "src-tauri" / "target" / "docker" / arch
    output.mkdir(parents=True, exist_ok=True)
    subprocess.run([
        "docker", "buildx", "build", "--platform", target_platform,
        "-f", str(root / "docker/linux.Dockerfile"), "-t", image, "--load", str(root / "docker"),
    ], check=True)
    subprocess.run([
        "docker", "run", "--rm", "--platform", target_platform,
        "-v", f"{root}:/source:ro", "-v", f"{output}:/out",
        "-v", f"kinokid-debug-target-{arch}:/app/src-tauri/target",
        "-v", f"kinokid-movie-target-{arch}:/app/gst-movie/target",
        "-v", f"kinokid-cargo-{arch}:/usr/local/cargo/registry",
        "-v", f"kinokid-npm-{arch}:/root/.npm",
        "-e", f"HOST_UID={os.getuid()}", "-e", f"HOST_GID={os.getgid()}",
        *(["-e", f"CARGO_BUILD_JOBS={args.jobs}"] if args.jobs else []),
        "-e", "CARGO_PROFILE_DEV_DEBUG=1",
        image, "bash", "-euo", "pipefail", "-c", """
            tar -C /source --exclude=./.git --exclude=./node_modules \
              --exclude=./dist --exclude=./demo --exclude=./release \
              --exclude=./src-tauri/target --exclude=./gst-movie/target --exclude=./public/vendor -cf - . \
              | tar -C /app -xf -
            npm ci --prefer-offline --no-audit --no-fund
            npx tauri build --debug --no-bundle -- --locked
            install -d -o "$HOST_UID" -g "$HOST_GID" /out/gstreamer-1.0
            install -o "$HOST_UID" -g "$HOST_GID" -m 0755 \
              gst-movie/target/release/libgstkinokidmovie.so /out/gstreamer-1.0/
            temporary=$(mktemp /out/.kinokid.XXXXXX)
            trap 'rm -f "$temporary"' EXIT
            install -o "$HOST_UID" -g "$HOST_GID" -m 0755 src-tauri/target/debug/kinokid "$temporary"
            mv -f "$temporary" /out/kinokid
        """,
    ], check=True)
    print(output / "kinokid")


if __name__ == "__main__":
    try:
        main()
    except (OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Could not build Kinokid: {error}")
