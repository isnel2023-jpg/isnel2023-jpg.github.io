# Lion Entregas

Servidor del portal del repartidor (`/repartidor/`) y de la parte de entregas de los portales (`/portal/entregas.js`).

- `worker.js`: servidor (Cloudflare Worker con una base propia, Durable Object `Entregas`).
- `rutas.js`: lee la entrega de cada orden y arma las rutas. Solo cálculo.
- `zips.js`: centro de cada ZIP del sur de Florida, para cuando el mapa no encuentra una dirección.

Este repo es público: aquí no van contraseñas, claves ni la dirección del taller. La contraseña del repartidor, la
dirección, los grupos de WhatsApp y la clave de Google Maps se ponen en el panel del administrador, en Entregas → Ajustes.

## Publicar

Va en la misma cuenta de Cloudflare que `lion-portal`, porque lee las órdenes por una conexión interna con ese worker.

```
cd _entregas-worker
npx wrangler deploy
```

Primero se publica el servidor y después la página. Para comprobar: `https://lion-entregas.lionsystems.workers.dev/ruta`
debe responder `Entra con tu contraseña.`

## Cómo funciona

- **Órdenes:** cuando alguien tiene abierto un portal, el servidor lee las órdenes con la sesión de esa persona
  (`POST /sync`). Entran las de Gaby Flowers y ABBA Roses que llevan delivery; no entran los eventos ni las de Houston.
- **Entregada:** el repartidor la marca y el portal que esté abierto la guarda como entregada en la orden.
- **Cobro a Gaby Flowers:** millas del taller al cliente por la tarifa. Se congela al entregar. "Solo ida" es el valor
  inicial; se cambia en Ajustes y vale para las entregas siguientes.
- **Distancias:** sin clave de Google usa el buscador de direcciones del Censo y las rutas de OpenStreetMap (OSRM).
  Con la clave usa Google (Geocoding API y Routes API). Cada resultado se guarda para no pedirlo dos veces.
- **Millas del carro:** Workers AI lee el tablero en la foto; el repartidor confirma el número y se guardan los dos.
- **Fotos:** las de entregas se borran a los 90 días y las del tablero a los 400.

La cabecera del código del portal dice que se genera con `build/build.py`, que no está en este repo. Si se vuelve a
generar, hay que conservar `P.marcarEntregada`, `conEntrega` y los campos Dirección, Quién recibe y Hora de "Subir orden".
