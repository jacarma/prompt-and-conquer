# Plan: MVP1, para que otros lo prueben

Estado a 10 de diciembre de 2026. Sustituye a las decisiones de `sandbox-plan.md` donde choquen (OpenClaw, Forgejo, acceso por la LAN).

## Progreso

- **Hito 0, hecho.** El agente ya no llega al bridge (red `pac-control`), token de emparejamiento en todas las rutas de la API y comprobación de `Host`. Móvil emparejado por QR el 6 de diciembre: primer encargo desde el móvil («Reloj flip 24h») de punta a punta, con el puerto.
- **Hito 1, hecho: OpenCode sirve.** Probado en el sandbox (OpenCode 1.19.6, DeepSeek V4 Flash): su herramienta de preguntas (opciones, descripción y respuesta libre), la lista de tareas con eventos propios (`todo.updated`), la actividad de cada herramienta con sus argumentos, permisos contestables, fin de turno (`session.idle`), salida JSON limitada a un esquema (para el arquitecto: sin herramientas, o lee ficheros antes de contestar), coste por mensaje, y login OAuth por la API (sin probar: no hay suscripción). Detalles: la primera petición de un OpenCode recién arrancado tarda ~30 s (prepara el proyecto); contestar a un permiso deja la petición HTTP abierta hasta que sigue la herramienta; descarga su catálogo de modelos de `models.opencode.ai` (en la lista blanca).
- **Hito 2, hecho.** `harness.ts` (tipos neutros), `opencode.ts` (el adaptador), traductor y encargos sin rastro de OpenClaw; OpenClaw y Forgejo fuera del sandbox. El proyecto es un repo git desnudo en un volumen (`/repo`), migrado de Forgejo con su historia. Cada encargo es una sesión nueva de OpenCode. Si un mensaje no llega, o tras un reinicio el agente ya no está con el encargo, sale una decisión para reintentar o descartar; descartar para al agente. Probado de punta a punta (`scripts/e2e.ts`): «Contador persistente», de encargo a edificio terminado con dos commits, en 34 s. Para desarrollar sin gastar: `scripts/fake-opencode.ts`.
- **Hito 5, hecho (sin el dibujo del barco).** `packages/preview` (supervisor: vigila `main`, construye cada commit en su carpeta, cambia de versión solo cuando la nueva funciona) y `preview` en el sandbox. Publicado en `:8081` por Caddy tras una puerta del bridge: pase de un solo uso → cookie `HttpOnly` del origen del puerto. Estado en el mundo (`game:port`) y tarjeta del puerto en «Explorar». Probado en el sandbox con el proyecto real (la vitrina y el contador). Si la versión que dejó un edificio no arranca, sale una decisión en ese edificio para que su agente lo arregle (una mejora con el error y el log). Falta: el puerto y los barcos en el mapa.
- **Hito 8, hecho.** El arquitecto es el modelo del agente por defecto (`modelArchitect`, por `harness.choose()`: salida JSON de OpenCode con todas las herramientas apagadas menos la que la devuelve). Base, emblema, segundo emblema para variedad y reloj, en una pregunta (~2 s). La obra ya no espera al arquitecto. El clasificador dedicado sigue como opción.
- **Hito 3, hecho (ver «Puerto de GitHub»).** Antes: «solo en mi máquina» (el repo desnudo) y el repo de origen opcional (GitHub, GitLab): un hook copia `main` en cada push, sin forzar, con un token de un solo repo; las tarjetas enlazan a sus commits. Falta: abrirlo desde el juego como el puerto de GitHub, con sus comprobaciones (repo vacío, sin secretos, permisos del token), y mover la copia al bridge (hoy el token está en el contenedor del agente). «Traer una copia» sale de MVP1.
- **Hito 6, hecho.** Emparejar por QR (`scripts/pair.ts`, con la clave pública para cifrar), probado con un móvil; el aviso del nivel de acceso está en los ajustes. Tailscale sale de MVP1 (ver «Más adelante»); su perfil del compose se queda, sin probar.
- **Hito 9, en parte.** `LICENSE` (MIT) e `INSTALL.md`. Falta: cámara y vídeo.
- **Puerto cerrable y en el mapa, hecho.** «Cerrar el puerto» en su tarjeta (el supervisor para el servidor y borra la versión; el mundo olvida el puerto). En el mapa: torre de vigía en la costa y su velero; tocarlo abre la tarjeta.
- **Mundos, hecho.** Cada mundo con su repo (`/repo/w/<id>`), el clon del agente (`/workspace/<id>`), su historia, encargos y sesiones (`/data/worlds/<id>`) y su mapa (semilla propia). El bridge escribe el mundo actual en un volumen que el agente solo lee (`/ctl/world`); el contenedor del agente lo sigue y reinicia OpenCode allí; el puerto sirve `/repo/current`. Cambiar de mundo reinicia el bridge y el juego recarga (en todos los dispositivos). Lo de antes es «Mundo 1», con su historia y su mapa. Se entra tocando el nombre del proyecto, arriba.
- **Puerto de GitHub, hecho y probado con un repo de verdad** (10 de diciembre, desde el móvil). Se abre desde «Explorar»: el juego guía para crear un repo vacío y un token *fine-grained*. Basta con pegar el token: el repo es el único al que llega (GitHub le añade solo el permiso «Metadata», de lectura, que deja listarlo); si llega a varios, el juego los ofrece en una lista con un aviso (el token puede escribir en todos). Comprueba el token (llega al repo, no es clásico, no lee secretos ni administra) y que el repo esté vacío o con una historia que el mundo ya tiene. Copia cada `main` nuevo sin forzar, desde el bridge; el token, en `/data/worlds/<id>/github.json` (600). Solo el bridge sale a GitHub (IP fija y regla en squid); el agente no. El hook y las variables `PAC_UPSTREAM_*` se han ido. Los secretos desde el móvil viajan en una *sealed box* con la clave pública del QR (`seal.ts` en cliente y bridge); en claro, solo desde este ordenador.
- **Ajustes e inglés, hecho.** Diccionario compartido en `packages/protocol/src/i18n.ts` (la clave es el texto en español); `t()` en el cliente, `tr()` en el bridge; la página se traduce al cargar. Tests que fallan si algún texto se queda sin inglés. En inglés, a cada mensaje al agente se le añade que escriba en inglés (sus instrucciones siguen en español). Engranaje arriba: idioma, proveedor (DeepSeek, Anthropic, OpenAI, OpenRouter), su clave (cifrada desde el móvil; el bridge se la da a OpenCode con `PUT /auth`), modelo (del catálogo de OpenCode, solo los que usan herramientas) y el aviso de acceso (hito 6). Si ningún proveedor tiene clave, se abre solo al entrar. Modelo e idioma en `/data/settings.json`; `PAC_MODEL` queda como valor por defecto.
- **README de instalación en inglés, hecho:** `INSTALL.md`.
- **`start.sh` y proveedores, hecho (suscripciones sin probar).** `./start.sh` instala, arranca y abre el juego emparejado (QR para el móvil con `--phone`). Proveedores con `./start.sh --provider`: el agente parado, el inicio de sesión de OpenCode en un contenedor aparte (`signin`) con salida directa, y luego solo los dominios de los proveedores con sesión en el proxy (`providers.tsv` → `squid/allowlist.active.txt`). Las claves ya no van en el compose ni en el juego; ⚙ elige el modelo y el idioma. Si la sesión del proveedor falla, aviso en el juego.
- **La nave ayuntamiento, hecho.** Nave nodriza aterrizada en el campamento (formas simples); los drones de cuadrilla salen de ella y vuelven.
- **Varios agentes en paralelo, hecho (sin probar con encargos de verdad).** Un clon por dron (`/workspace/<mundo>--dron-N`, los crea el contenedor del agente según `/ctl/drones`); un solo OpenCode con una instancia por carpeta (`?directory=`) y todos sus eventos por `/global/event`. Los encargos van a un dron libre o esperan en la nave («NAVE · N EN COLA»); un dron por edificio. Cada agente hace `git pull --rebase` antes de subir y resuelve los conflictos; si no puede, pregunta. Límite en ⚙ (1 a 4, 2 por defecto).
- **Encargos en varias obras, hecho (sin probar con encargos de verdad).** El agente recibe la lista de edificios y puede partir su plan en «PARTES:», cada una en un edificio nuevo o existente; el juego las convierte en obras propias, ya acordadas, cada una con su dron (o en la cola). Los subagentes de un agente salen como drones ayudantes en su edificio. Cada clon firma sus commits como su dron, y una obra solo está construida con commits nuevos de su dron.
- **Normas del mundo, hecho.** El `AGENTS.md` de la raíz del repo es del jugador (OpenCode lo lee solo); las normas del juego siguen aparte (`/etc/pac/AGENTS.md`). Se edita tocando la nave: «Sencillo» (arquitectura, lenguaje, linters, tests, librerías, escrito como un bloque entre marcadores que guarda las elecciones) o «Texto» (el fichero entero; lo de fuera del bloque no se toca). Cada cambio es un commit de «jugador» en `main` (el bridge escribe en el repo solo para esto). Un mundo nuevo empieza con las de partida: un módulo por funcionalidad, el escaparate, reorganizar solo lo que se toca y sale barato. El escaparate (la entrada: `index.html`, arranque, estilos globales) está en las normas del juego.
- **Mundos en paralelo, hecho (sin probar con encargos de verdad).** Todos los mundos funcionan a la vez: un solo bridge con un `runtime` por mundo (su agente, encargos, cola, puerto de GitHub) y un solo OpenCode para todos (una instancia por carpeta; cada mundo solo atiende los eventos de sus carpetas). Las rutas de cada mundo van bajo `/w/<id>/`. Un mundo se despierta al mirarlo o si tiene encargos sin terminar, y se duerme tras 10 minutos sin nadie mirando y sin nada en marcha (OpenCode suelta sus carpetas con `/instance/dispose`). Límite de drones por mundo. El juego abre en la pantalla de mundos (una tarjeta por mundo con edificios, obras en marcha, decisiones y última actividad, y una para fundar uno nuevo); el nombre del mundo, arriba, vuelve a ella. Un solo puerto de vista previa: sigue al último mundo que se mira (y solo cuenta lo que diga de los commits de ese mundo).
- **Cámara en perspectiva, hecho:** campo de visión de 22°, inclinada 40° y girada 15° (a 45° los edificios se tapaban; a 0° quedaba plano). `?yaw=` para probar otros giros.
- **Terreno, hecho (se para aquí).** Mapa más pequeño (48×64, un cuarto del de antes). Las alturas de las casillas pasan a un campo continuo (`heightfield.ts`: núcleo plano, rampas rectas, ríos como cauces) que `delatin` convierte en una sola malla de triángulos de color liso (`landmesh.ts`), con una pared de tierra en el borde. Árboles y rocas del Nature Kit de Kenney (CC0) solo sobre terrazas. El río nace al pie de la cordillera. En `pnpm dev`, una pulsación larga reporta el triángulo a `apps/client/.reports/terrain.jsonl`. Muestras sin móvil: `scripts/shot.sh` (Chrome sin pantalla). Pendiente menor, fuera de MVP1: arena en la costa.
- **Catálogo de edificios ampliado, hecho.** Ids en inglés (los modelos eligen mejor en inglés; el jugador no los ve): 11 tipos de edificio (nuevos: cohete, hangar, antena, laboratorio y torre de vigía de piedra, del Space Kit y el Pirate Kit) y unos 200 emblemas de 9 kits de Kenney (comida, espacio, naturaleza, vehículos, trenes, barcos, piratas, castillo). Descripción solo para los tipos de edificio y los emblemas ambiguos; etiquetas en español e inglés para las palabras clave. Los mundos de antes se migran una vez al arrancar el bridge (copia en `*.v1`). El clasificador opcional pregunta por rondas de 50. Cada modelo se descarga solo cuando un edificio lo usa.
- **Pulido del 10 de diciembre, hecho.**
  - **Etiquetas:** a la altura de la fachada, del lado de la cámara (`?labels=floor|facade|roof`); si dos chocan, solo se ve la más cercana, y la oculta no recoge toques.
  - **Dónde va cada edificio** (`packages/protocol/src/sites.ts`, lo elige el bridge): tierra llana libre lo más cerca del campamento, a 3 casillas de los demás; primero el claro, luego prados y bosque (los árboles bajo un edificio se esconden). `worldgen.ts` pasa al protocolo para que el bridge vea el mismo mapa.
  - **Mejoras sin edificios de más:** si el plan de una mejora inventa ids de obra, sus partes van al edificio del mismo nombre o al que se mejora, una por edificio. Probado: un encargo con dos edificios nuevos sale bien.
  - **Drones:** trabajan rodeando la caja del edificio (más un margen), por las caras que miran a la cámara, sin atravesarlo.
  - **Catálogo:** modelos centrados (las piezas del Space Kit traen el origen desplazado), laboratorio redondo de verdad (cuatro cuartos), más hangares, la antena pasa a ser emblema y su base es una «torre técnica». Emblemas nuevos: el monitor del Space Station Kit como «ordenador» y 16 muebles del Furniture Kit (portátil, cama, sofá, nevera, lavadora, radio…).
  - **Aterrizaje de la nave nodriza** (hito 7, en lugar del barco fundador): evento `game:world_founded` al fundar un mundo; si el mundo tiene menos de 2 minutos, la nave baja del cielo, levanta polvo, enciende sus luces y baja la rampa (~5 s); un toque lo salta. Probado en el móvil.
