// Poster element: the image if there is one, otherwise a colourful title card.

function hue(str) {
  let h = 0;
  for (const c of str) h = (h * 31 + c.codePointAt(0)) % 360;
  return h;
}

export function movieColor(movie) {
  return movie.color || `hsl(${hue(movie.title)} 80% 60%)`;
}

function placeholder(movie) {
  const d = document.createElement("div");
  d.className = "poster-fallback";
  d.style.setProperty("--c", movieColor(movie));
  const e = document.createElement("div");
  e.className = "poster-emoji";
  e.textContent = movie.emoji || "🎬";
  const t = document.createElement("div");
  t.className = "poster-title";
  t.textContent = movie.title;
  d.append(e, t);
  return d;
}

export function posterEl(movie, extraClass = "") {
  const wrap = document.createElement("div");
  wrap.className = `poster ${extraClass}`.trim();
  if (movie.posterUrl) {
    const img = document.createElement("img");
    img.alt = movie.title;
    img.draggable = false;
    img.src = movie.posterUrl;
    img.onerror = () => img.replaceWith(placeholder(movie));
    wrap.append(img);
  } else {
    wrap.append(placeholder(movie));
  }
  return wrap;
}
