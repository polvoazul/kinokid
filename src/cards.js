// Printable fold-over cards: poster on one half (faces the kid), marker on the other
// half (faces the camera). Print, cut, fold on the dashed line, glue.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function cardsHtml(movies, svgs, { posterSrc, colorOf, dictionary }) {
  const cards = movies
    .map((m) => {
      const svg = svgs[m.id];
      const src = posterSrc(m);
      const poster = src
        ? `<img src="${esc(src)}" alt="">`
        : `<div class="ph" style="background:${esc(colorOf(m))}"><span>${esc(m.emoji || "🎬")}</span></div>`;
      return `
      <div class="pair">
        <div class="half front">${poster}<div class="name">${esc(m.title)}</div></div>
        <div class="half back">
          <div class="marker">${svg || `<div class="bad">id ${m.id} is not in ${esc(dictionary)}</div>`}</div>
          <div class="meta">#${m.id} · ${esc(m.title)}</div>
        </div>
      </div>`;
    })
    .join("");

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Movie Cards – print me</title>
<style>
  @page { size: A4 portrait; margin: 8mm; }
  * { box-sizing: border-box; }
  body { background: #fff; font-family: ui-rounded, "Arial Rounded MT Bold", "Nunito", system-ui, sans-serif; margin: 0; color: #222; }
  .help { max-width: 16cm; margin: 1cm auto; padding: .6cm .8cm; background: #fff6d6; border-radius: 12px; line-height: 1.5; }
  .help button { font: inherit; font-size: 1.1em; padding: .3em 1em; border-radius: 999px; border: 0; background: #8a4dff; color: #fff; cursor: pointer; }
  .sheet { display: flex; flex-direction: column; align-items: center; gap: 5mm; }
  .pair { display: flex; width: 150mm; height: 90mm; break-inside: avoid; page-break-inside: avoid; border: 0.3mm solid #bbb; }
  .half { width: 75mm; height: 100%; position: relative; overflow: hidden; }
  .front { border-right: 0.5mm dashed #888; background: #eee; }
  .front img, .front .ph { width: 100%; height: 100%; object-fit: cover; display: flex; align-items: center; justify-content: center; }
  .front .ph span { font-size: 28mm; }
  .front .name { position: absolute; left: 0; right: 0; bottom: 0; padding: 2mm 3mm; font-size: 5mm; font-weight: 800; color: #fff;
                 background: linear-gradient(transparent, rgba(0,0,0,.75)); text-align: center; }
  .back { display: flex; flex-direction: column; align-items: center; justify-content: center; background: #fff; }
  .marker { width: 62mm; height: 62mm; }
  .marker svg { width: 100%; height: 100%; display: block; shape-rendering: crispEdges; }
  .meta { margin-top: 3mm; font-size: 3.5mm; color: #666; }
  .bad { color: #c00; padding: 1cm; }
  @media print { .help { display: none; } body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style></head>
<body>
  <div class="help">
    <b>How to make the cards</b><br>
    1. Print this page (A4, 100% scale; markers need white space around them).<br>
    2. Cut each card out along the solid border.<br>
    3. Fold on the dashed line and glue the halves back to back (thick paper or cardboard inside makes them sturdy).<br>
    The poster side faces your kid, the black-and-white pattern faces the camera.<br><br>
    <button onclick="print()">🖨️ Print</button>
  </div>
  <div class="sheet">${cards}</div>
</body></html>`;
}