- **Pendiente para MVP1:**
  - **Por hacer:** el mapa edificio ↔ ficheros (de los commits de cada dron; el escaparate como edificio propio; la lista con sus ficheros al planear las partes); el hito 4 (CI en verde, ya hay un repo de GitHub de verdad para probarlo); acabado de cámara y vídeo (hito 9, con la pantalla delante).
  - **Hecho pero sin probar de verdad:** varios drones y mundos en paralelo (basta una sesión real con 2 drones en 2 mundos); las suscripciones; instalar en una máquina limpia con `INSTALL.md` y `./start.sh` (solo se ha probado en el Mac de desarrollo).
  - **Antes de que lo pruebe otro:** `PAC_BIND` ya es `127.0.0.1` por defecto; solo el `.env` local lo abre a la Wi-Fi.
  - Lección: un «sigue» sin contexto a un agente en una sesión nueva lo pone a hacer cosas por su cuenta (empezó a pulir el Tetris sin que nadie se lo pidiera; se paró antes de subir nada). Reintentar manda ahora el mensaje original del encargo.

## Preguntas abiertas (para hablar)

- **El puerto en el mapa, sin ver:** torre de vigía en la casilla de la costa y un velero (en el muelle con la versión lista, mar adentro mientras se construye, escorado si falla). Tamaños y posiciones a ojo; si la casilla de la costa es colina o bosque, la torre puede quedar hundida o tapada.
- **Pases del puerto:** cerrar y volver a abrir el puerto no invalida las cookies de los móviles que ya entraron (se derivan del token de emparejamiento). ¿Bien así, o cerrar debe echar a todos?

