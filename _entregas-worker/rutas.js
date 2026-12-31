// Leer las órdenes de los portales y armar las rutas. Sin red ni base de datos: solo cálculo.

// ---------------------------------------------------------------- horas
// Minutos desde medianoche. "2:00 pm" → [840, 840]; "entre 2 y 4 pm" → [840, 960]; "18:30" → [1110, 1110]
export function leerHora(txt) {
  const s = String(txt || "").toLowerCase().replace(/([ap])\s*\.?\s*m\b\.?/g, "$1m").replace(/\b(\d{1,2})\s*de la (tarde|noche)/g, "$1 pm").replace(/\b(\d{1,2})\s*de la mañana/g, "$1 am");
  if (/mediod[ií]a/.test(s) && !/\d/.test(s)) return [720, 720];
  const out = [];
  for (const m of s.matchAll(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/g)) {
    const h = +m[1], mi = +(m[2] || 0);
    if (h > 23 || mi > 59) continue;
    out.push({ h, mi, ap: m[3] || "" });
    if (out.length === 2) break;
  }
  if (!out.length) return null;
  // "2 a 4 pm": la primera hora toma el am/pm de la segunda ("11 a 1 pm" es 11 am)
  if (out.length === 2 && !out[0].ap && out[1].ap) out[0].ap = out[1].ap === "pm" && out[0].h !== 12 && (out[0].h > out[1].h || out[1].h === 12) ? "am" : out[1].ap;
  const min = (x) => {
    let h = x.h;
    if (x.ap) h = (h % 12) + (x.ap === "pm" ? 12 : 0);
    else if (h >= 1 && h <= 7) h += 12; // nadie entrega a las 2 de la mañana
    return h * 60 + x.mi;
  };
  const a = min(out[0]), b = out[1] ? min(out[1]) : a;
  return b >= a ? [a, b] : [a, a];
}

// ---------------------------------------------------------------- órdenes del portal → entrega
const MARCAS = { "gaby flowers": "gaby", "abba roses": "abba" };
const limpio = (s, n = 200) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// “Por confirmar” no es un dato: si pasa como teléfono, el repartidor se queda sin a quién llamar
const dato = (s, n) => { const x = limpio(s, n); return /^(por confirmar|pendiente|sin confirmar|n\/?a|-+)$/i.test(x) ? "" : x; };
export const telDe = (s) => { const x = dato(s, 40); return x.replace(/\D/g, "").length >= 7 ? x : ""; };

