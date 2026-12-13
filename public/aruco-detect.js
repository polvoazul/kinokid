/* One frame in, decoded markers and unread square outlines out. Shared by the detector
 * worker and scripts/replay.mjs, so replays run exactly what the app runs.
 * Classic script: defines self.ArucoDetect.
 *
 *   ArucoDetect.create({AR, CV, ArucoDicts, Sanitize}, {dictionary, maxHamming?, cleanUp?, tune?}, load)
 *     -> {dictionary, detect(img)}   load(fileName) imports a dictionary file
 *   detect({width, height, data: RGBA}) -> {markers: [{id, dist, corners}], squares: [[{x,y} x4]]}
 *
 * js-aruco2's own detect() hardcodes luma + adaptiveThreshold(kernel 2, C 7), which erases
 * a faint card in a dim room. This runs its own luma + threshold step (kernel 3, C 2) and
 * then js-aruco2's contour / candidate / decode steps, so the vendored library stays
 * untouched. On a dim, faint recording (/tmp/kk-rec) that took misses during the spin from
 * ~150 to 8, with no wrong ids. tune: {kernel, C} overrides, for scripts/replay.mjs.
 */
(function (self) {
  const DEFAULT = { kernel: 3, C: 2 };

  function create({ AR, CV, ArucoDicts, Sanitize }, { dictionary, maxHamming = null, cleanUp = false, tune = {} }, load) {
    ArucoDicts.ensure(AR, dictionary, load);
    const cfg = { dictionaryName: dictionary };
    if (maxHamming != null) cfg.maxHammingDistance = maxHamming;
    const det = new AR.Detector(cfg);
    // js-aruco2 trusts codes up to the min distance between them, so in 4x4_1000 (codes
    // 2 bits apart) one wrong bit decoded as a *different* card. Only correct what's unique.
    if (maxHamming == null) det.dictionary.tau = ArucoDicts.safeTau(det.dictionary);
    const opt = { ...DEFAULT, ...tune };

    function toGrey(img) {
      const src = img.data, n = img.width * img.height;
      const out = det.grey.data.length === n ? det.grey.data : (det.grey.data = new Uint8ClampedArray(n));
      for (let i = 0, j = 0; j < n; i += 4, j++) out[j] = src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114 + 0.5;
      det.grey.width = img.width;
      det.grey.height = img.height;
      return det.grey;
    }

    function detect(img) {
      if (cleanUp) img = Sanitize.clean(img);
      const grey = toGrey(img);
      CV.adaptiveThreshold(grey, det.thres, opt.kernel, opt.C);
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

    return {
      dictionary: det.dictionary,
      detect,
    };
  }

  self.ArucoDetect = { create };
})(self);