- **Lo que sigue en español aunque elijas inglés:** el estudio de edificios (herramienta nuestra), la demo del simulador, lo que ya está en la historia de un mundo (se escribió en su idioma) y las instrucciones del agente (`AGENTS.md`). ¿Traducimos algo de esto?
- **Suscripciones sin probar:** ChatGPT, Copilot, OpenCode Go y los planes de GLM, Kimi, Qwen y MiniMax entran por `./start.sh --provider`, pero no he podido iniciar sesión con ninguna (son tuyas). Los dominios de renovación de `providers.tsv` son los que conozco: si una falla al renovar, `./scripts/blocked.sh` dirá cuál falta.
- **Colaboradores y secretos del repo:** con un token de solo «Contents» no se pueden leer, así que no se comprueban; se comprueba que el token no pueda más. Basta con pedir un repo nuevo.

## Objetivo

Que alguien que no somos nosotros pruebe en su máquina, con su propia clave, la experiencia central: **dar órdenes a un agente desde el móvil y ver crecer la ciudad**, con preguntas, progreso honesto y un edificio que se puede visitar. Todo lo que no ayude a eso queda fuera de MVP1.

## Decisiones

### Seguridad y acceso
- **Un solo perfil: Sandbox** (el de ahora). El agente vive en una red aislada; solo sale por el proxy con lista blanca. Los perfiles Rápido y Estricto, más adelante.
- **El bridge, fuera del alcance del agente.** Hoy el contenedor del agente puede llamar a `http://pac-bridge:8080` (comprobado: `GET /buildings.json` responde 200), así que podría darse órdenes, cambiar el ajuste del estudio o leer el historial. El bridge se conecta al harness, pero su HTTP solo escucha en la red del edge.
- **Token en todas las rutas y comprobación de `Host`** (contra *DNS rebinding*). El token nunca va en una cookie: va en el almacenamiento del juego y en una cabecera, para que la vista previa (otro puerto) no lo reciba.
- **Acceso al juego, de menos a más abierto:**
  1. **Esta máquina** (por defecto).
  2. **Mi Wi-Fi**, con emparejamiento por QR: lo normal para jugar con el móvil en casa. Aviso: HTTP sin cifrar; en una Wi-Fi compartida, cualquiera puede leer el token y lo que se juega.
  - Internet abierto: no. Jugar fuera de casa (Tailscale), más adelante.
