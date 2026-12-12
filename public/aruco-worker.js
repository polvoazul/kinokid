/* Classic worker: js-aruco2 is written as `this.AR = ...` scripts, so importScripts() is
 * the cleanest way to load it. Messages:
 *   {type:'init', dictionary, maxHamming?, cleanUp?}  -> {type:'ready'} | {type:'error'}
 *   {type:'frame', width, height, buffer}             -> {type:'markers', markers, ms, buffer}
 *   {type:'svg', ids:[...]}                           -> {type:'svg', svgs:{id: svg}}
 */
const BASE = "vendor/js-aruco2/";
importScripts(BASE + "cv.js", BASE + "aruco.js", "sanitize.js");

let detector = null;
let dictionary = null;
let cleanUp = false; // settings.clean_up_frames: binarise frames first (hand-drawn cards)

function ensureDictionary(name) {
  if (!AR.DICTIONARIES[name]) importScripts(BASE + "dictionaries/" + name.toLowerCase() + ".js");
  if (!AR.DICTIONARIES[name]) throw new Error("Unknown ArUco dictionary " + name);
}

self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      ensureDictionary(m.dictionary);
      const cfg = { dictionaryName: m.dictionary };
      if (m.maxHamming != null) cfg.maxHammingDistance = m.maxHamming;
      detector = new AR.Detector(cfg);
      cleanUp = !!m.cleanUp;
      dictionary = detector.dictionary;
      self.postMessage({ type: "ready" });
    } else if (m.type === "frame") {
      const t0 = performance.now();
      let markers = [];
      if (detector) {
        let img = { width: m.width, height: m.height, data: new Uint8ClampedArray(m.buffer) };
        if (cleanUp) img = Sanitize.clean(img);
        const found = detector.detect(img);
        markers = found.map((k) => ({ id: k.id, corners: k.corners.map((c) => ({ x: c.x, y: c.y })) }));
      }
      self.postMessage(
        { type: "markers", markers, width: m.width, height: m.height, ms: performance.now() - t0, buffer: m.buffer },
        [m.buffer],
      );
    } else if (m.type === "svg") {
      const svgs = {};
      for (const id of m.ids) {
        try { svgs[id] = dictionary.generateSVG(id); } catch { svgs[id] = null; }
      }
      self.postMessage({ type: "svg", svgs });
    }
  } catch (err) {
    self.postMessage({ type: "error", message: String(err && err.message ? err.message : err) });
  }
};
