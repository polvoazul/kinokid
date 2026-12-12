// Bathroom-break animation: a friendly toilet whose tank slowly fills (the "timer"),
// then flushes with a WHOOSH; after that a glowing play button says "ready, press Space".
// Pure canvas drawing: draw(g, W, H, ms, fillMs, t) renders one frame.
//   ms: time since the break started · fillMs: how long the tank takes to fill · t: seconds (wall clock)
// Returns the phase: "filling" | "flushing" | "ready".

export const FLUSH_MS = 2400;

const PINK = "#ff5fa2", YELLOW = "#ffd23f", SKY = "#2bb5ff";
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x) => x * x * (3 - 2 * x);

function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
function lin(g, x0, y0, x1, y1, stops) {
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([o, c]) => gr.addColorStop(o, c));
  return gr;
}

// The scene is laid out on a fixed 16:10 stage (a MacBook screen), scaled to fit the
// window and centered; the wall and floor continue to the window's edges.
const SW = 1600, SH = 1000, FLOOR = 860, S = 700;
// what has to stay on screen (picture … duck, play button … bath mat): fit this, not the stage,
// keeping a 5% border; any more wall or floor only comes from the window's shape
const FIT = { x0: 115, x1: 1485, y0: 30, y1: 955 };

export function draw(g, Wscreen, Hscreen, ms, fillMs, t) {
  // at least 5% of empty wall/floor on every side
  const k = Math.min((Wscreen * 0.9) / (FIT.x1 - FIT.x0), (Hscreen * 0.9) / (FIT.y1 - FIT.y0));
  const ox = Wscreen / 2 - ((FIT.x0 + FIT.x1) / 2) * k, oy = Hscreen / 2 - ((FIT.y0 + FIT.y1) / 2) * k;
  const readyK0 = clamp((ms - fillMs - FLUSH_MS) / 500);
  room(g, Wscreen, Hscreen, S * k, oy + FLOOR * k, oy + SH * 0.55 * k, t, readyK0);
  g.save();
  g.translate(ox, oy);
  g.scale(k, k);
  const phase = stage(g, SW, SH, ms, fillMs, t);
  g.restore();
  // vignette over everything
  const vg = g.createRadialGradient(Wscreen / 2, Hscreen / 2, S * k * 0.5, Wscreen / 2, Hscreen / 2, Math.max(Wscreen, Hscreen) * 0.75);
  vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,0.45)");
  g.fillStyle = vg; g.fillRect(0, 0, Wscreen, Hscreen);
  return phase;
}

function stage(g, W, H, ms, fillMs, t) {
  const s = S;
  const fillP = clamp(ms / fillMs);
  const flushT = clamp((ms - fillMs) / FLUSH_MS); // 0 before the flush, 1 when it is over
  const flushing = ms >= fillMs && ms < fillMs + FLUSH_MS;
  const readyK = clamp((ms - fillMs - FLUSH_MS) / 500);
  const phase = ms < fillMs ? "filling" : flushing ? "flushing" : "ready";

  // shake a little while flushing
  const shake = flushing ? Math.sin(t * 60) * s * 0.004 * (1 - flushT) : 0;

  const cx = W / 2 + shake, floorY = FLOOR;

  // ---- geometry (all relative to s) ----
  const bowlW = s * 0.5, rimY = floorY - s * 0.3;
  const tankW = s * 0.46, tankH = s * 0.33, tankX = cx - tankW / 2, tankY = rimY - s * 0.06 - tankH;

  decor(g, W, H, s, t, W / 2, floorY, tankY);

  // floor shadow
  g.fillStyle = "rgba(0,0,0,0.28)";
  g.beginPath(); g.ellipse(cx, floorY + s * 0.005, s * 0.3, s * 0.035, 0, 0, 7); g.fill();

  // ---- tank ----
  // water level: rises while filling, drains in the flush, stays low after
  let level = fillP;
  if (ms >= fillMs) level = 1 - smooth(clamp(flushT * 2.2));
  tank(g, tankX, tankY, tankW, tankH, s, t, level, ms < fillMs, flushing ? flushT : -1);

  // ---- bowl ----
  bowl(g, cx, rimY, bowlW, floorY, s, t, flushing ? flushT : -1);

  // ---- face on the bowl ----
  face(g, cx, rimY + s * 0.13, s, t, phase, fillP, flushT);

  // ---- WHOOSH ----
  if (flushing) {
    const k = flushT;
    g.save();
    g.globalAlpha = k < 0.15 ? k / 0.15 : 1 - smooth(clamp((k - 0.6) / 0.4));
    g.translate(cx, tankY - s * 0.07 - k * s * 0.05);
    g.rotate(Math.sin(t * 9) * 0.06);
    g.font = `900 ${s * 0.11}px ui-rounded, "SF Pro Rounded", system-ui, sans-serif`;
    g.textAlign = "center"; g.textBaseline = "middle";
    g.lineWidth = s * 0.018; g.strokeStyle = "#1d4f91"; g.strokeText("WHOOSH!", 0, 0);
    g.fillStyle = "#e9f7ff"; g.fillText("WHOOSH!", 0, 0);
    g.restore();
  }

  if (readyK > 0) ready(g, W, H, s, readyK, t);
  return phase;
}

