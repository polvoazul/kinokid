/* One frame in, decoded markers and unread square outlines out. Shared by the detector
 * worker and scripts/replay.mjs, so replays run exactly what the app runs.
 * Classic script: defines self.ArucoDetect.
 *
 *   ArucoDetect.create({AR, ArucoDicts, Sanitize}, {dictionary, maxHamming?, cleanUp?}, load)
 *     -> {dictionary, detect(img)}      load(fileName) imports a js-aruco2 dictionary file
 *   detect({width, height, data: RGBA}) -> {markers: [{id, dist, corners}], squares: [[{x,y} x4]]}
 */
(function (self) {
  function create({ AR, ArucoDicts, Sanitize }, { dictionary, maxHamming = null, cleanUp = false }, load) {
    ArucoDicts.ensure(AR, dictionary, load);
    const cfg = { dictionaryName: dictionary };
    if (maxHamming != null) cfg.maxHammingDistance = maxHamming;
    const detector = new AR.Detector(cfg);
    // js-aruco2 trusts codes up to the min distance between them, so in 4x4_1000 (codes
    // 2 bits apart) one wrong bit decoded as a *different* card. Only correct what's unique.
    if (maxHamming == null) detector.dictionary.tau = ArucoDicts.safeTau(detector.dictionary);

    function detect(img) {
      if (cleanUp) img = Sanitize.clean(img);
      const found = detector.detect(img);
      const markers = found.map((k) => ({
        id: k.id,
        dist: k.hammingDistance,
        corners: k.corners.map((c) => ({ x: c.x, y: c.y })),
      }));
      // decoded markers reuse their candidate's corner objects, so identity tells them apart
      const used = new Set();
      for (const k of found) for (const c of k.corners) used.add(c);
      const squares = (detector.candidates || [])
        .filter((q) => !q.some((c) => used.has(c)))
        .slice(0, 40)
        .map((q) => q.map((c) => ({ x: c.x, y: c.y })));
      return { markers, squares };
    }

    return { dictionary: detector.dictionary, detect };
  }

  self.ArucoDetect = { create };
})(self);
