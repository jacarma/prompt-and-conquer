# Sandbox local para agentes reales

Montaje del MacBook dedicado: Forgejo, OpenClaw y `pac-bridge` en una red sin salida, con un proxy de lista blanca como única puerta hacia fuera. El porqué está en [`docs/sandbox-plan.md`](../../docs/sandbox-plan.md).

```
                      Mac (usuario dedicado)
  móvil ──Tailscale──► 127.0.0.1:8080 / :3000
                           │
                     ┌─────▼─────┐  pac-edge (entrada)
                     │   edge    │  Caddy: solo reenvía a pac-bridge y forgejo
                     └─────┬─────┘
  ─────────────────────────┼──────────────────────── pac-control (internal: Caddy y lo que sirve)
        │                  │ API solo aquí
   ┌────▼────┐       ┌─────▼─────┐
   │ forgejo │       │ pac-bridge│ ─── cliente, sin API ───┐
   └────┬────┘       └───────────┘                         │
  ──────┼──────────────────────────────────────────────────┼─ pac-agents (internal: sin ruta fuera)
        │                                            ┌─────▼─────┐
        └──────────── git ───────────────────────────┤ OpenClaw  │──HTTPS_PROXY──┐
                                                     └───────────┘               │
                                                             ┌─────▼─────┐
                                                             │   proxy   │  Squid: lista blanca,
                                                             └─────┬─────┘  solo HTTPS, sin IPs privadas
                                                                   │ pac-egress (salida)
                                                                   ▼
                                                     api.anthropic.com, api.deepseek.com, registry.npmjs.org
```

- **`proxy`** es el único contenedor con salida. Solo acepta `CONNECT` al puerto 443 de los dominios de `squid/allowlist.txt`, y rechaza cualquier destino que resuelva a una IP privada.
- **`edge`** es la única entrada. Docker no publica puertos de contenedores que solo están en una red interna, así que Caddy publica dos destinos fijos y nada más.
- **`forgejo`** y **`pac-bridge`** no tienen ninguna ruta hacia fuera.
- **`pac-bridge`** está en `pac-agents` solo como cliente (del Gateway y de Forgejo): su API escucha únicamente en su dirección de `pac-control` (`HOST`). Un agente no puede darse órdenes ni leer el historial. `check-isolation.sh` lo comprueba.
- **El juego pide emparejar cada dispositivo** (un token, ver el paso 8) y solo atiende a nombres conocidos: direcciones IP, `localhost` y los de `PAC_HOSTS` (contra *DNS rebinding*).

## Ficheros

| Fichero | Qué es |
| --- | --- |
| `compose.yml` | Las cuatro redes, el proxy, Forgejo, el Gateway de OpenClaw, Caddy y `pac-bridge` (se construye desde `packages/bridge/Dockerfile`). |
| `squid/squid.conf`, `squid/allowlist.txt` | Reglas del proxy y lista blanca de dominios. |
| `caddy/Caddyfile` | Entrada: `:8080` → juego, `:3000` → Forgejo. |
| `openclaw/AGENTS.md` | La convención de preguntas para los agentes. |
| `scripts/check-isolation.sh` | Comprueba el aislamiento desde dentro, como lo vería un agente. |
| `scripts/blocked.sh` | Lo que ha bloqueado el proxy, para decidir si ampliar la lista. |

## Paso a paso

### 1. El Mac

1. Crea un **usuario de macOS nuevo** (Ajustes → Usuarios y grupos), estándar, no administrador si puedes evitarlo. Sin Apple ID ni iCloud, sin iniciar sesión en el navegador, sin llaves SSH personales. Todo lo que sigue, con ese usuario.
2. Docker:
   - Si la versión de macOS está entre las tres últimas: **Docker Desktop**. En *Settings → Resources* dale al menos 4 GB de RAM (OpenClaw necesita 2 GB solo para construir su imagen).
   - Si no: **Colima**.
     ```sh
     brew install colima docker docker-compose
     mkdir -p ~/.docker && echo '{"cliPluginsExtraDirs":["/opt/homebrew/lib/docker/cli-plugins"]}' > ~/.docker/config.json
     colima start --cpu 2 --memory 4
     ```
     En un Mac con Intel la ruta es `/usr/local/lib/docker/cli-plugins`.