// ---------------------------------------------------------------------------------

// ---- the bathroom around the toilet ----
function decor(g, W, H, s, t, cx, floorY, tankTop) {
  // wall niche with books, behind and above the tank
  const nw = s * 0.62, nh = s * 0.2, nx = cx - nw / 2, ny = tankTop - s * 0.06 - nh;
  rr(g, nx - s * 0.012, ny - s * 0.012, nw + s * 0.024, nh + s * 0.024, s * 0.02);
  g.fillStyle = "#4b3a8f"; g.fill(); // frame
  rr(g, nx, ny, nw, nh, s * 0.012);
  g.fillStyle = lin(g, 0, ny, 0, ny + nh, [[0, "#1c1240"], [0.25, "#2a1d5c"], [1, "#33246b"]]); g.fill(); // recess, darker at the top
  g.fillStyle = "#6a55b8"; g.fillRect(nx, ny + nh - s * 0.012, nw, s * 0.012); // shelf lip
  const colors = ["#ff5fa2", "#ffd23f", "#3bceac", "#2bb5ff", "#ff8c42", "#8a4dff", "#f25c54", "#7bd389"];
  let bx = nx + s * 0.02;
  for (let i = 0; i < 9; i++) {
    const bw = s * (0.022 + ((i * 7) % 4) * 0.006), bh = nh * (0.62 + ((i * 5) % 4) * 0.08);
    const lean = i === 6 ? 0.22 : 0;
    g.save(); g.translate(bx, ny + nh - s * 0.012); g.rotate(lean);
    rr(g, 0, -bh, bw, bh, s * 0.004); g.fillStyle = colors[i % colors.length]; g.fill();
    g.fillStyle = "rgba(255,255,255,0.45)";
    g.fillRect(bw * 0.2, -bh * 0.82, bw * 0.6, s * 0.004); g.fillRect(bw * 0.2, -bh * 0.22, bw * 0.6, s * 0.004);
    g.restore();
    bx += bw + s * 0.004 + (lean ? s * 0.03 : 0);
  }
  // a little candle and a tiny duck at the right end of the niche
  const kx = nx + nw - s * 0.12, ky = ny + nh - s * 0.012;
  rr(g, kx, ky - s * 0.05, s * 0.03, s * 0.05, s * 0.005); g.fillStyle = "#fff3e0"; g.fill();
  const fl = 1 + Math.sin(t * 13) * 0.12;
  g.fillStyle = "#ffb347"; g.beginPath(); g.ellipse(kx + s * 0.015, ky - s * 0.062, s * 0.007, s * 0.014 * fl, 0, 0, 7); g.fill();
  const glow = g.createRadialGradient(kx + s * 0.015, ky - s * 0.06, 0, kx + s * 0.015, ky - s * 0.06, s * 0.07);
  glow.addColorStop(0, "rgba(255,200,120,0.35)"); glow.addColorStop(1, "rgba(255,200,120,0)");
  g.fillStyle = glow; g.fillRect(kx - s * 0.06, ky - s * 0.13, s * 0.15, s * 0.14);
  duck(g, nx + nw - s * 0.045, ky - s * 0.022, s * 0.022, Math.sin(t * 1.5) * 0.08);

  // framed picture on the left wall: a sun over hills
  const px = cx - s * 0.95, py = H * 0.22, pw = s * 0.26, ph = s * 0.2;
  if (px > -pw * 0.5) {
    g.save(); g.translate(px + pw / 2, py); g.rotate(-0.03 + Math.sin(t * 0.4) * 0.01); g.translate(-pw / 2, 0);
    g.strokeStyle = "#c9c2e8"; g.lineWidth = s * 0.004; g.beginPath(); g.moveTo(pw / 2, -s * 0.05); g.lineTo(0, 0); g.moveTo(pw / 2, -s * 0.05); g.lineTo(pw, 0); g.stroke();
    rr(g, 0, 0, pw, ph, s * 0.008); g.fillStyle = "#ffd23f"; g.fill();
    g.fillStyle = "#8fd3ff"; g.fillRect(pw * 0.08, ph * 0.1, pw * 0.84, ph * 0.8);
    g.fillStyle = "#ffd23f"; g.beginPath(); g.arc(pw * 0.7, ph * 0.35, ph * 0.12, 0, 7); g.fill();
    g.fillStyle = "#3bceac"; g.beginPath(); g.ellipse(pw * 0.3, ph * 0.9, pw * 0.4, ph * 0.3, 0, Math.PI, 0); g.fill();
    g.fillStyle = "#2fa98c"; g.beginPath(); g.ellipse(pw * 0.75, ph * 0.9, pw * 0.3, ph * 0.22, 0, Math.PI, 0); g.fill();
    g.restore();
  }

  // towel rail with a striped towel on the right wall
  const tx = cx + s * 0.66, ty = H * 0.3, tw = s * 0.2;
  if (tx < W + tw * 0.3) {
    g.fillStyle = "#c9ced9"; rr(g, tx - s * 0.02, ty - s * 0.008, tw + s * 0.04, s * 0.016, s * 0.008); g.fill();
    const sway = Math.sin(t * 0.8) * s * 0.004;
    g.save(); rr(g, tx, ty, tw, s * 0.3, s * 0.012); g.clip();
    g.fillStyle = "#3bceac"; g.fillRect(tx, ty, tw, s * 0.3);
    g.fillStyle = "#ffffff"; for (let i = 0; i < 3; i++) g.fillRect(tx, ty + s * (0.18 + i * 0.03), tw, s * 0.012);
    g.restore();
    g.fillStyle = "rgba(0,0,0,0.12)"; g.fillRect(tx + sway, ty, tw, s * 0.02);
  }

  // toilet paper on a holder, left of the toilet
  const hx = cx - s * 0.47, hy = floorY - s * 0.38;
  g.fillStyle = "#c9ced9"; rr(g, hx - s * 0.01, hy - s * 0.008, s * 0.12, s * 0.016, s * 0.008); g.fill();
  rr(g, hx - s * 0.014, hy - s * 0.03, s * 0.016, s * 0.05, s * 0.006); g.fill();
  g.fillStyle = "#fffdf6"; g.beginPath(); g.arc(hx + s * 0.055, hy + s * 0.04, s * 0.05, 0, 7); g.fill();
  g.fillRect(hx + s * 0.055, hy + s * 0.04, s * 0.05, s * 0.09);
  g.fillStyle = "#e7e0cc"; g.fillRect(hx + s * 0.06, hy + s * 0.1, s * 0.04, s * 0.003);
  g.beginPath(); g.arc(hx + s * 0.055, hy + s * 0.04, s * 0.02, 0, 7); g.fillStyle = "#c79a5b"; g.fill();

  // plant in a pot, right of the toilet
  const qx = cx + s * 0.42, qy = floorY;
  const sw = Math.sin(t * 0.9) * 0.05;
  for (let i = 0; i < 7; i++) {
    const a = -Math.PI / 2 + (i - 3) * 0.32 + sw, L = s * (0.14 + (i % 3) * 0.04);
    g.save(); g.translate(qx, qy - s * 0.11); g.rotate(a + Math.PI / 2);
    g.fillStyle = i % 2 ? "#3bceac" : "#2fa98c";
    g.beginPath(); g.ellipse(0, -L / 2, s * 0.022, L / 2, 0, 0, 7); g.fill();
    g.restore();
  }
  g.fillStyle = "#ff8c42";
  g.beginPath(); g.moveTo(qx - s * 0.07, qy - s * 0.12); g.lineTo(qx + s * 0.07, qy - s * 0.12); g.lineTo(qx + s * 0.05, qy); g.lineTo(qx - s * 0.05, qy); g.closePath(); g.fill();
  g.fillStyle = "#e5762e"; rr(g, qx - s * 0.08, qy - s * 0.135, s * 0.16, s * 0.03, s * 0.008); g.fill();

  // round bath mat and a rubber duck on the floor
  g.fillStyle = "rgba(255,95,162,0.55)";
  g.beginPath(); g.ellipse(cx, floorY + s * 0.06, s * 0.36, s * 0.05, 0, 0, 7); g.fill();
  g.strokeStyle = "rgba(255,255,255,0.35)"; g.lineWidth = s * 0.004; g.setLineDash([s * 0.01, s * 0.01]);
  g.beginPath(); g.ellipse(cx, floorY + s * 0.06, s * 0.33, s * 0.04, 0, 0, 7); g.stroke(); g.setLineDash([]);
  duck(g, cx + s * 0.8, floorY + s * 0.05, s * 0.04, Math.sin(t * 1.2) * 0.06);
}

