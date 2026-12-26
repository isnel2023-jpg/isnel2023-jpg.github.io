// Bandeja de SMS (celulares de EE. UU. de cada empresa). La usan los vendedores en su portal (pestaña SMS)
// y el administrador en su panel (todas las empresas). Habla con /portal/api/sms/*.
(function () {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const POLL_CHAT = 5000, POLL_WATCH = 20000, OFFLINE_MS = 30 * 60e3;
  const fmt = (tz) => new Intl.DateTimeFormat("es", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  const fCO = fmt("America/Bogota"), fUS = fmt("America/New_York");
  const fDay = new Intl.DateTimeFormat("es", { timeZone: "America/Bogota", day: "numeric", month: "short" });
  const dayCO = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date(t));
  const hora = (t) => `${fCO.format(new Date(t))} Col · ${fUS.format(new Date(t))} Miami`;
  const corto = (t) => (dayCO(t) === dayCO(Date.now()) ? fCO.format(new Date(t)) : fDay.format(new Date(t)));
  const pretty = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length === 11 && d[0] === "1" ? `+1 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}` : p; };
  const ST = { pending: "Enviando…", sent: "Enviado", delivered: "Entregado ✓✓", failed: "No se envió", received: "" };

  // segmentos: 160 caracteres GSM; 70 si hay emojis o letras fuera de GSM
  const GSM = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà", EXT = "^{}\\[~]|€";
  function seg(t) {
    let u = 0;
    for (const ch of t) { if (GSM.includes(ch)) u += 1; else if (EXT.includes(ch)) u += 2; else { const n = [...t].reduce((a, c) => a + (c.codePointAt(0) > 0xffff ? 2 : 1), 0); return { n, s: n <= 70 ? 1 : Math.ceil(n / 67), uni: true }; } }
    return { n: u, s: u <= 160 ? 1 : Math.ceil(u / 153), uni: false };
  }

  const S = { convs: new Map(), since: 0, msgs: new Map(), msgSince: new Map(), sel: null, gws: [], members: {}, draft: {}, filter: "abiertas", portal: "", q: "",
    root: null, opts: {}, timer: null, busy: false, err: "", lastUnread: null, watchTimer: null, seenIn: new Set(), mobileChat: false };

  const call = (p, o) => {
    if (S.opts.admin) { const w = S.portal ? (p.includes("?") ? "&" : "?") + "w=" + encodeURIComponent(S.portal) : ""; return Lion.call(p + w, Object.assign({ raw: true }, o || {})); }
    return Lion.call(p, o || {});
  };
  const post = (p, b) => call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });

  // ---------- avisos: sonido + notificación del navegador ----------
  let actx = null;
  document.addEventListener("pointerdown", () => { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === "suspended") actx.resume(); } catch (e) {} }, { once: false, passive: true });
  function beep() {
    try {
      if (!actx) return;
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = "sine"; o.frequency.value = 880; g.gain.value = 0.0001;
      o.connect(g); g.connect(actx.destination); o.start();
      g.gain.exponentialRampToValueAtTime(0.25, actx.currentTime + 0.02);
      o.frequency.setValueAtTime(1320, actx.currentTime + 0.12);
      g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + 0.35);
      o.stop(actx.currentTime + 0.4);
    } catch (e) {}
  }
  function notify(title, body) {
    beep();
    try { if ("Notification" in window && Notification.permission === "granted") { const n = new Notification(title, { body, tag: "lion-sms" }); n.onclick = () => { window.focus(); n.close(); }; } } catch (e) {}
  }
  function setTitle(n) {
    const base = document.title.replace(/^\(\d+\) /, "");
    document.title = n > 0 ? `(${n}) ${base}` : base;
  }

  // ---------- aviso visible en cualquier pestaña del portal + numerito en la pestaña SMS ----------
  function tabEl() {
    return [...document.querySelectorAll("button,a")].find((b) => /^\s*SMS\b/.test(b.textContent || "") && !b.closest("#smsRoot") && !b.closest("#smsAlert"));
  }
  function markTab(n) {
    const t = tabEl(); if (!t) return;
    let s = t.querySelector(".sms-tabn");
    if (n > 0) {
      if (!s) { s = document.createElement("span"); s.className = "sms-tabn"; s.style.cssText = "margin-left:6px;background:#B3261E;color:#fff;border-radius:999px;padding:0 7px;font-size:.75rem;font-weight:700"; t.appendChild(s); }
      s.textContent = n;
    } else if (s) s.remove();
  }
  const viewing = () => !!(S.root && document.body.contains(S.root));
  function alertBar(n) {
    let el = document.getElementById("smsAlert");
    if (!(n > 0) || viewing() || S.dismissed === n) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement("div"); el.id = "smsAlert"; el.setAttribute("role", "status");
      el.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:9999;display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center;width:max-content;max-width:calc(100vw - 32px);box-sizing:border-box;padding:12px 16px;border-radius:12px;background:#141005;color:#FBF8F1;box-shadow:0 8px 24px rgba(0,0,0,.25);font-weight:600";
      document.body.appendChild(el);
      el.addEventListener("click", async (e) => {
        const b = e.target.closest("[data-a]"); if (!b) return;
        const a = b.dataset.a;
        if (a === "ver") { const t = tabEl(); if (t) t.click(); else { const r = document.getElementById("smsRoot") || document.getElementById("aSms"); if (r) r.scrollIntoView({ behavior: "smooth" }); } el.remove(); }
        else if (a === "cerrar") { S.dismissed = S.lastUnread; el.remove(); }
        else if (a === "notif") { try { await Notification.requestPermission(); } catch (x) {} alertBar(S.lastUnread); }
      });
    }
    const ask = "Notification" in window && Notification.permission === "default";
    const bs = "border:0;border-radius:8px;padding:6px 12px;font:inherit;font-weight:700;cursor:pointer;";
    el.innerHTML = `<span>📩 Tienes ${n} mensaje${n === 1 ? "" : "s"} de texto sin leer</span>`
      + `<button type="button" data-a="ver" style="${bs}background:#D6B25E;color:#141005">Ver SMS</button>`
      + (ask ? `<button type="button" data-a="notif" style="${bs}background:#F3EDE2;color:#141005">🔔 Activar avisos</button>` : "")
      + `<button type="button" data-a="cerrar" aria-label="Cerrar aviso" style="${bs}background:transparent;color:#FBF8F1">✕</button>`;
  }
  function showUnread(n) { setTitle(n); markTab(n); alertBar(n); }
  let moQueued = false;
  new MutationObserver(() => {
    if (moQueued || !(S.lastUnread > 0)) return;
    moQueued = true;
    requestAnimationFrame(() => { moQueued = false; const t = tabEl(); if (t && !t.querySelector(".sms-tabn")) markTab(S.lastUnread); });
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Vigilancia en segundo plano (aunque esté en otra pestaña del portal)
  function watch() {
    if (S.watchTimer) return;
    const tick = async () => {
      try {
        const r = await call("/sms/estado");
        S.gws = r.gateways || S.gws;
        if (S.lastUnread !== null && r.unread > S.lastUnread && (document.hidden || !viewing())) notify("Nuevo SMS", "Tienes " + r.unread + " SMS sin leer");
        S.lastUnread = r.unread; showUnread(r.unread);
      } catch (e) {}
    };
    tick(); S.watchTimer = setInterval(tick, POLL_WATCH);
  }

  // ---------- datos ----------
  async function loadConvs(full) {
    const r = await call("/sms/convs?since=" + (full ? 0 : Math.max(0, S.since - 3000)));
    if (full) S.convs.clear();
    let nuevos = 0;
    for (const c of r.convs) {
      const old = S.convs.get(c.id);
      if (S.since && (!old || c.unread > old.unread) && c.unread > 0 && c.id !== S.sel) nuevos++;
      S.convs.set(c.id, c);
    }
    S.since = r.now;
    if (nuevos) notify("Nuevo SMS", nuevos === 1 ? "Te escribió un cliente" : nuevos + " conversaciones con mensajes nuevos");
    const un = [...S.convs.values()].reduce((a, c) => a + (c.unread || 0), 0);
    S.lastUnread = un; showUnread(un);
  }
  async function loadMsgs(cid, full) {
    const since = full ? 0 : Math.max(0, (S.msgSince.get(cid) || 0) - 3000);
    const r = await call("/sms/msgs?c=" + encodeURIComponent(cid) + "&since=" + since);
    const m = full || !S.msgs.has(cid) ? new Map() : S.msgs.get(cid);
    let entro = false;
    for (const x of r.msgs) { if (!m.has(x.id) && x.dir === "in" && S.msgSince.has(cid)) entro = true; m.set(x.id, x); }
    S.msgs.set(cid, m); S.msgSince.set(cid, r.now);
    if (entro && document.hidden) notify("Nuevo SMS", pretty((S.convs.get(cid) || {}).phone));
    return entro;
  }
  async function markRead(c) {
    if (!c || !c.unread) return;
    c.unread = 0;
    S.lastUnread = [...S.convs.values()].reduce((a, x) => a + (x.unread || 0), 0); showUnread(S.lastUnread);
    try { await post("/sms/conv", { c: c.id, read: true }); } catch (e) {}
  }
  async function loadMembers(portal) {
    if (!portal || S.members[portal]) return;
    S.members[portal] = [];
    try { S.members[portal] = (await call("/sms/miembros" + (S.opts.admin ? "?p=" + encodeURIComponent(portal) : ""))).members || []; } catch (e) {}
  }

  // ---------- pantalla ----------
  function gwOf(c) { return S.gws.find((g) => g.id === (c && c.gateway)) || null; }
  function quickOf(c) {
    const g = gwOf(c) || S.gws[0];
    if (!g) return [];
    const negocio = (c && c.portalName) || g.portalName || S.opts.portalName || "";
    return (g.quick || []).map((q) => q.replace(/\{negocio\}/g, negocio).replace(/\{link_whatsapp\}/g, g.whatsapp || "(falta el enlace de WhatsApp)"));
  }
  function banner() {
    return S.gws.map((g) => {
      const off = g.status === "offline", unk = g.status === "unknown";
      if (!off && !unk) return "";
      const who = g.portalName || g.label;
      return `<div class="sms-warn">${off ? `⚠ El celular de ${esc(who)} no se reporta desde ${esc(hora(g.lastSeen))}. Los SMS nuevos no van a entrar hasta que vuelva.` : `El celular de ${esc(who)} todavía no se ha conectado.`}</div>`;
    }).join("");
  }
  function list() {
    const q = S.q.trim().toLowerCase().replace(/[^\da-z ]/g, "");
    const cs = [...S.convs.values()]
      .filter((c) => S.filter === "todas" || c.status === "abierta" || c.unread)
      .filter((c) => !q || (c.phone + " " + (c.leadName || "") + " " + (c.preview || "")).toLowerCase().replace(/[^\da-z ]/g, "").includes(q))
      .sort((a, b) => b.lastT - a.lastT);
    if (!cs.length) return `<div class="empty">${S.convs.size ? "Nada con ese filtro." : "Todavía no han llegado SMS."}</div>`;
    return cs.map((c) => `<button type="button" class="sms-item${c.id === S.sel ? " on" : ""}" data-sms-open="${esc(c.id)}">
      <span class="sms-item-h"><b>${esc(c.leadName && c.leadName !== "Sin nombre" ? c.leadName : pretty(c.phone))}</b><span class="muted num">${esc(corto(c.lastT))}</span></span>
      <span class="sms-item-p">${c.optedOut ? "🚫 " : ""}${esc(c.preview || "")}</span>
      <span class="sms-item-f">${S.opts.admin ? `<span class="pill">${esc(c.portalName)}</span>` : ""}${c.status === "cerrada" ? '<span class="pill">cerrada</span>' : ""}${c.unread ? `<span class="sms-badge">${c.unread}</span>` : ""}</span></button>`).join("");
  }
  function chat() {
    const c = S.convs.get(S.sel);
    if (!c) return `<div class="sms-chat-empty muted">Escoge una conversación.</div>`;
    const ms = [...((S.msgs.get(c.id) || new Map()).values())].sort((a, b) => a.t - b.t);
    const mem = S.members[c.portal] || [];
    const d = S.draft[c.id] || "", sg = seg(d);
    const g = gwOf(c);
    return `<div class="sms-chat-h">
        <button type="button" class="btn sm ghost sms-back" data-sms-back aria-label="Volver">←</button>
        <div class="sms-who"><b>${esc(c.leadName && c.leadName !== "Sin nombre" ? c.leadName : pretty(c.phone))}</b><span class="muted num">${esc(pretty(c.phone))}${S.opts.admin ? " · " + esc(c.portalName) : ""}${c.leadId ? " · está en Leads" : ""}</span></div>
        <div class="sms-acts">
          <select data-sms-assign aria-label="Asignar"><option value="">Sin asignar</option>${mem.map((x) => `<option value="${esc(x.id)}"${x.id === c.assigned ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
          <button type="button" class="btn sm" data-sms-status>${c.status === "cerrada" ? "Reabrir" : "Cerrar"}</button>
        </div></div>
      ${c.optedOut ? `<div class="sms-warn">🚫 Este cliente escribió STOP: no quiere recibir más SMS. No se le puede escribir hasta que mande START.</div>` : ""}
      ${g && g.status === "offline" ? `<div class="sms-warn">⚠ El celular de ${esc(c.portalName || g.portalName)} no se reporta desde ${esc(hora(g.lastSeen))}.</div>` : ""}
      <div class="sms-msgs" id="smsMsgs">${ms.length ? ms.map((m) => `<div class="sms-b ${m.dir === "in" ? "in" : "out"}${m.status === "failed" ? " bad" : ""}"><div class="sms-t">${esc(m.body)}</div>
        <div class="sms-m">${esc(hora(m.t))}${m.dir === "out" ? ` · ${esc(m.by || "")} · ${esc(ST[m.status] || m.status)}` : ""}${m.error ? `<br>${esc(m.error)}` : ""}</div></div>`).join("") : '<div class="empty">Cargando…</div>'}</div>
      <details class="sms-notes"><summary>Notas internas${c.notes ? " ·  hay notas" : ""}</summary><textarea data-sms-notes rows="3" placeholder="Solo las ve el equipo, el cliente no.">${esc(c.notes || "")}</textarea><button type="button" class="btn sm" data-sms-savenotes>Guardar notas</button></details>
      ${c.optedOut ? "" : `<div class="sms-quick">${quickOf(c).map((q, i) => `<button type="button" class="btn sm ghost" data-sms-quick="${i}" title="${esc(q)}">${esc(q.length > 38 ? q.slice(0, 36) + "…" : q)}</button>`).join("")}</div>
      <form class="sms-send" data-sms-form><textarea data-sms-text rows="2" maxlength="1600" placeholder="Escribe la respuesta (en el idioma del cliente)">${esc(d)}</textarea>
        <div class="sms-send-r"><span class="muted num" data-sms-count>${sg.n} car. · ${sg.s} SMS${sg.uni ? " · con emoji/acento: 70 por SMS" : ""}</span><button class="btn pri" type="submit"${S.busy ? " disabled" : ""}>Enviar</button></div></form>`}
      ${S.err ? `<p class="errmsg" style="margin:6px 0 0">${esc(S.err)}</p>` : ""}`;
  }
  function paint(keepScroll) {
    const el = S.root;
    if (!el || !document.body.contains(el)) return;
    const box = el.querySelector("#smsMsgs");
    const atBottom = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    const focused = document.activeElement && el.contains(document.activeElement) ? document.activeElement.getAttribute("data-sms-text") !== null ? "text" : document.activeElement.getAttribute("data-sms-notes") !== null ? "notes" : null : null;
    const caret = focused ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    const notesOpen = el.querySelector(".sms-notes") && el.querySelector(".sms-notes").open;
    const notesVal = el.querySelector("[data-sms-notes]") ? el.querySelector("[data-sms-notes]").value : null;
    const portals = S.opts.admin ? [...new Map(S.gws.map((g) => [g.portal, g.portalName])).entries()] : [];
    el.innerHTML = `<div class="sms${S.mobileChat && S.sel ? " chat-open" : ""}">
      ${banner()}
      <div class="sms-bar">
        <div class="seg"><button type="button" class="btn sm${S.filter === "abiertas" ? " pri" : ""}" data-sms-filter="abiertas">Abiertas</button><button type="button" class="btn sm${S.filter === "todas" ? " pri" : ""}" data-sms-filter="todas">Todas</button></div>
        ${S.opts.admin ? `<select data-sms-portal aria-label="Empresa"><option value="">Todas las empresas</option>${portals.map(([id, n]) => `<option value="${esc(id)}"${id === S.portal ? " selected" : ""}>${esc(n)}</option>`).join("")}</select>` : ""}
        <input type="search" data-sms-q placeholder="Buscar número o texto" value="${esc(S.q)}" aria-label="Buscar">
        ${"Notification" in window && Notification.permission === "default" ? '<button type="button" class="btn sm" data-sms-notif>🔔 Activar avisos</button>' : ""}
      </div>
      <div class="sms-body"><aside class="sms-list">${list()}</aside><section class="sms-chat">${chat()}</section></div></div>`;
    if (notesVal !== null && el.querySelector("[data-sms-notes]")) el.querySelector("[data-sms-notes]").value = notesVal;
    if (notesOpen && el.querySelector(".sms-notes")) el.querySelector(".sms-notes").open = true;
    const nb = el.querySelector("#smsMsgs");
    if (nb && (atBottom || !keepScroll)) nb.scrollTop = nb.scrollHeight;
    if (focused) { const f = el.querySelector(focused === "text" ? "[data-sms-text]" : "[data-sms-notes]"); if (f) { f.focus(); try { f.setSelectionRange(caret[0], caret[1]); } catch (e) {} } }
  }

  async function open(cid) {
    S.sel = cid; S.err = ""; S.mobileChat = true;
    const c = S.convs.get(cid);
    paint();
    await Promise.all([loadMsgs(cid, true).catch((e) => { S.err = e.message; }), loadMembers(c && c.portal)]);
    await markRead(c);
    paint();
  }
  async function send(text) {
    const c = S.convs.get(S.sel);
    if (!c || !text.trim() || S.busy) return;
    S.busy = true; S.err = ""; paint(true);
    try {
      await post("/sms/enviar", { c: c.id, text });
      S.draft[c.id] = "";
      await loadMsgs(c.id);
    } catch (e) { S.err = e.message; }
    S.busy = false; paint();
  }

  function bindEvents(el) {
    el.addEventListener("click", async (ev) => {
      const t = ev.target.closest("button,[data-sms-open]");
      if (!t || !el.contains(t)) return;
      if (t.dataset.smsOpen) return open(t.dataset.smsOpen);
      if (t.hasAttribute("data-sms-back")) { S.mobileChat = false; return paint(); }
      if (t.dataset.smsFilter) { S.filter = t.dataset.smsFilter; return paint(); }
      if (t.hasAttribute("data-sms-notif")) { try { await Notification.requestPermission(); } catch (e) {} return paint(); }
      if (t.dataset.smsQuick != null) {
        const c = S.convs.get(S.sel), q = quickOf(c)[+t.dataset.smsQuick];
        if (c && q) { S.draft[c.id] = (S.draft[c.id] ? S.draft[c.id].trimEnd() + " " : "") + q; paint(); const f = el.querySelector("[data-sms-text]"); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }
        return;
      }
      if (t.hasAttribute("data-sms-status")) {
        const c = S.convs.get(S.sel); if (!c) return;
        const st = c.status === "cerrada" ? "abierta" : "cerrada";
        try { await post("/sms/conv", { c: c.id, status: st }); c.status = st; } catch (e) { S.err = e.message; }
        return paint(true);
      }
      if (t.hasAttribute("data-sms-savenotes")) {
        const c = S.convs.get(S.sel), v = el.querySelector("[data-sms-notes]").value;
        try { await post("/sms/conv", { c: c.id, notes: v }); c.notes = v; t.textContent = "Guardado ✓"; } catch (e) { S.err = e.message; paint(true); }
      }
    });
    el.addEventListener("change", async (ev) => {
      const t = ev.target;
      if (t.hasAttribute("data-sms-assign")) {
        const c = S.convs.get(S.sel); if (!c) return;
        try { await post("/sms/conv", { c: c.id, assigned: t.value || null }); c.assigned = t.value || null; } catch (e) { S.err = e.message; paint(true); }
      }
      if (t.hasAttribute("data-sms-portal")) { S.portal = t.value; S.sel = null; S.since = 0; await refresh(true); }
    });
    el.addEventListener("input", (ev) => {
      const t = ev.target;
      if (t.hasAttribute("data-sms-text")) {
        S.draft[S.sel] = t.value;
        const s = seg(t.value), out = el.querySelector("[data-sms-count]");
        if (out) out.textContent = `${s.n} car. · ${s.s} SMS${s.uni ? " · con emoji/acento: 70 por SMS" : ""}`;
      }
      if (t.hasAttribute("data-sms-q")) { S.q = t.value; const l = el.querySelector(".sms-list"); if (l) l.innerHTML = list(); }
    });
    el.addEventListener("keydown", (ev) => {
      if (ev.target.hasAttribute && ev.target.hasAttribute("data-sms-text") && ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); send(ev.target.value); }
    });
    el.addEventListener("submit", (ev) => { if (ev.target.hasAttribute("data-sms-form")) { ev.preventDefault(); send(el.querySelector("[data-sms-text]").value); } });
  }

  async function refresh(full) {
    try {
      const st = await call("/sms/estado"); S.gws = st.gateways || [];
      await loadConvs(full);
      if (S.sel) { const c = S.convs.get(S.sel); if (await loadMsgs(S.sel)) await markRead(c); else if (c && c.unread && !document.hidden) await markRead(c); }
      S.err = S.err && S.err.startsWith("Sin conexión") ? "" : S.err;
    } catch (e) { if (e.code === "unavailable") S.err = "Sin conexión con el servidor. Reintentando…"; }
    // no repintar mientras escriben en las notas o buscan
    const a = document.activeElement;
    if (a && S.root && S.root.contains(a) && (a.hasAttribute("data-sms-notes") || a.hasAttribute("data-sms-q") || a.tagName === "SELECT")) return;
    paint(true);
  }

  window.LionSMS = {
    view: () => '<div id="smsRoot"><div class="empty">Cargando SMS…</div></div>',
    watch,
    // el: contenedor · opts: { admin, portalName }
    mount(el, opts) {
      if (!el) return;
      const first = S.root !== el;
      S.root = el; S.opts = opts || {};
      const al = document.getElementById("smsAlert"); if (al) al.remove();
      if (first) bindEvents(el);
      paint(true);
      refresh(!S.since);
      if (S.timer) clearInterval(S.timer);
      S.timer = setInterval(() => {
        if (!S.root || !document.body.contains(S.root)) { clearInterval(S.timer); S.timer = null; return; }
        if (!document.hidden) refresh(false);
      }, POLL_CHAT);
    },
  };
})();
