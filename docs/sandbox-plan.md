# Plan: sandbox local para agentes reales

Estado a 4 de diciembre de 2026. Pasos 1 a 4 hechos, y el 5 en marcha: OpenClaw de verdad en el MacBook (con DeepSeek V4 Flash), emparejado con el bridge; una pregunta de `ask_user` y varias aprobaciones de comandos contestadas desde el mapa. Falta que el agente termine la tarea de juguete (commit y push en Forgejo).

## Objetivo

Conectar el juego a agentes reales (OpenClaw) sin darles acceso a GitHub ni a la red de casa. Todo corre en un MacBook antiguo dedicado a esto.

## Decisiones tomadas

- **Todo local en el MacBook**: Forgejo (git), OpenClaw (agentes) y `pac-bridge` (adaptador + servidor de la PWA). El juego y el backend salen del mismo origen, así que no hay problemas de contenido mixto.
- **Sin credenciales de GitHub en ningún sitio.** Los agentes trabajan contra Forgejo, en repos de prueba. Si un proyecto merece la pena, Javi lo sube a GitHub a mano.
- **Modelo barato para las pruebas** (4 de diciembre): la API de Claude sale cara para tener agentes funcionando horas. Se empieza con **DeepSeek V4 Flash por API** (pago por uso, sin permanencia y sin restricciones de herramientas), con límite de gasto, para medir cuántos tokens consume el uso real. Con esos datos se decide si compensa un *coding plan* de tarifa plana (el de GLM ronda los 18 $/mes, pero solo se puede usar en herramientas soportadas). Las suscripciones de Claude tampoco sirven en harnesses de terceros. El código de estos repos de prueba pasa por servidores del proveedor: aceptable para proyectos de juguete, no para código de productos.
  - En OpenClaw: proveedor `deepseek` (plugin `@openclaw/deepseek-provider`, clave `DEEPSEEK_API_KEY`, onboarding `--auth-choice deepseek-api-key`), modelo `deepseek/deepseek-flash`. `api.deepseek.com` ya está en la lista blanca del proxy y en `check-isolation.sh`.
- **Harness: OpenClaw se queda, por ahora** (4 de diciembre). Se valoró cambiar a **OpenCode**, que es cliente-servidor de serie (`opencode serve` expone una API HTTP con OpenAPI y SDK, y protección con `OPENCODE_SERVER_PASSWORD`) y encajaría igual de bien con el bridge. Pero los pasos 1 a 4 ya están hechos sobre OpenClaw y `ask_user` resuelve las decisiones de forma nativa, así que primero se hace la prueba del paso 5. Si OpenClaw da guerra o consume demasiado contexto, OpenCode es el plan B: el cambio quedaría dentro de `packages/bridge` (`openclaw.ts`, `gateway.ts`), sin tocar el protocolo ni el cliente.
- **Una API key solo para esto, con límite de gasto**, sea del proveedor que sea.
- **Netlify** sigue sirviendo la versión con simulador, como escaparate.

## Aislamiento de red (las dos capas)

1. **Docker**: OpenClaw y Forgejo en una red `internal: true`, sin ruta hacia fuera. Un proxy de salida (Squid o similar) es el único contenedor con un pie en cada red: deja pasar solo los dominios de una lista blanca (`api.anthropic.com`, `registry.npmjs.org` para empezar) y rechaza IPs privadas. OpenClaw sale con `HTTPS_PROXY`. El proxy registra lo que bloquea, para ir ampliando la lista.
   - Docker no publica puertos de una red interna, así que la entrada es otro contenedor con un pie en cada lado: **Caddy** como proxy inverso a destinos fijos (`pac-bridge` y Forgejo). Forgejo y el bridge no tienen salida.
2. **Router**: el MacBook en la Wi-Fi de invitados con aislamiento de clientes, para que no vea el resto de la casa.

Acceso desde el móvil: en casa por la LAN (`http://macbook.local:8080`). Desde fuera, o con el Mac en la red de invitados, por **Tailscale**; `tailscale serve` da además HTTPS, necesario para instalar la PWA y para las notificaciones push.

## En el Mac

