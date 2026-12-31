// Lion Cuentas: contabilidad automática de Lion Systems.
// El mismo programa lleva también ABBA Cuentas (ver BRANDS); cada negocio tiene su propio servidor y base.
// Un Worker de Cloudflare que guarda los movimientos en KV, se conecta al banco con Plaid,
// etiqueta cada gasto solo y arma reportes cada domingo y cada fin de mes.
//
// KV (binding DB):
//   auth      {salt, hash, key}            contraseña del dueño y llave para firmar sesiones
//   settings  {plaid:{client_id,secret,env}, email, tags[], rules[], clients[]}
//   plaid     {items:[{item_id, access_token, cursor, institution, accounts[]}], lastSync}
//   tx        [movimientos]
//   reports   [reportes, el más nuevo primero]
//   orders    [órdenes de las hojas de Miami y Houston]  (solo ABBA)
//
// Movimiento: {id, date:"YYYY-MM-DD", amount (+ entra / − sale), name, merchant, tag, client,
//              orders, sales, note, source:"plaid"|"manual", pending, account, pfc, logo}

const TZ = "America/New_York"; // Miami
const VERSION = 4;

const DEFAULT_TAGS = [
  { id: "Ingresos", color: "#34E3A0", kind: "in" },
  { id: "Salarios", color: "#FF6B8B" },
  { id: "Bonos", color: "#FF9F68" },
  { id: "Herramientas", color: "#8B7CFF" },
  { id: "Publicidad", color: "#FF5CDB" },
  { id: "Carro", color: "#FFC857" },
  { id: "Cuotas", color: "#4CC9F0" },
  { id: "Equipos", color: "#5B8CFF" },
  { id: "Comida", color: "#F9844A" },
  { id: "Compras", color: "#C77DFF" },
  { id: "Servicios", color: "#2EC4B6" },
  { id: "Impuestos y banco", color: "#A3A3A3" },
  { id: "Otros", color: "#7D8597" },
  { id: "Transferencia", color: "#4A4E69", kind: "skip" },
];

// Reglas: si el texto del movimiento contiene `match`, se le pone la etiqueta (y cliente).
const DEFAULT_RULES = [
  { match: "higgsfield", tag: "Herramientas" },
  { match: "anthropic", tag: "Herramientas" },
  { match: "claude", tag: "Herramientas" },
  { match: "openai", tag: "Herramientas" },
  { match: "grok", tag: "Herramientas" },
  { match: "x corp", tag: "Herramientas" },
  { match: "digitalocean", tag: "Herramientas" },
  { match: "github", tag: "Herramientas" },
  { match: "cloudflare", tag: "Herramientas" },
  { match: "twilio", tag: "Herramientas" },
  { match: "facebk", tag: "Publicidad" },
  { match: "meta ads", tag: "Publicidad" },
];

// Categorías de Plaid -> etiqueta de Lion (cuando ninguna regla aplica)
const PFC = {
  INCOME: "Ingresos",
  TRANSFER_IN: "Transferencia",
  TRANSFER_OUT: "Transferencia",
  LOAN_PAYMENTS: "Cuotas",
  BANK_FEES: "Impuestos y banco",
  ENTERTAINMENT: "Otros",
  FOOD_AND_DRINK: "Comida",
  GENERAL_MERCHANDISE: "Compras",
  HOME_IMPROVEMENT: "Compras",
  MEDICAL: "Otros",
  PERSONAL_CARE: "Otros",
  GENERAL_SERVICES: "Servicios",
  GOVERNMENT_AND_NON_PROFIT: "Impuestos y banco",
  TRANSPORTATION: "Carro",
  TRAVEL: "Otros",
  RENT_AND_UTILITIES: "Servicios",
};

// ---------------------------------------------------------------- negocio
// El mismo programa sirve para varios negocios, cada uno publicado aparte con su propia base de datos.
// La variable BRAND de wrangler dice cuál es; sin ella es Lion.
const BRANDS = {
  lion: {
    app: "Lion Cuentas", short: "Lion", emoji: "🦁", panel: "https://lionsystemsgroup.com/cuentas/",
    origins: ["https://lionsystemsgroup.com", "https://www.lionsystemsgroup.com", "https://isnel2023-jpg.github.io"],
    plaidName: "Lion Systems", plaidUser: "lion-owner", bankFrom: "2026-12-14",
    tags: DEFAULT_TAGS, rules: DEFAULT_RULES, pfc: PFC, clients: [],
    weekStart: 1, // lunes a domingo
    reportTitle: "REPORTE DEL DOMINGO",
  },
  abba: {
    app: "ABBA Cuentas", short: "ABBA", emoji: "🌹", panel: "https://cuentas.abbaroses.com/",
    origins: ["https://cuentas.abbaroses.com"],
    // abbaroses.com/cuentas solo lleva al panel, que vive en su propia dirección, aparte de la tienda
    redirectFrom: ["abbaroses.com", "www.abbaroses.com"],
    plaidName: "ABBA Roses", plaidUser: "abba-owner", bankFrom: "2026-12-27",
    tags: [
      { id: "Ingresos", color: "#34E3A0", kind: "in" },
      { id: "Producción Miami", color: "#FF5C8A" },
      { id: "Producción Houston", color: "#FF9F68" },
      { id: "Delivery y gasolina", color: "#FFC857" },
      { id: "Materiales y extras", color: "#C77DFF" },
      { id: "Publicidad Miami", color: "#FF5CDB" },
      { id: "Publicidad Houston", color: "#8B7CFF" },
      { id: "Salarios", color: "#4CC9F0" },
      { id: "Renta", color: "#2EC4B6" },
      { id: "Reembolsos", color: "#F9844A" },
      { id: "Herramientas", color: "#5B8CFF" },
      { id: "Comida", color: "#E9C46A" },
      { id: "Diezmo", color: "#E3BFC0" },
      { id: "Impuestos y banco", color: "#A3A3A3" },
      { id: "Otros", color: "#7D8597" },
      { id: "Ahorro", color: "#22C55E", kind: "skip" },
      { id: "Retiro de ganancia", color: "#B0797A", kind: "skip" },
      { id: "Transferencia", color: "#4A4E69", kind: "skip" },
      { id: "Aviso de Square", color: "#3E4C59", kind: "skip" },
      { id: "Publicidad", color: "#FF5CDB" },
      { id: "Efectivo", color: "#7BC67E", kind: "skip" }, // plata que pasa del banco a la caja o al revés: no es gasto ni venta
    ],
    // Gastos que no hace falta preguntar. Van después de las reglas que el dueño haya puesto.
    obvious: [
      { re: /\b(facebk|facebook|fb ?ads|meta ?(ads|platforms)|instagram|google ?\*? ?ads|adwords|tiktok ?ads|pipeboard)/i, tag: "Publicidad" },
      { re: /\b(anthropic|claude|openai|chatgpt|higgsfield|manychat|canva|capcut|cloudflare|twilio|shopify|godaddy|namecheap|neo\.space|titan ?mail|google ?\*? ?(workspace|gsuite|one)|digitalocean|github)\b/i, tag: "Herramientas" },
      { re: /\b(shell|chevron|exxon(mobil)?|mobil|sunoco|marathon|racetrac|circle k|valero|citgo|speedway|7-eleven|wawa|murphy ?usa|buc-?ee|sunpass|e-?zpass|uber(?! ?\*? ?eats)|lyft|roadie|parkmobile|paybyphone)\b/i, tag: "Delivery y gasolina" },
      { re: /\b(uber ?\*? ?eats|ubereats|doordash|dd ?\*? ?doordash|grubhub|mcdonald'?s|starbucks|dunkin|burger king|wendy'?s|chick-fil-a|chipotle|taco bell|subway|pollo tropical|domino'?s|little caesars)\b/i, tag: "Comida" },
      { re: /\b(florist suppl|floral suppl|flower wholesale|dollar ?tree|michaels|hobby lobby)/i, tag: "Materiales y extras" },
      { re: /\b(monthly service fee|service charge|overdraft fee|wire fee|atm fee|foreign transaction fee)\b/i, tag: "Impuestos y banco" },
      { re: /\b(atm (cash )?withdrawal|cash withdrawal|withdrawal.*\batm)\b/i, tag: "Efectivo" },
    ],
    // El depósito que Square manda al banco ya viene con la comisión descontada.
    rules: [
      { match: "square", tag: "Ingresos", client: "Square", dir: "in" },
      { match: "anthropic", tag: "Herramientas" },
      { match: "claude", tag: "Herramientas" },
      { match: "manychat", tag: "Herramientas" },
      { match: "canva", tag: "Herramientas" },
    ],
    pfc: Object.assign({}, PFC, {
      LOAN_PAYMENTS: "Otros", GENERAL_MERCHANDISE: "Materiales y extras", HOME_IMPROVEMENT: "Materiales y extras",
      GENERAL_SERVICES: "Otros", TRANSPORTATION: "Delivery y gasolina", RENT_AND_UTILITIES: "Renta",
    }),
    clients: ["Miami", "Houston", "Square"],
    cities: ["Miami", "Houston"], // un Zelle que entra es pago de cliente: solo se pregunta la ciudad
    weekStart: 0, // domingo a sábado, como el cuadre de los sábados
    reportHour: 20, // sábado 8 p.m. de Miami
    reportTitle: "CUADRE DEL SÁBADO",
    cash: true, // lleva también la cuenta del efectivo
    orders: true, // pagos de muchos clientes: se comparan con las órdenes
  },
};
let B = BRANDS.lion;
const useBrand = (env) => { B = BRANDS[env.BRAND] || BRANDS.lion; };

// ---------------------------------------------------------------- utilidades
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const b64url = (buf) => b64(buf).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const rnd = (n = 16) => crypto.getRandomValues(new Uint8Array(n));
const r2 = (n) => Math.round(n * 100) / 100;

// Solo el panel del negocio (y pruebas en tu computador) puede hablar con este servidor desde un navegador.
function cors(req) {
  const o = req.headers.get("origin") || "";
  const ok = B.origins.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
  const h = {
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    "access-control-max-age": "86400",
    vary: "origin",
  };
  if (ok) h["access-control-allow-origin"] = o;
  return h;
}
const SEC_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};
// Compara claves sin dar pistas por el tiempo que tarda.
function same(a, b) {
  a = String(a || ""); b = String(b || "");
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function json(req, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: Object.assign({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, SEC_HEADERS, cors(req)),
  });
}
const fail = (req, status, code, message) => json(req, { error: { code, message } }, status);

async function getJ(env, key, def) {
  const v = await env.DB.get(key, "json");
  return v == null ? def : v;
}
// KV acepta una escritura por segundo en la misma clave: si dice que no, se reintenta
async function putJ(env, key, val) {
  const body = JSON.stringify(val);
  for (let i = 0; ; i++) {
    try { return await env.DB.put(key, body); }
    catch (e) { if (i >= 3) throw e; await new Promise((r) => setTimeout(r, 1100 * (i + 1))); }
  }
}

async function pbkdf2(password, salt) {
  const k = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, k, 256);
  return b64(bits);
}
async function hmac(keyB64, data) {
  const raw = Uint8Array.from(atob(keyB64), (c) => c.charCodeAt(0));
  const k = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}
async function makeToken(auth) {
  const exp = Date.now() + 1000 * 60 * 60 * 24 * 14; // 14 días
  return exp + "." + (await hmac(auth.key, "s." + exp));
}
async function checkToken(env, req) {
  const h = req.headers.get("authorization") || "";
  const t = h.startsWith("Bearer ") ? h.slice(7) : "";
  const [exp, sig] = t.split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const auth = await getJ(env, "auth", null);
  if (!auth) return false;
  return same(await hmac(auth.key, "s." + exp), sig);
}

