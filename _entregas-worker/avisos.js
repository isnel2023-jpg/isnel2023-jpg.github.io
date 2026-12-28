// Avisos al celular (Web Push): firma VAPID (RFC 8292) y mensaje cifrado aes128gcm (RFC 8291). Sin librerías.
const enc = new TextEncoder();
const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const de64 = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const junta = (...xs) => { const r = new Uint8Array(xs.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of xs) { r.set(x, i); i += x.length; } return r; };
const EC = { name: "ECDH", namedCurve: "P-256" }, ES = { name: "ECDSA", namedCurve: "P-256" };

export async function crearLlaves() {
  const k = await crypto.subtle.generateKey(ES, true, ["sign", "verify"]);
  return { publica: b64u(await crypto.subtle.exportKey("raw", k.publicKey)), privada: await crypto.subtle.exportKey("jwk", k.privateKey) };
}
// Solo se aceptan los servicios de avisos de los navegadores, para que nadie use el servidor para llamar a otro sitio
export function altaValida(s) {
  try {
    const u = new URL(s.endpoint), h = u.hostname;
    return u.protocol === "https:" && !u.port && (h === "fcm.googleapis.com" || /\.(push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(h)) && de64(s.keys.p256dh).length === 65 && de64(s.keys.auth).length === 16;
  } catch (e) { return false; }
}
async function hkdf(sal, clave, info, n) {
  const k = await crypto.subtle.importKey("raw", clave, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: sal, info }, k, n * 8));
}
export async function cifrar(sub, texto) {
  const suya = de64(sub.keys.p256dh), auth = de64(sub.keys.auth), sal = crypto.getRandomValues(new Uint8Array(16));
  const par = await crypto.subtle.generateKey(EC, true, ["deriveBits"]), mia = new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey));
  const comun = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", suya, EC, false, []) }, par.privateKey, 256));
  const ikm = await hkdf(auth, comun, junta(enc.encode("WebPush: info\0"), suya, mia), 32);
  const llave = await crypto.subtle.importKey("raw", await hkdf(sal, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(sal, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const cuerpo = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, llave, junta(enc.encode(texto), new Uint8Array([2]))));
  return junta(sal, new Uint8Array([0, 0, 16, 0, 65]), mia, cuerpo);
}
// Devuelve el estado que contesta el servicio: 404 y 410 quieren decir que ese celular ya no recibe avisos
export async function mandar(sub, llaves, datos, segundos) {
  const k = await crypto.subtle.importKey("jwk", llaves.privada, ES, false, ["sign"]);
  const jwt = [{ typ: "JWT", alg: "ES256" }, { aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://lionsystemsgroup.com" }].map((x) => b64u(enc.encode(JSON.stringify(x)))).join(".");
  const firma = b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, enc.encode(jwt)));
  const r = await fetch(sub.endpoint, { method: "POST", redirect: "manual", headers: { authorization: `vapid t=${jwt}.${firma}, k=${llaves.publica}`, "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(segundos), urgency: "high" }, body: await cifrar(sub, JSON.stringify(datos)) });
  return r.status;
}