3. Comprueba `docker compose version`: hace falta **2.24 o más** para la plantilla de OpenClaw.
4. No montes carpetas del usuario en ningún contenedor. Solo volúmenes de Docker.

### 2. El router

Conecta el Mac a la **Wi-Fi de invitados** con **aislamiento de clientes** activado (el nombre cambia según el router: *AP isolation*, *aislamiento de invitados*…). Así, aunque algo escapara de Docker, no vería el resto de la casa.

Con el Mac en la red de invitados, el móvil de casa tampoco lo ve: el acceso es por Tailscale (paso 6).

### 3. Levantar la pila

```sh
cd infra/sandbox
cp .env.example .env     # ajusta FORGEJO_ROOT_URL; pon la clave del paso 5 en DEEPSEEK_API_KEY
sed -i '' "s/^OPENCLAW_GATEWAY_TOKEN=.*/OPENCLAW_GATEWAY_TOKEN=$(openssl rand -hex 32)/" .env
docker compose up -d --build
./scripts/check-isolation.sh
```

Todas las líneas deben salir `ok`. OpenClaw arrancará sin configurar hasta el paso 7. Si sale un `AVISO` de DNS, la versión de Docker reenvía consultas DNS desde la red interna: actualízala, porque es un canal para sacar datos.

`check-isolation.sh` prueba por defecto la IP `192.168.1.1`; pásale la de tu router si es otra: `./scripts/check-isolation.sh 192.168.0.1`.

### 4. Forgejo: usuarios

El registro está cerrado. Crea tu usuario administrador y uno sin privilegios para los agentes:

```sh
docker compose exec -u git forgejo forgejo admin user create --admin \
  --username javi --email javi@sandbox.local --random-password
docker compose exec -u git forgejo forgejo admin user create \
  --username agente --email agente@sandbox.local --random-password --must-change-password=false
docker compose exec -u git forgejo forgejo admin user generate-access-token \
  --username agente --token-name openclaw --scopes write:repository,read:user
```

Guarda la contraseña de `javi` y el token de `agente` (solo se muestran una vez), por ejemplo en `.env`, que no se versiona. Los agentes clonan por HTTP desde dentro de la red: `http://agente:<token>@forgejo:3000/agente/<repo>.git`. SSH está desactivado.

Los repos de prueba son de `agente`. Si uno merece la pena, lo subes tú a GitHub a mano: aquí no hay credenciales de GitHub en ningún sitio.

### 5. Modelo: clave con límite de gasto

Para las pruebas, **DeepSeek V4 Flash** (pago por uso; ver `docs/sandbox-plan.md`). En la consola de DeepSeek recarga poco saldo (hace de límite de gasto) y genera una API key solo para esto. Esa clave solo la ve OpenClaw. Con Anthropic sería igual: un workspace propio con límite de gasto mensual.

### 6. Tailscale (acceso desde el móvil)

Instala Tailscale en el Mac (con el usuario dedicado) y en el móvil, y publica los dos puertos con HTTPS dentro de tu tailnet:

```sh
tailscale serve --bg 8080                 # juego:   https://<mac>.<tailnet>.ts.net/
tailscale serve --bg --https=8443 3000    # Forgejo: https://<mac>.<tailnet>.ts.net:8443/
```

El HTTPS hace falta para instalar la PWA y para las notificaciones push. Usa `serve`, **no `funnel`**: `funnel` lo publicaría en internet.

Si prefieres la LAN sin Tailscale (Mac en la red normal), pon `PAC_BIND=0.0.0.0` en `.env` (`FORGEJO_BIND` para Forgejo), `docker compose up -d edge`, y entra por `http://<ip-del-mac>:8080`. Cuidado: el bridge no tiene contraseña, así que cualquiera en esa red puede dar órdenes y contestar decisiones. Sin HTTPS no se instala la PWA.

### 7. OpenClaw

