// Avisos de cumpleaños de las floristerías. Lee las listas de clientes (D1) y, unos 5 días antes del cumpleaños
// de la persona que el cliente anotó, le manda el mensaje. Cómo se prende y cómo se suma una floristería: LEEME.md.
//
// MODO_<ID> (abba, gaby, ruiz):  prueba   = no manda nada, solo cuenta (así arranca)
//                                vendedor = le llega al vendedor por Telegram con el mensaje listo para mandarlo
//                                sms      = le llega solo al cliente por mensaje de texto (Twilio)
import { NEGOCIOS } from './negocios.js';
import { texto } from './mensajes.js';

const ANTES = 5, MINIMO = 2;      // avisa 5 días antes; si el cliente se registró tarde, hasta 2 días antes
const DESDE = 12, HASTA = 18;     // solo de 12 p. m. a 6 p. m., hora de la floristería
const POR_VUELTA = 15;            // corre cada 10 minutos: alcanza para unos 500 avisos al día

const DIA = 864e5, iso = t => new Date(t).toISOString().slice(0, 10);

/** Cumpleaños que tocan hoy: [['MM-DD', 'YYYY-MM-DD'], ...], del más cercano al más lejano. */
export function tocan(hoy) {
  const l = [], t = Date.parse(hoy);
  for (let i = MINIMO; i <= ANTES; i++) {
    const d = iso(t + i * DIA);
    l.push([d.slice(5), d]);
    if (d.slice(5) === '02-28' && iso(t + (i + 1) * DIA).slice(5) === '03-01') l.push(['02-29', d]);
  }
  return l;
}
function reloj(zona, ahora) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zona, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' }).formatToParts(ahora).map(x => [x.type, x.value]));
  return { hoy: `${p.year}-${p.month}-${p.day}`, hora: +p.hour };
}

async function telegram(env, n, text, boton) {
  if (!env.TELEGRAM_TOKEN || !env[n.base]) return false;
  const chats = (await env[n.base].prepare('SELECT chat FROM vendedores').all()).results.map(x => x.chat);
  let ok = false;
  for (const chat_id of chats) {
    try {
      const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ chat_id, text, link_preview_options: { is_disabled: true }, ...(boton && { reply_markup: { inline_keyboard: [[boton]] } }) })
      });
      ok = r.ok || ok;
    } catch (_) {}
  }
  return ok;
}
const whatsapp = (tel, t) => `https://wa.me/${tel.replace(/\D/g, '')}` + (t ? '?text=' + encodeURIComponent(t) : '');

