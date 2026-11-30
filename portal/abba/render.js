// Motor de las hojas de ABBA Roses (factura -C, producción -P y carta térmica).
// Reproduce plantillas/render.py y plantillas/carta.py del chat de órdenes, pero en el navegador.
(function(){
"use strict";
// la plantilla original (parts.js) define en global: st, LOGO, sheet(), fFecha(), esc()
const T = { sheet: (k) => sheet(k), fFecha: (v) => fFecha(v), esc: (x) => esc(x) }; // funciones de parts.js
function build(kind, s, colab){
  st = s;
  const root = document.getElementById("root");
  root.innerHTML = T.sheet(kind);
  const esc = T.esc, fFecha = T.fFecha;
  // ---- ajustes que hacía render.py ----
  if (kind === "prod") {
    const sh = root.querySelector(".sheet"); const h = [...sh.querySelectorAll("h3")].find(x => /Pedido/.test(x.textContent)); const kv = h.nextElementSibling;
    const hero = document.createElement("div"); hero.className = "hero";
    const ex = st.extrasNo ? "<div class=hx>Sin extras</div>" : (String(st.extras||"").trim() ? `<div class=hx>Extras: ${esc(st.extras)}</div>` : "");
    const ci = st.cintaNo ? "" : `<div class=hx>Cinta: “${esc(st.cinta)}”</div>`;
    hero.innerHTML = `<div class=hq>${esc(st.cantidad)} ${esc((st.flores||"rosas").toLowerCase())} ${esc(st.colorRosas)}</div>
      <div class=hp>Papel ${esc(st.papel)} · ${esc(st.presentacion)}</div>
      <div class=hl><span>Tener listo</span>${esc(st.listoTexto || fFecha(st.fechaHora))}</div>${ex}${ci}`;
    h.replaceWith(hero); kv.remove();
  }
  if (st.fechaTexto) root.querySelectorAll(".sheet .kv div").forEach(d => { const k = d.querySelector(".k"); if (k && /^(Recogida|Entrega)$/.test(k.textContent.trim())) d.querySelector(".v").textContent = st.fechaTexto; });
  if (colab) { const sh = root.querySelector(".sheet"); [...sh.querySelectorAll("h3")].forEach(h => { if (/Costo/.test(h.textContent)) { const n = h.nextElementSibling; h.remove(); n && n.remove(); } });
    const ft = sh.querySelector(".ft"); if (ft) ft.innerHTML = "<span>ABBA Roses · Orden para armar</span><span>abbaroses.com</span>"; }
  return root.querySelector(".sheet");
}
// html2canvas no dibuja bien un SVG con data URI: el logo se pasa antes a PNG
let logoPng = null;
async function logoAsPng(){
  if (logoPng) return logoPng;
  const img = new Image(); img.src = LOGO; await img.decode();
  const w = img.naturalWidth || 1244, h = img.naturalHeight || 492, k = 760 / w;
  const cv = document.createElement("canvas"); cv.width = Math.round(w * k * 2); cv.height = Math.round(h * k * 2);
  const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
  return (logoPng = cv.toDataURL("image/png"));
}
async function shot(el, scale, w, h){
  const li = el.querySelector(".hd img"); if (li) { li.src = await logoAsPng(); await li.decode().catch(() => {}); }
  await document.fonts.ready;
  return html2canvas(el, { scale, backgroundColor: "#ffffff", useCORS: true, logging: false, width: w, height: h, windowWidth: Math.max(900, w || 0) });
}
// Hoja tamaño carta (factura o producción). Devuelve un canvas.
async function renderSheet(s, kind){
  const el = build(kind === "C" ? "cli" : "prod", s, kind !== "C");
  return shot(el, 2);
}
// ---- carta térmica 4x6 vertical (carta.py) ----
const escH = (x) => String(x || "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
const EMO = /[\u{1F000}-\u{1FAFF}☀-➿️‍❤]/gu;
function clean(c){ const o = { ...c };
  for (const k of ["saludo","cuerpo","firma","versiculo"]) o[k] = String(o[k]||"").replace(/Jehov[aá]|Yahweh/g, "el Señor").replace(/JEHOV[AÁ]/g, "DIOS");
  for (const k of ["saludo","cuerpo","firma"]) o[k] = String(o[k]||"").replace(EMO, "").replace(/[ \t]+(?=\n|$)/g, "").trim();
  return o; }
function cardHTML(c, size){
  const body = c.cuerpo.split("\n").filter(x => x.trim()).map(x => `<p>${escH(x).replace(/\|/g, "<br>")}</p>`).join("");
  const sal = c.saludo ? `<div class=sal>${escH(c.saludo).replace(/\|/g, "<br>")}</div>` : "";
  const firma = (c.firma||"").split("\n").filter(x => x.trim()).map(x => `<div class=firma>${escH(x).replace(/\|/g, "<br>")}</div>`).join("");
  const vs = String(c.versiculo||"").trim() ? `<div class=vs><div class=rule></div><div class=v>“${escH(c.versiculo).replace(/\|/g, "<br>")}”</div><div class=cita>${escH(c.cita)}</div></div>` : (c.cita ? `<div class=vs><div class=cita>${escH(c.cita)}</div></div>` : "");
  return `<div class=card style="--s:${size}pt;--s1:${size+1}pt"><div class=frame id=card><img class=logo src="logo_thermal.svg" alt=""><div class=mid>${sal}<div class=body>${body}</div>${firma}</div>${vs}</div></div>`;
}
async function renderCard(c0){
  const c = clean(c0), box = document.getElementById("root"); let size = Number(c.size) || 13, fits = false;
  while (true) {
    box.innerHTML = cardHTML(c, size); await document.fonts.ready; await new Promise(r => setTimeout(r, 30));
    const f = document.getElementById("card"); fits = f.scrollHeight <= f.clientHeight + 1;
    if (fits || size <= 10) break; size -= 0.5;
  }
  const cv = await shot(box.querySelector(".card"), 3);
  return { canvas: cv, size, fits };
}
window.ABBA = { renderSheet, renderCard, ready: true };
})();