OpenClaw va en el mismo `compose.yml`, desde su imagen publicada (`ghcr.io/openclaw/openclaw`, versión fijada en `OPENCLAW_VERSION`), y no con su script de instalación. Así está solo en `pac-agents`, sale por el proxy, no monta carpetas del Mac (su estado y el workspace de los agentes viven en el volumen `openclaw-home`) y no tiene el socket de Docker. Por eso **su sandbox está apagado**: quien tiene el socket controla todos los contenedores, el proxy incluido.

Su CLI se usa dentro del contenedor. Para no repetirlo:

```sh
alias openclaw='docker compose exec openclaw-gateway node dist/index.js'
```

1. **Onboarding, una vez.** Con `OPENCLAW_GATEWAY_TOKEN` y `DEEPSEEK_API_KEY` ya en `.env` (paso 3), sin interacción. Las dos quedan como referencias a variables de entorno, no copiadas en su configuración. Instala el plugin de DeepSeek a través del proxy:
   ```sh
   docker compose run --rm --no-deps -T --entrypoint node openclaw-gateway dist/index.js onboard \
     --non-interactive --accept-risk --skip-health --mode local \
     --auth-choice deepseek-api-key --secret-input-mode ref \
     --gateway-auth token --gateway-token-ref-env OPENCLAW_GATEWAY_TOKEN --gateway-bind lan \
     --skip-channels --skip-search --skip-ui --no-install-daemon
   docker compose up -d openclaw-gateway       # tarda ~1 min en estar listo
   openclaw models set deepseek/deepseek-flash # el onboarding deja V4 Pro
   ```
2. **Aprobaciones de comandos: apagadas** (`security: full`, `ask: off`, lo que trae OpenClaw). Se probó con lista blanca y pregunta para lo demás, y no es jugable: OpenClaw nunca deja en la lista `git`, `npm`, `python` ni `docker` (pueden ejecutar cualquier cosa), así que cada `git clone`, `commit` o `push` es una decisión. La protección de verdad es el sandbox: el proxy solo deja salir a DeepSeek, npm y Forgejo, y los agentes no ven el Mac ni la red. Las decisiones que llegan al mapa son las que importan: el plan de cada encargo, las preguntas de `ask_user` y lo que sale fuera (Conquista). Para volver a pedirlas:
   ```sh
   echo '{"version":1,"defaults":{"security":"allowlist","ask":"on-miss","askFallback":"deny"},"agents":{}}' \
     | docker compose exec -T openclaw-gateway sh -c 'cat > /tmp/a.json && node dist/index.js approvals set --file /tmp/a.json'
   ```
3. **Git contra Forgejo.** `compose.yml` configura git para usar `/home/node/.openclaw/git-credentials` y firmar como `agente`. Escribe ahí el token del paso 4:
   ```sh
   echo "http://agente:<token>@forgejo:3000" | docker compose exec -T openclaw-gateway sh -c 'umask 077; cat > /home/node/.openclaw/git-credentials'
   ```
4. **La convención de preguntas.** Añade la parte de [`openclaw/AGENTS.md`](openclaw/AGENTS.md) desde «Decisiones» al `AGENTS.md` del workspace (`/home/node/.openclaw/workspace/AGENTS.md`), que OpenClaw carga en cada sesión: así sus preguntas salen bien en el mapa.
5. Vuelve a pasar `./scripts/check-isolation.sh`.

### 8. pac-bridge

Se construye y arranca con el resto. Sirve el juego en `:8080` y habla con el Gateway por la red interna. Detalles en [`packages/bridge/README.md`](../../packages/bridge/README.md).

1. `PAC_SESSIONS` en `.env`: las sesiones que salen en el mapa (`openclaw sessions --json` da las claves; por defecto `agent:main:main`).
2. **Emparejarlo, una vez.** El bridge tiene su propia identidad de dispositivo (una clave Ed25519 en el volumen `bridge-data`) y OpenClaw pide aprobar cada dispositivo nuevo:
   ```sh
   docker compose logs bridge              # «dispositivo … sin emparejar … approve <requestId>»
   openclaw devices list                   # comprueba que el deviceId es el del bridge
   openclaw devices approve <requestId>
   ```
   El bridge reintenta cada 30 s; tras la aprobación guarda el token de dispositivo y no vuelve a pedirlo. Si borras el volumen, hay que emparejar otra vez.