function twilio(env, n) {
  try { const t = JSON.parse(env['TWILIO_' + n.base]); return t.cuenta && t.token && t.servicio ? t : null; } catch (_) { return null; }
}
/** { estado: 'enviado' | 'error' | 'dudoso' | 'despues', sid, error, baja } */
async function sms(t, To, Body) {
  let r, j;
  try {
    r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${t.cuenta}/Messages.json`, {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Basic ' + btoa(t.cuenta + ':' + t.token), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To, Body, MessagingServiceSid: t.servicio })
    });
    j = await r.json();
  } catch (e) { return { estado: 'dudoso', error: 'sin respuesta de Twilio' }; }
  if (r.ok) return { estado: 'enviado', sid: j.sid || '' };
  const error = `${j.code || r.status} ${j.message || ''}`.trim().slice(0, 200);
  // Clave mala, saldo o demasiados a la vez: no es culpa del cliente, se intenta en la próxima vuelta.
  if (r.status === 429 || r.status === 401 || r.status === 403) return { estado: 'despues', error };
  if (r.status >= 500) return { estado: 'dudoso', error };
  return { estado: 'error', error, baja: j.code === 21610 };
}

async function negocio(n, env, ahora, cupo) {
  const modo = env['MODO_' + n.base] || 'prueba', { hoy, hora } = reloj(n.zona, ahora), db = env[n.base];
  if (hora < DESDE || hora >= HASTA) return 0;
  if (!db) throw new Error('falta la base');
  const t = modo === 'sms' ? twilio(env, n) : null;
  if (modo === 'sms' && !t) throw new Error('falta TWILIO_' + n.base);
  if (modo === 'vendedor' && !(env.TELEGRAM_TOKEN && await db.prepare('SELECT 1 FROM vendedores').first())) { console.log(`${n.id}: ningún vendedor conectado`); return 0; }
  const d = tocan(hoy);
  const { results } = await db.prepare(`WITH d(fecha, dia) AS (VALUES ${d.map(() => '(?, ?)').join(', ')})
SELECT f.telefono, f.fecha, f.quien, d.dia, c.nombre, c.idioma FROM d JOIN fechas f ON f.fecha = d.fecha JOIN clientes c ON c.telefono = f.telefono
WHERE c.acepta = 1 AND c.baja = '' AND NOT EXISTS (SELECT 1 FROM avisos a WHERE a.telefono = f.telefono AND a.dia = d.dia AND a.quien = f.quien)
ORDER BY d.dia, f.telefono, f.quien LIMIT ${cupo}`).bind(...d.flat()).all();
  if (modo !== 'sms' && modo !== 'vendedor') { console.log(`${n.id}: prueba, ${results.length} avisos por mandar`); return 0; }

  let hechos = 0;
  for (const x of results) {
    const llave = [x.telefono, x.dia, x.quien], cuerpo = texto({ ...x, negocio: n.nombre });
    // Primero se aparta el aviso y después se manda: si algo falla a la mitad, el cliente nunca recibe dos.
    const a = await db.prepare("INSERT OR IGNORE INTO avisos (telefono, dia, quien, estado, creado) VALUES (?, ?, ?, 'mandando', ?)").bind(...llave, new Date(ahora).toISOString()).run();
    if (!a.meta.changes) continue;
    hechos++;
    const r = modo === 'sms' ? await sms(t, x.telefono, cuerpo)
      : { estado: await telegram(env, n, `🎂 ${n.nombre}: escríbele hoy a ${x.nombre}, ${x.telefono}\n\n${cuerpo}`, { text: 'Mandar por WhatsApp', url: whatsapp(x.telefono, cuerpo) }) ? 'vendedor' : 'despues', error: 'Telegram no respondió' };
    if (r.estado === 'despues') {
      await db.prepare('DELETE FROM avisos WHERE telefono = ? AND dia = ? AND quien = ?').bind(...llave).run();
      throw new Error(r.error);
    }
    const guardar = [db.prepare('UPDATE avisos SET estado = ?, sid = ?, error = ? WHERE telefono = ? AND dia = ? AND quien = ?').bind(r.estado, r.sid || '', r.error || '', ...llave)];
    if (r.baja) guardar.push(db.prepare("UPDATE clientes SET baja = ? WHERE telefono = ? AND baja = ''").bind(new Date(ahora).toISOString(), x.telefono));
    await db.batch(guardar);
  }
  return hechos;
}

// Bot de los vendedores. Cada uno se conecta una vez con su enlace: t.me/<bot>?start=<código de su floristería>.
async function secretoBot(env) {
  const e = new TextEncoder(), k = await crypto.subtle.importKey('raw', e.encode(env.TELEGRAM_TOKEN), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, e.encode('webhook')))].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function conectarBot(env) {
  if (!env.TELEGRAM_TOKEN || !env.DIRECCION) return;
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/setWebhook`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ url: env.DIRECCION + '/telegram', secret_token: await secretoBot(env), allowed_updates: ['message'] })
  });
  if (!r.ok) console.error('Telegram no aceptó la clave del bot: ' + r.status);
}
async function mensajeBot(request, env) {
  if (!env.TELEGRAM_TOKEN || request.headers.get('x-telegram-bot-api-secret-token') !== await secretoBot(env)) return new Response('', { status: 403 });
  let m; try { m = (await request.json()).message; } catch (_) {}
  if (!m || !m.chat || m.chat.type !== 'private') return new Response('ok');
  const cod = (/^\/start\s+([\w-]{12,64})$/.exec(m.text || '') || [])[1], chat = String(m.chat.id);
  const n = cod && NEGOCIOS.find(x => env['CODIGO_' + x.base] === cod);
  const decir = text => Response.json({ method: 'sendMessage', chat_id: chat, text });
  if (n) {
    await env[n.base].prepare('INSERT OR IGNORE INTO vendedores (chat, nombre, creado) VALUES (?, ?, ?)').bind(chat, String(m.from?.first_name || '').slice(0, 60), new Date().toISOString()).run();
    return decir(`Listo, estás conectado a ${n.nombre}. Aquí te aviso a qué cliente escribirle cuando se acerque un cumpleaños.`);
  }
  if (/^\/salir\b/.test(m.text || '')) {
    for (const x of NEGOCIOS) if (env[x.base]) await env[x.base].prepare('DELETE FROM vendedores WHERE chat = ?').bind(chat).run();
    return decir('Listo, ya no te mando más avisos.');
  }
  return decir('Este bot solo avisa cumpleaños de clientes. Para conectarte, abre el enlace de tu floristería. Para dejar de recibir avisos, escribe /salir');
}

