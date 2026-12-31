// Lion Cuentas · panel
(function () {
  "use strict";
  const API = (window.CUENTAS_API || "").replace(/\/+$/, "");
  const DEMO = /[?&]demo\b/.test(location.search);
  // El mismo panel sirve para varios negocios: cada uno pone su marca en config.js. Sin eso es Lion.
  const BR = Object.assign({ app: "Lion Cuentas", short: "Lion", tk: "lion_cuentas_tk", weekStart: 1, orders: false }, window.CUENTAS_BRAND || {});
  const TK = BR.tk;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (x) => String(x == null ? "" : x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n, dec = true) => (n < 0 ? "−" : "") + "$" + Math.abs(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: dec ? 2 : 0 });
  const moneyShort = (n) => { const a = Math.abs(n); return (n < 0 ? "−" : "") + "$" + (a >= 1000 ? (a / 1000).toFixed(a >= 10000 ? 0 : 1) + "k" : Math.round(a)); };
  const EMO = { Ingresos: "💰", Salarios: "👥", Bonos: "🎁", Herramientas: "🛠", Publicidad: "📣", Carro: "🚗", Cuotas: "💳", Equipos: "💻", Comida: "🍔", Compras: "🛍", Servicios: "🔌", "Impuestos y banco": "🏦", Otros: "📦", Transferencia: "🔁", Casa: "🏠" };
  const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const MESES_L = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

  let token = localStorage.getItem(TK);
  let D = null; // datos del servidor
  const st = { tab: "resumen", per: "week", off: 0, q: "", tag: null };

  // ------------------------------------------------------------ fechas
  const iso = (d) => d.toISOString().slice(0, 10);
  const parse = (s) => new Date(s + "T12:00:00Z");
  const add = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const dow = (s) => parse(s).getUTCDay();
  const today = () => (D && D.today) || new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  function range(per, off) {
    const t = today();
    if (per === "week") {
      const mon = add(t, -((dow(t) - BR.weekStart + 7) % 7) + off * 7);
      return { from: mon, to: add(mon, 6), label: `${+mon.slice(8)} ${MESES[+mon.slice(5, 7) - 1]} – ${+add(mon, 6).slice(8)} ${MESES[+add(mon, 6).slice(5, 7) - 1]}` };
    }
    if (per === "month") {
      let y = +t.slice(0, 4), m = +t.slice(5, 7) - 1 + off;
      y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
      const from = `${y}-${String(m + 1).padStart(2, "0")}-01`;
      const to = add(m === 11 ? `${y + 1}-01-01` : `${y}-${String(m + 2).padStart(2, "0")}-01`, -1);
      return { from, to, label: `${MESES_L[m]} ${y}` };
    }
    const y = +t.slice(0, 4) + off;
    return { from: `${y}-01-01`, to: `${y}-12-31`, label: String(y) };
  }

  // ------------------------------------------------------------ servidor
  async function call(path, opts = {}) {
    if (DEMO) return demoCall(path, opts);
    const res = await fetch(API + path, {
      method: opts.body ? "POST" : "GET",
      headers: Object.assign({ "content-type": "application/json" }, token ? { authorization: "Bearer " + token } : {}),
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && path !== "/login") { logout(); }
      throw new Error((j.error && j.error.message) || "Error " + res.status);
    }
    return j;
  }

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("on");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove("on"), 2600);
  }

  // ------------------------------------------------------------ entrada
  async function boot() {
    if (DEMO) { document.body.insertAdjacentHTML("beforeend", '<div class="demo-band">Vista de muestra · datos inventados</div>'); }
    if (token || DEMO) {
      try { await load(); show(); return; } catch (e) { token = null; }
    }
    let needsSetup = false;
    try { needsSetup = (await call("/status")).needsSetup; } catch (e) { $("#gateErr").textContent = "No pude conectar con el servidor."; }
    gate(needsSetup);
  }
  function gate(setup) {
    $("#gate").hidden = false;
    $("#app").hidden = true;
    $("#gatePass2").hidden = !setup;
    $("#gatePass2").required = setup;
    $("#gateBtn").textContent = setup ? "Crear contraseña" : "Entrar";
    $("#gateMsg").textContent = setup ? "Primera vez: crea la contraseña del panel." : "Tu plata, clara y en automático.";
    $("#gateForm").onsubmit = async (e) => {
      e.preventDefault();
      $("#gateErr").textContent = "";
      const p = $("#gatePass").value;
      if (setup && p !== $("#gatePass2").value) { $("#gateErr").textContent = "Las contraseñas no coinciden."; return; }
      $("#gateBtn").disabled = true;
      try {
        const r = await call(setup ? "/setup" : "/login", { body: { password: p } });
        token = r.token; localStorage.setItem(TK, token);
        await load(); show();
      } catch (err) { $("#gateErr").textContent = err.message; }
      $("#gateBtn").disabled = false;
    };
    setTimeout(() => $("#gatePass").focus(), 100);
  }
  function logout() { localStorage.removeItem(TK); token = null; location.reload(); }
  function show() { $("#gate").hidden = true; $("#app").hidden = false; render(); }

  async function load() {
    D = await call("/data");
    D.tagMap = Object.fromEntries(D.settings.tags.map((t) => [t.id, t]));
  }
  const color = (tag) => (D.tagMap[tag] && D.tagMap[tag].color) || "#7D8597";
  const skip = (t) => D.tagMap[t.tag] && D.tagMap[t.tag].kind === "skip";
  // grupo de una etiqueta: Claude → Herramientas, Walmart → Casa…
  const SIN = "Sin grupo";
  const isGroup = (id) => { const t = D.tagMap[id]; return !t || (!t.group && ((D.settings.groups || []).includes(id) || t.isGroup || t.kind === "in" || t.kind === "skip")); };
  const gOf = (id) => { const t = D.tagMap[id]; if (t && t.group) return t.group; if (!D.settings.groups) return id || "Otros"; return isGroup(id) ? id || "Otros" : SIN; };
  const CUT = () => (D.settings.cutoff && D.settings.cutoff.date) || "";
  const isPend = (t) => (!CUT() || t.date >= CUT()) && (t.asked || (t.source !== "manual" && !t.manualTag && t.auto !== "regla"));
  // en ABBA un Zelle que entra es una venta: solo falta decir la ciudad
  const isSale = (t) => BR.orders && t.amount > 0 && t.source !== "square" && (t.cash || /zelle/i.test(`${t.merchant || ""} ${t.name || ""}`));
  const tagName = (id) => (BR.orders && id === "Ingresos" ? "Ventas" : id);
  // un movimiento dividido cuenta como varias partes
  const parts = (t) => (Array.isArray(t.splits) && t.splits.length ? t.splits.map((p) => Object.assign({}, t, { tag: p.tag, amount: t.amount < 0 ? -Math.abs(p.amount) : Math.abs(p.amount) })) : [t]);

  // efectivo: lo último que contaron, más y menos lo anotado desde entonces (igual que en el servidor)
  function cashNow() {
    const c = D.settings.cash;
    if (!c) return null;
    let v = c.base;
    for (const t of D.tx) {
      if (t.cash) { if (t.cashAt > c.at && t.date >= c.date) v += t.amount; }
      else if (t.date > c.date) for (const x of parts(t)) if (x.tag === "Efectivo") v -= x.amount;
    }
    return Math.round(v * 100) / 100;
  }

  function sum(from, to) {
    let inc = 0, out = 0;
    const tags = {}, clients = {};
    if (CUT() && from < CUT()) from = CUT(); // lo anterior al corte ya está cerrado
    for (const t of D.tx.flatMap(parts)) {
      if (t.date < from || t.date > to || skip(t)) continue;
      if (t.amount >= 0) { inc += t.amount; const c = t.client || "Otros ingresos"; clients[c] = (clients[c] || 0) + t.amount; }
      else { out -= t.amount; tags[t.tag || "Otros"] = (tags[t.tag || "Otros"] || 0) - t.amount; }
    }
    const groups = {};
    for (const [tag, v] of Object.entries(tags)) { const g = gOf(tag); groups[g] = groups[g] || { total: 0, tags: [] }; groups[g].total += v; groups[g].tags.push([tag, v]); }
    for (const g of Object.values(groups)) g.tags.sort((a, b) => b[1] - a[1]);
    return { inc, out, net: inc - out, tags: Object.entries(tags).sort((a, b) => b[1] - a[1]),
      groups: Object.entries(groups).map(([g, v]) => [g, v.total, v.tags]).sort((a, b) => b[1] - a[1]),
      clients: Object.entries(clients).sort((a, b) => b[1] - a[1]) };
  }

  // ------------------------------------------------------------ pintar
  function render() {
    const pend = D.tx.filter(isPend).length;
    $("#pendBadge").hidden = !pend;
    $("#pendBadge").textContent = pend;
    const ls = D.bank.lastSync;
    $("#syncInfo").textContent = D.bank.items.length ? (ls ? "Banco revisado " + ago(ls) : "Banco conectado") : DEMO ? "Muestra" : "Sin banco conectado";
    ({ resumen: renderResumen, movs: renderMovs, etiquetas: renderTags, ordenes: renderClients, reportes: renderReports, ajustes: renderSettings })[st.tab]();
  }
  function addD(s, n) { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function ago(isoStr) {
    const m = Math.round((Date.now() - new Date(isoStr)) / 60000);
    if (m < 1) return "ahora";
    if (m < 60) return `hace ${m} min`;
    if (m < 60 * 24) return `hace ${Math.round(m / 60)} h`;
    return `hace ${Math.round(m / 1440)} días`;
  }

  function countUp(el, to, fmt) {
    const from = Number(el.dataset.v || 0);
    el.dataset.v = to;
    const t0 = performance.now(), dur = 900;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 4);
      el.textContent = fmt(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function renderResumen() {
    const co = D.settings.cutoff;
    const zero = D.settings.zero;
    $("#cutoffCard").hidden = !co && !zero;
    if (zero && !co) $("#cutoffCard").innerHTML = `<b>🌱 Empezamos de cero el ${esc(new Date(zero.at).toLocaleString("es", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }))}</b> con <b style="color:var(--gold)">${money(zero.balance)}</b> en el banco. Solo cuenta lo que entra y sale desde ahí.`;
    if (co) $("#cutoffCard").innerHTML = `<b>🔒 Cierre ${esc(co.from || "")} → ${esc(addD(co.date, -1))}</b>: ganancia <b style="color:var(--gold)">${money(co.profit)}</b>, pasada a ahorro. Desde el ${esc(co.date)} se cuenta de nuevo con base de ${money(co.base || 0)}.`;
    const r = range(st.per, st.off), p = range(st.per, st.off - 1);
    $("#perLabel").textContent = r.label;
    $("#nextP").disabled = st.off >= 0;
    const c = sum(r.from, r.to), pv = sum(p.from, p.to);
    const big = $("#heroNet");
    big.classList.toggle("neg", c.net < 0);
    countUp(big, c.net, (v) => money(v, false));
    countUp($("#heroIn"), c.inc, (v) => money(v));
    countUp($("#heroOut"), c.out, (v) => money(v));
    $("#heroKicker").textContent = c.net >= 0 ? "Ganancia" : "Gastaste más de lo que entró";
    const dl = $("#heroDelta");
    if (pv.net && (pv.inc || pv.out)) {
      const ch = Math.round(((c.net - pv.net) / Math.abs(pv.net)) * 100);
      dl.className = "delta " + (c.net >= pv.net ? "up" : "down");
      dl.textContent = `${c.net >= pv.net ? "▲" : "▼"} ${Math.abs(ch)}% vs. ${st.per === "week" ? "semana" : st.per === "month" ? "mes" : "año"} anterior (${money(pv.net, false)})`;
    } else { dl.className = "delta"; dl.textContent = "Sin datos del periodo anterior"; }
    const tot = c.inc + c.out;
    $("#ratioBar").style.width = tot ? (c.inc / tot) * 100 + "%" : "50%";
    $("#ratioLab").textContent = c.inc ? `De cada $100 que entraron, se fueron $${Math.round((c.out / c.inc) * 100)}` : "Todavía no entra nada en este periodo";

    const accs = D.bank.items.flatMap((i) => i.accounts || []);
    if (accs.length) {
      countUp($("#bankBal"), accs.reduce((a, x) => a + (x.available ?? x.current ?? 0), 0), (v) => money(v));
      $("#bankSub").textContent = accs.map((a) => `${a.name} ••${a.mask || ""}`).join(" · ");
    } else { $("#bankBal").textContent = "—"; $("#bankSub").textContent = "Conecta tu banco en Ajustes"; }
    if ($("#cashBal")) {
      const v = cashNow();
      if (v == null) $("#cashBal").textContent = "—"; else countUp($("#cashBal"), v, (x) => money(x));
      $("#cashSub").textContent = v == null ? "Cuenten la caja y pongan cuánto hay" : `Contado el ${+D.settings.cash.date.slice(8)} ${MESES[+D.settings.cash.date.slice(5, 7) - 1]}: ${money(D.settings.cash.base)}`;
    }
    $("#pendCount").textContent = D.tx.filter(isPend).length;
    const top = D.tx.filter((t) => t.date >= r.from && t.date <= r.to && t.amount < 0 && !skip(t)).sort((a, b) => a.amount - b.amount)[0];
    $("#topExp").textContent = top ? money(-top.amount) : "—";
    $("#topExpSub").textContent = top ? `${top.merchant || top.name} · ${top.tag}` : "";

    drawBars();
    drawDonut(c);
    // clientes
    const maxC = Math.max(1, ...c.clients.map((x) => x[1]));
    const pal = ["#34E3A0", "#4CC9F0", "#8B7CFF", "#F5C85C", "#FF5CDB"];
    $("#clientBars").innerHTML = c.clients.length ? c.clients.map(([n, v], i) => {
      const pvv = (pv.clients.find((x) => x[0] === n) || [0, 0])[1];
      return `<div class="cbar"><div class="cbar-h"><span>${esc(n)}</span><b>${money(v)}</b></div>
        <div class="cbar-t"><i style="width:${(v / maxC) * 100}%;background:linear-gradient(90deg,${pal[i % 5]}99,${pal[i % 5]})"></i></div>
        <small>${pvv ? (v >= pvv ? "▲ " : "▼ ") + money(Math.abs(v - pvv)) + " vs. antes" : "&nbsp;"}</small></div>`;
    }).join("") : '<div class="empty">Sin ingresos en este periodo</div>';
    $("#lastTx").innerHTML = D.tx.slice(0, 7).map(txRow).join("") || '<div class="empty">Sin movimientos</div>';
  }

  // barras: entra vs sale, con línea de ganancia
  function drawBars() {
    const buckets = [];
    if (st.per === "week") for (let i = 9; i >= 0; i--) { const r = range("week", st.off - i); buckets.push({ ...r, lab: `${+r.from.slice(8)} ${MESES[+r.from.slice(5, 7) - 1]}` }); }
    else if (st.per === "month") for (let i = 7; i >= 0; i--) { const r = range("month", st.off - i); buckets.push({ ...r, lab: MESES[+r.from.slice(5, 7) - 1] }); }
    else { const y = range("year", st.off).from.slice(0, 4); for (let m = 0; m < 12; m++) { const from = `${y}-${String(m + 1).padStart(2, "0")}-01`; buckets.push({ from, to: add(m === 11 ? `${+y + 1}-01-01` : `${y}-${String(m + 2).padStart(2, "0")}-01`, -1), lab: MESES[m] }); } }
    for (const b of buckets) Object.assign(b, sum(b.from, b.to));
    const W = 640, H = 240, pl = 44, pb = 26, pt = 10;
    const max = Math.max(100, ...buckets.map((b) => Math.max(b.inc, b.out)));
    const minNet = Math.min(0, ...buckets.map((b) => b.net));
    const top = max, bot = minNet;
    const y = (v) => pt + (H - pt - pb) * (1 - (v - bot) / (top - bot));
    const bw = (W - pl) / buckets.length;
    let s = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs>
      <linearGradient id="gi" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34E3A0"/><stop offset="1" stop-color="#0F8F6A" stop-opacity=".5"/></linearGradient>
      <linearGradient id="go" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF5C8A"/><stop offset="1" stop-color="#A3245A" stop-opacity=".5"/></linearGradient></defs>`;
    for (let k = 0; k <= 4; k++) { const v = bot + ((top - bot) * k) / 4; s += `<line class="gl" x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${pl - 8}" y="${y(v) + 3}" text-anchor="end">${moneyShort(v)}</text>`; }
    const w = Math.min(20, bw * 0.3);
    buckets.forEach((b, i) => {
      const cx = pl + bw * i + bw / 2;
      const y0 = y(0);
      s += `<rect class="bar" data-i="${i}" x="${cx - w - 2}" y="${y(b.inc)}" width="${w}" height="${Math.max(0, y0 - y(b.inc))}" rx="5" fill="url(#gi)"/>`;
      s += `<rect class="bar" data-i="${i}" x="${cx + 2}" y="${y(b.out)}" width="${w}" height="${Math.max(0, y0 - y(b.out))}" rx="5" fill="url(#go)"/>`;
      s += `<text x="${cx}" y="${H - 6}" text-anchor="middle">${b.lab}</text>`;
      s += `<rect data-i="${i}" class="hit" x="${pl + bw * i}" y="0" width="${bw}" height="${H - pb}" fill="transparent"/>`;
    });
    const pts = buckets.map((b, i) => [pl + bw * i + bw / 2, y(b.net)]);
    s += `<path class="netline" d="${pts.map((p, i) => (i ? "L" : "M") + p[0] + " " + p[1]).join(" ")}"/>`;
    s += pts.map((p) => `<circle class="netdot" cx="${p[0]}" cy="${p[1]}" r="3.5"/>`).join("");
    s += "</svg>";
    const el = $("#chartBars");
    el.innerHTML = s;
    let tip = $(".tip") || document.body.appendChild(Object.assign(document.createElement("div"), { className: "tip" }));
    el.onmousemove = (e) => {
      const i = e.target.dataset && e.target.dataset.i;
      if (i == null) { tip.style.opacity = 0; return; }
      const b = buckets[i];
      tip.innerHTML = `<div class="kicker">${esc(b.lab)}</div><div>Entró <b style="color:var(--in)">${money(b.inc)}</b></div><div>Salió <b style="color:var(--out)">${money(b.out)}</b></div><div>Ganancia <b style="color:var(--gold)">${money(b.net)}</b></div>`;
      tip.style.left = e.clientX + 14 + "px"; tip.style.top = e.clientY + 14 + "px"; tip.style.opacity = 1;
    };
    el.onmouseleave = () => (tip.style.opacity = 0);
  }

  function drawDonut(c) {
    const total = c.out;
    const R = 80, C = 2 * Math.PI * R;
    let acc = 0;
    let s = `<svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="${R}" fill="none" stroke="rgba(255,255,255,.05)" stroke-width="26"/>`;
    for (const [tag, v] of c.groups) {
      const len = (v / total) * C;
      s += `<circle data-tag="${esc(tag)}" cx="100" cy="100" r="${R}" fill="none" stroke="${color(tag)}" stroke-width="26" stroke-dasharray="${Math.max(0, len - 2)} ${C}" stroke-dashoffset="${-acc}" style="filter:drop-shadow(0 0 6px ${color(tag)}66)"/>`;
      acc += len;
    }
    s += `</svg><div class="ctr"><b>${money(total, false)}</b><span>gastado</span></div>`;
    $("#donut").innerHTML = s;
    const subOf = (g, list) => (list.length > 1 || (list[0] && list[0][0] !== g) ? `<small style="display:block;color:var(--mute);font-size:.74rem">${list.slice(0, 5).map(([t, v]) => `${esc(t)} ${money(v, false)}`).join(" · ")}</small>` : "");
    $("#donutLeg").innerHTML = c.groups.length ? c.groups.map(([tag, v, list]) => `<li data-tag="${esc(tag)}"><i style="background:${color(tag)}"></i><span style="text-align:left;color:var(--txt);font-size:.86rem">${EMO[tag] || (tag === SIN ? "❔" : "🏷")} ${esc(tag)}${subOf(tag, list)}</span><b>${money(v, false)}</b><span>${Math.round((v / total) * 100)}%</span></li>`).join("") : '<li style="cursor:default;color:var(--mute)">Sin gastos en este periodo</li>';
    $$("#donutLeg li[data-tag]").forEach((li) => {
      li.onmouseenter = () => $$("#donut circle[data-tag]").forEach((cc) => (cc.style.opacity = cc.dataset.tag === li.dataset.tag ? 1 : 0.25));
      li.onmouseleave = () => $$("#donut circle[data-tag]").forEach((cc) => (cc.style.opacity = 1));
      li.onclick = () => { st.tag = "g:" + li.dataset.tag; go("movs"); };
    });
  }

  function txRow(t) {
    const c = color(t.tag);
    const pend = isPend(t);
    const av = t.logo ? `<img src="${esc(t.logo)}" alt="" loading="lazy">` : EMO[t.tag] || "🏷";
    const d = parse(t.date);
    const when = `${d.getUTCDate()} ${MESES[d.getUTCMonth()]}`;
    return `<li class="tx" style="--c:${c}" data-id="${esc(t.id)}">
      <div class="av">${av}</div>
      <div class="nm"><b>${esc(t.merchant || t.name)}</b><span>${when}${t.client ? " · " + esc(t.client) : ""}${t.order ? " · 🌹 " + esc(t.order) : ""}${t.cash ? " · 💵 efectivo" : t.source === "manual" ? " · a mano" : ""}${t.note ? ` · <span class="note">“${esc(t.note)}”</span>` : ""}${t.pending ? '<span class="pend">PENDIENTE</span>' : ""}</span></div>
      ${t.source === "square" ? `<span class="pill" style="--c:${c}" title="Se cuenta cuando Square la deposita">🟦 Aviso de Square</span>` : `<button class="pill ${pend ? "ask" : ""}" style="--c:${c}" data-pick="${esc(t.id)}">${pend ? (isSale(t) ? "💰 Venta · ¿ciudad?" : "❓ ¿Qué fue?") : (EMO[t.tag] || "🏷") + " " + esc(t.client && t.amount >= 0 ? t.client : tagName(t.tag))}</button>`}
      <div class="amt ${t.amount >= 0 ? "in" : "out"}">${t.amount >= 0 ? "+" : "−"}${money(Math.abs(t.amount)).slice(t.amount < 0 ? 1 : 0)}${t.source === "manual" ? `<button class="del" data-del="${esc(t.id)}" title="Borrar">✕</button>` : ""}</div>
    </li>`;
  }

  function renderMovs() {
    const tags = D.settings.tags;
    const pend = D.tx.filter(isPend).length;
    $("#tagChips").innerHTML = `<button class="chip ${!st.tag ? "on" : ""}" data-t="">Todos</button>` +
      (st.tag && st.tag.startsWith("g:") ? `<button class="chip on" style="--c:${color(st.tag.slice(2))}" data-t="${esc(st.tag)}"><i></i>Grupo: ${esc(st.tag.slice(2))}</button>` : "") +
      (pend ? `<button class="chip ${st.tag === "?" ? "on" : ""}" style="--c:#FF5C8A" data-t="?"><i></i>Por explicar (${pend})</button>` : "") +
      tags.map((t) => `<button class="chip ${st.tag === t.id ? "on" : ""}" style="--c:${t.color}" data-t="${esc(t.id)}"><i></i>${esc(tagName(t.id))}</button>`).join("");
    const q = st.q.toLowerCase();
    const okTag = (t) => !st.tag || (st.tag === "?" ? isPend(t) : st.tag.startsWith("g:") ? gOf(t.tag) === st.tag.slice(2) || t.tag === st.tag.slice(2) : t.tag === st.tag);
    const list = D.tx.filter((t) => okTag(t) && (!q || `${t.name} ${t.merchant} ${t.tag} ${t.client || ""} ${t.note || ""} ${t.amount}`.toLowerCase().includes(q)));
    $("#txList").innerHTML = list.slice(0, 300).map(txRow).join("");
    $("#txEmpty").hidden = !!list.length;
  }

  function sparkFor(tag) {
    const vals = [];
    for (let i = 5; i >= 0; i--) { const r = range("month", -i); vals.push(sum(r.from, r.to).groups.find((x) => x[0] === tag)?.[1] || 0); }
    const max = Math.max(1, ...vals);
    const pts = vals.map((v, i) => `${(i / 5) * 100},${36 - (v / max) * 32}`).join(" ");
    return `<svg viewBox="0 0 100 38" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${color(tag)}" stroke-width="2.2" vector-effect="non-scaling-stroke" style="filter:drop-shadow(0 0 4px ${color(tag)})"/><polygon points="0,38 ${pts} 100,38" fill="${color(tag)}" opacity=".12"/></svg>`;
  }
  function renderTags() {
    const r = range("month", 0), p = range("month", -1);
    $("#tagMonthLab").textContent = "Este mes (" + r.label + ") vs. el anterior";
    const cur = sum(r.from, r.to), prev = sum(p.from, p.to);
    const gnames = [...new Set(D.settings.tags.filter((t) => t.id !== "Ingresos" && t.kind !== "skip" && t.kind !== "in" && isGroup(t.id)).map((t) => t.id)
      .concat(cur.groups.map((g) => g[0]), prev.groups.map((g) => g[0])))];
    const rows = gnames.map((id) => {
      const g = cur.groups.find((x) => x[0] === id) || [id, 0, []];
      const pv = (prev.groups.find((x) => x[0] === id) || [0, 0])[1];
      return { t: { id, color: color(id) }, v: g[1], pv, list: g[2] };
    }).filter((x) => x.t.id !== SIN || x.v || x.pv).sort((a, b) => b.v - a.v || b.pv - a.pv);
    $("#tagCards").innerHTML = rows.map(({ t, v, pv, list }) => {
      const items = list.length > 1 || (list[0] && list[0][0] !== t.id) ? list.slice(0, 5).map(([name, val]) => ({ name, merchant: name, amount: -val })) : D.tx.filter((x) => x.tag === t.id && x.amount < 0 && x.date >= r.from && x.date <= r.to).slice(0, 4);
      const diff = v - pv;
      return `<div class="card tagcard${v || pv ? "" : " dim"}" style="--c:${t.color}">
        <div class="tn"><span>${EMO[t.id] || "🏷"}</span>${esc(t.id)}</div>
        <div class="tv">${money(v, false)}</div>
        <div class="tc">${pv || v ? `${diff > 0 ? '<b class="up">▲ ' + money(diff, false) + "</b>" : diff < 0 ? '<b class="down">▼ ' + money(-diff, false) + "</b>" : "igual"} vs. ${money(pv, false)} el mes pasado` : "Nada todavía"}</div>
        <div class="spark">${sparkFor(t.id)}</div>
        ${items.length ? `<ul>${items.map((x) => `<li><span>${esc(x.merchant || x.name)}</span><span>${money(-x.amount, false)}</span></li>`).join("")}</ul>` : ""}
      </div>`;
    }).join("");
    $("#rules").innerHTML = D.settings.rules.map((rl, i) => `<li style="--c:${color(rl.tag)}">${rl.match ? `“${esc(rl.match)}”` : ""}${rl.match && rl.amount ? " + " : ""}${rl.amount ? money(rl.amount, false) : ""} → <b>${esc(rl.client || rl.tag)}</b><button data-rdel="${i}" title="Quitar">✕</button></li>`).join("");
    $("#ruleTag").innerHTML = D.settings.tags.map((t) => `<option>${esc(t.id)}</option>`).join("");
    renderGroups();
  }
  // Cada etiqueta exacta con su grupo; se cambia con el selector
  // reportes guardados: por grupo; los viejos solo tienen etiquetas
  const repGroups = (r) => r.cur.byGroup || r.cur.byTag.map((t) => ({ group: t.tag, total: t.total, tags: [] }));
  function renderGroups() {
    const box = $("#groupList");
    if (!box || !D.settings.groups) return;
    const groups = D.settings.tags.filter((t) => isGroup(t.id) && t.kind !== "in" && t.kind !== "skip" && t.id !== "Aviso de Square").map((t) => t.id);
    const used = new Set(D.settings.tags.map((t) => t.group).filter(Boolean));
    const specific = D.settings.tags.filter((t) => t.kind !== "in" && t.kind !== "skip" && t.id !== "Aviso de Square" && !used.has(t.id));
    box.innerHTML = specific.length ? specific.sort((a, b) => ((a.group ? 1 : isGroup(a.id) ? 2 : 0) - (b.group ? 1 : isGroup(b.id) ? 2 : 0)) || a.id.localeCompare(b.id)).map((t) => `<li style="--c:${t.color}"><span>${esc(t.id)}</span>
      <select data-grp="${esc(t.id)}"><option value="">${isGroup(t.id) ? "Es un grupo" : t.group ? "" : "— Elige grupo —"}</option>${groups.filter((g) => g !== t.id).map((g) => `<option ${t.group === g ? "selected" : ""}>${esc(g)}</option>`).join("")}<option value="__new">➕ Grupo nuevo…</option></select></li>`).join("")
      : '<li class="muted">Todavía no hay etiquetas con nombre propio.</li>';
  }
  document.addEventListener("change", async (e) => {
    const sel = e.target.closest && e.target.closest("[data-grp]");
    if (!sel) return;
    let g = sel.value;
    const tags = D.settings.tags.map((t) => Object.assign({}, t));
    if (g === "__new") {
      g = (prompt("Nombre del grupo nuevo (ej: Casa)") || "").trim().slice(0, 30);
      if (!g) { renderGroups(); return; }
      const ex = tags.find((t) => t.id.toLowerCase() === g.toLowerCase());
      if (ex) { if (ex.id === sel.dataset.grp) { toast("El grupo no puede llamarse igual que la etiqueta"); renderGroups(); return; } g = ex.id; delete ex.group; ex.isGroup = true; }
      else tags.push({ id: g, color: "#" + Math.floor(0x555555 + Math.random() * 0xaaaaaa).toString(16).slice(0, 6), isGroup: true });
    }
    const t = tags.find((x) => x.id === sel.dataset.grp);
    if (!t) return;
    if (g) { t.group = g; delete t.isGroup; } else delete t.group;
    try { const r = await call("/settings", { body: { tags } }); D.settings = r.settings; D.tagMap = Object.fromEntries(D.settings.tags.map((x) => [x.id, x])); render(); toast(g ? `${t.id} → ${g}` : "Listo"); } catch (err) { toast(err.message); }
  });

  function renderClients() {
    if (BR.orders) renderOrders();
    const inc = D.tx.filter((t) => t.amount > 0 && !skip(t));
    const names = [...new Set(inc.map((t) => t.client || "Otros ingresos"))];
    const pal = ["#34E3A0", "#4CC9F0", "#8B7CFF", "#F5C85C", "#FF5CDB"];
    const m = range("month", 0);
    $("#clientCards").innerHTML = names.map((n, i) => {
      const rows = inc.filter((t) => (t.client || "Otros ingresos") === n);
      const total = rows.reduce((a, t) => a + t.amount, 0);
      const mes = rows.filter((t) => t.date >= m.from).reduce((a, t) => a + t.amount, 0);
      const orders = rows.reduce((a, t) => a + (Number(t.orders) || 0), 0);
      const sales = rows.reduce((a, t) => a + (Number(t.sales) || 0), 0);
      return `<div class="card ccard" style="--c:${pal[i % 5]}"><h3>${esc(n)}</h3><div class="cv">${money(total, false)}</div>
        <div class="cs"><div>Este mes<b>${money(mes, false)}</b></div><div>Pagos<b>${rows.length}</b></div>${orders ? `<div>Órdenes<b>${orders}</b></div>` : ""}${sales ? `<div>Ventas<b>${money(sales, false)}</b></div>` : ""}</div></div>`;
    }).join("") || '<div class="empty">Sin ingresos todavía</div>';
    const rows = inc.slice(0, 60);
    $("#weeksTable").innerHTML = `<table><thead><tr><th>Fecha</th><th>Cliente</th><th>Detalle</th><th class="n">Órdenes</th><th class="n">Ventas</th><th class="n">${BR.short} recibe</th></tr></thead><tbody>${rows.map((t) => `<tr><td>${t.date}</td><td>${esc(t.client || "—")}</td><td>${esc(t.name)}</td><td class="n">${t.orders || "—"}</td><td class="n">${t.sales ? money(t.sales, false) : "—"}</td><td class="n" style="color:var(--in)">${money(t.amount)}</td></tr>`).join("")}</tbody></table>`;
  }

  function renderOrders() {
    const list = D.orders || [];
    const off = (o) => /cancel|reembols|colabor/i.test(`${o.state} ${o.delivered}`);
    const r = range("week", 0);
    const got = new Set(D.tx.filter((t) => t.order).map((t) => t.order));
    const pal = { Miami: "#FF5C8A", Houston: "#FF9F68" };
    $("#orderCards").innerHTML = ["Miami", "Houston"].map((c) => {
      const all = list.filter((o) => o.city === c && !off(o));
      const wk = all.filter((o) => o.date >= r.from && o.date <= r.to);
      const due = all.filter((o) => o.due > 0);
      return `<div class="card ccard" style="--c:${pal[c]}"><h3>🌹 ${c}</h3><div class="cv">${money(wk.reduce((a, o) => a + o.total, 0), false)}</div>
        <div class="cs"><div>Órdenes esta semana<b>${wk.length}</b></div><div>Por cobrar<b>${money(due.reduce((a, o) => a + o.due, 0), false)}</b></div><div>Con saldo<b>${due.length}</b></div></div></div>`;
    }).join("");
    const row = (o) => `<tr><td><b>${esc(o.num)}</b></td><td>${esc(o.client || "—")}</td><td>${esc(o.product || "—")}</td><td>${esc(o.delivery || "—")}</td><td class="n">${money(o.total)}</td><td class="n">${o.due > 0 ? `<b style="color:var(--gold)">${money(o.due)}</b>` : "—"}</td><td>${off(o) ? esc(o.state) : got.has(o.num) ? "✅ pago visto" : esc(o.state || "—")}</td></tr>`;
    const table = (rows, empty) => rows.length ? `<table><thead><tr><th>Orden</th><th>Cliente</th><th>Pedido</th><th>Entrega</th><th class="n">Total</th><th class="n">Debe</th><th>Pago</th></tr></thead><tbody>${rows.map(row).join("")}</tbody></table>` : `<div class="empty">${empty}</div>`;
    const due = list.filter((o) => o.due > 0 && !off(o)).sort((a, b) => ((a.delivery || a.date) < (b.delivery || b.date) ? -1 : 1));
    $("#dueTable").innerHTML = table(due, list.length ? "Nadie debe nada 🎉" : "Todavía no han llegado las hojas. Ponlas en Ajustes → Banco por correo.");
    $("#ordersTable").innerHTML = table(list.slice(0, 40), "Sin órdenes todavía");
  }

  function renderReports() {
    $("#reports").innerHTML = D.reports.length ? D.reports.map((r) => {
      const tot = r.cur.expenses || 1;
      return `<div class="card rep"><span class="rk ${r.kind}">${r.kind === "month" ? "Cierre de mes" : "Domingo"}</span>
        <h3>${esc(r.title)}</h3>
        <div class="rn"><div><span>Entró</span><b style="color:var(--in)">${money(r.cur.income, false)}</b></div><div><span>Salió</span><b style="color:var(--out)">${money(r.cur.expenses, false)}</b></div><div><span>Ganancia</span><b style="color:var(--gold)">${money(r.cur.net, false)}</b></div></div>
        <p>${esc(r.text)}</p>
        <div class="rbar">${repGroups(r).map((t) => `<i style="width:${(t.total / tot) * 100}%;background:${color(t.group)}" title="${esc(t.group)}"></i>`).join("")}</div>
        <div class="rtags">${repGroups(r).map((t) => `<span style="--c:${color(t.group)}" title="${esc((t.tags || []).map((x) => x.tag + " " + money(x.total, false)).join(" · "))}">${esc(t.group)} ${money(t.total, false)}</span>`).join("")}</div>
      </div>`;
    }).join("") : '<div class="empty">Todavía no hay reportes. El primero llega el domingo, o créalo con los botones de arriba.</div>';
  }

  function renderSettings() {
    const s = D.settings;
    const tgS = s.telegram;
    $("#tgBody").innerHTML = tgS && tgS.linked
      ? `<div class="ok">✅ Conectado${tgS.user ? " con " + esc(tgS.user) : ""} · @${esc(tgS.bot)}</div>
         ${(tgS.people || []).map((n, i) => `<div class="acc"><span>👥 ${esc(n)} también recibe los avisos</span><button class="link" data-tgrm="${i}">Quitar</button></div>`).join("")}
         ${tgS.invite ? `<div class="stack"><p><b>Agregar a otra persona</b> (ej. tu socia): que abra este link y le dé Iniciar, o que le escriba al bot este código. Sirve una sola vez y vence en 48 horas.</p>
           <a class="btn" style="text-align:center;text-decoration:none" href="${esc(tgS.invite.link)}" target="_blank" rel="noopener">Link de invitación</a>
           <code style="user-select:all;font-size:1.1em;text-align:center">${esc(tgS.invite.code)}</code>
           <button class="link" id="tgRefresh">Ya se conectó ↻</button></div>` : `<button class="link" id="tgInvite">Agregar a otra persona</button>`}
         <div class="stack"><button class="btn" id="tgTest">Mandar mensaje de prueba</button><button class="link" id="tgUnlink">Desvincular</button></div>`
      : tgS && tgS.bot
      ? `<div class="stack"><p>Ya está el bot <b>@${esc(tgS.bot)}</b>. Falta que lo abras y le des <b>Iniciar</b>:</p>
         <a class="btn gold" style="text-align:center;text-decoration:none" href="${esc(tgS.link)}" target="_blank" rel="noopener">Abrir en Telegram</a>
         ${tgS.code ? `<p class="muted">¿Te dice "Este bot es privado"? Escríbele al bot este código: <code style="user-select:all;font-size:1.1em">${esc(tgS.code)}</code></p>` : ""}
         <button class="link" id="tgRefresh">Ya le di Iniciar ↻</button></div>`
      : `<ol class="howto"><li>En Telegram abre <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> y escribe <code>/newbot</code>.</li><li>Ponle nombre (ej: ${esc(BR.app)}) y un usuario que termine en <i>bot</i>.</li><li>Copia el token que te da y pégalo aquí.</li></ol>
         <form class="stack" id="tgForm"><input id="tgToken" placeholder="123456789:AA…" autocomplete="off"><button class="btn gold" type="submit">Conectar bot</button></form>`;
    const ef = s.emailFeed || {};
    $("#emailBody").innerHTML = (ef.ready
      ? `<div class="ok">✅ Programa creado${ef.last ? " · último correo leído " + ago(ef.last) : " · esperando el primer correo"}</div>`
      : "") +
      `<form class="stack" id="emailForm">
        <label class="muted" style="font-size:.8rem">Últimos 4 números de la cuenta de ${esc(BR.short)} (puedes poner varias, separadas por coma)</label>
        <input id="emMasks" placeholder="Ej: 4421" value="${esc((ef.masks || []).join(", "))}" inputmode="numeric">
        <label class="muted" style="font-size:.8rem">Correo donde te llegan los Zelle${BR.orders ? " y los avisos de Square" : ""} de ${esc(BR.short)} (si es otro distinto a este Gmail y lo reenvías aquí)</label>
        <input id="emLion" type="${BR.orders ? "text" : "email"}" placeholder="Ej: tu@empresa.com" value="${esc(ef.lionMail || "")}" autocomplete="off">
        ${BR.orders ? `<label class="muted" style="font-size:.8rem">Links de las hojas de Google con las órdenes (Miami y Houston, uno por línea)</label>
        <textarea id="emSheets" rows="3" placeholder="https://docs.google.com/spreadsheets/d/…" style="width:100%;padding:12px;border-radius:12px;border:1px solid var(--line2);background:rgba(255,255,255,.05);color:inherit;font:inherit;font-size:.85rem">${esc((ef.sheets || []).map((i) => "https://docs.google.com/spreadsheets/d/" + i).join("\n"))}</textarea>
        ${ef.lastOrders ? `<p class="muted">🌹 Órdenes leídas ${ago(ef.lastOrders)}</p>` : ""}` : ""}
        <button class="btn gold" type="submit">${ef.ready ? "Guardar y ver el programa" : "Crear el programa para Gmail"}</button>
      </form>
      <div id="emailScript"></div>`;
    const pl = s.plaid;
    const accs = D.bank.items;
    $("#plaidBody").innerHTML = (accs.length ? accs.map((it) => `<div class="ok">🏦 ${esc(it.institution)} conectado</div>${(it.accounts || []).map((a) => `<div class="acc"><span>${esc(a.name)} ••${esc(a.mask || "")}</span><b>${money(a.available ?? a.current)}</b></div>`).join("")}${it.error ? `<p class="err">${esc(it.error)}</p>` : ""}`).join("") : "") +
      (pl.configured
        ? `<div class="stack"><p class="muted">Llaves guardadas (${esc(pl.client_id)}) · modo <b>${pl.env === "production" ? "real" : "prueba"}</b></p>
           <button class="btn gold" id="plaidLink">${accs.length ? "Conectar otra cuenta" : "Conectar mi banco"}</button>
           <button class="link" id="plaidEdit">Cambiar llaves</button>
           ${accs.length && (D.tx.some((t) => t.source === "manual") || D.settings.bankFrom !== (BR.bankFrom || "2000-01-01")) ? `<button class="btn" id="bankOnly">🏦 Usar solo el banco (borra lo anotado a mano${BR.orders ? ", menos el efectivo," : ""} y trae todo el historial)</button>` : ""}
           ${accs.length ? (D.settings.zero ? `<button class="link" id="zeroUndo">Deshacer el empezar en cero</button>` : `<button class="btn" id="zeroBtn">🌱 Empezar en cero desde ahora</button><p class="muted">Quita todo lo anotado hasta este momento y deja solo el saldo del banco. Se puede deshacer.</p>`) : ""}</div>`
        : "") +
      `<form class="stack" id="plaidForm" ${pl.configured ? "hidden" : ""}>
        <ol class="howto"><li>Crea cuenta gratis en <a href="https://dashboard.plaid.com/signup" target="_blank" rel="noopener">dashboard.plaid.com</a> y pide el plan <b>Trial</b> (gratis, hasta 10 bancos).</li><li>En <b>Developers → Keys</b> copia el <i>client_id</i> y el <i>secret</i> de Production.</li></ol>
        <input id="plId" placeholder="client_id" autocomplete="off">
        <input id="plSecret" placeholder="secret" autocomplete="off">
        <select id="plEnv"><option value="production">Banco real (Production)</option><option value="sandbox">Prueba (Sandbox)</option></select>
        <button class="btn gold" type="submit">Guardar llaves</button></form>`;
  }

  // ------------------------------------------------------------ eventos
  function go(tab) {
    st.tab = tab;
    $$("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    $$(".view").forEach((v) => v.classList.toggle("on", v.dataset.view === tab));
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  $("#tabs").onclick = (e) => { const b = e.target.closest("button"); if (b) go(b.dataset.tab); };
  document.addEventListener("click", (e) => { const g = e.target.closest("[data-goto]"); if (g) go(g.dataset.goto); });
  $("#seg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st.per = b.dataset.p; st.off = 0; $$("#seg button").forEach((x) => x.classList.toggle("on", x === b)); render(); };
  $("#prevP").onclick = () => { st.off--; render(); };
  $("#nextP").onclick = () => { if (st.off < 0) { st.off++; render(); } };
  $("#q").oninput = (e) => { st.q = e.target.value; renderMovs(); };
  $("#tagChips").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st.tag = b.dataset.t || null; renderMovs(); };

  $("#btnSync").onclick = async () => {
    const b = $("#btnSync");
    b.classList.add("spin");
    try {
      if (D.bank.items.length) { const r = await call("/sync", { body: {} }); toast(r.sync.added ? `✨ ${r.sync.added} movimientos nuevos` : "Todo al día"); }
      await load(); render();
    } catch (e) { toast(e.message); }
    b.classList.remove("spin");
  };

  // elegir etiqueta
  const pop = $("#tagPop");
  document.addEventListener("click", (e) => {
    const pick = e.target.closest("[data-pick]");
    if (pick) {
      e.stopPropagation();
      const t = D.tx.find((x) => x.id === pick.dataset.pick);
      const opts = t.amount >= 0
        ? D.settings.clients.map((c) => `<button data-set-client="${esc(c)}" style="--c:#34E3A0"><i></i>💰 ${esc(c)}</button>`).join("") + D.settings.tags.filter((x) => x.id !== "Ingresos" && x.id !== "Aviso de Square").map((x) => `<button data-set="${esc(x.id)}" style="--c:${x.color}"><i></i>${esc(x.id)}</button>`).join("")
        : D.settings.tags.filter((x) => x.id !== "Ingresos" && x.id !== "Aviso de Square").map((x) => `<button data-set="${esc(x.id)}" style="--c:${x.color}"><i></i>${EMO[x.id] || ""} ${esc(x.id)}</button>`).join("");
      const p2p = /\b(zelle|venmo|cash ?app|paypal|transfer|transferencia|wire|online payment|deposit|dep[oó]sito)\b/i.test(`${t.merchant || ""} ${t.name || ""}`);
      const ordForm = BR.orders && t.amount >= 0 ? `<form class="pop-new" id="orderForm"><input id="orderNum" placeholder="🌹 N.º de orden (0236 o HOU-0027)" value="${esc(t.order || "")}" maxlength="14" autocomplete="off"><button class="btn sm" type="submit">Unir</button></form>` : "";
      const tools = ordForm + `<form class="pop-new" id="newTagForm"><input id="newTagName" placeholder="➕ Etiqueta nueva (ej: Salario Ana)" maxlength="30" autocomplete="off"><button class="btn sm" type="submit">Crear</button></form>
        ${t.amount < 0 ? `<button class="link" id="splitOpen" type="button">✂️ Dividir entre varias etiquetas</button>
        <form id="splitForm" hidden><p class="muted" style="font-size:.78rem;margin:.2rem 0">Una línea por parte, ej: <i>500 Salario Ana</i></p><textarea id="splitText" rows="3" style="width:100%"></textarea><button class="btn sm" type="submit">Guardar división</button></form>` : ""}`;
      pop.innerHTML = opts + tools + (p2p
        ? `<p class="muted" style="font-size:.78rem;margin:.4rem 0 0">Los Zelle y traslados se marcan uno por uno.</p><input type="checkbox" id="learn" hidden>`
        : `<label class="learn"><input type="checkbox" id="learn"> Etiquetar siempre así a “${esc((t.merchant || t.name).slice(0, 22))}”</label>`);
      pop.dataset.id = t.id;
      pop.hidden = false;
      const r = pick.getBoundingClientRect();
      const ph = pop.offsetHeight;
      pop.style.left = Math.max(8, Math.min(window.innerWidth - 268, r.right - 260)) + "px";
      pop.style.top = (r.bottom + ph + 10 > window.innerHeight ? Math.max(8, r.top - ph - 8) : r.bottom + 8) + "px";
      return;
    }
    const set = e.target.closest("[data-set],[data-set-client]");
    if (set && pop.contains(set)) {
      const id = pop.dataset.id, learn = $("#learn").checked;
      const client = set.dataset.setClient;
      const tag = client ? "Ingresos" : set.dataset.set;
      pop.hidden = true;
      (async () => {
        try {
          const r = await call("/tx", { body: { id, tag, client, learn } });
          D.tx = r.tx;
          if (r.learned) { toast(`🧠 Aprendido: “${r.learned}” → ${client || tag}`); await load(); } else toast("Guardado");
          render();
        } catch (err) { toast(err.message); }
      })();
      return;
    }
    if (!pop.hidden && !pop.contains(e.target)) pop.hidden = true;
    const del = e.target.closest("[data-del]");
    if (del) {
      (async () => { try { await call("/tx/delete", { body: { id: del.dataset.del } }); await load(); render(); toast("Borrado"); } catch (err) { toast(err.message); } })();
    }
    const rdel = e.target.closest("[data-rdel]");
    if (rdel) {
      const rules = D.settings.rules.filter((_, i) => i !== Number(rdel.dataset.rdel));
      (async () => { try { const r = await call("/settings", { body: { rules } }); D.settings = r.settings; renderTags(); toast("Regla quitada"); } catch (err) { toast(err.message); } })();
    }
  });

  $("#ruleForm").onsubmit = async (e) => {
    e.preventDefault();
    const match = $("#ruleMatch").value.trim().toLowerCase(), amount = Number($("#ruleAmount").value) || undefined, tag = $("#ruleTag").value;
    if (!match && !amount) return toast("Escribe un texto o un monto");
    try {
      const r = await call("/settings", { body: { rules: [{ match: match || undefined, amount, tag, dir: tag === "Ingresos" ? "in" : "out" }].concat(D.settings.rules) } });
      D.settings = r.settings;
      await call("/retag", { body: {} });
      await load(); renderTags();
      $("#ruleMatch").value = ""; $("#ruleAmount").value = "";
      toast("Regla agregada");
    } catch (err) { toast(err.message); }
  };

  // anotar a mano
  let addKind = "out";
  $("#btnAdd").onclick = () => {
    $("#addTag").innerHTML = D.settings.tags.filter((t) => t.id !== "Ingresos" && t.id !== "Aviso de Square").map((t) => `<option>${esc(t.id)}</option>`).join("");
    $("#addClient").innerHTML = D.settings.clients.map((c) => `<option>${esc(c)}</option>`).join("") + "<option>Otro</option>";
    $("#addDate").value = today();
    $("#addForm").reset(); $("#addDate").value = today();
    setKind("out");
    $("#addDlg").showModal();
  };
  function setKind(k) {
    addKind = k;
    $$("#addKind button").forEach((b) => b.classList.toggle("on", b.dataset.k === k));
    $("#addIncome").hidden = k !== "in";
    $("#addTagL").hidden = k === "in";
  }
  $("#addKind").onclick = (e) => { const b = e.target.closest("button"); if (b) setKind(b.dataset.k); };
  $("#addCancel").onclick = () => $("#addDlg").close();
  $("#addForm").onsubmit = async (e) => {
    e.preventDefault();
    const amt = Number($("#addAmount").value);
    const it = { amount: addKind === "in" ? amt : -amt, name: $("#addName").value, date: $("#addDate").value };
    if (addKind === "in") { it.tag = "Ingresos"; const c = $("#addClient").value; if (c !== "Otro") it.client = c; it.orders = $("#addOrders").value || undefined; it.sales = $("#addSales").value || undefined; }
    else it.tag = $("#addTag").value;
    if ($("#addCash") && $("#addCash").checked) it.cash = true;
    try { const r = await call("/tx", { body: it }); D.tx = r.tx; $("#addDlg").close(); render(); toast("Anotado"); } catch (err) { toast(err.message); }
  };

  if ($("#cashBtn")) $("#cashBtn").onclick = async () => {
    const x = prompt("¿Cuánto efectivo hay ahora, contado?");
    if (x == null) return;
    const n = x.replace(/[$,\s]/g, "");
    if (!/^\d+(\.\d{1,2})?$/.test(n)) return toast("Escribe solo el número, ej: 800");
    try { const r = await call("/cash", { body: { base: Number(n) } }); D.settings = r.settings; render(); toast("💵 Efectivo guardado"); } catch (err) { toast(err.message); }
  };

  // reportes
  $("#mkWeek").onclick = async () => { try { await call("/report", { body: { kind: "week" } }); await load(); renderReports(); toast("Reporte listo · también va a Telegram"); } catch (e) { toast(e.message); } };
  $("#mkMonth").onclick = async () => { try { await call("/report", { body: { kind: "month" } }); await load(); renderReports(); toast("Cierre listo · también va a Telegram"); } catch (e) { toast(e.message); } };

  // ajustes
  document.addEventListener("submit", async (e) => {
    if (e.target.id === "tgForm") {
      e.preventDefault();
      try { const r = await call("/telegram", { body: { token: $("#tgToken").value } }); D.settings = r.settings; renderSettings(); toast("Bot listo. Ábrelo y dale Iniciar"); } catch (err) { toast(err.message); }
    }
    if (e.target.id === "emailForm") {
      e.preventDefault();
      try {
        const masks = $("#emMasks").value.split(/[,\s]+/).filter(Boolean);
        const r = await call("/email", { body: { masks, lionMail: $("#emLion").value.trim(), sheets: BR.orders ? $("#emSheets").value.split(/\s+/).filter(Boolean) : undefined } });
        D.settings = r.settings;
        renderSettings();
        const feed = r.settings.emailFeed || {};
        showScript(BR.orders ? gasOrders(r.ingestUrl, r.ordersUrl, feed) : gasCode(r.ingestUrl, feed.lionMail || ""));
      } catch (err) { toast(err.message); }
    }
    if (e.target.id === "plaidForm") {
      e.preventDefault();
      try { const r = await call("/settings", { body: { plaid: { client_id: $("#plId").value, secret: $("#plSecret").value, env: $("#plEnv").value } } }); D.settings = r.settings; D.tagMap = Object.fromEntries(D.settings.tags.map((t) => [t.id, t])); renderSettings(); toast("Llaves guardadas"); } catch (err) { toast(err.message); }
    }
  });
  pop.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = pop.dataset.id;
    const t = D.tx.find((x) => x.id === id);
    try {
      if (e.target.id === "orderForm") {
        const r = await call("/tx", { body: { id, order: $("#orderNum").value.trim() } });
        D.tx = r.tx; pop.hidden = true; render(); toast("🌹 Guardado");
      }
      if (e.target.id === "newTagForm") {
        const name = $("#newTagName").value.trim();
        if (!name) return;
        const r = await call("/settings", { body: { newTag: { id: name, kind: t && t.amount >= 0 ? "in" : undefined } } });
        D.settings = r.settings; D.tagMap = Object.fromEntries(D.settings.tags.map((x) => [x.id, x]));
        const real = D.settings.tags.find((x) => x.id.toLowerCase() === name.toLowerCase());
        const r2 = await call("/tx", { body: { id, tag: real ? real.id : name } });
        D.tx = r2.tx; pop.hidden = true; render(); toast(`🏷 Etiqueta ${real ? real.id : name} creada`);
      }
      if (e.target.id === "splitForm") {
        const lines = $("#splitText").value.split(/\n|,|\+/).map((l) => l.trim()).filter(Boolean);
        const splits = lines.map((l) => { const m = l.match(/\$?\s*(\d+(?:[.,]\d{1,2})?)\s+(.+)/); return m ? { amount: Number(m[1].replace(",", ".")), tag: m[2].trim() } : null; }).filter(Boolean);
        for (const p of splits) {
          const ex = D.settings.tags.find((x) => x.id.toLowerCase() === p.tag.toLowerCase());
          if (ex) p.tag = ex.id;
          else { const r = await call("/settings", { body: { newTag: { id: p.tag } } }); D.settings = r.settings; D.tagMap = Object.fromEntries(D.settings.tags.map((x) => [x.id, x])); p.tag = (D.settings.tags.find((x) => x.id.toLowerCase() === p.tag.toLowerCase()) || p).tag || p.tag; }
        }
        const r = await call("/tx", { body: { id, splits } });
        D.tx = r.tx; pop.hidden = true; render(); toast("✂️ Dividido");
      }
    } catch (err) { toast(err.message); }
  });
  pop.addEventListener("click", (e) => { if (e.target.id === "splitOpen") { e.stopPropagation(); $("#splitForm").hidden = false; } });
  document.addEventListener("click", async (e) => {
    const id = e.target.id;
    if (id === "tgTest") { try { await call("/telegram", { body: { test: true } }); toast("Mira tu Telegram 👀"); } catch (err) { toast(err.message); } }
    if (id === "tgInvite") { try { const r = await call("/telegram", { body: { newInvite: true } }); D.settings = r.settings; renderSettings(); } catch (err) { toast(err.message); } }
    if (e.target.dataset && e.target.dataset.tgrm !== undefined) { try { const r = await call("/telegram", { body: { removePerson: Number(e.target.dataset.tgrm) } }); D.settings = r.settings; renderSettings(); } catch (err) { toast(err.message); } }
    if (id === "tgUnlink") { const r = await call("/telegram", { body: { unlink: true } }); D.settings = r.settings; renderSettings(); }
    if (id === "tgRefresh") { await load(); renderSettings(); toast(D.settings.telegram && D.settings.telegram.linked ? "✅ Conectado" + ((D.settings.telegram.people || []).length ? " · " + D.settings.telegram.people.join(", ") : "") : "Todavía no veo el Iniciar"); }
    if (id === "plaidEdit") { $("#plaidForm").hidden = false; }
    if (id === "plaidLink") openPlaid();
    if (id === "bankOnly") {
      const b = e.target;
      if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "¿Seguro? Toca otra vez para borrar lo de a mano"; return; }
      b.disabled = true; b.textContent = "Bajando el historial del banco…";
      try {
        const r = await call("/resync", { body: { dropManual: true, from: BR.bankFrom } });
        await load(); render();
        toast(`🏦 Listo: borré ${r.dropped} anotados a mano y bajé ${r.sync.added + r.sync.modified} del banco`);
      } catch (err) { toast(err.message); b.disabled = false; }
    }
    if (id === "zeroBtn" || id === "zeroUndo") {
      const b = e.target, undo = id === "zeroUndo";
      if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = undo ? "¿Seguro? Toca otra vez para devolver lo de antes" : "¿Seguro? Toca otra vez para dejar todo en cero"; return; }
      b.disabled = true; b.textContent = "Un momento…";
      try {
        const r = await call("/zero", { body: undo ? { undo: true } : {} });
        await load(); D.settings = r.settings; if (!undo) D.tx = []; render(); renderSettings();
        toast(undo ? `Listo: volvieron ${r.restored} movimientos` : `🌱 En cero, con ${money(r.balance)} en el banco`);
      } catch (err) { toast(err.message); renderSettings(); }
    }
    if (id === "logout") logout();
  });
  $("#passForm").onsubmit = async (e) => {
    e.preventDefault();
    try { const r = await call("/password", { body: { password: $("#newPass").value } }); token = r.token; localStorage.setItem(TK, token); $("#newPass").value = ""; toast("Contraseña cambiada"); } catch (err) { toast(err.message); }
  };

  function gasCode(url, lion) {
    return `// Lion Cuentas · lee las alertas de Chase y las manda al panel. Gratis.
var LION_URL = ${JSON.stringify(url)};
var LION_MAIL = ${JSON.stringify(String(lion || "").toLowerCase())};

function lionCuentas() {
  var props = PropertiesService.getScriptProperties();
  var desde = Number(props.getProperty("desde") || (Date.now() - 2 * 86400000));
  // alertas de Chase, y las que reenvía el correo de Lion (Zelle)
  var hilos = GmailApp.search('newer_than:3d (from:no.reply.alerts@chase.com OR "no.reply.alerts@chase.com")', 0, 50);
  var items = [];
  hilos.forEach(function (h) {
    h.getMessages().forEach(function (m) {
      if (m.getDate().getTime() <= desde) return;
      var de = String(m.getFrom()).toLowerCase();
      var reenviado = LION_MAIL && de.indexOf(LION_MAIL) >= 0;
      if (de.indexOf("alerts@chase.com") < 0 && !reenviado) return;
      var orig = "";
      try { orig = [m.getHeader("X-Forwarded-For"), m.getHeader("X-Forwarded-To"), m.getHeader("X-Original-To"), m.getHeader("Delivered-To"), m.getHeader("Resent-From")].join(" "); } catch (e) {}
      items.push({ id: m.getId(), date: m.getDate().toISOString(), subject: m.getSubject(), from: de, to: String(m.getTo()) + " " + orig, text: m.getPlainBody().slice(0, 6000) });
    });
  });
  if (!items.length) return;
  var r = UrlFetchApp.fetch(LION_URL, { method: "post", contentType: "application/json", payload: JSON.stringify({ items: items }), muteHttpExceptions: true });
  if (r.getResponseCode() === 200) props.setProperty("desde", String(Date.now() - 60000));
  Logger.log(r.getContentText());
}

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("lionCuentas").timeBased().everyMinutes(5).create();
  lionCuentas();
}`;
  }
  // Programa de ABBA: alertas de Chase, avisos de Square y las hojas de órdenes (solo lectura)
  function gasOrders(url, ordersUrl, feed) {
    return `// ${BR.app} · lee las alertas de Chase, los avisos de Square y las hojas de órdenes, y los manda al panel. Gratis.
// No borra ni cambia nada: ni correos ni hojas.
var URL_CORREOS = ${JSON.stringify(url)};
var URL_ORDENES = ${JSON.stringify(ordersUrl)};
var CORREOS = ${JSON.stringify(String(feed.lionMail || "").toLowerCase().split(/[,\s]+/).filter(Boolean))};
var HOJAS = ${JSON.stringify(feed.sheets || [])};

function abbaCuentas() {
  try { leerOrdenes(); } catch (e) { Logger.log("Hojas: " + e); }
  leerCorreos();
}

function mandar(url, datos) {
  var r = UrlFetchApp.fetch(url, { method: "post", contentType: "application/json", payload: JSON.stringify(datos), muteHttpExceptions: true });
  Logger.log(r.getResponseCode() + " " + r.getContentText());
  return r.getResponseCode() === 200;
}

function leerCorreos() {
  var props = PropertiesService.getScriptProperties();
  var desde = Number(props.getProperty("desde") || (Date.now() - 2 * 86400000));
  var ahora = Date.now();
  var hilos = GmailApp.search('newer_than:3d (from:alerts@chase.com OR "no.reply.alerts@chase.com" OR from:squareup.com OR from:square.com)', 0, 100);
  var items = [];
  hilos.forEach(function (h) {
    h.getMessages().forEach(function (m) {
      if (m.getDate().getTime() <= desde) return;
      var de = String(m.getFrom()).toLowerCase();
      var banco = de.indexOf("alerts@chase.com") >= 0;
      var square = /@([\\w-]+\\.)*(squareup|square)\\.com/.test(de);
      var reenviado = CORREOS.some(function (c) { return de.indexOf(c) >= 0; });
      if (!banco && !square && !reenviado) return;
      var orig = "";
      try { orig = [m.getHeader("X-Forwarded-For"), m.getHeader("X-Forwarded-To"), m.getHeader("X-Original-To"), m.getHeader("Delivered-To"), m.getHeader("Resent-From")].join(" "); } catch (e) {}
      items.push({ id: m.getId(), date: m.getDate().toISOString(), subject: m.getSubject(), from: de, to: String(m.getTo()) + " " + orig, text: m.getPlainBody().slice(0, 6000) });
    });
  });
  // de 100 en 100, del más viejo al más nuevo
  items.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  for (var i = 0; i < items.length; i += 100) if (!mandar(URL_CORREOS, { items: items.slice(i, i + 100) })) return;
  if (items.length) props.setProperty("desde", String(ahora - 60000));
}

function leerOrdenes() {
  if (!HOJAS.length) return;
  var ordenes = [];
  HOJAS.forEach(function (id) {
    var libro = SpreadsheetApp.openById(id);
    var zona = libro.getSpreadsheetTimeZone();
    var fecha = function (v) { return Object.prototype.toString.call(v) === "[object Date]" ? Utilities.formatDate(v, zona, "yyyy-MM-dd") : String(v || "").slice(0, 10); };
    var filas = libro.getSheets()[0].getDataRange().getValues();
    var col = {};
    filas[0].forEach(function (n, i) { col[String(n).trim()] = i; });
    var v = function (f, n) { return col[n] === undefined ? "" : f[col[n]]; };
    filas.slice(1).forEach(function (f) {
      if (!v(f, "num")) return;
      // solo lo necesario: sin teléfonos, direcciones ni cartas
      ordenes.push({ num: v(f, "num"), date: fecha(v(f, "fecha_orden")), delivery: fecha(v(f, "fecha_entrega")), client: v(f, "cliente"),
        product: (v(f, "cantidad") + " " + v(f, "color")).trim(), total: v(f, "total"), paid: v(f, "abonado"), due: v(f, "saldo"),
        state: v(f, "estado_pago"), delivered: v(f, "estado_entrega") });
    });
  });
  // solo se manda si algo cambió
  var huella = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(ordenes), Utilities.Charset.UTF_8));
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty("huella") === huella) return;
  if (mandar(URL_ORDENES, { orders: ordenes })) props.setProperty("huella", huella);
}

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  PropertiesService.getScriptProperties().deleteProperty("huella");
  ScriptApp.newTrigger("abbaCuentas").timeBased().everyMinutes(5).create();
  abbaCuentas();
}`;
  }
  function showScript(code) {
    $("#emailScript").innerHTML = `<ol class="howto">
      <li>En la app de Chase: <b>Perfil → Alertas</b>, en la cuenta de ${esc(BR.short)} activa por correo: <i>compras con tarjeta</i> (desde $0.01), <i>Zelle enviado y recibido</i>, <i>depósitos</i> y <i>retiros/pagos</i>.</li>
      <li>Abre <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener">script.google.com</a> con tu Gmail (el que recibe las alertas).${BR.orders ? " Tiene que ser un <b>proyecto nuevo</b>: no toques el de Lion." : ""}</li>
      <li>Borra lo que haya, pega el programa de abajo y guarda (⌘S).</li>
      <li>Arriba elige la función <b>instalar</b> y dale <b>Ejecutar</b>. Google te pide permiso: <i>Revisar permisos → tu cuenta → Avanzado → Ir a (no seguro) → Permitir</i>. Es tu propio programa.</li>
      <li>Listo: cada 5 minutos revisa tus correos de Chase y el bot te avisa.</li></ol>
      <textarea id="gasCode" readonly style="width:100%;height:170px;margin-top:12px;font:12px/1.4 ui-monospace,Menlo,monospace;padding:12px;border-radius:12px;border:1px solid var(--line2);background:rgba(0,0,0,.35);color:var(--txt2)"></textarea>
      <button class="btn gold" type="button" id="copyGas" style="margin-top:8px;width:100%">Copiar el programa</button>`;
    $("#gasCode").value = code;
    $("#copyGas").onclick = async () => { try { await navigator.clipboard.writeText(code); toast("Copiado ✅"); } catch (e) { $("#gasCode").select(); toast("Selecciona y copia"); } };
  }

  function loadScript(src) {
    return new Promise((ok, ko) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
  }
  async function openPlaid() {
    try {
      if (!window.Plaid) await loadScript("https://cdn.plaid.com/link/v2/stable/link-initialize.js");
      const { link_token } = await call("/plaid/link-token", { body: {} });
      const h = window.Plaid.create({
        token: link_token,
        onSuccess: async (public_token, meta) => {
          toast("Conectando… bajando tus movimientos");
          try { const r = await call("/plaid/exchange", { body: { public_token, institution: meta.institution } }); await load(); render(); toast(`🏦 Banco conectado · ${r.sync.added} movimientos`); } catch (err) { toast(err.message); }
        },
      });
      h.open();
    } catch (err) { toast(err.message); }
  }

  // ------------------------------------------------------------ muestra
  function demoData() {
    const t0 = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    const tx = [];
    let n = 0;
    const push = (date, amount, name, tag, extra) => tx.push(Object.assign({ id: "d" + n++, date, amount, name, merchant: name, tag, source: "plaid", auto: "regla" }, extra || {}));
    for (let w = 0; w < 14; w++) {
      const sat = add(t0, -((dow(t0) + 1) % 7) - w * 7);
      push(sat, 600 + Math.round(Math.random() * 450), "Zelle de Floristería Sol", "Ingresos", { client: "Floristería Sol", orders: 40 + Math.round(Math.random() * 25), sales: 5200 });
      push(add(sat, -1), 450 + Math.round(Math.random() * 400), "Zelle de Floristería Luna", "Ingresos", { client: "Floristería Luna", orders: 25 + Math.round(Math.random() * 20), sales: 3900 });
      push(add(sat, -3), -(25 + Math.round(Math.random() * 60)), "Chipotle", "Comida");
      if (w % 2 === 0) push(add(sat, -4), -(40 + Math.round(Math.random() * 40)), "Shell", "Carro");
    }
    for (let m = 0; m < 4; m++) {
      const d = add(t0.slice(0, 8) + "01", -m * 30);
      const ym = d.slice(0, 8);
      push(ym + "01", -650, "Zelle a Ana", "Salarios");
      push(ym + "01", -320, "Zelle a Luis", "Salarios");
      push(ym + "03", -100, "Anthropic Claude", "Herramientas");
      push(ym + "05", -250, "Higgsfield AI", "Herramientas");
      push(ym + "13", -540, "Pago del carro", "Carro");
      push(ym + "09", -120, "Cuota equipo", "Cuotas");
      push(ym + "11", -20, "DigitalOcean", "Herramientas");
      if (m < 2) push(ym + "15", -150, "Meta Ads", "Publicidad");
    }
    if (BR.orders) return demoAbba(t0);
    push(add(t0, -1), -57.4, "TJ Maxx #0412", "Compras", { auto: "plaid", asked: true });
    push(t0, -23.9, "Uber Eats", "Comida", { auto: "plaid", asked: true, pending: true });
    tx.sort((a, b) => (a.date < b.date ? 1 : -1));
    const tags = [["Ingresos", "#34E3A0", "in"], ["Salarios", "#FF6B8B"], ["Bonos", "#FF9F68"], ["Herramientas", "#8B7CFF"], ["Publicidad", "#FF5CDB"], ["Carro", "#FFC857"], ["Cuotas", "#4CC9F0"], ["Equipos", "#5B8CFF"], ["Comida", "#F9844A"], ["Compras", "#C77DFF"], ["Servicios", "#2EC4B6"], ["Impuestos y banco", "#A3A3A3"], ["Otros", "#7D8597"], ["Transferencia", "#4A4E69", "skip"]].map(([id, color, kind]) => ({ id, color, kind }));
    const rules = [{ match: "sol", tag: "Ingresos", client: "Floristería Sol" }, { match: "luna", tag: "Ingresos", client: "Floristería Luna" }, { match: "higgsfield", tag: "Herramientas" }, { match: "claude", tag: "Herramientas" }, { amount: 880, tag: "Carro" }, { match: "santi", tag: "Salarios" }, { match: "best buy", tag: "Cuotas" }, { match: "digitalocean", tag: "Herramientas" }];
    return {
      today: t0, tx, reports: [],
      settings: { tags, rules, clients: ["Floristería Sol", "Floristería Luna"], telegram: { bot: "LionCuentasBot", linked: true, user: "Isnel" }, plaid: { configured: true, env: "production", client_id: "64f2a1…" } },
      bank: { lastSync: new Date(Date.now() - 12 * 60000).toISOString(), items: [{ institution: "Chase", accounts: [{ name: "Lion Systems Checking", mask: "4421", current: 3184.62 }] }] },
    };
  }
  function demoAbba(t0) {
    const tx = [], orders = [];
    const push = (date, amount, name, tag, extra) => tx.push(Object.assign({ id: "d" + tx.length, date, amount, name, merchant: name, tag, source: "plaid", auto: "regla" }, extra || {}));
    const names = ["Ana", "Luis", "Marta", "Pedro", "Sofía", "Diego", "Elena", "Raúl"];
    const colors = ["rojas", "rosadas", "blancas", "azules"];
    for (let i = 0; i < 90; i++) {
      const hou = i % 5 === 4, d = add(t0, -i), who = names[i % 8], total = [100, 150, 170, 200, 240][i % 5], due = i < 12 && i % 3 === 0 ? total / 2 : 0;
      const num = (hou ? "HOU-" : "ABBA-") + String(hou ? 40 - (i - 4) / 5 : 900 - i).padStart(4, "0");
      orders.push({ num, city: hou ? "Houston" : "Miami", date: d, delivery: add(d, 2), client: who, product: `${[25, 50, 100][i % 3]} ${colors[i % 4]}`, total, paid: total - due, due, state: due ? "Con saldo" : "Pagado", delivered: i < 2 ? "Pendiente" : "Entregada" });
      push(d, total - due, `Zelle de ${who}`, "Ingresos", { client: hou ? "Houston" : "Miami", order: num, manualTag: true });
    }
    for (let w = 0; w < 13; w++) {
      const d = add(t0, -w * 7 - 1);
      push(d, 291.4, "Square Inc", "Ingresos", { client: "Square" });
      push(d, -430, "Zelle a Florista Uno", "Producción Miami");
      push(d, -96, "Zelle a Florista Dos", "Producción Houston");
      push(add(d, -1), -120, "Meta Ads", "Publicidad Miami");
      push(add(d, -1), -60, "Meta Ads", "Publicidad Houston");
      push(add(d, -2), -45, "Shell", "Delivery y gasolina");
      if (w % 2) push(add(d, -3), -38.5, "Michaels", "Materiales y extras");
    }
    push(t0, 170, "Square de Marta", "Aviso de Square", { source: "square", manualTag: true });
    push(t0, 85, "Zelle de Elena", "Ingresos", { auto: undefined, asked: true });
    push(t0, -23.9, "Party City", "Materiales y extras", { auto: "plaid", asked: true, pending: true });
    tx.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const tags = [["Ingresos", "#34E3A0", "in"], ["Producción Miami", "#FF5C8A"], ["Producción Houston", "#FF9F68"], ["Delivery y gasolina", "#FFC857"], ["Materiales y extras", "#C77DFF"], ["Publicidad Miami", "#FF5CDB"], ["Publicidad Houston", "#8B7CFF"], ["Otros", "#7D8597"], ["Transferencia", "#4A4E69", "skip"], ["Aviso de Square", "#3E4C59", "skip"]].map(([id, color, kind]) => ({ id, color, kind }));
    return { today: t0, tx, orders, reports: [],
      settings: { tags, rules: [{ match: "square", tag: "Ingresos", client: "Square" }], clients: ["Miami", "Houston", "Square"], bankFrom: BR.bankFrom, telegram: { bot: "AbbaCuentasBot", linked: true, user: "Demo" }, plaid: { configured: true, env: "production", client_id: "000000…" } },
      bank: { lastSync: new Date(Date.now() - 12 * 60000).toISOString(), items: [{ institution: "Banco", accounts: [{ name: "Cuenta de muestra", mask: "0000", current: 2450.1 }] }] } };
  }
  let demo = null;
  async function demoCall(path, opts) {
    if (!demo) {
      demo = demoData();
      // dos reportes de muestra
      const mk = (kind, from, to, title) => {
        D = demo; D.tagMap = Object.fromEntries(demo.settings.tags.map((t) => [t.id, t]));
        const c = sum(from, to);
        return { kind, title, from, to, cur: { income: c.inc, expenses: c.out, net: c.net, byTag: c.tags.map(([tag, total]) => ({ tag, total })) },
          text: `Entraron ${money(c.inc)}${BR.orders ? "" : " (Floristería Sol y Floristería Luna)"}. Lo que más pesó fue ${c.tags[0] ? c.tags[0][0] : "—"}. Quedó una ganancia de ${money(c.net)}.` };
      };
      const w = range("week", -1), m = range("month", -1);
      demo.reports = [mk("week", w.from, w.to, `Semana del ${w.label}`), mk("month", m.from, m.to, `Cierre de ${m.label}`)];
    }
    if (path === "/data") return JSON.parse(JSON.stringify(demo));
    if (path === "/tx" && opts.body && opts.body.id) {
      const t = demo.tx.find((x) => x.id === opts.body.id);
      if (opts.body.order) { t.order = opts.body.order; opts.body.tag = "Ingresos"; }
      t.tag = opts.body.tag; if (opts.body.client) t.client = opts.body.client; t.manualTag = true; delete t.asked; delete t.auto;
      return { tx: JSON.parse(JSON.stringify(demo.tx)), learned: opts.body.learn ? (t.merchant || t.name).toLowerCase().split(" ")[0] : null };
    }
    if (path === "/tx") { demo.tx.unshift(Object.assign({ id: "d" + Math.random(), source: "manual", manualTag: true, cashAt: new Date().toISOString() }, opts.body)); return { tx: JSON.parse(JSON.stringify(demo.tx)) }; }
    if (path === "/email") { demo.settings.emailFeed = { ready: true, masks: opts.body.masks || [], lionMail: opts.body.lionMail || "", last: null, sheets: (opts.body.sheets || []).map((x) => (x.match(/\/d\/([\w-]+)/) || [0, x])[1]) }; return { settings: demo.settings, ingestUrl: API + "/ingest/DEMO", ordersUrl: API + "/orders/DEMO" }; }
    if (path === "/cash") { demo.settings.cash = { base: opts.body.base, date: today(), at: new Date().toISOString() }; return { settings: demo.settings }; }
    if (path === "/settings") { Object.assign(demo.settings, opts.body); return { settings: demo.settings }; }
    return { ok: true, sync: { added: 0 } };
  }

  boot();
})();