function duck(g, x, y, r, rot) {
  g.save(); g.translate(x, y); g.rotate(rot);
  g.fillStyle = YELLOW;
  g.beginPath(); g.ellipse(0, 0, r * 1.3, r * 0.8, 0, 0, 7); g.fill();
  g.beginPath(); g.arc(r * 0.7, -r * 0.9, r * 0.6, 0, 7); g.fill();
  g.fillStyle = "#ff8c42"; g.beginPath(); g.ellipse(r * 1.35, -r * 0.8, r * 0.35, r * 0.15, 0, 0, 7); g.fill();
  g.fillStyle = "#222"; g.beginPath(); g.arc(r * 0.9, -r * 1.05, r * 0.09, 0, 7); g.fill();
  g.restore();
}

function room(g, W, H, s, wallBottom, spotY, t, readyK) {
  // wall tiles
  g.fillStyle = lin(g, 0, 0, 0, H, [[0, "#3a2b78"], [1, "#2a1d5c"]]);
  g.fillRect(0, 0, W, H);
  const tile = s * 0.11;
  g.strokeStyle = "rgba(255,255,255,0.06)"; g.lineWidth = 2;
  for (let y = wallBottom; y > -tile; y -= tile) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  for (let x = (W / 2) % tile; x < W; x += tile) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, wallBottom); g.stroke(); }
  // a pink stripe of tiles at sitting height
  g.fillStyle = "rgba(255,95,162,0.18)";
  g.fillRect(0, wallBottom - tile * 3, W, tile * 0.5);
  // floor
  g.fillStyle = lin(g, 0, wallBottom, 0, H, [[0, "#5b3f8f"], [1, "#43306e"]]);
  g.fillRect(0, wallBottom, W, H - wallBottom);
  g.fillStyle = "rgba(255,255,255,0.08)"; g.fillRect(0, wallBottom, W, 3);
  // soft spotlight on the toilet, brighter when ready
  const sp = g.createRadialGradient(W / 2, spotY, s * 0.05, W / 2, spotY, s * 0.75);
  sp.addColorStop(0, `rgba(255,240,200,${0.16 + 0.1 * readyK})`); sp.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = sp; g.fillRect(0, 0, W, H);
}

