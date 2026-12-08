# Sandbox local para agentes reales

Montaje del MacBook dedicado: el agente (OpenCode) en una red sin salida, con un proxy de lista blanca como única puerta hacia fuera, y el juego (`pac-bridge`) como única puerta hacia dentro. El porqué está en [`docs/sandbox-plan.md`](../../docs/sandbox-plan.md) y en [`docs/mvp-plan.md`](../../docs/mvp-plan.md).

```
                      Mac (usuario dedicado)
  móvil ──Tailscale──► 127.0.0.1:8080
                           │
                     ┌─────▼─────┐  pac-edge (entrada)
                     │   edge    │  Caddy: solo reenvía al bridge
                     └─────┬─────┘
  ─────────────────────────┼─────────────────────────── pac-control (internal: Caddy y el bridge)
                           │ API solo aquí
                     ┌─────▼─────┐
                     │ pac-bridge│──── cliente, sin API ────┐   lee /repo (solo lectura)
                     └───────────┘                          │
  ──────────────────────────────────────────────────────────┼── pac-agents (internal: sin ruta fuera)
                                                      ┌─────▼─────┐
                                                      │ OpenCode  │──HTTPS_PROXY──┐
                                                      └───────────┘               │
                                                 /workspace (su clon)        ┌────▼────┐
                                                 /repo (el proyecto)         │  proxy  │  Squid: lista blanca,
                                                                             └────┬────┘  solo HTTPS, sin IPs privadas
                                                                                  │ pac-egress (salida)
                                                                                  ▼
                                                  api.deepseek.com, models.opencode.ai, registry.npmjs.org…
```

- **`proxy`** es el único contenedor con salida. Solo acepta `CONNECT` al puerto 443 de los dominios de `squid/allowlist.txt` (npm, el catálogo de OpenCode) y de `squid/allowlist.active.txt` (los proveedores con sesión, paso 3), y rechaza cualquier destino que resuelva a una IP privada.
- **`edge`** es la única entrada. Docker no publica puertos de contenedores que solo están en una red interna, así que Caddy publica un destino fijo y nada más.
- **`opencode`** es el agente: `opencode serve`, con contraseña (`OPENCODE_SERVER_PASSWORD`), sin carpetas del Mac ni socket de Docker. Trabaja en `/workspace`, un clon del proyecto, y sube a `/repo`.
- **El proyecto** es un repo git desnudo en el volumen `repo`. El bridge lo lee en solo lectura: un edificio solo se termina cuando hay un commit nuevo en `main`.
- **`pac-bridge`** está en `pac-agents` solo como cliente de OpenCode: su API escucha únicamente en su dirección de `pac-control` (`HOST`). El agente no puede darse órdenes ni leer el historial. `check-isolation.sh` lo comprueba.
- **El juego pide emparejar cada dispositivo** (un token, ver el paso 5) y solo atiende a nombres conocidos: direcciones IP, `localhost` y los de `PAC_HOSTS` (contra *DNS rebinding*).
- **`preview`** es el puerto: construye el último `main` del proyecto y lo sirve en `:8081`, su propio origen, para que su código no toque el del juego. Ejecuta código del agente, así que vive como él: en `pac-agents`, sin secretos, saliendo solo por el proxy (para `npm install`). Caddy lo publica tras la misma puerta que el juego: solo entran los dispositivos emparejados (ver el paso 7).

## Ficheros

| Fichero | Qué es |
| --- | --- |
| `compose.yml` | Las cuatro redes, el proxy, OpenCode, Caddy y `pac-bridge` (se construye desde `packages/bridge/Dockerfile`). |
| `opencode/` | La imagen del agente (OpenCode fijado, con git, Node y Python), su configuración (`opencode.json`: permisos) y sus instrucciones (`AGENTS.md`: cómo preguntar y dónde subir). |
| `squid/squid.conf`, `squid/allowlist.txt` | Reglas del proxy y lista blanca de dominios. |
| `caddy/Caddyfile` | Entrada: `:8080` → juego; `:8081` → el puerto, tras la puerta del bridge. |
| `packages/preview/` | El supervisor del puerto (cómo se ejecuta cada tipo de proyecto, en `src/detect.ts`). |
| `scripts/check-isolation.sh` | Comprueba el aislamiento desde dentro, como lo vería el agente. |
| `scripts/blocked.sh` | Lo que ha bloqueado el proxy, para decidir si ampliar la lista. |