export async function vuelta(env, ahora = Date.now()) {
  let cupo = POR_VUELTA;
  for (const n of NEGOCIOS) {
    if (cupo <= 0) break;
    try { cupo -= await negocio(n, env, ahora, cupo); }   // si una floristería falla, las demás siguen
    catch (e) {
      console.error(`${n.id}: ${e.message}`);
      // Un solo aviso del problema por hora, no cada 10 minutos.
      if (new Date(ahora).getUTCMinutes() < 10) await telegram(env, n, `⚠️ ${n.nombre}: no pude mandar los avisos de cumpleaños (${e.message}).`);
    }
  }
}

// Respuestas de los clientes: Twilio las manda a POST /sms/<id>.
const FUERA = /^(stop|stopall|unsubscribe|cancel|end|quit|revoke|optout|opt out|alto|parar|baja|cancelar|salir)$/, VUELVE = /^(start|unstop)$/;
const SI = /^(s[ií]|yes|yeah|yep|claro|dale|ok|okay)(?![\p{L}])/iu;
const xml = (t = '') => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${t && `<Message>${t}</Message>`}</Response>`, { headers: { 'Content-Type': 'text/xml; charset=utf-8' } });

export async function firmaBuena(url, campos, firma, token) {
  let m; try { m = Uint8Array.from(atob(firma || ''), c => c.charCodeAt(0)); } catch (_) { return false; }
  const e = new TextEncoder(), k = await crypto.subtle.importKey('raw', e.encode(token), { name: 'HMAC', hash: 'SHA-1' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', k, m, e.encode(url + [...campos.keys()].sort().map(c => c + campos.get(c)).join('')));
}
async function respuesta(request, env, n) {
  const t = twilio(env, n);
  if (!t) return new Response('', { status: 404 });
  const p = new URLSearchParams(await request.text());
  if (!await firmaBuena(request.url, p, request.headers.get('x-twilio-signature'), t.token)) return new Response('', { status: 403 });
  const db = env[n.base], tel = p.get('From') || '', dijo = (p.get('Body') || '').trim().slice(0, 500), clave = dijo.toLowerCase().replace(/[.!]+$/, '');
  if (FUERA.test(clave)) { await db.prepare("UPDATE clientes SET baja = ? WHERE telefono = ? AND baja = ''").bind(new Date().toISOString(), tel).run(); return xml(); }
  if (VUELVE.test(clave)) { await db.prepare("UPDATE clientes SET baja = '' WHERE telefono = ?").bind(tel).run(); return xml(); }
  const a = await db.prepare(`SELECT a.dia, a.quien, a.respuesta, c.nombre, c.idioma FROM avisos a JOIN clientes c ON c.telefono = a.telefono
WHERE a.telefono = ? AND a.estado = 'enviado' AND a.dia >= ? ORDER BY a.creado DESC, a.dia LIMIT 1`).bind(tel, iso(Date.now() - 2 * DIA)).first();
  const primera = a && !a.respuesta;
  if (primera) await db.prepare('UPDATE avisos SET respuesta = ? WHERE telefono = ? AND dia = ? AND quien = ?').bind(dijo || '(foto)', tel, a.dia, a.quien).run();
  await telegram(env, n, `💬 ${n.nombre}: ${a ? a.nombre : 'Cliente'}, ${tel}, respondió:\n"${dijo || '(foto)'}"` + (a ? `\nEs por el cumpleaños del ${a.dia.slice(8)}/${a.dia.slice(5, 7)} (${a.quien}).` : ''), { text: 'Escribirle por WhatsApp', url: whatsapp(tel) });
  return xml(primera && SI.test(dijo) ? (a.idioma === 'en' ? 'Great! We will text you shortly to help you choose the bouquet.' : '¡Qué bueno! En un momento te escribimos para ayudarte a escoger el ramo.') : '');
}

export default {
  async scheduled(evento, env) { try { await conectarBot(env); } catch (_) {} await vuelta(env, evento.scheduledTime); },
  async fetch(request, env) {
    if (request.method === 'POST' && new URL(request.url).pathname === '/telegram') return mensajeBot(request, env);
    const m = /^\/sms\/([a-z0-9-]+)$/.exec(new URL(request.url).pathname), n = m && NEGOCIOS.find(x => x.id === m[1]);
    if (n && request.method === 'POST') return respuesta(request, env, n);
    return new Response('Avisos de cumpleaños', { status: m ? 404 : 200 });
  }
};
