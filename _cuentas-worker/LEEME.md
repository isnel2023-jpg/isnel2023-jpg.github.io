# Lion Cuentas (servidor)

Worker de Cloudflare para lionsystemsgroup.com/cuentas. Gratis: Cloudflare Workers + KV (plan free), Plaid Trial, bot de Telegram.

Publicar:
1. `npx wrangler kv namespace create DB` y pegar el id en wrangler.toml
2. `npx wrangler deploy`
3. (opcional) subir el historial: `npx wrangler kv key put tx --path historial.json --binding DB --remote`

Las llaves de Plaid, el token del bot y la contraseña se ponen desde el panel (Ajustes); quedan guardadas en KV, nunca en este repo.
