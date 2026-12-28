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

  let token = g("token"), R = null, tab = "hoy", pant = null, sel = null, tablero = null, cargado = {};
  try { R = JSON.parse(g("ruta") || "null"); } catch (e) {}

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
        await tienda("readwrite", (s) => s.delete(x.n)); cola = await tienda("readonly", (s) => s.getAll()); hubo = true;
      }
    } catch (e) {} finally { subiendo = false; }
    senal(); if (hubo && !cola.length) traer();
  }
  const senal = () => { const r = $("red"); r.hidden = !cola.length; r.textContent = `Subiendo ${cola.length}…`; };
  // Lo que ya hizo en el teléfono pero todavía no llegó al servidor
  function conCola(o) {
    const x = { ...o, fotos: o.fotos || [] };
    for (const c of cola) {
      if (c.foto && c.orden === o.id) x.fotos = [...x.fotos, { local: c.foto, compartida: 0 }];
      if (c.ruta === "/foto/compartida" && c.cuerpo.ordenes.includes(o.id)) x.fotos = x.fotos.map((f) => ({ ...f, compartida: 1 }));
      if (!c.cuerpo || c.cuerpo.id !== o.id) continue;
      if (c.ruta === "/parada/iniciar") { x.estado = "en_camino"; x.salio = c.t; }
      if (c.ruta === "/parada/entregada") Object.assign(x, { estado: "entregada", fin: c.t, recibio: c.cuerpo.recibio });
      if (c.ruta === "/parada/fallo") Object.assign(x, { estado: "fallida", fin: c.t, motivo: c.cuerpo.motivo });
    }
    return x;
  }
  async function traer() {
    if (!token) return;
    try { R = await api("/ruta"); p("ruta", JSON.stringify(R)); } catch (e) { if (!R) app.innerHTML = `<p class="nada">${esc(e.message)}</p><button class="btn" type="button" data-a="recargar">Intentar otra vez</button>`; return; }
    if (!pant && !tablero) pintar();
  }

  // ---------- fotos
  async function achicar(file) {
    const url = URL.createObjectURL(file), img = new Image(); img.src = url; await img.decode();
    let lado = 1280, q = 0.8, b;
    do { const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); b = await new Promise((ok) => c.toBlob(ok, "image/jpeg", q)); lado -= 250; q -= 0.1; } while (b && b.size > 9e5 && lado > 500);
    URL.revokeObjectURL(url); if (!b) throw new Error("Esa foto no se pudo leer. Toma otra."); return b;
  }
  const fotos = new Map(), urls = new WeakMap(); // las fotos se bajan antes para que compartir funcione con un solo toque
  const urlDe = (b) => { if (!urls.has(b)) urls.set(b, URL.createObjectURL(b)); return urls.get(b); };
  async function blobDe(f) { if (f.local) return f.local; if (!fotos.has(f.id)) fotos.set(f.id, await api("/foto/" + f.id)); return fotos.get(f.id); }
  function ponerFotos() { app.querySelectorAll("img[data-f]").forEach((i) => { const o = hechas().find((x) => x.id === i.dataset.o), f = o && o.fotos[+i.dataset.f]; if (f) blobDe(f).then((b) => (i.src = urlDe(b))).catch(() => {}); }); }
  const botonFoto = (id, t, clase = "btn pri") => `<label class="${clase} foto">${t}<input type="file" accept="image/*" capture="environment" id="${id}"></label>`;

  // ---------- piezas
  const sello = (o) => `<span class="sello ${o.marca}">${esc(o.empresa)}</span>`;
  const hechas = () => { const act = (R.activa ? R.activa.paradas : []).map(conCola).filter((o) => ["entregada", "fallida"].includes(o.estado)), ids = act.map((o) => o.id); return [...R.hechas.filter((o) => !ids.includes(o.id)).map(conCola), ...act]; };
  const porMandar = () => hechas().filter((o) => o.estado === "entregada" && o.fotos.some((f) => !f.compartida));
  const cuandoPide = (o) => (o.hora ? "Pedido para " + (/^\d{1,2}:\d{2}$/.test(o.hora) ? hora(+o.hora.split(":")[0] * 60 + +o.hora.split(":")[1]) : o.hora) : "Sin hora fija");
  const lista = (ps) => `<ol class="par">${ps.map((o, i) => `<li><span class="num ${o.estado === "entregada" ? "ok" : o.estado === "fallida" ? "mal" : ""}">${o.estado === "entregada" ? "✓" : i + 1}</span><div><b>${esc(o.zona || o.direccion)}</b>${o.llega != null ? ` · llegas ${hora(o.llega)}` : ""}<div class="mut ch">${esc(o.empresa)} · orden ${esc(o.no || "sin número")}<br>${esc(cuandoPide(o))}</div>${o.tarde > 2 ? `<span class="sello mal">Vas justo: ${o.tarde} min tarde</span>` : ""}</div></li>`).join("")}</ol>`;
  const datos = (v) => `<div class="datos"><div><b>${v.paradas.length}</b>${v.paradas.length === 1 ? "entrega" : "entregas"}</div><div><b>${v.millas}</b>millas</div><div><b>${hora(v.regresa)}</b>regresas</div></div>`;
  const ruta = (v, i) => `<div class="card pila"><div class="fila"><h2>Ruta ${i + 1}</h2><span class="sello">Sal a las ${hora(v.sale)}</span></div>${datos(v)}${v.recogeGaby ? '<p class="nota">Primero recoge las flores de Gaby Flowers.</p>' : ""}${lista(v.paradas.map(conCola))}</div>`;
  const sinUbicar = (plan) => (plan.sin.length ? `<div class="card pila"><h2>Pregunta por estas</h2><p class="mut">No tienen una dirección clara, así que no están en la ruta.</p>${plan.sin.map((o) => `<p><b>${esc(o.empresa)} · orden ${esc(o.no)}</b><br><span class="mut">${esc(o.falta || "Falta la dirección del taller")}${o.direccion ? ": " + esc(o.direccion) : ""}</span></p>`).join("")}</div>` : "");

  // ---------- pantallas
  function entrar(msg) {
    $("cab").hidden = $("nav").hidden = true;
    app.innerHTML = `<form class="pila" id="fEntrar"><div><h1>Entregas</h1><p class="mut">Escribe la contraseña que te dieron.</p></div><input type="text" name="username" value="repartidor" autocomplete="username" hidden><label>Contraseña<input type="password" id="clave" autocomplete="current-password" required></label><p class="err" id="eErr" role="alert">${esc(msg || "")}</p><button class="btn pri">Entrar</button></form>`;
    $("fEntrar").onsubmit = async (e) => { e.preventDefault(); const b = e.target.querySelector("button"); b.disabled = true; try { token = (await api("/entrar", { clave: $("clave").value })).token; p("token", token); app.innerHTML = '<p class="nada">Cargando tus entregas…</p>'; await traer(); subir(); } catch (x) { $("eErr").textContent = x.message; b.disabled = false; } };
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
    if (R.turno.fin) return `<section class="card"><h1>Turno terminado</h1><p>Empezaste con <b>${num(R.turno.ini.mi)}</b> millas y terminaste con <b>${num(R.turno.fin.mi)}</b>.</p><p class="hora">${num(R.turno.fin.mi - R.turno.ini.mi)}<small> millas hoy</small></p><p class="mut">Gracias. Descansa.</p></section>` + mandar();
    if (tablero && tablero.cual === "fin") return pantMillas("fin");
    if (act) {
      const ps = act.paradas.map(conCola), pend = ps.filter((o) => !o.anulada && ["pendiente", "en_camino"].includes(o.estado));
      if (pend.length) {
        const o = pend.find((x) => x.estado === "en_camino") || pend.find((x) => x.id === sel) || pend[0], n = ps.indexOf(o) + 1;
        return (o.estado === "en_camino" ? parada(o, n, ps.length) + mandar() : mandar() + parada(o, n, ps.length)) + (pend.length > 1 ? `<section class="card"><h2>Después sigues con</h2>${pend.filter((x) => x !== o).map((x) => `<div class="pila"><p><b>${esc(x.zona || x.direccion)}</b><br><span class="mut ch">${esc(x.empresa)} · orden ${esc(x.no)} · ${esc(cuandoPide(x))}</span></p>${o.estado === "pendiente" ? `<button class="btn sm" type="button" data-sel="${esc(x.id)}">Hacer esta primero</button>` : ""}</div>`).join("")}</section>` : "") + (ps.some((x) => x.anulada) ? `<p class="nota mal">Ya no hay que entregar: ${ps.filter((x) => x.anulada).map((x) => "orden " + esc(x.no)).join(", ")}. Devuelve esas flores al taller.</p>` : "");
      }
    }
    const v = plan.viajes[0], falta = porMandar().length;
    if (v) {
      const min = v.sale - R.ahora, listo = (i) => cargado[v.paradas[i].id];
      return mandar() + `<section class="card"><p class="mut">${min > 1 ? "Tu próxima salida" : "Es hora de salir"}</p><p class="hora">${hora(v.sale)}</p>${min > 1 ? `<p class="mut">Faltan ${min >= 60 ? Math.floor(min / 60) + " h " : ""}${min % 60} min</p>` : ""}${datos(v)}
        ${v.recogeGaby ? `<p class="nota">Esta ruta empieza recogiendo las flores de Gaby Flowers.</p>${R.recogida ? `<a class="dir" target="_blank" rel="noopener" href="${mapa(R.recogida)}">${esc(R.recogida)}<small>Abrir en Google Maps</small></a>` : ""}` : ""}
        <h2>Sube esto al carro</h2><p class="mut ch">Márcalo cuando ya esté en el carro.</p><div>${v.paradas.map((o, i) => `<label class="chk"><input type="checkbox" data-carga="${esc(o.id)}" ${listo(i) ? "checked" : ""}><span>${esc(o.producto || "Flores")}${o.extras.length ? " + " + esc(o.extras.join(", ")) : ""}<br><span class="mut ch">${esc(o.empresa)} · orden ${esc(o.no || "sin número")}</span></span></label>`).join("")}</div>
        <button class="btn pri" type="button" data-a="empezar" ${v.paradas.every((_, i) => listo(i)) ? "" : "disabled"}>Empezar ruta</button></section>
        <section class="card"><h2>El recorrido</h2>${lista(v.paradas)}</section>` + (plan.viajes.length > 1 ? `<section><h2>Más tarde</h2>${plan.viajes.slice(1).map((x, i) => ruta(x, i + 1)).join("")}</section>` : "") + sinUbicar(plan) + (R.ahora >= R.horario[1] - 60 ? '<button class="btn" type="button" data-a="cerrar">Terminar turno</button>' : "");
    }
    return mandar() + `<section class="card"><h1>${hechas().length ? "Entregas terminadas" : "No hay entregas por ahora"}</h1><p class="mut">${falta ? "Antes de irte a casa, manda las fotos al grupo y luego anota las millas del carro." : "Si entra una orden nueva, aparece aquí sola. Tu turno es hasta las " + hora(R.horario[1]) + "."}</p>${R.taller && hechas().length ? `<a class="btn" target="_blank" rel="noopener" href="${mapa(R.taller)}">Volver al taller en Google Maps</a>` : ""}<button class="btn pri" type="button" data-a="cerrar">Terminar turno</button></section>` + sinUbicar(plan);
  }
  function parada(o, n, total) {
    const t = tel(o.tel), quien = o.recibe || o.cliente, nom = R.nombre || "el repartidor", yendo = o.estado === "en_camino";
    const es = `Hola${quien ? " " + quien.split(" ")[0] : ""}, soy ${nom} de ${o.empresa}. Voy en camino con una entrega para ti${o.llega ? "; llego más o menos a las " + hora(o.llega) : ""}.`, en = `Hi${quien ? " " + quien.split(" ")[0] : ""}, this is ${R.nombre || "the driver"} from ${o.empresa}. I'm on my way with a delivery for you${o.llega ? ", arriving around " + hora(o.llega) : ""}.`;
    return `<section class="card"><div class="fila"><span class="sello ok">Entrega ${n} de ${total}</span>${sello(o)}</div>
      <div><h1>${esc(quien || "Cliente")}</h1><p class="mut">Orden ${esc(o.no || "sin número")} · ${esc(cuandoPide(o))}</p></div>
      <p><b>${esc(o.producto || "Flores")}</b>${o.extras.length ? "<br>" + esc(o.extras.join(", ")) : ""}</p>
      ${o.saldo > 0 ? `<p class="cobrar">COBRAR ${plata(o.saldo)} antes de entregar</p>` : ""}
      ${o.aprox ? '<p class="nota mal">El mapa no encontró la dirección exacta. Llama antes de salir para confirmarla.</p>' : ""}
      ${yendo ? `<a class="dir" target="_blank" rel="noopener" href="${mapa(o.direccion)}">${esc(o.direccion)}<small>Abrir en Google Maps</small></a>` : `<p><b>${esc(o.direccion)}</b><br><span class="mut">${o.millas != null ? o.millas + " millas" : ""}${o.llega != null ? " · llegas a las " + hora(o.llega) : ""}</span></p><a class="btn pri" target="_blank" rel="noopener" data-iniciar="${esc(o.id)}" href="${mapa(o.direccion)}">Iniciar delivery</a><p class="mut ch">Se abre Google Maps con la dirección. Cuando llegues, vuelve aquí.</p>`}
      ${yendo ? `${t ? `<div class="dos"><a class="btn sm" href="tel:+${t}">📞 Llamar</a><a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/${t}?text=${encodeURIComponent(es)}">WhatsApp</a></div><details><summary>Avisar por mensaje de texto</summary><div class="dos"><a class="btn sm" href="sms:+${t}?&body=${encodeURIComponent(es)}">En español</a><a class="btn sm" href="sms:+${t}?&body=${encodeURIComponent(en)}">In English</a></div></details>` : '<p class="nota">Esta orden no tiene teléfono. Si hay algún problema, llama a la oficina.</p>'}
      <h2>Al llegar</h2><ol class="pasos">${R.instrucciones.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
      <button class="btn ok" type="button" data-a="entregar" data-id="${esc(o.id)}">Ya entregué</button><button class="btn lnk" type="button" data-a="fallo" data-id="${esc(o.id)}">No pude entregar</button>` : ""}</section>`;
  }
  function mandar() {
    const xs = porMandar(); if (!xs.length) return "";
    return `<section class="card"><h2>Manda las fotos al grupo</h2><p class="mut">Hazlo antes de seguir. Toca el botón, escoge WhatsApp y luego el grupo.</p>${xs.map((o) => { const gr = R.grupos[o.marca] || R.grupos.general; return `<div class="pila"><div class="fila">${sello(o)}<b>Orden ${esc(o.no)}</b></div><div class="min">${o.fotos.map((f, i) => `<img data-o="${esc(o.id)}" data-f="${i}" alt="Foto de la entrega">`).join("")}</div><button class="btn pri" type="button" data-mandar="${esc(o.id)}">Mandar al grupo de ${esc(o.empresa)}</button><div class="${gr ? "dos" : ""}">${gr ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(gr)}">Abrir el grupo</a>` : ""}<button class="btn sm" type="button" data-yamande="${esc(o.id)}">Ya la mandé</button></div></div>`; }).join("")}</section>`;
  }
  function pantEntregar() {
    const o = pant.o;
    return `<section class="card"><h1>Entrega a ${esc(o.recibe || o.cliente || "cliente")}</h1><p class="mut">${esc(o.empresa)} · orden ${esc(o.no)}</p>
      ${pant.fotos.length ? `<div class="min">${pant.fotos.map((b) => `<img src="${urlDe(b)}" alt="Foto de la entrega">`).join("")}</div>${pant.fotos.length < 4 ? botonFoto("fEnt", "Agregar otra foto", "btn sm") : ""}` : botonFoto("fEnt", "📷 Foto del ramo entregado")}
      <label>¿Quién lo recibió?<input type="text" id="recibio" autocomplete="off" maxlength="80" value="${esc(pant.recibio)}"></label>
      ${o.saldo > 0 ? `<p class="cobrar">Había que cobrar ${plata(o.saldo)}</p><label>¿Cómo pagó?<select id="metodo"><option value="">Escoge</option>${["Efectivo", "Zelle", "Tarjeta", "Ya había pagado", "No pagó"].map((m) => `<option ${pant.metodo === m ? "selected" : ""}>${m}</option>`).join("")}</select></label>` : ""}
      <p class="err" id="enErr" role="alert"></p><button class="btn ok" type="button" data-a="listo">Listo, entregado</button>
      ${pant.fotos.length ? "" : '<button class="btn lnk" type="button" data-a="sinFoto">No pude tomar foto</button>'}<button class="btn lnk" type="button" data-a="volver">Volver</button></section>`;
  }
  const pantFallo = () => `<section class="card"><h1>¿Qué pasó?</h1><p class="mut">Esta orden vuelve a la oficina para reprogramarla. Trae las flores de regreso.</p>${["No había nadie", "No contesta el teléfono", "La dirección está mal", "No la quiso recibir", "No pagó"].map((m) => `<button class="btn" type="button" data-motivo="${m}">${m}</button>`).join("")}<label>Otra cosa<input type="text" id="otro" maxlength="180"></label><button class="btn" type="button" data-a="otro">Guardar</button><button class="btn lnk" type="button" data-a="volver">Volver</button></section>`;
  const pantHechas = () => { const xs = hechas(); return mandar() + (xs.length ? `<section class="card"><h2>Hechas hoy</h2><ol class="par">${xs.map((o) => `<li><span class="num ${o.estado === "entregada" ? "ok" : "mal"}">${o.estado === "entregada" ? "✓" : "✕"}</span><div><b>${esc(o.recibe || o.cliente)}</b> · ${horaT(o.fin)}<div class="mut ch">${esc(o.empresa)} · orden ${esc(o.no)}<br>${o.estado === "entregada" ? (o.recibio ? "Recibió " + esc(o.recibio) : "Entregada") + (o.sinFoto ? " · sin foto" : "") : "No se entregó: " + esc(o.motivo)}</div></div></li>`).join("")}</ol></section>` : '<p class="nada">Aquí salen las entregas que vayas terminando.</p>'); };
  const pantAyuda = () => `<section class="card"><h1>Tu día, paso a paso</h1><ol class="pasos"><li>Al recibir el carro, toma la foto de las millas.</li><li>Sube al carro lo que dice la lista y sal a la hora que marca.</li><li>Toca <b>Iniciar delivery</b>: se abre Google Maps con la dirección.</li><li>Entrega, toma la foto y toca <b>Ya entregué</b>.</li><li>Manda la foto al grupo antes de seguir.</li><li>Al terminar, toma otra vez la foto de las millas.</li></ol></section><section class="card"><h2>Al entregar</h2><ol class="pasos">${R.instrucciones.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></section><section class="card"><p class="mut">Tu turno es de ${hora(R.horario[0])} a ${hora(R.horario[1])}. Si te quedas sin señal, sigue normal: todo se guarda y sube solo.</p><button class="btn" type="button" data-a="salir">Salir de la cuenta</button></section>`;

  function pintar() {
    if (!token) return entrar(R ? "Entra otra vez para seguir." : "");
    if (!R) return;
    $("cab").hidden = false; $("nav").hidden = !!pant; senal();
    $("cabT").textContent = R.nombre ? "Hola, " + R.nombre : "Entregas"; $("cabS").textContent = fecha(R.hoy);
    document.querySelectorAll("#nav button").forEach((b) => (b.dataset.ir === tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
    app.innerHTML = (R.plan.aviso ? `<p class="nota mal">${esc(R.plan.aviso)}</p>` : "") + (pant ? (pant.tipo === "entregar" ? pantEntregar() : pantFallo()) : tab === "manana" ? `<section><h1>Mañana</h1>${R.manana.viajes.length ? R.manana.viajes.map(ruta).join("") : '<p class="nada">Todavía no hay entregas para mañana.</p>'}</section>` + sinUbicar(R.manana) : tab === "hechas" ? pantHechas() : tab === "ayuda" ? pantAyuda() : pantHoy())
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
    const o = pant.o; pant.recibio = $("recibio").value.trim(); if ($("metodo")) pant.metodo = $("metodo").value;
    const falla = (m) => ($("enErr").textContent = m);
    if (!pant.fotos.length && !sinFoto) return falla("Falta la foto del ramo entregado.");
    if (!pant.recibio) return falla("Escribe quién lo recibió.");
    if (o.saldo > 0 && !pant.metodo) return falla("Escoge cómo pagó.");
    await hacer([...pant.fotos.map((b) => ({ ruta: "/foto?orden=" + encodeURIComponent(o.id), foto: b, orden: o.id })), { ruta: "/parada/entregada", cuerpo: { id: o.id, recibio: pant.recibio, metodo: pant.metodo || "", cobro: ["Efectivo", "Zelle", "Tarjeta"].includes(pant.metodo) ? o.saldo : 0, sinFoto: pant.fotos.length ? "" : "No pudo tomar foto" } }]);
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
  const buscar = (id) => conCola(R.activa.paradas.find((x) => x.id === id));

  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button,a"); if (!b) return; const d = b.dataset;
    if (d.ir) { tab = d.ir; pintar(); scrollTo(0, 0); }
    else if (d.iniciar) { hacer([{ ruta: "/parada/iniciar", cuerpo: { id: d.iniciar } }]).then(pintar); } // el enlace abre Google Maps por su cuenta
    else if (d.sel) { sel = d.sel; pintar(); scrollTo(0, 0); }
    else if (d.mandar) mandarFoto(d.mandar);
    else if (d.yamande) yaMande(d.yamande);
    else if (d.motivo) fallo(d.motivo);
    else if (d.a === "otro") fallo($("otro").value.trim());
    else if (d.a === "millas") cerrarMillas(); else if (d.a === "millasSi") cerrarMillas(true);
    else if (d.a === "cerrar") { tablero = { cual: "fin", n: "" }; pintar(); scrollTo(0, 0); }
    else if (d.a === "noCerrar") { tablero = null; pintar(); }
    else if (d.a === "entregar") { pant = { tipo: "entregar", o: buscar(d.id), fotos: [], recibio: "", metodo: "" }; pant.recibio = pant.o.recibe || ""; pintar(); scrollTo(0, 0); }
    else if (d.a === "fallo") { pant = { tipo: "fallo", o: buscar(d.id) }; pintar(); scrollTo(0, 0); }
    else if (d.a === "volver") { pant = null; pintar(); }
    else if (d.a === "listo") terminar(); else if (d.a === "sinFoto") terminar(true);
    else if (d.a === "recargar") traer();
    else if (d.a === "empezar") { b.disabled = true; try { await api("/viaje/empezar", { ids: R.plan.viajes[0].paradas.map((x) => x.id) }); cargado = {}; } catch (x) { avisar(x.message, true); } await traer(); scrollTo(0, 0); }
    else if (d.a === "salir") { if (cola.length) return avisar("Espera a que suba lo pendiente antes de salir.", true); token = R = null; p("token", null); p("ruta", null); pintar(); }
  });
  document.addEventListener("change", async (e) => {
    const i = e.target;
    if (i.dataset.carga) { cargado[i.dataset.carga] = i.checked; const v = R.plan.viajes[0]; app.querySelector('[data-a="empezar"]').disabled = !v.paradas.every((o) => cargado[o.id]); return; }
    if (i.type !== "file" || !i.files[0]) return;
    let b; try { b = await achicar(i.files[0]); } catch (x) { return avisar("Esa foto no se pudo leer. Toma otra.", true); }
    if (i.id === "fEnt") { pant.recibio = $("recibio").value; if ($("metodo")) pant.metodo = $("metodo").value; pant.fotos.push(b); return pintar(); }
    const t = tablero; Object.assign(t, { url: urlDe(b), leyendo: true, foto: null, leido: null, err: "", confirmar: false }); pintar();
    try { const r = await api("/millas/leer", b, true); Object.assign(t, { foto: r.foto, leido: r.leido, n: r.leido || "" }); } catch (x) { t.err = x.message; t.url = null; }
    t.leyendo = false; if (tablero === t) pintar();
  });
  document.addEventListener("input", (e) => { if (e.target.id !== "mi") return; const n = e.target.value.replace(/\D/g, ""); e.target.value = n ? num(n) : ""; if (tablero) { tablero.n = n; tablero.confirmar = false; } const b = app.querySelector('[data-a="millasSi"]'); if (b) { b.dataset.a = "millas"; b.textContent = "Está bien"; } });
  addEventListener("online", subir);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { subir(); traer(); } });
  setInterval(() => { if (document.hidden) return; if (cola.length) subir(); else traer(); }, 45000);

  (async () => { try { cola = await tienda("readonly", (s) => s.getAll()); } catch (e) {} pintar(); if (token) { await traer(); subir(); } })();
})();
