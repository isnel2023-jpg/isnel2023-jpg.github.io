// node prueba.mjs   Prueba todo con una base de mentira en memoria. No sale nada a internet.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import w, { vuelta, tocan } from './worker.js';
import { texto } from './mensajes.js';

const D1 = db => ({
  prepare: s => { const q = (v = []) => ({ bind: (...x) => q(x), run: async () => ({ meta: { changes: Number(db.prepare(s).run(...v).changes) } }), all: async () => ({ results: db.prepare(s).all(...v) }), first: async () => db.prepare(s).get(...v) ?? null }); return q(); },
  batch: async l => { const r = []; for (const x of l) r.push(await x.run()); return r; }
});
function base() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE clientes (telefono TEXT PRIMARY KEY, nombre TEXT NOT NULL, cumple TEXT NOT NULL DEFAULT '', acepta INTEGER NOT NULL DEFAULT 0, idioma TEXT NOT NULL DEFAULT 'es', baja TEXT NOT NULL DEFAULT '') WITHOUT ROWID;
    CREATE TABLE fechas (telefono TEXT NOT NULL, fecha TEXT NOT NULL, quien TEXT NOT NULL, creada TEXT NOT NULL, PRIMARY KEY (telefono, fecha, quien)) WITHOUT ROWID;`);
  db.exec(readFileSync(new URL('./avisos.sql', import.meta.url), 'utf8'));
  return db;
}
const pon = (db, tel, nombre, acepta, idioma, baja, ...f) => { db.prepare('INSERT INTO clientes (telefono, nombre, acepta, idioma, baja) VALUES (?,?,?,?,?)').run(tel, nombre, acepta, idioma, baja); for (const [d, q] of f) db.prepare("INSERT INTO fechas VALUES (?,?,?,'')").run(tel, d, q); };
let salio = [], twilio = () => [201, { sid: 'SM1' }];
globalThis.fetch = async (u, o) => {
  const esT = u.includes('twilio.com'), b = esT ? Object.fromEntries(new URLSearchParams(o.body)) : JSON.parse(o.body);
  salio.push({ esT, ...b });
  if (!esT) return new Response('{}');
  const r = twilio(b); if (!r) throw new Error('corte');
  return new Response(JSON.stringify(r[1]), { status: r[0] });
};
const TW = JSON.stringify({ cuenta: 'AC1', token: 'tok', servicio: 'MG1' });
const armar = (modo, extra = {}) => { const db = base(); db.exec("INSERT INTO vendedores VALUES ('1','Vale','')"); salio = []; twilio = () => [201, { sid: 'SM1' }]; return { db, env: { ABBA: D1(db), GABY: D1(base()), RUIZ: D1(base()), MODO_ABBA: modo, TWILIO_ABBA: TW, TELEGRAM_TOKEN: 'x', CODIGO_ABBA: 'codigo-de-abba-123', DIRECCION: 'https://x.dev', ...extra } }; };
const T = s => Date.parse(s), MED = '2027-01-09T17:00:00Z';   // 12 p. m. en Miami
let n = 0; const ok = async (t, f) => { await f(); n++; console.log('✓', t); };

await ok('elige a quien toca y solo si aceptó y no se dio de baja', async () => {
  const { db, env } = armar('sms');
  pon(db, '+13050000001', 'Ana Pérez', 1, 'es', '', ['01-14', 'mama'], ['01-15', 'tia'], ['01-10', 'hija']);
  pon(db, '+13050000002', 'Bob', 0, 'en', '', ['01-14', 'mama']);
  pon(db, '+13050000003', 'Carl', 1, 'en', '2026-12-31', ['01-14', 'mama']);
  pon(db, '+13050000004', 'Dana', 1, 'en', '', ['01-12', 'esposo']);
  await vuelta(env, T(MED));
  assert.deepEqual(salio.map(x => x.To), ['+13050000004', '+13050000001']);
  await vuelta(env, T(MED) + 6e5); assert.equal(salio.length, 2);
  await vuelta(env, T('2028-01-09T17:00:00Z')); assert.equal(salio.filter(x => x.To.endsWith('1')).length, 2);
});
await ok('fuera de hora no manda', async () => {
  const { db, env } = armar('sms'); pon(db, '+13050000001', 'Ana', 1, 'es', '', ['01-14', 'mama']);
  for (const h of ['2027-01-09T16:59:00Z', '2027-01-09T23:00:00Z', '2027-01-09T05:00:00Z']) await vuelta(env, T(h));
  assert.equal(salio.length, 0);
});
await ok('fin de año y 29 de febrero', () => {
  assert.deepEqual(tocan('2026-12-29').map(x => x[1]), ['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  assert.ok(tocan('2027-02-24').some(x => x[0] === '02-29' && x[1] === '2027-02-28'));
  assert.equal(tocan('2028-02-24').filter(x => x[0] === '02-29').length, 1);
});
await ok('modo prueba no manda ni guarda', async () => {
  const { db, env } = armar(undefined); pon(db, '+13050000001', 'Ana', 1, 'es', '', ['01-14', 'mama']);
  await vuelta(env, T(MED)); assert.equal(salio.length, 0); assert.equal(db.prepare('SELECT count(*) n FROM avisos').get().n, 0);
});
await ok('modo vendedor manda por Telegram, no al cliente', async () => {
  const { db, env } = armar('vendedor'); pon(db, '+13050000001', 'Ana', 1, 'es', '', ['01-14', 'mama']);
  await vuelta(env, T(MED)); await vuelta(env, T(MED) + 6e5);
  assert.equal(salio.length, 1); assert.ok(!salio[0].esT); assert.match(salio[0].reply_markup.inline_keyboard[0][0].url, /^https:\/\/wa\.me\/13050000001\?text=/);
});
await ok('vendedores: se conectan con su código, salen con /salir, y sin vendedor no se gasta el aviso', async () => {
  const { db, env } = armar('vendedor'); db.exec('DELETE FROM vendedores'); pon(db, '+13050000001', 'Ana', 1, 'es', '', ['01-14', 'mama']);
  await vuelta(env, T(MED)); assert.equal(salio.length, 0); assert.equal(db.prepare('SELECT count(*) n FROM avisos').get().n, 0);
  await w.scheduled({ scheduledTime: T('2027-01-09T05:00:00Z') }, env); const sec = salio.at(-1).secret_token; assert.equal(salio.at(-1).url, 'https://x.dev/telegram');
  const dice = (text, s = sec) => w.fetch(new Request('https://x.dev/telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': s }, body: JSON.stringify({ message: { text, chat: { id: 77, type: 'private' }, from: { first_name: 'Vale' } } }) }), env);
  const cuantos = () => db.prepare('SELECT count(*) n FROM vendedores').get().n;
  assert.equal((await dice('/start codigo-de-abba-123', 'malo')).status, 403);
  await dice('/start codigo-equivocado'); await dice('/start undefined'); assert.equal(cuantos(), 0);
  assert.match((await (await dice('/start codigo-de-abba-123')).json()).text, /ABBA Roses/); assert.equal(cuantos(), 1);
  await vuelta(env, T(MED)); assert.equal(salio.at(-1).chat_id, '77');
  await dice('/salir'); assert.equal(cuantos(), 0);
});
await ok('fallas: corte no repite, 429 reintenta, 21610 da de baja', async () => {
  let { db, env } = armar('sms'); pon(db, '+13050000001', 'Ana', 1, 'es', '', ['01-14', 'mama']);
  twilio = () => null; await vuelta(env, T(MED)); await vuelta(env, T(MED) + 6e5);
  assert.equal(salio.filter(x => x.esT).length, 1); assert.equal(db.prepare('SELECT estado FROM avisos').get().estado, 'dudoso');
  ({ db, env } = armar('sms')); pon(db, '+13050000001', 'Ana', 1, 'es', '', ['01-14', 'mama']);
  twilio = () => [429, { code: 20429 }]; await vuelta(env, T(MED)); twilio = () => [201, { sid: 'S' }]; await vuelta(env, T(MED) + 6e5);
  assert.equal(db.prepare('SELECT estado FROM avisos').get().estado, 'enviado');
  ({ db, env } = armar('sms')); pon(db, '+13050000001', 'Ana', 1, 'es', '', ['01-14', 'mama']);
  twilio = () => [400, { code: 21610 }]; await vuelta(env, T(MED)); assert.ok(db.prepare('SELECT baja FROM clientes').get().baja);
});
await ok('si una floristería falla, las demás siguen', async () => {
  const { env } = armar('sms', { TWILIO_ABBA: '', MODO_GABY: 'sms', TWILIO_GABY: TW }), g = base(); env.GABY = D1(g);
  pon(g, '+13050000009', 'Eva', 1, 'es', '', ['01-14', 'mama']); await vuelta(env, T(MED));
  assert.equal(salio.filter(x => x.esT).length, 1); assert.match(salio.find(x => x.esT).Body, /^Gaby Flowers:/);
});
await ok('tope por vuelta', async () => {
  const { db, env } = armar('sms'); for (let i = 10; i < 50; i++) pon(db, '+130500000' + i, 'Ana', 1, 'es', '', ['01-14', 'mama']);
  await vuelta(env, T(MED)); assert.equal(salio.length, 15);
  for (let i = 1; i < 4; i++) await vuelta(env, T(MED) + i * 6e5); assert.equal(salio.length, 40);
});
await ok('nadie puede meter enlaces en el mensaje', () => {
  const t = texto({ negocio: 'ABBA Roses', nombre: 'http://malo.com', quien: 'gana en malo.com', fecha: '01-14', idioma: 'es' });
  assert.ok(!/malo/.test(t), t); assert.match(t, /^ABBA Roses: ¡Hola! El 14 de enero es un cumpleaños especial\./);
});
await ok('respuestas: firma, SÍ, STOP, START', async () => {
  const { db, env } = armar('sms'), tel = '+13050000001'; const hoy = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  pon(db, tel, 'Ana', 1, 'es', '', ['01-14', 'mama']); db.prepare("INSERT INTO avisos (telefono, dia, quien, estado, creado) VALUES (?,?,'mama','enviado','')").run(tel, hoy);
  const url = 'https://x.workers.dev/sms/abba';
  const manda = (Body, buena = true) => { const c = { Body, From: tel, To: '+1' }; const f = createHmac('sha1', buena ? 'tok' : 'otro').update(url + Object.keys(c).sort().map(k => k + c[k]).join('')).digest('base64'); return w.fetch(new Request(url, { method: 'POST', headers: { 'x-twilio-signature': f, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(c).toString() }), env); };
  assert.equal((await manda('STOP', false)).status, 403); assert.equal(db.prepare('SELECT baja FROM clientes').get().baja, '');
  assert.match(await (await manda('Sí, por favor')).text(), /Qué bueno/); assert.match(salio.at(-1).text, /Ana.*respondió/); assert.equal(db.prepare('SELECT respuesta FROM avisos').get().respuesta, 'Sí, por favor');
  assert.ok(!/<Message>/.test(await (await manda('Sí')).text()));
  await manda('Stop.'); assert.ok(db.prepare('SELECT baja FROM clientes').get().baja);
  await manda('START'); assert.equal(db.prepare('SELECT baja FROM clientes').get().baja, '');
  assert.equal((await w.fetch(new Request('https://x.workers.dev/sms/nadie', { method: 'POST' }), env)).status, 404);
});
console.log(`\n${n} pruebas pasaron\n`);
for (const [idioma, quien] of [['es', 'esposa'], ['en', 'esposa'], ['es', 'prima']]) console.log(texto({ negocio: 'ABBA Roses', nombre: 'Carlos Ruiz', quien, fecha: '01-14', idioma }), '\n');