export function leerEntrega(s) {
  const marca = MARCAS[limpio(s && s.brand).toLowerCase()];
  if (!marca) return null;
  const a = s.abba || {};
  // un domicilio añadido después (“Añadir extra”) trae la dirección, la hora y las millas en su concepto, y manda sobre las notas
  const notas = [...(s.addons || []).filter((e) => e && e.kind === "delivery" && /Domicilio:/i.test(e.concept || "")).map((e) => e.concept).reverse(), s.notes || ""].join("\n"), texto = notas + "\n" + String(s.orderText || "");
  if (a.ciudad === "houston" || /· houston\s*$/i.test(String(s.product || ""))) return null; // el carro está en Miami
  const base = {
    marca, no: limpio(s.orderNo, 30), cliente: limpio(s.client, 120), tel: telDe(s.phone) || (notas.match(/\(?\b\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/) || [""])[0], producto: limpio(s.product, 200),
    extras: (s.extras || []).map((e) => limpio(e && e.name, 60)).concat((s.addons || []).filter((e) => e && e.kind === "extra").map((e) => limpio(e.concept, 60))).filter(Boolean).slice(0, 12),
    dia: /^\d{4}-\d{2}-\d{2}$/.test(s.deliveryDay || "") ? s.deliveryDay : "",
    saldo: Math.max(0, Math.round(((+s.total || 0) - (+s.paid || 0)) * 100) / 100), sinTotal: !(+s.total > 0),
    millas: Number((notas.match(/Millas del delivery:\s*(\d+(?:\.\d+)?)/i) || [])[1]) || 0, // las escribe quien crea la orden de Gaby
    cancelada: s.status === "cancelada", cerrada: !!s.delivered,
  };
  if (a.entrega && a.entrega.tipo) {
    if (a.entrega.tipo !== "delivery") return null;
    return { ...base, direccion: limpio(a.entrega.direccion), recibe: dato(a.entrega.recibe, 80), recibeTel: telDe(a.entrega.recibeTel), hora: limpio(a.entrega.hora || a.entrega.horaTxt, 40) };
  }
  const dom = notas.match(/Domicilio:\s*([^·\n]+)((?:·[^·\n]+)*)/i);
  const hora = (texto.match(/(?:^|·|\n)\s*Hora(?: de entrega)?:\s*([^·\n]+)/i) || [])[1] || "";
  if (dom) {
    const resto = dom[2].split("·").map((x) => x.trim()).filter(Boolean), datos = [];
    for (const x of resto) { if (/^[^\d:]{2,25}:/.test(x) || /^(abon[oó]|falta|recoge)\b/i.test(x)) break; datos.push(x); }
    const tel = datos.find((x) => x.replace(/\D/g, "").length >= 7) || "";
    return { ...base, direccion: limpio(dom[1]), recibe: limpio(datos.find((x) => x !== tel) || "", 80), recibeTel: limpio(tel, 40), hora: limpio(hora, 40) };
  }
  const cobraDelivery = (+s.deliveryAmt || 0) > 0 || (s.addons || []).some((e) => e && e.kind === "delivery");
  if (!cobraDelivery || /^\s*EVENTO:/i.test(notas)) return null;
  // se cobró un delivery pero la dirección quedó en texto libre: se intenta leer; si no, la completa el administrador
  const calle = texto.match(/\b\d{2,6}\s+[^\n·$]{4,90}?\b(?:FL|Florida)\b(?:[ ,]*\d{5})?/i);
  return { ...base, direccion: limpio(calle ? calle[0] : ""), recibe: "", recibeTel: "", hora: limpio(hora, 40) };
}

// ---------------------------------------------------------------- rutas
// paradas: [{id, p (punto), abre, desde (hora pedida), cierra, sinHora, marca}] en minutos; D(a,b) → {mi, min}
// Dos entregas salen juntas solo si las pidieron a horas parecidas y van para el mismo lado. Si no, el repartidor
// entrega, vuelve al taller a ayudar y sale otra vez: esa espera es trabajo, no tiempo perdido.
function estorbo(x, y, D, cfg) {
  if (!x.sinHora && !y.sinHora && Math.max(x.desde, y.desde) - Math.min(x.cierra, y.cierra) > cfg.juntar) return 1e4;
  const a = D(0, x.p).mi, b = D(0, y.p).mi, c = D(x.p, y.p).mi;
  if (c <= cfg.cerca || (a * a + b * b - c * c) / (2 * a * b || 1) >= 0.77) return 0; // cerca, o a menos de unos 40° una de la otra vistas desde el taller
  return c > 3 * cfg.cerca ? 150 : 30; // otra zona: solo si por separado alguna llegaría tarde; de una punta a otra de la ciudad, solo si serían más de unos 15 minutos
}
// cfg: {juntar (minutos entre horas pedidas), cerca (millas), servicio, colchon, maxParadas, inicio (primer minuto en que el carro puede salir), fin (cuándo termina el turno), pGaby}
export function simular(viajes, D, cfg) {
  let libre = cfg.inicio, costo = 0;
  const orden = viajes.filter((v) => v.length).map((v) => {
    const ini = v.some((x) => x.marca === "gaby") && cfg.pGaby ? [cfg.pGaby] : [];
    let t = 0, prev = 0, tope = Infinity; const tramos = [];
    for (const p of ini) { const d = D(prev, p); t += d.min + cfg.servicio; prev = p; tramos.push(d.mi); }
    const mi0 = tramos.reduce((a, b) => a + b, 0);
    let off = t;
    for (const x of v) { off += D(prev, x.p).min; if (!x.sinHora) tope = Math.min(tope, x.cierra - off); off += cfg.servicio; prev = x.p; }
    // y sale a tiempo de estar de vuelta en el taller cuando termina el turno (nunca antes de que se pueda entregar: ver «antes»)
    return { v, ini, mi0, t0: t, tope: tope === Infinity ? null : Math.min(tope - cfg.colchon, (cfg.fin ?? Infinity) - off - D(prev, 0).min) };
  });
  // los viajes sin hora fija van en el primer hueco del día
  orden.sort((a, b) => (a.tope === null ? cfg.inicio : a.tope) - (b.tope === null ? cfg.inicio : b.tope));
  const out = [];
  for (const o of orden) {
    let mi = o.mi0, prev = o.ini.length ? cfg.pGaby : 0;
    const x0 = o.v[0], antes = x0.sinHora ? 0 : x0.abre - o.t0 - D(prev, x0.p).min; // si llegaría antes de tiempo, espera en el taller y no en la calle
    const sale = Math.max(libre, o.tope === null ? libre : o.tope, antes);
    let t = sale + o.t0;
    const paradas = [];
    for (const x of o.v) {
      const d = D(prev, x.p); t += d.min; mi += d.mi;
      const espera = x.sinHora ? 0 : Math.max(0, x.abre - t), tarde = x.sinHora ? 0 : Math.max(0, t + espera - x.cierra);
      t += espera; costo += espera * 0.5 + tarde * 10;
      paradas.push({ id: x.id, llega: Math.round(t), millas: d.mi, tarde: Math.round(tarde) });
      t += cfg.servicio; prev = x.p;
    }
    const r = D(prev, 0); t += r.min; mi += r.mi; libre = t; costo += mi + Math.max(0, t - (cfg.fin ?? Infinity)) * 0.5;
    if (o.v.length > cfg.maxParadas) costo += 1e4;
    for (let i = 0; i < o.v.length; i++) for (let k = i + 1; k < o.v.length; k++) costo += estorbo(o.v[i], o.v[k], D, cfg);
    out.push({ sale: Math.floor(sale), regresa: Math.round(t), millas: Math.round(mi * 10) / 10, recogeGaby: o.ini.length > 0, paradas });
  }
  return { costo, viajes: out };
}

export function armarRutas(paradas, D, cfg) {
  let mejor = [...paradas].sort((a, b) => a.cierra - b.cierra).map((x) => [x]);
  let costo = simular(mejor, D, cfg).costo;
  for (let vuelta = 0; vuelta < 60; vuelta++) {
    let cand = null, c = costo - 1e-6;
    const probar = (v) => { const k = simular(v, D, cfg).costo; if (k < c) { c = k; cand = v; } };
    // mover una parada a cualquier puesto de cualquier viaje, o a un viaje aparte
    for (let i = 0; i < mejor.length; i++) for (let j = 0; j < mejor[i].length; j++) {
      const x = mejor[i][j], sin = mejor.map((v, k) => (k === i ? v.filter((_, q) => q !== j) : v));
      for (let k = 0; k < sin.length; k++) for (let q = 0; q <= sin[k].length; q++) {
        if (k === i && q === j) continue;
        probar(sin.map((v, z) => (z === k ? [...v.slice(0, q), x, ...v.slice(q)] : v)).filter((v) => v.length));
      }
      if (mejor[i].length > 1) probar([...sin, [x]]);
    }
    // unir dos viajes completos, o darle la vuelta a uno
    for (let i = 0; i < mejor.length; i++) {
      if (mejor[i].length > 2) probar(mejor.map((v, k) => (k === i ? [...v].reverse() : v)));
      for (let k = 0; k < mejor.length; k++) if (i !== k) probar(mejor.filter((_, z) => z !== i && z !== k).concat([[...mejor[i], ...mejor[k]]]));
    }
    if (!cand) break;
    mejor = cand; costo = c;
  }
  return simular(mejor, D, cfg).viajes;
}
