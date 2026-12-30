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
  let diaVisto = "";
  function agendaHtml(A, consulta) {
    const fila = (o) => {
      const d = A.dias[o.dia] || { viajes: [], sin: [] }, vi = d.viajes.findIndex((v) => v.paradas.some((p) => p.id === o.id)), p = vi >= 0 ? d.viajes[vi].paradas.find((x) => x.id === o.id) : null, mia = A.marcas.includes(o.marca);
      const est = o.estado === "en_camino" ? '<span class="pill on">En camino</span>' : d.sin.includes(o.id) ? '<span class="pill bad">Revisa la dirección</span>' : p ? `<span class="pill">Ruta ${vi + 1} · llega ${hora(p.llega)}</span>${p.tarde > 2 ? ` <span class="pill bad">${p.tarde} min tarde</span>` : ""}${p.fuera ? ' <span class="pill bad">Fuera del turno</span>' : ""}` : "";
      return `<div class="row" style="flex-wrap:wrap"><div class="main" style="flex:1 1 190px"><div class="t" style="white-space:normal">${o.hora == null ? "Sin hora" : (o.desde != null ? hora(o.desde) + " a " : "") + hora(o.hora)} · ${esc([o.zona, o.zip].filter(Boolean).join(" ") || "zona sin confirmar")}</div><div class="s" style="white-space:normal">${sello(o.marca)} #${esc(o.no || "s/n")} ${est}</div></div>${mia && o.marca === "gaby" && o.estado === "pendiente" ? `<div class="acts"><button class="btn sm" type="button" data-ehora="${esc(o.id)}">Cambiar hora</button>${A.admin ? "" : `<button class="btn sm" type="button" data-ecambio="${esc(o.id)}" data-no="${esc(o.no || "s/n")}">Avisar a Isnel</button>`}</div>` : ""}</div>`;
    };
    // calendario: un día a la vez, hora por hora, con las entregas de las dos empresas
    const porHoras = () => {
      const semana = Array.from({ length: 8 }, (_, i) => sumar(A.hoy, i)), d = semana.includes(diaVisto) ? diaVisto : A.hoy, os = A.ordenes.filter((o) => o.dia === d), rutas = (A.dias[d] || { viajes: [] }).viajes, horas = new Map();
      for (let h = Math.floor(A.horario[0] / 60); h * 60 <= A.horario[1]; h++) horas.set(h, []);
      os.filter((o) => o.hora != null).forEach((o) => { const h = Math.floor(o.hora / 60); horas.set(h, [...(horas.get(h) || []), o]); });
      const sin = os.filter((o) => o.hora == null);
      return `<h3 style="margin:0">Hora por hora <span class="muted" style="font-weight:400">· el repartidor trabaja de ${hora(A.horario[0])} a ${hora(A.horario[1])}</span></h3><div class="chips">${semana.map((x) => { const n = A.ordenes.filter((o) => o.dia === x).length; return `<button class="chip" type="button" data-edia="${x}" aria-pressed="${x === d}">${dia(x, A.hoy)}${n ? ` · <b>${n}</b>` : ""}</button>`; }).join("")}</div>
      <div><b>${corto(d)}</b> <span class="muted">· ${plural(os.length, "entrega", "entregas")} · ${plural(rutas.length, "ruta", "rutas")}${rutas[0] ? " · primera salida " + hora(rutas[0].sale) : ""}</span></div>
      <div style="display:grid">${[...horas].sort((x, y) => x[0] - y[0]).map(([h, xs]) => `<div style="display:grid;grid-template-columns:74px minmax(0,1fr);gap:8px;padding:8px 0;border-top:1px solid var(--line);align-items:start"><b>${hora(h * 60)}</b>${xs.length ? `<div class="list">${xs.map(fila).join("")}</div>` : '<span class="muted">Libre</span>'}</div>`).join("")}</div>${sin.length ? `<b>Sin hora todavía</b><div class="list">${sin.map(fila).join("")}</div>` : ""}`;
    };
    return `${A.avisos.length ? `<h3 style="margin:0">Se pueden juntar</h3><div class="list">${A.avisos.map((v) => aviso(v, A)).join("")}</div>` : ""}
      <form class="f" data-econsulta><div class="fld"><label for="ecZ">¿Delivery nuevo? ZIP o dirección</label><input id="ecZ" name="zona" required placeholder="33166" autocomplete="off"></div><div class="fld"><label for="ecD">Día</label><input id="ecD" name="dia" type="date" required min="${A.hoy}" value="${A.hoy}"></div><div style="align-self:end"><button class="btn pri" type="submit">Ver la mejor hora</button></div></form><div data-econres>${consulta || ""}</div>
      ${porHoras()}`;
  }
  // Una orden ya subida no se edita: el vendedor avisa el cambio, el repartidor lo ve y a Isnel le llega
  function novedad(id, no, recargar) {
    const m = document.createElement("div"); m.className = "modal"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true"); m.setAttribute("aria-label", "Avisar a Isnel");
    m.innerHTML = `<div class="card2"><h2>Orden #${esc(no)}: avisar a Isnel</h2><form class="f"><div class="fld full"><label for="nvT">Qué pasó</label><select id="nvT" name="tipo"><option value="dir">Cambió la dirección</option><option value="otro">Hay otro problema</option></select></div>
      <div class="fld full" data-dir><label for="nvD">Dirección nueva, completa</label><input id="nvD" name="direccion" maxlength="200" placeholder="Número, calle, apto, ciudad, FL, ZIP" autocomplete="off"></div>
      <div class="fld" data-dir><label for="nvM">Millas exactas, solo ida</label><input id="nvM" name="millas" type="number" inputmode="decimal" min="0.1" step="0.1"></div>
      <div class="fld full"><label for="nvN" data-nota>Algo más (opcional)</label><textarea id="nvN" name="nota" rows="3" maxlength="300"></textarea></div>
      <p class="errmsg full" role="alert" style="margin:0"></p><div class="full" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" type="submit">Avisar</button><button class="btn" type="button" data-x>Cancelar</button></div></form></div>`;
    document.body.appendChild(m); const f = m.querySelector("form"), E = f.elements, err = f.querySelector(".errmsg"), quitar = () => m.remove(), es = () => E.tipo.value === "dir";
    const ver = () => { f.querySelectorAll("[data-dir]").forEach((x) => { x.hidden = !es(); }); E.direccion.required = E.millas.required = es(); E.nota.required = !es(); f.querySelector("[data-nota]").textContent = es() ? "Algo más (opcional)" : "Cuenta el problema"; };
    E.tipo.onchange = ver; ver(); m.querySelector("[data-x]").onclick = quitar; E.direccion.focus();
    f.onsubmit = async (e) => {
      e.preventDefault(); const b = f.querySelector('[type="submit"]'); b.disabled = true; err.textContent = "";
      try {
        const r = await api("/agenda/cambio", { id, nota: E.nota.value, ...(es() ? { direccion: E.direccion.value, millas: E.millas.value } : {}) }), n = String(r.tel || "").replace(/\D/g, "");
        m.querySelector(".card2").innerHTML = `<h2>Listo, quedó anotado</h2><p style="margin:0">Le sale a Isnel en su panel${es() ? " y el repartidor ya ve la dirección nueva" : ""}.</p>${r.aviso ? `<p class="errmsg" style="margin:0">${esc(r.aviso)}</p>` : ""}<div style="display:flex;gap:8px;flex-wrap:wrap">${n.length >= 10 ? `<a class="btn pri" target="_blank" rel="noopener" href="https://wa.me/${n.length === 10 ? "1" + n : n}?text=${encodeURIComponent(r.texto)}">Mandárselo por WhatsApp</a>` : ""}<button class="btn" type="button">Cerrar</button></div>`;
        m.querySelector("button").onclick = quitar; recargar().catch(() => {});
      } catch (x) { err.textContent = x.message; b.disabled = false; }
    };
  }
  async function accionAgenda(t, recargar, pintar) {
    const d = t.dataset;
    if (d.edia) { diaVisto = d.edia; pintar(); return true; }
    if (d.ecopia) { copiar(mensajes[d.ecopia] || ""); return true; }
    if (d.ecambio) { novedad(d.ecambio, d.no, recargar); return true; }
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

  // ---------------------------------------------------------------- calendario por horas al hacer la orden
  // Las hojas de orden traen un hueco [data-ecal]; aquí se llena con el día por horas de las dos empresas.
  const dias = new Map(); // respuestas del servidor, para volver a pintar sin esperar
  let calPausa = 0;
  function datosOrden(f) {
    const q = (...s) => { for (const x of s) { const e = f.querySelector(x); if (e) return e; } return null; }, v = (e) => (e ? e.value.trim() : "");
    const fecha = q('[data-k="fecha"]', 'input[type="date"][id$="Del"]'), hr = q('[data-k="hora"]', 'input[id$="Hora"]'), dir = q('[data-k="direccion"]', 'input[id$="Dir"]'), cobra = q('input[id$="DelAmt"]');
    if (!fecha || !hr || !dir || v(q('[data-k="ciudad"]')) === "houston") return null;
    if (!dir.dataset.k && !v(dir) && !Number(v(cobra))) return null; // en “Subir orden”, solo si lleva delivery
    const m = v(q('[data-k="brand"]', 'select[id$="Brand"]')), t = v(dir), zip = (t.match(/\b3[234]\d{3}\b(?!.*\b3[234]\d{3}\b)/) || [""])[0];
    const mi = q('[data-k="millas"]', 'input[id$="Mi"]');
    return { hr, mi, dia: v(fecha), hora: v(hr), marca: /gaby/i.test(m) ? "gaby" : /abba/i.test(m) || !m ? "abba" : "", zona: document.activeElement === dir ? zip : t.length > 7 ? t : zip }; // mientras escriben, basta el ZIP
  }
  const conQuien = (h) => h.con.map((c) => `${esc(c.empresa)} #${esc(c.no || "s/n")}${c.zona ? ` (${esc(c.zona)})` : ""}`).join(" y ");
  function calendarioHtml(r) {
    const el = r.elegida, su = r.sugerida, filas = new Map(), fila = (h) => { const k = Math.floor(h / 60); if (!filas.has(k)) filas.set(k, { os: [], h: null }); return filas.get(k); };
    for (let h = Math.ceil(r.horario[0] / 60) * 60; h <= r.horario[1]; h += 60) fila(h);
    r.ordenes.filter((o) => o.hora != null).forEach((o) => fila(o.hora).os.push(o)); r.horas.forEach((h) => { fila(h.hora).h = h; });
    const sin = r.ordenes.filter((o) => o.hora == null), mejor = r.mejores[0];
    const una = (o) => `<span style="display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap">${sello(o.marca)} <span>#${esc(o.no || "s/n")} ${esc([o.zona, o.zip].filter(Boolean).join(" "))}${o.hora != null && o.hora % 60 ? " · " + hora(o.hora) : ""}${o.junta ? ` · <b>ruta ${o.ruta}</b>` : ""}</span></span>`;
    const nota = !el ? "" : el.hora > r.horario[1] || el.hora < r.horario[0] ? `<b>${hora(el.hora)}</b> está fuera del turno del repartidor (${hora(r.horario[0])} a ${hora(r.horario[1])}).`
      : el.tarde > 2 ? `A las <b>${hora(el.hora)}</b> el repartidor no alcanza a llegar a tiempo a todas. Escoge otra hora.`
      : el.con.length ? `✅ A las <b>${hora(el.hora)}</b> se une sola a la ruta con ${conQuien(el)}.`
      : `A las <b>${hora(el.hora)}</b> sale en un viaje aparte.${su ? ` <b>Aviso:</b> si el cliente puede a las <b>${hora(su.hora)}</b>, sale junta con ${conQuien(su)} y se ahorran unas ${Math.round(el.extra - su.extra)} millas.` : ""}`;
    return `<div style="border:1px solid var(--line);border-radius:12px;padding:12px;display:grid;grid-template-columns:minmax(0,1fr);gap:8px"><div><b>🚚 Deliveries del ${corto(r.dia)}</b> <span class="muted">· Gaby Flowers y ABBA Roses · toca una hora para ponerla</span></div>
      ${nota ? `<div style="background:var(${el.tarde > 2 || su ? "--warn-soft" : el.con.length ? "--ok-soft" : "--sunk"});border-radius:10px;padding:10px" role="status">${nota}</div>` : r.zona ? "" : '<div class="muted" style="font-size:.88rem">Pon la dirección con su ZIP y aquí sale qué hora conviene.</div>'}
      ${r.millas != null ? `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span>Según el mapa son <b>${r.millas} millas</b> de ida: Gaby le paga <b>${money(r.millas * r.tarifa)}</b> a ABBA.</span><button class="btn sm" type="button" data-ecalmi="${r.millas}">Poner ${r.millas} millas</button></div>` : ""}
      <div style="display:grid;gap:4px">${[...filas].sort((x, y) => x[0] - y[0]).map(([k, f]) => {
        const m = k * 60, ya = m < r.desde && !f.h, fuera = m > r.horario[1] || m + 59 < r.horario[0], act = r.pedida != null && Math.floor(r.pedida / 60) === k, h = f.h;
        const est = ya || fuera ? "" : !h ? "" : h.tarde > 2 ? '<span class="pill bad">No alcanza</span>' : h.con.length ? `<span class="pill on">${mejor && h.hora === mejor.hora ? "✅ Mejor hora" : "Se une a la ruta"}</span>` : '<span class="pill">Viaje aparte</span>';
        return `<button type="button" data-ecalh="${hora(m)}" ${ya || fuera ? "disabled" : ""} aria-pressed="${act}" style="display:grid;grid-template-columns:74px minmax(0,1fr);gap:8px;align-items:center;text-align:left;width:100%;padding:8px 10px;border-radius:9px;border:${act ? "2px solid var(--accent)" : "1px solid var(--line)"};background:${f.os.length ? "var(--sunk)" : "var(--surface)"};color:inherit;font:inherit;font-size:.9rem;${ya || fuera ? "opacity:.55" : "cursor:pointer"}"><b>${hora(m)}</b><span style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;justify-content:space-between"><span style="display:grid;gap:4px;min-width:0">${f.os.map(una).join("") || '<span class="muted">Libre</span>'}</span>${est}</span></button>`;
      }).join("")}</div>${sin.length ? `<div class="muted" style="font-size:.88rem;display:grid;gap:4px"><b>Sin hora todavía</b>${sin.map(una).join("")}</div>` : ""}</div>`;
  }
  function calendario() {
    document.querySelectorAll("[data-ecal]").forEach(async (caja) => {
      const f = caja.closest("form"), d = f && datosOrden(f);
      if (!d || !d.marca || !/^\d{4}-\d{2}-\d{2}$/.test(d.dia)) { if (caja.innerHTML) caja.innerHTML = ""; caja._k = ""; return; }
      const k = [d.dia, d.zona, d.hora, d.marca].join("|"), g = dias.get(k), fresco = g && Date.now() - g.t < 60000;
      if (g && caja._t !== k + g.t) { caja._t = k + g.t; caja.innerHTML = g.html; }
      if (fresco || document.hidden || Date.now() < calPausa) return;
      if (caja._k !== k) { caja._k = k; return; } // espera a que dejen de escribir
      if (caja._pide) return; caja._pide = true;
      try { const r = await api("/agenda/consulta", { calendario: true, dia: d.dia, zona: d.zona, hora: d.hora, marca: d.marca }); if (dias.size > 60) dias.clear(); dias.set(k, { t: Date.now(), html: calendarioHtml(r) }); }
      catch (e) { if (e.red) calPausa = Date.now() + 60000; else dias.set(k, { t: Date.now(), html: "" }); } // sin servidor o con un día que ya pasó, la orden se hace igual
      finally { caja._pide = false; }
    });
  }
  function poner(b) {
    const d = datosOrden(b.closest("form")), e = d && (b.dataset.ecalh ? d.hr : d.mi); if (!e) return;
    e.value = b.dataset.ecalh || b.dataset.ecalmi; for (const t of ["input", "change"]) e.dispatchEvent(new Event(t, { bubbles: true }));
  }

  // ---------------------------------------------------------------- portales de los vendedores
  function portal(cfg) {
    const marcas = (cfg.brands || []).filter((b) => /^(gaby flowers|abba roses)$/i.test(b)); if (!marcas.length) return;
    const view = document.getElementById("view"); if (!view) return;
    // Quien vende Gaby Flowers no cambia la hora de los deliveries de ABBA (Isnel, 28 dic 2026). El administrador sí puede.
    const mias = marcas.map((b) => (/gaby/i.test(b) ? "gaby" : "abba")), sinHoraAbba = mias.includes("gaby"), cuales = sinHoraAbba ? ["gaby"] : mias;
    if (sinHoraAbba && !Lion.viewing) new MutationObserver(() => {
      const h = document.getElementById("enH"); if (!h || h.disabled) return; // la hoja “Cambiar entrega” solo existe en las órdenes de ABBA
      h.disabled = true; h.insertAdjacentHTML("afterend", '<p class="muted" style="margin:0;font-size:.88rem">La hora de los deliveries de ABBA solo la cambia ABBA.</p>');
    }).observe(document.body, { childList: true, subtree: true });
    const caja = document.createElement("div"); caja.className = "wrap"; caja.id = "entregasBox"; caja.hidden = true; view.after(caja);
    // El calendario solo sale en “Crear orden”, debajo de la hoja: fijo arriba de todo tapaba las demás pestañas (Isnel, 29 dic 2026)
    const tabs = document.getElementById("tabs"), colocar = () => {
      const donde = tabs && tabs.querySelector('[data-tab="crear"]') ? "crear" : "ordenes", act = tabs && tabs.querySelector('[aria-selected="true"]');
      caja.hidden = !A || !act || act.dataset.tab !== donde;
    };
    if (tabs) new MutationObserver(colocar).observe(tabs, { childList: true });
    let ids = [], A = null, abierto = true, avisados = "", consulta = "", t = null, ocupado = false;
    const pintar = () => {
      if (!A || escribiendo(caja)) return;
      // un aviso nuevo abre la agenda una sola vez; después queda como la deje la persona
      const mios = A.avisos.filter((v) => v.mover.some((m) => A.marcas.includes(m.marca))).map((v) => v.a.id + v.b.id).join(); if (mios && mios !== avisados) abierto = true; avisados = mios;
      const n = (d) => A.ordenes.filter((o) => o.dia === d).length;
      colocar();
      caja.innerHTML = `<section class="panel" style="margin:16px 0"><details ${abierto ? "open" : ""}><summary style="cursor:pointer"><b>🚚 Calendario de deliveries</b> <span class="muted">· hoy ${n(A.hoy)} · mañana ${n(sumar(A.hoy, 1))}</span>${A.avisos.length ? ` <span class="pill warn">${A.avisos.length} para juntar</span>` : ""}</summary><div style="display:grid;gap:14px;margin-top:14px">${agendaHtml(A, consulta)}</div></details></section>`;
      caja.querySelector("details").ontoggle = (e) => { abierto = e.target.open; };
    };
    const cargar = async () => { A = await api("/agenda"); A.marcas = cuales; pintar(); };
    const sincronizar = async () => {
      if (ocupado || document.hidden || !Lion.token) return; ocupado = true;
      try {
        const r = await api("/sync", { w: Lion.viewing || undefined, ids });
        for (const x of r.entregadas) if (Lion.marcarEntregada) await Lion.marcarEntregada(x.id, x.dia, "Entregada por el repartidor a las " + horaT(x.t) + (x.recibio ? " · recibió " + x.recibio : "") + (x.cobro ? ` · cobró ${money(x.cobro)} (${x.metodo})` : x.metodo ? " · pago: " + x.metodo : ""));
        await cargar();
      } catch (e) { if (!A) setTimeout(sincronizar, 6000); } finally { ocupado = false; } // si falla al abrir, no espera el minuto
    };
    caja.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) accionAgenda(b, cargar, pintar); });
    caja.addEventListener("submit", async (e) => { e.preventDefault(); consulta = await consultar(e.target); });
    Lion.db.collection("sales").onSnapshot((s) => {
      ids = s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => !x.delivered && x.status !== "cancelada" && /^(gaby flowers|abba roses)$/i.test(x.brand || "")).sort((a, b) => String(b.deliveryDay || "").localeCompare(String(a.deliveryDay || ""))).slice(0, 300).map((x) => x.id);
      clearTimeout(t); t = setTimeout(sincronizar, 1500);
    }, () => {});
    if (Lion.token) cargar().catch(() => {}); // el calendario sale enseguida, sin esperar a que bajen las órdenes
    setInterval(sincronizar, 60000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sincronizar(); }); // si la página abrió en otra pestaña, el calendario sale al volver
    setInterval(calendario, 500);
    // “Subir orden” de Gaby: si lleva delivery, van la dirección y las millas exactas. Sin eso no se guarda.
    document.addEventListener("submit", (e) => {
      const f = e.target, mi = f.querySelector && f.querySelector('input[id$="Mi"]'), d = mi && datosOrden(f); if (!d || d.marca !== "gaby") return;
      const dir = f.querySelector('input[id$="Dir"]'), falta = !dir.value.trim() ? [dir, "Falta la dirección del delivery."] : !/\b3[234]\d{3}\b/.test(dir.value.replace(/^\s*\d+/, "")) ? [dir, "Ponle la ciudad y el ZIP (5 números) a la dirección. Sin eso no entra en la ruta."] : !(Number(mi.value) > 0) ? [mi, "Pon las millas exactas del delivery, solo ida."] : null;
      if (falta) { e.preventDefault(); e.stopImmediatePropagation(); toast(falta[1]); falta[0].focus(); }
    }, true);
    document.addEventListener("click", (e) => { const b = e.target.closest("[data-ecalh],[data-ecalmi]"); if (b) poner(b); });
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
      <div class="s" style="white-space:normal">${esc(o.direccion || "Sin dirección")}${o.hora ? " · pedida para " + esc(o.hora) : " · sin hora"}${o.saldo && !o.cobro ? ` · por cobrar ${money(o.saldo)}` : ""}</div>
      ${o.marca === "gaby" && o.estado !== "fallida" ? `<div class="s" style="white-space:normal">${o.cargo && o.cargo.total != null ? `Se le cobran a Gaby <b>${o.cargo.millas} millas · ${money(o.cargo.total)}</b>` : o.estado === "entregada" ? "No se le cobró a Gaby" : o.millasOrden ? `Se le van a cobrar a Gaby <b>${o.millasOrden} millas · ${money(o.millasOrden * D.ajustes.tarifa)}</b>` : "Santi no puso las millas"}</div>` : ""}
      ${o.estado === "entregada" ? `<div class="s" style="white-space:normal">${o.aMano ? "Marcada desde el panel" : horaT(o.fin)}${o.recibio ? " · recibió " + esc(o.recibio) : ""}${o.cobro ? ` · cobró ${money(o.cobro)} (${esc(o.metodo)})` : o.metodo ? " · pago: " + esc(o.metodo) : ""}${o.sinFoto ? " · <b>sin foto</b>" : ""}</div>` : ""}${o.motivo ? `<div class="s" style="white-space:normal;color:var(--bad)">${esc(o.motivo)}</div>` : ""}
      ${x && x.tarde > 2 ? `<div class="s" style="color:var(--bad)">Llegaría ${x.tarde} minutos tarde</div>` : ""}${x && x.fuera ? '<div class="s" style="color:var(--bad)">Pedida fuera del turno del repartidor</div>' : ""}${o.falta || o.aprox ? `<div class="s" style="color:var(--bad)">${esc(o.falta || "El mapa no encontró la dirección exacta")}</div>` : ""}</div>
      <div class="acts">${btnFotos(o)}${o.estado === "fallida" ? `<button class="btn sm ok" type="button" data-repro="${esc(o.id)}">Reprogramar</button>` : ""}${o.estado === "pendiente" ? `<button class="btn sm" type="button" data-editar="${esc(o.id)}">Editar</button><button class="btn sm" type="button" data-hecha="${esc(o.id)}">Ya se entregó</button>` : ""}${o.aMano && o.marca === "gaby" ? `<button class="btn sm" type="button" data-millas="${esc(o.id)}">Cambiar millas</button>` : ""}</div></div>`;
    function pintar() {
      const a = D.ajustes, por = (id) => D.ordenes.find((o) => o.id === id), sin = new Map(D.plan.sin.map((x) => [x.id, x.falta]));
      const vis = D.ordenes.filter((o) => !o.excluida && !o.cancelada), enc = D.activa ? D.activa.ids.map(por).filter(Boolean) : [], hechas = vis.filter((o) => ["entregada", "fallida"].includes(o.estado) && !enc.includes(o)), turno = D.turnos.find((t) => t.dia === D.dia);
      const mano = vis.filter((o) => o.cerradaPortal && o.estado === "pendiente"), fuera = D.ordenes.filter((o) => o.excluida);
      const faltan = [!a.base && "la dirección del taller", !a.clave && "la contraseña del repartidor"].filter(Boolean);
      const debe = D.cuenta.reduce((s, x) => s + x.debe, 0), rec = (t) => (t.fin && t.fin.mi ? t.fin.mi - t.ini.mi : null);
      const semana = (s) => {
        cuentas[s.semana] = `Deliveries de Gaby Flowers\nDel ${corto(s.semana)} al ${corto(s.hasta)}\n\n${s.filas.map((f) => `#${f.no} · ${corto(f.dia)} · ${f.millas == null ? "millas por revisar" : `${f.millas} millas · ${money(f.total)}`}`).join("\n")}\n\nTotal: ${s.millas} millas · ${money(s.total)}${s.debe !== s.total ? `\nPendiente: ${money(s.debe)}` : ""}`;
        return `<div style="display:grid;gap:8px"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><b>${corto(s.semana)} a ${corto(s.hasta)}</b> ${s.debe ? `<span class="pill warn">Debe ${money(s.debe)}</span>` : '<span class="pill on">Pagada</span>'}${s.revisar ? `<span class="pill bad">${s.revisar} por revisar</span>` : ""}<button class="btn sm" type="button" data-copiac="${s.semana}">Copiar cuenta</button>${s.debe ? `<button class="btn sm ok" type="button" data-pago="${s.semana}">Marcar pagada</button>` : `<button class="btn sm ghost" type="button" data-despago="${s.semana}">Deshacer pago</button>`}</div>
          <div class="scroll"><table class="t"><thead><tr><th>Orden</th><th>Día</th><th>Dirección</th><th class="r">Millas</th><th class="r">Cobro</th><th></th></tr></thead><tbody>${s.filas.map((f) => `<tr><td>#${esc(f.no)}</td><td>${corto(f.dia)}</td><td>${esc(f.direccion)}</td><td class="r">${f.millas == null ? "—" : (f.aprox ? "≈ " : "") + f.millas}${f.de === "mapa" ? '<small class="muted" style="display:block">según el mapa</small>' : ""}</td><td class="r">${f.total == null ? "—" : money(f.total)}</td><td><button class="btn sm ghost" type="button" data-millas="${esc(f.id)}">Corregir</button></td></tr>`).join("")}<tr style="background:var(--accent-soft)"><td colspan="3"><b>Total</b></td><td class="r"><b>${s.millas}</b></td><td class="r"><b>${money(s.total)}</b></td><td></td></tr></tbody></table></div></div>`;
      };
      const tablaGas = (xs, a) => {
        const dadas = xs.filter((x) => x.dada), mes = D.hoy.slice(0, 7), tot = dadas.filter((x) => x.dia.startsWith(mes)).reduce((s, x) => s + x.monto, 0);
        return `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span>Este mes: <b>${money(tot)}</b></span><button class="btn sm" type="button" data-gasnueva>Anotar ${money(a.gasolina)}</button></div>${dadas.length ? `<div class="scroll"><table class="t"><thead><tr><th>Día</th><th class="r">Monto</th><th></th></tr></thead><tbody>${dadas.map((x) => `<tr><td>${corto(x.dia)}</td><td class="r">${money(x.monto)}</td><td><button class="btn sm ghost" type="button" data-gasborra="${x.id}">Borrar</button></td></tr>`).join("")}</tbody></table></div>` : ""}`;
      };
      const filaTurno = (t) => {
        const k = rec(t), ojo = [t.antes && t.ini.mi - t.antes > 2 && `${num(t.ini.mi - t.antes)} millas entre turnos`, k != null && k - t.rutas > Math.max(10, t.rutas * 0.25) && `${num(Math.round(k - t.rutas))} millas más que las rutas`, t.ini.leido && t.ini.leido !== t.ini.mi && `en la foto inicial se leyó ${num(t.ini.leido)}`, t.fin && !t.fin.mi && "faltan las millas finales", t.fin && t.fin.leido && t.fin.leido !== t.fin.mi && `en la foto final se leyó ${num(t.fin.leido)}`, t.nota, t.corregido && "corregido por ti"].filter(Boolean);
        return `<tr><td>${corto(t.dia)}</td><td class="r">${num(t.ini.mi)}<small class="muted" style="display:block">${horaT(t.ini.t)}</small></td><td class="r">${t.fin ? `${t.fin.mi ? num(t.fin.mi) : "Sin millas"}<small class="muted" style="display:block">${horaT(t.fin.t)}</small>` : "—"}</td><td class="r"><b>${k == null ? "—" : num(k)}</b></td><td class="r">${t.rutas ?? "—"}</td><td style="white-space:normal">${esc(ojo.join(" · "))}</td><td>${t.ini.foto ? `<button class="btn sm" type="button" data-foto="${t.ini.foto}" data-t="Millas al empezar">Foto inicial</button>` : ""} ${t.fin && t.fin.foto ? `<button class="btn sm" type="button" data-foto="${t.fin.foto}" data-t="Millas al terminar">Foto final</button>` : ""} <button class="btn sm ghost" type="button" data-turno="${t.dia}">Corregir</button></td></tr>`;
      };
      caja.innerHTML = `<section class="panel"><div class="panel-h"><h2>🚚 Entregas</h2><span class="muted"><a href="/repartidor/" target="_blank" rel="noopener">Abrir el portal del repartidor</a></span></div>
        ${(D.novedades || []).map((x) => `<div class="banner" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between"><span>🔔 <b>${esc(x.quien)} · #${esc(x.no || "s/n")}</b> ${esc(x.txt)}</span><button class="btn sm" type="button" data-visto="${esc(x.k)}">Visto</button></div>`).join("")}
        ${faltan.length ? `<div class="banner">Para empezar falta ${faltan.join(" y ")}. Se ponen abajo, en Ajustes.</div>` : D.plan.aviso ? `<div class="banner">${esc(D.plan.aviso)}</div>` : ""}
        ${(D.pagos || []).map((o) => `<div class="banner" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span>💵 El repartidor ya llegó con <b>#${esc(o.no)}</b> de ${esc(o.empresa)} (${esc(o.cliente)}). Debe <b>${money(o.saldo)}</b> y espera tu respuesta.</span>${o.pago.foto ? `<button class="btn sm" type="button" data-foto="${esc(o.pago.foto)}" data-t="Orden ${esc(o.no)}">Ver el ramo</button>` : ""}<button class="btn sm ok" type="button" data-pagoid="${esc(o.id)}" data-resp="pagado">Ya pagó</button><button class="btn sm" type="button" data-pagoid="${esc(o.id)}" data-resp="cash">Que reciba cash</button></div>`).join("")}
        ${(D.cash || []).length ? `<div class="banner" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span>💵 El repartidor tiene <b>${money(D.cash.reduce((s, x) => s + x.monto, 0))}</b> en cash${a.cashA ? ` para entregarle a ${esc(a.cashA)}` : ""}: ${D.cash.map((x) => `#${esc(x.no)} ${money(x.monto)}`).join(", ")}</span><button class="btn sm ok" type="button" data-cashok>Ya lo entregó</button></div>` : ""}
        ${(D.gasolina || []).filter((x) => !x.dada).map((x) => `<div class="banner" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span>⛽ El repartidor pide gasolina${x.cuando ? ` (${esc(x.cuando.toLowerCase())})` : ""}: <b>${money(x.monto)}</b>${a.zelle ? ` · Zelle: <b>${esc(a.zelle)}</b>` : ""}</span><button class="btn sm ok" type="button" data-gasdi="${x.id}">Ya se los di</button></div>`).join("")}
        ${D.atrasadas.length ? `<h3 style="margin:0">Quedaron pendientes</h3><div class="list">${D.atrasadas.map((o) => orden({ ...o, falta: o.dia ? "Era para " + corto(o.dia) : "Falta la fecha" })).join("")}</div>` : ""}
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn sm" type="button" data-dia="-1" aria-label="Día anterior">←</button><input type="date" value="${D.dia}" data-fecha aria-label="Día" style="border:1px solid var(--line);border-radius:9px;padding:6px 8px;background:var(--bg)"><button class="btn sm" type="button" data-dia="1" aria-label="Día siguiente">→</button><b>${dia(D.dia, D.hoy)}</b><button class="btn sm ghost" type="button" data-ref>Actualizar</button></div>
        <div class="kv"><div class="stat"><span class="lbl">Entregas</span><b>${vis.filter((o) => o.estado === "entregada").length} de ${vis.length}</b></div><div class="stat"><span class="lbl">Carro</span><b>${turno ? (turno.fin ? (rec(turno) == null ? "Terminó " + horaT(turno.fin.t) : num(rec(turno)) + " millas") : "En turno") : "Sin empezar"}</b><span class="muted">${turno ? `${num(turno.ini.mi)}${turno.fin && turno.fin.mi ? " → " + num(turno.fin.mi) : " al empezar"}` : ""}</span></div><div class="stat hl"><span class="lbl">Gaby debe por delivery</span><b>${money(debe)}</b><span class="muted">${money(a.tarifa)} por milla, ${a.modo === "ida" ? "solo ida" : "ida y vuelta"}</span></div></div>
        ${enc.length ? `<h3 style="margin:0">En la calle ahora <span class="muted" style="font-weight:400">· regresa como a las ${hora(D.activa.regresa)}</span></h3><div class="list">${enc.map((o) => orden(o, (D.activa.plan || {})[o.id])).join("")}</div>` : ""}
        ${D.plan.viajes.map((v, i) => `<h3 style="margin:0">Ruta ${i + 1} <span class="muted" style="font-weight:400">· sale ${hora(v.sale)} · regresa ${hora(v.regresa)}</span></h3><div class="list">${v.paradas.map((x) => (por(x.id) ? orden(por(x.id), x) : "")).join("")}</div>`).join("")}
        ${sin.size ? `<h3 style="margin:0">Falta un dato para ponerlas en ruta</h3><div class="list">${[...sin].map(([id, f]) => (por(id) ? orden({ ...por(id), falta: f || "Falta la dirección del taller" }) : "")).join("")}</div>` : ""}
        ${hechas.length ? `<h3 style="margin:0">Terminadas</h3><div class="list">${hechas.map((o) => orden(o)).join("")}</div>` : ""}
        ${mano.length ? `<h3 style="margin:0">Marcadas a mano en el portal</h3><div class="list">${mano.map((o) => `<div class="row"><div class="main"><div class="t">#${esc(o.no)} · ${esc(o.cliente)} ${sello(o.marca)}</div><div class="s" style="white-space:normal">No pasó por el repartidor${o.marca === "gaby" && !o.cargo ? ", así que no se le cobró a Gaby" : ""}.</div></div>${o.marca === "gaby" && !o.cargo ? `<div class="acts"><button class="btn sm" type="button" data-millas="${esc(o.id)}">Cobrar millas</button></div>` : ""}</div>`).join("")}</div>` : ""}
        ${!vis.length ? '<div class="empty">No hay entregas para este día.</div>' : ""}
        ${fuera.length ? `<p class="muted" style="margin:0">Fuera de la ruta: ${fuera.map((o) => `#${esc(o.no)} <button class="btn sm ghost" type="button" data-volver="${esc(o.id)}">Devolver</button>`).join(" ")}</p>` : ""}
        ${det("agenda", `Calendario de deliveries de Gaby y ABBA${D.agenda.avisos.length ? ` <span class="pill warn">${D.agenda.avisos.length}</span>` : ""}`, agendaHtml({ ...D.agenda, marcas: ["gaby", "abba"], admin: true }, consulta), true)}
        ${det("gaby", "Cuenta de Gaby Flowers por milla", D.cuenta.length ? D.cuenta.map(semana).join("") : '<div class="empty">Cuando el repartidor entregue una orden de Gaby, aparece aquí con sus millas.</div>')}
        ${det("tiempos", "Horas de cada salida", (D.viajes || []).length ? `<div class="scroll"><table class="t"><thead><tr><th>Día</th><th>Salió</th><th>Entregas</th><th>Llegó al warehouse</th><th>Afuera</th></tr></thead><tbody>${D.viajes.map((v) => { const u = v.h[v.h.length - 1], dm = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`), mas = (t, e) => (e && t - e > a.demora ? ` <b style="color:var(--bad)">${dm(t - e)} de más</b>` : ""), vu = v.llego && u ? Math.round((v.llego - u.fin) / 6e4) : 0; return `<tr><td>${corto(v.dia)}</td><td>${horaT(v.salio)}</td><td style="white-space:normal">${v.h.map((x) => `<div>#${esc(x.no)} ${x.estado === "entregada" ? "entregada" : "no se entregó"} ${horaT(x.fin)} · ${dm(x.tardo)}${mas(x.tardo, x.est)}</div>`).join("") || "En camino"}</td><td style="white-space:normal">${v.llego ? `${horaT(v.llego)} · volvió en ${dm(vu)}${mas(vu, v.estVuelta)}` : "—"}</td><td>${v.llego ? dm(Math.round((v.llego - v.salio) / 6e4)) : "—"}</td></tr>`; }).join("")}</tbody></table></div>` : '<div class="empty">Cuando el repartidor haga una salida, aquí quedan sus horas.</div>')}
        ${det("carro", "Millas del carro", D.turnos.length ? `<div class="scroll"><table class="t"><thead><tr><th>Día</th><th class="r">Empezó</th><th class="r">Terminó</th><th class="r">Recorrió</th><th class="r">Según las rutas</th><th>Revisar</th><th></th></tr></thead><tbody>${D.turnos.map(filaTurno).join("")}</tbody></table></div>` : '<div class="empty">Todavía no ha empezado ningún turno.</div>')}
        ${det("gasolina", "Gasolina", tablaGas(D.gasolina || [], a))}
        ${det("telegram", "Bot de Telegram", formTg(a.telegram), !a.telegram || !a.telegram.chats.length)}
        ${det("ajustes", "Ajustes", formAjustes(a), faltan.length > 0)}</section>`;
      caja.querySelectorAll("details").forEach((x) => (x.ontoggle = () => (abiertos[x.dataset.k] = x.open)));
    }
    const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const campo = (n, l, v, extra = "", full) => `<div class="fld ${full ? "full" : ""}"><label for="ea_${n}">${l}</label><input id="ea_${n}" name="${n}" value="${esc(v)}" ${extra}></div>`;
    const ROL = { todo: "Todo (Lion)", gaby: "Gaby Flowers", abba: "ABBA Roses" };
    const formTg = (t) => `${t ? `<p style="margin:0 0 10px">Conectado: <a href="https://t.me/${esc(t.bot)}" target="_blank" rel="noopener">@${esc(t.bot)}</a>. Manda a cada quien su enlace: lo abre y toca Iniciar.</p>
      ${Object.keys(ROL).map((r) => `<p style="margin:0 0 8px"><b>${ROL[r]}</b><br><a href="https://t.me/${esc(t.bot)}?start=${esc(t.codigos[r])}" target="_blank" rel="noopener">Entrar</a> · <a href="https://t.me/${esc(t.bot)}?startgroup=${esc(t.codigos[r])}" target="_blank" rel="noopener">Poner en un grupo</a> · <button class="btn sm" type="button" data-tgcopia="https://t.me/${esc(t.bot)}?start=${esc(t.codigos[r])}">Copiar enlace</button></p>`).join("")}
      ${t.chats.length ? `<p class="lbl" style="margin:12px 0 6px">Reciben avisos</p>${t.chats.map((c) => `<p style="margin:0 0 6px">${esc(c.nombre)} <span class="muted">· ${ROL[c.rol]}</span> <button class="btn sm" type="button" data-tgquita="${esc(c.id)}">Quitar</button></p>`).join("")}` : ""}` : `<p style="margin:0 0 10px">En Telegram abre <a href="https://t.me/BotFather" target="_blank" rel="noopener">BotFather</a>, escribe /newbot, ponle un nombre y pega aquí la clave que te da.</p>`}
      <form class="f" data-tg autocomplete="off">${campo("token", t ? "Cambiar de bot (pega la clave nueva)" : "Clave del bot", "", 'required autocomplete="off" placeholder="123456789:AA…"', true)}<div class="full"><button class="btn ${t ? "" : "pri"}" type="submit">Conectar</button></div></form>`;
    const formAjustes = (a) => `<form class="f" data-ajustes autocomplete="off">
      ${campo("nombre", "Nombre del repartidor", a.nombre)}${campo("clave", a.clave ? "Contraseña nueva (vacío: no cambia)" : "Contraseña del repartidor", "", 'type="text" minlength="6" autocomplete="off"')}
      ${campo("base", "Dirección del taller (de donde sale el carro)", a.base, 'placeholder="Número, calle, ciudad, FL, ZIP"', true)}${campo("gabyRecogida", "Si las flores de Gaby se recogen en otro lugar, ponlo aquí", a.gabyRecogida, 'placeholder="Vacío: salen del mismo taller"', true)}
      <div class="sep lbl">Cobro a Gaby Flowers</div>${campo("tarifa", "Dólares por milla", a.tarifa, 'type="number" min="0" step="0.01"')}<div class="fld"><label for="ea_modo">Millas que se cobran</label><select id="ea_modo" name="modo"><option value="ida" ${a.modo === "ida" ? "selected" : ""}>Solo ida</option><option value="ida_vuelta" ${a.modo === "ida_vuelta" ? "selected" : ""}>Ida y vuelta</option></select></div>
      <div class="sep lbl">Turno y rutas</div>${campo("inicio", "Empieza", hm(a.inicio), 'type="time"')}${campo("fin", "Termina", hm(a.fin), 'type="time"')}${campo("temprano", "Minutos que puede llegar antes de la hora pedida", a.temprano, 'type="number" min="0" max="240"')}${campo("maxParadas", "Máximo de entregas por ruta", a.maxParadas, 'type="number" min="1" max="15"')}${campo("servicio", "Minutos en cada entrega", a.servicio, 'type="number" min="0" max="60"')}${campo("juntar", "Salen juntas si las pidieron con máximo estos minutos de diferencia", a.juntar, 'type="number" min="0" max="480"')}${campo("demora", "Avisar por Telegram si se demora más de estos minutos", a.demora, 'type="number" min="5" max="240"')}${campo("cerca", "Millas para decir que están cerca", a.cerca, 'type="number" min="0.5" max="30" step="0.5"')}
      <div class="sep lbl">A quién llama el repartidor si hay un problema o la orden debe dinero (uno por línea: nombre, teléfono)</div>${["gaby", "abba"].map((m) => `<div class="fld"><label for="ea_c_${m}">Órdenes de ${m === "gaby" ? "Gaby Flowers" : "ABBA Roses"}</label><textarea id="ea_c_${m}" name="c_${m}" rows="2" placeholder="Nombre, 305 555 0123">${esc((a.contactos[m] || []).map((c) => c.nombre + ", " + c.tel).join("\n"))}</textarea></div>`).join("")}${campo("gasolina", "Dólares para gasolina cada vez", a.gasolina, 'type="number" min="1" step="1"')}${campo("gasTel", "WhatsApp al que pide la gasolina", a.gasTel, 'type="tel" placeholder="305 555 0123"')}${campo("zelle", "Zelle del repartidor", a.zelle, 'placeholder="Teléfono o correo"')}${campo("cashA", "A quién le entrega el cash que recibe", a.cashA || "", 'placeholder="Nombre"')}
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
    // una entrega que se hizo sin el portal del repartidor
    function yaEntregada(o) {
      const g = o.marca === "gaby", m = document.createElement("div"); m.className = "modal"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true"); m.setAttribute("aria-label", "Ya se entregó");
      m.innerHTML = `<div class="card2"><h2>Orden #${esc(o.no)}: ya se entregó</h2><form class="f"><p class="full" style="margin:0">Sale de la lista del repartidor.</p>${g ? `<div class="fld full"><label for="heM">Millas que se le cobran a Gaby, solo ida</label><input id="heM" name="millas" type="number" inputmode="decimal" min="0" max="999" step="0.1" value="${o.millasOrden || ""}" placeholder="Vacío: no se le cobra"></div>` : ""}<p class="errmsg full" role="alert" style="margin:0"></p><div class="full" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" type="submit">Guardar</button><button class="btn" type="button">Cancelar</button></div></form></div>`;
      document.body.appendChild(m); m.querySelector('[type="button"]').onclick = () => m.remove();
      m.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const mi = g ? Number(e.target.elements.millas.value) : 0; try { await api("/admin/orden", { id: o.id, entregada: true, ...(mi > 0 ? { millas: mi } : {}) }); m.remove(); await cargar(); } catch (x) { m.querySelector(".errmsg").textContent = x.message; } };
    }
    caja.addEventListener("click", async (e) => {
      const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
      const manda = async (r, c) => { b.disabled = true; try { await api(r, c); await cargar(); } catch (x) { toast(x.message); b.disabled = false; } };
      if (d.dia) { fecha = sumar(D.dia, +d.dia); return cargar().catch((x) => toast(x.message)); }
      if ("ref" in d) { b.disabled = true; return sincronizar().then(cargar).catch((x) => { toast(x.message); b.disabled = false; }); }
      if (d.foto) return verFoto(d.foto, d.t);
      if (d.hecha) return yaEntregada([...D.ordenes, ...D.atrasadas].find((o) => o.id === d.hecha));
      if (d.editar || d.repro) return editar([...D.ordenes, ...D.atrasadas].find((o) => o.id === (d.editar || d.repro)));
      if (d.volver) return manda("/admin/orden", { id: d.volver, excluir: false });
      if (d.copiac) return copiar(cuentas[d.copiac]);
      if (d.pago) return manda("/admin/pagado", { semana: d.pago });
      if (d.visto) return manda("/admin/visto", { k: d.visto });
      if (d.tgcopia) return copiar(d.tgcopia);
      if (d.tgquita) return confirm("¿Quitar este chat? Su enlace deja de servir.") && manda("/admin/telegram", { quitar: d.tgquita });
      if (d.pagoid) return manda("/admin/pago", { id: d.pagoid, resp: d.resp });
      if ("cashok" in d) return manda("/admin/cash", { ids: D.cash.map((x) => x.id) });
      if (d.gasdi) return manda("/admin/gasolina", { id: d.gasdi });
      if ("gasnueva" in d) return manda("/admin/gasolina", { nueva: true });
      if (d.gasborra) return confirm("¿Borrar este registro de gasolina?") && manda("/admin/gasolina", { id: d.gasborra, borrar: true });
      if (d.despago) return manda("/admin/pagado", { semana: d.despago, deshacer: true });
      if (d.millas) { const v = prompt("¿Cuántas millas se le cobran a Gaby por esta entrega?"); if (v !== null && v.trim() !== "") manda("/admin/orden", { id: d.millas, millas: Number(v.replace(",", ".")) }); return; }
      if (d.turno) { const t = D.turnos.find((x) => x.dia === d.turno), i = prompt("Millas al empezar", t.ini.mi); if (i === null) return; const f = prompt("Millas al terminar (vacío si no las sabes)", (t.fin && t.fin.mi) || ""); if (f === null) return; const h = prompt("Hora en que terminó, por ejemplo 5:50 pm (vacío si sigue en turno)", t.fin ? horaT(t.fin.t) : ""); if (h === null) return; return manda("/admin/turno", { dia: t.dia, ini: i.replace(/\D/g, ""), fin: f.replace(/\D/g, ""), hora: t.fin && h === horaT(t.fin.t) ? "" : h.trim() }); }
      accionAgenda(b, cargar, pintar);
    });
    caja.addEventListener("change", (e) => { if ("fecha" in e.target.dataset && e.target.value) { fecha = e.target.value; e.target.blur(); cargar().catch((x) => toast(x.message)); } });
    const leerC = (t) => t.split("\n").map((l) => l.match(/^\s*([^,:\d+(]*?)[\s,:]*([\d+(][\d\s().+-]*)?$/)).filter((m) => m && m[1]).map((m) => ({ nombre: m[1], tel: m[2] || "" }));
    caja.addEventListener("submit", async (e) => {
      e.preventDefault(); const f = e.target; if ("econsulta" in f.dataset) { consulta = await consultar(f); return; }
      if ("tg" in f.dataset) { const b = f.querySelector("button"); b.disabled = true; try { await api("/admin/telegram", { token: f.elements.token.value.trim() }); abiertos.telegram = true; document.activeElement?.blur(); await cargar(); toast("Bot conectado"); } catch (x) { toast(x.message); b.disabled = false; } return; }
      const v = Object.fromEntries(new FormData(f)), msg = f.querySelector("[data-ajmsg]"), b = f.querySelector('[type="submit"]'), min = (x) => { const [h, m] = x.split(":").map(Number); return h * 60 + m; };
      b.disabled = true; msg.textContent = "Guardando…"; msg.className = "";
      try { const r = await api("/admin/ajustes", { ...v, inicio: min(v.inicio), fin: min(v.fin), grupos: { gaby: v.g_gaby, abba: v.g_abba, general: v.g_general }, contactos: { gaby: leerC(v.c_gaby), abba: leerC(v.c_abba) }, instrucciones: v.instrucciones.split("\n") }); abiertos.ajustes = !!r.aviso; await cargar(); toast(r.aviso || "Ajustes guardados"); }
      catch (x) { msg.className = "errmsg"; msg.textContent = x.message; b.disabled = false; }
    });
    // la hoja de ajustes a medio llenar no se borra al refrescar
    const enUso = () => escribiendo(caja) || !!document.querySelector(".modal") || !!caja.querySelector('[data-k="ajustes"][open]');
    const vuelta = async () => { try { await sincronizar(); if (!D || !enUso()) await cargar(); } catch (e) { if (!D) caja.innerHTML = `<section class="panel"><div class="panel-h"><h2>🚚 Entregas</h2></div><p class="muted" style="margin:0">${esc(e.message)} El resto del panel funciona normal.</p></section>`; } };
    vuelta(); const iv = setInterval(() => { if (!caja.isConnected) return clearInterval(iv); if (!document.hidden) vuelta(); }, 60000);
  }
  window.LionEntregas = { portal, admin, sync: () => api("/sync", {}).catch(() => {}) };
})();
