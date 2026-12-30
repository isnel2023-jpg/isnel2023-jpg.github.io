# Avisos de cumpleaños

El cliente anota en el formulario a quién le regalaría flores y la fecha. Unos 5 días antes del cumpleaños, este
worker le avisa y le ofrece un ramo. Es el mismo para todas las floristerías; cada una tiene su propia base de clientes.

Este repo es público: aquí no van claves, teléfonos ni datos de clientes.

## Reglas

- Solo a quien aceptó los mensajes (`acepta = 1`) y no se dio de baja.
- Un aviso por persona y por año. Si alguien se registra tarde, le llega hasta 2 días antes.
- De 12 p. m. a 6 p. m., hora de la floristería.
- Si Twilio no contesta, el aviso queda `dudoso` y no se repite: es preferible perder uno que mandar dos.
- STOP, BAJA, CANCELAR y parecidos dan de baja al cliente en su lista.
- Cualquier otra respuesta le llega al vendedor por Telegram. La primera que empieza con SÍ recibe una respuesta automática.

## Modos (`MODO_<BASE>` en `wrangler.toml`)

- `prueba`: no manda nada, solo cuenta en los registros de Cloudflare. Así arranca.
- `vendedor`: al vendedor le llega por Telegram el mensaje escrito y un botón de WhatsApp. No usa Twilio.
- `sms`: al cliente le llega solo por mensaje de texto. Pide la campaña de Twilio aprobada y un número.

## Publicar

1. Poner los ID de las bases en `wrangler.toml` (`npx wrangler d1 list`).
2. Una sola vez por base: `npx wrangler d1 execute clientes-abba --remote --file=avisos.sql` (igual para gaby y ruiz).
3. Secretos con `npx wrangler secret put`: `TELEGRAM_TOKEN` (un bot nuevo de BotFather, solo para esto);
   `CODIGO_<BASE>` (letras y números, 12 o más); para `sms`, `TWILIO_<BASE>` = `{"cuenta":"AC…","token":"…","servicio":"MG…"}`.
4. Poner la dirección del worker en `DIRECCION` y `npx wrangler deploy`. A los 10 minutos el bot ya contesta.
   Cada vendedor abre una vez `https://t.me/<bot>?start=<CODIGO_ de su floristería>`. Para salir: `/salir`.
5. Para `sms`: en el servicio de mensajes de Twilio, mensajes entrantes (POST) a
   `https://<dirección del worker>/sms/abba` (o `gaby`, `ruiz`).

Antes de cambiar de `prueba` a otro modo, borrar los cumpleaños de prueba de la tabla `fechas`.

## Sumar una floristería

1. Crear su base D1 con las tablas `clientes`, `fechas` y `avisos`, y su formulario de registro.
2. Agregar una línea en `negocios.js` y su bloque `[[d1_databases]]` y `MODO_…` en `wrangler.toml`.
3. Secretos `CODIGO_…` y, para `sms`, `TWILIO_…` con su propia cuenta de Twilio.

## Pruebas

`node prueba.mjs` (Node 22 o más). Usa una base en memoria y no manda nada.