## Paso a paso

### 1. El Mac

1. Un **usuario de macOS nuevo**, estándar: sin Apple ID ni iCloud, sin sesiones abiertas en el navegador, sin llaves SSH personales.
2. Docker: **Docker Desktop** (4 GB de RAM como mínimo en *Settings → Resources*) o, en un macOS antiguo, **Colima** (`brew install colima docker docker-compose && colima start --cpu 2 --memory 4`).
3. No montes carpetas del usuario en ningún contenedor. Solo volúmenes de Docker.

Opcional: el Mac en la **Wi-Fi de invitados** con aislamiento de clientes, para que, aunque algo escapara de Docker, no vea el resto de la casa. Entonces el móvil llega por Tailscale (paso 4).

### 2. Arrancar

Desde la raíz del repo: `./start.sh`. La primera vez crea `.env` (con la contraseña entre el bridge y OpenCode), pregunta si quieres jugar también desde el móvil, levanta la pila y abre el juego ya emparejado; con el móvil, imprime además el QR. Los días siguientes, lo mismo. `--phone` y `--local` cambian el acceso (paso 4).

### 3. El modelo: un proveedor, con clave o suscripción

`./start.sh` lo pregunta la primera vez, y `./start.sh --provider` cuando quieras cambiarlo o añadir otro:

1. Para el agente y abre el inicio de sesión de OpenCode (`opencode auth login`) en un contenedor aparte, `signin`: solo con la configuración de OpenCode (sin el proyecto) y saliendo directo a internet, para que funcione cualquier suscripción. Clave de API (mejor una solo para esto, con límite de gasto) o suscripción (ChatGPT Plus/Pro, Copilot, OpenCode Go, planes de GLM, Kimi, Qwen, MiniMax…). Si uno falla, se prueba otro. Nunca Claude Pro/Max.
2. Lee con qué proveedores hay sesión y escribe sus dominios (`providers.tsv`: su API y donde renuevan la sesión las suscripciones) en `squid/allowlist.active.txt`; el proxy lo vuelve a leer sin reiniciarse. Solo esos dominios, más npm y el catálogo de OpenCode (`squid/allowlist.txt`).
3. Arranca el agente. En el juego, ⚙ elige el modelo (de esos proveedores) y el idioma.

Con Copilot, el agente puede volver a llegar a GitHub (lo necesita para renovar la sesión). Si una sesión caduca, el juego avisa de que hay que volver a iniciarla.

Para comprobar el aislamiento: `./scripts/check-isolation.sh`. Todas las líneas deben salir `ok`. Si sale un `AVISO` de DNS, la versión de Docker reenvía consultas DNS desde la red interna: actualízala, porque es un canal para sacar datos. Prueba por defecto la IP `192.168.1.1`; pásale la de tu router si es otra.

### 4. Cómo se llega al juego

De menos a más abierto:

1. **Solo este ordenador** (por defecto, `PAC_BIND=127.0.0.1`): `http://localhost:8080`.
2. **Mi móvil desde cualquier sitio, con Tailscale** (recomendado para el móvil). Una vez:
   1. Cuenta de Tailscale; la app en el móvil, con esa cuenta.
   2. En su panel, activa **MagicDNS** y **HTTPS Certificates** (DNS), y crea una *auth key* (Settings → Keys). Ponla en `.env` como `TS_AUTHKEY`.
   3. En `.env`: `PAC_HOSTS=pac.<tu-tailnet>.ts.net`, `PAC_PUBLIC_URL=https://pac.<tu-tailnet>.ts.net/` y `PAC_PREVIEW_PUBLIC_URL=https://pac.<tu-tailnet>.ts.net:8443`.
   4. `docker compose --profile tailscale up -d`.

   El contenedor `tailscale` (sin privilegios, en modo *userspace*) mete la máquina `pac` en tu tailnet y publica con HTTPS el juego (`:443`) y el puerto (`:8443`): nada se abre en la Wi-Fi ni en internet. El HTTPS hace falta para instalar la PWA y para las notificaciones. Cualquiera de tu tailnet que llegue a esa máquina ve la puerta del juego (y tiene que emparejarse). *Sin probar todavía*: si el juego contesta «Nombre desconocido», mira qué nombre dice y añádelo a `PAC_HOSTS`.

   También vale Tailscale instalado en el Mac: `tailscale serve --bg 8080` y `tailscale serve --bg --https=8443 8081`, con los mismos `PAC_*`. Usa `serve`, **no `funnel`**: `funnel` lo publicaría en internet.
3. **Mi Wi-Fi**: `PAC_BIND=0.0.0.0` y `docker compose up -d edge`; entra por `http://<ip-del-mac>:8080`. **Va sin cifrar**: en una red compartida, cualquiera puede leer el token. Sin HTTPS no se instala la PWA.

### 5. Emparejar cada dispositivo

El bridge crea un token al arrancar la primera vez (en `bridge-data/token`; o fíjalo con `PAC_TOKEN`). El enlace de emparejamiento, como QR para escanearlo con el móvil:

```sh
docker compose exec bridge node --experimental-strip-types packages/bridge/scripts/pair.ts http://<ip-del-mac>:8080/
```

Sin dirección usa `PAC_PUBLIC_URL`. El enlace lleva el token: quien vea el QR puede usar el juego, así que enséñaselo solo a tu móvil. También está en `docker compose logs bridge | grep emparejar`, con `localhost` (cámbialo por la dirección con la que llegas al Mac). El juego guarda el token y lo borra de la barra de direcciones; sin él, el mapa pide emparejar. Para revocar todos los dispositivos: borra `token` del volumen y reinicia el bridge.

Si entras por un **nombre** (`macbook.local`, el de Tailscale…), añádelo a `PAC_HOSTS`; con una IP no hace falta.

### 6. Encargos

En el juego, **Construir** → «¿Qué construimos?». Aparece la obra y el dron va a ella. El agente pregunta con su herramienta de preguntas (salen como decisiones, con la opción de contestar con tus palabras) hasta tenerlo claro, y termina con un `PLAN:`; entonces empieza a construir, marcando los pasos de su lista de tareas, que son el progreso que ves. Solo se termina cuando dice `CONSTRUIDO:` **y** hay un commit nuevo en `main`. Cada encargo es una conversación nueva con el agente.

Si un mensaje no llega al agente, o tras un reinicio el agente ya no está con el encargo, sale una decisión para reintentar o descartar.

Cómo es cada edificio lo decide un **arquitecto** que no ve código: elige base, emblema y reloj de un catálogo cerrado (`packages/protocol/src/architecture.ts`), y el tamaño sale de las líneas cambiadas. Por defecto es el mismo modelo del agente, con la misma clave: una pregunta sin herramientas cuya respuesta solo puede ser JSON con ids del catálogo (~2 s, una fracción de céntimo). Pide también un segundo emblema, para no repetir los que ya hay en el mapa. La obra no lo espera: sale como andamio y toma su aspecto cuando contesta. Si falla, palabras clave (o fuérzalas con `PAC_ARCHITECT=palabras`). Con un clasificador dedicado (`PAC_ARCHITECT_URL`, `_MODEL`, `_KEY`, y su dominio en la lista blanca), ese.

