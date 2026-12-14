// Frame source (camera or simulated card) -> ArUco worker -> onMarkers(markers, w, h, squares).
// The worker is the only ArUco-specific piece; swap it to change fiducial systems.

import { openNativeCamera } from "./native-camera.js";

const MAX_FPS = 20;

export class Detector {
  constructor({ dictionary = "ARUCO_4X4_50", detectWidth = 640, cleanUp = false, onMarkers, onError } = {}) {
    this.dictionary = dictionary;
    this.cleanUp = cleanUp; // run public/sanitize.js on frames before detection
    this.detectWidth = detectWidth;
    this.onMarkers = onMarkers || (() => {});
    this.onError = onError || ((e) => console.error(e));
    this.worker = null;
    this.stream = null; // MediaStream for UI <video> elements (camera or sim)
    this.source = null; // element frames are grabbed from
    this.running = false;
    this.grab = document.createElement("canvas");
    this.gctx = this.grab.getContext("2d", { willReadFrequently: true });
    this.lastMs = 0;
    this.sim = null;
    this.nativeCamera = null;
  }

  init() {
    if (this.worker) return Promise.resolve();
    this.worker = new Worker("aruco-worker.js");
    return new Promise((resolve, reject) => {
      this.worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === "ready") resolve();
        else if (m.type === "error") (this._svgReject || reject)(new Error(m.message));
        else if (m.type === "markers") this._onResult(m);
        else if (m.type === "svg" && this._svgResolve) this._svgResolve(m.svgs);
      };
      this.worker.onerror = (e) => reject(new Error(e.message || "detector worker failed"));
      this.worker.postMessage({ type: "init", dictionary: this.dictionary, cleanUp: this.cleanUp });
    });
  }

  /** {id: svgString} for printable cards / simulation. */
  svgs(ids) {
    return new Promise((resolve, reject) => {
      this._svgResolve = (s) => { this._svgResolve = this._svgReject = null; resolve(s); };
      this._svgReject = (e) => { this._svgResolve = this._svgReject = null; reject(e); };
      this.worker.postMessage({ type: "svg", ids });
    });
  }

  async startCamera(nativeDevice, onCameraError = this.onError) {
    this.stop();
    if (nativeDevice) {
      const controller = new AbortController();
      this.nativeCamera = controller;
      const { canvas, stream, started } = await openNativeCamera(controller.signal, (error) => {
        if (this.nativeCamera === controller) {
          this.stop();
          onCameraError(error);
        }
      });
      if (controller.signal.aborted) {
        stream.getTracks().forEach((track) => track.stop());
        controller.signal.throwIfAborted();
      }
      this.stream = stream;
      this.source = canvas;
      this.nativeStarted = started;
      this._start();
      return stream;
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
    });
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.srcObject = stream;
    await v.play().catch(() => {});
    this.stream = stream;
    this.source = v;
    this._start();
    return stream;
  }

  /** Fake camera: a card with `id` appears, then spins `turns` times. For demos & tests. */
  async startSim(id, { turns = 1.2, spinSeconds = 4 } = {}) {
    this.stop();
    const svg = (await this.svgs([id]))[id];
    if (!svg) throw new Error(`marker ${id} not in ${this.dictionary}`);
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await img.decode();
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 480;
    const ctx = c.getContext("2d");
    const t0 = performance.now();
    const draw = () => {
      if (!this.sim) return;
      const t = (performance.now() - t0) / 1000;
      const g = ctx.createLinearGradient(0, 0, 640, 480);
      g.addColorStop(0, "#6d6a75");
      g.addColorStop(1, "#37323e");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 640, 480);
      if (t > 0.6) {
        const s = Math.min(1, Math.max(0, (t - 2) / spinSeconds));
        const ease = s * s * (3 - 2 * s);
        const angle = ease * turns * Math.PI * 2 + Math.sin(t * 2) * 0.05;
        ctx.save();
        ctx.translate(320 + Math.sin(t * 1.3) * 12, 240 + Math.cos(t * 1.7) * 8);
        ctx.rotate(angle);
        ctx.fillStyle = "#fff";
        ctx.fillRect(-130, -130, 260, 260);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, -110, -110, 220, 220);
        ctx.restore();
      }
      this.sim.raf = requestAnimationFrame(draw);
    };
    this.sim = { raf: 0 };
    draw();
    this.source = c;
    this.stream = c.captureStream ? c.captureStream(30) : null;
    this._start();
  }

  stop() {
    this.nativeCamera?.abort();
    this.nativeCamera = null;
    this.running = false;
    clearTimeout(this._timer);
    if (this.sim) cancelAnimationFrame(this.sim.raf);
    this.sim = null;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.source && this.source.tagName === "VIDEO") this.source.srcObject = null;
    this.source = null;
    this.busy = false;
  }

  _start() {
    this.running = true;
    this.busy = false;
    this._tick();
  }

  _tick() {
    if (!this.running || this.busy) return;
    const src = this.source;
    const sw = src.videoWidth || src.width;
    const sh = src.videoHeight || src.height;
    if (!sw || !sh || (src.tagName === "VIDEO" && src.readyState < 2)) {
      this._timer = setTimeout(() => this._tick(), 50);
      return;
    }
    const w = Math.min(this.detectWidth, sw);
    const h = Math.round((sh * w) / sw);
    if (this.grab.width !== w || this.grab.height !== h) {
      this.grab.width = w;
      this.grab.height = h;
    }
    this.gctx.drawImage(src, 0, 0, w, h);
    const data = this.gctx.getImageData(0, 0, w, h).data;
    this.busy = true;
    this._sentAt = performance.now();
    this.worker.postMessage({ type: "frame", width: w, height: h, buffer: data.buffer }, [data.buffer]);
  }

  _onResult(m) {
    this.busy = false;
    this.lastMs = m.ms;
    if (!this.running) return;
    try {
      this.onMarkers(m.markers, m.width, m.height, m.squares || []);
    } catch (e) {
      this.onError(e);
    }
    const wait = Math.max(0, 1000 / MAX_FPS - (performance.now() - this._sentAt));
    this._timer = setTimeout(() => this._tick(), wait);
  }
}