// Fecha de hoy en Miami, "YYYY-MM-DD"
function today(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
function addDays(s, n) {
  const d = new Date(s + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const dow = (s) => new Date(s + "T12:00:00Z").getUTCDay(); // 0 = domingo

// ---------------------------------------------------------------- ajustes
// Etiquetas exactas: cada herramienta con su nombre (las de personas se crean desde el panel o Telegram).
const SPECIFIC_TAGS = [
  { id: "Claude", color: "#D97757", group: "Herramientas" },
  { id: "Higgsfield", color: "#8B7CFF", group: "Herramientas" },
  { id: "Cloudflare", color: "#F6821F", group: "Herramientas" },
  { id: "DigitalOcean", color: "#0080FF", group: "Herramientas" },
  { id: "Ahorro", color: "#22C55E", kind: "skip" },
];
const SPECIFIC_RULES = { higgsfield: "Higgsfield", anthropic: "Claude", claude: "Claude", cloudflare: "Cloudflare", digitalocean: "DigitalOcean" };

async function settings(env) {
  const s = await getJ(env, "settings", {});
  CUT = (s.cutoff && s.cutoff.date) || "";
  let dirty = false;
  if (!s.tags) s.tags = B.tags.slice();
  if (!s.rules) s.rules = B.rules.slice();
  if (!s.clients) s.clients = B.clients.slice();
  // etiquetas que usan los gastos obvios; al final, porque los botones guardan la posición
  for (const o of B.obvious || []) if (!s.tags.some((x) => x.id === o.tag)) s.tags.push(B.tags.find((x) => x.id === o.tag));
  if (!s.tagsV2 && B === BRANDS.lion) {
    for (const t of SPECIFIC_TAGS) if (!s.tags.some((x) => x.id.toLowerCase() === t.id.toLowerCase())) s.tags.push(t);
    for (const r of s.rules) if (r.match && SPECIFIC_RULES[r.match]) r.tag = SPECIFIC_RULES[r.match];
    s.tagsV2 = true;
    dirty = true;
  }
  if (dirty && s.auth === undefined) { try { await putJ(env, "settings", s); } catch (e) {} }
  return s;
}
// Crea una etiqueta nueva (o devuelve la que ya existe con ese nombre)
const PALETTE = ["#34E3A0", "#FF6B8B", "#8B7CFF", "#FFC857", "#4CC9F0", "#F9844A", "#C77DFF", "#2EC4B6", "#FF5CDB", "#5B8CFF"];
function ensureTag(s, name, extra) {
  name = String(name || "").replace(/\s+/g, " ").trim().slice(0, 30);
  if (!name) return null;
  name = name.split(" ").map((w) => (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
  const found = s.tags.find((x) => x.id.toLowerCase() === name.toLowerCase());
  if (found) return found;
  const t = Object.assign({ id: name, color: PALETTE[s.tags.length % PALETTE.length] }, extra || {});
  s.tags.push(t);
  return t;
}
// Grupos: cada etiqueta exacta (Claude, Neo, Walmart…) pertenece a un grupo (Herramientas, Casa…).
// Un grupo es una etiqueta general de la marca o una creada como grupo (isGroup).
function isGroupTag(t) {
  return !!t && !t.group && (t.isGroup || B.tags.some((d) => d.id === t.id) || t.kind === "in" || t.kind === "skip");
}
function groupList(s) {
  return s.tags.filter((t) => isGroupTag(t) && t.kind !== "in" && t.kind !== "skip" && t.id !== "Aviso de Square");
}
const SIN_GRUPO = "Sin grupo";
function groupOf(tags, id) {
  const t = tags.find((x) => x.id === id);
  if (!t) return id || "Otros";
  if (t.group) return t.group;
  return isGroupTag(t) ? t.id : SIN_GRUPO;
}
function groupKeyboard(s, ti) {
  const gs = groupList(s);
  const rows = [];
  for (let i = 0; i < gs.length; i += 3) rows.push(gs.slice(i, i + 3).map((g) => ({ text: `${em(g.id)} ${g.id}`, callback_data: `G|${s.tags.indexOf(g)}|${ti}` })));
  rows.push([{ text: "➕ Grupo nuevo", callback_data: `G|new|${ti}` }]);
  return { inline_keyboard: rows };
}
async function askGroup(s, chatId, ti) {
  const t = s.tags[ti];
  if (!t) return;
  await tg(s, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🗂 ¿En qué grupo va <b>${esc(t.id)}</b>?\nAsí en los reportes se suma con las demás del mismo grupo.`, reply_markup: groupKeyboard(s, ti) });
}

function publicSettings(s) {
  const p = s.plaid || {};
  return {
    tags: s.tags,
    groups: groupList(s).map((t) => t.id),
    rules: s.rules,
    clients: s.clients,
    bankFrom: s.bankFrom || B.bankFrom,
    cutoff: s.cutoff || null,
    zero: s.zero || null,
    cash: B.cash ? s.cash || null : undefined,
    emailFeed: { ready: !!s.ingestKey, masks: s.accountMasks || [], lionMail: s.lionMail || "", last: s.lastEmail || null, sheets: B.orders ? s.sheets || [] : undefined, lastOrders: B.orders ? s.lastOrders || null : undefined },
    email: s.email || "",
    emailReady: !!s.resendKey,
    telegram: s.telegram ? { bot: s.telegram.bot || "", linked: !!s.telegram.chat_id, user: s.telegram.user || "", link: s.telegram.chat_id ? "" : `https://t.me/${s.telegram.bot}?start=${s.telegram.code}`, code: s.telegram.chat_id ? "" : s.telegram.code,
      people: (s.telegram.extra || []).map((x) => x.name || "Sin nombre"),
      invite: s.telegram.chat_id && s.telegram.invite && Date.now() - (s.telegram.inviteAt || 0) < 48 * 3600e3 ? { code: s.telegram.invite, link: `https://t.me/${s.telegram.bot}?start=${s.telegram.invite}` } : null } : null,
    plaid: { configured: !!(p.client_id && p.secret), env: p.env || "sandbox", client_id: p.client_id ? p.client_id.slice(0, 6) + "…" : "" },
  };
}

// ---------------------------------------------------------------- etiquetado
// Zelle, traslados y depósitos: la misma persona puede ser salario, bono, ahorro o pago de un cliente.
// Por eso nunca se aprenden como regla; el bot pregunta cada vez.
const P2P = /\b(zelle|venmo|cash ?app|paypal|transfer|transferencia|wire|online payment|deposit|dep[oó]sito)\b/i;
const canLearn = (t) => !t.cash && !P2P.test(((t.merchant || "") + " " + (t.name || "")));
const genericRule = (r) => r.match && P2P.test(r.match) && !r.amount;

function autoTag(tx, s) {
  const text = ((tx.merchant || "") + " " + (tx.name || "")).toLowerCase();
  const dir = tx.amount >= 0 ? "in" : "out";
  for (const r of s.rules) {
    if (!r.match && !r.amount) continue;
    if (genericRule(r)) continue; // reglas viejas tipo "zelle payment to" no se usan
    if (r.dir && r.dir !== dir) continue;
    const okText = !r.match || text.includes(String(r.match).toLowerCase());
    const okAmount = !r.amount || Math.abs(Math.abs(tx.amount) - Number(r.amount)) <= Math.max(1, Number(r.amount) * 0.01);
    if (okText && okAmount) {
      tx.tag = r.tag;
      if (r.client) tx.client = r.client;
      tx.auto = "regla";
      return tx;
    }
  }
  const sure = dir === "out" && !P2P.test(text) && (B.obvious || []).find((o) => o.re.test(text));
  if (sure) {
    tx.tag = sure.tag;
    tx.auto = "regla";
    return tx;
  }
  const primary = tx.pfc && Object.keys(B.pfc).find((k) => tx.pfc === k || tx.pfc.startsWith(k + "_"));
  if (primary) {
    tx.tag = B.pfc[primary];
    tx.auto = "plaid";
  } else tx.tag = dir === "in" ? "Ingresos" : "Otros";
  // En ABBA un Zelle que entra casi siempre es una venta: cuenta desde ya, aunque falte decir de qué orden es
  if (B.orders && dir === "in" && /zelle/i.test(text)) tx.tag = "Ingresos";
  if (tx.tag === "Ingresos" && dir === "out") tx.tag = "Otros";
  return tx;
}

// ---------------------------------------------------------------- Plaid
async function plaid(s, path, body) {
  const p = s.plaid || {};
  if (!p.client_id || !p.secret) throw Object.assign(new Error("Faltan las llaves de Plaid"), { code: "no_plaid" });
  const host = p.env === "production" ? "https://production.plaid.com" : "https://sandbox.plaid.com";
  const res = await fetch(host + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(Object.assign({ client_id: p.client_id, secret: p.secret }, body)),
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error_message || "Error de Plaid"), { code: data.error_code || "plaid" });
  return data;
}

function fromPlaid(t) {
  return {
    id: "p_" + t.transaction_id,
    date: t.authorized_date || t.date,
    amount: r2(-t.amount), // Plaid: positivo = sale. Aquí: positivo = entra.
    name: t.name || "",
    merchant: t.merchant_name || (t.counterparties && t.counterparties[0] && t.counterparties[0].name) || "",
    pfc: t.personal_finance_category ? t.personal_finance_category.detailed || t.personal_finance_category.primary : "",
    logo: t.logo_url || (t.counterparties && t.counterparties[0] && t.counterparties[0].logo_url) || "",
    pending: !!t.pending,
    pendingId: t.pending_transaction_id ? "p_" + t.pending_transaction_id : undefined,
    account: t.account_id,
    source: "plaid",
  };
}

// Empezar en cero: lo que había se guarda aparte (archivo) y deja de contar. El banco vuelve a mandar esos
// mismos movimientos cuando los confirma, con otro id: aquí se reconocen para que no entren como nuevos.
const allIds = (t) => [t.id, t.pendingId, t.emailId, t.depAlert, t.zelleMail].filter(Boolean);
const getOld = (env) => getJ(env, "archive", null);
const oldIds = (arch) => new Set(arch ? arch.rows.flatMap(allIds) : []);
// El banco confirma el pendiente x con el movimiento n sin decir cuál era: mismo monto, mismo nombre, pocos días.
// En un Zelle el nombre es siempre "Zelle", así que ahí también tiene que coincidir la persona
const confirms = (x, n) => x.pending && !n.pending && x.source === "plaid" && Math.abs(x.amount - n.amount) < 0.005 && Math.abs(dayN(x.date) - dayN(n.date)) <= 5
  && !!plainName(x) && plainName(x) === plainName(n) && !diffPerson(x, n) && ((canLearn(x) && canLearn(n)) || shareName(nameWords(x), nameWords(n)));
const plainName = (x) => String(x.merchant || x.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
function takeOld(arch, n) {
  if (!arch) return false;
  const put = (i) => {
    const o = arch.rows[i];
    for (const k of ["tag", "client", "note", "orders", "sales", "manualTag", "auto", "notified", "asked", "splits", "emailId", "depAlert", "zelleMail", "zelleLion", "order"]) if (o[k] !== undefined) n[k] = o[k];
    if (o.source === "correo") n.emailId = o.id;
    arch.rows[i] = n;
    arch.dirty = true;
    return true;
  };
  let i = arch.rows.findIndex((o) => o.id === n.id || (n.pendingId && o.id === n.pendingId));
  if (i >= 0) return put(i);
  // el banco quitó el pendiente y lo confirma sin decir cuál era. Un pendiente nuevo no confirma nada:
  // es otra compra, aunque valga lo mismo (ej. publicidad que se cobra varias veces por semana)
  const far = (o) => Math.abs(dayN(o.date) - dayN(n.date));
  const same = n.pending ? [] : arch.rows.filter((o) => o.gone && Math.abs(o.amount - n.amount) < 0.005 && far(o) <= 6 && plainName(o) === plainName(n) && !diffPerson(o, n));
  if (same.length) return put(arch.rows.indexOf(same.sort((a, b) => far(a) - far(b))[0]));
  if (n.date < arch.date) { arch.rows.push(n); arch.dirty = true; return true; }
  // ya se había visto por correo
  i = arch.rows.findIndex((o) => o.source === "correo" && sameMove(o, n) && !otherPerson(o, n));
  return i >= 0 ? put(i) : false;
}

// Antes de guardar, se juntan los cambios que hicieron otros mientras tanto (etiquetas a mano, movimientos nuevos)
async function mergeLatest(env, txs, removedIds) {
  const latest = await getJ(env, "tx", []);
  const mine = new Map(txs.map((t) => [t.id, t]));
  const gone = removedIds || new Set();
  for (const x of latest) {
    const t = mine.get(x.id) || txs.find((y) => y.pendingId === x.id || y.emailId === x.id);
    if (!t) { if (!gone.has(x.id)) txs.push(x); continue; }
    if (x.manualTag && (!t.manualTag || x.tag !== t.tag || x.client !== t.client || x.order !== t.order)) {
      for (const k of ["tag", "client", "note", "splits", "order", "manualTag", "tagBy"]) { if (x[k] !== undefined) t[k] = x[k]; else delete t[k]; }
      delete t.auto; delete t.asked;
    }
  }
  // KV puede devolver por un rato la lista de antes de empezar en cero
  const old = oldIds(await getOld(env));
  if (old.size) txs = txs.filter((t) => !old.has(t.id));
  return txs.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

// Plaid, el cron, el panel, el webhook y los correos pueden llegar a la vez: uno solo trabaja a la vez.
// Si llega otro mientras tanto, queda anotado y el que está trabajando sincroniza otra vez al terminar.
async function withLock(env, fn) {
  const lock = await getJ(env, "syncing", null);
  if (lock && Date.now() - lock.at < 90e3) return null;
  const me = { at: Date.now(), id: Math.random().toString(36).slice(2) };
  await putJ(env, "syncing", me);
  await new Promise((r) => setTimeout(r, 250)); // si dos empezaron a la vez, gana el último que escribió
  const won = await getJ(env, "syncing", null);
  if (!won || won.id !== me.id) return null;
  try { return await fn(); } finally { try { await putJ(env, "syncing", { at: 0 }); } catch (e) {} }
}
async function syncAll(env, opts = {}) {
  const r = await withLock(env, async () => {
    let res = await syncAllInner(env, opts);
    for (let i = 0; i < 2 && (await getJ(env, "syncAgain", 0)); i++) {
      await putJ(env, "syncAgain", 0);
      res = await syncAllInner(env, opts);
    }
    return res;
  });
  if (r) return r;
  try { await putJ(env, "syncAgain", Date.now()); } catch (e) {}
  return { added: 0, modified: 0, removed: 0, busy: true };
}
async function syncAllInner(env, opts = {}) {
  const s = await settings(env);
  const store = await getJ(env, "plaid", { items: [] });
  if (!store.items.length) return { added: 0, modified: 0, removed: 0 };
  let txs = await getJ(env, "tx", []);
  const arch = await getOld(env);
  const wasOld = oldIds(arch);
  if (arch) txs = txs.filter((t) => !wasOld.has(t.id));
  const byId = new Map(txs.map((t) => [t.id, t]));
  const fresh = []; // movimientos nuevos para avisar por Telegram
  const removedIds = new Set();
  let added = 0, modified = 0, removed = 0;
  for (const item of store.items) {
    const quiet = !item.cursor || opts.quiet; // la primera descarga trae el historial: no se avisa
    const since = addDays(today(), -4);
    let more = true, guard = 0;
    const removedNow = new Map();
    while (more && guard++ < 20) {
      const r = await plaid(s, "/transactions/sync", { access_token: item.access_token, cursor: item.cursor || undefined, count: 500 });
      for (const t of r.removed) {
        const id = "p_" + t.transaction_id;
        const o = arch && arch.rows.find((x) => x.id === id);
        if (o) { o.gone = true; arch.dirty = true; }
        if (byId.has(id)) { removedNow.set(id, byId.get(id)); byId.delete(id); removedIds.add(id); removed++; }
      }
      const list = r.added.concat(r.modified).map(fromPlaid);
      // primero lo de antes del cero, para que una compra nueva igual no ocupe su lugar en el archivo
      if (arch) list.sort((a, b) => (a.date < arch.date ? 0 : 1) - (b.date < arch.date ? 0 : 1));
      for (const n of list) {
        // lo anterior a bankFrom ya está en el libro (importado): no se duplica
        if (n.date < (s.bankFrom || B.bankFrom)) continue;
        // si confirma un pendiente nuevo que el banco acaba de quitar, tampoco es del archivo
        const mine = !n.pendingId && [...removedNow.values()].some((x) => confirms(x, n));
        if (!mine && !byId.has(n.id) && !(n.pendingId && (byId.has(n.pendingId) || removedNow.has(n.pendingId))) && takeOld(arch, n)) continue;
        // cuando un pendiente se confirma, Plaid le cambia el id: se hereda lo que ya tenía
        let old = byId.get(n.id) || (n.pendingId && (byId.get(n.pendingId) || removedNow.get(n.pendingId)));
        // a veces el banco confirma un pendiente sin decir cuál era: mismo monto, mismo nombre, pocos días
        if (old && n.pendingId) removedNow.delete(n.pendingId); // ese pendiente ya quedó confirmado
        if (!old) {
          // solo contra pendientes que Plaid quitó en esta misma tanda: dos compras iguales siguen siendo dos
          old = [...removedNow.values()].find((x) => confirms(x, n)) || null;
          if (old) removedNow.delete(old.id);
        }
        if (n.pendingId && byId.has(n.pendingId)) { byId.delete(n.pendingId); removedIds.add(n.pendingId); removed++; }
        if (old) {
          for (const k of ["tag", "client", "note", "orders", "sales", "manualTag", "auto", "notified", "asked", "splits", "emailId", "depAlert", "zelleMail", "zelleLion", "order"]) if (old[k] !== undefined) n[k] = old[k];
          if (CUT && old.date < CUT && n.date >= CUT) n.date = old.date; // sigue en el periodo cerrado
          if (!old.manualTag) autoTag(n, s);
          modified++;
        } else {
          // ¿ya llegó por el correo de alerta de Chase? Se une en uno solo y no se avisa otra vez
          const mail = pickMail([...byId.values()], n);
          if (mail) {
            for (const k of ["tag", "client", "note", "orders", "sales", "manualTag", "auto", "notified", "asked", "splits", "depAlert", "zelleMail", "zelleLion", "order"]) if (mail[k] !== undefined) n[k] = mail[k];
            n.emailId = mail.id;
            byId.delete(mail.id); removedIds.add(mail.id);
            if (!n.manualTag) autoTag(n, s);
            modified++;
          } else {
            autoTag(n, s);
            added++;
            if (!quiet && n.date >= since) fresh.push(n);
          }
        }
        byId.set(n.id, n);
      }
      item.cursor = r.next_cursor;
      more = r.has_more;
    }
    try {
      const a = await plaid(s, "/accounts/get", { access_token: item.access_token });
      item.accounts = a.accounts.map((x) => ({
        id: x.account_id, name: x.name, mask: x.mask, type: x.subtype || x.type,
        current: x.balances.current, available: x.balances.available,
      }));
      delete item.error;
    } catch (e) {
      item.error = e.message;
    }
  }
  txs = [...byId.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  store.lastSync = new Date().toISOString();
  // lo que alguien etiquetó o llegó por correo mientras se sincronizaba no se pierde
  txs = await mergeLatest(env, txs, removedIds);
  // lo que ya había entrado sin etiqueta y ahora es obvio, deja de estar pendiente
  if (B.obvious) for (const t of txs) if (!t.manualTag && t.auto !== "regla" && t.amount < 0) { autoTag(t, s); if (t.auto === "regla") delete t.asked; }
  // se guarda antes de avisar, para que otra sincronización no los vea como nuevos
  if (arch && arch.dirty) { delete arch.dirty; await putJ(env, "archive", arch); }
  await putJ(env, "tx", txs);
  await putJ(env, "plaid", store);
  for (const t of txs) if (t.retryTg && t.retryTg <= 3 && !t.notified && !fresh.some((x) => x.id === t.id)) fresh.push(t);
  if (fresh.length && s.telegram && s.telegram.chat_id) {
    const orders = B.orders ? await getJ(env, "orders", []) : null;
    const balance = store.items.flatMap((i) => i.accounts || []).reduce((a, x) => a + (x.available ?? x.current ?? 0), 0);
    const failed = new Set((await announceAll(env, await claimAnnounce(env, fresh), (t) => tgAnnounce(env, s, t, balance, txs, orders))).map((t) => t.id));
    // solo se marca "avisado/preguntado" sobre lo último guardado, sin pisar etiquetas puestas mientras tanto
    const now = await getJ(env, "tx", []);
    const flags = new Map(fresh.map((t) => [t.id, t]));
    for (const x of now) { const f = flags.get(x.id); if (f) { if (f.notified) x.notified = true; if (f.asked && !x.manualTag) x.asked = true; markRetry(x, failed); } }
    await putJ(env, "tx", now);
  }
  return { added, modified, removed, notified: fresh.length };
}

// ---------------------------------------------------------------- correos de alerta del banco (gratis, sin Plaid)
// Un Google Apps Script en el Gmail del dueño manda aquí los correos de alertas de Chase.
const MESES_ES = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12,
  jan: 1, apr: 4, aug: 8, dec: 12 };
function parseFecha(str) {
  const m = String(str || "").toLowerCase().match(/([a-zé]{3})[a-zé]*\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (!m || !MESES_ES[m[1]]) return null;
  return `${m[3]}-${String(MESES_ES[m[1]]).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}
function parseAlert(it) {
  const subject = String(it.subject || "");
  const raw = String(it.text || "");
  if (/estado de cuenta|statement|seguridad|security|contraseña|password|dispositivo|device|notificación nueva/i.test(subject)) return null;
  // tabla "| Clave | *Valor* |"
  const kv = {};
  for (const m of raw.matchAll(/\|\s*([^|*\n]{2,40}?)\s*\|\s*\*?([^|*\n]+?)\*?\s*\|/g)) kv[m[1].trim().toLowerCase()] = m[2].trim();
  const pick = (...keys) => { for (const k of Object.keys(kv)) if (keys.some((x) => k.startsWith(x))) return kv[k]; return null; };
  const text = raw.replace(/[|*#]/g, " ").replace(/\s+/g, " ").trim();
  const amtStr = pick("cantidad", "amount", "monto", "importe") || (subject.match(/\$\s?[\d,]+\.\d{2}/) || text.match(/\$\s?[\d,]+\.\d{2}/) || [""])[0];
  const amount = Number(String(amtStr).replace(/[^\d.]/g, ""));
  if (!amount) return null;
  const head = subject + " " + text.slice(0, 400);
  const IN = /recibiste|te envi[oó]|sent you|you received|received|dep[oó]sito|deposit|reembolso|refund|abono|credited|cr[eé]dito a tu cuenta|incoming|entrante/i;
  const OUT = /d[eé]bito|debit|transacci[oó]n|transaction|compra|purchase|retiro|withdrawal|enviaste|you sent|sent|pago|payment|wire|giro|transfer|transferencia|cargo|charge/i;
  // la dirección sale del asunto; el cuerpo solo si el asunto no dice nada (los pies de página hablan de depósitos y reembolsos)
  const isIn = IN.test(subject) ? !(OUT.test(subject) && !/recibiste|received|sent you|te envi[oó]|incoming|entrante|dep[oó]sito|deposit|reembolso|refund/i.test(subject)) : OUT.test(subject) ? false : IN.test(text.slice(0, 400));
  let name =
    (text.match(/([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ0-9 .,&'-]{1,60}?) te envi[oó] dinero/) || [])[1] ||
    (text.match(/([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ0-9 .,&'-]{1,60}?) sent you/) || [])[1] ||
    // nombres en minúscula o con tilde ("Zelle® payment Ana Peña sent you money"), sin el título que va antes
    ((text.match(/([\p{L}\p{N}][\p{L}\p{N} .,&'’-]{1,60}?) (?:te envi[oó] dinero|sent you money)/iu) || [])[1] || "").replace(/^(?:zelle )?(?:payment|pago con zelle|pago) /i, "") ||

    (text.match(/(?:enviaste|le enviaste)(?: dinero)? a ([\w .,&'-]{2,60}?)(?: Estos| Cantidad|$)/i) || [])[1] ||
    (text.match(/you sent \$?[\d,.]+ to ([\w .,&'-]{2,60}?)(?: Here| Amount|$)/i) || [])[1] ||
    pick("comerciante", "merchant", "destinatario", "recipient", "para", "beneficiario", "de ", "from", "descripción", "description") ||
    (subject.match(/.*\b(?:con|with|en|at|to|a)\s+([^$]{2,60}?)\s*$/i) || [])[1] ||
    subject;
  name = String(name).replace(/\s+/g, " ").trim().slice(0, 80);
  const mask = ((raw.match(/(?:termina en|ending in)\s*\(?(?:…|\.\.\.)?\s*(\d{4})/i) || raw.match(/\((?:…|\.\.\.)(\d{4})\)/) || [])[1]) || null;
  const ref = pick("número de transacción", "numero de transaccion", "transaction number", "confirmation", "confirmación")
    || (text.match(/(?:n[uú]mero de (?:transacci[oó]n|confirmaci[oó]n)|transaction (?:number|id)|confirmation(?: number)?)\s*:?\s*#?\s*([A-Za-z0-9-]{5,40})/i) || [])[1] || null;
  const date = parseFecha(pick("se envió en", "fecha", "date", "enviado", "sent on")) || today(new Date(it.date || Date.now()));
  return {
    id: "e_" + String(ref || it.id).replace(/[^\w-]/g, "").slice(0, 40),
    date, amount: r2(isIn ? amount : -amount), name, merchant: name, mask,
    note: undefined, source: "correo", pending: false, ref: ref ? String(ref).slice(0, 40) : undefined,
  };
}

// Mismo movimiento visto por el correo de Chase y por Plaid: mismo monto y fechas a 4 días o menos
const dayN = (d) => Date.parse(d + "T00:00:00Z") / 864e5;
function sameMove(a, b) {
  return Math.abs(a.amount - b.amount) < 0.005 && Math.abs(dayN(a.date) - dayN(b.date)) <= 4;
}
// Nombre de la persona en un Zelle, en palabras sueltas ("Zelle payment from ANA PEREZ 123" -> ana, perez)
const NAME_SKIP = /^(zelle|payment|pago|from|to|de|del|a|con|para|your|account|deposit|conf|id|ref|the|llc|inc)$/;
function nameWords(t) {
  return String(`${t.name || ""} ${t.merchant || ""}`).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .split(/[^a-z]+/).filter((w) => w.length >= 3 && !NAME_SKIP.test(w));
}
const shareName = (a, b) => a.some((x) => b.some((y) => x === y || (x.length >= 4 && y.startsWith(x)) || (y.length >= 4 && x.startsWith(y))));
// Dos Zelle con nombres distintos no son el mismo pago aunque valgan igual (pasa seguido con ramos del mismo precio)
const otherPerson = (a, b) => !!B.orders && diffPerson(a, b);
function diffPerson(a, b) {
  const z = (t) => /zelle/i.test(`${t.name || ""} ${t.merchant || ""}`);
  if (!z(a) || !z(b)) return false;
  const x = nameWords(a), y = nameWords(b);
  return !!(x.length && y.length && !shareName(x, y));
}
// Correo que corresponde a un movimiento del banco: primero el que tenga el mismo nombre
function pickMail(list, n) {
  const c = list.filter((x) => x.source === "correo" && sameMove(x, n) && !otherPerson(x, n));
  if (c.length < 2) return c[0];
  const w = nameWords(n);
  return c.find((x) => shareName(nameWords(x), w)) || c[0];
}
const findTx = (txs, id) => txs.find((x) => x.id === id) || txs.find((x) => x.pendingId === id || x.emailId === id || x.depAlert === id || x.zelleMail === id);

// Square avisa cada venta por correo. Es solo un aviso: la plata se cuenta cuando Square la deposita en el banco,
// ya sin la comisión. Así una venta no se suma dos veces.
const isSquare = (it) => /@(?:[\w-]+\.)*(?:squareup|square)\.com\b/i.test(String(it.from || ""));
function parseSquare(it) {
  const subject = String(it.subject || "");
  const text = String(it.text || "").replace(/[|*#]/g, " ").replace(/\s+/g, " ").trim();
  if (/transfer|dep[oó]sit|payout|summary|resumen|statement|report|sign.?in|verif|c[oó]digo|password|contraseña|declin|failed|rechaz|dispute|disputa|reminder|recordatorio|invoice sent|factura enviada|refund|reembolso/i.test(subject)) return null;
  if (!/paid|payment|pago|pagó|sale|venta|received|recibi|order|pedido|receipt|recibo/i.test(subject)) return null;
  const amt = (subject.match(/\$\s?[\d,]+(?:\.\d{2})?/) || text.match(/(?:total|amount|paid|payment|monto|importe|pag[oó])[^$]{0,40}(\$\s?[\d,]+\.\d{2})/i) || text.match(/\$\s?[\d,]+\.\d{2}/) || []);
  const amount = Number(String(amt[1] || amt[0] || "").replace(/[^\d.]/g, ""));
  if (!amount) return null;
  const who = (subject.match(/^(.{2,50}?)\s+(?:paid|just paid|pagó|sent)\b/i) || subject.match(/\b(?:from|de)\s+([^$,.]{2,50})$/i) || [])[1] || "";
  const name = `Square${who && !/^(you|usted|tu)$/i.test(who.trim()) ? " de " + who.trim() : ""}`.slice(0, 80);
  return { id: "s_" + String(it.id).replace(/[^\w-]/g, "").slice(0, 36), date: today(new Date(it.date || Date.now())), amount: r2(amount), name, merchant: name,
    tag: "Aviso de Square", manualTag: true, source: "square", pending: false };
}

// ---------------------------------------------------------------- órdenes (hojas de Miami y Houston)
// El programa de Gmail lee las hojas y manda solo lo necesario: sin teléfonos, direcciones ni cartas.
const num0 = (x) => { const n = Number(String(x == null ? "" : x).replace(/[^\d.-]/g, "")); return isFinite(n) ? r2(n) : 0; };
const isDate = (x) => /^\d{4}-\d{2}-\d{2}$/.test(String(x || ""));
function cleanOrders(list) {
  const out = new Map();
  for (const o of (Array.isArray(list) ? list : []).slice(0, 5000)) {
    const num = String((o && o.num) || "").trim().toUpperCase();
    if (!/^[A-Z]{2,6}-\d{1,6}$/.test(num)) continue;
    out.set(num, {
      num, city: num.startsWith("HOU") ? "Houston" : "Miami",
      date: isDate(o.date) ? o.date : "", delivery: isDate(o.delivery) ? o.delivery : "",
      client: String(o.client || "").slice(0, 60), product: String(o.product || "").slice(0, 80),
      total: num0(o.total), paid: num0(o.paid), due: num0(o.due),
      state: String(o.state || "").slice(0, 30), delivered: String(o.delivered || "").slice(0, 30),
    });
  }
  return [...out.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
const orderOff = (o) => /cancel|reembols|colabor/i.test(`${o.state} ${o.delivered}`);
// Órdenes que podrían ser este pago. Solo sugiere; quien toca el botón decide.
function suggestOrders(t, orders, txs) {
  if (!orders || t.amount <= 0) return [];
  const got = {};
  for (const x of txs || []) if (x.order && x.id !== t.id && x.amount > 0) got[x.order] = (got[x.order] || 0) + x.amount;
  const eq = (a, b) => b > 0 && Math.abs(a - b) < 0.01;
  const words = nameWords(t);
  const out = [];
  for (const o of orders) {
    if (orderOff(o) || !o.date) continue;
    const age = dayN(t.date) - dayN(o.date);
    if (age < -2 || age > 75 || (got[o.num] || 0) >= o.total - 0.01) continue;
    let p = 0;
    if (eq(t.amount, o.due)) p = 5;
    else if (Math.abs(age) <= 5 && eq(t.amount, o.paid)) p = 5;
    else if (Math.abs(age) <= 10 && eq(t.amount, o.total)) p = 3;
    if (!p) continue;
    const cw = nameWords({ name: /^(cliente|por confirmar)/i.test(o.client) ? "" : o.client });
    if (cw.length && shareName(words, cw)) p += 10;
    out.push([p - Math.min(4, Math.abs(age) * 0.1), o]);
  }
  return out.sort((a, b) => b[0] - a[0]).slice(0, 4).map((x) => x[1]);
}
const cap = (x) => String(x || "").slice(0, 18);
function orderRows(t, orders, txs) {
  return suggestOrders(t, orders, txs).map((o) => [{ text: `🌹 ${o.num} · ${cap(o.client) || o.city} · ${money(o.total)}${o.due > 0 ? ` (debe ${money(o.due)})` : ""}`, callback_data: `o|${o.num}|${t.id}`.slice(0, 64) }]);
}
function findOrder(text, orders) {
  const m = String(text || "").trim().match(/^(?:orden\s*)?#?\s*(?:(abba|hou)\s*-?\s*)?0*(\d{1,5})$/i);
  if (!m) return null;
  const hou = /hou/i.test(m[1] || "");
  // un número suelto de menos de 4 cifras puede ser un monto; se pide escribirlo completo (0236 o HOU-0027)
  if (!m[1] && !/0\d{3}$|\d{4}$/.test(String(text).trim())) return null;
  return (orders || []).find((o) => (o.city === "Houston") === hou && Number(o.num.split("-")[1]) === Number(m[2])) || null;
}
function linkOrder(t, o) {
  t.order = o.num; t.client = o.city; t.manualTag = true;
  if (t.source !== "square") { t.tag = "Ingresos"; delete t.splits; }
  delete t.auto; delete t.asked;
}
// Ventas y saldos por ciudad de las órdenes creadas entre dos fechas
function orderStats(orders, from, to) {
  const cities = {};
  let due = 0, dueN = 0;
  for (const o of orders) {
    if (orderOff(o)) continue;
    const c = (cities[o.city] = cities[o.city] || { city: o.city, n: 0, sales: 0, due: 0, dueN: 0 });
    if (o.due > 0) { c.due = r2(c.due + o.due); c.dueN++; due += o.due; dueN++; }
    if (o.date >= from && o.date <= to) { c.n++; c.sales = r2(c.sales + o.total); }
  }
  return { cities: Object.values(cities).sort((a, b) => b.sales - a.sales), due: r2(due), dueN };
}

async function ingestEmails(env, items) {
  const r = await withLock(env, () => ingestInner(env, items));
  return r || { busy: true };
}
async function ingestInner(env, items) {
  const s = await settings(env);
  const txs = await getJ(env, "tx", []);
  const orders = B.orders ? await getJ(env, "orders", []) : null;
  const mails = String(s.lionMail || "").split(/[,\s]+/).filter(Boolean);
  const forUs = (it) => { const where = `${it.from || ""} ${it.to || ""} ${String(it.text || it.body || "").slice(0, 3000)}`.toLowerCase(); return mails.some((m) => where.includes(m)); };
  const arch = await getOld(env);
  const ids = new Set(txs.flatMap((t) => [t.id, t.emailId, t.depAlert, t.zelleMail].filter(Boolean)).concat([...oldIds(arch)]));
  // un correo de antes de empezar en cero no cuenta; se guarda en el archivo para reconocerlo cuando llegue por el banco
  const before = (it) => !!arch && Date.parse(it.date) < arch.at;
  const masks = (s.accountMasks || []).filter(Boolean);
  const fresh = [];
  let skipped = 0;
  for (const it of items.slice(0, 100)) {
    if (B.orders && isSquare(it)) {
      const q = forUs(it) ? parseSquare(it) : null;
      if (!q || before(it) || ids.has(q.id) || q.date < (s.bankFrom || B.bankFrom)) { skipped++; continue; }
      txs.unshift(q); ids.add(q.id); fresh.push(q);
      continue;
    }
    const t = parseAlert(it);
    if (!t) { skipped++; continue; }
    if (ids.has(t.id) || ids.has("e_" + String(it.id).replace(/[^\w-]/g, ""))) { skipped++; continue; }
    // solo cuenta correos que digan claramente que son de la cuenta de Lion (los Zelle sin cuenta los trae Plaid)
    // un Zelle recibido no dice la cuenta: se acepta solo si llegó al correo de Lion (reenviado a este Gmail)
    const lionZelle = !t.mask && s.lionMail && t.amount > 0 && /zelle|sent you money|te envi[oó] dinero/i.test(`${it.subject || ""} ${String(it.text || it.body || "").slice(0, 1500)}`) && forUs(it);
    if (lionZelle) { t.zelleLion = true; if (!/zelle/i.test(t.name)) t.name = t.merchant = `Zelle de ${t.name}`.slice(0, 80); }
    else if (masks.length && (!t.mask || !masks.includes(t.mask))) { skipped++; continue; }
    // avisos de saldo, resumen o estado de cuenta no son movimientos
    if (/balance|saldo|summary|resumen|statement|estado de cuenta|scheduled|programad|overdrawn|sobregir|hold|retenci|not enough|insufficient|fondos insuficientes|submitted|recibimos tu dep|declin|denied|deneg|rechaz|not completed|no se complet|cancel|destinatario|recipient|perfil|profile/i.test(String(it.subject || ""))) { skipped++; continue; }
    if (t.date < (s.bankFrom || B.bankFrom)) { skipped++; continue; }
    if (before(it)) {
      if (!arch.rows.some((x) => sameMove(x, t) && !otherPerson(x, t))) { arch.rows.push(t); arch.dirty = true; }
      ids.add(t.id); skipped++; continue;
    }
    // Un Zelle de Lion llega dos veces por correo: el aviso de Zelle (con el nombre) y el de "depósito" (con la cuenta).
    // Se queda uno solo, con el nombre de quien envió.
    const isDep = !t.zelleLion && t.mask && t.amount > 0;
    if (t.zelleLion) {
      const dep = txs.find((x) => x.depAlert && !x.zelleMail && !x.zelleLion && sameMove(x, t) && !otherPerson(x, t));
      if (dep) {
        dep.zelleMail = t.id; dep.zelleLion = true;
        if (dep.source === "correo") { dep.name = dep.merchant = t.name; if (t.ref) dep.ref = t.ref; }
        ids.add(t.id); skipped++; continue;
      }
    } else if (isDep) {
      const z = txs.find((x) => (x.zelleLion || x.zelleMail) && !x.depAlert && sameMove(x, t));
      if (z) { z.depAlert = t.id; ids.add(t.id); skipped++; continue; }
    }
    if (txs.some((x) => x.source === "plaid" && !x.emailId && sameMove(x, t) && !otherPerson(x, t))) { skipped++; continue; } // Plaid ya lo trajo
    // dos alertas del mismo movimiento (ej. retiro en cajero + compra con tarjeta): mismo monto el mismo día.
    // Si los dos traen número de transacción y es distinto, son dos movimientos.
    if (txs.some((x) => x.source === "correo" && x.amount === t.amount && x.date === t.date && !(x.ref && t.ref && x.ref !== t.ref))) { skipped++; continue; }
    if (isDep) t.depAlert = t.id;
    autoTag(t, s);
    txs.unshift(t);
    ids.add(t.id);
    fresh.push(t);
  }
  if (arch && arch.dirty) { delete arch.dirty; await putJ(env, "archive", arch); }
  let saved = await mergeLatest(env, txs, null);
  await putJ(env, "tx", saved);
  if (fresh.length && s.telegram && s.telegram.chat_id) {
    const failed = new Set((await announceAll(env, await claimAnnounce(env, fresh), (t) => tgAnnounce(env, s, t, null, saved, orders))).map((t) => t.id));
    const now = await getJ(env, "tx", []);
    const flags = new Map(fresh.map((t) => [t.id, t]));
    for (const x of now) { const f = flags.get(x.id); if (f) { if (f.notified) x.notified = true; if (f.asked && !x.manualTag) x.asked = true; markRetry(x, failed); } }
    await putJ(env, "tx", now);
  }
  s.lastEmail = new Date().toISOString();
  await putJ(env, "settings", s);
  return { added: fresh.length, skipped };
}

// ---------------------------------------------------------------- Telegram
// Bot gratis: avisa cada movimiento, pregunta los desconocidos con botones y aprende.
// Avisos para todos: el dueño y las personas que agregó (ej. tu socia). body._all = true
async function tg(s, method, body) {
  if (body && body._all) {
    const b = Object.assign({}, body); delete b._all;
    const ids = [s.telegram.chat_id].concat((s.telegram.extra || []).map((x) => x.id)).filter(Boolean);
    let first;
    const sent = [];
    for (const id of ids) {
      try {
        const r = await tg1(s, method, Object.assign({}, b, { chat_id: id }));
        if (first === undefined) first = r;
        if (r && r.message_id) sent.push([id, r.message_id]);
      } catch (e) { if (id === s.telegram.chat_id) throw e; }
    }
    if (first && typeof first === "object") first._sent = sent;
    return first;
  }
  return tg1(s, method, body);
}
async function tg1(s, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${s.telegram.token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw Object.assign(new Error(data.description || "Error de Telegram"), { code: "telegram" });
  return data.result;
}
const esc = (x) => String(x == null ? "" : x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Para Zelle y traslados se muestra con quién fue (el nombre viene en el texto del banco)
const who = (t) => {
  const name = t.name || "";
  if (P2P.test(`${t.merchant || ""} ${name}`)) {
    const m = name.match(/(?:to|from|de|a|para)\s+(.+?)(?:\s+(?:conf#?|ref|id|on|el)\b|\s+\d{4,}|$)/i);
    const kind = /zelle/i.test(name + (t.merchant || "")) ? "Zelle" : "Traslado";
    if (m && m[1]) return `${kind} ${t.amount >= 0 ? "de" : "a"} ${m[1].trim()}`.slice(0, 60);
    return name.slice(0, 60) || kind;
  }
  return t.merchant || name || "algo";
};
const tagEmoji = {
  Ingresos: "💰", Salarios: "👥", Bonos: "🎁", Herramientas: "🛠", Publicidad: "📣", Carro: "🚗", Cuotas: "💳",
  Equipos: "💻", Comida: "🍔", Compras: "🛍", Servicios: "🔌", "Impuestos y banco": "🏦", Otros: "📦", Transferencia: "🔁", Casa: "🏠", "Sin grupo": "❔",
};
const em = (tag) => tagEmoji[tag] || "🏷";

// ¿Es un Zelle de un cliente? (solo en negocios con ciudades)
const isSale = (t) => !!B.cities && t.amount > 0 && t.source !== "square" && !!(t.cash || /zelle/i.test(`${t.merchant || ""} ${t.name || ""}`));
// Teclado corto para esos pagos: la ciudad y nada más
function cityKeyboard(s, t) {
  const row = B.cities.map((c) => ({ text: `💰 ${c}`, callback_data: `c|${s.clients.indexOf(c)}|${t.id}`.slice(0, 64) })).filter((b) => !b.callback_data.startsWith("c|-1"));
  return { inline_keyboard: [row, [{ text: "✏️ No es de un cliente", callback_data: `e|0|${t.id}`.slice(0, 64) }]] };
}
const askKeyboard = (s, t, txs, orders) => (isSale(t) ? cityKeyboard(s, t) : tagKeyboard(s, t, false, txs, orders));

function tagKeyboard(s, t, all, txs, orders) {
  const inc = t.amount >= 0;
  let tags = s.tags.filter((x) => x.id !== "Aviso de Square" && (inc ? x.id !== "Ingresos" && (x.kind === "skip" || x.kind === "in" || /ingreso|ahorro|transfer|otro/i.test(x.id)) : x.id !== "Ingresos" && x.kind !== "in"));
  if (!all && !inc) {
    // primero las que más se usan, para que el teclado sea corto
    const use = {};
    for (const o of txs || []) if (o.tag) use[o.tag] = (use[o.tag] || 0) + 1;
    const generic = (x) => B.tags.some((d) => d.id === x.id);
    tags = tags.slice().sort((a, b) => (use[b.id] || 0) - (use[a.id] || 0) || (generic(a) - generic(b))).slice(0, 9);
  }
  const rows = [];
  for (let i = 0; i < tags.length; i += 3) {
    rows.push(tags.slice(i, i + 3).map((x) => ({ text: `${em(x.id)} ${x.id}`, callback_data: `t|${s.tags.indexOf(x)}|${t.id}`.slice(0, 64) })));
  }
  if (inc) {
    const cl = s.clients.map((c, i) => ({ text: `💰 ${c}`, callback_data: `c|${i}|${t.id}`.slice(0, 64) }));
    for (let i = cl.length - 1; i >= 0; i -= 2) rows.unshift(cl.slice(Math.max(0, i - 1), i + 1));
    if (!isSale(t)) rows.unshift(...orderRows(t, orders, txs));
    rows.push([{ text: "➕ Otro cliente", callback_data: `C|0|${t.id}`.slice(0, 64) }]);
  } else {
    const more = !all && s.tags.filter((x) => x.id !== "Ingresos" && x.kind !== "in").length > 9;
    rows.push([].concat(more ? [{ text: "📋 Ver todas", callback_data: `m|0|${t.id}`.slice(0, 64) }] : [], [{ text: "➕ Etiqueta nueva", callback_data: `N|0|${t.id}`.slice(0, 64) }]));
  }
  rows.push([{ text: `🚫 No es de ${B.short} (ignorar)`, callback_data: `x|0|${t.id}`.slice(0, 64) }]);
  return { inline_keyboard: rows };
}

// Cada movimiento se avisa una sola vez: se reservan todos los de esta tanda de una vez
async function claimAnnounce(env, list) {
  try {
    const sent = await getJ(env, "sent", {});
    const keysOf = (t) => [t.id, t.pendingId, t.emailId].filter(Boolean);
    const mine = list.filter((t) => !keysOf(t).some((k) => sent[k]));
    if (!mine.length) return [];
    const token = Date.now() + Math.random();
    for (const t of mine) for (const k of keysOf(t)) sent[k] = token;
    for (const [k, v] of Object.entries(sent)) if (Date.now() - v > 15 * 864e5) delete sent[k];
    await putJ(env, "sent", sent);
    await new Promise((r) => setTimeout(r, 150));
    const check = await getJ(env, "sent", {});
    return mine.filter((t) => check[t.id] === token);
  } catch (e) {
    return list; // si no se pudo reservar, mejor avisar que quedarse callado
  }
}

// Cuando alguien etiqueta, a los demás se les cierra la pregunta y ven quién lo hizo
async function closeAsks(env, s, t, by, skipChat, skipMsg) {
  const asks = await getJ(env, "asks", {});
  const ids = new Set([t.id, t.pendingId, t.emailId, t.depAlert, t.zelleMail].filter(Boolean));
  const label = t.order ? `Orden ${t.order}` : t.splits && t.splits.length ? t.splits.map((p) => p.tag).join(" + ") : (t.client || t.tag || "");
  const text = `${em(t.tag)} <b>${t.amount >= 0 ? "+" : "−"}${money(Math.abs(t.amount))}</b> ${esc(who(t))} → <b>${esc(label)}</b> ✅\n<i>Lo etiquetó ${esc(by || "otra persona")}</i>`;
  for (const [k, v] of Object.entries(asks)) {
    if (!ids.has(v)) continue;
    const [c, mid] = k.split(":");
    if (!mid || (String(c) === String(skipChat) && String(mid) === String(skipMsg))) continue;
    try { await tg(s, "editMessageText", { chat_id: c, message_id: Number(mid), parse_mode: "HTML", text, reply_markup: { inline_keyboard: [] } }); } catch (e) {}
  }
}

async function tgAnnounce(env, s, t, balance, txsForKb, orders) {
  const known = t.auto === "regla";
  const amt = money(Math.abs(t.amount));
  const saldo = balance ? `\n<i>Saldo: ${money(balance)}</i>` : "";
  const pend = t.pending ? " <i>(pendiente)</i>" : "";
  if (t.source === "square") {
    const rows = orderRows(t, orders, txsForKb);
    const m = await tg(s, "sendMessage", { _all: true, chat_id: s.telegram.chat_id, parse_mode: "HTML",
      text: `🟦 <b>Venta en Square: ${amt}</b>\n${esc(t.name)}\n\n<i>Se cuenta cuando Square la deposite en el banco, ya sin la comisión.</i>${rows.length ? "\n¿De qué orden es?" : "\nSi sabes la orden, respóndeme con el número (ej: 0236 o HOU-0027)."}`,
      reply_markup: { inline_keyboard: rows } });
    await rememberAsk(env, m, t.id);
    t.notified = true;
    return;
  }
  if (t.amount >= 0) {
    if (known && t.client && canLearn(t)) {
      await tg(s, "sendMessage", { _all: true, chat_id: s.telegram.chat_id, parse_mode: "HTML", text: `💰 <b>Entró ${amt}</b> de ${esc(t.client)}${pend}${saldo}`,
        reply_markup: { inline_keyboard: [[{ text: "✏️ No es de ahí, cambiar", callback_data: `e|0|${t.id}`.slice(0, 64) }]] } });
      t.notified = true;
      return;
    }
    if (isSale(t)) {
      const m = await tg(s, "sendMessage", { _all: true, chat_id: s.telegram.chat_id, parse_mode: "HTML",
        text: `💰 <b>Venta: ${amt}</b>${pend}\n${esc(who(t))}\n\n¿${B.cities.join(" o ")}?${saldo}`, reply_markup: cityKeyboard(s, t) });
      await rememberAsk(env, m, t.id);
      t.asked = true;
      return;
    }
    const m = await tg(s, "sendMessage", {
      _all: true, chat_id: s.telegram.chat_id, parse_mode: "HTML",
      text: `💰 <b>Entraron ${amt}</b>${pend}\n${esc(who(t))}\n\n${B.orders ? "¿De qué orden es? Toca un botón o respóndeme con el número (ej: 0236 o HOU-0027)." : "¿De quién es? Toca un botón o respóndeme este mensaje."}${saldo}`,
      reply_markup: tagKeyboard(s, t, false, txsForKb, orders),
    });
    await rememberAsk(env, m, t.id);
    t.asked = true;
    return;
  }
  if (known && canLearn(t)) {
    await tg(s, "sendMessage", {
      _all: true, chat_id: s.telegram.chat_id, parse_mode: "HTML", disable_notification: true,
      text: `${em(t.tag)} <b>−${amt}</b> ${esc(who(t))} → <b>${esc(t.tag)}</b> ✅${pend}${saldo}`,
      reply_markup: { inline_keyboard: [[{ text: "✏️ Cambiar etiqueta", callback_data: `e|0|${t.id}`.slice(0, 64) }]] },
    });
    t.notified = true;
    return;
  }
  const guess = t.tag && t.tag !== "Otros" ? `\nCreo que es <b>${esc(t.tag)}</b>, pero confírmame.` : "";
  const m = await tg(s, "sendMessage", {
    _all: true, chat_id: s.telegram.chat_id, parse_mode: "HTML",
    text: `❓ <b>¿Gastaste ${amt} en ${esc(who(t))}?</b>${pend}\n${t.date}${guess}\n\n¿De qué fue? Toca una etiqueta, o respóndeme este mensaje con lo que fue (ej: "comida del equipo").${saldo}`,
    reply_markup: tagKeyboard(s, t, false, txsForKb),
  });
  await rememberAsk(env, m, t.id);
  t.asked = true;
}

// Guarda qué movimiento preguntó cada mensaje, para entender cuando alguien lo responde.
// La clave es chat:mensaje, porque cada chat numera sus mensajes por separado.
// Durante una tanda de avisos se juntan y se guardan de una vez (KV aguanta poco escribir seguido la misma clave)
let ASK_BUF = null;
async function rememberAsk(env, m, txId, chatId) {
  const pairs = m && m._sent && m._sent.length ? m._sent : [[chatId, m && m.message_id]];
  if (ASK_BUF) { for (const [c, id] of pairs) if (id) ASK_BUF[`${c}:${id}`] = txId; return; }
  const add = {};
  for (const [c, id] of pairs) if (id) add[`${c}:${id}`] = txId;
  await saveAsks(env, add);
}
async function saveAsks(env, add) {
  if (!Object.keys(add).length) return;
  const asks = Object.assign(await getJ(env, "asks", {}), add);
  const keys = Object.keys(asks);
  if (keys.length > 600) for (const k of keys.slice(0, keys.length - 600)) delete asks[k];
  await putJ(env, "asks", asks);
}
async function announceAll(env, list, fn) {
  ASK_BUF = {};
  const failed = [];
  try {
    for (const t of list) { try { await fn(t); } catch (e) { failed.push(t); } }
    if (failed.length) {
      // si Telegram falló, se suelta la reserva para que la próxima vuelta lo intente otra vez
      try { const sent = await getJ(env, "sent", {}); for (const t of failed) for (const k of [t.id, t.pendingId, t.emailId]) if (k) delete sent[k]; await putJ(env, "sent", sent); } catch (e) {}
    }
  }
  finally { const buf = ASK_BUF; ASK_BUF = null; try { await saveAsks(env, buf); } catch (e) {} }
  return failed;
}
// marca lo que no se pudo avisar para reintentarlo en la próxima vuelta (máximo 3 veces)
function markRetry(x, failedIds) {
  if (failedIds.has(x.id)) x.retryTg = (x.retryTg || 0) + 1;
  else delete x.retryTg;
}

function merchantKey(t) {
  return (t.merchant || t.name || "").toLowerCase().replace(/[#*0-9]+/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 3).join(" ");
}

// Pone etiqueta y aprende: si es la 2.ª vez que ese comercio lleva la misma etiqueta, crea la regla sola.
function applyTag(s, txs, t, tag, client) {
  t.tag = tag;
  if (client) t.client = client;
  t.manualTag = true;
  delete t.splits;
  delete t.auto;
  delete t.asked;
  const key = merchantKey(t);
  if (key.length < 3 || !canLearn(t)) return null;
  const exists = s.rules.find((r) => r.match === key);
  if (exists) return null;
  const same = txs.filter((o) => o.id !== t.id && o.manualTag && merchantKey(o) === key && o.tag === tag).length;
  if (same >= 1) {
    s.rules.unshift({ match: key, tag, client: client || undefined, dir: t.amount >= 0 ? "in" : "out" });
    for (const o of txs) if (!o.manualTag && merchantKey(o) === key) { o.tag = tag; if (client) o.client = client; o.auto = "regla"; }
    return key;
  }
  return null;
}

const orderDone = (t, o) => `🌹 <b>${t.source === "square" ? "" : "+"}${money(t.amount)}</b> ${esc(who(t))} → <b>${esc(o.num)}</b> (${esc(o.city)}${o.client ? ", " + esc(o.client) : ""}) ✅`;

async function tgWebhook(req, env, u) {
  const s = await settings(env);
  if (!s.telegram || !s.telegram.token) return new Response("no");
  if (!same(req.headers.get("x-telegram-bot-api-secret-token"), s.telegram.secret)) return new Response("no", { status: 403 });
  u = u || {};
  const chatOk = (id) => (s.telegram.chat_id && String(id) === String(s.telegram.chat_id)) || (s.telegram.extra || []).some((x) => String(x.id) === String(id));

  // Botones
  if (u.callback_query) {
    const q = u.callback_query;
    if (!chatOk(q.message && q.message.chat.id)) return new Response("ok");
    const [kind, idx, txId] = (q.data || "").split("|");
    if (kind === "G") {
      const t = s.tags[Number(txId)];
      if (!t) { await tg(s, "answerCallbackQuery", { callback_query_id: q.id, text: "Ya no encuentro esa etiqueta" }); return new Response("ok"); }
      if (idx === "new") {
        const ask = await tg(s, "sendMessage", { chat_id: q.message.chat.id, parse_mode: "HTML", text: `✍️ Escríbeme el nombre del grupo nuevo para <b>${esc(t.id)}</b>. Ej: <i>Casa</i>`, reply_markup: { force_reply: true, input_field_placeholder: "Nombre del grupo" } });
        await saveAsks(env, { [`${q.message.chat.id}:${ask.message_id}`]: "newgrp:" + txId });
        await tg(s, "answerCallbackQuery", { callback_query_id: q.id });
        return new Response("ok");
      }
      const g = s.tags[Number(idx)];
      if (!g || !isGroupTag(g) || g === t) { await tg(s, "answerCallbackQuery", { callback_query_id: q.id, text: "Ese grupo ya no existe" }); return new Response("ok"); }
      t.group = g.id; delete t.isGroup;
      await putJ(env, "settings", s);
      await tg(s, "editMessageText", { chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: "HTML", text: `🗂 <b>${esc(t.id)}</b> → grupo ${em(g.id)} <b>${esc(g.id)}</b> ✅` });
      await tg(s, "answerCallbackQuery", { callback_query_id: q.id, text: "Guardado" });
      return new Response("ok");
    }
    const txs = await getJ(env, "tx", []);
    const t = findTx(txs, txId);
    if (!t) { await tg(s, "answerCallbackQuery", { callback_query_id: q.id, text: "Ya no encuentro ese movimiento" }); return new Response("ok"); }
    const orders = B.orders ? await getJ(env, "orders", []) : null;
    if (kind === "o") {
      const o = (orders || []).find((x) => x.num === idx);
      if (!o) { await tg(s, "answerCallbackQuery", { callback_query_id: q.id, text: "Ya no encuentro esa orden" }); return new Response("ok"); }
      linkOrder(t, o);
      await putJ(env, "tx", txs);
      await tg(s, "editMessageText", { chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: "HTML", text: orderDone(t, o),
        reply_markup: { inline_keyboard: t.source === "square" ? [] : [[{ text: "✏️ Cambiar", callback_data: `e|0|${t.id}`.slice(0, 64) }]] } });
      await tg(s, "answerCallbackQuery", { callback_query_id: q.id, text: "Guardado" });
      await closeAsks(env, s, t, q.from && q.from.first_name, q.message.chat.id, q.message.message_id);
      return new Response("ok");
    }
    if (t.source === "square") { await tg(s, "answerCallbackQuery", { callback_query_id: q.id }); return new Response("ok"); }
    if (kind === "X") {
      if (t.cash) { // solo lo anotado a mano en efectivo se puede borrar desde aquí
        const rest = txs.filter((x) => x !== t);
        await putJ(env, "tx", rest);
        await tg(s, "editMessageText", { chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: "HTML", text: `🗑 Borrado: ${money(Math.abs(t.amount))} ${esc(t.name)}${cashLine(s, rest)}` });
      }
      await tg(s, "answerCallbackQuery", { callback_query_id: q.id });
      return new Response("ok");
    }
    if (kind === "e") {
      await tg(s, "editMessageReplyMarkup", { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: tagKeyboard(s, t, false, txs, orders) });
      await tg(s, "answerCallbackQuery", { callback_query_id: q.id });
      return new Response("ok");
    }
    if (kind === "m") {
      await tg(s, "editMessageReplyMarkup", { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: tagKeyboard(s, t, true, txs, orders) });
      await tg(s, "answerCallbackQuery", { callback_query_id: q.id });
      return new Response("ok");
    }
    if (kind === "N" || kind === "C") {
      const ask = await tg(s, "sendMessage", {
        chat_id: q.message.chat.id, parse_mode: "HTML",
        text: kind === "N"
          ? `✍️ Escríbeme el nombre de la etiqueta nueva para <b>${esc(who(t))}</b> ${money(Math.abs(t.amount))}.
Ej: <i>Salario Ana</i>, <i>Canva</i>, <i>Gasolina</i>`
          : `✍️ ¿De qué cliente son los <b>${money(Math.abs(t.amount))}</b>? Escríbeme el nombre.`,
        reply_markup: { force_reply: true, input_field_placeholder: kind === "N" ? "Nombre de la etiqueta" : "Nombre del cliente" },
      });
      const asks = await getJ(env, "asks", {});
      asks[`${q.message.chat.id}:${ask.message_id}`] = (kind === "N" ? "newtag:" : "newcli:") + t.id;
      await putJ(env, "asks", asks);
      await tg(s, "answerCallbackQuery", { callback_query_id: q.id });
      return new Response("ok");
    }
    let tag, client, learned = null;
    if (kind === "c") { tag = "Ingresos"; client = s.clients[Number(idx)]; }
    else tag = (s.tags[Number(idx)] || {}).id;
    if (kind === "r") {
      // "Siempre así": regla inmediata
      const key = merchantKey(t);
      if (!canLearn(t)) {
        await tg(s, "editMessageReplyMarkup", { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
        await tg(s, "answerCallbackQuery", { callback_query_id: q.id, text: "Los Zelle y traslados no los aprendo: te pregunto cada vez" });
        return new Response("ok");
      }
      if (key.length >= 3 && !s.rules.some((r) => r.match === key)) {
        s.rules.unshift({ match: key, tag: t.tag, client: t.client || undefined, dir: t.amount >= 0 ? "in" : "out" });
        for (const o of txs) if (!o.manualTag && merchantKey(o) === key) { o.tag = t.tag; if (t.client) o.client = t.client; o.auto = "regla"; }
        await putJ(env, "settings", s);
        await putJ(env, "tx", txs);
      }
      await tg(s, "editMessageText", { chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: "HTML", text: `🧠 Listo. Desde ahora <b>${esc(who(t))}</b> va solo a <b>${esc(t.tag)}</b>.` });
      await tg(s, "answerCallbackQuery", { callback_query_id: q.id, text: "Aprendido" });
      return new Response("ok");
    }
    if (kind === "x") {
      const i = txs.indexOf(t);
      if (i >= 0) txs.splice(i, 1);
      await putJ(env, "tx", txs);
      await tg(s, "editMessageText", { chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: "HTML", text: `🚫 Ignorado: ${esc(who(t))} ${money(Math.abs(t.amount))} (no es de ${B.short})` });
      await tg(s, "answerCallbackQuery", { callback_query_id: q.id, text: "Ignorado" });
      return new Response("ok");
    }
    if (kind === "n") {
      await tg(s, "editMessageReplyMarkup", { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
      await tg(s, "answerCallbackQuery", { callback_query_id: q.id, text: "Ok, solo esta vez" });
      return new Response("ok");
    }
    if (!tag) return new Response("ok");
    learned = applyTag(s, txs, t, tag, client);
    await putJ(env, "tx", txs);
    if (learned) await putJ(env, "settings", s);
    const sign = t.amount >= 0 ? "+" : "−";
    const head = `${em(tag)} <b>${sign}${money(Math.abs(t.amount))}</b> ${esc(who(t))} → <b>${esc(client || tag)}</b> ✅`;
    const already = s.rules.some((r) => r.match === merchantKey(t));
    const kb = isSale(t) ? { inline_keyboard: [[{ text: "✏️ Cambiar", callback_data: `e|0|${t.id}`.slice(0, 64) }]] } : learned || already || !canLearn(t) ? { inline_keyboard: [] } : {
      inline_keyboard: [[
        { text: "🧠 Siempre así", callback_data: `r|0|${t.id}`.slice(0, 64) },
        { text: "Solo esta vez", callback_data: `n|0|${t.id}`.slice(0, 64) },
      ]],
    };
    const extra = learned ? `\n🧠 Ya lo vi dos veces: desde ahora lo etiqueto solo.` : already || !canLearn(t) ? "" : `\n¿Lo etiqueto así siempre?`;
    await tg(s, "editMessageText", { chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: "HTML", text: head + extra, reply_markup: kb });
    await tg(s, "answerCallbackQuery", { callback_query_id: q.id, text: "Guardado" });
    await closeAsks(env, s, t, q.from && q.from.first_name, q.message.chat.id, q.message.message_id);
    return new Response("ok");
  }

  const m = u.message;
  if (!m || !m.text) return new Response("ok");
  const text = m.text.trim();

  // Vincular: /start CODIGO (el código sale en el panel)
  // También sirve escribirle el código solo (por si Telegram no lo manda con Iniciar)
  const arg = text.replace(/^\/start\s*/, "");
  const isOwnerCode = !s.telegram.chat_id && s.telegram.code && same(arg, s.telegram.code);
  const isInvite = s.telegram.chat_id && s.telegram.invite && same(arg, s.telegram.invite) && !chatOk(m.chat.id)
    && Date.now() - (s.telegram.inviteAt || 0) < 48 * 3600e3 && (s.telegram.extra || []).length < 5;
  if (text.startsWith("/start") || isOwnerCode || isInvite) {
    const welcome = `${B.emoji} <b>${B.app} conectado.</b>\n\nTe aviso cada vez que entre o salga plata. Si no sé qué fue un gasto, te pregunto y tú lo marcas con un botón. Lo que se repite lo aprendo solo.\n\n<b>Comandos</b>\n/semana  cómo va la semana\n/mes  cómo va el mes\n/saldo  saldo del banco\n/pendientes  gastos sin explicar\n/gasto 25 comida almuerzo  anotar a mano\n/ingreso 500 cliente  anotar un pago${B.orders ? "\n/porcobrar  órdenes con saldo pendiente" : ""}${B.cash ? "\n/efectivo  cuánto efectivo hay" : ""}`;
    const name = (m.from && (m.from.first_name || m.from.username)) || "";
    if (isOwnerCode) {
      s.telegram.chat_id = m.chat.id;
      s.telegram.user = name;
      await putJ(env, "settings", s);
      await tg(s, "sendMessage", { chat_id: m.chat.id, parse_mode: "HTML", text: welcome });
    } else if (isInvite) {
      s.telegram.extra = (s.telegram.extra || []).concat([{ id: m.chat.id, name }]).slice(0, 5);
      delete s.telegram.invite; delete s.telegram.inviteAt; // cada invitación sirve una sola vez
      await putJ(env, "settings", s);
      await tg(s, "sendMessage", { chat_id: m.chat.id, parse_mode: "HTML", text: welcome });
      try { await tg(s, "sendMessage", { chat_id: s.telegram.chat_id, text: `👥 ${name || "Alguien"} ya recibe los avisos de ${B.app}.` }); } catch (e) {}
    } else if (!chatOk(m.chat.id)) {
      await tg(s, "sendMessage", { chat_id: m.chat.id, text: s.telegram.chat_id ? "Este bot es privado. Si te invitaron, escríbeme el código de invitación que sale en el panel." : "Hola 👋 Para conectarme, escríbeme aquí el código que sale en el panel (Ajustes → Telegram)." });
    }
    return new Response("ok");
  }
  if (!chatOk(m.chat.id)) return new Response("ok");

  const txs = await getJ(env, "tx", []);
  const orders = B.orders ? await getJ(env, "orders", []) : null;
  const say = (html, extra) => tg(s, "sendMessage", Object.assign({ chat_id: m.chat.id, parse_mode: "HTML", text: html }, extra || {}));
  const byWho = (m.from && (m.from.first_name || m.from.username)) || "";

  // Respuesta a una pregunta: se guarda como nota y, si nombra una etiqueta, se etiqueta
  if (m.reply_to_message) {
    const asks = await getJ(env, "asks", {});
    let txId = asks[`${m.chat.id}:${m.reply_to_message.message_id}`] || asks[m.reply_to_message.message_id];
    if (txId && txId.startsWith("newgrp:")) {
      const t = s.tags[Number(txId.slice(7))];
      const name = text.replace(/\s+/g, " ").trim().slice(0, 30);
      if (!t || !name) return new Response("ok");
      const g = ensureTag(s, name, { isGroup: true });
      if (g === t) { await say("Ponle al grupo un nombre distinto al de la etiqueta."); return new Response("ok"); }
      if (!isGroupTag(g)) { delete g.group; g.isGroup = true; }
      t.group = g.id; delete t.isGroup;
      await putJ(env, "settings", s);
      await say(`🗂 Grupo nuevo <b>${esc(g.id)}</b>. <b>${esc(t.id)}</b> → ${esc(g.id)} ✅`);
      return new Response("ok");
    }
    const mode = txId && /^new(tag|cli):/.test(txId) ? txId.slice(0, 6) : null;
    if (mode) txId = txId.slice(7);
    const t = txId && (findTx(txs, txId));
    if (t && mode) {
      const name = text.replace(/\s+/g, " ").trim().slice(0, 30);
      if (!name) return new Response("ok");
      if (mode === "newtag") {
        const tagObj = ensureTag(s, name, t.amount >= 0 ? { kind: "in" } : undefined);
        applyTag(s, txs, t, tagObj.id);
        await putJ(env, "settings", s);
        await putJ(env, "tx", txs);
        await say(`🏷 Etiqueta nueva <b>${esc(tagObj.id)}</b> creada.
${em(tagObj.id)} <b>${t.amount >= 0 ? "+" : "−"}${money(Math.abs(t.amount))}</b> ${esc(who(t))} → <b>${esc(tagObj.id)}</b> ✅`);
      await closeAsks(env, s, t, byWho);
        if (t.amount < 0 && !isGroupTag(tagObj) && !tagObj.group) { try { await askGroup(s, m.chat.id, s.tags.indexOf(tagObj)); } catch (e) {} }
      } else {
        const cname = name[0].toUpperCase() + name.slice(1);
        if (!s.clients.some((c) => c.toLowerCase() === cname.toLowerCase())) s.clients.push(cname);
        const real = s.clients.find((c) => c.toLowerCase() === cname.toLowerCase());
        applyTag(s, txs, t, "Ingresos", real);
        await putJ(env, "settings", s);
        await putJ(env, "tx", txs);
        await say(`💰 <b>+${money(Math.abs(t.amount))}</b> → <b>${esc(real)}</b> ✅ (cliente nuevo guardado)`);
      await closeAsks(env, s, t, byWho);
      }
      return new Response("ok");
    }
    const ord = t && B.orders && t.amount > 0 ? findOrder(text, orders) : null;
    if (ord) {
      linkOrder(t, ord);
      await putJ(env, "tx", txs);
      await say(orderDone(t, ord));
      await closeAsks(env, s, t, byWho);
      return new Response("ok");
    }
    if (t && t.source === "square") {
      await say("No encontré esa orden. Escríbeme el número completo, por ejemplo <b>0236</b> o <b>HOU-0027</b>.");
      return new Response("ok");
    }
    if (t) {
      // Dividir: "<monto> <etiqueta> <monto> <etiqueta>" -> una parte por etiqueta
      const pieces = [...text.matchAll(/\$?\s*(\d+(?:[.,]\d{1,2})?)\s+([^\d$]+)/g)].map((x) => ({ amount: Number(x[1].replace(",", ".")), words: x[2].trim().toLowerCase() }));
      if (pieces.length >= 2 && Math.abs(pieces.reduce((a, p) => a + p.amount, 0) - Math.abs(t.amount)) < 0.02) {
        const sorted = s.tags.slice().sort((a, b) => b.id.length - a.id.length);
        const before = new Set(s.tags.map((x) => x.id));
        const sp = pieces.map((p) => {
          const GENERIC = /^(salario|salarios|bono|bonos|pago|cuota|cuotas|herramienta|herramientas)$/;
          const tagObj = sorted.find((x) => p.words.includes(x.id.toLowerCase()))
            || sorted.find((x) => x.id.toLowerCase().split(" ").filter((w) => w.length > 3 && !GENERIC.test(w)).some((w) => p.words.split(/\s+/).includes(w)) && !p.words.split(/\s+/).some((w) => w.length > 3 && !GENERIC.test(w) && !x.id.toLowerCase().includes(w)))
            || ensureTag(s, p.words);
          return { tag: tagObj.id, amount: r2(p.amount) };
        });
        t.splits = sp; t.tag = sp[0].tag; t.manualTag = true; t.note = text; delete t.auto; delete t.asked;
        await putJ(env, "tx", txs);
        await putJ(env, "settings", s);
        await say(`✂️ Dividido: <b>${esc(who(t))}</b> ${money(Math.abs(t.amount))}\n` + sp.map((p) => `${em(p.tag)} ${esc(p.tag)}: <b>${money(p.amount)}</b>`).join("\n"));
      await closeAsks(env, s, t, byWho);
        if (t.amount < 0) for (const x of s.tags) if (!before.has(x.id) && !isGroupTag(x) && !x.group) { try { await askGroup(s, m.chat.id, s.tags.indexOf(x)); } catch (e) {} }
        return new Response("ok");
      }
      t.note = text;
      const low = text.toLowerCase();
      const byName = s.tags.slice().sort((a, b) => b.id.length - a.id.length).find((x) => low.includes(x.id.toLowerCase()));
      const tag = byName || s.tags.find((x) => (WORDS[x.id] || []).some((w) => low.includes(w)));
      const client = s.clients.find((c) => low.includes(c.toLowerCase().split(" ")[0]));
      let learned = null;
      if (client && t.amount >= 0) learned = applyTag(s, txs, t, "Ingresos", client);
      else if (tag) learned = applyTag(s, txs, t, tag.id);
      await putJ(env, "tx", txs);
      if (learned) await putJ(env, "settings", s);
      if (tag || client) {
        await say(`📝 Anotado: <b>${esc(who(t))}</b> ${money(Math.abs(t.amount))} → <b>${esc(client || tag.id)}</b>\n<i>"${esc(text)}"</i>${learned ? "\n🧠 Desde ahora lo etiqueto solo." : ""}`);
      await closeAsks(env, s, t, byWho);
      } else {
        await say(`📝 Guardé la nota: <i>"${esc(text)}"</i>\n¿En qué etiqueta lo pongo?`, { reply_markup: tagKeyboard(s, t, false, txs, orders) });
      }
      return new Response("ok");
    }
  }

  if (await cashMessage(env, s, txs, orders, text, say, (mm, id) => rememberAsk(env, mm, id, m.chat.id))) return new Response("ok");
  const cmd = text.split(/\s+/)[0].toLowerCase().replace(/@.*/, "");
  if (cmd === "/semana" || cmd === "/mes") {
    const d = today();
    const from = cmd === "/mes" ? d.slice(0, 8) + "01" : addDays(d, -((dow(d) - B.weekStart + 7) % 7));
    const r = summarize(txs, s.tags, from, d);
    const lines = groupLines(r, 8);
    const cl = r.byClient.map((c) => `💰 ${esc(c.client)}: <b>${money(c.total)}</b>`).join("\n");
    await say(`📊 <b>${cmd === "/mes" ? "Este mes" : "Esta semana"}</b> (desde ${from})\n\n🟢 Entró: <b>${money(r.income)}</b>\n🔴 Salió: <b>${money(r.expenses)}</b>\n${r.net >= 0 ? "✨" : "⚠️"} Ganancia: <b>${money(r.net)}</b>\n\n${cl}\n\n${lines || "Sin gastos todavía."}`);
    return new Response("ok");
  }
  if (cmd === "/porcobrar" && B.orders) {
    const list = orders.filter((o) => o.due > 0 && !orderOff(o)).sort((a, b) => ((a.delivery || a.date) < (b.delivery || b.date) ? -1 : 1));
    if (!list.length) { await say(orders.length ? "✅ Nadie debe nada según las hojas." : "Todavía no me han llegado las hojas de órdenes."); return new Response("ok"); }
    await say(`💵 <b>Por cobrar: ${money(list.reduce((a, o) => a + o.due, 0))}</b> en ${list.length} órdenes\n\n` + list.slice(0, 30).map((o) => `${esc(o.num)} · ${esc(cap(o.client) || o.city)}: <b>${money(o.due)}</b>${o.delivery ? ` <i>(entrega ${o.delivery.slice(8)}/${o.delivery.slice(5, 7)})</i>` : ""}`).join("\n") + (list.length > 30 ? `\n… y ${list.length - 30} más en el panel.` : ""));
    return new Response("ok");
  }
  if (cmd === "/saldo") {
    const store = await getJ(env, "plaid", { items: [] });
    const accs = store.items.flatMap((i) => i.accounts || []);
    if (!accs.length) { await say("Todavía no hay banco conectado." + (B.cash ? cashLine(s, txs) : "")); return new Response("ok"); }
    await say(accs.map((a) => `🏦 ${esc(a.name)} ••${esc(a.mask || "")}: <b>${money(a.available ?? a.current)}</b> disponible${a.available != null && a.current != null && a.available !== a.current ? ` <i>(${money(a.current)} sin descontar lo pendiente)</i>` : ""}`).join("\n") + (B.cash ? cashLine(s, txs) : ""));
    return new Response("ok");
  }
  if (cmd === "/pendientes") {
    const pend = txs.filter((t) => (!CUT || t.date >= CUT) && (t.asked || (!t.manualTag && t.auto !== "regla" && t.source !== "manual"))).slice(0, 8);
    if (!pend.length) { await say("✅ No hay nada pendiente. Todo está etiquetado."); return new Response("ok"); }
    await say(`❓ Tengo <b>${pend.length}</b> sin explicar. Te los mando:`);
    for (const t of pend) {
      const mm = await say(`❓ <b>${t.amount >= 0 ? "+" : "−"}${money(Math.abs(t.amount))}</b> ${esc(who(t))} · ${t.date}`, { reply_markup: askKeyboard(s, t, txs, orders) });
      await rememberAsk(env, mm, t.id, m.chat.id);
    }
    return new Response("ok");
  }
  if (cmd === "/gasto" || cmd === "/ingreso") {
    const parts = text.split(/\s+/).slice(1);
    const amount = Number((parts.shift() || "").replace(/[$,]/g, ""));
    if (!amount) { await say(`Escríbelo así: <code>${cmd} 25 comida almuerzo</code>`); return new Response("ok"); }
    const rest = parts.join(" ");
    const low = rest.toLowerCase();
    const t = { id: "m_" + b64url(rnd(9)), date: today(), amount: r2(cmd === "/gasto" ? -amount : amount), name: rest || (cmd === "/gasto" ? "Gasto" : "Ingreso"), merchant: "", source: "manual", manualTag: true };
    if (B.cash && CASH_WORD.test(low)) { t.cash = true; t.cashAt = new Date().toISOString(); }
    if (cmd === "/ingreso") {
      t.tag = "Ingresos";
      t.client = s.clients.find((c) => low.includes(c.toLowerCase().split(" ")[0])) || undefined;
    } else {
      const byName = s.tags.slice().sort((a, b) => b.id.length - a.id.length).find((x) => low.includes(x.id.toLowerCase()));
      const tag = byName || s.tags.find((x) => (WORDS[x.id] || []).some((w) => low.includes(w)));
      if (tag) t.tag = tag.id;
      else { autoTag(t, s); t.manualTag = true; }
    }
    txs.unshift(t);
    await putJ(env, "tx", txs);
    await say(`${em(t.tag)} Anotado: <b>${t.amount >= 0 ? "+" : "−"}${money(amount)}</b> ${esc(t.name)} → <b>${esc(t.client || t.tag)}</b>${t.cash ? cashLine(s, txs) : ""}`, {
      reply_markup: { inline_keyboard: [[{ text: "✏️ Cambiar etiqueta", callback_data: `e|0|${t.id}` }]] },
    });
    return new Response("ok");
  }
  await say(`Comandos: /semana /mes /saldo /pendientes${B.orders ? " /porcobrar" : ""}${B.cash ? " /efectivo" : ""} /gasto /ingreso\nPara explicar un gasto, respóndele al mensaje donde te pregunté.`);
  return new Response("ok");
}

// Palabras que apuntan a cada etiqueta cuando el dueño responde con texto libre
const WORDS = {
  Comida: ["comida", "almuerzo", "cena", "desayuno", "restaurante", "mercado"],
  Salarios: ["salario", "sueldo", "pago a", "nómina", "nomina"],
  Bonos: ["bono"],
  Herramientas: ["herramienta", "app", "suscripción", "suscripcion", "software", "ia "],
  Publicidad: ["anuncio", "publicidad", "ads", "pauta"],
  Carro: ["carro", "gasolina", "gas", "peaje", "parqueadero", "uber"],
  Cuotas: ["cuota", "préstamo", "prestamo"],
  Equipos: ["computador", "celular", "laptop", "monitor"],
  Compras: ["ropa", "compra", "regalo", "tienda"],
  Servicios: ["internet", "luz", "agua", "teléfono", "telefono", "renta"],
  "Impuestos y banco": ["impuesto", "banco", "comisión", "comision", "fee"],
  "Delivery y gasolina": ["gasolina", "delivery", "driver", "envío", "envio", "uber"],
  "Materiales y extras": ["material", "cinta", "mariposa", "papel", "globo", "peluche", "chocolate", "búcaro", "bucaro"],
  Renta: ["renta", "alquiler"],
  Reembolsos: ["reembolso", "refund", "devolución", "devolucion"],
  Diezmo: ["diezmo"],
  Transferencia: ["transferencia", "pasé a", "pase a", "mi cuenta"],
  Ahorro: ["ahorro", "ahorros"],
};

// ---------------------------------------------------------------- efectivo
// La caja empieza con lo que contaron (s.cash: base, date, at). Desde ahí suma y resta lo anotado en efectivo (t.cash)
// y lo que pasa entre el banco y la caja (movimientos del banco con la etiqueta Efectivo).
function cashNow(s, txs) {
  if (!B.cash || !s.cash) return null;
  let v = s.cash.base;
  for (const t of txs) {
    if (t.cash) { if (t.cashAt > s.cash.at && t.date >= s.cash.date) v += t.amount; } // lo anterior ya estaba en lo contado
    else if (t.date > s.cash.date) for (const x of parts(t)) if (x.tag === "Efectivo") v -= x.amount;
  }
  return r2(v);
}
const setCash = (s, base) => { s.cash = { base: r2(base), date: today(), at: new Date().toISOString() }; };
const newCash = (amount, name) => ({ id: "m_" + b64url(rnd(9)), date: today(), amount: r2(amount), name, merchant: "", source: "manual", manualTag: true, cash: true, cashAt: new Date().toISOString() });
const cashLine = (s, txs) => { const v = cashNow(s, txs); return v == null ? "\n<i>Todavía no sé cuánto efectivo hay. Cuéntenlo y escríbanme, por ejemplo: hay 800 en efectivo</i>" : `\n💵 Efectivo: <b>${money(v)}</b>`; };
const CASH_WORD = /\b(efectivo|cash(?! ?app))\b/;
const CASH_HELP = "Escríbeme así:\n<code>pagué 600 en efectivo renta</code>\n<code>entraron 170 en efectivo orden 289</code>\n<code>hay 800 en efectivo</code> (cuando lo cuenten)";
// "1,500" y "1.500" son mil quinientos; "12.50" son doce con cincuenta
const toNum = (x) => Number(/^\d{1,3}([.,]\d{3})+$/.test(x) ? x.replace(/[.,]/g, "") : /^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(x) ? x.replace(/,/g, "") : x.replace(",", "."));
function readCash(text, s, orders) {
  let low = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const res = {};
  const om = low.match(/\b(orden|abba|hou)\s*(?:numero|no\.?)?\s*[#-]?\s*0*(\d{1,5})\b/);
  if (om) {
    low = low.replace(om[0], " ");
    res.orderText = om[2];
    res.order = findOrder((om[1] === "hou" || /\bhouston\b/.test(low) ? "HOU-" : "ABBA-") + om[2], orders);
  }
  const N = "\\$?\\s*(\\d+(?:[.,]\\d+)*)";
  const nums = [...low.matchAll(new RegExp(N, "g"))].map((x) => toNum(x[1]));
  const near = [...low.matchAll(new RegExp(N + "\\s*(?:dolares|usd|dls)?\\s*(?:en|de|in)?\\s*(?:efectivo|cash(?! ?app))", "g"))].map((x) => toNum(x[1]));
  res.amount = nums.length === 1 ? nums[0] : near.length === 1 ? near[0] : null;
  res.many = nums.length > 1 && res.amount == null;
  res.none = !nums.length;
  const byName = s.tags.filter((x) => x.kind !== "in" && x.kind !== "skip").sort((a, b) => b.id.length - a.id.length).find((x) => low.includes(x.id.toLowerCase()));
  const plain = (w) => w.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  res.tag = byName || s.tags.find((x) => x.kind !== "in" && x.kind !== "skip" && (WORDS[x.id] || []).some((w) => new RegExp("\\b" + plain(w).trim()).test(low)));
  res.city = (B.cities || []).find((c) => low.includes(c.toLowerCase()));
  const bank = /\b(saqu|saca|retir|cajero|deposit|consign|banco)/.test(low);
  const count = /\b(hay|tenemos|tengo|queda\w*|contamos|conte)\b/.test(low);
  const out = /\b(gast\w*|pague|pagamos|salio|salieron|compr\w+)\b/.test(low);
  const inn = /\b(entr[aoe]\w*|recib\w*|cobr\w*|pagaron|vend\w*|ventas?|dieron)\b/.test(low);
  const pago = /\bpago\b/.test(low); // "pagó" un cliente o "pago" de renta
  const kinds = [bank && "bank", count && "count", out && "out", inn && "in"].filter(Boolean);
  if (!kinds.length && pago) kinds.push(res.tag && !om ? "out" : "in");
  res.kind = kinds.length === 1 ? kinds[0] : null;
  return res;
}
// Devuelve true si el mensaje era sobre el efectivo
async function cashMessage(env, s, txs, orders, text, say, remember) {
  if (!B.cash) return false;
  const cmd = text.split(/\s+/)[0].toLowerCase().replace(/@.*/, "");
  const isCmd = cmd === "/efectivo";
  if (!isCmd && (text.startsWith("/") || !CASH_WORD.test(text.toLowerCase()))) return false;
  const body = isCmd ? text.replace(/^\S+\s*/, "") : text;
  if (isCmd && /^\$?\s*\d+(?:[.,]\d+)*$/.test(body)) return cashCount(env, s, txs, toNum(body.replace(/[$\s]/g, "")), say);
  const c = readCash(body, s, orders);
  if (c.none) {
    const last = txs.filter((t) => t.cash).slice(0, 6).map((t) => `${t.date.slice(8)}/${t.date.slice(5, 7)} <b>${t.amount >= 0 ? "+" : "−"}${money(Math.abs(t.amount))}</b> ${esc(t.name)}`).join("\n");
    await say(`💵 <b>Efectivo</b>${cashLine(s, txs)}${last ? "\n\n" + last : ""}\n\n${CASH_HELP}`);
    return true;
  }
  if (c.kind === "bank") {
    await say("🏦 Eso no hace falta anotarlo. Cuando el banco lo reporte, márcalo como <b>Efectivo</b> y la caja se ajusta sola. Si lo hicieron hoy después de contar, vuelvan a contar la caja.");
    return true;
  }
  if (!c.kind || !c.amount || c.many) {
    await say(`🤔 No entendí bien y no anoté nada. ${CASH_HELP}`);
    return true;
  }
  if (c.kind === "count") return cashCount(env, s, txs, c.amount, say);
  if (c.orderText && !c.order) { await say(`No encontré la orden <b>${esc(c.orderText)}</b> y no anoté nada. Revisa el número.`); return true; }
  const t = newCash(c.kind === "out" ? -c.amount : c.amount, "");
  t.note = body.slice(0, 200);
  if (c.kind === "in") {
    t.tag = "Ingresos"; t.name = "Venta en efectivo";
    if (c.order) linkOrder(t, c.order);
    else if (c.city) t.client = c.city;
    else { delete t.manualTag; t.asked = true; }
  } else if (c.tag) { t.tag = c.tag.id; t.name = `${c.tag.id} en efectivo`; }
  else { t.tag = "Otros"; t.name = "Gasto en efectivo"; delete t.manualTag; t.asked = true; }
  txs.unshift(t);
  await putJ(env, "tx", txs);
  const del = { text: "🗑 Borrar", callback_data: `X|0|${t.id}` };
  const kb = t.asked ? askKeyboard(s, t, txs, orders).inline_keyboard.concat([[del]]) : [[{ text: "✏️ Cambiar", callback_data: `e|0|${t.id}` }, del]];
  const where = t.asked ? (t.amount > 0 ? `\n\n¿${B.cities.join(" o ")}?` : "\n\n¿De qué fue?") : ` → <b>${esc(t.order || t.client || t.tag)}</b> ✅`;
  const m = await say(`💵 <b>${t.amount >= 0 ? "+" : "−"}${money(Math.abs(t.amount))}</b> ${esc(t.name)}${where}${cashLine(s, txs)}`, { reply_markup: { inline_keyboard: kb } });
  if (t.asked) await remember(m, t.id);
  return true;
}
async function cashCount(env, s, txs, n, say) {
  const had = cashNow(s, txs);
  setCash(s, n);
  await putJ(env, "settings", s);
  const dif = had == null ? 0 : r2(n - had);
  await say(`💵 Listo, hay <b>${money(n)}</b> en efectivo.${dif ? `\nSegún lo anotado tenía que haber ${money(had)}: ${dif > 0 ? "sobran" : "faltan"} <b>${money(Math.abs(dif))}</b>.` : ""}`);
  return true;
}

// ---------------------------------------------------------------- reportes
function counts(t, tags) {
  const tg = tags.find((x) => x.id === t.tag);
  return !(tg && tg.kind === "skip");
}

let CUT = ""; // fecha del corte; lo anterior ya está cerrado
// Un movimiento dividido entre varias etiquetas cuenta como varias partes.
const parts = (t) => (Array.isArray(t.splits) && t.splits.length ? t.splits.map((p) => Object.assign({}, t, { tag: p.tag, amount: t.amount < 0 ? -Math.abs(p.amount) : Math.abs(p.amount), splits: undefined })) : [t]);
function summarize(txs, tags, from, to) {
  if (CUT && from < CUT) from = CUT;
  const inRange = txs.filter((t) => t.date >= from && t.date <= to).flatMap(parts).filter((t) => counts(t, tags));
  let inc = 0, out = 0;
  const byTag = {}, byClient = {};
  let orders = 0, sales = 0;
  for (const t of inRange) {
    if (t.amount >= 0) {
      inc += t.amount;
      const c = t.client || "Otros ingresos";
      byClient[c] = byClient[c] || { total: 0, orders: 0, sales: 0, n: 0 };
      byClient[c].total += t.amount;
      byClient[c].n++;
      byClient[c].orders += Number(t.orders) || 0;
      byClient[c].sales += Number(t.sales) || 0;
      orders += Number(t.orders) || 0;
      sales += Number(t.sales) || 0;
    } else {
      out += -t.amount;
      const k = t.tag || "Otros";
      byTag[k] = byTag[k] || { total: 0, n: 0, items: [] };
      byTag[k].total += -t.amount;
      byTag[k].n++;
      byTag[k].items.push({ name: t.merchant || t.name, amount: -t.amount, date: t.date });
    }
  }
  const tagsArr = Object.entries(byTag)
    .map(([tag, v]) => ({ tag, total: r2(v.total), n: v.n, pct: out ? Math.round((v.total / out) * 1000) / 10 : 0, items: v.items.sort((a, b) => b.amount - a.amount).slice(0, 6) }))
    .sort((a, b) => b.total - a.total);
  const byGroup = {};
  for (const x of tagsArr) {
    const g = groupOf(tags, x.tag);
    byGroup[g] = byGroup[g] || { group: g, total: 0, n: 0, tags: [] };
    byGroup[g].total += x.total; byGroup[g].n += x.n;
    byGroup[g].tags.push({ tag: x.tag, total: x.total });
  }
  const groupsArr = Object.values(byGroup).map((g) => Object.assign(g, { total: r2(g.total), pct: out ? Math.round((g.total / out) * 1000) / 10 : 0 })).sort((a, b) => b.total - a.total);
  const clientsArr = Object.entries(byClient).map(([client, v]) => ({ client, total: r2(v.total), n: v.n, orders: v.orders, sales: r2(v.sales) })).sort((a, b) => b.total - a.total);
  const top = inRange.filter((t) => t.amount < 0).sort((a, b) => a.amount - b.amount).slice(0, 5).map((t) => ({ name: t.merchant || t.name, amount: -t.amount, date: t.date, tag: t.tag }));
  return { from, to, income: r2(inc), expenses: r2(out), net: r2(inc - out), n: inRange.length, byTag: tagsArr, byGroup: groupsArr, byClient: clientsArr, top, orders, sales: r2(sales) };
}

const money = (n) => (n < 0 ? "−" : "") + "$" + Math.abs(Number(n || 0)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function pctChange(a, b) {
  if (!b) return null;
  return Math.round(((a - b) / b) * 100);
}

function narrate(cur, prev, kind) {
  const lab = kind === "month" ? "este mes" : "esta semana";
  const labPrev = kind === "month" ? "el mes pasado" : "la semana pasada";
  const lines = [];
  const clientes = cur.byClient.map((c) => `${c.client} ${money(c.total)}`).join(", ");
  lines.push(`Entraron ${money(cur.income)}${clientes ? " (" + clientes + ")" : ""}.`);
  lines.push(`Salieron ${money(cur.expenses)} en ${cur.byTag.reduce((a, t) => a + t.n, 0)} gastos.`);
  const G = (r) => r.byGroup || (r.byTag || []).map((t) => ({ group: t.tag, total: t.total, pct: t.pct }));
  if (G(cur)[0]) {
    const t = G(cur)[0];
    lines.push(`Lo que más pesó fue ${t.group}: ${money(t.total)} (${t.pct}% de los gastos).`);
  }
  const gan = cur.net >= 0 ? `Quedó una ganancia de ${money(cur.net)}` : `Se gastó ${money(-cur.net)} más de lo que entró`;
  const ch = pctChange(cur.net, prev.net);
  lines.push(gan + (ch != null && prev.net > 0 ? `, ${ch >= 0 ? "+" : ""}${ch}% frente a ${labPrev}.` : "."));
  // etiquetas que subieron mucho
  const up = [];
  for (const t of G(cur)) {
    const p = G(prev).find((x) => x.group === t.group);
    if (p && t.total > p.total * 1.3 && t.total - p.total > 50) up.push(`${t.group} subió de ${money(p.total)} a ${money(t.total)}`);
    if (!p && t.total > 100) up.push(`${t.group} es nuevo ${lab}: ${money(t.total)}`);
  }
  if (up.length) lines.push("Ojo: " + up.slice(0, 3).join("; ") + ".");
  if (cur.orders) lines.push(`Los clientes reportaron ${cur.orders} órdenes por ${money(cur.sales)} en ventas.`);
  return lines.join(" ");
}

async function buildReport(env, kind, refDate) {
  const s = await settings(env);
  const txs = await getJ(env, "tx", []);
  let from, to, pFrom, pTo, title;
  if (kind === "month") {
    // mes completo anterior a refDate (refDate = día 1 del mes nuevo) o el mes de refDate si se pide a mano
    const d = refDate || today();
    const [y, m] = d.split("-").map(Number);
    from = `${y}-${String(m).padStart(2, "0")}-01`;
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
    to = addDays(next, -1);
    const pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y;
    pFrom = `${py}-${String(pm).padStart(2, "0")}-01`;
    pTo = addDays(from, -1);
    const meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
    title = `Cierre de ${meses[m - 1]} ${y}`;
  } else {
    // la semana que contiene refDate (Lion: lunes a domingo; ABBA: domingo a sábado)
    const d = refDate || today();
    from = addDays(d, -((dow(d) - B.weekStart + 7) % 7));
    to = addDays(from, 6);
    pTo = addDays(from, -1);
    pFrom = addDays(pTo, -6);
    title = `Semana del ${from.slice(8)}/${from.slice(5, 7)} al ${to.slice(8)}/${to.slice(5, 7)}`;
  }
  let rows = txs;
  if (s.zero && to < s.zero.date) {
    // el periodo terminó antes de empezar en cero: se lee también del archivo (lo que cruza el cero solo cuenta lo nuevo)
    const arch = await getOld(env);
    if (arch) { const have = new Set(txs.flatMap(allIds)); rows = txs.concat(arch.rows.filter((t) => !t.gone && !allIds(t).some((k) => have.has(k)))); }
    if (s.zero.cutoff && s.zero.cutoff.date) CUT = s.zero.cutoff.date;
  }
  const cur = summarize(rows, s.tags, from, to);
  const prev = summarize(rows, s.tags, pFrom, pTo);
  const plaidStore = await getJ(env, "plaid", { items: [] });
  const balance = plaidStore.items.flatMap((i) => i.accounts || []).reduce((a, x) => a + (x.available ?? x.current ?? 0), 0);
  const rep = {
    id: kind + "_" + from,
    kind, title, from, to,
    created: new Date().toISOString(),
    cur, prev: { income: prev.income, expenses: prev.expenses, net: prev.net, byTag: prev.byTag.map((t) => ({ tag: t.tag, total: t.total })), byGroup: prev.byGroup.map((g) => ({ group: g.group, total: g.total })) },
    balance: plaidStore.items.length ? r2(balance) : null,
    text: narrate(cur, prev, kind),
  };
  const cash = cashNow(s, txs);
  if (cash != null) rep.cash = cash;
  if (B.orders) {
    const orders = await getJ(env, "orders", []);
    if (orders.length) {
      rep.orders = orderStats(orders, from, to);
      rep.text += " Órdenes nuevas: " + (rep.orders.cities.filter((c) => c.n).map((c) => `${c.city} ${c.n} por ${money(c.sales)}`).join(", ") || "ninguna") + `. Por cobrar hoy: ${money(rep.orders.due)} en ${rep.orders.dueN} órdenes.`;
    }
  }
  let reps = await getJ(env, "reports", []);
  reps = [rep].concat(reps.filter((r) => r.id !== rep.id)).slice(0, 120);
  await putJ(env, "reports", reps);
  await sendEmail(env, s, rep);
  await markReportSent(env, rep.id, await tgReport(s, rep));
  return rep;
}
// Se anota si el reporte llegó a Telegram; si no, el cron lo reintenta (hasta 3 veces, el mismo día)
async function markReportSent(env, id, ok) {
  try {
    const reps = await getJ(env, "reports", []);
    const r = reps.find((x) => x.id === id);
    if (!r) return;
    if (ok) { r.sentAt = new Date().toISOString(); delete r.sendError; }
    else r.sendTries = (r.sendTries || 0) + 1;
    await putJ(env, "reports", reps);
  } catch (e) {}
}
async function retryReports(env) {
  const reps = await getJ(env, "reports", []);
  const r = reps.find((x) => !x.sentAt && (x.sendTries || 0) > 0 && x.sendTries < 4 && Date.now() - Date.parse(x.created) < 24 * 3600e3);
  if (!r) return;
  const s = await settings(env);
  await markReportSent(env, r.id, await tgReport(s, r));
}

// "Herramientas $300 (40%)" y debajo cada etiqueta del grupo
function groupLines(r, max, bars) {
  const gs = r.byGroup || (r.byTag || []).map((t) => ({ group: t.tag, total: t.total, pct: t.pct, tags: [{ tag: t.tag, total: t.total }] }));
  return gs.slice(0, max).map((g) => {
    const sub = g.tags.length > 1 || (g.tags[0] && g.tags[0].tag !== g.group) ? "\n    " + g.tags.slice(0, 6).map((x) => `${esc(x.tag)} ${money(x.total)}`).join(" · ") : "";
    return `${em(g.group)} <b>${esc(g.group)}</b> ${money(g.total)}${bars ? `\n<code>${bars(g.pct)}</code> ${g.pct}%` : ` <i>(${g.pct}%)</i>`}${sub}`;
  }).join("\n");
}
async function tgReport(s, rep) {
  if (!s.telegram || !s.telegram.chat_id) return;
  const bars = (pct) => "▰".repeat(Math.max(1, Math.round(pct / 10))) + "▱".repeat(Math.max(0, 10 - Math.round(pct / 10)));
  const tags = groupLines(rep.cur, 10, bars);
  const cl = rep.cur.byClient.map((c) => `💰 ${esc(c.client)}: <b>${money(c.total)}</b>`).join("\n");
  const head = rep.kind === "month" ? "🗓 <b>CIERRE DEL MES</b>" : `📈 <b>${B.reportTitle}</b>`;
  const html = `${head}\n<b>${esc(rep.title)}</b>\n\n🟢 Entró <b>${money(rep.cur.income)}</b>\n🔴 Salió <b>${money(rep.cur.expenses)}</b>\n${rep.cur.net >= 0 ? "✨" : "⚠️"} Ganancia <b>${money(rep.cur.net)}</b>${rep.balance != null ? `\n🏦 Saldo <b>${money(rep.balance)}</b>` : ""}${rep.cash != null ? `\n💵 Efectivo <b>${money(rep.cash)}</b>` : ""}\n\n${cl}\n\n<b>En qué se fue la plata</b>\n${tags || "Sin gastos."}\n\n${B.emoji} ${esc(rep.text)}`;
  try {
    await tg(s, "sendMessage", { _all: true, chat_id: s.telegram.chat_id, parse_mode: "HTML", text: html.slice(0, 4000), reply_markup: { inline_keyboard: [[{ text: "Abrir el panel", url: B.panel }]] } });
    return true;
  } catch (e) { return false; }
}

async function sendEmail(env, s, rep) {
  if (!s.resendKey || !s.email) return;
  const rows = (rep.cur.byGroup || rep.cur.byTag.map((t) => ({ group: t.tag, total: t.total, pct: t.pct, tags: [] }))).map((t) => `<tr><td style="padding:6px 10px"><b>${esc(t.group)}</b>${t.tags.length > 1 || (t.tags[0] && t.tags[0].tag !== t.group) ? `<br><span style="color:#888;font-size:12px">${t.tags.map((x) => `${esc(x.tag)} ${money(x.total)}`).join(" · ")}</span>` : ""}</td><td style="padding:6px 10px;text-align:right">${money(t.total)}</td><td style="padding:6px 10px;text-align:right;color:#888">${t.pct}%</td></tr>`).join("");
  const html = `<div style="font-family:Helvetica,Arial,sans-serif;background:#0b0b10;color:#f3ede2;padding:28px;border-radius:14px">
    <div style="color:#D6B25E;letter-spacing:.2em;font-size:11px;text-transform:uppercase">${B.app}</div>
    <h2 style="margin:6px 0 16px">${rep.title}</h2>
    <p style="font-size:15px;line-height:1.6">${rep.text}</p>
    <p><b style="color:#34E3A0">Entró ${money(rep.cur.income)}</b> · <b style="color:#FF6B8B">Salió ${money(rep.cur.expenses)}</b> · <b>Ganancia ${money(rep.cur.net)}</b></p>
    <table style="border-collapse:collapse;width:100%;background:#15151d;border-radius:10px">${rows}</table>
    <p style="margin-top:18px"><a style="color:#D6B25E" href="${B.panel}">Abrir el panel</a></p></div>`;
  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: "Bearer " + s.resendKey, "content-type": "application/json" },
      body: JSON.stringify({ from: s.emailFrom || `${B.app} <onboarding@resend.dev>`, to: [s.email], subject: B.short + " · " + rep.title, html }),
    });
  } catch (e) {}
}

// ---------------------------------------------------------------- rutas
async function handle(req, env) {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, "").replace(/^\/api/, "") || "/";
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};

  if (p === "/" || p === "/status") {
    const auth = await getJ(env, "auth", null);
    return json(req, { ok: true, version: VERSION, needsSetup: !auth, brand: B.short });
  }

  if (p === "/tg" && req.method === "POST") return tgWebhook(req, env, body);

  if (p.startsWith("/plaid-hook/") && req.method === "POST") {
    // Plaid avisa que hay movimientos nuevos: se sincroniza enseguida (la ruta lleva una clave secreta)
    const s = await settings(env);
    if (!s.hookKey || !same(p.slice(12), s.hookKey)) return new Response("no", { status: 403 });
    const h = body;
    if (h && h.webhook_code === "SYNC_UPDATES_AVAILABLE") {
      try { await syncAll(env); } catch (e) {}
    }
    return json(req, { ok: true });
  }

  if (p.startsWith("/ingest/") && req.method === "POST") {
    const s = await settings(env);
    if (!s.ingestKey || !same(p.slice(8), s.ingestKey)) return new Response("no", { status: 403 });
    const r = await ingestEmails(env, Array.isArray(body.items) ? body.items : []);
    if (r.busy) return new Response("ocupado, reintenta", { status: 503 });
    return json(req, r);
  }

  if (B.orders && p.startsWith("/orders/") && req.method === "POST") {
    const s = await settings(env);
    if (!s.ingestKey || !same(p.slice(8), s.ingestKey)) return new Response("no", { status: 403 });
    const list = cleanOrders(body.orders);
    // si una hoja falla o llega vacía, se conserva lo que ya había
    if (!list.length) return fail(req, 400, "empty", "No llegaron órdenes");
    const old = await getJ(env, "orders", []);
    const has = (c) => list.some((o) => o.city === c);
    const all = list.concat(old.filter((o) => !has(o.city)));
    if (JSON.stringify(all) !== JSON.stringify(old)) await putJ(env, "orders", all);
    s.lastOrders = new Date().toISOString();
    await putJ(env, "settings", s);
    return json(req, { ok: true, n: all.length });
  }

  if (p === "/setup" && req.method === "POST") {
    if (await getJ(env, "auth", null)) return fail(req, 409, "exists", "Ya hay una contraseña");
    if (!body.password || body.password.length < 8) return fail(req, 400, "weak", "La contraseña necesita al menos 8 caracteres");
    const salt = rnd();
    const auth = { salt: b64(salt), hash: await pbkdf2(body.password, salt), key: b64(rnd(32)) };
    await putJ(env, "auth", auth);
    return json(req, { token: await makeToken(auth) });
  }

  if (p === "/login" && req.method === "POST") {
    const auth = await getJ(env, "auth", null);
    if (!auth) return fail(req, 409, "setup", "Primero crea la contraseña");
    // Candado contra quien intente adivinar la contraseña:
    // 5 intentos malos desde una conexión = 15 min bloqueada; 20 en total en una hora = todo bloqueado 1 hora.
    const ip = req.headers.get("cf-connecting-ip") || "?";
    const now = Date.now();
    const lock = await getJ(env, "lock", { ips: {}, all: [] });
    lock.all = (lock.all || []).filter((t) => now - t < 3600e3);
    const mine = ((lock.ips || {})[ip] || []).filter((t) => now - t < 900e3);
    if (lock.all.length >= 20 || mine.length >= 5) {
      return fail(req, 429, "locked", "Demasiados intentos. Espera un rato y vuelve a probar.");
    }
    const salt = Uint8Array.from(atob(auth.salt), (c) => c.charCodeAt(0));
    if (!same(await pbkdf2(String(body.password || "").slice(0, 200), salt), auth.hash)) {
      mine.push(now); lock.all.push(now);
      lock.ips = Object.fromEntries(Object.entries(lock.ips || {}).map(([k, v]) => [k, v.filter((t) => now - t < 900e3)]).filter(([, v]) => v.length));
      lock.ips[ip] = mine;
      await putJ(env, "lock", lock);
      if (lock.all.length === 5 || lock.all.length === 20) {
        const s = await settings(env);
        if (s.telegram && s.telegram.chat_id) {
          try { await tg(s, "sendMessage", { _all: true, chat_id: s.telegram.chat_id, text: `🚨 Alguien puso mal la contraseña del panel ${lock.all.length} veces en la última hora.${lock.all.length >= 20 ? " Lo bloqueé por 1 hora." : ""} Si no fuiste tú, cambia la contraseña.` }); } catch (e) {}
        }
      }
      await new Promise((r) => setTimeout(r, 800));
      return fail(req, 401, "bad_password", "Contraseña incorrecta");
    }
    if (mine.length) { delete lock.ips[ip]; await putJ(env, "lock", lock); }
    const s = await settings(env);
    if (s.telegram && s.telegram.chat_id) {
      const where = [req.cf && req.cf.city, req.cf && req.cf.country].filter(Boolean).join(", ");
      try { await tg(s, "sendMessage", { _all: true, chat_id: s.telegram.chat_id, text: `🔐 Entraron al panel de cuentas${where ? " desde " + where : ""}. Si no fuiste tú, cambia la contraseña ya (Ajustes).` }); } catch (e) {}
    }
    return json(req, { token: await makeToken(auth) });
  }

  if (!(await checkToken(env, req))) return fail(req, 401, "auth", "Inicia sesión");

  try {
    if (p === "/data" && req.method === "GET") {
      const [s, txs, store, reps, orders] = await Promise.all([settings(env), getJ(env, "tx", []), getJ(env, "plaid", { items: [] }), getJ(env, "reports", []), B.orders ? getJ(env, "orders", []) : undefined]);
      return json(req, {
        settings: publicSettings(s),
        tx: txs,
        reports: reps,
        orders,
        bank: {
          lastSync: store.lastSync || null,
          items: store.items.map((i) => ({ item_id: i.item_id, institution: i.institution, accounts: i.accounts || [], error: i.error || null })),
        },
        today: today(),
      });
    }

    if (p === "/settings" && req.method === "POST") {
      const s = await settings(env);
      if (body.cutoff !== undefined) {
        const c = body.cutoff;
        if (!c) delete s.cutoff;
        else if (/^\d{4}-\d{2}-\d{2}$/.test(c.date || "")) s.cutoff = { date: c.date, from: /^\d{4}-\d{2}-\d{2}$/.test(c.from || "") ? c.from : "", profit: r2(Number(c.profit) || 0), base: r2(Number(c.base) || 0), note: String(c.note || "").slice(0, 120) };
        CUT = (s.cutoff && s.cutoff.date) || "";
      }
      if (body.newTag && body.newTag.id) ensureTag(s, body.newTag.id, body.newTag.kind ? { kind: body.newTag.kind } : undefined);
      if (body.plaid) {
        s.plaid = s.plaid || {};
        if (body.plaid.client_id) s.plaid.client_id = String(body.plaid.client_id).trim();
        if (body.plaid.secret) s.plaid.secret = String(body.plaid.secret).trim();
        if (body.plaid.env) s.plaid.env = body.plaid.env === "production" ? "production" : "sandbox";
      }
      if (Array.isArray(body.tags)) s.tags = body.tags.filter((t) => t && t.id).map((t) => ({ id: String(t.id).slice(0, 40), color: t.color || "#7D8597", kind: t.kind || undefined, group: t.group || undefined, isGroup: t.isGroup || undefined }));
      if (Array.isArray(body.rules)) s.rules = body.rules.filter((r) => r && (r.match || r.amount) && r.tag).map((r) => ({ match: r.match ? String(r.match).slice(0, 60) : undefined, amount: r.amount ? Number(r.amount) : undefined, tag: r.tag, client: r.client || undefined, dir: r.dir || undefined }));
      if (Array.isArray(body.clients)) s.clients = body.clients.map(String).filter(Boolean);
      if (body.bankFrom && /^\d{4}-\d{2}-\d{2}$/.test(body.bankFrom)) s.bankFrom = body.bankFrom;
      if (body.email !== undefined) s.email = String(body.email).trim();
      if (body.resendKey) s.resendKey = String(body.resendKey).trim();
      if (body.emailFrom !== undefined) s.emailFrom = String(body.emailFrom).trim();
      await putJ(env, "settings", s);
      return json(req, { settings: publicSettings(s) });
    }

    if (p === "/telegram" && req.method === "POST") {
      const s = await settings(env);
      if (body.unlink) {
        if (s.telegram) { delete s.telegram.chat_id; delete s.telegram.extra; delete s.telegram.invite; s.telegram.code = b64url(rnd(9)); }
        await putJ(env, "settings", s);
        return json(req, { settings: publicSettings(s) });
      }
      if (body.newInvite && s.telegram && s.telegram.chat_id) {
        s.telegram.invite = b64url(rnd(9));
        s.telegram.inviteAt = Date.now();
        await putJ(env, "settings", s);
        return json(req, { settings: publicSettings(s) });
      }
      if (body.removePerson !== undefined && s.telegram) {
        s.telegram.extra = (s.telegram.extra || []).filter((_, i) => i !== Number(body.removePerson));
        await putJ(env, "settings", s);
        return json(req, { settings: publicSettings(s) });
      }
      if (body.test) {
        await tg(s, "sendMessage", { _all: true, chat_id: s.telegram.chat_id, parse_mode: "HTML", text: `${B.emoji} <b>Prueba de ${B.app}.</b> Si ves esto, todo funciona.` });
        return json(req, { ok: true });
      }
      const token = String(body.token || "").trim();
      if (!/^\d+:[\w-]{20,}$/.test(token)) return fail(req, 400, "bad_token", "Ese token no parece de @BotFather");
      const tmp = { telegram: { token } };
      const me = await tg(tmp, "getMe", {});
      const secret = b64url(rnd(18));
      await tg(tmp, "setWebhook", { url: url.origin + "/tg", secret_token: secret, allowed_updates: ["message", "callback_query"] });
      await tg(tmp, "setMyCommands", { commands: [
        { command: "semana", description: "Cómo va la semana" },
        { command: "mes", description: "Cómo va el mes" },
        { command: "saldo", description: "Saldo del banco" },
        { command: "pendientes", description: "Gastos sin explicar" },
        { command: "gasto", description: "Anotar un gasto: /gasto 25 comida" },
        { command: "ingreso", description: "Anotar un pago: /ingreso 500 cliente" },
      ].concat(B.orders ? [{ command: "porcobrar", description: "Órdenes con saldo pendiente" }] : []) });
      s.telegram = { token, bot: me.username, secret, code: b64url(rnd(9)) };
      await putJ(env, "settings", s);
      return json(req, { settings: publicSettings(s) });
    }

    if (p === "/email" && req.method === "POST") {
      const s = await settings(env);
      if (!s.ingestKey || body.rotate) s.ingestKey = b64url(rnd(18));
      if (typeof body.lionMail === "string") { const lm = body.lionMail.trim().toLowerCase(); if (!lm) delete s.lionMail; else { const ok = lm.split(/[,\s]+/).filter((x) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/.test(x)).slice(0, 4); if (ok.length) s.lionMail = ok.join(", "); } }
      // hojas de Google con las órdenes: se guarda solo el id, aquí, nunca en el repo
      if (B.orders && Array.isArray(body.sheets)) s.sheets = body.sheets.map((x) => (String(x).match(/\/d\/([\w-]{20,})/) || String(x).match(/^([\w-]{20,})$/) || [])[1]).filter(Boolean).slice(0, 4);
      if (Array.isArray(body.masks)) s.accountMasks = body.masks.map((m) => String(m).replace(/\D/g, "").slice(-4)).filter((m) => m.length === 4);
      await putJ(env, "settings", s);
      return json(req, { settings: publicSettings(s), ingestUrl: url.origin + "/ingest/" + s.ingestKey, ordersUrl: B.orders ? url.origin + "/orders/" + s.ingestKey : undefined });
    }

    if (p === "/password" && req.method === "POST") {
      if (!body.password || body.password.length < 10) return fail(req, 400, "weak", "Mínimo 10 caracteres");
      const salt = rnd();
      const auth = { salt: b64(salt), hash: await pbkdf2(body.password, salt), key: b64(rnd(32)) };
      await putJ(env, "auth", auth);
      return json(req, { token: await makeToken(auth) });
    }

    if (p === "/plaid/link-token" && req.method === "POST") {
      const s = await settings(env);
      if (!s.hookKey) { s.hookKey = b64url(rnd(18)); await putJ(env, "settings", s); }
      const r = await plaid(s, "/link/token/create", {
        webhook: url.origin + "/plaid-hook/" + s.hookKey,
        client_name: B.plaidName,
        user: { client_user_id: B.plaidUser },
        products: ["transactions"],
        transactions: { days_requested: 730 },
        country_codes: ["US"],
        language: "es",
        redirect_uri: body.redirect_uri || undefined,
      });
      return json(req, { link_token: r.link_token });
    }

    if (p === "/plaid/exchange" && req.method === "POST") {
      const s = await settings(env);
      const r = await plaid(s, "/item/public_token/exchange", { public_token: body.public_token });
      const store = await getJ(env, "plaid", { items: [] });
      store.items = store.items.filter((i) => i.item_id !== r.item_id);
      store.items.push({ item_id: r.item_id, access_token: r.access_token, cursor: null, institution: (body.institution && body.institution.name) || "Banco" });
      await putJ(env, "plaid", store);
      const res = await syncAll(env);
      return json(req, { ok: true, sync: res });
    }

    if (p === "/plaid/remove" && req.method === "POST") {
      const s = await settings(env);
      const store = await getJ(env, "plaid", { items: [] });
      const it = store.items.find((i) => i.item_id === body.item_id);
      if (it) { try { await plaid(s, "/item/remove", { access_token: it.access_token }); } catch (e) {} }
      store.items = store.items.filter((i) => i.item_id !== body.item_id);
      await putJ(env, "plaid", store);
      return json(req, { ok: true });
    }

    // Cuánto efectivo contaron
    if (p === "/cash" && req.method === "POST" && B.cash) {
      const n = Number(body.base);
      if (body.base === "" || body.base == null || !isFinite(n) || n < 0) return fail(req, 400, "cash", "Escribe cuánto efectivo hay, ej: 800");
      const s = await settings(env);
      setCash(s, n);
      await putJ(env, "settings", s);
      return json(req, { settings: publicSettings(s) });
    }

    if (p === "/sync" && req.method === "POST") return json(req, { ok: true, sync: await syncAll(env) });

    // Usar solo lo que dice el banco: borra lo anotado a mano y vuelve a bajar todo el historial que dé Plaid.
    // Empezar en cero (o deshacerlo). No borra nada: lo de antes queda en el archivo.
    if (p === "/zero" && req.method === "POST") {
      if (!body.undo) await syncAll(env, { quiet: true }); // primero lo último que tenga el banco
      const done = await withLock(env, async () => {
        const s = await settings(env);
        const old = await getOld(env);
        const seen = oldIds(old);
        const txs = (await getJ(env, "tx", [])).filter((t) => !seen.has(t.id));
        if (body.undo) {
          // orden seguro: primero se devuelven los movimientos, después se borra el archivo y al final el aviso de cero
          let rows = [];
          if (old) {
            rows = old.rows.filter((t) => !t.gone); // lo que el banco quitó y nunca confirmó no vuelve
            await putJ(env, "tx", txs.concat(rows).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)));
            await putJ(env, "archive", null);
          }
          if (s.zero) {
            if (s.zero.cutoff) s.cutoff = s.zero.cutoff; // vuelve el cierre que había
            delete s.zero;
            await putJ(env, "settings", s);
          }
          return { restored: rows.length };
        }
        const store = await getJ(env, "plaid", { items: [] });
        const balance = r2(store.items.flatMap((i) => i.accounts || []).reduce((a, x) => a + (x.available ?? x.current ?? 0), 0));
        const cash = cashNow(s, txs);
        const arch = { at: Date.now(), date: today(), rows: (old ? old.rows : []).concat(txs) };
        await putJ(env, "archive", arch);
        await putJ(env, "tx", []);
        s.zero = { at: new Date(arch.at).toISOString(), date: arch.date, balance, cutoff: s.cutoff || (s.zero && s.zero.cutoff) || undefined };
        if (cash != null) setCash(s, cash); // el efectivo que hay sigue ahí
        delete s.cutoff; // desde cero ya no aplica el cierre de antes (se guarda para deshacer y para reportes viejos)
        await putJ(env, "settings", s);
        return { archived: txs.length, balance };
      });
      if (!done) return fail(req, 409, "busy", "Estoy revisando el banco en este momento. Prueba otra vez en un minuto.");
      return json(req, Object.assign({ ok: true, settings: publicSettings(await settings(env)) }, done));
    }

    if (p === "/resync" && req.method === "POST") {
      const s = await settings(env);
      const from = /^\d{4}-\d{2}-\d{2}$/.test(body.from || "") ? body.from : "2000-01-01";
      s.bankFrom = from;
      await putJ(env, "settings", s);
      let dropped = 0;
      if (body.dropManual) {
        const txs = await getJ(env, "tx", []);
        const keep = txs.filter((t) => t.source !== "manual" || t.cash); // el efectivo no sale en el banco
        dropped = txs.length - keep.length;
        await putJ(env, "tx", keep);
      }
      const store = await getJ(env, "plaid", { items: [] });
      for (const it of store.items) it.cursor = null;
      await putJ(env, "plaid", store);
      const sync = await syncAll(env, { quiet: true });
      return json(req, { ok: true, dropped, bankFrom: from, sync });
    }

    if (p === "/tx" && req.method === "POST") {
      // crear o editar. Si learn=true y hay comercio, crea una regla para que la próxima vez se etiquete solo.
      const txs = await getJ(env, "tx", []);
      const s = await settings(env);
      const items = Array.isArray(body.items) ? body.items : [body];
      let learned = null;
      for (const it of items) {
        if (it.id) {
          const t = txs.find((x) => x.id === it.id);
          if (!t) continue;
          if (t.source === "square") { delete it.tag; delete it.splits; delete it.client; } // un aviso de Square nunca cuenta como ingreso
          if (B.orders && it.order !== undefined) {
            const o = it.order && findOrder(it.order, await getJ(env, "orders", []));
            if (it.order && !o) return fail(req, 400, "order", "No encontré esa orden. Escribe el número completo, ej: 0236 o HOU-0027");
            if (o) linkOrder(t, o); else delete t.order;
          }
          for (const k of ["tag", "client", "note", "orders", "sales", "date", "name", "amount"]) if (it[k] !== undefined) t[k] = k === "amount" || k === "orders" || k === "sales" ? Number(it[k]) : it[k];
          if (it.tag !== undefined) { t.manualTag = true; delete t.auto; if (!Array.isArray(it.splits)) delete t.splits; }
          if (Array.isArray(it.splits)) {
            const sp = it.splits.map((p) => ({ tag: String(p.tag || "").slice(0, 40), amount: r2(Math.abs(Number(p.amount) || 0)) })).filter((p) => p.tag && p.amount > 0);
            if (sp.length >= 2 && Math.abs(sp.reduce((a, p) => a + p.amount, 0) - Math.abs(t.amount)) < 0.02) { t.splits = sp; t.tag = sp[0].tag; t.manualTag = true; delete t.auto; delete t.asked; }
            else if (!sp.length) delete t.splits;
            else return fail(req, 400, "split", "Las partes tienen que sumar " + money(Math.abs(t.amount)));
          }
          if (body.learn && it.tag && (t.merchant || t.name) && canLearn(t)) {
            const m = (t.merchant || t.name).toLowerCase().replace(/[#*0-9]+/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 3).join(" ");
            if (m.length >= 3 && !s.rules.some((r) => r.match === m)) {
              s.rules.unshift({ match: m, tag: it.tag, client: it.client || undefined, dir: t.amount >= 0 ? "in" : "out" });
              learned = m;
            }
            // aplica a los demás iguales que no se tocaron a mano
            for (const o of txs) if (!o.manualTag && (o.amount >= 0) === (t.amount >= 0) && ((o.merchant || "") + " " + o.name).toLowerCase().includes(m)) { o.tag = it.tag; if (it.client) o.client = it.client; o.auto = "regla"; }
          }
        } else {
          const t = {
            id: "m_" + b64url(rnd(9)),
            date: it.date || today(),
            amount: r2(Number(it.amount) || 0),
            name: String(it.name || "").slice(0, 120),
            merchant: "",
            tag: it.tag || (Number(it.amount) >= 0 ? "Ingresos" : "Otros"),
            client: it.client || undefined,
            orders: it.orders ? Number(it.orders) : undefined,
            sales: it.sales ? Number(it.sales) : undefined,
            note: it.note || undefined,
            source: "manual",
            manualTag: true,
          };
          if (B.cash && it.cash) { t.cash = true; t.cashAt = new Date().toISOString(); }
          txs.push(t);
        }
      }
      txs.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
      await putJ(env, "tx", txs);
      if (learned) await putJ(env, "settings", s);
      return json(req, { ok: true, learned, tx: txs });
    }

    if (p === "/tx/delete" && req.method === "POST") {
      let txs = await getJ(env, "tx", []);
      txs = txs.filter((t) => t.id !== body.id);
      await putJ(env, "tx", txs);
      return json(req, { ok: true });
    }

    if (p === "/retag" && req.method === "POST") {
      const s = await settings(env);
      const txs = await getJ(env, "tx", []);
      let n = 0;
      for (const t of txs) if (!t.manualTag) { autoTag(t, s); n++; }
      await putJ(env, "tx", txs);
      return json(req, { ok: true, n });
    }

    if (p === "/report" && req.method === "POST") {
      const rep = await buildReport(env, body.kind === "month" ? "month" : "week", body.date);
      return json(req, { report: rep });
    }

    if (p === "/import" && req.method === "POST") {
      // importa movimientos (por ejemplo, el libro anterior). Reemplaza los manuales con el mismo id.
      const txs = await getJ(env, "tx", []);
      const ids = new Set(txs.map((t) => t.id));
      let n = 0;
      for (const it of body.items || []) {
        const id = it.id || "m_" + b64url(rnd(9));
        if (ids.has(id)) continue;
        txs.push(Object.assign({ source: "manual", manualTag: true }, it, { id, amount: r2(Number(it.amount) || 0) }));
        n++;
      }
      txs.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
      await putJ(env, "tx", txs);
      return json(req, { ok: true, n });
    }

    return fail(req, 404, "not_found", "No existe");
  } catch (e) {
    return fail(req, e.code === "no_plaid" ? 400 : 500, e.code || "internal", e.message || "Error");
  }
}

export default {
  fetch: (req, env) => {
    useBrand(env);
    if (B.redirectFrom && B.redirectFrom.includes(new URL(req.url).hostname)) return Response.redirect(B.panel, 302);
    return handle(req, env);
  },
  async scheduled(event, env, ctx) {
    useBrand(env);
    const d = today();
    // Cada hora: revisa el banco (además Plaid avisa al instante por webhook)
    try { await syncAll(env); } catch (e) {}
    try { await retryReports(env); } catch (e) {}
    const hour = new Date(event.scheduledTime).getUTCHours();
    if (B.reportHour) {
      // ABBA: sábado a las 8 p.m. de Miami, haya o no horario de verano
      const local = Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date(event.scheduledTime)));
      if (dow(d) === 6 && local === B.reportHour && d >= ((await settings(env)).bankFrom || B.bankFrom)) await buildReport(env, "week", d);
    } else if (dow(d) === 0 && hour === 23) await buildReport(env, "week", d); // Lion: domingo 23:00 UTC (6-7 p.m. Miami)
    // Día 1 a las 12:00 UTC (7-8 a.m. Miami): cierre del mes anterior
    if (d.endsWith("-01") && hour === 12) await buildReport(env, "month", addDays(d, -1));
  },
};
