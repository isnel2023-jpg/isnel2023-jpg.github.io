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

Los datos privados no van en el repo. Se escriben en el panel (Entregas > Ajustes) o con un secreto
que el servidor aplica una sola vez cada vez que cambia (solo toca los campos que trae):

```
npx wrangler secret put INICIAL
{"base":"…","clave":"…","contactos":{"gaby":[{"nombre":"…","tel":"…"}],"abba":[{"nombre":"…","tel":"…"}]}}
```

## Cómo funciona

- **Órdenes:** cuando alguien tiene abierto un portal, el servidor lee las órdenes con la sesión de esa persona
  (`POST /sync`). Entran las de Gaby Flowers y ABBA Roses que llevan delivery; no entran los eventos ni las de Houston.
  Además, cada 5 minutos y cuando el repartidor mira su ruta, se leen solas de la base de los portales (`traerSolas`,
  binding `DB`, solo SELECT). Así entran también las del chat de órdenes, sin nadie conectado.
- **Entregada:** el repartidor la marca y el portal que esté abierto la guarda como entregada en la orden.
- **Cobro a Gaby Flowers:** se cobran las millas (solo ida) que el vendedor escribe al crear la orden, por la
  tarifa. Se congela al entregar. Si la orden no trae millas, se usan las del mapa.
- **Calendario al crear la orden:** `POST /agenda/consulta` devuelve el día por horas con las entregas de las dos
  empresas y dice en qué horas la nueva se une sola a una ruta. Se pinta en los huecos `[data-ecal]` de las hojas.
- **Qué sale junto:** solo entregas pedidas con hasta `juntar` minutos de diferencia (60) y cerca o para el mismo lado.
  Si no, el repartidor vuelve al taller a ayudar y sale otra vez a tiempo para la siguiente.
  No se cruza la ciudad de una punta a otra (más de 3 × `cerca`) solo para ganar unos 15 minutos. Y la última salida se
  adelanta, hasta donde deja `temprano`, para volver al taller antes de `fin`: una de las 5 llega como a las 4:30.
- **Distancias:** sin clave de Google usa el buscador de direcciones del Censo y las rutas de OpenStreetMap (OSRM).
  Con la clave usa Google (Geocoding API y Routes API). Cada resultado se guarda para no pedirlo dos veces.
- **Millas del carro:** Workers AI lee el tablero en la foto; el repartidor confirma el número y se guardan los dos.
- **Aviso al cliente:** el repartidor toca un botón y se abre WhatsApp con el mensaje escrito (orden y minutos que
  faltan). No se manda solo: WhatsApp no lo permite sin su API de pago.
- **Avisos al repartidor:** `avisos.js` manda notificaciones al celular (Web Push) desde un cron de 5 minutos: cuántos
  deliveries hay, 30 y 10 minutos antes de salir, a la hora de salir, si va tarde y si entra uno nuevo. Las llaves
  se crean solas en el servidor. En iPhone solo funciona con el portal agregado a la pantalla de inicio.
- **Órdenes que deben dinero:** al llegar, el repartidor toma una foto del ramo y pregunta por el pago a los contactos de
  esa empresa (Ajustes). La foto sale también por el bot, con botones para cobrarle al cliente, "Ya pagó" y "Que reciba
  cash", y en el panel. "Ya entregué" aparece cuando responden, o cuando él marca lo que le dijeron por teléfono. El
  cash queda como pendiente hasta que diga que lo entregó a la persona puesta en Ajustes.
- **Horas de cada salida:** "Iniciar delivery", "Ya entregué" y "Llegué al warehouse" quedan en `viajes` con su hora y salen
  por Telegram a los chats que ven todo. El cron avisa si un paso lleva más de lo que da el mapa más `demora` (Ajustes).
- **Gasolina:** el repartidor la pide, el administrador toca "Ya se los di" y queda anotada.
- **Cambios de una orden ya subida:** el vendedor de Gaby toca "Avisar a Isnel" en el calendario (`POST /agenda/cambio`).
  Una dirección nueva pide las millas exactas otra vez, la ve el repartidor y queda como aviso en el panel hasta marcar "Visto".
- **Bot de Telegram (`telegram.js`):** se conecta en el panel, en Entregas > Bot de Telegram, con la clave de BotFather.
  Hay un enlace para cada quien (Lion ve todo; Gaby y ABBA ven lo suyo y, de la otra empresa, solo zona y hora). En un
  grupo donde ya está el bot, quien lo tiene enlazado en privado escribe /activar. Avisa
  deliveries nuevos, cancelados, entregados y con problema, con cuáles se unen, gasolina y turno, y manda el calendario
  antes y después del turno. Los avisos llevan el número de orden, la dirección completa y cuánto debe, solo para quien ve esa
  empresa. `POST /admin/telegram {ruta: "AAAA-MM-DD"}` manda en el momento la ruta de un día a los chats que ven todo. También agrega deliveries escritos o en nota de voz: Workers AI los lee, y solo se guardan
  cuando la persona toca "Agregar". Si después la orden se crea en el portal, queda una sola.
- **Fotos:** las de entregas y las del ramo al llegar se borran a los 90 días y las del tablero a los 400.

La cabecera del código del portal dice que se genera con `build/build.py`, que no está en este repo. Si se vuelve a
generar, hay que conservar `P.marcarEntregada`, `conEntrega`, los huecos
`data-ecal` y los campos Dirección, Quién recibe, Hora y Millas, y el
celular obligatorio cuando hay delivery.