Sin el móvil, `packages/bridge/scripts/e2e.ts` hace un encargo entero desde la terminal, contestando lo recomendado.

### 7. El puerto: ver lo construido

En el juego, **Explorar** → «Abrir el puerto». Desde entonces, cada commit nuevo en `main` (un edificio, una mejora o un push tuyo) se construye y se publica en `:8081`; mientras se construye se sigue viendo la versión anterior, y si la nueva falla, también. **Visitar** te lleva dentro: el juego pide un pase de un solo uso y el puerto lo cambia por una cookie suya.

Sabe ejecutar:
- una página (`index.html` en la raíz), tal cual;
- un proyecto de Node: con un script `start`, como servidor (tiene que escuchar en `PORT`); con `build`, lo que deje en `dist/`, `build/` u `out/`;
- lo que diga `.pac/preview.json` (`install`, `build`, y `start` o `static`), que puede escribir el agente.

Node y Python vienen en la imagen; otros lenguajes, todavía no. Con Tailscale, publica también el puerto (`tailscale serve --bg --https=8443 8081`) y pon su dirección en `PAC_PREVIEW_PUBLIC_URL`.

### 8. El puerto de GitHub, opcional

Para que el código de un mundo viva también en tu GitHub. Se abre desde el juego: **Explorar → Abrir el puerto de GitHub**, y el juego te guía:

1. Crea un repo **nuevo y vacío** solo para esto (nunca uno que importe: esto todavía no es para eso, ver `docs/mvp-plan.md`).
2. Crea un **token *fine-grained* solo para ese repo**, con permiso **Contents: read and write** y nada más (sin *Workflows*: así nada puede tocar `.github/workflows/`), y con caducidad corta.
3. Pega en el juego la dirección del repo y el token.

El juego comprueba que el token llega al repo, que no es un token clásico y que no puede más (ni secretos ni administración), y que el repo está vacío o tiene una historia que el mundo ya contiene. Desde entonces, cada `main` nuevo del mundo se copia allí, **sin forzar nunca**: si en GitHub ha cambiado algo, sale un aviso y la copia del juego sigue por delante. Las tarjetas de los edificios enlazan a sus commits.

- **La copia la hace el bridge**: el token se guarda en sus datos (`/data/worlds/<mundo>/github.json`, modo 600) y nunca llega al contenedor del agente. Solo el bridge puede salir a GitHub (ver `squid/squid.conf`).
- **Desde el móvil**, el token viaja cifrado con la clave pública del bridge, que el móvil recibió en el QR. Protege de quien escucha la Wi-Fi, no de quien la manipula: en una Wi-Fi que no es tuya, escríbelo en el ordenador (`http://localhost:8080`).
- **Cerrar el puerto de GitHub** olvida el token y deja de copiar; el repo de GitHub se queda como está.
- En GitHub, si tu plan lo permite, una regla en `main`: sin *force push* ni borrado.

### Ver el código que se ha construido

El proyecto vive en el volumen `repo`. Para copiarlo fuera (es código escrito por un agente: léelo antes de ejecutarlo):

```sh
docker run --rm -v pac-sandbox_repo:/repo:ro -v "$PWD/proyecto:/out" alpine/git clone -q /repo /out
```

## Mantenimiento

- **Ampliar la lista blanca**: `./scripts/blocked.sh` enseña lo que se ha bloqueado. Añade solo lo necesario a `squid/allowlist.txt` (`.dominio.com` incluye los subdominios) y `docker compose restart proxy`.
- **Logs**: `docker compose logs -f bridge opencode`; los del proxy, `docker compose exec proxy tail -f /var/log/squid/access.log`.
- **Empezar de cero**: `docker compose down -v` borra también el proyecto, el mapa (registro de eventos), las sesiones del agente y el emparejamiento.
- **Versiones**: OpenCode va fijado en `opencode/Dockerfile` (`OPENCODE_VERSION`); `ubuntu/squid:latest` y `caddy:2-alpine` siguen la última.
