// Entregas en los portales: conecta las órdenes con el portal del repartidor (/repartidor/).
// - Portales de Gaby Flowers y ABBA Roses: agenda de entregas y avisos de las que quedan cerca.
// - Panel del administrador: rutas, millas del carro, cuenta por milla de Gaby Flowers y ajustes.
// Si el servidor de entregas no responde, los portales siguen funcionando igual y esta parte no se muestra.
(function () {
  "use strict";
  const API = "https://lion-entregas.lionsystems.workers.dev";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (n) => Number(n || 0).toLocaleString("en-US");
  const hora = (m) => { m = Math.round(m); const h = Math.floor(m / 60) % 24; return `${h % 12 || 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
  const horaT = (t) => new Date(t).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).toLowerCase();
  const sumar = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const corto = (d) => (d ? new Date(d + "T12:00:00Z").toLocaleDateString("es", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }) : "sin fecha");
  const dia = (d, hoy) => (d === hoy ? "Hoy" : d === sumar(hoy, 1) ? "Mañana" : corto(d));
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
  const toast = (t) => { const e = document.createElement("div"); e.className = "toast"; e.textContent = t; document.body.appendChild(e); setTimeout(() => e.remove(), 3500); };
  const sello = (m) => (m === "gaby" ? '<span class="pill warn">Gaby Flowers</span>' : '<span class="pill acc">ABBA Roses</span>');
  async function api(ruta, cuerpo) {
    let r; try { r = await fetch(API + ruta, { method: cuerpo ? "POST" : "GET", headers: { authorization: "Bearer " + Lion.token, "content-type": "application/json" }, body: cuerpo ? JSON.stringify(cuerpo) : undefined }); } catch (e) { throw Object.assign(new Error("El servidor de entregas no responde."), { red: true }); }
    const j = await r.json().catch(() => null); if (!r.ok || !j) throw Object.assign(new Error((j && j.error && j.error.message) || "El servidor de entregas no responde."), { red: !j });
    return j;
  }
  async function copiar(t) { try { await navigator.clipboard.writeText(t); toast("Copiado"); } catch (e) { prompt("Copia el mensaje:", t); } }
  const escribiendo = (box) => { const a = document.activeElement; return !!a && box.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName); };

  // ---------------------------------------------------------------- agenda (vendedores y administrador)
  const mensajes = {}; // textos para el cliente, listos para copiar
  function aviso(v, A) {
    const uno = (x) => `${sello(x.marca)} <b>#${esc(x.no || "s/n")}</b> ${esc([x.zona, x.zip].filter(Boolean).join(" "))} a las <b>${hora(x.hora)}</b>`;
    const ops = v.mover.map((m) => {
      const em = m.marca === "gaby" ? "Gaby Flowers" : "ABBA Roses";
      if (!A.marcas.includes(m.marca)) return `<div class="s" style="white-space:normal">${em} también ve este aviso y puede mover la #${esc(m.no)} a las ${hora(m.a)}.</div>`;
      const k = m.id + m.a;
      mensajes[k + "es"] = `Hola, te escribimos de ${em}. Tu entrega está para las ${hora(m.de)}. Ese día tenemos una ruta por tu zona y te la podríamos llevar a las ${hora(m.a)}. ¿Te sirve esa hora?`;
      mensajes[k + "en"] = `Hi, this is ${em}. Your delivery is set for ${hora(m.de)}. We have a route in your area that day and could bring it at ${hora(m.a)} instead. Would that time work for you?`;
      return `<div style="display:grid;gap:6px"><div class="s" style="white-space:normal">Pregúntale al cliente de la <b>#${esc(m.no)}</b> si puede a las <b>${hora(m.a)}</b> en vez de ${hora(m.de)}.</div><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm" type="button" data-ecopia="${esc(k)}es">Copiar mensaje</button><button class="btn sm" type="button" data-ecopia="${esc(k)}en">Copiar en inglés</button>${m.marca === "gaby" ? `<button class="btn sm ok" type="button" data-emover="${esc(m.id)}" data-h="${hora(m.a)}">El cliente aceptó</button>` : '<span class="muted" style="font-size:.85rem;align-self:center">Si acepta, cámbiala en la orden con “Cambiar entrega”.</span>'}</div></div>`;
    });
    return `<div class="row due"><div class="main" style="display:grid;gap:8px"><div class="t" style="white-space:normal">${dia(v.dia, A.hoy)}: dos entregas a ${v.separacion} millas una de la otra</div><div class="s" style="white-space:normal">${uno(v.a)}<br>${uno(v.b)}</div>${v.ahorro ? `<div class="s">Si salen juntas se ahorran unas ${v.ahorro} millas.</div>` : ""}${ops.join("")}</div></div>`;
  }
  function agendaHtml(A, consulta) {
    const dias = [...new Set(A.ordenes.map((o) => o.dia))];
    const fila = (o) => {
      const d = A.dias[o.dia] || { viajes: [], sin: [] }, vi = d.viajes.findIndex((v) => v.paradas.some((p) => p.id === o.id)), p = vi >= 0 ? d.viajes[vi].paradas.find((x) => x.id === o.id) : null, mia = A.marcas.includes(o.marca);
      const est = o.estado === "en_camino" ? '<span class="pill on">En camino</span>' : d.sin.includes(o.id) ? '<span class="pill bad">Falta la dirección</span>' : p ? `<span class="pill">Ruta ${vi + 1} · llega ${hora(p.llega)}</span>${p.tarde > 2 ? ` <span class="pill bad">${p.tarde} min tarde</span>` : ""}${p.fuera ? ' <span class="pill bad">Fuera del turno</span>' : ""}` : "";
      return `<div class="row"><div class="main"><div class="t" style="white-space:normal">${o.hora == null ? "Sin hora" : (o.desde != null ? hora(o.desde) + " a " : "") + hora(o.hora)} · ${esc([o.zona, o.zip].filter(Boolean).join(" ") || "zona sin confirmar")}</div><div class="s" style="white-space:normal">${sello(o.marca)} #${esc(o.no || "s/n")} ${est}</div></div>${mia && o.marca === "gaby" && o.estado === "pendiente" ? `<div class="acts"><button class="btn sm" type="button" data-ehora="${esc(o.id)}">Cambiar hora</button></div>` : ""}</div>`;
    };
    return `${A.avisos.length ? `<h3 style="margin:0">Se pueden juntar</h3><div class="list">${A.avisos.map((v) => aviso(v, A)).join("")}</div>` : ""}
      <form class="f" data-econsulta><div class="fld"><label for="ecZ">¿Delivery nuevo? ZIP o dirección</label><input id="ecZ" name="zona" required placeholder="33166" autocomplete="off"></div><div class="fld"><label for="ecD">Día</label><input id="ecD" name="dia" type="date" required min="${A.hoy}" value="${A.hoy}"></div><div style="align-self:end"><button class="btn pri" type="submit">Ver la mejor hora</button></div></form><div data-econres>${consulta || ""}</div>
      ${dias.map((d) => `<h3 style="margin:0">${dia(d, A.hoy)} <span class="muted" style="font-weight:400">· ${plural(A.ordenes.filter((o) => o.dia === d).length, "entrega", "entregas")} · ${plural((A.dias[d] || { viajes: [] }).viajes.length, "ruta", "rutas")}</span></h3><div class="list">${A.ordenes.filter((o) => o.dia === d).map(fila).join("")}</div>`).join("") || '<div class="empty">No hay entregas en los próximos 7 días.</div>'}
      <p class="muted" style="margin:0;font-size:.85rem">El repartidor trabaja de ${hora(A.horario[0])} a ${hora(A.horario[1])}, hora de Miami.</p>`;
  }
  async function accionAgenda(t, recargar) {
    const d = t.dataset;
    if (d.ecopia) { copiar(mensajes[d.ecopia] || ""); return true; }
    const id = d.emover || d.ehora; if (!id) return false;
    const h = d.emover ? d.h : prompt("¿A qué hora queda? Por ejemplo: 4:00 pm"); if (!h) return true;
    t.disabled = true; try { await api("/agenda/hora", { id, hora: h }); toast("Hora cambiada. El repartidor ya la ve."); await recargar(); } catch (e) { toast(e.message); t.disabled = false; }
    return true;
  }
  async function consultar(f) {
    const b = f.querySelector("button"), out = f.nextElementSibling, v = Object.fromEntries(new FormData(f)); b.disabled = true; let h;
    try {
      const r = await api("/agenda/consulta", v);
      h = r.mejores.length ? `<div class="banner" style="display:grid;gap:4px"><b>${esc(r.zona)} · ${corto(r.dia)}</b>${r.mejores.map((x, i) => `<span>${i === 0 ? "✅ Ofrécele las" : "También sirve a las"} <b>${hora(x.hora)}</b>: ${x.con.length ? `va junto con ${x.con.map((c) => `${esc(c.empresa)} #${esc(c.no)} (${esc(c.zona)})`).join(" y ")}, ` : "viaje aparte, "}${x.extra} millas más de recorrido</span>`).join("")}${r.llenas.length ? `<span class="muted">Horas que atrasarían otra entrega: ${r.llenas.map(hora).join(", ")}</span>` : ""}</div>` : '<p class="errmsg">Ese día ya no hay una hora libre sin atrasar otra entrega. Prueba otro día.</p>';
    } catch (e) { h = `<p class="errmsg">${esc(e.message)}</p>`; }
    out.innerHTML = h; b.disabled = false; return h;
  }

  // ---------------------------------------------------------------- portales de los vendedores
  function portal(cfg) {
    const marcas = (cfg.brands || []).filter((b) => /^(gaby flowers|abba roses)$/i.test(b)); if (!marcas.length) return;
    const view = document.getElementById("view"); if (!view) return;
    const caja = document.createElement("div"); caja.className = "wrap"; caja.id = "entregasBox"; caja.hidden = true; view.before(caja);
    let ids = [], A = null, abierto = false, avisados = "", consulta = "", t = null, ocupado = false;
    const pintar = () => {
      if (!A || escribiendo(caja)) return;
      // un aviso nuevo abre la agenda una sola vez; después queda como la deje la persona
      const mios = A.avisos.filter((v) => v.mover.some((m) => A.marcas.includes(m.marca))).map((v) => v.a.id + v.b.id).join(); if (mios && mios !== avisados) abierto = true; avisados = mios;
      const n = (d) => A.ordenes.filter((o) => o.dia === d).length;
      caja.hidden = false;
      caja.innerHTML = `<section class="panel" style="margin-bottom:16px"><details ${abierto ? "open" : ""}><summary style="cursor:pointer"><b>🚚 Agenda de entregas</b> <span class="muted">· hoy ${n(A.hoy)} · mañana ${n(sumar(A.hoy, 1))}</span>${A.avisos.length ? ` <span class="pill warn">${A.avisos.length} para juntar</span>` : ""}</summary><div style="display:grid;gap:14px;margin-top:14px">${agendaHtml(A, consulta)}</div></details></section>`;
      caja.querySelector("details").ontoggle = (e) => { abierto = e.target.open; };
    };
    const cargar = async () => { A = await api("/agenda"); if (Lion.viewing) A.marcas = marcas.map((b) => (/gaby/i.test(b) ? "gaby" : "abba")); pintar(); };
    const sincronizar = async () => {
      if (ocupado || document.hidden || !Lion.token) return; ocupado = true;
      try {
        const r = await api("/sync", { w: Lion.viewing || undefined, ids });
        for (const x of r.entregadas) if (Lion.marcarEntregada) await Lion.marcarEntregada(x.id, x.dia, "Entregada por el repartidor a las " + horaT(x.t) + (x.recibio ? " · recibió " + x.recibio : "") + (x.cobro ? ` · cobró ${money(x.cobro)} (${x.metodo})` : x.metodo ? " · pago: " + x.metodo : ""));
        await cargar();
      } catch (e) {} finally { ocupado = false; }
    };
    caja.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) accionAgenda(b, cargar); });
    caja.addEventListener("submit", async (e) => { e.preventDefault(); consulta = await consultar(e.target); });
    Lion.db.collection("sales").onSnapshot((s) => {
      ids = s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => !x.delivered && x.status !== "cancelada" && /^(gaby flowers|abba roses)$/i.test(x.brand || "")).sort((a, b) => String(b.deliveryDay || "").localeCompare(String(a.deliveryDay || ""))).slice(0, 300).map((x) => x.id);
      clearTimeout(t); t = setTimeout(sincronizar, 1500);
    }, () => {});
    setInterval(sincronizar, 60000);
  }

  // ---------------------------------------------------------------- panel del administrador
  const fotos = {};
  async function verFoto(id, sub) {
    const m = document.createElement("div"); m.className = "modal"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true"); m.innerHTML = `<div class="card2"><h2>${esc(sub)}</h2><div class="empty">Cargando la foto…</div><button class="btn" type="button">Cerrar</button></div>`; document.body.appendChild(m);
    m.onclick = (e) => { if (e.target === m || e.target.closest("button")) m.remove(); };
    try { if (!fotos[id]) { const r = await fetch(API + "/foto/" + id, { headers: { authorization: "Bearer " + Lion.token } }); if (!r.ok) throw 0; fotos[id] = URL.createObjectURL(await r.blob()); } const i = document.createElement("img"); i.src = fotos[id]; i.alt = sub; i.style.cssText = "max-width:100%;max-height:65vh;border-radius:12px"; m.querySelector(".empty").replaceWith(i); } catch (e) { m.querySelector(".empty").textContent = "Esa foto ya no está."; }
  }
  function admin(caja) {
    let D = null, fecha = "", abiertos = {}, consulta = "", cuentas = {};
    const EST = { pendiente: "", en_camino: '<span class="pill on">En camino</span>', entregada: '<span class="pill on">Entregada</span>', fallida: '<span class="pill bad">No se entregó</span>' };
    const cargar = async () => { D = await api("/admin" + (fecha ? "?dia=" + fecha : "")); pintar(); };
    const sincronizar = async () => { try { await api("/sync", {}); } catch (e) { if (e.red) throw e; } };
    const det = (k, titulo, html, abierto) => `<details data-k="${k}" ${abiertos[k] ?? abierto ? "open" : ""}><summary style="cursor:pointer;padding:6px 0"><b>${titulo}</b></summary><div style="display:grid;gap:12px;padding:10px 0">${html}</div></details>`;
    const btnFotos = (o) => o.fotos.map((f, i) => `<button class="btn sm" type="button" data-foto="${f.id}" data-t="Orden ${esc(o.no)}">Foto${o.fotos.length > 1 ? " " + (i + 1) : ""}${f.compartida ? "" : " (falta en el grupo)"}</button>`).join("");
    const orden = (o, x) => `<div class="row ${o.estado === "fallida" || o.falta ? "late" : ""}"><div class="main"><div class="t" style="white-space:normal">${x && x.llega != null ? hora(x.llega) + " · " : ""}#${esc(o.no || "s/n")} · ${esc(o.recibe || o.cliente)} ${sello(o.marca)} ${EST[o.estado] || ""}</div>
      <div class="s" style="white-space:normal">${esc(o.direccion || "Sin dirección")}${o.hora ? " · pedida para " + esc(o.hora) : " · sin hora"}${x && x.millas != null ? ` · ${x.millas} millas` : ""}${o.saldo && !o.cobro ? ` · por cobrar ${money(o.saldo)}` : ""}</div>
      ${o.estado === "entregada" ? `<div class="s" style="white-space:normal">${horaT(o.fin)}${o.recibio ? " · recibió " + esc(o.recibio) : ""}${o.cobro ? ` · cobró ${money(o.cobro)} (${esc(o.metodo)})` : o.metodo ? " · pago: " + esc(o.metodo) : ""}${o.sinFoto ? " · <b>sin foto</b>" : ""}</div>` : ""}${o.motivo ? `<div class="s" style="white-space:normal;color:var(--bad)">${esc(o.motivo)}</div>` : ""}
      ${x && x.tarde > 2 ? `<div class="s" style="color:var(--bad)">Llegaría ${x.tarde} minutos tarde</div>` : ""}${x && x.fuera ? '<div class="s" style="color:var(--bad)">Pedida fuera del turno del repartidor</div>' : ""}${o.falta || o.aprox ? `<div class="s" style="color:var(--bad)">${esc(o.falta || "El mapa no encontró la dirección exacta")}</div>` : ""}</div>
      <div class="acts">${btnFotos(o)}${o.estado === "fallida" ? `<button class="btn sm ok" type="button" data-repro="${esc(o.id)}">Reprogramar</button>` : ""}${o.estado === "pendiente" ? `<button class="btn sm" type="button" data-editar="${esc(o.id)}">Editar</button>` : ""}</div></div>`;
    function pintar() {
      const a = D.ajustes, por = (id) => D.ordenes.find((o) => o.id === id), sin = new Map(D.plan.sin.map((x) => [x.id, x.falta]));
      const vis = D.ordenes.filter((o) => !o.excluida && !o.cancelada), enc = D.activa ? D.activa.ids.map(por).filter(Boolean) : [], hechas = vis.filter((o) => ["entregada", "fallida"].includes(o.estado) && !enc.includes(o)), turno = D.turnos.find((t) => t.dia === D.dia);
      const mano = vis.filter((o) => o.cerradaPortal && o.estado === "pendiente"), fuera = D.ordenes.filter((o) => o.excluida);
      const faltan = [!a.base && "la dirección del taller", !a.clave && "la contraseña del repartidor"].filter(Boolean);
      const debe = D.cuenta.reduce((s, x) => s + x.debe, 0), rec = (t) => (t.fin ? t.fin.mi - t.ini.mi : null);
      const semana = (s) => {
        cuentas[s.semana] = `Deliveries de Gaby Flowers\nDel ${corto(s.semana)} al ${corto(s.hasta)}\n\n${s.filas.map((f) => `#${f.no} · ${corto(f.dia)} · ${f.millas == null ? "millas por revisar" : `${f.millas} millas · ${money(f.total)}`}`).join("\n")}\n\nTotal: ${s.millas} millas · ${money(s.total)}${s.debe !== s.total ? `\nPendiente: ${money(s.debe)}` : ""}`;
        return `<div style="display:grid;gap:8px"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><b>${corto(s.semana)} a ${corto(s.hasta)}</b> ${s.debe ? `<span class="pill warn">Debe ${money(s.debe)}</span>` : '<span class="pill on">Pagada</span>'}${s.revisar ? `<span class="pill bad">${s.revisar} por revisar</span>` : ""}<button class="btn sm" type="button" data-copiac="${s.semana}">Copiar cuenta</button>${s.debe ? `<button class="btn sm ok" type="button" data-pago="${s.semana}">Marcar pagada</button>` : `<button class="btn sm ghost" type="button" data-despago="${s.semana}">Deshacer pago</button>`}</div>
          <div class="scroll"><table class="t"><thead><tr><th>Orden</th><th>Día</th><th>Dirección</th><th class="r">Millas</th><th class="r">Cobro</th><th></th></tr></thead><tbody>${s.filas.map((f) => `<tr><td>#${esc(f.no)}</td><td>${corto(f.dia)}</td><td>${esc(f.direccion)}</td><td class="r">${f.millas == null ? "—" : (f.aprox ? "≈ " : "") + f.millas}</td><td class="r">${f.total == null ? "—" : money(f.total)}</td><td><button class="btn sm ghost" type="button" data-millas="${esc(f.id)}">Corregir</button></td></tr>`).join("")}<tr style="background:var(--accent-soft)"><td colspan="3"><b>Total</b></td><td class="r"><b>${s.millas}</b></td><td class="r"><b>${money(s.total)}</b></td><td></td></tr></tbody></table></div></div>`;
      };
      const filaTurno = (t) => {
        const k = rec(t), ojo = [t.antes && t.ini.mi - t.antes > 2 && `${num(t.ini.mi - t.antes)} millas entre turnos`, t.fin && k - t.rutas > Math.max(10, t.rutas * 0.25) && `${num(Math.round(k - t.rutas))} millas más que las rutas`, t.ini.leido && t.ini.leido !== t.ini.mi && `en la foto inicial se leyó ${num(t.ini.leido)}`, t.fin && t.fin.leido && t.fin.leido !== t.fin.mi && `en la foto final se leyó ${num(t.fin.leido)}`, t.nota, t.corregido && "corregido por ti"].filter(Boolean);
        return `<tr><td>${corto(t.dia)}</td><td class="r">${num(t.ini.mi)}<small class="muted" style="display:block">${horaT(t.ini.t)}</small></td><td class="r">${t.fin ? `${num(t.fin.mi)}<small class="muted" style="display:block">${horaT(t.fin.t)}</small>` : "—"}</td><td class="r"><b>${k == null ? "—" : num(k)}</b></td><td class="r">${t.rutas ?? "—"}</td><td style="white-space:normal">${esc(ojo.join(" · "))}</td><td>${t.ini.foto ? `<button class="btn sm" type="button" data-foto="${t.ini.foto}" data-t="Millas al empezar">Foto inicial</button>` : ""} ${t.fin && t.fin.foto ? `<button class="btn sm" type="button" data-foto="${t.fin.foto}" data-t="Millas al terminar">Foto final</button>` : ""} <button class="btn sm ghost" type="button" data-turno="${t.dia}">Corregir</button></td></tr>`;
      };
      caja.innerHTML = `<section class="panel"><div class="panel-h"><h2>🚚 Entregas</h2><span class="muted"><a href="/repartidor/" target="_blank" rel="noopener">Abrir el portal del repartidor</a></span></div>
        ${faltan.length ? `<div class="banner">Para empezar falta ${faltan.join(" y ")}. Se ponen abajo, en Ajustes.</div>` : D.plan.aviso ? `<div class="banner">${esc(D.plan.aviso)}</div>` : ""}
        ${D.atrasadas.length ? `<h3 style="margin:0">Quedaron pendientes</h3><div class="list">${D.atrasadas.map((o) => orden({ ...o, falta: o.dia ? "Era para " + corto(o.dia) : "Falta la fecha" })).join("")}</div>` : ""}
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn sm" type="button" data-dia="-1" aria-label="Día anterior">←</button><input type="date" value="${D.dia}" data-fecha aria-label="Día" style="border:1px solid var(--line);border-radius:9px;padding:6px 8px;background:var(--bg)"><button class="btn sm" type="button" data-dia="1" aria-label="Día siguiente">→</button><b>${dia(D.dia, D.hoy)}</b><button class="btn sm ghost" type="button" data-ref>Actualizar</button></div>
        <div class="kv"><div class="stat"><span class="lbl">Entregas</span><b>${vis.filter((o) => o.estado === "entregada").length} de ${vis.length}</b></div><div class="stat"><span class="lbl">Carro</span><b>${turno ? (turno.fin ? num(rec(turno)) + " millas" : "En turno") : "Sin empezar"}</b><span class="muted">${turno ? `${num(turno.ini.mi)}${turno.fin ? " → " + num(turno.fin.mi) : " al empezar"}` : ""}</span></div><div class="stat hl"><span class="lbl">Gaby debe por delivery</span><b>${money(debe)}</b><span class="muted">${money(a.tarifa)} por milla, ${a.modo === "ida" ? "solo ida" : "ida y vuelta"}</span></div></div>
        ${enc.length ? `<h3 style="margin:0">En la calle ahora <span class="muted" style="font-weight:400">· regresa como a las ${hora(D.activa.regresa)}</span></h3><div class="list">${enc.map((o) => orden(o, (D.activa.plan || {})[o.id])).join("")}</div>` : ""}
        ${D.plan.viajes.map((v, i) => `<h3 style="margin:0">Ruta ${i + 1} <span class="muted" style="font-weight:400">· sale ${hora(v.sale)} · regresa ${hora(v.regresa)} · ${v.millas} millas</span></h3><div class="list">${v.paradas.map((x) => (por(x.id) ? orden(por(x.id), x) : "")).join("")}</div>`).join("")}
        ${sin.size ? `<h3 style="margin:0">Falta un dato para ponerlas en ruta</h3><div class="list">${[...sin].map(([id, f]) => (por(id) ? orden({ ...por(id), falta: f || "Falta la dirección del taller" }) : "")).join("")}</div>` : ""}
        ${hechas.length ? `<h3 style="margin:0">Terminadas</h3><div class="list">${hechas.map((o) => orden(o)).join("")}</div>` : ""}
        ${mano.length ? `<h3 style="margin:0">Marcadas a mano en el portal</h3><div class="list">${mano.map((o) => `<div class="row"><div class="main"><div class="t">#${esc(o.no)} · ${esc(o.cliente)} ${sello(o.marca)}</div><div class="s" style="white-space:normal">No pasó por el repartidor${o.marca === "gaby" && !o.cargo ? ", así que no se le cobró a Gaby" : ""}.</div></div>${o.marca === "gaby" && !o.cargo ? `<div class="acts"><button class="btn sm" type="button" data-millas="${esc(o.id)}">Cobrar millas</button></div>` : ""}</div>`).join("")}</div>` : ""}
        ${!vis.length ? '<div class="empty">No hay entregas para este día.</div>' : ""}
        ${fuera.length ? `<p class="muted" style="margin:0">Fuera de la ruta: ${fuera.map((o) => `#${esc(o.no)} <button class="btn sm ghost" type="button" data-volver="${esc(o.id)}">Devolver</button>`).join(" ")}</p>` : ""}
        ${det("agenda", `Agenda y entregas cercanas${D.agenda.avisos.length ? ` <span class="pill warn">${D.agenda.avisos.length}</span>` : ""}`, agendaHtml({ ...D.agenda, marcas: ["gaby", "abba"] }, consulta), D.agenda.avisos.length > 0)}
        ${det("gaby", "Cuenta de Gaby Flowers por milla", D.cuenta.length ? D.cuenta.map(semana).join("") : '<div class="empty">Cuando el repartidor entregue una orden de Gaby, aparece aquí con sus millas.</div>')}
        ${det("carro", "Millas del carro", D.turnos.length ? `<div class="scroll"><table class="t"><thead><tr><th>Día</th><th class="r">Empezó</th><th class="r">Terminó</th><th class="r">Recorrió</th><th class="r">Según las rutas</th><th>Revisar</th><th></th></tr></thead><tbody>${D.turnos.map(filaTurno).join("")}</tbody></table></div>` : '<div class="empty">Todavía no ha empezado ningún turno.</div>')}
        ${det("ajustes", "Ajustes", formAjustes(a), faltan.length > 0)}</section>`;
      caja.querySelectorAll("details").forEach((x) => (x.ontoggle = () => (abiertos[x.dataset.k] = x.open)));
    }
    const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const campo = (n, l, v, extra = "", full) => `<div class="fld ${full ? "full" : ""}"><label for="ea_${n}">${l}</label><input id="ea_${n}" name="${n}" value="${esc(v)}" ${extra}></div>`;
    const formAjustes = (a) => `<form class="f" data-ajustes autocomplete="off">
      ${campo("nombre", "Nombre del repartidor", a.nombre)}${campo("clave", a.clave ? "Contraseña nueva (vacío: no cambia)" : "Contraseña del repartidor", "", 'type="text" minlength="6" autocomplete="off"')}
      ${campo("base", "Dirección del taller (de donde sale el carro)", a.base, 'placeholder="Número, calle, ciudad, FL, ZIP"', true)}${campo("gabyRecogida", "Si las flores de Gaby se recogen en otro lugar, ponlo aquí", a.gabyRecogida, 'placeholder="Vacío: salen del mismo taller"', true)}
      <div class="sep lbl">Cobro a Gaby Flowers</div>${campo("tarifa", "Dólares por milla", a.tarifa, 'type="number" min="0" step="0.01"')}<div class="fld"><label for="ea_modo">Millas que se cobran</label><select id="ea_modo" name="modo"><option value="ida" ${a.modo === "ida" ? "selected" : ""}>Solo ida</option><option value="ida_vuelta" ${a.modo === "ida_vuelta" ? "selected" : ""}>Ida y vuelta</option></select></div>
      <div class="sep lbl">Turno y rutas</div>${campo("inicio", "Empieza", hm(a.inicio), 'type="time"')}${campo("fin", "Termina", hm(a.fin), 'type="time"')}${campo("temprano", "Minutos que puede llegar antes de la hora pedida", a.temprano, 'type="number" min="0" max="240"')}${campo("maxParadas", "Máximo de entregas por ruta", a.maxParadas, 'type="number" min="1" max="15"')}${campo("servicio", "Minutos en cada entrega", a.servicio, 'type="number" min="0" max="60"')}${campo("cerca", "Millas para decir que están cerca", a.cerca, 'type="number" min="0.5" max="30" step="0.5"')}
      <div class="sep lbl">Grupos de WhatsApp (enlace de invitación)</div>${campo("g_gaby", "Grupo de Gaby Flowers", a.grupos.gaby, 'type="url" placeholder="https://chat.whatsapp.com/…"')}${campo("g_abba", "Grupo de ABBA Roses", a.grupos.abba, 'type="url" placeholder="https://chat.whatsapp.com/…"')}${campo("g_general", "Grupo general", a.grupos.general, 'type="url" placeholder="https://chat.whatsapp.com/…"')}
      <div class="fld full"><label for="ea_ins">Instrucciones al entregar (una por línea)</label><textarea id="ea_ins" name="instrucciones" rows="7">${esc(a.instrucciones.join("\n"))}</textarea></div>
      ${campo("googleKey", a.google ? "Clave de Google Maps (ya hay una guardada)" : "Clave de Google Maps (opcional, millas más exactas)", "", 'autocomplete="off"', true)}
      <div class="full"><button class="btn pri" type="submit">Guardar ajustes</button> <span data-ajmsg role="status"></span></div></form>`;
    function editar(o) {
      const m = document.createElement("div"); m.className = "modal"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true");
      m.innerHTML = `<div class="card2"><h2>Orden #${esc(o.no)} · ${esc(o.cliente)}</h2><form class="f">${campo("dia", "Día", o.dia, 'type="date" required')}${campo("hora", "Hora pedida", o.hora, 'placeholder="4:00 pm"')}${campo("direccion", "Dirección completa", o.direccion, 'placeholder="Número, calle, apto, ciudad, FL, ZIP"', true)}${campo("recibe", "Quién recibe", o.recibe)}${campo("recibeTel", "Teléfono", o.recibeTel)}<p class="muted full" style="margin:0">Cambia lo que ve el repartidor. La orden del portal queda igual.</p><p class="errmsg full" role="alert"></p><div class="full" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" type="submit">Guardar</button><button class="btn" type="button" data-x>Cancelar</button><button class="btn ghost" type="button" data-sacar>No es para el repartidor</button></div></form></div>`;
      document.body.appendChild(m); m.querySelector("[data-x]").onclick = () => m.remove();
      const mandar = async (c) => { try { await api("/admin/orden", { id: o.id, ...c }); m.remove(); await cargar(); } catch (e) { m.querySelector(".errmsg").textContent = e.message; } };
      m.querySelector("[data-sacar]").onclick = () => mandar({ excluir: true });
      m.querySelector("form").onsubmit = (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)), c = {}; for (const k of Object.keys(v)) if (v[k] !== (o[k] || "")) c[k] = v[k]; if (o.estado === "fallida") c.reprogramar = true; if (!Object.keys(c).length) return m.remove(); mandar(c); };
    }
    caja.addEventListener("click", async (e) => {
      const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
      const manda = async (r, c) => { b.disabled = true; try { await api(r, c); await cargar(); } catch (x) { toast(x.message); b.disabled = false; } };
      if (d.dia) { fecha = sumar(D.dia, +d.dia); return cargar().catch((x) => toast(x.message)); }
      if ("ref" in d) { b.disabled = true; return sincronizar().then(cargar).catch((x) => { toast(x.message); b.disabled = false; }); }
      if (d.foto) return verFoto(d.foto, d.t);
      if (d.editar || d.repro) return editar([...D.ordenes, ...D.atrasadas].find((o) => o.id === (d.editar || d.repro)));
      if (d.volver) return manda("/admin/orden", { id: d.volver, excluir: false });
      if (d.copiac) return copiar(cuentas[d.copiac]);
      if (d.pago) return manda("/admin/pagado", { semana: d.pago });
      if (d.despago) return manda("/admin/pagado", { semana: d.despago, deshacer: true });
      if (d.millas) { const v = prompt("¿Cuántas millas se le cobran a Gaby por esta entrega?"); if (v !== null && v.trim() !== "") manda("/admin/orden", { id: d.millas, millas: Number(v.replace(",", ".")) }); return; }
      if (d.turno) { const t = D.turnos.find((x) => x.dia === d.turno), i = prompt("Millas al empezar", t.ini.mi); if (i === null) return; const f = prompt("Millas al terminar (vacío si sigue abierto)", t.fin ? t.fin.mi : ""); if (f === null) return; return manda("/admin/turno", { dia: t.dia, ini: i.replace(/\D/g, ""), fin: f.replace(/\D/g, "") }); }
      accionAgenda(b, cargar);
    });
    caja.addEventListener("change", (e) => { if ("fecha" in e.target.dataset && e.target.value) { fecha = e.target.value; e.target.blur(); cargar().catch((x) => toast(x.message)); } });
    caja.addEventListener("submit", async (e) => {
      e.preventDefault(); const f = e.target; if ("econsulta" in f.dataset) { consulta = await consultar(f); return; }
      const v = Object.fromEntries(new FormData(f)), msg = f.querySelector("[data-ajmsg]"), b = f.querySelector('[type="submit"]'), min = (x) => { const [h, m] = x.split(":").map(Number); return h * 60 + m; };
      b.disabled = true; msg.textContent = "Guardando…"; msg.className = "";
      try { const r = await api("/admin/ajustes", { ...v, inicio: min(v.inicio), fin: min(v.fin), grupos: { gaby: v.g_gaby, abba: v.g_abba, general: v.g_general }, instrucciones: v.instrucciones.split("\n") }); abiertos.ajustes = !!r.aviso; await cargar(); toast(r.aviso || "Ajustes guardados"); }
      catch (x) { msg.className = "errmsg"; msg.textContent = x.message; b.disabled = false; }
    });
    // la hoja de ajustes a medio llenar no se borra al refrescar
    const enUso = () => escribiendo(caja) || !!document.querySelector(".modal") || !!caja.querySelector('[data-k="ajustes"][open]');
    const vuelta = async () => { try { await sincronizar(); if (!D || !enUso()) await cargar(); } catch (e) { if (!D) caja.innerHTML = `<section class="panel"><div class="panel-h"><h2>🚚 Entregas</h2></div><p class="muted" style="margin:0">${esc(e.message)} El resto del panel funciona normal.</p></section>`; } };
    vuelta(); const iv = setInterval(() => { if (!caja.isConnected) return clearInterval(iv); if (!document.hidden) vuelta(); }, 60000);
  }
  window.LionEntregas = { portal, admin, sync: () => api("/sync", {}).catch(() => {}) };
})();
