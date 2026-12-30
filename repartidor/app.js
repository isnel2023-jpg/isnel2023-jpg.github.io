// Portal del repartidor. Todo se decide según en qué va el día: millas → ruta → entrega → fotos al grupo → millas.
// Lo que se hace sin señal (iniciar, entregar, fotos) se guarda en el teléfono y sube solo cuando vuelve.
(function () {
  "use strict";
  const API = "https://lion-entregas.lionsystems.workers.dev", app = document.getElementById("app"), $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const g = (k) => { try { return localStorage.getItem("entregas_" + k); } catch (e) { return null; } };
  const p = (k, v) => { try { v == null ? localStorage.removeItem("entregas_" + k) : localStorage.setItem("entregas_" + k, v); } catch (e) {} };
  const plata = (n) => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const num = (n) => Number(n || 0).toLocaleString("en-US");
  const hora = (m) => { m = Math.round(m); const h = Math.floor(m / 60) % 24, x = m % 60; return `${h % 12 || 12}:${String(x).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
  const horaT = (t) => new Date(t).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).toLowerCase();
  const tel = (t) => { const d = String(t || "").replace(/\D/g, ""); return d.length === 10 ? "1" + d : d; };
  const mapa = (d) => "https://www.google.com/maps/dir/?api=1&travelmode=driving&dir_action=navigate&destination=" + encodeURIComponent(d);
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

  let token = g("token"), R = null, tab = "hoy", pant = null, sel = null, tablero = null, cargado = {}, avisados = {};
  try { R = JSON.parse(g("ruta") || "null"); avisados = JSON.parse(g("avisados") || "{}"); } catch (e) {}

  let avisoT; function avisar(t, mal) { const a = $("aviso"); a.textContent = t; a.className = mal ? "mal" : ""; a.hidden = false; clearTimeout(avisoT); avisoT = setTimeout(() => (a.hidden = true), mal ? 7000 : 3500); }
  async function api(ruta, cuerpo, crudo) {
    let r;
    try { r = await fetch(API + ruta, { method: cuerpo === undefined ? "GET" : "POST", headers: { ...(token ? { authorization: "Bearer " + token } : {}), "content-type": crudo ? "image/jpeg" : "application/json" }, body: cuerpo === undefined ? undefined : crudo ? cuerpo : JSON.stringify(cuerpo) }); }
    catch (e) { throw Object.assign(new Error("No hay señal. Intenta otra vez en un momento."), { red: true }); }
    if (ruta.startsWith("/foto/") && cuerpo === undefined && r.ok) return r.blob();
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) { const e = Object.assign(new Error((j && j.error && j.error.message) || "El servidor no respondió. Intenta otra vez."), { code: j && j.error && j.error.code, status: r.status, red: !j || r.status >= 500 }); if (r.status === 401 && ruta !== "/entrar") { token = null; p("token", null); pintar(); } throw e; }
    return j;
  }

  // ---------- lo pendiente por subir (IndexedDB, porque lleva fotos)
  const base = new Promise((ok, no) => { const r = indexedDB.open("entregas", 1); r.onupgradeneeded = () => r.result.createObjectStore("cola", { keyPath: "n", autoIncrement: true }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const tienda = async (modo, f) => { const db = await base; return new Promise((ok, no) => { const t = db.transaction("cola", modo), r = f(t.objectStore("cola")); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); };
  let cola = [], subiendo = false;
  async function hacer(items) { for (const x of items) await tienda("readwrite", (s) => s.add({ t: Date.now(), ...x })); cola = await tienda("readonly", (s) => s.getAll()); subir(); }
  async function subir() {
    if (subiendo || !token) return; subiendo = true; let hubo = false;
    try {
      cola = await tienda("readonly", (s) => s.getAll());
      while (cola.length) {
        const x = cola[0];
        try { await api(x.ruta, x.foto ? x.foto : { ...x.cuerpo, t: x.t }, !!x.foto); }
        catch (e) { if (e.red || e.status === 401) break; avisar(e.message, true); }
        if (R && R.activa) R.activa.paradas = R.activa.paradas.map((o) => conCola(o, [x])); // para que la pantalla no retroceda mientras llega la ruta nueva
        await tienda("readwrite", (s) => s.delete(x.n)); cola = await tienda("readonly", (s) => s.getAll()); hubo = true;
      }
    } catch (e) {} finally { subiendo = false; }
    senal(); if (hubo && !cola.length) traer();
  }
  const senal = () => { const r = $("red"); r.hidden = !cola.length; r.textContent = `Subiendo ${cola.length}…`; };
  // Lo que ya hizo en el teléfono pero todavía no llegó al servidor
  function conCola(o, items = cola) {
    const x = { ...o, fotos: o.fotos || [] };
    for (const c of items) {
      if (c.foto && c.pago && c.orden === o.id) x.fotoPago = c.foto;
      else if (c.foto && c.orden === o.id) x.fotos = [...x.fotos, { local: c.foto, compartida: 0 }];
      if (c.ruta === "/foto/compartida" && c.cuerpo.ordenes.includes(o.id)) x.fotos = x.fotos.map((f) => ({ ...f, compartida: 1 }));
      if (!c.cuerpo || c.cuerpo.id !== o.id) continue;
      if (c.ruta === "/parada/iniciar") { x.estado = "en_camino"; x.salio = c.t; }
      if (c.ruta === "/parada/pago" && !(x.pago && x.pago.resp)) x.pago = { foto: "", resp: "", ...x.pago, t: c.t };
      if (c.ruta === "/parada/pagoresp" && !(x.pago && x.pago.resp)) x.pago = { ...x.pago, resp: c.cuerpo.resp };
      if (c.ruta === "/parada/entregada") Object.assign(x, { estado: "entregada", fin: c.t, recibio: c.cuerpo.recibio });
      if (c.ruta === "/parada/fallo") Object.assign(x, { estado: "fallida", fin: c.t, motivo: c.cuerpo.motivo });
    }
    return x;
  }
  // La parada donde está parado esperando que le digan si la orden ya se pagó
  const esperando = () => (R && R.activa ? R.activa.paradas.map((o) => conCola(o)).find((o) => o.estado === "en_camino" && !o.anulada && o.saldo > 0 && o.pago && o.pago.t && !o.pago.resp) : null);
  async function traer() {
    const saliendo = () => R && cola.some((c) => c.ruta === "/viaje/empezar"); // la salida todavía no llegó al servidor
    if (!token || saliendo()) return;
    const e = esperando();
    try { const n = await api("/ruta"); if (saliendo()) return; R = n; p("ruta", JSON.stringify(R)); if (e) { const o = R.activa && R.activa.paradas.find((x) => x.id === e.id); if (o && o.pago && o.pago.resp) avisar(o.pago.resp === "cash" ? `Recibe ${plata(o.saldo)} en cash.` : "Ya pagó. Entrega la orden."); } } catch (e) { if (!R) app.innerHTML = `<p class="nada">${esc(e.message)}</p><button class="btn" type="button" data-a="recargar">Intentar otra vez</button>`; return; }
    if (!pant && !tablero) pintar();
  }

  // ---------- fotos
  async function achicar(file) {
    const url = URL.createObjectURL(file), img = new Image(); img.src = url; await img.decode();
    let lado = 1280, q = 0.8, b;
    do { const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); b = await new Promise((ok) => c.toBlob(ok, "image/jpeg", q)); lado -= 250; q -= 0.1; } while (b && b.size > 9e5 && lado > 500);
    URL.revokeObjectURL(url); if (!b) throw new Error("Esa foto no se pudo leer. Toma otra."); return b;
  }
  const fotoPago = new Map(); // la foto del ramo que se manda al preguntar por el pago
  const fotos = new Map(), urls = new WeakMap(); // las fotos se bajan antes para que compartir funcione con un solo toque
  const urlDe = (b) => { if (!urls.has(b)) urls.set(b, URL.createObjectURL(b)); return urls.get(b); };
  async function blobDe(f) { if (f.local) return f.local; if (!fotos.has(f.id)) fotos.set(f.id, await api("/foto/" + f.id)); return fotos.get(f.id); }
  function ponerFotos() { app.querySelectorAll("img[data-f]").forEach((i) => { const o = hechas().find((x) => x.id === i.dataset.o), f = o && o.fotos[+i.dataset.f]; if (f) blobDe(f).then((b) => (i.src = urlDe(b))).catch(() => {}); }); app.querySelectorAll("img[data-pago]").forEach((i) => blobPago(buscar(i.dataset.pago)).then((b) => b && (i.src = urlDe(b))).catch(() => {})); }
  const botonFoto = (id, t, clase = "btn pri") => `<label class="${clase} foto">${t}<input type="file" accept="image/*" capture="environment" id="${id}"></label>`;

  // ---------- piezas
  const sello = (o) => `<span class="sello ${o.marca}">${esc(o.empresa)}</span>`;
  const hechas = () => { const act = (R.activa ? R.activa.paradas : []).map((o) => conCola(o)).filter((o) => ["entregada", "fallida"].includes(o.estado)), ids = act.map((o) => o.id); return [...R.hechas.filter((o) => !ids.includes(o.id)).map((o) => conCola(o)), ...act]; };
  const porMandar = () => hechas().filter((o) => o.estado === "entregada" && o.fotos.some((f) => !f.compartida));
  const cuandoPide = (o) => (o.hora ? "Pedido para " + (/^\d{1,2}:\d{2}$/.test(o.hora) ? hora(+o.hora.split(":")[0] * 60 + +o.hora.split(":")[1]) : o.hora) : "Sin hora fija");
  const chipPago = (o) => (["entregada", "fallida"].includes(o.estado) ? "" : o.saldo > 0 && !(o.pago && o.pago.resp === "pagado") ? `<span class="sello mal">Debe ${plata(o.saldo)}</span>` : '<span class="sello ok">Pagada</span>');
  // Cada orden de una lista se abre al tocarla, también antes de empezar el turno
  const fila = (o, num, cuerpo) => `<li><button class="abre" type="button" data-ver="${esc(o.id)}">${num}<span>${cuerpo}</span><span class="fl" aria-hidden="true">›</span></button></li>`;
  const lista = (ps) => `<ol class="par">${ps.map((o, i) => fila(o, `<span class="num ${o.estado === "entregada" ? "ok" : o.estado === "fallida" ? "mal" : ""}">${o.estado === "entregada" ? "✓" : i + 1}</span>`, `<b>${esc(o.zona || o.direccion)}</b>${o.llega != null ? ` · llegas ${hora(o.llega)}` : ""}<span class="mut ch">${esc(o.empresa)} · orden ${esc(o.no || "sin número")}<br>${esc(cuandoPide(o))}</span><span class="fila">${chipPago(o)}${o.tarde > 2 ? `<span class="sello mal">Vas justo: ${o.tarde} min tarde</span>` : ""}</span>`)).join("")}</ol>`;
  const datos = (v) => `<div class="datos"><div><b>${v.paradas.length}</b>${v.paradas.length === 1 ? "entrega" : "entregas"}</div><div><b>${hora(v.regresa)}</b>regresas</div></div>`;
  const ruta = (v, i) => `<div class="card pila"><div class="fila"><h2>Salida ${i + 1}</h2><span class="sello">Sal a las ${hora(v.sale)}</span></div>${datos(v)}${v.recogeGaby ? '<p class="nota">Primero recoge las flores de Gaby Flowers.</p>' : ""}${lista(v.paradas.map((o) => conCola(o)))}</div>`;
  const sinUbicar = (plan) => (plan.sin.length ? `<div class="card pila"><h2>Pregunta por estas</h2><p class="mut">No tienen una dirección clara, así que no están en la ruta.</p>${plan.sin.map((o) => `<p><b>${esc(o.empresa)} · orden ${esc(o.no)}</b><br><span class="mut">${esc(o.falta || "Falta la dirección del taller")}${o.direccion ? ": " + esc(o.direccion) : ""}</span></p><button class="btn sm" type="button" data-ver="${esc(o.id)}">Ver la orden</button>`).join("")}</div>` : "");

  // ---------- pantallas
  function entrar(msg) {
    $("cab").hidden = $("nav").hidden = true;
    app.innerHTML = `<form class="pila" id="fEntrar"><div><h1>Entregas</h1><p class="mut">Escribe la contraseña que te dieron.</p></div><input type="text" name="username" value="repartidor" autocomplete="username" hidden><label>Contraseña<input type="password" id="clave" autocomplete="current-password" required></label><p class="err" id="eErr" role="alert">${esc(msg || "")}</p><button class="btn pri">Entrar</button></form>`;
    $("fEntrar").onsubmit = async (e) => { e.preventDefault(); const b = e.target.querySelector("button"); b.disabled = true; try { token = (await api("/entrar", { clave: $("clave").value })).token; p("token", token); app.innerHTML = '<p class="nada">Cargando tus entregas…</p>'; await traer(); subir(); avisos().then(() => { if (R && !pant && !tablero) pintar(); }); } catch (x) { $("eErr").textContent = x.message; b.disabled = false; } };
  }
  // Millas del carro: foto → el número sale solo → confirma
  function pantMillas(cual, dia) {
    const t = tablero || (tablero = { cual, dia, n: "" }), ini = cual === "inicio";
    const titulo = ini ? "Foto de las millas" : dia ? "Falta cerrar el turno anterior" : "¿Con cuántas millas dejas el carro?";
    const texto = ini ? "Antes de la primera entrega, tómale una foto al tablero del carro. El número sale solo." : dia ? `El turno del ${fecha(dia)} quedó abierto. Toma la foto del tablero para cerrarlo.` : "Tómale una foto al tablero, con el carro prendido.";
    return `<section class="card"><h1>${titulo}</h1><p class="mut">${texto}</p>${t.url ? `<img class="ver" src="${t.url}" alt="Foto del tablero">` : ""}
      ${t.leyendo ? '<p class="nota">Leyendo el número…</p>' : t.foto ? `<label>${t.leido ? "Revisa que sea igual al del tablero" : "No pude leer el número. Escríbelo tú"}<input class="millas" id="mi" type="text" inputmode="numeric" autocomplete="off" maxlength="8" value="${t.n ? num(t.n) : ""}"></label>` : ""}
      <p class="err" id="mErr" role="alert">${esc(t.err || "")}</p>
      ${t.foto && !t.leyendo ? `<button class="btn ok" type="button" data-a="${t.confirmar ? "millasSi" : "millas"}">${t.confirmar ? "Sí, está bien" : ini ? "Está bien, empezar turno" : "Está bien, cerrar turno"}</button>${botonFoto("fTab", "Tomar otra foto", "btn sm")}` : t.leyendo ? "" : botonFoto("fTab", "📷 Tomar foto del tablero")}
      ${!ini && !dia ? '<button class="btn lnk" type="button" data-a="noCerrar">Volver, todavía no termino</button>' : ""}</section>`;
  }
  const fecha = (d) => new Date(d + "T12:00:00").toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" });

  function pantHoy() {
    const plan = R.plan, act = R.activa;
    if (R.previo && !R.previo.fin) return pantMillas("fin", R.previo.dia);
    if (!R.turno) return pantMillas("inicio") + (plan.viajes.length ? `<section><h2>Lo que tienes hoy</h2>${plan.viajes.map(ruta).join("")}</section>` : '<p class="nada">Todavía no hay entregas para hoy. Si entra una, aparece aquí.</p>') + sinUbicar(plan);
    if (R.turno.fin) return `<section class="card"><h1>Turno terminado</h1><p>Empezaste con <b>${num(R.turno.ini.mi)}</b> millas${R.turno.fin.mi ? ` y terminaste con <b>${num(R.turno.fin.mi)}</b>.</p><p class="hora">${num(R.turno.fin.mi - R.turno.ini.mi)}<small> millas hoy</small></p>` : ` y terminaste a las <b>${horaT(R.turno.fin.t)}</b>.</p>`}<p class="mut">Gracias. Descansa.</p></section>` + mandar();
    if (tablero && tablero.cual === "fin") return pantMillas("fin");
    if (act) {
      const ps = act.paradas.map((o) => conCola(o)), pend = ps.filter((o) => !o.anulada && ["pendiente", "en_camino"].includes(o.estado));
      if (pend.length) {
        const o = pend.find((x) => x.estado === "en_camino") || pend.find((x) => x.id === sel) || pend[0], n = ps.indexOf(o) + 1;
        return (o.estado === "en_camino" ? parada(o, n, ps.length) + mandar() : mandar() + parada(o, n, ps.length)) + (pend.length > 1 ? `<section class="card"><h2>Después sigues con</h2>${pend.filter((x) => x !== o).map((x) => `<div class="pila"><p><b>${esc(x.zona || x.direccion)}</b><br><span class="mut ch">${esc(x.empresa)} · orden ${esc(x.no)} · ${esc(cuandoPide(x))}</span></p><button class="btn sm" type="button" data-ver="${esc(x.id)}">Ver la orden</button>${o.estado === "pendiente" ? `<button class="btn sm" type="button" data-sel="${esc(x.id)}">Hacer esta primero</button>` : ""}</div>`).join("")}</section>` : "") + (ps.some((x) => x.anulada) ? `<p class="nota mal">Ya no hay que entregar: ${ps.filter((x) => x.anulada).map((x) => "orden " + esc(x.no)).join(", ")}. Devuelve esas flores al taller.</p>` : "");
      }
    }
    if (volviendo()) return mandar() + `<section class="card"><h1>Vuelve al warehouse</h1><p>Cuando llegues, toca el botón para anotar la hora.</p>${R.taller ? `<a class="btn pri" target="_blank" rel="noopener" href="${mapa(R.taller)}">Abrir Google Maps</a>` : ""}<button class="btn ok" type="button" data-a="llegue">🏠 Llegué al warehouse</button></section>`;
    const v = plan.viajes[0], falta = porMandar().length;
    if (v) {
      const min = v.sale - R.ahora, listo = (i) => cargado[v.paradas[i].id];
      return mandar() + `<section class="card"><p class="mut">${min > 1 ? "Tu próxima salida" : "Es hora de salir"}</p><p class="hora">${hora(v.sale)}</p>${min > 1 ? `<p class="mut">Faltan ${min >= 60 ? Math.floor(min / 60) + " h " : ""}${min % 60} min</p>` : ""}${min >= 20 ? `<p class="nota"><b>Mientras tanto, ayuda en el taller.</b> No salgas todavía.</p>${R.taller && hechas().length ? `<a class="btn sm" target="_blank" rel="noopener" href="${mapa(R.taller)}">Volver al taller en Google Maps</a>` : ""}` : ""}${datos(v)}
        ${v.recogeGaby ? `<p class="nota">Esta ruta empieza recogiendo las flores de Gaby Flowers.</p>${R.recogida ? `<a class="dir" target="_blank" rel="noopener" href="${mapa(R.recogida)}">${esc(R.recogida)}<small>Abrir en Google Maps</small></a>` : ""}` : ""}
        <h2>Sube esto al carro</h2><p class="mut ch">Márcalo cuando ya esté en el carro.</p><div>${v.paradas.map((o, i) => `<label class="chk"><input type="checkbox" data-carga="${esc(o.id)}" ${listo(i) ? "checked" : ""}><span>${esc(o.producto || "Flores")}${o.extras.length ? " + " + esc(o.extras.join(", ")) : ""}<br><span class="mut ch">${esc(o.empresa)} · orden ${esc(o.no || "sin número")}</span></span></label>`).join("")}</div>
        ${v.paradas.every((_, i) => listo(i)) ? `<a class="btn pri" target="_blank" rel="noopener" data-empezar="1" href="${mapa(v.paradas[0].direccion)}">🚗 Iniciar delivery</a><p class="mut ch">Tócalo cuando salgas del warehouse. Se abre Google Maps con la primera dirección.</p>` : '<button class="btn pri" type="button" disabled>🚗 Iniciar delivery</button>'}</section>
        <section class="card"><h2>El recorrido</h2>${lista(v.paradas)}</section>` + (plan.viajes.length > 1 ? `<section><h2>Más tarde</h2>${plan.viajes.slice(1).map((x, i) => ruta(x, i + 1)).join("")}</section>` : "") + sinUbicar(plan) + (R.ahora >= R.horario[1] - 60 ? '<button class="btn" type="button" data-a="cerrar">Terminar turno</button>' : "");
    }
    return mandar() + `<section class="card"><h1>${hechas().length ? "Entregas terminadas" : "No hay entregas por ahora"}</h1><p class="mut">${falta ? "Antes de irte a casa, manda las fotos al grupo y luego anota las millas del carro." : "Si entra una orden nueva, aparece aquí sola. Tu turno es hasta las " + hora(R.horario[1]) + "."}</p>${R.taller && hechas().length ? `<a class="btn" target="_blank" rel="noopener" href="${mapa(R.taller)}">Volver al taller en Google Maps</a>` : ""}<button class="btn pri" type="button" data-a="cerrar">Terminar turno</button></section>` + sinUbicar(plan);
  }
  // Orden que debe dinero: al llegar manda la foto del ramo, pregunta cómo es el pago y no entrega hasta que le respondan
  const quienes = (o, u = " o ") => ((R.contactos || {})[o.marca] || []).map((c) => c.nombre).join(u) || "la oficina";
  const msjPago = (o) => `Ya estoy aquí con la orden #${o.no} de ${o.empresa} (${o.cliente || o.recibe}). Esta es la foto del ramo. Debe ${plata(o.saldo)}. ¿Ya pagó o recibo cash?`;
  function pago(o) {
    const g = o.pago || {}, debe = `<p class="cobrar">ESTA ORDEN DEBE ${plata(o.saldo)}</p>`;
    if (g.resp === "pagado") return '<p class="nota bien"><b>✅ Ya pagó.</b> Puedes entregar la orden.</p>';
    if (g.resp === "cash") return `<p class="cobrar">RECIBE ${plata(o.saldo)} EN CASH</p><p class="nota">Recibe el dinero y después entrega las flores.${R.cashA ? ` Ese cash se lo entregas a ${esc(R.cashA)}.` : ""}</p>`;
    if (!g.t) return `${debe}<div class="pila"><h2>Cuando llegues, no la entregues todavía</h2><p>Tómale una foto al ramo y pregúntale a <b>${esc(quienes(o))}</b> cómo es el tema del pago.</p>${botonFoto("fPago", "📷 Ya llegué: foto del ramo")}</div>`;
    return `${debe}<div class="pila"><h2>Espera la respuesta. No la entregues todavía.</h2><img class="ver" data-pago="${esc(o.id)}" alt="Foto del ramo"><button class="btn pri" type="button" data-a="mandarPago" data-id="${esc(o.id)}">Mandar la foto a ${esc(quienes(o, " y "))}</button><p class="mut ch">Se abre para compartir: escoge WhatsApp y marca a ${esc(quienes(o, " y "))}. El mensaje ya va escrito.</p>${contactos(o.marca, msjPago(o))}
      <p class="mut">Si aprueban desde la oficina, aquí sale solo. Si te responden por teléfono, marca lo que te dijeron:</p><button class="btn" type="button" data-resp="pagado" data-id="${esc(o.id)}">Me dijeron que ya pagó</button><button class="btn" type="button" data-resp="cash" data-id="${esc(o.id)}">Me dijeron que reciba ${plata(o.saldo)} en cash</button>${botonFoto("fPago", "Tomar otra foto", "btn lnk")}</div>`;
  }
  const blobPago = async (o) => o.fotoPago || fotoPago.get(o.id) || (o.pago && o.pago.foto ? blobDe({ id: o.pago.foto }) : null);
  async function mandarPago(id) {
    const o = buscar(id), b = o.fotoPago || fotoPago.get(id) || (o.pago && fotos.get(o.pago.foto)), text = msjPago(o); // sin esperar la red: compartir solo funciona pegado al toque
    if (!b) return avisar("La foto todavía está cargando. Toca otra vez en un segundo.", true);
    const files = [new File([b], `orden-${o.no}.jpg`, { type: "image/jpeg" })];
    if (!navigator.canShare || !navigator.canShare({ files })) return avisar("Este teléfono no deja mandar la foto desde aquí. Usa el botón de WhatsApp y agrega la foto.", true);
    try { await navigator.share({ files, text }); } catch (e) { if (e.name !== "AbortError") avisar("No se pudo abrir WhatsApp. Intenta otra vez.", true); }
  }
  // El cash que recibió y todavía no ha entregado en la oficina
  function cash() {
    const dados = cola.filter((c) => c.ruta === "/cash").flatMap((c) => c.cuerpo.ids), xs = (R.cash || []).filter((x) => !dados.includes(x.id)); if (!xs.length) return "";
    return `<section class="card"><h2>💵 Tienes ${plata(xs.reduce((s, x) => s + x.monto, 0))} en cash</h2><p>Entrégaselo a <b>${esc(R.cashA || "la oficina")}</b>: ${xs.map((x) => `orden ${esc(x.no)}, ${plata(x.monto)}`).join("; ")}.</p><button class="btn" type="button" data-a="cash">Ya se lo entregué</button></section>`;
  }
  // Ya entregó todo lo de esta salida y falta que diga que llegó
  const volviendo = () => !cola.some((c) => c.ruta === "/viaje/llegue") && (R.activa ? R.activa.paradas.map((o) => conCola(o)).some((o) => o.salio) : !!R.vuelta);
  function parada(o, n, total) {
    const quien = o.recibe || o.cliente, yendo = o.estado === "en_camino", debe = o.saldo > 0, libre = !debe || (o.pago && o.pago.resp);
    return `<section class="card"><div class="fila"><span class="sello ok">Entrega ${n} de ${total}</span>${sello(o)}</div>
      <div><h1>${esc(quien || "Cliente")}</h1><p class="mut">Orden ${esc(o.no || "sin número")} · ${esc(cuandoPide(o))}</p></div>
      <p><b>${esc(o.producto || "Flores")}</b>${o.extras.length ? "<br>" + esc(o.extras.join(", ")) : ""}</p>
      ${debe && !yendo ? `<p class="cobrar">ESTA ORDEN DEBE ${plata(o.saldo)}</p><p class="mut">Al llegar, antes de entregarla, pregúntale a ${esc(quienes(o))} cómo es el tema del pago.</p>` : ""}
      ${o.aprox ? '<p class="nota mal">El mapa no encontró la dirección exacta. Llama antes de salir para confirmarla.</p>' : ""}
      ${yendo ? `<a class="dir" target="_blank" rel="noopener" href="${mapa(o.direccion)}">${esc(o.direccion)}<small>Abrir en Google Maps</small></a>` : `<p><b>${esc(o.direccion)}</b><br><span class="mut">${o.llega != null ? "Llegas a las " + hora(o.llega) : ""}</span></p>${avisar1(o)}<a class="btn pri" target="_blank" rel="noopener" data-iniciar="${esc(o.id)}" href="${mapa(o.direccion)}">🚗 Iniciar delivery</a><p class="mut ch">Se abre Google Maps con la dirección. Cuando llegues, vuelve aquí.</p>`}
      ${yendo ? `
      ${avisar1(o)}${debe ? pago(o) : ""}<h2>Al llegar</h2><ol class="pasos">${R.instrucciones.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
      ${libre ? `<button class="btn ok" type="button" data-a="entregar" data-id="${esc(o.id)}">Ya entregué</button>` : ""}<button class="btn lnk" type="button" data-a="fallo" data-id="${esc(o.id)}">No pude entregar</button>` : ""}<button class="btn sm" type="button" data-a="problema" data-id="${esc(o.id)}">⚠️ Tengo un problema</button></section>`;
  }
  // Mensajes ya escritos con los datos de la orden. Al que compró se le cuenta de su orden; a quien recibe no se le dice qué es, por si es sorpresa.
  function avisar1(o) {
    const c = tel(o.telCliente), r = tel(o.tel), otro = r && r !== c, nom = (s) => (s ? " " + s.split(" ")[0] : "");
    if (!c && !r) return '<p class="nota mal">Esta orden no tiene celular. Si hay algún problema, toca «Tengo un problema».</p>';
    const falta = o.min == null ? 0 : Math.max(5, Math.ceil((o.min - (o.estado === "en_camino" && o.salio ? (Date.now() - o.salio) / 60000 : 0)) / 5) * 5);
    const para = o.recibe && o.cliente && o.recibe !== o.cliente, prod = o.producto ? ` (${o.producto})` : "", n = o.no ? " #" + o.no : "";
    const cEs = `Hola${nom(o.cliente)} 🌹, te escribimos de ${o.empresa}. Tu orden${n}${prod} ya va en camino${para ? " para " + o.recibe : ""}. ${falta ? `Llegamos en aproximadamente ${falta} minutos, para que estés pendiente.` : "Llegamos en un rato, para que estés pendiente."}${o.saldo > 0 ? ` Queda un saldo de ${plata(o.saldo)} por pagar.` : ""}`;
    const cEn = `Hi${nom(o.cliente)} 🌹, this is ${o.empresa}. Your order${n}${prod} is on its way${para ? " to " + o.recibe : ""}. ${falta ? `We should arrive in about ${falta} minutes.` : "We should arrive soon."}${o.saldo > 0 ? ` There is a balance of ${plata(o.saldo)} due.` : ""}`;
    const rEs = `Hola${nom(o.recibe)}, te escribimos de ${o.empresa}. Vamos en camino con una entrega para ti. ${falta ? `Llegamos en aproximadamente ${falta} minutos, para que estés pendiente.` : "Llegamos en un rato."}`, rEn = `Hi${nom(o.recibe)}, this is ${o.empresa}. We're on our way with a delivery for you${falta ? `, arriving in about ${falta} minutes` : ""}.`;
    const wa = (t, m, txt, clase = "btn sm") => `<a class="${clase}" target="_blank" rel="noopener" data-avisado="${esc(o.id)}" href="https://wa.me/${t}?text=${encodeURIComponent(m)}">${txt}</a>`, ll = (t, txt) => `<a class="btn sm" href="tel:+${t}">📞 ${txt}</a>`;
    const ya = avisados[o.id];
    return `<div class="pila">${c ? wa(c, cEs, ya ? "Avisarle otra vez al cliente" : "💬 Avisarle al cliente por WhatsApp", ya ? "btn sm" : "btn ok") : wa(r, rEs, "💬 Avisarle por WhatsApp", ya ? "btn sm" : "btn ok")}${ya ? `<p class="mut ch">✓ Mensaje abierto a las ${horaT(ya)}</p>` : ""}
      <div class="${c && otro ? "dos" : ""}">${c ? ll(c, "Llamar al cliente") : ""}${otro || !c ? ll(r, "Llamar a quien recibe") : ""}</div>
      <details><summary>${otro && c ? "Escribirle a quien recibe, o en inglés" : "En inglés"}</summary><div class="pila">${otro && c ? wa(r, rEs, "A quien recibe") : ""}${c ? wa(c, cEn, "Al cliente, en inglés") : ""}${otro || !c ? wa(r, rEn, "A quien recibe, en inglés") : ""}</div></details></div>`;
  }
  // Avisos al celular con el portal cerrado. En iPhone solo existen si el portal está en la pantalla de inicio.
  const puedeAvisos = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window, esIphone = /iPhone|iPad/.test(navigator.userAgent);
  let conAvisos = true;
  const de64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  async function avisos(pedir) {
    if (!puedeAvisos) { conAvisos = false; return; }
    try {
      if (pedir && (await Notification.requestPermission()) !== "granted") { avisar("Los avisos quedaron bloqueados. Actívalos en los ajustes del celular.", true); return; }
      if (Notification.permission !== "granted") { conAvisos = false; return; }
      await navigator.serviceWorker.register("/repartidor/sw.js"); const reg = await navigator.serviceWorker.ready, { llave } = await api("/avisos/llave");
      let s = await reg.pushManager.getSubscription(); const igual = s && s.options.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey))) === btoa(String.fromCharCode(...de64(llave)));
      if (s && !igual) { await s.unsubscribe(); s = null; }
      if (!s) s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: de64(llave) });
      await api("/avisos/alta", { sub: s.toJSON(), prueba: !!pedir }); conAvisos = true; if (pedir) avisar("Avisos activados.");
    } catch (e) { conAvisos = !!e.red && conAvisos; if (pedir) avisar(e.red ? e.message : "No se pudieron activar los avisos en este celular.", true); }
  }
  const pideAvisos = () => (conAvisos ? "" : puedeAvisos ? '<section class="card"><h2>🔔 Activa los avisos</h2><p class="mut">Te avisamos cuántos deliveries tienes y cuándo salir, aunque el portal esté cerrado.</p><button class="btn pri" type="button" data-a="avisos">Activar avisos</button></section>' : esIphone ? '<section class="card"><h2>🔔 Para recibir avisos</h2><ol class="pasos"><li>En Safari, toca el botón de compartir (el cuadro con la flecha).</li><li>Escoge <b>Agregar a inicio</b>.</li><li>Abre <b>Entregas</b> desde tu pantalla de inicio y toca <b>Activar avisos</b>.</li></ol></section>' : "");
  // Lo primero que ve: cuántas tiene y si ya tiene que salir
  function resumen() {
    const act = R.activa ? R.activa.paradas.map((o) => conCola(o)).filter((o) => !o.anulada && ["pendiente", "en_camino"].includes(o.estado)) : [], v = R.plan.viajes[0], faltan = act.length + R.plan.viajes.reduce((n, x) => n + x.paradas.length, 0) + R.plan.sin.length, bien = hechas().filter((o) => o.estado === "entregada").length;
    if (R.turno && R.turno.fin) return "";
    const min = v && !act.length ? v.sale - R.ahora : null, tarde = v && !act.length ? Math.max(...v.paradas.map((x) => x.tarde || 0)) : 0;
    return `<p class="nota ${min != null && (min <= 10 || tarde > 2) ? "mal" : ""}"><b>${faltan ? `Hoy ${bien ? "te quedan" : "tienes"} ${plural(faltan, "delivery", "deliveries")}.` : bien ? "Ya terminaste los deliveries de hoy." : "Hoy no tienes deliveries por ahora."}</b>${bien ? ` Llevas ${plural(bien, "hecho", "hechos")}.` : ""}${min == null ? "" : tarde > 2 ? ` ¡Apura! Vas ${tarde} minutos tarde: sal ya.` : min <= 1 ? " ¡Apura! Ya es hora de salir." : min <= 10 ? ` ¡Apura! Sales en ${min} minutos.` : ` Sales a las ${hora(v.sale)}.`}</p>`;
  }
  // A quién llamar según la empresa de la orden
  const contactos = (m, texto) => { const xs = (R.contactos || {})[m] || []; return xs.length ? xs.map((c) => `<div class="pila"><b>${esc(c.nombre)}</b><div class="dos"><a class="btn sm" href="tel:+${tel(c.tel)}">📞 Llamar</a><a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/${tel(c.tel)}?text=${encodeURIComponent(texto)}">💬 WhatsApp</a></div></div>`).join("") : '<p class="nota mal">Falta poner el teléfono. Llama a la oficina.</p>'; };
  function pantProblema() {
    const o = pant.o; return `<section class="card"><h1>¿Tienes un problema?</h1><p>Esta orden es de <b>${esc(o.empresa)}</b>. Comunícate con ${((R.contactos || {})[o.marca] || []).map((c) => esc(c.nombre)).join(" o ") || "la oficina"}.</p>${contactos(o.marca, `Hola, tengo un problema con la orden #${o.no} de ${o.empresa} (${o.recibe || o.cliente}, ${o.direccion}): `)}<button class="btn lnk" type="button" data-a="volver">Volver</button></section>`;
  }
  const gasWa = (x) => { const G = R.gasolina; return `https://wa.me/${tel(G.tel)}?text=${encodeURIComponent(`Hola, ${R.nombre ? "soy " + R.nombre + ". " : ""}Necesito gasolina para el carro${x ? " (" + x.toLowerCase() + ")" : ""}. Son ${plata(G.monto)}.${G.zelle ? " Mi Zelle: " + G.zelle : ""}`)}`; };
  const pantGasolina = () => `<section class="card"><h1>⛽ Gasolina</h1><p>Avisa y te dan <b>${plata(R.gasolina.monto)}</b> para tanquear. ¿Para cuándo la necesitas?</p><p class="mut">Se abre WhatsApp con el mensaje escrito. Solo toca enviar.</p>${["Ahora mismo", "Hoy más tarde", "Para mañana"].map((x) => (R.gasolina.tel ? `<a class="btn" target="_blank" rel="noopener" data-gas="${x}" href="${gasWa(x)}">${x}</a>` : `<button class="btn" type="button" data-gas="${x}">${x}</button>`)).join("")}<button class="btn lnk" type="button" data-a="volver">Volver</button></section>`;
  function gasolina() {
    const G = R.gasolina; if (!G) return ""; const u = G.ultima, enCola = cola.some((c) => c.ruta === "/gasolina");
    if (enCola || (u && !u.dada)) return `<section class="card"><h2>⛽ Gasolina pedida</h2><p class="mut">${u && u.cuando ? esc(u.cuando) + ". " : ""}Ya sale en la oficina.</p>${G.tel ? `<a class="btn sm" target="_blank" rel="noopener" href="${gasWa(u && u.cuando)}">💬 Escribir otra vez por WhatsApp</a>` : contactos("abba", `Hola, necesito gasolina para el carro. Son ${plata(G.monto)}.`)}</section>`;
    return `${u ? `<p class="nota">⛽ Te dieron ${plata(u.monto)} para gasolina a las ${horaT(u.dada)}.</p>` : ""}<button class="btn sm" type="button" data-a="gasolina">⛽ Necesito gasolina</button>`;
  }
  function mandar() {
    const xs = porMandar(); if (!xs.length) return "";
    return `<section class="card"><h2>Manda las fotos al grupo</h2><p class="mut">Hazlo antes de seguir. Toca el botón, escoge WhatsApp y luego el grupo.</p>${xs.map((o) => { const gr = R.grupos[o.marca] || R.grupos.general; return `<div class="pila"><div class="fila">${sello(o)}<b>Orden ${esc(o.no)}</b></div><div class="min">${o.fotos.map((f, i) => `<img data-o="${esc(o.id)}" data-f="${i}" alt="Foto de la entrega">`).join("")}</div><button class="btn pri" type="button" data-mandar="${esc(o.id)}">Mandar al grupo de ${esc(o.empresa)}</button><div class="${gr ? "dos" : ""}">${gr ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(gr)}">Abrir el grupo</a>` : ""}<button class="btn sm" type="button" data-yamande="${esc(o.id)}">Ya la mandé</button></div></div>`; }).join("")}</section>`;
  }
  // La orden completa, solo para mirarla: no empieza el turno ni la salida
  const telBonito = (t) => { const d = tel(t); return d.length === 11 && d[0] === "1" ? `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}` : "+" + d; };
  function pantVer() {
    const o = buscar(pant.id), c = tel(o.telCliente), t = tel(o.tel), otro = t && t !== c, fin = ["entregada", "fallida"].includes(o.estado), viaje = [...R.plan.viajes, ...R.manana.viajes].find((v) => v.paradas.some((x) => x.id === o.id));
    const persona = (titulo, nombre, n, wa) => `<div class="pila"><p><span class="mut ch">${titulo}</span><br><b>${esc(nombre || "Sin nombre")}</b><br>${telBonito(n)}</p><div class="${wa ? "dos" : ""}"><a class="btn sm" href="tel:+${n}">📞 Llamar</a>${wa ? `<a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/${n}?text=${encodeURIComponent(`Hola${nombre ? " " + nombre.split(" ")[0] : ""}, te escribimos de ${o.empresa} por tu orden${o.no ? " #" + o.no : ""}. `)}">💬 WhatsApp</a>` : ""}</div></div>`;
    return `<button class="btn sm" type="button" data-a="volver">‹ Volver</button><section class="card"><div class="fila">${sello(o)}<span class="sello">Orden ${esc(o.no || "sin número")}</span></div>
      <div><h1>${esc(o.recibe || o.cliente || "Cliente")}</h1><p class="mut">${esc(cuandoPide(o))}</p></div>
      ${fin ? `<p class="nota ${o.estado === "entregada" ? "bien" : "mal"}">${o.estado === "entregada" ? `Entregada a las ${horaT(o.fin)}${o.recibio ? ". Recibió " + esc(o.recibio) : ""}.` : "No se entregó: " + esc(o.motivo)}</p>` : o.saldo > 0 && o.pago && o.pago.resp === "pagado" ? '<p class="nota bien"><b>✅ Ya pagó.</b> No cobres nada.</p>' : o.saldo > 0 ? `<p class="cobrar">ESTA ORDEN DEBE ${plata(o.saldo)}</p><p class="mut">Al llegar, antes de entregarla, pregúntale a ${esc(quienes(o))} cómo es el tema del pago.</p>` : '<p class="nota bien"><b>✅ No debe nada.</b> Solo entrégala.</p>'}
      ${viaje && !fin ? `<div class="datos"><div><b>${hora(viaje.sale)}</b>sales</div><div><b>${hora(viaje.paradas.find((x) => x.id === o.id).llega)}</b>llegas</div></div>` : ""}
      <p><b>${esc(o.producto || "Flores")}</b>${o.extras.length ? "<br>" + esc(o.extras.join(", ")) : ""}</p>
      ${o.direccion ? `<a class="dir" target="_blank" rel="noopener" href="${mapa(o.direccion)}">${esc(o.direccion)}<small>Ver en Google Maps</small></a>` : '<p class="nota mal">Falta la dirección. Pregúntala en la oficina.</p>'}
      ${o.aprox ? '<p class="nota mal">El mapa no encontró la dirección exacta. Llama antes de salir para confirmarla.</p>' : ""}</section>
      ${c || t ? `<section class="card"><h2>Teléfonos</h2>${c ? persona("Cliente, quien compró", o.cliente, c, true) : ""}${otro || !c ? persona("Quien recibe", o.recibe, t, false) : ""}</section>` : '<p class="nota mal">Esta orden no tiene celular.</p>'}
      <button class="btn sm" type="button" data-a="problema" data-id="${esc(o.id)}">⚠️ Tengo un problema</button>`;
  }
  function pantEntregar() {
    const o = pant.o;
    return `<section class="card"><h1>Entrega a ${esc(o.recibe || o.cliente || "cliente")}</h1><p class="mut">${esc(o.empresa)} · orden ${esc(o.no)}</p>
      ${pant.fotos.length ? `<div class="min">${pant.fotos.map((b) => `<img src="${urlDe(b)}" alt="Foto de la entrega">`).join("")}</div>${pant.fotos.length < 4 ? botonFoto("fEnt", "Agregar otra foto", "btn sm") : ""}` : botonFoto("fEnt", "📷 Foto del ramo entregado")}
      <label>¿Quién lo recibió?<input type="text" id="recibio" autocomplete="off" maxlength="80" value="${esc(pant.recibio)}"></label>
      ${o.saldo > 0 && o.pago && o.pago.resp === "cash" ? `<label>¿Cuánto cash recibiste? Debía ${plata(o.saldo)}<input type="text" inputmode="decimal" id="cobro" autocomplete="off" maxlength="8" value="${esc(pant.cobro)}"></label>` : ""}
      <p class="err" id="enErr" role="alert"></p><button class="btn ok" type="button" data-a="listo">Listo, entregado</button>
      ${pant.fotos.length ? "" : '<button class="btn lnk" type="button" data-a="sinFoto">No pude tomar foto</button>'}<button class="btn lnk" type="button" data-a="volver">Volver</button></section>`;
  }
  const pantFallo = () => `<section class="card"><h1>¿Qué pasó?</h1><p class="mut">Esta orden vuelve a la oficina para reprogramarla. Trae las flores de regreso.</p>${["No había nadie", "No contesta el teléfono", "La dirección está mal", "No la quiso recibir", "No pagó"].map((m) => `<button class="btn" type="button" data-motivo="${m}">${m}</button>`).join("")}<label>Otra cosa<input type="text" id="otro" maxlength="180"></label><button class="btn" type="button" data-a="otro">Guardar</button><button class="btn lnk" type="button" data-a="volver">Volver</button></section>`;
  const pantHechas = () => { const xs = hechas(); return mandar() + (xs.length ? `<section class="card"><h2>Hechas hoy</h2><ol class="par">${xs.map((o) => fila(o, `<span class="num ${o.estado === "entregada" ? "ok" : "mal"}">${o.estado === "entregada" ? "✓" : "✕"}</span>`, `<b>${esc(o.recibe || o.cliente)}</b> · ${horaT(o.fin)}<span class="mut ch">${esc(o.empresa)} · orden ${esc(o.no)}<br>${o.estado === "entregada" ? (o.recibio ? "Recibió " + esc(o.recibio) : "Entregada") + (o.sinFoto ? " · sin foto" : "") : "No se entregó: " + esc(o.motivo)}</span>`)).join("")}</ol></section>` : '<p class="nada">Aquí salen las entregas que vayas terminando.</p>'); };
  const pantAyuda = () => `<section class="card"><h1>Tu día, paso a paso</h1><ol class="pasos"><li>Al recibir el carro, toma la foto de las millas.</li><li>Cada salida es aparte: lleva solo las flores de esa salida y sal a la hora que marca.</li><li>Al terminar cada salida, vuelve al taller, toca <b>Llegué al warehouse</b> y ayuda hasta la próxima.</li><li>Avísale al cliente por WhatsApp: el mensaje ya sale escrito.</li><li>Toca <b>Iniciar delivery</b>: se abre Google Maps con la dirección.</li><li>Si la orden debe dinero, al llegar manda la foto del ramo y espera que te aprueben el pago.</li><li>Entrega, toma la foto y toca <b>Ya entregué</b>.</li><li>Manda la foto al grupo antes de seguir.</li><li>Al terminar, toma otra vez la foto de las millas.</li></ol></section><section class="card"><h2>Al entregar</h2><ol class="pasos">${R.instrucciones.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></section><section class="card"><h2>Si hay un problema con una orden de Gaby Flowers</h2>${contactos("gaby", "Hola, tengo un problema con una entrega de Gaby Flowers: ")}</section><section class="card"><h2>Si es de ABBA Roses</h2>${contactos("abba", "Hola, tengo un problema con una entrega de ABBA Roses: ")}</section><section class="card"><p class="mut">Tu turno es de ${hora(R.horario[0])} a ${hora(R.horario[1])}. Si te quedas sin señal, sigue normal: todo se guarda y sube solo.</p><button class="btn" type="button" data-a="salir">Salir de la cuenta</button></section>`;

  function pintar() {
    if (!token) return entrar(R ? "Entra otra vez para seguir." : "");
    if (!R) return;
    if (pant && pant.tipo === "ver" && !buscar(pant.id)) pant = null;
    $("cab").hidden = false; $("nav").hidden = !!pant; senal();
    $("cabT").textContent = R.nombre ? "Hola, " + R.nombre : "Entregas"; $("cabS").textContent = fecha(R.hoy);
    document.querySelectorAll("#nav button").forEach((b) => (b.dataset.ir === tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
    app.innerHTML = (R.plan.aviso ? `<p class="nota mal">${esc(R.plan.aviso)}</p>` : "") + (pant ? ({ entregar: pantEntregar, fallo: pantFallo, problema: pantProblema, ver: pantVer, gasolina: pantGasolina })[pant.tipo]() : tab === "manana" ? `<section><h1>Mañana</h1>${R.manana.viajes.length ? R.manana.viajes.map(ruta).join("") : '<p class="nada">Todavía no hay entregas para mañana.</p>'}</section>` + sinUbicar(R.manana) : tab === "hechas" ? pantHechas() : tab === "ayuda" ? pantAyuda() : resumen() + (R.activa || tablero ? "" : cash()) + pantHoy() + (R.activa && !tablero ? cash() : "") + pideAvisos() + (R.turno && !R.turno.fin && !tablero ? gasolina() : ""))
      + (R.google ? "" : '<footer>Distancias: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">reportar error del mapa</a></footer>');
    ponerFotos();
  }

  // ---------- acciones
  async function cerrarMillas(si) {
    const t = tablero, n = parseInt(String($("mi").value).replace(/\D/g, ""), 10); t.n = n || "";
    if (!n) { $("mErr").textContent = "Escribe las millas que marca el tablero."; return; }
    app.querySelectorAll(".btn").forEach((b) => (b.disabled = true));
    try {
      if (t.cual === "fin" && cola.length) { await subir(); if (cola.length) throw new Error("Todavía hay entregas subiendo. Espera a tener señal y toca otra vez."); }
      const r = await api(t.cual === "inicio" ? "/turno/inicio" : "/turno/fin", { millas: n, foto: t.foto, leido: t.leido, dia: t.dia, confirmar: !!si });
      tablero = null; avisar(t.cual === "inicio" ? "Turno empezado. ¡Buen día!" : `Listo: ${num(r.recorridas)} millas.`); await traer(); pintar(); scrollTo(0, 0);
    } catch (e) { t.err = e.message; t.confirmar = e.code === "confirmar"; if (["ya", "no"].includes(e.code)) { tablero = null; await traer(); } pintar(); }
  }
  async function terminar(sinFoto) {
    const o = pant.o; pant.recibio = $("recibio").value.trim(); if ($("cobro")) pant.cobro = $("cobro").value.trim();
    const debe = o.saldo > 0, enCash = debe && o.pago && o.pago.resp === "cash", cobro = enCash ? Number(pant.cobro.replace(/[$,\s]/g, "")) : 0;
    const falla = (m) => ($("enErr").textContent = m);
    if (!pant.fotos.length && !sinFoto) return falla("Falta la foto del ramo entregado.");
    if (!pant.recibio) return falla("Escribe quién lo recibió.");
    if (enCash && !(cobro > 0 && cobro < 1e4)) return falla("Escribe cuánto cash recibiste.");
    await hacer([...pant.fotos.map((b) => ({ ruta: "/foto?orden=" + encodeURIComponent(o.id), foto: b, orden: o.id })), { ruta: "/parada/entregada", cuerpo: { id: o.id, recibio: pant.recibio, metodo: enCash ? "Efectivo" : debe ? "Ya había pagado" : "", cobro, sinFoto: pant.fotos.length ? "" : "No pudo tomar foto" } }]);
    pant = null; sel = null; tab = "hoy"; avisar("Entrega guardada. Ahora manda la foto al grupo."); pintar(); scrollTo(0, 0);
  }
  async function fallo(m) { if (!m) return; await hacer([{ ruta: "/parada/fallo", cuerpo: { id: pant.o.id, motivo: m } }]); pant = null; sel = null; avisar("Guardado. La oficina ya lo puede ver."); pintar(); scrollTo(0, 0); }
  async function mandarFoto(id) {
    const o = hechas().find((x) => x.id === id), bs = o.fotos.map((f) => f.local || fotos.get(f.id)).filter(Boolean);
    const files = bs.map((b, i) => new File([b], `entrega-${o.no || i}-${i + 1}.jpg`, { type: "image/jpeg" })), text = `✅ Entregado · ${o.empresa} · Orden ${o.no}${o.recibio ? " · Recibió " + o.recibio : ""} · ${horaT(o.fin)}`;
    if (!files.length) return avisar("La foto todavía está cargando. Toca otra vez en un segundo.", true);
    if (!navigator.canShare || !navigator.canShare({ files })) return avisar("Este teléfono no deja mandar la foto desde aquí. Mándala desde WhatsApp y toca «Ya la mandé».", true);
    try { await navigator.share({ files, text }); await yaMande(id); } catch (e) { if (e.name !== "AbortError") avisar("No se pudo abrir WhatsApp. Intenta otra vez.", true); }
  }
  async function yaMande(id) { await hacer([{ ruta: "/foto/compartida", cuerpo: { ordenes: [id] } }]); pintar(); }
  const buscar = (id) => { const o = [...(R.activa ? R.activa.paradas : []), ...[R.plan, R.manana].flatMap((x) => [...x.viajes.flatMap((v) => v.paradas), ...x.sin]), ...R.hechas].find((x) => x.id === id); return o ? conCola(o) : null; };

  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button,a"); if (!b) return; const d = b.dataset;
    if (d.ver) { pant = { tipo: "ver", id: d.ver, alto: scrollY }; pintar(); scrollTo(0, 0); }
    else if (d.ir) { tab = d.ir; pintar(); scrollTo(0, 0); }
    else if (d.iniciar) { hacer([{ ruta: "/parada/iniciar", cuerpo: { id: d.iniciar } }]).then(pintar); } // el enlace abre Google Maps por su cuenta
    else if (d.avisado) { avisados = { ...Object.fromEntries(Object.entries(avisados).filter(([, t]) => Date.now() - t < 2 * 864e5)), [d.avisado]: Date.now() }; p("avisados", JSON.stringify(avisados)); setTimeout(pintar, 400); } // el enlace abre WhatsApp
    else if (d.gas) { setTimeout(() => { pant = null; pintar(); }, 300); await hacer([{ ruta: "/gasolina", cuerpo: { cuando: d.gas } }]); avisar("Listo, quedó pedida."); }
    else if (d.a === "avisos") { b.disabled = true; await avisos(true); pintar(); }
    else if (d.a === "mandarPago") mandarPago(d.id);
    else if (d.resp) { await hacer([{ ruta: "/parada/pagoresp", cuerpo: { id: d.id, resp: d.resp } }]); pintar(); }
    else if (d.a === "cash") { await hacer([{ ruta: "/cash", cuerpo: { ids: R.cash.map((x) => x.id) } }]); avisar("Listo, quedó anotado."); pintar(); }
    else if (d.a === "gasolina") { pant = { tipo: "gasolina" }; pintar(); scrollTo(0, 0); }
    else if (d.a === "problema") { pant = { tipo: "problema", o: buscar(d.id), de: pant }; pintar(); scrollTo(0, 0); }
    else if (d.sel) { sel = d.sel; pintar(); scrollTo(0, 0); }
    else if (d.mandar) mandarFoto(d.mandar);
    else if (d.yamande) yaMande(d.yamande);
    else if (d.motivo) fallo(d.motivo);
    else if (d.a === "otro") fallo($("otro").value.trim());
    else if (d.a === "millas") cerrarMillas(); else if (d.a === "millasSi") cerrarMillas(true);
    else if (d.a === "cerrar") { tablero = { cual: "fin", n: "" }; pintar(); scrollTo(0, 0); }
    else if (d.a === "noCerrar") { tablero = null; pintar(); }
    else if (d.a === "entregar") { pant = { tipo: "entregar", o: buscar(d.id), fotos: [], recibio: "", cobro: "" }; pant.recibio = pant.o.recibe || ""; pintar(); scrollTo(0, 0); }
    else if (d.a === "fallo") { pant = { tipo: "fallo", o: buscar(d.id) }; pintar(); scrollTo(0, 0); }
    else if (d.a === "volver") { const y = pant && pant.alto; pant = (pant && pant.de) || null; pintar(); scrollTo(0, y || 0); }
    else if (d.a === "listo") terminar(); else if (d.a === "sinFoto") terminar(true);
    else if (d.a === "recargar") traer();
    else if (d.empezar) { // el enlace abre Google Maps; la salida se guarda en el teléfono y sube sola, también sin señal
      const v = R.plan.viajes[0], ids = v.paradas.map((x) => x.id); R.plan.viajes = R.plan.viajes.slice(1); R.activa = { dia: R.hoy, ids, t: Date.now(), regresa: v.regresa, paradas: v.paradas }; R.vuelta = null; cargado = {};
      await hacer([{ ruta: "/viaje/empezar", cuerpo: { ids, boton: 1 } }, { ruta: "/parada/iniciar", cuerpo: { id: ids[0] } }]); pintar(); scrollTo(0, 0);
    }
    else if (d.a === "llegue") { R.vuelta = null; await hacer([{ ruta: "/viaje/llegue", cuerpo: {} }]); R.activa = null; avisar("Listo, quedó anotado que llegaste."); pintar(); scrollTo(0, 0); }
    else if (d.a === "salir") { if (cola.length) return avisar("Espera a que suba lo pendiente antes de salir.", true); try { const s = await (await navigator.serviceWorker.getRegistration("/repartidor/")).pushManager.getSubscription(); await api("/avisos/baja", { endpoint: s.endpoint }); await s.unsubscribe(); } catch (x) {} token = R = null; p("token", null); p("ruta", null); pintar(); }
  });
  document.addEventListener("change", async (e) => {
    const i = e.target;
    if (i.dataset.carga) { cargado[i.dataset.carga] = i.checked; return pintar(); }
    if (i.type !== "file" || !i.files[0]) return;
    let b; try { b = await achicar(i.files[0]); } catch (x) { return avisar("Esa foto no se pudo leer. Toma otra.", true); }
    if (i.id === "fEnt") { pant.recibio = $("recibio").value; if ($("cobro")) pant.cobro = $("cobro").value; pant.fotos.push(b); return pintar(); }
    if (i.id === "fPago") { const o = R.activa.paradas.map((o) => conCola(o)).find((x) => x.estado === "en_camino"); if (!o) return; fotoPago.set(o.id, b); await hacer([{ ruta: "/foto?tipo=pago&orden=" + encodeURIComponent(o.id), foto: b, orden: o.id, pago: 1 }, { ruta: "/parada/pago", cuerpo: { id: o.id } }]); return pintar(); }
    const t = tablero; Object.assign(t, { url: urlDe(b), leyendo: true, foto: null, leido: null, err: "", confirmar: false }); pintar();
    try { const r = await api("/millas/leer", b, true); Object.assign(t, { foto: r.foto, leido: r.leido, n: r.leido || "" }); } catch (x) { t.err = x.message; t.url = null; }
    t.leyendo = false; if (tablero === t) pintar();
  });
  document.addEventListener("input", (e) => { if (e.target.id !== "mi") return; const n = e.target.value.replace(/\D/g, ""); e.target.value = n ? num(n) : ""; if (tablero) { tablero.n = n; tablero.confirmar = false; } const b = app.querySelector('[data-a="millasSi"]'); if (b) { b.dataset.a = "millas"; b.textContent = "Está bien"; } });
  addEventListener("online", subir);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { subir(); traer(); } });
  setInterval(() => { if (document.hidden) return; if (cola.length) subir(); else traer(); }, 45000);
  setInterval(() => { if (!document.hidden && !cola.length && !pant && esperando()) traer(); }, 10000);

  (async () => { try { cola = await tienda("readonly", (s) => s.getAll()); } catch (e) {} pintar(); if (token) { await traer(); subir(); await avisos(); if (R && !pant && !tablero) pintar(); } })();
})();
