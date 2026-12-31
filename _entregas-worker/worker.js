// Lion Entregas: el servidor del portal del repartidor (lionsystemsgroup.com/repartidor).
// - Lee las órdenes con delivery de los portales de Gaby Flowers y ABBA Roses, con la sesión de quien los tiene abiertos.
// - Arma las rutas del día, avisa a los vendedores qué entregas quedan cerca y se pueden juntar.
// - Lleva las millas del carro (con foto) y la cuenta de lo que Gaby Flowers paga por milla.
// Todo queda en una sola base (Durable Object). Las direcciones de los clientes nunca están en el repo ni en una página pública.
import { DurableObject } from "cloudflare:workers";
import { leerEntrega, leerHora, armarRutas } from "./rutas.js";
import { crearLlaves, altaValida, mandar } from "./avisos.js";
import { telegram } from "./telegram.js";
import { ZIPS } from "./zips.js";

const TZ = "America/New_York";
const ORIGENES = ["https://lionsystemsgroup.com", "https://www.lionsystemsgroup.com", "https://isnel2023-jpg.github.io"];
const PORTAL = "https://lion-portal.lionsystems.workers.dev/portal/api";
const EMPRESAS = ["gaby-flowers", "abba-roses"];
const NOMBRE = { gaby: "Gaby Flowers", abba: "ABBA Roses" };
const AJUSTES = {
  nombre: "", base: "", gabyRecogida: "", tarifa: 1, modo: "ida", inicio: 480, fin: 1020,
  temprano: 60, servicio: 8, colchon: 10, trafico: 1.25, maxParadas: 6, cerca: 5, juntar: 60, mover: 180, demora: 20,
  grupos: { gaby: "", abba: "", general: "" }, contactos: { gaby: [], abba: [] }, gasolina: 25, gasTel: "", zelle: "", cashA: "",
  instrucciones: [
    "Revisa que el número de orden del ramo sea el mismo que sale aquí.",
    "Al llegar, llama o escríbele a la persona que recibe.",
    "Entrega las flores en la mano, con su tarjeta. No las dejes al sol ni en el carro.",
    "Si la orden debe dinero, no la entregues hasta que te aprueben el pago.",
    "Tómale una foto al ramo entregado.",
    "Antes de seguir, manda la foto al grupo que corresponde.",
  ],
};

