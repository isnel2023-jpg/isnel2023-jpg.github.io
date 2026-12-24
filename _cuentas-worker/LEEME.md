# Lion Cuentas (servidor)

Worker de Cloudflare para lionsystemsgroup.com/cuentas. Gratis: Cloudflare Workers + KV (plan free), Plaid Trial, bot de Telegram.

Publicar:
1. `npx wrangler kv namespace create DB` y pegar el id en wrangler.toml
2. `npx wrangler deploy`
3. (opcional) subir el historial: `npx wrangler kv key put tx --path historial.json --binding DB --remote`

Las llaves de Plaid, el token del bot y la contraseña se ponen desde el panel (Ajustes); quedan guardadas en KV, nunca en este repo.

## ABBA Cuentas (cuentas.abbaroses.com)

Mismo `worker.js`, publicado como otro servidor (`BRAND = "abba"`), con base, contraseña y bot propios. No comparte datos con Lion.

1. `npx wrangler kv namespace create ABBA_CUENTAS_DB` y pegar el id en `wrangler.abba.toml`
2. `npx wrangler deploy -c wrangler.abba.toml` (sube el servidor y el panel de `abba-panel/`; `app.js` y `app.css` se copian de `cuentas/`)
3. Entrar de una vez a crear la contraseña: hasta que exista, la crea quien entre primero

abbaroses.com/cuentas lleva a cuentas.abbaroses.com. La tienda (Cloudflare Pages) no se modifica.

Los links de las hojas de órdenes, el correo y los números de cuenta se ponen desde el panel (Ajustes); quedan en KV, nunca en este repo.