const PORCELAIN = (g, x0, x1) => lin(g, x0, 0, x1, 0, [[0, "#d9d4ee"], [0.35, "#ffffff"], [0.7, "#f3f0fb"], [1, "#c9c2e6"]]);

function tank(g, x, y, w, h, s, t, level, filling, flushT) {
  // body
  rr(g, x, y, w, h, s * 0.035);
  g.fillStyle = PORCELAIN(g, x, x + w); g.fill();
  g.strokeStyle = "rgba(60,40,120,0.25)"; g.lineWidth = s * 0.004; g.stroke();
  // lid
  const lx = x - s * 0.015, lw = w + s * 0.03, lh = s * 0.045;
  rr(g, lx, y - lh * 0.6, lw, lh, s * 0.02);
  g.fillStyle = PORCELAIN(g, lx, lx + lw); g.fill(); g.stroke();
  g.fillStyle = "rgba(255,255,255,0.7)"; rr(g, lx + lw * 0.08, y - lh * 0.45, lw * 0.84, lh * 0.18, lh * 0.1); g.fill();

  // window into the tank
  const ix = x + w * 0.1, iy = y + h * 0.14, iw = w * 0.8, ih = h * 0.7, ir = s * 0.025;
  rr(g, ix - s * 0.008, iy - s * 0.008, iw + s * 0.016, ih + s * 0.016, ir + s * 0.006);
  g.fillStyle = "#b8b0d8"; g.fill();
  g.save();
  rr(g, ix, iy, iw, ih, ir); g.clip();
  g.fillStyle = lin(g, 0, iy, 0, iy + ih, [[0, "#e7e3f6"], [1, "#cfc8ea"]]); g.fillRect(ix, iy, iw, ih);

  // inlet pipe + float arm
  const pipeX = ix + iw * 0.82;
  g.fillStyle = "#9aa3b8"; g.fillRect(pipeX - s * 0.008, iy, s * 0.016, ih);
  const wy = iy + ih * (1 - level * 0.92);
  // stream from the inlet while filling
  if (filling) {
    g.fillStyle = "rgba(127,211,255,0.85)";
    const top = iy + ih * 0.06;
    g.fillRect(pipeX - s * 0.02, top, s * 0.01, Math.max(0, wy - top));
  }
  // water
  const wg = lin(g, 0, wy, 0, iy + ih, [[0, "#5cc8ff"], [1, "#1f8fe0"]]);
  g.fillStyle = wg;
  const amp = s * (flushT >= 0 ? 0.012 : 0.004);
  g.beginPath(); g.moveTo(ix, iy + ih);
  for (let k = 0; k <= iw; k += 3) g.lineTo(ix + k, wy + Math.sin(k * 0.06 + t * 3.5) * amp + Math.sin(k * 0.13 - t * 2) * amp * 0.5);
  g.lineTo(ix + iw, iy + ih); g.closePath(); g.fill();
  // surface shine
  g.strokeStyle = "rgba(255,255,255,0.55)"; g.lineWidth = s * 0.004;
  g.beginPath();
  for (let k = 0; k <= iw; k += 3) g.lineTo(ix + k, wy + Math.sin(k * 0.06 + t * 3.5) * amp + Math.sin(k * 0.13 - t * 2) * amp * 0.5);
  g.stroke();
  // bubbles
  for (let i = 0; i < 9; i++) {
    const depth = iy + ih - wy;
    if (depth < s * 0.02) break;
    const bx = ix + iw * (0.08 + ((i * 0.37) % 0.7));
    const by = iy + ih - ((t * s * 0.06 + i * s * 0.05) % depth);
    g.beginPath(); g.arc(bx + Math.sin(t * 3 + i) * s * 0.004, by, s * (0.005 + (i % 3) * 0.002), 0, 7);
    g.fillStyle = "rgba(255,255,255,0.6)"; g.fill();
  }
  // float ball on its arm, riding the surface
  const pivotX = pipeX, pivotY = iy + ih * 0.12;
  const ballX = ix + iw * 0.38, ballY = wy - s * 0.004;
  g.strokeStyle = "#7d869c"; g.lineWidth = s * 0.006;
  g.beginPath(); g.moveTo(pivotX, pivotY); g.lineTo(ballX, ballY); g.stroke();
  const bg = g.createRadialGradient(ballX - s * 0.01, ballY - s * 0.012, s * 0.003, ballX, ballY, s * 0.03);
  bg.addColorStop(0, "#ffb3d1"); bg.addColorStop(1, PINK);
  g.fillStyle = bg; g.beginPath(); g.arc(ballX, ballY, s * 0.028, 0, 7); g.fill();
  // glass reflection
  g.fillStyle = "rgba(255,255,255,0.22)";
  g.beginPath(); g.moveTo(ix + iw * 0.1, iy); g.lineTo(ix + iw * 0.28, iy); g.lineTo(ix + iw * 0.12, iy + ih); g.lineTo(ix - iw * 0.06, iy + ih); g.closePath(); g.fill();
  g.restore();

  // level ticks on the window frame (so the kid can see it getting "full")
  for (let i = 1; i <= 4; i++) {
    const ty = iy + ih * (1 - (i / 5) * 0.92);
    g.fillStyle = level >= (i / 5) ? YELLOW : "rgba(80,60,140,0.35)";
    g.beginPath(); g.arc(ix + iw + s * 0.022, ty, s * 0.009, 0, 7); g.fill();
  }

  // chrome handle (pressed down during the flush)
  const hx = x + s * 0.02, hy = y + h * 0.16;
  const press = flushT >= 0 && flushT < 0.45 ? -0.55 : 0;
  g.save(); g.translate(hx, hy); g.rotate(press);
  g.fillStyle = lin(g, 0, -s * 0.012, 0, s * 0.012, [[0, "#f5f7fb"], [0.5, "#aeb6c8"], [1, "#e2e6ef"]]);
  rr(g, -s * 0.085, -s * 0.011, s * 0.09, s * 0.022, s * 0.011); g.fill();
  g.beginPath(); g.arc(0, 0, s * 0.017, 0, 7); g.fill();
  g.restore();
}

