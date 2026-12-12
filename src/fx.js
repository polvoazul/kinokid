// Full-screen canvas particles: confetti, sparkles, fireworks. Runs only while busy.

const COLORS = ["#ff5fa2", "#ffd23f", "#3bceac", "#2bb5ff", "#8a4dff", "#ff8c42", "#ffffff"];
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

let canvas, ctx, dpr = 1;
let parts = [];
let running = false;

export function initFx(el) {
  canvas = el;
  ctx = canvas.getContext("2d");
  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
  };
  addEventListener("resize", resize);
  resize();
}

function add(p) {
  parts.push(p);
  if (!running) {
    running = true;
    requestAnimationFrame(loop);
  }
}

let last = 0;
function loop(t) {
  const dt = Math.min(0.05, (t - (last || t)) / 1000);
  last = t;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  const next = [];
  for (const p of parts) {
    p.life -= dt;
    if (p.life <= 0) {
      if (p.onDie) p.onDie(p);
      continue;
    }
    p.vy += p.g * dt;
    p.vx *= 1 - p.drag * dt;
    p.vy *= 1 - p.drag * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.vr * dt;
    const a = Math.min(1, p.life / p.fade);
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    if (p.shape === "rect") {
      // fake 3D flutter
      ctx.scale(1, Math.abs(Math.cos(p.rot * 1.7)) + 0.15);
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, (p.size * 2) / 3);
    } else if (p.shape === "star") {
      star(p.size);
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    next.push(p);
  }
  ctx.globalAlpha = 1;
  parts = next; // particles added by onDie were appended to `parts` and iterated above
  if (parts.length) requestAnimationFrame(loop);
  else {
    running = false;
    last = 0;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
  }
}

function star(s) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? s * 0.22 : s * 0.55;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
}

const base = (o) => ({ vx: 0, vy: 0, g: 0, drag: 0, rot: 0, vr: 0, size: 8, life: 1, fade: 0.5, shape: "dot", color: "#fff", ...o });

/** Confetti burst from (x, y). */
export function confetti(x = innerWidth / 2, y = innerHeight / 2, n = 160, power = 900) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, Math.PI * 2);
    const s = rand(0.3, 1) * power;
    add(base({
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - power * 0.3, g: 900, drag: 2.2,
      rot: rand(0, 6), vr: rand(-12, 12), size: rand(8, 16), life: rand(2.2, 3.8), fade: 0.8,
      shape: Math.random() < 0.8 ? "rect" : "star", color: pick(COLORS),
    }));
  }
}

/** Confetti falling from the top edge. */
export function confettiRain(n = 120) {
  for (let i = 0; i < n; i++) {
    add(base({
      x: rand(0, innerWidth), y: rand(-200, -10), vx: rand(-60, 60), vy: rand(80, 260), g: 120, drag: 0.4,
      rot: rand(0, 6), vr: rand(-8, 8), size: rand(8, 15), life: rand(4, 7), fade: 1, shape: "rect", color: pick(COLORS),
    }));
  }
}

/** Little twinkles around a point (spin feedback). */
export function sparkle(x, y, n = 6, spread = 120) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, Math.PI * 2);
    const s = rand(40, 160);
    add(base({
      x: x + Math.cos(a) * spread * rand(0.6, 1), y: y + Math.sin(a) * spread * rand(0.6, 1),
      vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 3, vr: rand(-6, 6), size: rand(10, 22),
      life: rand(0.5, 1), fade: 0.4, shape: "star", color: pick(["#ffd23f", "#fff", "#ff5fa2"]),
    }));
  }
}

/** One firework: rocket up from the bottom, then bursts. onBang lets the caller play a sound. */
export function firework(onBang) {
  const x = rand(innerWidth * 0.15, innerWidth * 0.85);
  const ty = rand(innerHeight * 0.12, innerHeight * 0.45);
  const color = pick(COLORS);
  const vy = -Math.sqrt(2 * 600 * (innerHeight - ty)); // reach ty under g=600
  add(base({
    x, y: innerHeight + 10, vy, g: 600, size: 6, life: Math.abs(vy) / 600, fade: 0.05, color: "#fff",
    onDie: (p) => {
      onBang && onBang();
      for (let i = 0; i < 70; i++) {
        const a = (i / 70) * Math.PI * 2;
        const s = rand(150, 380);
        parts.push(base({
          x: p.x, y: p.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, g: 220, drag: 1.6,
          size: rand(4, 8), life: rand(1, 1.8), fade: 0.8, color: Math.random() < 0.2 ? "#fff" : color,
        }));
      }
    },
  }));
}

export function clearFx() {
  parts = [];
}
