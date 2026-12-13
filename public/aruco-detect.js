/* One frame in, decoded markers and unread square outlines out. Shared by the detector
 * worker and scripts/replay.mjs, so replays run exactly what the app runs.
 * Classic script: defines self.ArucoDetect.
 *
 *   ArucoDetect.create({AR, CV, ArucoDicts, Sanitize}, {dictionary, maxHamming?, cleanUp?}, load)
 *     -> {dictionary, detect(img, hint?), calibration}   load(fileName) imports a dictionary file
 *   detect({width, height, data: RGBA}, {lockId, near: {x, y, size}} | null)
 *     -> {markers: [{id, dist, corners}], squares: [[{x,y} x4]]}
 *
 * js-aruco2's own detect() hardcodes luma + adaptiveThreshold(kernel 2, C 7), which erases
 * a faint card in a dim room. This runs its own grey + threshold step and then js-aruco2's
 * contour / candidate / decode steps, so the vendored library stays untouched:
 *   - before a card is locked: luma, kernel 3, C 2
 *   - every time the locked card's id is read: calibrate from the card itself. Its black
 *     cells and white cells give the colour axis that best separates them (grey = position
 *     along it, dark cells at 64, light at 192), and its cell size in pixels sets the kernel.
 * The calibration is dropped as soon as no card is locked.
 * On a dim, faint recording (/tmp/kk-rec) the defaults took misses during the spin from ~150
 * to 8, and calibration to 1, with no wrong ids. (A crop retry of the same 640 px frame
 * rescued nothing; a full-resolution crop from the camera might.)
 */
(function (self) {
  const DEFAULT = { kernel: 3, C: 2 };
  // calibrated grey puts the card's dark cells at DARK and light cells at LIGHT
  const DARK = 64, LIGHT = 192;

  function create({ AR, CV, ArucoDicts, Sanitize }, { dictionary, maxHamming = null, cleanUp = false, tune = {} }, load) {
    ArucoDicts.ensure(AR, dictionary, load);
    const cfg = { dictionaryName: dictionary };
    if (maxHamming != null) cfg.maxHammingDistance = maxHamming;
    const det = new AR.Detector(cfg);
    // js-aruco2 trusts codes up to the min distance between them, so in 4x4_1000 (codes
    // 2 bits apart) one wrong bit decoded as a *different* card. Only correct what's unique.
    if (maxHamming == null) det.dictionary.tau = ArucoDicts.safeTau(det.dictionary);
    const opt = { calC: 8, kernelPerCell: 1.5, calibrate: true, ...tune };
    const markSize = det.dictionary.markSize; // cells across, black border included

    let cal = null; // {dark:[r,g,b], d:[r,g,b], dd, kernel, C}

    // ---- grey + threshold + js-aruco2's remaining steps ---------------------------------
    function toGrey(img, c) {
      const src = img.data, n = img.width * img.height;
      const out = det.grey.data.length === n ? det.grey.data : (det.grey.data = new Uint8ClampedArray(n));
      if (!c) {
        for (let i = 0, j = 0; j < n; i += 4, j++) out[j] = src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114 + 0.5;
      } else {
        // position along the card's dark -> light colour axis
        const [r0, g0, b0] = c.dark, k = (LIGHT - DARK) / c.dd;
        const kr = c.d[0] * k, kg = c.d[1] * k, kb = c.d[2] * k;
        for (let i = 0, j = 0; j < n; i += 4, j++) out[j] = DARK + (src[i] - r0) * kr + (src[i + 1] - g0) * kg + (src[i + 2] - b0) * kb;
      }
      det.grey.width = img.width;
      det.grey.height = img.height;
      return det.grey;
    }

    function run(img, c) {
      const grey = toGrey(img, c);
      const kernel = c ? c.kernel : DEFAULT.kernel, C = c ? c.C : DEFAULT.C;
      CV.adaptiveThreshold(grey, det.thres, kernel, C);
      det.contours = CV.findContours(det.thres, det.binary);
      let cands = det.findCandidates(det.contours, img.width * 0.01, 0.05, 10);
      cands = det.notTooNear(det.clockwiseCorners(cands), 10);
      det.candidates = cands;
      const found = det.findMarkers(grey, cands, 49);
      const markers = found.map((k) => ({ id: k.id, dist: k.hammingDistance, corners: k.corners.map((p) => ({ x: p.x, y: p.y })) }));
      // decoded markers reuse their candidate's corner objects, so identity tells them apart
      const used = new Set();
      for (const k of found) for (const p of k.corners) used.add(p);
      const squares = cands.filter((q) => !q.some((p) => used.has(p))).slice(0, 40).map((q) => q.map((p) => ({ x: p.x, y: p.y })));
      return { markers, squares };
    }

    // ---- calibration from a decoded card --------------------------------------------------
    // image point for marker cell coordinates (u, v) in [0, markSize], bilinear in the corners
    function at(c, u, v) {
      const s = u / markSize, t = v / markSize;
      const x = (1 - s) * (1 - t) * c[0].x + s * (1 - t) * c[1].x + s * t * c[2].x + (1 - s) * t * c[3].x;
      const y = (1 - s) * (1 - t) * c[0].y + s * (1 - t) * c[1].y + s * t * c[2].y + (1 - s) * t * c[3].y;
      return { x, y };
    }

    function sample(img, p, acc) {
      const x0 = Math.round(p.x), y0 = Math.round(p.y);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const x = x0 + dx, y = y0 + dy;
          if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
          const i = (y * img.width + x) * 4;
          acc[0] += img.data[i]; acc[1] += img.data[i + 1]; acc[2] += img.data[i + 2]; acc[3]++;
        }
    }

    function calibrate(img, m) {
      const code = det.dictionary.codeList[m.id]; // "0101…" row-major, white = 1
      if (!code) return null;
      const n = markSize - 2, dark = [0, 0, 0, 0], light = [0, 0, 0, 0];
      for (let v = 0; v < markSize; v++)
        for (let u = 0; u < markSize; u++) {
          const border = u === 0 || v === 0 || u === markSize - 1 || v === markSize - 1;
          const white = !border && code[(v - 1) * n + (u - 1)] === "1";
          sample(img, at(m.corners, u + 0.5, v + 0.5), white ? light : dark);
        }
      if (!dark[3] || !light[3]) return null;
      const dk = dark.slice(0, 3).map((s) => s / dark[3]), lt = light.slice(0, 3).map((s) => s / light[3]);
      const d = [lt[0] - dk[0], lt[1] - dk[1], lt[2] - dk[2]];
      const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      if (dd < 15 * 15) return null; // too faint to trust: keep what we have
      const side = Math.sqrt(Math.abs((m.corners[2].x - m.corners[0].x) * (m.corners[3].y - m.corners[1].y) - (m.corners[3].x - m.corners[1].x) * (m.corners[2].y - m.corners[0].y)) / 2);
      const kernel = Math.max(2, Math.min(15, Math.round((side / markSize) * opt.kernelPerCell)));
      return { dark: dk, d, dd, kernel, C: opt.calC };
    }

    function detect(img, hint = null) {
      if (cleanUp) return run(Sanitize.clean(img), null);
      if (!hint || hint.lockId == null) cal = null;
      const res = run(img, cal);
      const lockId = hint && hint.lockId;
      if (lockId != null && opt.calibrate) {
        const m = res.markers.find((k) => k.id === lockId);
        if (m) cal = calibrate(img, m) || cal;
      }
      return res;
    }

    return {
      dictionary: det.dictionary,
      detect,
      get calibration() { return cal; },
    };
  }

  self.ArucoDetect = { create };
})(self);