function bowl(g, cx, rimY, w, floorY, s, t, flushT) {
  // pedestal
  const pw = s * 0.2;
  g.fillStyle = PORCELAIN(g, cx - pw / 2, cx + pw / 2);
  g.beginPath();
  g.moveTo(cx - pw * 0.42, rimY + s * 0.16);
  g.quadraticCurveTo(cx - pw * 0.5, floorY - s * 0.02, cx - pw * 0.62, floorY);
  g.lineTo(cx + pw * 0.62, floorY);
  g.quadraticCurveTo(cx + pw * 0.5, floorY - s * 0.02, cx + pw * 0.42, rimY + s * 0.16);
  g.closePath(); g.fill();
  // bowl body
  g.fillStyle = PORCELAIN(g, cx - w / 2, cx + w / 2);
  g.beginPath();
  g.moveTo(cx - w / 2, rimY);
  g.bezierCurveTo(cx - w / 2, rimY + s * 0.15, cx - w * 0.28, rimY + s * 0.21, cx - pw * 0.4, rimY + s * 0.21);
  g.lineTo(cx + pw * 0.4, rimY + s * 0.21);
  g.bezierCurveTo(cx + w * 0.28, rimY + s * 0.21, cx + w / 2, rimY + s * 0.15, cx + w / 2, rimY);
  g.closePath(); g.fill();
  g.strokeStyle = "rgba(60,40,120,0.2)"; g.lineWidth = s * 0.004; g.stroke();
  // seat (pastel ring) and the water inside
  const rw = w / 2, rh = s * 0.075;
  g.fillStyle = lin(g, cx - rw, 0, cx + rw, 0, [[0, "#ffc2dc"], [0.4, "#ffe3ef"], [1, "#f7a8ca"]]);
  g.beginPath(); g.ellipse(cx, rimY, rw * 1.03, rh * 1.05, 0, 0, 7); g.fill();
  g.fillStyle = "#e8e3f7";
  g.beginPath(); g.ellipse(cx, rimY, rw * 0.8, rh * 0.72, 0, 0, 7); g.fill();
  g.save();
  g.beginPath(); g.ellipse(cx, rimY + rh * 0.06, rw * 0.7, rh * 0.6, 0, 0, 7); g.clip();
  g.fillStyle = lin(g, 0, rimY - rh, 0, rimY + rh, [[0, "#9be0ff"], [1, "#3aa8f0"]]);
  g.fillRect(cx - rw, rimY - rh, rw * 2, rh * 2);
  // gentle ripples, a big swirl while flushing
  if (flushT >= 0) {
    const k = 1 - Math.abs(flushT * 2 - 1); // swirl strength up then down
    for (let arm = 0; arm < 4; arm++) {
      g.beginPath();
      for (let i = 0; i < 60; i++) {
        const r = (1 - i / 60), a = i * 0.22 + arm * (Math.PI / 2) + t * 14;
        g.lineTo(cx + Math.cos(a) * r * rw * 0.68, rimY + rh * 0.06 + Math.sin(a) * r * rh * 0.58);
      }
      g.strokeStyle = `rgba(255,255,255,${0.75 * k})`; g.lineWidth = s * 0.007; g.stroke();
    }
    // the dark drain hole opening in the middle
    g.fillStyle = `rgba(20,60,120,${0.6 * k})`;
    g.beginPath(); g.ellipse(cx, rimY + rh * 0.1, rw * 0.12 * k, rh * 0.1 * k, 0, 0, 7); g.fill();
  } else {
    g.strokeStyle = "rgba(255,255,255,0.45)"; g.lineWidth = s * 0.003;
    for (let i = 0; i < 2; i++) {
      const r = ((t * 0.25 + i * 0.5) % 1);
      g.globalAlpha = 1 - r;
      g.beginPath(); g.ellipse(cx, rimY + rh * 0.08, rw * 0.6 * r, rh * 0.5 * r, 0, 0, 7); g.stroke();
      g.globalAlpha = 1;
    }
  }
  g.restore();
  // splash droplets at the start of the flush
  if (flushT >= 0 && flushT < 0.6) {
    for (let i = 0; i < 14; i++) {
      const a = -Math.PI * (0.15 + 0.7 * ((i * 0.61) % 1));
      const k = flushT / 0.6, v = s * (0.12 + (i % 4) * 0.04);
      const px = cx + Math.cos(a) * v * k * 1.3, py = rimY + Math.sin(a) * v * k + s * 0.5 * k * k;
      g.fillStyle = `rgba(127,211,255,${1 - k})`;
      g.beginPath(); g.arc(px, py, s * 0.009, 0, 7); g.fill();
    }
  }
  // highlight on the porcelain
  g.fillStyle = "rgba(255,255,255,0.6)";
  g.beginPath(); g.ellipse(cx - w * 0.3, rimY + s * 0.07, s * 0.012, s * 0.04, 0.4, 0, 7); g.fill();
}