- Un usuario de macOS nuevo y dedicado: sin iCloud, sin el navegador con sesiones abiertas, sin llaves SSH personales.
- Sin carpetas del usuario montadas en los contenedores; solo volúmenes de datos.
- Docker Desktop si la versión de macOS está soportada (las tres últimas); si no, **Colima**.
- OpenClaw desde su imagen publicada, declarado en nuestro `compose.yml` (no con su script de instalación, que lo montaría con carpetas del Mac y puertos publicados). Ocupa ~1,3 GB de RAM en marcha.
- **Sandbox de OpenClaw apagado** (es lo que trae por defecto; se activa con `OPENCLAW_SANDBOX=1`). Para lanzar contenedores necesita el socket de Docker, y quien tiene el socket controla todos los contenedores, el proxy incluido.
- `gateway.bind` en `lan`: el bridge entra desde otro contenedor. Solo lo ven los contenedores de `pac-agents`.

## Por hacer

1. ~~`infra/sandbox/`~~ (hecho): docker-compose con las dos redes (`agents` interna, `egress` con salida), el proxy y su lista blanca, Forgejo y `pac-bridge`; un README paso a paso (Mac, router, Tailscale, usuario de Forgejo para los agentes, límite de gasto).
2. ~~`packages/bridge`~~ (hecho; ver su README): se conecta al WebSocket del Gateway de OpenClaw, traduce a eventos AG-UI + `game:*` y los sirve a la PWA (WebSocket o SSE). Recibe los `ResumeInput` y los devuelve al Gateway. La traducción, con tests.
   - Usa el cliente de referencia `@openclaw/gateway-client`. El bridge tiene identidad de dispositivo propia (Ed25519) y hay que emparejarlo una vez con `openclaw devices approve`.
   - Las aprobaciones de OpenClaw (`session.approval`) son las interrupciones; se responden con `approval.resolve`. El servidor usa SSE y un registro de eventos en disco.
3. ~~Convención de preguntas~~ (hecho, con un cambio): en vez de que los agentes escriban JSON, se usa la herramienta `ask_user` que OpenClaw ya trae (preguntas con 2–4 opciones y la recomendada marcada). El bridge las recibe por `question.requested`, las convierte en interrupciones y responde con `question.resolve`. Lo único nuestro es `infra/sandbox/openclaw/AGENTS.md`: el tipo de decisión va en `header` (Construir / Defensa / Conquista).
4. ~~Cliente~~ (hecho, con un cambio): no hay `?backend=ws://…`, porque el bridge solo acepta respuestas de su propio origen. La PWA servida por un bridge lo detecta sola (`/backend.json`) y lo usa; en Netlify o en `pnpm dev` sigue el simulador. `?backend=sim|bridge` fuerza uno u otro, y `PAC_BRIDGE=http://127.0.0.1:8080 pnpm dev` hace de proxy a un bridge local.
5. Primera prueba de punta a punta con un repo de juguete en Forgejo (en marcha). Lo aprendido:
   - **Las órdenes tienen que salir del bridge.** OpenClaw solo enseña las aprobaciones de comandos al dispositivo que empezó la ejecución (o a sus revisores). Con la tarea lanzada desde `openclaw agent`, las deniega al momento por falta de ruta (`no-approval-route`). Mientras el juego no dé órdenes, `packages/bridge/scripts/send.ts`.
   - Aprobaciones de comandos: se probó `allowlist` + `on-miss`, y no es jugable. OpenClaw nunca deja en la lista `git`, `npm` ni `python`, así que cada `git clone`, `commit` o `push` es una decisión. Decidido (Javi, 4 de diciembre): sin aprobaciones de comandos (`security: full`); la protección es el sandbox, y al mapa llegan las decisiones que importan.
   - **Encargos** (hecho): Construir → texto → el agente pregunta con `ask_user` → propone un `PLAN:` → «¿Construimos esto?» → obra en el mapa, que crece con el trabajo y solo se termina con `CONSTRUIDO:` y un commit nuevo en `main` (el bridge lo comprueba en Forgejo con un token de solo lectura). La forma del edificio sale del texto, a ojo (web, auth, api, datos, pagos, infra). Probado hasta la primera ronda de preguntas con el agente de verdad.
   - El agente pregunta bien con `ask_user`, pero no siempre sigue la convención: alguna opción salió en inglés.
   - El mapa enseñaba dos unidades para una sesión (unas veces el id de agente, otras la clave de sesión). Corregido: una unidad por sesión.
