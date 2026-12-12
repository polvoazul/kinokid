/* Frame cleanup for hand-drawn cards, toggled by `settings.clean_up_frames`.
 *
 * js-aruco2 thresholds with a tiny (2px) adaptive window, which works for crisp printed
 * markers but shatters a hand-coloured one: streaky fill, pencil grid lines and low
 * contrast (brown on yellow) break the border into fragments, so no square is found.
 *
 * clean(img) binarises the frame first, in place:
 *   1. luminance, lightly blurred (evens out pen streaks)
 *   2. local-mean threshold over a large window (~1/25 of the width): a pixel is dark
 *      if it is darker than its surroundings by `offset`; in flat areas (no local
 *      contrast, e.g. inside a solid printed border) a frame-wide Otsu threshold decides
 *   3. morphological open + close (removes thin pencil lines, fills small gaps)
 * The detector then sees clean black/white shapes.
 *
 * Classic script on purpose: the worker loads it with importScripts(), tests with vm.
 */
(function (root) {
  "use strict";

  const DEFAULTS = { blur: 1, windowFrac: 1 / 25, offset: 8, morph: 1 };

  let buf = null; // scratch arrays, reused between frames of the same size

  function scratch(n) {
    if (!buf || buf.n !== n) {
      buf = {
        n,
        a: new Float32Array(n),
        b: new Float32Array(n),
        u: new Uint8Array(n),
        v: new Uint8Array(n),
        I: null,
      };
    }
    return buf;
  }

  // Box mean of radius r via an integral image. src/dst are Float32Array(W*H).
  function boxMean(src, dst, W, H, r) {
    const W1 = W + 1;
    if (!buf.I || buf.I.length !== W1 * (H + 1)) buf.I = new Float64Array(W1 * (H + 1));
    const I = buf.I;
    for (let y = 0; y < H; y++) {
      let s = 0;
      for (let x = 0; x < W; x++) {
        s += src[y * W + x];
        I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + s;
      }
    }
    for (let y = 0; y < H; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
      for (let x = 0; x < W; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1);
        dst[y * W + x] =
          (I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0]) / ((x1 - x0) * (y1 - y0));
      }
    }
  }

  // Separable min (erode=true) or max filter of radius r on a 0/255 image, in place (tmp used).
  // Binary image, so min/max reduce to "any dark" / "any light" in the window.
  function morph(src, tmp, W, H, r, erode) {
    const hit = erode ? 0 : 255, miss = 255 - hit;
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        const x0 = x - r < 0 ? 0 : x - r, x1 = x + r >= W ? W - 1 : x + r;
        let v = miss;
        for (let k = x0; k <= x1; k++) if (src[row + k] === hit) { v = hit; break; }
        tmp[row + x] = v;
      }
    }
    for (let y = 0; y < H; y++) {
      const y0 = y - r < 0 ? 0 : y - r, y1 = y + r >= H ? H - 1 : y + r;
      for (let x = 0; x < W; x++) {
        let v = miss;
        for (let k = y0; k <= y1; k++) if (tmp[k * W + x] === hit) { v = hit; break; }
        src[y * W + x] = v;
      }
    }
  }

  // Otsu's threshold over a 0..255 float image.
  function otsu(g, n) {
    const hist = new Float64Array(256);
    for (let i = 0; i < n; i++) hist[Math.max(0, Math.min(255, g[i] | 0))]++;
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];
    let wB = 0, sumB = 0, best = 0, thr = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = n - wB;
      if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = t; }
    }
    return thr;
  }

  /** Binarise an RGBA image {width, height, data} in place. Returns it. */
  function clean(img, opts) {
    const o = Object.assign({}, DEFAULTS, opts);
    const W = img.width, H = img.height, n = W * H, d = img.data;
    const s = scratch(n);

    for (let i = 0; i < n; i++) s.a[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
    let grey = s.a;
    if (o.blur > 0) {
      boxMean(s.a, s.b, W, H, o.blur);
      grey = s.b;
    }
    const mean = grey === s.a ? s.b : s.a;
    boxMean(grey, mean, W, H, Math.max(2, Math.round(W * o.windowFrac)));

    // Dark = clearly darker than the neighbourhood. Where the neighbourhood is flat (inside a
    // big solid black area of a printed marker) local contrast says nothing, so fall back
    // to a frame-wide Otsu threshold.
    const global = otsu(grey, n);
    const bin = s.u;
    for (let i = 0; i < n; i++) {
      const g = grey[i], diff = g - mean[i];
      const dark = diff < -o.offset || (diff <= o.offset && g < global);
      bin[i] = dark ? 0 : 255;
    }
    if (o.morph > 0) {
      morph(bin, s.v, W, H, o.morph, false); // open: drop thin dark lines
      morph(bin, s.v, W, H, o.morph, true);
      morph(bin, s.v, W, H, o.morph, true); // close: fill thin light gaps
      morph(bin, s.v, W, H, o.morph, false);
    }

    for (let i = 0; i < n; i++) {
      const v = bin[i];
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
      d[i * 4 + 3] = 255;
    }
    return img;
  }

  root.Sanitize = { clean, DEFAULTS };
})(typeof self !== "undefined" ? self : globalThis);