- **Los secretos nunca viajan en claro.** En una IP de la Wi-Fi no hay certificado real posible sin un dominio (Tailscale, Plex y Synology lo resuelven con uno suyo), así que se cifran en el navegador:
  - al instalar, el bridge genera un par de claves X25519; la privada no sale de su volumen;
  - **la pública va en el QR** (tras `#`, junto al token de emparejamiento): llega al móvil por la pantalla, no por la red, así que nadie en la Wi-Fi puede cambiarla;
  - el móvil cifra cada secreto (clave del proveedor, token de GitHub) en una *sealed box* antes de mandarlo; solo el bridge la abre, y el móvil no guarda nada con que leer lo enviado;
  - en HTTP el navegador no da `crypto.subtle`: `@noble/curves` y `@noble/ciphers` (pequeñas, auditadas, sin dependencias);
  - protege de quien escucha la Wi-Fi, no de quien la manipula (podría servir otra página que copie el secreto antes de cifrarlo; eso solo lo arregla HTTPS). (El aviso al escribir el token en el móvil se quitó: el token es de un repo nuevo y vacío.) En el ordenador (`localhost`) no hace falta nada de esto.
- La vista previa es **exactamente tan abierta como el juego**, con el mismo emparejamiento.

### Harness y modelos
- **OpenCode** detrás de una interfaz `Harness` en el bridge (enviar orden, recibir eventos, contestar preguntas y aprobaciones, parar). **OpenClaw se retira** cuando OpenCode funcione.
- **Proveedores:** cualquier API compatible con OpenAI, Anthropic, y OpenCode Go/Zen (todo son claves). **Copilot y ChatGPT Plus/Pro** (suscripciones con login en OpenCode) en cuanto el spike confirme que el login funciona desde el contenedor. **Nunca Claude Pro/Max**: Anthropic no permite usar esas suscripciones en herramientas de terceros.
  - Aviso en la configuración: el login de una suscripción se guarda dentro del contenedor del agente, igual que la clave de API; pero va ligado a la cuenta personal del jugador.
