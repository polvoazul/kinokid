// KINOKID_RECORD: saves the frames the detector saw while a card was being spun (found ->
// launch / lost), with what was detected and what the tracker made of it, so a session can
// be replayed offline with scripts/replay.mjs.
//
// Folder layout (one per app launch, created by the Rust side):
//   000001.jpg ...   the detector's input frames (detect width, JPEG)
//   frames.jsonl     {seg, card, dictionary, cleanUp, detectWidth}  when a spin starts
//                    {f, seg, t, w, h, ms, markers, squares, events} per frame

import { invoke } from "@tauri-apps/api/core";

const JPEG_QUALITY = 0.92;

export class Recorder {
  constructor(dir) {
    this.dir = dir || null;
    this.n = 0; // frames saved
    this.seg = 0; // spins recorded
    this.active = false;
    this.lines = [];
  }

  get enabled() {
    return !!this.dir;
  }

  /** A card was found: start a recorded segment. */
  begin(info) {
    if (!this.enabled) return;
    this.flush();
    this.active = true;
    this.seg++;
    this.lines.push(JSON.stringify({ seg: this.seg, ...info }));
  }

  /** Save the frame in `canvas` and its entry, if a segment is running (or just ended: force). */
  frame(canvas, entry, force = false) {
    if (!this.enabled || (!this.active && !force)) return;
    const f = String(++this.n).padStart(6, "0") + ".jpg";
    this.lines.push(JSON.stringify({ f, seg: this.seg, ...entry }));
    // toBlob snapshots the canvas now, so the next grabbed frame can't overwrite it
    canvas.toBlob(
      (blob) =>
        blob &&
        blob
          .arrayBuffer()
          .then((buf) => invoke("record_frame", new Uint8Array(buf), { headers: { "x-name": f } }))
          .catch((e) => console.error("record_frame", e)),
      "image/jpeg",
      JPEG_QUALITY,
    );
    if (!this.active || this.lines.length >= 30) this.flush();
  }

  /** The card launched or was lost. */
  end() {
    if (!this.active) return;
    this.active = false;
    this.flush();
  }

  flush() {
    if (!this.lines.length) return;
    const text = this.lines.join("\n") + "\n";
    this.lines = [];
    invoke("record_log", { lines: text }).catch((e) => console.error("record_log", e));
  }
}