function face(g, cx, cy, s, t, phase, fillP, flushT) {
  const ex = s * 0.065, er = s * 0.024;
  // filling: keeps glancing up at the tank, more worried (and more often) as it fills;
  // flushing: wide-eyed; ready: happy
  const worry = phase === "filling" ? fillP : 0;
  const blink = (t % 3.7) < 0.14;
  const lid = blink ? 1 : 0;
  // gaze: mostly up toward the tank, with nervous side glances that speed up with the worry
  const glance = Math.sin(t * (0.7 + 2.5 * worry));
  const lookUp = phase === "filling" ? er * (0.15 + 0.35 * worry) * (0.6 + 0.4 * Math.max(0, Math.sin(t * 0.9))) : 0;
  for (const side of [-1, 1]) {
    const x = cx + side * ex, y = cy;
    if (phase === "ready") {
      // happy closed-eye arcs
      g.strokeStyle = "#2a1d5c"; g.lineWidth = s * 0.008; g.lineCap = "round";
      g.beginPath(); g.arc(x, y + er * 0.3, er * 0.8, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
      continue;
    }
    const big = phase === "flushing" ? 1.25 : 1;
    g.fillStyle = "#fff"; g.beginPath(); g.ellipse(x, y, er * big, er * 1.15 * big, 0, 0, 7); g.fill();
    g.strokeStyle = "rgba(42,29,92,0.4)"; g.lineWidth = s * 0.003; g.stroke();
    const look = phase === "flushing" ? Math.sin(t * 12) * er * 0.35 : glance * er * (0.2 + 0.15 * worry);
    const py = y + er * 0.15 - lookUp;
    g.fillStyle = "#2a1d5c"; g.beginPath(); g.arc(x + look, py, er * 0.55 * big, 0, 7); g.fill();
    g.fillStyle = "#fff"; g.beginPath(); g.arc(x + look + er * 0.2, py - er * 0.25, er * 0.18, 0, 7); g.fill();
    // worried eyebrows: tilt up toward the middle and rise as the tank fills
    if (worry > 0.05) {
      g.strokeStyle = "#2a1d5c"; g.lineWidth = s * 0.006; g.lineCap = "round";
      const by = y - er * (1.45 + 0.3 * worry), tilt = er * 0.6 * worry;
      g.beginPath(); g.moveTo(x + side * er * 0.9, by + tilt * 0.4); g.lineTo(x - side * er * 0.7, by - tilt); g.stroke();
    }
    if (lid > 0) { // eyelid
      g.save(); g.beginPath(); g.ellipse(x, y, er * 1.05, er * 1.2, 0, 0, 7); g.clip();
      g.fillStyle = "#e6e0f6"; g.fillRect(x - er * 1.2, y - er * 1.3, er * 2.4, er * 2.5 * lid);
      g.restore();
    }
  }
  // cheeks
  g.fillStyle = "rgba(255,95,162,0.35)";
  for (const side of [-1, 1]) { g.beginPath(); g.ellipse(cx + side * ex * 1.7, cy + er * 1.3, er * 0.8, er * 0.5, 0, 0, 7); g.fill(); }
  // mouth
  g.strokeStyle = "#2a1d5c"; g.lineWidth = s * 0.007; g.lineCap = "round";
  const my = cy + er * 1.9;
  if (phase === "flushing") {
    g.fillStyle = "#2a1d5c"; g.beginPath(); g.ellipse(cx, my + er * 0.2, er * 0.45, er * 0.6, 0, 0, 7); g.fill();
  } else if (phase === "ready") {
    g.fillStyle = "#2a1d5c"; g.beginPath(); g.arc(cx, my - er * 0.2, er * 0.75, 0, Math.PI); g.fill();
    g.fillStyle = PINK; g.beginPath(); g.arc(cx, my + er * 0.2, er * 0.35, 0, Math.PI); g.fill();
  } else {
    // smile → flat → wobbly worried line as the tank fills
    if (fillP < 0.35) {
      g.beginPath(); g.arc(cx, my - er * 0.4, er * 0.5, Math.PI * 0.2, Math.PI * 0.8); g.stroke();
    } else {
      const amp = er * 0.15 * clamp((fillP - 0.35) / 0.4) ;
      g.beginPath();
      for (let i = 0; i <= 12; i++) {
        const x = cx - er * 0.55 + (i / 12) * er * 1.1;
        g.lineTo(x, my + Math.sin(i * 1.6 + t * 6) * amp);
      }
      g.stroke();
    }
    // a sweat drop when it's nearly full
    if (fillP > 0.6) {
      const k = (t * 0.6) % 1, dx = cx + ex * 1.9, dy = cy - er * 1.6 + k * er * 1.5;
      g.save(); g.globalAlpha = clamp((fillP - 0.6) * 4) * (1 - k * 0.6);
      g.fillStyle = "#9be0ff";
      g.beginPath(); g.moveTo(dx, dy - er * 0.6); g.quadraticCurveTo(dx + er * 0.45, dy, dx, dy + er * 0.35);
      g.quadraticCurveTo(dx - er * 0.45, dy, dx, dy - er * 0.6); g.fill();
      g.restore();
    }
  }
}

function ready(g, W, H, s, k, t) {
  const w = s * 0.5, h = s * 0.13;
  const bounce = Math.abs(Math.sin(t * 3.2)) * s * 0.025;
  const x = W / 2 - w / 2, y = H * 0.04 - bounce + s * 0.025;
  g.save();
  g.globalAlpha = k;
  g.shadowColor = YELLOW; g.shadowBlur = s * (0.04 + 0.03 * Math.sin(t * 5));
  rr(g, x, y + h * 0.14, w, h, h * 0.32); g.fillStyle = "#b8901a"; g.fill();
  rr(g, x, y, w, h, h * 0.32); g.fillStyle = YELLOW; g.fill();
  g.shadowBlur = 0;
  g.fillStyle = "#3a2a00"; g.beginPath();
  const cx = W / 2, cy = y + h / 2, a = h * 0.27;
  g.moveTo(cx - a * 0.7, cy - a); g.lineTo(cx + a, cy); g.lineTo(cx - a * 0.7, cy + a); g.closePath(); g.fill();
  g.restore();
  for (let i = 0; i < 12; i++) {
    const ang = i * 0.524 + t * 0.6, r = s * (0.42 + 0.03 * Math.sin(t * 2 + i));
    const px = W / 2 + Math.cos(ang) * r * 1.1, py = H * 0.5 + Math.sin(ang) * r * 0.85;
    sparkle(g, px, py, s * 0.016 * (1 + Math.sin(t * 6 + i)) * k, i % 3 === 0 ? PINK : i % 3 === 1 ? YELLOW : SKY);
  }
}

function sparkle(g, x, y, r, c) {
  if (r <= 0) return;
  g.save(); g.translate(x, y); g.fillStyle = c; g.beginPath();
  for (let i = 0; i < 8; i++) { const q = i % 2 ? r * 0.35 : r; const a = (i * Math.PI) / 4; g.lineTo(Math.cos(a) * q, Math.sin(a) * q); }
  g.closePath(); g.fill(); g.restore();
}