- **El arquitecto** usa la misma clave que el agente, con respuesta JSON limitada a los ids del catálogo. Si el proveedor es una suscripción, la pregunta pasa por el propio OpenCode (si admite formato estructurado) o se usan palabras clave. El **clasificador dedicado** (formato Featherless, ya hecho) queda como opción en la configuración por si va lento.
- **La obra aparece al instante**, como andamio; el aspecto llega cuando contesta el arquitecto.

### Repos
- **Todo mundo nace local**: un repo git desnudo en un volumen, sin cuenta ni token. **Forgejo se retira.**
- **El puerto de GitHub** (desde «Explorar», junto al puerto de pruebas): da al mundo un remoto. El juego guía al jugador para crear un repo **vacío** en GitHub y un token *fine-grained* de ese repo con solo **Contents**; los escribe en el móvil (cifrados, ver «Seguridad y acceso») o en el ordenador. Desde entonces, cada commit nuevo en `main` se copia allí, sin forzar nunca. El agente no escribe workflows.
  - El juego comprueba al abrirlo que el repo está vacío (o tiene la misma historia), sin otros colaboradores ni secretos, y que el token no puede más.
  - **La copia la hace el bridge**, no el contenedor del agente: el token no está nunca donde corre código del agente.
- **Ni conectar ni traer proyectos existentes en MVP1**: que nadie conecte un repo importante creyendo que esto está listo para producción.