// ---------------------------------------------------------------- utilidades
const enc = new TextEncoder();
const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const rnd = (n) => b64u(crypto.getRandomValues(new Uint8Array(n)));
const r1 = (n) => Math.round(n * 10) / 10, r2 = (n) => Math.round(n * 100) / 100;
const txt = (v, n = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const lt = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); // texto seguro para Telegram
class Fallo extends Error { constructor(status, code, msg) { super(msg); this.status = status; this.code = code; } }
const hoy = (t = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
const minuto = (t = Date.now()) => { const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(t).split(":").map(Number); return h * 60 + m; };
const masDias = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const semanaDe = (d) => masDias(d, -new Date(d + "T12:00:00Z").getUTCDay()); // domingo a sábado
const esDia = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "");
function igual(a, b) { a = String(a || ""); b = String(b || ""); if (!a || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
async function clavear(clave, sal) {
  const k = await crypto.subtle.importKey("raw", enc.encode(clave), "PBKDF2", false, ["deriveBits"]);
  return b64u(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(sal), iterations: 100000 }, k, 256));
}
async function firmar(llave, dato) {
  const k = await crypto.subtle.importKey("raw", enc.encode(llave), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", k, enc.encode(dato)));
}
// millas en línea recta, y su aproximado por calle cuando no hay quien calcule la ruta
function recta(a, b) {
  const R = 3958.8, r = Math.PI / 180, x = Math.sin(((b[0] - a[0]) * r) / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(((b[1] - a[1]) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const parK = (a, b) => `${a[0].toFixed(5)},${a[1].toFixed(5)}|${b[0].toFixed(5)},${b[1].toFixed(5)}`;

// ---------------------------------------------------------------- entrada
function cors(req) {
  const o = req.headers.get("origin") || "", h = { vary: "origin", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-max-age": "86400" };
  if (ORIGENES.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) h["access-control-allow-origin"] = o;
  return h;
}
export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
    let res;
    try { res = await env.BASE.get(env.BASE.idFromName("lion")).fetch(req); }
    catch (e) { console.error(e); res = Response.json({ error: { code: "internal", message: "Algo falló en el servidor. Intenta otra vez." } }, { status: 500 }); }
    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries({ ...cors(req), "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; frame-ancestors 'none'" })) h.set(k, v);
    return new Response(res.body, { status: res.status, headers: h });
  },
  // cada 5 minutos: ¿hay algo que avisarle al repartidor?
  async scheduled(ev, env, ctx) { ctx.waitUntil(env.BASE.get(env.BASE.idFromName("lion")).revisar()); },
};

export class Entregas extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS ordenes(id TEXT PRIMARY KEY, dia TEXT, v TEXT);
      CREATE INDEX IF NOT EXISTS por_dia ON ordenes(dia);
      CREATE TABLE IF NOT EXISTS fotos(id TEXT PRIMARY KEY, dia TEXT, tipo TEXT, orden TEXT, t INTEGER, compartida INTEGER DEFAULT 0, datos BLOB);
      CREATE TABLE IF NOT EXISTS geo(k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS dist(k TEXT PRIMARY KEY, mi REAL, min REAL);`);
    this.quien = new Map(); this.intentos = new Map();
  }
  // ---------- base
  leer(k, def = null) { const r = this.sql.exec("SELECT v FROM kv WHERE k=?", k).toArray()[0]; return r ? JSON.parse(r.v) : def; }
  poner(k, v) { this.sql.exec("INSERT OR REPLACE INTO kv VALUES(?,?)", k, JSON.stringify(v)); }
  ajustes() { const a = this.leer("ajustes", {}); return { ...AJUSTES, ...a, grupos: { ...AJUSTES.grupos, ...(a.grupos || {}) } }; }
  orden(id) { const r = this.sql.exec("SELECT v FROM ordenes WHERE id=?", String(id)).toArray()[0]; return r ? JSON.parse(r.v) : null; }
  guardar(o) { this.sql.exec("INSERT OR REPLACE INTO ordenes VALUES(?,?,?)", o.id, this.ef(o).dia, JSON.stringify(o)); }
  ordenes(de, a) { return this.sql.exec("SELECT v FROM ordenes WHERE dia>=? AND dia<=?", de, a).toArray().map((r) => JSON.parse(r.v)); }
  // datos que valen: lo corregido aquí gana sobre lo que dice el portal
  ef(o) { const s = o.src, v = o.ov || {}; return { dia: v.dia || s.dia, direccion: v.direccion || s.direccion, recibe: v.recibe || s.recibe, recibeTel: v.recibeTel || s.recibeTel, hora: v.hora || s.hora }; }
  viva(o) { return !o.src.cancelada && !(o.ov && o.ov.excluir) && !(o.src.cerrada && o.estado !== "entregada"); }
  turnos(n = 1) { return this.sql.exec("SELECT v FROM kv WHERE k LIKE 'turno:%' ORDER BY k DESC LIMIT ?", n).toArray().map((r) => JSON.parse(r.v)); }

  // La ruta que lleva el repartidor. Se cierra sola cuando no queda ninguna parada por hacer (también si las cancelan).
  activa() {
    const act = this.leer("activa"); if (!act) return null;
    if (act.ids.some((id) => { const o = this.orden(id); return o && this.viva(o) && ["pendiente", "en_camino"].includes(o.estado); })) return act;
    this.sql.exec("DELETE FROM kv WHERE k='activa'"); return null;
  }

  // ---------- quién es
  async identidad(req) {
    const t = (req.headers.get("authorization") || "").replace(/^Bearer /, "");
    if (!t) throw new Fallo(401, "unauthenticated", "Entra con tu contraseña.");
    if (t.startsWith("rep.")) {
      const [, exp, sig] = t.split("."), c = this.leer("clave");
      if (c && Number(exp) > Date.now() && igual(sig, await firmar(c.llave, "rep." + exp))) return { rol: "repartidor" };
      throw new Fallo(401, "unauthenticated", "Tu sesión terminó. Entra otra vez.");
    }
    const k = await firmar("sesion", t), y = this.quien.get(k);
    if (y && Date.now() - y.t < 60000) return { ...y.u, token: t };
    const r = await this.env.PORTAL.fetch(PORTAL + "/me", { headers: { authorization: "Bearer " + t } });
    if (!r.ok) throw new Fallo(r.status === 401 ? 401 : 502, r.status === 401 ? "unauthenticated" : "portal", "No se pudo comprobar tu sesión del portal.");
    const me = (await r.json()).me || {}, cfg = me.config || {};
    const u = { rol: me.role === "admin" ? "admin" : "vendedor", nombre: txt(cfg.__memberName || me.name || cfg.shortName, 60), marcas: (cfg.brands || []).map((b) => String(b).toLowerCase()) };
    if (this.quien.size > 200) this.quien.clear();
    this.quien.set(k, { t: Date.now(), u });
    return { ...u, token: t };
  }

  async fetch(req) {
    try {
      const u = new URL(req.url), ruta = req.method + " " + u.pathname.replace(/\/+$/, "");
      await this.inicial();
      if (ruta === "POST /entrar") return Response.json(await this.entrar(req));
      if (ruta === "POST /telegram") return await this.recibirTg(req, igual);
      const yo = await this.identidad(req);
      const cuerpo = async () => { try { return (await req.json()) || {}; } catch (e) { throw new Fallo(400, "invalid", "Datos no válidos."); } };
      if (req.method === "GET" && u.pathname.startsWith("/foto/")) { if (yo.rol === "vendedor") throw new Fallo(403, "forbidden", "No tienes permiso."); return this.verFoto(u.pathname.slice(6)); }
      const rep = { "GET /ruta": async () => { try { await this.traerSolas(); } catch (e) { console.error(e && e.stack); } return this.verRuta(); }, "POST /millas/leer": () => this.leerMillas(req), "POST /turno/inicio": async () => this.turnoInicio(await cuerpo()), "POST /turno/fin": async () => this.turnoFin(await cuerpo()),
        "POST /viaje/empezar": async () => this.empezarViaje(await cuerpo()), "POST /parada/iniciar": async () => this.iniciar(await cuerpo()), "POST /parada/entregada": async () => this.entregada(await cuerpo()), "POST /parada/fallo": async () => this.noEntregada(await cuerpo()),
        "POST /foto": () => this.subirFoto(req, u.searchParams), "POST /foto/compartida": async () => this.compartida(await cuerpo()), "GET /avisos/llave": async () => ({ llave: (await this.llavesAviso()).publica }), "POST /avisos/alta": async () => this.altaAviso(await cuerpo()), "POST /avisos/baja": async () => this.bajaAviso(await cuerpo()), "POST /gasolina": async () => this.pedirGasolina(await cuerpo()),
        "POST /parada/pago": async () => this.preguntarPago(await cuerpo()), "POST /parada/pagoresp": async () => { const b = await cuerpo(); return this.responderPago(b.id, b.resp, "", this.cuando(b)); }, "POST /viaje/llegue": async () => this.llegue(await cuerpo()), "POST /cash": async () => this.cashDado(await cuerpo()) };
      const ven = { "POST /sync": async () => this.sync(yo, await cuerpo()), "GET /agenda": () => this.agenda(yo), "POST /agenda/consulta": async () => this.consulta(await cuerpo()), "POST /agenda/cambio": async () => this.cambioOrden(yo, await cuerpo()), "POST /agenda/hora": async () => this.cambiarHora(yo, await cuerpo()) };
      const adm = { "GET /admin": () => this.admin(u.searchParams.get("dia")), "POST /admin/ajustes": async () => this.guardarAjustes(await cuerpo()), "POST /admin/orden": async () => this.adminOrden(await cuerpo()), "POST /admin/pagado": async () => this.pagado(await cuerpo()), "POST /admin/turno": async () => this.adminTurno(await cuerpo()), "POST /admin/gasolina": async () => this.adminGasolina(await cuerpo()), "POST /admin/pago": async () => { const b = await cuerpo(); return this.responderPago(b.id, b.resp, yo.nombre || "Admin"); }, "POST /admin/cash": async () => this.cashDado(await cuerpo()), "POST /admin/visto": async () => { const b = await cuerpo(); this.poner("novedades", this.leer("novedades", []).map((x) => (x.k === b.k ? { ...x, visto: Date.now() } : x))); return { ok: true }; }, "POST /admin/telegram": async () => this.adminTg(await cuerpo(), u.origin, Fallo) };
      const f = (yo.rol === "repartidor" && rep[ruta]) || (yo.rol !== "repartidor" && ven[ruta]) || (yo.rol === "admin" && adm[ruta]);
      if (!f) throw rep[ruta] || ven[ruta] || adm[ruta] ? new Fallo(403, "forbidden", "No tienes permiso.") : new Fallo(404, "not_found", "No existe.");
      return Response.json(await f());
    } catch (e) {
      if (!(e instanceof Fallo)) console.error(e && e.stack);
      return Response.json({ error: { code: e.code || "internal", message: e instanceof Fallo ? e.message : "Algo falló en el servidor. Intenta otra vez." } }, { status: e.status || 500 });
    }
  }

  // Los ajustes privados (taller, contraseña, teléfonos) salen del secreto INICIAL y no del repo. Se aplican una vez por cada versión del secreto.
  async inicial() {
    const s = this.env.INICIAL; if (!s || this.inicialVisto === s) return; this.inicialVisto = s;
    const h = b64u(await crypto.subtle.digest("SHA-256", enc.encode(s))); if (this.leer("inicial") === h) return;
    try { await this.guardarAjustes(JSON.parse(s)); this.poner("inicial", h); } catch (e) { console.error("INICIAL:", e.message); }
  }
  async entrar(req) {
    const ip = req.headers.get("cf-connecting-ip") || "?", ya = (this.intentos.get(ip) || []).filter((t) => Date.now() - t < 9e5);
    if (ya.length >= 10) throw new Fallo(429, "rate_limited", "Muchos intentos. Espera 15 minutos.");
    let clave = ""; try { clave = String((await req.json()).clave || "").slice(0, 200); } catch (e) {}
    const c = this.leer("clave");
    if (!c) throw new Fallo(403, "sin_clave", "Todavía no hay contraseña. Isnel la crea en el panel, en Entregas → Ajustes.");
    if (this.intentos.size > 1000) this.intentos.clear();
    this.intentos.set(ip, [...ya, Date.now()]); // se cuenta antes de comprobar, para que varios intentos a la vez no se salten el límite
    if (!igual(await clavear(clave, c.sal), c.hash)) throw new Fallo(401, "clave", "Contraseña incorrecta.");
    this.intentos.delete(ip);
    const exp = Date.now() + 30 * 864e5;
    return { token: `rep.${exp}.${await firmar(c.llave, "rep." + exp)}` };
  }

  // ---------------------------------------------------------------- órdenes de los portales
  entrarOrdenes(docs, borradas) { // ids de las entregas nuevas
    const nuevas = [];
    for (const d of docs || []) if (d.col === "sales" && this.recibir(String(d.id), d.data || {})) nuevas.push(String(d.id));
    for (const d of borradas || []) if (d.reason !== "archivo") { const o = this.orden(d.id); if (o && o.estado === "pendiente") { o.src.cancelada = true; this.guardar(o); } }
    return nuevas;
  }
  // Las órdenes también entran sin que nadie tenga un portal abierto (las del chat de órdenes, por ejemplo): se leen de la
  // base de los portales. Solo lectura: aquí nunca se escribe en ella. Corre cada 5 minutos y cuando el repartidor mira su ruta.
  async traerSolas() {
    if (!this.env.DB || Date.now() - (this.trajo || 0) < 40000) return; this.trajo = Date.now();
    const nuevas = [];
    for (const w of EMPRESAS) {
      const cur = "solas:" + w, desde = Math.max(0, (this.leer(cur) || Date.now() - 2 * 864e5) - 60000), ahora = Date.now();
      const [v, x] = await this.env.DB.batch([
        this.env.DB.prepare("SELECT id, data FROM docs WHERE worker_id=? AND col='sales' AND updated>? ORDER BY updated").bind(w, desde),
        this.env.DB.prepare("SELECT id, reason FROM deleted WHERE worker_id=? AND t>? AND col='sales'").bind(w, desde)]);
      const docs = []; for (const f of v.results) try { docs.push({ col: "sales", id: f.id, data: JSON.parse(f.data) }); } catch (e) { console.error("orden ilegible", f.id); }
      nuevas.push(...this.entrarOrdenes(docs, x.results)); this.poner(cur, ahora);
    }
    await this.ubicar();
    if (nuevas.length) this.alFondo(() => this.avisarNuevas(nuevas));
  }
  async sync(yo, b) {
    const nuevas = [];
    const ws = yo.rol === "admin" ? EMPRESAS.filter((w) => !b.w || b.w === w) : [null];
    for (const w of ws) {
      const cur = "cursor:" + (w || yo.marcas.slice().sort().join(",")), desde = b.todo ? 0 : Math.max(0, this.leer(cur, 0) - 3000);
      const r = await this.env.PORTAL.fetch(`${PORTAL}/docs?cols=sales&since=${desde}${w ? "&w=" + w : ""}`, { headers: { authorization: "Bearer " + yo.token } });
      if (!r.ok) throw new Fallo(502, "portal", "El portal no respondió al leer las órdenes.");
      const j = await r.json();
      nuevas.push(...this.entrarOrdenes(j.docs, j.deleted));
      if (j.now) this.poner(cur, j.now);
    }
    await this.ubicar();
    if (nuevas.length) this.alFondo(() => this.avisarNuevas(nuevas));
    // lo que el portal debe marcar como entregado (se ofrece a un solo navegador cada 2 minutos) y el estado de cada orden
    const estados = {}, entregadas = [];
    for (const id of (Array.isArray(b.ids) ? b.ids : []).slice(0, 300)) {
      const o = this.orden(id); if (!o || (yo.rol !== "admin" && !yo.marcas.includes(NOMBRE[o.src.marca].toLowerCase()))) continue;
      estados[o.id] = { estado: o.estado, t: o.fin || o.salio || 0 };
      if (o.estado === "entregada" && !o.manual && !o.src.cerrada && Date.now() - (o.ofrecida || 0) > 120000) {
        o.ofrecida = Date.now(); this.guardar(o);
        entregadas.push({ id: o.id, dia: hoy(o.fin), t: o.fin, recibio: o.recibio || "", cobro: o.cobro || 0, metodo: o.metodo || "" });
      }
    }
    return { estados, entregadas };
  }
  recibir(id, data) { // devuelve true si es una entrega nueva que hay que avisar
    const e = leerEntrega(data), o = this.orden(id);
    if (!e) { if (o && o.estado === "pendiente") { o.src.cancelada = true; this.guardar(o); } return; }
    if (!o) { if (!e.cancelada && !e.cerrada && (!e.dia || e.dia >= hoy())) { const o = this.unirTg(id, e) || { id, src: e, estado: "pendiente" }; this.guardar(o); return !o.deTg; } return; }
    if (e.cancelada && !o.src.cancelada && o.estado === "pendiente") this.alFondo(() => this.publicar(e.marca, `❌ Cancelaron el delivery #${e.no.replace(/[<>&]/g, "")} de ${NOMBRE[e.marca]}. Ya salió del calendario.`));
    // si el portal cambió un dato, el cambio nuevo gana sobre la corrección vieja
    for (const k of ["dia", "direccion", "recibe", "recibeTel", "hora"]) if (o.ov && e[k] !== o.src[k]) delete o.ov[k];
    if (o.ov && e.millas !== o.src.millas) delete o.ov.millas;
    const antes = this.ef(o); o.src = e; this.guardar(o);
    if (["pendiente", "en_camino"].includes(o.estado) && this.viva(o) && antes.direccion && this.ef(o).direccion !== antes.direccion) this.novedad(o, "El portal", `Cambió la dirección: de ${antes.direccion} a ${this.ef(o).direccion || "vacía"}.${e.marca === "gaby" ? ` Millas de la orden: ${e.millas || "faltan"}.` : ""}`);
  }
  // Cambio de dirección o problema: le queda al administrador en el panel y le llega por Telegram
  novedad(o, quien, t) {
    this.poner("novedades", [{ k: rnd(6), id: o.id, no: o.src.no, marca: o.src.marca, t: Date.now(), quien, txt: t, visto: 0 }, ...this.leer("novedades", [])].slice(0, 60));
    this.alFondo(() => this.publicar(null, `🔔 <b>${lt(quien)} · #${lt(o.src.no)} de ${NOMBRE[o.src.marca]}</b>\n${lt(t)}`));
  }
  async cambioOrden(yo, b) {
    const o = this.orden(b.id); if (!o || !this.viva(o) || !["pendiente", "en_camino"].includes(o.estado)) throw new Fallo(409, "no", "Esa entrega ya se hizo o ya no está.");
    if (yo.rol !== "admin" && !yo.marcas.includes(NOMBRE[o.src.marca].toLowerCase())) throw new Fallo(403, "forbidden", "Esa orden es de la otra empresa.");
    const quien = yo.nombre || "El vendedor", nota = txt(b.nota, 300), dir = txt(b.direccion); let t = nota, aviso = "";
    if (dir) {
      const mi = r1(Number(b.millas)); if (!/\d/.test(dir) || dir.length < 10) throw new Fallo(400, "invalid", "Escribe la dirección completa, con número, calle, ciudad y ZIP.");
      if (o.src.marca === "gaby" && !(mi > 0 && mi < 500)) throw new Fallo(400, "millas", "Pon las millas exactas de ida a la dirección nueva.");
      const antes = this.ef(o).direccion, g = await this.buscar(dir); if (!g || g.no) aviso = "El mapa no encontró esa dirección. Revisa que esté bien escrita.";
      const x = this.orden(o.id); x.ov = { ...(x.ov || {}), direccion: dir, ...(mi > 0 ? { millas: mi } : {}) }; x.cambios = [...(x.cambios || []), { t: Date.now(), quien, txt: "Dirección: " + dir + (mi > 0 ? ` · ${mi} millas` : "") }].slice(-20); this.guardar(x);
      t = `Cambió la dirección${antes ? ` de ${antes}` : ""} a ${dir}.${mi > 0 ? ` Son ${mi} millas de ida.` : ""}${nota ? " " + nota : ""}`;
      this.ctx.waitUntil(this.avisar("Cambió una dirección", `Orden #${o.src.no}. Abre tu portal y mira la dirección nueva antes de salir.`, "cambio").catch(() => {}));
    } else if (!nota) throw new Fallo(400, "invalid", "Cuenta qué pasó.");
    this.novedad(o, quien, t);
    return { ok: true, aviso, tel: this.ajustes().gasTel, texto: `Orden #${o.src.no} de ${NOMBRE[o.src.marca]}: ${t}` };
  }

  // ---------------------------------------------------------------- mapa
  zip(dir) { const m = String(dir || "").match(/\b(3\d{4})(?:-\d{4})?\s*(?:,?\s*(?:USA|EE\. ?UU\.?))?\s*$/) || String(dir || "").match(/\b(33[0-4]\d{2})\b(?!\s+\w+\s+(?:st|ave|rd|ter|ct|dr|ln|blvd|way)\b)/i); return m ? m[1] : ""; }
  // punto guardado de una dirección: {p:[lat,lon], zona, zip, aprox} | null si falta buscarla | {no:true}
  punto(dir) { const r = dir && this.sql.exec("SELECT v FROM geo WHERE k=?", dir.toLowerCase()).toArray()[0]; return r ? JSON.parse(r.v) : null; }
  async buscar(dir) {
    if (!dir) return null;
    const y = this.punto(dir); if (y && !(y.reintentar && Date.now() > y.reintentar)) return y;
    const a = this.ajustes(), z = this.zip(dir), k = ZIPS[z];
    // el apartamento confunde al buscador; en Google Maps sí se manda la dirección completa
    let q = dir.replace(/,?\s*(?:\b(?:apt|apto|apartamento|unit|suite|ste|ph)\b\.?\s*#?|#)\s*[\w-]+/gi, "").trim();
    if (!/\b(FL|Florida)\b/i.test(q)) q = z ? q.replace(z, "FL " + z) : q + (q.includes(",") ? ", FL" : ", Miami, FL");
    // Si no aparece (nombres de edificio, sin ciudad), se prueba solo con la calle. Sin ciudad ni ZIP se supone Miami y queda como aproximada, para confirmarla.
    const calle = (dir.match(/\d{1,6}\s+[^,·\n]*[a-záéíóúñ][^,·\n]*/i) || [""])[0].replace(/\s*\b(?:apt|apto|apartamento|unit|suite|ste|ph)\b.*$|\s*#.*$/i, "").trim();
    const resto = dir.toLowerCase().replace(calle.toLowerCase(), " "), ciudad = k ? k[2] : [...new Set(Object.values(ZIPS).map((x) => x[2]))].filter((c) => c && resto.includes(c.toLowerCase())).sort((x, y) => y.length - x.length)[0];
    const pruebas = [q]; if (calle) pruebas.push(`${calle}, ${ciudad || "Miami"}, FL${z ? " " + z : ""}`);
    let g = null, error = false;
    try {
      for (const x of pruebas) if (!g) { g = await this.enMapa(x, a, z); if (g && x !== q && !ciudad) g.aprox = true; }
    } catch (e) { console.warn("buscar dirección:", e.message); error = true; }
    if (!g && k) g = { p: [k[0], k[1]], zona: k[2], zip: z, aprox: true };
    if (!g) g = { no: true };
    if (error || g.no || g.aprox) g.reintentar = Date.now() + (error ? 6e5 : 864e5);
    this.sql.exec("INSERT OR REPLACE INTO geo VALUES(?,?)", dir.toLowerCase(), JSON.stringify(g));
    return g;
  }
  async enMapa(q, a, z) {
    if (a.googleKey) {
      const j = await (await fetch(`https://maps.googleapis.com/maps/api/geocode/json?components=country:US&address=${encodeURIComponent(q)}&key=${encodeURIComponent(a.googleKey)}`, { signal: AbortSignal.timeout(8000) })).json();
      if (j.status !== "OK" && j.status !== "ZERO_RESULTS") throw new Error("google " + j.status);
      const x = (j.results || [])[0], c = (t) => ((x.address_components.find((y) => y.types.includes(t)) || {}).long_name || "");
      return x && !x.types.some((t) => /^(locality|administrative|country)/.test(t)) ? { p: [x.geometry.location.lat, x.geometry.location.lng], zona: c("locality") || c("sublocality"), zip: c("postal_code"), aprox: x.types.includes("postal_code") } : null;
    }
    const r = await fetch(`https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error("censo " + r.status);
    const x = ((await r.json()).result?.addressMatches || []).find((m) => m.addressComponents?.state === "FL");
    return x ? { p: [x.coordinates.y, x.coordinates.x], zona: (x.addressComponents.city || "").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()), zip: x.addressComponents.zip || z } : null;
  }
  async ubicar() {
    const a = this.ajustes();
    for (const d of [a.base, a.gabyRecogida]) if (d) await this.buscar(d);
    for (const o of this.ordenes(hoy(), masDias(hoy(), 14))) if (this.viva(o) && o.estado === "pendiente") await this.buscar(this.ef(o).direccion);
  }
  tramo(a, b) {
    if (a === b || (a[0] === b[0] && a[1] === b[1])) return { mi: 0, min: 0 };
    const r = this.sql.exec("SELECT mi,min FROM dist WHERE k=?", parK(a, b)).toArray()[0];
    if (r) return { mi: r.mi, min: r.min * this.trafico };
    const mi = recta(a, b) * 1.3; return { mi, min: (mi / 28) * 60 * this.trafico, aprox: true };
  }
  // Pide por la red solo las distancias que faltan. Si falla, tramo() aproxima.
  async medir(pts) {
    pts = [...new Map(pts.map((p) => [p.map((x) => x.toFixed(5)).join(), p])).values()];
    const falta = (a, b) => a !== b && !this.sql.exec("SELECT 1 FROM dist WHERE k=?", parK(a, b)).toArray().length;
    const nuevos = pts.filter((p) => pts.some((q) => falta(p, q) || falta(q, p)));
    if (!nuevos.length || pts.length < 2 || Date.now() < (this.pausaMapa || 0)) return;
    const a = this.ajustes(), viejos = pts.filter((p) => !nuevos.includes(p));
    const pedir = async (de, hacia) => {
      if (!de.length || !hacia.length) return;
      if (a.googleKey) {
        const w = (p) => ({ waypoint: { location: { latLng: { latitude: p[0], longitude: p[1] } } } });
        const r = await fetch("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix", { method: "POST", signal: AbortSignal.timeout(10000), headers: { "content-type": "application/json", "x-goog-api-key": a.googleKey, "x-goog-fieldmask": "originIndex,destinationIndex,duration,distanceMeters,condition" }, body: JSON.stringify({ origins: de.map(w), destinations: hacia.map(w), travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE" }) });
        if (!r.ok) throw new Error("google " + r.status);
        for (const x of await r.json()) if (x.condition === "ROUTE_EXISTS") this.anotar(de[x.originIndex || 0], hacia[x.destinationIndex || 0], (x.distanceMeters || 0) / 1609.344, parseFloat(x.duration) / 60);
      } else {
        const t = [...de, ...hacia], n = de.length;
        const r = await fetch(`https://router.project-osrm.org/table/v1/driving/${t.map((p) => p[1].toFixed(5) + "," + p[0].toFixed(5)).join(";")}?annotations=duration,distance&sources=${de.map((_, i) => i).join(";")}&destinations=${hacia.map((_, i) => n + i).join(";")}`, { signal: AbortSignal.timeout(10000), headers: { "user-agent": "entregas-worker/1.0" } });
        const j = r.ok ? await r.json() : {}; if (j.code !== "Ok") throw new Error("osrm " + r.status);
        de.forEach((p, i) => hacia.forEach((q, k) => { if (p !== q && j.distances[i][k] != null) this.anotar(p, q, j.distances[i][k] / 1609.344, j.durations[i][k] / 60); }));
      }
    };
    try { await pedir(nuevos, pts); if (viejos.length) { if (!a.googleKey) await new Promise((r) => setTimeout(r, 1100)); await pedir(viejos, nuevos); } } // el servidor libre pide máximo 1 consulta por segundo
    catch (e) { console.warn("distancias:", e.message); this.pausaMapa = Date.now() + 120000; }
  }
  anotar(a, b, mi, min) { if (Number.isFinite(mi) && Number.isFinite(min)) this.sql.exec("INSERT OR REPLACE INTO dist VALUES(?,?,?)", parK(a, b), mi, min); }

  // ---------------------------------------------------------------- rutas del día
  parada(o, a) {
    const e = this.ef(o), g = this.punto(e.direccion), h = leerHora(e.hora);
    if (!g || g.no) return null;
    return { id: o.id, marca: o.src.marca, xy: g.p, sinHora: !h, abre: h ? (h[1] > h[0] ? h[0] : h[0] - a.temprano) : a.inicio, desde: h ? h[0] : a.inicio, cierra: h ? h[1] : a.fin };
  }
  cuentas(paradas, a, inicio) { // prepara la función de distancias para armarRutas
    this.trafico = a.trafico;
    const base = this.punto(a.base), gaby = a.gabyRecogida ? this.punto(a.gabyRecogida) : null;
    const pts = [base && !base.no ? base.p : null, gaby && !gaby.no ? gaby.p : null];
    paradas.forEach((x) => { x.p = pts.push(x.xy) - 1; });
    const memo = {};
    return { pts, D: (i, k) => (memo[i + "_" + k] ||= this.tramo(pts[i], pts[k])), cfg: { servicio: a.servicio, colchon: a.colchon, maxParadas: a.maxParadas, juntar: a.juntar, cerca: a.cerca, inicio, fin: a.fin, pGaby: pts[1] ? 1 : 0 } };
  }
  async plan(dia) {
    const a = this.ajustes(), act = this.activa(), enViaje = act && act.dia === dia ? act.ids : [];
    await this.buscar(a.base); if (a.gabyRecogida) await this.buscar(a.gabyRecogida);
    const os = this.ordenes(dia, dia).filter((o) => this.viva(o) && o.estado === "pendiente" && !enViaje.includes(o.id));
    for (const o of os) await this.buscar(this.ef(o).direccion);
    const ps = [], sin = [];
    for (const o of os) { const p = this.parada(o, a); if (p) ps.push(p); else sin.push({ id: o.id, falta: this.ef(o).direccion ? "El mapa no encontró la dirección: revisa la ciudad y el ZIP" : "Falta la dirección" }); }
    const b = this.punto(a.base);
    if (!b || b.no) return { viajes: [], sin: sin.concat(ps.map((p) => ({ id: p.id, falta: "" }))), aviso: a.base ? "No encontré la dirección del taller. Revísala en Ajustes." : "Falta poner la dirección del taller en Ajustes." };
    let inicio = a.inicio;
    if (dia === hoy()) { inicio = Math.max(inicio, minuto()); if (enViaje.length) inicio = Math.max(inicio, act.regresa || 0); }
    const pre = this.cuentas(ps, a, inicio); await this.medir(pre.pts.filter(Boolean));
    const { D, cfg } = this.cuentas(ps, a, inicio), viajes = armarRutas(ps, D, cfg);
    const mi = new Map(ps.map((p) => [p.id, p]));
    for (const v of viajes) for (const x of v.paradas) { const p = mi.get(x.id); x.fuera = !p.sinHora && (p.cierra > a.fin || p.cierra < a.inicio); x.sinHora = p.sinHora; x.millas = r1(x.millas); }
    return { viajes, sin, aviso: "" };
  }
  detalle(id) {
    const o = this.orden(id); if (!o) return null;
    const e = this.ef(o), g = this.punto(e.direccion) || {}, s = o.src;
    const fotos = this.sql.exec("SELECT id, compartida FROM fotos WHERE orden=? AND tipo='entrega' ORDER BY t", o.id).toArray();
    return { id: o.id, marca: s.marca, empresa: NOMBRE[s.marca], no: s.no, producto: s.producto, extras: s.extras, saldo: s.saldo, cliente: s.cliente, tel: e.recibeTel || (e.recibe ? "" : s.tel), telCliente: s.tel, ...e, zona: g.zona || "", zip: g.zip || this.zip(e.direccion), aprox: !!g.aprox,
      millasOrden: o.ov?.millas || s.millas || 0, aMano: !!o.aMano, estado: o.estado, anulada: !this.viva(o), salio: o.salio || 0, fin: o.fin || 0, recibio: o.recibio || "", cobro: o.cobro || 0, metodo: o.metodo || "", motivo: o.motivo || "", sinFoto: o.sinFoto || "", pago: o.pago || null, cash: o.cash || null, fotos };
  }
  conDetalle(plan) { return { ...plan, viajes: plan.viajes.map((v) => ({ ...v, paradas: v.paradas.map((x) => ({ ...this.detalle(x.id), ...x })) })), sin: plan.sin.map((x) => ({ ...this.detalle(x.id), ...x })) }; }

  // ---------------------------------------------------------------- repartidor
  async verRuta() {
    const a = this.ajustes(), d = hoy(), m = masDias(d, 1);
    const act = this.activa(), ts = this.turnos(2), turno = this.leer("turno:" + d);
    const previo = ts.find((x) => x.dia < d) || null;
    return { hoy: d, ahora: minuto(), nombre: a.nombre, horario: [a.inicio, a.fin], turno, previo, vuelta: this.volviendo(), activa: act ? { ...act, paradas: act.ids.map((id) => ({ ...this.detalle(id), ...(act.plan || {})[id] })) } : null,
      plan: this.conDetalle(await this.plan(d)), manana: this.conDetalle(await this.plan(m)),
      hechas: this.ordenes(d, d).filter((o) => ["entregada", "fallida"].includes(o.estado) && !o.manual).sort((x, y) => (x.fin || 0) - (y.fin || 0)).map((o) => this.detalle(o.id)),
      taller: a.base, recogida: a.gabyRecogida, grupos: a.grupos, instrucciones: a.instrucciones, contactos: a.contactos, cashA: a.cashA, cash: this.cashPendiente(), gasolina: { monto: a.gasolina, tel: a.gasTel, zelle: a.zelle, ultima: this.gasolina().find((x) => !x.dada || x.dada > Date.now() - 12 * 36e5) || null }, google: !!a.googleKey };
  }
  async imagen(req) {
    const b = await req.arrayBuffer(), u = new Uint8Array(b);
    if (b.byteLength > 1.9e6) throw new Fallo(413, "too_large", "La foto pesa demasiado.");
    if (!(u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff)) throw new Fallo(400, "invalid", "Esa foto no se pudo leer. Toma otra.");
    return b;
  }
  meterFoto(tipo, orden, datos) {
    const id = rnd(12);
    this.sql.exec("INSERT INTO fotos(id,dia,tipo,orden,t,datos) VALUES(?,?,?,?,?,?)", id, hoy(), tipo, orden, Date.now(), datos);
    this.sql.exec("DELETE FROM fotos WHERE (tipo!='millas' AND dia<?) OR dia<?", masDias(hoy(), -90), masDias(hoy(), -400));
    return id;
  }
  verFoto(id) {
    const r = this.sql.exec("SELECT datos FROM fotos WHERE id=?", id).toArray()[0];
    if (!r) throw new Fallo(404, "not_found", "Esa foto ya no está.");
    return new Response(r.datos, { headers: { "content-type": "image/jpeg" } });
  }
  async leerMillas(req) {
    const datos = await this.imagen(req), foto = this.meterFoto("millas", "", datos);
    const u = new Uint8Array(datos); let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
    const url = "data:image/jpeg;base64," + btoa(s), ult = this.ultima();
    const pregunta = "This is a photo of a car dashboard. Read the TOTAL ODOMETER (total miles the car has driven, usually 4 to 6 digits). Do not read the trip meter (Trip A / Trip B, usually with a decimal), the speed, the clock, the temperature or the fuel range. Answer only with the odometer digits, without commas or units. If you cannot read it clearly, answer 0.";
    let leido = null;
    for (const modelo of ["@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/mistralai/mistral-small-3.1-24b-instruct"]) {
      try {
        const r = await this.env.AI.run(modelo, { messages: [{ role: "user", content: [{ type: "text", text: pregunta }, { type: "image_url", image_url: { url } }] }], max_tokens: 30, temperature: 0 });
        const t = String(r.response ?? r.choices?.[0]?.message?.content ?? ""), n = parseInt((t.replace(/(\d)[,\s](?=\d{3}\b)/g, "$1").match(/\d{3,7}/) || [])[0] || "0", 10);
        if (!n) continue;
        leido = n;
        if (!ult || (n >= ult && n - ult < 1500)) break; // tiene sentido con lo último anotado; si no, se prueba el otro lector
      } catch (e) { console.warn("lector de millas:", modelo, e.message); }
    }
    return { foto, leido, ultima: ult };
  }
  ultima(antes) { for (const t of this.turnos(10)) { if (antes && t.dia >= antes) continue; const m = t.fin?.mi || t.ini?.mi; if (m) return m; } return 0; }
  millas(b) {
    const mi = Math.round(Number(b.millas));
    if (!(mi > 0 && mi < 2e6)) throw new Fallo(400, "invalid", "Escribe las millas que marca el tablero.");
    if (!b.foto || !this.sql.exec("SELECT 1 FROM fotos WHERE id=? AND tipo='millas'", String(b.foto)).toArray().length) throw new Fallo(400, "foto", "Falta la foto del tablero.");
    return { mi, t: Date.now(), foto: String(b.foto), leido: Math.round(Number(b.leido)) || null };
  }
  turnoInicio(b) {
    const d = hoy(); if (this.leer("turno:" + d)) throw new Fallo(409, "ya", "El turno de hoy ya empezó.");
    const previo = this.turnos(1)[0]; if (previo && !previo.fin) throw new Fallo(409, "abierto", "Primero cierra el turno del " + previo.dia + ".");
    const ini = this.millas(b), u = this.ultima();
    if (u && ini.mi < u) throw new Fallo(409, "menor", `La última vez el carro marcaba ${u.toLocaleString("en-US")} millas. No puede marcar menos: revisa el número.`);
    if (u && ini.mi - u > 300 && !b.confirmar) throw new Fallo(409, "confirmar", `La última vez marcaba ${u.toLocaleString("en-US")} y ahora ${ini.mi.toLocaleString("en-US")}. ¿Seguro que está bien?`);
    this.poner("turno:" + d, { dia: d, ini, fin: null, antes: u || null }); this.alFondo(() => this.publicar(null, `🟢 El repartidor empezó el turno. El carro marca ${ini.mi.toLocaleString("en-US")} millas.`)); return { ok: true };
  }
  turnoFin(b) {
    const d = esDia(b.dia) ? b.dia : hoy(), t = this.leer("turno:" + d);
    if (!t) throw new Fallo(409, "no", "Ese turno no ha empezado."); if (t.fin) return { ok: true, recorridas: t.fin.mi ? t.fin.mi - t.ini.mi : null };
    if (this.activa() && d === hoy()) throw new Fallo(409, "activa", "Primero termina las entregas de esta ruta.");
    const fin = this.millas(b), n = fin.mi - t.ini.mi;
    if (n < 0) throw new Fallo(409, "menor", `Empezaste con ${t.ini.mi.toLocaleString("en-US")} millas. No puede marcar menos: revisa el número.`);
    const faltan = d === hoy() ? this.ordenes(d, d).filter((o) => this.viva(o) && o.estado === "pendiente").length : 0;
    const fotos = this.sql.exec("SELECT COUNT(*) n FROM fotos WHERE tipo='entrega' AND dia=? AND compartida=0", d).one().n;
    const peros = [n > 300 && `serían ${n} millas en el día`, faltan && `quedan ${faltan} entregas sin hacer`, fotos && `faltan ${fotos} fotos por mandar al grupo`].filter(Boolean);
    if (peros.length && !b.confirmar) throw new Fallo(409, "confirmar", "Ojo: " + peros.join(" y ") + ". ¿Cerrar el turno de todos modos?");
    if (this.volviendo()) this.llegue({}); t.fin = fin; t.rutas = r1(this.leer("rutas:" + d, 0)); if (peros.length) t.nota = peros.join(" · ");
    this.poner("turno:" + d, t); this.alFondo(() => this.publicar(null, `🏁 Terminó el turno. El carro recorrió ${n} millas y quedó en ${fin.mi.toLocaleString("en-US")}.${t.nota ? " Ojo: " + t.nota + "." : ""}`)); return { ok: true, recorridas: n };
  }
  enTurno() { const t = this.leer("turno:" + hoy()); if (!t || t.fin) throw new Fallo(409, "turno", t ? "Ya cerraste el turno de hoy." : "Primero empieza el turno con la foto de las millas."); }
  empezarViaje(b) {
    this.enTurno(); if (this.activa()) return { ok: true };
    const d = hoy(), ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((id) => { const o = this.orden(id); return o && this.viva(o) && o.estado === "pendiente" && this.ef(o).dia === d; });
    if (!ids.length) throw new Fallo(409, "no", "Esa ruta cambió. Mira la lista otra vez.");
    // las horas estimadas se calculan desde este momento, en el orden que tenía la ruta
    const a = this.ajustes(), ps = ids.map((id) => this.parada(this.orden(id), a) || { id, marca: "abba", xy: null }), con = ps.filter((p) => p.xy), plan = {};
    let t = minuto(), mi = 0;
    if (con.length && this.punto(a.base)?.p) {
      const { D, cfg } = this.cuentas(con, a, t); let prev = 0;
      if (cfg.pGaby && con.some((p) => p.marca === "gaby")) { const x = D(0, 1); t += x.min + a.servicio; mi += x.mi; prev = 1; }
      for (const p of con) { const x = D(prev, p.p); t += x.min; mi += x.mi; plan[p.id] = { llega: Math.round(t), millas: r1(x.mi), min: Math.round(x.min) }; t += a.servicio; prev = p.p; }
      const x = D(prev, 0); t += x.min; mi += x.mi;
    }
    this.poner("activa", { dia: d, ids, t: Date.now(), regresa: Math.round(t), millas: r1(mi), plan, recogeGaby: !!a.gabyRecogida && ids.some((id) => this.orden(id).src.marca === "gaby") });
    this.poner("rutas:" + d, this.leer("rutas:" + d, 0) + mi);
    // boton: la página de esta salida ya trae "Llegué al warehouse"; sin él no se avisa que no ha vuelto
    this.poner("viajes", [{ k: rnd(6), dia: d, ids, t: this.cuando(b), salio: 0, llego: 0, boton: !!b.boton, h: [], av: {} }, ...this.leer("viajes", [])].slice(0, 80));
    return { ok: true };
  }
  enActiva(id) { const act = this.activa(), o = this.orden(id); if (!o) throw new Fallo(404, "not_found", "Esa entrega ya no está."); return { act, o, en: !!act && act.ids.includes(o.id) }; }
  cuando(b) { const t = Number(b.t); return t > Date.now() - 12 * 36e5 && t <= Date.now() ? t : Date.now(); } // lo guardado sin señal conserva su hora
  iniciar(b) {
    const { act, o, en } = this.enActiva(b.id); if (o.estado === "en_camino") return { ok: true };
    if (!en || o.estado !== "pendiente") throw new Fallo(409, "no", "Esa entrega no está en la ruta que llevas.");
    if (act.ids.some((id) => this.orden(id)?.estado === "en_camino")) throw new Fallo(409, "otra", "Primero termina la entrega que ya empezaste.");
    o.estado = "en_camino"; o.salio = this.cuando(b); this.guardar(o); this.anotarSalida(o); return { ok: true };
  }
  async entregada(b) {
    // la distancia que se le cobra a Gaby se mide antes de cerrar, por si esa orden nunca pasó por el plan
    const q = this.orden(b.id), aj = this.ajustes();
    if (q && q.src.marca === "gaby") await this.medir([this.punto(aj.gabyRecogida || aj.base), this.punto(this.ef(q).direccion)].map((x) => x && x.p).filter(Boolean));
    const { o, en } = this.enActiva(b.id); if (o.estado === "entregada") return { ok: true };
    if (!en) throw new Fallo(409, "no", "Esa entrega no está en la ruta que llevas.");
    const foto = this.sql.exec("SELECT 1 FROM fotos WHERE orden=? AND tipo='entrega'", o.id).toArray().length;
    if (!foto && !txt(b.sinFoto)) throw new Fallo(400, "foto", "Falta la foto de la entrega.");
    Object.assign(o, { estado: "entregada", fin: this.cuando(b), recibio: txt(b.recibio, 80), cobro: Math.max(0, r2(Number(b.cobro) || 0)), metodo: txt(b.metodo, 30), sinFoto: foto ? "" : txt(b.sinFoto), motivo: "" });
    const debia = o.src.saldo > 0, sinOk = debia && !o.pago?.resp, menos = debia && o.pago?.resp === "cash" && o.cobro < o.src.saldo;
    if (o.metodo === "Efectivo" && o.cobro) o.cash = { monto: o.cobro, dado: 0 };
    this.cobrar(o); this.guardar(o); const tiempo = this.anotarFin(o); this.alFondo(() => this.publicar(o.src.marca, `✅ Entregado #${lt(o.src.no)} de ${NOMBRE[o.src.marca]}${o.recibio ? ". Recibió " + lt(o.recibio) : ""}.${o.cobro ? ` Cobró $${o.cobro}${o.cash ? ` en cash${aj.cashA ? ", se lo entrega a " + lt(aj.cashA) : ""}` : ""}.` : ""}${menos ? ` ⚠️ Debía $${o.src.saldo}.` : ""}${sinOk ? ` ⚠️ Debía $${o.src.saldo} y nadie había aprobado el pago.` : ""}${o.sinFoto ? " Sin foto: " + lt(o.sinFoto) + "." : ""}`, null, tiempo)); return { ok: true };
  }
  noEntregada(b) {
    const { o, en } = this.enActiva(b.id); if (o.estado === "fallida") return { ok: true };
    if (!en) throw new Fallo(409, "no", "Esa entrega no está en la ruta que llevas.");
    if (!txt(b.motivo)) throw new Fallo(400, "invalid", "Cuenta qué pasó.");
    Object.assign(o, { estado: "fallida", fin: this.cuando(b), motivo: txt(b.motivo) }); this.guardar(o); const tiempo = this.anotarFin(o); this.alFondo(() => this.publicar(o.src.marca, `⚠️ No se pudo entregar #${lt(o.src.no)} de ${NOMBRE[o.src.marca]}: ${lt(o.motivo)}`, null, tiempo)); return { ok: true };
  }
  async subirFoto(req, q) {
    const o = this.orden(q.get("orden")); if (!o) throw new Fallo(404, "not_found", "Esa entrega ya no está.");
    const datos = await this.imagen(req);
    const tipo = q.get("tipo") === "pago" ? "pago" : "entrega";
    if (this.sql.exec("SELECT COUNT(*) n FROM fotos WHERE orden=? AND tipo=?", o.id, tipo).one().n >= 8) throw new Fallo(409, "muchas", "Ya hay suficientes fotos de esta entrega.");
    return { id: this.meterFoto(tipo, o.id, datos) };
  }

  // ---------------------------------------------------------------- horas de cada salida
  // Cuándo salió del warehouse, cuándo entregó cada orden y cuándo volvió, contra lo que da el mapa.
  viaje() { const v = this.leer("viajes", [])[0]; return v && v.dia === hoy() && !v.llego ? v : null; }
  guardarViaje(v) { this.poner("viajes", this.leer("viajes", []).map((x) => (x.k === v.k ? v : x))); }
  volviendo() { const v = this.viaje(); return v && v.salio && !this.activa() ? { desde: Math.max(0, ...v.h.map((x) => x.fin)) } : null; }
  // minutos de camino según el mapa, desde la última parada hecha (o el warehouse) hasta un punto
  camino(v, hasta) {
    const a = this.ajustes(), u = v.h.at(-1), de = (u && this.punto(u.dir)?.p) || this.punto(a.base)?.p; if (!de || !hasta) return 0;
    this.trafico = a.trafico; return Math.round(this.tramo(de, hasta).min);
  }
  dura(m) { m = Math.max(0, Math.round(m)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`; }
  hora12(t) { const m = minuto(t); return `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, "0")} ${m < 720 ? "am" : "pm"}`; }
  anotarSalida(o) {
    const v = this.viaje(); if (!v || !v.ids.includes(o.id)) return;
    const primera = !v.salio, e = this.ef(o), g = this.punto(e.direccion), min = this.camino(v, g?.p); if (primera) v.salio = o.salio;
    v.ahora = { id: o.id, min }; this.guardarViaje(v);
    this.alFondo(() => this.publicar(null, `🚗 <b>${primera ? "Salió del warehouse" : "Sigue"} con #${lt(o.src.no)} de ${NOMBRE[o.src.marca]}</b> a las ${this.hora12(o.salio)}.${e.direccion || g?.zona ? `\n📍 ${lt(e.direccion || g.zona)}` : ""}${min ? `\nDebería llegar como a las ${this.hora12(o.salio + min * 6e4)}${e.hora ? `. Pedida para ${lt(this.horaTg(e.hora) || e.hora)}` : ""}.` : ""}`));
  }
  esperaMin(o) { const p = o.pago; return p?.t ? Math.max(0, Math.round(((p.tResp || (p.resp ? p.t : o.fin || Date.now())) - p.t) / 6e4)) : 0; } // el tiempo esperando la aprobación no es demora suya
  anotarFin(o) { // devuelve la línea de tiempo para el aviso
    const v = this.viaje(); if (!v || !v.ids.includes(o.id)) return "";
    const a = this.ajustes(), e = this.ef(o), camino = v.ahora?.id === o.id ? v.ahora.min : this.camino(v, this.punto(e.direccion)?.p), espera = this.esperaMin(o), est = camino ? camino + a.servicio + espera : 0, salio = o.salio || o.fin, tardo = Math.round((o.fin - salio) / 6e4);
    v.h.push({ id: o.id, no: o.src.no, marca: o.src.marca, dir: e.direccion, salio, fin: o.fin, estado: o.estado, tardo, est }); v.ahora = null; this.guardarViaje(v);
    return `\n⏱ ${this.hora12(o.fin)}. Tardó ${this.dura(tardo)} desde que salió${est ? `; lo normal eran ${this.dura(est)}${espera ? `, contando ${this.dura(espera)} que esperó por el pago` : ""}` : ""}.${est && tardo - est > a.demora ? `\n⚠️ <b>Se demoró ${this.dura(tardo - est)} más de lo normal.</b>` : ""}`;
  }
  llegue(b) {
    const v = this.viaje(); if (!v || !v.salio) return { ok: true };
    if (this.activa()) throw new Fallo(409, "activa", "Primero termina las entregas de esta ruta.");
    const a = this.ajustes(), u = v.h.at(-1), ult = u ? u.fin : v.salio;
    v.estVuelta = this.camino(v, this.punto(a.base)?.p); v.llego = Math.max(ult, this.cuando(b)); this.guardarViaje(v);
    const vuelta = (v.llego - ult) / 6e4, total = (v.llego - v.salio) / 6e4, mas = v.estVuelta ? Math.round(vuelta) - v.estVuelta : 0;
    this.alFondo(() => this.publicar(null, `🏠 <b>Llegó al warehouse</b> a las ${this.hora12(v.llego)}.\nRegreso: ${this.dura(vuelta)}${v.estVuelta ? `; lo normal eran ${this.dura(v.estVuelta)}` : ""}.\nSalió a las ${this.hora12(v.salio)} y estuvo ${this.dura(total)} afuera, con ${v.h.length} ${v.h.length === 1 ? "parada" : "paradas"}.${mas > a.demora ? `\n⚠️ <b>Se demoró ${this.dura(mas)} más de lo normal en volver.</b>` : ""}`));
    return { ok: true };
  }
  // Cada 5 minutos: ¿lleva más de lo normal en lo que está haciendo? Avisa hasta 3 veces por cada paso.
  revisarTiempos() {
    const v = this.viaje(); if (!v || !v.salio) return;
    const a = this.ajustes(), act = this.activa(), o = act && act.ids.map((id) => this.orden(id)).find((x) => x && x.estado === "en_camino"), ult = v.h.at(-1);
    let k, desde, est, que;
    if (o) { k = o.id; desde = o.salio; est = (v.ahora?.min || 30) + a.servicio; if (o.pago?.t && !o.pago.resp && o.src.saldo > 0) { // no es demora de él: está en la puerta esperando la respuesta
        const w = this.esperaMin(o); if (w < 10 || v.av["p" + o.id]) return; v.av["p" + o.id] = 1; this.guardarViaje(v);
        return this.publicar(null, `⏰ <b>El repartidor lleva ${this.dura(w)} esperando que le aprueben el pago</b>
Es la #${lt(o.src.no)} de ${NOMBRE[o.src.marca]}, debe $${o.src.saldo}. Respóndanle.`);
      }
      est += this.esperaMin(o); que = `con #${lt(o.src.no)} de ${NOMBRE[o.src.marca]}`; }
    else if (!ult) return;
    else if (act) { k = "sigue" + v.h.length; desde = ult.fin; est = 5; que = `desde que terminó #${lt(ult.no)} y no ha iniciado la próxima`; }
    else { if (!v.boton) return; k = "vuelta"; desde = ult.fin; est = this.camino(v, this.punto(a.base)?.p) || 30; que = "volviendo al warehouse"; }
    const lleva = (Date.now() - desde) / 6e4, mas = lleva - est, nivel = mas > a.demora + 60 ? 3 : mas > a.demora + 30 ? 2 : mas > a.demora ? 1 : 0;
    if (nivel <= (v.av[k] || 0)) return;
    v.av[k] = nivel; this.guardarViaje(v);
    return this.publicar(null, `⏰ <b>El repartidor se está demorando ${this.dura(mas)} más de lo normal</b>\nLleva ${this.dura(lleva)} ${que}. Lo normal eran ${this.dura(est)}.\nNo sabemos por qué: puede ser tráfico, que no tocó el botón o que no tiene señal. Llámalo.`);
  }

  // ---------------------------------------------------------------- órdenes que deben dinero
  // Al llegar, el repartidor manda la foto del ramo y pregunta por el pago. No entrega hasta que le respondan:
  // desde Telegram, desde el panel, o por teléfono (y entonces lo marca él).
  esperaPago(o) { return o.estado === "en_camino" && !o.anulada && o.saldo > 0 && !!o.pago?.t && !o.pago.resp; }
  preguntarPago(b) {
    const { o, en } = this.enActiva(b.id); if (!en || o.estado !== "en_camino") throw new Fallo(409, "no", "Esa entrega no está en la ruta que llevas.");
    if (o.pago?.resp || !(o.src.saldo > 0)) return { ok: true };
    const f = this.sql.exec("SELECT id FROM fotos WHERE orden=? AND tipo='pago' ORDER BY t DESC LIMIT 1", o.id).toArray()[0]; if (!f) throw new Fallo(400, "foto", "Falta la foto del ramo.");
    o.pago = { t: this.cuando(b), foto: f.id, resp: "" }; this.guardar(o);
    const c = o.src, wa = String(c.tel || "").replace(/\D/g, ""), cel = wa.length === 10 ? "1" + wa : wa;
    const msj = `Hola${c.cliente ? " " + c.cliente.split(" ")[0] : ""} 🌹, te escribimos de ${NOMBRE[c.marca]}. El repartidor ya llegó con tu orden #${c.no}. Queda un saldo de $${c.saldo}. ¿Nos ayudas con la transferencia para poder entregarla?`;
    this.alFondo(() => this.publicarFoto(c.marca, f.id, `💵 <b>El repartidor ya llegó con #${lt(c.no)} de ${NOMBRE[c.marca]}</b>\nLa orden debe <b>$${c.saldo}</b>. ${lt([c.cliente, c.tel].filter(Boolean).join(" · "))}\nNo la entrega hasta que le respondan.`,
      [...(cel.length >= 11 ? [[["💬 Cobrarle al cliente", `https://wa.me/${cel}?text=${encodeURIComponent(msj)}`]]] : []), [["✅ Ya pagó", `pg:${o.id}:pagado`], ["💵 Que reciba cash", `pg:${o.id}:cash`]]]));
    return { ok: true };
  }
  // quien vacío = le respondieron por teléfono y lo marcó el repartidor. Vale la primera respuesta.
  responderPago(id, resp, quien, t = Date.now()) {
    const o = this.orden(id); if (!o) throw new Fallo(404, "not_found", "Esa entrega ya no está.");
    if (!["pagado", "cash"].includes(resp)) throw new Fallo(400, "invalid", "Escoge si ya pagó o si recibe cash.");
    if (o.pago?.resp && !quien) return { ok: true };
    if (o.estado !== "en_camino") throw new Fallo(409, "no", "Esa entrega ya se terminó.");
    if (o.pago?.resp === resp) return { ok: true };
    o.pago = { ...(o.pago || { t: 0, foto: "" }), resp, quien: txt(quien, 60), tResp: t }; this.guardar(o);
    const que = resp === "pagado" ? "ya pagó, la puede entregar" : `recibe $${o.src.saldo} en cash y la entrega`;
    this.alFondo(() => this.publicar(o.src.marca, `👍 #${lt(o.src.no)} de ${NOMBRE[o.src.marca]}: ${que}. ${quien ? "Respondió " + lt(quien) + "." : "Lo marcó el repartidor, dice que le respondieron."}`));
    if (quien) this.ctx.waitUntil(this.avisar(resp === "pagado" ? "Ya pagó: entrega la orden" : `Recibe $${o.src.saldo} en cash`, resp === "pagado" ? `Orden #${o.src.no}. Ya la puedes entregar.` : `Orden #${o.src.no}. Recibe el dinero y luego entrégala.`, "pago").catch(() => {}));
    return { ok: true };
  }
  cashPendiente() { return this.ordenes(masDias(hoy(), -60), masDias(hoy(), 1)).filter((o) => o.cash && !o.cash.dado).map((o) => ({ id: o.id, no: o.src.no, empresa: NOMBRE[o.src.marca], monto: o.cash.monto, dia: hoy(o.fin) })); }
  cashDado(b) {
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(String), xs = this.cashPendiente().filter((x) => ids.includes(x.id)); if (!xs.length) return { ok: true };
    for (const x of xs) { const o = this.orden(x.id); o.cash.dado = this.cuando(b); this.guardar(o); }
    const a = this.ajustes().cashA; this.alFondo(() => this.publicar(null, `💵 ${a ? lt(a) + " recibió" : "Entregado en la oficina:"} $${r2(xs.reduce((s, x) => s + x.monto, 0))} en cash de ${xs.map((x) => "#" + lt(x.no)).join(", ")}.`)); return { ok: true };
  }
  compartida(b) { for (const id of (Array.isArray(b.ordenes) ? b.ordenes : []).slice(0, 50)) this.sql.exec("UPDATE fotos SET compartida=1 WHERE orden=? AND tipo='entrega'", String(id)); return { ok: true }; }

  // ---------------------------------------------------------------- avisos al celular del repartidor
  async llavesAviso() { let k = this.leer("vapid"); if (!k) { k = await crearLlaves(); this.poner("vapid", k); } return k; }
  async altaAviso(b) {
    const s = b.sub; if (!altaValida(s)) throw new Fallo(400, "invalid", "Este celular no se pudo activar para recibir avisos.");
    this.poner("avisos", [{ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }, ...this.leer("avisos", []).filter((x) => x.endpoint !== s.endpoint)].slice(0, 4));
    if (b.prueba) await this.avisar("Avisos activados", "Por aquí te avisamos cuántos deliveries tienes y cuándo salir.", "prueba"); return { ok: true };
  }
  bajaAviso(b) { this.poner("avisos", this.leer("avisos", []).filter((x) => x.endpoint !== b.endpoint)); return { ok: true }; }
  async avisar(titulo, texto, tag) {
    const k = await this.llavesAviso(), muertos = [];
    for (const s of this.leer("avisos", [])) try { const r = await mandar(s, k, { titulo, texto, tag }, 1800); if (r === 404 || r === 410) muertos.push(s.endpoint); else if (r >= 300) console.warn("aviso:", r); } catch (e) { console.warn("aviso:", e.message); }
    if (muertos.length) this.poner("avisos", this.leer("avisos", []).filter((x) => !muertos.includes(x.endpoint)));
  }
  async revisar() {
    await this.inicial();
    for (const f of [() => this.traerSolas(), () => this.revisarAvisos(), () => this.revisarTiempos(), () => this.revisarTg(minuto())]) try { await f(); } catch (e) { console.error(e && e.stack); }
  }
  async revisarAvisos() {
    const a = this.ajustes(), m = minuto(), d = hoy(); if (!this.leer("avisos", []).length || m < a.inicio - 30 || m > a.fin + 60) return;
    let ya = this.leer("avisado"); if (!ya || ya.dia !== d) ya = { dia: d, k: [], ids: null };
    const turno = this.leer("turno:" + d), act = this.activa(), pl = await this.plan(d), ps = pl.viajes.flatMap((v) => v.paradas), ids = [...ps, ...pl.sin].map((x) => x.id), n = (x) => `${x} ${x === 1 ? "delivery" : "deliveries"}`, h12 = (x) => `${Math.floor(x / 60) % 12 || 12}:${String(x % 60).padStart(2, "0")} ${x < 720 ? "am" : "pm"}`;
    const una = (k) => !ya.k.includes(k) && ya.k.push(k), out = [];
    if (una("dia")) out.push([ids.length ? `Hoy tienes ${n(ids.length)}` : "Hoy no tienes deliveries por ahora", pl.viajes[0] ? `Tu primera salida es a las ${h12(pl.viajes[0].sale)}.` : ids.length ? "Mira la lista en tu portal." : "Si entra uno, te avisamos.", "dia"]);
    else { const nuevas = ids.filter((id) => !(ya.ids || []).includes(id)); if (nuevas.length) out.push([`Entró ${nuevas.length === 1 ? "un delivery nuevo" : n(nuevas.length) + " más"} para hoy`, `Te quedan ${n(ids.length)}. Mira tu ruta.`, "nuevo"]); }
    ya.ids = [...new Set([...(ya.ids || []), ...ids])];
    const v = pl.viajes[0];
    if (v && !act && !(turno && turno.fin)) {
      const falta = v.sale - m, tarde = Math.max(...v.paradas.map((p) => p.tarde || 0)), foto = turno ? "" : " Primero toma la foto de las millas.", que = n(v.paradas.length);
      const nivel = tarde > 2 ? 3 : falta <= 2 ? 2 : falta <= 12 ? 1 : falta <= 32 ? 0 : -1, k = "sale:" + v.paradas[0].id + ":";
      if (nivel >= 0 && !ya.k.some((x) => x.startsWith(k) && +x.slice(k.length) >= nivel)) {
        ya.k.push(k + nivel);
        out.push([[`Sales en ${falta} minutos`, `¡Apura! Sales en ${falta} minutos`, "Ya es hora de salir", `¡Apura! Vas ${tarde} minutos tarde`][nivel], `Llevas ${que}. ${nivel < 2 ? "Ve subiendo las flores al carro." : "Sal ya para llegar a tiempo."}${foto}`, "salida"]);
      }
    }
    if (turno && !turno.fin && !act && !ids.length && m >= a.fin && una("cierre")) out.push(["Cierra tu turno", "Manda las fotos que falten y toma la foto de las millas del carro.", "cierre"]);
    this.poner("avisado", ya); for (const x of out) await this.avisar(...x);
  }

  // ---------------------------------------------------------------- gasolina: el repartidor la pide y el administrador anota que se la dio
  gasolina() { return this.leer("gasolina", []); }
  pedirGasolina(b) {
    const xs = this.gasolina(); if (xs.some((x) => !x.dada)) return { ok: true }; // ya hay una pedida
    const t = this.cuando(b); this.poner("gasolina", [{ id: rnd(6), t, dia: hoy(t), cuando: txt(b.cuando, 60), monto: this.ajustes().gasolina, dada: 0 }, ...xs].slice(0, 200)); const G = this.ajustes(); this.alFondo(() => this.publicar(null, `⛽ El repartidor necesita gasolina: $${G.gasolina}${b.cuando ? " (" + lt(txt(b.cuando, 60)).toLowerCase() + ")" : ""}.${G.zelle ? " Zelle: " + lt(G.zelle) : ""}`)); return { ok: true };
  }
  adminGasolina(b) {
    const xs = this.gasolina(), m = Number(b.monto); if (b.monto !== undefined && !(m > 0 && m < 1000)) throw new Fallo(400, "invalid", "Revisa el monto.");
    if (b.nueva) xs.unshift({ id: rnd(6), t: Date.now(), dia: hoy(), cuando: "", monto: m || this.ajustes().gasolina, dada: Date.now() });
    else { const x = xs.find((y) => y.id === b.id); if (!x) throw new Fallo(404, "not_found", "Ese registro ya no está."); if (b.borrar) xs.splice(xs.indexOf(x), 1); else { x.dada = Date.now(); if (m) x.monto = m; } }
    this.poner("gasolina", xs.slice(0, 200)); return { ok: true };
  }

  // ---------------------------------------------------------------- cuenta de Gaby: millas × tarifa
  // Se cobran las millas que el vendedor puso en la orden (solo ida). Las del mapa quedan al lado para comparar,
  // y se usan si la orden no trae millas. No cambia porque la orden vaya en ruta con las de ABBA.
  cobrar(o, millas) {
    if (o.src.marca !== "gaby") return;
    const a = this.ajustes(), vuelta = a.modo === "ida_vuelta"; let mapa = null, aprox = false;
    {
      this.trafico = 1; const g = this.punto(this.ef(o).direccion), de = this.punto(a.gabyRecogida || a.base);
      if (g?.p && de?.p) { const i = this.tramo(de.p, g.p), v = vuelta ? this.tramo(g.p, de.p) : null; mapa = r1(i.mi + (v ? v.mi : 0)); aprox = !!(i.aprox || g.aprox); }
    }
    const puestas = millas ?? (o.ov?.millas || o.src.millas || null), mi = puestas == null ? mapa : r1(puestas);
    o.cargo = { dia: hoy(o.fin || Date.now()), millas: mi, tarifa: a.tarifa, total: mi == null ? null : r2(mi * a.tarifa), modo: a.modo, de: millas != null ? "admin" : puestas != null ? "orden" : "mapa", mapa, aprox: puestas == null && aprox, pagado: o.cargo?.pagado || 0 };
  }
  cuenta() {
    const sem = {};
    for (const r of this.sql.exec("SELECT v FROM ordenes WHERE dia>=?", masDias(hoy(), -100)).toArray()) {
      const o = JSON.parse(r.v), c = o.cargo; if (!c) continue;
      const s = (sem[semanaDe(c.dia)] ||= { semana: semanaDe(c.dia), hasta: masDias(semanaDe(c.dia), 6), filas: [], millas: 0, total: 0, debe: 0, revisar: 0 });
      s.filas.push({ id: o.id, no: o.src.no, cliente: o.src.cliente, direccion: this.ef(o).direccion, ...c });
      if (c.total == null) s.revisar++; else { s.millas = r1(s.millas + c.millas); s.total = r2(s.total + c.total); if (!c.pagado) s.debe = r2(s.debe + c.total); }
    }
    return Object.values(sem).sort((a, b) => b.semana.localeCompare(a.semana)).map((s) => ({ ...s, filas: s.filas.sort((a, b) => a.dia.localeCompare(b.dia)) }));
  }
  pagado(b) {
    for (const r of this.sql.exec("SELECT v FROM ordenes WHERE dia>=?", masDias(hoy(), -200)).toArray()) { const o = JSON.parse(r.v); if (o.cargo && o.cargo.total != null && semanaDe(o.cargo.dia) === b.semana) { o.cargo.pagado = b.deshacer ? 0 : o.cargo.pagado || Date.now(); this.guardar(o); } }
    return { ok: true };
  }

  // ---------------------------------------------------------------- agenda de los vendedores
  resumen(o) { const e = this.ef(o), g = this.punto(e.direccion) || {}, h = leerHora(e.hora); return { id: o.id, marca: o.src.marca, empresa: NOMBRE[o.src.marca], no: o.src.no, dia: e.dia, hora: h ? h[1] : null, desde: h && h[1] > h[0] ? h[0] : null, zona: g.zona || "", zip: g.zip || this.zip(e.direccion), estado: o.estado, p: g.p }; }
  // Parejas de entregas cercanas, a horas distintas, que juntas ahorran un viaje
  avisos(xs, juntas, a) {
    const base = this.punto(a.base), out = []; this.trafico = 1;
    for (let i = 0; i < xs.length; i++) for (let k = i + 1; k < xs.length; k++) {
      const [x, y] = [xs[i], xs[k]].sort((m, n) => m.hora - n.hora);
      if (x.dia !== y.dia || !x.p || !y.p || x.hora == null || y.hora == null || x.hora === y.hora || y.hora - x.hora > a.mover || juntas.has(x.id + "|" + y.id)) continue;
      const sep = this.tramo(x.p, y.p).mi; if (sep > a.cerca && x.zip !== y.zip) continue;
      const lim = x.dia === hoy() ? minuto() + 45 : a.inicio;
      const mover = [x.hora >= lim && { id: y.id, no: y.no, marca: y.marca, de: y.hora, a: x.hora }, y.hora >= lim && y.hora <= a.fin && { id: x.id, no: x.no, marca: x.marca, de: x.hora, a: y.hora }].filter(Boolean);
      if (!mover.length) continue;
      const ida = (z) => (base?.p ? this.tramo(base.p, z.p).mi : 0);
      out.push({ dia: x.dia, a: this.limpio(x), b: this.limpio(y), separacion: r1(sep), ahorro: Math.max(0, Math.round(2 * Math.min(ida(x), ida(y)) - sep)), mover });
    }
    return out.sort((m, n) => m.dia.localeCompare(n.dia) || n.ahorro - m.ahorro).slice(0, 12);
  }
  limpio(x) { const { p, ...r } = x; return r; }
  async verAgenda() {
    const a = this.ajustes(), d = hoy(), xs = this.ordenes(d, masDias(d, 7)).filter((o) => this.viva(o) && ["pendiente", "en_camino"].includes(o.estado)).map((o) => this.resumen(o));
    const juntas = new Set(), dias = {};
    for (const dia of [...new Set(xs.map((x) => x.dia))].sort()) {
      const pl = await this.plan(dia); dias[dia] = { viajes: pl.viajes.map((v) => ({ sale: v.sale, regresa: v.regresa, paradas: v.paradas.map((p) => ({ id: p.id, llega: p.llega, tarde: p.tarde, fuera: p.fuera })) })), sin: pl.sin.map((s) => s.id) };
      for (const v of pl.viajes) for (const p of v.paradas) for (const q of v.paradas) juntas.add(p.id + "|" + q.id);
    }
    const act = this.activa(); if (act) for (const p of act.ids) for (const q of act.ids) juntas.add(p + "|" + q);
    return { hoy: d, ahora: minuto(), horario: [a.inicio, a.fin], ordenes: xs.map((x) => this.limpio(x)).sort((m, n) => m.dia.localeCompare(n.dia) || (m.hora ?? 1e4) - (n.hora ?? 1e4)), dias, avisos: this.avisos(xs.filter((x) => x.estado === "pendiente"), juntas, a) };
  }
  agenda(yo) { return this.verAgenda().then((r) => ({ ...r, marcas: yo.rol === "admin" ? ["gaby", "abba"] : Object.keys(NOMBRE).filter((m) => yo.marcas.includes(NOMBRE[m].toLowerCase())) })); }
  // Un vendedor tiene un delivery nuevo: el día por horas, con las entregas de las dos empresas.
  // Con la zona dice en qué horas se une sola a una ruta; con la hora pedida, qué pasaría a esa hora.
  async consulta(b) {
    const dia = b.dia, zona = txt(b.zona), hh = leerHora(b.hora); if (!esDia(dia) || dia < hoy()) throw new Fallo(400, "invalid", "Escoge el día.");
    const z = ZIPS[zona], g = z ? { p: [z[0], z[1]], zona: z[2], zip: zona } : zona.length > 7 ? await this.buscar(zona) : null, hay = !!g && !g.no;
    if (!hay && !b.calendario) throw new Fallo(400, "zona", "No encontré esa zona. Escribe el ZIP code (5 números) o la dirección completa.");
    const a = this.ajustes(), pl = await this.plan(dia), base = this.punto(a.base)?.p; if (!base && !b.calendario) throw new Fallo(409, "base", "Falta la dirección del taller en Ajustes.");
    const act = this.activa(), ini = dia === hoy() ? Math.max(a.inicio, minuto(), act?.regresa || 0) : a.inicio;
    const ordenes = this.ordenes(dia, dia).filter((o) => this.viva(o) && ["pendiente", "en_camino"].includes(o.estado)).map((o) => {
      const v = pl.viajes.find((x) => x.paradas.some((p) => p.id === o.id)), { p, ...r } = this.resumen(o);
      return { ...r, ruta: v ? pl.viajes.indexOf(v) + 1 : 0, junta: !!v && v.paradas.length > 1 };
    });
    const r = { dia, horario: [a.inicio, a.fin], desde: ini, ordenes, zona: hay ? [g.zona, g.zip].filter(Boolean).join(" ") : "", pedida: hh ? hh[1] : null, millas: null, tarifa: a.tarifa, horas: [], mejores: [], llenas: [], elegida: null, sugerida: null };
    if (!hay || !base) return r;
    const ps = pl.viajes.flatMap((v) => v.paradas.map((p) => this.parada(this.orden(p.id), a))).filter(Boolean);
    await this.medir(this.cuentas([...ps, { xy: g.p }], a, ini).pts.filter(Boolean));
    if (b.marca === "gaby" && !g.aprox && !z) { this.trafico = 1; r.millas = r1(this.tramo(this.punto(a.gabyRecogida || a.base)?.p || base, g.p).mi); }
    const rutas = (nueva) => { const xs = [...ps.map((p) => ({ ...p })), ...(nueva ? [nueva] : [])], { D, cfg } = this.cuentas(xs, a, ini), v = armarRutas(xs, D, cfg); return { mi: v.reduce((s, x) => s + x.millas, 0), tarde: v.reduce((s, x) => s + x.paradas.reduce((q, p) => q + p.tarde, 0), 0), v }; };
    const antes = rutas(null);
    const probar = (h, desde = h) => {
      const n = rutas({ id: "nueva", marca: b.marca === "gaby" ? "gaby" : "abba", xy: g.p, abre: desde < h ? desde : h - a.temprano, desde, cierra: h }), v = n.v.find((x) => x.paradas.some((p) => p.id === "nueva"));
      return { hora: h, extra: Math.max(0, r1(n.mi - antes.mi)), tarde: Math.round(n.tarde - antes.tarde), con: v.paradas.filter((p) => p.id !== "nueva").map((p) => { const o = this.resumen(this.orden(p.id)); return { no: o.no, empresa: o.empresa, zona: o.zona, hora: o.hora }; }) };
    };
    for (let h = Math.ceil((ini + 30) / 60) * 60; h <= a.fin; h += 60) r.horas.push(probar(h));
    const lejos = (h) => Math.min(999, ...h.con.map((c) => Math.abs((c.hora ?? h.hora) - h.hora))); // a igual recorrido, la hora de la entrega con la que va junta
    const buenas = r.horas.filter((h) => h.tarde <= 2).sort((x, y) => x.extra - y.extra || lejos(x) - lejos(y));
    r.mejores = buenas.slice(0, 3); r.llenas = r.horas.filter((h) => h.tarde > 2).map((h) => h.hora);
    if (hh) {
      r.elegida = probar(hh[1], hh[0]);
      // a su hora saldría sola, pero moviéndola un poco va junta con otra: se avisa, no se cambia
      if (!r.elegida.con.length) r.sugerida = buenas.find((h) => h.con.length && Math.abs(h.hora - hh[1]) <= a.mover && r.elegida.extra - h.extra >= 1) || null;
    }
    return r;
  }
  cambiarHora(yo, b) {
    const o = this.orden(b.id), h = leerHora(b.hora); if (!o || o.estado !== "pendiente") throw new Fallo(409, "no", "Esa entrega ya salió o ya no está.");
    if (yo.rol !== "admin" && !yo.marcas.includes(NOMBRE[o.src.marca].toLowerCase())) throw new Fallo(403, "forbidden", "Esa orden es de la otra empresa.");
    if (yo.rol !== "admin" && o.src.marca === "abba" && yo.marcas.includes("gaby flowers")) throw new Fallo(403, "forbidden", "La hora de los deliveries de ABBA solo la cambia ABBA.");
    if (this.activa()?.ids.includes(o.id)) throw new Fallo(409, "no", "Esa entrega ya va en el carro.");
    if (!h) throw new Fallo(400, "invalid", "Escribe la hora, por ejemplo 4:00 pm.");
    o.ov = { ...(o.ov || {}), hora: txt(b.hora, 40) }; o.cambios = [...(o.cambios || []), { t: Date.now(), quien: yo.nombre, txt: "Hora: " + txt(b.hora, 40) }].slice(-20);
    this.guardar(o); return { ok: true };
  }

  // ---------------------------------------------------------------- administrador
  async admin(dia) {
    dia = esDia(dia) ? dia : hoy(); const a = this.ajustes(), { googleKey, ...pub } = a, act = this.activa();
    const filas = this.ordenes(dia, dia).map((o) => ({ ...this.detalle(o.id), cerradaPortal: o.src.cerrada, cancelada: o.src.cancelada, excluida: !!o.ov?.excluir, cargo: o.cargo || null, cambios: o.cambios || [] }));
    return { hoy: hoy(), ahora: minuto(), dia, ajustes: { ...pub, google: !!googleKey, clave: !!this.leer("clave"), telegram: this.verTg() }, plan: await this.plan(dia), activa: act && act.dia === dia ? act : null, ordenes: filas,
      atrasadas: this.sql.exec("SELECT v FROM ordenes WHERE dia<? AND (dia='' OR dia>=?)", hoy(), masDias(hoy(), -30)).toArray().map((r) => JSON.parse(r.v)).filter((o) => this.viva(o) && o.estado !== "entregada").map((o) => this.detalle(o.id)),
      turnos: this.turnos(31), viajes: this.leer("viajes", []).filter((v) => v.salio).slice(0, 40), cuenta: this.cuenta(), gasolina: this.gasolina().slice(0, 40), cash: this.cashPendiente(), pagos: act ? act.ids.map((id) => this.detalle(id)).filter((o) => o && this.esperaPago(o)) : [], novedades: this.leer("novedades", []).filter((x) => !x.visto), agenda: await this.verAgenda() };
  }
  async guardarAjustes(b) {
    const a = this.leer("ajustes", {}), n = (k, min, max) => { if (b[k] !== undefined) { const v = Number(b[k]); if (!(v >= min && v <= max)) throw new Fallo(400, "invalid", "Revisa el valor de " + k + "."); a[k] = v; } };
    n("tarifa", 0, 100); n("temprano", 0, 240); n("servicio", 0, 60); n("colchon", 0, 120); n("trafico", 1, 3); n("maxParadas", 1, 15); n("cerca", 0.5, 30); n("juntar", 0, 480); n("mover", 15, 480); n("demora", 5, 240); n("gasolina", 1, 500); n("inicio", 0, 1439); n("fin", 1, 1440);
    if ((a.fin ?? AJUSTES.fin) <= (a.inicio ?? AJUSTES.inicio)) throw new Fallo(400, "invalid", "El turno termina antes de empezar.");
    for (const k of ["nombre", "base", "gabyRecogida", "gasTel", "zelle", "cashA"]) if (b[k] !== undefined) a[k] = txt(b[k]);
    if (b.modo !== undefined) a.modo = b.modo === "ida_vuelta" ? "ida_vuelta" : "ida";
    if (Array.isArray(b.instrucciones)) a.instrucciones = b.instrucciones.map((x) => txt(x, 240)).filter(Boolean).slice(0, 15);
    if (b.grupos) { a.grupos = {}; for (const k of ["gaby", "abba", "general"]) { const v = txt(b.grupos[k]); if (v && !/^https:\/\/chat\.whatsapp\.com\/[\w-]+(\?[\w=&-]*)?$/.test(v)) throw new Fallo(400, "invalid", "El enlace del grupo debe empezar por https://chat.whatsapp.com/"); a.grupos[k] = v; } }
    if (b.contactos) { a.contactos = {}; for (const k of ["gaby", "abba"]) a.contactos[k] = (Array.isArray(b.contactos[k]) ? b.contactos[k] : []).map((c) => ({ nombre: txt(c && c.nombre, 40), tel: txt(c && c.tel, 30) })).filter((c) => c.nombre).slice(0, 4); for (const c of [...a.contactos.gaby, ...a.contactos.abba]) if (c.tel.replace(/\D/g, "").length < 10) throw new Fallo(400, "invalid", `Escribe el teléfono completo de ${c.nombre}.`); }
    if (b.googleKey) a.googleKey = txt(b.googleKey, 100); if (b.quitarGoogle) delete a.googleKey;
    if (b.clave) { const c = String(b.clave); if (c.length < 6) throw new Fallo(400, "invalid", "La contraseña necesita mínimo 6 caracteres."); const sal = rnd(16); this.poner("avisos", []); this.poner("clave", { sal, hash: await clavear(c, sal), llave: rnd(32) }); } // llave nueva = se cierran las sesiones anteriores
    this.poner("ajustes", a);
    let aviso = ""; for (const [k, t] of [["base", "del taller"], ["gabyRecogida", "donde se recogen las flores de Gaby"]]) if (a[k]) { const g = await this.buscar(a[k]); if (!g || g.no || g.aprox) aviso = `No encontré exacta la dirección ${t}. Escríbela con número, calle, ciudad, FL y ZIP.`; }
    return { ok: true, aviso };
  }
  adminOrden(b) {
    const o = this.orden(b.id); if (!o) throw new Fallo(404, "not_found", "Esa entrega ya no está.");
    const enCarro = this.activa()?.ids.includes(o.id); o.ov = o.ov || {};
    if (b.dia !== undefined) { if (!esDia(b.dia)) throw new Fallo(400, "invalid", "Escoge el día."); if (enCarro) throw new Fallo(409, "no", "Esa entrega ya va en el carro."); o.ov.dia = b.dia; }
    for (const k of ["direccion", "recibe", "recibeTel", "hora"]) if (b[k] !== undefined) o.ov[k] = txt(b[k]);
    if (b.excluir !== undefined) { if (enCarro) throw new Fallo(409, "no", "Esa entrega ya va en el carro."); o.ov.excluir = !!b.excluir; }
    if (b.reprogramar && o.estado === "fallida") { if (enCarro) throw new Fallo(409, "no", "Espera a que el repartidor termine esta ruta."); o.estado = "pendiente"; o.motivo = ""; o.salio = o.fin = 0; }
    if (b.entregada) { // ya se hizo sin pasar por el portal del repartidor
      if (enCarro) throw new Fallo(409, "no", "Esa entrega ya va en el carro. La termina el repartidor.");
      if (!["pendiente", "fallida"].includes(o.estado)) throw new Fallo(409, "no", "Esa entrega ya estaba terminada.");
      Object.assign(o, { estado: "entregada", fin: Date.now(), manual: true, aMano: true, motivo: "" });
    }
    if (b.millas !== undefined) { const m = Number(b.millas); if (!(m >= 0 && m < 1000)) throw new Fallo(400, "invalid", "Revisa las millas."); if (["pendiente", "en_camino"].includes(o.estado) && !o.src.cerrada) { if (m > 0) o.ov.millas = r1(m); else delete o.ov.millas; } else this.cobrar(o, m); }
    if (b.quitarCargo) delete o.cargo;
    o.cambios = [...(o.cambios || []), { t: Date.now(), quien: "Admin", txt: Object.keys(b).filter((k) => k !== "id").join(", ") }].slice(-20);
    this.guardar(o); return { ok: true };
  }
  adminTurno(b) {
    const t = this.leer("turno:" + b.dia); if (!t) throw new Fallo(404, "not_found", "No hay turno ese día.");
    const ini = Math.round(Number(b.ini)), fin = b.fin === "" || b.fin == null ? null : Math.round(Number(b.fin));
    if (!(ini > 0) || (fin != null && !(fin >= ini))) throw new Fallo(400, "invalid", "Revisa las millas: las finales no pueden ser menos que las iniciales.");
    // hora: a qué hora terminó. Sin millas finales también se puede cerrar: quedan sin anotar hasta que se corrijan
    const m = b.hora ? leerHora(b.hora) : null, t0 = Date.parse(b.dia + "T00:00:00Z"), cuando = m && [4, 5].map((h) => t0 + (h * 60 + m[0]) * 6e4).find((x) => hoy(x) === b.dia && minuto(x) === m[0]);
    if (b.hora && (!cuando || cuando < t.ini.t - 6e4 || cuando > Date.now())) throw new Fallo(400, "invalid", "Revisa la hora en que terminó. Escríbela así: 5:50 pm");
    if (cuando && !t.fin && this.activa() && b.dia === hoy()) throw new Fallo(409, "activa", "El repartidor todavía tiene entregas en el carro.");
    t.ini.mi = ini;
    if (fin != null || cuando) { t.fin = { ...(t.fin || { t: Date.now(), mi: null, foto: null, leido: null }), ...(fin != null && { mi: fin }), ...(cuando && { t: cuando }) }; t.rutas ??= r1(this.leer("rutas:" + b.dia, 0)); }
    t.corregido = Date.now(); this.poner("turno:" + b.dia, t); return { ok: true };
  }
}
Object.assign(Entregas.prototype, telegram);
