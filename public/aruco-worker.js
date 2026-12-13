/* Classic worker: js-aruco2 is written as `this.AR = ...` scripts, so importScripts() is
 * the cleanest way to load it. Detection itself lives in aruco-detect.js. Messages:
 *   {type:'init', dictionary, maxHamming?, cleanUp?}  -> {type:'ready'} | {type:'error'}
 *   {type:'frame', width, height, buffer, hint?}      -> {type:'markers', markers, squares, ms, buffer}
 *     hint: {lockId, near:{x,y,size}} while a card is locked (calibrates the threshold to it)
 *     squares: corner lists of square outlines whose id could not be read (tracker fallback)
 *   {type:'svg', ids:[...]}                           -> {type:'svg', svgs:{id: svg}}
 */
const BASE = "vendor/js-aruco2/";
importScripts(BASE + "cv.js", BASE + "aruco.js", "sanitize.js", "aruco-dicts.js", "aruco-detect.js");

let det = null;

self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      det = ArucoDetect.create(
        { AR, CV, ArucoDicts, Sanitize },
        { dictionary: m.dictionary, maxHamming: m.maxHamming, cleanUp: !!m.cleanUp },
        (f) => importScripts(BASE + "dictionaries/" + f),
      );
      self.postMessage({ type: "ready" });
    } else if (m.type === "frame") {
      const t0 = performance.now();
      const { markers, squares } = det
        ? det.detect({ width: m.width, height: m.height, data: new Uint8ClampedArray(m.buffer) }, m.hint || null)
        : { markers: [], squares: [] };
      self.postMessage(
        { type: "markers", markers, squares, width: m.width, height: m.height, ms: performance.now() - t0, buffer: m.buffer },
        [m.buffer],
      );
    } else if (m.type === "svg") {
      const svgs = {};
      for (const id of m.ids) {
        try { svgs[id] = det.dictionary.generateSVG(id); } catch { svgs[id] = null; }
      }
      self.postMessage({ type: "svg", svgs });
    }
  } catch (err) {
    self.postMessage({ type: "error", message: String(err && err.message ? err.message : err) });
  }
};