### Terminado y vista previa
- **Terminado** = CONSTRUIDO + commit nuevo en `main` + **CI en verde, si el repo tiene CI**. Si sale rojo, el log vuelve al dron.
- **El puerto (vista previa local).** «Explorar» lo construye la primera vez. Desde entonces, **cada commit nuevo en `main`** (un edificio, un «Mejorar» o un push del jugador) lo reconstruye:
  - un contenedor de vista previa, en la red aislada y sin secretos, extrae el último commit de `main` del espacio de trabajo del agente (montado en solo lectura), instala, construye y arranca;
  - tres casos: `index.html` (ficheros estáticos), `package.json` (`build` si existe, luego `start` o `dev`, con `PORT`), o `.pac/preview.json` que escribe el agente;
  - toolchains de MVP1: Node, Python y estático; el resto, «sin vista previa para este tipo de proyecto»;
  - una sola vista previa, en su propio puerto (`:8081`); el botón «Visitar» de cada edificio abre su ruta si el agente la indica;
  - en el mapa: caja hasta el puerto → barco al horizonte mientras se construye de verdad → vuelve con bandera (URL) o con humo (log al dron). Si llegan varios cambios, solo zarpa el último.
  - nombre: «Explorar» o «Abrir el puerto», no «Abrir al mundo», hasta que haya destinos públicos.

### Producto
- **Mundos:** el juego abre en la pantalla de mundos (una tarjeta por mundo y una para fundar otro). **Todos funcionan a la vez**: cada mundo tiene su repo, sus clones, su historia de eventos, sus encargos y su límite de drones; mirar otro mundo no para el anterior. Una sola vista previa, la del mundo que se mira. Animación de llegada: la nave nodriza aterriza en el campamento (hecho).
- **Idiomas:** inglés y español, a elegir en la configuración.
- **Instalación:** `git clone` + `docker compose up` + pantalla de configuración. Docker obligatorio. Probado en macOS y Linux; Windows solo con WSL, sin prometerlo.
- **Cámara y aspecto:** perspectiva y terreno con el estilo del Nature Kit de Kenney (hecho).
- **Nombre:** Prompt & Conquer. **Licencia:** MIT (los modelos de Kenney son CC0).

## Hitos, en orden

