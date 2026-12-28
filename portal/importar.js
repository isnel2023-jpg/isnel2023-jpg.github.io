// Órdenes del chat de órdenes (Claude) → portal de ABBA Roses.
// El chat da un enlace https://lionsystemsgroup.com/portal/#abba=<datos>. Isnel lo abre con su sesión de admin,
// ve la orden y la confirma: queda a su nombre (sin comisión), suma a la meta y entra a la hoja y al calendario.
(function () {
  "use strict";
  function leer() {
    const h = location.hash || "";
    if (!h.startsWith("#abba=")) return null;
    try {
      let b = decodeURIComponent(h.slice(6)).replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
      while (b.length % 4) b += "=";
      const bytes = Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0));
      const d = JSON.parse(new TextDecoder().decode(bytes));
      const list = Array.isArray(d) ? d : Array.isArray(d.ordenes) ? d.ordenes : [d.fila || d];
      return list.filter((x) => x && typeof x === "object");
    } catch (e) { return []; }
  }
  const limpiar = () => { history.replaceState(null, "", location.pathname + location.search); };
  const el = (tag, css, txt) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (txt !== undefined) e.textContent = txt; return e; };
  const money = (x) => "$" + (Math.round((Number(String(x || 0).replace(/[^0-9.\-]/g, "")) || 0) * 100) / 100).toLocaleString("en-US");

  window.LionImportar = {
    pendiente: () => (location.hash || "").startsWith("#abba="),
    mensajeEntrada: "Entra con tu contraseña de administrador para registrar la orden del chat.",
    // muestra la tarjeta de confirmación dentro de `root`; `alTerminar` vuelve al panel
    mostrar(root, me, alTerminar) {
      const filas = leer() || [];
      root.innerHTML = "";
      const box = el("div", "max-width:560px;margin:24px auto;padding:0 16px;display:grid;gap:14px");
      const card = el("div", "background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:18px;display:grid;gap:12px");
      box.append(card); root.append(box);
      card.append(el("div", "font-size:.72rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);font-weight:600", "Chat de órdenes → portal de ABBA Roses"));
      const salir = () => { limpiar(); alTerminar(); };
      if (!me || me.role !== "admin") {
        card.append(el("p", "margin:0", "Solo Isnel puede registrar órdenes del chat. Entra con la contraseña de administrador."));
        const b = el("button", "", "Cerrar"); b.className = "btn"; b.onclick = salir; card.append(b); return;
      }
      if (!filas.length) {
        card.append(el("p", "margin:0", "Este enlace no trae una orden que se pueda leer. Pídele al chat que lo genere otra vez."));
        const b = el("button", "", "Ir al panel"); b.className = "btn"; b.onclick = salir; card.append(b); return;
      }
      card.append(el("h2", "margin:0;font-size:1.25rem", filas.length === 1 ? "¿Registrar esta orden?" : `¿Registrar estas ${filas.length} órdenes?`));
      const lista = el("div", "display:grid;gap:10px");
      const filaUI = filas.map((f) => {
        const r = el("div", "border:1px solid var(--line);border-radius:10px;padding:12px;display:grid;gap:4px");
        r.append(el("div", "font-weight:700", `${String(f.num || "¿sin número?").toUpperCase()} · ${f.cliente || f.contacto_whatsapp || "Cliente"}`));
        r.append(el("div", "color:var(--muted)", [`${f.cantidad || ""} ${f.color || ""}`.trim(), f.papel ? "papel " + f.papel : "", f.presentacion && !/^bouquet$/i.test(f.presentacion) ? f.presentacion : ""].filter(Boolean).join(" · ")));
        r.append(el("div", "", `${f.tipo || ""} ${f.fecha_entrega || "fecha por confirmar"} ${f.hora || ""}`.trim()));
        const tot = Number(String(f.total || 0).replace(/[^0-9.\-]/g, "")) || 0, ab = Number(String(f.abonado || 0).replace(/[^0-9.\-]/g, "")) || 0;
        r.append(el("div", "font-variant-numeric:tabular-nums", `Total ${money(tot)} · abonó ${money(ab)} · ${tot - ab > 0 ? "debe " + money(tot - ab) : "pagado"}`));
        const st = el("div", "font-weight:600"); r.append(st); lista.append(r); return st;
      });
      card.append(lista);
      card.append(el("p", "margin:0;color:var(--muted);font-size:.92rem", "Queda a tu nombre: suma a las ventas y a la meta del equipo, sin comisión para nadie. También se escribe en la hoja de Google y en el calendario Deliverys. Si el número ya existe, se actualizan pagos y entrega."));
      const acts = el("div", "display:flex;gap:10px;flex-wrap:wrap");
      const ok = el("button", "", "Registrar en el portal"); ok.className = "btn pri";
      const no = el("button", "", "Cancelar"); no.className = "btn"; no.onclick = salir;
      acts.append(ok, no); card.append(acts);
      ok.onclick = async () => {
        ok.disabled = true; no.disabled = true; ok.textContent = "Registrando…";
        let bien = 0;
        for (let i = 0; i < filas.length; i++) {
          const st = filaUI[i]; st.style.color = ""; st.textContent = "Registrando…";
          try {
            const r = await Lion.call("/abba/importar", { raw: true, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fila: filas[i] }) });
            bien++;
            st.style.color = "var(--ok)";
            st.textContent = (r.accion === "creada" ? `✓ ${r.num} registrada en el portal` : `✓ ${r.num} actualizada${r.cambios && r.cambios.length ? ": " + r.cambios.join(", ") : " (sin cambios)"}`)
              + (r.hoja ? " · hoja y calendario listos" : " · " + (r.hojaErr || "la hoja no respondió"));
          } catch (e) { st.style.color = "var(--bad)"; st.textContent = "✗ " + (e.message || "No se pudo registrar."); }
        }
        ok.remove(); no.disabled = false; no.textContent = bien ? "Ir al panel" : "Cerrar";
        if (bien) { limpiar(); if (window.LionEntregas) LionEntregas.sync(); } // el repartidor la ve de una vez
      };
    },
  };
})();
