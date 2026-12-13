/* Dictionary setup shared by the detector worker and the tests (a classic script: defines
 * self.ArucoDicts).
 *
 *  ensure(AR, name, load)  registers `name` in AR.DICTIONARIES; load(fileName) imports a
 *                          js-aruco2 dictionary file. ARUCO_4X4_50/100/250 are the first
 *                          50/100/250 codes of ARUCO_4X4_1000, as in OpenCV, so card ids
 *                          are the same: fewer codes sit further apart, so misreads are rarer.
 *  safeTau(dictionary)     js-aruco2 accepts a code when distance < tau. This returns the tau
 *                          that corrects only errors a dictionary can decode uniquely:
 *                          floor((d - 1) / 2) bits, d = min distance between codes, rotations
 *                          included (the decoder tries all four).
 */
(function (self) {
  const SUBSETS = { ARUCO_4X4_50: 50, ARUCO_4X4_100: 100, ARUCO_4X4_250: 250 };

  function ensure(AR, name, load) {
    if (AR.DICTIONARIES[name]) return;
    const n = SUBSETS[name];
    if (n) {
      ensure(AR, "ARUCO_4X4_1000", load);
      const base = AR.DICTIONARIES.ARUCO_4X4_1000;
      AR.DICTIONARIES[name] = { nBits: base.nBits, codeList: base.codeList.slice(0, n) };
    } else {
      load(name.toLowerCase() + ".js");
    }
    if (!AR.DICTIONARIES[name]) throw new Error("Unknown ArUco dictionary " + name);
  }

  // rotate a row-major n×n bit grid (in an int) a quarter turn
  function rotate(v, n) {
    let o = 0;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const bit = (v >> (n * n - 1 - ((n - 1 - j) * n + i))) & 1;
        o |= bit << (n * n - 1 - (i * n + j));
      }
    return o;
  }

  function popcount(x) {
    let c = 0;
    while (x) { x &= x - 1; c++; }
    return c;
  }

  /** Min Hamming distance between codes of a js-aruco2 AR.Dictionary, rotations included. */
  function minDistance(dictionary) {
    const n = Math.sqrt(dictionary.nBits);
    if (dictionary.nBits > 30) return null; // ints too small; keep js-aruco2's own tau
    const codes = dictionary.codeList.map((s) => parseInt(s, 2));
    const rots = codes.map((c) => { const r = [c]; for (let k = 1; k < 4; k++) r.push(rotate(r[k - 1], n)); return r; });
    let min = Infinity;
    for (let a = 0; a < codes.length; a++) {
      for (let k = 1; k < 4; k++) min = Math.min(min, popcount(rots[a][k] ^ codes[a]));
      for (let b = a + 1; b < codes.length; b++)
        for (let k = 0; k < 4; k++) min = Math.min(min, popcount(rots[b][k] ^ codes[a]));
    }
    return min;
  }

  function safeTau(dictionary) {
    const d = minDistance(dictionary) ?? dictionary.tau;
    return Math.floor((d - 1) / 2) + 1;
  }

  self.ArucoDicts = { ensure, safeTau, minDistance };
})(self);