0. **Arreglos de seguridad ya** (valen para lo que hay hoy): bridge fuera de la red de agentes; token y comprobación de `Host`; volver a `PAC_BIND=127.0.0.1` cuando no se pruebe con el móvil.
1. **Spike de OpenCode** (decide el resto): preguntas al jugador con opciones y texto libre, progreso por pasos (su lista de tareas), actividad de herramientas para la etiqueta del dron, contestar aprobaciones, login de Copilot/ChatGPT desde el contenedor, salida estructurada para el arquitecto.
2. **Interfaz `Harness` + adaptador de OpenCode**; retirar OpenClaw.
3. **Repos:** solo local (hecho) y el puerto de GitHub, con sus comprobaciones y la copia desde el bridge; retirar Forgejo.
4. **CI en verde como condición de terminado**, con el log de vuelta al dron: solo con el puerto de GitHub abierto; si no da tiempo, más adelante.
5. **El puerto:** contenedor de vista previa, supervisor, «Visitar», barcos.
6. **Acceso:** emparejamiento por QR (Wi-Fi), con su aviso; la clave pública del bridge en el QR.
7. **Configuración y mundos:** pantalla de configuración (clave y proveedor, acceso), pantalla de mundos, llegada del barco, inglés.
8. **Arquitecto:** misma clave con JSON limitado, andamio inmediato, clasificador opcional.
9. **Acabado:** cámara, README de instalación, `LICENSE` (MIT), vídeo de demostración.

## Condiciones duras

- **Antes del primer destino que necesite un secreto** (Vercel, Hetzner…) hay que diseñar la entrega (ver abajo). Un agente que escribe workflows en un repo con secretos puede robarlos.
- **Nunca se borra ni se reemplaza nada con datos** sin una decisión explícita del jugador.

## Más adelante (pensado, no para MVP1)

- **Publicar al mundo desde el puerto:** un barco por destino, con su bandera. Empezando por GitHub Pages.
- **Entrega segura:** un meta-workflow nuestro (`pac/deliver`, fijado por commit) lee `.pac/delivery.json`. La construcción va **sin secretos**; los **entregadores** (Pages, Vercel, Releases, imágenes, npm…) solo suben artefactos. Cada uno tiene sus secretos fijos en su propio *environment* y destinos que configura el jugador. Si falta un secreto, la entrega queda esperando, no falla.
- **Aduana:** un esquema determinista y luego un juez con respuesta cerrada, que solo puede rechazar o escalar. Un **agente de entrega** separado no lee nunca contenido no fiable.
- **Necesidades en vez de infraestructura:** el constructor declara `postgres`, `bucket`… Nuestros módulos de OpenTofu las montan, con el estado cifrado fuera del repo; el jugador aprueba el plan. Antes de inventar formato, mirar **Score** (score.dev); para servidor propio, **Kamal** o Coolify.
- **Perfiles:** Rápido (un contenedor, sin aislar) y Estricto (ramas, PRs, protección de `main`, aprobaciones).
- **Varios entornos** (staging y producción con «Publicar»), binarios, macOS (VM), Terraform con roles mínimos.
- **Operación:** salud e incidentes en el mapa, soporte (visitantes con peticiones; las respuestas siempre las aprueba el jugador), ventas (Stripe, el dinero nunca lo toca el agente), costes como mantenimiento de la ciudad.
- **Jugar fuera de casa, con Tailscale:** HTTPS con certificado real (`ts.net`), y con él notificaciones push («el agente te pregunta algo» con el móvil bloqueado) y el juego instalable como app. Para que sea fácil: el contenedor arranca sin *auth key*, el bridge lee el enlace de inicio de sesión por el socket local de Tailscale y el juego lo muestra como un botón «Conectar con Tailscale». Al jugador le quedan tres pasos: pulsar «Conectar» en el ordenador, instalar la app en el móvil con la misma cuenta, y escanear el QR. Comprobar antes que el enlace sale así desde el contenedor.
- **Decisiones de otros mundos, dentro de un mundo:** sin avisos emergentes; un punto pequeño delante del nombre del mundo (arriba) cuando otro mundo tiene preguntas pendientes, y al tocarlo, la pantalla de mundos.
- **Otros harnesses** (Claude Code, Codex), Windows.
- **Terreno:** arena en la costa y más detalle; el trabajo de MVP1 se para en la malla de `delatin`.