3. Comprueba `docker compose logs bridge`: debe decir «Conectado con OpenClaw» y «siguiendo la sesión …».
4. **Emparejar cada móvil o navegador con el juego.** El bridge crea un token al arrancar la primera vez (en `bridge-data/token`; o fíjalo con `PAC_TOKEN`) y escribe el enlace:
   ```sh
   docker compose logs bridge | grep emparejar   # http://localhost:8080/#pair=…
   ```
   Ábrelo una vez en cada dispositivo, cambiando `localhost` por la dirección con la que llegas al Mac (o pon esa dirección en `PAC_PUBLIC_URL` para que el enlace salga ya bien). El juego guarda el token y lo borra de la barra de direcciones. Sin él, el mapa pide emparejar. Para revocar todos los dispositivos: borra `token` del volumen y reinicia el bridge.
   - Si entras por un **nombre** (`macbook.local`, el de Tailscale…), añádelo a `PAC_HOSTS`; con una IP no hace falta.
   - **En la Wi-Fi (`PAC_BIND=0.0.0.0`) el tráfico va sin cifrar**: en una red compartida, cualquiera puede leer el token. Con Tailscale va cifrado.

### 9. Encargos

1. Crea el repo del proyecto como `javi` (el token de `agente` no puede crear repos, a propósito): desde la web de Forgejo o con su API (`POST /api/v1/admin/users/agente/repos`, con `auto_init` para que `main` exista).
2. Dale al bridge un token de Forgejo **de solo lectura** y el repo, en `.env`:
   ```sh
   docker compose exec -u git forgejo forgejo admin user generate-access-token \
     --username agente --token-name bridge-lectura --scopes read:repository --raw   # → FORGEJO_BRIDGE_TOKEN
   # PAC_REPO=agente/proyecto
   docker compose up -d bridge
   ```
3. En el juego, **Construir** → «¿Qué construimos?». El agente pregunta con `ask_user` hasta tenerlo claro y propone un plan; tú decides: *¡A construir!*, *Cambiar algo* (escribes qué) o *Descartar*. Al construir aparece la obra, el dron va a ella y crece con el trabajo del agente. Solo se termina cuando el agente dice que está construido **y** hay un commit nuevo en `main`.

Cómo es cada edificio lo decide un **arquitecto** que no ve código: elige base, emblema del tejado y fachada de un catálogo cerrado (`packages/protocol/src/architecture.ts`), y el tamaño sale de las líneas cambiadas en Forgejo. Sin configurar, usa palabras clave. Con un clasificador (`PAC_ARCHITECT_URL`, `_MODEL`, `_KEY` en `.env`, y su dominio en `squid/allowlist.txt`) acierta más: con el de Featherless, «pomodoro» da un tomate sin pistas. El demo público de Featherless sirve para probar desde el Mac (`packages/bridge/scripts/try-architect.ts`), no para el sandbox: no tiene cuenta ni garantías sobre los datos.

Los encargos van a la primera sesión de `PAC_SESSIONS`, uno cada vez. El estado está en `orders.json`, en el volumen del bridge.

**Las órdenes tienen que salir del bridge** (el juego o `packages/bridge/scripts/send.ts`): OpenClaw solo enseña las aprobaciones y preguntas de una ejecución al dispositivo que la empezó.

## Mantenimiento

- **Ampliar la lista blanca**: `./scripts/blocked.sh` enseña lo que se ha bloqueado. Añade solo lo necesario a `squid/allowlist.txt` (`.dominio.com` incluye los subdominios) y `docker compose restart proxy`.
- **Logs del proxy**: `docker compose exec proxy tail -f /var/log/squid/access.log`.
- **Empezar de cero**: `docker compose down -v` borra también los repos de Forgejo, el mapa (registro de eventos) y el emparejamiento del bridge.
- **Versiones**: `ubuntu/squid:latest` y `caddy:2-alpine` siguen la última; Forgejo va fijado a la rama LTS 11. Fija etiquetas concretas cuando el montaje esté estable.
